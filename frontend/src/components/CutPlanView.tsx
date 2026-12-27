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
  ChevronRight,
  Folder,
  FolderOpen,
  FolderPlus,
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
  CutOrderOrganizeUpdate,
  loadCutOrder,
  organizeCutOrders,
  peekCutOrder,
  prefetchCutOrder,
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
  formatDurationVi,
  formatNumber,
  evaluatePlans,
  fabricWidthError,
  limitFieldError,
  MAX_TABLE_LENGTH_MM,
  normalizeSettings,
  runSecondsOf,
  settingsForOpenedOrder,
  orderedSizes,
  parseOrderData,
  resolveRunUntilMs,
  settingsSignature,
  sortSizes,
  summarizePlan,
  sumOf,
} from "../data/cutPlan";
import {
  CutPlan,
  CutOrder,
  CutOrderEntry,
  Marker,
  OrderData,
  PlanResult,
  PlanSettings,
  SizeCounts,
} from "../types/cutting";
import { shortestLength } from "../data/setSuggestion";
import { CutResult } from "./CutResult";
import { CutSettings } from "./CutSettings";
import { FabricWidth } from "./FabricWidth";
import { sameCounts, SizeQuantities } from "./SizeQuantities";

const GarmentSimulation = lazy(async () => {
  const { GarmentSimulation: component } = await import("./GarmentSimulation");
  return { default: component };
});

interface CutPlanViewProps {
  orders: CutOrderEntry[];
  activeOrderId: string | null;
  activeRunId?: string | null;
  onSelectOrder: (orderId: string | null) => void;
  onSelectRun?: (runId: string | null) => void;
  onOrdersChanged: () => Promise<void>;
  onDeleteOrder: (orderId: string) => void;
  onDeleteOrders: (ids: string[], label: string) => void;
}

function createRunId(): string {
  return (
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
  );
}

interface CutFolderNode {
  path: string;
  name: string;
  folders: CutFolderNode[];
  orders: CutOrderEntry[];
  allOrderIds: string[];
}

interface ImportedFile {
  file: File;
  folder: string;
}

type DragPayload =
  | { kind: "orders"; ids: string[] }
  | { kind: "folder"; path: string };

type DropTarget =
  | { kind: "folder"; path: string }
  | { kind: "order"; id: string; position: "before" | "after" }
  | { kind: "root" }
  | null;

const INTERNAL_DRAG_MIME = "application/x-ppnest-drag";
const CUSTOM_FOLDERS_STORAGE_KEY = "ppnest-cut-folders";

function compareOrderEntries(a: CutOrderEntry, b: CutOrderEntry): number {
  const ao = a.sortOrder ?? Number.POSITIVE_INFINITY;
  const bo = b.sortOrder ?? Number.POSITIVE_INFINITY;
  if (ao !== bo) return ao - bo;
  return b.updatedAtMs - a.updatedAtMs;
}

function normalizeFolderInput(raw: string): string {
  return raw
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part !== "" && part !== "." && part !== "..")
    .join("/");
}

function folderFromPath(relativePath: string): string {
  const parts = relativePath
    .replace(/\\/g, "/")
    .split("/")
    .map((part) => part.trim())
    .filter((part) => part !== "" && part !== "." && part !== "..");
  parts.pop();
  return parts.join("/");
}

function readAllEntries(
  reader: FileSystemDirectoryReader
): Promise<FileSystemEntry[]> {
  return new Promise((resolve, reject) => {
    const collected: FileSystemEntry[] = [];
    const readNext = () => {
      reader.readEntries((batch) => {
        if (batch.length === 0) {
          resolve(collected);
          return;
        }
        collected.push(...batch);
        readNext();
      }, reject);
    };
    readNext();
  });
}

async function collectEntryFiles(
  entry: FileSystemEntry,
  parentFolder: string
): Promise<ImportedFile[]> {
  if (entry.isFile) {
    const file = await new Promise<File>((resolve, reject) =>
      (entry as FileSystemFileEntry).file(resolve, reject)
    );
    return [{ file, folder: parentFolder }];
  }
  if (entry.isDirectory) {
    const nextFolder = parentFolder ? `${parentFolder}/${entry.name}` : entry.name;
    const children = await readAllEntries(
      (entry as FileSystemDirectoryEntry).createReader()
    );
    const nested = await Promise.all(
      children.map((child) => collectEntryFiles(child, nextFolder))
    );
    return nested.flat();
  }
  return [];
}

async function readDroppedFiles(
  dataTransfer: DataTransfer
): Promise<ImportedFile[]> {
  const items = [...(dataTransfer.items ?? [])];
  const entries = items
    .map((item) =>
      typeof item.webkitGetAsEntry === "function"
        ? item.webkitGetAsEntry()
        : null
    )
    .filter((entry): entry is FileSystemEntry => entry !== null);
  if (entries.some((entry) => entry.isDirectory)) {
    const nested = await Promise.all(
      entries.map((entry) => collectEntryFiles(entry, ""))
    );
    return nested.flat();
  }
  return [...dataTransfer.files].map((file) => ({ file, folder: "" }));
}

function buildCutFolderTree(
  entries: CutOrderEntry[],
  extraFolders: string[] = []
): CutFolderNode {
  const root: CutFolderNode = {
    path: "",
    name: "",
    folders: [],
    orders: [],
    allOrderIds: [],
  };
  const folderMaps = new WeakMap<CutFolderNode, Map<string, CutFolderNode>>();
  const getMap = (node: CutFolderNode) => {
    let map = folderMaps.get(node);
    if (!map) {
      map = new Map<string, CutFolderNode>();
      folderMaps.set(node, map);
    }
    return map;
  };
  const ensureFolder = (folderPath: string): CutFolderNode => {
    const segments = folderPath
      .replace(/\\/g, "/")
      .split("/")
      .map((s) => s.trim())
      .filter((s) => s !== "" && s !== "." && s !== "..");
    let current = root;
    let currentPath = "";
    for (const segment of segments) {
      currentPath = currentPath ? `${currentPath}/${segment}` : segment;
      const map = getMap(current);
      let child = map.get(segment);
      if (!child) {
        child = {
          path: currentPath,
          name: segment,
          folders: [],
          orders: [],
          allOrderIds: [],
        };
        map.set(segment, child);
        current.folders.push(child);
      }
      current = child;
    }
    return current;
  };

  for (const folderPath of extraFolders) {
    ensureFolder(folderPath);
  }
  for (const entry of entries) {
    ensureFolder(entry.folder ?? "").orders.push(entry);
  }

  const finalize = (node: CutFolderNode): string[] => {
    node.folders.sort((a, b) => a.name.localeCompare(b.name, "vi", { numeric: true }));
    const ids: string[] = [];
    for (const child of node.folders) ids.push(...finalize(child));
    for (const order of node.orders) ids.push(order.id);
    node.allOrderIds = ids;
    return ids;
  };
  finalize(root);
  return root;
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
  if (progress.fabricMeters) {
    return `Đã có cách cắt hết ${formatNumber(progress.fabricMeters, 1)} m vải, đang tìm cách ít hơn`;
  }
  const label = STAGE_LABELS[progress.stage] ?? "Đang tính";
  return progress.total > 1
    ? `${label} (${progress.done}/${progress.total})`
    : label;
}

