import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { parse } from "./contract.ts";
import { writeJsonAtomic } from "./runner/files.ts";
import { PIPELINE } from "./runner/pipeline-folder.ts";
import { ProjectId } from "./schema/project-id.ts";
import { readJson } from "./store.ts";

const ID_BYTES = 16;

const projectIdPath = (store: string) => join(store, PIPELINE, "project-id.json");

export function projectIdOf(store: string): string | undefined {
  const path = projectIdPath(store);
  return existsSync(path) ? parse(ProjectId, readJson(path), path).id : undefined;
}

export function makeProjectId(store: string) {
  if (projectIdOf(store) !== undefined) return;
  const path = projectIdPath(store);
  writeJsonAtomic(path, parse(ProjectId, { schema: 1, id: randomBytes(ID_BYTES).toString("hex") }, path));
}
