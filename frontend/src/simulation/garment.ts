import { OrderData, Vertex } from "../types/cutting";
import {
  ClothBuilder,
  Collider,
  GarmentMesh,
  pushOutOfEllipse,
  Vec3,
} from "./cloth";
import {
  fillPatch,
  flipAcross,
  flipAlong,
  indexOfMost,
  lengthOf,
  lerp,
  Outline,
  pathBetween,
  rectanglePatch,
  splitAt,
  toOutline,
  turnQuarter,
  widthAt,
  widthRangeAt,
  withoutNotches,
} from "./outline";
import {
  findBySize,
  GarmentKind,
  GarmentPieces,
  NamedOutline,
  sortGarmentPieces,
} from "./pieces";

export interface Measure {
  label: string;
  millimeters: number;
}

export interface Garment {
  size: string;
  kind: GarmentKind;
  mesh: GarmentMesh;
  measures: Measure[];
  approximate: boolean;
}

interface Ring {
  y: number;
  radiusX: number;
  radiusZ: number;
}

type Built = Pick<Garment, "mesh" | "measures" | "approximate">;

const COLUMNS = 12;
const BAND_ROWS = 2;
const YOKE_ROWS = 3;
const ROW_HEIGHT = 32;
const DRAPE_STEPS = 90;
const HIP_RATIO = 1.32;
const CHEST_RATIO = 1.5;
const FOLDED_BAND_FROM = 62;
const WAISTBAND_NAME = /^(WB|LT|LS|CAP|LUNG)/i;
const YOKE_NAME = /^(YK|YOK|BKYK)/i;
const ARM_DIRECTION: Vertex = [0.58, -0.815];

function rowsFor(length: number): number {
  return Math.max(4, Math.round(length / ROW_HEIGHT));
}

function rowWidth(row: Vertex[]): number {
  return lengthOf(row);
}

function averageHeight(row: Vertex[]): number {
  return row.reduce((sum, [x]) => sum + x, 0) / row.length;
}

function ellipseFor(perimeter: number, ratio: number): Omit<Ring, "y"> {
  const radiusZ =
    perimeter / (2 * Math.PI * Math.sqrt((ratio * ratio + 1) / 2));
  return { radiusX: radiusZ * ratio, radiusZ };
}

function onEllipse(
  { radiusX, radiusZ }: Omit<Ring, "y">,
  angle: number,
  y: number
): Vec3 {
  return [Math.cos(angle) * radiusX, y, Math.sin(angle) * radiusZ];
}

function blend(from: Vec3, to: Vec3, share: number): Vec3 {
  return [
    lerp(from[0], to[0], share),
    lerp(from[1], to[1], share),
    lerp(from[2], to[2], share),
  ];
}

function smooth(share: number): number {
  const clamped = Math.min(1, Math.max(0, share));
  return clamped * clamped * (3 - 2 * clamped);
}

function ringAt(profile: Ring[], y: number): Omit<Ring, "y"> {
  const next = profile.findIndex((ring) => ring.y >= y);
  if (next === 0) return profile[0];
  if (next < 0) return profile[profile.length - 1];
  const low = profile[next - 1];
  const high = profile[next];
  const share = (y - low.y) / (high.y - low.y || 1);
  return {
    radiusX: lerp(low.radiusX, high.radiusX, share),
    radiusZ: lerp(low.radiusZ, high.radiusZ, share),
  };
}

function shrink(profile: Ring[], share: number): Ring[] {
  return profile.map(({ y, radiusX, radiusZ }) => ({
    y,
    radiusX: radiusX * share,
    radiusZ: radiusZ * share,
  }));
}

function column(grid: number[][], index: number): number[] {
  return grid.map((row) => row[index < 0 ? row.length + index : index]);
}

function lastOf<T>(items: T[]): T {
  return items[items.length - 1];
}

function pickPair<T>(items: T[], index: number): T {
  return items[index % items.length];
}

function bandHeight(pieces: NamedOutline[], fallback: number): number {
  const heights = pieces
    .map(({ outline }) => Math.min(outline.length, outline.width))
    .sort((a, b) => a - b);
  if (heights.length === 0) return fallback;
  const height = heights[Math.floor(heights.length / 2)];
  return height > FOLDED_BAND_FROM ? height / 2 : height;
}

function columnWidths(row: Vertex[], scale = 1): number[] {
  return row
    .slice(1)
    .map((point, index) => lengthOf([row[index], point]) * scale);
}

