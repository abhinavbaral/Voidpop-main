// Share any title as a link with one line of text. The image cards (countdown, verdict) need an airing anime or
// a verdict; this works for every anime, manga and novel, before you've watched or read it.
//   webBase: the website's address (the page's own on the website, EXPO_PUBLIC_VOIDPOP_WEB in the app).
//   Without one the AniList page is shared, so the link always opens somewhere.
import { originLabel } from "./kinds.js";

export function titleShareLink(item, webBase) {
  const base = String(webBase || "").trim().replace(/\/+$/, "");
  if (/^https?:\/\//i.test(base)) return `${base}/title/${item.segment}/${item.id}`;
  return item.siteUrl || `https://anilist.co/${item.segment === "anime" ? "anime" : "manga"}/${item.id}`;
}

// → { title, url, message }: message is what a chat app shows ("Solo Leveling · Manhwa" and the link)
export function titleShare(item, webBase) {
  const url = titleShareLink(item, webBase);
  return { title: item.title, url, message: `${item.title} · ${originLabel(item)}\n${url}` };
}
