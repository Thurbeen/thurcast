import type { Manifest, StageRecord } from "./documents.ts";
import { type GateOf, isSameStep, pictureOf, type StepOfRound } from "./two-decisions.ts";
import { type FixedNumbers, type PlacedStep, placedSteps, versionsOf } from "./versions.ts";

const MADE_FROM = "made_from_picture";

export const withSource = (
  metrics: StageRecord["metrics"],
  picture: StepOfRound | undefined,
): StageRecord["metrics"] => (picture ? { ...metrics, [MADE_FROM]: picture } : metrics);

export function recordedSource({ metrics }: Pick<StageRecord, "metrics">): StepOfRound | undefined {
  const { round, stage } = (metrics[MADE_FROM] ?? {}) as Partial<StepOfRound>;
  return typeof round === "string" && typeof stage === "string" ? { round, stage } : undefined;
}

function usedBy(manifest: Manifest, numbers: FixedNumbers, model: StepOfRound): PlacedStep[] {
  const first = placedSteps(manifest, numbers).filter(isSameStep(model));
  const reached = new Set(first);
  for (const step of reached) for (const producer of step.producers) reached.add(producer as PlacedStep);
  return [...reached].filter((step) => !first.includes(step));
}

export function sourcePicture(
  manifest: Manifest,
  numbers: FixedNumbers,
  model: StepOfRound,
  gateOf: GateOf,
  named?: StepOfRound,
): StepOfRound | undefined {
  const isTheModel = isSameStep(model);
  const versions = versionsOf(manifest, numbers);
  const version = versions.find(({ steps }) => steps.some((step) => !step.kept && isTheModel(step)));
  if (!version) return named;
  const used = usedBy(manifest, numbers, model);
  const usedSteps = versions
    .flatMap(({ steps }) => steps.filter(({ kept }) => !kept))
    .filter((step) => used.some(isSameStep(step)));
  const drawnBefore = version.steps.slice(0, version.steps.findIndex(isTheModel));
  const orOnlyChecked: GateOf = (step) => (gateOf(step) === "qa" ? "qa" : "owner");
  const pictureAmong = (steps: typeof drawnBefore) =>
    pictureOf({ ...version, steps }, gateOf) ?? pictureOf({ ...version, steps }, orOnlyChecked);
  const found = pictureAmong(usedSteps) ?? named ?? pictureAmong(drawnBefore);
  return found && { round: found.round, stage: found.stage };
}
