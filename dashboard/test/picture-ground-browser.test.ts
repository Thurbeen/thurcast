import assert from "node:assert/strict";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { setTimeout as sleep } from "node:timers/promises";
import { isDeepStrictEqual } from "node:util";
import { proposeDirection } from "../../core/src/references/direction.ts";
import { addReference } from "../../core/src/references/library.ts";
import { cube, scratchFolder, writeGlb, writePng } from "../../core/test/mesh/shapes.ts";
import { addBatch, batch, cli, makeWorld, stage, tempDir } from "../../core/test/runner/support.ts";
import { decodePng } from "../src/thumbnail.ts";
import { Browser, findChromium, VIEWPORTS, type Viewport } from "./browser.ts";
import { type RunningDashboard, startDashboard } from "./dashboard-server.ts";
import { contrast, rgbOf } from "./theme-support.ts";

const chromium = findChromium();
const sized = (name: string) => VIEWPORTS.find((v) => v.name === name) as Viewport;
const PICTURE_GROUND = 0xcf;
const MODEL_GROUND = 0x26;
const WHITE_IN_THE_SMALL_PICTURE_OF_AN_IDEA = 0xff;
const SHAPE_GREY = 0x80;

const FILM = "document.querySelector('.rv-film .inbox-item img')";
const MODEL_SHOWN = "document.querySelector('.turntable-view')?.dataset.loaded === 'true'";
const VIEWS: Record<string, { path: string; ready: string; press?: string; pressed?: string; ofIdeas?: true }> = {
  Pipeline: { path: "/pipeline", ready: "document.querySelector('.next-decision .pic img')" },
  "Review, one by one": { path: "/review?asset=kettle", ready: FILM },
  "Review, the grid with one selected": {
    path: "/review?view=grid",
    ready: "document.querySelector('.rv-tile img')",
    press: "document.querySelector('.rv-tile')",
  },
  "the asset list": { path: "/assets", ready: "document.querySelector('.asset-tile img')" },
  "an opened asset": { path: "/assets?asset=kettle", ready: "document.querySelector('.asset-hero img')" },
  "an opened model": { path: "/assets?type=3d&asset=crate", ready: MODEL_SHOWN },
  "two versions compared": {
    path: "/assets?asset=kettle&compare=1-2",
    ready: "document.querySelectorAll('.compare-picture img').length === 2",
  },
  Ideas: { path: "/ideas", ready: "document.querySelector('.idea-lead')", ofIdeas: true },
  "the Direction of Ideas": {
    path: "/ideas?tab=direction",
    ready: "document.querySelector('.direction-leads img')",
    ofIdeas: true,
  },
  "the ideas a new asset is drawn from": {
    path: "/assets",
    ready: "document.querySelector('[data-action=\"new-asset\"]')",
    press: "document.querySelector('[data-action=\"new-asset\"]')",
    pressed: "document.querySelector('.new-asset-ideas img')",
    ofIdeas: true,
  },
  Activity: { path: "/activity", ready: "document.querySelector('#runs .run-asset .pic img')" },
};

type Shown = {
  what: string;
  isModel: boolean;
  faded: string[];
  clip: { x: number; y: number; width: number; height: number };
};

const SQUARE_CORNERS = `document.head.insertAdjacentHTML("beforeend", "<style>* { border-radius: 0 !important }</style>")`;
const EDGE = 1;
const LOOKS = 50;
const HOVER_SETTLES_MS = 200;
const PICTURES = "#app img, #app .turntable-view canvas, dialog[open] img";

const HIDE_BARS = `document.querySelectorAll("#app *").forEach((bar) => {
  if (/fixed|sticky/.test(getComputedStyle(bar).position) && !bar.querySelector("${PICTURES}")) bar.style.visibility = "hidden";
})`;

