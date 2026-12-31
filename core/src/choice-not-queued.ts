import type { Manifest, StageRecord } from "./documents.ts";
import type { Reviewed } from "./runner/plan.ts";
import type { Batch } from "./runner/schema.ts";
import {
  GATE_2_STAGE,
  keptSeedIn,
  keptTryIn,
  seedOf,
  SHAPE_STAGE,
  TEXTURE_STAGE,
  TRY_INPUT,
  WINNER_STAGE,
} from "./seeds.ts";
import { texturedTry } from "./textured-try.ts";

export type KeptChoice = { flag: "--seed" | "--try"; name: string; number: number };

type Pins = Record<string, { file: string; sha256: string }>;

const pinsOf = (batches: Batch[], asset: string): Record<string, Pins>[] =>
  batches.flatMap(({ assets }) => assets.filter(({ id }) => id === asset).map(({ inputs }) => inputs ?? {}));

export const seedsPinnedIn = (batches: Batch[], asset: string) =>
  pinsOf(batches, asset)
    .flatMap((byStage) => Object.values(byStage).flatMap((pins) => Object.values(pins)))
    .filter(({ file }) => file.startsWith(`${GATE_2_STAGE}/`) && seedOf(file) !== undefined);

const recordsOf = ({ rounds }: Manifest) => Object.values(rounds).flatMap(({ stages }) => Object.values(stages));

function isTheLastChoice(manifest: Manifest, stage: string, at: string, decisions: Reviewed["decisions"]): boolean {
  const others = Object.values(manifest.rounds).flatMap(({ stages }) => {
    const record = stages[stage];
    return (record && decisions.get(record)?.choice?.at) ?? [];
  });
  return others.every((other) => Date.parse(other) <= Date.parse(at));
}

function isSeedQueued(
  manifest: Manifest,
  { outputs }: StageRecord,
  { seed, at }: { seed: number; at: string },
  batches: Batch[],
): boolean {
  const name = `seed-${seed}`;
  const kept = new Set(Object.entries(outputs).flatMap(([path, sha256]) => (seedOf(path) === name ? sha256 : [])));
  const isOfTheSeed = ([input, sha256]: [string, string]) => kept.has(sha256) && (seedOf(input) ?? name) === name;
  const madeFromIt = recordsOf(manifest).filter(({ inputs }) => Object.entries(inputs).some(isOfTheSeed));
  if (madeFromIt.some(({ run }) => run?.started_at && Date.parse(run.started_at) >= Date.parse(at))) return true;
  const pinned = seedsPinnedIn(
    batches.filter(({ regenerates }) => !regenerates),
    manifest.id,
  );
  if (pinned.length > 0) return pinned.some(({ file, sha256 }) => seedOf(file) === name && outputs[file] === sha256);
  return madeFromIt.length > 0;
}

function isTryQueued(manifest: Manifest, { inputs }: StageRecord, kept: number, batches: Batch[]): boolean {
  const mesh = `${SHAPE_STAGE}/try-${kept}.glb`;
  return pinsOf(batches, manifest.id).some((byStage) => {
    const pins = byStage[TEXTURE_STAGE] ?? {};
    const tries = Object.keys(pins).filter((name) => TRY_INPUT.test(name));
    return tries.length === 1 && pins[mesh] !== undefined && pins[mesh].sha256 === inputs[mesh];
  });
}

export function choiceNotQueued(
  manifest: Manifest,
  { stage, record }: { stage: string; record: StageRecord },
  decisions: Reviewed["decisions"],
  batches: Batch[],
): KeptChoice | undefined {
  const choice = decisions.get(record)?.choice;
  if (!choice || texturedTry(manifest) || !isTheLastChoice(manifest, stage, choice.at, decisions)) return undefined;
  const seed = stage === GATE_2_STAGE ? keptSeedIn(choice.comment) : undefined;
  if (seed !== undefined && !isSeedQueued(manifest, record, { seed, at: choice.at }, batches))
    return { flag: "--seed", name: `seed ${seed}`, number: seed };
  const kept = stage === WINNER_STAGE ? keptTryIn(choice.comment) : undefined;
  if (kept !== undefined && !isTryQueued(manifest, record, kept, batches))
    return { flag: "--try", name: `try ${kept}`, number: kept };
  return undefined;
}
