import assert from "node:assert/strict";
import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, test } from "node:test";
import { keepVersion } from "../../core/src/current-version.ts";
import { lock, runnerLockName } from "../../core/src/runner/lock.ts";
import type { Batch } from "../../core/src/runner/schema.ts";
import { cube, scratchFolder, writeGlb, writePng } from "../../core/test/mesh/shapes.ts";
import { batch, readManifestJson, stage } from "../../core/test/runner/support.ts";
import { type RunningDashboard, startDashboard } from "./dashboard-server.ts";
import { Browser, findChromium, VIEWPORTS, type Viewport } from "./browser.ts";
import {
  answer,
  emptyProject,
  fileOf,
  lines,
  refusal,
  shownIn,
  shownNow,
  type Side,
  thurcast,
} from "./command-support.ts";

type Added = { round: string; still_asks?: string; approving_settles_it?: boolean; state: string; reason?: string };
type Status = { waiting: { asset: string; round: string; stage: string }[] };

const outside = scratchFolder();
const ASSET = "lantern";
let files = 0;
let at: Side;

const picture = () => {
  files += 1;
  const shade = files;
  return writePng(outside, `picture-${shade}`, 48, 48, (x, y) => [x * 4, y * 4, shade * 9, 255]);
};

async function newModel(): Promise<string[]> {
  files += 1;
  const model = await writeGlb(outside, `model-${files}`, [cube()], { translation: [files, 0, 0] });
  return ["asset", "add-model", ASSET, model, "--still", picture()];
}

const asked = () =>
  answer<Status>(at, "status")
    .waiting.map(({ round, stage: step }) => `${round}/${step}`)
    .sort();

const sourceOf = (round: string) =>
  readManifestJson(at.world, ASSET).rounds[round]?.stages.game?.metrics?.made_from_picture;

describe("a model added again with a picture file of its own", () => {
  beforeEach(async () => {
    at = emptyProject();
    const params = { concept: { copies: { "concept.png": picture() } } };
    const spec = batch(
      at.world,
      "props-1",
      [{ id: ASSET, kind: "item", params }],
      [stage("concept", { gate: "owner" })],
    );
    answer(at, "batch", "add", fileOf("props-1.json", spec));
    answer(at, "batch", "run", "props-1");
    answer(at, ...(await newModel()));
    assert.deepEqual(asked(), ["model-1/game"]);
  });

  test("asks once with the picture that the caller names", async () => {
    const added = answer<Added>(at, ...(await newModel()), "--picture", picture(), "--made-from", "r1/concept");
    assert.deepEqual(asked(), [`${added.round}/game`]);
    assert.deepEqual(sourceOf(added.round), { round: "r1", stage: "concept" });
    assert.equal(added.still_asks, undefined);
    answer(at, "review", "approve", ASSET, added.round, "game", ...shownNow(at, ASSET, "game"));
    assert.deepEqual(asked(), []);
  });

  test("guesses nothing when the caller names none, and says which picture still asks", async () => {
    const added = answer<Added>(at, ...(await newModel()), "--picture", picture());
    assert.deepEqual(asked(), [`${added.round}/game`, "r1/concept"].sort());
    assert.equal(sourceOf(added.round), undefined);
    assert.deepEqual([added.still_asks, added.approving_settles_it], ["r1/concept", true]);
    assert.match(
      lines(at, ...(await newModel()), "--picture", picture()),
      /r1\/concept still asks by itself, and approving this model settles it/,
    );
  });

  test("refuses a step that is no picture of the asset, and adds nothing", async () => {
    for (const named of ["r9/concept", "r1/views", "model-1/game", "concept", "constructor/concept"]) {
      const { error } = refusal(at, ...(await newModel()), "--picture", picture(), "--made-from", named);
      assert.match(error, /--made-from takes ROUND\/STAGE/);
    }
    const { error } = refusal(at, ...(await newModel()), "--made-from", "r1/concept");
    assert.match(error, /--made-from goes with --picture/);
    assert.deepEqual(asked(), ["model-1/game"]);
  });
});

