import { useEffect, useState } from "react";
import { CategoryKey, GarmentChoice, PatternDraft } from "./api";
import {
  CATEGORY_LABELS,
  CATEGORY_PARTS,
  NECK_LABELS,
  PART_LABELS,
} from "./labels";

interface ChoicePanelProps {
  result: PatternDraft;
  disabled: boolean;
  onApply: (choice: GarmentChoice) => void;
}

export const FIELD_CLASS =
  "mt-1 w-full px-2.5 py-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-xs text-[var(--text-primary)] focus:border-[var(--border-highlight)] outline-none";

export function ChoicePanel({ result, disabled, onApply }: ChoicePanelProps) {
  const [category, setCategory] = useState<CategoryKey>("Top");
  const [parts, setParts] = useState<string[]>([]);
  const [neck, setNeck] = useState("");
  const [width, setWidth] = useState("");
  const [length, setLength] = useState("");

  useEffect(() => {
    const { structure, outline } = result;
    setCategory(structure.category);
    setParts(structure.parts);
    setNeck(structure.corrected ? (structure.neck ?? "") : "");
    setWidth(outline ? String(outline.width_cm) : "");
    setLength(outline ? String(outline.length_cm) : "");
  }, [result]);

  const available = CATEGORY_PARTS[category];
  const hasNeck =
    available.includes("Collar") &&
    !parts.includes("Collar") &&
    !parts.includes("Hood");

  const togglePart = (part: string) =>
    setParts((current) =>
      current.includes(part)
        ? current.filter((item) => item !== part)
        : [...current, part]
    );

  const apply = () =>
    onApply({
      category,
      parts: Object.fromEntries(
        available.map((part) => [part, parts.includes(part)])
      ),
      neck: hasNeck && neck ? neck : null,
      width: Number(width) || null,
      length: Number(length) || null,
    });

  return (
    <div className="p-3 space-y-3">
      <label className="block text-xs text-[var(--text-secondary)]">
        Loại trang phục
        <select
          value={category}
          onChange={(event) => setCategory(event.target.value as CategoryKey)}
          className={FIELD_CLASS}
        >
          {Object.entries(CATEGORY_LABELS).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-wrap gap-x-4 gap-y-1.5 text-xs text-[var(--text-primary)]">
        {available.map((part) => (
          <label key={part} className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={parts.includes(part)}
              onChange={() => togglePart(part)}
            />
            {PART_LABELS[part]}
          </label>
        ))}
      </div>
      {hasNeck && (
        <label className="block text-xs text-[var(--text-secondary)]">
          Kiểu cổ
          <select
            value={neck}
            onChange={(event) => setNeck(event.target.value)}
            className={FIELD_CLASS}
          >
            <option value="">Theo ảnh</option>
            {Object.entries(NECK_LABELS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
      )}
      {result.outline && (
        <div className="grid grid-cols-2 gap-2">
          <label className="block text-xs text-[var(--text-secondary)]">
            Rộng ngang (cm)
            <input
              type="number"
              min={20}
              max={120}
              step={0.5}
              value={width}
              onChange={(event) => setWidth(event.target.value)}
              className={FIELD_CLASS}
            />
          </label>
          <label className="block text-xs text-[var(--text-secondary)]">
            Chiều dài (cm)
            <input
              type="number"
              min={20}
              max={180}
              step={0.5}
              value={length}
              onChange={(event) => setLength(event.target.value)}
              className={FIELD_CLASS}
            />
          </label>
        </div>
      )}
      {Boolean(result.structure.unmatched?.length) && (
        <p className="text-[11px] text-[var(--text-secondary)]">
          Chưa có mẫu đủ lựa chọn này, đã dùng mẫu gần nhất. Còn thiếu:{" "}
          {result.structure.unmatched
            ?.map((part) => PART_LABELS[part] ?? part)
            .join(", ")}
          .
        </p>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={apply}
        className="w-full px-3 py-2 rounded-md border border-[var(--border-highlight)] text-xs font-semibold text-[var(--accent)] hover:bg-[var(--bg-elevated)] disabled:opacity-60 cursor-pointer"
      >
        Tạo lại rập
      </button>
    </div>
  );
}
