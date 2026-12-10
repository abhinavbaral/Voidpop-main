// FILE: shared/api/anilist.js — the AniList client: every request to AniList (browse, search, details, countdowns) goes through here. NOT shared/sync/anilist.js, which is the two-way list sync.
// AniList GraphQL — anime + manga. Free, NO KEY.
// Supports: countryOfOrigin toggles, seasons, trending, airing schedule,
// upcoming (unreleased) titles, and per-title details (trailer + related seasons).

import { CRUNCHYROLL_AOTY } from "../features/awards.js";
import { officialYouTube } from "../features/officialYouTube.js";
import { readingLinks } from "../features/readLinks.js";
import { formatDateParts } from "../lib/format.js";
import { airingPassedSince } from "../features/nextEpisode.js";
import { settleNextEpisodes } from "./airingSources.js";
import { cacheKey, cacheGet, cachePut, isDeviceOnline, noteSavedShown } from "./cache.js";
import { createLimiter, AniListBusyError } from "./rateLimit.js";
export { AniListBusyError } from "./rateLimit.js";
export { onNetState, cacheClear, cacheSize, setDeviceOnline, isDeviceOnline } from "./cache.js";

const URL = "https://graphql.anilist.co";

export const SORTS = [
  { key: "popular", label: "Popular" },
  { key: "trending", label: "Trending" },
  { key: "loved", label: "Most loved" }, // AniList favourites: how many people favourited it, not a score
  { key: "newest", label: "Newest" },
  { key: "oldest", label: "Oldest" },
];

const sortMap = {
  popular: "POPULARITY_DESC",
  trending: "TRENDING_DESC",
  loved: "FAVOURITES_DESC",
  newest: "START_DATE_DESC",
  oldest: "START_DATE",
};

export const SEASONS = ["winter", "spring", "summer", "fall"];

// Every genre and (non-adult) tag AniList has, so a filter is only used with a name AniList knows.
// → { genres: [...], tags: [...] }. Saved like other requests, so it's fetched rarely.
export async function fetchFilterNames() {
  const d = await gql("query { GenreCollection MediaTagCollection { name isAdult } }", {});
  return { genres: d.GenreCollection || [], tags: (d.MediaTagCollection || []).filter((x) => !x.isAdult).map((x) => x.name) };
}

// AniList's genre list (its adult genre left out)
export const GENRES = [
  "Action", "Adventure", "Comedy", "Drama", "Ecchi", "Fantasy", "Horror", "Mahou Shoujo", "Mecha", "Music",
  "Mystery", "Psychological", "Romance", "Sci-Fi", "Slice of Life", "Sports", "Supernatural", "Thriller",
];

export const ANIME_ORIGINS = [
  { key: "", label: "All" },
  { key: "JP", label: "Japanese Anime" },
  { key: "KR", label: "Korean Animation" },
  { key: "CN", label: "Chinese Donghua" },
  { key: "TW", label: "Taiwanese Animation" },
];

// light novels from Japan, web novels from Korea, China and Taiwan
export const NOVEL_ORIGINS = [
  { key: "", label: "All" },
  { key: "JP", label: "Light novels" },
  { key: "KR", label: "Korean web novels" },
  { key: "CN", label: "Chinese web novels" },
  { key: "TW", label: "Taiwanese web novels" },
];

export const MANGA_ORIGINS = [
  { key: "", label: "All" },
  { key: "JP", label: "Japanese Manga" },
  { key: "KR", label: "Korean Manhwa" },
  { key: "CN", label: "Chinese Manhua" },
  { key: "TW", label: "Taiwanese Manhua" },
];

const stripHtml = (s) => (s || "").replace(/<[^>]+>/g, "").trim();

const MEDIA_FIELDS = `
  id
  title { english romaji }
  coverImage { large extraLarge color }
  bannerImage
  startDate { year month day }
  endDate { year month day }
  genres
  description(asHtml: false)
  siteUrl
  status
  format
  countryOfOrigin
  duration
  popularity
  trending
  averageScore
  favourites
`;

// Creator line: animation studio for anime, mangaka for manga. Requested only
// for the matching type to keep AniList's query-complexity score down.
const CREATOR_FIELDS = {
  anime: `studios(isMain: true) { nodes { name } } episodes idMal nextAiringEpisode { episode airingAt }`,
  manga: `staff(perPage: 6, sort: [RELEVANCE]) { edges { role node { name { full } } } } chapters`,
};
const fieldsFor = (segment) => `${MEDIA_FIELDS} ${CREATOR_FIELDS[segment] || ""}`;

// "Story & Art" → one mangaka; separate "Story" + "Art" → "Chugong & DUBU".
function mangakaOf(m) {
  const edges = m.staff?.edges || [];
  const pick = (re) => edges.filter((e) => re.test(e.role || "")).map((e) => e.node?.name?.full).filter(Boolean);
  const both = pick(/^(original )?(story ?& ?art|creator)/i);
  if (both.length) return both[0];
  const names = [...new Set([...pick(/^(original )?story/i).slice(0, 1), ...pick(/^art/i).slice(0, 1)])];
  return names.length ? names.join(" & ") : null;
}

const pad = (n) => String(n).padStart(2, "0");

