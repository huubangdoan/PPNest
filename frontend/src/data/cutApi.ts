import {
  CutOrder,
  CutOrderEntry,
  CutPlan,
  MarkerPlacement,
  OrderData,
  PlanSettings,
} from "../types/cutting";

const POLL_INTERVAL_MS = 700;
const MAX_CACHED_ORDERS = 24;
const cutOrderCache = new Map<string, CutOrder>();
const inFlightOrders = new Map<
  string,
  { updatedAtMs: number; promise: Promise<CutOrder> }
>();

export interface LoadCutOrderOptions {
  updatedAtMs?: number;
  signal?: AbortSignal;
}

function rememberCutOrder(order: CutOrder): CutOrder {
  cutOrderCache.delete(order.id);
  cutOrderCache.set(order.id, order);
  while (cutOrderCache.size > MAX_CACHED_ORDERS) {
    const oldest = cutOrderCache.keys().next().value;
    if (oldest === undefined) break;
    cutOrderCache.delete(oldest);
  }
  return order;
}

export function peekCutOrder(
  id: string,
  updatedAtMs?: number
): CutOrder | null {
  const cached = cutOrderCache.get(id);
  if (!cached) return null;
  if (updatedAtMs !== undefined && cached.updatedAtMs !== updatedAtMs) {
    return null;
  }
  return rememberCutOrder(cached);
}

export type SolverMode = "plan" | "marker" | "relayout";

export interface SolverProgress {
  state: "queued" | "running" | "done" | "error" | "cancelled";
  progress: {
    stage: string;
    done: number;
    total: number;
    fabricMeters?: number | null;
  } | null;
}

interface SolverStatus<T> extends SolverProgress {
  partial: T | null;
  partialVersion: number;
  result: T | null;
  error: string | null;
}

interface SolverRun<T> {
  finished: Promise<T>;
  cancel: () => void;
}

export interface OrderDetails {
  title: string;
  customer: string;
}

export class CancelledError extends Error {}

async function readResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json().catch(() => null)) as
    (T & { error?: string }) | null;
  if (!response.ok || payload === null) {
    throw new Error(payload?.error ?? `Máy chủ báo lỗi ${response.status}`);
  }
  return payload;
}

async function getJson<T>(url: string, signal?: AbortSignal): Promise<T> {
  return readResponse<T>(await fetch(url, signal ? { signal } : undefined));
}

async function postJson<T>(url: string, body: unknown): Promise<T> {
  return readResponse<T>(
    await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    })
  );
}

export async function listCutOrders(): Promise<CutOrderEntry[]> {
  const { items } = await getJson<{ items: CutOrderEntry[] }>(
    "/api/cut-orders"
  );
  return items;
}

export function prefetchCutOrder(
  id: string,
  updatedAtMs: number
): Promise<CutOrder | null> {
  const cached = peekCutOrder(id, updatedAtMs);
  if (cached) return Promise.resolve(cached);
  const pending = inFlightOrders.get(id);
  if (pending && pending.updatedAtMs === updatedAtMs) {
    return pending.promise.catch(() => null);
  }
  const promise = getJson<CutOrder>(
    `/api/cut-order?id=${encodeURIComponent(id)}`
  ).then(rememberCutOrder);
  inFlightOrders.set(id, { updatedAtMs, promise });
  void promise
    .finally(() => {
      if (inFlightOrders.get(id)?.promise === promise) {
        inFlightOrders.delete(id);
      }
    })
    .catch(() => undefined);
  return promise.catch(() => null);
}

export async function loadCutOrder(
  id: string,
  options?: LoadCutOrderOptions
): Promise<CutOrder> {
  if (options?.updatedAtMs !== undefined) {
    const cached = peekCutOrder(id, options.updatedAtMs);
    if (cached) return cached;
    const pending = inFlightOrders.get(id);
    if (pending && pending.updatedAtMs === options.updatedAtMs) {
      return pending.promise;
    }
  }
  const loaded = await getJson<CutOrder>(
    `/api/cut-order?id=${encodeURIComponent(id)}`,
    options?.signal
  );
  return rememberCutOrder(loaded);
}

