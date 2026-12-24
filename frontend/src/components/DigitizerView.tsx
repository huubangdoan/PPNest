import { useCallback, useEffect, useState } from "react";

const FORMCUT_URL = "/formcut/";

type FormcutState = "checking" | "ready" | "offline";

export function DigitizerView() {
  const [formcutState, setFormcutState] = useState<FormcutState>("checking");

  const checkFormcut = useCallback(async () => {
    setFormcutState("checking");
    try {
      const response = await fetch(FORMCUT_URL, { cache: "no-store" });
      const isFormcut = response.headers.get("X-Formcut") === "ready";
      setFormcutState(isFormcut ? "ready" : "offline");
    } catch {
      setFormcutState("offline");
    }
  }, []);

  useEffect(() => {
    void checkFormcut();
  }, [checkFormcut]);

  if (formcutState === "ready") {
    return (
      <iframe
        src={FORMCUT_URL}
        title="Formcut: tách rập từ ảnh"
        allow="fullscreen; clipboard-write"
        className="block w-full h-full border-0"
      />
    );
  }

  return (
    <div
      role="status"
      className="h-full flex flex-col items-center justify-center gap-3 p-6 text-center"
    >
      {formcutState === "checking" ? (
        <p className="text-sm text-[var(--text-secondary)]">Đang mở Formcut...</p>
      ) : (
        <>
          <h1 className="text-lg font-semibold">Formcut chưa chạy</h1>
          <p className="max-w-sm text-sm text-[var(--text-secondary)]">
            Formcut chưa mở hoặc đang khởi động. Đợi một lát rồi bấm Thử lại.
          </p>
          <button
            type="button"
            onClick={() => void checkFormcut()}
            className="min-h-11 px-5 rounded-xl bg-[var(--btn-primary-bg)] text-[var(--btn-primary-text)] text-sm font-medium cursor-pointer hover:opacity-85"
          >
            Thử lại
          </button>
        </>
      )}
    </div>
  );
}
