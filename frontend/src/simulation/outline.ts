import { OrderPiece, Vertex } from "../types/cutting";

export interface Outline {
  points: Vertex[];
  length: number;
  width: number;
}

const EDGE_SAMPLES = 100;
const DROP_WINDOW = 0.3;
const LAST_CROTCH_SHARE = 0.84;
const MIN_CROTCH_DROP = 0.08;
const MAX_CROTCH_DROP = 0.5;
const MIN_SOLIDITY = 0.78;

export function lerp(from: number, to: number, share: number): number {
  return from + (to - from) * share;
}

export function mix([ax, ay]: Vertex, [bx, by]: Vertex, share: number): Vertex {
  return [lerp(ax, bx, share), lerp(ay, by, share)];
}

export function distance([ax, ay]: Vertex, [bx, by]: Vertex): number {
  return Math.hypot(bx - ax, by - ay);
}

export function lengthOf(path: Vertex[]): number {
  return path
    .slice(1)
    .reduce((sum, point, index) => sum + distance(path[index], point), 0);
}

function signedArea(points: Vertex[]): number {
  return points.reduce((sum, [x, y], index) => {
    const [nextX, nextY] = points[(index + 1) % points.length];
    return sum + (x * nextY - nextX * y) / 2;
  }, 0);
}

export function toOutline(points: Vertex[]): Outline {
  const minX = Math.min(...points.map(([x]) => x));
  const minY = Math.min(...points.map(([, y]) => y));
  const moved = points.map(([x, y]): Vertex => [x - minX, y - minY]);
  if (signedArea(moved) < 0) moved.reverse();
  return {
    points: moved,
    length: Math.max(...moved.map(([x]) => x)),
    width: Math.max(...moved.map(([, y]) => y)),
  };
}

export function outlineOf(piece: OrderPiece): Outline {
  return toOutline(piece.vertices);
}

export function flipAcross({ points, width }: Outline): Outline {
  return toOutline(points.map(([x, y]) => [x, width - y]));
}

export function flipAlong({ points, length }: Outline): Outline {
  return toOutline(points.map(([x, y]) => [length - x, y]));
}

export function turnQuarter({ points }: Outline): Outline {
  return toOutline(points.map(([x, y]) => [y, -x]));
}

export function widthRangeAt(points: Vertex[], x: number): Vertex {
  let low = Infinity;
  let high = -Infinity;
  points.forEach(([x1, y1], index) => {
    const [x2, y2] = points[(index + 1) % points.length];
    if (Math.min(x1, x2) > x || Math.max(x1, x2) < x) return;
    const y = x1 === x2 ? y1 : lerp(y1, y2, (x - x1) / (x2 - x1));
    low = Math.min(low, y);
    high = Math.max(high, y);
    if (x1 === x2) {
      low = Math.min(low, y2);
      high = Math.max(high, y2);
    }
  });
  return [low, high];
}

export function widthAt(outline: Outline, share: number): number {
  const [low, high] = widthRangeAt(outline.points, outline.length * share);
  return high - low;
}

function crotchDrop({ points, length }: Outline): {
  drop: number;
  position: number;
} {
  const edge = Array.from(
    { length: EDGE_SAMPLES + 1 },
    (_, index) => widthRangeAt(points, (length * index) / EDGE_SAMPLES)[1]
  );
  let best = { drop: 0, position: 0 };
  const span = Math.round(EDGE_SAMPLES * DROP_WINDOW);
  for (let index = 5; index < EDGE_SAMPLES * LAST_CROTCH_SHARE; index++) {
    if (edge[index] < Math.max(...edge) - 1e-6) continue;
    const after = edge.slice(index, Math.min(index + span, EDGE_SAMPLES * 0.9));
    const drop = edge[index] - Math.min(...after);
    if (drop > best.drop) best = { drop, position: index / EDGE_SAMPLES };
  }
  return best;
}

export function orientLeg(
  outline: Outline
): { outline: Outline; crotchShare: number } | null {
  const candidates = [outline, flipAcross(outline)].map((option) => ({
    option,
    ...crotchDrop(option),
  }));
  candidates.sort((a, b) => b.drop - a.drop);
  const visible = candidates.filter(
    ({ drop }) => drop >= outline.width * MIN_CROTCH_DROP
  );
  if (visible.length === 0) return null;
  const best =
    visible.find(({ drop }) => drop <= outline.width * MAX_CROTCH_DROP) ??
    visible[0];
  return { outline: best.option, crotchShare: best.position };
}