function normalize(m, segment) {
  const d = m.startDate;
  return {
    id: m.id,
    segment,
    title: m.title.english || m.title.romaji,
    // the Japanese (romaji) title, when it's different: "Re:Zero kara Hajimeru Isekai Seikatsu"
    altTitle: m.title.english && m.title.romaji && m.title.romaji !== m.title.english ? m.title.romaji : null,
    image: m.coverImage?.extraLarge || m.coverImage?.large,
    // smaller copy: posters fall back to it when the big one fails to load
    imageSmall: m.coverImage?.large || null,
    color: m.coverImage?.color || null, // the cover's main colour (tints its page)
    banner: m.bannerImage || null,
    // zero-pad: "2013-4-7" is not ISO, so new Date() returns Invalid Date
    // (shows up as "NaN" years) — "2013-04-07" parses everywhere.
    date: d && d.year ? `${d.year}-${pad(d.month || 1)}-${pad(d.day || 1)}` : null,
    dateLabel: formatDateParts(d?.year, d?.month, d?.day),
    // when it finished airing (the last episode's day); null while airing / unknown.
    // "You're watching" and the Schedule use it (see store.js, pastWrapUp)
    endDate: m.endDate?.year ? `${m.endDate.year}-${pad(m.endDate.month || 12)}-${pad(m.endDate.day || 28)}` : null,
    creator: segment === "manga" ? mangakaOf(m) : m.studios?.nodes?.[0]?.name || null,
    genres: m.genres || [],
    genre: m.genres?.[0] || (segment === "anime" ? "Anime" : "Manga"),
    overview: stripHtml(m.description),
    url: m.siteUrl,
    unreleased: m.status === "NOT_YET_RELEASED",
    finished: m.status === "FINISHED",
    format: m.format || null, // TV, TV_SHORT, ONA, MOVIE, OVA, SPECIAL… / MANGA, NOVEL, ONE_SHOT
    country: m.countryOfOrigin || null, // JP, KR, CN, TW (sorts titles into Library kinds)
    duration: m.duration ?? null, // minutes per episode (anime)
    // hype: people with it on their AniList list, and recent list activity
    popularity: m.popularity ?? null,
    trending: m.trending ?? null,
    // AniList's average score out of 10 (8.6), and how many made it a favourite
    score: m.averageScore ? m.averageScore / 10 : null,
    favourites: m.favourites ?? null,
    // anime only: total episodes (null while unknown) and the next one to air
    episodes: m.episodes ?? null,
    // manga only: total chapters (null while still publishing)
    chapters: m.chapters ?? null,
    nextEpisode: m.nextAiringEpisode
      ? { episode: m.nextAiringEpisode.episode, airingAt: m.nextAiringEpisode.airingAt }
      : null,
    // the MyAnimeList id: lets the countdown be checked against other schedules (see airingSources.js)
    idMal: m.idMal ?? null,
  };
}

// How every AniList request is made:
//  1. An answer saved in the last few minutes is reused (AniList allows only
//     ~30–90 requests a minute, and several screens ask the same things).
//  2. The same request already on its way is shared, not sent twice.
//  3. Offline (the device says so): saved answer straight away, no waiting.
//  4. Every request goes through the budget in rateLimit.js (AniList allows 30 a minute and answers "too many"
//     with a one-minute timeout). Refused: nothing is sent until the timeout is over; a retry inside it can't work.
//  5. Still failing: the last saved answer, quietly. Only a real lack of
//     internet shows the Offline banner (see cache.js).
// AniList's own errors (user not found, private list…) are real answers and
// are passed through, not replaced by old data.
const FRESH_MS = 3 * 60 * 1000;
const inflight = new Map();
let limiter = createLimiter();

// Tests replace the budget (they send hundreds of requests to a fake AniList); the app and the site never call this.
export function configureAniListLimit(opts) { limiter = createLimiter(opts); }

// urgent: you are waiting for this one right now (search, a title you opened). It may use the last few requests
// of the minute, and it fails fast with AniListBusyError instead of waiting long.
async function gql(query, variables, { save = true, token = null, urgent = false } = {}) {
  const body = JSON.stringify({ query, variables });
  // signed-in requests (your own lists, changes) are never cached or shared
  if (token) return request(body, null, false, token, true);
  const k = cacheKey(body);
  if (save) {
    const saved = await cacheGet(k);
    if (saved) {
      // A countdown inside it that ran out AFTER it was saved is wrong now (the episode has aired and AniList has moved
      // on), so it is never served as a fresh answer: ask again. Offline there is nothing better, and fetchNextEpisodes
      // turns such a countdown into a weekly estimate instead of "Aired".
      const outdated = airingPassedSince(saved.data, saved.at);
      if (!outdated ? Date.now() - saved.at < FRESH_MS || !isDeviceOnline() : !isDeviceOnline()) {
        noteSavedShown(saved.at);
        return saved.data;
      }
    }
  }
  if (!isDeviceOnline()) throw new Error("You're offline, and this hasn't been saved yet.");
  if (inflight.has(k)) return inflight.get(k);
  const p = request(body, k, save, null, urgent).finally(() => inflight.delete(k));
  inflight.set(k, p);
  return p;
}

// → { status, headers, json }. The 15-second limit covers reading the answer too, not only its first bytes.
async function post(body, token) {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl && setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(URL, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body,
      signal: ctrl?.signal,
    });
    const json = res.status === 429 || res.status === 401 || res.status >= 500 ? null : await res.json();
    return { status: res.status, headers: res.headers, json };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// thrown when AniList rejects the sign-in (expired or revoked)
export class AniListAuthError extends Error {}

async function request(body, k, save, token = null, urgent = false) {
  let json;
  try {
    await limiter.take(urgent);
    const res = await post(body, token);
    if (res.status === 429) throw new AniListBusyError(limiter.refused(res.headers?.get?.("Retry-After")));
    if (res.status === 401) throw new AniListAuthError("Your AniList sign-in has expired. Sign in again.");
    if (res.status >= 500) throw new Error(`The server is busy (${res.status}). Try again in a minute.`);
    json = res.json;
  } catch (err) {
    if (err instanceof AniListAuthError) throw err;
    const saved = save ? await cacheGet(k) : null;
    if (saved) {
      noteSavedShown(saved.at);
      return saved.data;
    }
    throw err;
  }
  if (json.errors) {
    const msg = json.errors[0].message || "Server error";
    if (token && /invalid token|unauthori[sz]ed|expired/i.test(msg)) throw new AniListAuthError("Your AniList sign-in has expired. Sign in again.");
    throw new Error(msg);
  }
  if (save) cachePut(k, json.data);
  return json.data;
}

