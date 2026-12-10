# `@voidpop/shared`

Plain JavaScript used by both the app and the website: no React Native, no DOM.

| Folder / file | What |
|---|---|
| `api/anilist.js` | The only code that talks to AniList: lists, details, the airing schedule, next episodes, welcome-screen covers |
| `api/community.js` | The only code that talks to the VoidPop server (`server/`): accounts, verdicts, comments, cloud backup. Off when no server address is set |
| `api/cache.js` | Size-capped offline cache and the online/offline flag for those answers |
| `api/rateLimit.js` | AniList's request budget (it allows 30 a minute; over that, a one-minute timeout). Search and opened titles keep the last few requests |
| `api/malSearch.js` | Searches MyAnimeList through Jikan (free, no key) while AniList is busy, and finds a MAL result's AniList title to open it |
| `backend/storage.js` | Where data lives: each platform plugs in `localStorage` or `AsyncStorage` |
| `backend/store.js` | Library, verdicts, Excited list, tiers, backup/restore: every read and write |
| `backend/SettingsContext.js`, `AuthContext.js` | Saved settings; the single local user (no accounts) |
| `sync/anilist.js` | Two-way AniList sync (status and progress) |
| `features/` | One file per feature: `explore`, `upcoming`, `seasonChart`, `earlierSeasons`, `achievements`, `announced`, `awards`, `excited`, `peopleStats`, `readLinks`, `malImport`, `calendarPlan`, `voidmon`, `covers` (every title shows a picture: its own, AniList's current one, MyAnimeList's, or a poster drawn from the title), `searchEverywhere` (what Search does: AniList, else MyAnimeList, else Voidmon keeps searching until AniList's minute is over), `kinds` (Japan / Korea / China / Taiwan, manga / manhwa / manhua, light / web novels), `exploreBooks` (coming soon and most loved manga and novels), `verdictMeter` (community split, hidden under 20 verdicts) |
| `lib/` | Small pure helpers: `format`, `color`, `filters`, `theme`, `iconPaths`, `useNow` |
| `demo/` | Sample catalog, sample library and a demo AniList client for offline mode |
| `test/` | Automated tests, run with `npm test` |

Rule of thumb: if the app and the website must agree on it, it goes here.

Hooks for the website and the app: `backend/useCommunity.js` (`useAccount`, `useTitleVerdicts`, `useComments`).
The community tests start the real server in memory, so running the tests needs Node 22.5+.
