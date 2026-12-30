import assert from "node:assert/strict";
import test from "node:test";
import { chooseDispatchPlan } from "../src/index.js";

test("dispatches editorial pipeline.yml at minute :00-:09 UTC", () => {
  const plan = chooseDispatchPlan(Date.UTC(2026, 11, 30, 14, 0, 0), { pending_clustering: 20 });
  assert.equal(plan.kind, "editorial");
  assert.equal(plan.defaultFile, "pipeline.yml");
});

test("dispatches fast ingest.yml at minute :10-:59 when backlog is healthy", () => {
  const plan = chooseDispatchPlan(Date.UTC(2026, 11, 30, 14, 20, 0), { pending_clustering: 42 });
  assert.equal(plan.kind, "fast_ingest");
  assert.equal(plan.defaultFile, "ingest.yml");
  assert.equal(plan.inputs.skip_ingest, "false");
});

test("switches to backlog drain mode when pending_clustering > 600", () => {
  const plan = chooseDispatchPlan(Date.UTC(2026, 11, 30, 14, 30, 0), { pending_clustering: 1200 });
  assert.equal(plan.kind, "backlog_drain");
  assert.equal(plan.defaultFile, "ingest.yml");
  assert.equal(plan.inputs.skip_ingest, "true");
  assert.equal(plan.inputs.cluster_seconds, "600");
});
