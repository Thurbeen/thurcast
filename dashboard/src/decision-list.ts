import { saidAs } from "../../core/src/decided-by.ts";
import { dayAndTime } from "../../core/src/decided-since.ts";
import { fullIdeaId, shortIdeaIds } from "../../core/src/references/idea-ids.ts";
import { readLibrary } from "../../core/src/references/library.ts";
import type { Command } from "./cli.ts";
import { storeOf } from "./scope.ts";
import { onOneLine } from "./asset-line-text.ts";
import { type DamagedLine, statedPath, statedRecord } from "./stated.ts";

type Named = { id: string; idea?: string };
type ShownDecision = { at: string; by: string; decision: string; named: Named[]; versions?: number[]; said?: string };
export type StatedList = { of: string | null; decisions: ShownDecision[]; damaged: DamagedLine[]; file: string };

function statedList(store: string, of: string | undefined): StatedList {
  const { decisions, damaged } = statedRecord(store);
  const ideas = readLibrary(store);
  const shortIds = shortIdeaIds(ideas);
  const titles = new Map(ideas.map(({ id, title }) => [id, `${title} (${shortIds.get(id)})`]));
  const isAsNamed = decisions.some(({ named }) => of !== undefined && named.includes(of));
  const wanted = of === undefined || isAsNamed ? of : fullIdeaId(ideas, of);
  return {
    of: of ?? null,
    decisions: decisions
      .filter(({ named }) => wanted === undefined || named.includes(wanted))
      .reverse()
      .sort((one, other) => Date.parse(other.at) - Date.parse(one.at))
      .map(({ words, ...stated }) => {
        const said = saidAs({ by: stated.by, ...(words ? { words } : {}) });
        return {
          ...stated,
          named: stated.named.map((id) => ({ id, ...(titles.has(id) ? { idea: titles.get(id) as string } : {}) })),
          ...(said ? { said } : {}),
        };
      }),
    damaged,
    file: statedPath(store),
  };
}

const ELSEWHERE =
  "It holds what a person said in a chat about ideas, the direction, versions, attached results and undone approvals: run list has the reviews and picks, and asset versions a version or a link that was decided without words";

const versionsText = ({ versions = [] }: ShownDecision) => versions.map((version) => `, Version ${version}`).join("");

function decisionLine(shown: ShownDecision): string {
  const { at, by, decision, named, said } = shown;
  const what = `${named.map(({ id, idea }) => idea ?? id).join(", ")}${versionsText(shown)}`;
  return onOneLine([dayAndTime(at), decision, what, by, ...(said ? [said] : [])].join("  "));
}

function nothingToShow({ of, damaged }: StatedList): string[] {
  if (damaged.some(({ line }) => line === null)) return [];
  return [
    `this record has no decision${damaged.length ? " that can be read" : ""}${of === null ? "" : ` on ${of}`}. ${ELSEWHERE}`,
  ];
}

export const DECISION_LIST: Record<string, Command> = {
  "decision list": {
    usage: "decision list [ASSET|IDEA]",
    help: "the decisions a person stated in a chat, newest first, with their words, or those on one asset or idea; it only reads. The reviews and picks of a step are in run list, and what was said with asset go-on is in _pipeline/go-on.json",
    run: ({ args: [of], scope }) => statedList(storeOf(scope()), of),
    line: (list: StatedList) => {
      const { decisions, damaged, file } = list;
      return [
        ...(decisions.length ? decisions.map(decisionLine) : nothingToShow(list)),
        ...damaged.map(({ line, why }) =>
          line === null
            ? `${file} cannot be read: ${why}`
            : `line ${line} of ${file} is damaged and was left out: ${why}`,
        ),
      ].join("\n");
    },
  },
};
