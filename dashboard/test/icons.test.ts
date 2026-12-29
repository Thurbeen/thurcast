import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { ICON_SIZES, iconProblems, MASTER } from "../../brand/icons.ts";
import { webManifest } from "../src/server.ts";

const DASHBOARD = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(DASHBOARD, "dist");

test("the web app manifest takes its name from the dashboard title and its colour from the page", () => {
  const manifest = webManifest({ title: "Fixture Forge", projects: [] });
  const pageThemeColour = /name="theme-color" content="([^"]+)"/.exec(
    readFileSync(join(DASHBOARD, "web", "index.html"), "utf8"),
  )?.[1];
  assert.ok(pageThemeColour);
  assert.equal(manifest.name, "Fixture Forge");
  assert.equal(manifest.short_name, "Fixture Forge");
  assert.equal(manifest.theme_color, pageThemeColour);
  assert.equal(manifest.background_color, pageThemeColour);
  assert.deepEqual(
    manifest.icons.map((icon) => [icon.src, icon.sizes]),
    [
      ["/192x192.png", "192x192"],
      ["/512x512.png", "512x512"],
      ["/icon.svg", "any"],
    ],
  );
});

test("the build exported every dashboard icon from the family's plated icon", () => {
  assert.equal(MASTER, join(DASHBOARD, "..", "brand", "family", "icon.svg"));
  assert.deepEqual(iconProblems(DIST, ICON_SIZES.dashboard), []);
  assert.equal(readFileSync(join(DIST, "icon.svg"), "utf8"), readFileSync(MASTER, "utf8"));
});

test("the build copies the moving mark for a light and a dark ground", () => {
  for (const name of ["mark-animated-dark.svg", "mark-animated-light.svg"])
    assert.equal(
      readFileSync(join(DIST, name), "utf8"),
      readFileSync(join(DASHBOARD, "..", "brand", "family", name), "utf8"),
    );
});

test("brand/ holds the family's logo and the program that exports it, nothing else", () => {
  assert.deepEqual(readdirSync(join(DASHBOARD, "..", "brand")).sort(), ["family", "icons.ts"]);
});

test("every icon the dashboard and the setup page link is in the build", () => {
  for (const page of ["index.html", "welcome.html"]) {
    const html = readFileSync(join(DIST, page), "utf8");
    const icons = [...html.matchAll(/<link rel="(?:icon|apple-touch-icon)" href="\/([^"]+)"/g)].map(([, file]) => file);
    assert.ok(icons.includes("icon.svg"), page);
    assert.deepEqual(
      icons.filter((file) => !existsSync(join(DIST, file))),
      [],
      page,
    );
  }
});