// Browse/search list. opts: { page, sort, search, origin, season, year, unreleasedOnly }
// segment: "anime", "manga" (manga, manhwa, manhua; no novels) or "novel"
// (light and web novels). Novels are type MANGA on AniList, so their items
// come back with segment "manga" and track like manga.
export async function fetchAniList(segment, opts = {}) {
  const novel = segment === "novel";
  const kind = novel ? "manga" : segment;
  const {
    page = 1, sort = "popular", search = "", origin = "",
    season = "", year = null, unreleasedOnly = false, perPage = 24, genre = "", tag = "", urgent = false,
  } = opts;

  const args = ["type: $type", "isAdult: false", "sort: $sort"];
  if (novel) args.push("format_in: [NOVEL]");
  else if (kind === "manga") args.push("format_not_in: [NOVEL]");
  const varDefs = ["$page: Int", "$perPage: Int", "$type: MediaType", "$sort: [MediaSort]"];
  const variables = {
    page, perPage,
    type: segment === "anime" ? "ANIME" : "MANGA",
    sort: [search ? "SEARCH_MATCH" : sortMap[sort] || "POPULARITY_DESC"],
  };

  if (search) { varDefs.push("$search: String"); args.push("search: $search"); variables.search = search; }
  if (origin) { varDefs.push("$country: CountryCode"); args.push("countryOfOrigin: $country"); variables.country = origin; }
  if (unreleasedOnly) { args.push("status: NOT_YET_RELEASED"); }
  if (genre) { varDefs.push("$genre: String"); args.push("genre: $genre"); variables.genre = genre; }
  // tagMinimumRank: without it AniList matches a tag at ANY strength, so a show
// with one voter-added "Isekai" tag (like Fullmetal Alchemist: Brotherhood)
// lands in Isekai Heaven. 60 keeps only shows the tag really describes.
  if (tag) { varDefs.push("$tag: String"); args.push("tag: $tag", "tagMinimumRank: 60"); variables.tag = tag; }
  if (segment === "anime" && season) {
    varDefs.push("$season: MediaSeason", "$seasonYear: Int");
    args.push("season: $season", "seasonYear: $seasonYear");
    variables.season = season.toUpperCase();
    variables.seasonYear = year || new Date().getFullYear();
  }

  const query = `query (${varDefs.join(", ")}) {
    Page(page: $page, perPage: $perPage) {
      pageInfo { hasNextPage }
      media(${args.join(", ")}) { ${fieldsFor(kind)} }
    }
  }`;

  const data = await gql(query, variables, { urgent });
  return {
    items: data.Page.media.map((m) => normalize(m, kind)),
    hasMore: data.Page.pageInfo.hasNextPage,
  };
}

// Your AniList lists, by username. Public lists need no key or login.
// Returns [{ status, progress, updatedAt, item }] for anime and manga.
// Light fields only (a big list can be 1,000+ titles); a title's synopsis and
// creator load the first time its page is opened (item.partial).
const LIST_FIELDS = `
  id title { english romaji } coverImage { large extraLarge color } bannerImage
  startDate { year month day } endDate { year month day } genres siteUrl status format countryOfOrigin duration
  episodes chapters nextAiringEpisode { episode airingAt }
`;
// Pass a username (public lists), or { userId, token } when signed in (then
// private lists work too, and each entry's AniList list id comes back for sync).
export async function fetchAniListUserList(who) {
  const byName = typeof who === "string";
  const userName = byName ? who : "";
  const query = `query (${byName ? "$user: String" : "$userId: Int"}, $type: MediaType, $chunk: Int) {
    MediaListCollection(${byName ? "userName: $user" : "userId: $userId"}, type: $type, chunk: $chunk, perChunk: 500) {
      hasNextChunk
      lists { isCustomList entries { id status progress updatedAt media { ${LIST_FIELDS} } } }
    }
  }`;
  const out = [];
  for (const segment of ["anime", "manga"]) {
    for (let chunk = 1; chunk <= 20; chunk++) {
      let data;
      try {
        const type = segment === "anime" ? "ANIME" : "MANGA";
        data = byName
          ? await gql(query, { user: userName.trim(), type, chunk }, { save: false })
          : await gql(query, { userId: who.userId, type, chunk }, { token: who.token });
      } catch (e) {
        if (e instanceof AniListAuthError) throw e;
        const msg = String(e.message || "");
        if (/not found/i.test(msg)) throw new Error(`No AniList user called "${userName.trim()}".`);
        if (/private/i.test(msg)) throw new Error("That AniList profile is private. Make your lists public in AniList settings, import, then switch it back.");
        throw new Error("Couldn't reach AniList. Check your connection and try again.");
      }
      const col = data.MediaListCollection;
      // custom lists repeat titles that are already in the status lists
      col.lists.filter((l) => !l.isCustomList).forEach((l) =>
        l.entries.forEach((en) => out.push({
          listId: en.id, status: en.status, progress: en.progress, updatedAt: en.updatedAt,
          item: { ...normalize(en.media, segment), partial: true },
        }))
      );
      if (!col.hasNextChunk) break;
    }
  }
  return out;
}

/* ---------- signed-in AniList (sync) ---------- */

export async function fetchViewer(token) {
  const data = await gql(`query { Viewer { id name avatar { medium } } }`, {}, { token });
  return { id: data.Viewer.id, name: data.Viewer.name, avatar: data.Viewer.avatar?.medium || null };
}

// Create or update your AniList entry. Returns its list id.
export async function saveListEntry(token, mediaId, status, progress) {
  const data = await gql(
    `mutation ($mediaId: Int, $status: MediaListStatus, $progress: Int) {
      SaveMediaListEntry(mediaId: $mediaId, status: $status, progress: $progress) { id }
    }`,
    { mediaId: Number(mediaId), status, progress },
    { token }
  );
  return data.SaveMediaListEntry.id;
}

// Remove from your AniList list. listId unknown? It's looked up first.
export async function deleteListEntry(token, { listId, userId, mediaId }) {
  let id = listId;
  if (!id) {
    try {
      const data = await gql(`query ($u: Int, $m: Int) { MediaList(userId: $u, mediaId: $m) { id } }`,
        { u: userId, m: Number(mediaId) }, { token });
      id = data.MediaList?.id;
    } catch (e) {
      if (e instanceof AniListAuthError) throw e;
      if (/not found/i.test(e.message)) return; // not on AniList: nothing to delete
      throw e;
    }
  }
  if (!id) return;
  await gql(`mutation ($id: Int) { DeleteMediaListEntry(id: $id) { deleted } }`, { id }, { token });
}

// Newest anime added to AniList that haven't started yet = new announcements.
// (AniList gives each new title the next id, so highest id = most recent.)
export async function fetchNewlyAnnounced(perPage = 50) {
  const query = `query ($perPage: Int) {
    Page(perPage: $perPage) {
      media(type: ANIME, status: NOT_YET_RELEASED, isAdult: false, sort: [ID_DESC]) { ${fieldsFor("anime")} }
    }
  }`;
  const data = await gql(query, { perPage });
  return data.Page.media.map((m) => normalize(m, "anime"));
}

