import assert from "node:assert/strict";
import type { ChildProcess } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { readReviews } from "../../core/src/runner/plan.ts";
import { addBatch, batch, cli, makeWorld, stage, tempDir, type World } from "../../core/test/runner/support.ts";
import { startDashboard } from "./dashboard-server.ts";

type Last = { decision: string; by: string; at: string; comment: string } | null;
type Answer = { error?: string; code?: string; last?: Last; at?: string };
type Failed = Answer & { asset: string };
type Inbox = { groups: { items: { asset: string; after: string | null }[] }[] };

const ASSETS = ["lantern", "kettle", "anvil", "ladle", "barrel", "stool", "bench", "crate"];

describe("a decision names the one it follows", () => {
  let world: World;
  let dashboard: { server: ChildProcess; base: string };
  const unused = [...ASSETS];
  const nextAsset = () => unused.pop() as string;

  const send = async <Body = Answer>(path: string, body: object) => {
    const answer = await fetch(`${dashboard.base}/p/demo/api/${path}`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Origin: dashboard.base },
      body: JSON.stringify(body),
    });
    return { status: answer.status, body: (await answer.json()) as Body };
  };
  const shownFor = async (asset: string) => {
    const { groups } = (await (await fetch(`${dashboard.base}/p/demo/api/inbox`)).json()) as Inbox;
    const item = groups.flatMap(({ items }) => items).find((each) => each.asset === asset);
    assert.ok(item, `${asset} waits`);
    return { after: item.after };
  };
  const of = (asset: string) => ({ asset, round: "r1", stage: "concept" });
  const approve = (asset: string) => ({ ...of(asset), decision: "approved", comment: "" });
  const redo = (asset: string) => ({ ...of(asset), decision: "redo", comment: "wider" });
  const recorded = (asset: string) =>
    readReviews(world.store)
      .filter((entry) => entry.asset === asset)
      .map(({ decision }) => decision);

  before(async () => {
    world = makeWorld();
    assert.equal(addBatch(world, batch(world, "r1", ASSETS, [stage("concept", { gate: "owner" })])).code, 0);
    assert.equal(cli(world, "run").code, 0);
    const config = join(tempDir("dashboard-since"), "dashboard.json");
    writeFileSync(config, JSON.stringify({ projects: [{ id: "demo", name: "Demo", store: world.store }] }));
    dashboard = await startDashboard(["--config", config], { env: world.env });
  });
  after(() => dashboard?.server.kill());

  for (const [first, second] of [
    [approve, redo],
    [redo, approve],
  ] as const)
    test(`from two pages that show no decision, ${second("x").decision} after ${first("x").decision} is refused once and recorded when it is sent again`, async () => {
      const asset = nextAsset();
      const [onePage, otherPage] = [await shownFor(asset), await shownFor(asset)];
      assert.equal((await send("stage-reviews", { ...first(asset), ...onePage })).status, 200);

      const refused = await send("stage-reviews", { ...second(asset), ...otherPage });
      assert.equal(refused.status, 409);
      assert.equal(refused.body.code, "decided-since");
      const { decision, comment } = first(asset);
      const { at, ...last } = refused.body.last as NonNullable<Last>;
      assert.deepEqual(last, { decision, by: "owner", comment });
      assert.deepEqual(recorded(asset), [decision]);

      assert.equal((await send("stage-reviews", { ...second(asset), after: at })).status, 200);
      assert.deepEqual(recorded(asset), [decision, second(asset).decision]);
    });

  test("the same approval from two old pages is recorded once, and both are told so", async () => {
    const asset = nextAsset();
    const shown = await shownFor(asset);
    const answers = [
      await send("stage-reviews", { ...approve(asset), ...shown }),
      await send("stage-reviews", { ...approve(asset), ...shown }),
    ];
    assert.deepEqual(
      answers.map(({ status }) => status),
      [200, 200],
    );
    assert.equal(answers[0]?.body.at, answers[1]?.body.at);
    assert.deepEqual(recorded(asset), ["approved"]);
  });

  test("in a selection only the asset that was decided meanwhile is refused", async () => {
    const assets = [nextAsset(), nextAsset(), nextAsset()];
    const [, decided = ""] = assets;
    const shown = Object.fromEntries(
      await Promise.all(assets.map(async (asset) => [asset, (await shownFor(asset)).after])),
    );
    assert.equal((await send("stage-reviews", redo(decided))).status, 200);
    const { status, body } = await send<{ recorded: number; failed: Failed[] }>("stage-reviews/bulk", {
      groups: [{ round: "r1", stage: "concept", decision: "approved", assets, after: shown }],
      comment: "",
    });
    assert.equal(status, 200);
    assert.equal(body.recorded, 2);
    assert.deepEqual(
      body.failed.map(({ asset, code, last }) => [asset, code, last?.decision, last?.comment]),
      [[decided, "decided-since", "redo", "wider"]],
    );
    assert.deepEqual(recorded(decided), ["redo"]);
  });

  test("a decision without the one it follows is recorded as before", async () => {
    const asset = nextAsset();
    assert.equal((await send("stage-reviews", approve(asset))).status, 200);
    assert.equal((await send("stage-reviews", redo(asset))).status, 200);
    assert.deepEqual(recorded(asset), ["approved", "redo"]);
  });

  test("what a decision follows is a time or nothing", async () => {
    const asset = nextAsset();
    for (const wrong of [7, "yesterday"])
      assert.equal((await send("stage-reviews", { ...approve(asset), after: wrong })).status, 400);
    assert.deepEqual(recorded(asset), []);
  });
});
