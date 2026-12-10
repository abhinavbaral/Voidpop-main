// Every title shows a picture: saved one → smaller copy → AniList's current cover → MyAnimeList's → a drawn poster.
import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryStorage, media } from "./helpers.js";

memoryStorage();
const s = await import("../backend/store.js");
const { coverCandidates, findCover, posterFallback, posterSvg, forgetCovers } = await import("../features/covers.js");
const { forgetSavedSources } = await import("../api/airingSources.js");

function fakeNet({ anilist = () => ({ Page: { media: [] } }), jikan = () => null } = {}) {
  const calls = { anilist: [], jikan: [] };
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes("jikan")) {
      calls.jikan.push(String(url));
      const body = jikan(String(url));
      return body ? { ok: true, status: 200, json: async () => body } : { ok: false, status: 404, json: async () => ({}) };
    }
    const b = JSON.parse(opts.body);
    calls.anilist.push(b.variables);
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: anilist(b) }) };
  };
  return calls;
}
const fresh = () => { forgetCovers(); forgetSavedSources(); };
const cover = (id, url, idMal = null) => ({ id, type: "ANIME", idMal, coverImage: { extraLarge: url, large: url + "?l", medium: null } });

test("a title's own pictures, best first, no repeats, no junk", () => {
  assert.deepEqual(coverCandidates({ image: "https://a/x.jpg", imageSmall: "https://a/x.jpg" }), ["https://a/x.jpg"]);
  assert.deepEqual(coverCandidates({ image: "https://a/big.jpg", imageSmall: "https://a/small.jpg" }), ["https://a/big.jpg", "https://a/small.jpg"]);
  assert.deepEqual(coverCandidates({ image: null, imageSmall: "" }), []);
  assert.deepEqual(coverCandidates({ image: "javascript:alert(1)" }), []);
  assert.deepEqual(coverCandidates(null), []);
});

test("titles missing a cover at the same moment are ONE AniList request", async () => {
  fresh();
  const calls = fakeNet({ anilist: (b) => ({ Page: { media: b.variables.ids.map((id) => cover(id, `https://anilist/new${id}.jpg`)) } }) });
  const [a, b, c] = await Promise.all([1, 2, 3].map((id) => findCover({ id, segment: "anime", title: `T${id}` })));
  assert.deepEqual([a, b, c], ["https://anilist/new1.jpg", "https://anilist/new2.jpg", "https://anilist/new3.jpg"]);
  assert.equal(calls.anilist.length, 1);
  assert.deepEqual(calls.anilist[0].ids.sort(), [1, 2, 3]);
  assert.equal(await findCover({ id: 1, segment: "anime", title: "T1" }), "https://anilist/new1.jpg"); // remembered
  assert.equal(calls.anilist.length, 1);
});

test("AniList's cover is the one that failed → MyAnimeList's, by the MAL id AniList gave", async () => {
  fresh();
  const calls = fakeNet({
    anilist: () => ({ Page: { media: [cover(10, "https://anilist/broken.jpg", 777)] } }),
    jikan: (u) => (u.endsWith("anime/777") ? { data: { images: { jpg: { large_image_url: "https://mal/777l.jpg", image_url: "https://mal/777.jpg" } } } } : null),
  });
  assert.equal(await findCover({ id: 10, segment: "anime", title: "Old", image: "https://anilist/broken.jpg" }), "https://mal/777l.jpg");
  assert.match(calls.jikan[0], /\/v4\/anime\/777$/);
});

test("no MAL id: MyAnimeList's cover only for a result with exactly this title; nothing → null (drawn poster)", async () => {
  fresh();
  fakeNet({
    anilist: () => ({ Page: { media: [] } }),
    jikan: () => ({ data: [
      { title: "Frieren 2", images: { jpg: { image_url: "https://mal/wrong.jpg" } } },
      { title: "Sousou no Frieren", title_english: "Frieren: Beyond Journey's End", images: { jpg: { image_url: "https://mal/right.jpg" } } },
    ] }),
  });
  assert.equal(await findCover({ id: 20, segment: "anime", title: "Frieren: Beyond Journey’s End" }), "https://mal/right.jpg");
  fresh();
  fakeNet({ jikan: () => ({ data: [{ title: "Something Else", images: { jpg: { image_url: "https://mal/no.jpg" } } }] }) });
  assert.equal(await findCover({ id: 21, segment: "anime", title: "Rare Title" }), null);
  fresh();
  fakeNet({ anilist: () => { throw new Error("down"); }, jikan: () => null });
  assert.equal(await findCover({ id: 22, segment: "anime", title: "Offline" }), null);
});

test("a MAL search result (no AniList id) goes straight to MyAnimeList", async () => {
  fresh();
  const calls = fakeNet({ jikan: (u) => (u.endsWith("manga/121496") ? { data: { images: { jpg: { image_url: "https://mal/sl.jpg" } } } } : null) });
  assert.equal(await findCover({ id: null, idMal: 121496, segment: "manga", title: "Solo Leveling", source: "mal" }), "https://mal/sl.jpg");
  assert.equal(calls.anilist.length, 0);
});

test("a Library title keeps the working cover it was given", async () => {
  fresh();
  await s.setStatus(null, "anime", { id: 30, segment: "anime", title: "Saved long ago", episodes: 12, image: "https://anilist/old.jpg" }, "plan");
  fakeNet({ anilist: () => ({ Page: { media: [{ ...cover(30, "https://anilist/current.jpg"), ...media(30), coverImage: { extraLarge: "https://anilist/current.jpg", large: "https://anilist/current-l.jpg" } }] } }) });
  assert.equal(await findCover({ id: 30, segment: "anime", title: "Saved long ago", image: "https://anilist/old.jpg" }), "https://anilist/current.jpg");
  await new Promise((r) => setTimeout(r, 20));
  const e = (await s.getLibrary())["anime:30"];
  assert.deepEqual([e.item.image, e.item.imageSmall], ["https://anilist/current.jpg", "https://anilist/current-l.jpg"]);
  assert.equal(await s.fillCovers({ "anime:30": { image: "https://anilist/current.jpg" } }), 0); // nothing new
  assert.equal(await s.fillCovers({ "anime:999": { image: "https://x/y.jpg" } }), 0); // not in the library
});

test("the drawn poster: initials, kind, and the same colour every time", () => {
  const p = posterFallback({ title: "Solo Leveling", segment: "manga", format: "MANGA" });
  assert.deepEqual([p.initials, p.kind], ["SL", "Manga"]);
  assert.equal(posterFallback({ title: "Solo Leveling", segment: "manga" }).color, p.color);
  assert.equal(posterFallback({ title: "Frieren", segment: "anime", color: "#e4a15d" }).color, "#e4a15d"); // the title's own colour
  assert.equal(posterFallback({ title: "Mushoku", segment: "manga", format: "NOVEL" }).kind, "Novel");
  assert.equal(posterFallback({ title: "" }).initials, "?");
  assert.equal(posterFallback({ title: "나 혼자만 레벨업" }).initials.length, 2);
  const svg = decodeURIComponent(posterSvg({ title: "A <b> & \"c\"", segment: "anime" }).split(",")[1]);
  assert.match(svg, /^<svg /);
  assert.match(svg, />AB<\/text>/); // A and the next word's first letter; markup in a title is escaped, never drawn
  assert.doesNotMatch(svg, /<b>/);
  assert.doesNotMatch(decodeURIComponent(posterSvg({ title: "X Y" }, { withText: false })), /<text/);
});