function yokeHeights(yoke: Outline | undefined, halfWidth: number): Vertex {
  if (!yoke) return [0, 0];
  const upright = yoke.length > yoke.width ? yoke : turnQuarter(yoke);
  const [start, middle, end] = [0.12, 0.5, 0.88].map((share) =>
    widthAt(upright, share)
  );
  if (upright.length > halfWidth * 1.5) return [Math.min(start, end), middle];
  return [Math.min(start, end), Math.max(start, end)];
}

function buildLeg({ points }: Outline, rows: Vertex) {
  const crotch = indexOfMost(points, ([, y]) => y);
  const [crotchX] = points[crotch];
  const top = Math.max(...points.map(([x]) => x));
  const waistEnd = indexOfMost(points, ([x, y]) =>
    x > lerp(crotchX, top, 0.5) ? x + y : -Infinity
  );
  const hemOuter = indexOfMost(points, ([x, y]) => -x - y);
  const hemInner = indexOfMost(points, ([x, y]) => y - x);
  const outside = pathBetween(points, hemOuter, waistEnd);
  const [outerLeg, upper] = splitAt(outside, ([x]) => x >= crotchX, crotchX);
  const hip = withoutNotches(upper);
  const corner = indexOfMost(hip, ([x, y]) => x - y);
  const crossing = [outerLeg[outerLeg.length - 1], points[crotch]];
  return {
    leg: fillPatch(
      pathBetween(points, hemInner, hemOuter).reverse(),
      crossing,
      outerLeg,
      pathBetween(points, crotch, hemInner).reverse(),
      rows[0],
      COLUMNS
    ),
    hip: fillPatch(
      crossing,
      hip.slice(corner),
      hip.slice(0, corner + 1),
      pathBetween(points, waistEnd, crotch).reverse(),
      rows[1],
      COLUMNS
    ),
  };
}