// Earlier seasons of an anime: follows AniList's PREQUEL links back
// (S3 → S2 → S1). Only TV / TV short / ONA seasons are returned; movies and
// specials in between are walked through but not returned.
export const SEASON_FORMATS = new Set(["TV", "TV_SHORT", "ONA"]);
export async function fetchEarlierSeasons(id) {
  const query = `query ($id: Int) {
    Media(id: $id, type: ANIME) {
      relations { edges { relationType node { type ${LIST_FIELDS} studios(isMain: true) { nodes { name } } } } }
    }
  }`;
  const out = [];
  const seen = new Set([Number(id)]);
  let frontier = [Number(id)];
  for (let depth = 0; depth < 8 && frontier.length; depth++) {
    const nextFrontier = [];
    for (const mid of frontier) {
      const data = await gql(query, { id: mid });
      (data.Media?.relations?.edges || [])
        .filter((e) => e.relationType === "PREQUEL" && e.node.type === "ANIME" && !seen.has(e.node.id))
        .forEach((e) => {
          seen.add(e.node.id);
          nextFrontier.push(e.node.id);
          if (SEASON_FORMATS.has(e.node.format)) out.push({ ...normalize(e.node, "anime"), partial: true });
        });
    }
    frontier = nextFrontier;
  }
  return out;
}

// Anime of the Year: the best-rated anime of each year (among ones enough
// people watched), all years in ONE request using GraphQL aliases.
export async function fetchAnimeOfTheYear() {
  const light = `${LIST_FIELDS} studios(isMain: true) { nodes { name } } averageScore`;
  const pick = (w, m) => (m ? { ...normalize(m, "anime"), partial: true, awardYear: w.year, award: "Crunchyroll Anime Awards" } : null);
  const one = async (w) => {
    const q = w.id
      ? `query { Media(id: ${Number(w.id)}, type: ANIME) { ${light} } }`
      : `query ($s: String) { Media(search: $s, type: ANIME) { ${light} } }`;
    try { return pick(w, (await gql(q, w.id ? {} : { s: w.search })).Media); } catch { return null; }
  };
  const byId = CRUNCHYROLL_AOTY.filter((w) => w.id);
  let found = {};
  try {
    // one request for all the known ids
    const data = await gql(`query { ${byId.map((w) => `a${w.year}: Media(id: ${Number(w.id)}, type: ANIME) { ${light} }`).join(" ")} }`, {});
    byId.forEach((w) => { found[w.year] = pick(w, data[`a${w.year}`]); });
  } catch { found = {}; } // one bad id fails the whole request: fall back to one by one
  const out = await Promise.all(CRUNCHYROLL_AOTY.map((w) => found[w.year] || one(w)));
  return out.filter(Boolean);
}

// Trending anime covers for the welcome screen's poster wall: [{ id, uri, color }].
// Adult titles are left out (isAdult: false). Not cached here: the screen keeps
// its own copy of the downloaded images.
export async function fetchCoverPool(count = 15) {
  const data = await gql(
    `query { Page(perPage: 30) { media(type: ANIME, sort: TRENDING_DESC, isAdult: false) { id coverImage { extraLarge color } } } }`,
    {},
    { save: false },
  );
  return (data.Page.media || [])
    .filter((m) => m.coverImage?.extraLarge)
    .slice(0, count)
    .map((m) => ({ id: m.id, uri: m.coverImage.extraLarge, color: m.coverImage.color || null }));
}

// Anime starting between two dates (YYYYMMDD numbers), for the Upcoming calendar
// and "Latest premieres". sort: START_DATE or START_DATE_DESC.
export async function fetchPremieres(from, to, { sort = "START_DATE", status = null, pages = 3 } = {}) {
  const query = `query ($page: Int, $from: FuzzyDateInt, $to: FuzzyDateInt, $sort: [MediaSort]${status ? ", $status: MediaStatus" : ""}) {
    Page(page: $page, perPage: 25) {
      pageInfo { hasNextPage }
      media(type: ANIME, isAdult: false, startDate_greater: $from, startDate_lesser: $to, sort: $sort${status ? ", status: $status" : ""}) { ${fieldsFor("anime")} }
    }
  }`;
  const out = [];
  for (let page = 1; page <= pages; page++) {
    const data = await gql(query, { page, from, to, sort: [sort], ...(status ? { status } : {}) });
    out.push(...data.Page.media.map((m) => normalize(m, "anime")));
    if (!data.Page.pageInfo.hasNextPage) break;
  }
  return out;
}

// Sequels (next seasons) of many anime at once: { id -> [sequel items] }.
// Light fields for the sequels (no synopsis): their page fills in when opened.
export async function fetchSequels(ids) {
  const query = `query ($ids: [Int]) {
    Page(perPage: 10) {
      media(id_in: $ids, type: ANIME) {
        id
        relations { edges { relationType node { type ${LIST_FIELDS} studios(isMain: true) { nodes { name } } } } }
      }
    }
  }`;
  const out = {};
  for (let i = 0; i < ids.length; i += 10) {
    const data = await gql(query, { ids: ids.slice(i, i + 10).map(Number) });
    data.Page.media.forEach((m) => {
      out[m.id] = (m.relations?.edges || [])
        .filter((e) => e.relationType === "SEQUEL" && e.node.type === "ANIME")
        .map((e) => ({ ...normalize(e.node, "anime"), partial: true }));
    });
    ids.slice(i, i + 10).forEach((id) => { if (!out[id]) out[id] = []; });
  }
  return out;
}

// "If you liked this": AniList's community recommendations for one title,
// best-rated first. Free, no key.
export async function fetchRecommendations(segment, id, perPage = 12) {
  const query = `query ($id: Int, $type: MediaType, $perPage: Int) {
    Media(id: $id, type: $type) {
      recommendations(sort: [RATING_DESC], perPage: $perPage) {
        nodes { mediaRecommendation { ${fieldsFor(segment)} } }
      }
    }
  }`;
  const data = await gql(query, { id: Number(id), type: segment === "anime" ? "ANIME" : "MANGA", perPage });
  return (data.Media?.recommendations?.nodes || [])
    .map((n) => n.mediaRecommendation)
    .filter(Boolean)
    .map((m) => normalize(m, segment));
}

