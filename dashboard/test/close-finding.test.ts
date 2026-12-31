import assert from "node:assert/strict";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, beforeEach, describe, test } from "node:test";
import { addBatch, batch, cli, makeWorld, stage, tempDir } from "../../core/test/runner/support.ts";
import { Browser, findChromium, VIEWPORTS, type Viewport } from "./browser.ts";
import { type RunningDashboard, startDashboard } from "./dashboard-server.ts";

const SECRET = "secret-for-finding-tests";
const HANDLE = {
  id: "lamp-handle",
  asset: "lamp",
  view: "front",
  round: "r1",
  severity: "major",
  status: "requested",
  pass: 1,
  what: "the handle is missing",
};
const RIM = { ...HANDLE, id: "stool-rim", asset: "stool", what: "the rim is bent" };

type Shown = { id: string; open: boolean; status: string; closed_by?: string; closed_at?: string };

function projectWithFindings() {
  const world = makeWorld();
  addBatch(world, batch(world, "props-1", ["lamp"], [stage("concept", { params: { files: ["concept.png"] } })]));
  assert.equal(cli(world, "run").code, 0);
  const row = { id: "lamp", kind: "prop", status: "covered", round: "r1", present: ["front"] };
  writeFileSync(join(world.store, "_pipeline", "coverage.json"), JSON.stringify({ rows: [row] }));
  const root = tempDir("close-finding");
  const findings = join(root, "findings.json");
  const reviewed = join(root, "index-1.json");
  const secret = join(root, "secret");
  writeFileSync(reviewed, JSON.stringify([{ asset: "lamp", view: "front", round: "r1" }]));
  writeFileSync(secret, SECRET);
  const config = join(root, "dashboard.json");
  writeFileSync(
    config,
    JSON.stringify({
      fleet: { command: ["fleet"], access: { secret_file: secret } },
      projects: [
        {
          id: "demo",
          name: "Demo",
          store: world.store,
          progress: { coverage: "_pipeline/coverage.json" },
          qa: { findings, reviewed },
        },
      ],
    }),
  );
  return { world, findings, config, closings: join(world.store, "_pipeline", "closed-findings.json") };
}

