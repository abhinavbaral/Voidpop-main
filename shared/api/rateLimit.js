// How many AniList requests may go out, and when.
//
// AniList allows 30 requests a minute (its API is "degraded"; 90 normally), and going over earns a ONE-MINUTE
// timeout in which every request is refused, and refused requests keep it going. So VoidPop:
//   - keeps under its own budget (25 a minute), so the timeout is never reached in the first place;
//   - keeps the last few for what you are waiting on right now (search, a title you opened): "urgent" requests.
//     Everything else (Explore's rows, the schedule, filling in old saves) waits its turn instead of using them;
//   - after a refusal, sends nothing until AniList's timeout is over (a retry inside it can only fail);
//   - never leaves you staring at a spinner: an urgent request that would have to wait more than a few seconds fails
//     straight away with AniListBusyError, which says when AniList will answer again.
// Pure logic with the clock and the waiting passed in, so it can be tested without waiting a minute.

export class AniListBusyError extends Error {
  constructor(retryAt, now = Date.now()) {
    const s = Math.max(1, Math.ceil((retryAt - now) / 1000));
    super(`AniList is busy. Try again in ${s} s.`);
    this.name = "AniListBusyError";
    this.retryAt = retryAt;
  }
}

const WINDOW_MS = 60 * 1000;

export function createLimiter({ perMinute = 25, reserve = 5, urgentWaitMs = 6000, now = () => Date.now(), sleep } = {}) {
  const sent = []; // when each request in the last minute went out, oldest first
  let blockedUntil = 0;
  const wait = sleep || ((ms) => new Promise((r) => setTimeout(r, ms)));

  // how long until a request may go: 0 = now
  function waitFor(urgent) {
    const t = now();
    while (sent.length && t - sent[0] >= WINDOW_MS) sent.shift();
    if (t < blockedUntil) return blockedUntil - t;
    const cap = Math.max(1, urgent ? perMinute : perMinute - reserve);
    if (sent.length < cap) return 0;
    return sent[sent.length - cap] + WINDOW_MS - t; // when enough of the old ones have left the minute
  }

  // resolves when the request may go (and counts it); urgent ones that would wait too long throw AniListBusyError
  async function take(urgent = false) {
    for (;;) {
      const w = waitFor(urgent);
      if (w <= 0) { sent.push(now()); return; }
      if (urgent && w > urgentWaitMs) throw new AniListBusyError(now() + w, now());
      await wait(w);
    }
  }

  // AniList said no (429): nothing goes out until its timeout is over
  function refused(retryAfterSec) {
    const s = Number(retryAfterSec) > 0 ? Number(retryAfterSec) : 60;
    blockedUntil = Math.max(blockedUntil, now() + s * 1000);
    return blockedUntil;
  }

  return { take, waitFor, refused, busyUntil: () => blockedUntil, sentLastMinute: () => (waitFor(true), sent.length) };
}
