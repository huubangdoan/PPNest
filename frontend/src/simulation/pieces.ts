import { OrderData, OrderPiece } from "../types/cutting";
import { areaOf } from "../data/cutGeometry";
import {
  fillWaistCorner,
  isSolid,
  Outline,
  orientLeg,
  outlineOf,
} from "./outline";

export type GarmentKind = "pants" | "skirt" | "top" | "bag";

export interface NamedOutline {
  id: string;
  outline: Outline;
}

export interface GarmentPieces {
  kind: GarmentKind;
  fronts: NamedOutline[];
  backs: NamedOutline[];
  others: NamedOutline[];
  repaired: boolean;
}

export const KIND_LABELS: Record<GarmentKind, string> = {
  pants: "Quần",
  skirt: "Chân váy",
  top: "Áo",
  bag: "Túi",
};

const MAX_CROTCH_SPREAD = 0.15;
const MAIN_AREA_SHARE = 0.3;
const BACK_NAME = /^(BK|BACK|TS|THANSAU)/i;
const SLEEVE_NAME = /^(SLV|SLEEVE|TAY)/i;
const STRAP_NAME = /^(DAY|STRAP|QUAI)/i;
const NOT_BODY_NAME = /(YK|YOK|WB|HEM|COLLAR|CUFF|TUI|PKT|FRPT|FRPK|BAG)/i;

function copiesOf(piece: OrderPiece): NamedOutline[] {
  return Array.from({ length: piece.quantity }, () => ({
    id: piece.id,
    outline: outlineOf(piece),
  }));
}

export function findBySize(
  pieces: NamedOutline[],
  name: RegExp
): NamedOutline[] {
  return pieces.filter((piece) => name.test(piece.id));
}

function repairLegs(legs: NamedOutline[]): NamedOutline[] {
  const solid = legs.filter(({ outline }) => isSolid(outline));
  if (solid.length > 0) return solid;
  return legs.map(({ id, outline }) => ({
    id,
    outline: fillWaistCorner(outline),
  }));
}

function repairPants(pants: GarmentPieces): GarmentPieces {
  const isWhole = [...pants.fronts, ...pants.backs].every(({ outline }) =>
    isSolid(outline)
  );
  return {
    ...pants,
    fronts: repairLegs(pants.fronts),
    backs: repairLegs(pants.backs),
    repaired: !isWhole,
  };
}

export function sortGarmentPieces(
  data: OrderData,
  size: string
): GarmentPieces | null {
  const pieces = data.pieces.filter((piece) => piece.size === size);
  if (pieces.length === 0) return null;
  const largest = Math.max(...pieces.map((piece) => areaOf(piece.vertices)));
  const isBody = (piece: OrderPiece) =>
    areaOf(piece.vertices) > largest * MAIN_AREA_SHARE &&
    !NOT_BODY_NAME.test(piece.id) &&
    !SLEEVE_NAME.test(piece.id);
  const body = pieces.filter(isBody).flatMap(copiesOf);
  const others = pieces.filter((piece) => !isBody(piece)).flatMap(copiesOf);
  const split = (kind: GarmentKind, parts: NamedOutline[]): GarmentPieces => ({
    kind,
    fronts: parts.filter((part) => !BACK_NAME.test(part.id)),
    backs: parts.filter((part) => BACK_NAME.test(part.id)),
    others,
    repaired: false,
  });
  const isComplete = ({ fronts, backs }: GarmentPieces) =>
    fronts.length > 0 && backs.length > 0;

  if (pieces.some((piece) => SLEEVE_NAME.test(piece.id))) {
    const top = split("top", body);
    return isComplete(top) ? top : null;
  }
  const legs = body.flatMap(({ id, outline }) => {
    const oriented = orientLeg(outline);
    return oriented ? [{ id, ...oriented }] : [];
  });
  const crotches = legs.map(({ crotchShare }) => crotchShare);
  const crotchSpread = Math.max(...crotches) - Math.min(...crotches);
  if (legs.length >= 3 && crotchSpread < MAX_CROTCH_SPREAD) {
    const pants = split("pants", legs);
    if (isComplete(pants)) return repairPants(pants);
  }
  if (body.length === 1 && pieces.some((piece) => STRAP_NAME.test(piece.id))) {
    return { kind: "bag", fronts: body, backs: [], others, repaired: false };
  }
  const skirt = split("skirt", body);
  return isComplete(skirt) ? skirt : null;
}
