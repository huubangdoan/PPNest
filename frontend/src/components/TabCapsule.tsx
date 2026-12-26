import { ReactNode, useCallback, useLayoutEffect, useRef, useState } from "react";

export interface TabCapsuleOption<T extends string> {
  value: T;
  label: ReactNode;
  title?: string;
}

export interface TabCapsuleProps<T extends string> {
  options: TabCapsuleOption<T>[];
  value: T;
  onChange: (value: T) => void;
  ariaLabel: string;
  role?: "group" | "tablist";
  className?: string;
  buttonClassName?: string;
  pillClassName?: string;
  activeTextClassName?: string;
  inactiveTextClassName?: string;
}

interface IndicatorRect {
  left: number;
  top: number;
  width: number;
  height: number;
}

export function TabCapsule<T extends string>({
  options,
  value,
  onChange,
  ariaLabel,
  role = "group",
  className = "",
  buttonClassName = "px-3 py-1.5 rounded-lg text-xs font-medium",
  pillClassName = "rounded-lg bg-[var(--btn-ghost-bg)]",
  activeTextClassName = "text-[var(--btn-ghost-text)]",
  inactiveTextClassName = "text-[var(--text-secondary)] hover:text-[var(--text-primary)]",
}: TabCapsuleProps<T>) {
  const containerRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const mountedRef = useRef(false);
  const [indicator, setIndicator] = useState<IndicatorRect | null>(null);
  const [animate, setAnimate] = useState(false);

  const measure = useCallback(() => {
    const activeButton = buttonRefs.current.get(value);
    if (!activeButton) {
      setIndicator(null);
      return;
    }
    const next: IndicatorRect = {
      left: activeButton.offsetLeft,
      top: activeButton.offsetTop,
      width: activeButton.offsetWidth,
      height: activeButton.offsetHeight,
    };
    setIndicator((prev) =>
      prev &&
      prev.left === next.left &&
      prev.top === next.top &&
      prev.width === next.width &&
      prev.height === next.height
        ? prev
        : next
    );
    if (!mountedRef.current) {
      mountedRef.current = true;
      requestAnimationFrame(() => setAnimate(true));
    }
  }, [value]);

  useLayoutEffect(() => {
    measure();
  }, [measure, options.length]);

  useLayoutEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const observer = new ResizeObserver(measure);
    observer.observe(container);
    return () => observer.disconnect();
  }, [measure]);

  return (
    <div
      ref={containerRef}
      role={role}
      aria-label={ariaLabel}
      className={`relative inline-flex flex-wrap items-center gap-0.5 ${className}`}
    >
      {indicator && (
        <span
          aria-hidden="true"
          style={{
            transform: `translate3d(${indicator.left}px, ${indicator.top}px, 0)`,
            width: `${indicator.width}px`,
            height: `${indicator.height}px`,
          }}
          className={`pointer-events-none absolute top-0 left-0 z-0 ${pillClassName} ${
            animate
              ? "transition-[transform,width,height] duration-300 ease-[cubic-bezier(0.22,1.18,0.36,1)]"
              : ""
          }`}
        />
      )}
      {options.map((option) => {
        const selected = option.value === value;
        const a11yProps =
          role === "tablist"
            ? { role: "tab" as const, "aria-selected": selected }
            : { "aria-pressed": selected };
        return (
          <button
            key={option.value}
            ref={(el) => {
              if (el) buttonRefs.current.set(option.value, el);
              else buttonRefs.current.delete(option.value);
            }}
            type="button"
            title={option.title}
            onClick={() => onChange(option.value)}
            className={`relative z-10 inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors duration-150 ${buttonClassName} ${
              selected ? activeTextClassName : inactiveTextClassName
            }`}
            {...a11yProps}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
