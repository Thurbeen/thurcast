import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { addReference, readLibrary } from "../../core/src/references/library.ts";
import { readReviews } from "../../core/src/runner/plan.ts";
import { readQueue } from "../../core/src/runner/queue.ts";
import { addBatch, batch, cli, makeWorld, stage, tempDir } from "../../core/test/runner/support.ts";
import { controlOf } from "../src/config.ts";
import { editEntry } from "../src/references.ts";
import type { Refused } from "../src/review.ts";
import { recordDecision } from "../src/review.ts";
import { designPick, stageReview, steps } from "../src/steps.ts";
import { currentOnThePage } from "../src/asset-current.ts";
import { documentOf, fiveVersions, scopeOf, withAPerson } from "./asset-current-support.ts";
import { answer, projectWithRules, refusal, shownIn, shownNow, type Side, thurcast } from "./command-support.ts";
import { configFileOf, configOf } from "./replaced-store.ts";

const CLI = join(import.meta.dirname, "..", "src", "launch.mjs");
const PROPS = ["--session", "props"];

function drawn(): Side {
  const world = makeWorld();
  const at = { ...world, env: { ...world.env, XDG_CACHE_HOME: tempDir("since-cache") } };
  const concept = stage("concept", { gate: "owner", params: { files: ["picture.png"] } });
  assert.equal(addBatch(at, batch(at, "b1", ["lantern"], [concept])).code, 0);
  cli(at, "run");
  return { world: at, config: configFileOf(at) };
}

const LANTERN = { asset: "lantern", round: "r1", stage: "concept" };
const decisions = ({ world }: Side) => readReviews(world.store).map(({ decision }) => decision);

async function refused(work: () => unknown): Promise<Refused> {
  try {
    await work();
  } catch (error) {
    return error as Refused;
  }
  return assert.fail("it was not refused");
}
const lastIn = ({ details }: Refused) => details.last as Record<string, unknown> | null;

test("an agent that showed the result before another decision is told that decision, not to draw the sheet again", () => {
  const at = drawn();
  const shown = shownNow(at, "lantern", "concept");
  answer(at, "review", "redo", "lantern", "r1", "concept", ...shown, "--comment", "wider", ...PROPS);

  const { error } = refusal(at, "review", "approve", "lantern", "r1", "concept", ...shown, "--session", "lamps");
  assert.match(error, /lantern was sent back for a redo by owner, through session props on .*: “wider”, since it was/);
  assert.doesNotMatch(error, /drawn again/);
  assert.deepEqual(decisions(at), ["redo"]);

  const now = shownNow(at, "lantern", "concept");
  assert.notDeepEqual(now, shown);
  answer(at, "review", "approve", "lantern", "r1", "concept", ...now, "--session", "lamps");
  assert.deepEqual(decisions(at), ["redo", "approved"]);
});

test("an agent that repeats its own approval with the same value is told that it is recorded", () => {
  const at = drawn();
  const shown = shownNow(at, "lantern", "concept");
  for (let time = 0; time < 2; time++) answer(at, "review", "approve", "lantern", "r1", "concept", ...shown, ...PROPS);
  assert.deepEqual(decisions(at), ["approved"]);
});

test("of two programs that decide at the same moment, one is recorded and the other refused", async () => {
  const at = drawn();
  const shown = shownNow(at, "lantern", "concept");
  const lock = new DatabaseSync(join(at.world.store, "_pipeline", ".reviews.lock"));
  lock.exec("BEGIN EXCLUSIVE");
  const programs = [["approve"], ["redo", "--comment", "wider"]].map(([decision = "", ...more]) => {
    const step = ["review", decision, "lantern", "r1", "concept", ...shown, ...more, ...PROPS];
    const child = spawn(process.execPath, [CLI, "--config", at.config, "--json", ...step], { env: at.world.env });
    let stderr = "";
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    return new Promise<{ code: number | null; stderr: string }>((done) =>
      child.on("close", (code) => done({ code, stderr })),
    );
  });
  await sleep(4000);
  assert.deepEqual(decisions(at), [], "both wait for the lock");
  lock.close();
  const ended = await Promise.all(programs);
  assert.equal(ended.filter(({ code }) => code === 0).length, 1, JSON.stringify(ended));
  assert.match(ended.find(({ code }) => code !== 0)?.stderr ?? "", /since it was shown/);
  assert.equal(decisions(at).length, 1);
});

