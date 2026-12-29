import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { addBatch, batch, cli, makeWorld, stage, tempDir } from "../../core/test/runner/support.ts";
import { Browser, findChromium, VIEWPORTS, type Viewport } from "./browser.ts";
import { type RunningDashboard, startDashboard } from "./dashboard-server.ts";
import { contrast, type Rgb, rgbOf, themeColours } from "./theme-support.ts";

const chromium = findChromium();
const sized = (name: string) => VIEWPORTS.find((v) => v.name === name) as Viewport;
const PAGES = ["pipeline", "review", "review?view=grid", "assets", "activity", "ideas", "settings", "settings/style"];
const MIN_TEXT_CONTRAST = 4.5;

const TEXTS = `(() => {
  const canvas = document.createElement("canvas").getContext("2d", { willReadFrequently: true });
  const rgba = (colour) => { canvas.clearRect(0, 0, 1, 1); canvas.fillStyle = colour; canvas.fillRect(0, 0, 1, 1); const [r, g, b, a] = canvas.getImageData(0, 0, 1, 1).data; return [r, g, b, a / 255]; };
  const over = ([r, g, b, a], under) => [r, g, b].map((part, at) => part * a + under[at] * (1 - a));
  const groundOf = (element) => {
    const layers = [];
    for (let at = element; at; at = at.parentElement) layers.push(rgba(getComputedStyle(at).backgroundColor));
    return layers.reverse().reduce((under, layer) => over(layer, under), [255, 255, 255]);
  };
  const isOff = (element) => element.closest(":disabled, [aria-disabled=true], .sr-only, .skip") !== null;
  return [...document.querySelectorAll("body *")]
    .filter((e) => [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim()) && e.checkVisibility({ opacityProperty: true, visibilityProperty: true }) && !isOff(e) && e.getBoundingClientRect().width > 1)
    .map((e) => { const ground = groundOf(e); return { says: e.className + " " + e.textContent.trim().slice(0, 24), ink: over(rgba(getComputedStyle(e).color), ground), ground }; });
})()`;

describe("the page looks like the family's at first sight", {
  skip: chromium ? false : "no Chromium found: set CHROME_BIN to run the browser checks",
}, () => {
  let browser: Browser;
  let dashboard: RunningDashboard;

  before(async () => {
    const world = makeWorld();
    const assets = ["kettle", "stool"].map((id) => ({ id, kind: "prop", params: {} }));
    assert.equal(addBatch(world, batch(world, "props-1", assets, [stage("concept", { gate: "owner" })])).code, 0);
    cli(world, "run");
    const broken = [{ id: "lantern", kind: "prop", params: { concept: { fail: "out of memory" } } }];
    assert.equal(addBatch(world, batch(world, "props-2", broken, [stage("concept")])).code, 0);
    cli(world, "run");
    const config = join(tempDir("family-look"), "dashboard.json");
    writeFileSync(config, JSON.stringify({ projects: [{ id: "demo", name: "Demo", store: world.store }] }));
    dashboard = await startDashboard(["--config", config]);
    browser = await Browser.launch(chromium as string);
  });

  after(async () => {
    await browser?.close();
    dashboard?.server.kill();
  });

  const open = async (scheme: string, viewport: string, page: string) => {
    await browser.viewport(sized(viewport));
    await browser.send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: scheme }] });
    await browser.open(`${dashboard.base}/p/demo/${page}`, "document.querySelector('h1')?.textContent.trim()");
  };
  const styleOf = async (selector: string, property: string, pseudo = "") =>
    rgbOf(
      await browser.evaluate<string>(
        `getComputedStyle(document.querySelector(${JSON.stringify(selector)}), ${JSON.stringify(pseudo)})[${JSON.stringify(property)}]`,
      ),
    );

  for (const scheme of ["dark", "light"] as const) {
    const colour = themeColours(scheme);

    test(`the ground, the heading, the menu and the header line are the family's, ${scheme}`, async () => {
      await open(scheme, "laptop", "pipeline");
      const wears: Record<string, [Rgb, Rgb]> = {
        ground: [await styleOf("body", "backgroundColor"), colour("--family-bg-primary")],
        menu: [await styleOf(".side", "backgroundColor"), colour("--family-bg-secondary")],
        heading: [await styleOf("h1", "color"), colour("--family-accent")],
        "current place": [
          await styleOf(".side-nav a[aria-current]", "backgroundColor", "::before"),
          colour("--family-accent"),
        ],
        "header line": [await styleOf(".appbar", "borderBottomColor"), colour("--family-accent")],
      };
      for (const [part, [found, family]] of Object.entries(wears)) assert.deepEqual(found, family, part);
    });

    test(`a link is the family's green, ${scheme}`, async () => {
      await open(scheme, "laptop", "pipeline");
      const green = await browser.evaluate<string>(`(() => {
        document.body.insertAdjacentHTML("beforeend", "<a id='link' href='#'>a link</a>");
        return getComputedStyle(document.querySelector("#link")).color;
      })()`);
      assert.deepEqual(rgbOf(green), colour("--family-green"));
    });

    for (const viewport of ["laptop", "phone-390"])
      test(`every text is readable, ${scheme}, ${viewport}`, async () => {
        const faint = new Set<string>();
        for (const page of PAGES) {
          await open(scheme, viewport, page);
          for (const { says, ink, ground } of await browser.evaluate<{ says: string; ink: Rgb; ground: Rgb }[]>(
            TEXTS,
          )) {
            const ratio = contrast(ink, ground);
            if (ratio < MIN_TEXT_CONTRAST) faint.add(`${page}: ${says}: ${ratio.toFixed(2)}`);
          }
        }
        assert.deepEqual([...faint], []);
      });
  }
});
