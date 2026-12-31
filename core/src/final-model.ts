import { entriesOf, type Planned, plannedFrom, undecidedIn } from "./asked-steps.ts";
import { keptVersion } from "./current-version.ts";
import type { Manifest, StageRecord } from "./documents.ts";
import { ADDED_MODEL_TOOL } from "./result-type.ts";
import { isSameStep, type StepOfRound, whatReviewAsks } from "./review-asks.ts";
import { own } from "./runner/files.ts";
import { applyReviews, isProduced, loadManifest, readReviews, withItsOwnRecords } from "./runner/plan.ts";
import type { QueueEntry } from "./runner/schema.ts";
import type { NotedReview } from "./runner/review-log.ts";
import { mediaOf } from "./media.ts";
import { coveringVersion, isAPlainPicture } from "./two-decisions.ts";
import { fixedNumbers } from "./version-numbers.ts";
import { versionsOf } from "./versions.ts";

export type StepOfAnAsset = StepOfRound & { asset: string };
type Reviews = { before: NotedReview[]; after: NotedReview[] };

const recordOf = ({ rounds }: Manifest, { round, stage }: StepOfRound) => own(own(rounds, round)?.stages ?? {}, stage);

const isAddedModel = (manifest: Manifest, step: StepOfRound) =>
  recordOf(manifest, step)?.tool.name === ADDED_MODEL_TOOL;

const isAModelFile = (path: string) => mediaOf(path) === "model";

type MadeStep = StepOfRound & { record: StageRecord };

const filesOf = (steps: MadeStep[]) => steps.flatMap(({ record }) => Object.values(record.outputs));

function madeFrom(steps: MadeStep[], files: string[]): MadeStep[] {
  const usesOne = ({ record }: MadeStep) => Object.values(record.inputs).some((sha256) => files.includes(sha256));
  const found = steps.filter(usesOne);
  if (!found.length) return [];
  const others = steps.filter((step) => !found.includes(step));
  return [...found, ...madeFrom(others, filesOf(found))];
}

const producedHere = ({ rounds }: Manifest): MadeStep[] =>
  Object.entries(rounds)
    .flatMap(([round, { stages }]) => Object.entries(stages).map(([stage, record]) => ({ round, stage, record })))
    .filter(({ record }) => isProduced(record) && record.tool.name !== ADDED_MODEL_TOOL);

const DOES_NOT_RUN = new Set<Planned["state"]>(["stopped", "failed", "refused"]);

type AddedModel = StepOfAnAsset & { files: string[]; made: MadeStep[] };

function queuedFrom({ batch, state, plans }: Planned, { asset, round, stage, files, made }: AddedModel): string[] {
  if (state === "done") return [];
  const planOf = new Map(plans.map((plan) => [plan.stage, plan]));
  const itsPlan = planOf.get(stage);
  const holdsTheModel = itsPlan ? itsPlan.kind === "done" && itsPlan.round === round : batch.round === round;
  const pinned = batch.assets.find(({ id }) => id === asset)?.inputs ?? {};
  const startsFromIt = (name: string) => Object.values(pinned[name] ?? {}).some(({ sha256 }) => files.includes(sha256));
  const last = batch.stages.findIndex((each) => each.stage === batch.stop_after);
  const steps = (last < 0 ? batch.stages : batch.stages.slice(0, last + 1)).filter(
    ({ worker }) => worker !== ADDED_MODEL_TOOL,
  );
  const comesFromIt = new Set(holdsTheModel ? [stage] : []);
  for (const each of steps)
    if (startsFromIt(each.stage) || each.needs.some((need) => comesFromIt.has(need))) comesFromIt.add(each.stage);
  const isOpen = (name: string) =>
    planOf.get(name)?.kind !== "done" && !(DOES_NOT_RUN.has(state) && made.some((step) => step.stage === name));
  const why = DOES_NOT_RUN.has(state) ? ` (its batch is ${state})` : "";
  return steps
    .map((each) => each.stage)
    .filter((name) => name !== stage || !holdsTheModel)
    .filter((name) => comesFromIt.has(name) && isOpen(name))
    .map((name) => `${name}${why}`);
}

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
    isApproved: (step: StepOfRound) => recordOf(manifest, step)?.state === "approved",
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
  entries?: QueueEntry[],
): string | undefined {
  const manifest = loadManifest(store, asset);
  const record = manifest && recordOf(manifest, model);
  if (!manifest || !record || !isAddedModel(manifest, model)) return undefined;
  const ofTheAsset = (entries ?? entriesOf(store, asset)).filter(({ batch }) =>
    batch.assets.some(({ id }) => id === asset),
  );
  const before = openWith(store, manifest, ofTheAsset, reviews.before);
  const now = openWith(store, manifest, ofTheAsset, reviews.after);
  if (now.waiting.some(isSameStep(model))) return undefined;
  const wasDecidedItself = (step: StepOfRound) =>
    reviews.after.filter((entry) => entry.asset === asset && isSameStep(step)(entry)).length >
    reviews.before.filter((entry) => entry.asset === asset && isSameStep(step)(entry)).length;
  const settled = before.pictures.filter((step) => !now.pictures.some(isSameStep(step)) && !wasDecidedItself(step));
  const files = Object.entries(record.outputs).flatMap(([path, sha256]) => (isAModelFile(path) ? [sha256] : []));
  const made = madeFrom(producedHere(manifest), files);
  const fromIt = { asset, ...model, files: [...files, ...filesOf(made)], made };
  const queued = [...new Set(now.planned.flatMap((entry) => queuedFrom(entry, fromIt)))];
  const models = made.filter((step) => Object.keys(step.record.outputs).some(isAModelFile));
  const picture = settled.length
    ? [`Its approval settles ${settled.length === 1 ? "the picture" : "the pictures"} (${named(settled)}).`]
    : ["It settles no picture."];
  return [
    queued.length || models.length
      ? "This model was made outside Thurcast."
      : "This model is final: it was made outside Thurcast, and no step follows.",
    ...(queued.length ? [`Queued from it: ${queued.join(", ")}.`] : []),
    ...(models.length ? [`Already made from it: ${named(models)}.`] : []),
    ...(before.isApproved(model) ? [] : picture),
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
  approved: Item[],
  wasThereBefore: (review: NotedReview) => boolean,
): (Item & { when_approved?: string })[] {
  const after = orNothing(() => readReviews(store));
  if (!after) return approved;
  const reviews = { before: after.filter(wasThereBefore), after };
  return approved.map((item) => {
    const said = orNothing(() => saidOfAnAddedModel(store, item, reviews));
    return { ...item, ...(said ? { when_approved: said } : {}) };
  });
}

function orNothing<Found>(find: () => Found): Found | undefined {
  try {
    return find();
  } catch {
    return undefined;
  }
}
