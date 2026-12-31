import type { Manifest } from "./documents.ts";
import { ADDED_MODEL_TOOL } from "./result-type.ts";
import { decidedToo, isSameStep, type ReviewAsks, type ReviewItem, type StepOfRound } from "./review-asks.ts";
import { own } from "./runner/files.ts";

const FINAL = "The model is final: it was made outside Thurcast, and no step follows.";

const named = (steps: StepOfRound[]) => steps.map(({ round, stage }) => `${stage} of ${round}`).join(", ");

function whatBecomesOfThePicture(settled: StepOfRound[], others: StepOfRound[]): string {
  if (settled.length) return `Its approval settles the picture (${named(settled)}).`;
  return others.length
    ? `It does not settle ${named(others)}, which keeps a decision of its own.`
    : "No picture waited for a decision.";
}

export const isAddedModel = ({ rounds }: Manifest, { round, stage }: StepOfRound): boolean =>
  own(own(rounds, round)?.stages ?? {}, stage)?.tool.name === ADDED_MODEL_TOOL;

export function whenApproved(
  manifest: Manifest,
  { asks, asksNothing }: ReviewAsks,
  step: StepOfRound,
): string | undefined {
  if (!isAddedModel(manifest, step)) return undefined;
  const isForAPerson = ({ gate }: ReviewItem) => gate !== "qa";
  const model = [...asks, ...asksNothing].filter(isForAPerson).find(isSameStep(step));
  const others = asks.filter((item) => isForAPerson(item) && item.group === "2d");
  return `${FINAL} ${whatBecomesOfThePicture(decidedToo(model ?? {}), others)}`;
}
