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
  ChevronLeft,
  ChevronRight,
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
  extractPiecePolygonMm,
  runMockNesting,
  SAMPLE_NESTING_INPUTS,
} from "../data/mockData";
import {
  FabricType,
  NestingConfig,
  NestingInputJson,
  NestingOutputJson,
  PlacedPiece,
} from "../types/ppnest";

interface CompletedRunPayload {
  fileName: string;
  input: NestingInputJson;
  output: NestingOutputJson;
  fabricType: FabricType;
}

interface NestingViewProps {
  initialInput?: NestingInputJson | null;
  initialPath?: string | null;
  initialFabricType?: FabricType | null;
  onNestingCompleted?: (runs: CompletedRunPayload[]) => void;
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
  engine: "rust" | "mock";
  output: NestingOutputJson;
}

interface FolderTreeNode {
  name: string;
  path: string;
  isFolder: boolean;
  children: FolderTreeNode[];
  fileItem?: FolderJsonItem;
}

interface DbTreeApiItem {
  name: string;
  relativePath: string;
  isJson: boolean;
  valid: boolean;
  pieceCount: number;
  mtimeMs: number;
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
      className="bg-[var(--bg-canvas)] relative overflow-hidden"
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
            className="w-full h-auto block border border-[var(--border-highlight)] shadow-lg"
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
                    const wrapper = e.currentTarget.closest("div.overflow-hidden");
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
                    const wrapper = e.currentTarget.closest("div.overflow-hidden");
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
                    fillOpacity={isHovered ? 0.52 : 0.3}
                    stroke={isHovered ? "#38bdf8" : piece.color}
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
          className="pointer-events-none absolute z-20 flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-md bg-[var(--bg-surface)]/95 backdrop-blur-xs border border-[var(--border-highlight)] text-xs text-[var(--text-primary)] shadow-lg whitespace-nowrap"
        >
          <span className="font-semibold text-[var(--accent)]">
            {hoveredPiece.name}
          </span>
          <span className="text-[var(--text-secondary)]">
            {(hoveredPiece.width / 10).toFixed(1)} × {(hoveredPiece.height / 10).toFixed(1)} cm
          </span>
          <span className="text-[var(--text-secondary)]">
            {hoveredPiece.areaCm2} cm²
          </span>
          <span className="font-mono text-[11px] text-[var(--text-secondary)]">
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

  for (const item of items) {
    const parts = item.relativePath.split("/").filter(Boolean);
    let currentLevel = roots;
    let currentPath = "";

    for (let i = 0; i < parts.length; i++) {
      const part = parts[i];
      currentPath = currentPath ? `${currentPath}/${part}` : part;
      const isLast = i === parts.length - 1;
      let existing = currentLevel.find((node) => node.name === part);

      if (!existing) {
        existing = {
          name: part,
          path: currentPath,
          isFolder: !isLast,
          children: [],
          fileItem: isLast ? item : undefined,
        };
        currentLevel.push(existing);
      }

      currentLevel = existing.children;
    }
  }

  return roots;
}

function buildSeedItem(
  input: NestingInputJson,
  savedPath: string | null
): FolderJsonItem {
  const name = `${input.orderCode || "order"}.json`;
  return {
    id: savedPath ? `db-${savedPath}` : `order-${name}`,
    name,
    relativePath: savedPath ?? name,
    rawJson: JSON.stringify(input),
    isJson: true,
    valid: input.pieces.length > 0,
    pieceCount: input.pieces.length,
    source: savedPath ? "db" : "upload",
  };
}

function buildSolverInput(
  input: NestingInputJson,
  fabricType: FabricType
): NestingInputJson {
  const lockedAngles = fabricType === "one-way" ? [0] : [0, 180];
  return {
    ...input,
    pieces: input.pieces.map(({ polygon, ...piece }) => {
      const drawnAsPolygon = !piece.vertices && !piece.radius && polygon;
      return {
        ...piece,
        ...(drawnAsPolygon && {
          vertices: extractPiecePolygonMm({ ...piece, polygon }).map(
            ({ x, y }): [number, number] => [x, y]
          ),
        }),
        ...(piece.allowRotate === false && { allowedAngles: lockedAngles }),
      };
    }),
  };
}

