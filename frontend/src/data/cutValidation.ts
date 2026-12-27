import type {
  CutPlan, Marker, MarkerPlacement, OrderData, OrderPiece,
  PieceAngle, PlanSettings, SizeCounts, Vertex,
} from "../types/cutting";
import {
  preparedPolygonsGapViolated,
  preparedPolygonsOverlap,
  preparePolygon,
  TOLERANCE_MM,
} from "./cutGeometry.ts";

export const MAX_LAYERS_LIMIT = 80;
export const MAX_TABLE_LENGTH_MM = 8000;

export interface PlanIssue {
  kind: "structure" | "sets" | "order" | "shape" | "direction" | "overlap" |
    "gap" | "bounds" | "layers" | "count" | "length";
  message: string;
  markerId?: number;
  placementIndexes: number[];
}

export function fixedAngle(
  settings: PlanSettings,
  setId: number,
  pieceId: string
): PieceAngle | undefined {
  if (settings.direction === "one-way") return 0;
  if (settings.direction === "per-set") return settings.setDirections?.[setId];
  return settings.rotations?.[pieceId];
}

function matchesShape(source: Vertex[], placed: Vertex[], angle: PieceAngle) {
  if (source.length < 3 || source.length !== placed.length) return false;
  const sign = angle === 0 ? 1 : -1;
  const tx = placed[0][0] - sign * source[0][0];
  const ty = placed[0][1] - sign * source[0][1];
  return source.every(([x, y], i) =>
    Math.abs(placed[i][0] - tx - sign * x) <= TOLERANCE_MM &&
    Math.abs(placed[i][1] - ty - sign * y) <= TOLERANCE_MM
  );
}

function inventory(data: OrderData, size: string) {
  const items = new Map<string, OrderPiece[]>();
  for (const piece of data.pieces) {
    if (piece.size !== size) continue;
    const copies = items.get(piece.id) ?? [];
    for (let i = 0; i < piece.quantity; i++) copies.push(piece);
    items.set(piece.id, copies);
  }
  return items;
}

export function missingPieces(placements: MarkerPlacement[], data: OrderData, size: string) {
  const remaining = inventory(data, size);
  for (const piece of placements) {
    if (piece.size === size) remaining.get(piece.piece_id)?.pop();
  }
  return [...remaining.values()].flat();
}

export function actualCounts(marker: Marker) {
  const sets = new Map<number, string>();
  for (const piece of marker.placements) sets.set(piece.set_id, piece.size);
  const counts: SizeCounts = {};
  for (const size of sets.values()) counts[size] = (counts[size] ?? 0) + 1;
  return counts;
}

function differentSizes(first: SizeCounts, second: SizeCounts) {
  const sizes = new Set([...Object.keys(first), ...Object.keys(second)]);
  return [...sizes].filter(size => (first[size] ?? 0) !== (second[size] ?? 0));
}

