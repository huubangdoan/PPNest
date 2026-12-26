import { CSSProperties, useLayoutEffect, useRef, useState } from "react";
import { Check } from "lucide-react";
import { formatDurationVi, formatNumber, PlanFigures } from "../data/cutPlan";
import { CutPlan } from "../types/cutting";

interface PlanCardsProps {
  plans: CutPlan[];
  figures: PlanFigures[];
  selectedIndex: number;
  recommendedIndex: number;
  invalid: boolean[];
  onSelect: (index: number) => void;
}

export function PlanCards({
  plans,
  figures,
  selectedIndex,
  recommendedIndex,
  invalid,
  onSelect,
}: PlanCardsProps) {
  const groupRef = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<CSSProperties | null>(null);
  const leastFabric = figures[recommendedIndex]?.fabricMeters ?? Infinity;

  useLayoutEffect(() => {
    const group = groupRef.current;
    if (!group) return;
    const measure = () => {
      const card = group.querySelector<HTMLElement>("[aria-pressed=true]");
      if (!card) return;
      setHighlight({
        transform: `translate(${card.offsetLeft}px, ${card.offsetTop}px)`,
        width: card.offsetWidth,
        height: card.offsetHeight,
      });
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(group);
    return () => observer.disconnect();
  }, [selectedIndex, plans.length]);

  return (
    <div
      ref={groupRef}
      role="group"
      aria-label="Các phương án cắt"
      className="plan-cards"
    >
      {highlight && (
        <span aria-hidden="true" className="plan-highlight" style={highlight} />
      )}
      {plans.map((plan, index) => {
        const { efficiency, fabricMeters, markerCount, spreadCount } =
          figures[index];
        const extra = fabricMeters - leastFabric;
        return (
          <button
            key={index}
            type="button"
            aria-pressed={index === selectedIndex}
            onClick={() => onSelect(index)}
            className="plan-card"
          >
            <span className="plan-card-top">
              <span>Phương án {index + 1}</span>
              {invalid[index] && <span className="text-ppj-red">Cần sửa</span>}
              {plan.foundAfterSec !== undefined && index !== recommendedIndex && (
                <span>sau {formatDurationVi(Math.max(1, Math.round(plan.foundAfterSec)))}</span>
              )}
              {index === recommendedIndex && (
                <span className="plan-badge">
                  <Check size={13} /> Đề xuất
                </span>
              )}
            </span>
            <strong>{plan.name === "Ít vải nhất" && index !== recommendedIndex ? "Phương án gốc" : plan.name}</strong>
            <span className="plan-card-figure">
              {formatNumber(efficiency, 2)}%
            </span>
            <span className="plan-card-facts">
              <span>
                {formatNumber(fabricMeters, 1)} m vải
                {!invalid[index] && extra > 0.05 && ` (thêm ${formatNumber(extra, 1)} m)`}
              </span>
              <span>
                {markerCount} sơ đồ, {spreadCount} bàn trải
              </span>
            </span>
          </button>
        );
      })}
    </div>
  );
}
