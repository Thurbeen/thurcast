import assert from "node:assert/strict";
import { cpSync, readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { initStore } from "../../core/src/runner/queue.ts";
import { tempDir } from "../../core/test/runner/support.ts";
import { answer, emptyProject, lines, type Side } from "./command-support.ts";

const PROJECT_ID = join("_pipeline", "project-id.json");
const pathIn = (at: Side, file: string) => join(at.world.store, file);
const readIn = (at: Side, file: string) => JSON.parse(readFileSync(pathIn(at, file), "utf8"));

describe("the project id", () => {
  const idIn = (at: Side) => readIn(at, PROJECT_ID).id as string;

  test("a new project has one of its own, which a copy keeps and no command replaces", () => {
    const [at, other] = [emptyProject(), emptyProject()];
    assert.match(idIn(at), /^[0-9a-f]{32}$/);
    assert.notEqual(idIn(at), idIn(other));
    assert.ok(!idIn(at).includes(readIn(at, join("_pipeline", "store.json")).id));

    const copy = { ...at, world: { ...at.world, store: join(tempDir("copy"), "store") } };
    cpSync(at.world.store, copy.world.store, { recursive: true });
    assert.equal(idIn(copy), idIn(at));

    const before = idIn(at);
    answer(at, "store", "pin-versions");
    answer(at, "store", "pin-versions", "--undo");
    assert.equal(idIn(at), before);
  });

  test("init makes the one that an interrupted init left out", () => {
    const at = emptyProject();
    rmSync(pathIn(at, PROJECT_ID));
    initStore(at.world.store);
    const made = idIn(at);
    initStore(at.world.store);
    assert.equal(idIn(at), made);
  });

  test("an older project gets one once", () => {
    const at = emptyProject();
    rmSync(pathIn(at, PROJECT_ID));
    assert.equal(lines(at, "store", "pin-versions"), "every version number is already fixed\na project id is made\n");
    const made = idIn(at);
    answer(at, "store", "pin-versions");
    assert.equal(idIn(at), made);
  });
});
