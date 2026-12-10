// AniList allows 30 requests a minute, and going over means a minute of refusals. Search used to take 1-2 minutes
// and then show nothing, because four requests per search plus Explore's own went over, and each refused request
// waited 15 s and tried again inside the timeout. These check the budget that stops that.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createLimiter, AniListBusyError } from "../api/rateLimit.js";
import { fakeAniList, media } from "./helpers.js";

const clock = () => {
  let t = 1_000_000;
  const slept = [];
  return { now: () => t, sleep: async (ms) => { slept.push(ms); t += ms; }, advance: (ms) => { t += ms; }, slept };
};

test("background requests leave the last 5 of the minute for you; then they wait their turn", async () => {
  const c = clock();
  const l = createLimiter({ perMinute: 25, reserve: 5, now: c.now, sleep: c.sleep });
  for (let i = 0; i < 20; i++) await l.take(false);
  assert.deepEqual(c.slept, []);
  assert.equal(l.waitFor(false), 60_000); // the 21st background request waits for the first to leave the minute
  for (let i = 0; i < 5; i++) await l.take(true); // ...but a search still goes now
  assert.deepEqual(c.slept, []);
  await l.take(false); // waits, then goes
  assert.equal(c.slept.length, 1);
  assert.ok(c.slept[0] > 0 && c.slept[0] <= 60_000);
});

test("a search never sits behind a long wait: it fails fast and says when AniList answers again", async () => {
  const c = clock();
  const l = createLimiter({ perMinute: 3, reserve: 1, urgentWaitMs: 6000, now: c.now, sleep: c.sleep });
  for (let i = 0; i < 3; i++) await l.take(true);
  await assert.rejects(l.take(true), (e) => e instanceof AniListBusyError && /Try again in 60 s/.test(e.message));
  assert.deepEqual(c.slept, []); // no spinner time spent
  c.advance(55_000);
  await l.take(true); // 5 s to go: short enough to wait
  assert.deepEqual(c.slept, [5000]);
});

test("after AniList refuses, nothing goes out until its timeout is over (a retry inside it can only fail)", async () => {
  const c = clock();
  const l = createLimiter({ now: c.now, sleep: c.sleep });
  l.refused("60");
  assert.equal(l.waitFor(true), 60_000);
  await assert.rejects(l.take(true), AniListBusyError);
  await l.take(false); // background: waits the minute out
  assert.deepEqual(c.slept, [60_000]);
  l.refused(null); // no Retry-After: a minute, as AniList documents
  assert.equal(l.waitFor(false), 60_000);
});

test("search is ONE request for anime, manga, novels and people", async () => {
  const a = await import("../api/anilist.js");
  const calls = fakeAniList((query) => ({
    anime: { media: [media(1)] },
    manga: { media: [{ ...media(2), format: "MANGA", countryOfOrigin: "KR" }] },
    novel: { media: [{ ...media(3), format: "NOVEL", countryOfOrigin: "CN" }] },
    people: { staff: [{ id: 9, name: { full: "Kana Hanazawa", native: null }, image: { medium: null }, primaryOccupations: ["Voice Actor"] }] },
  }));
  const r = await a.searchAniList("one request please");
  assert.equal(calls.length, 1);
  assert.match(calls[0].query, /anime: Page[\s\S]*manga: Page[\s\S]*format_not_in: \[NOVEL\][\s\S]*novel: Page[\s\S]*format_in: \[NOVEL\][\s\S]*people: Page/);
  assert.deepEqual([r.anime[0].id, r.manga[0].id, r.novel[0].id, r.people[0].name], [1, 2, 3, "Kana Hanazawa"]);
  assert.equal(r.novel[0].segment, "manga"); // novels track like manga

  const only = await a.searchAniList("just anime", { kinds: ["anime"] });
  assert.doesNotMatch(calls.at(-1).query, /people|novel:/);
  assert.deepEqual([only.manga, only.people], [[], []]);
});

test("if AniList won't take the combined search, the kinds are asked for one by one", async () => {
  const a = await import("../api/anilist.js");
  const calls = [];
  // AniList answers the combined query with an error (too complex), the single ones normally
  globalThis.fetch = async (_u, opts) => {
    const { query } = JSON.parse(opts.body);
    calls.push({ query });
    if (/anime: Page/.test(query)) return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ errors: [{ message: "Max query complexity" }] }) };
    const data = /staff/.test(query) ? { Page: { staff: [] } } : { Page: { pageInfo: { hasNextPage: false }, media: [media(5)] } };
    return { ok: true, status: 200, headers: { get: () => null }, json: async () => ({ data }) };
  };
  const r = await a.searchAniList("fallback please", { kinds: ["anime", "people"] });
  assert.deepEqual([r.anime.map((x) => x.id), r.people], [[5], []]);
  assert.equal(calls.length, 3); // the combined try, then anime and people
});

test("a refused request (429) is not retried inside AniList's timeout; a search gets AniListBusyError", async () => {
  const a = await import("../api/anilist.js");
  a.configureAniListLimit({}); // the real budget for this one
  let sent = 0;
  globalThis.fetch = async () => { sent++; return { ok: false, status: 429, headers: { get: (h) => (h === "Retry-After" ? "60" : null) }, json: async () => ({}) }; };
  await assert.rejects(a.searchAniList("refused"), (e) => e instanceof a.AniListBusyError && /Try again in (59|60) s/.test(e.message));
  await assert.rejects(a.searchAniList("refused again"), a.AniListBusyError);
  assert.equal(sent, 1); // the second search never reached AniList: it would only have extended the timeout
  a.configureAniListLimit({ perMinute: Infinity, reserve: 0 });
});
