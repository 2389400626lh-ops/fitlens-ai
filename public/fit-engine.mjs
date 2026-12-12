// FitLens AI 核心业务引擎：智能尺码推荐、退货风险降幅测算、Clothsy 提示词增强与幂等指纹

export const STUDIO_MODELS = [
  {
    id: "model-alex",
    name: "Alex Chen",
    label: "Male · 178 cm · Athletic",
    defaultHeightCm: 178,
    defaultWeightKg: 72,
    imagePath: "./assets/model-alex.jpg",
  },
  {
    id: "model-claire",
    name: "Claire Lin",
    label: "Female · 166 cm · Tailored",
    defaultHeightCm: 166,
    defaultWeightKg: 54,
    imagePath: "./assets/model-claire.jpg",
  },
];

export const GARMENT_CATALOG = [
  {
    id: "navy-blazer",
    sku: "FL-BLZ-01",
    name: "Savile Double-Breasted Wool Blazer",
    brand: "Atelier Nord",
    priceUsd: 248,
    category: "Structured Outerwear",
    fabric: "100% Virgin Wool · Low Stretch",
    fitProfile: "structured",
    baselineReturnPct: 34,
    clothsyTitle: "Tailored dark navy double-breasted wool blazer with brass buttons",
    imagePath: "./assets/garment-navy-blazer.jpg",
  },
  {
    id: "olive-jacket",
    sku: "FL-OVR-02",
    name: "Field Twill Utility Overshirt",
    brand: "Kuro Workwear",
    priceUsd: 165,
    category: "Casual Overshirt",
    fabric: "Heavy Cotton Twill · Zero Stretch",
    fitProfile: "relaxed",
    baselineReturnPct: 26,
    clothsyTitle: "Olive green cotton twill utility overshirt chore jacket with chest pockets",
    imagePath: "./assets/garment-olive-jacket.jpg",
  },
  {
    id: "ivory-trench",
    sku: "FL-TRN-03",
    name: "Minimalist Cropped Trench Coat",
    brand: "Maison Sol",
    priceUsd: 290,
    category: "Tailored Coat",
    fabric: "Water-Repellent Gabardine · Low Stretch",
    fitProfile: "structured",
    baselineReturnPct: 38,
    clothsyTitle: "Structured ivory cream minimalist cropped trench coat with lapel collar",
    imagePath: "./assets/garment-ivory-trench.jpg",
  },
  {
    id: "terracotta-knit",
    sku: "FL-KNT-04",
    name: "Ribbed Merino Wool Polo Knit",
    brand: "Vela Knitwear",
    priceUsd: 142,
    category: "Knitwear Top",
    fabric: "Extra-Fine Merino · High Stretch",
    fitProfile: "knit",
    baselineReturnPct: 22,
    clothsyTitle: "Terracotta rust ribbed merino wool knit polo sweater",
    imagePath: "./assets/garment-terracotta-knit.jpg",
  },
];

const SIZE_ORDER = ["XS", "S", "M", "L", "XL", "XXL"];

export function buildClothsyTitle(name, category = "", fabric = "") {
  const parts = [name, category, fabric]
    .map((s) => String(s || "").trim())
    .filter(Boolean);
  return parts.join(" — ").slice(0, 140);
}

