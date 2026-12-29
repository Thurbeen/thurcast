import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { chmodSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { readReviews } from "../../core/src/runner/plan.ts";
import {
  addBatch,
  batch,
  cli,
  fakeWorker,
  makeWorld,
  stage,
  tempDir,
  type World,
} from "../../core/test/runner/support.ts";
import { Browser, findChromium, markedPng, VIEWPORTS, type Viewport } from "./browser.ts";
import { startDashboard } from "./dashboard-server.ts";

const chromium = findChromium();
const TOASTS = "document.querySelector('.toasts').textContent";
const toastButton = (words: string) =>
  `[...document.querySelectorAll('.toast button')].find((each) => each.textContent.includes(${JSON.stringify(words)}))`;

describe("a seed kept on the page whose batch cannot be queued", {
  skip: chromium ? false : "no Chromium found: set CHROME_BIN to run the browser checks",
}, () => {
  let world: World;
  let dashboard: { server: ChildProcess; base: string };
  let browser: Browser;

  const queue = () => join(world.store, "_pipeline", "queue");
  const batchesOf = (asset: string) => readdirSync(queue()).filter((file) => file === `b-${asset}.json`).length;
  const recorded = (asset: string) => readReviews(world.store).filter((entry) => entry.asset === asset).length;

  const keepSeedTwoWhileTheQueueIsLocked = async (asset: string) => {
    const page = `${dashboard.base}/p/demo/review?asset=${asset}&batch=cutouts&stage=cutout`;
    await browser.open(page, "document.querySelector('[data-step-seed]')");
    chmodSync(queue(), 0o555);
    try {
      await browser.evaluate("document.querySelector('[data-step-seed][value=\"2\"]').click()");
      await browser.evaluate("document.querySelector('[data-action=step-approve]').click()");
      await browser.until("document.querySelector('[data-held]')", "the approval to be held");
      await browser.evaluate("window.dispatchEvent(new Event('pagehide'))");
      await browser.until(toastButton("Choose it again"), "the offer");
    } finally {
      chmodSync(queue(), 0o755);
    }
    assert.deepEqual([recorded(asset), batchesOf(asset)], [1, 0]);
  };

  before(async () => {
    world = makeWorld();
    const picture = join(tempDir("seeds"), "picture.png");
    writeFileSync(picture, markedPng(64, 64));
    const copies = { "seed-1.cutout.png": picture, "seed-2.cutout.png": picture };
    const cutout = stage("cutout", { gate: "owner", params: { files: [], copies } });
    assert.equal(addBatch(world, batch(world, "cutouts", ["jug", "lamp", "vase", "bowl"], [cutout])).code, 0);
    assert.equal(cli(world, "run").code, 0);
    const folder = tempDir("seeds-dashboard");
    const template = join(folder, "batch-b.json");
    const shape = stage("shape", { params: { files: ["shape.txt"] } });
    writeFileSync(
      template,
      JSON.stringify({
        version: 2,
        name: "b",
        project: "Tabletop",
        round: "r1",
        workers: { fake: fakeWorker(world) },
        stages: [shape],
      }),
    );
    const config = join(folder, "dashboard.json");
    const project = { id: "demo", name: "Demo", store: world.store, batch_b: template };
    writeFileSync(config, JSON.stringify({ projects: [project] }));
    dashboard = await startDashboard(["--config", config], { env: world.env });
    browser = await Browser.launch(chromium as string);
    await browser.viewport(VIEWPORTS.find((each) => each.name === "desktop") as Viewport);
  });

  after(async () => {
    await browser?.close();
    dashboard?.server.kill();
  });

  test("is said to be recorded, and choosing it again queues it once", async () => {
    const asset = "jug";
    await keepSeedTwoWhileTheQueueIsLocked(asset);
    const said = await browser.evaluate<string>(TOASTS);
    assert.match(said, new RegExp(`seed 2 of ${asset} is recorded, but its batch could not be queued`));
    assert.doesNotMatch(said, /not recorded/i);
    assert.ok(!said.includes(world.store), said);
    assert.match(said, /the queue cannot be written \(EACCES\)/);
    await browser.evaluate(`${toastButton("Choose it again")}.click()`);
    await browser.until(`${TOASTS}.includes("The batch of ${asset} has your choice now")`, "the answer");
    assert.equal(await browser.evaluate(`Boolean(${toastButton("Choose it again")})`), false);
    assert.deepEqual([recorded(asset), batchesOf(asset)], [1, 1]);
  });

  test("still says what is recorded when choosing it again does not reach the dashboard", async () => {
    const asset = "vase";
    await keepSeedTwoWhileTheQueueIsLocked(asset);
    await browser.evaluate(`{
      const real = window.fetch;
      window.failed = 0;
      window.fetch = (url, options) => {
        if (options?.method !== "POST") return real(url, options);
        window.failed += 1;
        return Promise.reject(new TypeError("offline"));
      };
      ${toastButton("Choose it again")}.click();
    }`);
    await browser.until(
      `window.failed > 0 && ${toastButton("Choose it again")}?.disabled === false`,
      "the offer to stay",
    );
    assert.match(await browser.evaluate<string>(TOASTS), new RegExp(`seed 2 of ${asset} is recorded`));
  });

  test("still says what is recorded when the dashboard fails while it is chosen again", async () => {
    const asset = "bowl";
    await keepSeedTwoWhileTheQueueIsLocked(asset);
    await browser.evaluate(`{
      const real = window.fetch;
      window.fetch = (url, options) =>
        options?.method === "POST" ? Promise.resolve(new Response("internal error", { status: 500 })) : real(url, options);
      ${toastButton("Choose it again")}.click();
    }`);
    await browser.until(`${TOASTS}.includes("the dashboard answered 500")`, "the reason");
    assert.match(await browser.evaluate<string>(TOASTS), new RegExp(`seed 2 of ${asset} is recorded`));
  });

  test("keeps the offer when choosing it again is refused, and never calls it unrecorded", async () => {
    const asset = "lamp";
    await keepSeedTwoWhileTheQueueIsLocked(asset);
    chmodSync(queue(), 0o555);
    try {
      await browser.evaluate(`${toastButton("Choose it again")}.click()`);
      await browser.until(`${toastButton("Choose it again")}?.disabled === false`, "the offer to stay");
    } finally {
      chmodSync(queue(), 0o755);
    }
    assert.doesNotMatch(await browser.evaluate<string>(TOASTS), /not recorded/i);
    assert.deepEqual([recorded(asset), batchesOf(asset)], [1, 0]);
    await browser.evaluate(`${toastButton("Choose it again")}.click()`);
    await browser.until(`!${toastButton("Choose it again")}`, "the offer to go");
    assert.deepEqual([recorded(asset), batchesOf(asset)], [1, 1]);
  });
});
