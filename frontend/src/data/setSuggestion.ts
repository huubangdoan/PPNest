import { OrderData, SizeCounts } from "../types/cutting";
import { areaOf } from "./cutGeometry";
import { orderedSizes, sumOf } from "./cutPlan";

const EXPECTED_EFFICIENCY = 0.82;
export const MAX_TABLE_SETS = 24;

export interface SetSuggestion {
  counts: SizeCounts;
  setCount: number;
  lengthMm: number;
}

function setArea(data: OrderData, size: string): number {
  return sumOf(
    data.pieces
      .filter((piece) => piece.size === size)
      .map((piece) => areaOf(piece.vertices) * piece.quantity)
  );
}

function expectedSetLength(data: OrderData, size: string): number {
  return setArea(data, size) / data.W / EXPECTED_EFFICIENCY;
}

export function shortestLength(data: OrderData, counts: SizeCounts): number {
  const areas = Object.entries(counts).map(
    ([size, count]) => setArea(data, size) * count
  );
  return sumOf(areas) / data.W;
}

export function suggestSets(
  data: OrderData,
  maxLength: number | null,
  totalSets: number | null
): SetSuggestion {
  const sizes = orderedSizes(data.order);
  const counts: SizeCounts = Object.fromEntries(sizes.map((size) => [size, 0]));
  const lengths = Object.fromEntries(
    sizes.map((size) => [size, expectedSetLength(data, size)])
  );
  const need = (size: string) => data.order[size] / (2 * counts[size] + 1);
  const limit = Math.min(totalSets ?? MAX_TABLE_SETS, MAX_TABLE_SETS);
  let setCount = 0;
  let lengthMm = 0;
  while (setCount < limit) {
    const open = sizes.filter((size) => counts[size] < data.order[size]);
    if (open.length === 0) break;
    const next = open.reduce((best, size) =>
      need(size) > need(best) ? size : best
    );
    if (maxLength !== null && lengthMm + lengths[next] > maxLength) break;
    counts[next]++;
    setCount++;
    lengthMm += lengths[next];
  }
  return { counts, setCount, lengthMm };
}
