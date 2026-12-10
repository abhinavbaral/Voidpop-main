// Search MyAnimeList (through Jikan, its free, key-less read-only API) when AniList can't answer right now.
// AniList allows 30 requests a minute; Jikan 60 a minute and 3 a second, so between the two a search nearly
// always finds something.
//
// A MAL result is shaped like an AniList one (so the Search list shows it the same way) with source: "mal" and
// id: null: VoidPop's title pages and your Library are keyed by AniList ids. Opening one asks AniList which title
// has that MAL id (resolveMalItem), the same lookup the MAL import uses.
// What MAL doesn't say, VoidPop doesn't guess: anime have no country there (they show as "Anime" until opened);
// manga types do say where they're from (Manhwa = Korea, Manhua = China).
import { jikanGet } from "./airingSources.js";
import { fetchByMalIds } from "./anilist.js";

// MAL's manga types → VoidPop kind, country, AniList format. Doujinshi and OEL aren't VoidPop kinds: left out.
const MANGA_TYPES = {
  "Manga": ["manga", "JP", "MANGA"],
  "One-shot": ["manga", "JP", "ONE_SHOT"],
  "Manhwa": ["manga", "KR", "MANGA"],
  "Manhua": ["manga", "CN", "MANGA"],
  "Light Novel": ["novel", "JP", "NOVEL"],
  "Novel": ["novel", null, "NOVEL"], // Korean and Chinese web novels mostly; MAL doesn't say which
};
const ANIME_FORMATS = { "TV": "TV", "TV Special": "SPECIAL", "Movie": "MOVIE", "OVA": "OVA", "ONA": "ONA", "Special": "SPECIAL", "Music": "MUSIC" };
const NOT_YET = /not yet/i; // "Not yet aired", "Not yet published"
const FINISHED = /^finished/i;

// one Jikan anime or manga → VoidPop's item shape (or null for what VoidPop doesn't track)
export function fromJikan(d, type) {
  if (!d?.mal_id) return null;
  let kind = "anime", country = null, format = ANIME_FORMATS[d.type] || null;
  if (type === "manga") {
    const t = MANGA_TYPES[d.type];
    if (!t) return null;
    [kind, country, format] = t;
  }
  const from = (type === "anime" ? d.aired?.from : d.published?.from) || null;
  const genres = (d.genres || []).map((g) => g?.name).filter(Boolean);
  return {
    id: null, idMal: d.mal_id, source: "mal", kind,
    segment: type === "anime" ? "anime" : "manga",
    title: d.title_english || d.title || "",
    altTitle: d.title_english && d.title && d.title !== d.title_english ? d.title : null,
    image: d.images?.jpg?.large_image_url || d.images?.jpg?.image_url || null,
    imageSmall: d.images?.jpg?.image_url || null,
    date: from ? from.slice(0, 10) : null,
    dateLabel: null,
    genres, genre: genres[0] || (kind === "anime" ? "Anime" : kind === "novel" ? "Novel" : "Manga"),
    overview: d.synopsis || "",
    url: d.url || null,
    unreleased: NOT_YET.test(d.status || ""),
    finished: FINISHED.test(d.status || ""),
    format, country,
    score: typeof d.score === "number" ? d.score : null,
    episodes: d.episodes ?? null,
    chapters: d.chapters ?? null,
  };
}

const list = (j, type) => (Array.isArray(j?.data) ? j.data : []).map((d) => fromJikan(d, type)).filter(Boolean);

// → { anime, manga, novel, people: [] } like searchAniList, or null when MAL couldn't answer either.
// Two requests at most (anime; manga + novels together, sorted out by type). People aren't searched: a MAL person
// can't open VoidPop's person page, which is AniList's.
export async function searchMal(search, { kinds = ["anime", "manga", "novel"], perPage = 8 } = {}) {
  const q = encodeURIComponent(String(search).trim());
  const wantAnime = kinds.includes("anime");
  const wantBooks = kinds.includes("manga") || kinds.includes("novel");
  const [a, m] = await Promise.all([
    wantAnime ? jikanGet(`anime?q=${q}&limit=${Math.min(perPage, 25)}&sfw=true`) : null,
    // manga and novels share one list on MAL: ask for more so both kinds get their share
    wantBooks ? jikanGet(`manga?q=${q}&limit=${Math.min(perPage * 2, 25)}&sfw=true`) : null,
  ]);
  if ((wantAnime && !a) && (!wantBooks || !m)) return null; // MAL didn't answer at all
  if (!wantAnime && wantBooks && !m) return null;
  const books = list(m, "manga");
  return {
    anime: wantAnime ? list(a, "anime").slice(0, perPage) : [],
    manga: kinds.includes("manga") ? books.filter((x) => x.kind === "manga").slice(0, perPage) : [],
    novel: kinds.includes("novel") ? books.filter((x) => x.kind === "novel").slice(0, perPage) : [],
    people: [],
  };
}

// A MAL result → the same title on AniList (what VoidPop's pages need), or null if AniList doesn't have it.
// Throws AniListBusyError when AniList can't answer yet (the screen keeps Voidmon searching and tries again).
export async function resolveMalItem(item) {
  if (!item || item.source !== "mal") return item;
  const found = await fetchByMalIds(item.segment, [item.idMal], { urgent: true });
  return found[item.idMal] || null;
}
