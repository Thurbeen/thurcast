import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ANIMATED, animatedIcon } from "../../brand/animated-icon.ts";
import { MASTER } from "../../brand/icons.ts";

const DASHBOARD = join(dirname(fileURLToPath(import.meta.url)), "..");
const master = readFileSync(MASTER, "utf8");
const animated = readFileSync(ANIMATED, "utf8");

test("the committed animated icon is drawn from the current master", () => {
  assert.equal(animated, animatedIcon(master));
});

test("at rest the animated icon is the master, with nothing else visible", () => {
  const atRest = animated
    .replace(/<style>.*?<\/style>\n/s, "")
    .replace(/<path data-a="[\w-]+" style="[^"]*" opacity="0"[^>]*\/>/g, "")
    .replace(/<g data-a="fade" style="[^"]*">(.*)<\/g>/, "$1")
    .replace(/ data-a="[\w-]+" style="[^"]*"/g, "");
  assert.equal(atRest, master);
});

test("a new colour in the master is refused until the animation knows it", () => {
  for (const colour of ["#3cc84a", "#23862f", "#6eff6e", "#ffb627", "#ff5c54"])
    assert.throws(() => animatedIcon(master.replaceAll(colour, "#123456")), /icon\.svg must hold this once/, colour);
});

test("the animated icon needs nothing outside its file, and reduced motion stops every move", () => {
  assert.doesNotMatch(animated, /<script|\son\w+=|href=|url\(|@import|<foreignObject|infinite/i);
  assert.deepEqual(animated.match(/https?:\/\/[^"]*/g), ["http://www.w3.org/2000/svg"]);
  assert.match(animated, /@media \(prefers-reduced-motion:reduce\)\{\[data-a\]\{animation:none\}\}\n<\/style>/);
});

test("the build copies the animated icon, and only the setup page shows it", () => {
  assert.equal(readFileSync(join(DASHBOARD, "dist", "icon-animated.svg"), "utf8"), animated);
  const users = readdirSync(join(DASHBOARD, "web"), { withFileTypes: true })
    .filter(
      (entry) => entry.isFile() && readFileSync(join(DASHBOARD, "web", entry.name), "utf8").includes("icon-animated"),
    )
    .map((entry) => entry.name);
  assert.deepEqual(users, ["welcome.ts"]);
});
