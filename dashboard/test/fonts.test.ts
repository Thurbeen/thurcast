import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

const dist = join(import.meta.dirname, "..", "dist");
const styles = readFileSync(join(dist, "app.css"), "utf8");
const weightOf = (files: string[]) => files.reduce((sum, file) => sum + statSync(join(dist, file)).size, 0);

const MOST_BYTES_OF_A_PAGE_IN_ENGLISH = 110_000;
const SMALLEST_TEXT_PX = 12;

const faces = [...styles.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => ({
  family: /font-family:\s*"?([^";]+)/.exec(body)?.[1],
  file: /url\("\/([^"]+)"\)/.exec(body)?.[1] as string,
  isForOtherLetters: /-(ext|cyrillic|greek)\.woff2/.test(body),
  hasRange: body.includes("unicode-range"),
}));

const ranges = [...styles.matchAll(/U\+([0-9a-f]+)(?:-([0-9a-f]+))?/gi)].map(([, from, to]) => [
  Number.parseInt(from, 16),
  Number.parseInt(to ?? from, 16),
]);
const isWithin = (letter: string, from: number, to: number) => {
  const code = letter.codePointAt(0) as number;
  return from <= code && code <= to;
};

describe("the lettering that is built", () => {
  test("the faces are the family's three, each from a file of the build", () => {
    assert.deepEqual([...new Set(faces.map((face) => face.family))].sort(), [
      "Inter",
      "JetBrains Mono",
      "Press Start 2P",
    ]);
    const built = readdirSync(dist).filter((file) => file.endsWith(".woff2"));
    assert.deepEqual(built.sort(), faces.map((face) => face.file).sort());
    for (const face of faces) assert.ok(face.hasRange, `${face.file} says which letters it holds`);
  });

  test("no rule names a face that is not in the build", () => {
    const rules = styles.replaceAll(/@font-face\s*\{[^}]*\}/g, "");
    const named = [...rules.matchAll(/(?:font|font-family|--[a-z]+):[^;{}]*?"([A-Z][A-Za-z0-9 ]+)"/g)].map(
      ([, face]) => face,
    );
    const ownOfTheSystem = new Set(["Segoe UI", "Iowan Old Style"]);
    const unknown = named.filter((face) => !ownOfTheSystem.has(face) && !faces.some(({ family }) => family === face));
    assert.deepEqual(unknown, []);
  });

  test("the letters of a Greek or a Cyrillic name are in a face of the build", () => {
    for (const letter of "Λάμπα Лампа")
      if (letter !== " ")
        assert.ok(
          ranges.some(([from, to]) => isWithin(letter, from, to)),
          letter,
        );
  });

  test("a page in English loads few bytes of fonts", () => {
    const loaded = weightOf(faces.filter((face) => !face.isForOtherLetters).map((face) => face.file));
    assert.ok(loaded <= MOST_BYTES_OF_A_PAGE_IN_ENGLISH, `${loaded} bytes`);
  });

  test("every symbol the interface draws is in a face of the build", () => {
    const web = join(import.meta.dirname, "..", "web");
    const sources = readdirSync(web, { recursive: true, encoding: "utf8" })
      .filter((file) => /\.(ts|html|css)$/.test(file))
      .map((file) => readFileSync(join(web, file), "utf8"));
    const drawn = new Set(sources.flatMap((source) => source.match(/[^\s -~]/g) ?? []));
    const missing = [...drawn].filter((letter) => !ranges.some(([from, to]) => isWithin(letter, from, to)));
    assert.deepEqual(missing, []);
  });

  test("no rule sets text under 12 px", () => {
    const small = [...styles.matchAll(/font(?:-size)?:\s*[^;{}]*?(\d+(?:\.\d+)?)px[^;{}]*/g)]
      .filter(([, size]) => Number(size) < SMALLEST_TEXT_PX)
      .map(([rule]) => rule);
    assert.deepEqual(small, []);
  });
});