const SHOWN = `(async () => {
  const pictures = [...document.querySelectorAll("${PICTURES}")];
  const inFront = (picture, { x, y, width, height }) => {
    const hit = document.elementFromPoint(x + width / 2, y + height / 2);
    return hit !== null && (hit.contains(picture) || picture.parentElement.contains(hit));
  };
  const shown = [];
  for (const picture of pictures) {
    picture.loading = "eager";
    if (picture.src) await picture.decode().catch(() => {});
    const box = { left: 0, top: 0, right: innerWidth, bottom: innerHeight };
    const faded = [];
    for (let at = picture; at; at = at.parentElement) {
      const style = getComputedStyle(at);
      if (style.opacity !== "1" || style.filter !== "none" || style.mixBlendMode !== "normal" || style.backdropFilter !== "none") faded.push(at.className || at.tagName);
      if (at !== picture && style.overflow === "visible") continue;
      const r = at.getBoundingClientRect();
      box.left = Math.max(box.left, r.left); box.top = Math.max(box.top, r.top);
      box.right = Math.min(box.right, r.right); box.bottom = Math.min(box.bottom, r.bottom);
    }
    const clip = { x: Math.ceil(box.left) + ${EDGE}, y: Math.ceil(box.top) + ${EDGE}, width: Math.floor(box.right) - Math.ceil(box.left) - 2 * ${EDGE}, height: Math.floor(box.bottom) - Math.ceil(box.top) - 2 * ${EDGE} };
    if (clip.width > 8 && clip.height > 8 && inFront(picture, clip)) shown.push({ isModel: picture.matches("canvas, .model-still, .pic-blank + img"), what: picture.parentElement.className + " " + (picture.getAttribute("alt") ?? ""), faded, clip });
  }
  return shown;
})()`;

