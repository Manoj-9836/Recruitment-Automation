import { test } from "node:test";
import assert from "node:assert/strict";
import { findEvidence } from "../src/components/hr/resumeEvidence.ts";

test("PDF evidence spans wrapped lines, split words, and whitespace runs", () => {
  const runs = ["I led a team of 4 ", " ", "eng", "ineers", " on this project."];
  assert.deepEqual(findEvidence(runs, "team of 4\nengineers on"), [
    { run: 0, from: 8, to: 17 },
    { run: 2, from: 0, to: 3 },
    { run: 3, from: 0, to: 6 },
    { run: 4, from: 1, to: 3 },
  ]);
});

test("offsets stay aligned after ligatures, surrogate pairs and soft hyphens", () => {
  const text = "📌 A ﬁle con\u00adverter in Python";
  const [{ from, to }] = findEvidence([text], "file converter");
  assert.equal(text.slice(from, to), "ﬁle con\u00adverter");
});

test("missing evidence never highlights an unrelated passage", () => {
  assert.deepEqual(findEvidence(["Improved by 10%"], "Improved by 30%"), []);
  assert.deepEqual(findEvidence(["Python"], " "), []);
  assert.deepEqual(findEvidence([], "Python"), []);
});
