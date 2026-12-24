import {
  ChangeEvent,
  ReactNode,
  Suspense,
  lazy,
  useEffect,
  useRef,
  useState,
} from "react";
import { ImagePlus, Layers, ScanLine, X } from "lucide-react";
import {
  BodyProfiles,
  GarmentChoice,
  GarmentView,
  MannequinKey,
  PatternDraft,
  PhotoSet,
  ViewKey,
  createDraft,
  cutDraft,
  fitDraft,
  loadBodies,
} from "../formcut/api";
import { ChoicePanel, FIELD_CLASS } from "../formcut/ChoicePanel";
import {
  CATEGORY_LABELS,
  EASE_LABELS,
  MANNEQUIN_LABELS,
  MEASURE_LABELS,
  PROFILE_LABELS,
  VIEW_LABELS,
} from "../formcut/labels";
import { PieceGrid } from "../formcut/PieceGrid";
import { NestingInputJson } from "../types/ppnest";

const GarmentViewer = lazy(() => import("../formcut/GarmentViewer"));

const VIEW_KEYS = Object.keys(VIEW_LABELS) as ViewKey[];
const PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"];
const DEFAULT_ALLOWANCE_MM = 10;
const ANGLES = [
  { label: "Trước", degrees: 0 },
  { label: "Nghiêng", degrees: 40 },
  { label: "Sau", degrees: 180 },
];

interface DigitizerViewProps {
  onSendToNesting: (input: NestingInputJson) => Promise<void>;
}

function readPhoto(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("Không đọc được ảnh."));
    reader.readAsDataURL(file);
  });
}

function buildOrderCode(): string {
  const now = new Date();
  const pad = (value: number) => String(value).padStart(2, "0");
  const day = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}`;
  const time = `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `FORMCUT-${day}-${time}`;
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : "Có lỗi xảy ra. Hãy thử lại.";
}

function Card({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg overflow-hidden">
      <div className="px-3 py-2.5 border-b border-[var(--border-subtle)] bg-[var(--bg-elevated)]/60 flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-xs font-semibold text-[var(--text-primary)]">{title}</h2>
        {action}
      </div>
      {children}
    </section>
  );
}

