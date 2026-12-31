import assert from "node:assert/strict";
import { chmodSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { queueShapeTries } from "../../core/test/rental/shape-tries-fixture.ts";
import {
  addBatch,
  batch,
  cli,
  fakeWorker,
  makeWorld,
  readManifestJson,
  stage,
  tempDir,
  type World,
  workerNotes,
} from "../../core/test/runner/support.ts";
import { readReviews } from "../../core/src/runner/plan.ts";
import { type Config, loadDashboard } from "../src/config.ts";
import type { BatchStanding } from "../src/standing.ts";
import { status } from "../src/status.ts";
import { type Side, thurcast } from "./command-support.ts";

function sideWithBatchB(world: World): Side {
  const folder = tempDir("choice-not-queued");
  const template = join(folder, "batch-b.json");
  const shape = stage("shape", { params: { files: ["shape.txt"], size: 1 } });
  const workers = { fake: fakeWorker(world) };
  writeFileSync(
    template,
    JSON.stringify({ version: 2, name: "b", project: "Tabletop", round: "r1", workers, stages: [shape] }),
  );
  const config = join(folder, "dashboard.json");
  const project = { id: "demo", name: "Demo", store: world.store, batch_b: template };
  writeFileSync(config, JSON.stringify({ projects: [project] }));
  return { world, config };
}

function chooseIn(at: Side, round: string, asset: string, step: string, ...choice: string[]) {
  return thurcast(at, "review", "approve", asset, round, step, ...choice, "--comment", "clean", "--session", "props");
}

const choose = (at: Side, asset: string, step: string, ...choice: string[]) =>
  chooseIn(at, "r1", asset, step, ...choice);

const chooseWhileTheQueueIsLocked = (at: Side, asset: string, step: string, ...choice: string[]) =>
  chooseInWhileTheQueueIsLocked(at, "r1", asset, step, ...choice);

function chooseInWhileTheQueueIsLocked(at: Side, round: string, asset: string, step: string, ...choice: string[]) {
  const queue = join(at.world.store, "_pipeline", "queue");
  chmodSync(queue, 0o555);
  const { stderr } = chooseIn(at, round, asset, step, ...choice);
  chmodSync(queue, 0o755);
  assert.match(stderr, /is recorded, but its batch could not be queued/);
}

const standingOf = (at: Side, name: string) =>
  status(loadDashboard(at.config, undefined).projects[0] as Config).batches.find((each) => each.name === name);
const summaryOf = ({ standing, reason, next }: Partial<BatchStanding> = {}) => ({ standing, reason, next });

const stillNeeds = (choice: string, next: string) => ({
  standing: "on hold",
  reason: `nothing asked, not continued; ${choice} is recorded, but its batch is not queued`,
  next: `thurcast review approve ${next} --comment "WHY"`,
});

async function scoredTries(): Promise<Side> {
  const world = makeWorld();
  await queueShapeTries(world);
  assert.equal(cli(world, "run").code, 0);
  return sideWithBatchB(world);
}

function cutSeeds(): Side {
  const world = makeWorld();
  const cutout = stage("cutout", {
    gate: "owner",
    params: { files: ["seed-1.cutout.png", "seed-2.cutout.png"], size: 1 },
  });
  assert.equal(addBatch(world, batch(world, "cutouts", ["jug"], [cutout])).code, 0);
  assert.equal(cli(world, "run").code, 0);
  return sideWithBatchB(world);
}

const TRY_3 = stillNeeds("try 3", "scout r1 winner --try 3");
const SEED_2 = stillNeeds("seed 2", "jug r1 cutout --seed 2");

describe("status after a choice was recorded and its batch was not queued", { concurrency: 3 }, () => {
  test("says that the asset needs the shape try, and never that the batch is ready to start", async () => {
    const at = await scoredTries();
    chooseWhileTheQueueIsLocked(at, "scout", "winner", "--try", "3");

    assert.deepEqual(summaryOf(standingOf(at, "b-scout")), TRY_3);

    assert.equal(choose(at, "scout", "winner", "--try", "3").code, 0);
    assert.equal(standingOf(at, "b-scout")?.standing, "ready to start");
    assert.equal(readReviews(at.world.store).length, 1);
  });

  test("does not offer or run the try that was replaced", async () => {
    const at = await scoredTries();
    assert.equal(choose(at, "scout", "winner", "--try", "1").code, 0);
    chooseWhileTheQueueIsLocked(at, "scout", "winner", "--try", "3");

    assert.deepEqual(summaryOf(standingOf(at, "b-scout")), TRY_3);
    cli(at.world, "run");
    assert.deepEqual(
      workerNotes(at.world).filter((note) => note.stage === "texture"),
      [],
    );

    assert.equal(choose(at, "scout", "winner", "--try", "3").code, 0);
    cli(at.world, "run");
    const textured = readManifestJson(at.world, "scout").rounds.r1?.stages.texture;
    assert.deepEqual(
      Object.keys(textured?.inputs ?? {}).filter((name) => name.startsWith("shape/")),
      ["shape/try-3.glb"],
    );
  });

  test("says that the asset needs the kept seed", () => {
    const at = cutSeeds();
    chooseWhileTheQueueIsLocked(at, "jug", "cutout", "--seed", "2");

    assert.deepEqual(summaryOf(standingOf(at, "cutouts")), SEED_2);

    assert.equal(choose(at, "jug", "cutout", "--seed", "2").code, 0);
    assert.equal(standingOf(at, "cutouts"), undefined);
    assert.equal(standingOf(at, "b-jug")?.standing, "ready to start");
  });

  test("does not offer or run the seed that was replaced", () => {
    const at = cutSeeds();
    assert.equal(choose(at, "jug", "cutout", "--seed", "1").code, 0);
    chooseWhileTheQueueIsLocked(at, "jug", "cutout", "--seed", "2");

    assert.deepEqual(summaryOf(standingOf(at, "cutouts")), SEED_2);
    assert.equal(standingOf(at, "b-jug")?.standing, "on hold");
    cli(at.world, "run");
    assert.equal(readManifestJson(at.world, "jug").rounds.r1?.stages.shape, undefined);
  });

  test("asks for nothing once the work of the seed is made, even when its batch left the queue", () => {
    const at = cutSeeds();
    assert.equal(choose(at, "jug", "cutout", "--seed", "2").code, 0);
    cli(at.world, "run");
    const entry = join(at.world.store, "_pipeline", "queue", "b-jug.json");

    rmSync(entry);
    assert.equal(standingOf(at, "cutouts"), undefined);
  });

  test("names a seed that was kept again while the queue holds another one", () => {
    const at = cutSeeds();
    assert.equal(choose(at, "jug", "cutout", "--seed", "1").code, 0);
    cli(at.world, "run");
    assert.equal(choose(at, "jug", "cutout", "--seed", "2").code, 0);
    chooseWhileTheQueueIsLocked(at, "jug", "cutout", "--seed", "1");

    assert.deepEqual(summaryOf(standingOf(at, "cutouts")), stillNeeds("seed 1", "jug r1 cutout --seed 1"));
    assert.equal(standingOf(at, "b-jug")?.standing, "on hold");
  });

  test("holds the batch of an earlier round when the seed of a later round is not queued", () => {
    const at = cutSeeds();
    assert.equal(choose(at, "jug", "cutout", "--seed", "1").code, 0);
    const again = ["asset", "regenerate", "jug", "--comment", "wider", "--set", "cutout.size=9"];
    const regenerated = thurcast(at, ...again);
    assert.equal(regenerated.code, 0, regenerated.stderr);
    cli(at.world, "run", "--batch", JSON.parse(regenerated.stdout).batch);
    const round = Object.keys(readManifestJson(at.world, "jug").rounds).find((name) => name !== "r1") as string;
    chooseInWhileTheQueueIsLocked(at, round, "jug", "cutout", "--seed", "2");

    assert.equal(standingOf(at, "b-jug")?.standing, "on hold");
    cli(at.world, "run");
    assert.equal(readManifestJson(at.world, "jug").rounds.r1?.stages.shape, undefined);
  });
});

describe("a batch for another seed than the kept one, whose own batch is queued", { concurrency: 2 }, () => {
  const compareWithSeed2 = (at: Side) => {
    const { outputs = {} } = readManifestJson(at.world, "jug").rounds.r1?.stages.cutout ?? {};
    const [file, sha256] = Object.entries(outputs).find(([path]) => path.includes("seed-2")) as [string, string];
    const compare = batch(at.world, "compare", ["jug"], [stage("shape", { params: { files: ["shape.txt"] } })]);
    for (const spec of compare.assets)
      Object.assign(spec, {
        approved: [{ stage: "cutout", round: "r1" }],
        inputs: { shape: { "cutout/seed-2.cutout.png": { file, sha256 } } },
      });
    const added = addBatch(at.world, compare);
    assert.equal(added.code, 0, added.stderr);
  };

  test("starts when it was added to compare the seeds", () => {
    const at = cutSeeds();
    assert.equal(choose(at, "jug", "cutout", "--seed", "1").code, 0);
    compareWithSeed2(at);
    assert.equal(standingOf(at, "compare")?.standing, "ready to start");
  });

  test("starts when the work of the kept seed is made and its batch left the queue", () => {
    const at = cutSeeds();
    assert.equal(choose(at, "jug", "cutout", "--seed", "1").code, 0);
    cli(at.world, "run");
    rmSync(join(at.world.store, "_pipeline", "queue", "b-jug.json"));
    compareWithSeed2(at);
    assert.equal(standingOf(at, "cutouts"), undefined);
    assert.equal(standingOf(at, "compare")?.standing, "ready to start");
  });

  test("is queued as a rerun of an earlier version", () => {
    const at = cutSeeds();
    assert.equal(choose(at, "jug", "cutout", "--seed", "1").code, 0);
    cli(at.world, "run");
    const again = ["asset", "regenerate", "jug", "--comment", "wider", "--set", "shape.size=9"];
    const regenerated = thurcast(at, ...again);
    assert.equal(regenerated.code, 0, regenerated.stderr);
    cli(at.world, "run");
    const round = Object.keys(readManifestJson(at.world, "jug").rounds).find((name) => name !== "r1") as string;
    assert.equal(choose(at, "jug", "cutout", "--seed", "2").code, 0);

    const rerun = thurcast(at, "batch", "rerun", "jug", "shape", round, "--set", "size=12");
    assert.equal(rerun.code, 0, rerun.stderr);
  });
});
