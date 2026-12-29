import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { heroManifest } from "../../core/test/fixture-store.ts";
import { batch, stage, tempDir } from "../../core/test/runner/support.ts";
import { runnerLockName, tryLock } from "../../core/src/runner/lock.ts";
import { answer, emptyProject, fileOf, lines, refusal, type Side, snapshot, thurcast } from "./command-support.ts";

const LAUNCH = join(import.meta.dirname, "..", "src", "launch.mjs");
const NUMBERS = join("_pipeline", "version-numbers.json");
const PROJECT_ID = join("_pipeline", "project-id.json");

const pathIn = (at: Side, file: string) => join(at.world.store, file);
const readIn = (at: Side, file: string) => JSON.parse(readFileSync(pathIn(at, file), "utf8"));
const numbersIn = (at: Side) => readIn(at, NUMBERS).assets.lantern;

type Line = { versions: { version: number; results: { tries: { path: string }[] }[] }[] };

const numberOfEachResult = (at: Side) =>
  Object.fromEntries(
    answer<Line>(at, "asset", "versions", "lantern").versions.flatMap(({ version, results }) =>
      results.flatMap(({ tries }) => tries.map(({ path }) => [path, version])),
    ),
  );

const stepsHeld = (at: Side) =>
  answer<{ held: { version: number; step: string; round: string }[] }>(at, "asset", "steps", "lantern")
    .held.map(({ version, step, round }) => `${version} ${step} ${round}`)
    .sort();

const currentOf = (at: Side) => answer<{ current: number }>(at, "asset", "versions", "lantern").current;

const answersOf = (at: Side) => [
  answer(at, "asset", "versions", "lantern"),
  answer(at, "asset", "steps", "lantern"),
  answer(at, "asset", "compare", "lantern", "1", "2"),
];

function asWrittenBeforeVersions(at: Side) {
  const path = pathIn(at, "lantern/manifest.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  for (const round of Object.values(manifest.rounds) as { version?: number }[]) delete round.version;
  writeFileSync(path, JSON.stringify(manifest, null, 1));
}

function queue(at: Side, name: string, round: string, shape: Record<string, unknown>) {
  const stages = [
    stage("picture", { params: { files: ["front.png"] } }),
    stage("shape", { needs: ["picture"], params: { files: ["model.glb"], ...shape } }),
  ];
  answer(at, "batch", "add", fileOf(`${name}.json`, batch(at.world, name, ["lantern"], stages, { round })));
}

type OldProject = Side & { runTheOldStepAgain: () => void };

function projectWithAnOldFailedStep(): OldProject {
  const at = emptyProject();
  const missing = join(tempDir("late-file"), "note.txt");
  queue(at, "first", "r1", { copies: { "note.txt": missing } });
  assert.equal(thurcast(at, "batch", "run", "first").code, 1);
  queue(at, "second", "r2", { seed: 5 });
  assert.equal(thurcast(at, "batch", "run", "second").code, 0);
  asWrittenBeforeVersions(at);
  return {
    ...at,
    runTheOldStepAgain: () => {
      writeFileSync(missing, "found at last");
      const ran = thurcast(at, "batch", "run", "first", "--again");
      assert.equal(ran.code, 0, `${ran.stdout}${ran.stderr}`);
    },
  };
}

function projectWithARoundOfTwoVersions(): Side {
  const at = emptyProject();
  queue(at, "first", "r1", {});
  assert.equal(thurcast(at, "batch", "run", "first").code, 0);
  answer(at, "batch", "rerun", "lantern", "picture", "--set", "seed=9");
  assert.equal(thurcast(at, "batch", "run").code, 0);
  asWrittenBeforeVersions(at);
  const path = pathIn(at, "lantern/manifest.json");
  const manifest = JSON.parse(readFileSync(path, "utf8"));
  manifest.rounds.r1.stages.retouch = { ...manifest.rounds.r1.stages.picture, job_key: "a".repeat(64) };
  const { retouch } = manifest.rounds.r1.stages;
  const [, redrawn] = Object.values(manifest.rounds) as { stages: { picture: { outputs: Record<string, string> } } }[];
  retouch.inputs = { "picture/front.png": Object.values(redrawn?.stages.picture.outputs ?? {})[0] };
  retouch.outputs = {};
  retouch.state = "failed";
  retouch.run = { ...retouch.run, started_at: new Date().toISOString() };
  writeFileSync(path, JSON.stringify(manifest, null, 1));
  return at;
}

function thurcastBeside(at: Side, ...args: string[]): Promise<string> {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [LAUNCH, "--config", at.config, "--json", ...args], { env: at.world.env });
    let said = "";
    child.stderr.on("data", (chunk) => (said += chunk));
    child.on("close", () => resolve(said));
  });
}