export function NestingView({
  initialInput,
  initialPath,
  initialFabricType,
  onNestingCompleted,
}: NestingViewProps) {
  const [singleFileName, setSingleFileName] = useState<string | null>(null);
  const [rawJson, setRawJson] = useState<string>(() =>
    JSON.stringify(initialInput ?? SAMPLE_NESTING_INPUTS[0].data)
  );
  const [folderItems, setFolderItems] = useState<FolderJsonItem[]>([]);
  const [selectedFileIds, setSelectedFileIds] = useState<Record<string, boolean>>({});
  const [activeFolderItemId, setActiveFolderItemId] = useState<string | null>(
    null
  );
  const [config, setConfig] = useState<NestingConfig>({
    timeLimitSec: 15,
    threads: 4,
    fabricType: initialFabricType ?? "one-way",
    fabricWidthCm: initialInput?.fabricWidthCm ?? 150,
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
  const [runningFileProgress, setRunningFileProgress] = useState<string | null>(null);
  const [totalActualRunSec, setTotalActualRunSec] = useState<number | null>(null);
  const [collapsedFolders, setCollapsedFolders] = useState<Record<string, boolean>>({});
  const lastDbSignatureRef = useRef<string>("");

  const fetchDbTree = useCallback(async (force = false) => {
    try {
      let apiItems: DbTreeApiItem[] = [];
      if ("__TAURI_INTERNALS__" in window) {
        apiItems = await invoke<DbTreeApiItem[]>("list_db_tree");
      } else {
        const resp = await fetch("/api/db-tree");
        if (!resp.ok) return;
        const data = (await resp.json()) as { items?: DbTreeApiItem[] };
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
    } catch {
    }
  }, []);

  useEffect(() => {
    void fetchDbTree(true);
    const timer = setInterval(() => {
      if (!isRunning && !document.hidden) {
        void fetchDbTree(false);
      }
    }, 10000);
    return () => clearInterval(timer);
  }, [fetchDbTree, isRunning]);

  useEffect(() => {
    if (initialInput) {
      const seedItem = buildSeedItem(initialInput, initialPath ?? null);
      setFolderItems((prev) => [
        ...prev.filter((item) => item.id !== seedItem.id),
        seedItem,
      ]);
      setSelectedFileIds({ [seedItem.id]: true });
      setActiveFolderItemId(seedItem.id);
      setSingleFileName(null);
      setRawJson(seedItem.rawJson ?? "");
      setConfig((prev) => ({
        ...prev,
        fabricWidthCm: initialInput.fabricWidthCm ?? 150,
        fabricType: initialFabricType ?? prev.fabricType,
      }));
      setResults([]);
      setActiveResultId(null);
      setParseError(null);
    }
  }, [initialInput, initialPath, initialFabricType]);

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
          relativePath: file.name,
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
          (existing) => !dbMapped.some((d) => d.relativePath === existing.relativePath)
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
      setSingleFileName(null);
      setRawJson(dbMapped[0].rawJson ?? "");
      void fetchDbTree(true);
    } else {
      setFolderItems((prev) => {
        const filtered = prev.filter(
          (existing) => !added.some((a) => a.relativePath === existing.relativePath)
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
      setSingleFileName(null);
      setRawJson(added[0].rawJson ?? "");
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

  const saveCompletedOrderToDbOutput = async (
    label: string,
    outputData: NestingOutputJson
  ) => {
    const cleanName = label.replace(/\.json$/i, "");
    const fileName = `${cleanName}.json`;
    const content = JSON.stringify({ ...outputData, fileName }, null, 2);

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
    } catch {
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
            pieceCount = Array.isArray(parsed?.pieces) ? parsed.pieces.length : 0;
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
          (item) =>
            !dbMapped.some((d) => d.relativePath === item.relativePath)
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
      setSingleFileName(null);
      setRawJson(firstDb.rawJson ?? "");
      void fetchDbTree(true);
    } else {
      const firstJson = loaded.find((f) => f.valid) ?? loaded[0];
      setFolderItems((prev) => {
        const preserved = prev.filter(
          (item) =>
            item.source === "db" || !item.relativePath.includes("/")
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
      setSingleFileName(null);
      setRawJson(firstJson.rawJson ?? "");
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

  const handleSelectFolderItem = async (item: FolderJsonItem) => {
    setActiveFolderItemId(item.id);
    setParseError(null);
    if (item.isJson) {
      try {
        const text = await loadItemRawJson(item);
        setRawJson(text);
      } catch {
      }
    }
    const matchedResult = results.find((r) => r.id === item.id);
    if (matchedResult) {
      setActiveResultId(matchedResult.id);
    }
  };

  const executeNesting = async (
    parsed: NestingInputJson
  ): Promise<{ engine: "rust" | "mock"; output: NestingOutputJson }> => {
    const solverText = JSON.stringify(buildSolverInput(parsed, config.fabricType));
    const t0 = performance.now();
    try {
      let backendText: string | null = null;
      if ("__TAURI_INTERNALS__" in window) {
        backendText = await invoke<string>("run_nesting_backend", {
          inputJson: solverText,
          timeLimitSec: config.timeLimitSec,
          threads: config.threads,
        });
      } else {
        const resp = await fetch("/api/nest", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            inputJson: solverText,
            timeLimitSec: config.timeLimitSec,
            threads: config.threads,
          }),
        });
        if (resp.ok) {
          backendText = await resp.text();
        }
      }

      if (backendText) {
        const backendParsed = JSON.parse(backendText);
        if (Array.isArray(backendParsed?.placements)) {
          const elapsedMs = performance.now() - t0;
          return {
            engine: "rust",
            output: buildOutputFromRustPlacements(
              parsed,
              config,
              backendParsed.placements,
              elapsedMs
            ),
          };
        }
      }
      throw new Error("Invalid backend output");
    } catch {
      return { engine: "mock", output: runMockNesting(parsed, config) };
    }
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
    const batchStart = performance.now();
    setTotalActualRunSec(null);
    setElapsedRunSec(0);
    setIsRunning(true);
    try {
      if (folderItems.length > 0) {
        const targetItems =
          selectedFolderItems.length > 0
            ? selectedFolderItems
            : folderItems.filter(
                (f) => f.id === activeFolderItemId && f.valid
              );

        if (targetItems.length === 0) {
          setParseError("Vui lòng tick chọn hoặc bấm vào ít nhất 1 file .json hợp lệ để chạy xếp vải.");
          return;
        }

        setEstimatedRunSec(targetItems.length * config.timeLimitSec);

        const nextResults: BatchResultItem[] = [];
        const completedRuns: CompletedRunPayload[] = [];
        for (let idx = 0; idx < targetItems.length; idx++) {
          const item = targetItems[idx];
          setRunningFileProgress(`${idx + 1}/${targetItems.length} (${item.name})`);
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
            const res = await executeNesting(parsed);
            nextResults.push({
              id: item.id,
              label: item.name,
              engine: res.engine,
              output: res.output,
            });
            if (res.engine === "mock") continue;
            completedRuns.push({
              fileName: item.name,
              input: parsed,
              output: res.output,
              fabricType: config.fabricType,
            });
            void saveCompletedOrderToDbOutput(item.name, res.output);
          } catch {
            continue;
          }
        }

        if (nextResults.length === 0) {
          setParseError("Không có file .json hợp lệ nào trong danh sách đã chọn.");
          return;
        }

        setParseError(null);
        setResults(nextResults);
        setActiveResultId(nextResults[0].id);
        setActiveFolderItemId(nextResults[0].id);
        setTotalActualRunSec(Number(((performance.now() - batchStart) / 1000).toFixed(2)));
        setZoom(1);
        onNestingCompleted?.(completedRuns);
        return;
      }

      try {
        const parsed = JSON.parse(rawJson) as NestingInputJson;
        if (!parsed || !Array.isArray(parsed.pieces) || parsed.pieces.length === 0) {
          setParseError("File JSON thiếu mảng pieces hợp lệ.");
          return;
        }
        setEstimatedRunSec(config.timeLimitSec);
        setRunningFileProgress(singleFileName || parsed.orderCode || "1/1");
        setParseError(null);
        const res = await executeNesting(parsed);
        const label = singleFileName || parsed.orderCode || "Sơ đồ";
        setResults([
          {
            id: "single",
            label,
            engine: res.engine,
            output: res.output,
          },
        ]);
        setActiveResultId("single");
        setTotalActualRunSec(Number(((performance.now() - batchStart) / 1000).toFixed(2)));
        setZoom(1);
        if (res.engine === "mock") return;
        onNestingCompleted?.([
          {
            fileName: label,
            input: parsed,
            output: res.output,
            fabricType: config.fabricType,
          },
        ]);
        void saveCompletedOrderToDbOutput(label, res.output);
      } catch {
        setParseError("File JSON không hợp lệ. Vui lòng kiểm tra lại.");
      }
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
    if (singleFileName) {
      return [
        {
          name: "File đã chọn",
          path: "single-root",
          isFolder: true,
          children: [
            {
              name: singleFileName,
              path: `single-root/${singleFileName}`,
              isFolder: false,
              children: [],
            },
          ],
        },
      ] as FolderTreeNode[];
    }
    return [
      {
        name: "db (trống)",
        path: "empty-root",
        isFolder: true,
        children: [],
      },
    ] as FolderTreeNode[];
  }, [filteredFolderItems, folderItems.length, singleFileName]);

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
      : singleFileName
        ? singleFileName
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
        const selectedCount = validIds.filter((id) => Boolean(selectedFileIds[id])).length;
        const allChecked = validIds.length > 0 && selectedCount === validIds.length;
        const someChecked = selectedCount > 0 && selectedCount < validIds.length;
        const limit = folderLimits[node.path] ?? DEFAULT_TREE_PAGE_SIZE;
        const visibleChildren = node.children.slice(0, limit);
        const remainingCount = node.children.length - visibleChildren.length;

        return (
          <div key={node.path}>
            <div
              style={{ paddingLeft: `${depth * 18}px` }}
              className="w-full flex items-center justify-between py-1.5 pr-2 rounded hover:bg-[var(--bg-elevated)]"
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
                    className="w-3.5 h-3.5 rounded accent-[var(--accent)] cursor-pointer shrink-0"
                  />
                )}
                <button
                  type="button"
                  onClick={() => toggleFolderNode(node.path)}
                  className="flex items-center gap-2 min-w-0 flex-1 text-left cursor-pointer"
                >
                  <Folder className="w-3.5 h-3.5 text-[var(--text-secondary)] shrink-0" />
                  <span
                    className={`text-xs truncate ${
                      depth === 0
                        ? "font-semibold text-[var(--text-primary)]"
                        : "font-medium text-[var(--text-primary)]"
                    }`}
                  >
                    {node.name}
                  </span>
                </button>
              </div>
              {validIds.length > 0 && (
                <span className="text-[10px] text-[var(--text-secondary)] shrink-0 ml-2">
                  {selectedCount > 0 ? `${selectedCount}/${validIds.length}` : validIds.length}
                </span>
              )}
            </div>
            {!isCollapsed && (
              <div className="space-y-0.5">
                {renderTreeNodes(visibleChildren, depth + 1)}
                {remainingCount > 0 && (
                  <button
                    type="button"
                    style={{ paddingLeft: `${(depth + 1) * 18}px` }}
                    onClick={() =>
                      setFolderLimits((prev) => ({
                        ...prev,
                        [node.path]: limit + 100,
                      }))
                    }
                    className="w-full text-left py-1 text-[11px] font-medium text-[var(--accent)] hover:underline cursor-pointer"
                  >
                    + Hiện thêm {Math.min(100, remainingCount)} (còn {remainingCount})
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
            style={{ paddingLeft: `${depth * 18}px` }}
            className="w-full flex items-center gap-2 py-1.5 pr-2 text-xs text-[var(--text-secondary)] opacity-70"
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
          style={{ paddingLeft: `${depth * 18}px` }}
          className={`w-full flex items-center justify-between py-1.5 pr-2 rounded text-xs transition-colors ${
            active
              ? "bg-[var(--bg-elevated)] text-[var(--accent)] font-medium"
              : "text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          }`}
        >
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {item.valid ? (
              <input
                type="checkbox"
                checked={checked}
                onChange={() => toggleFileSelection(item.id)}
                className="w-3.5 h-3.5 rounded accent-[var(--accent)] cursor-pointer shrink-0"
              />
            ) : (
              <Circle
                className={`w-2.5 h-2.5 shrink-0 ${
                  active ? "text-[var(--accent)]" : "text-[var(--text-secondary)]"
                }`}
              />
            )}
            <button
              type="button"
              onClick={() => void handleSelectFolderItem(item)}
              className="truncate text-left flex-1 cursor-pointer"
            >
              {node.name}
            </button>
          </div>
          <span className="shrink-0 ml-2 text-[11px]">
            {itemResult ? (
              <span className="text-[var(--success)] font-medium">
                {itemResult.output.utilizationPercent}%
              </span>
            ) : !item.isJson ? (
              <span className="opacity-60 uppercase">
                {item.name.split(".").pop() || "FILE"}
              </span>
            ) : item.valid ? (
              <span className="opacity-75">{item.pieceCount} mảnh</span>
            ) : (
              <span className="text-[var(--danger)]">Lỗi</span>
            )}
          </span>
        </div>
      );
    });

  const plannedEstimatedSec =
    folderItems.length > 0
      ? selectedFolderItems.length > 0
        ? selectedFolderItems.length * config.timeLimitSec
        : config.timeLimitSec
      : config.timeLimitSec;

  return (
    <div className="p-3 sm:p-5 max-w-[1440px] mx-auto lg:h-full lg:overflow-hidden">
      <div className="grid grid-cols-1 lg:grid-cols-[260px_minmax(0,1fr)] gap-3 sm:gap-4 lg:h-full">
        <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden flex flex-col max-h-[300px] lg:max-h-none lg:h-full min-h-[220px]">
          <div className="px-3 py-2.5 border-b border-[var(--border-subtle)] flex items-center justify-between gap-1 shrink-0">
            <span className="px-2 py-1 rounded-md bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] truncate max-w-[96px]">
              {rootFolderLabel}
            </span>
            <div className="flex items-center gap-1">
              <button
                type="button"
                title="Làm mới từ D:\GitHub\PPNest\db"
                onClick={() => void fetchDbTree(true)}
                className="p-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-highlight)] text-[var(--text-secondary)] hover:text-[var(--text-primary)] cursor-pointer"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
              <label
                title="Upload file .json"
                className="p-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-highlight)] text-[var(--text-primary)] cursor-pointer"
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
                className="p-1.5 rounded-md border border-[var(--border-highlight)] bg-[var(--bg-elevated)] hover:opacity-90 text-[var(--accent)] cursor-pointer"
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
              {(folderItems.length > 0 || singleFileName) && (
                <>
                  {validFolderItems.length > 0 && (
                    <button
                      type="button"
                      onClick={toggleSelectAllFiles}
                      title="Chọn tất cả / Bỏ chọn"
                      className="px-1.5 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--border-highlight)] text-[10px] text-[var(--text-primary)] cursor-pointer"
                    >
                      {selectedFolderItems.length === validFolderItems.length
                        ? "Bỏ"
                        : "Hết"}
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
                      setSingleFileName(null);
                      setCollapsedFolders({});
                      setActiveFolderItemId(null);
                      setResults([]);
                      setActiveResultId(null);
                      setParseError(null);
                    }}
                    className="p-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-elevated)] hover:border-[var(--danger)] text-[var(--text-secondary)] hover:text-[var(--danger)] cursor-pointer"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </>
              )}
            </div>
          </div>
          <div className="px-3 py-2 border-b border-[var(--border-subtle)] shrink-0">
            <div className="relative">
              <Search className="w-3 h-3 text-[var(--text-secondary)] absolute left-2.5 top-1/2 -translate-y-1/2" />
              <input
                value={treeSearch}
                onChange={(e) => setTreeSearch(e.target.value)}
                placeholder="Lọc nhanh tên file..."
                className="w-full pl-7 pr-2 py-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-secondary)] focus:border-[var(--border-highlight)] outline-none"
              />
            </div>
          </div>
          <div className="p-3.5 flex-1 min-h-0 overflow-y-auto space-y-1">
            {renderTreeNodes(folderTree)}
            {folderTree.length === 0 && (
              <div className="py-6 text-center text-xs text-[var(--text-secondary)]">
                Không có file nào khớp từ khóa.
              </div>
            )}
            {parseError && (
              <div className="mt-2 flex items-center gap-2 p-2 rounded-md bg-[var(--danger)]/10 border border-[var(--danger)]/30 text-xs text-[var(--danger)]">
                <AlertCircle className="w-4 h-4 shrink-0" />
                <span>{parseError}</span>
              </div>
            )}
          </div>
        </section>

        <div className="min-w-0 space-y-4 lg:h-full lg:overflow-y-auto lg:pr-1">
          <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-secondary)]">
                Cấu hình & Chạy xếp vải
              </h2>
              <span className="text-[11px] text-[var(--accent)]">
                {selectedFabricInfo?.label}
              </span>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <label className="block text-xs">
                <span className="text-[var(--text-secondary)] font-medium">
                  Thời gian chạy / file (giây)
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
                  className="mt-1 w-full px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:border-[var(--border-highlight)] outline-none"
                />
              </label>

              <label className="block text-xs">
                <span className="text-[var(--text-secondary)] font-medium">
                  Số luồng chạy
                </span>
                <select
                  value={config.threads}
                  onChange={(e) =>
                    setConfig({ ...config, threads: Number(e.target.value) })
                  }
                  className="mt-1 w-full px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:border-[var(--border-highlight)] outline-none"
                >
                  <option value={1}>1 luồng</option>
                  <option value={2}>2 luồng</option>
                  <option value={4}>4 luồng</option>
                  <option value={8}>8 luồng</option>
                  <option value={16}>16 luồng</option>
                </select>
              </label>

              <div className="block text-xs">
                <span className="text-[var(--text-secondary)] font-medium">
                  Kích thước vải cố định
                </span>
                <div className="mt-1 w-full px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs font-mono text-[var(--accent)]">
                  6000 × 1500
                </div>
              </div>

              <label className="block text-xs">
                <span className="text-[var(--text-secondary)] font-medium">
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
                  className="mt-1 w-full px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:border-[var(--border-highlight)] outline-none"
                />
              </label>
            </div>

            <div className="space-y-1.5">
              <span className="text-xs text-[var(--text-secondary)] font-medium block">
                Loại vải
              </span>
              <div className="grid grid-cols-2 gap-2">
                {FABRIC_TYPE_OPTIONS.map((opt) => {
                  const selected = config.fabricType === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() =>
                        setConfig({ ...config, fabricType: opt.value })
                      }
                      className={`text-left px-2.5 py-2 rounded-md border text-xs transition-colors cursor-pointer ${
                        selected
                          ? "bg-[var(--bg-elevated)] text-[var(--accent)] border-[var(--border-highlight)] font-semibold"
                          : "bg-[var(--bg-canvas)] text-[var(--text-secondary)] border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                      }`}
                    >
                      <div>{opt.label}</div>
                    </button>
                  );
                })}
              </div>
              {selectedFabricInfo && (
                <p className="text-[11px] text-[var(--text-secondary)]">
                  Quy tắc: {selectedFabricInfo.ruleNote}
                </p>
              )}
            </div>

            <button
              type="button"
              disabled={isRunning}
              onClick={() => void handleRunNesting()}
              className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-md bg-[var(--btn-primary-bg)] hover:opacity-90 disabled:opacity-60 text-[var(--btn-primary-text)] text-xs font-semibold cursor-pointer mt-1"
            >
              <Play className="w-3.5 h-3.5" />
              {isRunning
                ? `Đang chạy ${formatDuration(elapsedRunSec)} / Dự kiến ~${formatDuration(estimatedRunSec)}`
                : folderItems.length > 0
                  ? selectedFolderItems.length > 0
                    ? `Chạy xếp vải (${selectedFolderItems.length} file • dự kiến ~${formatDuration(plannedEstimatedSec)})`
                    : `Chạy xếp vải (file đang chọn • dự kiến ~${formatDuration(plannedEstimatedSec)})`
                  : `Chạy xếp vải (dự kiến ~${formatDuration(plannedEstimatedSec)})`}
            </button>
          </section>

          <div className="space-y-4">
            {isRunning && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-highlight)] rounded-lg px-4 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                <span className="font-medium text-[var(--accent)]">
                  Đang xếp vải {runningFileProgress ? `file ${runningFileProgress}` : ""}...
                </span>
                <span className="font-mono text-[var(--text-primary)]">
                  Đã chạy: {formatDuration(elapsedRunSec)} / Dự kiến tối đa: ~{formatDuration(estimatedRunSec)}
                </span>
              </div>
            )}

            {activeResult?.engine === "mock" && (
              <p
                role="alert"
                className="px-4 py-3 rounded-lg border border-[var(--danger)] text-xs text-[var(--danger)]"
              >
                Bộ xếp vải không chạy được với file này nên đây chỉ là hình giả lập. Không dùng để cắt.
              </p>
            )}

            {results.length > 1 && (
              <div className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg px-3 py-2 flex flex-wrap sm:flex-nowrap items-center gap-2">
                <span className="text-[11px] font-medium text-[var(--text-secondary)] shrink-0">
                  Kết quả ({results.length} file{totalActualRunSec !== null ? ` • ${formatDuration(totalActualRunSec, 2)}` : ""}):
                </span>
                <div className="flex items-center gap-1 shrink-0 max-w-full">
                  <button
                    type="button"
                    onClick={() => {
                      const curIdx = results.findIndex((r) => r.id === activeResult?.id);
                      const prevIdx = curIdx > 0 ? curIdx - 1 : results.length - 1;
                      const prevRes = results[prevIdx];
                      if (prevRes) {
                        setActiveResultId(prevRes.id);
                        setActiveFolderItemId(prevRes.id);
                      }
                    }}
                    className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
                    title="File trước"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" />
                  </button>
                  <select
                    value={activeResult?.id ?? ""}
                    onChange={(e) => {
                      const nextId = e.target.value;
                      setActiveResultId(nextId);
                      setActiveFolderItemId(nextId);
                    }}
                    className="px-2 py-1 rounded border border-[var(--border-highlight)] bg-[var(--bg-elevated)] text-xs font-medium text-[var(--accent)] outline-none max-w-[170px] sm:max-w-[220px]"
                  >
                    {results.map((res, idx) => (
                      <option key={res.id} value={res.id}>
                        {idx + 1}. {res.label} ({res.output.utilizationPercent}%)
                      </option>
                    ))}
                  </select>
                  <button
                    type="button"
                    onClick={() => {
                      const curIdx = results.findIndex((r) => r.id === activeResult?.id);
                      const nextIdx = curIdx < results.length - 1 ? curIdx + 1 : 0;
                      const nextRes = results[nextIdx];
                      if (nextRes) {
                        setActiveResultId(nextRes.id);
                        setActiveFolderItemId(nextRes.id);
                      }
                    }}
                    className="p-1 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
                    title="File tiếp theo"
                  >
                    <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
                <div className="flex-1 min-w-0 overflow-x-auto flex items-center gap-1.5 pb-0.5">
                  {results.map((res) => {
                    const active = res.id === activeResult?.id;
                    return (
                      <button
                        key={res.id}
                        type="button"
                        onClick={() => {
                          setActiveResultId(res.id);
                          setActiveFolderItemId(res.id);
                        }}
                        className={`px-2.5 py-1 rounded-md text-xs border whitespace-nowrap shrink-0 cursor-pointer ${
                          active
                            ? "bg-[var(--bg-elevated)] border-[var(--border-highlight)] text-[var(--accent)] font-semibold"
                            : "bg-[var(--bg-canvas)] border-[var(--border-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                        }`}
                      >
                        {res.label} ({res.output.utilizationPercent}%)
                      </button>
                    );
                  })}
                </div>
              </div>
            )}

            {!output ? (
              <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-10 flex flex-col items-center justify-center text-center space-y-2.5">
                <div className="w-11 h-11 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-highlight)] flex items-center justify-center text-[var(--accent)]">
                  <Layers className="w-5 h-5" />
                </div>
                <div className="text-sm font-semibold text-[var(--text-primary)]">
                  Chưa có kết quả xếp vải
                </div>
                <p className="text-xs text-[var(--text-secondary)] max-w-md">
                  Hãy chọn file từ thư mục <strong>db</strong> hoặc upload thêm file/folder, sau đó bấm{" "}
                  <strong className="text-[var(--accent)]">Chạy xếp vải</strong> để xem hình ảnh khổ vải 6000 × 1500.
                </p>
              </section>
            ) : (
              <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
                <div className="px-3 sm:px-4 py-2.5 border-b border-[var(--border-subtle)] flex flex-wrap items-center justify-between gap-2 bg-[var(--bg-elevated)]/60">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
                    <span className="font-semibold text-[var(--text-primary)]">
                      Hình ảnh khổ vải ({activeResult?.label})
                    </span>
                    <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-[var(--bg-elevated)] border border-[var(--border-subtle)] text-[var(--accent)]">
                      {activeResult?.engine === "rust" ? "Bộ xếp Rust" : "Giả lập"}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      Khổ cố định:{" "}
                      <strong className="font-mono text-[var(--accent)]">
                        6000 × 1500
                      </strong>
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      Hiệu suất:{" "}
                      <strong className="text-[var(--success)]">
                        {output.utilizationPercent}%
                      </strong>
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      Số mảnh:{" "}
                      <strong className="text-[var(--text-primary)]">
                        {output.totalPiecesPlaced}
                      </strong>
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      Thực tế:{" "}
                      <strong className="font-mono text-[var(--text-primary)]">
                        {formatDuration(output.executionTimeMs / 1000, 2)}
                      </strong>{" "}
                      • {output.threadsUsed} luồng
                    </span>
                  </div>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() =>
                        setZoom((z) => Math.max(0.5, Number((z - 0.2).toFixed(1))))
                      }
                      className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
                      title="Thu nhỏ"
                    >
                      <ZoomOut className="w-3.5 h-3.5" />
                    </button>
                    <span className="text-[11px] font-mono px-1.5 text-[var(--text-secondary)]">
                      {Math.round(zoom * 100)}%
                    </span>
                    <button
                      type="button"
                      onClick={() =>
                        setZoom((z) => Math.min(2.5, Number((z + 0.2).toFixed(1))))
                      }
                      className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
                      title="Phóng to"
                    >
                      <ZoomIn className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setZoom(1)}
                      className="p-1.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-[var(--text-primary)] cursor-pointer"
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