// One title by id — used when a Detail page is opened from a URL.
export async function fetchAniListItem(segment, id) {
  const query = `query ($id: Int, $type: MediaType) {
    Media(id: $id, type: $type) { ${fieldsFor(segment)} }
  }`;
  const data = await gql(query, {
    id: Number(id), type: segment === "anime" ? "ANIME" : "MANGA",
  }, { urgent: true }); // a title you opened
  return data.Media ? normalize(data.Media, segment) : null;
}

// Detail: trailer, where to watch/read, related entries (sequels/prequels = other seasons)
export async function fetchAniListDetail(segment, id) {
  const query = `query ($id: Int, $type: MediaType) {
    Media(id: $id, type: $type) {
      trailer { id site }
      idMal siteUrl
      format countryOfOrigin
      source(version: 3)
      title { english romaji }
      tags { name rank category isMediaSpoiler isGeneralSpoiler }
      streamingEpisodes { title thumbnail url site }
      characters(sort: [ROLE, RELEVANCE, ID], perPage: 16) {
        edges {
          role
          node { id name { full native } image { medium } }
          voiceActors(language: JAPANESE, sort: [RELEVANCE, ID]) { id name { full native } image { medium } }
        }
      }
      staff(sort: [RELEVANCE, ID], perPage: 12) {
        edges { role node { id name { full native } image { medium } } }
      }
      externalLinks { site url type language color notes isDisabled }
      relations {
        edges {
          relationType
          node { type countryOfOrigin chapters ${fieldsFor(segment)} }
        }
      }
    }
  }`;
  const data = await gql(query, {
    id: Number(id), type: segment === "anime" ? "ANIME" : "MANGA",
  }, { urgent: true }); // the page you are looking at

  const trailer =
    data.Media.trailer?.site === "youtube" ? data.Media.trailer.id : null;

  const wanted = ["SEQUEL", "PREQUEL", "SIDE_STORY", "ALTERNATIVE", "PARENT"];
  const related = (data.Media.relations?.edges || [])
    .filter(
      (e) =>
        wanted.includes(e.relationType) &&
        e.node.type === (segment === "anime" ? "ANIME" : "MANGA")
    )
    .map((e) => ({
      relation: e.relationType,
      item: normalize(e.node, segment),
    }));

  const m = data.Media;
  const read = segment === "manga" ? readingLinks(m.externalLinks, { title: m.title?.english || m.title?.romaji, country: m.countryOfOrigin }) : null;
  return {
    trailer, related,
    // what it is, for a saved copy that didn't know yet (its sub-kind: Korean animation, Manhwa, Web novel…)
    kinds: { format: m.format || null, country: m.countryOfOrigin || null },
    ...castAndCrew(m, segment),
    // anime: official episode list (title, thumbnail, link) from streaming services
    episodes: segment === "anime" ? episodeList(m.streamingEpisodes) : [],
    // anime: what it's adapted from, with a link when that's a manga/manhwa/novel on AniList
    source: segment === "anime" ? sourceInfo(m.source, m.relations?.edges || []) : null,
    whereToWatch: watchLinks(m.externalLinks),
    whereToYouTube: officialYouTube(m.externalLinks),
    // manga: official readers, stores, or search boxes (shared/features/readLinks.js)
    whereToRead: read,
    // official site, socials, and the title's AniList / MyAnimeList pages
    // (for manga, minus anything already under Where to read)
    links: otherLinks(m.externalLinks, {
      segment, idMal: m.idMal, siteUrl: m.siteUrl,
      exclude: read ? [...read.read, ...read.buy].map((l) => l.url) : [],
    }),
  };
}

// Characters (with their Japanese voice actor, for anime), staff, and themes.
// Themes are AniList's tags: non-spoiler ones that fit the title well (rank
// 60+ out of 100), best-fitting first. AniList has no trivia.
function castAndCrew(m, segment) {
  const person = (n) => (n ? { id: n.id, name: n.name?.full || n.name?.native || "", native: n.name?.native || null, image: n.image?.medium || null } : null);
  const characters = (m.characters?.edges || []).filter((e) => e.node).map((e) => ({
    ...person(e.node),
    role: e.role === "MAIN" ? "Main" : e.role === "SUPPORTING" ? "Supporting" : "Background",
    voice: segment === "anime" ? person(e.voiceActors?.[0]) : null,
  }));
  const staff = (m.staff?.edges || []).filter((e) => e.node).map((e) => ({ ...person(e.node), role: e.role || "" }));
  const themes = (m.tags || [])
    .filter((t) => !t.isMediaSpoiler && !t.isGeneralSpoiler && (t.rank ?? 0) >= 60 && !/^Sexual Content|^Explicit/.test(t.category || ""))
    .sort((a, b) => b.rank - a.rank)
    .slice(0, 12)
    .map((t) => ({ name: t.name, rank: t.rank }));
  return { characters, staff, themes };
}

// Official episodes AniList lists from streaming services ("Episode 3 - The
// Title", thumbnail, link to the legal stream). Numbered when the title says so.
export function episodeList(list) {
  const seen = new Set();
  return (list || [])
    .filter((e) => e?.url && !seen.has(e.url) && seen.add(e.url))
    .map((e) => {
      const title = String(e.title ?? "");
      const m = /episode\s*(\d+)/i.exec(title);
      const number = m ? Number(m[1]) : null;
      const name = title.replace(/^episode\s*\d+\s*[-:–]\s*/i, "").trim();
      return { number, name: name || title, thumbnail: e.thumbnail || null, url: e.url, site: e.site || "" };
    })
    .sort((a, b) => (a.number ?? 1e9) - (b.number ?? 1e9));
}

// Search people (voice actors, directors, mangaka…) by name, most-favourited
// first: [{ id, name, native, image, occupations }]
export async function fetchPeople(search, perPage = 10, { urgent = false } = {}) {
  const query = `query ($search: String, $perPage: Int) {
    Page(perPage: $perPage) {
      staff(search: $search, sort: [SEARCH_MATCH, FAVOURITES_DESC]) { id name { full native } image { medium } primaryOccupations }
    }
  }`;
  const data = await gql(query, { search, perPage }, { urgent });
  return (Array.isArray(data.Page?.staff) ? data.Page.staff : []).filter(Boolean).map(personRow);
}
const personRow = (p) => ({
  id: p.id, name: p.name?.full || p.name?.native || "", native: p.name?.native || null,
  image: p.image?.medium || null, occupations: Array.isArray(p.primaryOccupations) ? p.primaryOccupations : [],
});

