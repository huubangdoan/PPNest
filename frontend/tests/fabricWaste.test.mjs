import assert from "node:assert/strict";
import test from "node:test";
import { measurePlan } from "../src/data/cutPlan.ts";
import { analyzeWaste, suggestOffcut } from "../src/data/fabricWaste.ts";

function marker(vertices, spreads = [1]) {
  return { spreads, placements: [{ vertices, size: "S", set_id: 1 }] };
}

test("waste uses the fabric width and every spread, ranking by total area", () => {
  const plan = { markers: [
    marker([[0, 0], [1000, 0], [1000, 800], [0, 800]], [4, 6]),
    marker([[0, 0], [1000, 0], [1000, 200], [0, 200]]),
  ] };
  const waste = analyzeWaste(measurePlan(plan, 1200), 1200);
  assert.equal(waste.largest, 0);
  assert.equal(waste.markers[0].layers, 10);
  assert.equal(waste.markers[0].areaM2, 4);
  assert.equal(waste.markers[1].areaM2, 1);
  assert.ok(Math.abs(waste.areaM2 - 5) < 1e-10);
  assert.ok(Math.abs(waste.meters - 5 / 1.2) < 1e-10);
  assert.ok(Math.abs(waste.rate - 500 / 13.2) < 1e-10);
});

test("fully covered fabric produces zero waste and no suggestion", () => {
  const full = marker([[0, 0], [80, 0], [80, 40], [0, 40]]);
  const waste = analyzeWaste(measurePlan({ markers: [full] }, 40), 40);
  assert.equal(waste.areaM2, 0);
  assert.equal(waste.rate, 0);
  assert.equal(suggestOffcut(full, 80, 40).rectangle, null);
});

test("a gap between pieces is available on every layer", () => {
  const bottom = marker([[0, 0], [80, 0], [80, 10], [0, 10]], [12]);
  bottom.placements.push(...marker([[0, 30], [80, 30], [80, 40], [0, 40]]).placements);
  assert.deepEqual(suggestOffcut(bottom, 80, 40).rectangle, { x: 0, y: 10, length: 80, width: 20 });
});

test("sloped boundaries reserve full intersecting cells", () => {
  const triangle = marker([[0, 0], [80, 0], [0, 80]]);
  const { rectangle } = suggestOffcut(triangle, 80, 80);
  assert.ok(rectangle.x + rectangle.y >= 80);
  assert.equal(rectangle.width * rectangle.length, 1600);
});
