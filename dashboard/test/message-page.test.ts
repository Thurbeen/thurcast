import assert from "node:assert/strict";
import { writeFileSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { makeWorld, tempDir } from "../../core/test/runner/support.ts";
import { Browser, findChromium, VIEWPORTS } from "./browser.ts";
import { type RunningDashboard, startDashboard } from "./dashboard-server.ts";
import { rgbOf, themeColours } from "./theme-support.ts";

const chromium = findChromium();
const AS_A_PERSON = "text/html,application/xhtml+xml,*/*;q=0.8";

type Answer = { status: number; type: string; body: string };

function ask(port: number, path: string, headers: Record<string, string>): Promise<Answer> {
  return new Promise((resolve, reject) => {
    request({ host: "127.0.0.1", port, path, headers }, (res) => {
      let body = "";
      res.setEncoding("utf8");
      res.on("data", (chunk) => (body += chunk));
      res.on("end", () => resolve({ status: res.statusCode ?? 0, type: res.headers["content-type"] ?? "", body }));
    })
      .on("error", reject)
      .end();
  });
}

describe("a page that is not there", () => {
  let withProject: RunningDashboard;
  let empty: RunningDashboard;

  before(async () => {
    const folder = tempDir("message");
    const config = join(folder, "dashboard.json");
    writeFileSync(config, JSON.stringify({ projects: [{ id: "demo", name: "Demo", store: makeWorld().store }] }));
    withProject = await startDashboard(["--config", config]);
    empty = await startDashboard(["--config", join(folder, "none.json")]);
  });

  after(() => {
    withProject?.server.kill();
    empty?.server.kill();
  });

  const cases = [
    {
      name: "an unknown address",
      at: () => withProject,
      path: "/nowhere",
      status: 404,
      says: "Nothing here",
      link: "/",
    },
    {
      name: "an unknown project",
      at: () => withProject,
      path: "/p/gone/ideas",
      status: 404,
      says: "No such project",
      link: "/",
    },
    {
      name: "a dashboard with no project",
      at: () => empty,
      path: "/nowhere",
      status: 404,
      says: "No project yet",
      link: "/welcome",
    },
    {
      name: "a request that fails",
      at: () => withProject,
      path: "/img/%E0",
      status: 500,
      says: "Something broke",
      link: "/",
    },
  ];

  for (const { name, at, path, status, says, link } of cases) {
    test(`${name}: a person gets a page that says so`, async () => {
      const answer = await ask(at().port, path, { accept: AS_A_PERSON });
      assert.equal(answer.status, status);
      assert.equal(answer.type, "text/html; charset=utf-8");
      assert.match(answer.body, new RegExp(says));
      assert.doesNotMatch(answer.body, /\{\{/);
      assert.equal(/<a [^>]*href="([^"]+)"/.exec(answer.body)?.[1], link);
    });

    test(`${name}: a program gets one line of text`, async () => {
      const answer = await ask(at().port, path, { accept: "*/*" });
      assert.equal(answer.status, status);
      assert.equal(answer.type, "text/plain");
      assert.doesNotMatch(answer.body, /[<\n]/);
    });
  }

  test("a host name it does not know gets one line of text, which needs nothing else from here", async () => {
    const answer = await ask(withProject.port, "/", { accept: AS_A_PERSON, host: "elsewhere.test" });
    assert.equal(answer.status, 421);
    assert.equal(answer.type, "text/plain");
    assert.match(answer.body, /--allowed-host/);
  });

  test("in a browser it wears the page's colours, fits a phone and leads back", {
    skip: chromium ? false : "no Chromium found: set CHROME_BIN to run the browser checks",
  }, async () => {
    const browser = await Browser.launch(chromium as string);
    try {
      for (const viewport of VIEWPORTS) {
        await browser.viewport(viewport);
        for (const scheme of ["dark", "light"] as const) {
          await browser.send("Emulation.setEmulatedMedia", {
            features: [{ name: "prefers-color-scheme", value: scheme }],
          });
          await browser.open(`${withProject.base}/nowhere`, "document.querySelector('main a')");
          const seen = await browser.evaluate<{ ground: string; wide: boolean; target: number; filled: boolean }>(
            "({ ground: getComputedStyle(document.body).backgroundColor, wide: document.documentElement.scrollWidth > innerWidth, target: document.querySelector('main a').getBoundingClientRect().height, filled: document.body.getBoundingClientRect().height >= innerHeight })",
          );
          assert.deepEqual(rgbOf(seen.ground), themeColours(scheme)("--family-bg-primary"), scheme);
          assert.ok(seen.filled, `${viewport.name}: the ground fills the window`);
          assert.equal(seen.wide, false, `${viewport.name}: it fits the width`);
          assert.ok(seen.target >= 44, `${viewport.name}: the link is ${seen.target} px high`);
        }
      }
      await browser.send("Emulation.setEmulatedMedia", {
        features: [{ name: "prefers-color-scheme", value: "dark" }],
      });
      await browser.evaluate("document.cookie = 'scheme=light; path=/'");
      await browser.open(`${withProject.base}/nowhere`, "document.querySelector('.welcome-logo')?.currentSrc");
      await browser.until(
        "document.querySelector('.welcome-logo').currentSrc.endsWith('/mark-light.svg')",
        "the logo for the chosen ground",
      );
      await browser.evaluate("document.querySelector('main a').click()");
      await browser.until("location.pathname.startsWith('/p/demo/')", "the first project");
    } finally {
      await browser.close();
    }
  });
});
