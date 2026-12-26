import {
  CutOrder,
  CutOrderEntry,
  CutPlan,
  MarkerPlacement,
  OrderData,
  PlanSettings,
} from "../types/cutting";

const POLL_INTERVAL_MS = 700;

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

async function getJson<T>(url: string): Promise<T> {
  return readResponse<T>(await fetch(url));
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

export function loadCutOrder(id: string): Promise<CutOrder> {
  return getJson(`/api/cut-order?id=${encodeURIComponent(id)}`);
}

export function saveCutOrder(order: Partial<CutOrder>): Promise<CutOrder> {
  return postJson("/api/cut-order-save", order);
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
  return restoreToken;
}

export async function deleteCutOrders(ids: string[]): Promise<string> {
  const { restoreToken } = await postJson<{ restoreToken: string }>(
    "/api/order-delete",
    { ids, kind: "cut" }
  );
  return restoreToken;
}

export interface CutOrderOrganizeUpdate {
  id: string;
  folder?: string;
  sortOrder?: number;
}

export function organizeCutOrders(
  updates: CutOrderOrganizeUpdate[]
): Promise<{ updatedCount: number }> {
  return postJson("/api/cut-orders-organize", { updates });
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
