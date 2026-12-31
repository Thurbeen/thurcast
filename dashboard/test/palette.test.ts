import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, describe, test } from "node:test";
import { crc32 } from "node:zlib";
import { startDashboard } from "./dashboard-server.ts";

const PNG = Buffer.from("89504e470d0a1a0a", "hex");
const PROPOSALS_OF_BEFORE = '{"version":1,"proposals":[{"id":"pp-1","status":"sampled","changes":"cut sho';
const ACCENTS = ["signal orange", "leaf green", "sky blue"];

function writeJson(path: string, data: unknown) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, JSON.stringify(data));
}

type Palette = {
  configured: boolean;
  colours: { role: string; name: string; hex: string }[];
  accents: {
    name: string;
    hex: string;
    count: number;
    byKind: Record<string, number>;
    assets: { asset: string; kind: string; source: string; image?: string }[];
  }[];
};

describe("palette overview", () => {
  let root: string;
  let store: string;
  let base: string;
  let server: ChildProcess;
  const proposalsPath = () => join(store, "_pipeline", "palette-proposals.json");
  const get = async <T>(path: string): Promise<T> => (await fetch(`${base}${path}`)).json() as Promise<T>;

  before(async () => {
    root = mkdtempSync(join(tmpdir(), "thurcast-palette-"));
    store = join(root, "store");
    writeJson(join(store, "_pipeline", "coverage.json"), {
      rows: [
        { id: "ghoul", kind: "folk", status: "covered", round: "p1", present: ["front"] },
        { id: "urn", kind: "prop", status: "covered", round: "p1", present: ["front"] },
        { id: "crate", kind: "prop", status: "missing", present: [] },
      ],
    });
    writeJson(join(store, "_pipeline", "manifests", "p1.json"), {
      round: "p1",
      assets: [
        { id: "ghoul", kind: "folk", accent: "leaf green" },
        { id: "urn", kind: "prop", accent: "leaf green" },
      ],
    });
    for (const asset of ["ghoul", "urn"]) {
      mkdirSync(join(store, asset, "work", "p1"), { recursive: true });
      writeFileSync(join(store, asset, "work", "p1", "concept.png"), PNG);
    }
    writeFileSync(proposalsPath(), PROPOSALS_OF_BEFORE);
    const notify = join(root, "notify");
    writeFileSync(notify, `#!/bin/sh\nfor a in "$@"; do printf '%s\\0' "$a" >> "${join(root, "sent")}"; done\n`);
    chmodSync(notify, 0o755);
    const config = join(root, "dashboard.json");
    writeJson(config, {
      store,
      title: "Fixture",
      progress: { coverage: "_pipeline/coverage.json", manifests: "_pipeline/manifests" },
      palette: {
        colours: [
          { role: "Base", name: "ink black", hex: "#0b0a0d" },
          { role: "Base", name: "slate grey", hex: "#2b2a2e" },
          { role: "Regular", name: "plum violet", hex: "#4a2c55" },
        ],
        accents: [
          { name: "signal orange", hex: "#ff5a1f" },
          { name: "leaf green", hex: "#7cff3a" },
          { name: "sky blue", hex: "#3a7bff" },
        ],
        assign: "crc32",
        proposals: "_pipeline/palette-proposals.json",
        notify: [{ name: "images", command: [notify, "concept-images"], intro: "Palette proposal." }],
      },
    });
    ({ server, base } = await startDashboard(["--config", config]));
  });

  after(() => {
    server?.kill();
    rmSync(root, { recursive: true, force: true });
  });

  test("the overview answers, and the summary says there is a palette", async () => {
    for (const path of ["/", "/overview"]) assert.equal((await fetch(`${base}${path}`)).status, 200, path);
    assert.equal((await get<{ palette: boolean }>("/api/summary")).palette, true);
  });

  test("the palette lists named swatches and how accents spread over assets and kinds", async () => {
    const palette = await get<Palette>("/api/palette");
    assert.equal(palette.configured, true);
    assert.deepEqual(
      palette.colours.map((c) => c.name),
      ["ink black", "slate grey", "plum violet"],
    );
    const leaf = palette.accents.find((a) => a.name === "leaf green");
    assert.equal(leaf?.hex, "#7cff3a");
    assert.deepEqual(leaf?.byKind, {
      folk: 1,
      prop: 1,
      ...(ACCENTS[crc32("crate") % 3] === "leaf green" ? { prop: 2 } : {}),
    });
    assert.deepEqual(
      leaf?.assets.filter((a) => a.source === "drawn").map((a) => [a.asset, a.image]),
      [
        ["ghoul", "ghoul/work/p1/concept.png"],
        ["urn", "urn/work/p1/concept.png"],
      ],
    );
    const planned = palette.accents.find((a) => a.name === ACCENTS[crc32("crate") % 3]);
    assert.ok(planned?.assets.some((a) => a.asset === "crate" && a.source === "planned"));
    assert.equal(
      palette.accents.reduce((sum, a) => sum + a.count, 0),
      3,
    );
  });

  test("a config that still names a proposals file loads, and the file stays on disk, unread", async () => {
    const palette = await get<Record<string, unknown>>("/api/palette");
    assert.deepEqual(Object.keys(palette).sort(), ["accents", "colours", "configured"]);
    assert.equal(readFileSync(proposalsPath(), "utf8"), PROPOSALS_OF_BEFORE);
  });

  test("no route records a palette proposal", async () => {
    const answer = await fetch(`${base}/api/palette/proposals`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ changes: [{ op: "spread", text: "more blue" }] }),
    });
    assert.equal(answer.status, 405);
    assert.equal(readFileSync(proposalsPath(), "utf8"), PROPOSALS_OF_BEFORE);
    assert.equal(existsSync(join(root, "sent")), false, "no command is run");
  });
});
