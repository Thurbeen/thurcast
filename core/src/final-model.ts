import { entriesOf, plannedFrom, stepsThatFollow, undecidedIn } from "./asked-steps.ts";
import { keptVersion } from "./current-version.ts";
import type { Manifest } from "./documents.ts";
import { ADDED_MODEL_TOOL } from "./result-type.ts";
import { isSameStep, type StepOfRound, whatReviewAsks } from "./review-asks.ts";
import { own } from "./runner/files.ts";
import { applyReviews, loadManifest, readReviews, withItsOwnRecords } from "./runner/plan.ts";
import type { QueueEntry } from "./runner/schema.ts";
import type { NotedReview } from "./runner/review-log.ts";
import { coveringVersion, isAPlainPicture } from "./two-decisions.ts";
import { fixedNumbers } from "./version-numbers.ts";
import { versionsOf } from "./versions.ts";

export type StepOfAnAsset = StepOfRound & { asset: string };
type Reviews = { before: NotedReview[]; after: NotedReview[] };

const recordOf = ({ rounds }: Manifest, { round, stage }: StepOfRound) => own(own(rounds, round)?.stages ?? {}, stage);

const isAddedModel = (manifest: Manifest, step: StepOfRound) =>
  recordOf(manifest, step)?.tool.name === ADDED_MODEL_TOOL;

function openWith(store: string, stored: Manifest, entries: QueueEntry[], reviews: NotedReview[]) {
  const manifest = withItsOwnRecords(stored);
  const { decisions } = applyReviews(store, new Map([[stored.id, manifest]]), reviews);
  const planned = plannedFrom(store, manifest, decisions, entries);
  const undecided = undecidedIn(store, manifest, planned, decisions);
  const versions = versionsOf(manifest, fixedNumbers(store));
  const { asks, asksNothing } = whatReviewAsks(stored.id, versions, undecided, keptVersion(store, stored.id)?.version);
  const isPicture = (step: StepOfRound) => {
    const record = recordOf(manifest, step);
    return record !== undefined && isAPlainPicture(step.stage, record);
  };
  return {
    planned,
    pictures: undecided.waiting.filter(
      (step) => isPicture(step) && coveringVersion(versions, undecided.approvedIn3d, step) === undefined,
    ),
    waiting: undecided.waiting,
    asks: asks.filter(({ gate }) => gate !== "qa"),
    withoutFile: asksNothing.filter(({ why }) => why === "file missing"),
  };
}

const named = (steps: StepOfRound[]) => steps.map(({ round, stage }) => `${stage} of ${round}`).join(", ");

const stillWaiting = (steps: StepOfRound[], why = "for you") =>
  steps.length ? [`${named(steps)} still ${steps.length === 1 ? "waits" : "wait"} ${why}.`] : [];

export function saidOfAnAddedModel(
  store: string,
  { asset, ...model }: StepOfAnAsset,
  reviews: Reviews,
  entries = entriesOf(store, asset),
): string | undefined {
  const manifest = loadManifest(store, asset);
  const record = manifest && recordOf(manifest, model);
  if (!manifest || !record || !isAddedModel(manifest, model)) return undefined;
  const ofTheAsset = entries.filter(({ batch }) => batch.assets.some(({ id }) => id === asset));
  const before = openWith(store, manifest, ofTheAsset, reviews.before);
  const now = openWith(store, manifest, ofTheAsset, reviews.after);
  if (now.waiting.some(isSameStep(model))) return undefined;
  const wasDecidedItself = (step: StepOfRound) =>
    reviews.after.filter((entry) => entry.asset === asset && isSameStep(step)(entry)).length >
    reviews.before.filter((entry) => entry.asset === asset && isSameStep(step)(entry)).length;
  const settled = before.pictures.filter((step) => !now.pictures.some(isSameStep(step)) && !wasDecidedItself(step));
  const itsFiles = new Set(Object.values(record.outputs));
  const madeFromIt = now.asks.filter((step) =>
    Object.values(recordOf(manifest, step)?.inputs ?? {}).some((sha256) => itsFiles.has(sha256)),
  );
  const following = [
    ...now.planned.flatMap((entry) => stepsThatFollow(entry, model).map(({ stage }) => stage)),
    ...madeFromIt.map((step) => named([step])),
  ];
  const picture = settled.length
    ? `Its approval settles ${settled.length === 1 ? "the picture" : "the pictures"} (${named(settled)}).`
    : "It settles no picture.";
  return [
    following.length
      ? `This model was made outside Thurcast, and more follows from it: ${[...new Set(following)].join(", ")}.`
      : "This model is final: it was made outside Thurcast, and no step follows.",
    picture,
    ...stillWaiting(now.asks),
    ...stillWaiting(now.withoutFile, "but cannot be judged: its file is missing"),
  ].join(" ");
}

export function saidIfApproved(
  store: string,
  step: StepOfAnAsset,
  reviews: NotedReview[],
  entries: QueueEntry[],
): string | undefined {
  const manifest = loadManifest(store, step.asset);
  const record = manifest && recordOf(manifest, step);
  if (!record || !isAddedModel(manifest, step)) return undefined;
  const { asset, round, stage } = step;
  const approval: NotedReview = {
    ...{ asset, round, stage, decision: "approved", comment: "", by: "" },
    outputs: record.outputs,
    at: new Date().toISOString(),
  };
  const after = [...reviews, approval];
  return orNothing(() => saidOfAnAddedModel(store, step, { before: reviews, after }, entries));
}

export function sayingWhatWasApproved<Item extends StepOfAnAsset>(
  store: string,
  before: NotedReview[],
  approved: Item[],
): (Item & { when_approved?: string })[] {
  const after = readReviews(store);
  return approved.map((item) => {
    const said = orNothing(() => saidOfAnAddedModel(store, item, { before, after }));
    return { ...item, ...(said ? { when_approved: said } : {}) };
  });
}

function orNothing(say: () => string | undefined): string | undefined {
  try {
    return say();
  } catch {
    return undefined;
  }
}
