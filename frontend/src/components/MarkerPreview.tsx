import { useRef, useState } from "react";
import { Maximize2, X, ZoomIn, ZoomOut } from "lucide-react";
import { formatNumber } from "../data/cutPlan";
import { Marker } from "../types/cutting";
import { MarkerDrawing } from "./MarkerDrawing";

const ZOOMS = [100, 150, 200, 300, 400];

interface MarkerPreviewProps {
  marker: Marker;
  lengthMm: number;
  width: number;
}

export function MarkerPreview({ marker, lengthMm, width }: MarkerPreviewProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [zoomIndex, setZoomIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const label = `Sơ đồ ${marker.marker_id}`;

  return (
    <>
      <button
        type="button"
        className="pill pill-secondary"
        onClick={() => {
          setOpen(true);
          dialogRef.current?.showModal();
        }}
      >
        <Maximize2 size={15} /> Phóng to
      </button>
      <dialog
        ref={dialogRef}
        className="marker-preview"
        aria-label={label}
        onClose={() => {
          setOpen(false);
          setZoomIndex(0);
        }}
      >
        <header>
          <div className="mr-auto">
            <h2 className="font-semibold">{label}</h2>
            <p className="text-xs text-[var(--text-secondary)]">
              {formatNumber(lengthMm, 2)} × {formatNumber(width)} mm ·{" "}
              {marker.placements.length} chi tiết
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              aria-label="Thu nhỏ"
              disabled={!zoomIndex}
              onClick={() => setZoomIndex(zoomIndex - 1)}
            >
              <ZoomOut size={18} />
            </button>
            <button
              type="button"
              title="Vừa chiều rộng"
              onClick={() => setZoomIndex(0)}
            >
              {ZOOMS[zoomIndex]}%
            </button>
            <button
              type="button"
              aria-label="Phóng lớn"
              disabled={zoomIndex === ZOOMS.length - 1}
              onClick={() => setZoomIndex(zoomIndex + 1)}
            >
              <ZoomIn size={18} />
            </button>
            <button
              type="button"
              aria-label="Đóng sơ đồ"
              onClick={() => dialogRef.current?.close()}
            >
              <X size={20} />
            </button>
          </div>
        </header>
        {open && (
          <div className="overflow-auto overscroll-contain">
            <div style={{ width: `${ZOOMS[zoomIndex]}%` }}>
              <MarkerDrawing
                label={label}
                placements={marker.placements}
                width={width}
                lengthMm={lengthMm}
                showRuler
              />
            </div>
          </div>
        )}
      </dialog>
    </>
  );
}
