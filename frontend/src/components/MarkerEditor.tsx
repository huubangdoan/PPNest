import { PointerEvent, useEffect, useMemo, useRef, useState } from "react";
import { CancelledError, startRelayout } from "../data/cutApi";
import { boundsOf, moveBy, turnAround } from "../data/cutGeometry";
import { fixedAngle, missingPieces } from "../data/cutValidation";
import {
  formatNumber,
  inspectMarker,
  measureMarker,
} from "../data/cutPlan";
import {
  Marker,
  MarkerPlacement,
  OrderData,
  PlanSettings,
} from "../types/cutting";
import { MarkerDrawing } from "./MarkerDrawing";

interface MarkerEditorProps {
  marker: Marker;
  data: OrderData;
  settings: PlanSettings;
  onSave: (marker: Marker) => void;
  onClose: () => void;
}

interface DragState {
  index: number;
  startX: number;
  startY: number;
  original: MarkerPlacement[];
  moved: boolean;
}

const RELAYOUT_SECONDS = 15;
const EXTRA_ROOM = 1.08;
const VISIBLE_ISSUE_COUNT = 4;
const ARROW_STEPS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, 1],
  ArrowDown: [0, -1],
};
const LARGE_STEP_MM = 10;

export function MarkerEditor({
  marker,
  data,
  settings,
  onSave,
  onClose,
}: MarkerEditorProps) {
  const [placements, setPlacements] = useState(marker.placements);
  const [history, setHistory] = useState<MarkerPlacement[][]>([]);
  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [cancelRun, setCancelRun] = useState<(() => void) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragRef = useRef<DragState | null>(null);
  const cancelRef = useRef<(() => void) | null>(null);

  const edited = useMemo(
    () => ({ ...marker, placements }),
    [marker, placements]
  );
  const figures = measureMarker(edited, data.W);
  const issues = useMemo(
    () => inspectMarker(edited, data, settings),
    [edited, data, settings]
  );
  const [drawnLength, setDrawnLength] = useState(figures.lengthMm * EXTRA_ROOM);
  const selected = selectedIndex === null ? null : placements[selectedIndex];
  const angleLimit = selected && fixedAngle(settings, selected.set_id, selected.piece_id);
  const running = cancelRun !== null;

  const setSizes = new Map(
    marker.placements.map((placement) => [placement.set_id, placement.size])
  );
  const missing = [...setSizes].flatMap(([setId, size]) =>
    missingPieces(
      placements.filter((placement) => placement.set_id === setId),
      data,
      size
    ).map((piece) => ({ setId, piece }))
  );

  useEffect(() => () => cancelRef.current?.(), []);

  const change = (next: MarkerPlacement[], previous = placements) => {
    setHistory((known) => [...known, previous]);
    setPlacements(next);
    setError(null);
  };

  const patchPiece = (index: number, patch: Partial<MarkerPlacement>) =>
    placements.map((placement, position) =>
      position === index ? { ...placement, ...patch } : placement
    );

  const pointOf = (event: PointerEvent) => {
    const rect = svgRef.current?.getBoundingClientRect();
    const scale = rect && rect.height > 0 ? data.W / rect.height : 1;
    return { x: event.clientX * scale, y: -event.clientY * scale };
  };

  const startDrag = (index: number, event: PointerEvent<SVGGElement>) => {
    if (running) return;
    setSelectedIndex(index);
    const { x, y } = pointOf(event);
    dragRef.current = {
      index,
      startX: x,
      startY: y,
      original: placements,
      moved: false,
    };
  };

  const drag = (event: PointerEvent) => {
    const state = dragRef.current;
    if (!state) return;
    const { x, y } = pointOf(event);
    const dx = x - state.startX;
    const dy = y - state.startY;
    if (!state.moved && Math.hypot(dx, dy) < 2) return;
    state.moved = true;
    setPlacements(
      state.original.map((placement, index) =>
        index === state.index
          ? {
              ...placement,
              locked: true,
              vertices: moveBy(placement.vertices, dx, dy),
            }
          : placement
      )
    );
  };

  const endDrag = () => {
    const state = dragRef.current;
    dragRef.current = null;
    if (state?.moved) {
      setHistory((known) => [...known, state.original]);
      setError(null);
    }
  };

  const rotateSelected = () => {
    if (selectedIndex === null || !selected || angleLimit != null) return;
    const turnsWithSet = settings.direction === "per-set";
    change(
      placements.map((placement, index) => {
        const affected = turnsWithSet
          ? placement.set_id === selected.set_id
          : index === selectedIndex;
        if (!affected) return placement;
        return {
          ...placement,
          angle: placement.angle === 180 ? 0 : 180,
          vertices: turnAround(placement.vertices),
        };
      })
    );
  };

  const removeSelected = () => {
    if (selectedIndex === null) return;
    change(placements.filter((_, index) => index !== selectedIndex));
    setSelectedIndex(null);
  };

  const restorePieces = (): MarkerPlacement[] => {
    const gap = settings.minGapMm ?? 0;
    let nextX = figures.lengthMm + gap;
    return missing.map(({ setId, piece }) => {
      const { size, id: pieceId, vertices: shape } = piece;
      const setAngle = fixedAngle(settings, setId, pieceId) ??
        (settings.direction === "per-set"
          ? placements.find(p => p.set_id === setId)?.angle
          : undefined) ??
        marker.placements.find(p => p.set_id === setId && p.piece_id === pieceId)?.angle ?? 0;
      const upright = setAngle === 180 ? turnAround(shape) : shape;
      const { minX, minY, maxX } = boundsOf(upright);
      const vertices = moveBy(upright, nextX - minX, -minY);
      nextX += maxX - minX + gap;
      return {
        set_id: setId,
        size,
        piece_id: pieceId,
        angle: setAngle,
        vertices,
      };
    });
  };

  const addMissing = () => {
    const next = [...placements, ...restorePieces()];
    change(next);
    const length = Math.max(...next.map((p) => boundsOf(p.vertices).maxX));
    setDrawnLength((known) => Math.max(known, length * 1.02));
  };

  const relayout = async () => {
    setError(null);
    const run = startRelayout(
      data,
      { ...settings, timeLimitSec: RELAYOUT_SECONDS },
      [...placements, ...restorePieces()],
      () => undefined
    );
    cancelRef.current = run.cancel;
    setCancelRun(() => run.cancel);
    try {
      const { placements: next } = await run.finished;
      change(next);
      setSelectedIndex(null);
      const length = Math.max(...next.map((p) => boundsOf(p.vertices).maxX));
      setDrawnLength(length * EXTRA_ROOM);
    } catch (reason) {
      if (!(reason instanceof CancelledError)) {
        setError(reason instanceof Error ? reason.message : String(reason));
      }
    } finally {
      cancelRef.current = null;
      setCancelRun(null);
    }
  };

  const undo = () => {
    const previous = history[history.length - 1];
    if (!previous) return;
    setPlacements(previous);
    setHistory(history.slice(0, -1));
    setSelectedIndex(null);
  };

  const lockedCount = placements.filter((placement) => placement.locked).length;
  const problemIndexes = new Set(
    issues.flatMap((issue) => issue.placementIndexes)
  );

  return (
    <section
      aria-label={`Chỉnh sơ đồ ${marker.marker_id}`}
      className="panel-mockup p-5 space-y-4"
      onKeyDown={(event) => {
        const step = ARROW_STEPS[event.key];
        if (!step || !selected || selectedIndex === null || running) return;
        event.preventDefault();
        const size = event.shiftKey ? LARGE_STEP_MM : 1;
        change(
          patchPiece(selectedIndex, {
            locked: true,
            vertices: moveBy(selected.vertices, step[0] * size, step[1] * size),
          })
        );
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-xl font-medium">
            Chỉnh sơ đồ {marker.marker_id}
          </h3>
          <p className="mt-1 text-sm text-[var(--text-secondary)]">
            Kéo chi tiết đến chỗ mới, chi tiết đó sẽ tự khóa. Sau đó bấm Giác
            lại phần còn lại. Phím mũi tên dịch 1 mm, giữ Shift dịch 10 mm.
          </p>
        </div>
        <div className="flex gap-6 text-sm tabular-nums">
          <span>Dài {formatNumber(figures.lengthMm / 1000, 2)} m</span>
          <span>Hiệu suất {formatNumber(figures.efficiency, 2)}%</span>
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={!selected || running}
          onClick={() =>
            selectedIndex !== null &&
            change(patchPiece(selectedIndex, { locked: !selected?.locked }))
          }
          className="pill pill-soft"
        >
          {selected?.locked ? "Mở khóa" : "Khóa vị trí"}
        </button>
        <button
          type="button"
          disabled={!selected || running || angleLimit != null}
          onClick={rotateSelected}
          className="pill pill-soft"
        >
          {angleLimit != null ? `Cố định ${angleLimit}°` :
            settings.direction === "per-set" ? "Xoay cả bộ 180°" : "Xoay 180°"}
        </button>
        <button
          type="button"
          disabled={!selected || running}
          onClick={removeSelected}
          className="pill pill-soft"
        >
          Bỏ khỏi sơ đồ
        </button>
        {missing.length > 0 && (
          <button
            type="button"
            disabled={running}
            onClick={addMissing}
            className="pill pill-soft"
          >
            Thêm lại {missing.length} chi tiết thiếu
          </button>
        )}
        <button
          type="button"
          disabled={history.length === 0 || running}
          onClick={undo}
          className="pill pill-soft"
        >
          Hoàn tác
        </button>
        <button
          type="button"
          onClick={() => (running ? cancelRun?.() : void relayout())}
          className="pill pill-primary"
        >
          {running
            ? `Đang giác lại (${RELAYOUT_SECONDS} giây), bấm để dừng`
            : `Giác lại phần còn lại${lockedCount > 0 ? ` (giữ ${lockedCount} chi tiết khóa)` : ""}`}
        </button>
      </div>

      <div
        tabIndex={0}
        className="overflow-hidden"
        onPointerMove={drag}
        onPointerUp={endDrag}
        onPointerLeave={endDrag}
      >
        <MarkerDrawing
          svgRef={svgRef}
          label={`Sơ đồ ${marker.marker_id} đang chỉnh`}
          placements={placements}
          width={data.W}
          lengthMm={drawnLength}
          selectedIndex={selectedIndex}
          problemIndexes={problemIndexes}
          onPiecePointerDown={startDrag}
        />
      </div>

      {(error !== null || issues.length > 0) && (
        <div
          role="alert"
          className="rounded-xs bg-[var(--bg-elevated)] p-3 text-sm"
        >
          {error !== null && <p>{error}</p>}
          {issues.slice(0, VISIBLE_ISSUE_COUNT).map((issue) => (
            <p key={issue.message}>{issue.message}</p>
          ))}
          {issues.length > VISIBLE_ISSUE_COUNT && (
            <p>và {issues.length - VISIBLE_ISSUE_COUNT} lỗi khác</p>
          )}
        </div>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={issues.length > 0 || missing.length > 0 || history.length === 0 || running}
          onClick={() => onSave(edited)}
          className="pill pill-primary"
        >
          Lưu sơ đồ
        </button>
        <button type="button" onClick={onClose} className="pill pill-soft">
          Bỏ thay đổi
        </button>
        {issues.length > 0 && (
          <span className="text-sm text-[var(--text-secondary)]">
            Sửa hết lỗi trên sơ đồ rồi mới lưu được.
          </span>
        )}
      </div>
    </section>
  );
}
