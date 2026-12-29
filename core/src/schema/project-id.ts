import Type, { type Static } from "typebox";
import { Version } from "./common.ts";

export const ProjectId = Type.Object(
  {
    schema: Version(1),
    id: Type.String({
      pattern: "^[0-9a-f]{32}$",
      description: "random, made once and never replaced; a moved or copied project keeps it",
    }),
  },
  {
    additionalProperties: false,
    title: "Project id",
    description:
      "_pipeline/project-id.json: the id that names this project outside its store; it is not the id in _pipeline/store.json, which names rented machines",
  },
);
export type ProjectId = Static<typeof ProjectId>;
