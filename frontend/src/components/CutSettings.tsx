import { ReactNode, useEffect, useRef, useState } from "react";
import { Download, Plus, Upload, X } from "lucide-react";
import {
  computePerFileTimeSec,
  DIRECTION_OPTIONS,
  formatDurationVi,
  formatNumber,
  listSetSlots,
  orderedSizes,
  resolveRunUntilMs,
  sumOf,
} from "../data/cutPlan";
import {
  MAX_TABLE_SETS,
  SetSuggestion,
  suggestSets,
} from "../data/setSuggestion";
import {
  Direction,
  OrderData,
  PieceAngle,
  PlanSettings,
} from "../types/cutting";

interface CutSettingsProps {
  data: OrderData;
  settings: PlanSettings;
  disabled: boolean;
  orderCount: number;
  importingExcel?: boolean;
  onChange: (settings: PlanSettings) => void;
  onDownloadTemplate: () => void;
  onImportExcel: (file: File) => void;
}

interface ChoiceProps<T extends string | number> {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  disabled: boolean;
  onSelect: (value: T) => void;
}

type LayerMode = "plan" | "suggested" | "manual";

const LAYER_MODE_OPTIONS: readonly {
  value: LayerMode;
  label: string;
  hint: string;
}[] = [
  {
    value: "plan",
    label: "Cắt cả đơn",
    hint: "Phần mềm chia sơ đồ, số lớp và số bàn",
  },
  {
    value: "suggested",
    label: "Một sơ đồ, gợi ý số bộ",
    hint: "Chia bộ theo chiều dài bàn hoặc tổng số bộ",
  },
  {
    value: "manual",
    label: "Một sơ đồ, tự nhập",
    hint: "Bạn nhập số bộ cho từng cỡ",
  },
];

const TIME_PRESETS = [
  { seconds: 30, label: "30 giây" },
  { seconds: 60, label: "1 phút" },
  { seconds: 180, label: "3 phút" },
] as const;

const COMPACT_INPUT_CLASS =
  "field !min-h-9 tabular-nums disabled:opacity-40";

const MAX_DISPLAYED_SET_SLOTS = 24;

const PLAN_LIMITS = [
  { key: "maxLayers", label: "Số lớp tối đa mỗi bàn" },
  { key: "maxSets", label: "Số bộ tối đa mỗi sơ đồ" },
  { key: "maxLength", label: "Chiều dài bàn cắt (mm)" },
] as const;

const LIMITS_BY_MODE = {
  plan: PLAN_LIMITS,
  suggested: [{ key: "maxSets", label: "Tổng số bộ" }, PLAN_LIMITS[2]],
  manual: [PLAN_LIMITS[2]],
} as const;

function layerModeOf({ mode, ratio }: PlanSettings): LayerMode {
  if (mode === "plan") return "plan";
  return ratio === null ? "suggested" : "manual";
}

function describeSuggestion(
  suggestion: SetSuggestion | null,
  { maxSets, maxLength }: PlanSettings
): string {
  if (!suggestion)
    return "Nhập tổng số bộ hoặc chiều dài bàn cắt, phần mềm sẽ chia số bộ cho từng cỡ theo đơn hàng.";
  const { setCount, lengthMm } = suggestion;
  if (setCount === 0) return "Bàn cắt có thể quá ngắn cho một bộ.";
  const facts = `Tổng ${setCount} bộ, ước tính dài ${formatNumber(lengthMm / 1000, 1)} m.`;
  if (maxLength !== null) {
    return `${facts} Khi giác, phần mềm tự thêm bớt bộ để vừa bàn${maxSets === null ? "" : `, không quá ${maxSets} bộ`}.`;
  }
  if (maxSets !== null && maxSets > MAX_TABLE_SETS)
    return `${facts} Một sơ đồ nhận tối đa ${MAX_TABLE_SETS} bộ.`;
  return facts;
}

function Choice<T extends string | number>({
  label,
  value,
  options,
  disabled,
  onSelect,
}: ChoiceProps<T>) {
  return (
    <label className="block text-sm min-w-0">
      <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
        {label}
      </span>
      <select
        disabled={disabled}
        value={String(value)}
        onChange={(event) => {
          const matched = options.find(
            (option) => String(option.value) === event.target.value
          );
          if (matched) onSelect(matched.value);
        }}
        className={`${COMPACT_INPUT_CLASS} cursor-pointer`}
      >
        {options.map((option) => (
          <option key={option.value} value={String(option.value)}>
            {option.label}
          </option>
        ))}
      </select>
    </label>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm min-w-0">
      <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
        {label}
      </span>
      {children}
    </label>
  );
}