test("a decision that was withdrawn leaves the one before it as the last", async () => {
  const at = drawn();
  const config = configOf(at.world);
  const before = await stageReview(config, { ...LANTERN, decision: "qa-passed", after: null });
  const { listed } = answer<{ listed: string }>(at, "approve", "lantern", "--dry-run");
  const { call } = answer<{ call: string }>(at, "approve", "lantern", "--listed", listed, "--words", "yes", ...PROPS);
  const approvedAt = readReviews(at.world.store).at(-1)?.at;
  answer(at, "approve", "undo", call, ...PROPS);

  const redo = { ...LANTERN, decision: "redo", comment: "wider" };
  const error = await refused(() => stageReview(config, { ...redo, after: approvedAt }));
  assert.deepEqual([error.status, lastIn(error)?.decision, lastIn(error)?.at], [409, "qa-passed", before.at]);
  await stageReview(config, { ...redo, after: before.at });
  assert.deepEqual(decisions(at), ["qa-passed", "redo"]);
});

test("a design picked on an old page is refused also when it would replace the pick, and queues nothing", async () => {
  const at = projectWithRules();
  const { world } = at;
  const previews = batch(
    world,
    "previews",
    [{ id: "lantern", kind: "hero", brief: { prompt: "One lantern", seed: 7 }, params: {} }],
    [stage("preview", { gate: "owner", params: { files: ["design-1.png", "design-2.png"] } })],
  );
  assert.equal(addBatch(world, previews).code, 0);
  cli(world, "run");
  const { config } = scopeOf(at);
  const pick = (design: number, more: object) =>
    designPick(config, { asset: "lantern", round: "r1", design, after: null, ...more });
  await pick(1, {});
  const queued = readQueue(world.store).length;

  const error = await refused(() => pick(2, { replace: true }));
  assert.deepEqual(
    [error.status, error.details.code, lastIn(error)?.comment],
    [409, "decided-since", "picked design 1"],
  );
  assert.equal(readQueue(world.store).length, queued);
  assert.equal(decisions(at).length, 1);

  await pick(1, {});
  assert.equal(decisions(at).length, 1, "the same pick again is the same decision");
  await pick(2, { replace: true, after: lastIn(error)?.at });
  assert.equal(decisions(at).length, 2);
});

test("picks from two rounds are one choice: the second old page is told of the first pick", async () => {
  const at = projectWithRules();
  const { world } = at;
  const drawnIn = (round: string) =>
    batch(
      world,
      `previews-${round}`,
      [{ id: "lantern", kind: "hero", brief: { prompt: `One lantern of ${round}`, seed: 7 }, params: {} }],
      [stage("preview", { gate: "owner", params: { files: ["design-1.png", "design-2.png"], drawn_in: round } })],
      { round },
    );
  for (const round of ["r1", "r2"]) {
    assert.equal(addBatch(world, drawnIn(round)).code, 0);
    assert.equal(cli(world, "run").code, 0);
  }
  const { config } = scopeOf(at);
  const shown = shownIn(answer(at, "sheet", "previews", "lantern", "--round", "r1"), "preview", "r1");
  await designPick(config, { asset: "lantern", round: "r2", design: 1, after: null });

  const error = await refused(() => designPick(config, { asset: "lantern", round: "r1", design: 2, after: null }));
  assert.deepEqual([error.details.code, lastIn(error)?.comment], ["decided-since", "picked design 1"]);
  assert.match(
    refusal(at, "gate", "pick", "lantern", "r1", "2", ...shown, ...PROPS).error,
    /picked design 1” in round r2, since it was shown/,
  );
  const previews = steps(config).assets.find(({ id }) => id === "lantern")?.previews as unknown as {
    after: string;
  }[];
  assert.deepEqual([...new Set(previews.map(({ after }) => after))], [lastIn(error)?.at]);
  assert.equal(decisions(at).length, 1);
});

