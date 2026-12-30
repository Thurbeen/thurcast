import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { makeWorld, tempDir } from "../../core/test/runner/support.ts";
import { Browser, findChromium, VIEWPORTS } from "./browser.ts";
import { type RunningDashboard, startDashboard } from "./dashboard-server.ts";
import { rgbOf, themeColours } from "./theme-support.ts";

const chromium = findChromium();
const DESKTOP = VIEWPORTS.find((v) => v.name === "desktop") as (typeof VIEWPORTS)[number];
const CHOICES = "document.querySelector('.scheme-choice input')";
const SCHEMES = ["dark", "light"] as const;
type Scheme = (typeof SCHEMES)[number];
const otherThan = (scheme: Scheme): Scheme => (scheme === "dark" ? "light" : "dark");

describe("the page is light or dark as the person chose", {
  skip: chromium ? false : "no Chromium found: set CHROME_BIN to run the browser checks",
}, () => {
  let browser: Browser;
  let dashboard: RunningDashboard;
  let second: RunningDashboard;

  before(async () => {
    const config = join(tempDir("scheme"), "dashboard.json");
    writeFileSync(config, JSON.stringify({ projects: [{ id: "demo", name: "Demo", store: makeWorld().store }] }));
    dashboard = await startDashboard(["--config", config]);
    second = await startDashboard(["--config", config]);
    browser = await Browser.launch(chromium as string);
    await browser.viewport(DESKTOP);
  });

  beforeEach(() => browser.send("Network.clearBrowserCookies"));

  after(async () => {
    await browser?.close();
    dashboard?.server.kill();
    second?.server.kill();
  });

  const systemIs = (scheme: Scheme) =>
    browser.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
  const openChoice = () => browser.open(`${dashboard.base}/p/demo/settings/appearance`, CHOICES);
  const choose = (value: string) =>
    browser.evaluate(`document.querySelector('.scheme-choice input[value="${value}"]').click()`);
  const isDrawn = async (scheme: Scheme, why: string) => {
    const ground = await browser.evaluate<string>("getComputedStyle(document.body).backgroundColor");
    assert.deepEqual(rgbOf(ground), themeColours(scheme)("--family-bg-primary"), why);
    const bar = await browser.evaluate<string[]>(
      "[...document.querySelectorAll('meta[name=theme-color]')].filter((m) => matchMedia(m.media).matches).map((m) => { const probe = document.createElement('i'); probe.style.color = m.content; return probe.style.color; })",
    );
    assert.deepEqual(bar.map(rgbOf), [themeColours(scheme)("--family-bg-primary")], `${why}: the browser's own bar`);
  };

  for (const system of SCHEMES) {
    test(`it follows a ${system} system until a person chooses`, async () => {
      await systemIs(system);
      await openChoice();
      await isDrawn(system, "at first");
      assert.equal(await browser.evaluate("document.querySelector('.scheme-choice input:checked').value"), "system");
      await systemIs(otherThan(system));
      await isDrawn(otherThan(system), "after the system changed");
    });

    test(`a choice against a ${system} system holds on every page, after a reload and on another port`, async () => {
      const chosen = otherThan(system);
      await systemIs(system);
      await openChoice();
      await choose(chosen);
      await isDrawn(chosen, "at once");
      await openChoice();
      await isDrawn(chosen, "after a reload");
      assert.equal(await browser.evaluate("document.querySelector('.scheme-choice input:checked').value"), chosen);
      await browser.open(`${second.base}/p/demo/activity`, "document.querySelector('h1')");
      await isDrawn(chosen, "on another port");
      await openChoice();
      await choose("system");
      await isDrawn(system, "back to the system");
    });
  }

  test("the choice is there before the page's own code runs", async () => {
    await systemIs("dark");
    await openChoice();
    await choose("light");
    await browser.send("Network.enable");
    await browser.send("Network.setBlockedURLs", { urls: ["*/app.js"] });
    try {
      await browser.open(`${dashboard.base}/p/demo/activity`, "document.querySelector('#main')");
      await isDrawn("light", "without app.js");
    } finally {
      await browser.send("Network.setBlockedURLs", { urls: [] });
    }
  });

  test("the logo of the setup page is the one for the chosen ground", async () => {
    await systemIs("dark");
    await openChoice();
    await choose("light");
    await browser.open(`${dashboard.base}/welcome`, "document.querySelector('.welcome-logo')?.currentSrc");
    await browser.until(
      "document.querySelector('.welcome-logo').currentSrc.endsWith('/mark-animated-light.svg')",
      "the mark for a light ground",
    );
  });

  test("the browser runs the choice before it reads the styles", () => {
    for (const page of ["index.html", "welcome.html", "message.html"]) {
      const html = readFileSync(join(import.meta.dirname, "..", "dist", page), "utf8");
      const script = html.indexOf('<script src="/scheme.js"></script>');
      assert.ok(script > 0 && script < html.indexOf('rel="stylesheet"'), page);
    }
  });

  test("a choice made in another tab holds here when the person comes back", async () => {
    await systemIs("dark");
    await openChoice();
    await browser.evaluate("(document.cookie = 'scheme=light; path=/', window.dispatchEvent(new Event('focus')))");
    await isDrawn("light", "after the other tab");
    assert.equal(await browser.evaluate("document.querySelector('.scheme-choice input:checked').value"), "light");
  });

  test("the keyboard chooses, and each choice is a touch target", async () => {
    await systemIs("dark");
    await openChoice();
    await browser.evaluate("document.querySelector('.scheme-choice input:checked').focus()");
    for (const next of ["dark", "light"]) {
      await browser.key("ArrowDown");
      await browser.until(
        `document.querySelector('.scheme-choice input[checked]').value === "${next}"`,
        "the page to be drawn again",
      );
      assert.equal(await browser.evaluate("document.activeElement.value"), next, "the focus stays on the choice");
    }
    await isDrawn("light", "after the arrow key");
    const heights = await browser.evaluate<number[]>(
      "[...document.querySelectorAll('.scheme-choice label')].map((label) => label.getBoundingClientRect().height)",
    );
    assert.equal(heights.length, 3);
    for (const height of heights) assert.ok(height >= 44, String(height));
  });
});
