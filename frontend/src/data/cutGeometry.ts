import type { Vertex } from "../types/cutting";

export const TOLERANCE_MM = 0.01;

type Edge = [Vertex, Vertex];

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export interface PreparedPolygon {
  vertices: Vertex[];
  bounds: Bounds;
  x1: Float64Array;
  y1: Float64Array;
  x2: Float64Array;
  y2: Float64Array;
  minX: Float64Array;
  minY: Float64Array;
  maxX: Float64Array;
  maxY: Float64Array;
  dx: Float64Array;
  dy: Float64Array;
  lenSq: Float64Array;
}

const TOLERANCE_SQ = TOLERANCE_MM * TOLERANCE_MM;
const sharedCuts: number[] = [];

export function boundsOf(vertices: Vertex[]): Bounds {
  const bounds = {
    minX: Infinity,
    minY: Infinity,
    maxX: -Infinity,
    maxY: -Infinity,
  };
  for (const [x, y] of vertices) {
    bounds.minX = Math.min(bounds.minX, x);
    bounds.minY = Math.min(bounds.minY, y);
    bounds.maxX = Math.max(bounds.maxX, x);
    bounds.maxY = Math.max(bounds.maxY, y);
  }
  return bounds;
}

export function preparePolygon(vertices: Vertex[]): PreparedPolygon {
  const count = vertices.length;
  const x1 = new Float64Array(count);
  const y1 = new Float64Array(count);
  const x2 = new Float64Array(count);
  const y2 = new Float64Array(count);
  const minX = new Float64Array(count);
  const minY = new Float64Array(count);
  const maxX = new Float64Array(count);
  const maxY = new Float64Array(count);
  const dx = new Float64Array(count);
  const dy = new Float64Array(count);
  const lenSq = new Float64Array(count);
  let polyMinX = Infinity;
  let polyMinY = Infinity;
  let polyMaxX = -Infinity;
  let polyMaxY = -Infinity;

  for (let i = 0; i < count; i++) {
    const start = vertices[i];
    const end = vertices[(i + 1) % count];
    const sx = start[0];
    const sy = start[1];
    const ex = end[0];
    const ey = end[1];
    x1[i] = sx;
    y1[i] = sy;
    x2[i] = ex;
    y2[i] = ey;
    const eMinX = sx < ex ? sx : ex;
    const eMaxX = sx > ex ? sx : ex;
    const eMinY = sy < ey ? sy : ey;
    const eMaxY = sy > ey ? sy : ey;
    minX[i] = eMinX;
    minY[i] = eMinY;
    maxX[i] = eMaxX;
    maxY[i] = eMaxY;
    const edgeDx = ex - sx;
    const edgeDy = ey - sy;
    dx[i] = edgeDx;
    dy[i] = edgeDy;
    lenSq[i] = edgeDx * edgeDx + edgeDy * edgeDy;
    if (sx < polyMinX) polyMinX = sx;
    if (sx > polyMaxX) polyMaxX = sx;
    if (sy < polyMinY) polyMinY = sy;
    if (sy > polyMaxY) polyMaxY = sy;
  }

  return {
    vertices,
    bounds: {
      minX: polyMinX,
      minY: polyMinY,
      maxX: polyMaxX,
      maxY: polyMaxY,
    },
    x1,
    y1,
    x2,
    y2,
    minX,
    minY,
    maxX,
    maxY,
    dx,
    dy,
    lenSq,
  };
}

function edgesOf(vertices: Vertex[]): Edge[] {
  return vertices.map((start, index) => [
    start,
    vertices[(index + 1) % vertices.length],
  ]);
}

export function areaOf(vertices: Vertex[]): number {
  const doubled = edgesOf(vertices).reduce(
    (sum, [[x1, y1], [x2, y2]]) => sum + x1 * y2 - x2 * y1,
    0
  );
  return Math.abs(doubled) / 2;
}

export function moveBy(vertices: Vertex[], dx: number, dy: number): Vertex[] {
  return vertices.map(([x, y]) => [x + dx, y + dy]);
}

export function turnAround(vertices: Vertex[]): Vertex[] {
  const { minX, minY, maxX, maxY } = boundsOf(vertices);
  return vertices.map(([x, y]) => [minX + maxX - x, minY + maxY - y]);
}

