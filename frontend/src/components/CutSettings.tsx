import { ReactNode, useEffect, useState } from "react";
import { Plus } from "lucide-react";
import {
  computePerFileTimeSec,
  DEFAULT_MAX_LAYERS,
  DIRECTION_OPTIONS,
  formatDurationVi,
  formatNumber,
  limitFieldError,
  listSetSlots,
  MAX_LAYERS_LIMIT,
  MAX_TABLE_LENGTH_MM,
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
  onChange: (settings: PlanSettings) => void;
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
    hint: "Phần mềm chia sơ đồ, số lớp và số bàn cho đủ đơn hàng.",
  },
  {
    value: "suggested",
    label: "Một sơ đồ, gợi ý bộ",
    hint: "Phần mềm chia số bộ từng cỡ theo chiều dài bàn hoặc tổng số bộ.",
  },
  {
    value: "manual",
    label: "Một sơ đồ, tự nhập",
    hint: "Bạn nhập số bộ cho từng cỡ trên một sơ đồ.",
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
  { key: "maxLayers", label: "Số lớp tối đa mỗi bàn (≤ 80)", max: MAX_LAYERS_LIMIT },
  { key: "maxSets", label: "Số bộ tối đa mỗi sơ đồ" },
  { key: "maxLength", label: "Chiều dài bàn cắt (mm, ≤ 8.000)", max: MAX_TABLE_LENGTH_MM },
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
  suggestion: SetSuggestion,
  { maxSets, maxLength }: PlanSettings
): string {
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

function clockAfterMinutes(minutes: number): string {
  const end = new Date(Date.now() + minutes * 60000);
  return [end.getHours(), end.getMinutes()]
    .map((part) => String(part).padStart(2, "0"))
    .join(":");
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
  onChange,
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
  const [gapDraft, setGapDraft] = useState(() =>
    String(settings.minGapMm ?? 0)
  );
  const [extraSetSlots, setExtraSetSlots] = useState(0);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const typed = Number(gapDraft);
    const current = settings.minGapMm ?? 0;
    if (gapDraft !== "" && typed === current) return;
    setGapDraft(String(current));
  }, [settings.minGapMm]);

  useEffect(() => {
    const typed = Math.round(Number(timeDraft) * (timeUnit === "m" ? 60 : 1));
    if (typed === settings.timeLimitSec) return;
    const unit = settings.timeLimitSec % 60 === 0 ? timeUnit : "s";
    setTimeUnit(unit);
    setTimeDraft(formatTimeInput(settings.timeLimitSec, unit));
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
      ? suggestSets(
          data,
          Math.min(settings.maxLength ?? MAX_TABLE_LENGTH_MM, MAX_TABLE_LENGTH_MM),
          settings.maxSets
        )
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
      update({
        mode: "plan",
        ratio: null,
        maxLayers: settings.maxLayers ?? DEFAULT_MAX_LAYERS,
      });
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
  const timeChoice = settings.autoStop
    ? "auto"
    : scheduleActive
    ? "until"
    : showsCustomTime
      ? "custom"
      : String(settings.timeLimitSec);

  const selectTime = (choice: string) => {
    if (choice === "auto") {
      update({ autoStop: true, runUntil: null });
      return;
    }
    if (choice === "until") {
      update({ autoStop: false, runUntil: clockAfterMinutes(30) });
      return;
    }
    setCustomTime(choice === "custom");
    if (choice === "custom") {
      setTimeUnit("s");
      setTimeDraft(formatTimeInput(settings.timeLimitSec, "s"));
      update({ autoStop: false, runUntil: null });
      return;
    }
    update({ autoStop: false, timeLimitSec: Number(choice), runUntil: null });
  };

  return (
    <>
      <section className="setup-row">
        <h2 className="setup-title">Cách cắt</h2>
        <div>
          <div role="group" aria-label="Cách cắt" className="mode-switch">
            {LAYER_MODE_OPTIONS.map(({ value, label }) => (
              <button
                key={value}
                type="button"
                disabled={disabled}
                aria-pressed={value === layerMode}
                onClick={() => value !== layerMode && selectLayerMode(value)}
              >
                {label}
              </button>
            ))}
          </div>
          <p className="setup-hint">
            {LAYER_MODE_OPTIONS.find(({ value }) => value === layerMode)?.hint}
          </p>
        </div>
      </section>

      <section className="setup-row">
        <h2 className="setup-title">
          Giới hạn <small>Bỏ trống để phần mềm đề xuất</small>
        </h2>
        <div className="space-y-3">
          <div className="settings-grid">
        {LIMITS_BY_MODE[layerMode].map(
          (limit) => {
            const { key, label } = limit;
            const fieldError = limitFieldError(key, settings[key]);
            return (
              <Field key={key} label={label}>
                <input
                  type="number"
                  min={1}
                  max={"max" in limit ? limit.max : undefined}
                  step={1}
                  disabled={disabled}
                  value={settings[key] ?? ""}
                  placeholder="Tự đề xuất"
                  aria-invalid={fieldError !== null || undefined}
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
                {fieldError !== null && (
                  <small role="alert" className="mt-1 block text-xs font-medium text-ppj-red">
                    {fieldError}
                  </small>
                )}
              </Field>
            );
          }
        )}
          </div>
      {suggestion !== null && (
        <div aria-live="polite" className="space-y-2.5 pt-1">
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

        </div>
      </section>

      <section className="setup-row">
        <h2 className="setup-title">Khi tính</h2>
        <div className="space-y-3">
          <div className="settings-grid">
            <div className="min-w-0 text-sm">
              <Field label="Thời gian mỗi đơn">
                <select
                  disabled={disabled}
                  value={timeChoice}
                  onChange={(event) => selectTime(event.target.value)}
                  className={`${COMPACT_INPUT_CLASS} cursor-pointer`}
                >
                  <option value="auto">Phần mềm tự dừng</option>
                  {TIME_PRESETS.map(({ seconds, label }) => (
                    <option key={seconds} value={String(seconds)}>
                      {label}
                    </option>
                  ))}
                  <option value="custom">Tự nhập</option>
                  <option value="until">Hẹn giờ kết thúc</option>
                </select>
              </Field>
            </div>
            {timeChoice === "custom" && (
              <div className="min-w-0 text-sm">
                <span className="mb-1 block text-xs font-medium text-[var(--text-secondary)]">
                  Tự nhập
                </span>
              <span className="flex gap-1.5">
                <input
                  type="number"
                  min={timeUnit === "m" ? 0.1 : 1}
                  step={timeUnit === "m" ? "any" : 1}
                  required
                  disabled={disabled}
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
                  className={`${COMPACT_INPUT_CLASS} min-w-0 flex-1`}
                />
                <select
                  disabled={disabled}
                  value={timeUnit}
                  aria-label="Đơn vị thời gian"
                  onChange={(event) => {
                    const nextUnit = event.target.value === "m" ? "m" : "s";
                    setTimeUnit(nextUnit);
                    setTimeDraft(
                      formatTimeInput(settings.timeLimitSec, nextUnit)
                    );
                  }}
                  className={`${COMPACT_INPUT_CLASS} min-w-0 flex-1 cursor-pointer`}
                >
                  <option value="s">giây</option>
                  <option value="m">phút</option>
                </select>
              </span>
              </div>
            )}
            {scheduleActive && (
              <Field label="Kết thúc lúc">
                <input
                  type="time"
                  disabled={disabled}
                  value={settings.runUntil ?? ""}
                  onChange={(event) =>
                    update({ runUntil: event.target.value || null })
                  }
                  className={COMPACT_INPUT_CLASS}
                />
              </Field>
            )}
            <Choice<Direction>
              label="Chiều đặt chi tiết"
              value={settings.direction}
              options={DIRECTION_OPTIONS}
              disabled={disabled}
              onSelect={(direction) =>
                update({ direction, rotations: {}, setDirections: {} })
              }
            />
            <Field label="Khoảng tối thiểu giữa 2 tấm vải (mm)">
              <input
                type="number"
                min={0}
                step="any"
                disabled={disabled}
                value={gapDraft}
                placeholder="0"
                onChange={(event) => {
                  const text = event.target.value;
                  setGapDraft(text);
                  if (text === "") {
                    update({ minGapMm: 0 });
                    return;
                  }
                  const parsed = Number(text);
                  if (Number.isFinite(parsed) && parsed >= 0) {
                    update({ minGapMm: parsed });
                  }
                }}
                onBlur={() => setGapDraft(String(settings.minGapMm ?? 0))}
                className={COMPACT_INPUT_CLASS}
              />
            </Field>
          </div>
      {scheduleActive && deadlineMs !== null && (
        <p className="text-xs text-[var(--text-body)] tabular-nums">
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
      </section>
    </>
  );
}
