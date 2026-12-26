import {
  CutOrder,
  Direction,
  OrderData,
  PieceAngle,
  PlanSettings,
  SizeCounts,
} from "../types/cutting";
import {
  formatNumber,
  listSetSlots,
  MAX_LAYERS_PER_SPREAD,
  MAX_TABLE_LENGTH_MM,
  sortSizes,
  sumOf,
} from "./cutPlan";
import { buildXlsxBytes, CellValue, readXlsxRows } from "./excelWorkbook";

export interface ExcelImportResult {
  title?: string;
  customer?: string;
  widthMm?: number;
  orderCounts?: SizeCounts;
  settingsPatch: Partial<PlanSettings>;
  warnings: string[];
  appliedCount: number;
}

const XLSX_MIME =
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function normalizeLabel(value: CellValue | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
}

function asText(value: CellValue | undefined): string {
  if (value === null || value === undefined) return "";
  return String(value).trim();
}

function isBlankRow(row: CellValue[]): boolean {
  return row.every((cell) => asText(cell) === "");
}

function parsePositiveNumber(value: CellValue | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value > 0 ? value : null;
  }
  const text = asText(value).replace(",", ".");
  if (!text) return null;
  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric > 0 ? numeric : null;
}

function parseNonNegativeNumber(
  value: CellValue | undefined
): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  const text = asText(value).replace(",", ".");
  if (!text) return null;
  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric >= 0 ? numeric : null;
}

function parseNonNegativeInt(value: CellValue | undefined): number | null {
  if (typeof value === "number") {
    return Number.isFinite(value) && value >= 0 && Number.isInteger(value)
      ? value
      : null;
  }
  const text = asText(value);
  if (!text) return null;
  const numeric = Number(text);
  return Number.isFinite(numeric) && numeric >= 0 && Number.isInteger(numeric)
    ? numeric
    : null;
}

function parsePositiveInt(value: CellValue | undefined): number | null {
  const n = parseNonNegativeInt(value);
  return n !== null && n > 0 ? n : null;
}

function parseOptionalInt(
  value: CellValue | undefined,
  label: string,
  warnings: string[]
): number | null | undefined {
  const text = normalizeLabel(value);
  if (!text || text === "tu de xuat" || text === "auto" || text === "-") {
    return null;
  }
  const n = parsePositiveInt(value);
  if (n === null) {
    warnings.push(`Bỏ qua "${label}": giá trị "${asText(value)}" phải là số nguyên dương`);
    return undefined;
  }
  return n;
}

function parseTimeLimitSec(
  label: string,
  value: CellValue | undefined
): number | null {
  const labelUnitMultiplier =
    label.includes("gio") || label.includes("hour")
      ? 3600
      : label.includes("phut") || label.includes("min")
        ? 60
        : 1;

  if (typeof value === "number") {
    if (!Number.isFinite(value) || value <= 0) return null;
    return Math.max(1, Math.round(value * labelUnitMultiplier));
  }
  const text = normalizeLabel(value).replace(",", ".");
  if (!text) return null;
  const match = /^(\d+(?:\.\d+)?)\s*(gio|hour|hr|h|phut|min|m|giay|sec|s)?$/.exec(
    text
  );
  if (!match) return null;
  const amount = Number(match[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = match[2];
  const multiplier =
    unit && ["gio", "hour", "hr", "h"].includes(unit)
      ? 3600
      : unit && ["phut", "min", "m"].includes(unit)
        ? 60
        : unit
          ? 1
          : labelUnitMultiplier;
  return Math.max(1, Math.round(amount * multiplier));
}

function parseRunUntil(value: CellValue | undefined): string | null | undefined {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || value < 0 || value >= 1) return undefined;
    const totalMinutes = Math.round(value * 1440) % 1440;
    const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
    const mm = String(totalMinutes % 60).padStart(2, "0");
    return `${hh}:${mm}`;
  }
  const text = normalizeLabel(value);
  if (!text || text === "khong" || text === "tat" || text === "-") return null;
  const match = /^(\d{1,2})\s*[:h]\s*(\d{2})(?::\d{2})?$/.exec(text);
  if (!match) return undefined;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour < 0 || hour > 23 || minute < 0 || minute > 59) return undefined;
  return `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`;
}

