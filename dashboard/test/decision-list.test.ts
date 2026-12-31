import assert from "node:assert/strict";
import { appendFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, beforeEach, describe, test } from "node:test";
import { saveAttached } from "../../core/src/attached.ts";
import { keepVersion } from "../../core/src/current-version.ts";
import type { AssetLine } from "../src/asset-line.ts";
import type { StatedList } from "../src/decision-list.ts";
import { answer, lines, type Side, snapshot } from "./command-support.ts";
import { addStyleTest, storeOfVersions, STYLE_TEST } from "./version-store.ts";

const RECORD = join("_pipeline", "stated-decisions.jsonl");
const CHAT = "owner, through session lamp-chat";
const SESSION = ["--session", "lamp-chat"];
const NO_WORDS = "words not recorded";

describe("the decisions a person stated in a chat are shown", () => {
  let at: Side;
  const record = () => join(at.world.store, RECORD);
  const stated = (day: number, decision: string, named: string[], words?: string) =>
    `${JSON.stringify({ at: `2026-12-${day}T10:00:00.000Z`, by: CHAT, decision, named, ...(words ? { words } : {}) })}\n`;
  const list = (...args: string[]) => answer<StatedList>(at, "decision", "list", ...args);
  const lineOf = () => answer<AssetLine>(at, "asset", "versions", "lantern");
  const attachedSaid = () => lineOf().attached.map(({ version, said }) => [version, said]);

  before(async () => {
    at = await storeOfVersions();
    await addStyleTest(at.world);
  });
  beforeEach(() => {
    for (const file of ["stated-decisions.jsonl", "attached.json", "current.json", "references.json"])
      rmSync(join(at.world.store, "_pipeline", file), { force: true });
  });

  test("the list gives them newest first, with the words or that none were recorded, and changes nothing", () => {
    writeFileSync(
      record(),
      stated(12, "asset current", ["lantern"]) + stated(14, "approve undo", ["anvil"], "no, wait"),
    );
    const before = snapshot(at.world.store);
    const { decisions, damaged } = list();
    assert.deepEqual(
      decisions.map(({ decision, named, said }) => [decision, named.map(({ id }) => id), said]),
      [
        ["approve undo", ["anvil"], "“no, wait”"],
        ["asset current", ["lantern"], NO_WORDS],
      ],
    );
    assert.deepEqual(damaged, []);
    assert.match(
      lines(at, "decision", "list"),
      /approve undo {2}anvil .*“no, wait”\n.*asset current {2}lantern .*words not recorded/,
    );
    assert.deepEqual(snapshot(at.world.store), before);
  });

  test("it gives those of one asset, or of one idea by its short ID and its whole ID", () => {
    const { id } = answer<{ id: string }>(at, "idea", "add", "--title", "Clay lamp", "--note", "a lamp of clay");
    answer(at, "idea", "ready", id, ...SESSION);
    appendFileSync(record(), stated(12, "asset attach", ["lantern", STYLE_TEST], "yes, there"));
    const decisionsOn = (name: string) => list(name).decisions.map(({ decision }) => decision);
    assert.deepEqual(decisionsOn("lantern"), ["asset attach"]);
    assert.deepEqual(decisionsOn(STYLE_TEST), ["asset attach"]);
    assert.deepEqual(decisionsOn(id), ["idea ready"]);
    assert.deepEqual(decisionsOn(id.slice(0, 4)), ["idea ready"]);
    assert.deepEqual(decisionsOn("anvil"), []);
    assert.match(lines(at, "decision", "list", "anvil"), /no decision on anvil was stated in a chat/);
    assert.match(lines(at, "decision", "list", id), /idea ready {2}Clay lamp \(/);
  });

  test("a damaged line is named and skipped, and the others are shown", () => {
    writeFileSync(
      record(),
      `${stated(12, "asset current", ["lantern"], "keep it")}{"at":"2026-12-1\n[]\n${stated(14, "approve undo", ["anvil"], "no")}`,
    );
    const { decisions, damaged } = list();
    assert.equal(decisions.length, 2);
    assert.deepEqual(
      damaged.map(({ line }) => line),
      [2, 3],
    );
    assert.match(lines(at, "decision", "list"), /line 2 of .*stated-decisions\.jsonl is damaged and was left out: /);
  });

  test("the line of an asset gives the words beside the version that was made current", () => {
    answer(at, "asset", "current", "lantern", "3", ...SESSION, "--words", "three is better");
    assert.equal(lineOf().kept_version?.said, "“three is better”");
    assert.match(
      lines(at, "asset", "versions", "lantern"),
      /kept by owner, through session lamp-chat: “three is better”/,
    );
    answer(at, "asset", "current", "lantern", "2", ...SESSION);
    assert.equal(lineOf().kept_version?.said, NO_WORDS);
  });

  test("a version kept in the terminal or on the page says nothing about words", () => {
    keepVersion(at.world.store, "lantern", { version: 3, kept_by: "owner", was: 5 });
    assert.equal(lineOf().kept_version?.said, undefined);
  });

  test("each attached result gives its own words, never those of another decision", () => {
    const attach = (version: string, ...words: string[]) =>
      answer(at, "asset", "attach", "lantern", "anvil", version, "--reason", "same lamp", ...SESSION, ...words);
    attach("1");
    attach("2", "--words", "the second too");
    assert.deepEqual(attachedSaid().sort(), [
      [1, NO_WORDS],
      [2, "“the second too”"],
    ]);
    answer(at, "asset", "detach", "lantern", "anvil", "2", ...SESSION);
    assert.deepEqual(attachedSaid(), [[1, NO_WORDS]]);
  });

  test("words recorded a moment after the link, as before this change, are still found", () => {
    const link = { from: STYLE_TEST, version: 1, reason: "same lamp", attached_by: CHAT };
    saveAttached(at.world.store, "lantern", [{ ...link, attached_at: "2026-12-12T09:59:59.950Z" }]);
    writeFileSync(record(), stated(12, "asset attach", ["lantern", STYLE_TEST], "put it there"));
    assert.deepEqual(attachedSaid(), [[1, "“put it there”"]]);
  });

  test("a damaged line keeps the asset readable, and missing words then say why", () => {
    answer(at, "asset", "current", "lantern", "3", ...SESSION, "--words", "three is better");
    writeFileSync(record(), readFileSync(record(), "utf8").slice(0, 40));
    assert.equal(lineOf().kept_version?.said, "words not read: the record of stated decisions is damaged");
  });
});
