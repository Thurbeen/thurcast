import Type, { type Static } from "typebox";
import { Timestamp } from "./common.ts";

export const StatedDecision = Type.Object({
  at: Timestamp,
  by: Type.String({ minLength: 1 }),
  decision: Type.String({ minLength: 1 }),
  named: Type.Array(Type.String()),
  words: Type.Optional(Type.String()),
  versions: Type.Optional(Type.Array(Type.Integer({ minimum: 1 }))),
});
export type StatedDecision = Static<typeof StatedDecision>;
