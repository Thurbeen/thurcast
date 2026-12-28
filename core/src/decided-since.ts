import { PREVIEW_STAGE } from "./designs.ts";
import type { Review } from "./documents.ts";
import { Refusal } from "./runner/queue.ts";
import { readReviews } from "./runner/review-log.ts";

export type After = string | null;
export type LastDecision = {
  decision: Review["decision"];
  by: string;
  at: string;
  comment: string;
  round?: string;
  stage?: string;
};

type Step = Pick<Review, "asset" | "round" | "stage">;

const DID: Record<Review["decision"], string> = {
  approved: "approved",
  redo: "sent back for a redo",
  "qa-passed": "passed by QA",
};

const whole = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeStyle: "short" });
export const dayAndTime = (at: string) => whole.format(new Date(at));
const said = (comment: string) => (comment ? `: “${comment}”` : "");

export const isSameTime = (a: After, b: After) =>
  a === null || b === null ? a === b : Date.parse(a) === Date.parse(b);

export class DecidedSince extends Refusal {
  constructor(what: string, last: object | null) {
    super(`${what} since it was shown; nothing changed`, { code: "decided-since", last });
  }
}

export function refuseUnlessItFollows(asset: string, after: After | undefined, last: LastDecision | undefined) {
  if (after === undefined || isSameTime(after, last?.at ?? null)) return;
  if (!last) throw new DecidedSince(`the decision on ${asset} was withdrawn`, null);
  const { decision, by, at, comment } = last;
  const picked = last.stage === PREVIEW_STAGE ? { round: last.round } : {};
  const inRound = picked.round ? ` in round ${picked.round}` : "";
  throw new DecidedSince(`${asset} was ${DID[decision]} by ${by} on ${dayAndTime(at)}${said(comment)}${inRound},`, {
    decision,
    by,
    at,
    comment,
    ...picked,
  });
}

const choiceOf = ({ asset, round, stage }: Step) =>
  JSON.stringify(stage === PREVIEW_STAGE ? [asset, stage] : [asset, round, stage]);

export type LastDecisions = (step: Step) => Review | undefined;

export function lastDecisionsIn(store: string): LastDecisions {
  const last = new Map(readReviews(store).map((review) => [choiceOf(review), review]));
  return (step) => last.get(choiceOf(step));
}
