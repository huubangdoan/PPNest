import { ReactNode, useState } from "react";
import { DIRECTION_OPTIONS, formatNumber, orderedSizes } from "../data/cutPlan";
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
  onChange: (settings: PlanSettings) => void;
}

interface ChoiceProps<T extends string | number> {
  label: string;
  value: T;
  options: readonly { value: T; label: string }[];
  disabled: boolean;
  onSelect: (value: T) => void;
}

const MODE_OPTIONS = [
  { value: "plan", label: "Cả đơn hàng" },
  { value: "marker", label: "Một sơ đồ" },
] as const;

const RATIO_OPTIONS = [
  { value: "suggested", label: "Phần mềm gợi ý" },
  { value: "manual", label: "Tự nhập" },
] as const;

const TIME_OPTIONS = [
  { value: 30, label: "30 giây" },
  { value: 60, label: "1 phút" },
  { value: 180, label: "3 phút" },
];

const MIN_SECONDS = 5;
const MAX_SECONDS = 600;

const LIMIT_FIELDS = [
  { key: "maxLayers", label: "Số lớp tối đa trên một bàn trải" },
  { key: "maxSets", label: "Số bộ tối đa trên một sơ đồ" },
  { key: "maxLength", label: "Chiều dài bàn cắt (mm)" },
] as const;

type LimitKey = (typeof LIMIT_FIELDS)[number]["key"];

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
    <fieldset disabled={disabled}>
      <legend className="mb-2 text-sm text-[var(--text-secondary)]">
        {label}
      </legend>
      <div className="flex flex-wrap gap-1">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            aria-pressed={option.value === value}
            onClick={() => onSelect(option.value)}
            className={`pill flex-1 whitespace-nowrap ${
              option.value === value ? "pill-primary" : "pill-soft"
            }`}
          >
            {option.label}
          </button>
        ))}
      </div>
    </fieldset>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block text-sm">
      <span className="mb-1 block text-[var(--text-secondary)]">{label}</span>
      {children}
    </label>
  );
}

function readPositive(text: string): number | null {
  const value = Math.floor(Number(text));
  return Number.isFinite(value) && value > 0 ? value : null;
}

function SecondsField({
  seconds,
  disabled,
  onChange,
}: {
  seconds: number;
  disabled: boolean;
  onChange: (seconds: number) => void;
}) {
  const [typed, setTyped] = useState<string | null>(null);
  const finish = () => {
    const value = typed === null ? null : readPositive(typed);
    if (value !== null) {
      onChange(Math.min(MAX_SECONDS, Math.max(MIN_SECONDS, value)));
    }
    setTyped(null);
  };
  return (
    <Field label={`Hoặc tự nhập số giây (${MIN_SECONDS}–${MAX_SECONDS})`}>
      <input
        type="number"
        min={MIN_SECONDS}
        max={MAX_SECONDS}
        disabled={disabled}
        value={typed ?? seconds}
        onChange={(event) => {
          const value = readPositive(event.target.value);
          setTyped(event.target.value);
          if (value !== null && value >= MIN_SECONDS && value <= MAX_SECONDS)
            onChange(value);
        }}
        onBlur={finish}
        onKeyDown={(event) => event.key === "Enter" && finish()}
        className="field tabular-nums"
      />
    </Field>
  );
}

