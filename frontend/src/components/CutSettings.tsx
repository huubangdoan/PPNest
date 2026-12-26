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

const LAYER_MODE_OPTIONS = [
  {
    value: "suggest",
    label: "Tự động lập kế hoạch",
  },
  {
    value: "manual",
    label: "Giác 1 sơ đồ theo tỉ lệ",
  },
] as const;

const TIME_OPTIONS = [
  { value: 30, label: "30 giây" },
  { value: 60, label: "1 phút" },
  { value: 180, label: "3 phút" },
  { value: 600, label: "10 phút" },
];

const COMPACT_INPUT_CLASS =
  "field !min-h-9 tabular-nums disabled:opacity-40";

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

  const layerMode =
    settings.mode === "marker" && settings.ratio !== null
      ? "manual"
      : "suggest";

  const limits = [
    { key: "maxLayers", label: "Số lớp tối đa mỗi bàn" },
    { key: "maxSets", label: "Số bộ tối đa mỗi sơ đồ" },
    { key: "maxLength", label: "Chiều dài bàn cắt (mm)" },
  ] as const;
  return (
    <div className="space-y-3 pt-4 border-t border-[var(--border-hairline)]">
      <div className="settings-grid">
        <Choice
          label="Chế độ"
          value={layerMode}
          options={LAYER_MODE_OPTIONS}
          disabled={disabled}
          onSelect={(choice) =>
            choice === "manual"
              ? update({
                  mode: "marker",
                  maxSets: null,
                  maxLayers: null,
                  ratio: Object.fromEntries(sizes.map((size) => [size, 1])),
                })
              : update({ mode: "plan", ratio: null })
          }
        />

        <Choice
          label="Thời gian tối đa"
          value={settings.timeLimitSec}
          options={TIME_OPTIONS}
          disabled={disabled}
          onSelect={(timeLimitSec) => update({ timeLimitSec })}
        />

        <Choice<Direction>
          label="Hướng giác"
          value={settings.direction}
          options={DIRECTION_OPTIONS}
          disabled={disabled}
          onSelect={(direction) => update({ direction, rotations: {} })}
        />
        {limits.map(({ key, label }) => (layerMode === "suggest" || key === "maxLength") && (
          <Field key={key} label={label}>
            <input
              type="number"
              min={1}
              step={1}
              disabled={disabled}
              value={settings[key] ?? ""}
              placeholder="Tự đề xuất"
              onChange={event => update({ [key]: event.target.value === "" ? null : Number(event.target.value) })}
              className={COMPACT_INPUT_CLASS}
            />
          </Field>
        ))}
      </div>

      {layerMode === "manual" && (
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5 pt-1">
          {sizes.map((size) => (
            <Field key={size} label={`Tỉ lệ cỡ ${size}`}>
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
                className={COMPACT_INPUT_CLASS}
              />
            </Field>
          ))}
        </div>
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
  );
}
