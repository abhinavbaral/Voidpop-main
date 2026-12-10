// Ranks count Content consumed: everything finished, whatever the kind (anime, manga, novels). Plus the Consumer badge.
import { test } from "node:test";
import assert from "node:assert/strict";
import { memoryStorage } from "./helpers.js";

memoryStorage();
const s = await import("../backend/store.js");
const { computeAchievements } = await import("../features/achievements.js");

const anime = (id) => ({ id, segment: "anime", title: `A${id}`, episodes: 12, finished: true });
const manga = (id) => ({ id, segment: "manga", format: "MANGA", title: `M${id}`, chapters: 10, finished: true });
const novel = (id) => ({ id, segment: "manga", format: "NOVEL", title: `N${id}`, chapters: 10, finished: true });
const badge = async (key) => (await computeAchievements()).find((x) => x.key === key);

test("a fresh phone: no rank yet, nothing consumed, no Consumer badge, no rank collected", async () => {
  const st = await s.getStats();
  assert.deepEqual([st.totalCompleted, st.anime, st.manga, st.novel], [0, 0, 0, 0]);
  assert.equal((await s.getUserTier()).tier.key, "unranked");
  assert.equal(await s.checkRankUp(), null);            // nothing to celebrate
  assert.equal(await s.getRanksCollected(), 0);
  assert.equal((await badge("rankCollector")).level, 0);
  assert.equal((await badge("consumer")).earned, false);
});

test("the first finished title of any kind makes you a Newbie; Consumer needs 5", async () => {
  await s.setStatus(null, "anime", anime(1), "completed");
  assert.equal((await s.getUserTier()).tier.key, "newbie");
  assert.equal((await s.checkRankUp()).key, "newbie");  // the first rank is celebrated now
  assert.equal(await s.getRanksCollected(), 1);
  const c = await badge("consumer");
  assert.deepEqual([c.name, c.have, c.need, c.earned, c.text], ["Consumer", 1, 5, false, "Finish 5 anime, manga or novels"]);
});

test("anime, manga and novels all count, each once; only finished ones", async () => {
  await s.setStatus(null, "manga", manga(1), "completed");
  await s.setStatus(null, "manga", novel(2), "completed"); // a different id: novels share the manga key space
  await s.setStatus(null, "anime", anime(3), "rewatching");     // a show you finished and are watching again still counts
  await s.setStatus(null, "anime", anime(4), "plan");           // not finished: not counted
  await s.setStatus(null, "anime", anime(5), "considering");    // not finished: not counted
  await s.setStatus(null, "anime", anime(2), "watching");
  const st = await s.getStats();
  assert.deepEqual([st.anime, st.manga, st.novel], [2, 1, 1]); // anime 1 and the rewatch, one manga, one novel
  assert.equal(st.totalCompleted, 4);
  assert.equal((await s.getUserTier()).tier.key, "newbie"); // 4 is still Newbie: Rookie starts at 5
  await s.setStatus(null, "manga", manga(6), "completed");
  assert.equal((await s.getUserTier()).tier.key, "rookie"); // 5 is Rookie
  assert.equal((await badge("consumer")).done, true);         // and 5+ titles of mixed kinds earn Consumer
});

test("removing a title lowers the count again", async () => {
  await s.setStatus(null, "manga", manga(6), null);
  assert.equal((await s.getStats()).totalCompleted, 4);
});

test("rank wording says content consumed, never 'anime completed + manga finished'", () => {
  for (const t of s.TIERS) assert.doesNotMatch(t.message, /anime completed|manga finished/i, t.key);
  assert.match(s.TIERS[1].message, /^5 titles consumed/);
  assert.match(s.TIERS[0].message, /anime, manga and novels/);
});
