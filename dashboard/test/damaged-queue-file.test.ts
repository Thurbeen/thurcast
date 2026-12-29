import assert from "node:assert/strict";
import { rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { batch, stage } from "../../core/test/runner/support.ts";
import { answer, emptyProject, fileOf, type Side } from "./command-support.ts";
import { type RunningDashboard, startDashboard } from "./dashboard-server.ts";

const REPORTS = ["steps", "inbox", "summary"];
const DAMAGED = "_pipeline/queue/damaged.json";

describe("one damaged file in the queue", () => {
  let at: Side;
  let dashboard: RunningDashboard;

  const read = async (report: string) => {
    const response = await fetch(`${dashboard.base}/p/demo/api/${report}`);
    return { status: response.status, said: await response.text() };
  };

  before(async () => {
    at = emptyProject();
    const spec = batch(at.world, "props-1", ["bell"], [stage("concept", { gate: "owner" })]);
    answer(at, "batch", "add", fileOf("props-1.json", spec));
    dashboard = await startDashboard(["--config", at.config], { env: at.world.env });
  });

  after(() => dashboard?.server.kill());

  for (const [damage, content, reason] of [
    ["cut short", '{"version": 2,', /is not JSON/],
    [
      "without its batch",
      '{"version": 2, "state": "queued", "added_at": "2026-01-01T00:00:00.000Z"}',
      /batch is missing/,
    ],
  ] as const)
    test(`that is ${damage} is named with the reason in every report, and no folder of the computer`, async () => {
      const file = join(at.world.store, DAMAGED);
      writeFileSync(file, content);
      for (const report of REPORTS) {
        const { status, said } = await read(report);
        assert.equal(status, 500);
        const { error } = JSON.parse(said) as { error: string };
        assert.ok(error.startsWith(`${DAMAGED}: `), error);
        assert.match(error, reason);
        assert.ok(!said.includes(at.world.store), said);
      }
      rmSync(file);
      for (const report of REPORTS) assert.equal((await read(report)).status, 200);
    });
});
