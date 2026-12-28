import assert from "node:assert/strict";
import { beforeEach, describe, test } from "node:test";
import { cube, scratchFolder, writeGlb, writePng } from "../../core/test/mesh/shapes.ts";
import { batch, readManifestJson, stage } from "../../core/test/runner/support.ts";
import { answer, emptyProject, fileOf, lines, refusal, shownNow, type Side } from "./command-support.ts";

type Added = { round: string; still_asks?: string };
type Status = { waiting: { asset: string; round: string; stage: string }[] };

const outside = scratchFolder();
const ASSET = "lantern";
let files = 0;
let at: Side;

const picture = () => {
  files += 1;
  const shade = files;
  return writePng(outside, `picture-${shade}`, 48, 48, (x, y) => [x * 4, y * 4, shade * 9, 255]);
};

async function newModel(): Promise<string[]> {
  files += 1;
  const model = await writeGlb(outside, `model-${files}`, [cube()], { translation: [files, 0, 0] });
  return ["asset", "add-model", ASSET, model, "--still", picture()];
}

const asked = () =>
  answer<Status>(at, "status")
    .waiting.map(({ round, stage: step }) => `${round}/${step}`)
    .sort();

const sourceOf = (round: string) =>
  readManifestJson(at.world, ASSET).rounds[round]?.stages.game?.metrics?.made_from_picture;

describe("a model added again with a picture file of its own", () => {
  beforeEach(async () => {
    at = emptyProject();
    const params = { concept: { copies: { "concept.png": picture() } } };
    const spec = batch(
      at.world,
      "props-1",
      [{ id: ASSET, kind: "item", params }],
      [stage("concept", { gate: "owner" })],
    );
    answer(at, "batch", "add", fileOf("props-1.json", spec));
    answer(at, "batch", "run", "props-1");
    answer(at, ...(await newModel()));
    assert.deepEqual(asked(), ["model-1/game"]);
  });

  test("asks once with the picture that the caller names", async () => {
    const added = answer<Added>(at, ...(await newModel()), "--picture", picture(), "--made-from", "r1/concept");
    assert.deepEqual(asked(), [`${added.round}/game`]);
    assert.deepEqual(sourceOf(added.round), { round: "r1", stage: "concept" });
    assert.equal(added.still_asks, undefined);
    answer(at, "review", "approve", ASSET, added.round, "game", ...shownNow(at, ASSET, "game"));
    assert.deepEqual(asked(), []);
  });

  test("guesses nothing when the caller names none, and says which picture still asks", async () => {
    const added = answer<Added>(at, ...(await newModel()), "--picture", picture());
    assert.deepEqual(asked(), [`${added.round}/game`, "r1/concept"].sort());
    assert.equal(sourceOf(added.round), undefined);
    assert.equal(added.still_asks, "r1/concept");
    assert.match(
      lines(at, ...(await newModel()), "--picture", picture()),
      /r1\/concept still asks.*--made-from r1\/concept/,
    );
  });

  test("refuses a step that is no picture of the asset, and adds nothing", async () => {
    for (const named of ["r9/concept", "r1/views", "model-1/game", "concept", "constructor/concept"]) {
      const { error } = refusal(at, ...(await newModel()), "--picture", picture(), "--made-from", named);
      assert.match(error, /--made-from takes ROUND\/STAGE/);
    }
    const { error } = refusal(at, ...(await newModel()), "--made-from", "r1/concept");
    assert.match(error, /--made-from goes with --picture/);
    assert.deepEqual(asked(), ["model-1/game"]);
  });
});
