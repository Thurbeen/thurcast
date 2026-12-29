import { existsSync, rmSync } from "node:fs";
import { isDeepStrictEqual } from "node:util";
import type { Manifest } from "./documents.ts";
import { makeProjectId, projectIdOf } from "./project-id.ts";
import { own } from "./runner/files.ts";
import { asTheOnlyWriter } from "./runner/only-writer.ts";
import { loadManifest } from "./runner/plan.ts";
import { Refusal } from "./runner/queue.ts";
import { listAssets } from "./store.ts";
import { fixedNumbers, numbersPath, saveNumbers, type StepNamed, withNumber } from "./version-numbers.ts";
import { type FixedNumbers, placedSteps, type Placement, versionsOf } from "./versions.ts";

const WHEN_HELD = "wait until it ends; nothing changed";

export type Counted = { steps: number; assets: number };
export type Pinned = { dry_run: boolean; fixed: Counted; makes_project_id: boolean };
export type Unpinned = { removed: Counted };

type StepToFix = StepNamed & { number: Placement };

function stepsToFix(manifest: Manifest, numbers: FixedNumbers): StepToFix[] {
  const rounds = own(numbers, manifest.id) ?? {};
  return placedSteps(manifest, numbers)
    .filter(
      ({ round, stage }) => manifest.rounds[round]?.version === undefined && !own(own(rounds, round) ?? {}, stage),
    )
    .map(({ round, stage, version, from }) => ({
      asset: manifest.id,
      round,
      stage,
      number: { version, ...(from === undefined ? {} : { from }) },
    }));
}

export function refuseAnotherReading(manifests: Manifest[], now: FixedNumbers, fixed: FixedNumbers) {
  const other = manifests.find(
    (manifest) => !isDeepStrictEqual(versionsOf(manifest, now), versionsOf(manifest, fixed)),
  );
  if (other)
    throw new Refusal(`the versions of ${other.id} would read differently with fixed numbers; nothing changed`);
}

const manifestsIn = (store: string): Manifest[] =>
  listAssets(store).flatMap((asset) => loadManifest(store, asset) ?? []);

export const pinVersions = (store: string, dryRun: boolean): Promise<Pinned> =>
  asTheOnlyWriter(
    store,
    `pin-versions pid ${process.pid}`,
    () => {
      const now = fixedNumbers(store);
      const manifests = manifestsIn(store);
      const steps = manifests.flatMap((manifest) => stepsToFix(manifest, now));
      const fixed = steps.reduce((numbers, { number, ...step }) => withNumber(numbers, step, number), now);
      refuseAnotherReading(manifests, now, fixed);
      const makesProjectId = projectIdOf(store) === undefined;
      if (!dryRun && steps.length) saveNumbers(store, fixed);
      if (!dryRun) makeProjectId(store);
      const assets = new Set(steps.map(({ asset }) => asset)).size;
      return { dry_run: dryRun, fixed: { steps: steps.length, assets }, makes_project_id: makesProjectId };
    },
    WHEN_HELD,
  );

function countIn(numbers: FixedNumbers): Counted {
  const assets = Object.values(numbers);
  const steps = assets.flatMap((rounds) => Object.values(rounds).flatMap((stages) => Object.keys(stages)));
  return { steps: steps.length, assets: assets.length };
}

export const unpinVersions = (store: string): Promise<Unpinned> =>
  asTheOnlyWriter(
    store,
    `pin-versions pid ${process.pid}`,
    () => {
      const removed = countIn(fixedNumbers(store));
      if (existsSync(numbersPath(store))) rmSync(numbersPath(store));
      return { removed };
    },
    WHEN_HELD,
  );