function parseMode(value: CellValue | undefined): "plan" | "marker" | undefined {
  const text = normalizeLabel(value);
  if (
    text === "plan" ||
    text.includes("tu dong") ||
    text.includes("ke hoach")
  ) {
    return "plan";
  }
  if (
    text === "marker" ||
    text.includes("1 so do") ||
    text.includes("mot so do") ||
    text.includes("ti le")
  ) {
    return "marker";
  }
  return undefined;
}

function parseDirection(value: CellValue | undefined): Direction | undefined {
  const text = normalizeLabel(value);
  if (
    text === "one-way" ||
    text === "oneway" ||
    text.includes("tat ca 1 chieu") ||
    text.includes("1 chieu") && !text.includes("moi bo")
  ) {
    return "one-way";
  }
  if (
    text === "per-set" ||
    text === "perset" ||
    text.includes("moi bo") ||
    text.includes("theo bo")
  ) {
    return "per-set";
  }
  if (text === "free" || text.includes("tu do")) {
    return "free";
  }
  return undefined;
}

function parseAngle(
  value: CellValue | undefined
): PieceAngle | null | undefined {
  if (typeof value === "number") {
    if (value === 0) return 0;
    if (value === 180) return 180;
    return undefined;
  }
  const text = normalizeLabel(value).replace(/°/g, "");
  if (!text || text === "tu dong" || text === "auto" || text === "-") {
    return null;
  }
  if (text === "0" || text.includes("thuan") || text.includes("xuoi")) return 0;
  if (text === "180" || text.includes("nguoc")) return 180;
  return undefined;
}