export function indexOfMost(
  points: Vertex[],
  score: (point: Vertex) => number
): number {
  let best = 0;
  points.forEach((point, index) => {
    if (score(point) > score(points[best])) best = index;
  });
  return best;
}

export function pathBetween(
  points: Vertex[],
  from: number,
  to: number
): Vertex[] {
  const path = [points[from]];
  for (let index = from; index !== to;) {
    index = (index + 1) % points.length;
    path.push(points[index]);
  }
  return path;
}

export function splitAt(
  path: Vertex[],
  passed: (point: Vertex) => boolean,
  x: number
): [Vertex[], Vertex[]] {
  const index = path.findIndex(passed);
  if (index <= 0) return [path.slice(0, 1), path];
  const [x1, y1] = path[index - 1];
  const [x2, y2] = path[index];
  const cut: Vertex = [x, x1 === x2 ? y1 : lerp(y1, y2, (x - x1) / (x2 - x1))];
  return [
    [...path.slice(0, index), cut],
    [cut, ...path.slice(index)],
  ];
}

export function withoutNotches(path: Vertex[]): Vertex[] {
  const kept: Vertex[] = [];
  for (const point of path) {
    while (kept.length >= 2) {
      const [ax, ay] = kept[kept.length - 2];
      const [bx, by] = kept[kept.length - 1];
      const turn = (bx - ax) * (point[1] - ay) - (by - ay) * (point[0] - ax);
      if (turn > 0) break;
      kept.pop();
    }
    kept.push(point);
  }
  return kept;
}

export function resample(path: Vertex[], steps: number): Vertex[] {
  const total = lengthOf(path);
  const result: Vertex[] = [];
  let index = 0;
  let passed = 0;
  for (let step = 0; step <= steps; step++) {
    const target = (total * step) / steps;
    while (
      index < path.length - 2 &&
      passed + distance(path[index], path[index + 1]) < target
    ) {
      passed += distance(path[index], path[index + 1]);
      index++;
    }
    const segment =
      path.length > 1 ? distance(path[index], path[index + 1]) : 0;
    const share = segment > 0 ? Math.min(1, (target - passed) / segment) : 0;
    result.push(
      mix(path[index], path[Math.min(index + 1, path.length - 1)], share)
    );
  }
  return result;
}

export function fillPatch(
  bottom: Vertex[],
  top: Vertex[],
  left: Vertex[],
  right: Vertex[],
  rows: number,
  columns: number
): Vertex[][] {
  const low = resample(bottom, columns);
  const high = resample(top, columns);
  const start = resample(left, rows);
  const end = resample(right, rows);
  return start.map((startPoint, row) => {
    const v = row / rows;
    return low.map((lowPoint, column) => {
      const u = column / columns;
      return [0, 1].map(
        (axis) =>
          lerp(lowPoint[axis], high[column][axis], v) +
          lerp(startPoint[axis], end[row][axis], u) -
          lerp(
            lerp(low[0][axis], low[columns][axis], u),
            lerp(high[0][axis], high[columns][axis], u),
            v
          )
      ) as Vertex;
    });
  });
}

export function rectanglePatch(
  widths: number[],
  height: number,
  rows: number
): Vertex[][] {
  const xs = [0];
  widths.forEach((width) => xs.push(xs[xs.length - 1] + width));
  return Array.from({ length: rows + 1 }, (_, row) =>
    xs.map((x): Vertex => [(height * row) / rows, x])
  );
}

export function isSolid({ points }: Outline): boolean {
  const start = indexOfMost(points, ([x, y]) => -x - y / 1000);
  const loop = [...points.slice(start), ...points.slice(0, start + 1)];
  const farthest = indexOfMost(loop, ([x]) => x);
  const hull = [
    ...withoutNotches(loop.slice(0, farthest + 1)),
    ...withoutNotches(loop.slice(farthest)).slice(1),
  ];
  return signedArea(points) > signedArea(hull) * MIN_SOLIDITY;
}

export function fillWaistCorner(outline: Outline): Outline {
  const { points, length, width } = outline;
  const hemOuter = indexOfMost(points, ([x, y]) => -x - y);
  const waistEnd = indexOfMost(points, ([x, y]) =>
    x > length * 0.8 ? x + y : -Infinity
  );
  return toOutline([
    ...pathBetween(points, waistEnd, hemOuter),
    [length, width * 0.05],
  ]);
}