// The Search screen, as ONE request: anime, manga (manhwa, manhua), novels and people together, where four
// separate requests used to use up AniList's 30-a-minute in a few keystrokes. kinds: which of the four to look
// for. → { anime: [...], manga: [...], novel: [...], people: [...] } (an empty list for a kind not asked for).
// Urgent: a busy AniList fails fast (AniListBusyError) instead of keeping the spinner up.
// If AniList refuses the combined query itself (too complex), the kinds are asked for one by one.
export const SEARCH_KINDS = ["anime", "manga", "novel", "people"];
export async function searchAniList(search, { kinds = SEARCH_KINDS, perPage = 8 } = {}) {
  const want = SEARCH_KINDS.filter((k) => kinds.includes(k));
  const page = (alias, inner) => `${alias}: Page(perPage: $perPage) { ${inner} }`;
  const media = (type, extra, kind) => `media(type: ${type}, search: $search, isAdult: false, sort: [SEARCH_MATCH]${extra}) { ${fieldsFor(kind)} }`;
  const parts = {
    anime: page("anime", media("ANIME", "", "anime")),
    manga: page("manga", media("MANGA", ", format_not_in: [NOVEL]", "manga")),
    novel: page("novel", media("MANGA", ", format_in: [NOVEL]", "manga")),
    people: page("people", "staff(search: $search, sort: [SEARCH_MATCH, FAVOURITES_DESC]) { id name { full native } image { medium } primaryOccupations }"),
  };
  const out = { anime: [], manga: [], novel: [], people: [] };
  if (!want.length) return out;
  let data;
  try {
    data = await gql(`query ($search: String, $perPage: Int) { ${want.map((k) => parts[k]).join(" ")} }`, { search, perPage }, { urgent: true });
  } catch (err) {
    if (err instanceof AniListBusyError || !isDeviceOnline() || !/complex|max|limit|parse|syntax|unknown/i.test(err.message || "")) throw err;
    // AniList wouldn't take them together: one at a time (still urgent, still within the budget)
    const one = await Promise.all(want.map((k) => (k === "people"
      ? fetchPeople(search, perPage, { urgent: true })
      : fetchAniList(k, { search, perPage, urgent: true }).then((r) => r.items))));
    want.forEach((k, i) => { out[k] = one[i]; });
    return out;
  }
  for (const k of want) {
    const list = Array.isArray(data[k]?.[k === "people" ? "staff" : "media"]) ? data[k][k === "people" ? "staff" : "media"] : [];
    out[k] = k === "people" ? list.filter(Boolean).map(personRow) : list.map((m) => normalize(m, k === "anime" ? "anime" : "manga"));
  }
  return out;
}

// A voice actor's or staff member's page: who they are, and what they worked
// on — characters they voiced (newest first) and staff roles.
export async function fetchPerson(id) {
  const light = `id type ${LIST_FIELDS}`;
  const query = `query ($id: Int) {
    Staff(id: $id) {
      id name { full native } image { large } primaryOccupations languageV2
      characterMedia(sort: [START_DATE_DESC], perPage: 40) {
        edges { characterRole characters { id name { full } image { medium } } node { ${light} } }
      }
      staffMedia(sort: [START_DATE_DESC], perPage: 30) {
        edges { staffRole node { ${light} } }
      }
    }
  }`;
  const s = (await gql(query, { id: Number(id) })).Staff;
  if (!s) return null;
  const seg = (n) => (n.type === "MANGA" ? "manga" : "anime");
  const roles = (s.characterMedia?.edges || []).filter((e) => e?.node).flatMap((e) => (Array.isArray(e.characters) ? e.characters : []).filter(Boolean).map((c) => ({
    character: { id: c.id, name: c.name?.full || "", image: c.image?.medium || null },
    role: e.characterRole === "MAIN" ? "Main" : e.characterRole === "SUPPORTING" ? "Supporting" : "Background",
    item: normalize(e.node, seg(e.node)),
  })));
  const work = (s.staffMedia?.edges || []).filter((e) => e?.node).map((e) => ({ role: e.staffRole || "", item: normalize(e.node, seg(e.node)) }));
  return {
    id: s.id, name: s.name?.full || "", native: s.name?.native || null, image: s.image?.large || null,
    occupations: s.primaryOccupations || [], language: s.languageV2 || null, roles, work,
  };
}

// Watch order for a whole franchise, from the first entry to the last, no
// matter which entry you start from: follows AniList's prequel / sequel / side
// story / parent links outwards (at most 15 steps, 120 titles), anime only,
// recaps and remakes left out. Sorted by release date, which is the usual
// watch order. Each entry gets a label: Season 1, Season 2, Movie 1, Special…
const ORDER_LINKS = new Set(["PREQUEL", "SEQUEL", "SIDE_STORY", "PARENT"]);
export async function fetchWatchOrder(id) {
  const light = `id type ${LIST_FIELDS} relations { edges { relationType node { id type format } } }`;
  const query = `query ($ids: [Int]) { Page(page: 1, perPage: 50) { media(id_in: $ids, type: ANIME) { ${light} } } }`;
  const seen = new Map();
  let frontier = [Number(id)];
  for (let step = 0; step < 15 && frontier.length && seen.size < 120; step++) {
    const next = [];
    const pages = [];
    for (let i = 0; i < frontier.length; i += 50) pages.push(await gql(query, { ids: frontier.slice(i, i + 50) }));
    for (const data of pages)
    for (const m of data.Page.media) {
      if (seen.has(m.id)) continue;
      seen.set(m.id, normalize(m, "anime"));
      (m.relations?.edges || []).forEach((e) => {
        if (ORDER_LINKS.has(e.relationType) && e.node?.type === "ANIME" && e.node.format !== "MUSIC" && !seen.has(e.node.id)) next.push(e.node.id);
      });
    }
    frontier = [...new Set(next)].filter((x) => !seen.has(x)).slice(0, 120 - seen.size);
  }
  return labelOrder([...seen.values()].sort((a, b) => (a.date || "9999").localeCompare(b.date || "9999")));
}