export function inspectMarker(marker: Marker, data: OrderData, settings: PlanSettings): PlanIssue[] {
  const { placements, spreads, marker_id: markerId } = marker;
  const issues: PlanIssue[] = [];
  function report(kind: PlanIssue["kind"], message: string, ...placementIndexes: number[]) {
    issues.push({ kind, message: `Sơ đồ ${markerId} · ${message}`, markerId, placementIndexes });
  }
  const sets = new Map<number, number[]>();
  placements.forEach((piece, index) => {
    const indexes = sets.get(piece.set_id) ?? [];
    indexes.push(index);
    sets.set(piece.set_id, indexes);
  });
  if (!Number.isSafeInteger(markerId) || !placements.length ||
      !spreads.length || spreads.some(n => !Number.isSafeInteger(n) || n < 1)) {
    report("structure", "Cần mã sơ đồ, chi tiết và số lớp nguyên dương cho mỗi bàn");
  }
  const maxLayers =
    settings.maxLayers == null
      ? MAX_LAYERS_LIMIT
      : Math.min(settings.maxLayers, MAX_LAYERS_LIMIT);
  if (Math.max(...spreads) > maxLayers) {
    report("layers", `Có bàn vượt ${maxLayers} lớp`);
  }
  if (settings.maxSets != null && sets.size > settings.maxSets) {
    report("count", `Có ${sets.size} bộ, vượt giới hạn ${settings.maxSets}`);
  }
  const counts = actualCounts(marker);
  for (const size of differentSizes(counts, marker.counts)) {
    report("sets", `Cỡ ${size} có ${counts[size] ?? 0}/${marker.counts[size] ?? 0} bộ`);
  }
  for (const [id, indexes] of sets) {
    const { size, angle } = placements[indexes[0]];
    const label = `Bộ ${id} cỡ ${size}`;
    if (!Number.isSafeInteger(id) || indexes.some(i => placements[i].size !== size)) {
      report("sets", `Bộ ${id} sai mã hoặc lẫn cỡ`, ...indexes);
      continue;
    }
    const needed = inventory(data, size);
    for (const i of indexes) {
      const item = placements[i];
      const name = `${label} · ${item.piece_id}`;
      const copies = needed.get(item.piece_id);
      if (!copies?.length) {
        report("sets", `${name} thừa hoặc không có trong rập`, i);
        continue;
      }
      const source = copies.findIndex(piece => matchesShape(piece.vertices, item.vertices, item.angle));
      if (source < 0) {
        report("shape", `${name} sai hình, thứ tự đỉnh hoặc góc ghi nhận`, i);
      }
      copies.splice(Math.max(0, source), 1);
      const required = fixedAngle(settings, id, item.piece_id);
      if ((item.angle !== 0 && item.angle !== 180) ||
          (required != null && item.angle !== required) ||
          (settings.direction === "per-set" && item.angle !== angle)) {
        report("direction", `${name} cần cùng chiều quy định${required != null ? ` (${required}°)` : ""}`, i);
      }
    }
    for (const [pieceId, copies] of needed) {
      if (copies.length) report("sets", `${label} thiếu ${copies.length} × ${pieceId}`);
    }
  }

  const maxLength =
    settings.maxLength == null
      ? MAX_TABLE_LENGTH_MM
      : Math.min(settings.maxLength, MAX_TABLE_LENGTH_MM);
  const gap = settings.minGapMm ?? 0;
  const prepared = placements.map(p => preparePolygon(p.vertices));
  placements.forEach((item, i) => {
    const a = prepared[i].bounds;
    const label = `${item.piece_id} (bộ ${item.set_id})`;
    if (a.minX < -TOLERANCE_MM || a.minY < -TOLERANCE_MM || a.maxY > data.W + TOLERANCE_MM) {
      report("bounds", `${label} nằm ngoài khổ vải`, i);
    }
    if (a.maxX > maxLength + TOLERANCE_MM) {
      report("length", `${label} vượt bàn ${maxLength} mm`, i);
    }
    for (let j = i + 1; j < placements.length; j++) {
      const b = prepared[j].bounds;
      if (a.maxX + gap <= b.minX || b.maxX + gap <= a.minX ||
          a.maxY + gap <= b.minY || b.maxY + gap <= a.minY) continue;
      const other = placements[j];
      const next = `${other.piece_id} (bộ ${other.set_id})`;
      if (preparedPolygonsOverlap(prepared[i], prepared[j])) {
        report("overlap", `${label} chồng lên ${next}`, i, j);
      } else if (gap > 0 && preparedPolygonsGapViolated(prepared[i], prepared[j], gap)) {
        report("gap", `${label} cách ${next} dưới ${gap} mm`, i, j);
      }
    }
  });
  return issues;
}

export function inspectPlan(plan: CutPlan, data: OrderData, settings: PlanSettings): PlanIssue[] {
  const issues = plan.markers.flatMap(m => inspectMarker(m, data, settings));
  const ids = new Set(plan.markers.map(m => m.marker_id));
  const single = settings.mode === "marker";
  if (!ids.size || ids.size !== plan.markers.length || (single && ids.size !== 1)) {
    issues.push({ kind: "structure", message: "Số sơ đồ không hợp lệ hoặc trùng mã", placementIndexes: [] });
  }
  const wanted = single ? settings.ratio : data.order;
  if (!wanted) return issues;
  const produced: SizeCounts = {};
  for (const marker of plan.markers) {
    const layers = single ? 1 : marker.spreads.reduce((sum, n) => sum + n, 0);
    for (const [size, count] of Object.entries(actualCounts(marker))) {
      produced[size] = (produced[size] ?? 0) + count * layers;
    }
  }
  for (const size of differentSizes(produced, wanted)) {
    issues.push({
      kind: "order", placementIndexes: [],
      message: `Cỡ ${size} có ${produced[size] ?? 0}/${wanted[size] ?? 0} ${single ? "bộ" : "sản phẩm"}`,
    });
  }
  return issues;
}