function draw(round: string, step: string, files: string[]) {
  const copies = Object.fromEntries(files.map((file) => [file, picture()]));
  const spec = batch(
    at.world,
    `${round}-${step}`,
    [{ id: ASSET, kind: "item", params: { [step]: { copies } } }],
    [stage(step, { gate: "owner" })],
    { round },
  );
  answer(at, "batch", "add", fileOf(`${round}-${step}.json`, spec));
  answer(at, "batch", "run", `${round}-${step}`);
}

test("a first model keeps the picture that the caller names, also when a newer picture is there", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  draw("r2", "concept", ["concept.png"]);
  const added = answer<Added>(at, ...(await newModel()), "--picture", picture(), "--made-from", "r1/concept");
  assert.deepEqual(sourceOf(added.round), { round: "r1", stage: "concept" });
  assert.deepEqual(asked(), [`${added.round}/game`, "r2/concept"].sort());
});

test("a preview of several designs, and a step without a picture, cannot be named", async () => {
  at = emptyProject();
  draw("r1", "preview", ["design-1.png", "design-2.png"]);
  const named = async (step: string) =>
    refusal(at, ...(await newModel()), "--picture", picture(), "--made-from", step).error;
  assert.match(await named("r1/preview"), /holds several designs/);
  const manifest = readManifestJson(at.world, ASSET);
  const made = manifest.rounds.r1?.stages.preview;
  assert.ok(made);
  made.outputs = {};
  writeFileSync(join(at.world.store, ASSET, "manifest.json"), JSON.stringify(manifest));
  assert.match(await named("r1/preview"), /takes ROUND\/STAGE of a picture/);
});

test("a model of an older picture does not claim to settle the newer one", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  draw("r2", "concept", ["concept.png"]);
  const oldPicture = join(at.world.store, ASSET, "concept", "r1", "concept.png");
  const added = answer<Added>(at, ...(await newModel()), "--picture", oldPicture);
  assert.deepEqual([added.still_asks, added.approving_settles_it], ["r2/concept", false]);
  answer(at, "review", "approve", ASSET, added.round, "game", ...shownNow(at, ASSET, "game"));
  assert.deepEqual(asked(), ["r2/concept"]);
});

test("a model beside a kept version says that its approval closes the picture of that version", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  draw("r1", "render", ["render.png"]);
  const concept = join(at.world.store, ASSET, "concept", "r1", "concept.png");
  answer(at, ...(await newModel()), "--picture", concept);
  keepVersion(at.world.store, ASSET, { version: 1, kept_by: "owner", was: 1 });
  const added = answer<Added>(at, ...(await newModel()), "--picture", picture());
  assert.deepEqual([added.still_asks, added.approving_settles_it], ["r1/render", true]);
  const { sheet } = answer<{ sheet: unknown }>(at, "asset", "compare", ASSET, "1", "2");
  answer(at, "review", "approve", ASSET, added.round, "game", ...shownIn(sheet, "game", added.round));
  assert.ok(!asked().includes("r1/render"));
});

test("a new model beside a kept version that waits says that Review asks for the kept one first", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  const first = answer<Added>(at, ...(await newModel()));
  assert.deepEqual([first.state, first.reason], ["waiting for you", undefined]);
  keepVersion(at.world.store, ASSET, { version: 1, kept_by: "owner", was: 1 });
  const again = await newModel();
  const added = answer<Added>(at, ...again, "--picture", picture());
  assert.deepEqual([added.state, added.reason], ["not asked", "asked after Version 1, which you keep"]);
  assert.deepEqual(asked(), ["model-1/game"]);
  const text = lines(at, ...(await newModel()), "--picture", picture());
  assert.match(text, /the model is added, not asked \(asked after Version 1, which you keep\)/);
});

