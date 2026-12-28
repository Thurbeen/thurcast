import assert from "node:assert/strict";
import { test } from "node:test";
import { isRecordedAs } from "../web/decided-since.ts";

const approved = (note: string) => ({ decision: "approved" as const, note });
const redo = (note: string) => ({ decision: "redo" as const, note });

test("a sent decision is the recorded one only with the same decision, seed and try", () => {
  assert.equal(isRecordedAs(redo("wider"), approved("")), false);
  assert.equal(isRecordedAs(approved("kept seed 2: calm"), { ...approved("calm"), seed: 2 }), true);
  assert.equal(isRecordedAs(approved("kept seed 1"), { ...approved(""), seed: 2 }), false);
  assert.equal(isRecordedAs(approved("automatic try 3"), { ...approved(""), try: 3 }), true);
  assert.equal(isRecordedAs(approved("picked try 1 over the automatic try 3"), { ...approved(""), try: 3 }), false);
  assert.equal(isRecordedAs(approved(""), approved("")), true);
});

test("the note of a redo is compared by its words, because the record writes the view notes in its own way", () => {
  assert.equal(isRecordedAs(redo("front: wider base"), redo("@front wider base")), true);
  assert.equal(isRecordedAs(redo("a wider base"), redo("a wider\n  base")), true);
  assert.equal(isRecordedAs(redo("taller; front: wider"), redo("@front wider\ntaller")), true);
  assert.equal(isRecordedAs(redo("front: wider base; side: wider base"), redo("@front @side wider base")), true);
  assert.equal(isRecordedAs(redo("front: wider base"), redo("@Front wider base")), true);
  assert.equal(isRecordedAs(redo("front: wider; taller"), redo("@front wider @front taller")), true);
  assert.equal(isRecordedAs(redo("taller"), redo("a wider base")), false);
});
