// Search never says "busy": AniList first, MyAnimeList (through Jikan) while AniList is out of requests, and
// otherwise Voidmon keeps searching until AniList's minute is over.
import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryStorage, media } from "./helpers.js";

memoryStorage();
const a = await import("../api/anilist.js");
const { fromJikan, searchMal, resolveMalItem } = await import("../api/malSearch.js");
const { searchEverywhere, untilAniList, openableItem } = await import("../features/searchEverywhere.js");
const { originLabel } = await import("../features/kinds.js");
const { forgetSavedSources } = await import("../api/airingSources.js");

const jikanAnime = { mal_id: 52991, title: "Sousou no Frieren", title_english: "Frieren: Beyond Journey's End", type: "TV", status: "Finished Airing", episodes: 28, score: 9.3, aired: { from: "2023-09-29T00:00:00+00:00" }, genres: [{ name: "Adventure" }], images: { jpg: { image_url: "s.jpg", large_image_url: "l.jpg" } }, url: "https://myanimelist.net/anime/52991" };
const jikanBooks = [
  { mal_id: 121496, title: "Na Honjaman Level Up", title_english: "Solo Leveling", type: "Manhwa", status: "Finished", chapters: 201, published: { from: "2018-03-04T00:00:00+00:00" }, genres: [{ name: "Action" }] },
  { mal_id: 2, title: "Some Manhua", type: "Manhua", status: "Publishing" },
  { mal_id: 3, title: "Some Light Novel", type: "Light Novel", status: "Not yet published" },
  { mal_id: 4, title: "Some Web Novel", type: "Novel", status: "Publishing" },
  { mal_id: 5, title: "Some Doujin", type: "Doujinshi" }, // not a VoidPop kind
];

// (a saved AniList answer is served when AniList can't answer, so each test searches for words of its own)
// one fake internet: AniList (GraphQL POST) and Jikan (GET), each told how to answer
function fakeNet({ anilist, jikan }) {
  const calls = { anilist: 0, jikan: [] };
  globalThis.fetch = async (url, opts = {}) => {
    if (String(url).includes("jikan")) {
      calls.jikan.push(String(url));
      const body = jikan(String(url));
      return body ? { ok: true, status: 200, json: async () => body } : { ok: false, status: 429, json: async () => ({}) };
    }
    calls.anilist++;
    const r = anilist(JSON.parse(opts.body), calls.anilist);
    if (r === 429) return { ok: false, status: 429, headers: { get: (h) => (h === "Retry-After" ? "60" : null) }, json: async () => ({}) };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data: r }) };
  };
  return calls;
}
const fresh = (opts) => { a.configureAniListLimit(opts || { perMinute: Infinity, reserve: 0 }); forgetSavedSources(); };

test("a MAL result is shaped like an AniList one, says where it's from, and never pretends to have an AniList id", () => {
  const f = fromJikan(jikanAnime, "anime");
  assert.deepEqual([f.id, f.idMal, f.source, f.segment, f.title, f.altTitle, f.format, f.date, f.finished], [null, 52991, "mal", "anime", "Frieren: Beyond Journey's End", "Sousou no Frieren", "TV", "2023-09-29", true]);
  assert.equal(originLabel(f), "Anime"); // MAL doesn't say a country for anime: no guessing
  const [manhwa, manhua, ln, wn, doujin] = jikanBooks.map((d) => fromJikan(d, "manga"));
  assert.equal(originLabel(manhwa), "Manhwa");
  assert.equal(originLabel(manhua), "Manhua");
  assert.equal(originLabel(ln), "Light novel");
  assert.equal(originLabel(wn), "Novel");
  assert.equal(ln.unreleased, true);
  assert.equal(doujin, null);
  assert.equal(fromJikan(null, "anime"), null);
});

test("MAL search: two requests at most, manga and novels sorted out of one list", async () => {
  fresh();
  const calls = fakeNet({ anilist: () => ({}), jikan: (u) => (u.includes("/anime?") ? { data: [jikanAnime] } : { data: jikanBooks }) });
  const r = await searchMal("solo", { perPage: 5 });
  assert.equal(calls.jikan.length, 2);
  assert.match(calls.jikan[0], /anime\?q=solo&limit=5&sfw=true/);
  assert.match(calls.jikan[1], /manga\?q=solo&limit=10&sfw=true/);
  assert.deepEqual([r.anime.length, r.manga.map((x) => x.idMal), r.novel.map((x) => x.idMal), r.people], [1, [121496, 2], [3, 4], []]);
  fakeNet({ anilist: () => ({}), jikan: () => null });
  assert.equal(await searchMal("nothing answers"), null);
});

