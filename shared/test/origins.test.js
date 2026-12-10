// Where a title is from, everywhere it shows: Browse's origin filters, a title page's label, a search result,
// and filling in the country for titles saved before it was known.
import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryStorage, fakeAniList, media } from "./helpers.js";
import { SUBKINDS, subkindOf, subkindLabel, originLabel, needsKinds, withKinds } from "../features/kinds.js";
import { resolveGenreFilters, pickGenreFilter } from "../features/genres.js";

memoryStorage(); // an empty library in memory for the whole file
const a = await import("../api/anilist.js");
const s = await import("../backend/store.js");

const ORIGINS = { anime: a.ANIME_ORIGINS, manga: a.MANGA_ORIGINS, novel: a.NOVEL_ORIGINS };

test("Browse's origin filters and the Library's sub-kinds cover the same countries", () => {
  for (const kind of ["anime", "manga", "novel"]) {
    const offered = ORIGINS[kind].map((o) => o.key).filter(Boolean);
    const known = SUBKINDS[kind].flatMap((x) => x.countries);
    assert.deepEqual([...offered].sort(), [...known].sort(), kind);
    // every filter lands in a sub-kind of the same kind, so a title found through it is labelled
    offered.forEach((c) => assert.ok(subkindOf({ country: c }, kind), `${kind} ${c}`));
  }
});

test("one title's label is singular: Korean animation, Manhwa, Web novel", () => {
  assert.equal(subkindLabel({ country: "KR" }, "anime"), "Korean animation");
  assert.equal(subkindLabel({ country: "TW" }, "anime"), "Taiwanese animation");
  assert.equal(subkindLabel({ country: "KR" }, "manga"), "Manhwa");
  assert.equal(subkindLabel({ country: "TW" }, "manga"), "Manhua");
  assert.equal(subkindLabel({ country: "JP" }, "novel"), "Light novel");
  assert.equal(subkindLabel({ country: "CN" }, "novel"), "Web novel");
  assert.equal(SUBKINDS.novel[1].label, "Web novels"); // the Library chip stays plural
});

test("originLabel works out the kind itself, and falls back to it while the country is unknown", () => {
  assert.equal(originLabel({ segment: "anime", country: "CN" }), "Chinese donghua");
  assert.equal(originLabel({ segment: "manga", country: "KR" }), "Manhwa");
  assert.equal(originLabel({ segment: "manga", format: "NOVEL", country: "KR" }), "Web novel");
  assert.equal(originLabel({ segment: "anime" }), "Anime");
  assert.equal(originLabel({ segment: "manga", format: "NOVEL" }), "Novel");
});

test("needsKinds and withKinds: only what is missing, never overwriting", () => {
  assert.equal(needsKinds({ segment: "anime", country: "JP" }), false);
  assert.equal(needsKinds({ segment: "anime" }), true);
  assert.equal(needsKinds({ segment: "manga", country: "JP" }), true); // manga or novel? the format says
  assert.equal(needsKinds({ segment: "manga", country: "JP", format: "MANGA" }), false);
  assert.equal(needsKinds(null), false);
  const it = { segment: "manga", country: "JP" };
  assert.deepEqual(withKinds(it, { format: "NOVEL", country: "KR" }), { segment: "manga", country: "JP", format: "NOVEL" });
  assert.equal(withKinds(it, null), it);
});

