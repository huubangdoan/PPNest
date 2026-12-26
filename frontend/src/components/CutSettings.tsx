import { ReactNode } from "react";
import { DIRECTION_OPTIONS, orderedSizes } from "../data/cutPlan";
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
  { value: 600, label: "10 phút" },
];

const LIMIT_FIELDS = [
  { key: "maxLayers", label: "Số lớp tối đa trên một bàn trải" },
  { key: "maxSets", label: "Số bộ tối đa trên một sơ đồ" },
  { key: "maxLength", label: "Chiều dài bàn cắt (mm)" },
] as const;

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
              update({
                ratio:
                  choice === "manual"
                    ? Object.fromEntries(sizes.map((size) => [size, 1]))
                    : null,
              })
            }
          />
          {settings.ratio && (
            <div className="grid grid-cols-4 gap-1">
              {sizes.map((size) => (
                <Field key={size} label={size}>
                  <input
                    type="number"
                    min={0}
                    disabled={disabled}
                    value={settings.ratio?.[size] ?? 0}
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
              ))}
            </div>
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

      <div className="space-y-3">
        {LIMIT_FIELDS.filter(
          ({ key }) =>
            settings.mode === "plan" ||
            (key === "maxSets" && settings.ratio === null) ||
            key === "maxLength"
        ).map(({ key, label }) => (
          <Field key={key} label={label}>
            <input
              type="number"
              min={1}
              disabled={disabled}
              value={settings[key] ?? ""}
              placeholder="Phần mềm tự đề xuất"
              onChange={(event) =>
                update({ [key]: readPositive(event.target.value) })
              }
              className="field tabular-nums"
            />
          </Field>
        ))}
      </div>

      <Choice
        label="Thời gian tính (lâu hơn thường tốn ít vải hơn)"
        value={settings.timeLimitSec}
        options={TIME_OPTIONS}
        disabled={disabled}
        onSelect={(timeLimitSec) => update({ timeLimitSec })}
      />
    </div>
  );
}
