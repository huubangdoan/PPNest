import { CutPiece } from "./api";

function PieceShape({ piece, sizeMm }: { piece: CutPiece; sizeMm: number }) {
  const width = Math.max(...piece.cutting.map(([x]) => x));
  const height = Math.max(...piece.cutting.map(([, y]) => y));
  const viewBox = [(width - sizeMm) / 2, (height - sizeMm) / 2, sizeMm, sizeMm];
  return (
    <svg viewBox={viewBox.join(" ")} className="w-full h-36" aria-hidden>
      <polygon
        points={piece.cutting.map((point) => point.join(",")).join(" ")}
        fill="var(--accent)"
        fillOpacity={0.14}
        stroke="var(--accent)"
        strokeWidth={1.5}
        vectorEffect="non-scaling-stroke"
      />
      <polygon
        points={piece.sewing.map((point) => point.join(",")).join(" ")}
        fill="none"
        stroke="var(--text-secondary)"
        strokeWidth={1}
        strokeDasharray="4 3"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

export function PieceGrid({ pieces }: { pieces: CutPiece[] }) {
  const sizeMm =
    1.06 * Math.max(...pieces.flatMap((piece) => piece.cutting.flat()));
  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 p-3">
      {pieces.map((piece) => (
        <figure
          key={piece.id}
          className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-2 text-center"
        >
          <PieceShape piece={piece} sizeMm={sizeMm} />
          <figcaption className="mt-1 text-xs font-medium text-[var(--text-primary)]">
            {piece.name}
            <span className="block font-normal text-[11px] text-[var(--text-secondary)]">
              {(piece.widthMm / 10).toFixed(1)} × {(piece.heightMm / 10).toFixed(1)} cm
            </span>
          </figcaption>
        </figure>
      ))}
    </div>
  );
}
