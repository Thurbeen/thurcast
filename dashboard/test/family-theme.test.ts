import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, test } from "node:test";
import { changedTokens, familyCss, SOURCE, TAKEN } from "../scripts/family-theme.ts";
import { contrast, readWeb, themeColours } from "./theme-support.ts";

const THEME = join(import.meta.dirname, "..", "web", "theme");
const MIN_TEXT_CONTRAST = 4.5;

const website = (over: Partial<Record<string, string>> = {}) => {
  const values = TAKEN.map((name) => `--${name}: ${over[name] ?? "#101010"};`).join("\n");
  const light = TAKEN.map((name) => `--${name}: #fafafa;`).join("\n");
  return `:root { ${values} --glow-of-the-site: 0 0 5px red; }\n@media (prefers-color-scheme: light) { :root { ${light} } }`;
};

describe("the family's tokens, copied from the thurbox website", () => {
  test("each taken token holds its dark and its light value, and nothing else is taken", () => {
    const css = familyCss(website({ accent: "#ff5c54" }));
    assert.match(css, /--family-accent: light-dark\(#fafafa, #ff5c54\);/);
    assert.equal(css.match(/--family-/g)?.length, TAKEN.length);
    assert.doesNotMatch(css, /glow/);
  });

  test("a token the website no longer has stops the copy and is named", () => {
    assert.throws(() => familyCss(website().replaceAll("--accent:", "--renamed:")), /accent/);
  });

  test("a changed value is reported with what it was and what it is", () => {
    const before = familyCss(website());
    assert.deepEqual(changedTokens(before, before), []);
    assert.deepEqual(changedTokens(before, familyCss(website({ green: "#00ff00" }))), [
      "--family-green: light-dark(#fafafa, #101010) -> light-dark(#fafafa, #00ff00)",
    ]);
  });

  test("the source is one commit, and the copy keeps its licence", () => {
    assert.match(SOURCE.commit, /^[0-9a-f]{40}$/);
    assert.match(readFileSync(join(THEME, "family.css"), "utf8"), /MIT/);
  });
});

for (const scheme of ["dark", "light"] as const)
  describe(`the colours of the ${scheme} scheme`, () => {
    const colour = themeColours(scheme);
    const GROUNDS = ["--g0", "--g1", "--menu", "--g2"];
    const INKS = [
      "--text",
      "--heading",
      "--link",
      "--muted",
      "--faint",
      "--action",
      "--agent",
      "--gold",
      "--moss",
      "--blood",
      "--arcane",
    ];
    const STATES = ["queued", "running", "waiting-for-you", "blocked", "done", "failed"];

    for (const ground of GROUNDS)
      test(`text and state colours are readable on ${ground}`, () => {
        const inks = [...INKS, ...STATES.map((state) => `--state-${state}-line`)];
        const faint = inks
          .map((ink) => [ink, contrast(colour(ink), colour(ground))] as const)
          .filter(([, ratio]) => ratio < MIN_TEXT_CONTRAST);
        assert.deepEqual(faint, []);
      });

    test("plain and quiet text is readable on the tone of a selected entry", () => {
      for (const ink of ["--text", "--muted"])
        assert.ok(contrast(colour(ink), colour("--g3")) >= MIN_TEXT_CONTRAST, ink);
    });

    test("the page heads name the colour of the ground", () => {
      for (const page of ["index.html", "welcome.html", "message.html"]) {
        const named =
          new RegExp(`name="theme-color" content="#([0-9a-f]{6})" media="\\(prefers-color-scheme: ${scheme}\\)"`).exec(
            readWeb(page),
          )?.[1] ?? "";
        assert.equal(named, Buffer.from(colour("--g0")).toString("hex"), page);
      }
    });

    test("the ink on a filled control or chip is readable", () => {
      for (const [ink, fill] of [
        ["--action-ink", "--action"],
        ["--door-ink", "--door"],
        ["--pending-ink", "--pending"],
        ["--state-waiting-for-you-ink", "--state-waiting-for-you-fill"],
      ] as const)
        assert.ok(contrast(colour(ink), colour(fill)) >= MIN_TEXT_CONTRAST, `${ink} on ${fill}`);
    });
  });