// "Season 1", "Season 2", "Movie 1", "Special", "OVA"… in watch order
export function labelOrder(list) {
  let season = 0;
  let movie = 0;
  return list.map((it) => {
    const f = it.format;
    const orderLabel = f === "TV" || f === "TV_SHORT" || f === "ONA" ? `Season ${++season}`
      : f === "MOVIE" ? `Movie ${++movie}`
      : f === "OVA" ? "OVA" : f === "SPECIAL" ? "Special" : "Extra";
    return { ...it, orderLabel };
  });
}

// AniList forum threads about a title (episode discussions and more), newest
// first. They open on AniList in the browser.
export async function fetchDiscussions(id, perPage = 6) {
  const query = `query ($id: Int, $n: Int) { Page(page: 1, perPage: $n) {
    threads(mediaCategoryId: $id, sort: [ID_DESC]) { id title replyCount viewCount siteUrl createdAt }
  } }`;
  const data = await gql(query, { id: Number(id), n: perPage });
  return (Array.isArray(data.Page?.threads) ? data.Page.threads : []).filter((t) => t?.siteUrl).map((t) => ({
    id: t.id, title: String(t.title || ""), replies: t.replyCount || 0, views: t.viewCount || 0, url: t.siteUrl, at: t.createdAt || 0,
  }));
}

// What an anime is adapted from. AniList gives a type (source: MANGA,
// LIGHT_NOVEL, ORIGINAL…) and, usually, the actual entry as a "SOURCE"
// relation. Manga, manhwa, manhua and light novels are all "MANGA" on AniList,
// so they can be opened and tracked. Manga, manhwa and manhua are listed before novels.
const SOURCE_KIND = {
  ORIGINAL: "Original", MANGA: "Manga", LIGHT_NOVEL: "Light novel", WEB_NOVEL: "Web novel", NOVEL: "Novel",
  VISUAL_NOVEL: "Visual novel", VIDEO_GAME: "Video game", GAME: "Game", COMIC: "Comic", DOUJINSHI: "Doujinshi",
  ANIME: "Anime", LIVE_ACTION: "Live action", MULTIMEDIA_PROJECT: "Multimedia project", PICTURE_BOOK: "Picture book", OTHER: "Other",
};
export function sourceKindLabel(node) {
  if (node.format === "NOVEL") return node.countryOfOrigin === "JP" ? "Light novel" : "Web novel";
  if (node.format === "ONE_SHOT") return "One-shot";
  if (node.countryOfOrigin === "KR") return "Manhwa";
  if (node.countryOfOrigin === "CN" || node.countryOfOrigin === "TW") return "Manhua";
  return "Manga";
}
export function sourceInfo(kind, edges) {
  const items = edges
    .filter((e) => e.relationType === "SOURCE" && e.node?.type === "MANGA")
    .map((e) => ({ ...normalize(e.node, "manga"), kindLabel: sourceKindLabel(e.node), novel: e.node.format === "NOVEL" }))
    .sort((a, b) => /novel/i.test(a.kindLabel) - /novel/i.test(b.kindLabel))
    .slice(0, 2);
  const label = items[0]?.kindLabel || SOURCE_KIND[kind] || null;
  return label ? { label, items } : null;
}

// MAL id → AniList item, 50 at a time (for importing a MyAnimeList export).
// Titles AniList doesn't know are simply missing from the result.
// urgent: one title you tapped (a MAL search result), not an import
export async function fetchByMalIds(segment, malIds, { urgent = false } = {}) {
  const query = `query ($ids: [Int], $type: MediaType) {
    Page(page: 1, perPage: 50) { media(idMal_in: $ids, type: $type) { idMal ${fieldsFor(segment)} } }
  }`;
  const out = {};
  for (let i = 0; i < malIds.length; i += 50) {
    const data = await gql(query, { ids: malIds.slice(i, i + 50).map(Number), type: segment === "anime" ? "ANIME" : "MANGA" }, { urgent });
    data.Page.media.forEach((m) => { out[m.idMal] = normalize(m, segment); });
  }
  return out;
}

// Official streaming / reading services from AniList's external links.
// AniList lists them per language ("Crunchyroll · English"); one entry per
// service is enough, with its languages merged.
export function watchLinks(links) {
  const bySite = new Map();
  (links || [])
    // YouTube is handled by officialYouTube (licensed channels only), never as a plain chip
    .filter((l) => l.type === "STREAMING" && !l.isDisabled && l.url && String(l.site).toLowerCase() !== "youtube")
    .forEach((l) => {
      const cur = bySite.get(l.site);
      if (cur) {
        if (l.language && !cur.languages.includes(l.language)) cur.languages.push(l.language);
      } else {
        bySite.set(l.site, { site: l.site, url: l.url, color: l.color || null, languages: l.language ? [l.language] : [] });
      }
    });
  return [...bySite.values()];
}

