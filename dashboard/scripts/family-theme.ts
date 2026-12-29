import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const FAMILY_CSS = join(import.meta.dirname, "..", "web", "theme", "family.css");

export const SOURCE = {
  repository: "Thurbeen/thurbox",
  commit: "84295bd9d17d52d9e5b2d6cc5c66f6c97523dd44",
  file: "website/css/variables.css",
};

export const TAKEN = [
  "bg-primary",
  "bg-secondary",
  "bg-card",
  "bg-code",
  "bg-hover",
  "text-primary",
  "text-secondary",
  "text-muted",
  "accent",
  "green",
  "yellow",
  "blue",
  "border",
  "hud-bg",
  "hud-edge",
  "on-green",
];

const HEADER = `/*
 * The family's colours, from ${SOURCE.file} of https://github.com/${SOURCE.repository}
 * MIT License, Copyright (c) 2026 Thurbeen
 * Written by dashboard/scripts/family-theme.ts: do not edit.
 */
`;

const declared = (block: string) =>
  new Map([...block.matchAll(/--([\w-]+):\s*([^;]+);/g)].map(([, name, value]) => [name as string, value as string]));

export function familyCss(website: string): string {
  const [dark, light] = [...website.matchAll(/:root\s*\{([^}]*)\}/g)].map(([, block]) => declared(block as string));
  if (!dark || !light) throw new Error(`${SOURCE.file} has no dark and light :root`);
  const lines = TAKEN.map((name) => {
    const darkValue = dark.get(name);
    if (!darkValue) throw new Error(`${SOURCE.file} no longer has --${name}`);
    return `  --family-${name}: light-dark(${light.get(name) ?? darkValue}, ${darkValue});`;
  });
  return `${HEADER}:root {\n${lines.join("\n")}\n}\n`;
}

export function changedTokens(before: string, after: string): string[] {
  const [old, now] = [declared(before), declared(after)];
  return [...new Set([...old.keys(), ...now.keys()])]
    .filter((name) => old.get(name) !== now.get(name))
    .map((name) => `--${name}: ${old.get(name) ?? "none"} -> ${now.get(name) ?? "none"}`);
}

async function websiteTokens(): Promise<string> {
  const url = `https://raw.githubusercontent.com/${SOURCE.repository}/${SOURCE.commit}/${SOURCE.file}`;
  const answer = await fetch(url);
  if (!answer.ok) throw new Error(`${url} answered ${answer.status}`);
  return answer.text();
}

if (import.meta.main) {
  const fresh = familyCss(await websiteTokens());
  if (process.argv.includes("--check")) {
    const copied = readFileSync(FAMILY_CSS, "utf8");
    if (copied !== fresh) {
      console.error("dashboard/web/theme/family.css is not what the pinned commit holds. Run just copy-family-theme.");
      for (const change of changedTokens(copied, fresh)) console.error(`  ${change}`);
      process.exitCode = 1;
    }
  } else writeFileSync(FAMILY_CSS, fresh);
}