describe("closing a QA finding", () => {
  let at: ReturnType<typeof projectWithFindings>;
  let dashboard: RunningDashboard;

  const raise = (...findings: object[]) => writeFileSync(at.findings, JSON.stringify(findings));
  const read = async <Answer>(path: string) =>
    (await (await fetch(`${dashboard.base}/p/demo/api/${path}`)).json()) as Answer;
  const shown = async (id: string) =>
    (await read<{ items: Shown[] }>("findings")).items.find((finding) => finding.id === id) as Shown;
  const close = async (
    body: object,
    headers: Record<string, string> = { Origin: dashboard.base },
    base = dashboard.base,
  ) => {
    const answer = await fetch(`${base}/p/demo/api/findings/close`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Thurcast-Fleet": "1",
        "X-Thurcast-Secret": SECRET,
        ...headers,
      },
      body: JSON.stringify(body),
    });
    return { status: answer.status, error: String(((await answer.json()) as { error?: string }).error) };
  };

  before(async () => {
    at = projectWithFindings();
    raise(HANDLE, RIM);
    dashboard = await startDashboard(["--config", at.config], { env: at.world.env });
  });
  after(() => dashboard?.server.kill());
  beforeEach(() => {
    raise(HANDLE, RIM);
    if (existsSync(at.closings)) writeFileSync(at.closings, JSON.stringify({ schema: 1, closed: [] }));
  });

  test("an agent is refused, with or without a Fleet Task's name, and nothing is recorded", async () => {
    const outside = await close(HANDLE, {});
    assert.equal(outside.status, 403);
    assert.match(outside.error, /^only a person /);
    const inATask = await close(HANDLE, { Origin: dashboard.base, "X-Thurcast-Task": "lamp-task" });
    assert.equal(inATask.status, 403);
    assert.match(inATask.error, /refused for Fleet Task lamp-task/);
    assert.equal((await shown(HANDLE.id)).open, true);
  });

  test("the record says that a person closed it and when, and the QA agent's file is left as it was", async () => {
    const written = readFileSync(at.findings, "utf8");
    const before = await read<{ openFindings: unknown[]; toReview: unknown[] }>("review");
    assert.deepEqual([before.openFindings.length, before.toReview.length], [1, 0]);

    const started = Date.now();
    assert.equal((await close(HANDLE)).status, 200);
    const { closed } = JSON.parse(readFileSync(at.closings, "utf8"));
    assert.equal(closed.length, 1);
    const { closed_by, closed_at, ...finding } = closed[0];
    const { id, asset, view, round, pass, what } = HANDLE;
    assert.deepEqual(finding, { id, asset, view, round, pass, what });
    assert.equal(closed_by, "owner");
    assert.ok(Date.parse(closed_at) >= started);

    const { open, status, ...said } = await shown(HANDLE.id);
    assert.deepEqual([open, status, said.closed_by, said.closed_at], [false, "closed", "owner", closed_at]);
    assert.equal((await shown(RIM.id)).open, true);
    const after = await read<{ openFindings: unknown[]; toReview: unknown[] }>("review");
    assert.deepEqual([after.openFindings.length, after.toReview.length], [0, 1]);
    assert.equal(readFileSync(at.findings, "utf8"), written);
  });

  test("a finding that QA raises again is open again", async () => {
    assert.equal((await close(HANDLE)).status, 200);
    raise({ ...HANDLE, pass: 2 });
    assert.equal((await shown(HANDLE.id)).open, true);
    assert.equal((await close({ ...HANDLE, pass: 2 })).status, 200);
    assert.equal((await shown(HANDLE.id)).open, false);
  });

  test("a finding that changed since it was shown, is closed already or is not there is refused", async () => {
    raise({ ...HANDLE, what: "the handle is missing and the base is cracked" });
    const changed = await close(HANDLE);
    assert.equal(changed.status, 409);
    assert.match(changed.error, /lamp-handle.*changed.*nothing changed/);
    raise({ ...HANDLE, status: "accepted" });
    assert.match((await close(HANDLE)).error, /already/);
    assert.equal((await close({ ...HANDLE, id: "no-such-finding" })).status, 409);
    assert.equal((await close({ asset: "lamp" })).status, 400);
  });

  test("only the store's own record says that a person closed a finding", async () => {
    const claimed = { closed_by: "owner", closed_at: "2026-01-02T03:04:05Z" };
    raise({ ...HANDLE, ...claimed }, { ...RIM, ...claimed, status: "closed" });
    for (const id of [HANDLE.id, RIM.id]) {
      const { closed_by, closed_at } = await shown(id);
      assert.deepEqual([closed_by, closed_at], [undefined, undefined]);
    }
    assert.equal((await shown(HANDLE.id)).open, true);
  });

  test("the record still says who closed a finding after QA closes it in its own file", async () => {
    assert.equal((await close(HANDLE)).status, 200);
    raise({ ...HANDLE, status: "closed" });
    assert.equal((await shown(HANDLE.id)).closed_by, "owner");
  });

  test("a finding is closed whether QA leaves a field out, writes null, or writes a number as text", async () => {
    raise({ ...HANDLE, view: null, pass: null }, { ...RIM, round: 3, pass: "2" });
    assert.equal((await close({ ...HANDLE, view: null, pass: undefined })).status, 200);
    assert.equal((await close({ ...RIM, round: 3, pass: "2" })).status, 200);
    assert.deepEqual([(await shown(HANDLE.id)).open, (await shown(RIM.id)).open], [false, false]);
  });

  test("two dashboards that close at the same moment both keep their record", async () => {
    const other = await startDashboard(["--config", at.config], { env: at.world.env });
    try {
      for (let pass = 1; pass <= 15; pass += 1) {
        raise({ ...HANDLE, pass }, { ...RIM, pass });
        const answers = await Promise.all([
          close({ ...HANDLE, pass }),
          close({ ...RIM, pass }, { Origin: other.base }, other.base),
        ]);
        assert.deepEqual(
          answers.map(({ status }) => status),
          [200, 200],
        );
        assert.deepEqual([(await shown(HANDLE.id)).open, (await shown(RIM.id)).open], [false, false], `pass ${pass}`);
      }
    } finally {
      other.server.kill();
    }
  });

  const chromium = findChromium();
  describe("in a browser", { skip: chromium ? false : "no Chromium found" }, () => {
    let browser: Browser;
    const CARD = "document.querySelector('#finding-lamp-handle')";
    const button = (words: string) =>
      `[...${CARD}?.querySelectorAll('button') ?? []].find((e) => e.textContent.trim() === ${JSON.stringify(words)})`;
    const press = async (words: string) => {
      await browser.until(button(words), words);
      await browser.evaluate(`${button(words)}.click()`);
    };

    before(async () => {
      browser = await Browser.launch(chromium as string);
      await browser.open(`${dashboard.base}/p/demo/activity?tab=qa`, "document.querySelector('#finding-search')");
      await browser.evaluate(`localStorage.setItem('thurcast-fleet-secret', ${JSON.stringify(SECRET)})`);
    });
    after(() => browser?.close());

    const openCards = async () => {
      await browser.open(`${dashboard.base}/p/demo/activity?tab=qa`, CARD);
      await browser.evaluate("document.querySelectorAll('.finding-row').forEach((row) => { row.open = true; })");
    };

    test("asks about the finding of the pressed card when two assets share its id", async () => {
      raise(HANDLE, { ...RIM, id: HANDLE.id });
      await openCards();
      const card = (asset: string) =>
        `[...document.querySelectorAll('.finding-row')].find((e) => e.querySelector('summary b').textContent === '${asset}')`;
      for (const asset of ["lamp", "stool"]) {
        await browser.evaluate(`${card(asset)}.querySelector('[data-close-finding="ask"]').click()`);
        const questions = "[...document.querySelectorAll('#close-finding-question')].map((e) => e.textContent)";
        assert.deepEqual(await browser.evaluate(questions), [`Close this finding on ${asset}?`]);
      }
    });

    test("shows the new words, and lets the person close them, when QA rewrote the finding meanwhile", async () => {
      await openCards();
      await press("Close this finding…");
      raise({ ...HANDLE, what: "the handle is loose" }, RIM);
      await press("Close it");
      await browser.until(`${CARD}?.textContent.includes('the handle is loose')`, "the new words");
      await press("Close this finding…");
      await press("Close it");
      await browser.until(`!${CARD}`, "the finding gone from the open ones");
    });

    test("gives the focus back to the same finding when another one was added before it", async () => {
      await openCards();
      await press("Close this finding…");
      raise({ ...HANDLE, id: "stool-leg", asset: "stool", what: "a leg is short" }, HANDLE, RIM);
      await browser.until("document.querySelector('#finding-stool-leg')", "the new finding");
      await press("Cancel");
      assert.equal(
        await browser.evaluate("document.activeElement?.closest('.finding-row')?.id"),
        "finding-lamp-handle",
      );
    });

    test("the page of the asset asks for the review right after", async () => {
      const said = "document.querySelector('.asset-view')?.textContent ?? ''";
      await browser.open(`${dashboard.base}/p/demo/assets?asset=lamp`, `(${said}).includes('Not through QA')`);
      const go = (path: string) =>
        browser.evaluate(
          `(() => { const a = document.createElement('a'); a.href = '/p/demo/${path}'; a.dataset.nav = ''; document.body.append(a); a.click(); a.remove(); })()`,
        );
      await go("activity?tab=qa");
      await browser.until(CARD, "the finding");
      await browser.evaluate(`${CARD}.open = true`);
      await press("Close this finding…");
      await press("Close it");
      await browser.until(`!${CARD}`, "the finding gone from the open ones");
      await browser.evaluate(
        `globalThis.wasStale = false; new MutationObserver(() => { globalThis.wasStale ||= (${said}).includes('Not through QA'); }).observe(document.body, { childList: true, subtree: true })`,
      );
      await go("assets?asset=lamp");
      await browser.until(
        `(${said}).includes('lamp') && !(${said}).includes('Not through QA')`,
        "the asset through QA",
      );
      assert.equal(await browser.evaluate("globalThis.wasStale"), false);
    });

    test("keeps the keyboard's place in the list after a finding is closed", async () => {
      await openCards();
      await press("Close this finding…");
      await browser.evaluate(
        "globalThis.blanked = false; new MutationObserver(() => { globalThis.blanked ||= !document.querySelector('.finding-row'); }).observe(document.body, { childList: true, subtree: true })",
      );
      await press("Close it");
      await browser.until("document.activeElement?.closest('.finding-row')?.id === 'finding-stool-rim'", "the focus");
      await new Promise((r) => setTimeout(r, 6000));
      assert.equal(await browser.evaluate("globalThis.blanked"), false);
      assert.equal(await browser.evaluate("document.activeElement?.closest('.finding-row')?.id"), "finding-stool-rim");
    });

    for (const name of ["laptop", "phone-390"])
      test(`a person closes a finding after a question, and reads who closed it, at ${name}`, async () => {
        await browser.viewport(VIEWPORTS.find((v) => v.name === name) as Viewport);
        await browser.open(`${dashboard.base}/p/demo/activity?tab=qa`, CARD);
        await browser.evaluate(`${CARD}.open = true`);
        await press("Close this finding…");
        await browser.until("document.activeElement?.id === 'close-finding-question'", "the question");
        await press("Cancel");
        await browser.until(button("Close this finding…"), "the button again");
        assert.equal((await shown(HANDLE.id)).open, true);

        await press("Close this finding…");
        await press("Close it");
        await browser.until(`!${CARD}`, "the finding gone from the open ones");
        assert.equal((await shown(HANDLE.id)).open, false);
        const lead = "document.querySelector('main .head-counts')?.textContent.trim()";
        assert.equal(await browser.evaluate(lead), "1 finding is open.");

        await browser.open(`${dashboard.base}/p/demo/activity?tab=qa&status=closed`, CARD);
        const card = await browser.evaluate<string>(`${CARD}.textContent`);
        assert.match(card, /closed by you on \d+ \w+/);
        assert.equal(await browser.evaluate(`Boolean(${button("Close this finding…")})`), false);
        assert.equal(await browser.evaluate("document.documentElement.scrollWidth > innerWidth"), false);
      });
  });
});