function buildPants(pieces: GarmentPieces): Built {
  const builder = new ClothBuilder();
  const waistbands = findBySize(pieces.others, WAISTBAND_NAME);
  const yokes = findBySize(pieces.others, YOKE_NAME);
  const sample = pieces.fronts[0].outline;
  const crotchX = sample.points[indexOfMost(sample.points, ([, y]) => y)][0];
  const rows: Vertex = [rowsFor(crotchX), rowsFor(sample.length - crotchX) + 2];
  const sides = [1, -1].map((side, index) => {
    const back = buildLeg(pickPair(pieces.backs, index).outline, rows);
    const waist = rowWidth(lastOf(back.hip));
    const heights = yokeHeights(
      pickPair([...yokes, undefined], 0)?.outline,
      waist
    );
    const front = buildLeg(pickPair(pieces.fronts, index).outline, [
      rows[0],
      rows[1] + (heights[1] > 0 ? YOKE_ROWS : 0),
    ]);
    return { side, front, back, heights };
  });
  const [first] = sides;
  const crotchY = averageHeight(lastOf(first.front.leg));
  const topY = crotchY + lengthOf(first.front.hip.map((row) => row[0]));
  const frontWaist = rowWidth(lastOf(first.front.hip));
  const backWaist = rowWidth(lastOf(first.back.hip));
  const sewnWaist = 2 * (frontWaist + backWaist);
  const bandLength = Math.max(
    0,
    ...waistbands.map(({ outline }) => Math.max(outline.length, outline.width))
  );
  const fits = bandLength > sewnWaist * 0.8 && bandLength < sewnWaist * 1.05;
  const waistLength = fits ? bandLength : sewnWaist * 0.96;
  const waistRing = ellipseFor(waistLength, HIP_RATIO);
  const middleRow = Math.round(rows[1] * 0.45);
  const hipLength =
    2 *
    (rowWidth(first.front.hip[middleRow]) +
      rowWidth(first.back.hip[middleRow]));
  const hipRing = ellipseFor(hipLength, HIP_RATIO);
  const legWidth = (row: number) =>
    rowWidth(first.front.leg[row]) + rowWidth(first.back.leg[row]);
  const thighRadius = legWidth(rows[0]) / (2 * Math.PI);
  const legRing = (row: number) => {
    const share = row / rows[0];
    const radius = legWidth(row) / (2 * Math.PI);
    return { radius, center: lerp(thighRadius * 0.95, radius + 4, share) };
  };
  const seamAngle = (frontShare: number) => Math.PI / 2 - Math.PI * frontShare;
  const waistSide = seamAngle(frontWaist / (frontWaist + backWaist));

  const grids = sides.map(({ side, front, back, heights }) => {
    const faces = [
      { facing: 1, panel: front, yoke: [0, 0] as Vertex },
      { facing: -1, panel: back, yoke: heights },
    ].map(({ facing, panel, yoke }) => {
      const outward = side * facing < 0;
      const angleAt = (share: number) =>
        lerp(waistSide, (facing * Math.PI) / 2, share);
      const legPlace = (row: number, index: number): Vec3 => {
        const { radius, center } = legRing(row);
        const sweep = (2 * Math.PI * rowWidth(panel.leg[row])) / legWidth(row);
        const angle = facing * (index / COLUMNS) * sweep;
        return [
          side * (center + Math.cos(angle) * radius),
          averageHeight(first.front.leg[row]),
          Math.sin(angle) * radius,
        ];
      };
      const yokeRows = yoke[1] > 0 ? YOKE_ROWS : 0;
      const yokeY = topY - (yoke[0] + yoke[1]) / 2;
      const hipPlace = (row: number, index: number): Vec3 => {
        const share = row / (panel.hip.length - 1);
        const y = lerp(crotchY, yokeRows > 0 ? yokeY : topY, share);
        const ring = share > 0.45 ? waistRing : hipRing;
        const [x, , z] = onEllipse(ring, angleAt(index / COLUMNS), y);
        return blend(
          legPlace(rows[0], index),
          [side * x, y, z],
          row === 0 ? 0 : smooth(share / 0.5 + 0.15)
        );
      };
      const legGrid = builder.addPatch(panel.leg, legPlace, side, outward);
      const hipGrid = builder.addPatch(panel.hip, hipPlace, side, outward);
      builder.sew(hipGrid[0], lastOf(legGrid), false);
      const waistRow = lastOf(panel.hip);
      let topRow = lastOf(hipGrid);
      let sideSeam = [...column(legGrid, 0), ...column(hipGrid, 0).slice(1)];
      let centerSeam = column(hipGrid, -1);
      const onWaist = (y: number, index: number): Vec3 => {
        const [x, , z] = onEllipse(waistRing, angleAt(index / COLUMNS), y);
        return [side * x, y, z];
      };
      if (yokeRows > 0) {
        const widths = [0, ...columnWidths(waistRow)];
        const across = widths.map((_, index) =>
          widths.slice(0, index + 1).reduce((sum, width) => sum + width, 0)
        );
        const rest = Array.from({ length: yokeRows + 1 }, (_, row) =>
          across.map((y, index): Vertex => [
            (lerp(yoke[0], yoke[1], index / COLUMNS) * row) / yokeRows,
            y,
          ])
        );
        const yokeGrid = builder.addPatch(
          rest,
          (row, index) => onWaist(lerp(yokeY, topY, row / yokeRows), index),
          side,
          outward
        );
        builder.sew(topRow, yokeGrid[0]);
        topRow = lastOf(yokeGrid);
        sideSeam = [...sideSeam.slice(0, -1), ...column(yokeGrid, 0)];
        centerSeam = [...centerSeam, ...column(yokeGrid, -1).slice(1)];
      }
      const height = bandHeight(waistbands, 40);
      const shareOfWaist = waistLength / 2 / (frontWaist + backWaist);
      const band = builder.addPatch(
        rectanglePatch(columnWidths(waistRow, shareOfWaist), height, BAND_ROWS),
        (row, index) => onWaist(topY + (height * row) / BAND_ROWS, index),
        side,
        outward
      );
      builder.sew(topRow, band[0]);
      band.forEach((line) => builder.pin(line));
      builder.markSeam(lastOf(band));
      return { legGrid, sideSeam, centerSeam, band, hipGrid };
    });
    const [frontFace, backFace] = faces;
    builder.sew(column(frontFace.legGrid, -1), column(backFace.legGrid, -1));
    builder.sew(frontFace.sideSeam, backFace.sideSeam);
    builder.sew(column(frontFace.band, 0), column(backFace.band, 0), false);
    builder.markSeam(frontFace.legGrid[0]);
    builder.markSeam(backFace.legGrid[0]);
    return faces;
  });
  const [right, left] = grids;
  right.forEach((face, index) => {
    builder.sew(face.centerSeam, left[index].centerSeam);
    builder.sew(column(face.band, -1), column(left[index].band, -1), false);
  });

  const legs = Array.from({ length: rows[0] + 1 }, (_, row) => ({
    y: averageHeight(first.front.leg[row]),
    ...legRing(row),
  }));
  const hips = shrink(
    [
      { y: crotchY, ...hipRing },
      { y: lerp(crotchY, topY, 0.5), ...hipRing },
      { y: topY, ...waistRing },
    ],
    0.93
  );
  const collide: Collider = (positions, offset, tag) => {
    const y = positions[offset + 1];
    if (y > crotchY + 25) {
      const { radiusX, radiusZ } = ringAt(hips, y);
      pushOutOfEllipse(positions, offset, 0, radiusX, radiusZ);
      return;
    }
    if (tag === 0) return;
    const row = legs.findIndex((ring) => ring.y >= y);
    const { center, radius } = row < 0 ? lastOf(legs) : legs[row];
    pushOutOfEllipse(
      positions,
      offset,
      tag * center,
      radius * 0.8,
      radius * 0.8
    );
    if (positions[offset] * tag < 3) positions[offset] = tag * 3;
  };
  return {
    mesh: builder.drape(collide, DRAPE_STEPS),
    measures: [
      { label: "Vòng cạp", millimeters: waistLength },
      { label: "Vòng ống", millimeters: legWidth(0) },
      { label: "Dài quần", millimeters: topY + bandHeight(waistbands, 40) },
    ],
    approximate: pieces.repaired,
  };
}