test("kindsMissing finds anime with no country too; fillKinds fills the gaps once and never overwrites", async () => {
  await s.setStatus(null, "anime", { id: 1, segment: "anime", title: "Old save", episodes: 12 }, "plan");
  await s.setStatus(null, "anime", { id: 2, segment: "anime", title: "Known", episodes: 12, country: "JP", format: "TV" }, "plan");
  await s.setStatus(null, "manga", { id: 3, segment: "manga", title: "Format only", format: "MANGA" }, "plan");
  await s.setStatus(null, "manga", { id: 4, segment: "manga", title: "Country only", country: "KR" }, "plan");
  assert.deepEqual((await s.kindsMissing()).sort(), ["anime:1", "manga:3", "manga:4"]);

  const n = await s.fillKinds({
    "anime:1": { format: "ONA", country: "CN" },
    "anime:2": { format: "MOVIE", country: "KR" }, // already known: left alone
    "manga:3": { format: "NOVEL", country: "KR" }, // its format is known: only the country is added
    "manga:4": { format: "MANGA", country: "JP" },
    "anime:99": { format: "TV", country: "JP" }, // not in the library
  });
  assert.equal(n, 3);
  const lib = await s.getLibrary();
  assert.deepEqual([lib["anime:1"].item.country, lib["anime:1"].item.format], ["CN", "ONA"]);
  assert.deepEqual([lib["anime:2"].item.country, lib["anime:2"].item.format], ["JP", "TV"]);
  assert.deepEqual([lib["manga:3"].item.country, lib["manga:3"].item.format], ["KR", "MANGA"]);
  assert.deepEqual([lib["manga:4"].item.country, lib["manga:4"].item.format], ["KR", "MANGA"]);
  assert.deepEqual(await s.kindsMissing(), []);
  assert.equal(await s.fillKinds({ "anime:1": { format: "TV", country: "JP" } }), 0); // nothing new: nothing saved
  assert.equal(await s.fillKinds({ "anime:1": { format: null, country: null } }), 0);
});

test("a title's details say what it is, so its page can label a saved copy", async () => {
  fakeAniList(() => ({ Media: { ...media(7), format: "ONA", countryOfOrigin: "KR", relations: { edges: [] }, externalLinks: [] } }));
  const d = await a.fetchAniListDetail("anime", 7);
  assert.deepEqual(d.kinds, { format: "ONA", country: "KR" });
});

test("Browse's ?genre=: by label in any case, or by the AniList name an older link used", () => {
  const filters = resolveGenreFilters(null, null);
  assert.equal(pickGenreFilter(filters, "Isekai")?.kind, "tag");
  assert.equal(pickGenreFilter(filters, "isekai")?.key, "Isekai");
  assert.equal(pickGenreFilter(filters, "Mahou Shoujo")?.key, "Magical Girl");
  assert.equal(pickGenreFilter(filters, "Yuri")?.key, "Girls' Love"); // a second name the filter stands for
  assert.equal(pickGenreFilter(filters, "Ecchi"), null); // not a Browse filter: All
  assert.equal(pickGenreFilter(filters, ""), null);
});

test("the demo AniList client has every export the real one has (demo builds swap the file)", async () => {
  const demo = await import("../demo/api-anilist.js");
  const missing = Object.keys(a).filter((k) => !(k in demo));
  assert.deepEqual(missing, []);
  const names = await demo.fetchFilterNames();
  assert.ok(resolveGenreFilters(names.genres, names.tags).length > 20); // Browse still has its filters in the demo
});

test("sharing a title: the website's link when there is one, else AniList's, with what it is", async () => {
  const { titleShare, titleShareLink } = await import("../features/shareTitle.js");
  const manhwa = { id: 105398, segment: "manga", title: "Solo Leveling", country: "KR", format: "MANGA" };
  assert.equal(titleShareLink(manhwa, "https://voidpop.example/"), "https://voidpop.example/title/manga/105398");
  assert.equal(titleShareLink(manhwa, ""), "https://anilist.co/manga/105398");
  assert.equal(titleShareLink(manhwa, "not a url"), "https://anilist.co/manga/105398"); // a bad setting never makes a dead link
  assert.equal(titleShareLink({ ...manhwa, siteUrl: "https://anilist.co/manga/105398/Solo-Leveling" }), "https://anilist.co/manga/105398/Solo-Leveling");
  assert.deepEqual(titleShare(manhwa, "https://voidpop.example"), {
    title: "Solo Leveling", url: "https://voidpop.example/title/manga/105398",
    message: "Solo Leveling · Manhwa\nhttps://voidpop.example/title/manga/105398",
  });
  assert.match(titleShare({ id: 1, segment: "anime", title: "Old save" }).message, /^Old save · Anime\n/);
});
