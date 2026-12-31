import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { scratchFolder, writePng } from "../../core/test/mesh/shapes.ts";
import { addBatch, batch, cli, makeWorld, stage, tempDir, type World } from "../../core/test/runner/support.ts";
import { Browser, findChromium, VIEWPORTS } from "./browser.ts";
import { startDashboard } from "./dashboard-server.ts";

const RERUN = "props-1.lantern.concept.rerun-1";

const queued = (world: World, name: string) => {
  try {
    return JSON.parse(readFileSync(join(world.store, "_pipeline", "queue", `${name}.json`), "utf8")) as {
      batch: { assets: { params: Record<string, Record<string, unknown>> }[] };
    };
  } catch {
    return undefined;
  }
};

async function eventually(condition: () => boolean, what: string) {
  for (let i = 0; i < 100; i++) {
    if (condition()) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  assert.fail(`timed out waiting for ${what}`);
}

describe("rerun from here in the browser", {
  skip: findChromium() ? false : "no Chromium found: set CHROME_BIN to run the browser checks",
}, () => {
  let world: World;
  let base: string;
  let server: ChildProcess;
  let browser: Browser;

  const snapshot = async (name: string) => {
    const folder = process.env.RERUN_SCREENSHOTS;
    if (!folder) return;
    const { data } = (await browser.send("Page.captureScreenshot", { format: "png" })) as { data: string };
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${name}.png`), Buffer.from(data, "base64"));
  };

  before(async () => {
    world = makeWorld();
    const front = writePng(scratchFolder(), "front", 96, 96, (x, y) => [x * 2, y * 2, 160, 255]);
    const lantern = { id: "lantern", kind: "prop", params: { concept: { seed: 7, copies: { "front.png": front } } } };
    const stages = [stage("concept"), stage("shape", { needs: ["concept"] })];
    assert.equal(addBatch(world, batch(world, "props-1", [lantern], stages)).code, 0);
    assert.equal(cli(world, "run").code, 0);
    const config = join(tempDir("dashboard-rerun"), "dashboard.json");
    writeFileSync(config, JSON.stringify({ projects: [{ id: "demo", store: world.store }] }));
    ({ server, base } = await startDashboard(["--config", config]));
    browser = await Browser.launch(findChromium() as string);
    await browser.viewport(VIEWPORTS[0]);
  });

  after(async () => {
    await browser?.close();
    server?.kill();
  });

  test("the provenance panel of an output offers a rerun, and its dialog shows the estimate", async () => {
    await browser.open(`${base}/p/demo/runs`, "document.querySelector('[data-run-asset]')");
    await browser.openRunAsset("lantern");
    await browser.evaluate(`document.querySelector('[data-run="lantern|props-1"] .run-head').click()`);
    await browser.until(`document.querySelector('[data-run="lantern|props-1"] [data-lightbox]')`, "the output thumb");
    await browser.evaluate(`document.querySelector('[data-run="lantern|props-1"] [data-lightbox]').click()`);
    const button = `#lightbox .provenance [data-action="rerun"]`;
    await browser.until(`document.querySelector('${button}')`, "the rerun button in the provenance panel");
    await browser.evaluate(`document.querySelector('#lightbox .provenance').open = true`);
    assert.match(
      await browser.evaluate<string>(`document.querySelector('#lightbox .provenance dl').textContent`),
      /Runprops-1/,
    );
    await snapshot("panel-rerun");
    await browser.evaluate(`document.querySelector('${button}').click()`);
    await browser.until(`document.querySelector('dialog[open] [data-estimate]')`, "the estimate in the dialog");
    assert.equal(
      await browser.evaluate<string>(`document.querySelector('dialog[open] h3').textContent`),
      "Rerun concept of lantern from round r1?",
    );
    await browser.evaluate(`document.querySelector('dialog[open]').close()`);
    assert.equal(queued(world, RERUN), undefined, "nothing is queued without the confirm");
  });

  test("a press in the viewer is kept when the provenance of its picture arrives before the release", async () => {
    await browser.open(`${base}/p/demo/runs`, "document.querySelector('[data-run-asset]')");
    await browser.openRunAsset("lantern");
    await browser.evaluate(`document.querySelector('[data-run="lantern|props-1"] .run-head').click()`);
    await browser.until(`document.querySelector('[data-run="lantern|props-1"] [data-lightbox]')`, "the output thumb");
    await browser.evaluate(`(() => {
      const send = window.fetch;
      const released = new Promise((release) => { window.letProvenanceThrough = release; });
      window.fetch = async (...asked) => {
        const answer = await send(...asked);
        if (String(asked[0]?.url ?? asked[0]).includes("/api/provenance")) await released;
        return answer;
      };
      document.querySelector('[data-run="lantern|props-1"] [data-lightbox]').click();
    })()`);
    const close = "#lightbox [data-action=close-lightbox]";
    const point = await browser.evaluate<{ x: number; y: number }>(
      `(() => { const r = document.querySelector("${close}").getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`,
    );
    const mouse = (type: string) =>
      browser.send("Input.dispatchMouseEvent", { type, ...point, button: "left", clickCount: 1 });
    const provenance = "document.querySelector('#lightbox .provenance dl')";
    assert.equal(await browser.evaluate(`${provenance} === null`), true, "the provenance is held back");
    await mouse("mousePressed");
    await browser.evaluate("window.letProvenanceThrough(); new Promise((done) => setTimeout(done, 500))");
    await mouse("mouseReleased");
    await browser.until("document.querySelector('#lightbox').hidden", "the viewer to close on the first press");
  });

  test("a live update leaves the open details of a picture as they are: focus, selected text and the picture", async () => {
    await browser.open(`${base}/p/demo/runs`, "document.querySelector('[data-run-asset]')");
    await browser.openRunAsset("lantern");
    await browser.evaluate(`document.querySelector('[data-run="lantern|props-1"] .run-head').click()`);
    await browser.until(`document.querySelector('[data-run="lantern|props-1"] [data-lightbox]')`, "the output thumb");
    await browser.evaluate(`document.querySelector('[data-run="lantern|props-1"] [data-lightbox]').click()`);
    await browser.until("document.querySelector('#lightbox .provenance dl')", "the provenance");
    const kept = await browser.evaluate<unknown[]>(`(async () => {
      const summary = document.querySelector("#lightbox .provenance summary");
      const picture = document.querySelector("#lightbox img");
      summary.focus();
      summary.click();
      getSelection().selectAllChildren(document.querySelector("#lightbox .provenance dl"));
      window.dispatchEvent(new Event("focus"));
      await new Promise((done) => setTimeout(done, 100));
      return [document.activeElement === summary, getSelection().toString().length > 0, picture.isConnected];
    })()`);
    assert.deepEqual(kept, [true, true, true]);
  });

  test("rerun from here on a stage row asks with the estimate and the params, and queues the edited seed", async () => {
    await browser.key("Escape");
    await browser.open(`${base}/p/demo/runs`, "document.querySelector('[data-run-asset]')");
    await browser.openRunAsset("lantern");
    if (!(await browser.evaluate<boolean>(`Boolean(document.querySelector('[data-run="lantern|props-1"] .steps'))`)))
      await browser.evaluate(`document.querySelector('[data-run="lantern|props-1"] .run-head').click()`);
    const button = `[data-run="lantern|props-1"] [data-action="rerun"][data-stage="concept"]`;
    await browser.until(`document.querySelector('${button}')`, "the rerun button of the concept row");
    await browser.evaluate(`document.querySelector('${button}').click()`);
    await browser.until(`document.querySelector('dialog[open] [data-estimate]')`, "the estimate in the dialog");
    const seed = `dialog[open] input[name="param:seed"]`;
    assert.equal(await browser.evaluate<string>(`document.querySelector('${seed}').value`), "7");
    await browser.evaluate(`document.querySelector('${seed}').value = "8"`);
    await snapshot("dialog-rerun");
    await browser.confirm("the rerun");
    await eventually(() => queued(world, RERUN) !== undefined, "the rerun to be queued");
    const params = queued(world, RERUN)?.batch.assets[0]?.params.concept;
    assert.equal(params?.seed, 8);
    assert.deepEqual(Object.keys(params ?? {}).sort(), ["copies", "seed"]);
  });
});
