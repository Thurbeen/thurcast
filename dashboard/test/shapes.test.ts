import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";

const styles = readFileSync(join(import.meta.dirname, "..", "web", "app.css"), "utf8");
const lineOf = (index: number) => styles.slice(0, index).split("\n").length;
const found = (pattern: RegExp) => [...styles.matchAll(pattern)].map((m) => `${lineOf(m.index)}: ${m[0].trim()}`);

describe("colours and corners come from the theme files", () => {
  test("no rule of app.css writes a colour of its own", () => {
    assert.deepEqual(found(/#[0-9a-f]{3,8}\b(?=[^{}]*;)|\b(?:rgba?|hsla?|oklch)\((?!var\()[^)]*\)/gi), []);
  });

  test("the only corner that is not square is that of a round mark", () => {
    assert.deepEqual(found(/border(?:-[a-z]+)*-radius:(?!\s*(?:var\(--round\)|0);)[^;]*;/g), []);
  });

  test("the mark of a gate is square, so it is told from a step without its colour", () => {
    for (const gate of [".stage-row.station.is-gate .station-node::after", ".dot.kind-gate"]) {
      const rule = styles.slice(styles.indexOf(`\n${gate} {`));
      assert.match(rule.slice(0, rule.indexOf("}")), /border-radius: 0;/, gate);
    }
  });
});
