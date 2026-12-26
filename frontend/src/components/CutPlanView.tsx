import {
  DragEvent,
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { Upload } from "lucide-react";
import {
  CancelledError,
  loadCutOrder,
  saveCutOrder,
  SolverProgress,
  startPlan,
} from "../data/cutApi";
import {
  DEFAULT_SETTINGS,
  findIncompleteSizes,
  formatNumber,
  inspectPlan,
  measurePlan,
  orderedSizes,
  parseOrderData,
  sortSizes,
  summarizePlan,
  sumOf,
} from "../data/cutPlan";
import {
  CutOrder,
  CutOrderEntry,
  Marker,
  OrderData,
  PlanResult,
  PlanSettings,
  SizeCounts,
} from "../types/cutting";
import { CutResult } from "./CutResult";
import { CutSettings } from "./CutSettings";
import { SizeQuantities } from "./SizeQuantities";

const GarmentSimulation = lazy(async () => {
  const { GarmentSimulation: component } = await import("./GarmentSimulation");
  return { default: component };
});

interface CutPlanViewProps {
  orders: CutOrderEntry[];
  activeOrderId: string | null;
  onSelectOrder: (orderId: string | null) => void;
  onOrdersChanged: () => Promise<void>;
  onEditOrder: (orderId: string) => void;
  onDeleteOrder: (orderId: string) => void;
}

const STAGE_LABELS: Record<string, string> = {
  survey: "Đang thử các cách phối cỡ",
  shortlist: "Đang so sánh các sơ đồ tốt nhất",
  refine: "Đang ép sơ đồ cho ngắn nhất",
};

function describeProgress(status: SolverProgress | null): string {
  if (!status || status.state === "queued") return "Đang chờ tới lượt";
  const { progress } = status;
  if (!progress) return "Đang đọc bộ rập";
  const label = STAGE_LABELS[progress.stage] ?? "Đang tính";
  return progress.total > 1
    ? `${label} (${progress.done}/${progress.total})`
    : label;
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function withSummary(result: PlanResult, order: CutOrder): PlanResult {
  const best = result.plans[result.recommendedIndex];
  const isValid = inspectPlan(best, order.data, result.settings).length === 0;
  const isWholeOrder = result.settings.mode === "plan";
  return {
    ...result,
    summary:
      isWholeOrder && isValid
        ? summarizePlan(measurePlan(best, order.data.W))
        : null,
  };
}

function resultSlotOf({ mode }: PlanSettings): "result" | "markerResult" {
  return mode === "plan" ? "result" : "markerResult";
}

function bestPlanIndex(plans: PlanResult["plans"], width: number): number {
  const efficiencies = plans.map((plan) => measurePlan(plan, width).efficiency);
  return efficiencies.indexOf(Math.max(...efficiencies));
}

export function CutPlanView({
  orders,
  activeOrderId,
  onSelectOrder,
  onOrdersChanged,
  onEditOrder,
  onDeleteOrder,
}: CutPlanViewProps) {
  const [order, setOrder] = useState<CutOrder | null>(null);
  const [settings, setSettings] = useState<PlanSettings>(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<SolverProgress | null>(null);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [nowMs, setNowMs] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [draftCounts, setDraftCounts] = useState<SizeCounts | null>(null);
  const [calculatingTitle, setCalculatingTitle] = useState("");
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const resultRef = useRef<HTMLDivElement | null>(null);
  const running = startedAtMs !== null;
  const shownResult = order?.[resultSlotOf(settings)] ?? null;
  const dataText = order ? JSON.stringify(order.data) : null;
  const simulatedData = useMemo(
    () => (dataText ? (JSON.parse(dataText) as OrderData) : null),
    [dataText]
  );
  const activeEntry = orders.find((entry) => entry.id === activeOrderId);
  const activeVersion = activeEntry?.updatedAtMs;

  useEffect(() => {
    if (activeOrderId === null || activeVersion === undefined) {
      setOrder(null);
      return;
    }
    let isCurrent = true;
    loadCutOrder(activeOrderId)
      .then((loaded) => {
        if (!isCurrent) return;
        setOrder((known) => {
          if (known?.id !== loaded.id) {
            setSettings(loaded.result?.settings ?? DEFAULT_SETTINGS);
            setError(null);
            setDraftCounts(null);
          }
          return loaded;
        });
      })
      .catch((reason: unknown) => isCurrent && setError(messageOf(reason)));
    return () => {
      isCurrent = false;
    };
  }, [activeOrderId, activeVersion]);

  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(timer);
  }, [running]);

  const importFiles = useCallback(
    async (files: File[]) => {
      setError(null);
      const problems: string[] = [];
      let lastId: string | null = null;
      for (const file of files) {
        try {
          const data = parseOrderData(await file.text());
          const saved = await saveCutOrder({
            title: file.name.replace(/\.json$/i, ""),
            data,
            fileOrder: data.order,
            result: null,
          });
          lastId = saved.id;
        } catch (reason) {
          problems.push(`${file.name}: ${messageOf(reason)}`);
        }
      }
      await onOrdersChanged();
      if (lastId) onSelectOrder(lastId);
      if (problems.length > 0) setError(problems.join(". "));
    },
    [onOrdersChanged, onSelectOrder]
  );

  const saveCounts = async (target: CutOrder): Promise<CutOrder> => {
    if (!draftCounts) return target;
    const saved = await saveCutOrder({
      id: target.id,
      data: { ...target.data, order: draftCounts },
      result: null,
      markerResult: null,
    });
    setOrder((known) => (known?.id === saved.id ? saved : known));
    setDraftCounts(null);
    await onOrdersChanged();
    return saved;
  };

  const storeResult = async (target: CutOrder, result: PlanResult) => {
    const slot = resultSlotOf(result.settings);
    const stored = withSummary(result, target);
    const latest = await loadCutOrder(target.id);
    if (JSON.stringify(latest.data) !== JSON.stringify(target.data)) {
      throw new Error("Số lượng của đơn vừa được sửa, hãy tính lại");
    }
    setOrder((known) =>
      known?.id === target.id ? { ...known, [slot]: stored } : known
    );
    await saveCutOrder({ id: target.id, [slot]: stored });
    await onOrdersChanged();
  };

  const calculate = async () => {
    if (!order) return;
    const started = Date.now();
    setError(null);
    setStatus(null);
    setNowMs(started);
    setStartedAtMs(started);
    setCalculatingTitle(order.title);
    try {
      const target = await saveCounts(order);
      const run = startPlan(target.data, settings, setStatus);
      cancelRef.current = run.cancel;
      const { plans } = await run.finished;
      await storeResult(target, {
        settings,
        plans,
        recommendedIndex: bestPlanIndex(plans, target.data.W),
        elapsedSec: (Date.now() - started) / 1000,
        summary: null,
      });
      resultRef.current?.scrollIntoView({ block: "start", inline: "nearest" });
    } catch (reason) {
      if (!(reason instanceof CancelledError)) setError(messageOf(reason));
    } finally {
      cancelRef.current = null;
      setStartedAtMs(null);
    }
  };

  const changeMarker = (planIndex: number, marker: Marker) => {
    if (!order || !shownResult) return;
    const plans = shownResult.plans.map((plan, index) =>
      index === planIndex
        ? {
            ...plan,
            markers: plan.markers.map((known) =>
              known.marker_id === marker.marker_id ? marker : known
            ),
          }
        : plan
    );
    storeResult(order, {
      ...shownResult,
      plans,
      recommendedIndex: bestPlanIndex(plans, order.data.W),
    }).catch((reason: unknown) => setError(messageOf(reason)));
  };

  const dropFiles = (event: DragEvent) => {
    event.preventDefault();
    if (!running) void importFiles([...event.dataTransfer.files]);
  };

  const elapsedSec = running ? Math.max(0, (nowMs - startedAtMs) / 1000) : 0;
  const share = Math.min(1, elapsedSec / settings.timeLimitSec);
  const enterableSizes = order
    ? sortSizes([...new Set(order.data.pieces.map((piece) => piece.size))])
    : [];
  const plannedData = order
    ? { ...order.data, order: draftCounts ?? order.data.order }
    : null;
  const hasNoProducts =
    plannedData !== null && orderedSizes(plannedData.order).length === 0;
  const incompleteSizes = plannedData ? findIncompleteSizes(plannedData) : [];
  const hasNoRatio =
    settings.mode === "marker" &&
    settings.ratio !== null &&
    sumOf(Object.values(settings.ratio)) === 0;

  return (
    <div
      className="grid gap-1 p-4 sm:p-6 lg:grid-cols-[22rem_minmax(0,1fr)] lg:items-start"
      onDragOver={(event) => event.preventDefault()}
      onDrop={dropFiles}
    >
      <div className="space-y-1">
        <section className="panel p-5 space-y-4">
          <h1 className="text-xl font-medium">Kế hoạch cắt</h1>
          {orders.length > 0 && (
            <label className="block text-sm">
              <span className="mb-1 block text-[var(--text-secondary)]">
                Đơn hàng
              </span>
              <select
                value={order?.id ?? ""}
                disabled={running}
                onChange={(event) => onSelectOrder(event.target.value || null)}
                className="field"
              >
                <option value="">Chọn đơn hàng</option>
                {orders.map((entry) => (
                  <option key={entry.id} value={entry.id}>
                    {entry.title}
                  </option>
                ))}
              </select>
            </label>
          )}
          <button
            type="button"
            disabled={running}
            onClick={() => fileInputRef.current?.click()}
            className={`pill w-full ${orders.length > 0 ? "pill-soft" : "pill-primary"}`}
          >
            <Upload className="w-4 h-4" />
            Tải tệp đơn hàng (JSON)
          </button>
          <input
            ref={fileInputRef}
            type="file"
            accept=".json,application/json"
            multiple
            hidden
            aria-label="Tệp đơn hàng"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              void importFiles(files);
            }}
          />
          {order && (
            <>
              <SizeQuantities
                sizes={enterableSizes}
                saved={order.data.order}
                fromFile={order.fileOrder ?? null}
                draft={draftCounts}
                hasResult={Boolean(order.result ?? order.markerResult)}
                disabled={running}
                onChange={setDraftCounts}
                onSave={() =>
                  void saveCounts(order).catch((reason: unknown) =>
                    setError(messageOf(reason))
                  )
                }
              />
              <p className="text-sm text-[var(--text-secondary)]">
                Khổ vải {formatNumber(order.data.W)} mm (cố định theo tệp)
              </p>
              {incompleteSizes.map((message) => (
                <p key={message} role="alert" className="text-sm">
                  Kiểm tra bộ rập: {message}
                </p>
              ))}
              <div className="flex gap-1">
                <button
                  type="button"
                  disabled={running}
                  onClick={() => onEditOrder(order.id)}
                  className="pill pill-soft flex-1"
                >
                  Sửa đơn
                </button>
                <button
                  type="button"
                  disabled={running}
                  onClick={() => onDeleteOrder(order.id)}
                  className="pill pill-soft flex-1"
                >
                  Xóa đơn
                </button>
              </div>
            </>
          )}
        </section>

        {plannedData && (
          <section className="panel p-5 space-y-6">
            <CutSettings
              data={plannedData}
              settings={settings}
              disabled={running}
              onChange={setSettings}
            />
            {running && (
              <div aria-live="polite">
                <p className="flex justify-between gap-3 text-sm">
                  <span className="min-w-0 break-words">
                    {calculatingTitle}: {describeProgress(status).toLowerCase()}
                  </span>
                  <span className="shrink-0 tabular-nums">
                    {Math.floor(elapsedSec)}/{settings.timeLimitSec} giây
                  </span>
                </p>
                <div className="mt-2 h-1 overflow-hidden rounded-full bg-[var(--track)]">
                  <div
                    className="h-full bg-[var(--text-primary)]"
                    style={{ width: `${share * 100}%` }}
                  />
                </div>
              </div>
            )}
            <button
              type="button"
              disabled={!running && (hasNoRatio || hasNoProducts)}
              onClick={() =>
                running ? cancelRef.current?.() : void calculate()
              }
              className="pill pill-primary w-full"
            >
              {running
                ? "Dừng tính"
                : settings.mode === "plan"
                  ? "Lập kế hoạch cắt"
                  : "Giác sơ đồ"}
            </button>
          </section>
        )}
      </div>

      <div className="min-w-0 space-y-1">
        <div ref={resultRef} className="space-y-1 scroll-mt-4">
          {error !== null && (
            <p role="alert" className="panel p-4 text-sm">
              {error}
            </p>
          )}
          {order && shownResult ? (
            <CutResult
              key={`${order.id}-${settings.mode}-${shownResult.elapsedSec}`}
              order={order}
              result={shownResult}
              onChangeMarker={changeMarker}
            />
          ) : (
            !running && (
              <section className="panel p-12 text-center">
                <h2 className="text-xl font-medium">
                  {!order
                    ? "Chọn hoặc tải một đơn hàng"
                    : settings.mode === "plan"
                      ? "Đơn này chưa có kế hoạch cắt"
                      : "Chưa giác sơ đồ nào"}
                </h2>
                <p className="mx-auto mt-2 max-w-md text-base text-[var(--text-secondary)]">
                  {order
                    ? "Các giới hạn để trống sẽ do phần mềm tự đề xuất."
                    : "Tệp JSON gồm khổ vải W, số lượng từng cỡ và bộ rập. Có thể kéo thả tệp vào đây."}
                </p>
              </section>
            )
          )}
        </div>
        {simulatedData && (
          <Suspense fallback={null}>
            <GarmentSimulation data={simulatedData} />
          </Suspense>
        )}
      </div>
    </div>
  );
}