function narrowEndUp(outline: Outline): Outline {
  const low = widthAt(outline, 0.12);
  const high = widthAt(outline, 0.88);
  return high <= low ? outline : flipAlong(outline);
}

function edgeSlant(outline: Outline): Vertex {
  const [lowStart, highStart] = widthRangeAt(
    outline.points,
    outline.length * 0.1
  );
  const [lowEnd, highEnd] = widthRangeAt(outline.points, outline.length * 0.9);
  return [Math.abs(lowEnd - lowStart), Math.abs(highEnd - highStart)];
}

function outerSideFirst(outline: Outline): Outline {
  const [low, high] = edgeSlant(outline);
  return low >= high ? outline : flipAcross(outline);
}

function buildPanel({ points }: Outline, rows: number): Vertex[][] {
  const hemStart = indexOfMost(points, ([x, y]) => -x - y);
  const hemEnd = indexOfMost(points, ([x, y]) => y - x);
  const topStart = indexOfMost(points, ([x, y]) => x - y);
  const topEnd = indexOfMost(points, ([x, y]) => x + y);
  return fillPatch(
    pathBetween(points, hemEnd, hemStart).reverse(),
    pathBetween(points, topStart, topEnd),
    withoutNotches(pathBetween(points, hemStart, topStart)),
    withoutNotches(pathBetween(points, topEnd, hemEnd)).reverse(),
    rows,
    COLUMNS
  );
}

function buildSkirt(pieces: GarmentPieces): Built {
  const builder = new ClothBuilder();
  const place = (parts: NamedOutline[]) =>
    parts.map(({ outline }, index) => {
      const panel = outerSideFirst(narrowEndUp(outline));
      return parts.length > 1 && index % 2 === 1 ? flipAcross(panel) : panel;
    });
  const outlines = [...place(pieces.fronts), ...place(pieces.backs)];
  const height = Math.max(...outlines.map((outline) => outline.length));
  const rows = rowsFor(height);
  const panels = outlines.map((outline) => buildPanel(outline, rows));
  const ringLength = (row: number, count = panels.length) =>
    panels
      .slice(0, count)
      .reduce((sum, panel) => sum + rowWidth(panel[row]), 0);
  const startAngle = (row: number) =>
    Math.PI / 2 +
    (Math.PI * ringLength(row, pieces.fronts.length)) / ringLength(row);
  const profile = Array.from({ length: rows + 1 }, (_, row) => ({
    y: (height * row) / rows,
    ...ellipseFor(ringLength(row), HIP_RATIO),
  }));
  const bandSize =
    bandHeight(findBySize(pieces.others, WAISTBAND_NAME), 40) + 20;
  const angleOf = (panelIndex: number, row: number, index: number) => {
    const passed =
      ringLength(row, panelIndex) +
      rowWidth(panels[panelIndex][row]) * (index / COLUMNS);
    return startAngle(row) - (2 * Math.PI * passed) / ringLength(row);
  };
  const grids = panels.map((panel, panelIndex) => {
    const grid = builder.addPatch(panel, (row, index) =>
      onEllipse(profile[row], angleOf(panelIndex, row, index), profile[row].y)
    );
    const band = builder.addPatch(
      rectanglePatch(columnWidths(panel[rows]), bandSize, BAND_ROWS),
      (row, index) =>
        onEllipse(
          profile[rows],
          angleOf(panelIndex, rows, index),
          height + (bandSize * row) / BAND_ROWS
        )
    );
    builder.sew(grid[rows], band[0]);
    band.forEach((line) => builder.pin(line));
    builder.markSeam(lastOf(band));
    builder.markSeam(grid[0]);
    return { grid, band };
  });
  grids.forEach(({ grid, band }, index) => {
    const next = grids[(index + 1) % grids.length];
    builder.sew(column(grid, -1), column(next.grid, 0));
    builder.sew(column(band, -1), column(next.band, 0), false);
  });
  const body = shrink(profile, 0.86);
  return {
    mesh: builder.drape((positions, offset) => {
      const { radiusX, radiusZ } = ringAt(body, positions[offset + 1]);
      pushOutOfEllipse(positions, offset, 0, radiusX, radiusZ);
    }, DRAPE_STEPS),
    measures: [
      { label: "Vòng cạp", millimeters: ringLength(rows) },
      { label: "Vòng gấu", millimeters: ringLength(0) },
      { label: "Dài váy", millimeters: height + bandSize },
    ],
    approximate: false,
  };
}

