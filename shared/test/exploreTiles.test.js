// Explore's fixed tiles: titles never change, only the shows (and only on Reroll).
import { test } from "node:test";
import assert from "node:assert/strict";
import { TILES, GRID_KEYS, ROW_KEYS, EXTRA, TALK_KINDS, TALK_DEFAULT, viewTile, seededShuffle, dedupe, poolFor, chosenSource, nextSource, PICK_COUNT } from "../features/exploreTiles.js";

const show = (id, extra = {}) => ({ id, segment: "anime", title: `Show ${id}`, ...extra });
const many = (from, n) => Array.from({ length: n }, (_, i) => show(from + i));
const ids = (items) => items.map((x) => x.id);
const base = () => ({
  pools: { trA: many(1, 40), popA: many(100, 60), popM: many(200, 30).map((x) => ({ ...x, segment: "manga" })), popN: [], coming: [], isekai: many(300, 30), shonen: many(400, 30) },
  known: new Set(), aoty: [show(900), show(901)], mostLoved: many(500, 40), trend: many(600, 40), country: "KR",
  verdicts: { peak: { source: show(7, { title: "Death Note" }), items: many(700, 25) }, divein: { source: null, items: [] }, onetime: { source: null, items: [] } },
  newSeasons: [], jump: { anime: [show(800), show(801)], manga: [] }, seeds: {}, saved: {}, extra: {}, busy: {},
});

test("15 tiles with unique keys, split into the grid and the poster rows; the fixed lists can't be rerolled", () => {
  assert.equal(TILES.length, 15);
  assert.equal(new Set(TILES.map((t) => t.key)).size, 15);
  assert.deepEqual(ROW_KEYS, ["talk", "best", "peak", "divein", "onetime", "loved"]);
  assert.deepEqual([...GRID_KEYS, ...ROW_KEYS].sort(), TILES.map((t) => t.key).sort()); // every tile is shown exactly once
  assert.ok(!TILES.some((t) => ["isekai", "shonen", "watch", "oscars", "emmys", "dmMovies", "dmTv", "dmGames", "dmComics"].includes(t.key))); // genres live in Browse; movies, TV, games and comics are gone
  assert.deepEqual(TILES.filter((t) => !t.reroll).map((t) => t.key), ["best", "loved", "trending", "coming", "aoty", "jump", "seasons"]);
  Object.keys(EXTRA).forEach((k) => assert.ok(TILES.find((t) => t.key === k), k)); // every Reroll source belongs to a tile
});

test("a shuffle keeps the same shows, is the same for the same seed, and differs for another", () => {
  const list = many(1, 30);
  assert.deepEqual(ids(seededShuffle(list, 5)), ids(seededShuffle(list, 5)));
  assert.notDeepEqual(ids(seededShuffle(list, 5)), ids(seededShuffle(list, 6)));
  assert.deepEqual(ids(seededShuffle(list, 5)).sort((a, b) => a - b), ids(list));
  assert.equal(dedupe([show(1), show(1), show(2)]).length, 2);
});

test("while loading a tile keeps its title and has no shows yet", () => {
  const v = viewTile("dmAnime", { ...base(), pools: null });
  assert.deepEqual([v.title, v.loading, v.items], ["Don't Miss This — Anime", true, null]);
  assert.equal(viewTile("loved", { ...base(), mostLoved: null }).loading, true);
});

test("verdict tiles: titled after the title they are like, and still there with none", () => {
  const st = base();
  assert.equal(viewTile("peak", st).title, "Peak like Death Note");
  const none = viewTile("divein", st);
  assert.equal(none.title, "Dive in like …");
  assert.ok(none.items.length >= 6); // never empty: popular picks until you have a verdict
  assert.match(none.subtitle, /until you give a title the Dive In verdict/);
});

test("the picks stay the same until you reroll: a new seed changes them, and rankings ignore it", () => {
  const st = base();
  assert.deepEqual(ids(viewTile("dmAnime", st).items), ids(viewTile("dmAnime", st).items));
  assert.equal(viewTile("dmAnime", st).items.length, PICK_COUNT);
  const rerolled = { ...st, seeds: { dmAnime: 4242 } };
  assert.notDeepEqual(ids(viewTile("dmAnime", rerolled).items), ids(viewTile("dmAnime", st).items));
  // Most loved and Trending are rankings: same order whatever the seed
  const ranked = { ...st, seeds: { loved: 99, trending: 99 } };
  assert.deepEqual(ids(viewTile("loved", ranked).items), ids(st.mostLoved.slice(0, 30)));
  assert.deepEqual(ids(viewTile("trending", ranked).items), ids(st.trend.slice(0, 30)));
  assert.equal(viewTile("trending", st).title, "Trending in Korea");
});

