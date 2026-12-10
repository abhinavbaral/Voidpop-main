// Explore's mixing helpers: taking kinds in turns, "like this one" lists, the Billboard pick.
import { test } from "node:test";
import assert from "node:assert/strict";
import { interleave, likeMix, billboardPick } from "../features/exploreMix.js";

const item = (id, segment = "anime", extra = {}) => ({ id, segment, title: `${segment} ${id}`, genres: [], ...extra });
const ids = (list) => list.map((x) => `${x.segment}:${x.id}`);

test("interleave takes one from each list in turn, keeps a repeat once, and stops at the limit", () => {
  const a = [item(1), item(2), item(3)];
  const b = [item(1, "manga"), item(2, "manga")];
  const c = [item(1), item(9)]; // anime:1 is already in the first list
  assert.deepEqual(ids(interleave([a, b, c])), ["anime:1", "manga:1", "anime:9", "anime:2", "manga:2", "anime:3"]);
  assert.equal(interleave([a, b, c], 4).length, 4);
  assert.deepEqual(ids(interleave([a], 2)), ["anime:1", "anime:2"]);
});

test("interleave doesn't mind lists that haven't loaded yet", () => {
  assert.deepEqual(interleave([undefined, null, [item(1)], []]).map((x) => x.id), [1]);
  assert.deepEqual(interleave(undefined), []);
  assert.deepEqual(interleave([]), []);
});

test("like mix: its own recommendations come first, with shows of the other kinds that share its genres woven in", () => {
  const source = item(1, "anime", { genres: ["Action", "Fantasy"] });
  const recs = Array.from({ length: 9 }, (_, i) => item(100 + i));
  const pools = {
    anime: [item(1, "anime", { genres: ["Action"] }), item(200, "anime", { genres: ["Action"] })], // 1 is the source itself
    manga: [item(300, "manga", { genres: ["Romance"] }), item(301, "manga", { genres: ["Fantasy", "Action"] }), item(302, "manga", { genres: ["Action"] }), item(303, "manga", { genres: ["Fantasy"] })],
    novel: [item(400, "manga", { format: "NOVEL", genres: ["Romance"] })], // no shared genre: nothing from novels
  };
  const out = likeMix(source, recs, pools);
  assert.deepEqual(ids(out.slice(0, 3)), ["anime:100", "anime:101", "anime:102"]); // recommendations lead
  assert.ok(!ids(out).includes("anime:1")); // never the title itself
  assert.equal(new Set(ids(out)).size, out.length);
  const extras = out.filter((x) => !recs.includes(x));
  assert.deepEqual(new Set(extras.map((x) => x.segment)), new Set(["anime", "manga"])); // none for novels: nothing they share
  assert.ok(extras.every((x) => x.genres.some((g) => source.genres.includes(g))));
  assert.equal(extras.filter((x) => x.segment === "manga").length, 2); // two per kind, the closest matches
  assert.ok(extras.find((x) => x.id === 301) && !extras.find((x) => x.id === 300)); // both genres beat one; Romance matches nothing
  assert.equal(out[3].id, 200); // the first extra lands after three recommendations
});

test("like mix with no genres to match, no recommendations, or no pools still gives something sensible", () => {
  const recs = [item(5), item(6), item(5)];
  assert.deepEqual(ids(likeMix(item(1), recs, { manga: [item(1, "manga", { genres: ["Drama"] })] })), ["anime:5", "anime:6"]); // source has no genres
  const source = item(1, "anime", { genres: ["Drama"] });
  assert.deepEqual(ids(likeMix(source, [], { manga: [item(9, "manga", { genres: ["Drama"] })] })), ["manga:9"]); // extras alone
  assert.deepEqual(likeMix(source, null, undefined), []);
  assert.deepEqual(likeMix(null, [item(2)]).map((x) => x.id), [2]);
});

test("billboard: only titles that are out and have a banner, never manga or novels, the same title for the same seed", () => {
  const pools = {
    trA: [item(1, "anime", { banner: "b1" }), item(2, "anime"), item(3, "anime", { banner: "b3", unreleased: true })],
    trA2: [item(10, "anime", { banner: "m10" })],
    popM: [item(30, "manga", { banner: "x" })],
  };
  for (let seed = 0; seed < 12; seed++) assert.equal(billboardPick(pools, seed).id, 1, `seed ${seed}`); // the one anime that is out and has a banner
  assert.equal(billboardPick(pools, 7), billboardPick(pools, 7));
  assert.equal(billboardPick(pools, 1e9 + 7).id, billboardPick(pools, 1e9 + 7).id);
});

test("billboard: nothing to show is null (so the screen falls back), and your library is left out when asked", () => {
  assert.equal(billboardPick(null, 1), null);
  assert.equal(billboardPick({ trA: [item(1)] }, 1), null); // no banner
  assert.equal(billboardPick({}, 1), null);
  const pools = { trA: [item(1, "anime", { banner: "b" }), item(2, "anime", { banner: "b" })] };
  assert.equal(billboardPick(pools, 0, new Set(["anime:1"])).id, 2);
  assert.equal(billboardPick(pools, 5, new Set(["anime:1", "anime:2"])), null);
});