function armpitHeight(outline: Outline): number {
  const samples = Array.from({ length: 101 }, (_, index) => {
    const x = (outline.length * index) / 100;
    return { x, range: widthRangeAt(outline.points, x) };
  });
  const lowest = Math.min(...samples.map(({ range }) => range[0]));
  const highest = Math.max(...samples.map(({ range }) => range[1]));
  const slack = outline.width * 0.04;
  const heights = [
    Math.max(
      ...samples
        .filter(({ range }) => range[0] <= lowest + slack)
        .map(({ x }) => x)
    ),
    Math.max(
      ...samples
        .filter(({ range }) => range[1] >= highest - slack)
        .map(({ x }) => x)
    ),
  ];
  return Math.max(outline.length * 0.12, Math.min(...heights));
}

function buildUpperPanel(outline: Outline, rows: Vertex, endWeight = 2) {
  const { points } = outline;
  const armpit = armpitHeight(outline);
  const hemStart = indexOfMost(points, ([x, y]) => -x - y);
  const hemEnd = indexOfMost(points, ([x, y]) => y - x);
  const topStart = indexOfMost(points, ([x, y]) => 2 * x - y);
  const topEnd = indexOfMost(points, ([x, y]) => endWeight * x + y);
  const above = ([x]: Vertex) => x >= armpit;
  const [lowStart, highStart] = splitAt(
    pathBetween(points, hemStart, topStart),
    above,
    armpit
  );
  const [lowEnd, highEnd] = splitAt(
    pathBetween(points, topEnd, hemEnd).reverse(),
    above,
    armpit
  );
  const crossing = [lastOf(lowStart), lastOf(lowEnd)];
  return {
    lower: fillPatch(
      pathBetween(points, hemEnd, hemStart).reverse(),
      crossing,
      lowStart,
      lowEnd,
      rows[0],
      COLUMNS
    ),
    upper: fillPatch(
      crossing,
      pathBetween(points, topStart, topEnd),
      highStart,
      highEnd,
      rows[1],
      COLUMNS
    ),
  };
}

function sleeveOutline(
  cuffWidth: number,
  topWidth: number,
  neckWidth: number,
  lowerLength: number,
  length: number
): Outline {
  const half = topWidth / 2;
  return toOutline([
    [0, half - cuffWidth / 2],
    [lowerLength, 0],
    [length, half - neckWidth / 2],
    [length, half + neckWidth / 2],
    [lowerLength, topWidth],
    [0, half + cuffWidth / 2],
  ]);
}

function extendBack(back: Outline, height: number, neckWidth: number): Outline {
  const { points, length, width } = back;
  const topStart = indexOfMost(points, ([x, y]) => 2 * x - y);
  const topEnd = indexOfMost(points, ([x, y]) => 2 * x + y);
  const middle = width / 2;
  return toOutline([
    ...pathBetween(points, topEnd, topStart),
    [length + height, middle - neckWidth / 2],
    [length + height, middle + neckWidth / 2],
  ]);
}

function longSide({ outline }: NamedOutline): number {
  return Math.max(outline.length, outline.width);
}

function shortSide({ outline }: NamedOutline): number {
  return Math.min(outline.length, outline.width);
}

