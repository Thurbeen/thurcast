import assert from "node:assert/strict";
import { appendFileSync, chmodSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { before, beforeEach, describe, test } from "node:test";
import { saveAttached } from "../../core/src/attached.ts";
import { keepVersion } from "../../core/src/current-version.ts";
import type { AssetLine } from "../src/asset-line.ts";
import type { StatedList } from "../src/decision-list.ts";
import { recordWords } from "../src/stated.ts";
import { answer, lines, thurcast, type Side, snapshot } from "./command-support.ts";
import { addStyleTest, storeOfVersions, STYLE_TEST } from "./version-store.ts";

const RECORD = join("_pipeline", "stated-decisions.jsonl");
const CHAT = "owner, through session lamp-chat";
const SESSION = ["--session", "lamp-chat"];
const NO_WORDS = "words not recorded";
const WORDS_NOT_READ = "words not read: the record of stated decisions cannot be read in full";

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
    assert.match(lines(at, "decision", "list", "anvil"), /this record has no decision on anvil/);
    assert.match(lines(at, "decision", "list", id), /idea ready {2}Clay lamp \(/);
  });

  test("a damaged line is named and skipped, and the others are shown", () => {
    writeFileSync(
      record(),
      `${stated(12, "asset current", ["lantern"], "keep it")}{"at":"2026-12-1\n[]\n${stated(13, "asset current", ["lantern"], "x").replace("2026-12-13", "2026-13-45")}${stated(14, "approve undo", ["anvil"], "no")}`,
    );
    const { decisions, damaged } = list();
    assert.equal(decisions.length, 2);
    assert.deepEqual(
      damaged.map(({ line }) => line),
      [2, 3, 4],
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

  test("two links made at the same moment keep their own words", () => {
    const at_once = "2026-12-12T10:00:00.000Z";
    const link = { from: "anvil", reason: "same lamp", attached_by: CHAT };
    saveAttached(at.world.store, "lantern", [
      { ...link, version: 1, attached_at: "2026-12-12T09:59:59.950Z" },
      { ...link, version: 2, attached_at: at_once },
    ]);
    recordWords(
      at.world.store,
      { by: CHAT, words: "only the second" },
      { decision: "asset attach", named: ["lantern", "anvil"], versions: [2], at: at_once },
    );
    assert.deepEqual(attachedSaid().sort(), [
      [1, NO_WORDS],
      [2, "“only the second”"],
    ]);
  });

  test("a damaged line keeps the asset readable, and missing words then say why", () => {
    answer(at, "asset", "current", "lantern", "3", ...SESSION, "--words", "three is better");
    writeFileSync(record(), readFileSync(record(), "utf8").slice(0, 40));
    assert.equal(lineOf().kept_version?.said, WORDS_NOT_READ);
  });

  test("a record that cannot be read stops nothing, and every answer says so", () => {
    writeFileSync(record(), stated(12, "asset current", ["lantern"], "keep it"));
    const { id } = answer<{ id: string }>(at, "idea", "add", "--title", "Clay lamp", "--note", "a lamp of clay");
    chmodSync(record(), 0o000);
    try {
      const kept = answer<{ changed: boolean; words_not_recorded?: string }>(
        at,
        ...["asset", "current", "lantern", "3", ...SESSION, "--words", "three is better"],
      );
      assert.equal(kept.changed, true);
      assert.match(kept.words_not_recorded ?? "", /EACCES/);
      assert.equal(lineOf().kept_version?.said, WORDS_NOT_READ);
      const listed = lines(at, "decision", "list");
      assert.match(listed, /stated-decisions\.jsonl cannot be read: .*EACCES/);
      assert.doesNotMatch(listed, /no decision/);
      const done = thurcast(at, "idea", "ready", id, ...SESSION);
      assert.equal(done.code, 0, done.stderr);
      assert.match(done.stderr, /done, but not written to the record of stated decisions: .*EACCES/);
      answer(at, "asset", "current", "lantern", "--newest", ...SESSION);
    } finally {
      chmodSync(record(), 0o644);
    }
  });

  test("words written after a line that was cut short are kept", () => {
    writeFileSync(record(), stated(12, "asset current", ["lantern"], "keep it").slice(0, 40));
    answer(at, "asset", "current", "lantern", "3", ...SESSION, "--words", "three is better");
    const { decisions, damaged } = list("lantern");
    assert.deepEqual(
      decisions.map(({ said }) => said),
      ["“three is better”"],
    );
    assert.deepEqual(
      damaged.map(({ line }) => line),
      [1],
    );
  });

  test("each decision takes one line, with the version it was about", () => {
    const words = ["three is better", "31 Dec 2026, 18:20  approve undo  anvil  owner"].join("\r\n");
    answer(at, "asset", "current", "lantern", "3", ...SESSION, "--words", words);
    const listed = lines(at, "decision", "list").trim().split("\n");
    assert.equal(listed.length, 1, listed.join("\n"));
    assert.match(listed[0] as string, /asset current {2}lantern, Version 3 {2}owner/);
    assert.match(lines(at, "asset", "versions", "lantern"), /three is better 31 Dec 2026/);
    assert.doesNotMatch(lines(at, "decision", "list"), /\r/);
    answer(at, "asset", "current", "lantern", "--newest", ...SESSION, "--words", "the last one");
    assert.match(lines(at, "decision", "list"), /asset current --newest {2}lantern {2}owner/);
  });

  test("with nothing to show, it says which decisions are kept elsewhere", () => {
    assert.match(lines(at, "decision", "list", "anvil"), /run list has the reviews and picks/);
  });
});
