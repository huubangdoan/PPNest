import { formatNumber, sumOf } from "../data/cutPlan";
import { SizeCounts } from "../types/cutting";

interface SizeQuantitiesProps {
  sizes: string[];
  saved: SizeCounts;
  fromFile: SizeCounts | null;
  draft: SizeCounts | null;
  hasResult: boolean;
  disabled: boolean;
  onChange: (draft: SizeCounts | null) => void;
  onSave: () => void;
}

function readCount(text: string): number {
  const value = Math.floor(Number(text));
  return Number.isFinite(value) ? Math.max(0, value) : 0;
}

export function sameCounts(
  sizes: string[],
  first: SizeCounts,
  second: SizeCounts
): boolean {
  return sizes.every((size) => (first[size] ?? 0) === (second[size] ?? 0));
}

export function SizeQuantities({
  sizes,
  saved,
  fromFile,
  draft,
  hasResult,
  disabled,
  onChange,
  onSave,
}: SizeQuantitiesProps) {
  const shown = draft ?? saved;
  const total = sumOf(sizes.map((size) => shown[size] ?? 0));
  const change = (next: SizeCounts) =>
    onChange(sameCounts(sizes, next, saved) ? null : next);
  const canRestore =
    fromFile !== null &&
    !sameCounts(sizes, saved, fromFile) &&
    !sameCounts(sizes, shown, fromFile);

  return (
    <fieldset disabled={disabled} className="space-y-3">
      <legend className="mb-2 flex w-full justify-between text-sm text-[var(--text-secondary)]">
        <span>Số lượng từng cỡ (lấy từ tệp JSON)</span>
        <span className="tabular-nums">Tổng {formatNumber(total)}</span>
      </legend>
      <div className="grid grid-cols-4 gap-1">
        {sizes.map((size) => (
          <label key={size} className="text-sm">
            <span className="mb-1 block text-[var(--text-secondary)]">
              {size}
            </span>
            <input
              type="number"
              min={0}
              step={1}
              value={String(shown[size] ?? 0)}
              onChange={(event) =>
                change({ ...shown, [size]: readCount(event.target.value) })
              }
              className="field !px-3 tabular-nums"
            />
          </label>
        ))}
      </div>
      {total === 0 && (
        <p role="alert" className="text-sm">
          Cần ít nhất một sản phẩm.
        </p>
      )}
      {draft !== null && hasResult && (
        <p className="text-sm">
          Lưu số mới thì kết quả cũ sẽ được bỏ, cần tính lại.
        </p>
      )}
      {(draft !== null || canRestore) && (
        <div className="flex flex-wrap gap-1">
          {draft !== null && (
            <>
              <button
                type="button"
                disabled={total === 0}
                onClick={onSave}
                className="pill pill-primary flex-1 whitespace-nowrap"
              >
                Lưu số lượng
              </button>
              <button
                type="button"
                onClick={() => onChange(null)}
                className="pill pill-soft flex-1 whitespace-nowrap"
              >
                Hoàn tác
              </button>
            </>
          )}
          {fromFile !== null && canRestore && (
            <button
              type="button"
              onClick={() => change(fromFile)}
              className="pill pill-soft flex-1 whitespace-nowrap"
            >
              Lấy lại số từ tệp
            </button>
          )}
        </div>
      )}
    </fieldset>
  );
}
