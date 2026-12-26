import {
  CutOrder,
  CutPlan,
  Marker,
  MarkerPlacement,
  PlanResult,
  PlanSettings,
} from "../types/cutting";
import { boundsOf } from "./cutGeometry";
import {
  DIRECTION_OPTIONS,
  formatNumber,
  inspectPlan,
  listIndicators,
  listLimits,
  markerFabricMeters,
  measurePlan,
  orderedSizes,
  toResultFile,
} from "./cutPlan";

const SIZE_COLORS: Record<string, string> = {
  S: "#3b82f6",
  M: "#f59e0b",
  L: "#10b981",
  XL: "#8b5cf6",
  XS: "#06b6d4",
  XXL: "#ef4444",
  "2XL": "#ef4444",
  XXXL: "#ec4899",
  "3XL": "#ec4899",
};
const OTHER_SIZE_COLORS = [
  "#3b82f6",
  "#f59e0b",
  "#10b981",
  "#8b5cf6",
  "#ef4444",
  "#06b6d4",
  "#ec4899",
  "#84cc16",
  "#a16207",
];
const MAX_LABEL_SIZE = 34;
const MIN_LABEL_SIZE = 12;
const REPORT_STYLE = `
body { font: 14px/1.4 Inter, system-ui, sans-serif; color: #000; margin: 32px; }
h1 { font-size: 28px; font-weight: 500; margin: 0 0 4px; }
h2 { font-size: 18px; font-weight: 500; margin: 28px 0 8px; }
table { border-collapse: collapse; width: 100%; }
th, td { text-align: right; padding: 6px 8px; border-bottom: 1px solid #cecccc; }
th:first-child, td:first-child { text-align: left; }
section { break-inside: avoid; }
svg { max-width: 100%; max-height: 60mm; width: auto; height: auto; background: #f4f4f4; }
button { font: inherit; padding: 10px 20px; border: 0; border-radius: 9999px; background: #000; color: #fff; }
@media print { button { display: none; } body { margin: 0; } }
@page { size: A4 landscape; margin: 12mm; }
`;

