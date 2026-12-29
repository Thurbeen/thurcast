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
const FEWEST_TEXTS_OF_A_LOADED_PAGE = 12;
const LOADED =
  "document.querySelector('h1')?.textContent.trim() && !/Loading/.test(document.querySelector('main').textContent)";

type Text = { says: string; ink: Rgb; ground: Rgb };
const onACard = (inner: string) => `<div class="card">${inner}</div>`;
const waitingIn = (current: string) =>
  `<ul class="switcher-list" style="position: static"><li><a href="#"${current}><span class="switcher-counts is-waiting">3 waiting</span></a></li></ul>`;
const SELDOM_SEEN: Record<string, string> = {
  "what waits in another project": waitingIn(""),
  "what waits in the current project": waitingIn(` aria-current="true"`),
  "a rejected proposal": onACard(`<span class="badge attn">rejected</span>`),
  "a sampled proposal": onACard(`<span class="badge warn">sampled</span>`),
  "a waiting proposal": onACard(`<span class="badge wait">waiting</span>`),
  "an accepted proposal": onACard(`<span class="badge ok">accepted</span>`),
  "what a new machine misses": `<div class="wizard-panel"><span class="wizard-state is-missing">missing</span></div>`,
  "what a new machine has": `<div class="wizard-panel"><span class="wizard-state is-ok">found</span></div>`,
  "the open idea": `<ul class="idea-grid"><li class="idea-card is-ready"><a class="idea-open" aria-current="true" href="#"><span class="idea-title">Rope</span><span class="badge state-chip s-done">Ready</span><span class="idea-agent">agent</span><span class="idea-takes">palette</span></a></li></ul>`,
  "a table of steps": `<table class="stage-table"><tbody><tr><td class="hot">2</td><td class="bad">1</td></tr></tbody></table>`,
};
const STATES_THAT_ARE_NO_FAILURE = `<table class="stage-table"><tbody><tr><td class="hot">2</td></tr></tbody></table><div class="step s-stopped">x</div><div class="queue"><div class="running"><i class="s"></i></div></div><button class="chip on">x</button>`;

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
    await browser.open(`${dashboard.base}/p/demo/${page}`, LOADED);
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
          const texts = await browser.evaluate<Text[]>(TEXTS);
          assert.ok(texts.length >= FEWEST_TEXTS_OF_A_LOADED_PAGE, `${page} shows ${texts.length} texts`);
          for (const { says, ink, ground } of texts) {
            const ratio = contrast(ink, ground);
            if (ratio < MIN_TEXT_CONTRAST) faint.add(`${page}: ${says}: ${ratio.toFixed(2)}`);
          }
        }
        assert.deepEqual([...faint], []);
      });

    test(`what is seldom on a page is readable too, ${scheme}`, async () => {
      const faint: string[] = [];
      await open(scheme, "laptop", "pipeline");
      for (const [what, markup] of Object.entries(SELDOM_SEEN)) {
        await browser.evaluate(`document.body.innerHTML = ${JSON.stringify(markup)}`);
        const texts = await browser.evaluate<Text[]>(TEXTS);
        assert.ok(texts.length > 0, what);
        for (const { says, ink, ground } of texts) {
          const ratio = contrast(ink, ground);
          if (ratio < MIN_TEXT_CONTRAST) faint.push(`${what}: ${says}: ${ratio.toFixed(2)}`);
        }
      }
      assert.deepEqual(faint, []);
    });

    test(`a state that is no failure does not wear the red of one, ${scheme}`, async () => {
      await open(scheme, "laptop", "pipeline");
      const marks = await browser.evaluate<Record<string, string>>(`(() => {
        document.body.innerHTML = ${JSON.stringify(STATES_THAT_ARE_NO_FAILURE)};
        const of = (selector) => getComputedStyle(document.querySelector(selector));
        return { "to review": of(".hot").color, stopped: of(".step").borderLeftColor, running: of(".queue .s").backgroundColor, chosen: of(".chip").borderTopColor };
      })()`);
      for (const [state, mark] of Object.entries(marks))
        assert.notDeepEqual(rgbOf(mark), colour("--state-failed-line"), state);
    });
  }
});
