import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw, ScanLine } from "lucide-react";

const FORMCUT_URL = "/formcut/";
const POLL_INTERVAL_MS = 2000;

type FormcutState = "checking" | "starting" | "ready" | "offline";

export function DigitizerView() {
  const frame = useRef<HTMLIFrameElement>(null);
  const syncTheme = useCallback(() => {
    const page = frame.current?.contentDocument?.documentElement;
    if (page) page.dataset.theme = document.documentElement.dataset.theme ?? "light";
  }, []);

  useEffect(() => {
    const observer = new MutationObserver(syncTheme);
    observer.observe(document.documentElement, { attributeFilter: ["data-theme"] });
    return () => observer.disconnect();
  }, [syncTheme]);

  const [formcutState, setFormcutState] = useState<FormcutState>("checking");
  const [errorDetail, setErrorDetail] = useState<string | null>(null);

  const checkFormcut = useCallback(async (retry = false) => {
    if (retry) {
      setFormcutState("checking");
      setErrorDetail(null);
    }
    try {
      const url = retry ? `${FORMCUT_URL}?retry=1` : FORMCUT_URL;
      const response = await fetch(url, { cache: "no-store" });
      const statusHeader = response.headers.get("X-Formcut");
      if (statusHeader === "ready") {
        setFormcutState("ready");
        setErrorDetail(null);
        return;
      }
      if (statusHeader === "starting") {
        setFormcutState("starting");
        setErrorDetail(null);
        return;
      }
      const payload = (await response.json().catch(() => null)) as {
        error?: string;
      } | null;
      setErrorDetail(payload?.error ?? null);
      setFormcutState("offline");
    } catch {
      setErrorDetail("Không kết nối được tới máy chủ nội bộ.");
      setFormcutState("offline");
    }
  }, []);

  useEffect(() => {
    void checkFormcut(false);
  }, [checkFormcut]);

  useEffect(() => {
    if (formcutState !== "starting") return;
    const timer = setInterval(() => {
      void checkFormcut(false);
    }, POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [formcutState, checkFormcut]);

  if (formcutState === "ready") {
    return (
      <iframe
        ref={frame}
        onLoad={syncTheme}
        src={FORMCUT_URL}
        title="Formcut: tách rập từ ảnh và gợi ý mảnh tương tự"
        allow="fullscreen; clipboard-write"
        className="block w-full h-full border-0"
      />
    );
  }

  const isBusy = formcutState === "checking" || formcutState === "starting";

  if (isBusy) {
    return (
      <div
        role="status"
        className="notion-container h-full p-4 sm:p-6 flex flex-col gap-4"
      >
        <div className="panel px-5 py-3.5 flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)] flex items-center justify-center shrink-0">
            <RefreshCw className="w-4 h-4 animate-spin" />
          </div>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-[var(--text-primary)]">
              Đang khởi động Formcut...
            </h2>
            <p className="text-xs text-[var(--text-secondary)]">
              Lần đầu có thể mất vài giây để nạp mô hình.
            </p>
          </div>
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,1fr)] gap-4 flex-1 min-h-[320px]">
          <div className="panel bg-cutting-grid p-5 flex flex-col gap-3">
            <div className="h-4 w-36 rounded bg-[var(--bg-elevated)] animate-pulse" />
            <div className="flex-1 min-h-[200px] rounded-xl bg-[var(--bg-elevated)]/80 border border-dashed border-[var(--border-strong)] animate-pulse flex items-center justify-center">
              <ScanLine className="w-10 h-10 text-[var(--text-secondary)]/50" />
            </div>
          </div>
          <div className="panel p-5 flex flex-col gap-3">
            <div className="h-4 w-44 rounded bg-[var(--bg-elevated)] animate-pulse" />
            {[0, 1, 2].map((index) => (
              <div
                key={index}
                className="flex-1 min-h-[72px] rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-canvas)] p-3.5 flex items-center gap-3 animate-pulse"
              >
                <div className="w-12 h-12 rounded-lg bg-[var(--bg-elevated)] shrink-0" />
                <div className="flex-1 space-y-2">
                  <div className="h-3.5 w-2/3 rounded bg-[var(--bg-elevated)]" />
                  <div className="h-3 w-1/3 rounded bg-[var(--bg-elevated)]" />
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div
      role="status"
      className="h-full flex items-center justify-center p-6"
    >
      <div className="panel max-w-md w-full p-8 text-center space-y-4">
        <div className="mx-auto w-12 h-12 rounded-xl bg-[var(--btn-ghost-bg)] text-[var(--btn-ghost-text)] flex items-center justify-center">
          <ScanLine className="w-6 h-6" />
        </div>
        <div className="space-y-1.5">
          <h2 className="text-lg font-semibold text-[var(--text-primary)]">
            Không thể khởi động Formcut
          </h2>
          <p className="text-sm text-[var(--text-body)]">
            Kiểm tra đã cài môi trường Python/PyTorch theo hướng dẫn ở backend/formcut/HUONG_DAN_WINDOWS.md rồi bấm thử lại.
          </p>
        </div>
        {errorDetail && (
          <pre className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] p-3 text-left text-xs text-[var(--text-secondary)] whitespace-pre-wrap break-words max-h-36 overflow-y-auto">
            {errorDetail}
          </pre>
        )}
        <button
          type="button"
          onClick={() => void checkFormcut(true)}
          className="pill pill-primary"
        >
          <RefreshCw className="w-4 h-4" />
          Thử lại
        </button>
      </div>
    </div>
  );
}
