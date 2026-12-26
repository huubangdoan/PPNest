import {
  CSSProperties,
  DragEvent,
  KeyboardEvent as ReactKeyboardEvent,
  lazy,
  PointerEvent as ReactPointerEvent,
  Suspense,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  Box,
  Check,
  ChevronDown,
  FolderUp,
  Pencil,
  Play,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Square,
  Trash2,
  Upload,
} from "lucide-react";
import {
  CancelledError,
  loadCutOrder,
  saveCutOrder,
  SolverProgress,
  startPlan,
} from "../data/cutApi";
import {
  downloadOrderExcelTemplate,
  parseOrderExcelFile,
} from "../data/cutExcel";
import {
  computePerFileTimeSec,
  DEFAULT_SETTINGS,
  findIncompleteSizes,
  formatNumber,
  inspectPlan,
  measurePlan,
  normalizeSettings,
  parseOrderData,
  resolveRunUntilMs,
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

const GarmentSimulation = lazy(async () => {
  const { GarmentSimulation: component } = await import("./GarmentSimulation");
  return { default: component };
});

interface CutPlanViewProps {
  orders: CutOrderEntry[];
  activeOrderId: string | null;
  onSelectOrder: (orderId: string | null) => void;
  onOrdersChanged: () => Promise<void>;
  onDeleteOrder: (orderId: string) => void;
}

const SOLVER_STEPS: { id: string; shortLabel: string; label: string }[] = [
  { id: "survey", shortLabel: "Phối cỡ", label: "Đang thử các cách phối cỡ" },
  {
    id: "shortlist",
    shortLabel: "So sánh sơ đồ",
    label: "Đang so sánh các sơ đồ tốt nhất",
  },
  { id: "refine", shortLabel: "Ép ngắn sơ đồ", label: "Đang ép sơ đồ cho ngắn nhất" },
];

const STAGE_LABELS: Record<string, string> = Object.fromEntries(
  SOLVER_STEPS.map((step) => [step.id, step.label])
);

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

const FOLDER_INPUT_PROPS = {
  webkitdirectory: "",
  directory: "",
} as Record<string, string>;

const ICON_ACTION_CLASS =
  "cut-icon inline-flex shrink-0 items-center justify-center rounded-lg disabled:opacity-40";

const INLINE_INPUT_CLASS =
  "field !min-h-9 tabular-nums disabled:opacity-40";

const SPLIT_STORAGE_KEY = "ppnest-cut-split-width";
const DEFAULT_SIDEBAR_WIDTH = 280;
const MIN_SIDEBAR_WIDTH = 220;
const MAX_SIDEBAR_WIDTH = 440;
const SPLIT_KEY_STEP = 16;
const LASSO_DRAG_THRESHOLD_PX = 6;

function clampSidebarWidth(value: number): number {
  return Math.min(MAX_SIDEBAR_WIDTH, Math.max(MIN_SIDEBAR_WIDTH, value));
}

interface MarqueeBox {
  left: number;
  top: number;
  width: number;
  height: number;
}

interface LassoState {
  pointerId: number;
  startClientX: number;
  startClientY: number;
  startX: number;
  startY: number;
  active: boolean;
  additive: boolean;
  hitIds: Set<string>;
}

function RunningProgress({
  title,
  status,
  startedAtMs,
  timeLimitSec,
  runUntil,
}: {
  title: string;
  status: SolverProgress | null;
  startedAtMs: number;
  timeLimitSec: number;
  runUntil?: string | null;
}) {
  const [nowMs, setNowMs] = useState(startedAtMs);

  useEffect(() => {
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 250);
    return () => clearInterval(timer);
  }, [startedAtMs]);

  const elapsedSec = Math.max(0, (nowMs - startedAtMs) / 1000);
  const share = Math.min(1, elapsedSec / timeLimitSec);
  const stageId = status?.progress?.stage ?? "";
  const activeStepIndex = SOLVER_STEPS.findIndex((step) => step.id === stageId);
  const progressCounts =
    status?.progress && status.progress.total > 1
      ? `(${status.progress.done}/${status.progress.total})`
      : null;

  return (
    <div aria-live="polite" className="pt-2 space-y-2.5">
      <ol className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs">
        {SOLVER_STEPS.map((step, index) => {
          const isDone = activeStepIndex > index;
          const isCurrent = activeStepIndex === index;
          return (
            <li
              key={step.id}
              className={`inline-flex items-center gap-1.5 ${
                isCurrent
                  ? "font-semibold text-[var(--text-primary)]"
                  : isDone
                    ? "text-[var(--brand)]"
                    : "text-[var(--text-secondary)]"
              }`}
            >
              <span
                className={`w-4 h-4 rounded-full flex items-center justify-center shrink-0 border ${
                  isDone
                    ? "bg-[var(--btn-primary-bg)] border-[var(--btn-primary-bg)] text-white"
                    : isCurrent
                      ? "border-[var(--btn-primary-bg)] bg-[var(--btn-ghost-bg)]"
                      : "border-[var(--border-strong)] bg-[var(--bg-canvas)]"
                }`}
              >
                {isDone ? (
                  <Check className="w-2.5 h-2.5" />
                ) : isCurrent ? (
                  <span className="w-1.5 h-1.5 rounded-full bg-[var(--btn-primary-bg)] animate-pulse" />
                ) : (
                  <span className="w-1 h-1 rounded-full bg-[var(--border-strong)]" />
                )}
              </span>
              <span>
                {step.shortLabel}
                {isCurrent && progressCounts ? ` ${progressCounts}` : ""}
              </span>
            </li>
          );
        })}
      </ol>
      <p className="flex justify-between gap-3 text-xs text-[var(--text-body)]">
        <span className="min-w-0 break-words">
          <strong className="font-medium text-[var(--text-primary)]">
            {title}
          </strong>
          : {describeProgress(status).toLowerCase()}
        </span>
        <span className="shrink-0 tabular-nums text-[var(--text-secondary)]">
          {Math.floor(elapsedSec)}/{timeLimitSec}s
          {runUntil ? ` · tới ${runUntil}` : ""}
        </span>
      </p>
      <div className="h-1.5 overflow-hidden rounded-full bg-[var(--track)]">
        <div
          className="h-full rounded-full bg-[var(--btn-primary-bg)] transition-all duration-200"
          style={{ width: `${share * 100}%` }}
        />
      </div>
    </div>
  );
}

