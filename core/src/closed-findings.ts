import { join } from "node:path";
import { parse } from "./contract.ts";
import { OWNER } from "./decided-by.ts";
import { writeJsonAtomic } from "./runner/files.ts";
import { PIPELINE } from "./runner/pipeline-folder.ts";
import { type ClosedFinding, ClosedFindings } from "./schema/closed-findings.ts";
import { readJson } from "./store.ts";
import { readerOfUnchangedFiles } from "./unchanged-file.ts";

const NAMING_FIELDS = ["id", "asset", "view", "round", "pass", "what"] as const;

export type NamedFinding = Pick<ClosedFinding, (typeof NAMING_FIELDS)[number]>;
export type ClosedByAPerson = Partial<Pick<ClosedFinding, "closed_by" | "closed_at">>;

const closedPath = (store: string) => join(store, PIPELINE, "closed-findings.json");

const readClosed = readerOfUnchangedFiles((path) => parse(ClosedFindings, readJson(path), path).closed);

const closedFindings = (store: string): ClosedFinding[] => readClosed(closedPath(store)) ?? [];

export const isSameFinding = (one: Partial<NamedFinding>, other: Partial<NamedFinding>): boolean =>
  NAMING_FIELDS.every((field) => one[field] === other[field]);

const SETTLED = new Set(["closed", "accepted"]);
export const isSettled = ({ status }: { status?: string }): boolean => SETTLED.has(status ?? "");

export function withClosings<Finding extends Partial<NamedFinding> & { status?: string }>(
  store: string,
  findings: Finding[],
): (Finding & ClosedByAPerson)[] {
  const closings = closedFindings(store);
  return findings.map((finding) => {
    const closing = isSettled(finding) ? undefined : closings.find((each) => isSameFinding(each, finding));
    if (!closing) return finding;
    const { closed_by, closed_at } = closing;
    return { ...finding, status: "closed", closed_by, closed_at };
  });
}

export function closeFinding(store: string, { id, asset, view, round, pass, what }: NamedFinding): ClosedFinding {
  const closing: ClosedFinding = {
    id,
    asset,
    ...(view === undefined ? {} : { view }),
    ...(round === undefined ? {} : { round }),
    ...(pass === undefined ? {} : { pass }),
    ...(what === undefined ? {} : { what }),
    closed_by: OWNER,
    closed_at: new Date().toISOString(),
  };
  const path = closedPath(store);
  const document = { schema: 1, closed: [...closedFindings(store), closing] };
  writeJsonAtomic(path, parse(ClosedFindings, document, path));
  return closing;
}