// Everything AniList links that isn't a streaming service: the official site
// (INFO), social accounts (SOCIAL), plus the title's own AniList and
// MyAnimeList pages. One entry per site, disabled and blank links dropped.
export function otherLinks(links, { segment = "anime", idMal = null, siteUrl = null, exclude = [] } = {}) {
  const seen = new Set(exclude.map((u) => `url:${u}`));
  const pick = (type) => (Array.isArray(links) ? links : [])
    .filter((l) => l && l.type === type && !l.isDisabled && typeof l.url === "string" && /^https?:\/\//.test(l.url))
    .filter((l) => {
      const k = `${type}:${l.site}:${l.language || ""}`;
      if (seen.has(k) || seen.has(`url:${l.url}`)) return false;
      seen.add(k); seen.add(`url:${l.url}`); return true;
    })
    .map((l) => ({ site: String(l.site || "Link"), url: l.url, color: l.color || null, language: l.language || null }));
  const databases = [];
  if (siteUrl) databases.push({ site: "AniList", url: siteUrl, color: "#02a9ff", language: null });
  if (idMal) databases.push({ site: "MyAnimeList", url: `https://myanimelist.net/${segment === "manga" ? "manga" : "anime"}/${idMal}`, color: "#2e51a2", language: null });
  return { official: pick("INFO"), social: pick("SOCIAL"), databases };
}

// Every episode airing in the next `days` days, soonest first (Schedule page).
// from (unix seconds): start there instead of now, so a window can include episodes that already aired.
export async function fetchAiringSchedule(days = 7, { from } = {}) {
  const start = from ?? Math.floor(Date.now() / 1000);
  const end = start + days * 86400;
  const query = `query ($page: Int, $start: Int, $end: Int) {
    Page(page: $page, perPage: 25) {
      pageInfo { hasNextPage }
      airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
        episode
        airingAt
        media { ${fieldsFor("anime")} isAdult }
      }
    }
  }`;
  // 25 per page keeps each query under AniList's complexity limit (the old
  // "airing today" query used the same size); six pages cover a busy week.
  const out = [];
  for (let page = 1; page <= 6; page++) {
    const data = await gql(query, { page, start, end });
    out.push(...data.Page.airingSchedules);
    if (!data.Page.pageInfo.hasNextPage) break;
  }
  return out
    .filter((s) => !s.media.isAdult)
    .map((s) => ({ episode: s.episode, airingAt: s.airingAt, item: normalize(s.media, "anime") }));
}

// Fresh "next episode" info for specific anime (the ones in your library).
// Library entries are snapshots, so their countdowns go stale; this refreshes them.
// The time comes from AniList; where it has run out (AniList was slow or rate limited and an old answer was used)
// or is missing, other schedules are asked and the best one is used, else the last time is carried forward a week
// and marked `estimated`. verify: also ask them when AniList is fine, to mark a time as confirmed (one title's page).
// Never returns a "next episode" whose time has passed. See features/nextEpisode.js for the rules.
export async function fetchNextEpisodes(ids, { verify = false } = {}) {
  if (!ids.length) return {};
  const query = `query ($ids: [Int]) {
    Page(page: 1, perPage: 25) {
      media(id_in: $ids, type: ANIME) { ${fieldsFor("anime")} }
    }
  }`;
  const out = {};
  for (let i = 0; i < ids.length; i += 25) {
    const data = await gql(query, { ids: ids.slice(i, i + 25).map(Number) });
    data.Page.media.forEach((m) => { out[m.id] = normalize(m, "anime"); });
  }
  return settleNextEpisodes(out, { verify });
}

// Who made each title, for Statistics → "Your people": main studio, the top
// staff with their roles, and the Japanese voice actors of the main cast.
// Not saved in the shared cache (peopleStats keeps its own copy per title).
export async function fetchCredits(ids) {
  if (!ids.length) return {};
  const query = `query ($ids: [Int]) {
    Page(page: 1, perPage: 10) {
      media(id_in: $ids) {
        id type
        studios(isMain: true) { nodes { id name } }
        staff(perPage: 8, sort: RELEVANCE) { edges { role node { id name { full } image { medium } } } }
        characters(role: MAIN, perPage: 6, sort: RELEVANCE) { edges { voiceActors(language: JAPANESE) { id name { full } image { medium } } } }
      }
    }
  }`;
  const person = (n) => ({ id: n.id, name: n.name?.full || "", image: n.image?.medium || null });
  // 10 titles a request keeps the nested staff and cast under AniList's query complexity limit
  const out = {};
  for (let i = 0; i < ids.length; i += 10) {
    const data = await gql(query, { ids: ids.slice(i, i + 10).map(Number) }, { save: false });
    data.Page.media.forEach((m) => {
      const vas = new Map();
      (m.characters?.edges || []).forEach((e) => (e.voiceActors || []).slice(0, 1).forEach((v) => vas.set(v.id, person(v))));
      out[m.id] = {
        studios: (m.studios?.nodes || []).map((n) => ({ id: n.id, name: n.name })),
        staff: (m.staff?.edges || []).filter((e) => e.node).map((e) => ({ ...person(e.node), role: e.role || "" })),
        voices: [...vas.values()],
      };
    });
  }
  return out;
}

// Format (and country) for titles saved without it (Library kinds need the
// format to tell novels from manga). Light query, 50 titles a request, anime and manga mixed.
export async function fetchKinds(ids) {
  const out = {};
  const query = `query ($ids: [Int]) { Page(page: 1, perPage: 50) { media(id_in: $ids) { id type format countryOfOrigin } } }`;
  for (let i = 0; i < ids.length; i += 50) {
    const data = await gql(query, { ids: ids.slice(i, i + 50).map(Number) });
    data.Page.media.forEach((m) => { out[`${m.type === "ANIME" ? "anime" : "manga"}:${m.id}`] = { format: m.format || null, country: m.countryOfOrigin || null }; });
  }
  return out;
}

// The CURRENT cover of titles whose saved picture is missing or doesn't load (AniList replaces covers, and an old
// link can stop working). 50 titles a request, anime and manga mixed; also says each one's MAL id (covers.js
// asks MyAnimeList with it when AniList has no picture). → { "anime:1": { image, imageSmall, idMal } }
export async function fetchCovers(ids) {
  const out = {};
  const query = `query ($ids: [Int]) { Page(page: 1, perPage: 50) { media(id_in: $ids) { id type idMal coverImage { extraLarge large medium } } } }`;
  for (let i = 0; i < ids.length; i += 50) {
    const data = await gql(query, { ids: ids.slice(i, i + 50).map(Number) });
    (data.Page?.media || []).forEach((m) => {
      const c = m.coverImage || {};
      out[`${m.type === "ANIME" ? "anime" : "manga"}:${m.id}`] = { image: c.extraLarge || c.large || c.medium || null, imageSmall: c.large || c.medium || null, idMal: m.idMal || null };
    });
  }
  return out;
}

// Episodes that have ALREADY aired for specific anime in the last `days` days,
// newest first (History page: what dropped for the shows you follow).
export async function fetchRecentEpisodes(ids, days = 14) {
  if (!ids.length) return [];
  const end = Math.floor(Date.now() / 1000);
  const start = end - days * 86400;
  const query = `query ($page: Int, $ids: [Int], $start: Int, $end: Int) {
    Page(page: $page, perPage: 25) {
      pageInfo { hasNextPage }
      airingSchedules(mediaId_in: $ids, airingAt_greater: $start, airingAt_lesser: $end, sort: TIME_DESC) {
        episode
        airingAt
        media { ${fieldsFor("anime")} }
      }
    }
  }`;
  const out = [];
  for (let page = 1; page <= 4; page++) {
    const data = await gql(query, { page, ids: ids.map(Number), start, end });
    out.push(...data.Page.airingSchedules);
    if (!data.Page.pageInfo.hasNextPage) break;
  }
  return out.map((s) => ({ episode: s.episode, airingAt: s.airingAt, item: normalize(s.media, "anime") }));
}
