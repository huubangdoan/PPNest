import { PatternPieceInput } from "../types/ppnest";

export type ViewKey = "front" | "back" | "left" | "right";
export type CategoryKey = "Top" | "Legs" | "Skirt" | "Top + skirt" | "Top + legs";
export type MannequinKey = "female" | "male";
export type PhotoSet = Partial<Record<ViewKey, string>>;
export type BodyProfiles = Record<MannequinKey, Record<string, number[]>>;

export interface GarmentChoice {
  category: CategoryKey;
  parts: Record<string, boolean>;
  neck: string | null;
  width: number | null;
  length: number | null;
}

export interface CutPiece {
  id: string;
  name: string;
  widthMm: number;
  heightMm: number;
  sewing: [number, number][];
  cutting: [number, number][];
}

export interface PatternDraft {
  draft: Record<string, unknown>;
  pieces: CutPiece[];
  structure: {
    category: CategoryKey;
    parts: string[];
    neck: string | null;
    corrected?: boolean;
    unmatched?: string[];
  };
  outline: { width_cm: number; length_cm: number; sleeves: boolean } | null;
  recognition: {
    category: CategoryKey;
    score: number;
    uncertain: boolean;
    multiple: boolean;
    unclear: boolean;
  };
  seams: number;
  issues: string[];
}

export interface GarmentView {
  vertices: [number, number, number][];
  faces: [number, number, number][];
  seams: number[][];
  body: {
    points: [number, number, number][];
    faces: [number, number, number][];
  };
  ease: (number | null)[];
  basic: boolean;
  notes: string[];
  issues: string[];
}

async function request<T>(path: string, payload?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(
      `/api/formcut${path}`,
      payload === undefined
        ? undefined
        : { method: "POST", body: JSON.stringify(payload) }
    );
  } catch {
    throw new Error("Mất kết nối với máy chủ. Hãy thử lại.");
  }
  const answer = await response.json().catch(() => null);
  if (!response.ok || answer === null) {
    throw new Error(answer?.error ?? "Bộ tạo rập không phản hồi. Hãy thử lại.");
  }
  return answer as T;
}

export const loadBodies = () => request<BodyProfiles>("/bodies");

export const createDraft = (
  photos: PhotoSet,
  allowanceMm: number,
  choice?: GarmentChoice
) => request<PatternDraft>("/draft", { photos, allowanceMm, choice });

export const cutDraft = (draft: PatternDraft["draft"], allowanceMm: number) =>
  request<{ pieces: CutPiece[]; nesting: PatternPieceInput[] }>("/cut", {
    draft,
    allowanceMm,
  });

export const fitDraft = (
  draft: PatternDraft["draft"],
  mannequin: MannequinKey,
  profile: number[]
) =>
  request<Partial<GarmentView> & { issues: string[] }>("/fit", {
    draft,
    mannequin,
    profile,
  });