test("what's in your library or Excited never shows, except in Jump back in and Anime of the Year", () => {
  const st = { ...base(), known: new Set(["anime:100", "anime:101", "anime:800", "anime:900"]) };
  assert.ok(!ids(viewTile("dmAnime", st).items).includes(100));
  assert.deepEqual(ids(viewTile("jump", st).items), [800, 801]);
  assert.deepEqual(ids(viewTile("aoty", st).items), [900, 901]);
});

test("Coming soon: soonest first, without sequels of shows you watched", () => {
  const coming = [show(1, { date: "2027-02-01" }), show(2, { date: "2026-11-01" }), show(3), show(4, { date: "2026-12-01" }), ...many(60, 4).map((x, i) => ({ ...x, date: `2027-03-0${i + 1}` }))];
  const st = { ...base(), pools: { ...base().pools, coming, comingTitle: "Coming soon", comingChip: { label: "Fall 2026 & Winter 2027" } }, newSeasons: [show(4)] };
  const v = viewTile("coming", st);
  assert.deepEqual(ids(v.items), [2, 1, 60, 61, 62, 63, 3]); // soonest first, undated last, and not show 4 (a sequel of one you watched)
  assert.equal(v.subtitle, "Fall 2026 & Winter 2027");
});

test("VoidPop Angles never repeats Don't Miss This — Anime", () => {
  const st = base();
  const dm = new Set(ids(viewTile("dmAnime", st).items));
  assert.ok(ids(viewTile("angles", st).items).every((id) => !dm.has(id)));
});

test("picks kept from the last Reroll are used while most of them are still unmarked", () => {
  const kept = many(450, 18);
  const st = { ...base(), saved: { dmAnime: kept } };
  assert.deepEqual(ids(viewTile("dmAnime", st).items), ids(kept));
  const mostlyAdded = { ...st, known: new Set(kept.slice(0, 15).map((x) => `anime:${x.id}`)) };
  assert.notDeepEqual(ids(viewTile("dmAnime", mostlyAdded).items), ids(kept.slice(15))); // too few left: back to the pool
  assert.ok(viewTile("dmAnime", mostlyAdded).items.length >= 6);
});

