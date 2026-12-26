import {
  ChangeEvent,
  memo,
  MouseEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { invoke } from "@tauri-apps/api/core";
import {
  AlertCircle,
  Circle,
  Folder,
  FolderUp,
  Layers,
  Play,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import {
  buildOutputFromRustPlacements,
  FABRIC_TYPE_OPTIONS,
  toSolverJson,
} from "../data/fabricNesting";
import { formatPercent } from "../data/orderInsights";
import {
  CompletedNestingRun,
  DbTreeEntry,
  locateFile,
  NestingSeed,
  orderIdForRun,
  outputFileNameFor,
} from "../data/orderRecords";
import {
  FabricType,
  NestingConfig,
  NestingInputJson,
  NestingOutputJson,
  OrderFile,
  PlacedPiece,
} from "../types/ppnest";

interface NestingViewProps {
  active?: boolean;
  seed: NestingSeed | null;
  onNestingCompleted: (runs: CompletedNestingRun[]) => void;
}

interface FolderJsonItem {
  id: string;
  name: string;
  relativePath: string;
  rawJson?: string;
  isJson: boolean;
  valid: boolean;
  pieceCount: number;
  source: "db" | "upload";
  mtimeMs?: number;
}

interface BatchResultItem {
  id: string;
  label: string;
  output: NestingOutputJson;
}

interface FolderTreeNode {
  name: string;
  path: string;
  isFolder: boolean;
  children: FolderTreeNode[];
  fileItem?: FolderJsonItem;
}

const DEFAULT_TREE_PAGE_SIZE = 100;

interface FabricSheetCanvasProps {
  visualPlacements: PlacedPiece[];
  fabricType: FabricType;
  zoom: number;
  svgWidth: number;
  svgHeight: number;
}

const FabricSheetCanvas = memo(function FabricSheetCanvas({
  visualPlacements,
  fabricType,
  zoom,
  svgWidth,
  svgHeight,
}: FabricSheetCanvasProps) {
  const [hoveredPiece, setHoveredPiece] = useState<PlacedPiece | null>(null);
  const [hoverPos, setHoverPos] = useState<{
    x: number;
    y: number;
    containerWidth: number;
  } | null>(null);

  useEffect(() => {
    setHoveredPiece(null);
    setHoverPos(null);
  }, [visualPlacements]);

  return (
    <div
      className="relative overflow-hidden"
      onMouseMove={(e: MouseEvent<HTMLDivElement>) => {
        if (!hoveredPiece) return;
        const rect = e.currentTarget.getBoundingClientRect();
        setHoverPos({
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
          containerWidth: rect.width,
        });
      }}
    >
      <div className="p-4 overflow-auto">
        <div
          style={{
            width: `${zoom * 100}%`,
            minWidth: "100%",
          }}
        >
          <svg
            viewBox={`0 0 ${svgWidth} ${svgHeight}`}
            preserveAspectRatio="xMidYMid meet"
            style={{ backgroundColor: "var(--svg-bg)" }}
            className="w-full h-auto block rounded-lg border border-[var(--border-hairline)]"
          >
            <defs>
              <pattern
                id="grid-cm"
                width="100"
                height="100"
                patternUnits="userSpaceOnUse"
              >
                <path
                  d="M 100 0 L 0 0 0 100"
                  fill="none"
                  stroke="var(--svg-grid)"
                  strokeWidth="4"
                />
              </pattern>
              {fabricType === "striped" && (
                <pattern
                  id="fabric-stripe"
                  width="80"
                  height="40"
                  patternUnits="userSpaceOnUse"
                >
                  <line
                    x1="0"
                    y1="0"
                    x2="80"
                    y2="0"
                    stroke="rgba(56,189,248,0.18)"
                    strokeWidth="6"
                  />
                </pattern>
              )}
            </defs>

            <rect width={svgWidth} height={svgHeight} fill="url(#grid-cm)" />
            {fabricType === "striped" && (
              <rect
                width={svgWidth}
                height={svgHeight}
                fill="url(#fabric-stripe)"
              />
            )}

            {visualPlacements.map((piece) => {
              const pointsAttr = piece.polygon
                .map((p) => `${p.x},${p.y}`)
                .join(" ");
              const isHovered = hoveredPiece?.id === piece.id;
              return (
                <g
                  key={piece.id}
                  onClick={(e) => {
                    setHoveredPiece(piece);
                    const wrapper = e.currentTarget.closest(
                      "div.overflow-hidden"
                    );
                    if (wrapper) {
                      const rect = wrapper.getBoundingClientRect();
                      setHoverPos({
                        x: e.clientX - rect.left,
                        y: e.clientY - rect.top,
                        containerWidth: rect.width,
                      });
                    }
                  }}
                  onMouseEnter={(e) => {
                    setHoveredPiece(piece);
                    const wrapper = e.currentTarget.closest(
                      "div.overflow-hidden"
                    );
                    if (wrapper) {
                      const rect = wrapper.getBoundingClientRect();
                      setHoverPos({
                        x: e.clientX - rect.left,
                        y: e.clientY - rect.top,
                        containerWidth: rect.width,
                      });
                    }
                  }}
                  onMouseLeave={() => {
                    setHoveredPiece(null);
                    setHoverPos(null);
                  }}
                  className="cursor-pointer"
                >
                  <polygon
                    points={pointsAttr}
                    fill={piece.color}
                    fillOpacity={isHovered ? 0.56 : 0.32}
                    stroke={isHovered ? "#0075de" : piece.color}
                    strokeWidth={isHovered ? 11 : 7}
                  />
                </g>
              );
            })}
          </svg>
        </div>
      </div>

      {hoveredPiece && hoverPos && (
        <div
          style={
            hoverPos.x > hoverPos.containerWidth * 0.65
              ? {
                  right: `${Math.max(8, hoverPos.containerWidth - hoverPos.x + 12)}px`,
                  top: `${Math.max(8, hoverPos.y - 44)}px`,
                }
              : {
                  left: `${hoverPos.x + 12}px`,
                  top: `${Math.max(8, hoverPos.y - 44)}px`,
                }
          }
          className="pointer-events-none absolute z-20 flex flex-wrap items-center gap-3 px-3.5 py-1.5 rounded-full bg-[var(--bg-dark-card)] text-xs text-white whitespace-nowrap"
        >
          <span className="font-semibold text-white">
            {hoveredPiece.name}
          </span>
          <span className="text-[var(--text-secondary)]">
            {(hoveredPiece.width / 10).toFixed(1)} ×{" "}
            {(hoveredPiece.height / 10).toFixed(1)} cm
          </span>
          <span className="text-[var(--text-secondary)]">
            {hoveredPiece.areaCm2} cm²
          </span>
          <span className="text-sm text-[var(--text-secondary)]">
            ({hoveredPiece.x}, {hoveredPiece.y})
          </span>
        </div>
      )}
    </div>
  );
});

function formatDuration(sec: number, decimals = 0): string {
  if (sec >= 1000) {
    return `${(sec / 3600).toFixed(2)} giờ`;
  }
  return decimals > 0 ? `${sec.toFixed(decimals)}s` : `${Math.round(sec)}s`;
}

function buildFolderTree(items: FolderJsonItem[]): FolderTreeNode[] {
  const roots: FolderTreeNode[] = [];
  const rootMap = new Map<string, FolderTreeNode>();
  const childrenMaps = new WeakMap<
    FolderTreeNode,
    Map<string, FolderTreeNode>
  >();

  for (const item of items) {
    const parts = item.relativePath.split("/").filter(Boolean);
    let currentLevel = roots;
    let currentMap = rootMap;
    let currentPath = "";

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const isLast = i === parts.length - 1;
      let existing = currentMap.get(part);

      if (!existing) {
        existing = {
          name: part,
          path: currentPath,
          isFolder: !isLast,
          children: [],
          fileItem: isLast ? item : undefined,
        };
        currentLevel.push(existing);
        currentMap.set(part, existing);
      }

      let nextMap = childrenMaps.get(existing);
      if (!nextMap) {
        nextMap = new Map<string, FolderTreeNode>();
        childrenMaps.set(existing, nextMap);
      }
      currentLevel = existing.children;
      currentMap = nextMap;
    }
  }

  return roots;
}

function createUploadFolderName(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  const date = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `Don-${date}-${time}`;
}

function seedItemId(orderId: string, file: OrderFile): string {
  return file.sourcePath
    ? `db-${file.sourcePath}`
    : `order-${orderId}/${file.name}`;
}

export function NestingView({
  active = true,
  seed,
  onNestingCompleted,
}: NestingViewProps) {
  const [folderItems, setFolderItems] = useState<FolderJsonItem[]>([]);
  const [selectedFileIds, setSelectedFileIds] = useState<
    Record<string, boolean>
  >({});
  const [activeFolderItemId, setActiveFolderItemId] = useState<string | null>(
    null
  );
  const [config, setConfig] = useState<NestingConfig>({
    timeLimitSec: 15,
    threads: 4,
    fabricType: "one-way",
    fabricWidthCm: 150,
    marginCm: 1.5,
  });
  const [results, setResults] = useState<BatchResultItem[]>([]);
  const [activeResultId, setActiveResultId] = useState<string | null>(null);
  const [parseError, setParseError] = useState<string | null>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [treeSearch, setTreeSearch] = useState<string>("");
  const [folderLimits, setFolderLimits] = useState<Record<string, number>>({});
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [estimatedRunSec, setEstimatedRunSec] = useState<number>(0);
  const [elapsedRunSec, setElapsedRunSec] = useState<number>(0);
  const [runningFileProgress, setRunningFileProgress] = useState<string | null>(
    null
  );
  const [collapsedFolders, setCollapsedFolders] = useState<
    Record<string, boolean>
  >({});
  const lastDbSignatureRef = useRef<string>("");

  const fetchDbTree = useCallback(async (force = false) => {
    try {
      let apiItems: DbTreeEntry[] = [];
      if ("__TAURI_INTERNALS__" in window) {
        apiItems = await invoke<DbTreeEntry[]>("list_db_tree");
      } else {
        const resp = await fetch("/api/db-tree");
        if (!resp.ok) return;
        const data = (await resp.json()) as { items?: DbTreeEntry[] };
        apiItems = data.items ?? [];
      }

      const signature = apiItems
        .map((i) => `${i.relativePath}:${i.mtimeMs}`)
        .join("|");
      if (!force && signature === lastDbSignatureRef.current) {
        return;
      }
      lastDbSignatureRef.current = signature;

      const dbMapped: FolderJsonItem[] = apiItems.map((item) => ({
        id: `db-${item.relativePath}`,
        name: item.name,
        relativePath: item.relativePath,
        isJson: item.isJson,
        valid: item.valid,
        pieceCount: item.pieceCount,
        source: "db",
        mtimeMs: item.mtimeMs,
      }));

      setFolderItems((prev) => {
        const uploadedOnly = prev.filter((p) => p.source === "upload");
        return [...dbMapped, ...uploadedOnly];
      });
    } catch {}
  }, []);

  useEffect(() => {
    if (!active) return;
    void fetchDbTree(false);
    const timer = setInterval(() => {
      if (!isRunning && !document.hidden) {
        void fetchDbTree(false);
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [active, fetchDbTree, isRunning]);

  useEffect(() => {
    if (!seed) return;
    const runnableFiles = seed.files.filter(
      (file) => file.sourcePath !== null || file.input !== null
    );
    const seededItems = runnableFiles.flatMap((file): FolderJsonItem[] =>
      file.sourcePath === null && file.input !== null
        ? [
            {
              id: seedItemId(seed.orderId, file),
              name: file.name,
              relativePath: `${seed.orderId}/${file.name}`,
              rawJson: JSON.stringify(file.input),
              isJson: true,
              valid: true,
              pieceCount: file.input.pieces.length,
              source: "upload",
            },
          ]
        : []
    );
    const seededIds = runnableFiles.map((file) =>
      seedItemId(seed.orderId, file)
    );

    setFolderItems((prev) => [
      ...prev.filter(
        (item) => !seededItems.some((seeded) => seeded.id === item.id)
      ),
      ...seededItems,
    ]);
    setSelectedFileIds(Object.fromEntries(seededIds.map((id) => [id, true])));
    setActiveFolderItemId(seededIds[0] ?? null);
    setConfig((prev) => ({
      ...prev,
      fabricType: seed.fabricType ?? prev.fabricType,
    }));
    setResults([]);
    setActiveResultId(null);
    setParseError(
      seededIds.length > 0
        ? null
        : "Đơn này không còn tệp rập gốc. Hãy tải lại tệp để xếp vải."
    );
  }, [seed]);

  const loadItemRawJson = async (item: FolderJsonItem): Promise<string> => {
    if (typeof item.rawJson === "string" && item.rawJson.length > 0) {
      return item.rawJson;
    }
    let content = "";
    if ("__TAURI_INTERNALS__" in window) {
      content = await invoke<string>("read_db_file", {
        relativePath: item.relativePath,
      });
    } else {
      const resp = await fetch(
        `/api/db-file?path=${encodeURIComponent(item.relativePath)}`
      );
      if (!resp.ok) {
        throw new Error("Không thể đọc file từ db");
      }
      content = await resp.text();
    }
    setFolderItems((prev) =>
      prev.map((p) => (p.id === item.id ? { ...p, rawJson: content } : p))
    );
    return content;
  };

  const handleUploadJson = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    if (fileList.length === 0) return;

    const orderFolder =
      fileList.length > 1 ? `${createUploadFolderName()}/` : "";
    const added: FolderJsonItem[] = await Promise.all(
      fileList.map(async (file, index) => {
        const text = await file.text();
        let valid = false;
        let pieceCount = 0;
        try {
          const parsed = JSON.parse(text) as NestingInputJson;
          valid = Boolean(
            parsed && Array.isArray(parsed.pieces) && parsed.pieces.length > 0
          );
          pieceCount = Array.isArray(parsed?.pieces) ? parsed.pieces.length : 0;
        } catch {
          valid = false;
        }
        return {
          id: `file-${Date.now()}-${index}-${file.name}`,
          name: file.name,
          relativePath: `${orderFolder}${file.name}`,
          rawJson: text,
          isJson: true,
          valid,
          pieceCount,
          source: "upload",
        };
      })
    );

    const savedToDb = await saveUploadedFolderToDb(added);
    if (savedToDb) {
      const dbMapped = added.map((item) => ({
        ...item,
        id: `db-db/${item.relativePath}`,
        relativePath: `db/${item.relativePath}`,
        source: "db" as const,
      }));
      setFolderItems((prev) => {
        const filtered = prev.filter(
          (existing) =>
            !dbMapped.some((d) => d.relativePath === existing.relativePath)
        );
        return [...filtered, ...dbMapped];
      });
      setSelectedFileIds((prev) => {
        const next = { ...prev };
        for (const item of dbMapped) {
          if (item.valid) {
            next[item.id] = true;
          }
        }
        return next;
      });
      setActiveFolderItemId(dbMapped[0].id);
      void fetchDbTree(true);
    } else {
      setFolderItems((prev) => {
        const filtered = prev.filter(
          (existing) =>
            !added.some((a) => a.relativePath === existing.relativePath)
        );
        return [...filtered, ...added];
      });
      setSelectedFileIds((prev) => {
        const next = { ...prev };
        for (const item of added) {
          if (item.valid) {
            next[item.id] = true;
          }
        }
        return next;
      });
      setActiveFolderItemId(added[0].id);
    }
    setParseError(
      added.some((a) => a.valid)
        ? null
        : "File .json tải lên chưa đúng định dạng mảng pieces."
    );
    e.target.value = "";
  };

  const saveUploadedFolderToDb = async (
    items: FolderJsonItem[]
  ): Promise<boolean> => {
    const payload = items
      .filter((i) => i.isJson && typeof i.rawJson === "string")
      .map((i) => ({
        relativePath: i.relativePath,
        content: i.rawJson ?? "",
      }));
    if (payload.length === 0) return false;

    try {
      if ("__TAURI_INTERNALS__" in window) {
        await invoke("save_db_folder", { files: payload });
      } else {
        const resp = await fetch("/api/db-save-folder", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ files: payload }),
        });
        if (!resp.ok) return false;
      }
      return true;
    } catch {
      return false;
    }
  };

  const saveRunToDbOutput = async (run: CompletedNestingRun) => {
    const { orderId, sourcePath } = run;
    const fileName = outputFileNameFor(orderId, run.fileName);
    const content = JSON.stringify(
      { ...run.output, orderId, sourcePath, fileName: run.fileName },
      null,
      2
    );

    try {
      if ("__TAURI_INTERNALS__" in window) {
        await invoke("save_db_output", { fileName, content });
      } else {
        await fetch("/api/db-save-output", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ fileName, content }),
        });
      }
    } catch (error) {
      console.warn("Không lưu được kết quả xếp vải", error);
    }
  };

  const handleUploadFolder = async (e: ChangeEvent<HTMLInputElement>) => {
    const fileList = Array.from(e.target.files ?? []);
    if (fileList.length === 0) {
      setParseError("Thư mục đã chọn không có file nào.");
      e.target.value = "";
      return;
    }

    const loaded: FolderJsonItem[] = await Promise.all(
      fileList.map(async (file, index) => {
        const isJson = file.name.toLowerCase().endsWith(".json");
        let text = "";
        let valid = false;
        let pieceCount = 0;

        if (isJson) {
          text = await file.text();
          try {
            const parsed = JSON.parse(text) as NestingInputJson;
            valid = Boolean(
              parsed && Array.isArray(parsed.pieces) && parsed.pieces.length > 0
            );
            pieceCount = Array.isArray(parsed?.pieces)
              ? parsed.pieces.length
              : 0;
          } catch {
            valid = false;
          }
        }

        const rel =
          (file as File & { webkitRelativePath?: string }).webkitRelativePath ||
          file.name;
        return {
          id: `folder-${Date.now()}-${index}-${file.name}`,
          name: file.name,
          relativePath: rel,
          rawJson: text,
          isJson,
          valid,
          pieceCount,
          source: "upload",
        };
      })
    );

    const savedToDb = await saveUploadedFolderToDb(loaded);
    if (savedToDb) {
      const dbMapped = loaded.map((item) => ({
        ...item,
        id: `db-db/${item.relativePath}`,
        relativePath: `db/${item.relativePath}`,
        source: "db" as const,
      }));
      const firstDb = dbMapped.find((f) => f.valid) ?? dbMapped[0];
      setFolderItems((prev) => {
        const preserved = prev.filter(
          (item) => !dbMapped.some((d) => d.relativePath === item.relativePath)
        );
        return [...preserved, ...dbMapped];
      });
      setSelectedFileIds((prev) => {
        const next = { ...prev };
        for (const item of dbMapped) {
          if (item.valid) {
            next[item.id] = true;
          }
        }
        return next;
      });
      setCollapsedFolders({});
      setActiveFolderItemId(firstDb.id);
      void fetchDbTree(true);
    } else {
      const firstJson = loaded.find((f) => f.valid) ?? loaded[0];
      setFolderItems((prev) => {
        const preserved = prev.filter(
          (item) => item.source === "db" || !item.relativePath.includes("/")
        );
        return [...preserved, ...loaded];
      });
      setSelectedFileIds((prev) => {
        const next = { ...prev };
        for (const item of loaded) {
          if (item.valid) {
            next[item.id] = true;
          }
        }
        return next;
      });
      setCollapsedFolders({});
      setActiveFolderItemId(firstJson.id);
    }
    setResults([]);
    setActiveResultId(null);
    setParseError(
      loaded.some((f) => f.valid)
        ? null
        : "Đã tải cây thư mục, nhưng chưa có file .json rập hợp lệ để chạy xếp vải."
    );
    e.target.value = "";
  };

  const handleSelectFolderItem = (item: FolderJsonItem) => {
    setActiveFolderItemId(item.id);
    setParseError(null);
    if (results.some((result) => result.id === item.id)) {
      setActiveResultId(item.id);
    }
  };

  const executeNesting = async (
    parsed: NestingInputJson
  ): Promise<NestingOutputJson> => {
    const startedAt = performance.now();
    const request = {
      inputJson: toSolverJson(parsed),
      timeLimitSec: config.timeLimitSec,
      threads: config.threads,
    };
    let resultText: string;
    if ("__TAURI_INTERNALS__" in window) {
      resultText = await invoke<string>("run_nesting_backend", request);
    } else {
      const response = await fetch("/api/nest", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(request),
      });
      resultText = await response.text();
      if (!response.ok) throw new Error(`Bộ giải báo lỗi ${response.status}`);
    }
    const { placements } = JSON.parse(resultText);
    if (!Array.isArray(placements)) {
      throw new Error("Bộ giải không trả về kết quả");
    }
    return buildOutputFromRustPlacements(
      parsed,
      config,
      placements,
      performance.now() - startedAt
    );
  };

  const toggleFileSelection = (itemId: string) => {
    setSelectedFileIds((prev) => ({
      ...prev,
      [itemId]: !prev[itemId],
    }));
  };

  const validFolderItems = folderItems.filter((f) => f.valid);
  const selectedFolderItems = validFolderItems.filter(
    (f) => selectedFileIds[f.id]
  );

  const toggleSelectAllFiles = () => {
    const allSelected =
      validFolderItems.length > 0 &&
      selectedFolderItems.length === validFolderItems.length;
    const next: Record<string, boolean> = {};
    for (const item of validFolderItems) {
      next[item.id] = !allSelected;
    }
    setSelectedFileIds(next);
  };

  useEffect(() => {
    if (!isRunning) return;
    const timer = setInterval(() => {
      setElapsedRunSec((s) => s + 1);
    }, 1000);
    return () => clearInterval(timer);
  }, [isRunning]);

  const handleRunNesting = async () => {
    setElapsedRunSec(0);
    setIsRunning(true);
    try {
      const targetItems =
        selectedFolderItems.length > 0
          ? selectedFolderItems
          : folderItems.filter((f) => f.id === activeFolderItemId && f.valid);

      if (targetItems.length === 0) {
        setParseError(
          "Vui lòng tick chọn hoặc bấm vào ít nhất 1 file .json hợp lệ để chạy xếp vải."
        );
        return;
      }

      setEstimatedRunSec(targetItems.length * config.timeLimitSec);

      const nextResults: BatchResultItem[] = [];
      const completedRuns: CompletedNestingRun[] = [];
      const emptyFileNames: string[] = [];
      const failedFileNames: string[] = [];
      for (let idx = 0; idx < targetItems.length; idx++) {
        const item = targetItems[idx];
        setRunningFileProgress(
          `${idx + 1}/${targetItems.length} (${item.name})`
        );
        try {
          const text = await loadItemRawJson(item);
          const parsed = JSON.parse(text) as NestingInputJson;
          if (
            !parsed ||
            !Array.isArray(parsed.pieces) ||
            parsed.pieces.length === 0
          ) {
            continue;
          }
          const output = await executeNesting(parsed);
          if (output.totalPiecesPlaced === 0) {
            emptyFileNames.push(item.name);
            continue;
          }
          const location = locateFile(item.relativePath);
          const run: CompletedNestingRun = {
            orderId: orderIdForRun(location, parsed),
            fileName: location.fileName,
            sourcePath: item.source === "db" ? item.relativePath : null,
            input: parsed,
            output,
            completedAtMs: Date.now(),
          };
          nextResults.push({
            id: item.id,
            label: run.fileName,
            output,
          });
          completedRuns.push(run);
          void saveRunToDbOutput(run);
        } catch {
          failedFileNames.push(item.name);
        }
      }

      const problems = [
        emptyFileNames.length > 0 &&
          `Không xếp được mảnh nào: ${emptyFileNames.join(", ")}.`,
        failedFileNames.length > 0 &&
          `Bộ giải gặp lỗi: ${failedFileNames.join(", ")}.`,
      ].filter(Boolean);

      if (nextResults.length === 0) {
        setParseError(
          problems.length > 0
            ? problems.join(" ")
            : "Không có file .json hợp lệ nào trong danh sách đã chọn."
        );
        return;
      }

      setParseError(problems.length > 0 ? problems.join(" ") : null);
      setResults(nextResults);
      setActiveResultId(nextResults[0].id);
      setActiveFolderItemId(nextResults[0].id);
      setZoom(1);
      onNestingCompleted(completedRuns);
    } finally {
      setIsRunning(false);
      setRunningFileProgress(null);
    }
  };

  const activeResult =
    results.find((r) => r.id === activeResultId) ?? results[0] ?? null;
  const output = activeResult?.output ?? null;

  const selectedFabricInfo = FABRIC_TYPE_OPTIONS.find(
    (f) => f.value === config.fabricType
  );

  const svgWidth = 6000;
  const svgHeight = 1500;

  const folderInputProps = {
    webkitdirectory: "",
    directory: "",
  } as Record<string, string>;

  const filteredFolderItems = useMemo(() => {
    const q = treeSearch.trim().toLowerCase();
    if (!q) return folderItems;
    return folderItems.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.relativePath.toLowerCase().includes(q)
    );
  }, [folderItems, treeSearch]);

  const folderTree = useMemo(() => {
    if (filteredFolderItems.length > 0) {
      return buildFolderTree(filteredFolderItems);
    }
    if (folderItems.length > 0) {
      return [] as FolderTreeNode[];
    }
    return [
      {
        name: "db (trống)",
        path: "empty-root",
        isFolder: true,
        children: [],
      },
    ] as FolderTreeNode[];
  }, [filteredFolderItems, folderItems.length]);

  const validIdsByFolder = useMemo(() => {
    const map = new Map<string, string[]>();
    const visit = (node: FolderTreeNode): string[] => {
      if (!node.isFolder) {
        return node.fileItem?.valid ? [node.fileItem.id] : [];
      }
      const ids: string[] = [];
      for (const child of node.children) {
        ids.push(...visit(child));
      }
      map.set(node.path, ids);
      return ids;
    };
    for (const root of folderTree) {
      visit(root);
    }
    return map;
  }, [folderTree]);

  const resultByIdMap = useMemo(() => {
    const map = new Map<string, BatchResultItem>();
    for (const res of results) {
      map.set(res.id, res);
    }
    return map;
  }, [results]);

  const rootFolderLabel =
    folderItems.length > 0 && folderTree.length === 1 && folderTree[0].isFolder
      ? folderTree[0].name
      : "db";

  const toggleFolderNode = (path: string) => {
    setCollapsedFolders((prev) => ({ ...prev, [path]: !prev[path] }));
  };

  const toggleFolderSelection = (node: FolderTreeNode) => {
    const ids = validIdsByFolder.get(node.path) ?? [];
    if (ids.length === 0) return;
    const allChecked = ids.every((id) => Boolean(selectedFileIds[id]));
    setSelectedFileIds((prev) => {
      const next = { ...prev };
      for (const id of ids) {
        next[id] = !allChecked;
      }
      return next;
    });
  };

  const renderTreeNodes = (nodes: FolderTreeNode[], depth = 0) =>
    nodes.map((node) => {
      if (node.isFolder) {
        const isCollapsed = Boolean(collapsedFolders[node.path]);
        const validIds = validIdsByFolder.get(node.path) ?? [];
        const selectedCount = validIds.filter((id) =>
          Boolean(selectedFileIds[id])
        ).length;
        const allChecked =
          validIds.length > 0 && selectedCount === validIds.length;
        const someChecked =
          selectedCount > 0 && selectedCount < validIds.length;
        const limit = folderLimits[node.path] ?? DEFAULT_TREE_PAGE_SIZE;
        const visibleChildren = node.children.slice(0, limit);
        const remainingCount = node.children.length - visibleChildren.length;

        return (
          <div key={node.path}>
            <div
              style={{ paddingLeft: `${depth * 16}px` }}
              className="w-full flex items-center justify-between py-1.5 px-2 rounded-lg hover:bg-[var(--bg-canvas)] transition-colors duration-150"
            >
              <div className="flex items-center gap-2 min-w-0 flex-1">
                {validIds.length > 0 && (
                  <input
                    type="checkbox"
                    checked={allChecked}
                    ref={(el) => {
                      if (el) {
                        el.indeterminate = someChecked;
                      }
                    }}
                    onChange={() => toggleFolderSelection(node)}
                    title={`Chọn tất cả file trong ${node.name}`}
                    className="w-3.5 h-3.5 rounded accent-[var(--btn-primary-bg)] cursor-pointer shrink-0"
                  />
                )}
                <button
                  type="button"
                  onClick={() => toggleFolderNode(node.path)}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <Folder className="w-3.5 h-3.5 text-mocha shrink-0" />
                  <span className="text-sm font-medium text-[var(--text-primary)] truncate">
                    {node.name}
                  </span>
                </button>
              </div>
              {validIds.length > 0 && (
                <span
                  className={`text-xs shrink-0 ml-2 tabular-nums ${
                    selectedCount > 0
                      ? "px-2 py-0.5 rounded-full bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)] font-medium"
                      : "text-[var(--text-secondary)]"
                  }`}
                >
                  {selectedCount > 0
                    ? `${selectedCount}/${validIds.length}`
                    : validIds.length}
                </span>
              )}
            </div>
            {!isCollapsed && (
              <div className="space-y-0.5">
                {renderTreeNodes(visibleChildren, depth + 1)}
                {remainingCount > 0 && (
                  <button
                    type="button"
                    style={{ paddingLeft: `${(depth + 1) * 16 + 8}px` }}
                    onClick={() =>
                      setFolderLimits((prev) => ({
                        ...prev,
                        [node.path]: limit + 100,
                      }))
                    }
                    className="w-full text-left py-1.5 text-xs font-medium text-[var(--btn-primary-bg)] hover:underline cursor-pointer"
                  >
                    + Hiện thêm {Math.min(100, remainingCount)} (còn{" "}
                    {remainingCount})
                  </button>
                )}
              </div>
            )}
          </div>
        );
      }

      const item = node.fileItem;
      if (!item) {
        return (
          <div
            key={node.path}
            style={{ paddingLeft: `${depth * 16 + 8}px` }}
            className="w-full flex items-center gap-2 py-1.5 pr-2 text-sm text-[var(--text-secondary)] opacity-70"
          >
            <Circle className="w-2.5 h-2.5 shrink-0 text-[var(--text-secondary)]" />
            <span className="truncate">{node.name}</span>
          </div>
        );
      }
      const active = item.id === activeFolderItemId;
      const checked = Boolean(selectedFileIds[item.id]);
      const itemResult = resultByIdMap.get(item.id);

      return (
        <div
          key={item.id}
          style={{ paddingLeft: `${depth * 16 + 8}px` }}
          className={`w-full flex items-center justify-between py-1.5 pr-2 rounded-lg text-sm transition-colors duration-150 ${
            active
              ? "bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)] font-medium"
              : checked
                ? "bg-[var(--bg-canvas)] text-[var(--text-primary)]"
                : "text-[var(--text-body)] hover:bg-[var(--bg-canvas)] hover:text-[var(--text-primary)]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {item.valid ? (
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleFileSelection(item.id)}
                className="w-3.5 h-3.5 rounded accent-[var(--btn-primary-bg)] cursor-pointer shrink-0"
              />
            ) : (
              <Circle
                className={`w-2.5 h-2.5 shrink-0 ${
                  active
                    ? "text-[var(--btn-ghost-text)]"
                    : "text-[var(--text-secondary)]"
                }`}
              />
            )}
            <button
              type="button"
              onClick={() => handleSelectFolderItem(item)}
              className="truncate text-left flex-1 cursor-pointer"
            >
              {node.name}
            </button>
          </div>
          <span className="shrink-0 ml-2 text-xs tabular-nums">
            {itemResult ? (
              <span className="px-2 py-0.5 rounded-full bg-marigold text-ink-black font-semibold">
                {itemResult.output.utilizationPercent}%
              </span>
            ) : !item.isJson ? (
              <span className="opacity-60 uppercase">
                {item.name.split(".").pop() || "FILE"}
              </span>
            ) : item.valid ? (
              <span className="text-[var(--text-secondary)]">
                {item.pieceCount} mảnh
              </span>
            ) : (
              <span className="text-vermillion font-medium">Lỗi</span>
            )}
          </span>
        </div>
      );
    });

  const plannedEstimatedSec =
    Math.max(1, selectedFolderItems.length) * config.timeLimitSec;

  return (
    <div className="notion-container p-4 sm:p-6 lg:h-full lg:overflow-hidden">
      <div className="grid grid-cols-1 lg:grid-cols-[340px_minmax(0,1fr)] gap-4 lg:h-full">
        <section className="panel overflow-hidden flex flex-col max-h-[340px] lg:max-h-none lg:h-full min-h-[240px]">
          <div className="px-3.5 py-3 border-b border-[var(--border-hairline)] flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-2 min-w-0">
              <span className="tag-pill bg-[var(--bg-elevated)] text-[var(--text-primary)] truncate max-w-[110px]">
                {rootFolderLabel}
              </span>
              {selectedFolderItems.length > 0 && (
                <span className="tag-pill bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)] tabular-nums">
                  Đã chọn {selectedFolderItems.length}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Làm mới danh sách tệp"
                onClick={() => void fetchDbTree(true)}
                className="p-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer transition-colors"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <label
                title="Upload file .json"
                className="p-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
              >
                <Upload className="w-3.5 h-3.5" />
                <input
                  type="file"
                  accept=".json,application/json"
                  multiple
                  onChange={handleUploadJson}
                  className="hidden"
                />
              </label>
              <label
                title="Upload folder"
                className="p-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-primary)] hover:border-[var(--border-strong)] cursor-pointer transition-colors"
              >
                <FolderUp className="w-3.5 h-3.5" />
                <input
                  type="file"
                  multiple
                  onChange={handleUploadFolder}
                  className="hidden"
                  {...folderInputProps}
                />
              </label>
              {folderItems.length > 0 && (
                <>
                  {validFolderItems.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleSelectAllFiles}
                      title="Chọn tất cả / Bỏ chọn"
                      className="px-2 py-1 rounded-lg bg-[var(--btn-ghost-bg)] text-xs font-medium text-[var(--btn-ghost-text)] cursor-pointer"
                    >
                      {selectedFolderItems.length === validFolderItems.length
                        ? "Bỏ chọn"
                        : "Chọn hết"}
                    </button>
                  )}
                  <button
                    type="button"
                    title="Xóa các file đã upload"
                    onClick={() => {
                      setFolderItems((prev) =>
                        prev.filter((item) => item.source === "db")
                      );
                      setSelectedFileIds({});
                      setCollapsedFolders({});
                      setActiveFolderItemId(null);
                      setResults([]);
                      setActiveResultId(null);
                      setParseError(null);
                    }}
                    className="p-1.5 rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] text-[var(--text-secondary)] hover:text-vermillion cursor-pointer transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="px-3.5 py-2.5 border-b border-[var(--border-hairline)] shrink-0">
            <div className="relative">
              <Search className="w-3.5 h-3.5 text-[var(--text-secondary)] absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                value={treeSearch}
                onChange={(e) => setTreeSearch(e.target.value)}
                placeholder="Lọc nhanh tên file hoặc thư mục..."
                className="field !pl-8 !py-1.5 !min-h-8"
              />
            </div>
          </div>
          <div className="p-2.5 flex-1 min-h-0 overflow-y-auto space-y-0.5">
            {renderTreeNodes(folderTree)}
            {folderTree.length === 0 && (
              <div className="py-8 text-center text-sm text-[var(--text-secondary)]">
                Không có file nào khớp từ khóa.
              </div>
            )}
            {parseError && (
              <div className="mt-2 flex items-center gap-2 p-3 rounded-lg bg-vermillion/10 border border-vermillion/20 text-sm text-vermillion">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{parseError}</span>
              </div>
            )}
          </div>
        </section>

        <div className="min-w-0 space-y-4 lg:h-full lg:overflow-y-auto lg:pr-1">
          <section className="panel p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-base font-semibold text-[var(--text-primary)]">
                  Cấu hình & Chạy xếp rập tự động
                </h2>
                <p className="text-xs text-[var(--text-secondary)] mt-0.5">
                  Chọn nhiều tệp hoặc cả thư mục bên trái để xếp hàng loạt lên
                  khổ vải 6000 × 1500 mm.
                </p>
              </div>
              <span className="tag-pill bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)]">
                {selectedFabricInfo?.label}
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <label className="block text-sm">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Thời gian / file (giây)
                </span>
                <input
                  type="number"
                  min={1}
                  max={7200}
                  value={config.timeLimitSec}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      timeLimitSec: Math.max(1, Number(e.target.value) || 1),
                    })
                  }
                  className="field mt-1 !min-h-9 tabular-nums"
                />
              </label>

              <label className="block text-sm">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Số luồng chạy
                </span>
                <select
                  value={config.threads}
                  onChange={(e) =>
                    setConfig({ ...config, threads: Number(e.target.value) })
                  }
                  className="field mt-1 !min-h-9 cursor-pointer"
                >
                  <option value={1}>1 luồng</option>
                  <option value={2}>2 luồng</option>
                  <option value={4}>4 luồng</option>
                  <option value={8}>8 luồng</option>
                  <option value={16}>16 luồng</option>
                </select>
              </label>

              <div className="block text-sm">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Khổ vải cố định (mm)
                </span>
                <div className="field mt-1 !min-h-9 flex items-center bg-[var(--bg-canvas)] text-[var(--text-body)] tabular-nums">
                  6000 × 1500
                </div>
              </div>

              <label className="block text-sm">
                <span className="text-xs font-medium text-[var(--text-secondary)]">
                  Khoảng hở (cm)
                </span>
                <input
                  type="number"
                  step={0.5}
                  min={0.5}
                  max={10}
                  value={config.marginCm}
                  onChange={(e) =>
                    setConfig({
                      ...config,
                      marginCm: Math.max(0.5, Number(e.target.value) || 1),
                    })
                  }
                  className="field mt-1 !min-h-9 tabular-nums"
                />
              </label>
            </div>

            <div className="space-y-2">
              <span className="text-xs font-medium text-[var(--text-secondary)] block">
                Loại vải & quy tắc xoay
              </span>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {FABRIC_TYPE_OPTIONS.map((opt) => {
                  const selected = config.fabricType === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setConfig({ ...config, fabricType: opt.value })
                      }
                      className={`text-left px-3 py-2 rounded-lg text-sm border transition-colors duration-200 cursor-pointer ${
                        selected
                          ? "bg-[var(--btn-ghost-bg)] border-[var(--btn-primary-bg)] text-[var(--btn-ghost-text)] font-medium"
                          : "bg-[var(--bg-surface)] border-[var(--border-hairline)] text-[var(--text-body)] hover:border-[var(--border-strong)]"
                      }`}
                    >
                      <div className="truncate">{opt.label}</div>
                    </button>
                  );
                })}
              </div>
              {selectedFabricInfo && (
                <p className="text-xs text-[var(--text-secondary)]">
                  Quy tắc: {selectedFabricInfo.ruleNote}
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={isRunning}
              onClick={() => void handleRunNesting()}
              className="pill pill-primary w-full !min-h-11"
            >
              <Play className="w-4 h-4" />
              {isRunning
                ? `Đang chạy ${formatDuration(elapsedRunSec)} / Dự kiến ~${formatDuration(estimatedRunSec)}`
                : `Chạy xếp vải (${
                    selectedFolderItems.length > 0
                      ? `${selectedFolderItems.length} tệp`
                      : "tệp đang chọn"
                  }, dự kiến ~${formatDuration(plannedEstimatedSec)})`}
            </button>
          </section>

          <div className="space-y-4">
            {isRunning && (
              <div className="panel-accent px-5 py-3.5 flex flex-wrap items-center justify-between gap-2 text-sm">
                <span className="font-semibold">
                  Đang xếp vải{" "}
                  {runningFileProgress ? `file ${runningFileProgress}` : ""}...
                </span>
                <span className="tabular-nums font-medium">
                  Đã chạy: {formatDuration(elapsedRunSec)} / Dự kiến tối đa: ~
                  {formatDuration(estimatedRunSec)}
                </span>
              </div>
            )}

            {output && (
              <section
                aria-label="Kết quả xếp vải"
                className="panel-dark p-5 flex flex-wrap items-center gap-x-8 gap-y-4"
              >
                <div className="w-40 shrink-0">
                  <span className="block text-xs text-white/70">
                    Hiệu suất (U của tệp)
                  </span>
                  <strong className="mt-1 block text-display font-semibold tabular-nums text-white">
                    {formatPercent(output.utilizationPercent)}
                  </strong>
                </div>
                <div className="flex min-w-0 max-h-32 flex-1 basis-64 flex-wrap gap-2 overflow-y-auto">
                  {results.map((result) => {
                    const active = result.id === activeResult?.id;
                    return (
                      <button
                        key={result.id}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setActiveResultId(result.id);
                          setActiveFolderItemId(result.id);
                        }}
                        className={`px-3.5 py-1.5 rounded-full text-xs font-medium cursor-pointer transition-colors duration-150 ${
                          active
                            ? "bg-marigold text-ink-black"
                            : "bg-white/10 text-white/85 hover:bg-white/20"
                        }`}
                      >
                        {result.label} ·{" "}
                        {formatPercent(result.output.utilizationPercent)}
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

            {!output ? (
              <section className="panel p-12 flex flex-col items-center justify-center text-center space-y-3">
                <div className="w-12 h-12 rounded-full bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)] flex items-center justify-center">
                  <Layers className="w-5 h-5" />
                </div>
                <div className="text-base font-semibold text-[var(--text-primary)]">
                  Chưa có kết quả xếp vải
                </div>
                <p className="text-sm text-[var(--text-body)] max-w-md">
                  Chọn một hoặc nhiều tệp từ cây thư mục <strong>db</strong> bên
                  trái, hoặc tải lên thư mục rập mới, rồi bấm{" "}
                  <strong className="text-[var(--text-primary)]">
                    Chạy xếp vải
                  </strong>
                  .
                </p>
              </section>
            ) : (
              <section className="panel-mockup overflow-hidden">
                <div className="px-4 sm:px-5 py-3.5 border-b border-[var(--border-hairline)] flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Sơ đồ khổ vải ({activeResult?.label})
                    </span>
                    <span className="text-xs text-[var(--text-secondary)]">
                      Khổ:{" "}
                      <strong className="text-[var(--text-primary)]">
                        6000 × 1500
                      </strong>
                    </span>
                    <span className="text-xs text-[var(--text-secondary)]">
                      Số mảnh:{" "}
                      <strong className="text-[var(--text-primary)]">
                        {output.totalPiecesPlaced}
                      </strong>
                    </span>
                    <span className="text-xs text-[var(--text-secondary)]">
                      Thực tế:{" "}
                      <strong className="text-[var(--text-primary)]">
                        {formatDuration(output.executionTimeMs / 1000, 2)}
                      </strong>{" "}
                      · {output.threadsUsed} luồng
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setZoom((z) =>
                          Math.max(0.5, Number((z - 0.2).toFixed(1)))
                        )
                      }
                      className="p-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
                      title="Thu nhỏ"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-xs font-medium px-2 text-[var(--text-secondary)] tabular-nums">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setZoom((z) =>
                          Math.min(2.5, Number((z + 0.2).toFixed(1)))
                        )
                      }
                      className="p-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
                      title="Phóng to"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1)}
                      className="p-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
                      title="Đặt lại"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                    </button>
                  </div>
                </div>

                <FabricSheetCanvas
                  visualPlacements={output.visualPlacements}
                  fabricType={config.fabricType}
                  zoom={zoom}
                  svgWidth={svgWidth}
                  svgHeight={svgHeight}
                />
              </section>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
