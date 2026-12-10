// Where a title is from: anime (JP/KR/CN/TW), manga / manhwa / manhua, light novels / web novels.
import { test } from "node:test";
import assert from "node:assert/strict";
import { SUBKINDS, subkindOf, subkindLabel, subkindCounts, filterSubkind, countryOfSubkind } from "../features/kinds.js";
import { ANIME_ORIGINS, MANGA_ORIGINS, NOVEL_ORIGINS } from "../api/anilist.js";
import { kindOf, LIBRARY_KINDS } from "../backend/store.js";

const entry = (id, country, extra = {}) => ({ item: { id, segment: extra.segment || "anime", country, ...extra } });

test("the kinds are exactly anime, manga and novels", () => {
  assert.deepEqual(LIBRARY_KINDS.map((k) => k.key), ["anime", "manga", "novel"]);
  assert.deepEqual(Object.keys(SUBKINDS), ["anime", "manga", "novel"]);
  assert.equal(kindOf({ segment: "anime" }), "anime");
  assert.equal(kindOf({ segment: "manga" }), "manga");
  assert.equal(kindOf({ segment: "manga", format: "NOVEL" }), "novel");
});

test("anime comes from Japan, Korea, China or Taiwan", () => {
  assert.deepEqual(SUBKINDS.anime.map((s) => s.key), ["jp", "kr", "cn", "tw"]);
  assert.deepEqual(["JP", "KR", "CN", "TW"].map((c) => subkindOf({ country: c }, "anime")), ["jp", "kr", "cn", "tw"]);
  assert.equal(subkindLabel({ country: "CN" }, "anime"), "Chinese donghua");
  assert.equal(subkindOf({}, "anime"), null); // saved before its country was known
});

test("manga is manga, manhwa or manhua", () => {
  assert.deepEqual(SUBKINDS.manga.map((s) => s.key), ["manga", "manhwa", "manhua"]);
  assert.deepEqual(["JP", "KR", "CN", "TW"].map((c) => subkindOf({ country: c, segment: "manga" }, "manga")), ["manga", "manhwa", "manhua", "manhua"]);
});

test("novels are light novels (Japan) or web novels (everywhere else)", () => {
  assert.deepEqual(SUBKINDS.novel.map((s) => s.key), ["ln", "wn"]);
  assert.deepEqual(["JP", "KR", "CN", "TW"].map((c) => subkindOf({ country: c, segment: "manga", format: "NOVEL" }, "novel")), ["ln", "wn", "wn", "wn"]);
});

test("counting, filtering and the country a Browse filter asks AniList for", () => {
  const list = [entry(1, "JP"), entry(2, "JP"), entry(3, "KR"), entry(4, null)];
  assert.deepEqual(subkindCounts(list, "anime").map((s) => [s.key, s.count]), [["jp", 2], ["kr", 1]]); // only the ones with titles
  assert.deepEqual(filterSubkind(list, "anime", "kr").map((e) => e.item.id), [3]);
  assert.equal(filterSubkind(list, "anime", "").length, 4); // all, including the one with no country yet
  assert.equal(countryOfSubkind("manga", "manhwa"), "KR");
  assert.equal(countryOfSubkind("novel", "wn"), "KR");
});

test("Browse offers the same origins: JP, KR, CN and TW for anime, no Western comics", () => {
  assert.deepEqual(ANIME_ORIGINS.map((o) => o.key), ["", "JP", "KR", "CN", "TW"]);
  assert.deepEqual(MANGA_ORIGINS.map((o) => o.key), ["", "JP", "KR", "CN", "TW"]);
  assert.ok(!MANGA_ORIGINS.some((o) => o.key === "US"));
  assert.deepEqual(NOVEL_ORIGINS.map((o) => o.key), ["", "JP", "KR", "CN", "TW"]);
});