function buildTop(pieces: GarmentPieces): Built {
  const builder = new ClothBuilder();
  const [collar] = findBySize(pieces.others, /^COLLAR/i).sort(
    (a, b) => longSide(b) - longSide(a)
  );
  const [cuff] = findBySize(pieces.others, /^CUFF/i);
  const [hem] = findBySize(pieces.others, /^HEM/i);
  const [yoke] = findBySize(pieces.others, YOKE_NAME);
  const [sleevePiece] = findBySize(pieces.others, /^(SLV|SLEEVE|TAY)/i).sort(
    (a, b) => shortSide(b) - shortSide(a)
  );
  let backOutline = narrowEndUp(pieces.backs[0].outline);
  if (yoke) {
    const neck = collar ? longSide(collar) * 0.36 : 180;
    backOutline = extendBack(backOutline, shortSide(yoke) * 0.62, neck);
  }
  const frontOutline = outerSideFirst(narrowEndUp(pieces.fronts[0].outline));
  const bodyRows: Vertex = [
    rowsFor(armpitHeight(backOutline)),
    rowsFor(backOutline.length - armpitHeight(backOutline)),
  ];
  const back = buildUpperPanel(backOutline, bodyRows);
  const front = buildUpperPanel(frontOutline, bodyRows, 1);
  const raglan =
    (lengthOf(column2(back.upper, 0)) + lengthOf(column2(front.upper, 0))) / 2;
  const wholeSleeve = shortSide(sleevePiece) > raglan;
  const cuffWidth = cuff ? longSide(cuff) : 300;
  const lowerLength = Math.max(110, longSide(sleevePiece) - raglan * 0.75);
  const sleeve = wholeSleeve
    ? narrowEndUp(sleevePiece.outline)
    : sleeveOutline(
        cuffWidth,
        cuffWidth * 1.3,
        90,
        lowerLength,
        lowerLength + raglan * 0.94
      );
  const sleeveRows: Vertex = [rowsFor(armpitHeight(sleeve)), bodyRows[1]];
  const arm = buildUpperPanel(sleeve, sleeveRows);

  const chest =
    rowWidth(lastOf(back.lower)) + 2 * rowWidth(lastOf(front.lower));
  const neckParts = {
    front: rowWidth(lastOf(front.upper)),
    sleeve: rowWidth(lastOf(arm.upper)),
    back: rowWidth(lastOf(back.upper)),
  };
  const sewnNeck = 2 * neckParts.front + 2 * neckParts.sleeve + neckParts.back;
  const neckLength = Math.min(
    sewnNeck,
    collar ? Math.max(longSide(collar), 420) : 620
  );
  const chestRing = ellipseFor(chest, CHEST_RATIO);
  const neckRing = ellipseFor(neckLength, 1.2);
  const armpitY = averageHeight(lastOf(back.lower));
  const reach = chestRing.radiusX - neckRing.radiusX;
  const neckY =
    armpitY +
    Math.sqrt(Math.max(raglan ** 2 - reach ** 2, (raglan * 0.5) ** 2));
  const bodyY = (row: number) => averageHeight(back.lower[row]);
  const lowerRing = (row: number) =>
    ellipseFor(
      rowWidth(back.lower[row]) + 2 * rowWidth(front.lower[row]),
      CHEST_RATIO
    );
  const sideAngle = (row: number) => {
    const share = rowWidth(front.lower[row]);
    const total = 2 * share + rowWidth(back.lower[row]);
    return Math.PI / 2 - (2 * Math.PI * share) / total;
  };
  const neckAngle = (length: number) =>
    Math.PI / 2 - (2 * Math.PI * length) / sewnNeck;
  const frontEnd = neckAngle(neckParts.front);
  const sleeveEnd = neckAngle(neckParts.front + neckParts.sleeve);
  const mirror = ([x, y, z]: Vec3, side: number): Vec3 => [x * side, y, z];
  const pitAngle = sideAngle(bodyRows[0]);
  const pit = onEllipse(chestRing, pitAngle, armpitY);
  const hemHeight = hem ? shortSide(hem) / 2 : 0;

  const backAngle = (side: number, share: number) =>
    lerp(side, -Math.PI - side, share);
  const backLower = builder.addPatch(back.lower, (row, index) =>
    onEllipse(
      lowerRing(row),
      backAngle(sideAngle(row), index / COLUMNS),
      bodyY(row)
    )
  );
  const backUpper = builder.addPatch(back.upper, (row, index) =>
    blend(
      onEllipse(chestRing, backAngle(pitAngle, index / COLUMNS), armpitY),
      onEllipse(neckRing, backAngle(sleeveEnd, index / COLUMNS), neckY),
      row / bodyRows[1]
    )
  );
  builder.sew(backUpper[0], lastOf(backLower), false);

  const armRadius = (row: number) => rowWidth(arm.lower[row]) / (2 * Math.PI);
  const armLength = averageHeight(lastOf(arm.lower));
  const topRadius = armRadius(sleeveRows[0]);
  const armStart: Vec3 = [
    pit[0] + -ARM_DIRECTION[1] * topRadius * 0.9,
    pit[1] + ARM_DIRECTION[0] * topRadius * 0.9,
    0,
  ];
  const armPlace = (row: number, index: number): Vec3 => {
    const angle = (2 * Math.PI * index) / COLUMNS;
    const radius = armRadius(row);
    const travelled = armLength * (1 - row / sleeveRows[0]);
    const inward = Math.cos(angle) * radius;
    return [
      armStart[0] + ARM_DIRECTION[0] * travelled + ARM_DIRECTION[1] * inward,
      armStart[1] + ARM_DIRECTION[1] * travelled - ARM_DIRECTION[0] * inward,
      Math.sin(angle) * radius,
    ];
  };

  const halves = [1, -1].map((side) => {
    const outward = side < 0;
    const frontLower = builder.addPatch(
      front.lower,
      (row, index) =>
        mirror(
          onEllipse(
            lowerRing(row),
            lerp(sideAngle(row), Math.PI / 2, index / COLUMNS),
            bodyY(Math.min(row, bodyRows[0]))
          ),
          side
        ),
      0,
      outward
    );
    const frontUpper = builder.addPatch(
      front.upper,
      (row, index) =>
        mirror(
          blend(
            onEllipse(
              chestRing,
              lerp(pitAngle, Math.PI / 2, index / COLUMNS),
              armpitY
            ),
            onEllipse(
              neckRing,
              lerp(frontEnd, Math.PI / 2, index / COLUMNS),
              neckY
            ),
            row / bodyRows[1]
          ),
          side
        ),
      0,
      outward
    );
    const armLower = builder.addPatch(
      arm.lower,
      (row, index) => mirror(armPlace(row, index), side),
      side,
      side > 0
    );
    const armUpper = builder.addPatch(
      arm.upper,
      (row, index) =>
        mirror(
          blend(
            armPlace(sleeveRows[0], index),
            onEllipse(
              neckRing,
              lerp(frontEnd, sleeveEnd, index / COLUMNS),
              neckY
            ),
            row / bodyRows[1]
          ),
          side
        ),
      0,
      side > 0
    );
    builder.sew(frontUpper[0], lastOf(frontLower), false);
    builder.sew(armUpper[0], lastOf(armLower), false);
    builder.sew(column(armLower, 0), column(armLower, -1));
    builder.sew(column(frontUpper, 0), column(armUpper, 0));
    const backColumn = side > 0 ? 0 : -1;
    builder.sew(column(backUpper, backColumn), column(armUpper, -1));
    builder.sew(column(frontLower, 0), column(backLower, backColumn));
    builder.pin(lastOf(frontUpper));
    builder.pin(lastOf(armUpper));
    builder.markSeam(armLower[0]);
    builder.markSeam(frontLower[0]);
    return { frontLower, frontUpper, armUpper };
  });
  const [right, left] = halves;
  builder.sew(column(right.frontLower, -1), column(left.frontLower, -1));
  builder.sew(column(right.frontUpper, -1), column(left.frontUpper, -1));
  builder.pin(lastOf(backUpper));
  builder.markSeam(backLower[0]);
  [
    backUpper,
    right.frontUpper,
    left.frontUpper,
    right.armUpper,
    left.armUpper,
  ].forEach((grid) => builder.markSeam(lastOf(grid)));
  if (collar)
    addCollar(builder, neckRing, neckY, bandHeight([collar], 45), neckLength);

  const body = shrink(
    [
      ...Array.from({ length: bodyRows[0] + 1 }, (_, row) => ({
        y: bodyY(row),
        ...lowerRing(row),
      })),
      { y: neckY, ...neckRing },
    ],
    0.88
  );
  const collide: Collider = (positions, offset, tag) => {
    if (tag === 0) {
      const { radiusX, radiusZ } = ringAt(body, positions[offset + 1]);
      pushOutOfEllipse(positions, offset, 0, radiusX, radiusZ);
      return;
    }
    const dx = positions[offset] * tag - armStart[0];
    const dy = positions[offset + 1] - armStart[1];
    const along = dx * ARM_DIRECTION[0] + dy * ARM_DIRECTION[1];
    const share = Math.min(1, Math.max(0, 1 - along / armLength));
    const radius = armRadius(Math.round(share * sleeveRows[0])) * 0.72;
    const across = dx * ARM_DIRECTION[1] - dy * ARM_DIRECTION[0];
    const depth = Math.hypot(across, positions[offset + 2]);
    if (depth >= radius || depth < 1e-6) return;
    const push = (across * radius) / depth - across;
    positions[offset] += tag * push * ARM_DIRECTION[1];
    positions[offset + 1] -= push * ARM_DIRECTION[0];
    positions[offset + 2] *= radius / depth;
  };
  return {
    mesh: builder.drape(collide, DRAPE_STEPS),
    measures: [
      { label: "Vòng ngực", millimeters: chest },
      {
        label: "Vòng gấu",
        millimeters: rowWidth(back.lower[0]) + 2 * rowWidth(front.lower[0]),
      },
      { label: "Dài thân sau", millimeters: backOutline.length + hemHeight },
    ],
    approximate: !wholeSleeve || yoke !== undefined,
  };
}

