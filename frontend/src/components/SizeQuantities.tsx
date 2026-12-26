import { useRef } from "react";
import { Download, Upload } from "lucide-react";
import { formatNumber, sumOf } from "../data/cutPlan";
import { SizeCounts } from "../types/cutting";

interface SizeQuantitiesProps {
  sizes: string[];
  counts: SizeCounts;
  saved: SizeCounts;
  fromFile: SizeCounts | null;
  hasResult: boolean;
  disabled: boolean;
  importingExcel: boolean;
  onChange: (counts: SizeCounts) => void;
  onSave: () => void;
  onImportExcel: (file: File) => void;
  onDownloadTemplate: () => void;
}

const ACTION_CLASS = "pill pill-secondary !min-h-8 !py-1 !px-3 !text-xs";

function readCount(text: string): number {
  const value = Math.floor(Number(text));
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function sameCounts(first: SizeCounts, second: SizeCounts): boolean {
  return Object.keys({ ...first, ...second }).every(
    (size) => (first[size] ?? 0) === (second[size] ?? 0)
  );
}

export function SizeQuantities({
  sizes,
  counts,
  saved,
  fromFile,
  hasResult,
  disabled,
  importingExcel,
  onChange,
  onSave,
  onImportExcel,
  onDownloadTemplate,
}: SizeQuantitiesProps) {
  const excelInputRef = useRef<HTMLInputElement | null>(null);
  const total = sumOf(sizes.map((size) => counts[size] ?? 0));
  const changed = !sameCounts(counts, saved);
  const canRestore = fromFile !== null && !sameCounts(counts, fromFile);

  return (
    <fieldset
      disabled={disabled}
      aria-label="Số lượng cần cắt"
      className="setup-row"
    >
      <h2 className="setup-title">
        Số lượng <small>Tổng {formatNumber(total)} sản phẩm</small>
      </h2>
      <div className="space-y-2.5">
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
        {sizes.map((size) => (
          <label key={size} className="block text-sm min-w-0">
            <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              Cỡ {size}
            </span>
            <input
              type="number"
              min={0}
              step={1}
              value={String(counts[size] ?? 0)}
              onChange={(event) =>
                onChange({ ...counts, [size]: readCount(event.target.value) })
              }
              className="field !min-h-9 tabular-nums disabled:opacity-40"
            />
          </label>
        ))}
      </div>
      {total === 0 && (
        <p role="alert" className="text-sm text-ppj-red">
          Cần ít nhất một sản phẩm.
        </p>
      )}
      {changed && hasResult && (
        <p className="text-xs text-[var(--text-body)]">
          Đổi số lượng sẽ bỏ kế hoạch cắt cũ khi lưu hoặc tính lại.
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={importingExcel}
          onClick={() => excelInputRef.current?.click()}
          className={ACTION_CLASS}
        >
          <Upload size={14} />
          {importingExcel ? "Đang đọc Excel..." : "Nhập từ Excel"}
        </button>
        <button type="button" onClick={onDownloadTemplate} className="text-action">
          <Download size={14} /> Tải mẫu
        </button>
        <input
          ref={excelInputRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          aria-label="Nhập số lượng từ tệp Excel"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) onImportExcel(file);
          }}
        />
        <span className="ml-auto flex flex-wrap items-center gap-2">
          {fromFile !== null && canRestore && (
            <button
              type="button"
              onClick={() => onChange({ ...fromFile })}
              className="text-action"
            >
              Lấy lại số từ tệp JSON
            </button>
          )}
          {changed && (
            <>
              <button
                type="button"
                onClick={() => onChange({ ...saved })}
                className="text-action"
              >
                Hoàn tác
              </button>
              <button
                type="button"
                disabled={total === 0}
                onClick={onSave}
                className={ACTION_CLASS}
              >
                Lưu số lượng
              </button>
            </>
          )}
        </span>
      </div>
      </div>
    </fieldset>
  );
}