test("an image of the older decisions file is refused once when another decision came between", async () => {
  const { store } = makeWorld();
  const picture = "concept/m1/concept.png";
  mkdirSync(join(store, "stool", "concept", "m1"), { recursive: true });
  writeFileSync(join(store, "stool", picture), "a picture");
  const rounds = { m1: { stages: { concept: { files: { [picture]: "sha-stool" } } } } };
  writeFileSync(join(store, "stool", "manifest.json"), JSON.stringify({ rounds }));
  const rows = [{ id: "stool", kind: "prop", status: "covered", round: "m1", present: ["front"] }];
  const coverage = join(store, "_pipeline", "coverage.json");
  writeFileSync(coverage, JSON.stringify({ rows }));
  const at: Side = { world: { ...makeWorld(), store }, config: join(tempDir("since-images"), "dashboard.json") };
  const project = {
    id: "demo",
    store,
    progress: { coverage: "_pipeline/coverage.json" },
    review: { decisions: "_pipeline/approvals.json", notify: [] },
  };
  writeFileSync(at.config, JSON.stringify({ projects: [project] }));
  const { config } = scopeOf(at);
  const stool = { asset: "stool", round: "m1", after: null };
  await recordDecision(config, { ...stool, decision: "comment", text: "wider" });

  const error = await refused(() => recordDecision(config, { ...stool, decision: "approve" }));
  assert.deepEqual([error.status, lastIn(error)?.decision, lastIn(error)?.comment], [409, "redo", "wider"]);
  const { decision } = await recordDecision(config, { ...stool, after: lastIn(error)?.at, decision: "approve" });
  assert.equal(decision, "approved");
});

test("a version kept on an old page is refused once when another was kept since", async () => {
  const at = withAPerson(fiveVersions());
  const scope = scopeOf(at);
  const keep = (asked: object) =>
    currentOnThePage(scope, controlOf(scope.config), "owner", { asset: "lantern", after: null, ...asked });
  const { kept_at } = (await keep({ version: 1 })) as { kept_at: string };

  const error = await refused(() => keep({ version: 2 }));
  assert.deepEqual(
    [error.status, error.details.code, lastIn(error)],
    [409, "decided-since", { decision: "kept Version 1", by: "owner", at: kept_at, comment: "" }],
  );
  assert.equal(documentOf(at).assets.lantern?.version, 1);
  assert.equal(((await keep({ version: 1 })) as { changed: boolean }).changed, false);

  await keep({ version: 2, after: kept_at });
  assert.equal(documentOf(at).assets.lantern?.version, 2);
  const followed = await refused(() => keep({ newest: true, after: kept_at }));
  assert.equal(lastIn(followed)?.decision, "kept Version 2");
  assert.equal(thurcast(at, "asset", "current", "lantern", "3", ...PROPS).code, 0, "a typed command names nothing");
});

test("the text of an idea edited on an old page is refused, and two different fields both stand", async () => {
  const { store } = makeWorld();
  const { id } = await addReference(store, { title: "Storm lamp", note: "Wet brass", by: "owner" });
  const config = { ...configOf({ ...makeWorld(), store }) };
  const edit = (body: object) => editEntry({ config }, { id, ...body });
  const idea = () => readLibrary(store)[0];
  await edit({ note: "Dry brass", was: { note: "Wet brass" } });

  const error = await refused(() => edit({ note: "Copper", was: { note: "Wet brass" } }));
  assert.deepEqual(
    [error.status, error.details.code, error.details.last],
    [409, "decided-since", { note: "Dry brass" }],
  );
  assert.equal(idea()?.note, "Dry brass");
  await edit({ title: "Dock lamp", was: { title: "Storm lamp" } });
  await edit({ note: "Dry brass", was: { note: "Wet brass" } });
  assert.deepEqual([idea()?.title, idea()?.note], ["Dock lamp", "Dry brass"]);
  assert.equal((await refused(() => edit({ note: "Copper", was: { note: 3 } }))).status, 400);
});