test("a check of a model that waits is not asked, and the answer names the command that takes it", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  answer<Added>(at, ...(await newModel()));
  const writesAReport = `require("node:fs").writeFileSync(process.argv[1] + "/report.txt", "closed")`;
  const check = ["Check mesh", "--tool", "mesh-check@1.0.0", "--from", "game"];
  const checked = answer<Added & { stage: string; next: string }>(
    at,
    ...["step", "run", ASSET, ...check, "--", process.execPath, "-e", writesAReport, "{out}"],
  );
  assert.deepEqual([checked.state, checked.reason], ["not asked", "it is neither the picture nor the 3D result"]);
  assert.deepEqual(asked(), ["model-1/game"]);
  const words = `review approve ${ASSET} ${checked.round} ${checked.stage} --comment`;
  assert.equal(checked.next, `thurcast ${words} "WHY"`);
  answer(at, ...words.split(" "), "no holes", ...shownNow(at, ASSET, checked.stage));
});

test("a picture whose file is gone is not said to ask", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  answer(at, ...(await newModel()));
  rmSync(join(at.world.store, ASSET, "concept", "r1"), { recursive: true });
  const added = answer<Added>(at, ...(await newModel()), "--picture", picture());
  assert.equal(added.still_asks, undefined);
});

const FINAL = "This model is final: it was made outside Thurcast, and no step follows.";
const SETTLES = `${FINAL} Its approval settles the picture (concept of r1).`;
const rigged = await writeGlb(outside, "rigged", [cube()], { translation: [0, 9, 0] });
const APPROVED_MODEL = { when_approved: SETTLES };

async function aModelOfThePicture(round = "r1"): Promise<Added> {
  const drawing = join(at.world.store, ASSET, "concept", round, "concept.png");
  return answer<Added>(at, ...(await newModel()), "--picture", drawing);
}

const approve = ({ round }: Added) =>
  lines(at, "review", "approve", ASSET, round, "game", ...shownNow(at, ASSET, "game"));

test("the approval of an added model says that it is final, that it settled the picture and that no step follows", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  const said = approve(await aModelOfThePicture());
  assert.ok(said.includes(SETTLES), said);
  assert.deepEqual(asked(), []);
});

test("it says so too when no picture waited, and names a newer picture that still waits", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  answer(at, "review", "approve", ASSET, "r1", "concept", ...shownNow(at, ASSET, "concept"));
  assert.ok(approve(await aModelOfThePicture()).includes(`${FINAL} It settles no picture.\n`));

  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  draw("r2", "concept", ["concept.png"]);
  const said = approve(await aModelOfThePicture());
  assert.ok(said.includes(`${SETTLES} concept of r2 still waits for you.`), said);
  assert.deepEqual(asked(), ["r2/concept"]);
});

test("a list of approvals says it beside the added model, and a redo or a model made here says nothing of it", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  const { round } = await aModelOfThePicture();
  const redone = lines(
    at,
    "review",
    "redo",
    ASSET,
    round,
    "game",
    "--comment",
    "rounder",
    ...shownNow(at, ASSET, "game"),
  );
  assert.doesNotMatch(redone, /final/);

  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  await aModelOfThePicture();
  const { listed } = answer<{ listed: string }>(at, "approve", ASSET, "--dry-run");
  const { approved } = answer<{ approved: { when_approved?: string }[] }>(
    at,
    ...["approve", ASSET, "--listed", listed, "--words", "yes, that one", "--session", "lamp-chat"],
  );
  assert.deepEqual(
    approved.map(({ when_approved }) => ({ when_approved })),
    [APPROVED_MODEL],
  );

  at = emptyProject();
  const made = stage("game", { gate: "owner", params: { copies: { "game.glb": (await newModel())[3] as string } } });
  answer(
    at,
    "batch",
    "add",
    fileOf("made.json", batch(at.world, "made", [{ id: ASSET, kind: "item", params: {} }], [made])),
  );
  answer(at, "batch", "run", "made");
  assert.doesNotMatch(approve({ round: "r1", state: "" }), /final/);
});

test("after a redo the approval still says that it settled the picture", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  const added = await aModelOfThePicture();
  answer(at, ...["review", "redo", ASSET, added.round, "game", "--comment", "rounder"], ...shownNow(at, ASSET, "game"));
  assert.deepEqual(asked(), ["r1/concept"]);
  assert.ok(approve(added).includes(SETTLES));
  assert.deepEqual(asked(), []);
});

