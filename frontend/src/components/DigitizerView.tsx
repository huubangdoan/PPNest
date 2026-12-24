import { ChangeEvent, useState } from "react";
import { ScanLine, Sparkles, Upload } from "lucide-react";
import { PATTERN_IMAGE_SAMPLES } from "../data/mockData";
import { DigitizedPiece } from "../types/ppnest";

export function DigitizerView() {
  const sample = PATTERN_IMAGE_SAMPLES[0];
  const [uploadedPreview, setUploadedPreview] = useState<string | null>(null);
  const [extracted, setExtracted] = useState<boolean>(true);
  const [selectedPiece, setSelectedPiece] = useState<DigitizedPiece>(
    sample.pieces[0]
  );

  const handleUploadImage = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const url = URL.createObjectURL(file);
    setUploadedPreview(url);
    setExtracted(false);
  };

  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4">
      <div className="grid grid-cols-2 sm:flex sm:items-center sm:justify-end gap-2">
        <label className="inline-flex items-center justify-center gap-1.5 px-3 py-2 sm:py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] hover:bg-[var(--bg-elevated)] text-xs font-medium text-[var(--text-primary)] cursor-pointer">
          <Upload className="w-3.5 h-3.5" />
          Upload ảnh rập
          <input
            type="file"
            accept="image/*"
            onChange={handleUploadImage}
            className="hidden"
          />
        </label>
        <button
          type="button"
          onClick={() => setExtracted(true)}
          className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2 sm:py-1.5 rounded-md bg-[var(--btn-primary-bg)] hover:opacity-90 text-[var(--btn-primary-text)] text-xs font-semibold cursor-pointer"
        >
          <ScanLine className="w-3.5 h-3.5" />
          Tách mảnh rập
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-4 items-start">
        <section className="lg:col-span-5 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 flex items-center justify-between">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              1. Ảnh rập đầu vào
            </span>
            {uploadedPreview && (
              <button
                type="button"
                onClick={() => {
                  setUploadedPreview(null);
                  setExtracted(true);
                }}
                className="text-[11px] text-[var(--accent)] hover:underline cursor-pointer"
              >
                Dùng ảnh mẫu
              </button>
            )}
          </div>

          <div className="p-4 bg-[var(--bg-canvas)]">
            {uploadedPreview ? (
              <img
                src={uploadedPreview}
                alt="Ảnh rập tải lên"
                className="w-full h-72 object-contain bg-[#0d1424] border border-[var(--border-subtle)] rounded"
              />
            ) : (
              <svg
                viewBox={`0 0 ${sample.imageWidth} ${sample.imageHeight}`}
                style={{ backgroundColor: "var(--svg-bg)" }}
                className="w-full h-72 border border-[var(--border-subtle)] rounded"
              >
                {sample.pieces.map((piece) => {
                  const active = selectedPiece.id === piece.id;
                  return (
                    <g
                      key={piece.id}
                      onClick={() => setSelectedPiece(piece)}
                      className="cursor-pointer"
                    >
                      <rect
                        x={piece.bboxOnImage.x}
                        y={piece.bboxOnImage.y}
                        width={piece.bboxOnImage.w}
                        height={piece.bboxOnImage.h}
                        fill={active ? "rgba(56,189,248,0.18)" : "rgba(255,255,255,0.03)"}
                        stroke={extracted ? (active ? "#38bdf8" : "#9ca3af") : "#374151"}
                        strokeDasharray={extracted ? "5 3" : undefined}
                        strokeWidth={active ? 2 : 1}
                        rx={4}
                      />
                      <text
                        x={piece.bboxOnImage.x + 8}
                        y={piece.bboxOnImage.y + 20}
                        fontSize="13"
                        fontWeight="600"
                        fill="var(--text-primary)"
                      >
                        {piece.name}
                      </text>
                    </g>
                  );
                })}
              </svg>
            )}
            <p className="mt-2 text-[11px] text-[var(--text-secondary)]">
              {uploadedPreview
                ? "Ảnh người dùng tải lên (bấm 'Tách mảnh rập' để mô phỏng trích xuất vector)."
                : sample.description}
            </p>
          </div>
        </section>

        <section className="lg:col-span-3 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60">
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              2. Mảnh rập đã số hóa ({extracted ? sample.pieces.length : 0})
            </span>
          </div>

          <div className="p-3 space-y-2">
            {!extracted ? (
              <div className="py-10 text-center text-xs text-[var(--text-secondary)]">
                Bấm <strong>Tách mảnh rập</strong> để trích xuất các mảnh vector.
              </div>
            ) : (
              sample.pieces.map((piece) => {
                const active = selectedPiece.id === piece.id;
                return (
                  <button
                    key={piece.id}
                    type="button"
                    onClick={() => setSelectedPiece(piece)}
                    className={`w-full text-left p-3 rounded-md border transition-colors cursor-pointer ${
                      active
                        ? "bg-[var(--bg-elevated)] text-[var(--accent)] border-[var(--border-highlight)]"
                        : "bg-[var(--bg-canvas)] text-[var(--text-primary)] border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]"
                    }`}
                  >
                    <div className="flex items-center justify-between text-xs font-medium">
                      <span>{piece.name}</span>
                      <span className="font-mono text-[11px] opacity-75">
                        {piece.id}
                      </span>
                    </div>
                    <div className="mt-1.5 grid grid-cols-2 gap-1 text-[11px] text-[var(--text-secondary)]">
                      <span>Diện tích: {piece.areaCm2} cm²</span>
                      <span>Chu vi: {piece.perimeterCm} cm</span>
                      <span>
                        Dài × Rộng: {piece.widthCm}×{piece.heightCm}
                      </span>
                      <span>Số đỉnh: {piece.vertexCount}</span>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </section>

        <section className="lg:col-span-4 bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
          <div className="px-4 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 flex items-center gap-1.5">
            <Sparkles className="w-3.5 h-3.5 text-[var(--accent)]" />
            <span className="text-xs font-semibold text-[var(--text-primary)]">
              3. Mảnh có thông số tương tự
            </span>
          </div>

          <div className="p-3 space-y-2.5">
            {!extracted ? (
              <div className="py-10 text-center text-xs text-[var(--text-secondary)]">
                Chưa có mảnh nào được chọn.
              </div>
            ) : (
              selectedPiece.similarMatches.map((match) => (
                <div
                  key={match.id}
                  className="p-3 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] space-y-1.5"
                >
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">
                      {match.name}
                    </span>
                    <span className="px-2 py-0.5 rounded-full text-[11px] font-medium bg-emerald-500/15 text-[var(--success)] border border-emerald-500/30">
                      {match.similarityPercent}% giống
                    </span>
                  </div>
                  <div className="text-[11px] text-[var(--accent)] font-mono">
                    {match.code} • {match.category}
                  </div>
                  <div className="grid grid-cols-3 gap-1 pt-1 text-[11px] text-[var(--text-secondary)]">
                    <span>S: {match.areaCm2} cm²</span>
                    <span>P: {match.perimeterCm} cm</span>
                    <span>{match.boundingBoxCm} cm</span>
                  </div>
                </div>
              ))
            )}
          </div>
        </section>
      </div>
    </div>
  );
}
