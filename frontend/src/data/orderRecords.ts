import {
  FabricType,
  NestingInputJson,
  NestingOutputJson,
  OrderFile,
  OrderItem,
} from "../types/ppnest";
import { CutOrderEntry } from "../types/cutting";
import { OrderDetails } from "./cutApi";

export const LOOSE_FILES_ORDER_ID = "Tệp lẻ";
const DEFAULT_CUSTOMER = "PPJ GROUP";
const PLACEHOLDER_ORDER_CODE = "PPNEST";

export interface DbTreeEntry {
  name: string;
  relativePath: string;
  isJson: boolean;
  valid: boolean;
  pieceCount: number;
  mtimeMs: number;
}

export interface DbOutputEntry {
  fileName: string;
  mtimeMs: number;
  data: NestingOutputJson & {
    fileName?: string;
    orderId?: string;
    sourcePath?: string | null;
  };
}

export interface CompletedNestingRun {
  orderId: string;
  fileName: string;
  sourcePath: string | null;
  input: NestingInputJson;
  output: NestingOutputJson;
  completedAtMs: number;
}

export interface NestingSeed {
  orderId: string;
  fabricType: FabricType | null;
  files: OrderFile[];
}

interface FileLocation {
  orderId: string;
  fileName: string;
}

export function locateFile(relativePath: string): FileLocation {
  const segments = relativePath.replace(/^db\//, "").split("/");
  if (segments.length === 1) {
    return { orderId: LOOSE_FILES_ORDER_ID, fileName: segments[0] };
  }
  return { orderId: segments[0], fileName: segments.slice(1).join("/") };
}

export function orderIdForRun(
  location: FileLocation,
  input: NestingInputJson
): string {
  const { orderCode } = input;
  const hasOrderCode = orderCode && orderCode !== PLACEHOLDER_ORDER_CODE;
  return location.orderId === LOOSE_FILES_ORDER_ID && hasOrderCode
    ? orderCode
    : location.orderId;
}

export function outputFileNameFor(orderId: string, fileName: string): string {
  const jsonName = `${fileName.replace(/\.json$/i, "")}.json`;
  const fullName =
    orderId === LOOSE_FILES_ORDER_ID ? jsonName : `${orderId}__${jsonName}`;
  return fullName.replace(/[\\/:*?"<>|]/g, "_");
}

function locateLegacyOutput(
  entry: DbOutputEntry,
  treeEntries: DbTreeEntry[]
): FileLocation & { sourcePath: string | null } {
  const fileName = entry.data.fileName ?? entry.fileName;
  const matches = treeEntries.filter((item) => item.name === fileName);
  if (matches.length === 1) {
    const sourcePath = matches[0].relativePath;
    return { ...locateFile(sourcePath), sourcePath };
  }
  const { orderCode } = entry.data;
  const orderId =
    orderCode && orderCode !== PLACEHOLDER_ORDER_CODE
      ? orderCode
      : LOOSE_FILES_ORDER_ID;
  return { orderId, fileName, sourcePath: null };
}

function runFromOutput(
  entry: DbOutputEntry,
  treeEntries: DbTreeEntry[]
): Omit<CompletedNestingRun, "input"> {
  const { orderId, fileName, sourcePath = null } = entry.data;
  const location =
    orderId && fileName
      ? { orderId, fileName, sourcePath }
      : locateLegacyOutput(entry, treeEntries);
  return { ...location, output: entry.data, completedAtMs: entry.mtimeMs };
}

export function buildOrders(
  treeEntries: DbTreeEntry[],
  outputEntries: DbOutputEntry[],
  sessionRuns: CompletedNestingRun[],
  cutOrders: CutOrderEntry[],
  details: Record<string, OrderDetails>
): OrderItem[] {
  const orders = new Map<string, OrderItem>();
  const fileIndexByOrder = new Map<string, Map<string, number>>();

  const upsertFile = (
    orderId: string,
    file: Partial<OrderFile> & { name: string; updatedAtMs: number }
  ) => {
    let order = orders.get(orderId);
    let fileIndexes = fileIndexByOrder.get(orderId);
    if (!order || !fileIndexes) {
      order = {
        id: orderId,
        title: details[orderId]?.title ?? orderId,
        customer: details[orderId]?.customer ?? DEFAULT_CUSTOMER,
        files: [],
        notes: [],
      };
      fileIndexes = new Map<string, number>();
      orders.set(orderId, order);
      fileIndexByOrder.set(orderId, fileIndexes);
    }
    const index = fileIndexes.get(file.name);
    if (index !== undefined) {
      order.files[index] = { ...order.files[index], ...file };
      return;
    }
    fileIndexes.set(file.name, order.files.length);
    order.files.push({
      sourcePath: null,
      patternCount: null,
      input: null,
      output: null,
      ...file,
    });
  };

  const completedRuns: (Omit<CompletedNestingRun, "input"> & {
    input?: NestingInputJson;
  })[] = [
    ...outputEntries.map((entry) => runFromOutput(entry, treeEntries)),
    ...sessionRuns,
  ].sort((a, b) => a.completedAtMs - b.completedAtMs);
  const orderIdBySource = new Map(
    completedRuns.map((run) => [run.sourcePath, run.orderId])
  );

  for (const entry of treeEntries) {
    if (!entry.valid) continue;
    const { orderId, fileName } = locateFile(entry.relativePath);
    upsertFile(orderIdBySource.get(entry.relativePath) ?? orderId, {
      name: fileName,
      sourcePath: entry.relativePath,
      patternCount: entry.pieceCount,
      updatedAtMs: entry.mtimeMs,
    });
  }

  for (const run of completedRuns) {
    upsertFile(run.orderId, {
      name: run.fileName,
      output: run.output,
      updatedAtMs: run.completedAtMs,
      ...(run.sourcePath ? { sourcePath: run.sourcePath } : {}),
      ...(run.input
        ? { input: run.input, patternCount: run.input.pieces.length }
        : {}),
    });
  }

  const plannedOrders = cutOrders.map((cutting) => ({
    id: cutting.id,
    title: cutting.title,
    customer: cutting.customer,
    files: [],
    notes: [],
    cutting,
  }));
  return [...plannedOrders, ...orders.values()];
}