function queueRigOn({ round }: Added, needs: string[] = []) {
  const queue = join(at.world.store, "_pipeline", "queue");
  const queued = readdirSync(queue).map((file) => JSON.parse(readFileSync(join(queue, file), "utf8")).batch as Batch);
  const made = queued.find((each) => each.round === round) as Batch;
  const others = needs.map((name) => stage(name));
  const copies = { "rig.glb": rigged };
  const rig = stage("rig", { needs: ["game", ...needs], params: { copies } });
  const later = batch(at.world, "later", made.assets, [...made.stages, ...others, rig], { round });
  answer(at, "batch", "add", fileOf("later.json", { ...later, workers: { ...later.workers, ...made.workers } }));
}

test("a queued step that needs the model is named, and the model is not called final", async () => {
  at = emptyProject();
  const added = answer<Added>(at, ...(await newModel()), "--kind", "item");
  queueRigOn(added, ["skeleton"]);
  const said = approve(added);
  assert.ok(said.includes("This model was made outside Thurcast. Queued from it: rig. It settles no picture."), said);
  assert.doesNotMatch(said, /final/);

  at = emptyProject();
  const held = answer<Added>(at, ...(await newModel()), "--kind", "item");
  queueRigOn(held);
  answer(at, "batch", "stop", "later", "--reason", "not now");
  assert.ok(approve(held).includes("Queued from it: rig (its batch is stopped)."));
});

test("a step of the person's own that starts from the model is named while it is queued and when it failed", async () => {
  const ownStep = ["step", "run", ASSET, "Rig", "--tool", "rig@1.0.0", "--from", "game", "--", process.execPath, "-e"];
  at = emptyProject();
  const added = answer<Added>(at, ...(await newModel()), "--kind", "item");
  const runner = await lock(runnerLockName(at.world.store), "a test");
  try {
    assert.equal(answer<Added>(at, ...ownStep, "", "{out}").state, "queued");
  } finally {
    await runner.release();
  }
  const said = approve(added);
  assert.ok(said.includes("This model was made outside Thurcast. Queued from it: rig."), said);

  at = emptyProject();
  const failing = answer<Added>(at, ...(await newModel()), "--kind", "item");
  thurcast(at, ...ownStep, "process.exit(3)", "{out}");
  const after = approve(failing);
  assert.ok(after.includes("Queued from it: rig (its batch is failed)."), after);
});

test("a queued step that starts from what another step made of the model is named", async () => {
  const own = (name: string, from: string, script: string) => [
    ...["step", "run", ASSET, name, "--tool", "sizes@1.0.0", "--from", from],
    ...["--", process.execPath, "-e", script, "{out}"],
  ];
  at = emptyProject();
  const added = answer<Added>(at, ...(await newModel()), "--kind", "item");
  const writesSizes = 'require("node:fs").writeFileSync(process.argv[1] + "/sizes.txt", "2 by 2")';
  assert.equal(thurcast(at, ...own("Measure", "game", writesSizes)).code, 0);
  const runner = await lock(runnerLockName(at.world.store), "a test");
  try {
    assert.equal(answer<Added>(at, ...own("Fit", "measure", "")).state, "queued");
  } finally {
    await runner.release();
  }
  const said = approve(added);
  assert.ok(said.includes("Queued from it: fit."), said);
});

test("a failed step that was run again with success does not keep the model from being final", async () => {
  const check = (version: string, script: string) =>
    thurcast(
      at,
      ...["step", "run", ASSET, "Check", "--tool", `check@${version}`, "--from", "game"],
      ...["--", process.execPath, "-e", script, "{out}"],
    );
  at = emptyProject();
  const added = answer<Added>(at, ...(await newModel()), "--kind", "item");
  assert.notEqual(check("1.0.0", "process.exit(3)").code, 0);
  assert.equal(check("2.0.0", 'require("node:fs").writeFileSync(process.argv[1] + "/report.txt", "closed")').code, 0);
  assert.ok(approve(added).includes(FINAL));
});