export function colorOfSize(size: string): string {
  const known = SIZE_COLORS[size];
  if (known) return known;
  const digits = /\d+/.exec(size);
  const rank = digits
    ? Number(digits[0])
    : [...size].reduce((sum, letter) => sum + letter.charCodeAt(0), 0);
  return OTHER_SIZE_COLORS[rank % OTHER_SIZE_COLORS.length];
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function pieceLabel(placement: MarkerPlacement) {
  const { minX, minY, maxX, maxY } = boundsOf(placement.vertices);
  const arrow = placement.angle === 180 ? "←" : "→";
  const text = `${placement.locked ? "● " : ""}${placement.piece_id} ${placement.size} ${arrow}`;
  return {
    text,
    x: (minX + maxX) / 2,
    y: (minY + maxY) / 2,
    fontSize: Math.min(
      MAX_LABEL_SIZE,
      Math.max(MIN_LABEL_SIZE, (maxX - minX) / text.length)
    ),
  };
}

export function markerSvg(
  marker: Marker,
  width: number,
  lengthMm: number
): string {
  const shapes = marker.placements.map((placement) => {
    const points = placement.vertices
      .map(([x, y]) => `${x.toFixed(2)},${(width - y).toFixed(2)}`)
      .join(" ");
    const color = colorOfSize(placement.size);
    const { text, x, y, fontSize } = pieceLabel(placement);
    return `<polygon points="${points}" fill="${color}" fill-opacity="0.3" stroke="${color}" stroke-width="3"/><text x="${x}" y="${width - y}" font-size="${fontSize.toFixed(1)}" text-anchor="middle" dominant-baseline="middle" font-family="sans-serif">${escapeHtml(text)}</text>`;
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${lengthMm.toFixed(2)} ${width}">${shapes.join("")}</svg>`;
}

function tableOf(header: string[], rows: string[][]): string {
  const cells = (tag: string, values: string[]) =>
    `<tr>${values.map((value) => `<${tag}>${escapeHtml(value)}</${tag}>`).join("")}</tr>`;
  return `<table><thead>${cells("th", header)}</thead><tbody>${rows.map((row) => cells("td", row)).join("")}</tbody></table>`;
}

export function buildReport(
  order: CutOrder,
  result: PlanResult,
  plan: CutPlan
): string {
  const { data } = order;
  const sizes = orderedSizes(data.order);
  const figures = measurePlan(plan, data.W);
  const directionLabel = DIRECTION_OPTIONS.find(
    (option) => option.value === result.settings.direction
  )?.label;
  const setEntries =
    result.settings.direction === "per-set"
      ? Object.entries(result.settings.setDirections ?? {}).sort(
          (a, b) => Number(a[0]) - Number(b[0])
        )
      : [];
  const direction =
    setEntries.length > 0
      ? `${directionLabel} (${setEntries.map(([id, angle]) => `Bộ ${id}: ${angle}°`).join(", ")})`
      : directionLabel;
  const markerRows = plan.markers.map((marker, index) => [
    `Sơ đồ ${marker.marker_id}`,
    ...sizes.map((size) => String(marker.counts[size] ?? 0)),
    marker.spreads.join(" + "),
    String(marker.spreads.length),
    formatNumber(figures.markers[index].lengthMm / 1000, 2),
    formatNumber(markerFabricMeters(figures.markers[index]), 2),
    formatNumber(figures.markers[index].efficiency, 2),
  ]);
  const totalRow = [
    "Tổng",
    ...sizes.map(() => ""),
    "",
    String(figures.spreadCount),
    "",
    formatNumber(figures.fabricMeters, 2),
    formatNumber(figures.efficiency, 2),
  ];
  const drawings = plan.markers.map((marker, index) => {
    const { lengthMm, efficiency } = figures.markers[index];
    return `<section><h2>Sơ đồ ${marker.marker_id}: dài ${formatNumber(lengthMm / 1000, 2)} m, hiệu suất ${formatNumber(efficiency, 2)} %</h2>${markerSvg(marker, data.W, lengthMm)}</section>`;
  });
  const gap = result.settings.minGapMm ?? 0;
  const gapNote =
    gap > 0
      ? ` Khoảng tối thiểu giữa 2 tấm vải: ${formatNumber(gap, Number.isInteger(gap) ? 0 : 1)} mm.`
      : "";
  return `<!doctype html><html lang="vi"><head><meta charset="utf-8"><title>Cutting Plan ${escapeHtml(order.title)}</title><style>${REPORT_STYLE}</style></head><body>
<h1>Kế hoạch cắt ${escapeHtml(order.title)}</h1>
<p>${order.customer ? `Khách hàng: ${escapeHtml(order.customer)}. ` : ""}Khổ vải ${formatNumber(data.W)} mm. Chiều hướng: ${direction}.${gapNote} Phương án: ${escapeHtml(plan.name)}.</p>
<button onclick="print()">In hoặc lưu PDF</button>
<h2>Đơn hàng</h2>${tableOf(
    ["Cỡ", ...sizes, "Tổng"],
    [
      [
        "Đặt hàng",
        ...sizes.map((size) => formatNumber(data.order[size])),
        formatNumber(sizes.reduce((sum, size) => sum + data.order[size], 0)),
      ],
      [
        "Cắt được",
        ...sizes.map((size) => formatNumber(figures.produced[size] ?? 0)),
        formatNumber(figures.productCount),
      ],
    ]
  )}
<h2>Kế hoạch cắt</h2>${tableOf(["Sơ đồ", ...sizes, "Số lớp từng bàn", "Số bàn", "Dài (m)", "Vải dùng (m)", "Hiệu suất (%)"], [...markerRows, totalRow])}
<h2>Giá trị đề xuất</h2>${tableOf(
    ["Giới hạn", "Giá trị", "Nguồn"],
    listLimits(result.settings, figures).map(({ label, value, source }) => [
      label,
      value,
      source,
    ])
  )}
<h2>Chỉ tiêu</h2>${tableOf(
    ["Chỉ tiêu", "Giá trị"],
    listIndicators(plan, figures, result.elapsedSec).map(
      ({ label, values }) => [label, values.join("; ")]
    )
  )}
${drawings.join("")}
</body></html>`;
}

function fileNameOf(title: string): string {
  return title.replace(/[\\/:*?"<>|\s]+/g, "_");
}

export function downloadFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function downloadResult(order: CutOrder, plan: CutPlan, settings: PlanSettings) {
  if (inspectPlan(plan, order.data, settings).length) return;
  const suffix = settings.mode === "marker" ? "mot-so-do" : "ket-qua";
  downloadFile(
    `${fileNameOf(order.title)}_${suffix}.json`,
    JSON.stringify(toResultFile(plan)),
    "application/json"
  );
}

export function downloadReport(
  order: CutOrder,
  result: PlanResult,
  plan: CutPlan
) {
  if (inspectPlan(plan, order.data, result.settings).length) return;
  downloadFile(
    `${fileNameOf(order.title)}_cutting-plan.html`,
    buildReport(order, result, plan),
    "text/html"
  );
}

export function downloadMarker(
  order: CutOrder,
  marker: Marker,
  lengthMm: number
) {
  downloadFile(
    `${fileNameOf(order.title)}_so-do-${marker.marker_id}.svg`,
    markerSvg(marker, order.data.W, lengthMm),
    "image/svg+xml"
  );
}
