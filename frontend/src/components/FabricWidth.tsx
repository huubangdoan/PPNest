import { formatNumber } from "../data/cutPlan";

interface FabricWidthProps {
  width: number;
  saved: number;
  fromFile: number | null;
  error: string | null;
  hasResult: boolean;
  disabled: boolean;
  onChange: (width: number) => void;
  onSave: () => void;
}

export function FabricWidth({
  width,
  saved,
  fromFile,
  error,
  hasResult,
  disabled,
  onChange,
  onSave,
}: FabricWidthProps) {
  const changed = width !== saved;

  return (
    <fieldset disabled={disabled} aria-label="Khổ vải" className="setup-row">
      <h2 className="setup-title">
        Khổ vải <small>Chiều rộng cây vải</small>
      </h2>
      <div className="space-y-2.5">
        <div className="settings-grid">
          <label className="block text-sm min-w-0">
            <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
              Khổ vải (mm)
            </span>
            <input
              type="number"
              min={1}
              step="any"
              value={width > 0 ? String(width) : ""}
              aria-invalid={error !== null || undefined}
              onChange={(event) => onChange(Number(event.target.value))}
              className="field !min-h-9 tabular-nums disabled:opacity-40"
            />
          </label>
        </div>
        {error !== null && (
          <p role="alert" className="text-sm text-ppj-red">
            {error}
          </p>
        )}
        {changed && hasResult && (
          <p className="text-xs text-[var(--text-body)]">
            Đổi khổ vải sẽ bỏ kế hoạch cắt cũ khi lưu hoặc tính lại.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-2">
          {fromFile !== null && width !== fromFile && (
            <button
              type="button"
              onClick={() => onChange(fromFile)}
              className="text-action"
            >
              Lấy lại {formatNumber(fromFile)} mm từ tệp JSON
            </button>
          )}
          {changed && (
            <>
              <button
                type="button"
                onClick={() => onChange(saved)}
                className="text-action"
              >
                Hoàn tác
              </button>
              <button
                type="button"
                disabled={error !== null}
                onClick={onSave}
                className="pill pill-secondary !min-h-8 !py-1 !px-3 !text-xs"
              >
                Lưu khổ vải
              </button>
            </>
          )}
        </div>
      </div>
    </fieldset>
  );
}
