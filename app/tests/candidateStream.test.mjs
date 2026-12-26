import { test } from "node:test";
import assert from "node:assert/strict";
import { readCandidateStream } from "../src/lib/candidate-stream.ts";

test("a streamed response handles split UTF-8, batches, keepalives and an interrupted update", async () => {
  const first = { cursor: "0:1", items: [{id:"a", name:"Zoë"}], deleted: [] };
  const second = { cursor: "0:2", items: [], deleted: ["a"] };
  const bytes = new TextEncoder().encode(JSON.stringify(first) + "\n\n" + JSON.stringify(second) + '\n{"cursor":"0:3"');
  const split = bytes.indexOf(0xc3) + 1;
  const input = new ReadableStream({
    start(controller) {
      controller.enqueue(bytes.slice(0, split));
      controller.enqueue(bytes.slice(split));
      controller.close();
    },
  });
  const received = [];
  let activity = 0;
  await readCandidateStream(input, new AbortController().signal, row => received.push(row), () => activity++);
  assert.deepEqual(received, [first, second]);
  assert.equal(activity, 2);
  assert.equal(input.locked, false);
});

test("a broken message closes the reader before reconnecting", async () => {
  let cancelled = false;
  const input = new ReadableStream({
    start(controller) { controller.enqueue(new TextEncoder().encode('{"invalid":true}\n')); },
    cancel() { cancelled = true; },
  });
  await assert.rejects(readCandidateStream(input, new AbortController().signal, assert.fail, () => {}), /Invalid/);
  assert.equal(cancelled, true);
  assert.equal(input.locked, false);
});