describe("the ground of a picture or a model is a grey without hue", {
  skip: chromium ? false : "no Chromium found: set CHROME_BIN to run the browser checks",
}, () => {
  let browser: Browser;
  let dashboard: RunningDashboard;

  before(async () => {
    const world = makeWorld();
    const folder = scratchFolder();
    const inTheMiddle = (at: number) => at > 20 && at < 44;
    const picture = writePng(folder, "grey-shape", 64, 64, (x, y) =>
      inTheMiddle(x) && inTheMiddle(y) ? [SHAPE_GREY, SHAPE_GREY, SHAPE_GREY, 255] : [0, 0, 0, 0],
    );
    const drawn = (id: string) => ({ id, kind: "prop", params: { concept: { copies: { "concept.png": picture } } } });
    const pictures = batch(world, "props-1", ["kettle", "stool", "bucket"].map(drawn), [
      stage("concept", { gate: "owner" }),
    ]);
    assert.equal(addBatch(world, pictures).code, 0);
    cli(world, "run");
    const again = writePng(folder, "grey-shape-again", 64, 64, (x, y) =>
      inTheMiddle(x) && y > 10 && y < 44 ? [SHAPE_GREY, SHAPE_GREY, SHAPE_GREY, 255] : [0, 0, 0, 0],
    );
    const second = batch(
      world,
      "props-2",
      [{ id: "kettle", kind: "prop", params: { concept: { copies: { "concept.png": again } } } }],
      [stage("concept", { gate: "owner" })],
    );
    assert.equal(addBatch(world, { ...second, round: "r2" }).code, 0);
    cli(world, "run");
    const idea = { bytes: readFileSync(picture), by: "owner" };
    await addReference(world.store, { ...idea, title: "Copper", state: "ready", pinned: true });
    await proposeDirection(world.store, { style: "Plain shapes", palette: [], do: [], dont: [] }, "owner");
    const copies = { "model.glb": await writeGlb(folder, "crate", [cube()]), "still.png": picture };
    const models = batch(
      world,
      "models-1",
      [{ id: "crate", kind: "prop", params: { game: { copies } } }],
      [stage("game", { gate: "owner" })],
    );
    assert.equal(addBatch(world, { ...models, round: "m1" }).code, 0);
    cli(world, "run");
    const config = join(tempDir("picture-ground"), "dashboard.json");
    writeFileSync(config, JSON.stringify({ projects: [{ id: "demo", name: "Demo", store: world.store }] }));
    dashboard = await startDashboard(["--config", config]);
    browser = await Browser.launch(chromium as string, { webgl: true });
  });

  after(async () => {
    await browser?.close();
    dashboard?.server.kill();
  });

  const measured = async () => {
    await browser.evaluate(HIDE_BARS);
    return browser.evaluate<Shown[]>(SHOWN);
  };

  const pixelsOf = async (clip: Shown["clip"]) => {
    const { data } = await browser.send("Page.captureScreenshot", { format: "png", clip: { ...clip, scale: 1 } });
    const bitmap = decodePng(Buffer.from(String(data), "base64"));
    assert.ok(bitmap);
    return bitmap;
  };

  const capturedWhileNothingMoved = async () => {
    for (let look = 0; look < LOOKS; look++) {
      const shown = await measured();
      const captured = [];
      for (const picture of shown) captured.push({ ...picture, bitmap: await pixelsOf(picture.clip) });
      if (shown.length && isDeepStrictEqual(shown, await measured())) return captured;
      await sleep(100);
    }
    throw new Error("no picture stood still on the screen");
  };

  for (const scheme of ["dark", "light"])
    for (const viewport of [sized("laptop"), sized("phone-390")])
      for (const [view, { path, ready, press, pressed, ofIdeas }] of Object.entries(VIEWS))
        test(`${view}, ${scheme}, ${viewport.name}`, async () => {
          await browser.viewport(viewport);
          await browser.send("Emulation.setEmulatedMedia", {
            features: [
              { name: "prefers-color-scheme", value: scheme },
              { name: "prefers-reduced-motion", value: "reduce" },
            ],
          });
          await browser.open(`${dashboard.base}/p/demo${path}`, ready);
          if (press) await browser.evaluate(`${press}.click()`);
          if (pressed) await browser.until(pressed, "what the press opens");
          await browser.evaluate(SQUARE_CORNERS);
          const captured = await capturedWhileNothingMoved();
          if (ready === MODEL_SHOWN)
            assert.ok(
              captured.some(({ isModel }) => isModel),
              "the model is on the screen",
            );
          for (const { what, isModel, faded, bitmap } of captured) {
            assert.deepEqual(faded, [], `${what}: nothing fades or filters it`);
            const { pixels, channels } = bitmap;
            const greys = new Map<number, number>();
            for (let at = 0; at < pixels.length; at += channels) {
              const [r = 0, g = 0, b = 0] = pixels.subarray(at, at + 3);
              const isGrey = r === g && g === b;
              if (isGrey) greys.set(r, (greys.get(r) ?? 0) + 1);
              else if (!isModel) assert.fail(`${what}: rgb(${r}, ${g}, ${b}) has a hue`);
            }
            const [ground] = [...greys].filter(([grey]) => grey !== SHAPE_GREY).sort(([, a], [, b]) => b - a)[0] ?? [];
            const ofPicture = ofIdeas ? WHITE_IN_THE_SMALL_PICTURE_OF_AN_IDEA : PICTURE_GROUND;
            assert.equal(ground, isModel ? MODEL_GROUND : ofPicture, `${what}: its ground`);
          }
        });

  const LETTER = `<span class="pic-blank">K</span>`;
  const ICON = `<svg class="ic"><use href="#i-prop"/></svg>`;
  const NO_PICTURE: Record<string, string> = {
    "a tile": `<span class="pic">${LETTER}</span>`,
    "the opened asset": `<div class="asset-lit">${LETTER}</div>`,
    "the opened asset, in words": `<div class="asset-lit no-result"><p>No picture</p></div>`,
    "the opened asset, with a way to its model": `<div class="asset-lit no-result"><p><a class="btn ghost" href="#">Show the 3D model</a></p></div>`,
    "the label of the opened asset": `<button class="asset-lit"><img src="/later.png" alt=""><span class="tag">front</span></button>`,
    "a side of a comparison": `<div class="compare-picture">${LETTER}</div>`,
    "a row of Review": `<span class="rv-row-picture">${ICON}</span>`,
    "a row of Review, with a letter": `<span class="rv-row-picture">${LETTER}</span>`,
    "the film of Review": `<button class="inbox-item">${LETTER}</button>`,
    "a finding": `<span class="finding-pic">${ICON}</span>`,
    "a finding, opened": `<div class="thumb empty"><span class="mono">no image file</span></div>`,
    "a tile whose model is being drawn": `<span class="pic">${LETTER}<img src="/later.png" alt=""></span>`,
    "the facts on a model": `<div class="asset-view"><div class="mv-stage"><ul class="mv-facts"><li><i>12 triangles</i></li></ul></div></div>`,
    "a version": `<span class="version-preview"><i>no preview</i></span>`,
    "a version whose model is being drawn": `<span class="version-preview"><i>no preview</i><img src="/later.png" alt=""></span>`,
  };
  const ON_A_PICTURE: Record<string, string> = {
    "the kind of an idea": `<span class="idea-face">PICTURE<span class="idea-kind">Asset</span></span>`,
    "the mark of a leading idea": `<span class="idea-face">PICTURE<span class="idea-lead">*</span></span>`,
    "the film's word for a picture": `<button class="inbox-item">PICTURE<span class="film-says">picture</span></button>`,
    "the button to the model": `<div class="rv-stage" style="width: 300px; height: 200px">PICTURE<button class="btn rv-model">Turn the 3D model</button></div>`,
    "the tick of an offered idea": `<div class="new-asset-ideas"><label style="position: relative; display: block; width: 90px">PICTURE<input type="checkbox" checked></label></div>`,
    "the tick of an asset": `<div class="gallery-tile" style="position: relative; width: 120px"><span class="pic">PICTURE</span><label class="asset-tick"><input type="checkbox" checked></label></div>`,
  };

  const drawAlone = async (markup: string) => {
    await browser.viewport(sized("laptop"));
    await browser.open(`${dashboard.base}/p/demo/activity`, "document.querySelector('#runs')");
    await browser.evaluate(
      `document.body.innerHTML = ${JSON.stringify(`<div id="alone" style="position: fixed; top: 40px; left: 40px; display: inline-block">${markup}</div>`)}`,
    );
  };

  for (const [box, markup] of Object.entries(NO_PICTURE))
    for (const scheme of ["dark", "light"])
      test(`what stands on a ground without a picture is readable: ${box}; ${scheme}`, async () => {
        await browser.send("Emulation.setEmulatedMedia", {
          features: [{ name: "prefers-color-scheme", value: scheme }],
        });
        await drawAlone(markup);
        const [ink, ground] = await browser.evaluate<[string, string]>(`(() => {
        const says = document.querySelector("#alone :is(.pic-blank, p > a, p, i, .ic, .mono, .tag)");
        const inkOf = says.querySelector("a") ?? says;
        let box = inkOf;
        while (getComputedStyle(box).backgroundColor === "rgba(0, 0, 0, 0)") box = box.parentElement;
        return [getComputedStyle(inkOf).color, getComputedStyle(box).backgroundColor];
      })()`);
        assert.ok(contrast(rgbOf(ink), rgbOf(ground)) >= 4.5, `${ink} on ${ground}`);
      });

  for (const [mark, markup] of Object.entries(ON_A_PICTURE))
    test(`nothing with a hue lies on a picture: ${mark}`, async () => {
      const grey = `<img alt="" src="data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64" fill="#808080"/></svg>')}">`;
      await drawAlone(markup.replace("PICTURE", grey));
      await browser.evaluate(SQUARE_CORNERS);
      await browser.evaluate("document.querySelector('#alone img').decode()");
      const { x, y } = await browser.evaluate<{ x: number; y: number }>(`(() => {
        const at = [...document.querySelectorAll("#alone *")].filter((e) => !e.children.length && e.tagName !== "IMG").at(-1).getBoundingClientRect();
        return { x: at.x + at.width / 2, y: at.y + at.height / 2 };
      })()`);
      await browser.send("Input.dispatchMouseEvent", { type: "mouseMoved", x, y });
      await sleep(HOVER_SETTLES_MS);
      const clip = await browser.evaluate<Shown["clip"]>(`(() => {
        const { x, y, width, height } = document.querySelector("#alone img").getBoundingClientRect();
        return { x: Math.ceil(x) + 2, y: Math.ceil(y) + 2, width: Math.floor(width) - 5, height: Math.floor(height) - 5 };
      })()`);
      const { pixels, channels } = await pixelsOf(clip);
      const hues = new Set<string>();
      for (let at = 0; at < pixels.length; at += channels) {
        const [r = 0, g = 0, b = 0] = pixels.subarray(at, at + 3);
        if (r !== g || g !== b) hues.add(`rgb(${r}, ${g}, ${b})`);
      }
      assert.deepEqual([...hues].slice(0, 3), []);
    });
});
