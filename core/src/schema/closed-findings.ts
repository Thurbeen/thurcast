import Type, { type Static } from "typebox";
import { Timestamp, Version } from "./common.ts";

const closed = { additionalProperties: false } as const;
const AsWritten = Type.Union([Type.String(), Type.Number()]);

export const ClosedFinding = Type.Object(
  {
    id: AsWritten,
    asset: Type.String({ minLength: 1 }),
    view: Type.Optional(AsWritten),
    round: Type.Optional(AsWritten),
    pass: Type.Optional(AsWritten),
    what: Type.Optional(AsWritten),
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
      "_pipeline/closed-findings.json: the findings of the QA agent that a person closed on the page, each named by its fields as the QA agent wrote them; the file of the QA agent is never written, and a finding that it raises again or words otherwise is open again",
  },
);
export type ClosedFindings = Static<typeof ClosedFindings>;
