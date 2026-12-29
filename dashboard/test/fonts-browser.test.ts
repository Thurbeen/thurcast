import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { makeWorld, tempDir } from "../../core/test/runner/support.ts";
import { Browser, findChromium, VIEWPORTS } from "./browser.ts";
import { startDashboard } from "./dashboard-server.ts";

const chromium = findChromium();
const DESKTOP = VIEWPORTS.find((v) => v.name === "desktop") as (typeof VIEWPORTS)[number];

const FONTS = [
  ["Press Start 2P", "press-start-2p"],
  ["Inter", "inter"],
  ["JetBrains Mono", "jetbrains-mono"],
] as const;

const SMALLEST_TEXT_PX = 12;
const PLACES = ["pipeline", "activity", "review", "assets", "ideas", "settings", "monitor/qa"];
const LOADED =
  "document.querySelector('h1')?.textContent.trim() && !/Loading/.test(document.querySelector('main').textContent)";
const LETTERING = `[...document.querySelectorAll("body *")]
  .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.checkVisibility() && e.getBoundingClientRect().width > 1)
  .map((e) => { const s = getComputedStyle(e); return { says: e.textContent.trim().slice(0, 30), px: parseFloat(s.fontSize), face: s.fontFamily.split(",")[0].replaceAll('"', ""), isTitle: e.closest("h1") !== null && e.tagName === "H1" }; })`;

describe("the design's three fonts ship with the dashboard", {
  skip: chromium ? false : "no Chromium found: set CHROME_BIN to run the browser checks",
}, () => {
  let browser: Browser;
  let dashboard: { server: ChildProcess; base: string };

  before(async () => {
    const config = join(tempDir("dashboard-fonts"), "dashboard.json");
    writeFileSync(config, JSON.stringify({ projects: [{ id: "demo", name: "Demo", store: makeWorld().store }] }));
    dashboard = await startDashboard(["--config", config]);
    browser = await Browser.launch(chromium as string);
    await browser.viewport(DESKTOP);
  });

  after(async () => {
    await browser?.close();
    dashboard?.server.kill();
  });

  test("each font and its licence are served from the dashboard itself", async () => {
    for (const file of ["press-start-2p", "inter", "inter-ext", "jetbrains-mono", "jetbrains-mono-ext"]) {
      const font = await fetch(`${dashboard.base}/${file}.woff2`);
      assert.equal(font.status, 200, `${file}.woff2`);
      assert.equal(font.headers.get("content-type"), "font/woff2");
    }
    for (const [, file] of FONTS) {
      const licence = await fetch(`${dashboard.base}/${file}.LICENSE.txt`);
      assert.equal(licence.status, 200, `${file}.LICENSE.txt`);
      assert.match(await licence.text(), /SIL OPEN FONT LICENSE/i);
    }
  });

  test("the page's font faces resolve to the served files for all three families", async () => {
    await browser.open(`${dashboard.base}/p/demo/pipeline`, "document.querySelector('.topbar h1')");
    for (const [family] of FONTS) {
      const faces = await browser.evaluate<number>(
        `document.fonts.load('700 16px "${family}"').then((faces) => faces.filter((f) => f.status === 'loaded').length)`,
      );
      assert.ok(faces > 0, `${family} is loaded`);
    }
  });

  test("the warning about a forgotten machine breaks between its words only", async () => {
    await browser.viewport(DESKTOP);
    await browser.open(`${dashboard.base}/p/demo/activity`, LOADED);
    const linesOfTheWord = await browser.evaluate<number>(`(() => {
      const label = [...document.querySelectorAll(".machine-pulse span")].find((e) => e.checkVisibility());
      label.textContent = "12 forgotten";
      const word = document.createRange();
      word.setStart(label.firstChild, 3);
      word.setEnd(label.firstChild, 12);
      return word.getClientRects().length;
    })()`);
    assert.equal(linesOfTheWord, 1);
  });

  test("a page in English asks for no letters of other languages", async () => {
    await browser.open(`${dashboard.base}/p/demo/activity`, LOADED);
    await browser.until("document.fonts.status === 'loaded'", "the fonts");
    const asked = await browser.evaluate<string[]>(
      "[...new Set(performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname).filter((path) => path.endsWith('.woff2')))].sort()",
    );
    assert.ok(asked.includes("/jetbrains-mono.woff2"), asked.join(" "));
    assert.deepEqual(
      asked.filter((path) => /-(ext|cyrillic|greek)\.woff2$/.test(path)),
      [],
    );
  });

  for (const size of ["laptop", "phone-390"])
    for (const place of PLACES)
      test(`${place}: a title in pixel letters, the rest in the family's two others, none small, ${size}`, async () => {
        await browser.viewport(VIEWPORTS.find((v) => v.name === size) as (typeof VIEWPORTS)[number]);
        await browser.open(`${dashboard.base}/p/demo/${place}`, LOADED);
        const texts = await browser.evaluate<{ says: string; px: number; face: string; isTitle: boolean }[]>(LETTERING);
        assert.ok(texts.some((text) => text.isTitle));
        const wrong = texts.filter(
          ({ px, face, isTitle }) =>
            px < SMALLEST_TEXT_PX ||
            (isTitle ? face !== "Press Start 2P" : !["Inter", "JetBrains Mono"].includes(face)),
        );
        assert.deepEqual(wrong, []);
        const title = await browser.evaluate<{ over: number; scrolls: number }>(
          "(() => { const h = document.querySelector('h1'); const r = h.getBoundingClientRect(); return { over: Math.max(0, r.right - innerWidth), scrolls: document.documentElement.scrollWidth - innerWidth }; })()",
        );
        assert.deepEqual(title, { over: 0, scrolls: 0 });
      });
});
