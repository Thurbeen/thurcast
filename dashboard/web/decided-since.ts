import { esc } from "./labels.ts";

export type After = string | null;
type Last = { decision: string; by: string; at: string; comment: string; round?: string };
export type DecidedSince = { asset: string; last: Last | null };
type Refusal = { code?: string; last?: Last | null };

const MOST_NAMED = 5;
const DID: Record<string, string> = {
  approved: "was approved",
  redo: "was sent back for a redo",
  "qa-passed": "was passed by QA",
};
const KEPT: Record<string, string> = {
  approved: "Keep the approval",
  redo: "Keep the redo",
  "qa-passed": "Keep the QA pass",
};

export const isDecidedSince = (answer: Refusal): answer is { last: Last | null } =>
  answer.code === "decided-since" && answer.last !== undefined;

export const followed = ({ last }: Pick<DecidedSince, "last">): After => last?.at ?? null;

function whenOf(at: string): string {
  const time = new Date(at);
  const clock = time.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  return time.toDateString() === new Date().toDateString()
    ? `at ${clock}`
    : `on ${time.toLocaleDateString([], { dateStyle: "medium" })} at ${clock}`;
}

function sentence({ asset, last }: DecidedSince): string {
  if (!last) return `The decision on ${asset} was withdrawn since you saw it.`;
  const { decision, by, at, comment, round } = last;
  return `${asset} ${DID[decision] ?? decision} by ${by} ${whenOf(at)}${comment ? `: “${comment}”` : ""}${round ? ` in round ${round}` : ""}.`;
}

function keepWords([first, ...others]: DecidedSince[]): string {
  if (others.length) return "Keep what was decided";
  return first?.last ? (KEPT[first.last.decision] ?? "Keep it") : "Leave it undecided";
}

type Asking = {
  since: DecidedSince[];
  yours: string;
  outcome?: string;
  note?: string;
  warning?: string;
  anyway: string;
  send: () => void;
};

export function askAfterDecidedSince(
  toasts: HTMLElement,
  { since, yours, outcome = "is not recorded", note, warning, anyway, send }: Asking,
) {
  const card = document.createElement("div");
  card.className = "toast error decided-since";
  card.setAttribute("role", "group");
  card.setAttribute("aria-label", "Decided since you saw it");
  const more = since.length - MOST_NAMED;
  card.innerHTML = `${since
    .slice(0, MOST_NAMED)
    .map((each) => `<p><b>${esc(sentence(each))}</b></p>`)
    .join("")}${more > 0 ? `<p><b>And ${more} more.</b></p>` : ""}
    <p>${esc(yours)} ${outcome}.${note ? ` Your note is kept: “${esc(note)}”` : ""}</p>${warning ? `<p>${esc(warning)}</p>` : ""}
    <p class="decided-since-choice"><button type="button" class="btn" value="anyway">${esc(anyway)}</button><button type="button" class="btn ghost" value="keep">${esc(keepWords(since))}</button></p>`;
  card.addEventListener("mousedown", (event) => event.preventDefault());
  card.addEventListener("click", ({ target }) => {
    const pressed = target instanceof Element ? target.closest("button")?.value : undefined;
    if (!pressed) return;
    const hadTheFocus = card.contains(document.activeElement);
    card.remove();
    if (hadTheFocus) document.querySelector("main")?.focus({ preventScroll: true });
    if (pressed === "anyway") send();
  });
  toasts.append(card);
}

export type SentDecision = {
  decision: "approved" | "redo" | "qa-passed";
  note: string;
  seed?: number | undefined;
  try?: number | undefined;
};

const wordsOf = (note: string) => [...new Set(note.toLowerCase().match(/[\p{L}\p{N}]+/gu))].toSorted().join(" ");

const isTheSameChoice = (sent: number | undefined, recorded: string | undefined) =>
  sent === undefined || recorded === undefined || sent === Number(recorded);

export function isRecordedAs(recorded: { decision: string; note: string }, sent: SentDecision): boolean {
  if (recorded.decision !== sent.decision) return false;
  if (sent.decision === "redo") return wordsOf(recorded.note) === wordsOf(sent.note);
  const seed = /^kept seed (\d+)/.exec(recorded.note)?.[1];
  const picked = /^(?:picked|automatic) try (\d+)/.exec(recorded.note)?.[1];
  return isTheSameChoice(sent.seed, seed) && isTheSameChoice(sent.try, picked);
}