export async function saveCutOrder(
  order: Partial<CutOrder>
): Promise<CutOrder> {
  const saved = await postJson<CutOrder>("/api/cut-order-save", order);
  if (order.id) inFlightOrders.delete(order.id);
  inFlightOrders.delete(saved.id);
  return rememberCutOrder(saved);
}

export function loadOrderDetails(): Promise<Record<string, OrderDetails>> {
  return getJson("/api/order-details");
}

export function saveOrderDetails(id: string, details: OrderDetails) {
  return postJson("/api/order-details-save", { id, ...details });
}

export async function deleteOrder(
  id: string,
  kind: "cut" | "files"
): Promise<string> {
  const { restoreToken } = await postJson<{ restoreToken: string }>(
    "/api/order-delete",
    { id, kind }
  );
  if (kind === "cut") {
    cutOrderCache.delete(id);
    inFlightOrders.delete(id);
  }
  return restoreToken;
}

export async function deleteCutOrders(ids: string[]): Promise<string> {
  const { restoreToken } = await postJson<{ restoreToken: string }>(
    "/api/order-delete",
    { ids, kind: "cut" }
  );
  for (const id of ids) {
    cutOrderCache.delete(id);
    inFlightOrders.delete(id);
  }
  return restoreToken;
}

export interface CutOrderOrganizeUpdate {
  id: string;
  folder?: string;
  sortOrder?: number;
}

export async function organizeCutOrders(
  updates: CutOrderOrganizeUpdate[]
): Promise<{ updatedCount: number }> {
  const result = await postJson<{ updatedCount: number }>(
    "/api/cut-orders-organize",
    { updates }
  );
  for (const update of updates) {
    cutOrderCache.delete(update.id);
    inFlightOrders.delete(update.id);
  }
  return result;
}

export function restoreOrder(restoreToken: string) {
  return postJson("/api/order-restore", { restoreToken });
}

function startSolver<T>(
  data: OrderData,
  settings: PlanSettings,
  mode: SolverMode,
  onProgress: (progress: SolverProgress) => void,
  placements?: MarkerPlacement[],
  onPartial?: (partial: T) => void
): SolverRun<T> {
  let seenVersion = 0;
  let cancelled = false;
  let runningJobId: string | null = null;
  const stopJob = (jobId: string) =>
    void postJson("/api/plan-cancel", { jobId }).catch(() => undefined);

  const follow = async () => {
    const { jobId } = await postJson<{ jobId: string }>("/api/plan", {
      data,
      options: { ...settings, mode, placements },
    });
    runningJobId = jobId;
    if (cancelled) stopJob(jobId);
    for (;;) {
      if (cancelled) throw new CancelledError();
      const status = await getJson<SolverStatus<T>>(
        `/api/plan-status?id=${jobId}&seen=${seenVersion}`
      );
      onProgress(status);
      if (status.partial && status.state === "running" && !cancelled) {
        seenVersion = status.partialVersion;
        onPartial?.(status.partial);
      }
      if (status.state === "done" && status.result) return status.result;
      if (status.state === "cancelled") throw new CancelledError();
      if (status.state === "error")
        throw new Error(status.error ?? "Bộ giải gặp lỗi");
      await new Promise((resolve) => setTimeout(resolve, POLL_INTERVAL_MS));
    }
  };

  return {
    finished: follow(),
    cancel: () => {
      cancelled = true;
      if (runningJobId) stopJob(runningJobId);
    },
  };
}

export function startPlan(
  data: OrderData,
  settings: PlanSettings,
  onProgress: (progress: SolverProgress) => void,
  onPartial: (partial: { plans: CutPlan[] }) => void
) {
  return startSolver<{ plans: CutPlan[] }>(
    data,
    settings,
    settings.mode,
    onProgress,
    undefined,
    onPartial
  );
}

export function startRelayout(
  data: OrderData,
  settings: PlanSettings,
  placements: MarkerPlacement[],
  onProgress: (progress: SolverProgress) => void
) {
  return startSolver<{ placements: MarkerPlacement[] }>(
    data,
    settings,
    "relayout",
    onProgress,
    placements
  );
}
