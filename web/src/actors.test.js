import { expect, test } from "vitest";
import "./actors.js";
import { graphFor } from "./consoleGraph.js";
import { actorOf } from "./evidence/lanes";

test.each(["review", "aws", "bedrock"])("every actor on the %s tab has a name and a lane colour", (tab) => {
  const ids = graphFor(tab).nodes.map((n) => n.id);
  expect(ids.length).toBeGreaterThan(2);
  expect(ids.filter((id) => actorOf(id).lane === "neutral")).toEqual([]);
});