test("a tile is never empty: it tops up, falls back, or shows what it showed last time", () => {
  const st = base();
  // pool nearly used up by your library: topped up from popular shows, and says so
  const allKnown = new Set(st.pools.popA.slice(0, 57).map((x) => `anime:${x.id}`)); // only 3 of the pool left
  const thin = viewTile("dmAnime", { ...st, known: allKnown });
  assert.ok(thin.items.length >= 6); // topped up from related shows
  assert.ok(thin.items.every((x) => !allKnown.has(`anime:${x.id}`)));
  // Jump back in with nothing left behind: what's still on your list, then trending
  const empty = { ...st, jump: { anime: [], manga: [] } };
  assert.match(viewTile("jump", empty).subtitle, /Nothing started yet/);
  assert.deepEqual(ids(viewTile("jump", { ...empty, jumpFallback: [show(810)] }).items), [810]);
  // New seasons with none: Coming soon instead; Anime of the Year not loaded: Most loved instead
  const nothing = viewTile("seasons", { ...st, pools: { ...st.pools, coming: many(70, 8) }, newSeasons: [] });
  assert.ok(nothing.items.length >= 6);
  assert.match(viewTile("aoty", { ...st, aoty: [] }).subtitle, /Most loved instead/);
  // offline on a later launch: the pools are empty but each tile shows what it showed last time
  const offline = { ...st, pools: { trA: [], popA: [], popM: [], popN: [], coming: [] }, mostLoved: [], trend: [], aoty: [], verdicts: { peak: { source: null, items: [] }, divein: { source: null, items: [] }, onetime: { source: null, items: [] } }, last: { dmAnime: { title: "Don't Miss This — Anime", subtitle: null, items: many(300, 18) } } };
  assert.deepEqual(ids(viewTile("dmAnime", offline).items), ids(many(300, 18)));
  // and while a tile is still loading, last time's title and shows are there at once
  const loading = viewTile("peak", { ...st, verdicts: null, last: { peak: { title: "Peak like Death Note", subtitle: null, items: many(700, 10) } } });
  assert.deepEqual([loading.title, loading.loading, loading.items.length], ["Peak like Death Note", false, 10]);
  // truly nothing and nothing remembered (first launch, offline): say so
  assert.match(viewTile("dmAnime", { ...offline, last: {} }).empty, /Can't load shows/);
});

test("fixed lists ignore a seed, and poolFor leaves out what you've marked", () => {
  const st = { ...base(), seeds: { coming: 5, aoty: 5, jump: 5, seasons: 5 } };
  assert.deepEqual(ids(viewTile("aoty", st).items), [900, 901]);
  assert.deepEqual(ids(viewTile("jump", st).items), [800, 801]);
  assert.equal(poolFor("dmAnime", { ...st, known: new Set(["anime:100"]) }).length, 59);
});

test("Peak like / Dive in like / One time like move to another of your titles, and the title follows", () => {
  const mine = [show(7, { title: "Death Note" }), show(21, { title: "One Piece" }), show(30, { title: "Naruto" })];
  assert.equal(chosenSource(mine, undefined).title, "Death Note"); // starts on your most recent
  assert.equal(chosenSource(mine, "anime:21").title, "One Piece"); // keeps the one you rerolled to
  assert.equal(chosenSource(mine, "anime:999").title, "Death Note"); // gone (verdict changed): back to the latest
  assert.equal(chosenSource([], "anime:7"), null);
  // reroll never lands on the same title while you have another
  for (const r of [0, 0.3, 0.6, 0.99]) assert.notEqual(nextSource(mine, mine[0], () => r).id, 7);
  assert.equal(nextSource([mine[0]], mine[0]).id, 7); // only one: it stays, and its picks reshuffle
  assert.equal(nextSource([], null), null);
  // and the tile's title is that title's name
  const st = base();
  const onePiece = { ...st, verdicts: { ...st.verdicts, peak: { source: mine[1], items: many(740, 20) } } };
  assert.equal(viewTile("peak", st).title, "Peak like Death Note");
  assert.equal(viewTile("peak", onePiece).title, "Peak like One Piece");
});


/* ---------- Explore: anime, manga and novels ---------- */

const withKinds = () => {
  const st = base();
  st.pools = {
    ...st.pools, popN: many(250, 20).map((x) => ({ ...x, segment: "manga" })),
    comingM: [7201, 7202, 7203].map((id, i) => ({ id, segment: "manga", title: `Upcoming manga ${i}`, date: ["2026-11-15", "2026-12-01", "2027-02-01"][i] })),
    comingN: [{ id: 7401, segment: "manga", title: "Upcoming novel", date: "2026-11-20" }],
    coming: [show(7301, { date: "2026-12-20" }), show(7302, { date: "2027-01-10" })],
  };
  return st;
};
const kinds = (items) => [...new Set(items.map((x) => x.segment))].sort();

test("Coming soon is for anime, manga and novels, soonest first", () => {
  const v = viewTile("coming", withKinds());
  assert.deepEqual(ids(v.items), [7201, 7401, 7202, 7301, 7302, 7203]);
  assert.deepEqual(kinds(v.items), ["anime", "manga"]);
});

test("VoidPop Angles mixes the kinds; every Reroll page comes from AniList", () => {
  const st = withKinds();
  assert.ok(kinds(viewTile("angles", st).items).includes("manga"));
  assert.ok(Object.values(EXTRA).every((e) => e.segment && !e.tmdb));
});

test("Jump back in and New seasons are for anime", () => {
  const st = withKinds();
  st.jump = { anime: [show(800)], manga: [] };
  st.newSeasons = [show(850)];
  assert.deepEqual(ids(viewTile("jump", st).items), [800]);
  assert.deepEqual(ids(viewTile("seasons", st).items), [850]);
});

test("Most loved says where it comes from", () => {
  const st = withKinds();
  assert.match(viewTile("loved", st).subtitle, /anime, manga and novels/);
  assert.equal(viewTile("loved", { ...st, lovedFrom: "community" }).subtitle, "From the VoidPop community");
});

test("the anime tiles never fill up with manga, even when Most loved mixes the kinds", () => {
  const st = withKinds();
  st.mostLoved = [{ id: 1, segment: "manga", title: "A manga" }, ...many(500, 10)];
  st.aoty = [];
  st.pools = { ...st.pools, popA: [], trA: [] };
  for (const key of ["aoty", "jump", "dmAnime"]) assert.ok(viewTile(key, st).items.every((x) => x.segment === "anime"), key);
});

// ---- the community rows (communityRank.js decides who is in; these check what the tiles do with it) ----
const comm = (from, n, segment = "anime") => Array.from({ length: n }, (_, i) => show(from + i, { segment }));

test("Best out there: hidden until the community has enough, then a fixed ranking without your marked titles", () => {
  const st = base();
  assert.equal(viewTile("best", st).hidden, true); // no community at all
  assert.equal(viewTile("best", { ...st, community: { best: comm(1, 5), popular: [], loved: [] } }).hidden, true); // too few
  // a title you marked is never suggested; it is not brought back from "last time" either
  const known = new Set(["anime:1", "anime:2"]);
  const v = viewTile("best", { ...st, known, last: { best: { title: "Best out there", items: comm(1, 8) } }, community: { best: comm(1, 7), popular: [], loved: [] } });
  assert.equal(v.hidden, true); // 7 minus 2 marked = 5 left
  const ok = viewTile("best", { ...st, community: { best: comm(1, 9), popular: [], loved: [] }, seeds: { best: 42 } });
  assert.deepEqual([ok.title, ok.reroll, ok.hidden], ["Best out there", false, undefined]);
  assert.deepEqual(ids(ok.items), ids(comm(1, 9))); // ranking order, whatever the seed
  assert.equal(ok.subtitle, "Loved by the VoidPop community");
});

test("Most loved and Popular in town use the community once it has 6+ titles, else their usual picks", () => {
  const st = base();
  const community = { best: [], popular: comm(1000, 8), loved: comm(2000, 7) };
  assert.equal(viewTile("loved", { ...st, community }).subtitle, "From the VoidPop community");
  assert.deepEqual(ids(viewTile("loved", { ...st, community }).items), ids(community.loved));
  assert.deepEqual(ids(viewTile("loved", { ...st, community: { best: [], popular: [], loved: comm(2000, 5) } }).items), ids(st.mostLoved.slice(0, 30)));
  assert.deepEqual(ids(viewTile("talk", { ...st, community }).items).sort(), ids(community.popular).sort());
  assert.ok(viewTile("talk", { ...st, community: null }).items.length >= 6); // trending mix as before
});

// ---- Popular in town: one kind at a time, switchable, starting on anime ----
const novel = (id) => show(id, { segment: "novel" });
const kindStub = () => {
  const st = withKinds();
  st.pools = { ...st.pools, popN: Array.from({ length: 20 }, (_, i) => novel(250 + i)), popM: comm(200, 20, "manga") };
  return st;
};

test("Popular in town has three chips and starts on anime", () => {
  assert.deepEqual(TALK_KINDS.map((k) => k.key), ["anime", "manga", "novel"]);
  assert.equal(TALK_DEFAULT, "anime");
  const st = kindStub();
  const dflt = viewTile("talk", st);
  assert.equal(dflt.title, "Popular in town"); // the title never changes with the chip
  assert.ok(dflt.items.length >= 6 && dflt.items.every((x) => x.segment === "anime"));
  assert.deepEqual(ids(dflt.items), ids(viewTile("talk", { ...st, talkKind: "anime" }).items)); // unset = anime
  assert.deepEqual(ids(dflt.items), ids(viewTile("talk", { ...st, talkKind: "nonsense" }).items)); // unknown = anime
});

test("Popular in town: each chip shows only its own kind, never topped up from another", () => {
  const st = kindStub();
  for (const k of TALK_KINDS) {
    const v = viewTile("talk", { ...st, talkKind: k.key });
    assert.ok(v.items.length >= 6, k.key);
    assert.ok(v.items.every((x) => x.segment === k.key), k.key);
    assert.equal(v.title, "Popular in town");
  }
  // a kind with only two titles stays at two: it is not padded with anime
  const thin = viewTile("talk", { ...st, talkKind: "novel", pools: { ...st.pools, popN: [novel(1), novel(2)] } });
  assert.deepEqual(thin.items.map((x) => x.segment), ["novel", "novel"]);
  assert.equal(thin.loading, false);
});

test("Popular in town: titles you marked are left out of every chip", () => {
  const st = kindStub();
  const first = viewTile("talk", { ...st, talkKind: "manga" }).items[0];
  const v = viewTile("talk", { ...st, talkKind: "manga", known: new Set([`manga:${first.id}`]) });
  assert.ok(!v.items.some((x) => x.id === first.id));
});

test("Popular in town: the community counts per kind, with that kind's own picks when it has too few", () => {
  const st = kindStub();
  const popular = [...comm(8000, 7, "manga"), ...comm(8100, 3, "anime"), ...comm(8200, 9, "novel")]; // a mixed ranking, as communityRank gives it
  const community = { best: [], popular, loved: [] };
  const manga = viewTile("talk", { ...st, community, talkKind: "manga" });
  assert.deepEqual(ids(manga.items).sort(), ids(popular.filter((x) => x.segment === "manga")).sort());
  assert.equal(manga.subtitle, "Most talked about in VoidPop");
  const nov = viewTile("talk", { ...st, community, talkKind: "novel" });
  assert.ok(nov.items.every((x) => x.segment === "novel") && nov.items.length === 9);
  // anime has only 3 community titles: not enough, so the usual anime picks and no community subtitle
  const anime = viewTile("talk", { ...st, community });
  assert.ok(anime.items.length >= 6 && anime.items.every((x) => x.segment === "anime"));
  assert.ok(!ids(anime.items).includes(8100) && anime.subtitle == null);
});

test("Popular in town: while it loads, never another kind's list from last time", () => {
  const st = kindStub();
  const lastAnime = { talk: { title: "Popular in town", subtitle: null, items: comm(1, 8) } };
  // anime itself may still show what it showed last time while it loads
  assert.deepEqual(ids(viewTile("talk", { ...st, pools: null, last: lastAnime }).items), ids(comm(1, 8)));
  // a list saved when this row mixed kinds: only its anime come back on the anime chip
  const mixedLast = { talk: { title: "Popular in town", items: [show(1), ...comm(2, 3, "manga")] } };
  assert.deepEqual(ids(viewTile("talk", { ...st, pools: null, last: mixedLast }).items), [1]);
  assert.equal(viewTile("talk", { ...st, pools: null, talkKind: "manga", last: lastAnime }).loading, true); // a skeleton, not the saved anime
});

test("Popular in town still rerolls: a new seed gives another order of the same kind", () => {
  const st = { ...kindStub(), talkKind: "manga" };
  const a = viewTile("talk", st), b = viewTile("talk", { ...st, seeds: { talk: 4242 } });
  assert.equal(a.reroll, true);
  assert.notDeepEqual(ids(a.items), ids(b.items));
  assert.ok(b.items.every((x) => x.segment === "manga"));
});

test("Coming soon can be switched to one kind: only what is announced for it, soonest first, never topped up or brought back from the mix", () => {
  const st = withKinds();
  const all = viewTile("coming", st);
  assert.deepEqual(kinds(all.items), ["anime", "manga"]);
  assert.equal(viewTile("coming", { ...st, comingKind: "anime" }).reroll, false);
  assert.deepEqual(ids(viewTile("coming", { ...st, comingKind: "anime" }).items), [7301, 7302]);
  assert.deepEqual(ids(viewTile("coming", { ...st, comingKind: "manga" }).items), [7201, 7202, 7203]);
  assert.deepEqual(ids(viewTile("coming", { ...st, comingKind: "novel" }).items), [7401]);
  // nothing announced for a kind: say so, even though the mix has something to fall back on
  const none = viewTile("coming", { ...st, comingKind: "novel", pools: { ...st.pools, comingN: [] }, last: { coming: { title: "Coming soon", subtitle: null, items: all.items } } });
  assert.deepEqual([none.items.length, none.empty], [0, "Nothing announced for novels yet."]);
  // "all", or a kind we don't know, is the whole mix
  assert.deepEqual(ids(viewTile("coming", { ...st, comingKind: "all" }).items), ids(all.items));
  assert.deepEqual(ids(viewTile("coming", { ...st, comingKind: "bogus" }).items), ids(all.items));
});
