import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { chmodSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import type { Manifest, StageRecord } from "../src/documents.ts";
import { pinVersions, refuseAnotherReading } from "../src/pin-versions.ts";
import { saveManifest } from "../src/runner/runner.ts";
import { fixedNumbers } from "../src/version-numbers.ts";
import { type FixedNumbers, NO_FIXED_NUMBERS, placedSteps, versionsOf } from "../src/versions.ts";
import { addBatch, batch, cli, makeWorld, readManifestJson, stage, type World } from "./runner/support.ts";

const GENERATED = 300;
const STAGES = ["picture", "cutout", "shape", "reduce"];

function randomFrom(seed: number) {
  let state = seed;
  return (below: number) => {
    state = (Math.imul(state, 1103515245) + 12345) & 0x7fffffff;
    return Math.floor((state / 0x80000000) * below);
  };
}

const hashOf = (text: string) => createHash("sha256").update(text).digest("hex");
const at = (minute: number) => new Date(Date.UTC(2026, 0, 1, 0, minute)).toISOString();

function generated(index: number): Manifest {
  const random = randomFrom(index * 7919 + 1);
  const made: { stage: string; outputs: Record<string, string> }[] = [];
  const rounds: Manifest["rounds"] = {};
  let minute = 0;
  const record = (stageName: string, round: string): StageRecord => {
    const before = made.filter((each) => STAGES.indexOf(each.stage) === STAGES.indexOf(stageName) - 1);
    const source = before[random(before.length)];
    const file = `${stageName}/${round}/${stageName}.png`;
    const outputs = random(5) === 0 ? {} : { [file]: hashOf(`${index} ${file}`) };
    minute += 1 + random(3);
    if (Object.keys(outputs).length) made.push({ stage: stageName, outputs });
    return {
      state: Object.keys(outputs).length ? "checked" : "failed",
      job_key: hashOf(`job ${index} ${file}`),
      inputs: source ? { [`${source.stage}/${source.stage}.png`]: Object.values(source.outputs)[0] ?? "" } : {},
      params: {},
      tool: { name: "fake", version: "1.0.0" },
      image: null,
      outputs,
      metrics: {},
      provenance: { model_revision: null, tool_versions: {}, seed: null, assetgen_commit: "unknown" },
      run: { batch: `b${random(4)}`, started_at: at(minute) },
    };
  };
  const names = Array.from({ length: 2 + random(4) }, (_, round) => `r${round + 1}`);
  const wanted = names.flatMap((round) =>
    STAGES.filter(() => random(3) > 0).map((stageName) => ({ round, stageName })),
  );
  const late = wanted.filter(() => random(4) === 0);
  for (const { round, stageName } of [...wanted.filter((each) => !late.includes(each)), ...late]) {
    const redoOf = names[random(names.indexOf(round))];
    rounds[round] ??= {
      created_at: at(minute),
      ...(names.indexOf(round) > 0 && redoOf && random(2) ? { redo_of: redoOf, comment: "too dark" } : {}),
      stages: {},
    };
    rounds[round].stages[stageName] = record(stageName, round);
  }
  return { version: 2, project: "Fixture", id: `asset-${index}`, kind: "prop", rounds };
}

const numbersOf = (manifest: Manifest, numbers: FixedNumbers) =>
  Object.fromEntries(placedSteps(manifest, numbers).map((step) => [`${step.round} ${step.stage}`, step.version]));

function ranAgain(manifest: Manifest): Manifest {
  const again = structuredClone(manifest);
  const [first] = Object.values(again.rounds);
  const [record] = Object.values(first?.stages ?? {});
  if (record?.run) record.run.started_at = at(10_000);
  return again;
}

function withoutTheFirstRound(manifest: Manifest): Manifest {
  const [first = ""] = Object.keys(manifest.rounds);
  const { [first]: _removed, ...rounds } = manifest.rounds;
  return { ...manifest, rounds };
}

const holdsTwoVersions = (manifest: Manifest) => {
  const steps = placedSteps(manifest, NO_FIXED_NUMBERS);
  return steps.some((one) => steps.some((other) => one.round === other.round && one.version !== other.version));
};

describe("fixed numbers over generated stores", async () => {
  const world = makeWorld();
  const manifests = Array.from({ length: GENERATED }, (_, index) => generated(index));
  for (const manifest of manifests) saveManifest(world.store, manifest);
  const answer = await pinVersions(world.store, false);
  const fixed = fixedNumbers(world.store);
  const moved = (change: (manifest: Manifest) => Manifest, numbers: FixedNumbers) =>
    manifests.filter((manifest) => {
      const before = numbersOf(manifest, numbers);
      return Object.entries(numbersOf(change(manifest), numbers)).some(([step, version]) => before[step] !== version);
    });

  test("every version reads as before, also where a round holds steps of two versions", () => {
    assert.ok(manifests.some(holdsTwoVersions));
    for (const manifest of manifests)
      assert.deepEqual(versionsOf(manifest, fixed), versionsOf(manifest, NO_FIXED_NUMBERS), manifest.id);
    assert.equal(answer.fixed.steps, manifests.flatMap((each) => placedSteps(each, fixed)).length);
  });

  test("running an old step again and losing the first round move numbers, but no fixed one", () => {
    for (const change of [ranAgain, withoutTheFirstRound]) {
      assert.notEqual(moved(change, NO_FIXED_NUMBERS).length, 0, change.name);
      assert.deepEqual(moved(change, fixed), [], change.name);
    }
  });

  test("numbers that would change an answer are refused with the name of the asset", () => {
    const [first, second] = manifests as [Manifest, Manifest];
    const [step] = placedSteps(second, NO_FIXED_NUMBERS);
    assert.ok(step);
    const wrong = { [second.id]: { [step.round]: { [step.stage]: { version: 9 } } } };
    assert.throws(
      () => refuseAnotherReading([first, second], NO_FIXED_NUMBERS, wrong),
      /versions of asset-1 would read differently.*nothing changed/,
    );
  });
});

test("an asset whose folder is no runner name is counted by a dry run and fixed by the real one", async () => {
  const world = makeWorld();
  saveManifest(world.store, { ...generated(0), id: "old lamp" });
  const counted = await pinVersions(world.store, true);
  assert.deepEqual((await pinVersions(world.store, false)).fixed, counted.fixed);
});

describe("a step that joins a round written before versions", () => {
  const steps = [stage("picture"), stage("shape", { needs: ["picture"] })];

  function pinnedWorldWithOnePicture(): World {
    const world = makeWorld();
    addBatch(world, batch(world, "first", ["lantern"], steps.slice(0, 1)));
    assert.equal(cli(world, "run").code, 0);
    const path = join(world.store, "lantern", "manifest.json");
    writeFileSync(path, readFileSync(path, "utf8").replace(/\n\s*"version": 1,/, ""));
    return world;
  }

  const numbersIn = (world: World) =>
    JSON.parse(readFileSync(join(world.store, "_pipeline", "version-numbers.json"), "utf8")).assets.lantern;

  const runTheShape = (world: World) => {
    addBatch(world, batch(world, "second", ["lantern"], steps));
    return cli(world, "run", "--batch", "second");
  };

  test("gets its number written down by the runner", async () => {
    const world = pinnedWorldWithOnePicture();
    await pinVersions(world.store, false);
    assert.equal(runTheShape(world).code, 0);
    assert.deepEqual(numbersIn(world), { r1: { picture: { version: 1 }, shape: { version: 1 } } });
  });

  test("gets the version it started from too, when its round is a rerun", async () => {
    const world = makeWorld();
    const line = (params: Record<string, unknown>) => [
      stage("picture"),
      stage("shape", { needs: ["picture"], params }),
      stage("bake", { needs: ["picture"], params }),
    ];
    addBatch(world, batch(world, "first", ["lantern"], line({})));
    assert.equal(cli(world, "run").code, 0);
    addBatch(world, batch(world, "second", ["lantern"], line({ seed: 2 }), { stop_after: "shape" }));
    cli(world, "run", "--batch", "second");
    const path = join(world.store, "lantern", "manifest.json");
    writeFileSync(path, readFileSync(path, "utf8").replaceAll(/\n\s*"version": [12],(?=\n\s*"stages")/g, ""));
    await pinVersions(world.store, false);
    assert.deepEqual(numbersIn(world)["r1-2"], { shape: { version: 2, from: 1 } });
    assert.equal(cli(world, "resume", "--batch", "second").code, 0);
    assert.equal(cli(world, "run", "--batch", "second").code, 0);
    assert.deepEqual(numbersIn(world)["r1-2"], { shape: { version: 2, from: 1 }, bake: { version: 2, from: 1 } });
  });

  test("gets none in a store whose numbers were never fixed", () => {
    const world = pinnedWorldWithOnePicture();
    assert.equal(runTheShape(world).code, 0);
    assert.equal(existsSync(join(world.store, "_pipeline", "version-numbers.json")), false);
  });

  test("leaves a readable store when the runner ends between the number and the manifest", async () => {
    const world = pinnedWorldWithOnePicture();
    await pinVersions(world.store, false);
    const folder = join(world.store, "lantern");
    chmodSync(folder, 0o555);
    const interrupted = runTheShape(world);
    chmodSync(folder, 0o755);
    assert.notEqual(interrupted.code, 0);
    assert.deepEqual(numbersIn(world).r1.shape, { version: 1 });
    assert.deepEqual(Object.keys(readManifestJson(world, "lantern").rounds.r1?.stages ?? {}), ["picture"]);
    const manifest = readManifestJson(world, "lantern") as unknown as Manifest;
    assert.deepEqual(
      versionsOf(manifest, fixedNumbers(world.store)).map(({ number, steps: held }) => [number, held.length]),
      [[1, 1]],
    );
    assert.equal(cli(world, "run", "--batch", "second").code, 0);
    assert.deepEqual(numbersIn(world), { r1: { picture: { version: 1 }, shape: { version: 1 } } });
  });
});