export function recommendSizeAndFit({
  heightCm = 175,
  weightKg = 68,
  fitPreference = "regular",
  garment = GARMENT_CATALOG[0],
  hasLiveTryOn = false,
}) {
  const h = Math.max(145, Math.min(210, Number(heightCm) || 175));
  const w = Math.max(40, Math.min(140, Number(weightKg) || 68));
  const heightM = h / 100;
  const bmi = w / (heightM * heightM);

  // 基础尺码索引（综合身高与 BMI）
  let idx = 2; // M
  const score = (h - 160) * 0.055 + (bmi - 19) * 0.24;
  if (score < 0.6) idx = 0; // XS
  else if (score < 1.5) idx = 1; // S
  else if (score < 2.5) idx = 2; // M
  else if (score < 3.5) idx = 3; // L
  else if (score < 4.5) idx = 4; // XL
  else idx = 5; // XXL

  // 根据偏好与版型微调
  const pref = String(fitPreference || "regular").toLowerCase();
  if (pref === "relaxed" && garment.fitProfile === "structured") {
    idx = Math.min(SIZE_ORDER.length - 1, idx + 1);
  } else if (pref === "slim" && garment.fitProfile === "relaxed") {
    idx = Math.max(0, idx - 1);
  }

  const recommendedSize = SIZE_ORDER[idx];
  const baseConfidence = garment.fitProfile === "knit" ? 84 : 78;
  const confidencePct = Math.min(97, baseConfidence + (hasLiveTryOn ? 13 : 0));

  const baselineReturnRatePct = Number(garment.baselineReturnPct || 30);
  const reductionFactor = hasLiveTryOn ? 0.42 : 0.18;
  const postTryOnReturnRatePct = Math.max(
    8,
    Math.round(baselineReturnRatePct * (1 - reductionFactor))
  );
  const returnRiskDropPct = baselineReturnRatePct - postTryOnReturnRatePct;

  // 电商退货逆向物流成本按每单 $18 估算（含运费、质检与再上架）
  const avgReturnHandlingCostUsd = 18;
  const savedReturnsPer1k = Math.round((returnRiskDropPct / 100) * 1000);
  const estimatedSavingsPer1kOrdersUsd = savedReturnsPer1k * avgReturnHandlingCostUsd;

  const shoulderFit =
    garment.fitProfile === "structured"
      ? "Crisp shoulder seam alignment"
      : garment.fitProfile === "relaxed"
      ? "Slightly dropped shoulder drape"
      : "Adaptive ribbed shoulder contour";

  const chestEaseLabel =
    pref === "slim"
      ? "Tailored close cut (+3 cm ease)"
      : pref === "relaxed"
      ? "Easy layering room (+9 cm ease)"
      : "Balanced everyday cut (+6 cm ease)";

  const lengthNote =
    h >= 182
      ? "Hits cleanly at mid-hip; sleeves recommended in Regular/Long"
      : h <= 164
      ? "Cropped/balanced proportion visually elongates silhouette"
      : "Standard torso length with clean hem break";

  return {
    recommendedSize,
    bmi: Number(bmi.toFixed(1)),
    confidencePct,
    shoulderFit,
    chestEaseLabel,
    lengthNote,
    baselineReturnRatePct,
    postTryOnReturnRatePct,
    returnRiskDropPct,
    estimatedSavingsPer1kOrdersUsd,
  };
}

export function computeIdempotencyKey(personKey, garmentKey, title) {
  // 确定性 FNV-1a 64-bit 风格哈希，生成短小稳定的幂等键
  const raw = `${personKey}|${garmentKey}|${title}`;
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < raw.length; i++) {
    const ch = raw.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193);
    h2 = Math.imul(h2 ^ (ch + i), 0x85ebca6b);
  }
  const hex1 = (h1 >>> 0).toString(16).padStart(8, "0");
  const hex2 = (h2 >>> 0).toString(16).padStart(8, "0");
  return `fitlens-${hex1}-${hex2}`;
}

export function summarizeLatencyMetrics({
  compressMs = 0,
  uploadMs = 0,
  submitMs = 0,
  inferenceMs = 0,
  totalMs = 0,
}) {
  const total = Math.max(totalMs, compressMs + uploadMs + submitMs + inferenceMs);
  let tier = "Optimal";
  if (total > 0 && total <= 15000) tier = "Ultra-Fast";
  else if (total > 35000) tier = "High-Res Queue";
  return {
    compressMs: Math.round(compressMs),
    uploadMs: Math.round(uploadMs),
    submitMs: Math.round(submitMs),
    inferenceMs: Math.round(inferenceMs),
    totalMs: Math.round(total),
    totalSec: Number((total / 1000).toFixed(1)),
    tier,
  };
}
