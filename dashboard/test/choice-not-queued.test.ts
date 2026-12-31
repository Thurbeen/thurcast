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
  const shape = stage("shape", { params: { files: ["shape.txt"] } });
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

function choose(at: Side, asset: string, step: string, ...choice: string[]) {
  return thurcast(at, "review", "approve", asset, "r1", step, ...choice, "--comment", "clean", "--session", "props");
}

function chooseWhileTheQueueIsLocked(at: Side, asset: string, step: string, ...choice: string[]) {
  const queue = join(at.world.store, "_pipeline", "queue");
  chmodSync(queue, 0o555);
  const { stderr } = choose(at, asset, step, ...choice);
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
    params: { files: ["seed-1.cutout.png", "seed-2.cutout.png"] },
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
});
