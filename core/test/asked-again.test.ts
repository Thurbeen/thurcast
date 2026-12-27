import assert from "node:assert/strict";
import { test } from "node:test";
import { askedAgainByARelease } from "../src/asked-again.ts";

const BATCHES = ["a", "b", "c"];
const KINDS = ["stop", "release", "killed", "failed", "queued again"] as const;
type Happened = { kind: (typeof KINDS)[number]; batch: string };
type Event = Parameters<typeof askedAgainByARelease>[0][number];

const LONGEST = 5;
const JOB = "the shared job";
const HAPPENINGS: Happened[] = KINDS.flatMap((kind) => BATCHES.map((batch) => ({ kind, batch })));
const showsTheJob = new Map(BATCHES.map((batch) => [batch, new Set([JOB])]));
const timeOf = (place: number) => `2026-01-01T00:00:${String(place).padStart(2, "0")}Z`;
const isATry = ({ kind }: Happened) => kind === "killed" || kind === "failed";

function* ordersOf(length: number, before: Happened[] = []): Generator<Happened[]> {
  yield before;
  if (before.length < length) for (const next of HAPPENINGS) yield* ordersOf(length, [...before, next]);
}

function eventsOf(order: Happened[]): Event[] {
  return order.flatMap(({ kind, batch }, place): Event[] => {
    const at = timeOf(place + 1);
    const stage = (state: string) => ({
      type: `thurcast.stage.${state}`,
      subject: "lamp/sculpt",
      data: { batch, job_key: JOB },
      at,
    });
    if (kind === "stop") return [stage("stopped")];
    if (kind === "release") return [{ type: "thurcast.batch.released", subject: batch, data: { batch }, at }];
    if (kind === "killed") return [stage("running")];
    return kind === "failed" ? [stage("running"), stage("failed")] : [];
  });
}

const freesTheJob = (order: Happened[], place: number) => {
  const before = order.slice(0, place).filter(({ kind }) => kind !== "queued again");
  return order[place]?.kind === "release" && before.at(-1)?.kind === "stop";
};

function isAskedByTheWords(batch: string, order: Happened[]): boolean | "not recorded" {
  const releases = order.map((_, place) => place).filter((place) => freesTheJob(order, place));
  if (!releases.length) return "not recorded";
  return releases.some((place) => {
    const since = order.slice(place + 1);
    return (
      order[place]?.batch === batch &&
      !since.some((each) => isATry(each) || each.kind === "stop") &&
      !since.some((each) => each.kind === "queued again" && each.batch === batch)
    );
  });
}

const queuedAt = (batch: string, order: Happened[]) =>
  timeOf(1 + order.findLastIndex((each) => each.kind === "queued again" && each.batch === batch));

function isAsked(batch: string, order: Happened[], events = eventsOf(order)): boolean | "not recorded" {
  return askedAgainByARelease(events, showsTheJob)(batch, JOB, queuedAt(batch, order));
}

test("who asked for a shared job again is what the words of the rule say, in every order of events", () => {
  let orders = 0;
  for (const order of ordersOf(LONGEST)) {
    orders += 1;
    const events = eventsOf(order);
    for (const batch of BATCHES)
      if (isAsked(batch, order, events) !== isAskedByTheWords(batch, order))
        assert.fail(`${batch}: ${JSON.stringify(order)}`);
  }
  assert.equal(orders, 1 + 15 + 15 ** 2 + 15 ** 3 + 15 ** 4 + 15 ** 5);
});

test("a release of one batch never makes another one ask", () => {
  for (const order of ordersOf(LONGEST - 1))
    for (const released of BATCHES) {
      const after = [...order, { kind: "release" as const, batch: released }];
      for (const other of BATCHES.filter((batch) => batch !== released))
        if (isAsked(other, after) === true && isAsked(other, order) !== true)
          assert.fail(`${other}: ${JSON.stringify(after)}`);
    }
});

test("a journal that does not show who released the job says so for every batch", () => {
  for (const order of ordersOf(LONGEST - 1)) {
    const events = eventsOf(order);
    for (const lost of ["thurcast.batch.released", "thurcast.stage.stopped"])
      for (const batch of BATCHES)
        if (
          isAsked(
            batch,
            order,
            events.filter(({ type }) => type !== lost),
          ) !== "not recorded"
        )
          assert.fail(`${batch} without ${lost}: ${JSON.stringify(order)}`);
  }
});

test("a release of a batch that does not show the job asks for nothing", () => {
  const events = eventsOf([
    { kind: "stop", batch: "a" },
    { kind: "release", batch: "elsewhere" },
    { kind: "release", batch: "b" },
  ]);
  const asked = askedAgainByARelease(events, showsTheJob);
  assert.deepEqual(
    BATCHES.map((batch) => asked(batch, JOB, "")),
    [false, true, false],
  );
});
