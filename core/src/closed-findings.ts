import { join } from "node:path";
import { underTheLockOf } from "./changing-alone.ts";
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
type AsWritten = { [Field in keyof NamedFinding]?: NamedFinding[Field] | null | undefined };

const closedPath = (store: string) => join(store, PIPELINE, "closed-findings.json");

const readClosed = readerOfUnchangedFiles((path) => parse(ClosedFindings, readJson(path), path).closed);

const closedFindings = (store: string): ClosedFinding[] => readClosed(closedPath(store)) ?? [];

export const isSameFinding = (one: AsWritten, other: AsWritten): boolean =>
  NAMING_FIELDS.every((field) => (one[field] ?? undefined) === (other[field] ?? undefined));

const SETTLED = new Set(["closed", "accepted"]);
export const isSettled = ({ status }: { status?: string | undefined }): boolean => SETTLED.has(status ?? "");

export function withClosings<Finding extends AsWritten & ClosedByAPerson & { status?: string }>(
  store: string,
  findings: Finding[],
): (Omit<Finding, keyof ClosedByAPerson> & ClosedByAPerson)[] {
  const closings = closedFindings(store);
  return findings.map(({ closed_by: _claimed, closed_at: _claimedAt, ...finding }) => {
    const closing = finding.status === "accepted" ? undefined : closings.find((each) => isSameFinding(each, finding));
    if (!closing) return finding;
    const { closed_by, closed_at } = closing;
    return { ...finding, status: "closed", closed_by, closed_at };
  });
}

export const changingClosedFindings = <Result>(store: string, change: () => Result): Promise<Result> =>
  underTheLockOf(store, "closed-findings", change);

export function closeFinding(store: string, finding: NamedFinding): ClosedFinding {
  const named = NAMING_FIELDS.flatMap((field) => {
    const value = finding[field] ?? undefined;
    return value === undefined ? [] : [[field, value]];
  });
  const closing = { ...Object.fromEntries(named), closed_by: OWNER, closed_at: new Date().toISOString() };
  const path = closedPath(store);
  const document = parse(ClosedFindings, { schema: 1, closed: [...closedFindings(store), closing] }, path);
  writeJsonAtomic(path, document);
  return closing;
}
