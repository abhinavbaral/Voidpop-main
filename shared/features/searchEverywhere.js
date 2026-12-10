// What Search does, the same on the phone and the website. You never see "busy": Voidmon keeps searching.
//   1. AniList: the best answer (countries, sub-kinds, and the ids VoidPop's pages use).
//   2. AniList out of requests for this minute (it allows 30) → MyAnimeList, straight away (malSearch.js).
//   3. MyAnimeList can't help either (busy, or nothing found) → wait until AniList's minute is over and ask again.
// Only being offline, or waiting longer than maxWaitMs, ends in an error the screen shows.
import { searchAniList, AniListBusyError } from "../api/anilist.js";
import { searchMal, resolveMalItem } from "../api/malSearch.js";

const pause = (ms) => new Promise((r) => setTimeout(r, ms));
const found = (r) => !!r && ["anime", "manga", "novel", "people"].some((k) => r[k]?.length);

// Run an AniList call, waiting out its busy minutes (cancelled(): you typed something else or left the screen).
// → its answer, or undefined when cancelled. Other errors (offline…) are thrown.
export async function untilAniList(call, { cancelled = () => false, sleep = pause, maxWaitMs = 130_000, now = Date.now } = {}) {
  const until = now() + maxWaitMs;
  for (;;) {
    if (cancelled()) return undefined;
    try {
      return await call();
    } catch (e) {
      if (!(e instanceof AniListBusyError) || e.retryAt > until) throw e;
      await sleep(Math.max(250, e.retryAt - now()));
    }
  }
}

// → { results: { anime, manga, novel, people }, source: "anilist" | "mal" }, or undefined when cancelled
export async function searchEverywhere(query, { kinds, perPage = 8, cancelled = () => false, sleep = pause, maxWaitMs, now = Date.now } = {}) {
  try {
    return { results: await searchAniList(query, { kinds, perPage }), source: "anilist" };
  } catch (e) {
    if (!(e instanceof AniListBusyError)) {
      // offline or AniList down: MAL may still answer (it's a different site)
      const mal = await searchMal(query, { kinds, perPage }).catch(() => null);
      if (found(mal)) return { results: mal, source: "mal" };
      throw e;
    }
  }
  if (cancelled()) return undefined;
  const mal = await searchMal(query, { kinds, perPage }).catch(() => null);
  if (found(mal)) return { results: mal, source: "mal" };
  const results = await untilAniList(() => searchAniList(query, { kinds, perPage }), { cancelled, sleep, maxWaitMs, now });
  return results === undefined ? undefined : { results, source: "anilist" };
}

// A tapped search result → the item its page opens with (a MAL result is looked up on AniList first, waiting out
// a busy minute). null: AniList doesn't have that title.
export function openableItem(item, opts) {
  if (item?.source !== "mal") return Promise.resolve(item);
  return untilAniList(() => resolveMalItem(item), opts);
}
