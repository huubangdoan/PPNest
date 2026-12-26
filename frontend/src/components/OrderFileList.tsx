import { describeFile, formatPercent } from "../data/orderInsights";
import { OrderFile } from "../types/ppnest";

interface OrderFileListProps {
  files: OrderFile[];
  selectedFileName?: string | null;
  onSelectFile: (fileName: string) => void;
}

export function OrderFileList({
  files,
  selectedFileName = null,
  onSelectFile,
}: OrderFileListProps) {
  return (
    <ul className="space-y-1">
      {files.map((file) => {
        const percent = file.output?.utilizationPercent ?? null;
        const selected = file.name === selectedFileName;
        return (
          <li key={file.name}>
            <button
              type="button"
              aria-pressed={selected}
              onClick={() => onSelectFile(file.name)}
              className={`w-full min-h-11 grid grid-cols-[minmax(0,1fr)_auto] sm:grid-cols-[minmax(0,1fr)_9rem_9rem_5rem] items-center gap-x-4 rounded-lg px-3 py-2 text-left text-sm cursor-pointer transition-colors duration-150 ${
                selected
                  ? "bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)] font-medium"
                  : "hover:bg-[var(--bg-canvas)] text-[var(--text-primary)]"
              }`}
            >
              <span className="min-w-0 break-words text-sm">{file.name}</span>
              <span className="hidden sm:block text-xs text-[var(--text-secondary)]">
                {describeFile(file)}
              </span>
              <span
                aria-hidden="true"
                className="hidden sm:block h-1.5 rounded-full bg-[var(--track)] overflow-hidden"
              >
                <span
                  style={{ width: `${percent ?? 0}%` }}
                  className="block h-full rounded-full bg-[var(--btn-primary-bg)]"
                />
              </span>
              <span className="text-right text-sm font-medium tabular-nums">
                {percent === null ? (
                  <span className="text-xs font-normal text-[var(--text-secondary)]">
                    Chưa xếp
                  </span>
                ) : (
                  formatPercent(percent)
                )}
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}
