import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const ROOT = join(import.meta.dirname, "..", "..");
const FAMILY = join(ROOT, "brand", "family");
const STILL = ["mark-light.svg", "mark-dark.svg", "logo-light.svg", "logo-dark.svg", "mark-mono.svg", "icon.svg"];
const ANIMATED = [
  "mark-animated-light.svg",
  "mark-animated-dark.svg",
  "logo-animated-light.svg",
  "logo-animated-dark.svg",
];
const MOTION_ALLOWED = "@media (prefers-reduced-motion:no-preference){";
const HIDDEN_AT_REST = ".lit,.turn,.pulse{opacity:0}";

const files = () => (existsSync(FAMILY) ? readdirSync(FAMILY).sort() : []);
const svg = (name: string) => readFileSync(join(FAMILY, name), "utf8");

function outsideMotionAllowed(text: string): string {
  const start = text.indexOf(MOTION_ALLOWED);
  assert.notEqual(start, -1, "no block for readers who accept motion");
  const end = text.indexOf("\n}\n", start);
  assert.notEqual(end, -1, "the motion block does not close");
  return text.slice(0, start) + text.slice(end + 3);
}

test("the family folder holds the eleven files of the family and its README", () => {
  assert.deepEqual(files(), [...STILL, ...ANIMATED, "icon.png", "README.md"].sort());
});

test("the plated icon is a 256 px PNG", () => {
  const png = readFileSync(join(FAMILY, "icon.png"));
  assert.equal(png.subarray(1, 4).toString("latin1"), "PNG");
  assert.deepEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [256, 256]);
});

test("no logo file loads anything from outside itself", () => {
  for (const name of [...STILL, ...ANIMATED]) {
    assert.doesNotMatch(svg(name), /<script|\son\w+=|href|url\(|@import|<foreignObject/i, name);
    assert.deepEqual(svg(name).match(/https?:\/\/[^"]*/g), ["http://www.w3.org/2000/svg"], name);
  }
});

test("a still logo file never moves", () => {
  for (const name of STILL) assert.doesNotMatch(svg(name), /animation|transition|@keyframes|<animate|<set\b/i, name);
});

test("an animated logo file hides its overlays at rest and moves only for a reader who accepts motion", () => {
  for (const name of ANIMATED) {
    const text = svg(name);
    const hiddenAtRest = text.indexOf(HIDDEN_AT_REST);
    assert.notEqual(hiddenAtRest, -1, `${name}: the overlays show at rest`);
    assert.ok(hiddenAtRest < text.indexOf(MOTION_ALLOWED), `${name}: the overlays are hidden after the motion block`);
    assert.match(text.slice(text.indexOf(MOTION_ALLOWED)), /animation:\w+ 6s [\w-]+ infinite/, name);
    assert.doesNotMatch(outsideMotionAllowed(text), /animation\s*:|animation-|transition|<animate|<set\b/i, name);
  }
});

test("the README opens with the logo for the reader's ground and stillness", () => {
  const afterTitle = readFileSync(join(ROOT, "README.md"), "utf8").replace(/^# Thurcast\n\n/, "");
  const opening = /^<picture>\n([\s\S]*?)<\/picture>\n/.exec(afterTitle)?.[1] ?? "";
  const shown = [...opening.matchAll(/<(?:source media="([^"]*)" srcset|img src)="([^"]*)"/g)].map(
    ([, media, file]) => [media ?? "", file],
  );
  assert.deepEqual(shown, [
    ["(prefers-reduced-motion: reduce) and (prefers-color-scheme: dark)", "brand/family/mark-dark.svg"],
    ["(prefers-reduced-motion: reduce)", "brand/family/mark-light.svg"],
    ["(prefers-color-scheme: dark)", "brand/family/mark-animated-dark.svg"],
    ["", "brand/family/mark-animated-light.svg"],
  ]);
  assert.match(opening, /<img src="[^"]*" width="96" height="96" alt="">/);
});
