import assert from "node:assert/strict";
import { cpSync, mkdirSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { mock, test } from "node:test";
import type { Manifest, StageRecord } from "../../src/documents.ts";
import { finishedElsewhere } from "../../src/finished-elsewhere.ts";
import { recordEvent } from "../../src/runner/journal.ts";
import { applyReviews, loadManifests, planBatch } from "../../src/runner/plan.ts";
import { addToQueue, readQueue, Refusal, writeEntry } from "../../src/runner/queue.ts";
import { saveManifest } from "../../src/runner/runner.ts";
import { resumeBatch, stopBatch } from "../../src/runner/stop.ts";
import { stepsReport } from "../../src/steps.ts";
import { batch, cli, makeWorld, readManifestJson, stage, tempDir } from "./support.ts";

const SHARING = ["a", "b"];
const KINDS = ["stop", "release", "killed", "failed", "queued again"] as const;
type Happened = {
  kind: (typeof KINDS)[number] | "made";
  batch: string;
  stoppedTheJob?: boolean;
  foundItWaiting?: boolean;
};

const HAPPENINGS: Happened[] = [
  ...KINDS.flatMap((kind) => SHARING.map((name) => ({ kind, batch: name }))),
  { kind: "made", batch: "newer" },
];
const START = Date.parse("2026-01-01T00:00:00Z");
const A_MINUTE = 60_000;
const FILE = "sculpt/newer/b.glb";

const world = makeWorld();
const sculpt = (params: object) => [stage("sculpt", { params: { files: ["a.glb"], ...params } })];
const DOCUMENTS = new Map([
  ...SHARING.map((name) => [name, batch(world, name, ["lamp"], sculpt({ fail: "no luck" }), { round: name })] as const),
  ["newer", batch(world, "newer", ["lamp"], sculpt({ files: ["b.glb"] }), { round: "newer" })] as const,
]);

function realRecords(): { failed: StageRecord; made: StageRecord } {
  const { store } = world;
  addToQueue(store, DOCUMENTS.get("a"));
  addToQueue(store, DOCUMENTS.get("newer"));
  cli(world, "run", "--batch", "a");
  cli(world, "run", "--batch", "newer");
  const { rounds } = readManifestJson(world, "lamp") as Manifest;
  const [failed, made] = [rounds.a?.stages.sculpt, rounds.newer?.stages.sculpt];
  assert.ok(failed && made);
  return { failed, made };
}

const { failed, made } = realRecords();
const modelFile = join(world.store, "lamp", FILE);
const emptyStore = tempDir("empty");
mkdirSync(join(emptyStore, "_pipeline"), { recursive: true });
cpSync(join(world.store, "_pipeline", "store.json"), join(emptyStore, "_pipeline", "store.json"));

const entryOf = (store: string, name: string) => {
  const entry = readQueue(store).find((each) => each.batch.name === name);
  assert.ok(entry);
  return entry;
};
const now = () => new Date().toISOString();

function tryTheJob(store: string, name: string, ends: "killed" | "failed" | "made"): boolean {
  const entry = entryOf(store, name);
  const manifests = loadManifests(store, [entry]);
  const { decisions } = applyReviews(store, manifests, []);
  const [plan] = planBatch(store, entry.batch, manifests, decisions);
  if (entry.state === "stopped" || plan?.kind !== "runnable" || plan.previous?.state === "stopped") return false;
  const { asset, stage: step, round, key, version } = plan;
  const event = (state: string) =>
    recordEvent(
      store,
      {
        type: `thurcast.stage.${state}`,
        subject: `${asset}/${step}`,
        key: `${name}/${key}/${state}/${now()}`,
        correlation: name,
        data: { batch: name, asset, stage: step, round, job_key: key, state },
      },
      new Date(),
    );
  const manifest: Manifest = manifests.get(asset) ?? {
    version: 2,
    project: entry.batch.project,
    id: asset,
    kind: "prop",
    rounds: {},
  };
  const { error: _error, ...withoutError } = failed;
  const like = ends === "made" ? made : ends === "failed" ? failed : { ...withoutError, state: "running" as const };
  const run = { ...like.run, batch: name, started_at: now() } as NonNullable<StageRecord["run"]>;
  manifest.rounds[round] ??= { created_at: now(), version, stages: {} };
  manifest.rounds[round].stages[step] = { ...like, job_key: key, run };
  event("running");
  if (ends === "failed") event("failed");
  if (ends === "made") {
    event("checked");
    mkdirSync(dirname(join(store, asset, FILE)), { recursive: true });
    cpSync(modelFile, join(store, asset, FILE));
  }
  mkdirSync(join(store, asset), { recursive: true });
  saveManifest(store, manifest);
  if (ends !== "killed") writeEntry(store, { ...entry, state: ends === "made" ? "done" : "failed" });
  return true;
}

function isARecordWaiting(store: string): boolean {
  const manifest = loadManifests(store, [entryOf(store, "a")]).get("lamp");
  const records = Object.values(manifest?.rounds ?? {}).flatMap(({ stages }) => stages.sculpt ?? []);
  return records.some(({ state }) => state === "stopped" || state === "queued");
}

async function happens(store: string, next: Happened): Promise<Happened | undefined> {
  const { kind, batch: name } = next;
  if (kind === "made" || kind === "killed" || kind === "failed") return tryTheJob(store, name, kind) ? next : undefined;
  if (kind === "queued again") {
    const { stop: _stop, ...entry } = entryOf(store, name);
    writeEntry(store, { ...entry, state: "queued", added_at: now() });
    return next;
  }
  try {
    if (kind === "stop") {
      const stopped = await stopBatch(store, name, "not yet", async () => {});
      return { ...next, stoppedTheJob: stopped.length > 0 };
    }
    const foundItWaiting = isARecordWaiting(store);
    await resumeBatch(store, name);
    return { ...next, foundItWaiting };
  } catch (error) {
    if (error instanceof Refusal) return undefined;
    throw error;
  }
}

function isAskedAgainByTheWords(name: string, order: Happened[]): boolean {
  const last = order.findLastIndex(
    ({ kind, stoppedTheJob }) => kind === "killed" || kind === "failed" || stoppedTheJob,
  );
  const released = order.findLastIndex(
    ({ kind, batch: by, foundItWaiting }) => kind === "release" && by === name && foundItWaiting,
  );
  const queuedAgain = order.findLastIndex(({ kind, batch: by }) => kind === "queued again" && by === name);
  return released > last && queuedAgain < released;
}

function isOfferedByTheWords(name: string, order: Happened[]): boolean {
  const lastPlaceOf = (...kinds: Happened["kind"][]) =>
    order.findLastIndex(({ kind, batch: by }) => by === name && kinds.includes(kind));
  const queued = lastPlaceOf("queued again");
  const tried = lastPlaceOf("killed", "failed");
  const made = order.findIndex(({ kind }) => kind === "made");
  const isMadeLater = made > queued && made > tried;
  const wasTriedOrReleased = tried > queued || lastPlaceOf("release") > queued;
  return !isMadeLater || !wasTriedOrReleased || isAskedAgainByTheWords(name, order);
}

type Seen = { orders: number; offered: number; held: number };

function compare(order: Happened[], store: string, seen: Seen): Set<string> {
  seen.orders += 1;
  const onOffer = new Set<string>();
  const report = stepsReport(store, Date.now(), {}, { onlyWhatWasMade: true, byItsRunner: true });
  const heldByTheFirstRule = finishedElsewhere({ assets: report.assets }, store);
  for (const name of SHARING) {
    if (entryOf(store, name).state === "stopped") continue;
    const isOffered = report.made_again[name] === undefined;
    if (isOffered) onOffer.add(name);
    seen[isOffered ? "offered" : "held"] += 1;
    const said = `${name} after ${order.map(({ kind, batch: by }) => `${kind} ${by}`).join(", ")}`;
    if (heldByTheFirstRule.has(name)) assert.ok(!isOffered, `the first rule holds ${said}`);
    else assert.equal(isOffered, isOfferedByTheWords(name, order), said);
  }
  return onOffer;
}

async function explore(order: Happened[], store: string, seen: Seen, left: number, before = new Set(SHARING)) {
  const onOffer = compare(order, store, seen);
  const last = order.at(-1);
  if (last?.kind === "release")
    for (const other of onOffer)
      assert.ok(other === last.batch || before.has(other), `${other} came back after ${JSON.stringify(order)}`);
  if (left === 0) return;
  for (const next of HAPPENINGS) {
    if (next.kind === "made" && order.some(({ kind }) => kind === "made")) continue;
    const copy = tempDir("order");
    cpSync(store, copy, { recursive: true });
    mock.timers.tick(A_MINUTE);
    const happened = await happens(copy, next);
    if (happened) await explore([...order, happened], copy, seen, left - 1, onOffer);
    rmSync(copy, { recursive: true, force: true });
  }
}

function freshStore(inOneRound: boolean): string {
  const store = tempDir("order");
  cpSync(emptyStore, store, { recursive: true });
  for (const document of DOCUMENTS.values()) {
    addToQueue(store, inOneRound ? { ...document, round: "r1" } : document);
    mock.timers.tick(A_MINUTE);
  }
  return store;
}

async function storeAfter(order: Happened[], inOneRound: boolean): Promise<{ store: string; happened: Happened[] }> {
  const store = freshStore(inOneRound);
  const happened: Happened[] = [];
  for (const each of order) {
    mock.timers.tick(A_MINUTE);
    const real = await happens(store, each);
    assert.ok(real);
    happened.push(real);
  }
  return { store, happened };
}

const MADE: Happened = { kind: "made", batch: "newer" };
const KILLED: Happened = { kind: "killed", batch: "a" };

const RELEASED_THROUGH_ANOTHER: Happened[] = [
  { kind: "stop", batch: "a" },
  { kind: "killed", batch: "b" },
  { kind: "stop", batch: "b" },
  { kind: "release", batch: "a" },
];

for (const inOneRound of [false, true])
  for (const { from, start, more } of [
    { from: "a new store", start: [], more: 2 },
    { from: "a killed job", start: [KILLED], more: 2 },
    { from: "a killed job that a later batch made", start: [KILLED, MADE], more: 2 },
    {
      from: "a killed job made later and stopped",
      start: [KILLED, MADE, { kind: "stop" as const, batch: "a" }],
      more: 2,
    },
    { from: "a job stopped through one batch and released through another", start: RELEASED_THROUGH_ANOTHER, more: 2 },
  ])
    test(`the offer follows the rule in every order after ${from}, ${inOneRound ? "in one round" : "a round each"}`, async (t) => {
      mock.timers.enable({ apis: ["Date"], now: START });
      t.after(() => mock.timers.reset());
      const seen: Seen = { orders: 0, offered: 0, held: 0 };
      const { store, happened } = await storeAfter(start, inOneRound);
      await explore(happened, store, seen, more);
      assert.ok(seen.offered > 0 && seen.held > 0);
      t.diagnostic(JSON.stringify(seen));
    });
