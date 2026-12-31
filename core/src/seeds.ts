export const GATE_2_STAGE = "cutout";

const SEED_OUTPUT = /(?:^|\/)(seed-\d+)[.-][^/]*$/;

export const seedOf = (path: string): string | undefined => SEED_OUTPUT.exec(path)?.[1];

export const seedsOf = (paths: string[]): Set<string> => new Set(paths.flatMap((path) => seedOf(path) ?? []));

export const SHAPE_STAGE = "shape";
export const WINNER_STAGE = "winner";
export const TEXTURE_STAGE = "texture";

export const TRY_INPUT = /^shape\/try-(\d+)\.glb$/;

const withNote = (choice: string, note: string | undefined) => (note?.trim() ? `${choice}: ${note.trim()}` : choice);

export const keptSeedComment = (seed: number, note?: string) => withNote(`kept seed ${seed}`, note);

export const keptTryComment = (kept: number, automatic: number, note?: string) =>
  withNote(
    kept === automatic ? `automatic try ${kept}` : `picked try ${kept} over the automatic try ${automatic}`,
    note,
  );

const numberIn = (pattern: RegExp, comment: string | undefined) => {
  const found = pattern.exec(comment ?? "")?.[1];
  return found === undefined ? undefined : Number(found);
};

export const keptSeedIn = (comment: string | undefined) => numberIn(/^kept seed (\d+)/, comment);

export const keptTryIn = (comment: string | undefined) => numberIn(/^(?:automatic|picked) try (\d+)/, comment);
