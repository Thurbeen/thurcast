import {
  changingClosedFindings,
  closeFinding,
  isSameFinding,
  isSettled,
  type NamedFinding,
} from "../../core/src/closed-findings.ts";
import { wrongUsage } from "./input.ts";
import { byAPerson } from "./regenerate.ts";
import { findingList, Refused } from "./review.ts";

const isWritten = (value: unknown) => (typeof value === "string" && value !== "") || typeof value === "number";

function findingIn(body: unknown): NamedFinding {
  const { id, asset, view, round, pass, what } = (body ?? {}) as Record<string, unknown>;
  const others = [view, round, pass, what].filter((value) => value !== undefined && value !== null && value !== "");
  if (!isWritten(id) || typeof asset !== "string" || !asset || !others.every(isWritten))
    return wrongUsage("send the id and the asset of a finding, and its view, round, pass and what as they were shown");
  return { id, asset, view, round, pass, what } as NamedFinding;
}

export const closeFindingOnThePage = byAPerson("finding-close", (scope, _who, body) => {
  const asked = findingIn(body);
  const { store } = scope.config;
  return changingClosedFindings(store, () => {
    const found = findingList(scope.config).filter(({ id, asset }) => id === asked.id && asset === asked.asset);
    if (!found.length) throw new Refused(409, `${asked.asset} has no finding ${asked.id}; nothing changed`);
    const same = found.filter((finding) => isSameFinding(finding, asked));
    if (!same.length)
      throw new Refused(
        409,
        `finding ${asked.id} of ${asked.asset} changed since it was shown: read it again; nothing changed`,
      );
    if (same.every(isSettled))
      throw new Refused(409, `finding ${asked.id} of ${asked.asset} is already ${same[0]?.status}; nothing changed`);
    return closeFinding(store, asked);
  });
});
