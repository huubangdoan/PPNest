import { orderedSizes } from "../data/cutPlan";
import { OrderData } from "../types/cutting";
import { Garment, simulateGarment } from "./garment";

export interface GarmentReply {
  size: string;
  garment: Garment | null;
}

function simulate(data: OrderData, size: string): Garment | null {
  try {
    return simulateGarment(data, size);
  } catch {
    return null;
  }
}

self.onmessage = ({ data }: MessageEvent<OrderData>) => {
  for (const size of orderedSizes(data.order)) {
    const reply: GarmentReply = { size, garment: simulate(data, size) };
    self.postMessage(reply);
  }
};
