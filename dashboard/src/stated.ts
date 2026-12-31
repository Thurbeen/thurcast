import { appendFileSync, existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parse } from "../../core/src/contract.ts";
import { decidedBy, saidAs, WORDS_NOT_RECORDED } from "../../core/src/decided-by.ts";
import type { Said } from "../../core/src/said.ts";
import { PIPELINE } from "../../core/src/runner/queue.ts";
import { StatedDecision } from "../../core/src/schema/stated-decision.ts";

export const AS_STATED =
  "once the person said so in the chat; it is written to the store's record of stated decisions with this session's name";

export type DamagedLine = { line: number | null; why: string };
type StatedRecord = { decisions: StatedDecision[]; damaged: DamagedLine[] };

const WORDS_FOLLOW_WITHIN_MS = 200;
const WORDS_NOT_READ = "words not read: the record of stated decisions cannot be read in full";

export const statedPath = (store: string) => join(store, PIPELINE, "stated-decisions.jsonl");

export function recordStated(store: string, agentTask: string | undefined, decision: string, named: string[]) {
  try {
    append(store, { at: new Date().toISOString(), by: decidedBy(agentTask), decision, named });
  } catch (error) {
    console.error(`${decision}: done, but not written to the record of stated decisions: ${(error as Error).message}`);
  }
}

export type WordsNotRecorded = { words_not_recorded?: string };

export function recordWords(
  store: string,
  { by, words }: Said,
  {
    at = new Date().toISOString(),
    named,
    ...decided
  }: Pick<StatedDecision, "decision" | "named" | "versions"> & {
    at?: string | undefined;
  },
): WordsNotRecorded {
  try {
    if (words && named.length) append(store, { at, by, ...decided, named, words });
    return {};
  } catch (error) {
    return { words_not_recorded: (error as Error).message };
  }
}

export const wordsLost = ({ words_not_recorded: why }: WordsNotRecorded) =>
  why === undefined ? [] : [`the words of the person were not recorded: ${why}`];

function append(store: string, stated: StatedDecision) {
  const path = statedPath(store);
  const isCutShort = existsSync(path) && !/(^|\n)$/.test(readFileSync(path, "utf8").slice(-1));
  appendFileSync(path, `${isCutShort ? "\n" : ""}${JSON.stringify(stated)}\n`);
}

function decisionIn(line: string): StatedDecision {
  const stated = parse(StatedDecision, JSON.parse(line), "the decision");
  if (Number.isNaN(Date.parse(stated.at))) throw new Error(`${stated.at} is no date`);
  return stated;
}

export function statedRecord(store: string): StatedRecord {
  const path = statedPath(store);
  const record: StatedRecord = { decisions: [], damaged: [] };
  if (!existsSync(path)) return record;
  let text: string;
  try {
    text = readFileSync(path, "utf8");
  } catch (error) {
    return { decisions: [], damaged: [{ line: null, why: (error as Error).message }] };
  }
  for (const [index, line] of text.split("\n").entries()) {
    if (!line) continue;
    try {
      record.decisions.push(decisionIn(line));
    } catch (error) {
      record.damaged.push({ line: index + 1, why: (error as Error).message });
    }
  }
  return record;
}

export const readStated = (store: string): StatedDecision[] => statedRecord(store).decisions;

type Decided = Omit<StatedDecision, "words" | "versions"> & { version: number };

const isWrittenWith = (decided: Decided) => (stated: StatedDecision) => {
  const later = Date.parse(stated.at) - Date.parse(decided.at);
  return (
    stated.decision === decided.decision &&
    stated.by === decided.by &&
    stated.named.join("\n") === decided.named.join("\n") &&
    (stated.versions?.includes(decided.version) ?? true) &&
    later >= 0 &&
    later < WORDS_FOLLOW_WITHIN_MS
  );
};

export function saidWith({ decisions, damaged }: StatedRecord, decided: Decided): string | undefined {
  const words = decisions.find(isWrittenWith(decided))?.words;
  const said = saidAs({ by: decided.by, ...(words ? { words } : {}) });
  return said === WORDS_NOT_RECORDED && damaged.length ? WORDS_NOT_READ : said;
}