function messageOf(reason: unknown): string {
  return reason instanceof Error ? reason.message : String(reason);
}

function withSummary(result: PlanResult, order: CutOrder): PlanResult {
  const { figures, issues, recommendedIndex } = evaluatePlans(result.plans, order.data, result.settings);
  if (recommendedIndex < 0) {
    throw new Error(`Không có phương án hợp lệ. ${issues[0]?.[0]?.message ?? "Hãy thử thay đổi giới hạn."}`);
  }
  return {
    ...result,
    recommendedIndex,
    summary: result.settings.mode === "plan" ? summarizePlan(figures[recommendedIndex]) : null,
  };
}

function resultSlotOf({ mode }: PlanSettings): "result" | "markerResult" {
  return mode === "plan" ? "result" : "markerResult";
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
const PREFETCH_DELAY_MS = 70;

type IdleWindow = Window & {
  requestIdleCallback?: (callback: () => void) => number;
  cancelIdleCallback?: (handle: number) => void;
};

function scheduleIdle(task: () => void): () => void {
  const idleWindow = window as IdleWindow;
  if (idleWindow.requestIdleCallback && idleWindow.cancelIdleCallback) {
    const handle = idleWindow.requestIdleCallback(task);
    return () => idleWindow.cancelIdleCallback?.(handle);
  }
  const timer = window.setTimeout(task, 0);
  return () => window.clearTimeout(timer);
}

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
  stopsItself,
}: {
  title: string;
  status: SolverProgress | null;
  startedAtMs: number;
  timeLimitSec: number;
  runUntil?: string | null;
  stopsItself: boolean;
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
          {stopsItself
            ? `${Math.floor(elapsedSec)}s · tự dừng, tối đa ${formatDurationVi(timeLimitSec)}`
            : `${Math.floor(elapsedSec)}/${timeLimitSec}s`}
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
  activeRunId = null,
  onSelectOrder,
  onSelectRun,
  onOrdersChanged,
  onDeleteOrder,
  onDeleteOrders,
}: CutPlanViewProps) {
  const [order, setOrder] = useState<CutOrder | null>(null);
  const [editingInfo, setEditingInfo] = useState(false);
  const [draftTitle, setDraftTitle] = useState("");
  const [draftCustomer, setDraftCustomer] = useState("");
  const [draftCounts, setDraftCounts] = useState<SizeCounts>({});
  const [draftWidth, setDraftWidth] = useState(0);
  const [savingOrder, setSavingOrder] = useState(false);
  const [settings, setSettings] = useState<PlanSettings>(DEFAULT_SETTINGS);
  const [status, setStatus] = useState<SolverProgress | null>(null);
  const [startedAtMs, setStartedAtMs] = useState<number | null>(null);
  const [activeTimeLimitSec, setActiveTimeLimitSec] = useState<number>(
    DEFAULT_SETTINGS.timeLimitSec
  );
  const [partial, setPartial] = useState<{
    orderId: string;
    result: PlanResult;
  } | null>(null);
  const [stopsItself, setStopsItself] = useState(false);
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
  const [collapsedFolders, setCollapsedFolders] = useState<
    Record<string, boolean>
  >({});
  const [customFolders, setCustomFolders] = useState<string[]>(() => {
    try {
      const parsed = JSON.parse(
        localStorage.getItem(CUSTOM_FOLDERS_STORAGE_KEY) ?? "[]"
      );
      return Array.isArray(parsed)
        ? parsed.filter((item): item is string => typeof item === "string")
        : [];
    } catch {
      return [];
    }
  });
  const [creatingFolder, setCreatingFolder] = useState(false);
  const [newFolderName, setNewFolderName] = useState("");
  const [dropTarget, setDropTarget] = useState<DropTarget>(null);
  const [isDraggingInternal, setIsDraggingInternal] = useState(false);
  const dragPayloadRef = useRef<DragPayload | null>(null);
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
  const orderRef = useRef<CutOrder | null>(null);
  orderRef.current = order;
  const prefetchTimerRef = useRef<number | null>(null);
  const cancelIdleWarmupRef = useRef<(() => void) | null>(null);
  const mountedRef = useRef(true);

  const cancelScheduledPrefetch = () => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current);
      prefetchTimerRef.current = null;
    }
  };

  const schedulePrefetch = (entry: CutOrderEntry) => {
    if (running || entry.id === activeOrderId) return;
    if (peekCutOrder(entry.id, entry.updatedAtMs)) return;
    cancelScheduledPrefetch();
    prefetchTimerRef.current = window.setTimeout(() => {
      prefetchTimerRef.current = null;
      void prefetchCutOrder(entry.id, entry.updatedAtMs).then((loaded) => {
        if (!mountedRef.current || !loaded?.result?.plans) return;
        const { plans, settings: savedSettings } = loaded.result;
        const data = loaded.data;
        cancelIdleWarmupRef.current?.();
        cancelIdleWarmupRef.current = scheduleIdle(() => {
          cancelIdleWarmupRef.current = null;
          if (!mountedRef.current) return;
          evaluatePlans(plans, data, savedSettings);
        });
      });
    }, PREFETCH_DELAY_MS);
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      cancelScheduledPrefetch();
      cancelIdleWarmupRef.current?.();
      cancelIdleWarmupRef.current = null;
    };
  }, []);
  const running = startedAtMs !== null;
  const matchedRun =
    settings.mode === "plan" && activeRunId
      ? order?.resultHistory?.find((item) => item.runId === activeRunId) ?? null
      : null;
  const foundSoFar =
    partial !== null && partial.orderId === order?.id ? partial.result : null;
  const shownResult = foundSoFar ?? matchedRun ?? order?.[resultSlotOf(settings)] ?? null;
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
    localStorage.setItem(
      CUSTOM_FOLDERS_STORAGE_KEY,
      JSON.stringify(customFolders)
    );
  }, [customFolders]);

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

  const syncDrafts = (target: CutOrder | null) => {
    if (!target) {
      setDraftTitle("");
      setDraftCustomer("");
      setDraftCounts({});
      setDraftWidth(0);
      return;
    }
    setDraftTitle(target.title);
    setDraftCustomer(target.customer);
    setDraftCounts({ ...target.data.order });
    setDraftWidth(target.data.W);
  };

  useEffect(() => {
    if (activeOrderId === null || activeVersion === undefined) {
      orderRef.current = null;
      setOrder(null);
      syncDrafts(null);
      return;
    }
    const applyLoaded = (loaded: CutOrder) => {
      const previous = orderRef.current;
      const isDifferentOrder = previous?.id !== loaded.id;
      const nextOrder =
        !isDifferentOrder &&
        previous !== null &&
        JSON.stringify(previous.data) === JSON.stringify(loaded.data)
          ? { ...loaded, data: previous.data }
          : loaded;
      orderRef.current = nextOrder;
      setOrder(nextOrder);
      syncDrafts(nextOrder);
      if (isDifferentOrder) {
        const selectedRun = activeRunId
          ? loaded.resultHistory?.find((item) => item.runId === activeRunId)
          : null;
        setSettings(
          selectedRun
            ? normalizeSettings(selectedRun.settings)
            : settingsForOpenedOrder(loaded.result?.settings)
        );
        setError(null);
      }
    };
    const cached = peekCutOrder(activeOrderId, activeVersion);
    if (cached) {
      applyLoaded(cached);
      return;
    }
    let isCurrent = true;
    const controller = new AbortController();
    loadCutOrder(activeOrderId, {
      updatedAtMs: activeVersion,
      signal: controller.signal,
    })
      .then((loaded) => {
        if (!isCurrent || controller.signal.aborted) return;
        applyLoaded(loaded);
      })
      .catch((reason: unknown) => {
        if (!isCurrent || controller.signal.aborted) return;
        setError(messageOf(reason));
      });
    return () => {
      isCurrent = false;
      controller.abort();
    };
  }, [activeOrderId, activeVersion]);

  useEffect(() => {
    if (!order || !activeRunId) return;
    const matched = order.resultHistory?.find(
      (item) => item.runId === activeRunId
    );
    if (matched) {
      setSettings(normalizeSettings(matched.settings));
      setError(null);
    }
  }, [activeRunId, order?.id, order?.resultHistory]);

  const importFiles = useCallback(
    async (items: ImportedFile[], jsonOnly = false) => {
      const targetItems = jsonOnly
        ? items.filter((item) => item.file.name.toLowerCase().endsWith(".json"))
        : items;
      if (targetItems.length === 0) {
        if (jsonOnly) setError("Thư mục không có tệp .json nào");
        return;
      }
      setError(null);
      const problems: string[] = [];
      let lastId: string | null = null;
      for (const { file, folder } of targetItems) {
        try {
          const data = parseOrderData(await file.text());
          const saved = await saveCutOrder({
            title: file.name.replace(/\.json$/i, ""),
            folder,
            data,
            fileOrder: data.order,
            fileWidth: data.W,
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
    const stored: PlanResult = {
      ...withSummary(result, target),
      completedAtMs: Date.now(),
      runId: result.runId ?? createRunId(),
    };
    const latest = await loadCutOrder(target.id);
    if (JSON.stringify(latest.data) !== JSON.stringify(target.data)) {
      throw new Error("Số lượng hoặc khổ vải của đơn vừa được sửa, hãy tính lại");
    }
    if (slot === "result" && stored.summary !== null) {
      const baseHistory: PlanResult[] =
        Array.isArray(latest.resultHistory) && latest.resultHistory.length > 0
          ? latest.resultHistory
          : latest.result?.summary
            ? [{ ...latest.result, runId: latest.result.runId ?? "latest" }]
            : [];
      const sig = settingsSignature(stored.settings);
      const existingIndex = baseHistory.findIndex(
        (item) => settingsSignature(item.settings) === sig
      );
      const nextHistory = [...baseHistory];
      if (existingIndex >= 0) {
        stored.runId = baseHistory[existingIndex].runId ?? stored.runId;
        nextHistory[existingIndex] = stored;
      } else {
        nextHistory.push(stored);
      }
      setOrder((known) =>
        known?.id === target.id
          ? { ...known, result: stored, resultHistory: nextHistory }
          : known
      );
      await saveCutOrder({
        id: target.id,
        result: stored,
        resultHistory: nextHistory,
      });
      onSelectRun?.(stored.runId ?? null);
    } else {
      setOrder((known) =>
        known?.id === target.id ? { ...known, [slot]: stored } : known
      );
      await saveCutOrder({ id: target.id, [slot]: stored });
    }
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
    const nextData: OrderData = {
      ...order.data,
      W: draftWidth,
      order: draftCounts,
    };
    const widthProblem = fabricWidthError(nextData);
    if (widthProblem) {
      setError(widthProblem);
      return null;
    }
    setSavingOrder(true);
    setError(null);
    try {
      const sameData =
        order.data.W === draftWidth &&
        sameCounts(order.data.order, draftCounts);
      const changes = sameData
        ? {}
        : {
            data: nextData,
            fileWidth: order.fileWidth ?? order.data.W,
            result: null,
            resultHistory: [],
            markerResult: null,
          };
      const saved = await saveCutOrder({
        id: order.id,
        title: trimmedTitle,
        customer: draftCustomer.trim(),
        ...changes,
      });
      const nextOrder = sameData ? { ...saved, data: order.data } : saved;
      orderRef.current = nextOrder;
      setOrder(nextOrder);
      syncDrafts(nextOrder);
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
    syncDrafts(order);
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
      const nextCounts = imported.orderCounts ?? order.data.order;
      const nextData: OrderData = {
        ...order.data,
        W: imported.fabricWidth ?? order.data.W,
        order: nextCounts,
      };
      const widthProblem = fabricWidthError(nextData);
      if (widthProblem) throw new Error(widthProblem);
      const dataChanged =
        nextData.W !== order.data.W ||
        JSON.stringify(nextCounts) !== JSON.stringify(order.data.order);
      const infoChanged =
        nextTitle !== order.title || nextCustomer !== order.customer;

      if (dataChanged || infoChanged) {
        const changes = dataChanged
          ? {
              data: nextData,
              fileWidth: order.fileWidth ?? order.data.W,
              result: null,
              resultHistory: [],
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
        orderRef.current = nextOrder;
        setOrder(nextOrder);
        syncDrafts(nextOrder);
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

  const storeStoppedResult = async (target: CutOrder, found: PlanResult) => {
    const { resultHistory = [], result } = await loadCutOrder(target.id);
    const known = [...resultHistory, ...(result ? [result] : [])].filter(
      (item) =>
        settingsSignature(item.settings) === settingsSignature(found.settings)
    );
    const efficiency = withSummary(found, target).summary?.efficiency ?? 0;
    if (known.some((item) => (item.summary?.efficiency ?? 0) >= efficiency)) {
      return false;
    }
    await storeResult(target, found);
    return true;
  };

  const calculate = async () => {
    const chosen = settings;
    const checkedIds = orders
      .filter((entry) => selectedOrderIds[entry.id])
      .map((entry) => entry.id);
    const targetIds =
      checkedIds.length > 0 ? checkedIds : order ? [order.id] : [];
    if (targetIds.length === 0) return;

    const deadlineMs = chosen.runUntil
      ? resolveRunUntilMs(chosen.runUntil)
      : null;
    if (chosen.runUntil && deadlineMs === null) {
      setError("Giờ hẹn chạy tới không hợp lệ (dùng HH:MM).");
      return;
    }
    if (!chosen.runUntil && (!Number.isFinite(chosen.timeLimitSec) || chosen.timeLimitSec < 1)) {
      setError("Thời gian chạy trên mỗi tệp phải lớn hơn hoặc bằng 1 giây.");
      return;
    }
    if (!Number.isFinite(chosen.minGapMm) || chosen.minGapMm < 0) {
      setError("Khoảng tối thiểu giữa 2 tấm vải phải lớn hơn hoặc bằng 0.");
      return;
    }
    const layersError = limitFieldError(
      "maxLayers",
      chosen.mode === "plan" ? chosen.maxLayers : null
    );
    if (layersError) {
      setError(layersError);
      return;
    }
    const lengthError = limitFieldError("maxLength", chosen.maxLength);
    if (lengthError) {
      setError(lengthError);
      return;
    }

    let activeUpdated = order;
    if (order && hasDraftChanges) {
      activeUpdated = await saveInlineOrder();
      if (!activeUpdated) return;
    }

    batchCancelledRef.current = false;
    setShowSettings(false);
    workspaceRef.current?.scrollTo({ top: 0 });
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
            : runSecondsOf(chosen);
        if (fileTimeSec <= 0) {
          problems.push(
            `Đã tới giờ hẹn ${chosen.runUntil}, hoàn tất ${index}/${targetIds.length} đơn`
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
        setActiveRunUntil(chosen.runUntil ?? null);
        setStopsItself(
          chosen.mode === "plan" && Boolean(chosen.autoStop)
        );
        setCalculatingTitle(
          targetIds.length > 1
            ? `${index + 1}/${targetIds.length} (${target.title})`
            : target.title
        );
        const runSettings: PlanSettings = {
          ...chosen,
          timeLimitSec: fileTimeSec,
          autoStop: deadlineMs === null && Boolean(chosen.autoStop),
        };
        const resultOf = (plans: CutPlan[]): PlanResult => ({
          settings: chosen,
          plans,
          recommendedIndex: 0,
          elapsedSec: (Date.now() - started) / 1000,
          summary: null,
        });
        let found: PlanResult | null = null;
        const run = startPlan(
          target.data,
          runSettings,
          setStatus,
          ({ plans }) => {
            found = resultOf(plans);
            setPartial({ orderId: target.id, result: found });
          }
        );
        cancelRef.current = () => {
          batchCancelledRef.current = true;
          run.cancel();
        };
        try {
          const { plans } = await run.finished;
          await storeResult(target, resultOf(plans));
          lastCompletedId = target.id;
        } catch (reason) {
          if (reason instanceof CancelledError) {
            if (found && (await storeStoppedResult(target, found))) {
              lastCompletedId = target.id;
            }
            break;
          }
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
      setPartial(null);
      setActiveRunUntil(null);
    }
  };

  const changeMarker = (planIndex: number, marker: Marker) => {
    if (!order || !shownResult || running) return;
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
    }).catch((reason: unknown) => setError(messageOf(reason)));
  };

  const dropFiles = (event: DragEvent) => {
    event.preventDefault();
    if (running || event.dataTransfer.types.includes(INTERNAL_DRAG_MIME)) return;
    void readDroppedFiles(event.dataTransfer).then((items) => {
      const excelFile = order
        ? items.find((item) =>
            item.file.name.toLowerCase().endsWith(".xlsx")
          )?.file
        : undefined;
      if (excelFile) {
        void handleImportExcel(excelFile);
      }
      const jsonItems = items.filter((item) =>
        item.file.name.toLowerCase().endsWith(".json")
      );
      if (jsonItems.length > 0) {
        void importFiles(jsonItems);
      } else if (!excelFile && items.length > 0) {
        void importFiles(items);
      }
    });
  };

  const allSizes = order
    ? sortSizes([...new Set(order.data.pieces.map((piece) => piece.size))])
    : [];
  const plannedData: OrderData | null = order
    ? { ...order.data, W: draftWidth, order: draftCounts }
    : null;
  const widthError = plannedData ? fabricWidthError(plannedData) : null;
  const incompleteSizes = plannedData ? findIncompleteSizes(plannedData) : [];
  const hasNoRatio =
    settings.mode === "marker" &&
    settings.ratio !== null &&
    sumOf(Object.values(settings.ratio)) === 0;
  const orderDataChanged =
    order !== null &&
    (order.data.W !== draftWidth ||
      !sameCounts(order.data.order, draftCounts));
  const hasDraftChanges =
    order !== null &&
    (draftTitle.trim() !== order.title ||
      draftCustomer.trim() !== order.customer ||
      orderDataChanged);
  const hasNoProducts =
    order !== null &&
    Object.values(draftCounts).every((count) => count === 0);

  const filteredOrders = useMemo(() => {
    const query = orderSearch.trim().toLowerCase();
    return [...orders]
      .sort(compareOrderEntries)
      .filter(
        (entry) =>
          !query ||
          entry.title.toLowerCase().includes(query) ||
          entry.customer.toLowerCase().includes(query) ||
          (entry.folder ?? "").toLowerCase().includes(query)
      );
  }, [orders, orderSearch]);

  const folderTree = useMemo(() => {
    const query = orderSearch.trim().toLowerCase();
    const visibleExtras = query
      ? customFolders.filter((path) => path.toLowerCase().includes(query))
      : customFolders;
    return buildCutFolderTree(filteredOrders, visibleExtras);
  }, [filteredOrders, customFolders, orderSearch]);

  const visibleOrderIds = filteredOrders.map((entry) => entry.id);
  const selectedVisibleCount = visibleOrderIds.filter(
    (id) => selectedOrderIds[id]
  ).length;
  const allVisibleChecked =
    visibleOrderIds.length > 0 &&
    selectedVisibleCount === visibleOrderIds.length;
  const selectedIds = orders
    .filter((entry) => selectedOrderIds[entry.id])
    .map((entry) => entry.id);
  const totalSelectedCount = selectedIds.length;

  const includesThisOrder =
    order !== null &&
    (totalSelectedCount === 0 || Boolean(selectedOrderIds[order.id]));
  const neededLength =
    plannedData && settings.mode === "marker" && settings.ratio !== null
      ? shortestLength(plannedData, settings.ratio)
      : 0;
  const maxLayersError = limitFieldError(
    "maxLayers",
    settings.mode === "plan" ? settings.maxLayers : null
  );
  const maxLengthError = limitFieldError("maxLength", settings.maxLength);
  const effectiveMaxLength =
    settings.maxLength === null
      ? MAX_TABLE_LENGTH_MM
      : Math.min(settings.maxLength, MAX_TABLE_LENGTH_MM);
  const isTableTooShort =
    includesThisOrder && neededLength > effectiveMaxLength;
  const cannotRun =
    hasNoRatio ||
    hasNoProducts ||
    widthError !== null ||
    isTableTooShort ||
    Boolean(maxLayersError) ||
    Boolean(maxLengthError) ||
    savingOrder;

  const toggleOrderSelection = (id: string) => {
    const willCheck = !selectedOrderIds[id];
    setSelectedOrderIds((prev) => ({ ...prev, [id]: willCheck }));
    if (willCheck && !order) onSelectOrder(id);
  };

  const toggleFolderSelection = (ids: string[]) => {
    if (ids.length === 0) return;
    const allChecked = ids.every((id) => selectedOrderIds[id]);
    setSelectedOrderIds((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        if (allChecked) delete next[id];
        else next[id] = true;
      }
      return next;
    });
    if (!allChecked && !order) onSelectOrder(ids[0]);
  };

  const describeSelectedForDelete = (): string => {
    const selectedSet = new Set(selectedIds);
    let folderCount = 0;
    const coveredIds = new Set<string>();
    const walk = (node: CutFolderNode) => {
      if (
        node.path &&
        node.allOrderIds.length > 0 &&
        node.allOrderIds.every((id) => selectedSet.has(id))
      ) {
        folderCount += 1;
        for (const id of node.allOrderIds) coveredIds.add(id);
        return;
      }
      for (const child of node.folders) walk(child);
    };
    walk(folderTree);
    if (folderCount > 0 && coveredIds.size === selectedSet.size) {
      return `${folderCount} thư mục (${selectedIds.length} đơn)`;
    }
    return `${selectedIds.length} đơn cắt`;
  };

  const isSearching = orderSearch.trim() !== "";

  const clearDragState = () => {
    dragPayloadRef.current = null;
    setIsDraggingInternal(false);
    setDropTarget(null);
  };

  const applyOrganize = async (updates: CutOrderOrganizeUpdate[]) => {
    if (updates.length === 0) return;
    setError(null);
    try {
      await organizeCutOrders(updates);
      await onOrdersChanged();
    } catch (reason) {
      setError(messageOf(reason));
    }
  };

  const moveOrdersToFolder = async (ids: string[], targetFolder: string) => {
    const movedSet = new Set(ids);
    const existing = orders
      .filter(
        (entry) =>
          (entry.folder ?? "") === targetFolder && !movedSet.has(entry.id)
      )
      .sort(compareOrderEntries);
    const moved = orders
      .filter((entry) => movedSet.has(entry.id))
      .sort(compareOrderEntries);
    if (moved.length === 0) return;
    const nextList = [...existing, ...moved];
    const updates: CutOrderOrganizeUpdate[] = nextList.map((entry, index) => ({
      id: entry.id,
      folder: targetFolder,
      sortOrder: index,
    }));
    if (targetFolder) {
      setCollapsedFolders((prev) => ({ ...prev, [targetFolder]: false }));
    }
    await applyOrganize(updates);
  };

  const moveOrdersRelativeTo = async (
    ids: string[],
    targetEntry: CutOrderEntry,
    position: "before" | "after"
  ) => {
    const movedSet = new Set(ids);
    if (movedSet.has(targetEntry.id)) return;
    const targetFolder = targetEntry.folder ?? "";
    const siblings = orders
      .filter(
        (entry) =>
          (entry.folder ?? "") === targetFolder && !movedSet.has(entry.id)
      )
      .sort(compareOrderEntries);
    const moved = orders
      .filter((entry) => movedSet.has(entry.id))
      .sort(compareOrderEntries);
    if (moved.length === 0) return;
    const anchorIndex = siblings.findIndex((entry) => entry.id === targetEntry.id);
    if (anchorIndex < 0) return;
    const insertAt = position === "before" ? anchorIndex : anchorIndex + 1;
    siblings.splice(insertAt, 0, ...moved);
    const updates: CutOrderOrganizeUpdate[] = siblings.map((entry, index) => ({
      id: entry.id,
      folder: targetFolder,
      sortOrder: index,
    }));
    await applyOrganize(updates);
  };

  const moveFolderTo = async (sourcePath: string, targetParent: string) => {
    const sourceName = sourcePath.split("/").pop() ?? sourcePath;
    const newPrefix = targetParent ? `${targetParent}/${sourceName}` : sourceName;
    if (
      newPrefix === sourcePath ||
      newPrefix.startsWith(`${sourcePath}/`)
    ) {
      return;
    }
    const matches = (path: string) =>
      path === sourcePath || path.startsWith(`${sourcePath}/`);
    const rename = (path: string) =>
      path === sourcePath
        ? newPrefix
        : `${newPrefix}${path.slice(sourcePath.length)}`;

    setCustomFolders((prev) => {
      const next = prev.map((path) => (matches(path) ? rename(path) : path));
      if (!next.includes(newPrefix)) next.push(newPrefix);
      return [...new Set(next)];
    });
    if (targetParent) {
      setCollapsedFolders((prev) => ({ ...prev, [targetParent]: false }));
    }
    const updates: CutOrderOrganizeUpdate[] = orders
      .filter((entry) => matches(entry.folder ?? ""))
      .map((entry) => ({
        id: entry.id,
        folder: rename(entry.folder ?? ""),
      }));
    await applyOrganize(updates);
  };

  const createFolder = () => {
    const normalized = normalizeFolderInput(newFolderName);
    if (!normalized) return;
    setCustomFolders((prev) =>
      prev.includes(normalized) ? prev : [...prev, normalized]
    );
    setCollapsedFolders((prev) => ({ ...prev, [normalized]: false }));
    setNewFolderName("");
    setCreatingFolder(false);
  };

  const readDragPayload = (dataTransfer: DataTransfer): DragPayload | null => {
    if (dragPayloadRef.current) return dragPayloadRef.current;
    try {
      const raw = dataTransfer.getData(INTERNAL_DRAG_MIME);
      if (!raw) return null;
      return JSON.parse(raw) as DragPayload;
    } catch {
      return null;
    }
  };

  const renderOrderRow = (entry: CutOrderEntry) => {
    const selected = entry.id === activeOrderId;
    const checked = Boolean(selectedOrderIds[entry.id]);
    const inLasso = lassoIds.has(entry.id);
    const dropPos =
      dropTarget?.kind === "order" && dropTarget.id === entry.id
        ? dropTarget.position
        : null;
    return (
      <div
        key={entry.id}
        data-order-id={entry.id}
        draggable={!running}
        onDragStart={(event) => {
          event.stopPropagation();
          const ids =
            selectedOrderIds[entry.id] && selectedIds.length > 1
              ? selectedIds
              : [entry.id];
          const payload: DragPayload = { kind: "orders", ids };
          dragPayloadRef.current = payload;
          setIsDraggingInternal(true);
          event.dataTransfer.effectAllowed = "move";
          event.dataTransfer.setData(
            INTERNAL_DRAG_MIME,
            JSON.stringify(payload)
          );
        }}
        onDragEnd={clearDragState}
        onDragOver={(event) => {
          const payload = dragPayloadRef.current;
          if (!payload || payload.kind !== "orders") return;
          if (payload.ids.includes(entry.id)) return;
          event.preventDefault();
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          const position =
            event.clientY - rect.top < rect.height / 2 ? "before" : "after";
          event.dataTransfer.dropEffect = "move";
          setDropTarget({ kind: "order", id: entry.id, position });
        }}
        onDrop={(event) => {
          const payload = readDragPayload(event.dataTransfer);
          if (!payload || payload.kind !== "orders") return;
          event.preventDefault();
          event.stopPropagation();
          const rect = event.currentTarget.getBoundingClientRect();
          const position =
            event.clientY - rect.top < rect.height / 2 ? "before" : "after";
          clearDragState();
          void moveOrdersRelativeTo(payload.ids, entry, position);
        }}
        className={`cut-row !pr-1 ${
          dropPos === "before"
            ? "border-t-2 border-t-[var(--color-signal-blue)]"
            : dropPos === "after"
              ? "border-b-2 border-b-[var(--color-signal-blue)]"
              : ""
        }`}
        data-current={selected}
        data-selected={checked || inLasso}
      >
        {batchMode && (
          <input
            type="checkbox"
            disabled={running}
            checked={checked}
            aria-label={`Chọn đơn ${entry.title}`}
            onChange={() => toggleOrderSelection(entry.id)}
            className="size-4 accent-[var(--btn-primary-bg)] cursor-pointer shrink-0"
          />
        )}
        <button
          type="button"
          disabled={running}
          aria-pressed={selected}
          onMouseEnter={() => schedulePrefetch(entry)}
          onMouseLeave={cancelScheduledPrefetch}
          onFocus={() => schedulePrefetch(entry)}
          onClick={() => {
            cancelScheduledPrefetch();
            setListOpen(false);
            onSelectOrder(entry.id);
          }}
        >
          <span className="truncate">{entry.title}</span>
          <span aria-hidden="true" className="shrink-0 text-xs tabular-nums">
            {entry.summary
              ? `${formatNumber(entry.summary.efficiency, 2)}%`
              : `${formatNumber(entry.pieceCount)} mảnh`}
          </span>
        </button>
        <button
          type="button"
          data-delete-btn=""
          disabled={running}
          title="Xóa đơn"
          aria-label={`Xóa đơn ${entry.title}`}
          onClick={(event) => {
            event.stopPropagation();
            onDeleteOrder(entry.id);
          }}
          className="!flex-none !justify-center !min-h-7 h-7 w-7 shrink-0 rounded-md text-[var(--text-secondary)] opacity-60 hover:opacity-100 hover:text-ppj-red hover:bg-ppj-red-tint cursor-pointer"
        >
          <Trash2 size={14} />
        </button>
      </div>
    );
  };

  const renderFolderNode = (node: CutFolderNode) => {
    const collapsed = !isSearching && Boolean(collapsedFolders[node.path]);
    const selectedInFolder = node.allOrderIds.filter(
      (id) => selectedOrderIds[id]
    ).length;
    const allSelected =
      node.allOrderIds.length > 0 &&
      selectedInFolder === node.allOrderIds.length;
    const someSelected = selectedInFolder > 0 && !allSelected;
    const FolderIcon = collapsed ? Folder : FolderOpen;
    const isDropOver =
      dropTarget?.kind === "folder" && dropTarget.path === node.path;

    return (
      <div key={node.path} className="space-y-0.5">
        <div
          draggable={!running}
          onDragStart={(event) => {
            event.stopPropagation();
            const payload: DragPayload = { kind: "folder", path: node.path };
            dragPayloadRef.current = payload;
            setIsDraggingInternal(true);
            event.dataTransfer.effectAllowed = "move";
            event.dataTransfer.setData(
              INTERNAL_DRAG_MIME,
              JSON.stringify(payload)
            );
          }}
          onDragEnd={clearDragState}
          onDragOver={(event) => {
            const payload = dragPayloadRef.current;
            if (payload) {
              if (
                payload.kind === "folder" &&
                (payload.path === node.path ||
                  node.path.startsWith(`${payload.path}/`))
              ) {
                return;
              }
              event.preventDefault();
              event.stopPropagation();
              event.dataTransfer.dropEffect = "move";
              setDropTarget({ kind: "folder", path: node.path });
              return;
            }
            if (event.dataTransfer.types.includes("Files")) {
              event.preventDefault();
              event.stopPropagation();
              setDropTarget({ kind: "folder", path: node.path });
            }
          }}
          onDrop={(event) => {
            const payload = readDragPayload(event.dataTransfer);
            if (payload) {
              event.preventDefault();
              event.stopPropagation();
              clearDragState();
              if (payload.kind === "orders") {
                void moveOrdersToFolder(payload.ids, node.path);
              } else {
                void moveFolderTo(payload.path, node.path);
              }
              return;
            }
            if (event.dataTransfer.types.includes("Files")) {
              event.preventDefault();
              event.stopPropagation();
              clearDragState();
              if (running) return;
              void readDroppedFiles(event.dataTransfer).then((items) => {
                const prefixed = items.map((item) => ({
                  ...item,
                  folder: item.folder
                    ? `${node.path}/${item.folder}`
                    : node.path,
                }));
                setCollapsedFolders((prev) => ({
                  ...prev,
                  [node.path]: false,
                }));
                void importFiles(prefixed, true);
              });
            }
          }}
          className={`group flex items-center gap-1 rounded-lg px-1.5 text-sm text-[var(--text-primary)] hover:bg-[var(--bg-canvas)] ${
            isDropOver
              ? "ring-2 ring-[var(--color-signal-blue)] bg-[var(--btn-ghost-bg)]"
              : ""
          }`}
        >
          {batchMode && node.allOrderIds.length > 0 && (
            <input
              type="checkbox"
              disabled={running}
              checked={allSelected}
              ref={(el) => {
                if (el) el.indeterminate = someSelected;
              }}
              aria-label={`Chọn thư mục ${node.name}`}
              onChange={() => toggleFolderSelection(node.allOrderIds)}
              className="size-4 accent-[var(--btn-primary-bg)] cursor-pointer shrink-0 ml-0.5"
            />
          )}
          <button
            type="button"
            disabled={running}
            aria-expanded={!collapsed}
            onClick={() =>
              setCollapsedFolders((prev) => ({
                ...prev,
                [node.path]: !prev[node.path],
              }))
            }
            className="flex flex-1 min-w-0 items-center gap-1.5 py-2 text-left cursor-pointer"
          >
            {collapsed ? (
              <ChevronRight size={14} className="shrink-0 text-[var(--text-secondary)]" />
            ) : (
              <ChevronDown size={14} className="shrink-0 text-[var(--text-secondary)]" />
            )}
            <FolderIcon size={15} className="shrink-0 text-[var(--brand)]" />
            <span className="truncate font-medium">{node.name}</span>
            <span className="ml-auto shrink-0 text-xs tabular-nums text-[var(--text-secondary)]">
              {node.allOrderIds.length}
            </span>
          </button>
          <button
            type="button"
            data-delete-btn=""
            disabled={running}
            title="Xóa thư mục"
            aria-label={`Xóa thư mục ${node.name}`}
            onClick={() => {
              const removeEmpty = () =>
                setCustomFolders((prev) =>
                  prev.filter(
                    (path) =>
                      path !== node.path && !path.startsWith(`${node.path}/`)
                  )
                );
              if (node.allOrderIds.length === 0) {
                removeEmpty();
                return;
              }
              removeEmpty();
              onDeleteOrders(
                node.allOrderIds,
                `thư mục ${node.name} (${node.allOrderIds.length} đơn)`
              );
            }}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-[var(--text-secondary)] opacity-60 hover:opacity-100 hover:text-ppj-red hover:bg-ppj-red-tint cursor-pointer"
          >
            <Trash2 size={14} />
          </button>
        </div>
        {!collapsed && (
          <div className="ml-4 pl-2 border-l border-[var(--border-hairline)] space-y-0.5">
            {node.folders.map((child) => renderFolderNode(child))}
            {node.orders.map((entry) => renderOrderRow(entry))}
          </div>
        )}
      </div>
    );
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
    ? sumOf(Object.values(order.data.order))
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
    if (target?.closest('[draggable="true"], input[type="checkbox"], [data-delete-btn]')) return;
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
              <button
                type="button"
                disabled={running}
                title="Tạo thư mục mới"
                aria-label="Tạo thư mục mới"
                onClick={() => {
                  setCreatingFolder((open) => !open);
                  setNewFolderName("");
                }}
                className={ICON_ACTION_CLASS}
              >
                <FolderPlus size={15} />
              </button>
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
            {creatingFolder && (
              <div className="mt-2 flex items-center gap-1.5">
                <input
                  type="text"
                  autoFocus
                  value={newFolderName}
                  onChange={(event) => setNewFolderName(event.target.value)}
                  onKeyDown={(event) => {
                    if (event.key === "Enter") {
                      event.preventDefault();
                      createFolder();
                    } else if (event.key === "Escape") {
                      setCreatingFolder(false);
                    }
                  }}
                  placeholder="Tên thư mục (vd: Don-A)"
                  aria-label="Tên thư mục mới"
                  className="field !min-h-8 !py-1 !text-xs flex-1 min-w-0"
                />
                <button
                  type="button"
                  onClick={createFolder}
                  disabled={!normalizeFolderInput(newFolderName)}
                  className="pill pill-primary !min-h-8 !px-2.5 !py-1 !text-xs shrink-0"
                >
                  Lưu
                </button>
                <button
                  type="button"
                  onClick={() => setCreatingFolder(false)}
                  className="pill pill-secondary !min-h-8 !px-2 !py-1 !text-xs shrink-0"
                >
                  Hủy
                </button>
              </div>
            )}
            {batchMode && (
              <div className="flex items-center justify-between gap-2 text-xs pt-2">
                <span aria-live="polite" className="truncate">
                  Đã chọn {totalSelectedCount} đơn
                </span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={running || !visibleOrderIds.length}
                    onClick={toggleSelectAllVisible}
                    className="py-1 px-1 font-medium text-[var(--brand)]"
                  >
                    {allVisibleChecked ? "Bỏ chọn" : "Chọn hết"}
                  </button>
                  {totalSelectedCount > 0 && (
                    <button
                      type="button"
                      disabled={running}
                      onClick={() =>
                        onDeleteOrders(selectedIds, describeSelectedForDelete())
                      }
                      className="inline-flex items-center gap-1 py-1 px-1.5 rounded-md font-medium text-ppj-red hover:bg-ppj-red-tint cursor-pointer"
                    >
                      <Trash2 size={13} /> Xóa
                    </button>
                  )}
                </div>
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
            {folderTree.folders.map((folder) => renderFolderNode(folder))}
            {folderTree.orders.map((entry) => renderOrderRow(entry))}

            {isDraggingInternal && (
              <div
                onDragOver={(event) => {
                  const payload = dragPayloadRef.current;
                  if (!payload) return;
                  event.preventDefault();
                  event.stopPropagation();
                  event.dataTransfer.dropEffect = "move";
                  setDropTarget({ kind: "root" });
                }}
                onDrop={(event) => {
                  const payload = readDragPayload(event.dataTransfer);
                  if (!payload) return;
                  event.preventDefault();
                  event.stopPropagation();
                  clearDragState();
                  if (payload.kind === "orders") {
                    void moveOrdersToFolder(payload.ids, "");
                  } else {
                    void moveFolderTo(payload.path, "");
                  }
                }}
                className={`mt-2 rounded-lg border border-dashed px-3 py-2.5 text-center text-xs transition-colors ${
                  dropTarget?.kind === "root"
                    ? "border-[var(--color-signal-blue)] bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)]"
                    : "border-[var(--border-strong)] text-[var(--text-secondary)]"
                }`}
              >
                Thả vào đây để đưa ra ngoài thư mục
              </div>
            )}

            {filteredOrders.length === 0 && folderTree.folders.length === 0 && (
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
              const files = [...(event.target.files ?? [])].map((file) => ({
                file,
                folder: "",
              }));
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
              const files = [...(event.target.files ?? [])].map((file) => ({
                file,
                folder: folderFromPath(
                  (file as File & { webkitRelativePath?: string })
                    .webkitRelativePath ?? ""
                ),
              }));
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
                if (!running && !cannotRun) void calculate();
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
                      <span>{orderedSizes(order.data.order).length} cỡ</span>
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
                      disabled={!running && cannotRun}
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
                            ? `${shownResult && !totalSelectedCount ? "Tính lại" : "Tính cách cắt"}${runBatchLabel}`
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

                {hasNoRatio && <p role="alert" className="text-sm text-ppj-red">Nhập số bộ lớn hơn 0 cho ít nhất một cỡ.</p>}
                {isTableTooShort && (
                  <p role="alert" className="text-sm text-ppj-red">
                    Số bộ này cần ít nhất {formatNumber(Math.ceil(neededLength))} mm vải, bàn cắt
                    chỉ dài {formatNumber(effectiveMaxLength)} mm. Hãy giảm số bộ hoặc tăng
                    chiều dài bàn cắt.
                  </p>
                )}

                <div id="cut-settings" className="fold" data-open={settingsOpen} inert={!settingsOpen}><div>
                  <SizeQuantities
                    sizes={allSizes}
                    counts={draftCounts}
                    saved={order.data.order}
                    fromFile={order.fileOrder ?? null}
                    hasResult={Boolean(order.result ?? order.markerResult)}
                    disabled={running || savingOrder}
                    onChange={setDraftCounts}
                    onSave={() => void saveInlineOrder()}
                    importingExcel={importingExcel}
                    onDownloadTemplate={handleDownloadTemplate}
                    onImportExcel={(file) => void handleImportExcel(file)}
                  />
                  <FabricWidth
                    width={draftWidth}
                    saved={order.data.W}
                    fromFile={order.fileWidth ?? null}
                    error={widthError}
                    hasResult={Boolean(order.result ?? order.markerResult)}
                    disabled={running || savingOrder}
                    onChange={setDraftWidth}
                    onSave={() => void saveInlineOrder()}
                  />
                  <CutSettings
                    data={plannedData ?? order.data}
                    settings={settings}
                    disabled={running}
                    orderCount={totalSelectedCount > 0 ? totalSelectedCount : 1}
                    onChange={(next) => {
                      setShowSettings(true);
                      setSettings(next);
                    }}
                  />
                </div></div>
                {importNotice !== null && (
                  <p
                    role="status"
                    className="rounded-lg bg-[var(--success-bg)] px-3 py-2 text-xs text-[var(--success)]"
                  >
                    {importNotice}
                  </p>
                )}
                {startedAtMs !== null && (
                  <RunningProgress
                    title={calculatingTitle}
                    status={status}
                    startedAtMs={startedAtMs}
                    timeLimitSec={activeTimeLimitSec}
                    runUntil={activeRunUntil}
                    stopsItself={stopsItself}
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
                {order && shownResult && !running && (orderDataChanged || JSON.stringify(normalizeSettings(settings)) !== JSON.stringify(normalizeSettings(shownResult.settings))) && (
                  <p role="status" className="rounded-xl bg-[var(--warning-bg)] px-4 py-3 text-sm text-[var(--warning)]">
                    Kết quả bên dưới thuộc lần tính trước. Hãy chạy lại để áp dụng thay đổi.
                  </p>
                )}
                {order && shownResult ? (
                  <CutResult
                    key={
                      foundSoFar
                        ? `${order.id}-running-${shownResult.plans.length}`
                        : `${order.id}-${settings.mode}-${shownResult.runId ?? ""}-${shownResult.elapsedSec}`
                    }
                    order={order}
                    result={shownResult}
                    onChangeMarker={changeMarker}
                    locked={running}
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
                    <h2 className="font-semibold">Xem dáng sản phẩm</h2>
                    <button type="button" className="pill pill-secondary !min-h-9"
                      aria-expanded={showSimulation} onClick={() => setShowSimulation(!showSimulation)}>
                      <Box size={16} /> {showSimulation ? "Ẩn mô phỏng" : "Mô phỏng 3D"}
                    </button>
                  </div>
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
