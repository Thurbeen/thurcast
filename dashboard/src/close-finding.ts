import { closeFinding, isSameFinding, isSettled, type NamedFinding } from "../../core/src/closed-findings.ts";
import { wrongUsage } from "./input.ts";
import { byAPerson } from "./regenerate.ts";
import { findingList, Refused, serialised } from "./review.ts";

const isTextOrNone = (value: unknown) => value === undefined || typeof value === "string";

function findingIn(body: unknown): NamedFinding {
  const { id, asset, view, round, pass, what } = (body ?? {}) as Record<string, unknown>;
  const isNamed = typeof id === "string" && id !== "" && typeof asset === "string" && asset !== "";
  const isPass = pass === undefined || typeof pass === "number";
  if (!isNamed || !isPass || ![view, round, what].every(isTextOrNone))
    return wrongUsage("send the id and the asset of a finding, and its view, round, pass and what as they were shown");
  return { id, asset, view, round, pass, what } as NamedFinding;
}

export const closeFindingOnThePage = byAPerson("finding-close", (scope, _who, body) =>
  serialised(async () => {
    const asked = findingIn(body);
    const found = findingList(scope.config).filter(({ id, asset }) => id === asked.id && asset === asked.asset);
    if (!found.length) throw new Refused(409, `${asked.asset} has no finding ${asked.id}; nothing changed`);
    const shown = found.find((finding) => isSameFinding(finding, asked));
    if (!shown)
      throw new Refused(409, `finding ${asked.id} of ${asked.asset} changed since it was shown; nothing changed`);
    if (isSettled(shown))
      throw new Refused(409, `finding ${asked.id} of ${asked.asset} is already ${shown.status}; nothing changed`);
    return closeFinding(scope.config.store, asked);
  }),
);
