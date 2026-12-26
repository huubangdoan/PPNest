import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { SizeCounts } from "../types/cutting";

export interface EditableOrder {
  id: string;
  kind: "cut" | "files";
  title: string;
  customer: string;
  order: SizeCounts | null;
}

interface DialogFrameProps {
  label: string;
  onClose: () => void;
  children: ReactNode;
}

interface EditOrderDialogProps {
  target: EditableOrder;
  onSave: (edited: EditableOrder) => Promise<void>;
  onClose: () => void;
}

interface DeleteOrderDialogProps {
  target: EditableOrder;
  fileCount: number;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

interface DeleteOrdersDialogProps {
  label: string;
  count: number;
  onConfirm: () => Promise<void>;
  onClose: () => void;
}

function DialogFrame({ label, onClose, children }: DialogFrameProps) {
  const dialogRef = useRef<HTMLDialogElement | null>(null);

  useEffect(() => {
    dialogRef.current?.showModal();
  }, []);

  return (
    <dialog
      ref={dialogRef}
      aria-label={label}
      onClose={onClose}
      className="panel-mockup m-auto w-[min(28rem,calc(100vw-2rem))] p-6 text-[var(--text-primary)] backdrop:bg-black/45"
    >
      {children}
    </dialog>
  );
}

function useSubmit(action: () => Promise<void>) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
      setBusy(false);
    }
  };
  return { busy, error, submit };
}

export function EditOrderDialog({
  target,
  onSave,
  onClose,
}: EditOrderDialogProps) {
  const [draft, setDraft] = useState(target);
  const { busy, error, submit } = useSubmit(() => onSave(draft));
  const quantitiesChanged =
    target.order !== null &&
    Object.entries(target.order).some(
      ([size, count]) => draft.order?.[size] !== count
    );
  const hasNoProducts =
    draft.order !== null &&
    Object.values(draft.order).every((count) => count === 0);

  return (
    <DialogFrame label="Sửa đơn hàng" onClose={onClose}>
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <h2 className="text-xl font-semibold tracking-tight">Sửa đơn hàng</h2>
        <label className="block text-sm">
          <span className="mb-1.5 block text-[var(--text-secondary)]">
            Tên đơn
          </span>
          <input
            required
            value={draft.title}
            onChange={(event) =>
              setDraft({ ...draft, title: event.target.value })
            }
            className="field"
          />
        </label>
        <label className="block text-sm">
          <span className="mb-1.5 block text-[var(--text-secondary)]">
            Khách hàng
          </span>
          <input
            value={draft.customer}
            onChange={(event) =>
              setDraft({ ...draft, customer: event.target.value })
            }
            className="field"
          />
        </label>
        {draft.order && (
          <fieldset>
            <legend className="mb-1.5 text-sm text-[var(--text-secondary)]">
              Số lượng từng cỡ
            </legend>
            <div className="grid grid-cols-4 gap-2">
              {Object.entries(draft.order).map(([size, count]) => (
                <label key={size} className="text-xs font-medium text-[var(--text-secondary)]">
                  <span className="block mb-1">{size}</span>
                  <input
                    type="number"
                    min={0}
                    step={1}
                    required
                    value={count}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        order: {
                          ...draft.order,
                          [size]: Math.max(
                            0,
                            Math.floor(Number(event.target.value))
                          ),
                        },
                      })
                    }
                    className="field !px-2.5 tabular-nums"
                  />
                </label>
              ))}
            </div>
          </fieldset>
        )}
        {quantitiesChanged && (
          <p className="rounded-lg bg-[var(--bg-elevated)] px-3 py-2 text-sm text-[var(--text-primary)]">
            Đổi số lượng thì kế hoạch cắt cũ không còn đúng và sẽ được bỏ, cần
            tính lại.
          </p>
        )}
        {error !== null && (
          <p role="alert" className="text-sm text-ppj-red">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="pill pill-secondary">
            Hủy
          </button>
          <button
            type="submit"
            disabled={busy || hasNoProducts}
            className="pill pill-primary"
          >
            Lưu thay đổi
          </button>
        </div>
      </form>
    </DialogFrame>
  );
}

export function DeleteOrderDialog({
  target,
  fileCount,
  onConfirm,
  onClose,
}: DeleteOrderDialogProps) {
  const { busy, error, submit } = useSubmit(onConfirm);
  return (
    <DialogFrame label="Xóa đơn hàng" onClose={onClose}>
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <h2 className="break-words text-xl font-semibold tracking-tight">
          Xóa đơn {target.title}?
        </h2>
        <p className="text-sm text-[var(--text-body)]">
          {target.kind === "cut"
            ? "Đơn, bộ rập và kế hoạch cắt sẽ được chuyển vào thùng rác."
            : `${fileCount} tệp trong đơn và kết quả đã xếp sẽ được chuyển vào thùng rác.`}
        </p>
        {error !== null && (
          <p role="alert" className="text-sm text-ppj-red">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="pill pill-secondary">
            Giữ lại
          </button>
          <button
            type="submit"
            disabled={busy}
            className="pill bg-ppj-red text-white hover:opacity-90"
          >
            Xóa đơn
          </button>
        </div>
      </form>
    </DialogFrame>
  );
}

export function DeleteOrdersDialog({
  label,
  count,
  onConfirm,
  onClose,
}: DeleteOrdersDialogProps) {
  const { busy, error, submit } = useSubmit(onConfirm);
  return (
    <DialogFrame label="Xóa nhiều đơn hàng" onClose={onClose}>
      <form onSubmit={(event) => void submit(event)} className="space-y-4">
        <h2 className="break-words text-xl font-semibold tracking-tight">
          Xóa {label}?
        </h2>
        <p className="text-sm text-[var(--text-body)]">
          {count} đơn, bộ rập và kế hoạch cắt sẽ được chuyển vào thùng rác.
        </p>
        {error !== null && (
          <p role="alert" className="text-sm text-ppj-red">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 pt-2">
          <button type="button" onClick={onClose} className="pill pill-secondary">
            Giữ lại
          </button>
          <button
            type="submit"
            disabled={busy}
            className="pill bg-ppj-red text-white hover:opacity-90"
          >
            Xóa
          </button>
        </div>
      </form>
    </DialogFrame>
  );
}
