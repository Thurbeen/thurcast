import { existsSync, globSync } from "node:fs";
import { basename, join } from "node:path";
import { crc32 } from "node:zlib";
import type { Config, Palette } from "./config.ts";
import { coverageRows, readJson, records } from "./monitor.ts";

type Spread = {
  asset: string;
  kind: string;
  source: "drawn" | "planned";
  accent: string;
  round?: string;
  image?: string;
};
function drawnAccents(config: Config): Map<string, Spread> {
  const drawn = new Map<string, Spread>();
  const dir = config.progress.manifests;
  if (!dir) return drawn;
  for (const file of globSync("*.json", { cwd: dir }).sort()) {
    const manifest = readJson<{ round?: unknown; assets?: unknown } | null>(join(dir, file), null);
    const round = typeof manifest?.round === "string" ? manifest.round : basename(file, ".json");
    for (const entry of records<{ id: string; accent: string; kind?: string }>(manifest?.assets, ["id", "accent"])) {
      const image = [
        join(entry.id, "work", round, "concept.png"),
        join(entry.id, "concept", round, "concept.png"),
      ].find((path) => existsSync(join(config.store, path)));
      drawn.set(entry.id, {
        asset: entry.id,
        kind: entry.kind ?? "other",
        source: "drawn",
        accent: entry.accent,
        round,
        image,
      });
    }
  }
  return drawn;
}

function accentByAsset(config: Config, palette: Palette): Map<string, Spread> {
  const kinds = new Map(coverageRows(config).map((row) => [row.id, row.kind]));
  const result = new Map<string, Spread>();
  for (const [asset, spread] of drawnAccents(config))
    result.set(asset, { ...spread, kind: kinds.get(asset) ?? spread.kind });
  if (palette.assign === "crc32" && palette.accents.length) {
    for (const [asset, kind] of kinds) {
      if (!result.has(asset))
        result.set(asset, {
          asset,
          kind,
          source: "planned",
          accent: palette.accents[crc32(asset) % palette.accents.length].name,
        });
    }
  }
  return result;
}

export function paletteState(config: Config) {
  const palette = config.palette;
  if (!palette) return { configured: false, colours: [], accents: [] };
  const assigned = [...accentByAsset(config, palette).values()];
  const accents = palette.accents.map((accent) => {
    const assets = assigned
      .filter((a) => a.accent === accent.name)
      .sort((a, b) => Number(b.source === "drawn") - Number(a.source === "drawn") || a.asset.localeCompare(b.asset));
    const byKind: Record<string, number> = {};
    for (const a of assets) byKind[a.kind] = (byKind[a.kind] ?? 0) + 1;
    return {
      ...accent,
      count: assets.length,
      byKind,
      assets: assets.map(({ asset, kind, source, round, image }) => ({ asset, kind, source, round, image })),
    };
  });
  return { configured: true, colours: palette.colours, accents };
}