function pieceHeight(vertices: [number, number][]): number {
  let minY = Infinity;
  let maxY = -Infinity;
  for (const [, y] of vertices) {
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  return maxY - minY;
}

export function buildOrderExcelTemplate(
  order: CutOrder,
  settings: PlanSettings
): Uint8Array {
  const sizes = sortSizes(Object.keys(order.data.order));
  const setSlots = listSetSlots(order.data, settings);
  const rows: CellValue[][] = [
    ["Thông số", "Giá trị", "Ghi chú"],
    ["Tên đơn", order.title, "Tùy chọn"],
    ["Khách hàng", order.customer, "Tùy chọn"],
    ["Khổ vải (mm)", order.data.W, "Số dương (mm)"],
    [],
    ["Chế độ", settings.mode, "plan hoặc marker"],
    ["Thời gian chạy / tệp (giây)", settings.timeLimitSec, "Số nguyên dương (hoặc đổi thành phút)"],
    ["Hẹn giờ chạy tới (HH:MM)", settings.runUntil ?? "", "Ví dụ 07:00; để trống nếu chạy theo giây"],
    ["Hướng giác", settings.direction, "one-way, per-set hoặc free"],
    ["Số lớp tối đa mỗi bàn", settings.maxLayers ?? "", `Để trống = tự đề xuất (tối đa ${MAX_LAYERS_PER_SPREAD})`],
    ["Số bộ tối đa mỗi sơ đồ", settings.maxSets ?? "", "Để trống = tự đề xuất"],
    ["Chiều dài bàn cắt (mm)", settings.maxLength ?? "", `Để trống = tự đề xuất (tối đa ${formatNumber(MAX_TABLE_LENGTH_MM)})`],
    ["Khoảng tối thiểu giữa 2 tấm vải (mm)", settings.minGapMm, "Số không âm (mm), mặc định 0"],
    [],
  ];
  const sizeHeaderIndex = rows.length;
  rows.push(["Cỡ", "Số lượng đặt", "Tỉ lệ sơ đồ"]);
  for (const size of sizes) {
    rows.push([
      size,
      order.data.order[size] ?? 0,
      settings.ratio?.[size] ?? "",
    ]);
  }
  rows.push([]);
  const setHeaderIndex = rows.length;
  rows.push(["Bộ", "Chiều (0/180)", "Ghi chú"]);
  for (const slot of setSlots) {
    const angle = settings.setDirections?.[String(slot.setId)];
    rows.push([
      `Bộ ${slot.setId}`,
      angle !== undefined ? angle : "",
      "0, 180 hoặc để trống (tự động)",
    ]);
  }
  return buildXlsxBytes("ThongSoCat", rows, [0, sizeHeaderIndex, setHeaderIndex]);
}

export function downloadOrderExcelTemplate(
  order: CutOrder,
  settings: PlanSettings
): void {
  const bytes = buildOrderExcelTemplate(order, settings);
  const safeTitle = order.title.replace(/[\\/:*?"<>|\s]+/g, "_");
  const blob = new Blob([bytes.slice()], { type: XLSX_MIME });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = `${safeTitle}_thong-so-cat.xlsx`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function parseOrderExcelRows(
  rows: CellValue[][],
  currentData: OrderData,
  currentSettings: PlanSettings
): ExcelImportResult {
  const warnings: string[] = [];
  const settingsPatch: Partial<PlanSettings> = {};
  const availableSizes = new Map<string, string>();
  for (const piece of currentData.pieces) {
    availableSizes.set(piece.size.toLowerCase(), piece.size);
  }
  for (const size of Object.keys(currentData.order)) {
    if (!availableSizes.has(size.toLowerCase())) {
      availableSizes.set(size.toLowerCase(), size);
    }
  }
  const knownPieceIds = new Set(currentData.pieces.map((piece) => piece.id));
  const pieceIdByLower = new Map<string, string>(
    [...knownPieceIds].map((id) => [id.toLowerCase(), id])
  );

  let title: string | undefined;
  let customer: string | undefined;
  let widthMm: number | undefined;
  const orderUpdates: SizeCounts = {};
  let hasOrderUpdates = false;
  const ratioUpdates: SizeCounts = {};
  let hasRatioUpdates = false;
  const setDirections: Record<string, PieceAngle> = {};
  let hasSetDirections = false;
  const rotations: Record<string, PieceAngle> = {};
  let hasRotations = false;
  let appliedCount = 0;

  let section: "kv" | "sizes" | "sets" | "pieces" = "kv";

  for (const row of rows) {
    if (isBlankRow(row)) {
      section = "kv";
      continue;
    }
    const rawKey = asText(row[0]);
    const key = normalizeLabel(row[0]);
    const value = row[1];
    const third = row[2];

    if (
      (key === "co" || key === "size") &&
      (normalizeLabel(value).includes("so luong") ||
        normalizeLabel(value).includes("quantity") ||
        normalizeLabel(value).includes("order"))
    ) {
      section = "sizes";
      continue;
    }
    if (
      (key === "bo" || key === "set") &&
      (normalizeLabel(value).includes("chieu") ||
        normalizeLabel(value).includes("goc") ||
        normalizeLabel(value).includes("angle") ||
        normalizeLabel(value).includes("direction"))
    ) {
      section = "sets";
      continue;
    }
    if (
      (key === "chi tiet" || key === "piece") &&
      (normalizeLabel(value).includes("goc") ||
        normalizeLabel(value).includes("angle"))
    ) {
      section = "pieces";
      continue;
    }
    if (key === "thong so" && normalizeLabel(value) === "gia tri") {
      section = "kv";
      continue;
    }

    if (section === "sizes") {
      const matched = availableSizes.get(rawKey.toLowerCase());
      if (!matched) {
        warnings.push(`Bỏ qua cỡ "${rawKey}": không có trong bộ rập của đơn`);
        continue;
      }
      const hasPiece = currentData.pieces.some((piece) => piece.size === matched);
      if (asText(value) !== "") {
        const count = parseNonNegativeInt(value);
        if (count === null) {
          warnings.push(`Bỏ qua số lượng cỡ ${matched}: "${asText(value)}" không hợp lệ`);
        } else if (count > 0 && !hasPiece) {
          warnings.push(`Bỏ qua cỡ ${matched}: chưa có rập cho cỡ này`);
        } else {
          orderUpdates[matched] = count;
          hasOrderUpdates = true;
          appliedCount += 1;
        }
      }
      if (asText(third) !== "") {
        const ratioVal = parseNonNegativeInt(third);
        if (ratioVal === null) {
          warnings.push(`Bỏ qua tỉ lệ cỡ ${matched}: "${asText(third)}" không hợp lệ`);
        } else {
          ratioUpdates[matched] = ratioVal;
          hasRatioUpdates = true;
          appliedCount += 1;
        }
      }
      continue;
    }

    if (section === "sets") {
      const setMatch = /^(?:bo|set)\s*(\d+)$|^(\d+)$/.exec(key);
      if (!setMatch) {
        warnings.push(`Bỏ qua dòng bộ "${rawKey}" không hợp lệ`);
        continue;
      }
      const setId = Number(setMatch[1] ?? setMatch[2]);
      if (!Number.isInteger(setId) || setId < 1) continue;
      const angle = parseAngle(value);
      if (angle === undefined) {
        warnings.push(`Bỏ qua chiều Bộ ${setId}: "${asText(value)}" phải là 0 hoặc 180`);
      } else {
        hasSetDirections = true;
        if (angle !== null) setDirections[String(setId)] = angle;
        appliedCount += 1;
      }
      continue;
    }

    if (section === "pieces") {
      const matchedPiece = pieceIdByLower.get(rawKey.toLowerCase());
      if (!matchedPiece) {
        warnings.push(`Bỏ qua chi tiết "${rawKey}": không có trong bộ rập`);
        continue;
      }
      const angle = parseAngle(value);
      if (angle === undefined) {
        warnings.push(`Bỏ qua góc ${matchedPiece}: "${asText(value)}" phải là 0 hoặc 180`);
      } else {
        hasRotations = true;
        if (angle !== null) rotations[matchedPiece] = angle;
        appliedCount += 1;
      }
      continue;
    }

    const setInlineMatch = /^(?:bo|set)\s*(\d+)$/.exec(key);
    if (setInlineMatch) {
      const setId = Number(setInlineMatch[1]);
      const angle = parseAngle(value);
      if (angle === undefined) {
        warnings.push(`Bỏ qua chiều Bộ ${setId}: "${asText(value)}" phải là 0 hoặc 180`);
      } else {
        hasSetDirections = true;
        if (angle !== null) setDirections[String(setId)] = angle;
        appliedCount += 1;
      }
      continue;
    }

    if (key === "ten don" || key === "order title" || key === "title") {
      const text = asText(value);
      if (text) {
        title = text;
        appliedCount += 1;
      }
      continue;
    }
    if (key === "khach hang" || key === "customer") {
      customer = asText(value);
      appliedCount += 1;
      continue;
    }
    if (
      key.startsWith("kho vai") ||
      key.startsWith("fabric width") ||
      key === "w"
    ) {
      const parsed = parsePositiveNumber(value);
      if (parsed === null) {
        warnings.push(`Bỏ qua khổ vải "${asText(value)}": phải là số dương`);
      } else {
        const widest = Math.max(
          0,
          ...currentData.pieces.map((piece) => pieceHeight(piece.vertices))
        );
        if (widest > parsed + 1e-6) {
          throw new Error(
            `Khổ vải ${parsed} mm nhỏ hơn chi tiết rộng nhất (${Math.ceil(widest)} mm)`
          );
        }
        widthMm = parsed;
        appliedCount += 1;
      }
      continue;
    }
    if (key === "che do" || key === "mode") {
      const parsed = parseMode(value);
      if (!parsed) {
        warnings.push(`Bỏ qua chế độ "${asText(value)}": dùng plan hoặc marker`);
      } else {
        settingsPatch.mode = parsed;
        appliedCount += 1;
      }
      continue;
    }
    if (
      key.startsWith("thoi gian") ||
      key.startsWith("time limit")
    ) {
      const seconds = parseTimeLimitSec(key, value);
      if (seconds === null) {
        warnings.push(`Bỏ qua thời gian "${asText(value)}": phải lớn hơn 0`);
      } else {
        settingsPatch.timeLimitSec = seconds;
        appliedCount += 1;
      }
      continue;
    }
    if (
      key.startsWith("hen gio") ||
      key.startsWith("chay toi") ||
      key.startsWith("run until")
    ) {
      const runUntil = parseRunUntil(value);
      if (runUntil === undefined) {
        warnings.push(`Bỏ qua hẹn giờ "${asText(value)}": dùng định dạng HH:MM`);
      } else {
        settingsPatch.runUntil = runUntil;
        appliedCount += 1;
      }
      continue;
    }
    if (key.startsWith("huong giac") || key === "direction") {
      const direction = parseDirection(value);
      if (!direction) {
        warnings.push(`Bỏ qua hướng giác "${asText(value)}": dùng one-way, per-set hoặc free`);
      } else {
        settingsPatch.direction = direction;
        appliedCount += 1;
      }
      continue;
    }
    if (key.startsWith("so lop toi da") || key === "max layers") {
      const parsed = parseOptionalInt(value, rawKey, warnings);
      if (parsed !== undefined) {
        if (parsed !== null && parsed > MAX_LAYERS_PER_SPREAD) {
          warnings.push(
            `Bỏ qua số lớp tối đa "${asText(value)}": tối đa ${MAX_LAYERS_PER_SPREAD} lớp`
          );
        } else {
          settingsPatch.maxLayers = parsed;
          appliedCount += 1;
        }
      }
      continue;
    }
    if (key.startsWith("so bo toi da") || key === "max sets") {
      const parsed = parseOptionalInt(value, rawKey, warnings);
      if (parsed !== undefined) {
        settingsPatch.maxSets = parsed;
        appliedCount += 1;
      }
      continue;
    }
    if (
      key.startsWith("chieu dai ban") ||
      key.startsWith("dai ban") ||
      key === "max length"
    ) {
      const text = normalizeLabel(value);
      if (!text || text === "tu de xuat" || text === "auto" || text === "-") {
        settingsPatch.maxLength = null;
        appliedCount += 1;
      } else {
        const parsed = parsePositiveNumber(value);
        if (parsed === null) {
          warnings.push(`Bỏ qua chiều dài bàn "${asText(value)}": phải là số dương`);
        } else if (parsed > MAX_TABLE_LENGTH_MM) {
          warnings.push(
            `Bỏ qua chiều dài bàn "${asText(value)}": tối đa ${formatNumber(MAX_TABLE_LENGTH_MM)} mm`
          );
        } else {
          settingsPatch.maxLength = parsed;
          appliedCount += 1;
        }
      }
      continue;
    }

    if (
      key.startsWith("khoang toi thieu") ||
      key.startsWith("khoang cach toi thieu") ||
      key.startsWith("khoang ho") ||
      key.startsWith("min gap") ||
      key.startsWith("spacing")
    ) {
      const text = normalizeLabel(value);
      if (!text || text === "-") {
        settingsPatch.minGapMm = 0;
        appliedCount += 1;
      } else {
        const parsed = parseNonNegativeNumber(value);
        if (parsed === null) {
          warnings.push(`Bỏ qua "${rawKey}": giá trị "${asText(value)}" phải là số không âm`);
        } else {
          settingsPatch.minGapMm = parsed;
          appliedCount += 1;
        }
      }
      continue;
    }

    const pieceMatch = pieceIdByLower.get(rawKey.toLowerCase());
    if (pieceMatch && asText(value) !== "") {
      const angle = parseAngle(value);
      if (angle !== undefined) {
        hasRotations = true;
        if (angle !== null) rotations[pieceMatch] = angle;
        appliedCount += 1;
      }
    }
  }

  let orderCounts: SizeCounts | undefined;
  if (hasOrderUpdates) {
    const merged: SizeCounts = { ...currentData.order, ...orderUpdates };
    if (sumOf(Object.values(merged)) === 0) {
      throw new Error("Số lượng trong tệp Excel phải có ít nhất 1 sản phẩm");
    }
    orderCounts = merged;
  }

  const nextMode = settingsPatch.mode ?? currentSettings.mode;
  if (hasRatioUpdates && nextMode === "marker") {
    settingsPatch.ratio = { ...(currentSettings.ratio ?? {}), ...ratioUpdates };
  } else if (nextMode === "plan") {
    settingsPatch.ratio = null;
  }

  if (hasSetDirections) {
    settingsPatch.setDirections = setDirections;
  }
  if (hasRotations) {
    settingsPatch.rotations = rotations;
  }

  if (appliedCount === 0) {
    throw new Error(
      "Không tìm thấy thông số hợp lệ nào trong tệp Excel. Hãy tải mẫu Excel chuẩn để xem định dạng."
    );
  }

  return {
    title,
    customer,
    widthMm,
    orderCounts,
    settingsPatch,
    warnings,
    appliedCount,
  };
}

export async function parseOrderExcelFile(
  file: File,
  currentData: OrderData,
  currentSettings: PlanSettings
): Promise<ExcelImportResult> {
  const rows = await readXlsxRows(await file.arrayBuffer());
  return parseOrderExcelRows(rows, currentData, currentSettings);
}