test("a model of the picture is not taken for one made from the added model that keeps that picture as its render", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  const drawing = join(at.world.store, ASSET, "concept", "r1", "concept.png");
  const writesAModel = `require("node:fs").copyFileSync(${JSON.stringify(rigged)}, process.argv[1] + "/form.glb")`;
  const roughForm = ["step", "run", ASSET, "Rough form", "--tool", "form@1.0.0", "--from", "concept"];
  answer(at, ...roughForm, "--", process.execPath, "-e", writesAModel, "{out}");
  const added = answer<Added>(at, ...(await newModel()).slice(0, -1), drawing);
  const said = approve(added);
  assert.ok(said.includes(FINAL), said);
});

test("a model already made from it is named, and the same file added again is not taken for one", async () => {
  at = emptyProject();
  const added = answer<Added>(at, ...(await newModel()), "--kind", "item");
  queueRigOn(added);
  approve(added);
  answer(at, "batch", "run", "later");
  answer(at, ...["review", "redo", ASSET, added.round, "game", "--comment", "rounder"], ...shownNow(at, ASSET, "game"));
  assert.ok(approve(added).includes(`Already made from it: rig of ${added.round}.`));

  at = emptyProject();
  const sameFile = await newModel();
  const first = answer<Added>(at, ...sameFile, "--kind", "item");
  const seen = shownNow(at, ASSET, "game");
  answer(at, ...sameFile.slice(0, -1), picture());
  assert.ok(lines(at, "review", "approve", ASSET, first.round, "game", ...seen).includes(FINAL));
});

test("an approval sent twice does not say the second time that it settled nothing", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  const added = await aModelOfThePicture();
  approve(added);
  assert.doesNotMatch(approve(added), /settles/);
});

test("it names whatever still waits: a picture held back by a kept version, and a newer model", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  draw("r2", "concept", ["concept.png"]);
  const first = await aModelOfThePicture();
  answer(at, "asset", "current", ASSET, "1", "--session", "lamp-chat");
  const said = approve(first);
  for (const step of asked()) assert.ok(said.includes(step.split("/").reverse().join(" of ")), `${step}: ${said}`);

  at = emptyProject();
  const older = answer<Added>(at, ...(await newModel()), "--kind", "item");
  const seen = shownNow(at, ASSET, "game");
  const newer = answer<Added>(at, ...(await newModel()));
  const beside = lines(at, "review", "approve", ASSET, older.round, "game", ...seen);
  assert.ok(beside.includes(`game of ${newer.round} still waits for you.`), beside);
});

test("a list says what is true after it was recorded, not when it was printed", async () => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  await aModelOfThePicture();
  const listed = lines(at, "approve", ASSET, "--dry-run", "--json");
  assert.doesNotMatch(listed, /when_approved|final/);
  draw("r2", "concept", ["concept.png"]);
  const id = (JSON.parse(listed) as { listed: string }).listed;
  const said = lines(at, "approve", ASSET, "--listed", id, "--words", "yes, that one", "--session", "lamp-chat");
  assert.deepEqual(asked(), ["r2/concept"]);
  assert.ok(said.includes(`${SETTLES} concept of r2 still waits for you.`), said);
});

test("Review says it in the message with Undo", {
  skip: findChromium() ? false : "no Chromium found: set CHROME_BIN to run the browser checks",
}, async (t) => {
  at = emptyProject();
  draw("r1", "concept", ["concept.png"]);
  await aModelOfThePicture();
  const dashboard: RunningDashboard = await startDashboard(["--config", at.config]);
  t.after(() => dashboard.server.kill());
  const browser = await Browser.launch(findChromium() as string);
  t.after(() => browser.close());
  await browser.viewport(VIEWPORTS.find(({ name }) => name === "laptop") as Viewport);
  await browser.open(
    `${dashboard.base}/p/demo/review?asset=${ASSET}`,
    "document.querySelector('[data-action=step-approve]')",
  );
  await browser.clickAt(".inbox-detail [data-action=step-approve]");
  const message = await browser.evaluate<string>("document.querySelector('.toasts')?.textContent ?? ''");
  assert.ok(message.includes(`Approved ${ASSET} and its picture. ${SETTLES}`), message);
});
