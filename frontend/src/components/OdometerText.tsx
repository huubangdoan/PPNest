const DIGITS = ["0", "1", "2", "3", "4", "5", "6", "7", "8", "9"];

interface OdometerTextProps {
  value: string;
  className?: string;
}

export function OdometerText({ value, className = "" }: OdometerTextProps) {
  return (
    <span
      aria-label={value}
      className={`inline-flex items-baseline tabular-nums leading-[1.15] ${className}`}
    >
      <span aria-hidden="true" className="inline-flex items-baseline">
        {Array.from(value).map((char, index) => {
          const digit = char >= "0" && char <= "9" ? Number(char) : null;
          if (digit === null) {
            return (
              <span key={`s-${index}-${char}`} className="inline-block">
                {char === " " ? "\u00a0" : char}
              </span>
            );
          }
          return (
            <span
              key={`d-${index}`}
              className="inline-block h-[1.15em] overflow-hidden align-bottom"
            >
              <span
                style={{ transform: `translateY(-${digit * 10}%)` }}
                className="flex flex-col transition-transform duration-300 ease-[cubic-bezier(0.22,1.08,0.36,1)]"
              >
                {DIGITS.map((d) => (
                  <span key={d} className="block h-[1.15em] leading-[1.15]">
                    {d}
                  </span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}
