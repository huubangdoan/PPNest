import { Vertex } from "../types/cutting";
import { distance } from "./outline";

export type Vec3 = [number, number, number];

export type Collider = (
  positions: Float32Array,
  offset: number,
  tag: number
) => void;

export interface GarmentMesh {
  positions: Float32Array;
  triangles: number[];
  seams: number[][];
}

const GRAVITY = -9800;
const TIME_STEP = 1 / 60;
const DAMPING = 0.95;
const ITERATIONS = 14;
const BEND_STIFFNESS = 0.12;
const SHEAR_STIFFNESS = 0.45;

export class ClothBuilder {
  private readonly points: Vec3[] = [];
  private readonly tags: number[] = [];
  private readonly parent: number[] = [];
  private readonly pinned = new Set<number>();
  private readonly links: [number, number, number, number][] = [];
  private readonly triangles: number[] = [];
  private readonly seams: number[][] = [];

  addPatch(
    rest: Vertex[][],
    place: (row: number, column: number) => Vec3,
    tag = 0,
    faceOut = true
  ): number[][] {
    const grid = rest.map((line, row) =>
      line.map((_, column) => {
        this.points.push(place(row, column));
        this.tags.push(tag);
        this.parent.push(this.parent.length);
        return this.parent.length - 1;
      })
    );
    const link = (
      [row, column]: Vertex,
      [otherRow, otherColumn]: Vertex,
      stiffness: number
    ) => {
      if (!grid[otherRow] || grid[otherRow][otherColumn] === undefined) return;
      const length = distance(rest[row][column], rest[otherRow][otherColumn]);
      this.links.push([
        grid[row][column],
        grid[otherRow][otherColumn],
        length,
        stiffness,
      ]);
    };
    grid.forEach((line, row) =>
      line.forEach((_, column) => {
        link([row, column], [row + 1, column], 1);
        link([row, column], [row, column + 1], 1);
        link([row, column], [row + 1, column + 1], SHEAR_STIFFNESS);
        if (column > 0) {
          link([row, column], [row + 1, column - 1], SHEAR_STIFFNESS);
        }
        link([row, column], [row + 2, column], BEND_STIFFNESS);
        link([row, column], [row, column + 2], BEND_STIFFNESS);
        if (row === grid.length - 1 || column === line.length - 1) return;
        const a = grid[row][column];
        const b = grid[row][column + 1];
        const c = grid[row + 1][column];
        const d = grid[row + 1][column + 1];
        this.triangles.push(
          ...(faceOut ? [a, b, d, a, d, c] : [a, d, b, a, c, d])
        );
      })
    );
    return grid;
  }

  sew(first: number[], second: number[], visible = true) {
    first.forEach((index, position) => {
      this.parent[this.rootOf(index)] = this.rootOf(second[position]);
    });
    if (visible) this.seams.push(first);
  }

  pin(indexes: number[]) {
    indexes.forEach((index) => this.pinned.add(index));
  }

  markSeam(indexes: number[]) {
    this.seams.push(indexes);
  }

  drape(collide: Collider, steps: number): GarmentMesh {
    const groups = new Map<number, number[]>();
    this.points.forEach((_, index) => {
      const root = this.rootOf(index);
      groups.set(root, [...(groups.get(root) ?? []), index]);
    });
    const compact = new Array<number>(this.points.length);
    const positions = new Float32Array(groups.size * 3);
    const weights = new Float32Array(groups.size).fill(1);
    const tags = new Array<number>(groups.size).fill(0);
    [...groups.values()].forEach((members, target) => {
      const anchors = members.filter((index) => this.pinned.has(index));
      const sources = anchors.length > 0 ? anchors : members;
      for (let axis = 0; axis < 3; axis++) {
        positions[target * 3 + axis] =
          sources.reduce((sum, index) => sum + this.points[index][axis], 0) /
          sources.length;
      }
      if (anchors.length > 0) weights[target] = 0;
      const [firstTag] = members.map((index) => this.tags[index]);
      const sameTag = members.every((index) => this.tags[index] === firstTag);
      tags[target] = sameTag ? firstTag : 0;
      members.forEach((index) => (compact[index] = target));
    });
    const links = this.links
      .map(([a, b, length, stiffness]): [number, number, number, number] => [
        compact[a],
        compact[b],
        length,
        stiffness,
      ])
      .filter(([a, b]) => a !== b);

    simulate(positions, weights, tags, links, collide, steps);
    return {
      positions,
      triangles: this.triangles.map((index) => compact[index]),
      seams: this.seams.map((seam) => seam.map((index) => compact[index])),
    };
  }

  private rootOf(index: number): number {
    let root = index;
    while (this.parent[root] !== root) root = this.parent[root];
    this.parent[index] = root;
    return root;
  }
}

function simulate(
  positions: Float32Array,
  weights: Float32Array,
  tags: number[],
  links: [number, number, number, number][],
  collide: Collider,
  steps: number
) {
  const previous = positions.slice();
  for (let step = 0; step < steps; step++) {
    for (let index = 0; index < weights.length; index++) {
      if (weights[index] === 0) continue;
      for (let axis = 0; axis < 3; axis++) {
        const offset = index * 3 + axis;
        const current = positions[offset];
        const pull = axis === 1 ? GRAVITY * TIME_STEP * TIME_STEP : 0;
        const calm = step < steps / 4 ? 0.6 : DAMPING;
        positions[offset] =
          current + (current - previous[offset]) * calm + pull;
        previous[offset] = current;
      }
    }
    for (let pass = 0; pass < ITERATIONS; pass++) {
      for (const [a, b, length, stiffness] of links) {
        const weight = weights[a] + weights[b];
        if (weight === 0) continue;
        const i = a * 3;
        const j = b * 3;
        const dx = positions[j] - positions[i];
        const dy = positions[j + 1] - positions[i + 1];
        const dz = positions[j + 2] - positions[i + 2];
        const gap = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (gap < 1e-6) continue;
        const correction = ((gap - length) / gap / weight) * stiffness;
        positions[i] += dx * correction * weights[a];
        positions[i + 1] += dy * correction * weights[a];
        positions[i + 2] += dz * correction * weights[a];
        positions[j] -= dx * correction * weights[b];
        positions[j + 1] -= dy * correction * weights[b];
        positions[j + 2] -= dz * correction * weights[b];
      }
      if (pass % 3 !== 1) continue;
      for (let index = 0; index < weights.length; index++) {
        if (weights[index] > 0) collide(positions, index * 3, tags[index]);
      }
    }
  }
}

export function pushOutOfEllipse(
  positions: Float32Array,
  offset: number,
  centerX: number,
  radiusX: number,
  radiusZ: number
) {
  const dx = positions[offset] - centerX;
  const dz = positions[offset + 2];
  const depth = Math.hypot(dx / radiusX, dz / radiusZ);
  if (depth >= 1 || depth < 1e-6) return;
  positions[offset] = centerX + dx / depth;
  positions[offset + 2] = dz / depth;
}
