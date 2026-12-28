import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { addReference, editReference, readLibrary } from "../../core/src/references/library.ts";
import { loadManifest, readReviews } from "../../core/src/runner/plan.ts";
import { addBatch, batch, cli, makeWorld, stage, tempDir, type World } from "../../core/test/runner/support.ts";
import { PROFILE } from "../../core/test-klein/support.ts";
import { Browser, findChromium, markedPng, VIEWPORTS, type Viewport } from "./browser.ts";
import { startDashboard } from "./dashboard-server.ts";

const chromium = findChromium();
const viewportOf = (name: string) => VIEWPORTS.find((v) => v.name === name) as Viewport;
const SECRET = "secret-for-old-pages";
const ASSETS = ["anvil", "barrel", "crate", "kettle", "ladle", "lantern", "stool", "trough"];
const HEARS_NOTHING = "window.EventSource = class extends EventTarget { close() {} }; window.setInterval = () => 0;";
const SHOWN = "document.querySelector('.inbox-detail h2')?.textContent ?? ''";
const CARD = "document.querySelector('.toast.decided-since')";
const SAID = `(${CARD}?.textContent ?? '').replace(/\\s+/g, ' ').trim()`;
const buttonOn = (words: string) =>
  `[...${CARD}?.querySelectorAll('button') ?? []].find((each) => each.textContent.trim() === ${JSON.stringify(words)})`;