function column2(grid: Vertex[][], index: number): Vertex[] {
  return grid.map((row) => row[index]);
}

function addCollar(
  builder: ClothBuilder,
  ring: Omit<Ring, "y">,
  y: number,
  height: number,
  length: number
) {
  const steps = COLUMNS * 4;
  const grid = builder.addPatch(
    rectanglePatch(
      new Array<number>(steps).fill(length / steps),
      height,
      BAND_ROWS
    ),
    (row, index) => {
      const spread = 1 - 0.06 * (row / BAND_ROWS);
      return onEllipse(
        { radiusX: ring.radiusX * spread, radiusZ: ring.radiusZ * spread },
        Math.PI / 2 - (2 * Math.PI * index) / steps,
        y + (height * row) / BAND_ROWS
      );
    }
  );
  grid.forEach((line) => builder.pin(line));
  builder.sew(column(grid, 0), column(grid, -1));
  builder.markSeam(lastOf(grid));
}

function buildBag(pieces: GarmentPieces): Built {
  const builder = new ClothBuilder();
  const [{ outline }] = pieces.fronts;
  const middleWidth = widthAt(outline, 0.5);
  const width = widthAt(outline, 0.2);
  const depth = Math.max(40, width - middleWidth);
  const height = (outline.length - depth) / 2;
  const rows = rowsFor(height);
  const bottom = width - depth;
  const steps = COLUMNS * 4;
  const corner = (share: number): Vertex => {
    const passed =
      ((share % 1) * 2 * (bottom + depth) + bottom / 2) % (2 * width);
    if (passed < bottom) return [passed - bottom / 2, depth / 2];
    if (passed < bottom + depth) {
      return [bottom / 2, depth / 2 - (passed - bottom)];
    }
    if (passed < 2 * bottom + depth) {
      return [bottom / 2 - (passed - bottom - depth), -depth / 2];
    }
    return [-bottom / 2, -depth / 2 + (passed - 2 * bottom - depth)];
  };
  const wall = builder.addPatch(
    rectanglePatch(
      new Array<number>(steps).fill((2 * width) / steps),
      height,
      rows
    ),
    (row, index) => {
      const [x, z] = corner(index / steps);
      return [x, (height * row) / rows, z];
    }
  );
  builder.sew(column(wall, 0), column(wall, -1), false);
  builder.markSeam(lastOf(wall));
  builder.markSeam(wall[0]);
  builder.addPatch(
    rectanglePatch(new Array<number>(COLUMNS).fill(bottom / COLUMNS), depth, 4),
    (row, index) => [
      bottom * (index / COLUMNS - 0.5),
      0,
      depth * (row / 4 - 0.5),
    ]
  );
  const [strap] = findBySize(pieces.others, /^(DAY|STRAP|QUAI)/i);
  const strapWidth = Math.min(shortSide(strap), 40);
  const strapLength = longSide(strap) / 2;
  const spread = bottom * 0.25;
  const rise = Math.max(60, (strapLength - spread) / 2);
  [1, -1].forEach((side) => {
    const ribbon = builder.addPatch(
      rectanglePatch([strapWidth], strapLength, steps),
      (row, index) => {
        const angle = (Math.PI * row) / steps;
        const inner = spread - strapWidth / 2 + strapWidth * index;
        return [
          -Math.cos(angle) * inner,
          height - 40 + Math.sin(angle) * (rise + strapWidth * index),
          side * (depth / 2 + 2),
        ];
      }
    );
    builder.markSeam(column(ribbon, 0));
    builder.markSeam(column(ribbon, -1));
  });
  return {
    mesh: builder.drape(() => undefined, 0),
    measures: [
      { label: "Rộng đáy", millimeters: bottom },
      { label: "Sâu đáy", millimeters: depth },
      { label: "Cao túi", millimeters: height },
    ],
    approximate: false,
  };
}

const BUILDERS: Record<GarmentKind, (pieces: GarmentPieces) => Built> = {
  pants: buildPants,
  skirt: buildSkirt,
  top: buildTop,
  bag: buildBag,
};

export function simulateGarment(data: OrderData, size: string): Garment | null {
  const pieces = sortGarmentPieces(data, size);
  if (!pieces) return null;
  const built = BUILDERS[pieces.kind](pieces);
  const isStable = built.mesh.positions.every(Number.isFinite);
  return isStable ? { size, kind: pieces.kind, ...built } : null;
}
