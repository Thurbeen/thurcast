import { dayFormat } from "./asset-steps.ts";
import { esc } from "./labels.ts";
import { focusIfLost, focusOn, sendChange } from "./make-current.ts";

export type ClosableFinding = {
  index: number;
  id: string;
  asset: string;
  view?: string;
  round?: string;
  pass?: number;
  what?: string;
  open: boolean;
  closed_at?: string;
};
type Options = {
  toast: (message: string, tone?: string) => unknown;
  render: () => void;
  refresh: () => Promise<void>;
  findings: () => ClosableFinding[];
};

const NAMING_FIELDS = ["id", "asset", "view", "round", "pass", "what"] as const;
const isSame = (one: ClosableFinding, other: ClosableFinding) =>
  NAMING_FIELDS.every((field) => (one[field] ?? undefined) === (other[field] ?? undefined));

let page: Options = {
  toast: () => undefined,
  render: () => {},
  refresh: async () => {},
  findings: () => [],
};
let asked: { finding: ClosableFinding; isSending: boolean; problem?: string } | undefined;

function question({ finding, isSending, problem }: NonNullable<typeof asked>): string {
  const isOff = isSending ? " disabled" : "";
  return `<section class="version-told" role="group" aria-labelledby="close-finding-question"><p><b id="close-finding-question" tabindex="-1">Close this finding on ${esc(finding.asset)}?</b></p>
    <p class="note">It no longer holds the images back from your review. The record says that you closed it, and when. Nothing is approved, nothing is redrawn. It opens again only when QA raises it again.</p>
    ${problem ? `<p id="close-finding-problem" role="alert" tabindex="-1">${esc(problem)}</p>` : ""}<p><button type="button" id="close-finding-it" class="btn" data-close-finding="close"${isOff}>Close it</button> <button type="button" id="close-finding-cancel" class="btn ghost" data-close-finding="cancel"${isOff}>Cancel</button></p></section>`;
}

export function closingOf(finding: ClosableFinding): string {
  if (finding.closed_at)
    return `<p class="muted">closed by you on ${dayFormat.format(new Date(finding.closed_at))}</p>`;
  if (!finding.open || !finding.id) return "";
  if (asked && isSame(asked.finding, finding)) return question(asked);
  return `<p><button type="button" class="btn ghost" data-close-finding="ask" data-index="${finding.index}">Close this finding…</button></p>`;
}

function cancel() {
  const before = asked?.finding;
  const index = before && page.findings().find((finding) => isSame(finding, before))?.index;
  asked = undefined;
  page.render();
  focusOn(`[data-close-finding="ask"][data-index="${index}"]`);
}

async function close() {
  if (!asked || asked.isSending) return;
  const sent = { finding: asked.finding, isSending: true };
  asked = sent;
  page.render();
  const { id, asset, view, round, pass, what } = sent.finding;
  const answered = await sendChange("findings/close", { id, asset, view, round, pass, what });
  const isStillAsked = asked === sent;
  if ("problem" in answered) {
    await page.refresh().catch(() => undefined);
    const isShown = page.findings().some((finding) => finding.open && isSame(finding, sent.finding));
    if (isStillAsked) asked = isShown ? { ...sent, isSending: false, problem: answered.problem } : undefined;
    if (!asked) page.toast(answered.problem, "error");
    page.render();
    return focusIfLost("#close-finding-problem", ".finding-row > summary");
  }
  if (isStillAsked) asked = undefined;
  page.toast(`The finding on ${asset} is closed.`);
  await page.refresh();
  focusIfLost(".finding-row > summary", "#finding-search");
}

export function initCloseFinding(options: Options) {
  page = options;
  document.addEventListener("click", ({ target }) => {
    const pressed = target instanceof Element ? target.closest("[data-close-finding]") : null;
    if (!(pressed instanceof HTMLButtonElement)) return;
    const { closeFinding: act, index } = pressed.dataset;
    if (act === "cancel") return cancel();
    if (act === "close") return void close();
    const finding = page.findings().find((each) => each.index === Number(index));
    if (!finding) return;
    asked = { finding, isSending: false };
    page.render();
    focusOn("#close-finding-question");
  });
}