function isInsidePrepared(px: number, py: number, poly: PreparedPolygon): boolean {
  let inside = false;
  const { x1, y1, x2, y2 } = poly;
  const count = x1.length;
  for (let i = 0; i < count; i++) {
    const ay = y1[i];
    const by = y2[i];
    if ((ay > py) !== (by > py)) {
      const ax = x1[i];
      if (px < ((x2[i] - ax) * (py - ay)) / (by - ay) + ax) {
        inside = !inside;
      }
    }
  }
  return inside;
}

function distanceSqToEdge(
  px: number,
  py: number,
  poly: PreparedPolygon,
  edgeIndex: number
): number {
  const ax = poly.x1[edgeIndex];
  const ay = poly.y1[edgeIndex];
  const edgeDx = poly.dx[edgeIndex];
  const edgeDy = poly.dy[edgeIndex];
  const squared = poly.lenSq[edgeIndex];
  const share = squared === 0 ? 0 : ((px - ax) * edgeDx + (py - ay) * edgeDy) / squared;
  const clamped = share <= 0 ? 0 : share >= 1 ? 1 : share;
  const diffX = px - ax - clamped * edgeDx;
  const diffY = py - ay - clamped * edgeDy;
  return diffX * diffX + diffY * diffY;
}

function isWithinDistanceOfAnyEdge(
  px: number,
  py: number,
  poly: PreparedPolygon,
  tol: number,
  tolSq: number
): boolean {
  const { minX, minY, maxX, maxY } = poly;
  const count = minX.length;
  for (let i = 0; i < count; i++) {
    if (
      px < minX[i] - tol ||
      px > maxX[i] + tol ||
      py < minY[i] - tol ||
      py > maxY[i] + tol
    ) {
      continue;
    }
    if (distanceSqToEdge(px, py, poly, i) <= tolSq) return true;
  }
  return false;
}

function penetratesPrepared(
  first: PreparedPolygon,
  second: PreparedPolygon
): boolean {
  const b = second.bounds;
  const bMinX = b.minX;
  const bMaxX = b.maxX;
  const bMinY = b.minY;
  const bMaxY = b.maxY;
  const firstCount = first.x1.length;
  const secondCount = second.x1.length;
  const cuts = sharedCuts;

  for (let i = 0; i < firstCount; i++) {
    const eMinX = first.minX[i];
    const eMaxX = first.maxX[i];
    const eMinY = first.minY[i];
    const eMaxY = first.maxY[i];
    if (
      eMaxX <= bMinX + TOLERANCE_MM ||
      eMinX >= bMaxX - TOLERANCE_MM ||
      eMaxY <= bMinY + TOLERANCE_MM ||
      eMinY >= bMaxY - TOLERANCE_MM
    ) {
      continue;
    }

    const ax = first.x1[i];
    const ay = first.y1[i];
    const rx = first.dx[i];
    const ry = first.dy[i];

    cuts.length = 2;
    cuts[0] = 0;
    cuts[1] = 1;

    for (let j = 0; j < secondCount; j++) {
      if (
        eMaxX < second.minX[j] ||
        second.maxX[j] < eMinX ||
        eMaxY < second.minY[j] ||
        second.maxY[j] < eMinY
      ) {
        continue;
      }
      const sx = second.dx[j];
      const sy = second.dy[j];
      const cross = rx * sy - ry * sx;
      if (cross === 0) continue;
      const diffX = second.x1[j] - ax;
      const diffY = second.y1[j] - ay;
      const along = (diffX * sy - diffY * sx) / cross;
      if (along < 0 || along > 1) continue;
      const other = (diffX * ry - diffY * rx) / cross;
      if (other < 0 || other > 1) continue;
      cuts.push(along);
    }

    if (cuts.length > 2) cuts.sort((u, v) => u - v);

    const cutCount = cuts.length;
    for (let k = 0; k < cutCount; k++) {
      const share = cuts[k];
      const px = ax + share * rx;
      const py = ay + share * ry;
      if (
        px > bMinX &&
        px < bMaxX &&
        py > bMinY &&
        py < bMaxY &&
        isInsidePrepared(px, py, second) &&
        !isWithinDistanceOfAnyEdge(px, py, second, TOLERANCE_MM, TOLERANCE_SQ)
      ) {
        return true;
      }
      if (k > 0) {
        const midShare = (share + cuts[k - 1]) * 0.5;
        const mx = ax + midShare * rx;
        const my = ay + midShare * ry;
        if (
          mx > bMinX &&
          mx < bMaxX &&
          my > bMinY &&
          my < bMaxY &&
          isInsidePrepared(mx, my, second) &&
          !isWithinDistanceOfAnyEdge(mx, my, second, TOLERANCE_MM, TOLERANCE_SQ)
        ) {
          return true;
        }
      }
    }
  }
  return false;
}

