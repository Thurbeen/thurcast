import { isDeepStrictEqual } from "node:util";
import { NAME } from "./compat.ts";
import { PREVIEW_STAGE } from "./designs.ts";
import { hashesOnDisk } from "./files-as-made.ts";
import type { StepOfRound } from "./review-asks.ts";
import { own } from "./runner/files.ts";
import { loadManifest } from "./runner/plan.ts";
import { Refusal } from "./runner/queue.ts";
import type { After } from "./decided-since.ts";
import { type BeforeWriting, type Outputs, readSeenValue } from "./seen.ts";

export type Showing = StepOfRound & { asset: string; seen: string | undefined; isRequired: boolean };

const drawnAgain = (asset: string) => `${asset} was drawn again since it was shown`;

export type Shown = { outputs: Outputs; after: After };

export function outputsAsShown(store: string, showing: Showing): Shown | undefined {
  const { asset, round, stage, seen, isRequired } = showing;
  const outputs = own(own(loadManifest(store, asset)?.rounds ?? {}, round)?.stages ?? {}, stage)?.outputs;
  const onDisk = outputs && hashesOnDisk(store, { asset, stage, outputs });
  if (!outputs || !onDisk) return undefined;
  const sheet =
    stage === PREVIEW_STAGE
      ? `${NAME} sheet previews ${asset}`
      : `${NAME} sheet asset ${asset} (for an older version: ${NAME} asset compare ${asset} N M --json)`;
  if (seen === undefined && !isRequired) return undefined;
  if (seen === undefined)
    throw new Refusal(`this needs --seen VALUE: show ${asset} with ${sheet}, which prints it; nothing changed`);
  const { isOfTheseFiles, after } = readSeenValue(seen, onDisk);
  if (!isOfTheseFiles) throw new Refusal(`${drawnAgain(asset)}: show it again with ${sheet}; nothing changed`);
  return { outputs: { ...outputs }, after };
}

export function onlyAsShown(
  store: string,
  showing: Showing,
): { beforeWriting: BeforeWriting; after: After | undefined } {
  const shown = outputsAsShown(store, showing);
  return {
    beforeWriting: (current) => {
      if (shown && !isDeepStrictEqual(shown.outputs, { ...current })) throw new Refusal(drawnAgain(showing.asset));
    },
    after: shown?.after,
  };
}
