import { PointerEvent, RefObject } from "react";
import { boundsOf } from "../data/cutGeometry";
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
  onPiecePointerDown?: (
    index: number,
    event: PointerEvent<SVGGElement>
  ) => void;
}

const MAX_LABEL_SIZE = 34;
const MIN_LABEL_SIZE = 12;
const PROBLEM_COLOR = "#dc2626";

export function MarkerDrawing({
  placements,
  width,
  lengthMm,
  label,
  svgRef,
  selectedIndex = null,
  problemIndexes,
  onPiecePointerDown,
}: MarkerDrawingProps) {
  return (
    <svg
      ref={svgRef}
      role="img"
      aria-label={label}
      viewBox={`0 0 ${lengthMm} ${width}`}
      className="block w-full h-auto touch-none select-none"
      style={{ backgroundColor: "var(--bg-elevated)" }}
    >
      {placements.map((placement, index) => {
        const { minX, minY, maxX, maxY } = boundsOf(placement.vertices);
        const hasProblem = problemIndexes?.has(index) ?? false;
        const color = hasProblem ? PROBLEM_COLOR : colorOfSize(placement.size);
        const arrow = placement.angle === 180 ? "←" : "→";
        const text = `${placement.locked ? "● " : ""}${placement.piece_id} ${placement.size} ${arrow}`;
        const fontSize = Math.min(
          MAX_LABEL_SIZE,
          Math.max(MIN_LABEL_SIZE, (maxX - minX) / text.length)
        );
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
            <title>{`${text}, bộ ${placement.set_id}`}</title>
            <polygon
              points={placement.vertices
                .map(([x, y]) => `${x},${width - y}`)
                .join(" ")}
              fill={color}
              fillOpacity={highlighted ? 0.6 : 0.3}
              stroke={selectedIndex === index ? "var(--text-primary)" : color}
              strokeWidth={selectedIndex === index ? 8 : 3}
            />
            <text
              x={(minX + maxX) / 2}
              y={width - (minY + maxY) / 2}
              fontSize={fontSize}
              textAnchor="middle"
              dominantBaseline="middle"
              fill="var(--text-primary)"
              pointerEvents="none"
            >
              {text}
            </text>
          </g>
        );
      })}
    </svg>
  );
}
