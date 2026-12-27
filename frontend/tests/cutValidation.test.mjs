import assert from "node:assert/strict";
import test from "node:test";
import { DEFAULT_SETTINGS, evaluatePlans, fabricWidthError, inspectPlan, measurePlan, toResultFile } from "../src/data/cutPlan.ts";
import { moveBy, polygonsOverlap, polygonsTooClose, turnAround } from "../src/data/cutGeometry.ts";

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

test("hard limits of 80 layers and 8000 mm cannot be bypassed", () => {
  const overLayers = structuredClone(valid);
  overLayers.markers[0].spreads = [81];
  overLayers.markers[0].counts = { S: 2 };
  const overLayersOrder = { ...data, order: { S: 162 } };
  assert.ok(kinds(overLayers, { maxLayers: null }, overLayersOrder).includes("layers"));
  assert.ok(kinds(overLayers, { maxLayers: 100 }, overLayersOrder).includes("layers"));

  const exactLayers = structuredClone(valid);
  exactLayers.markers[0].spreads = [80];
  assert.deepEqual(kinds(exactLayers, { maxLayers: null }, { ...data, order: { S: 160 } }), []);

  const longPiece = { ...first, vertices: moveBy(vertices, 7991, 0) };
  const overLength = plan(longPiece, second);
  assert.ok(kinds(overLength, { maxLength: null }).includes("length"));
  assert.ok(kinds(overLength, { maxLength: 10000 }).includes("length"));

  const exactLength = plan({ ...first, vertices: moveBy(vertices, 7990, 0) }, second);
  assert.deepEqual(kinds(exactLength, { maxLength: null }), []);
});

test("invalid plans cannot win even with higher apparent efficiency", () => {
  const overlapping = plan(first, { ...second, vertices });
  const longer = plan(first, { ...second, vertices: moveBy(second.vertices, 2, 0) });
  assert.equal(evaluatePlans([overlapping, longer], data, DEFAULT_SETTINGS).recommendedIndex, 1);
  assert.equal(evaluatePlans([overlapping], data, DEFAULT_SETTINGS).recommendedIndex, -1);
});

test("polygonsTooClose respects minGapMm and tolerance", () => {
  assert.equal(polygonsTooClose(vertices, vertices, 1), true);
  assert.equal(polygonsTooClose(vertices, moveBy(vertices, 0, 10), 1), true);
  assert.equal(polygonsTooClose(vertices, moveBy(vertices, 0, 10.98), 1), true);
  assert.equal(polygonsTooClose(vertices, moveBy(vertices, 0, 10.995), 1), false);
  assert.equal(polygonsTooClose(vertices, moveBy(vertices, 0, 12), 1), false);
  assert.equal(polygonsTooClose(vertices, moveBy(vertices, 0, 10), 0), false);
});

test("evaluatePlans caches by plans, data and settings", () => {
  const plans = [valid];
  const firstRun = evaluatePlans(plans, data, DEFAULT_SETTINGS);
  const secondRun = evaluatePlans(plans, data, { ...DEFAULT_SETTINGS });
  assert.equal(firstRun, secondRun);
  assert.equal(firstRun.issues[0].length, 0);
  const withGap = evaluatePlans(plans, data, { ...DEFAULT_SETTINGS, minGapMm: 1 });
  assert.notEqual(withGap, firstRun);
  assert.ok(withGap.issues[0].some(issue => issue.kind === "gap"));
});

test("fabric width can change but must fit the tallest ordered piece", () => {
  const order = { ...data, order: { S: 2, M: 0 }, pieces: [...data.pieces, { id: "A", size: "M", quantity: 1, vertices: [[0, 0], [10, 0], [10, 90], [0, 90]] }] };
  for (const W of [10, 14.5, 20, 3000]) assert.equal(fabricWidthError({ ...order, W }), null);
  for (const W of [0, -5, NaN]) assert.match(fabricWidthError({ ...order, W }), /lớn hơn 0/);
  assert.match(fabricWidthError({ ...order, W: 9.9 }), /ít nhất 10 mm/);
  assert.match(fabricWidthError({ ...order, W: 50, order: { S: 2, M: 1 } }), /ít nhất 90 mm/);
});

test("a plan is judged against the entered fabric width", () => {
  assert.deepEqual(kinds(valid, {}, { ...data, W: 25 }), []);
  assert.ok(kinds(valid, {}, { ...data, W: 15 }).includes("bounds"));
  assert.equal(measurePlan(valid, 20).efficiency, 100);
  assert.equal(measurePlan(valid, 40).efficiency, 50);
});