export function CutPlanView({
  orders,
  activeOrderId,
  onSelectOrder,
  onOrdersChanged,
  onDeleteOrder,
}: CutPlanViewProps) {
  const [order, setOrder] = useState<CutOrder | null>(null);
  const [editingInfo, setEditingInfo] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftCustomer, setDraftCustomer] = useState("");
  const [draftCounts, setDraftCounts] = useState<SizeCounts>({});
  const [savingOrder, setSavingOrder] = useState(false);
  const [settings, setSettings] = useState<PlanSettings>(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<SolverProgress | null>(null);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [activeTimeLimitSec, setActiveTimeLimitSec] = useState<number>(
    DEFAULT_SETTINGS.timeLimitSec
  );
  const [activeRunUntil, setActiveRunUntil] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [importNotice, setImportNotice] = useState<string | null>(null);
  const [importingExcel, setImportingExcel] = useState(false);
  const [calculatingTitle, setCalculatingTitle] = useState("");
  const [showSettings, setShowSettings] = useState<boolean | null>(null);
  const [showSimulation, setShowSimulation] = useState(false);
  const [batchMode, setBatchMode] = useState(false);
  const [listOpen, setListOpen] = useState(false);
  const [orderSearch, setOrderSearch] = useState("");
  const [selectedOrderIds, setSelectedOrderIds] = useState<
    Record<string, boolean>
  >({});
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    const saved = Number(localStorage.getItem(SPLIT_STORAGE_KEY));
    return Number.isFinite(saved) && saved > 0
      ? clampSidebarWidth(saved)
      : DEFAULT_SIDEBAR_WIDTH;
  });
  const [resizingSplit, setResizingSplit] = useState(false);
  const [marquee, setMarquee] = useState<MarqueeBox | null>(null);
  const [lassoIds, setLassoIds] = useState<Set<string>>(() => new Set());
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);
  const batchCancelledRef = useRef(false);
  const resultRef = useRef<HTMLDivElement | null>(null);
  const splitDragRef = useRef<{ startX: number; startWidth: number } | null>(
    null
  );
  const listRef = useRef<HTMLDivElement | null>(null);
  const workspaceRef = useRef<HTMLDivElement | null>(null);
  const lassoRef = useRef<LassoState | null>(null);
  const suppressClickRef = useRef(false);
  const running = startedAtMs !== null;
  const shownResult = order?.[resultSlotOf(settings)] ?? null;
  const settingsOpen = showSettings ?? !shownResult;
  const showOrderList = !order || listOpen || batchMode;
  const simulatedData: OrderData | null = order?.data ?? null;
  const activeEntry = orders.find((entry) => entry.id === activeOrderId);
  const activeVersion = activeEntry?.updatedAtMs;

  useEffect(() => {
    setEditingInfo(false);
    setShowSettings(null);
    setShowSimulation(false);
    setListOpen(false);
    setImportNotice(null);
    workspaceRef.current?.scrollTo({top: 0});
  }, [activeOrderId]);

  useEffect(() => {
    localStorage.setItem(SPLIT_STORAGE_KEY, String(sidebarWidth));
  }, [sidebarWidth]);

  useEffect(() => {
    const validIds = new Set(orders.map((entry) => entry.id));
    setSelectedOrderIds((prev) => {
      const entries = Object.entries(prev).filter(
        ([id, checked]) => checked && validIds.has(id)
      );
      if (entries.length === Object.keys(prev).length) return prev;
      return Object.fromEntries(entries);
    });
  }, [orders]);

  useEffect(() => {
    if (!order) {
      setDraftTitle("");
      setDraftCustomer("");
      setDraftCounts({});
      return;
    }
    setDraftTitle(order.title);
    setDraftCustomer(order.customer);
    setDraftCounts({ ...order.data.order });
  }, [order]);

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
            setSettings(normalizeSettings(loaded.result?.settings));
            setError(null);
            return loaded;
          }
          const sameData =
            JSON.stringify(known.data) === JSON.stringify(loaded.data);
          return sameData ? { ...loaded, data: known.data } : loaded;
        });
      })
      .catch((reason: unknown) => isCurrent && setError(messageOf(reason)));
    return () => {
      isCurrent = false;
    };
  }, [activeOrderId, activeVersion]);

  const importFiles = useCallback(
    async (files: File[], jsonOnly = false) => {
      const targetFiles = jsonOnly
        ? files.filter((file) => file.name.toLowerCase().endsWith(".json"))
        : files;
      if (targetFiles.length === 0) {
        if (jsonOnly) setError("Thư mục không có tệp .json nào");
        return;
      }
      setError(null);
      const problems: string[] = [];
      let lastId: string | null = null;
      for (const file of targetFiles) {
        try {
          const data = parseOrderData(await file.text());
          const saved = await saveCutOrder({
            title: file.name.replace(/\.json$/i, ""),
            data,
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

  const saveInlineOrder = async (): Promise<CutOrder | null> => {
    if (!order) return null;
    const trimmedTitle = draftTitle.trim();
    if (!trimmedTitle) {
      setError("Tên đơn hàng không được để trống");
      return null;
    }
    if (Object.values(draftCounts).every((count) => count === 0)) {
      setError("Đơn hàng cần ít nhất 1 sản phẩm");
      return null;
    }
    setSavingOrder(true);
    setError(null);
    try {
      const sameQuantities = Object.entries(order.data.order).every(
        ([size, count]) => draftCounts[size] === count
      );
      const changes = sameQuantities
        ? {}
        : {
            data: { ...order.data, order: draftCounts },
            result: null,
            markerResult: null,
          };
      const saved = await saveCutOrder({
        id: order.id,
        title: trimmedTitle,
        customer: draftCustomer.trim(),
        ...changes,
      });
      const nextOrder = sameQuantities ? { ...saved, data: order.data } : saved;
      setOrder(nextOrder);
      setEditingInfo(false);
      await onOrdersChanged();
      return nextOrder;
    } catch (reason) {
      setError(messageOf(reason));
      return null;
    } finally {
      setSavingOrder(false);
    }
  };

  const resetDraft = () => {
    if (!order) return;
    setDraftTitle(order.title);
    setDraftCustomer(order.customer);
    setDraftCounts({ ...order.data.order });
    setEditingInfo(false);
  };

  const handleDownloadTemplate = () => {
    if (!order) return;
    downloadOrderExcelTemplate(order, settings);
  };

  const handleImportExcel = async (file: File) => {
    if (!order) return;
    setImportingExcel(true);
    setError(null);
    setImportNotice(null);
    try {
      const imported = await parseOrderExcelFile(file, order.data, settings);
      const nextSettings = normalizeSettings({
        ...settings,
        ...imported.settingsPatch,
      });
      setSettings(nextSettings);
      setShowSettings(true);

      const nextTitle = imported.title ?? order.title;
      const nextCustomer = imported.customer ?? order.customer;
      const nextWidth = imported.widthMm ?? order.data.W;
      const nextCounts = imported.orderCounts ?? order.data.order;
      const dataChanged =
        nextWidth !== order.data.W ||
        JSON.stringify(nextCounts) !== JSON.stringify(order.data.order);
      const infoChanged =
        nextTitle !== order.title || nextCustomer !== order.customer;

      if (dataChanged || infoChanged) {
        const changes = dataChanged
          ? {
              data: { ...order.data, W: nextWidth, order: nextCounts },
              result: null,
              markerResult: null,
            }
          : {};
        const saved = await saveCutOrder({
          id: order.id,
          title: nextTitle,
          customer: nextCustomer,
          ...changes,
        });
        const nextOrder = dataChanged ? saved : { ...saved, data: order.data };
        setOrder(nextOrder);
        setDraftTitle(nextOrder.title);
        setDraftCustomer(nextOrder.customer);
        setDraftCounts({ ...nextOrder.data.order });
        await onOrdersChanged();
      }

      const summary = `Đã nhập ${imported.appliedCount} thông số từ ${file.name}.`;
      setImportNotice(
        imported.warnings.length > 0
          ? `${summary} Lưu ý: ${imported.warnings.join("; ")}`
          : summary
      );
    } catch (reason) {
      setError(messageOf(reason));
    } finally {
      setImportingExcel(false);
    }
  };

  const calculate = async () => {
    const checkedIds = orders
      .filter((entry) => selectedOrderIds[entry.id])
      .map((entry) => entry.id);
    const targetIds =
      checkedIds.length > 0 ? checkedIds : order ? [order.id] : [];
    if (targetIds.length === 0) return;

    const deadlineMs = settings.runUntil
      ? resolveRunUntilMs(settings.runUntil)
      : null;
    if (settings.runUntil && deadlineMs === null) {
      setError("Giờ hẹn chạy tới không hợp lệ (dùng HH:MM).");
      return;
    }
    if (!settings.runUntil && (!Number.isFinite(settings.timeLimitSec) || settings.timeLimitSec < 1)) {
      setError("Thời gian chạy trên mỗi tệp phải lớn hơn hoặc bằng 1 giây.");
      return;
    }

    let activeUpdated = order;
    if (order && hasDraftChanges) {
      activeUpdated = await saveInlineOrder();
      if (!activeUpdated) return;
    }

    batchCancelledRef.current = false;
    setError(null);
    setImportNotice(null);
    const problems: string[] = [];
    let lastCompletedId: string | null = null;

    try {
      for (let index = 0; index < targetIds.length; index++) {
        if (batchCancelledRef.current) break;
        const fileTimeSec =
          deadlineMs !== null
            ? computePerFileTimeSec(deadlineMs, targetIds.length - index)
            : Math.max(1, Math.round(settings.timeLimitSec));
        if (fileTimeSec <= 0) {
          problems.push(
            `Đã tới giờ hẹn ${settings.runUntil}, hoàn tất ${index}/${targetIds.length} đơn`
          );
          break;
        }
        const targetId = targetIds[index];
        const target =
          activeUpdated?.id === targetId
            ? activeUpdated
            : await loadCutOrder(targetId);
        const started = Date.now();
        setStatus(null);
        setStartedAtMs(started);
        setActiveTimeLimitSec(fileTimeSec);
        setActiveRunUntil(settings.runUntil ?? null);
        setCalculatingTitle(
          targetIds.length > 1
            ? `${index + 1}/${targetIds.length} (${target.title})`
            : target.title
        );
        const runSettings: PlanSettings = {
          ...settings,
          timeLimitSec: fileTimeSec,
        };
        const run = startPlan(target.data, runSettings, setStatus);
        cancelRef.current = () => {
          batchCancelledRef.current = true;
          run.cancel();
        };
        try {
          const { plans } = await run.finished;
          await storeResult(target, {
            settings,
            plans,
            recommendedIndex: bestPlanIndex(plans, target.data.W),
            elapsedSec: (Date.now() - started) / 1000,
            summary: null,
          });
          lastCompletedId = target.id;
        } catch (reason) {
          if (reason instanceof CancelledError) break;
          problems.push(`${target.title}: ${messageOf(reason)}`);
        }
      }
      if (lastCompletedId) {
        setShowSettings(false);
        onSelectOrder(lastCompletedId);
        resultRef.current?.scrollIntoView({ block: "start", inline: "nearest" });
      }
      if (problems.length > 0) setError(problems.join(". "));
    } finally {
      cancelRef.current = null;
      setStartedAtMs(null);
      setActiveRunUntil(null);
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
    if (running) return;
    const dropped = [...event.dataTransfer.files];
    const excelFile = order
      ? dropped.find((file) => file.name.toLowerCase().endsWith(".xlsx"))
      : undefined;
    if (excelFile) {
      void handleImportExcel(excelFile);
    }
    const jsonFiles = dropped.filter((file) =>
      file.name.toLowerCase().endsWith(".json")
    );
    if (jsonFiles.length > 0) {
      void importFiles(jsonFiles);
    } else if (!excelFile && dropped.length > 0) {
      void importFiles(dropped);
    }
  };

  const allSizes = order ? sortSizes(Object.keys(order.data.order)) : [];
  const incompleteSizes = order ? findIncompleteSizes(order.data) : [];
  const hasNoRatio =
    settings.mode === "marker" &&
    settings.ratio !== null &&
    sumOf(Object.values(settings.ratio)) === 0;
  const quantitiesChanged =
    order !== null &&
    Object.entries(order.data.order).some(
      ([size, count]) => draftCounts[size] !== count
    );
  const hasDraftChanges =
    order !== null &&
    (draftTitle.trim() !== order.title ||
      draftCustomer.trim() !== order.customer ||
      quantitiesChanged);
  const hasNoProducts =
    order !== null &&
    Object.values(draftCounts).every((count) => count === 0);

  const filteredOrders = useMemo(() => {
    const query = orderSearch.trim().toLowerCase();
    return [...orders]
      .sort((a, b) => b.updatedAtMs - a.updatedAtMs)
      .filter(
        (entry) =>
          !query ||
          entry.title.toLowerCase().includes(query) ||
          entry.customer.toLowerCase().includes(query)
      );
  }, [orders, orderSearch]);

  const visibleOrderIds = filteredOrders.map((entry) => entry.id);
  const selectedVisibleCount = visibleOrderIds.filter(
    (id) => selectedOrderIds[id]
  ).length;
  const allVisibleChecked =
    visibleOrderIds.length > 0 &&
    selectedVisibleCount === visibleOrderIds.length;
  const totalSelectedCount = orders.filter(
    (entry) => selectedOrderIds[entry.id]
  ).length;

  const toggleOrderSelection = (id: string) => {
    const willCheck = !selectedOrderIds[id];
    setSelectedOrderIds((prev) => ({ ...prev, [id]: willCheck }));
    if (willCheck && !order) onSelectOrder(id);
  };

  const toggleSelectAllVisible = () => {
    if (visibleOrderIds.length === 0) return;
    const nextValue = !allVisibleChecked;
    setSelectedOrderIds((prev) => {
      const next = { ...prev };
      for (const id of visibleOrderIds) next[id] = nextValue;
      return next;
    });
    if (nextValue && !order) onSelectOrder(visibleOrderIds[0]);
  };

  const runBatchLabel =
    totalSelectedCount > 0 ? ` (${totalSelectedCount} đơn)` : "";
  const totalPiecesCount = order
    ? sumOf(allSizes.map((size) => order.data.order[size] ?? 0))
    : 0;

  const startSplitResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    splitDragRef.current = { startX: event.clientX, startWidth: sidebarWidth };
    setResizingSplit(true);
  };

  const moveSplitResize = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = splitDragRef.current;
    if (!state) return;
    setSidebarWidth(
      clampSidebarWidth(state.startWidth + (event.clientX - state.startX))
    );
  };

  const endSplitResize = () => {
    splitDragRef.current = null;
    setResizingSplit(false);
  };

  const handleSplitKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "ArrowLeft") {
      event.preventDefault();
      setSidebarWidth((w) => clampSidebarWidth(w - SPLIT_KEY_STEP));
    } else if (event.key === "ArrowRight") {
      event.preventDefault();
      setSidebarWidth((w) => clampSidebarWidth(w + SPLIT_KEY_STEP));
    }
  };

  const startLasso = (event: ReactPointerEvent<HTMLDivElement>) => {
    if (running || event.pointerType === "touch" || event.button !== 0) return;
    const target = event.target as HTMLElement | null;
    if (target?.closest('input[type="checkbox"]')) return;
    const container = listRef.current;
    if (!container) return;
    const rect = container.getBoundingClientRect();
    lassoRef.current = {
      pointerId: event.pointerId,
      startClientX: event.clientX,
      startClientY: event.clientY,
      startX: event.clientX - rect.left + container.scrollLeft,
      startY: event.clientY - rect.top + container.scrollTop,
      active: false,
      additive: event.shiftKey || event.ctrlKey || event.metaKey,
      hitIds: new Set(),
    };
  };

  const moveLasso = (event: ReactPointerEvent<HTMLDivElement>) => {
    const state = lassoRef.current;
    const container = listRef.current;
    if (!state || !container || event.pointerId !== state.pointerId) return;
    const dist = Math.hypot(
      event.clientX - state.startClientX,
      event.clientY - state.startClientY
    );
    if (!state.active && dist < LASSO_DRAG_THRESHOLD_PX) return;
    if (!state.active) {
      state.active = true;
      container.setPointerCapture(event.pointerId);
    }
    const containerRect = container.getBoundingClientRect();
    const currentX = event.clientX - containerRect.left + container.scrollLeft;
    const currentY = event.clientY - containerRect.top + container.scrollTop;
    const box: MarqueeBox = {
      left: Math.min(state.startX, currentX),
      top: Math.min(state.startY, currentY),
      width: Math.abs(currentX - state.startX),
      height: Math.abs(currentY - state.startY),
    };
    setMarquee(box);

    const viewLeft = Math.min(state.startClientX, event.clientX);
    const viewRight = Math.max(state.startClientX, event.clientX);
    const viewTop = Math.min(state.startClientY, event.clientY);
    const viewBottom = Math.max(state.startClientY, event.clientY);
    const hits = new Set<string>();
    container.querySelectorAll<HTMLElement>("[data-order-id]").forEach((el) => {
      const r = el.getBoundingClientRect();
      const overlaps =
        r.right >= viewLeft &&
        r.left <= viewRight &&
        r.bottom >= viewTop &&
        r.top <= viewBottom;
      const id = el.dataset.orderId;
      if (overlaps && id) hits.add(id);
    });
    state.hitIds = hits;
    setLassoIds(hits);
  };

  const finishLasso = (applySelection: boolean) => {
    const state = lassoRef.current;
    lassoRef.current = null;
    if (!state) return;
    if (state.active) {
      suppressClickRef.current = true;
      setTimeout(() => {
        suppressClickRef.current = false;
      }, 0);
      if (applySelection) {
        const hitList = [...state.hitIds];
        if (hitList.length) setBatchMode(true);
        setSelectedOrderIds((prev) => {
          const next = state.additive ? { ...prev } : {};
          for (const id of hitList) next[id] = true;
          return next;
        });
        if (!order && hitList.length > 0) onSelectOrder(hitList[0]);
      }
    }
    setMarquee(null);
    setLassoIds(new Set());
  };

  return (
    <div
      className="notion-container cut-workspace p-4 sm:p-6 lg:h-full lg:overflow-hidden"
      onDragOver={(event) => event.preventDefault()}
      onDrop={dropFiles}
    >
      <div
        style={{ "--cut-sidebar-w": `${sidebarWidth}px` } as CSSProperties}
        className="flex flex-col lg:flex-row gap-4 lg:gap-0 lg:h-full"
      >
        {order && !batchMode && (
          <button type="button" className="panel mobile-orders"
            onClick={() => setListOpen(!listOpen)} aria-expanded={listOpen} aria-controls="cut-orders">
            {listOpen ? "Ẩn danh sách" : "Đổi đơn cắt"}
            <ChevronDown size={16} className={listOpen ? "rotate-180" : ""} />
          </button>
        )}
        <section id="cut-orders" className={`panel cut-sidebar overflow-hidden flex-col lg:flex lg:h-full lg:w-[var(--cut-sidebar-w)] lg:shrink-0 ${showOrderList ? "flex" : "hidden"}`}>
          <div className="flex items-center justify-between gap-1 pl-4 pr-2 pt-2.5">
            <h2 className="text-base font-semibold tracking-tight">
              Đơn cắt <span className="text-sm font-normal text-[var(--text-secondary)]">{orders.length}</span>
            </h2>
            <div className="flex items-center">
              {orders.length > 0 && (
                <button type="button" disabled={running} aria-pressed={batchMode}
                  className="px-1.5 py-2 text-xs font-medium text-[var(--brand)]"
                  onClick={() => {
                    setSelectedOrderIds({});
                    setBatchMode(!batchMode);
                  }}>
                  {batchMode ? "Hủy chọn" : "Chọn nhiều"}
                </button>
              )}
              <button type="button" disabled={running} title="Làm mới danh sách" aria-label="Làm mới danh sách"
                onClick={() => void onOrdersChanged()} className={ICON_ACTION_CLASS}>
                <RefreshCw size={15} />
              </button>
            </div>
          </div>
          <div className="px-3 pt-2 shrink-0">
            <div className="relative">
              <Search size={15} className="text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input type="search" value={orderSearch}
                onChange={(event) => setOrderSearch(event.target.value)}
                placeholder="Tìm đơn hàng" aria-label="Tìm đơn hàng"
                className="field !pl-9 !py-1.5 !min-h-9"
              />
            </div>
            {batchMode && (
              <div className="flex items-center justify-between text-xs pt-2">
                <span aria-live="polite">Đã chọn {totalSelectedCount} đơn</span>
                <button type="button" disabled={running || !visibleOrderIds.length}
                  onClick={toggleSelectAllVisible} className="py-1.5 px-1 font-medium text-[var(--brand)]">
                  {allVisibleChecked ? "Bỏ chọn" : "Chọn hết"}
                </button>
              </div>
            )}
          </div>

          <div
            ref={listRef}
            onPointerDown={startLasso}
            onPointerMove={moveLasso}
            onPointerUp={() => finishLasso(true)}
            onPointerCancel={() => finishLasso(false)}
            onClickCapture={(event) => {
              if (!suppressClickRef.current) return;
              event.preventDefault();
              event.stopPropagation();
              suppressClickRef.current = false;
            }}
            className="relative p-2 flex-1 min-h-0 overflow-y-auto space-y-1 select-none"
          >
            {filteredOrders.map((entry) => {
              const selected = entry.id === order?.id;
              const checked = Boolean(selectedOrderIds[entry.id]);
              const inLasso = lassoIds.has(entry.id);
              return (
                <div
                  key={entry.id}
                  data-order-id={entry.id}
                  className="cut-row"
                  data-current={selected}
                  data-selected={checked || inLasso}
                >
                  {batchMode && (
                    <input type="checkbox" disabled={running} checked={checked}
                      aria-label={`Chọn đơn ${entry.title}`}
                      onChange={() => toggleOrderSelection(entry.id)}
                      className="size-4 accent-[var(--btn-primary-bg)] cursor-pointer shrink-0"
                    />
                  )}
                  <button type="button" disabled={running} aria-pressed={selected}
                    onClick={() => {
                      setListOpen(false);
                      onSelectOrder(entry.id);
                    }}>
                    <span className="truncate">{entry.title}</span>
                    <span aria-hidden="true" className="shrink-0 text-xs tabular-nums">
                      {entry.summary
                        ? `${formatNumber(entry.summary.efficiency, 1)}%`
                        : `${formatNumber(entry.pieceCount)} mảnh`}
                    </span>
                  </button>
                </div>
              );
            })}

            {filteredOrders.length === 0 && (
              <div className="py-10 px-3 text-center text-sm text-[var(--text-secondary)]">
                {orders.length === 0
                  ? "Chưa có đơn hàng nào. Bấm nút tải lên để thêm tệp .json."
                  : "Không có đơn hàng nào khớp từ khóa."}
              </div>
            )}
            {marquee && (
              <div
                aria-hidden="true"
                style={{
                  left: `${marquee.left}px`,
                  top: `${marquee.top}px`,
                  width: `${marquee.width}px`,
                  height: `${marquee.height}px`,
                }}
                className="pointer-events-none absolute z-20 rounded-[6px] border-[1.5px] border-[var(--color-signal-blue)] bg-[var(--color-signal-blue)]/15"
              />
            )}
          </div>

          <div className="flex items-center gap-2 border-t border-[var(--border-hairline)] p-3">
            <button
              type="button"
              disabled={running}
              title="Chọn tệp JSON"
              aria-label="Tải tệp đơn hàng"
              onClick={() => fileInputRef.current?.click()}
              className="pill pill-secondary flex-1 !px-2 !text-xs !min-h-9"
            >
              <Upload size={15} /> Tải JSON lên
            </button>
            <button
              type="button"
              disabled={running}
              title="Tải thư mục đơn hàng (.json)"
              aria-label="Tải thư mục đơn hàng"
              onClick={() => folderInputRef.current?.click()}
              className="pill pill-secondary !px-2.5 !min-h-9"
            >
              <FolderUp className="w-3.5 h-3.5" />
            </button>
          </div>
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
          <input
            ref={folderInputRef}
            type="file"
            multiple
            hidden
            aria-label="Thư mục đơn hàng"
            onChange={(event) => {
              const files = [...(event.target.files ?? [])];
              event.target.value = "";
              void importFiles(files, true);
            }}
            {...FOLDER_INPUT_PROPS}
          />
        </section>

        <div
          role="separator"
          aria-orientation="vertical"
          aria-label="Chỉnh độ rộng danh sách đơn cắt"
          aria-valuemin={MIN_SIDEBAR_WIDTH}
          aria-valuemax={MAX_SIDEBAR_WIDTH}
          aria-valuenow={sidebarWidth}
          tabIndex={0}
          title="Kéo để chỉnh độ rộng · nhấp đúp để đặt lại"
          onPointerDown={startSplitResize}
          onPointerMove={moveSplitResize}
          onPointerUp={endSplitResize}
          onPointerCancel={endSplitResize}
          onDoubleClick={() => setSidebarWidth(DEFAULT_SIDEBAR_WIDTH)}
          onKeyDown={handleSplitKeyDown}
          className="hidden lg:flex w-4 shrink-0 cursor-col-resize items-center justify-center group select-none focus-visible:outline-none"
        >
          <span
            className={`w-1 rounded-full transition-all duration-150 ${
              resizingSplit
                ? "h-16 bg-[var(--btn-primary-bg)]"
                : "h-10 bg-[var(--border-strong)] group-hover:h-14 group-hover:bg-[var(--btn-primary-bg)] group-focus-visible:h-14 group-focus-visible:bg-[var(--btn-primary-bg)]"
            }`}
          />
        </div>

        <div ref={workspaceRef} className="flex-1 min-w-0 lg:h-full lg:overflow-y-auto lg:pr-1">
          <div className="space-y-4">
            {order && (
              <form className="panel order-setup p-5 flex flex-col gap-4" onSubmit={event => {
                event.preventDefault();
                if (!running && !hasNoRatio && !hasNoProducts && !savingOrder) void calculate();
              }}>
                <div className="cut-heading">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1">
                      <h1 className="text-xl font-semibold tracking-tight break-all">{order.title}</h1>
                      <button type="button" className={ICON_ACTION_CLASS}
                        disabled={running || savingOrder || editingInfo} aria-expanded={editingInfo}
                        aria-label="Sửa đơn" title="Sửa đơn"
                        onClick={() => setEditingInfo(true)}>
                        <Pencil size={15} />
                      </button>
                    </div>
                    <p className="cut-meta">
                      {order.customer && <span>{order.customer}</span>}
                      <span>{formatNumber(totalPiecesCount)} sản phẩm</span>
                      <span>{allSizes.length} cỡ</span>
                      <span>Khổ vải {formatNumber(order.data.W)} mm</span>
                    </p>
                  </div>
                  <div className="cut-actions">
                    <button type="button" aria-expanded={settingsOpen} aria-controls="cut-settings"
                      className={`pill ${settingsOpen ? "pill-ghost" : "pill-secondary"} !min-h-9`}
                      onClick={(event) => {
                        if (settingsOpen && (hasNoRatio || !event.currentTarget.form?.reportValidity())) return;
                        setShowSettings(!settingsOpen);
                      }}>
                      <SlidersHorizontal size={16} /> Thiết lập
                      <ChevronDown size={14} className={settingsOpen ? "rotate-180" : ""} />
                    </button>
                    <button
                      type={running ? "button" : "submit"}
                      disabled={!running && (hasNoRatio || hasNoProducts || savingOrder)}
                      onClick={running ? () => cancelRef.current?.() : undefined}
                      className="pill pill-primary !min-h-9"
                    >
                      {running ? (
                        <>
                          <Square className="w-3.5 h-3.5 fill-current" />
                          Dừng tính
                        </>
                      ) : (
                        <>
                          <Play className="w-3.5 h-3.5 fill-current" />
                          {settings.mode === "plan"
                            ? `${shownResult && !totalSelectedCount ? "Tính lại" : "Lập kế hoạch"}${runBatchLabel}`
                            : `Giác sơ đồ${runBatchLabel}`}
                        </>
                      )}
                    </button>
                  </div>
                </div>

                {editingInfo && (
                  <div className="rounded-xl bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-4 space-y-3">
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      <label className="block text-sm min-w-0">
                        <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                          Tên đơn
                        </span>
                        <input
                          disabled={running || savingOrder}
                          value={draftTitle}
                          onChange={(event) =>
                            setDraftTitle(event.target.value)
                          }
                          className={INLINE_INPUT_CLASS}
                        />
                      </label>
                      <label className="block text-sm min-w-0">
                        <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                          Khách hàng
                        </span>
                        <input
                          disabled={running || savingOrder}
                          value={draftCustomer}
                          placeholder="Nhập tên khách hàng..."
                          onChange={(event) =>
                            setDraftCustomer(event.target.value)
                          }
                          className={INLINE_INPUT_CLASS}
                        />
                      </label>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                      {allSizes.map((size) => (
                        <label key={size} className="block text-sm min-w-0">
                          <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                            Cỡ {size}
                          </span>
                          <input
                            type="number"
                            min={0}
                            step={1}
                            disabled={running || savingOrder}
                            value={draftCounts[size] ?? 0}
                            onChange={(event) =>
                              setDraftCounts((prev) => ({
                                ...prev,
                                [size]: Math.max(
                                  0,
                                  Math.floor(Number(event.target.value) || 0)
                                ),
                              }))
                            }
                            className={INLINE_INPUT_CLASS}
                          />
                        </label>
                      ))}
                    </div>

                    {quantitiesChanged && (
                      <p className="text-xs text-[var(--text-body)]">
                        Đổi số lượng sẽ bỏ kế hoạch cắt cũ khi lưu hoặc tính
                        lại.
                      </p>
                    )}

                    <div className="flex flex-wrap justify-end gap-2">
                      <button type="button" disabled={running || savingOrder}
                        className="mr-auto inline-flex gap-1.5 items-center text-xs text-ppj-red"
                        onClick={() => onDeleteOrder(order.id)}>
                        <Trash2 size={15} /> Xóa đơn
                      </button>
                      <button
                        type="button"
                        disabled={running || savingOrder}
                        onClick={resetDraft}
                        className="pill pill-secondary !min-h-8 !py-1 !px-3 text-xs"
                      >
                        Hủy
                      </button>
                      <button
                        type="button"
                        disabled={running || savingOrder || hasNoProducts}
                        onClick={() => void saveInlineOrder()}
                        className="pill pill-primary !min-h-8 !py-1 !px-3 text-xs"
                      >
                        Lưu thay đổi
                      </button>
                    </div>
                  </div>
                )}

                {incompleteSizes.map((message) => (
                  <p
                    key={message}
                    role="alert"
                    className="rounded-lg bg-ppj-red-tint px-3 py-2 text-sm text-ppj-red"
                  >
                    Kiểm tra bộ rập: {message}
                  </p>
                ))}

                <div id="cut-settings" hidden={!settingsOpen}>
                  <CutSettings
                    data={order.data}
                    settings={settings}
                    disabled={running}
                    orderCount={totalSelectedCount > 0 ? totalSelectedCount : 1}
                    importingExcel={importingExcel}
                    onChange={(next) => {
                      setShowSettings(true);
                      setSettings(next);
                    }}
                    onDownloadTemplate={handleDownloadTemplate}
                    onImportExcel={(file) => void handleImportExcel(file)}
                  />
                </div>
                {importNotice !== null && (
                  <p
                    role="status"
                    className="rounded-lg bg-[var(--success-bg)] px-3 py-2 text-xs text-[var(--success)]"
                  >
                    {importNotice}
                  </p>
                )}
                {hasNoRatio && <p role="alert" className="text-sm text-ppj-red">Nhập tỉ lệ lớn hơn 0 cho ít nhất một cỡ.</p>}

                {startedAtMs !== null && (
                  <RunningProgress
                    title={calculatingTitle}
                    status={status}
                    startedAtMs={startedAtMs}
                    timeLimitSec={activeTimeLimitSec}
                    runUntil={activeRunUntil}
                  />
                )}
              </form>
            )}

            <div className="min-w-0 space-y-4">
              <div ref={resultRef} className="space-y-4 scroll-mt-4">
                {error !== null && (
                  <p
                    role="alert"
                    className="panel border-ppj-red/30 bg-ppj-red-tint p-4 text-sm text-ppj-red"
                  >
                    {error}
                  </p>
                )}
                {order && shownResult && !running && (quantitiesChanged || JSON.stringify(normalizeSettings(settings)) !== JSON.stringify(normalizeSettings(shownResult.settings))) && (
                  <p role="status" className="rounded-xl bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning)]">
                    Kết quả bên dưới thuộc lần tính trước. Hãy chạy lại để áp dụng thay đổi.
                  </p>
                )}
                {order && shownResult ? (
                  <CutResult
                    key={`${order.id}-${settings.mode}-${shownResult.elapsedSec}`}
                    order={order}
                    result={shownResult}
                    onChangeMarker={changeMarker}
                    simulationSlot={
                      simulatedData ? (
                        <Suspense fallback={null}>
                          <GarmentSimulation data={simulatedData} />
                        </Suspense>
                      ) : undefined
                    }
                  />
                ) : (
                  !running && !order && (
                    <section className="panel import-order text-center space-y-3">
                      <img src="/patterns.svg" alt="" className="mx-auto w-56" />
                      <h2 className="text-xl font-semibold text-[var(--text-primary)]">Bắt đầu kế hoạch cắt</h2>
                      <p className="mx-auto max-w-md text-sm text-[var(--text-body)]">
                        Chọn đơn có sẵn hoặc kéo thả tệp JSON vào đây.
                      </p>
                      <div className="pt-1">
                        <button type="button" onClick={() => fileInputRef.current?.click()} className="pill pill-primary">
                          <Upload size={16} /> Chọn tệp JSON
                        </button>
                      </div>
                    </section>
                  )
                )}
              </div>
              {order && !shownResult && !running && (
                <section className="panel p-5">
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <h2 className="font-semibold">Số lượng theo cỡ</h2>
                    <button type="button" className="pill pill-secondary !min-h-9"
                      aria-expanded={showSimulation} onClick={() => setShowSimulation(!showSimulation)}>
                      <Box size={16} /> {showSimulation ? "Ẩn mô phỏng" : "Mô phỏng 3D"}
                    </button>
                  </div>
                  <dl className="flex flex-wrap gap-x-10 gap-y-3 pt-4">
                    {allSizes.map(size => (
                      <div key={size}>
                        <dt className="text-sm text-[var(--text-secondary)]">Cỡ {size}</dt>
                        <dd className="text-lg font-semibold tabular-nums">{formatNumber(order.data.order[size])}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              )}
              {simulatedData && !shownResult && !running && showSimulation && (
                <Suspense fallback={null}>
                  <GarmentSimulation data={simulatedData} />
                </Suspense>
              )}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
