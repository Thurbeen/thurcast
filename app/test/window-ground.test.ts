import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";

const root = join(import.meta.dirname, "..", "..");
const source = readFileSync(join(root, "app", "src-tauri", "src", "main.rs"), "utf8");
const page = readFileSync(join(root, "dashboard", "web", "index.html"), "utf8");

test("the window is built dark and turned light under a light system", () => {
  assert.match(source, /\.background_color\(DARK_GROUND\)/);
  assert.match(source, /Theme::Light \{\s+window\.set_background_color\(Some\(LIGHT_GROUND\)\)/);
});

test("the window has the page's ground before the page is drawn, dark and light", () => {
  for (const scheme of ["dark", "light"]) {
    const ground = new RegExp(`${scheme.toUpperCase()}_GROUND: Color = Color\\((.*)\\);`).exec(source)?.[1] as string;
    const window = `#${ground
      .split(", ")
      .slice(0, 3)
      .map((part) => part.slice(2))
      .join("")}`;
    assert.equal(window, new RegExp(`content="(#\\w+)"[^>]*data-of="${scheme}"`).exec(page)?.[1]);
  }
});
