// What a title is, beyond Anime / Manga / Novels: where it comes from.
//   Anime  → Japanese anime, Korean animation, Chinese donghua, Taiwanese animation
//   Manga  → manga (Japan), manhwa (Korea), manhua (China and Taiwan)
//   Novels → light novels (Japan), web novels (Korea, China and Taiwan)
// AniList says where a title is from (`country`: JP, KR, CN, TW); the rest follows from that.
// A title saved before its country was known has no sub-kind yet (it still shows under "All").
//   label: the Library chip ("Light novels"); one: a single title ("Light novel"), when it differs.
import { kindOf } from "../backend/store.js";

export const SUBKINDS = {
  anime: [
    { key: "jp", label: "Japanese anime", short: "Japan", countries: ["JP"] },
    { key: "kr", label: "Korean animation", short: "Korea", countries: ["KR"] },
    { key: "cn", label: "Chinese donghua", short: "China", countries: ["CN"] },
    { key: "tw", label: "Taiwanese animation", short: "Taiwan", countries: ["TW"] },
  ],
  manga: [
    { key: "manga", label: "Manga", short: "Manga", countries: ["JP"] },
    { key: "manhwa", label: "Manhwa", short: "Manhwa", countries: ["KR"] },
    { key: "manhua", label: "Manhua", short: "Manhua", countries: ["CN", "TW"] },
  ],
  novel: [
    { key: "ln", label: "Light novels", one: "Light novel", short: "LN", countries: ["JP"] },
    { key: "wn", label: "Web novels", one: "Web novel", short: "WN", countries: ["KR", "CN", "TW"] },
  ],
};

// The sub-kind of a library item (its kind: "anime", "manga" or "novel"), or null when its country isn't known yet.
export function subkindOf(item, kind) {
  const country = item.country || null;
  if (!country) return null;
  return SUBKINDS[kind]?.find((s) => s.countries.includes(country))?.key || null;
}

// what ONE title is: "Korean animation", "Manhwa", "Web novel"… or null when its country isn't known yet
export function subkindLabel(item, kind) {
  const s = SUBKINDS[kind]?.find((x) => x.key === subkindOf(item, kind));
  return s ? s.one || s.label : null;
}

const KIND_NAME = { anime: "Anime", manga: "Manga", novel: "Novel" };
// The label on a title page or a search result: its sub-kind, or just its kind ("Anime") while the country is unknown.
export const originLabel = (item) => subkindLabel(item, kindOf(item)) || KIND_NAME[kindOf(item)];

// A saved title that is missing what its sub-kind needs: the country, or (manga and novels) the format.
export const needsKinds = (item) => !!item && (!item.country || (item.segment === "manga" && !item.format));
// item + what AniList says it is ({ format, country }, from fetchKinds or the title's details); never overwrites
export const withKinds = (item, found) => (found ? { ...item, format: item.format || found.format || null, country: item.country || found.country || null } : item);

// entries of one kind → [{ key, label, count }] for the sub-kinds that have titles
export function subkindCounts(entries, kind) {
  return SUBKINDS[kind].map((s) => ({ key: s.key, label: s.label, short: s.short, count: entries.filter((e) => subkindOf(e.item, kind) === s.key).length })).filter((s) => s.count > 0);
}

// "" = all
export const filterSubkind = (entries, kind, key) => (key ? entries.filter((e) => subkindOf(e.item, kind) === key) : entries);

// AniList's `countryOfOrigin` for a sub-kind of a Browse or search filter (the first country: web novels and
// manhua come from several, and a request takes one)
export const countryOfSubkind = (kind, key) => SUBKINDS[kind]?.find((s) => s.key === key)?.countries[0] || null;