describe("a page that was opened before another decision", {
  skip: chromium ? false : "no Chromium found: set CHROME_BIN to run the browser checks",
}, () => {
  let world: World;
  let dashboard: { server: ChildProcess; base: string };
  let browser: Browser;

  const decided = (asset: string) =>
    readReviews(world.store)
      .filter((entry) => entry.asset === asset)
      .map(({ decision, comment }) => [decision, comment]);
  const isRecorded = async (asset: string, count: number) => {
    for (let tries = 0; tries < 100 && decided(asset).length < count; tries++)
      await new Promise((resolve) => setTimeout(resolve, 100));
    assert.equal(decided(asset).length, count, asset);
  };
  const elsewhere = async (asset: string, decision: string, comment = "") => {
    const answer = await fetch(`${dashboard.base}/p/demo/api/stage-reviews`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: dashboard.base },
      body: JSON.stringify({ asset, round: "r1", stage: "final", decision, comment }),
    });
    assert.equal(answer.status, 200);
  };
  const open = async (view: "one" | "grid", ready: string) => {
    const page = `${dashboard.base}/p/demo/review`;
    await browser.open(page, "document.querySelector('.rv-stage img, .rv-tile img')");
    await browser.evaluate(`localStorage.setItem("review-mode:demo", "${view}")`);
    await browser.open(page, ready);
  };
  const openOne = async () => {
    await open("one", "document.querySelector('.rv-stage img')?.complete");
    return browser.evaluate<string>(SHOWN);
  };
  const sendNow = () => browser.evaluate("window.dispatchEvent(new Event('pagehide'))");
  const press = async (words: string) => {
    await browser.until(buttonOn(words), words);
    await browser.evaluate(`${buttonOn(words)}.click()`);
  };
  const askForARedo = async (note: string) => {
    await browser.evaluate(
      `(() => { const note = document.querySelector('.step-actions textarea'); note.value = ${JSON.stringify(note)}; note.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-action=step-redo]').click(); })()`,
    );
    await browser.until("document.querySelector('dialog[open] .approve')", "the estimate");
    await browser.evaluate("document.querySelector('dialog[open] .approve').click()");
    await browser.until("document.querySelector('[data-held]')", "the redo to be held");
    await sendNow();
    await browser.until(CARD, "the other decision");
  };

  const drawTheVase = () => {
    const picture = join(tempDir("since-designs"), "design.png");
    writeFileSync(picture, markedPng(64, 64));
    const vase = { id: "vase", kind: "hero", brief: { prompt: "One vase", seed: 7 }, params: {} };
    const copies = { "design-1.png": picture, "design-2.png": picture };
    const preview = stage("preview", { gate: "owner", params: { files: [], copies } });
    assert.equal(addBatch(world, batch(world, "previews-vase", [vase], [preview])).code, 0);
    assert.equal(cli(world, "run").code, 0);
  };
  const conceptFromDesignOne = () => {
    const file = "preview/r1/design-1.png";
    const sha256 = loadManifest(world.store, "vase")?.rounds.r1?.stages.preview?.outputs[file] as string;
    const fromDesignOne = {
      id: "vase",
      kind: "hero",
      params: {},
      inputs: { concept: { "preview/design-1.png": { file, sha256 } } },
      approved: [{ stage: "preview", round: "r1" }],
    };
    const concept = stage("concept", { params: { files: ["seed-1.png"] } });
    assert.equal(addBatch(world, batch(world, "a1-vase", [fromDesignOne], [concept])).code, 0);
    assert.equal(cli(world, "run").code, 0);
  };

  before(async () => {
    world = makeWorld();
    const picture = join(tempDir("since-pictures"), "picture.png");
    writeFileSync(picture, markedPng(64, 64));
    const final = stage("final", { gate: "owner", params: { files: [], copies: { "final.png": picture } } });
    assert.equal(addBatch(world, batch(world, "props", ASSETS, [final])).code, 0);
    assert.equal(cli(world, "run").code, 0);
    const folder = tempDir("dashboard-old-page");
    writeFileSync(join(folder, "secret"), SECRET);
    const rules = join(folder, "project.json");
    writeFileSync(rules, JSON.stringify(PROFILE));
    const config = join(folder, "dashboard.json");
    const fleet = { command: ["fleet"], access: { secret_file: join(folder, "secret") } };
    writeFileSync(
      config,
      JSON.stringify({ projects: [{ id: "demo", name: "Demo", store: world.store, project_config: rules }], fleet }),
    );
    dashboard = await startDashboard(["--config", config], { env: world.env });
    browser = await Browser.launch(chromium as string);
    await browser.viewport(viewportOf("desktop"));
    await browser.send("Page.addScriptToEvaluateOnNewDocument", { source: HEARS_NOTHING });
  });
  after(async () => {
    await browser?.close();
    dashboard?.server.kill();
  });

  test("shows the other decision, keeps the note, and records the redo when it is asked for anyway", async () => {
    const asset = await openOne();
    await elsewhere(asset, "approved");
    await askForARedo("a wider base");
    const said = await browser.evaluate<string>(SAID);
    assert.match(said, new RegExp(`${asset} was approved by owner at \\d+:\\d+`));
    assert.match(said, /Your redo is not recorded.*“a wider base”/);
    assert.deepEqual(decided(asset), [["approved", ""]]);

    await press("Ask for a redo anyway");
    await isRecorded(asset, 2);
    assert.deepEqual(decided(asset)[1], ["redo", "a wider base"]);
    await browser.until(`!${CARD}`, "the card to go");
  });

  test("keeps the other decision when the person wants that, at the width of a phone too", async () => {
    await browser.viewport(viewportOf("phone-360"));
    const asset = await openOne();
    await elsewhere(asset, "approved");
    await askForARedo("a wider base");
    assert.equal(await browser.evaluate("document.documentElement.scrollWidth > innerWidth"), false);
    const fits = `[...${CARD}.querySelectorAll('button')].every((each) => { const box = each.getBoundingClientRect(); return box.left >= 0 && box.right <= innerWidth && box.height >= 24; })`;
    assert.equal(await browser.evaluate(fits), true);
    await press("Keep the approval");
    await browser.until(`!${CARD}`, "the card to go");
    assert.deepEqual(decided(asset), [["approved", ""]]);
    await browser.viewport(viewportOf("desktop"));
  });

  test("of a selection, records the others and asks about the one that was decided", async () => {
    await open("grid", "document.querySelectorAll('.rv-tile').length > 2");
    const [first = "", second = ""] = await browser.evaluate<string[]>(
      "[...document.querySelectorAll('.rv-tile')].slice(0, 2).map((tile) => { tile.click(); return tile.dataset.asset; })",
    );
    await elsewhere(second, "redo", "taller");
    await browser.key("a");
    await browser.until("document.querySelector('[data-held]')", "the approval to be held");
    await sendNow();
    await browser.until(CARD, "the other decision");
    assert.match(await browser.evaluate<string>(SAID), new RegExp(`${second} was sent back for a redo.*“taller”`));
    assert.deepEqual(decided(first), [["approved", ""]]);
    await press("Approve anyway");
    await isRecorded(second, 2);
    assert.deepEqual(decided(second).at(-1), ["approved", ""]);
  });

  test("a redo of a decided image asks when that image was decided again", async () => {
    await open("one", "document.querySelector('.rv-stage img')?.complete");
    const asset = ASSETS.find((each) => decided(each).length === 0) as string;
    await elsewhere(asset, "approved");
    const redo = `document.querySelector('.rv-row[data-asset="${asset}"] [data-action="decided-redo"]')`;
    await browser.open(`${dashboard.base}/p/demo/review?show=decided`, redo);
    await elsewhere(asset, "redo", "taller");
    await browser.evaluate(`${redo}.click()`);
    const note = `document.querySelector('.rv-row[data-asset="${asset}"] textarea')`;
    await browser.until(note, "the note");
    await browser.evaluate(
      `(() => { ${note}.value = 'thicker'; ${note}.dispatchEvent(new Event('input', { bubbles: true })); ${redo}.click(); })()`,
    );
    await browser.until("document.querySelector('dialog[open] .approve')", "the estimate");
    await browser.evaluate("document.querySelector('dialog[open] .approve').click()");
    await press("Ask for a redo anyway");
    await isRecorded(asset, 3);
    assert.deepEqual(decided(asset).at(-1), ["redo", "thicker"]);
  });

  test("a redo sent while the page closes, and refused, is told on the next visit with its note", async () => {
    const asset = await openOne();
    await elsewhere(asset, "approved");
    await browser.evaluate(
      `(() => { const real = window.fetch; window.fetch = (url, init) => { if (init?.method === 'POST' && String(url).includes('stage-reviews/bulk') && !String(url).includes('estimate')) { real(url, init); return new Promise(() => {}); } return real(url, init); }; })()`,
    );
    await browser.evaluate(
      `(() => { const note = document.querySelector('.step-actions textarea'); note.value = 'a wider base'; note.dispatchEvent(new Event('input', { bubbles: true })); document.querySelector('[data-action=step-redo]').click(); })()`,
    );
    await browser.until("document.querySelector('dialog[open] .approve')", "the estimate");
    await browser.evaluate("document.querySelector('dialog[open] .approve').click()");
    await browser.until("document.querySelector('[data-held]')", "the redo to be held");
    await sendNow();
    await browser.open(`${dashboard.base}/p/demo/review`, "document.querySelector('.toast.error')");
    const told = await browser.evaluate<string>("document.querySelector('.toast.error').textContent");
    assert.match(told, /1 image was not recorded.*“a wider base”/);
    assert.deepEqual(decided(asset), [["approved", ""]]);
  });

  test("an idea that was changed elsewhere is shown as it is now, and the next press counts", async () => {
    const { id } = await addReference(world.store, { title: "Storm lamp", note: "Wet brass", by: "owner" });
    await browser.open(`${dashboard.base}/p/demo/ideas?idea=${id}`, "document.querySelector('.idea-panel')");
    await browser.evaluate(`localStorage.setItem('thurcast-fleet-secret', ${JSON.stringify(SECRET)})`);
    await browser.open(`${dashboard.base}/p/demo/ideas?idea=${id}`, "document.querySelector('.idea-more')");
    await browser.evaluate("document.querySelector('.idea-more').click()");
    const state = (value: string) => `document.querySelector('[data-action="idea-state"][data-value="${value}"]')`;
    await browser.until(state("ready"), "the state");
    await editReference(world.store, id, { state: "ready" });
    await browser.evaluate(`${state("draft")}.click()`);
    await browser.until("document.querySelector('.idea-refusal')", "the refusal");
    assert.match(
      await browser.evaluate<string>("document.querySelector('.idea-refusal').textContent"),
      /the state of Storm lamp was changed since it was shown/,
    );
    assert.equal(readLibrary(world.store).find((idea) => idea.id === id)?.state, "ready");
    await browser.until(`${state("ready")}.getAttribute('aria-pressed') === 'true'`, "the present state");
    await browser.evaluate(`${state("draft")}.click()`);
    await browser.until(`${state("draft")}.getAttribute('aria-pressed') === 'true'`, "the draft");
    assert.equal(readLibrary(world.store).find((idea) => idea.id === id)?.state, "draft");
  });

  test("a pick from an old page names the first pick, warns that it started work, and keeps the focus on the page", async () => {
    drawTheVase();
    const pick = (design: number) =>
      `document.querySelector('.inbox-detail [data-asset="vase"] [data-action="step-pick"][data-design="${design}"]')`;
    await browser.open(`${dashboard.base}/p/demo/review?asset=vase`, "document.querySelector('.inbox-detail')");
    await browser.until(pick(2), "the designs");
    const picked = await fetch(`${dashboard.base}/p/demo/api/designs/pick`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: dashboard.base },
      body: JSON.stringify({ asset: "vase", round: "r1", design: 1 }),
    });
    assert.equal(picked.status, 200, await picked.text());
    conceptFromDesignOne();
    await browser.evaluate(`${pick(2)}.click()`);
    await browser.until("document.querySelector('dialog[open] .approve')", "the question");
    await browser.evaluate("document.querySelector('dialog[open] .approve').click()");
    await browser.until(CARD, "the first pick");
    assert.match(
      await browser.evaluate<string>(SAID),
      /vase was approved by owner.*picked design 1” in round r1.*Your pick of design 2 in round r1.*already started concept/,
    );
    await browser.evaluate(`${buttonOn("Keep the approval")}.focus()`);
    await press("Keep the approval");
    assert.equal(await browser.evaluate("document.activeElement.tagName"), "MAIN");
    assert.equal(decided("vase").length, 1);
  });
});