function readPositive(text: string): number | null {
  const value = Math.floor(Number(text));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function formatTimeInput(seconds: number, unit: "s" | "m"): string {
  const value = unit === "m" ? seconds / 60 : seconds;
  return Number.isInteger(value) ? String(value) : String(Number(value.toFixed(2)));
}

function pruneSetDirections(
  current: Record<string, PieceAngle> | undefined,
  maxAllowed: number
): Record<string, PieceAngle> {
  const next: Record<string, PieceAngle> = {};
  for (const [key, angle] of Object.entries(current ?? {})) {
    const id = Number(key);
    if (Number.isInteger(id) && id >= 1 && id <= maxAllowed) {
      next[key] = angle;
    }
  }
  return next;
}

export function CutSettings({
  data,
  settings,
  disabled,
  orderCount,
  importingExcel = false,
  onChange,
  onDownloadTemplate,
  onImportExcel,
}: CutSettingsProps) {
  const sizes = orderedSizes(data.order);
  const pieceIds = [
    ...new Set(
      data.pieces
        .filter((piece) => sizes.includes(piece.size))
        .map((piece) => piece.id)
    ),
  ];
  const [timeUnit, setTimeUnit] = useState<"s" | "m">(() =>
    settings.timeLimitSec >= 60 && settings.timeLimitSec % 60 === 0 ? "m" : "s"
  );
  const [timeDraft, setTimeDraft] = useState(() =>
    formatTimeInput(
      settings.timeLimitSec,
      settings.timeLimitSec >= 60 && settings.timeLimitSec % 60 === 0 ? "m" : "s"
    )
  );
  const [customTime, setCustomTime] = useState(false);
  const [extraSetSlots, setExtraSetSlots] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());
  const excelInputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    setTimeDraft((draft) => {
      const typed = Math.round(Number(draft) * (timeUnit === "m" ? 60 : 1));
      return typed === settings.timeLimitSec
        ? draft
        : formatTimeInput(settings.timeLimitSec, timeUnit);
    });
  }, [settings.timeLimitSec]);

  useEffect(() => {
    if (!settings.runUntil) return;
    setNowMs(Date.now());
    const timer = setInterval(() => setNowMs(Date.now()), 30000);
    return () => clearInterval(timer);
  }, [settings.runUntil]);

  const update = (patch: Partial<PlanSettings>) =>
    onChange({ ...settings, ...patch });

  const setRotation = (pieceId: string, text: string) => {
    const rotations = { ...settings.rotations };
    if (text === "") delete rotations[pieceId];
    else rotations[pieceId] = Number(text) as PieceAngle;
    update({ rotations });
  };

  const setDirectionForSet = (setId: number, text: string) => {
    const setDirections = { ...(settings.setDirections ?? {}) };
    const key = String(setId);
    if (text === "") delete setDirections[key];
    else setDirections[key] = Number(text) as PieceAngle;
    update({ setDirections });
  };

  const applyTimeChange = (text: string, unit: "s" | "m") => {
    setTimeDraft(text);
    const parsed = Number(text);
    if (Number.isFinite(parsed) && parsed > 0) {
      update({
        timeLimitSec: Math.max(
          1,
          Math.round(unit === "m" ? parsed * 60 : parsed)
        ),
      });
    }
  };

  const layerMode = layerModeOf(settings);
  const suggestion =
    layerMode === "suggested" &&
    (settings.maxLength !== null || settings.maxSets !== null)
      ? suggestSets(data, settings.maxLength, settings.maxSets)
      : null;

  const setSlots = listSetSlots(data, settings, extraSetSlots);
  const setDirections = settings.setDirections ?? {};
  const configuredSetCount = Object.keys(setDirections).length;
  const totalOrderSets = Math.max(1, sumOf(Object.values(data.order)));
  const canAddSetSlot =
    layerMode === "plan" &&
    settings.maxSets === null &&
    setSlots.length < Math.min(MAX_DISPLAYED_SET_SLOTS, totalOrderSets);

  const deadlineMs = resolveRunUntilMs(settings.runUntil, nowMs);
  const isTomorrow =
    deadlineMs !== null &&
    new Date(deadlineMs).getDate() !== new Date(nowMs).getDate();
  const remainingTotalSec =
    deadlineMs !== null ? Math.max(0, Math.floor((deadlineMs - nowMs) / 1000)) : 0;
  const effectiveOrderCount = Math.max(1, orderCount);
  const perFileSec =
    deadlineMs !== null
      ? computePerFileTimeSec(deadlineMs, effectiveOrderCount, nowMs)
      : 0;

  const applySetPreset = (preset: "alternate" | "0" | "180" | "auto") => {
    if (preset === "auto") {
      update({ setDirections: {} });
      return;
    }
    const next: Record<string, PieceAngle> = {};
    for (const slot of setSlots) {
      if (preset === "alternate") {
        next[String(slot.setId)] = slot.setId % 2 === 0 ? 180 : 0;
      } else {
        next[String(slot.setId)] = preset === "180" ? 180 : 0;
      }
    }
    update({ setDirections: next });
  };

  const selectLayerMode = (choice: LayerMode) => {
    setExtraSetSlots(0);
    if (choice === "plan") {
      update({ mode: "plan", ratio: null });
      return;
    }
    if (choice === "suggested") {
      update({ mode: "marker", ratio: null, maxLayers: null });
      return;
    }
    const ratio = suggestion?.setCount
      ? suggestion.counts
      : Object.fromEntries(sizes.map((size) => [size, 1]));
    update({
      mode: "marker",
      maxSets: null,
      maxLayers: null,
      ratio,
      setDirections: pruneSetDirections(
        settings.setDirections,
        sumOf(Object.values(ratio))
      ),
    });
  };

  const scheduleActive = Boolean(settings.runUntil);
  const showsCustomTime =
    customTime ||
    !TIME_PRESETS.some(({ seconds }) => seconds === settings.timeLimitSec);
  const extraCount =
    Number(scheduleActive) +
    configuredSetCount +
    Object.keys(settings.rotations).length;

  return (
    <div className="space-y-5">
      <section>
        <h2 className="setup-title">Bạn muốn làm gì?</h2>
        <div role="group" aria-label="Kiểu cắt" className="choice-cards">
          {LAYER_MODE_OPTIONS.map(({ value, label, hint }) => (
            <button
              key={value}
              type="button"
              disabled={disabled}
              aria-pressed={value === layerMode}
              onClick={() => value !== layerMode && selectLayerMode(value)}
              className="choice-card"
            >
              <strong>{label}</strong>
              <span>{hint}</span>
            </button>
          ))}
        </div>
      </section>

      <section className="space-y-3">
        <h2 className="setup-title">
          Giới hạn của xưởng <small>bỏ trống thì phần mềm tự đề xuất</small>
        </h2>
        <div className="settings-grid">
        {LIMITS_BY_MODE[layerMode].map(
          ({ key, label }) => (
              <Field key={key} label={label}>
                <input
                  type="number"
                  min={1}
                  step={1}
                  disabled={disabled}
                  value={settings[key] ?? ""}
                  placeholder="Tự đề xuất"
                  onChange={(event) => {
                    const nextValue =
                      event.target.value === "" ? null : Number(event.target.value);
                    if (key === "maxSets" && nextValue !== null && nextValue > 0) {
                      update({
                        maxSets: nextValue,
                        setDirections: pruneSetDirections(
                          settings.setDirections,
                          Math.floor(nextValue)
                        ),
                      });
                    } else {
                      update({ [key]: nextValue });
                    }
                  }}
                  className={COMPACT_INPUT_CLASS}
                />
              </Field>
            )
        )}
        </div>
      {layerMode === "suggested" && (
        <div aria-live="polite" className="space-y-2.5 pt-1">
          {suggestion !== null && (
            <dl className="flex flex-wrap gap-x-10 gap-y-3">
              {sizes.map((size) => (
                <div key={size}>
                  <dt className="text-xs font-medium text-[var(--text-secondary)]">
                    Cỡ {size}
                  </dt>
                  <dd className="text-lg font-semibold tabular-nums">
                    {suggestion.counts[size]} bộ
                  </dd>
                </div>
              ))}
            </dl>
          )}
          <p className="text-xs text-[var(--text-body)]">
            {describeSuggestion(suggestion, settings)}
          </p>
        </div>
      )}

      {layerMode === "manual" && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          {sizes.map((size) => (
            <Field key={size} label={`Số bộ cỡ ${size}`}>
              <input
                type="number"
                min={0}
                disabled={disabled}
                value={settings.ratio?.[size] ?? 0}
                onChange={(event) => {
                  const nextRatio = {
                    ...settings.ratio,
                    [size]: readPositive(event.target.value) ?? 0,
                  };
                  const nextTotal = sumOf(sizes.map((s) => nextRatio[s] ?? 0));
                  update({
                    ratio: nextRatio,
                    setDirections: pruneSetDirections(
                      settings.setDirections,
                      nextTotal
                    ),
                  });
                }}
                className={COMPACT_INPUT_CLASS}
              />
            </Field>
          ))}
        </div>
      )}

      </section>

      <section className="time-and-direction">
        <div>
          <h2 className="setup-title">Thời gian tính mỗi đơn</h2>
          <div className="flex flex-wrap gap-2">
            {TIME_PRESETS.map(({ seconds, label }) => (
              <button
                key={seconds}
                type="button"
                disabled={disabled || scheduleActive}
                aria-pressed={
                  !showsCustomTime && settings.timeLimitSec === seconds
                }
                onClick={() => {
                  setCustomTime(false);
                  update({ timeLimitSec: seconds });
                }}
                className="chip"
              >
                {label}
              </button>
            ))}
            {showsCustomTime ? (
              <span className="flex gap-1.5">
                <input
                  type="number"
                  min={timeUnit === "m" ? 0.1 : 1}
                  step={timeUnit === "m" ? "any" : 1}
                  required={!scheduleActive}
                  disabled={disabled || scheduleActive}
                  value={timeDraft}
                  aria-label="Thời gian tự nhập"
                  onChange={(event) =>
                    applyTimeChange(event.target.value, timeUnit)
                  }
                  onBlur={() =>
                    setTimeDraft(
                      formatTimeInput(settings.timeLimitSec, timeUnit)
                    )
                  }
                  className={`${COMPACT_INPUT_CLASS} !w-20`}
                />
                <select
                  disabled={disabled || scheduleActive}
                  value={timeUnit}
                  aria-label="Đơn vị thời gian"
                  onChange={(event) => {
                    const nextUnit = event.target.value === "m" ? "m" : "s";
                    setTimeUnit(nextUnit);
                    setTimeDraft(
                      formatTimeInput(settings.timeLimitSec, nextUnit)
                    );
                  }}
                  className={`${COMPACT_INPUT_CLASS} !w-20 cursor-pointer`}
                >
                  <option value="s">giây</option>
                  <option value="m">phút</option>
                </select>
              </span>
            ) : (
              <button
                type="button"
                disabled={disabled || scheduleActive}
                aria-pressed={false}
                onClick={() => {
                  setCustomTime(true);
                  setTimeUnit("s");
                  setTimeDraft(formatTimeInput(settings.timeLimitSec, "s"));
                }}
                className="chip"
              >
                Tự nhập
              </button>
            )}
          </div>
        </div>
        <Choice<Direction>
          label="Chiều đặt chi tiết"
          value={settings.direction}
          options={DIRECTION_OPTIONS}
          disabled={disabled}
          onSelect={(direction) =>
            update({ direction, rotations: {}, setDirections: {} })
          }
        />

      </section>

      <details className="more-options">
        <summary>
          Tùy chọn thêm
          <small>
            {extraCount > 0
              ? `${extraCount} mục đang đặt`
              : "hẹn giờ, chiều từng bộ, nhập Excel"}
          </small>
        </summary>
        <div className="space-y-4 pt-4">
          <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="block text-sm min-w-0">
          <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
            Hẹn giờ chạy tới
          </span>
          <div className="flex gap-1.5">
            <input
              type="time"
              disabled={disabled}
              value={settings.runUntil ?? ""}
              aria-label="Hẹn giờ chạy tới"
              onChange={(event) =>
                update({ runUntil: event.target.value || null })
              }
              className={`${COMPACT_INPUT_CLASS} min-w-0 flex-1`}
            />
            {settings.runUntil && (
              <button
                type="button"
                disabled={disabled}
                title="Xóa hẹn giờ"
                aria-label="Xóa hẹn giờ"
                onClick={() => update({ runUntil: null })}
                className="cut-icon inline-flex !h-10 !w-9 shrink-0 items-center justify-center rounded-lg border border-[var(--border-hairline)] disabled:opacity-40"
              >
                <X size={14} />
              </button>
            )}
          </div>
        </div>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={disabled || importingExcel}
          onClick={() => excelInputRef.current?.click()}
          className="pill pill-secondary !min-h-8 !px-3 !text-xs"
        >
          <Upload size={14} />
          {importingExcel ? "Đang đọc Excel..." : "Nhập từ Excel"}
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={onDownloadTemplate}
          className="pill pill-secondary !min-h-8 !px-3 !text-xs"
        >
          <Download size={14} /> Tải mẫu Excel
        </button>
        <input
          ref={excelInputRef}
          type="file"
          accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
          hidden
          aria-label="Nhập thông số từ tệp Excel"
          onChange={(event) => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (file) onImportExcel(file);
          }}
        />
      </div>
          </div>
      {scheduleActive && deadlineMs !== null && (
        <p className="rounded-lg bg-[var(--bg-canvas)] border border-[var(--border-hairline)] px-3 py-2 text-xs text-[var(--text-body)] tabular-nums">
          Chạy tới <strong className="text-[var(--text-primary)]">{settings.runUntil}</strong>{" "}
          ({isTomorrow ? "ngày mai" : "hôm nay"}) · còn {formatDurationVi(remainingTotalSec)} · ~
          {formatDurationVi(perFileSec)}/tệp cho {effectiveOrderCount} đơn
        </p>
      )}

      {settings.direction === "per-set" && setSlots.length > 0 && (
        <details open={configuredSetCount > 0} className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-canvas)]/50 p-3">
          <summary className="cursor-pointer text-xs font-medium text-[var(--text-secondary)]">
            Chiều từng bộ ({configuredSetCount} đã đặt)
          </summary>
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={disabled}
              onClick={() => applySetPreset("alternate")}
              className="pill pill-secondary !min-h-7 !px-2.5 !py-0.5 !text-xs"
            >
              Xen kẽ
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => applySetPreset("0")}
              className="pill pill-secondary !min-h-7 !px-2.5 !py-0.5 !text-xs"
            >
              Tất cả 0°
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => applySetPreset("180")}
              className="pill pill-secondary !min-h-7 !px-2.5 !py-0.5 !text-xs"
            >
              Tất cả 180°
            </button>
            <button
              type="button"
              disabled={disabled}
              onClick={() => applySetPreset("auto")}
              className="pill pill-secondary !min-h-7 !px-2.5 !py-0.5 !text-xs"
            >
              Tự động
            </button>
          </div>
          <div className="mt-2.5 max-h-56 grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2 overflow-y-auto pr-1">
            {setSlots.map((slot) => (
              <label
                key={slot.setId}
                className="flex flex-col gap-1 text-xs min-w-0"
              >
                <span className="truncate text-[var(--text-body)]">
                  {slot.label}
                </span>
                <select
                  disabled={disabled}
                  value={setDirections[String(slot.setId)] ?? ""}
                  onChange={(event) =>
                    setDirectionForSet(slot.setId, event.target.value)
                  }
                  className="field !min-h-8 !h-8 !py-1 !text-xs cursor-pointer"
                >
                  <option value="">Tự động</option>
                  <option value="0">0°</option>
                  <option value="180">180°</option>
                </select>
              </label>
            ))}
          </div>
          {canAddSetSlot && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => setExtraSetSlots((count) => count + 1)}
              className="mt-2.5 inline-flex items-center gap-1 text-xs font-medium text-[var(--brand)] disabled:opacity-40"
            >
              <Plus size={14} /> Thêm bộ
            </button>
          )}
        </details>
      )}

      {settings.direction === "free" && pieceIds.length > 0 && (
        <details>
          <summary className="cursor-pointer text-xs font-medium text-[var(--text-secondary)]">
            Góc xoay từng chi tiết (
            {Object.keys(settings.rotations).length} đã đặt)
          </summary>
          <div className="mt-2 max-h-48 grid grid-cols-1 sm:grid-cols-2 gap-2 overflow-y-auto pr-1">
            {pieceIds.map((pieceId) => (
              <label
                key={pieceId}
                className="flex items-center justify-between gap-2 text-sm"
              >
                <span className="min-w-0 truncate text-[var(--text-body)]">
                  {pieceId}
                </span>
                <select
                  disabled={disabled}
                  value={settings.rotations[pieceId] ?? ""}
                  onChange={(event) =>
                    setRotation(pieceId, event.target.value)
                  }
                  className="field !w-28 !min-h-8 shrink-0"
                >
                  <option value="">Tự động</option>
                  <option value="0">0°</option>
                  <option value="180">180°</option>
                </select>
              </label>
            ))}
          </div>
        </details>
      )}
        </div>
      </details>
    </div>
  );
}
