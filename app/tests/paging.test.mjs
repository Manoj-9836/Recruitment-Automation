import { test } from "node:test";
import assert from "node:assert/strict";
import { collectPages, mergeChanges, retryDelay } from "../src/lib/paging.ts";

test("pagination follows server cursors across short pages", async () => {
  const seen = [];
  const result = await collectPages(async after => {
    seen.push(after);
    return after ? { items: [3], nextCursor: null } : { items: [1, 2], nextCursor: "second" };
  });
  assert.deepEqual(seen, [undefined, "second"]);
  assert.deepEqual(result, [1, 2, 3]);
});

test("pagination stops on a cursor cycle or a cancelled session", async () => {
  const cursors = ["a", "b", "a"];
  await assert.rejects(collectPages(async () => ({ items: [], nextCursor: cursors.shift() })), /Repeated/);
  const controller = new AbortController();
  let calls = 0;
  await assert.rejects(collectPages(async () => {
    calls++;
    controller.abort();
    return { items: [], nextCursor: "second" };
  }, controller.signal), { name: "AbortError" });
  assert.equal(calls, 1);
});

test("changes preserve newer moves, merge same-revision scores and remove deleted rows", () => {
  const before = [{ id: "a", revision: 2 }, { id: "b", revision: 1 }, { id: "c" }];
  const update = { items: [{ id: "a", revision: 1 }, { id: "b", revision: 1, score: 94 }, { id: "d" }], deleted: ["c"] };
  const after = mergeChanges(before, update);
  assert.deepEqual(after, [before[0], update.items[1], update.items[2]]);
  assert.deepEqual(mergeChanges(after, update), after);
  assert.equal(before[1].score, undefined);
});

test("network retry delay grows then caps at two minutes", () => {
  assert.deepEqual([0, 1, 2, 3, 20].map(n => retryDelay(20000, n)), [20000, 40000, 80000, 120000, 120000]);
});
