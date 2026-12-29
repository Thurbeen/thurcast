import Type, { type Static } from "typebox";
import { MapOf, Version } from "./common.ts";

const closed = { additionalProperties: false } as const;

export const FixedNumber = Type.Object(
  {
    version: Type.Integer({ minimum: 1, description: "the version of the asset the step belongs to" }),
    from: Type.Optional(
      Type.Integer({ minimum: 1, description: "the version it started from; absent when the step has none" }),
    ),
  },
  closed,
);

export const VersionNumbers = Type.Object(
  {
    schema: Version(1),
    assets: MapOf(MapOf(MapOf(FixedNumber, { description: "steps by stage" })), {
      description: "assets by the id in their manifest, each with its rounds by name",
    }),
  },
  {
    ...closed,
    title: "Version numbers",
    description:
      "_pipeline/version-numbers.json: the version of each step whose round holds no version, fixed by thurcast store pin-versions; a step it does not hold gets its version from its inputs and its time",
  },
);
export type VersionNumbers = Static<typeof VersionNumbers>;
