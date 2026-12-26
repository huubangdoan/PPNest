import assert from "node:assert/strict";
import test from "node:test";
import {
  DEFAULT_SETTINGS,
  describeRunSettings,
  evaluatePlans,
  inspectPlan,
  measurePlan,
  toResultFile,
  validatePlanLimits,
} from "../src/data/cutPlan.ts";
import { moveBy, polygonsOverlap, turnAround } from "../src/data/cutGeometry.ts";

const vertices = [[0, 0], [10, 0], [10, 10], [0, 10]];
const data = { W: 20, order: { S: 2 }, pieces: [{ id: "A", size: "S", quantity: 1, vertices }] };
const first = { set_id: 1, size: "S", piece_id: "A", angle: 0, vertices };
const second = { ...first, set_id: 2, vertices: moveBy(vertices, 0, 10) };
const turned = { ...second, angle: 180, vertices: turnAround(second.vertices) };
const plan = (...placements) => ({
  name: "test", markers: [{ marker_id: 1, counts: { S: 2 }, spreads: [1], placements }],
});
const valid = plan(first, second);
const kinds = (candidate, settings = {}, order = data) =>
  inspectPlan(candidate, order, { ...DEFAULT_SETTINGS, ...settings }).map(issue => issue.kind);

test("valid plan exports only contest fields", () => {
  assert.deepEqual(kinds(valid), []);
  const result = toResultFile(valid);
  assert.deepEqual(result.markers, [{ marker_id: 1, spreads: [1] }]);
  assert.deepEqual(result.placements[0], { marker_id: 1, set_id: 1, size: "S", piece_id: "A", vertices });
});

test("deleting a complete set changes actual production", () => {
  const missing = plan(first);
  assert.deepEqual(kinds(missing), ["sets", "order"]);
  assert.equal(measurePlan(missing, data.W).produced.S, 1);
  assert.ok(kinds(plan()).includes("structure"));
  assert.ok(kinds(plan(first, second, second)).includes("sets"));
  assert.ok(kinds(valid, {}, { ...data, pieces: [{ ...data.pieces[0], quantity: 2 }] }).includes("sets"));
});

test("touching and tolerance are distinguished from overlap", () => {
  assert.equal(polygonsOverlap(vertices, vertices), true);
  assert.equal(polygonsOverlap(vertices, [...vertices].reverse()), true);
  assert.equal(polygonsOverlap(vertices, turnAround(vertices)), true);
  assert.equal(polygonsOverlap(vertices, moveBy(vertices, 0, 10)), false);
  assert.equal(polygonsOverlap(vertices, moveBy(vertices, 0, 9.991)), false);
  assert.equal(polygonsOverlap(vertices, moveBy(vertices, 0, 9.989)), true);
  assert.equal(polygonsOverlap([[0, 0], [10, 0], [10, 10]], [[0, 0], [10, 10], [0, 10]]), false);
});

test("rigid shape, vertex order and fixed angles", () => {
  for (const shape of [vertices.slice(1), [...vertices].reverse(), [[0, 0], [9, 0], [10, 10], [0, 10]]]) {
    assert.ok(kinds(plan({ ...first, vertices: shape }, second)).includes("shape"));
  }
  const mixed = plan(first, turned);
  assert.deepEqual(kinds(mixed), []);
  assert.ok(kinds(mixed, { direction: "one-way" }).includes("direction"));
  assert.ok(kinds(mixed, { setDirections: { 2: 0 } }).includes("direction"));
  assert.ok(kinds(mixed, { direction: "free", rotations: { A: 0 } }).includes("direction"));
  const pair = plan(first, { ...turned, set_id: 1 });
  pair.markers[0].counts.S = 1;
  const pairedOrder = { ...data, order: { S: 1 }, pieces: [{ ...data.pieces[0], quantity: 2 }] };
  assert.deepEqual(kinds(pair, {}, pairedOrder), ["direction"]);
  assert.deepEqual(kinds(pair, { direction: "free" }, pairedOrder), []);
});

test("limits and marker mode", () => {
  assert.deepEqual(kinds(valid, { mode: "marker", ratio: { S: 2 } }), []);
  assert.ok(kinds(valid, { mode: "marker", ratio: { S: 1 } }).includes("order"));
  assert.ok(kinds(valid, { maxSets: 1 }).includes("count"));
  assert.ok(kinds(valid, { maxLength: 9 }).includes("length"));
  assert.ok(kinds(valid, { minGapMm: 1 }).includes("gap"));
  const candidate = structuredClone(valid);
  candidate.markers[0].spreads = [2];
  assert.ok(kinds(candidate, { maxLayers: 1 }).includes("layers"));
  candidate.markers[0].spreads = [1, 0];
  assert.ok(kinds(candidate).includes("structure"));
});

test("invalid plans cannot win even with higher apparent efficiency", () => {
  const overlapping = plan(first, { ...second, vertices });
  const longer = plan(first, { ...second, vertices: moveBy(second.vertices, 2, 0) });
  assert.equal(evaluatePlans([overlapping, longer], data, DEFAULT_SETTINGS).recommendedIndex, 1);
  assert.equal(evaluatePlans([overlapping], data, DEFAULT_SETTINGS).recommendedIndex, -1);
});

test("describeRunSettings omits fixed table length and layer limits, validatePlanLimits enforces caps", () => {
  assert.deepEqual(
    describeRunSettings({
      ...DEFAULT_SETTINGS,
      direction: "free",
      minGapMm: 1,
      maxLength: 8000,
      maxLayers: 80,
      maxSets: 4,
    }),
    ["Tự do (0° hoặc 180°)", "hở 1 mm", "≤ 4 bộ"]
  );
  assert.deepEqual(validatePlanLimits({ maxLength: null, maxLayers: null }), {});
  assert.deepEqual(validatePlanLimits({ maxLength: 8000, maxLayers: 80 }), {});
  assert.ok(validatePlanLimits({ maxLength: 8001, maxLayers: null }).maxLength);
  assert.ok(validatePlanLimits({ maxLength: 0, maxLayers: null }).maxLength);
  assert.ok(validatePlanLimits({ maxLength: -1, maxLayers: null }).maxLength);
  assert.ok(validatePlanLimits({ maxLength: null, maxLayers: 81 }).maxLayers);
  assert.ok(validatePlanLimits({ maxLength: null, maxLayers: 0 }).maxLayers);
  assert.ok(validatePlanLimits({ maxLength: null, maxLayers: -1 }).maxLayers);
});
