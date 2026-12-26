import { memo, PointerEvent, RefObject, useId, useMemo, useState } from "react";
import { boundsOf } from "../data/cutGeometry";
import { formatNumber } from "../data/cutPlan";
import { colorOfSize } from "../data/cutReport";
import { MarkerPlacement } from "../types/cutting";

interface MarkerDrawingProps {
  placements: MarkerPlacement[];
  width: number;
  lengthMm: number;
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

const MAX_LABEL_SIZE = 34;
const MIN_LABEL_SIZE = 12;
const PROBLEM_COLOR = "#dc2626";

export const MarkerDrawing = memo(function MarkerDrawing({
  placements,
  width,
  lengthMm,
  label,
  svgRef,
  selectedIndex = null,
  problemIndexes,
  showRuler = false,
  onPiecePointerDown,
}: MarkerDrawingProps) {
  const gridId = `marker-grid-${useId().replace(/:/g, "")}`;
  const [cursorRatio, setCursorRatio] = useState<number | null>(null);
  const shapes = useMemo(
    () =>
      placements.map((placement) => {
        const { minX, minY, maxX, maxY } = boundsOf(placement.vertices);
        const arrow = placement.angle === 180 ? "←" : "→";
        const text = `${placement.locked ? "● " : ""}${placement.piece_id} ${placement.size} ${arrow}`;
        return {
          setId: placement.set_id,
          color: colorOfSize(placement.size),
          text,
          points: placement.vertices
            .map(([x, y]) => `${x},${width - y}`)
            .join(" "),
          cx: (minX + maxX) / 2,
          cy: width - (minY + maxY) / 2,
          fontSize: Math.min(
            MAX_LABEL_SIZE,
            Math.max(MIN_LABEL_SIZE, (maxX - minX) / text.length)
          ),
        };
      }),
    [placements, width]
  );

  const totalMeters = Math.floor(lengthMm / 1000);
  const meterTicks = useMemo(
    () =>
      Array.from({ length: Math.max(0, totalMeters) }, (_, i) => i + 1).filter(
        (m) => m * 1000 < lengthMm
      ),
    [totalMeters, lengthMm]
  );

  const svg = (
    <svg
      ref={svgRef}
      role="img"
      aria-label={label}
      viewBox={`0 0 ${lengthMm} ${width}`}
      className={`block w-full h-auto select-none ${onPiecePointerDown ? "touch-none" : ""}`}
      style={{ backgroundColor: "var(--bg-elevated)" }}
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
            strokeWidth={Math.max(2, lengthMm / 1200)}
          />
        </pattern>
      </defs>
      <rect width={lengthMm} height={width} fill={`url(#${gridId})`} />
      {shapes.map((shape, index) => {
        const hasProblem = problemIndexes?.has(index) ?? false;
        const color = hasProblem ? PROBLEM_COLOR : shape.color;
        const highlighted = hasProblem || selectedIndex === index;
        return (
          <g
            key={index}
            onPointerDown={
              onPiecePointerDown &&
              ((event) => onPiecePointerDown(index, event))
            }
            className={onPiecePointerDown ? "cursor-move" : undefined}
          >
            <title>{`${shape.text}, bộ ${shape.setId}`}</title>
            <polygon
              points={shape.points}
              fill={color}
              fillOpacity={highlighted ? 0.6 : 0.3}
              stroke={selectedIndex === index ? "var(--text-primary)" : color}
              strokeWidth={selectedIndex === index ? 8 : 3}
            />
            <text
              x={shape.cx}
              y={shape.cy}
              fontSize={shape.fontSize}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="var(--text-primary)"
              pointerEvents="none"
            >
              {shape.text}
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
            style={{ left: `${(m * 1000 * 100) / lengthMm}%` }}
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
            {formatNumber((cursorRatio * lengthMm) / 1000, 2)} m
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
