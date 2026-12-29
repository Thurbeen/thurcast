import { join } from "node:path";
import { changingAlone } from "./changing-alone.ts";
import { NAME } from "./compat.ts";
import { parse } from "./contract.ts";
import { decidedBy } from "./decided-by.ts";
import { own, writeJsonAtomic } from "./runner/files.ts";
import { recordEvent } from "./runner/journal.ts";
import { PIPELINE } from "./runner/queue.ts";
import { CurrentVersions, type KeptVersion } from "./schema/current.ts";
import { readJson, readManifest } from "./store.ts";
import { readerOfUnchangedFiles } from "./unchanged-file.ts";
import { fixedNumbers } from "./version-numbers.ts";
import { type AssetVersion, type VersionStep, versionsOf } from "./versions.ts";

const currentPath = (store: string) => join(store, PIPELINE, "current.json");

type Kept = CurrentVersions["assets"];

const readKept = readerOfUnchangedFiles((path): Kept => parse(CurrentVersions, readJson(path), path).assets);

export const keptVersions = (store: string): Kept => readKept(currentPath(store)) ?? {};

export const keptVersion = (store: string, asset: string): KeptVersion | undefined => own(keptVersions(store), asset);

export const sessionNamed = (session: string | undefined) => (session === undefined ? undefined : `session ${session}`);

export const keptBy = ({ kept_by, session }: Pick<KeptVersion, "kept_by" | "session">): string =>
  session === undefined ? kept_by : decidedBy(sessionNamed(session));

export function keptSteps(store: string, asset: string): VersionStep[] | undefined {
  const kept = keptVersion(store, asset);
  if (!kept) return undefined;
  const stored = readManifest(store, asset);
  if (stored.contract === "v1") return undefined;
  return versionsOf(stored.manifest, fixedNumbers(store)).find(({ number }) => number === kept.version)?.steps;
}

export const versionToOpen = (store: string, asset: string, versions: AssetVersion[]): AssetVersion | undefined =>
  versions.find(({ number }) => number === keptVersion(store, asset)?.version) ?? versions.at(-1);

export const changingCurrent = <Result>(store: string, change: () => Result): Promise<Result> =>
  changingAlone(store, "current", change);

function save(store: string, assets: Kept) {
  const document = { schema: 1, assets } satisfies CurrentVersions;
  const path = currentPath(store);
  writeJsonAtomic(path, parse(CurrentVersions, document, path));
}

type Change = { version: number | null; was: number | null; by: string };

function note(store: string, asset: string, data: Change) {
  const type = `${NAME}.asset.current`;
  recordEvent(store, {
    type,
    subject: asset,
    key: [asset, "current", new Date().toISOString(), process.hrtime.bigint()].join("/"),
    correlation: asset,
    data,
  });
}

export function keepVersion(store: string, asset: string, asked: Omit<KeptVersion, "kept_at">) {
  save(store, { ...keptVersions(store), [asset]: { ...asked, kept_at: new Date().toISOString() } });
  note(store, asset, { version: asked.version, was: asked.was, by: keptBy(asked) });
}

export function followNewest(store: string, asset: string, { was, by }: Pick<Change, "was" | "by">) {
  const { [asset]: _kept, ...others } = keptVersions(store);
  save(store, others);
  note(store, asset, { version: null, was, by });
}
