// What Explore loads beyond anime: upcoming manga and novels, and the Most loved ranking across the three kinds.
//
// Each loader answers in the shape the Explore state merges straight into its pools (see
// app/src/state/explore.js). The pool loaders never reject: a list that could not load is an empty
// list, never a missing one, because a tile treats a missing pool as "still loading" and would wait forever.

import { fetchAniList } from "../api/anilist.js";
import { interleave } from "./exploreMix.js";

// → { comingM, comingN }: announced, not out yet, most popular first (Coming soon sorts them by date)
export async function loadComingBooks() {
  const get = (segment) => fetchAniList(segment, { sort: "popular", unreleasedOnly: true, perPage: 25 }).then((r) => r.items).catch(() => []);
  const [comingM, comingN] = await Promise.all([get("manga"), get("novel")]);
  return { comingM, comingN };
}

// The Most loved ranking: the most favourited anime, manga and novels (AniList), taken in turns.
// → { items, from }. from is "mixed" here; the tile also understands "community" (what VoidPop's own members love).
// Rejects when nothing loaded at all, so the caller falls back to the anime list it already has.
export async function loadMostLoved(lovedAnime = []) {
  const loved = (segment) => fetchAniList(segment, { sort: "loved", perPage: 25 }).then((r) => r.items).catch(() => []);
  const [manga, novels] = await Promise.all([loved("manga"), loved("novel")]);
  const items = interleave([lovedAnime, manga, novels], 100);
  if (!items.length) throw new Error("Nothing to rank yet.");
  return { items, from: "mixed" };
}
