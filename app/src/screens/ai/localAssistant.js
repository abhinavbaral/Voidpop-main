import { getLibraryAll, getReviews } from "@voidpop/shared/backend/store";
import { collectEntries, localReply, buildModelPrompt } from "@voidpop/shared/features/voidAi";

// What the assistant knows lives in shared/features/voidAi.js (tested there); this only loads your data for it.
// Everything you track: the Library (anime, manga, novels) and your verdicts.
export async function loadEntries() {
  const [library, reviews] = await Promise.all([
    getLibraryAll().catch(() => ({})),
    getReviews().catch(() => []),
  ]);
  return collectEntries({ library, reviews });
}

// The app can answer simple library-aware questions without network access or a model.
// This fallback is deliberately transparent: it is not presented as a generative LLM.
export async function makeLocalReply(question) {
  return localReply(question, await loadEntries());
}

export { buildModelPrompt };