export function CutSettings({
  data,
  settings,
  disabled,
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
  const update = (patch: Partial<PlanSettings>) =>
    onChange({ ...settings, ...patch });

  const suggestion =
    settings.mode === "marker" &&
    (settings.maxLength !== null || settings.maxSets !== null)
      ? suggestSets(data, settings.maxLength, settings.maxSets)
      : null;
  const startingRatio = suggestion?.setCount
    ? suggestion.counts
    : Object.fromEntries(sizes.map((size) => [size, 1]));

  const limitInput = (key: LimitKey) => (
    <input
      type="number"
      min={1}
      disabled={disabled}
      value={settings[key] ?? ""}
      placeholder="Phần mềm tự đề xuất"
      onChange={(event) => update({ [key]: readPositive(event.target.value) })}
      className="field tabular-nums"
    />
  );

  const setRotation = (pieceId: string, text: string) => {
    const rotations = { ...settings.rotations };
    if (text === "") delete rotations[pieceId];
    else rotations[pieceId] = Number(text) as PieceAngle;
    update({ rotations });
  };

  return (
    <div className="space-y-6">
      <Choice
        label="Cần giác"
        value={settings.mode}
        options={MODE_OPTIONS}
        disabled={disabled}
        onSelect={(mode) => update({ mode })}
      />

      {settings.mode === "marker" && (
        <div className="space-y-3">
          <Choice
            label="Số bộ từng cỡ trên sơ đồ"
            value={settings.ratio ? "manual" : "suggested"}
            options={RATIO_OPTIONS}
            disabled={disabled}
            onSelect={(choice) =>
              update(
                choice === "manual"
                  ? { ratio: startingRatio, maxSets: null }
                  : { ratio: null }
              )
            }
          />
          {settings.ratio === null && (
            <Field label="Tổng số bộ">{limitInput("maxSets")}</Field>
          )}
          <Field label="Chiều dài bàn cắt (mm)">
            {limitInput("maxLength")}
          </Field>
          {(settings.ratio !== null || suggestion !== null) && (
            <div className="grid grid-cols-4 gap-1">
              {sizes.map((size) =>
                settings.ratio ? (
                  <Field key={size} label={size}>
                    <input
                      type="number"
                      min={0}
                      disabled={disabled}
                      value={settings.ratio[size] ?? 0}
                      onChange={(event) =>
                        update({
                          ratio: {
                            ...settings.ratio,
                            [size]: readPositive(event.target.value) ?? 0,
                          },
                        })
                      }
                      className="field tabular-nums"
                    />
                  </Field>
                ) : (
                  <div key={size} className="text-sm">
                    <span className="block text-[var(--text-secondary)]">
                      {size}
                    </span>
                    <span className="block text-xl font-medium tabular-nums">
                      {suggestion?.counts[size] ?? 0}
                    </span>
                  </div>
                )
              )}
            </div>
          )}
          {settings.ratio === null && (
            <p
              aria-live="polite"
              className="text-sm text-[var(--text-secondary)]"
            >
              {describeSuggestion(suggestion, settings)}
            </p>
          )}
        </div>
      )}

      <Choice<Direction>
        label="Chiều hướng giác"
        value={settings.direction}
        options={DIRECTION_OPTIONS}
        disabled={disabled}
        onSelect={(direction) => update({ direction })}
      />

      {settings.direction === "free" && (
        <details>
          <summary className="cursor-pointer text-sm">
            Góc xoay từng chi tiết ({Object.keys(settings.rotations).length} đã
            đặt)
          </summary>
          <div className="mt-3 max-h-64 space-y-1 overflow-y-auto">
            {pieceIds.map((pieceId) => (
              <label
                key={pieceId}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <span className="min-w-0 break-words">{pieceId}</span>
                <select
                  disabled={disabled}
                  value={settings.rotations[pieceId] ?? ""}
                  onChange={(event) => setRotation(pieceId, event.target.value)}
                  className="field !w-36 shrink-0"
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

      {settings.mode === "plan" && (
        <div className="space-y-3">
          {LIMIT_FIELDS.map(({ key, label }) => (
            <Field key={key} label={label}>
              {limitInput(key)}
            </Field>
          ))}
        </div>
      )}

      <div className="space-y-3">
        <Choice
          label="Thời gian tính (lâu hơn thường tốn ít vải hơn)"
          value={settings.timeLimitSec}
          options={TIME_OPTIONS}
          disabled={disabled}
          onSelect={(timeLimitSec) => update({ timeLimitSec })}
        />
        <SecondsField
          seconds={settings.timeLimitSec}
          disabled={disabled}
          onChange={(timeLimitSec) => update({ timeLimitSec })}
        />
      </div>
    </div>
  );
}
