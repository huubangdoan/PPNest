import {
  KeyboardEvent,
  PointerEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { formatNumber, orderedSizes } from "../data/cutPlan";
import {
  DIFFERENCE_FACTOR,
  realRatio,
  referenceSize,
} from "../simulation/compare";
import { Garment } from "../simulation/garment";
import { KIND_LABELS } from "../simulation/pieces";
import {
  createModel,
  disposeModel,
  GarmentModel,
  GarmentStage,
  largestExtent,
  stretchModel,
} from "../simulation/stage";
import type { GarmentReply } from "../simulation/worker";
import { OrderData } from "../types/cutting";

interface GarmentSimulationProps {
  data: OrderData;
}

const START_ANGLE = 0.35;
const RADIANS_PER_PIXEL = 0.01;
const KEY_STEP = 0.2;
const VIEWS = [
  { label: "Mặt trước", angle: 0 },
  { label: "Bên hông", angle: -Math.PI / 2 },
  { label: "Mặt sau", angle: Math.PI },
];

function createStage(): GarmentStage | null {
  try {
    return new GarmentStage();
  } catch {
    return null;
  }
}

export function GarmentSimulation({ data }: GarmentSimulationProps) {
  const [garments, setGarments] = useState<Record<string, Garment | null>>({});
  const [hasFailed, setHasFailed] = useState(false);
  const canvases = useRef(new Map<string, HTMLCanvasElement>());
  const models = useRef(
    new Map<string, { garment: Garment; model: GarmentModel }>()
  );
  const stage = useRef<GarmentStage | null>(null);
  const angle = useRef(START_ANGLE);
  const frame = useRef(0);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const sizes = useMemo(() => orderedSizes(data.order), [data]);
  const reference = referenceSize(sizes);

  const redraw = useCallback(() => {
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(() => {
      if (models.current.size === 0) return;
      const base = models.current.get(reference)?.garment;
      const shown = [...models.current].map(
        ([size, { garment, model }]) =>
          [size, stretchModel(model, realRatio(garment, base))] as const
      );
      const largest = largestExtent(shown.map(([, model]) => model));
      shown.forEach(([size, model]) => {
        const canvas = canvases.current.get(size);
        if (canvas) stage.current?.draw(canvas, model, largest, angle.current);
      });
    });
  }, [reference]);

  useEffect(() => {
    stage.current = createStage();
    if (!stage.current) setHasFailed(true);
    const observer = new ResizeObserver(redraw);
    if (gridRef.current) observer.observe(gridRef.current);
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame.current);
      stage.current?.dispose();
      stage.current = null;
    };
  }, [redraw]);

  useEffect(() => {
    const known = models.current;
    setGarments({});
    const worker = new Worker(
      new URL("../simulation/worker.ts", import.meta.url),
      { type: "module" }
    );
    worker.onerror = () => setHasFailed(true);
    worker.onmessage = ({ data: reply }: MessageEvent<GarmentReply>) => {
      const { size, garment } = reply;
      if (garment) known.set(size, { garment, model: createModel(garment) });
      setGarments((others) => ({ ...others, [size]: garment }));
      redraw();
    };
    worker.postMessage(data);
    return () => {
      worker.terminate();
      known.forEach(({ model }) => disposeModel(model));
      known.clear();
    };
  }, [data, redraw]);

  const turnTo = (target: number) => {
    angle.current = target;
    redraw();
  };

  const drag = (event: PointerEvent<HTMLDivElement>) => {
    if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
    turnTo(angle.current + event.movementX * RADIANS_PER_PIXEL);
  };

  const turnByKey = (event: KeyboardEvent) => {
    const direction = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!direction) return;
    event.preventDefault();
    event.stopPropagation();
    turnTo(angle.current + direction * KEY_STEP);
  };

  const built = Object.values(garments).filter((garment) => garment !== null);
  const isUnknown =
    built.length === 0 && Object.keys(garments).length === sizes.length;

  return (
    <section className="panel p-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-medium">
          Mô phỏng 3D
          {built.length > 0 && (
            <span className="ml-2 text-base font-normal text-[var(--text-secondary)]">
              {KIND_LABELS[built[0].kind]}
            </span>
          )}
        </h2>
        {built.length > 0 && !hasFailed && (
          <div className="flex flex-wrap gap-1">
            {VIEWS.map((view) => (
              <button
                key={view.label}
                type="button"
                onClick={() => turnTo(view.angle)}
                className="pill pill-soft"
              >
                {view.label}
              </button>
            ))}
          </div>
        )}
      </div>

      {hasFailed || isUnknown ? (
        <p className="mt-4 text-sm text-[var(--text-secondary)]">
          {hasFailed
            ? "Trình duyệt này không mở được hình 3D. Việc lập kế hoạch cắt không bị ảnh hưởng."
            : "Chưa nhận ra kiểu trang phục từ bộ rập này nên không dựng được hình 3D. Việc lập kế hoạch cắt không bị ảnh hưởng."}
        </p>
      ) : (
        <>
          <div
            ref={gridRef}
            role="group"
            tabIndex={0}
            aria-label="Trang phục 3D theo từng cỡ, dùng phím mũi tên trái phải để xoay"
            onPointerDown={(event) =>
              event.currentTarget.setPointerCapture(event.pointerId)
            }
            onPointerMove={drag}
            onKeyDown={turnByKey}
            className="mt-4 grid grid-cols-2 gap-x-2 gap-y-6 cursor-grab touch-pan-y select-none active:cursor-grabbing sm:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]"
          >
            {sizes.map((size) => {
              const garment = garments[size];
              return (
                <figure key={size} className="min-w-0">
                  <canvas
                    ref={(canvas) => {
                      if (canvas) canvases.current.set(size, canvas);
                      else canvases.current.delete(size);
                    }}
                    aria-label={`Hình 3D cỡ ${size}`}
                    role="img"
                    className="block h-48 w-full sm:h-72"
                  />
                  <figcaption className="mt-2 text-center text-sm">
                    <span className="block text-base font-medium">
                      Cỡ {size}
                    </span>
                    {garment === undefined && "Đang dựng..."}
                    {garment === null && "Không dựng được cỡ này"}
                    {garment?.measures.map(({ label, millimeters }) => (
                      <span
                        key={label}
                        className="block tabular-nums text-[var(--text-secondary)]"
                      >
                        {label} {formatNumber(Math.round(millimeters / 10))} cm
                      </span>
                    ))}
                  </figcaption>
                </figure>
              );
            })}
          </div>
          <p className="mt-4 text-sm text-[var(--text-secondary)]">
            {sizes.length > 1 &&
              `Chênh lệch giữa các cỡ được vẽ gấp ${DIFFERENCE_FACTOR} lần thực tế để dễ so sánh, số đo cm là số thật. `}
            Kéo ngang để xoay. Hình ráp từ các mảnh chính trong tệp, số đo đã
            gồm đường may. Túi, nẹp và chi tiết nhỏ không hiện.
            {built.some(({ approximate }) => approximate) &&
              " Mẫu này có mảnh ghép phức tạp nên dáng chỉ gần đúng."}
          </p>
        </>
      )}
    </section>
  );
}
