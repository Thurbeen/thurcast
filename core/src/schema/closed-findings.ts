import Type, { type Static } from "typebox";
import { Timestamp, Version } from "./common.ts";

const closed = { additionalProperties: false } as const;
const Words = Type.String({ minLength: 1 });

export const ClosedFinding = Type.Object(
  {
    id: Words,
    asset: Words,
    view: Type.Optional(Type.String()),
    round: Type.Optional(Type.String()),
    pass: Type.Optional(Type.Number({ description: "the QA pass that raised it: a later pass raises it again" })),
    what: Type.Optional(Type.String({ description: "what the finding said when it was closed" })),
    closed_by: Type.Literal("owner", { description: "the person: only the page closes a finding, never an agent" }),
    closed_at: Timestamp,
  },
  closed,
);
export type ClosedFinding = Static<typeof ClosedFinding>;

export const ClosedFindings = Type.Object(
  { schema: Version(1), closed: Type.Array(ClosedFinding) },
  {
    ...closed,
    title: "Closed findings",
    description:
      "_pipeline/closed-findings.json: the findings of the QA agent that a person closed on the page; the file of the QA agent is never written, and a finding that it raises again or words otherwise is open again",
  },
);
export type ClosedFindings = Static<typeof ClosedFindings>;
