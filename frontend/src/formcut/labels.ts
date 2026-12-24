import { CategoryKey, MannequinKey, ViewKey } from "./api";

export const VIEW_LABELS: Record<ViewKey, string> = {
  front: "Mặt trước",
  back: "Mặt sau",
  left: "Bên trái",
  right: "Bên phải",
};

export const CATEGORY_LABELS: Record<CategoryKey, string> = {
  Top: "Áo",
  Legs: "Quần",
  Skirt: "Chân váy",
  "Top + skirt": "Đầm",
  "Top + legs": "Áo liền quần",
};

export const PART_LABELS: Record<string, string> = {
  Sleeves: "Tay áo",
  "Sleeve cuffs": "Măng sét",
  Collar: "Cổ áo",
  Hood: "Mũ trùm",
  Waistband: "Cạp",
  neck: "Kiểu cổ",
};

const UPPER_PARTS = ["Sleeves", "Sleeve cuffs", "Collar", "Hood", "Waistband"];

export const CATEGORY_PARTS: Record<CategoryKey, string[]> = {
  Top: UPPER_PARTS,
  Legs: ["Waistband"],
  Skirt: ["Waistband"],
  "Top + skirt": UPPER_PARTS,
  "Top + legs": UPPER_PARTS,
};

export const NECK_LABELS: Record<string, string> = {
  round: "Tròn",
  v: "Chữ V",
  square: "Vuông",
};

export const MANNEQUIN_LABELS: Record<MannequinKey, string> = {
  female: "Nữ",
  male: "Nam",
};

export const PROFILE_LABELS: Record<string, string> = {
  Petite: "Nhỏ nhắn",
  Compact: "Nhỏ gọn",
  Regular: "Tiêu chuẩn",
  Tall: "Cao",
  Mismatch: "Ngoại cỡ",
};

export const MEASURE_LABELS = ["Cao", "Ngực", "Eo", "Hông", "Dài tay"];
export const EASE_LABELS = ["Ngực", "Eo", "Hông"];
