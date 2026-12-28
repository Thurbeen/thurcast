import { createHash } from "node:crypto";
import type { After } from "./decided-since.ts";
import type { StageRecord } from "./documents.ts";

const LENGTH = 12;

export type Outputs = StageRecord["outputs"];
export type BeforeWriting = (outputs: Outputs) => void;

const filesPart = (outputs: Outputs): string =>
  createHash("sha256").update(Object.values(outputs).toSorted().join("\n")).digest("hex").slice(0, LENGTH);

export const seenValue = (outputs: Outputs, last: { at: string } | undefined): string =>
  last ? `${filesPart(outputs)}-${Date.parse(last.at).toString(36)}` : filesPart(outputs);

export function readSeenValue(value: string, outputs: Outputs): { isOfTheseFiles: boolean; after: After } {
  const [files, time] = value.split("-");
  const at = time === undefined ? null : new Date(Number.parseInt(time, 36));
  const isATime = at === null || !Number.isNaN(at.valueOf());
  return {
    isOfTheseFiles: isATime && files === filesPart(outputs),
    after: at && isATime ? at.toISOString() : null,
  };
}

export const shortHashes = (hashes: string[]): string[] => hashes.map((sha256) => sha256.slice(0, LENGTH));
