import { join } from "node:path";
import { readerOfUnchangedFiles } from "./unchanged-file.ts";
import { parse } from "./contract.ts";
import { own, writeJsonAtomic } from "./runner/files.ts";
import { PIPELINE } from "./runner/pipeline-folder.ts";
import { VersionNumbers } from "./schema/version-numbers.ts";
import { readJson } from "./store.ts";
import { type FixedNumbers, NO_FIXED_NUMBERS, type Placement } from "./versions.ts";

export const numbersPath = (store: string) => join(store, PIPELINE, "version-numbers.json");

const readNumbers = readerOfUnchangedFiles((path) => parse(VersionNumbers, readJson(path), path).assets);

export const fixedNumbers = (store: string): FixedNumbers => readNumbers(numbersPath(store)) ?? NO_FIXED_NUMBERS;

export function saveNumbers(store: string, assets: FixedNumbers) {
  const path = numbersPath(store);
  writeJsonAtomic(path, parse(VersionNumbers, { schema: 1, assets }, path));
}

export type StepNamed = { asset: string; round: string; stage: string };

export function withNumber(numbers: FixedNumbers, { asset, round, stage }: StepNamed, number: Placement): FixedNumbers {
  const rounds = own(numbers, asset) ?? {};
  return { ...numbers, [asset]: { ...rounds, [round]: { ...own(rounds, round), [stage]: number } } };
}

export function fixNumberOfNewStep(store: string, step: StepNamed, number: Placement) {
  const numbers = readNumbers(numbersPath(store));
  if (numbers) saveNumbers(store, withNumber(numbers, step, number));
}