test("AniList answers: its results, and MAL is never asked", async () => {
  fresh();
  const calls = fakeNet({ anilist: () => ({ anime: { media: [media(1)] }, manga: { media: [] }, novel: { media: [] }, people: { staff: [] } }), jikan: () => ({ data: [jikanAnime] }) });
  const r = await searchEverywhere("frieren", {});
  assert.equal(r.source, "anilist");
  assert.equal(r.results.anime[0].id, 1);
  assert.equal(calls.jikan.length, 0);
});

test("AniList busy: MyAnimeList answers at once, no waiting and no 'busy' message", async () => {
  fresh({});
  const calls = fakeNet({ anilist: () => 429, jikan: (u) => (u.includes("/anime?") ? { data: [jikanAnime] } : { data: jikanBooks }) });
  const slept = [];
  const r = await searchEverywhere("frieren while busy", { sleep: async (ms) => slept.push(ms) });
  assert.equal(r.source, "mal");
  assert.equal(r.results.anime[0].title, "Frieren: Beyond Journey's End");
  assert.deepEqual(slept, []);
  assert.equal(calls.anilist, 1);
});

test("AniList busy and MAL no help: VoidPop waits out AniList's minute and asks again", async () => {
  let t = 1_000_000;
  fresh({ now: () => t }); // the budget runs on the test's clock
  const calls = fakeNet({ anilist: (_b, n) => (n === 1 ? 429 : { anime: { media: [media(7)] }, manga: { media: [] }, novel: { media: [] }, people: { staff: [] } }), jikan: () => ({ data: [] }) });
  const slept = [];
  const r = await searchEverywhere("rare title", { now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; } });
  assert.equal(r.source, "anilist");
  assert.equal(r.results.anime[0].id, 7);
  assert.equal(calls.anilist, 2);
  assert.equal(slept.length, 1);
});

test("offline or AniList down: MAL still tried; nothing anywhere → the error the screen shows", async () => {
  fresh();
  fakeNet({ anilist: () => { throw new Error("down"); }, jikan: (u) => (u.includes("/anime?") ? { data: [jikanAnime] } : { data: [] }) });
  assert.equal((await searchEverywhere("frieren offline", {})).source, "mal");
  forgetSavedSources();
  fakeNet({ anilist: () => { throw new Error("down"); }, jikan: () => null });
  await assert.rejects(searchEverywhere("frieren offline again", {}));
});

test("cancelled while waiting (you typed something else): no answer, no more requests", async () => {
  fresh({});
  const calls = fakeNet({ anilist: () => 429, jikan: () => ({ data: [] }) });
  let gone = false;
  const r = await searchEverywhere("typing", { cancelled: () => gone, sleep: async () => { gone = true; } });
  assert.equal(r, undefined);
  assert.equal(calls.anilist, 1);
});

test("untilAniList gives up only past maxWaitMs, with the error the screen shows", async () => {
  let t = 0;
  await assert.rejects(
    untilAniList(async () => { throw new a.AniListBusyError(t + 60_000, t); }, { maxWaitMs: 30_000, now: () => t, sleep: async (ms) => { t += ms; } }),
    a.AniListBusyError,
  );
});

test("opening a MAL result: looked up on AniList by its MAL id; AniList results open as they are", async () => {
  fresh();
  const calls = fakeNet({ anilist: (b) => ({ Page: { media: b.variables.ids.includes(52991) ? [{ ...media(154587), idMal: 52991 }] : [] } }), jikan: () => null });
  const mal = fromJikan(jikanAnime, "anime");
  const opened = await openableItem(mal);
  assert.deepEqual([opened.id, opened.segment], [154587, "anime"]);
  assert.match(JSON.stringify(calls), /"anilist":1/);
  const plain = { id: 1, segment: "anime", title: "x" };
  assert.equal(await openableItem(plain), plain);
  assert.equal(await resolveMalItem({ ...mal, idMal: 999 }), null); // AniList doesn't have it
});
