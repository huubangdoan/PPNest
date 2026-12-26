import { Garment } from "./garment";

export const DIFFERENCE_FACTOR = 2;

export interface SizeRatio {
  wide: number;
  tall: number;
}

const SAME_SIZE: SizeRatio = { wide: 1, tall: 1 };

export function referenceSize(sizes: string[]): string {
  return sizes.includes("M") ? "M" : sizes[Math.floor((sizes.length - 1) / 2)];
}

export function realRatio(
  garment: Garment,
  reference: Garment | null | undefined
): SizeRatio {
  if (!reference) return SAME_SIZE;
  const [girth, , length] = garment.measures;
  const [baseGirth, , baseLength] = reference.measures;
  return {
    wide: girth.millimeters / baseGirth.millimeters,
    tall: length.millimeters / baseLength.millimeters,
  };
}

export function drawnRatio({ wide, tall }: SizeRatio): SizeRatio {
  const widen = (ratio: number) =>
    Math.max(0.5, 1 + (ratio - 1) * DIFFERENCE_FACTOR);
  return { wide: widen(wide), tall: widen(tall) };
}
