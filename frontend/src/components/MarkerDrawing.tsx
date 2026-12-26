import { memo, PointerEvent, RefObject, useId, useMemo, useState } from "react";
import { formatNumber } from "../data/cutPlan";
import { colorOfSize, pieceLabel } from "../data/cutReport";
import { MarkerPlacement } from "../types/cutting";

interface MarkerDrawingProps {
  placements: MarkerPlacement[];
  width: number;
  lengthMm: number;
  scaleLengthMm?: number;
  label: string;
  svgRef?: RefObject<SVGSVGElement | null>;
  selectedIndex?: number | null;
  problemIndexes?: Set<number>;
  showRuler?: boolean;
  onPiecePointerDown?: (
    index: number,
    event: PointerEvent<SVGGElement>
  ) => void;
}

const MIN_LENGTH_TO_WIDTH_RATIO = 4;
const PROBLEM_COLOR = "#dc2626";

export const MarkerDrawing = memo(function MarkerDrawing({
  placements,
  width,
  lengthMm,
  scaleLengthMm,
  label,
  svgRef,
  selectedIndex = null,
  problemIndexes,
  showRuler = false,
  onPiecePointerDown,
}: MarkerDrawingProps) {
  const gridId = `marker-grid-${useId().replace(/:/g, "")}`;
  const [cursorRatio, setCursorRatio] = useState<number | null>(null);
  const safeLengthMm = Math.max(1, lengthMm);
  const canvasLengthMm = Math.max(
    safeLengthMm,
    scaleLengthMm ?? width * MIN_LENGTH_TO_WIDTH_RATIO
  );
  const pieceStrokeWidth = Math.max(4, canvasLengthMm / 1000);
  const selectedStrokeWidth = Math.max(10, canvasLengthMm / 450);
  const cutLineStrokeWidth = Math.max(4, canvasLengthMm / 900);

  const shapes = useMemo(
    () =>
      placements.map((placement) => {
        return {
          setId: placement.set_id,
          locked: Boolean(placement.locked),
          color: colorOfSize(placement.size),
          label: pieceLabel(placement),
          points: placement.vertices
            .map(([x, y]) => `${x},${width - y}`)
            .join(" "),
        };
      }),
    [placements, width]
  );

  const meterTicks = useMemo(() => {
    const tickStepMeters = canvasLengthMm > 12000 ? 2 : 1;
    const ticks: number[] = [];
    for (let m = tickStepMeters; m * 1000 < canvasLengthMm; m += tickStepMeters) {
      if ((m * 1000) / canvasLengthMm < 0.88) {
        ticks.push(m);
      }
    }
    return ticks;
  }, [canvasLengthMm]);

  const svg = (
    <svg
      ref={svgRef}
      role="img"
      aria-label={label}
      viewBox={`0 0 ${canvasLengthMm} ${width}`}
      className={`block w-full h-auto select-none ${onPiecePointerDown ? "touch-none" : ""}`}
      style={{ backgroundColor: "var(--svg-bg)" }}
    >
      <defs>
        <pattern
          id={gridId}
          width="500"
          height="500"
          patternUnits="userSpaceOnUse"
        >
          <path
            d="M 500 0 L 0 0 0 500"
            fill="none"
            stroke="var(--border-hairline)"
            strokeOpacity={0.5}
            strokeWidth={Math.max(2, canvasLengthMm / 1200)}
          />
        </pattern>
      </defs>
      <rect width={safeLengthMm} height={width} fill="var(--svg-bg)" />
      {canvasLengthMm > safeLengthMm && (
        <rect
          x={safeLengthMm}
          y={0}
          width={canvasLengthMm - safeLengthMm}
          height={width}
          fill="var(--bg-elevated)"
        />
      )}
      <rect width={canvasLengthMm} height={width} fill={`url(#${gridId})`} />
      {canvasLengthMm > safeLengthMm && lengthMm > 0 && (
        <line
          x1={safeLengthMm}
          y1={0}
          x2={safeLengthMm}
          y2={width}
          stroke="var(--text-secondary)"
          strokeWidth={cutLineStrokeWidth}
          strokeDasharray={`${cutLineStrokeWidth * 3} ${cutLineStrokeWidth * 2}`}
        />
      )}
      {shapes.map((shape, index) => {
        const hasProblem = problemIndexes?.has(index) ?? false;
        const color = hasProblem ? PROBLEM_COLOR : shape.color;
        const isSelected = selectedIndex === index;
        return (
          <g
            key={index}
            onPointerDown={
              onPiecePointerDown &&
              ((event) => onPiecePointerDown(index, event))
            }
            className={onPiecePointerDown ? "cursor-move" : undefined}
          >
            <title>{`${shape.label.text}, bộ ${shape.setId}`}</title>
            <polygon
              points={shape.points}
              fill={color}
              fillOpacity={hasProblem || isSelected ? 0.6 : 0.3}
              stroke={isSelected ? "var(--text-primary)" : color}
              strokeWidth={isSelected ? selectedStrokeWidth : pieceStrokeWidth}
              strokeLinejoin="round"
              strokeDasharray={
                shape.locked && onPiecePointerDown
                  ? `${pieceStrokeWidth * 3} ${pieceStrokeWidth * 2}`
                  : undefined
              }
            />
            <text
              x={shape.label.x}
              y={width - shape.label.y}
              fontSize={shape.label.fontSize}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="var(--text-primary)"
              pointerEvents="none"
            >
              {shape.label.text}
            </text>
          </g>
        );
      })}
    </svg>
  );

  if (!showRuler) return svg;

  const updateCursor = (event: PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (rect.width <= 0) return;
    const ratio = (event.clientX - rect.left) / rect.width;
    setCursorRatio(Math.min(1, Math.max(0, ratio)));
  };

  const badgePercent =
    cursorRatio === null ? 0 : Math.min(94, Math.max(6, cursorRatio * 100));

  return (
    <div
      onPointerMove={updateCursor}
      onPointerLeave={() => setCursorRatio(null)}
      className="relative rounded-lg border border-[var(--border-hairline)] overflow-hidden"
    >
      <div
        aria-hidden="true"
        className="relative h-6 bg-[var(--bg-canvas)] border-b border-[var(--border-hairline)] text-[10px] tabular-nums text-[var(--text-secondary)] select-none"
      >
        <span className="absolute left-1.5 bottom-0.5">0m</span>
        {meterTicks.map((m) => (
          <span
            key={m}
            style={{ left: `${(m * 1000 * 100) / canvasLengthMm}%` }}
            className="absolute bottom-0 flex flex-col items-start -translate-x-px"
          >
            <span className="pl-1 leading-none pb-0.5">{m}m</span>
            <span className="w-px h-1.5 bg-[var(--border-strong)]" />
          </span>
        ))}
        <span className="absolute right-1.5 top-1 text-[10px] font-medium text-[var(--text-secondary)] bg-[var(--bg-canvas)]/90 px-1 rounded">
          Khổ {formatNumber(width)} mm
        </span>
        {cursorRatio !== null && (
          <span
            style={{ left: `${badgePercent}%` }}
            className="pointer-events-none absolute top-0.5 z-20 -translate-x-1/2 rounded bg-ppj-red px-1.5 py-0.5 text-[10px] font-semibold leading-none text-white shadow-xs"
          >
            {formatNumber((cursorRatio * canvasLengthMm) / 1000, 2)} m
          </span>
        )}
      </div>
      {cursorRatio !== null && (
        <span
          aria-hidden="true"
          style={{ left: `${cursorRatio * 100}%` }}
          className="pointer-events-none absolute inset-y-0 z-10 w-px bg-ppj-red/75"
        />
      )}
      {svg}
    </div>
  );
});