export function preparedPolygonsOverlap(
  first: PreparedPolygon,
  second: PreparedPolygon
): boolean {
  const a = first.bounds;
  const b = second.bounds;
  if (
    a.maxX <= b.minX ||
    b.maxX <= a.minX ||
    a.maxY <= b.minY ||
    b.maxY <= a.minY
  ) {
    return false;
  }
  const sameBounds =
    Math.abs(a.minX - b.minX) <= TOLERANCE_MM &&
    Math.abs(a.minY - b.minY) <= TOLERANCE_MM &&
    Math.abs(a.maxX - b.maxX) <= TOLERANCE_MM &&
    Math.abs(a.maxY - b.maxY) <= TOLERANCE_MM;
  if (sameBounds) {
    const count = first.x1.length;
    let allOnBoundary = true;
    for (let i = 0; i < count; i++) {
      const mx = (first.x1[i] + first.x2[i]) * 0.5;
      const my = (first.y1[i] + first.y2[i]) * 0.5;
      if (
        !isWithinDistanceOfAnyEdge(mx, my, second, TOLERANCE_MM, TOLERANCE_SQ)
      ) {
        allOnBoundary = false;
        break;
      }
    }
    if (allOnBoundary) return true;
  }
  return (
    penetratesPrepared(first, second) || penetratesPrepared(second, first)
  );
}

function hasVertexWithinGap(
  source: PreparedPolygon,
  target: PreparedPolygon,
  threshold: number,
  thresholdSq: number
): boolean {
  const b = target.bounds;
  const bMinX = b.minX - threshold;
  const bMaxX = b.maxX + threshold;
  const bMinY = b.minY - threshold;
  const bMaxY = b.maxY + threshold;
  const sx = source.x1;
  const sy = source.y1;
  const sourceCount = sx.length;
  const tMinX = target.minX;
  const tMaxX = target.maxX;
  const tMinY = target.minY;
  const tMaxY = target.maxY;
  const targetCount = tMinX.length;

  for (let i = 0; i < sourceCount; i++) {
    const px = sx[i];
    const py = sy[i];
    if (px <= bMinX || px >= bMaxX || py <= bMinY || py >= bMaxY) continue;
    const pMinX = px - threshold;
    const pMaxX = px + threshold;
    const pMinY = py - threshold;
    const pMaxY = py + threshold;
    for (let j = 0; j < targetCount; j++) {
      if (
        tMaxX[j] <= pMinX ||
        tMinX[j] >= pMaxX ||
        tMaxY[j] <= pMinY ||
        tMinY[j] >= pMaxY
      ) {
        continue;
      }
      if (distanceSqToEdge(px, py, target, j) < thresholdSq) return true;
    }
  }
  return false;
}

export function preparedPolygonsGapViolated(
  first: PreparedPolygon,
  second: PreparedPolygon,
  minGapMm: number
): boolean {
  const threshold = minGapMm - TOLERANCE_MM;
  if (threshold <= 0) return false;
  const a = first.bounds;
  const b = second.bounds;
  if (
    a.maxX + threshold <= b.minX ||
    b.maxX + threshold <= a.minX ||
    a.maxY + threshold <= b.minY ||
    b.maxY + threshold <= a.minY
  ) {
    return false;
  }
  const thresholdSq = threshold * threshold;
  return (
    hasVertexWithinGap(first, second, threshold, thresholdSq) ||
    hasVertexWithinGap(second, first, threshold, thresholdSq)
  );
}

export function polygonsOverlap(first: Vertex[], second: Vertex[]): boolean {
  const a = boundsOf(first);
  const b = boundsOf(second);
  if (
    a.maxX <= b.minX ||
    b.maxX <= a.minX ||
    a.maxY <= b.minY ||
    b.maxY <= a.minY
  ) {
    return false;
  }
  return preparedPolygonsOverlap(preparePolygon(first), preparePolygon(second));
}

export function polygonsTooClose(
  first: Vertex[],
  second: Vertex[],
  minGapMm: number
): boolean {
  if (minGapMm <= TOLERANCE_MM) return polygonsOverlap(first, second);
  const a = preparePolygon(first);
  const b = preparePolygon(second);
  return (
    preparedPolygonsOverlap(a, b) ||
    preparedPolygonsGapViolated(a, b, minGapMm)
  );
}
