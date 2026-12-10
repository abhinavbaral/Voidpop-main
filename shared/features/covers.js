// Every title shows a picture. A cover tries, in order:
//   1. the saved picture, then its smaller copy;
//   2. AniList's CURRENT cover for that id (AniList replaces covers, so a link saved months ago can stop working;
//      a community-ranked title may have been sent without one). Asked 50 titles at a time, a moment after the
//      first one is missing, so a row of broken covers is one request, within the request budget;
//   3. MyAnimeList's cover (Jikan): by MAL id, or by an exact title match when there's no id;
//   4. nothing found: the screen draws a poster from the title (posterFallback): its colour and initials.
// A cover found for a Library title is saved (fillCovers), so the next time it just loads.
// Each title is looked up once per session; what was found (or not) is remembered.
import { fetchCovers } from "../api/anilist.js";
import { jikanGet } from "../api/airingSources.js";
import { fillCovers } from "../backend/store.js";

const keyOf = (item) => (item && item.id != null ? `${item.segment === "anime" ? "anime" : "manga"}:${item.id}` : item?.idMal ? `mal:${item.segment}:${item.idMal}` : null);

// the pictures a title already has, best first, without repeats or empties
export function coverCandidates(item) {
  const out = [];
  for (const u of [item?.image, item?.imageSmall, item?.coverImage?.extraLarge, item?.coverImage?.large]) {
    if (typeof u === "string" && /^https?:\/\//i.test(u) && !out.includes(u)) out.push(u);
  }
  return out;
}

const found = new Map(); // key → Promise<url | null>
let batch = null; // { keys: Map(key → { item, resolve }), timer }

// AniList, a batch at a time: the titles missing a cover in the next moment go in one request
function fromAniList(key, item) {
  return new Promise((resolve) => {
    if (!batch) batch = { keys: new Map(), timer: setTimeout(runBatch, 250) };
    batch.keys.set(key, { item, resolve });
  });
}
async function runBatch() {
  const { keys } = batch;
  batch = null;
  const ids = [...keys.keys()].filter((k) => !k.startsWith("mal:")).map((k) => k.split(":")[1]);
  let covers = {};
  try { covers = ids.length ? await fetchCovers(ids) : {}; } catch { covers = {}; }
  fillCovers(covers).catch(() => {}); // Library titles keep the working picture
  keys.forEach(({ resolve }, k) => resolve(covers[k] || null));
}

const norm = (s) => String(s || "").toLowerCase().replace(/[^a-z0-9぀-ヿ㐀-鿿가-힯]+/g, "");

// MyAnimeList: by id; with no id, only a result whose title is exactly this one's (never a look-alike's cover)
async function fromMal(item, idMal) {
  const type = item.segment === "anime" ? "anime" : "manga";
  const pick = (d) => d?.images?.jpg?.large_image_url || d?.images?.jpg?.image_url || null;
  if (idMal) return pick((await jikanGet(`${type}/${idMal}`))?.data);
  const t = norm(item.title);
  if (!t) return null;
  const list = (await jikanGet(`${type}?q=${encodeURIComponent(item.title)}&limit=5&sfw=true`))?.data || [];
  const same = list.find((d) => [d.title, d.title_english, ...(d.titles || []).map((x) => x?.title)].some((n) => norm(n) === t));
  return pick(same);
}

// A working cover for a title whose own pictures are gone or failed → its URL, or null (draw posterFallback).
export function findCover(item) {
  const key = keyOf(item);
  if (!key) return Promise.resolve(null);
  if (!found.has(key)) {
    found.set(key, (async () => {
      const a = key.startsWith("mal:") ? null : await fromAniList(key, item);
      if (a?.image && !coverCandidates(item).includes(a.image)) return a.image;
      return (await fromMal(item, a?.idMal || item.idMal || null).catch(() => null)) || null;
    })());
  }
  return found.get(key);
}

// What a drawn poster shows when no picture can be found: the title's colour (or one picked from its name, the
// same every time), its initials, and its kind.
const TINTS = ["#5b3fd1", "#c2185b", "#00897b", "#ef6c00", "#3949ab", "#6d4c41", "#7b1fa2", "#00838f"];
export function posterFallback(item) {
  const title = String(item?.title || "").trim();
  // each word's first letter or digit (never a bracket or quote around it)
  const words = title.split(/\s+/).map((w) => w.match(/[\p{L}\p{N}][\p{L}\p{N}\p{M}]*/u)?.[0]).filter(Boolean);
  const initials = (words.length > 1 ? [...words[0]][0] + [...words[1]][0] : [...(words[0] || "?")].slice(0, 2).join("")).toUpperCase();
  let h = 0;
  for (const ch of title) h = (h * 31 + ch.codePointAt(0)) >>> 0;
  const color = /^#[0-9a-f]{6}$/i.test(item?.color || "") ? item.color : TINTS[h % TINTS.length];
  const kind = item?.segment === "anime" ? "Anime" : item?.format === "NOVEL" ? "Novel" : "Manga";
  return { initials, color, kind, title };
}

// The drawn poster as a picture (an SVG data: URL), for the website: it fits wherever a cover <img> goes and is
// sized by the same CSS. withText false: just the colour, while a cover is still being looked for.
export function posterSvg(item, { withText = true } = {}) {
  const p = posterFallback(item);
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&apos;" }[c]));
  const text = withText
    ? `<text x="100" y="158" text-anchor="middle" font-family="system-ui,sans-serif" font-size="72" font-weight="900" fill="#fff" fill-opacity="0.92">${esc(p.initials)}</text>`
      + `<text x="100" y="200" text-anchor="middle" font-family="system-ui,sans-serif" font-size="18" font-weight="700" letter-spacing="2" fill="#fff" fill-opacity="0.75">${esc(p.kind.toUpperCase())}</text>`
    : "";
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 200 300" width="200" height="300"><rect width="200" height="300" fill="${p.color}"/>${text}</svg>`;
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`;
}

// tests only: forget what was looked up
export function forgetCovers() { found.clear(); if (batch) { clearTimeout(batch.timer); batch = null; } }