describe("store pin-versions fixes the numbers of old versions", () => {
  test("running an old step again moves no fixed number, and moves it once the numbers are loose", () => {
    const at = projectWithAnOldFailedStep();
    const before = numberOfEachResult(at);
    const [steps, current] = [stepsHeld(at), currentOf(at)];
    answer(at, "store", "pin-versions");
    at.runTheOldStepAgain();
    assert.deepEqual(numberOfEachResult(at), { ...before, "lantern/shape/r1/model.glb": 1 });
    assert.deepEqual([stepsHeld(at), currentOf(at)], [steps, current]);
    answer(at, "store", "pin-versions", "--undo");
    assert.equal(numberOfEachResult(at)["lantern/shape/r1/model.glb"], 2);
  });

  test("every answer about the versions stays the same, and only the two new files are written", () => {
    const at = projectWithARoundOfTwoVersions();
    rmSync(pathIn(at, PROJECT_ID));
    answer(at, "asset", "current", "lantern", "1", "--session", "lamp-chat", "--words", "keep the first one");
    const [answers, files] = [answersOf(at), snapshot(at.world.store)];
    const pinned = answer<{ fixed: object; makes_project_id: boolean }>(at, "store", "pin-versions");
    assert.deepEqual([pinned.fixed, pinned.makes_project_id], [{ steps: 4, assets: 1 }, true]);
    assert.deepEqual(numbersIn(at).r1, {
      picture: { version: 1 },
      shape: { version: 1 },
      retouch: { version: 2 },
    });
    assert.deepEqual(answersOf(at), answers);
    const { [NUMBERS]: numbers, [PROJECT_ID]: id, ...others } = snapshot(at.world.store);
    assert.ok(numbers && id);
    assert.deepEqual(others, files);
  });

  test("a dry run counts and writes nothing; a second run finds nothing left; the undo gives back the answers of before", () => {
    const at = projectWithAnOldFailedStep();
    const [before, answers] = [snapshot(at.world.store), answer(at, "asset", "versions", "lantern")];
    assert.equal(
      lines(at, "store", "pin-versions", "--dry-run"),
      "the version number of 3 steps of 1 asset would be fixed\nnothing is written\n",
    );
    assert.deepEqual(snapshot(at.world.store), before);

    assert.match(
      lines(at, "store", "pin-versions"),
      /^the version number of 3 steps of 1 asset is fixed\nto undo it: .*store pin-versions --undo\n$/,
    );
    const pinned = snapshot(at.world.store);
    assert.equal(lines(at, "store", "pin-versions"), "every version number is already fixed\n");
    assert.deepEqual(snapshot(at.world.store), pinned);

    assert.equal(
      lines(at, "store", "pin-versions", "--undo"),
      "the fixed version numbers of 3 steps of 1 asset are removed; the project id stays\n",
    );
    assert.deepEqual(snapshot(at.world.store), before);
    assert.deepEqual(answer(at, "asset", "versions", "lantern"), answers);
  });

  test("it is refused while a run works, on a damaged file and on a manifest of the first contract", async () => {
    const at = projectWithAnOldFailedStep();
    const refused = (...more: string[]) => refusal(at, "store", "pin-versions", ...more).error;
    assert.match(refused("--dry-run", "--undo"), /--dry-run or --undo, not both/);

    const run = await tryLock(runnerLockName(at.world.store), "run pid 1");
    assert.ok("release" in run);
    for (const more of [[], ["--dry-run"], ["--undo"]]) {
      const held = await thurcastBeside(at, "store", "pin-versions", ...more);
      assert.match(held, /a runner is working on .* \(run pid 1\).*nothing changed/);
    }
    await run.release();
    assert.equal(existsSync(pathIn(at, NUMBERS)), false);

    writeFileSync(pathIn(at, NUMBERS), '{ "schema": 1, "assets": { "lantern": 3 } }');
    const damaged = snapshot(at.world.store);
    assert.match(refused(), /version-numbers\.json/);
    assert.match(refusal(at, "asset", "versions", "lantern").error, /version-numbers\.json/);
    assert.deepEqual(snapshot(at.world.store), damaged);
    rmSync(pathIn(at, NUMBERS));

    mkdirSync(pathIn(at, "hero"));
    writeFileSync(pathIn(at, "hero/manifest.json"), JSON.stringify(heroManifest()));
    assert.match(refused(), /hero\/manifest\.json is a version 1 manifest/);
    assert.equal(existsSync(pathIn(at, NUMBERS)), false);
  });
});
