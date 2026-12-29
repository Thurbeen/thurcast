import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

const styles = readFileSync(join(import.meta.dirname, "..", "web", "app.css"), "utf8");
const lineOf = (index: number) => styles.slice(0, index).split("\n").length;
const found = (pattern: RegExp) => [...styles.matchAll(pattern)].map((m) => `${lineOf(m.index)}: ${m[0].trim()}`);

const bodyOf = (selector: string) => {
  const start = styles.indexOf(`\n${selector} {`);
  assert.notEqual(start, -1, `${selector} has a rule`);
  return styles.slice(start, styles.indexOf("}", start));
};

describe("colours and corners come from the theme files", () => {
  test("no rule of app.css writes a colour of its own", () => {
    assert.deepEqual(
      found(
        /#[0-9a-f]{3,8}\b(?=[^{}]*;)|\b(?:rgba?|hsla?|hwb|lab|lch|oklab|oklch|color)\((?!var\()[^)]*\)|: (?:white|black|red|green|blue|gr[ae]y)\b/gi,
      ),
      [],
    );
  });

  test("the only corner that is not square is that of a round mark", () => {
    assert.deepEqual(found(/border(?:-[a-z]+)*-radius:(?!\s*(?:var\(--round\)|0);)[^;]*;/g), []);
  });

  test("the controls ask for square corners, since a browser may round its own", () => {
    assert.match(bodyOf(":where(button, input, select, textarea),\n::-webkit-color-swatch"), /border-radius: 0;/);
  });

  test("the mark of a gate is square and that of a step is round, so shape tells them apart", () => {
    for (const [gate, step] of [
      [".stage-row.station.is-gate .station-node::after", ".station-node::after"],
      [".dot.kind-gate", ".dot"],
    ] as const) {
      assert.match(bodyOf(gate), /border-radius: 0;/, gate);
      assert.match(bodyOf(step), /border-radius: var\(--round\);/, step);
    }
  });
});
