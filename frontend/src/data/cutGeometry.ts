import type { Vertex } from "../types/cutting";

export const TOLERANCE_MM = 0.01;

type Edge = [Vertex, Vertex];

export interface Bounds {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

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

function isInside([px, py]: Vertex, edges: Edge[]): boolean {
  let inside = false;
  for (const [[x1, y1], [x2, y2]] of edges) {
    const crosses =
      y1 > py !== y2 > py && px < ((x2 - x1) * (py - y1)) / (y2 - y1) + x1;
    if (crosses) inside = !inside;
  }
  return inside;
}

function distanceToEdge([px, py]: Vertex, [[x1, y1], [x2, y2]]: Edge): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const squared = dx * dx + dy * dy;
  const share = squared === 0 ? 0 : ((px - x1) * dx + (py - y1) * dy) / squared;
  const clamped = Math.min(1, Math.max(0, share));
  return Math.hypot(px - x1 - clamped * dx, py - y1 - clamped * dy);
}

function crossingShare([a, b]: Edge, [c, d]: Edge): number | null {
  const [rx, ry] = [b[0] - a[0], b[1] - a[1]];
  const [sx, sy] = [d[0] - c[0], d[1] - c[1]];
  const cross = rx * sy - ry * sx;
  if (cross === 0) return null;
  const along = ((c[0] - a[0]) * sy - (c[1] - a[1]) * sx) / cross;
  const other = ((c[0] - a[0]) * ry - (c[1] - a[1]) * rx) / cross;
  return along >= 0 && along <= 1 && other >= 0 && other <= 1 ? along : null;
}

function penetrates(firstEdges: Edge[], secondEdges: Edge[], bounds: Bounds): boolean {
  return firstEdges.some((edge) => {
    const [[x1, y1], [x2, y2]] = edge;
    if (Math.max(x1, x2) <= bounds.minX + TOLERANCE_MM ||
        Math.min(x1, x2) >= bounds.maxX - TOLERANCE_MM ||
        Math.max(y1, y2) <= bounds.minY + TOLERANCE_MM ||
        Math.min(y1, y2) >= bounds.maxY - TOLERANCE_MM) return false;
    const cuts = [0, 1];
    for (const other of secondEdges) {
      const share = crossingShare(edge, other);
      if (share !== null) cuts.push(share);
    }
    cuts.sort((a, b) => a - b);
    const middles = cuts.slice(1).map((cut, index) => (cut + cuts[index]) / 2);
    return [...cuts, ...middles].some((share) => {
      const point: Vertex = [x1 + share * (x2 - x1), y1 + share * (y2 - y1)];
      if (point[0] <= bounds.minX || point[0] >= bounds.maxX ||
          point[1] <= bounds.minY || point[1] >= bounds.maxY) return false;
      return (
        isInside(point, secondEdges) &&
        secondEdges.every(
          (other) => distanceToEdge(point, other) > TOLERANCE_MM
        )
      );
    });
  });
}

export function polygonsOverlap(first: Vertex[], second: Vertex[]): boolean {
  const a = boundsOf(first);
  const b = boundsOf(second);
  const apart =
    a.maxX <= b.minX ||
    b.maxX <= a.minX ||
    a.maxY <= b.minY ||
    b.maxY <= a.minY;
  if (apart) return false;
  const firstEdges = edgesOf(first);
  const secondEdges = edgesOf(second);
  const sameBounds =
    Math.abs(a.minX - b.minX) <= TOLERANCE_MM &&
    Math.abs(a.minY - b.minY) <= TOLERANCE_MM &&
    Math.abs(a.maxX - b.maxX) <= TOLERANCE_MM &&
    Math.abs(a.maxY - b.maxY) <= TOLERANCE_MM;
  if (sameBounds && firstEdges.every(([[x, y], [u, v]]) =>
    secondEdges.some((edge) => distanceToEdge([(x + u) / 2, (y + v) / 2], edge) <= TOLERANCE_MM)
  )) return true;
  return (
    penetrates(firstEdges, secondEdges, b) || penetrates(secondEdges, firstEdges, a)
  );
}

export function polygonsTooClose(
  first: Vertex[],
  second: Vertex[],
  minGapMm: number
): boolean {
  if (minGapMm <= TOLERANCE_MM) return polygonsOverlap(first, second);
  const threshold = minGapMm - TOLERANCE_MM;
  const a = boundsOf(first);
  const b = boundsOf(second);
  if (
    a.maxX + threshold <= b.minX ||
    b.maxX + threshold <= a.minX ||
    a.maxY + threshold <= b.minY ||
    b.maxY + threshold <= a.minY
  ) {
    return false;
  }
  if (polygonsOverlap(first, second)) return true;
  const firstEdges = edgesOf(first);
  const secondEdges = edgesOf(second);
  return (
    first.some((vertex) =>
      secondEdges.some((edge) => distanceToEdge(vertex, edge) < threshold)
    ) ||
    second.some((vertex) =>
      firstEdges.some((edge) => distanceToEdge(vertex, edge) < threshold)
    )
  );
}