export function DigitizerView({ onSendToNesting }: DigitizerViewProps) {
  const [photos, setPhotos] = useState<PhotoSet>({});
  const [result, setResult] = useState<PatternDraft | null>(null);
  const [view, setView] = useState<GarmentView | null>(null);
  const [viewIssue, setViewIssue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [bodies, setBodies] = useState<BodyProfiles | null>(null);
  const [mannequin, setMannequin] = useState<MannequinKey>("female");
  const [profileName, setProfileName] = useState("Regular");
  const [measures, setMeasures] = useState<string[]>([]);
  const [allowance, setAllowance] = useState(String(DEFAULT_ALLOWANCE_MM));
  const [angle, setAngle] = useState(0);
  const [showBody, setShowBody] = useState(true);
  const runRef = useRef(0);

  useEffect(() => {
    if (!bodies) return;
    setMeasures((bodies[mannequin][profileName] ?? bodies[mannequin].Regular).map(String));
  }, [bodies, mannequin, profileName]);

  const clearResult = () => {
    runRef.current += 1;
    setResult(null);
    setView(null);
    setViewIssue(null);
    setError(null);
    setBusy(null);
  };

  const changePhoto = async (key: ViewKey, event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!PHOTO_TYPES.includes(file.type)) {
      setError("Chọn ảnh JPEG, PNG hoặc WebP.");
      return;
    }
    try {
      const content = await readPhoto(file);
      clearResult();
      setPhotos((current) => ({ ...current, [key]: content }));
    } catch (failure) {
      setError(messageOf(failure));
    }
  };

  const removePhoto = (key: ViewKey) => {
    clearResult();
    setPhotos((current) => ({ ...current, [key]: undefined }));
  };

  const showFit = async (
    draft: PatternDraft["draft"],
    form: MannequinKey,
    profile: number[],
    run: number
  ) => {
    setBusy("Đang mặc thử lên người mẫu…");
    setViewIssue(null);
    try {
      const fitted = await fitDraft(draft, form, profile);
      if (run !== runRef.current) return;
      if (fitted.vertices) {
        setView(fitted as GarmentView);
      } else {
        setView(null);
        setViewIssue(fitted.issues.join(" "));
      }
    } catch (failure) {
      if (run !== runRef.current) return;
      setView(null);
      setViewIssue(messageOf(failure));
    }
  };

  const allowanceMm = Number(allowance);
  const allowanceValid =
    allowance !== "" && allowanceMm >= 0 && allowanceMm <= 40;

  const runDraft = async (choice?: GarmentChoice) => {
    const run = ++runRef.current;
    setError(null);
    setBusy("Đang tách mảnh rập…");
    try {
      const drafted = await createDraft(photos, allowanceMm, choice);
      if (run !== runRef.current) return;
      setResult(drafted);
      setView(null);
      const profiles = bodies ?? (await loadBodies());
      if (run !== runRef.current) return;
      setBodies(profiles);
      const profile =
        measures.length > 0 ? measures.map(Number) : profiles[mannequin].Regular;
      await showFit(drafted.draft, mannequin, profile, run);
    } catch (failure) {
      if (run === runRef.current) setError(messageOf(failure));
    } finally {
      if (run === runRef.current) setBusy(null);
    }
  };

  const refit = async () => {
    if (!result) return;
    const run = ++runRef.current;
    await showFit(result.draft, mannequin, measures.map(Number), run);
    if (run === runRef.current) setBusy(null);
  };

  const changeAllowance = async (value: string) => {
    setAllowance(value);
    const next = Number(value);
    if (!result || value === "" || !(next >= 0 && next <= 40)) return;
    try {
      const { pieces } = await cutDraft(result.draft, next);
      setResult((current) =>
        current?.draft === result.draft ? { ...current, pieces } : current
      );
    } catch (failure) {
      setError(messageOf(failure));
    }
  };

  const sendToNesting = async () => {
    if (!result) return;
    setBusy("Đang chuyển sang xếp vải…");
    setError(null);
    try {
      const { nesting } = await cutDraft(result.draft, allowanceMm);
      await onSendToNesting({
        orderCode: buildOrderCode(),
        L: 6000,
        W: 1500,
        pieces: nesting,
      });
    } catch (failure) {
      setError(messageOf(failure));
    } finally {
      setBusy(null);
    }
  };

  const recognition = result?.recognition;

  return (
    <div className="p-3 sm:p-6 max-w-7xl mx-auto space-y-4">
      {error && (
        <p
          role="alert"
          className="px-3 py-2 rounded-md border border-[var(--danger)] text-xs text-[var(--danger)]"
        >
          {error}
        </p>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-[300px_minmax(0,1fr)] gap-4 items-start">
        <div className="space-y-4">
          <Card title="1. Ảnh trang phục">
            <div className="p-3 space-y-3">
              <div className="grid grid-cols-2 gap-2">
                {VIEW_KEYS.map((key) => (
                  <div key={key} className="relative">
                    <label className="flex flex-col items-center justify-center h-32 rounded-md border border-dashed border-[var(--border-highlight)] bg-[var(--bg-canvas)] hover:bg-[var(--bg-elevated)] text-[11px] text-[var(--text-secondary)] cursor-pointer overflow-hidden focus-within:border-[var(--accent)]">
                      {photos[key] ? (
                        <img
                          src={photos[key]}
                          alt={VIEW_LABELS[key]}
                          className="w-full h-24 object-contain bg-white"
                        />
                      ) : (
                        <ImagePlus className="w-5 h-5 mb-1" />
                      )}
                      <span className="mt-1">
                        {VIEW_LABELS[key]}
                        {key === "front" ? " (bắt buộc)" : ""}
                      </span>
                      <input
                        type="file"
                        accept={PHOTO_TYPES.join(",")}
                        aria-label={VIEW_LABELS[key]}
                        onChange={(event) => void changePhoto(key, event)}
                        className="sr-only"
                      />
                    </label>
                    {photos[key] && (
                      <button
                        type="button"
                        onClick={() => removePhoto(key)}
                        aria-label={`Bỏ ảnh ${VIEW_LABELS[key].toLowerCase()}`}
                        className="absolute top-1 right-1 p-1 rounded bg-[var(--bg-surface)] border border-[var(--border-subtle)] text-[var(--text-primary)] cursor-pointer"
                      >
                        <X className="w-3 h-3" />
                      </button>
                    )}
                  </div>
                ))}
              </div>
              <p className="text-[11px] text-[var(--text-secondary)]">
                Chụp trọn một món đồ trên nền trơn. Rập chỉ lấy theo hình dáng, bỏ qua hình in.
              </p>
              <button
                type="button"
                disabled={!photos.front || Boolean(busy) || !allowanceValid}
                onClick={() => void runDraft()}
                className="w-full inline-flex items-center justify-center gap-1.5 px-4 py-2.5 rounded-md bg-[var(--btn-primary-bg)] hover:opacity-90 disabled:opacity-60 text-[var(--btn-primary-text)] text-xs font-semibold cursor-pointer"
              >
                <ScanLine className="w-3.5 h-3.5" />
                Tách mảnh rập
              </button>
            </div>
          </Card>

          {result && (
            <Card title="2. Chỉnh lại nếu chưa đúng">
              <ChoicePanel
                result={result}
                disabled={Boolean(busy) || !allowanceValid}
                onApply={(choice) => void runDraft(choice)}
              />
            </Card>
          )}
        </div>

        <div className="space-y-4 min-w-0">
          {busy && (
            <p
              role="status"
              className="bg-[var(--bg-surface)] border border-[var(--border-highlight)] rounded-lg px-4 py-3 text-xs font-medium text-[var(--accent)]"
            >
              {busy}
            </p>
          )}

          {!result ? (
            <section className="bg-[var(--bg-surface)] border border-[var(--border-subtle)] rounded-lg p-10 flex flex-col items-center text-center space-y-2.5">
              <div className="w-11 h-11 rounded-full bg-[var(--bg-elevated)] border border-[var(--border-highlight)] flex items-center justify-center text-[var(--accent)]">
                <ScanLine className="w-5 h-5" />
              </div>
              <h2 className="text-sm font-semibold text-[var(--text-primary)]">
                Chưa có rập
              </h2>
              <p className="text-xs text-[var(--text-secondary)] max-w-md">
                Thêm ảnh mặt trước rồi bấm <strong>Tách mảnh rập</strong>. Bạn sẽ thấy từng mảnh, hình mặc thử và có thể chuyển thẳng sang xếp vải.
              </p>
            </section>
          ) : (
            <>
              <Card
                title={`Mảnh rập · ${CATEGORY_LABELS[result.structure.category]} · ${result.pieces.length} mảnh`}
                action={
                  <div className="flex flex-wrap items-center gap-2">
                    <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)]">
                      Chừa đường may (mm)
                      <input
                        type="number"
                        min={0}
                        max={40}
                        value={allowance}
                        onChange={(event) => void changeAllowance(event.target.value)}
                        className="w-16 px-2 py-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)]"
                      />
                    </label>
                    <button
                      type="button"
                      disabled={Boolean(busy) || !allowanceValid || result.issues.length > 0}
                      onClick={() => void sendToNesting()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md bg-[var(--btn-primary-bg)] hover:opacity-90 disabled:opacity-60 text-[var(--btn-primary-text)] text-xs font-semibold cursor-pointer"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      Đưa sang xếp vải
                    </button>
                  </div>
                }
              >
                <PieceGrid pieces={result.pieces} />
                <p className="px-3 pb-3 text-[11px] text-[var(--text-secondary)]">
                  Nét liền là đường cắt, nét đứt là đường may.{" "}
                  {result.issues.length > 0
                    ? result.issues.join(" ")
                    : `${result.seams} đường may đều khớp.`}{" "}
                  {!allowanceValid && "Phần chừa đường may phải từ 0 đến 40 mm. "}
                  {result.outline &&
                    "Kích thước ước lượng từ ảnh, hãy nhập số đo thật trước khi cắt. "}
                  {recognition?.multiple && "Ảnh có thể có nhiều món đồ. "}
                  {recognition?.unclear && "Nền ảnh chưa rõ, hãy kiểm tra lại đường bao. "}
                </p>
              </Card>

              <Card
                title="Mặc thử 3D"
                action={
                  <div className="flex flex-wrap items-center gap-1.5">
                    {ANGLES.map((option) => (
                      <button
                        key={option.degrees}
                        type="button"
                        aria-pressed={angle === option.degrees}
                        onClick={() => setAngle(option.degrees)}
                        className={`px-2 py-1 rounded-md border text-[11px] cursor-pointer ${
                          angle === option.degrees
                            ? "border-[var(--border-highlight)] text-[var(--accent)] font-semibold"
                            : "border-[var(--border-subtle)] text-[var(--text-secondary)]"
                        }`}
                      >
                        {option.label}
                      </button>
                    ))}
                    <label className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={showBody}
                        onChange={(event) => setShowBody(event.target.checked)}
                      />
                      Người mẫu
                    </label>
                  </div>
                }
              >
                <div className="grid grid-cols-1 md:grid-cols-[minmax(0,1fr)_200px]">
                  <div className="relative h-[420px] bg-[var(--bg-canvas)]">
                    {view ? (
                      <Suspense
                        fallback={
                          <p className="p-4 text-xs text-[var(--text-secondary)]">
                            Đang mở khung 3D…
                          </p>
                        }
                      >
                        <GarmentViewer view={view} angle={angle} showBody={showBody} />
                      </Suspense>
                    ) : (
                      <p className="p-4 text-xs text-[var(--text-secondary)]">
                        {viewIssue ?? "Đang dựng hình mặc thử…"}
                      </p>
                    )}
                  </div>
                  <div className="p-3 space-y-2 border-t md:border-t-0 md:border-l border-[var(--border-subtle)]">
                    <label className="block text-xs text-[var(--text-secondary)]">
                      Người mẫu
                      <select
                        value={mannequin}
                        onChange={(event) => {
                          setMannequin(event.target.value as MannequinKey);
                          setProfileName("Regular");
                        }}
                        className={FIELD_CLASS}
                      >
                        {Object.entries(MANNEQUIN_LABELS).map(([key, label]) => (
                          <option key={key} value={key}>
                            {label}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className="block text-xs text-[var(--text-secondary)]">
                      Dáng người
                      <select
                        value={profileName}
                        onChange={(event) => setProfileName(event.target.value)}
                        className={FIELD_CLASS}
                      >
                        {Object.keys(bodies?.[mannequin] ?? { Regular: [] }).map((key) => (
                          <option key={key} value={key}>
                            {PROFILE_LABELS[key] ?? key}
                          </option>
                        ))}
                      </select>
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {measures.map((value, index) => (
                        <label
                          key={MEASURE_LABELS[index]}
                          className="block text-[11px] text-[var(--text-secondary)]"
                        >
                          {MEASURE_LABELS[index]} (cm)
                          <input
                            type="number"
                            value={value}
                            onChange={(event) =>
                              setMeasures((current) =>
                                current.map((item, position) =>
                                  position === index ? event.target.value : item
                                )
                              )
                            }
                            className={FIELD_CLASS}
                          />
                        </label>
                      ))}
                    </div>
                    <button
                      type="button"
                      disabled={Boolean(busy)}
                      onClick={() => void refit()}
                      className="w-full px-3 py-2 rounded-md border border-[var(--border-highlight)] text-xs font-semibold text-[var(--accent)] hover:bg-[var(--bg-elevated)] disabled:opacity-60 cursor-pointer"
                    >
                      Mặc thử lại
                    </button>
                    {view && (
                      <div className="text-[11px] text-[var(--text-secondary)] space-y-0.5">
                        {view.ease.map(
                          (room, index) =>
                            room !== null && (
                              <div
                                key={EASE_LABELS[index]}
                                className="flex justify-between"
                              >
                                <span>Độ rộng dư {EASE_LABELS[index].toLowerCase()}</span>
                                <span className="font-mono text-[var(--text-primary)]">
                                  {room > 0 ? "+" : ""}
                                  {room} cm
                                </span>
                              </div>
                            )
                        )}
                        <p className="pt-1">
                          {view.basic
                            ? "Hình mặc thử cơ bản để xem dáng, chưa xác nhận độ vừa."
                            : "Mô phỏng tham khảo."}{" "}
                          {view.notes.join(" ")}
                        </p>
                      </div>
                    )}
                  </div>
                </div>
              </Card>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
