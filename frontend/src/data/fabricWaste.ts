import type { PlanFigures } from "./cutPlan";
import type { Marker } from "../types/cutting";

export function analyzeWaste(figures: PlanFigures, widthMm: number) {
  const markers = figures.markers.map(({ area, lengthMm, layers }) => {
    const fabric = lengthMm * widthMm;
    const unused = Math.max(0, fabric - area);
    const areaM2 = unused * layers / 1_000_000;
    return {
      layers,
      areaM2,
      meters: areaM2 * 1000 / widthMm,
      rate: fabric > 0 ? unused * 100 / fabric : 0,
    };
  });
  const largest = markers.reduce((best, row, i) =>
    row.areaM2 > markers[best].areaM2 ? i : best, 0);
  const meters = Math.max(0, figures.wasteMeters);
  return {
    markers,
    largest,
    meters,
    areaM2: meters * widthMm / 1000,
    rate: figures.fabricMeters > 0 ? meters * 100 / figures.fabricMeters : 0,
  };
}

interface Offcut {
  x: number;
  y: number;
  length: number;
  width: number;
}

function occupiedCells(marker: Marker, rows: number, cols: number, step: number) {
  const occupied = new Uint8Array(rows * cols);
  const left = new Float64Array(rows);
  const right = new Float64Array(rows);
  for (const { vertices } of marker.placements) {
    left.fill(Infinity);
    right.fill(-Infinity);
    vertices.forEach((point, i) => {
      const next = vertices[(i + 1) % vertices.length];
      const [a, b] = point[1] < next[1] ? [point, next] : [next, point];
      if (a[1] === b[1]) return;
      const slope = (b[0] - a[0]) / (b[1] - a[1]);
      const start = Math.max(0, Math.floor(a[1] / step));
      const end = Math.min(rows, Math.ceil(b[1] / step));
      for (let r = start; r < end; r++) {
        const x1 = a[0] + slope * (Math.max(a[1], r * step) - a[1]);
        const x2 = a[0] + slope * (Math.min(b[1], (r + 1) * step) - a[1]);
        left[r] = Math.min(left[r], x1, x2);
        right[r] = Math.max(right[r], x1, x2);
      }
    });
    for (let r = 0; r < rows; r++) {
      const first = Math.max(0, Math.floor(left[r] / step));
      const end = Math.min(cols, Math.ceil(right[r] / step));
      if (first < end) occupied.fill(1, r * cols + first, r * cols + end);
    }
  }
  return occupied;
}

export function suggestOffcut(marker: Marker, lengthMm: number, widthMm: number) {
  const step = Math.max(1, Math.ceil(lengthMm / 2000), Math.ceil(widthMm / 500));
  const rows = Math.floor(widthMm / step);
  const cols = Math.floor(lengthMm / step);
  const occupied = occupiedCells(marker, rows, cols, step);
  const heights = new Uint32Array(cols + 1);
  const stack: number[] = [];
  let rectangle: Offcut | null = null;
  let bestArea = 0;
  for (let r = 0; r < rows; r++) {
    stack.length = 0;
    for (let c = 0; c <= cols; c++) {
      heights[c] = c === cols || occupied[r * cols + c] ? 0 : heights[c] + 1;
      while (stack.length && heights[stack[stack.length - 1]] > heights[c]) {
        const height = heights[stack.pop()!];
        const start = stack.length ? stack[stack.length - 1] + 1 : 0;
        const area = height * (c - start);
        if (area <= bestArea) continue;
        bestArea = area;
        rectangle = {
          x: start * step,
          y: (r + 1 - height) * step,
          length: (c - start) * step,
          width: height * step,
        };
      }
      stack.push(c);
    }
  }
  return { rectangle, step };
}
