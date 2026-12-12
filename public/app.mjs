import {
  STUDIO_MODELS,
  GARMENT_CATALOG,
  buildClothsyTitle,
  recommendSizeAndFit,
  computeIdempotencyKey,
  summarizeLatencyMetrics,
} from "./fit-engine.mjs";

// 预先通过真实 Clothsy AI API 跑通并保存的示范结果（加载页面即展示真实效果，不重复扣额度）
let VERIFIED_SHOWCASE = {};

const CACHE_STORAGE_KEY = "fitlens_clothsy_cache_v1";
const CACHE_TTL_MS = 20 * 60 * 60 * 1000; // 20h（低于 Clothsy 结果图 24h 有效期）

function loadPersistedCache() {
  const map = new Map();
  try {
    const raw = localStorage.getItem(CACHE_STORAGE_KEY);
    if (!raw) return map;
    const parsed = JSON.parse(raw);
    const now = Date.now();
    for (const [k, v] of Object.entries(parsed)) {
      if (v && v.savedAt && now - v.savedAt < CACHE_TTL_MS && v.resultUrl) {
        map.set(k, v);
      }
    }
  } catch {
    // 忽略存储读取异常
  }
  return map;
}

function savePersistedCache(map) {
  try {
    const obj = {};
    for (const [k, v] of map.entries()) obj[k] = v;
    localStorage.setItem(CACHE_STORAGE_KEY, JSON.stringify(obj));
  } catch {
    // 忽略存储写入异常
  }
}

function toSafeRenderUrl(url) {
  if (typeof url === "string" && url.startsWith("https://api.clothsyai.fabricvton.com/i/")) {
    return `/api/clothsy/image?url=${encodeURIComponent(url)}`;
  }
  return url;
}

const state = {
  selectedModelId: STUDIO_MODELS[0].id,
  selectedGarmentId: GARMENT_CATALOG[0].id,
  customPerson: null, // { name, previewUrl, blob }
  customGarment: null, // { name, previewUrl, blob }
  activeResultUrl: null,
  activeJobId: null,
  activeSource: "verified", // "live" | "verified" | "preview"
  lastMetrics: null,
  resultCache: loadPersistedCache(), // idempotencyKey -> { resultUrl, jobId, metrics, savedAt }
  pinnedLooks: [],
  isRunning: false,
};

const els = {
  apiHealthBadge: document.getElementById("apiHealthBadge"),
  modelGrid: document.getElementById("modelGrid"),
  garmentGrid: document.getElementById("garmentGrid"),
  personFileInput: document.getElementById("personFileInput"),
  garmentFileInput: document.getElementById("garmentFileInput"),
  personUploadMeta: document.getElementById("personUploadMeta"),
  garmentUploadMeta: document.getElementById("garmentUploadMeta"),
  clothsyTitleInput: document.getElementById("clothsyTitleInput"),
  customKeyInput: document.getElementById("customKeyInput"),
  consentCheckbox: document.getElementById("consentCheckbox"),
  runTryOnBtn: document.getElementById("runTryOnBtn"),
  loadVerifiedBtn: document.getElementById("loadVerifiedBtn"),
  statusText: document.getElementById("statusText"),
  activePairSubtitle: document.getElementById("activePairSubtitle"),
  resultSourceBadge: document.getElementById("resultSourceBadge"),
  beforeImg: document.getElementById("beforeImg"),
  afterImg: document.getElementById("afterImg"),
  afterClip: document.getElementById("afterClip"),
  splitLine: document.getElementById("splitLine"),
  splitRange: document.getElementById("splitRange"),
  jobIdLabel: document.getElementById("jobIdLabel"),
  loadingOverlay: document.getElementById("loadingOverlay"),
  loadingStepTitle: document.getElementById("loadingStepTitle"),
  loadingStepSub: document.getElementById("loadingStepSub"),
  loadingProgressBar: document.getElementById("loadingProgressBar"),
  mCompress: document.getElementById("mCompress"),
  mUpload: document.getElementById("mUpload"),
  mInference: document.getElementById("mInference"),
  mTotal: document.getElementById("mTotal"),
  pinLookBtn: document.getElementById("pinLookBtn"),
  pinCount: document.getElementById("pinCount"),
  exportCardBtn: document.getElementById("exportCardBtn"),
  heightInput: document.getElementById("heightInput"),
  weightInput: document.getElementById("weightInput"),
  fitPrefSelect: document.getElementById("fitPrefSelect"),
  recSizeValue: document.getElementById("recSizeValue"),
  confidenceValue: document.getElementById("confidenceValue"),
  bmiNote: document.getElementById("bmiNote"),
  shoulderNote: document.getElementById("shoulderNote"),
  chestNote: document.getElementById("chestNote"),
  lengthNote: document.getElementById("lengthNote"),
  riskDropBadge: document.getElementById("riskDropBadge"),
  barBaseline: document.getElementById("barBaseline"),
  barPost: document.getElementById("barPost"),
  baselinePctText: document.getElementById("baselinePctText"),
  postPctText: document.getElementById("postPctText"),
  savingsUsd: document.getElementById("savingsUsd"),
  specBrand: document.getElementById("specBrand"),
  specPrice: document.getElementById("specPrice"),
  specFabric: document.getElementById("specFabric"),
  specIdem: document.getElementById("specIdem"),
  trayGrid: document.getElementById("trayGrid"),
  clearTrayBtn: document.getElementById("clearTrayBtn"),
};

function currentModel() {
  return STUDIO_MODELS.find((m) => m.id === state.selectedModelId) || STUDIO_MODELS[0];
}

function currentGarment() {
  return GARMENT_CATALOG.find((g) => g.id === state.selectedGarmentId) || GARMENT_CATALOG[0];
}

function activePersonUrl() {
  return state.customPerson ? state.customPerson.previewUrl : currentModel().imagePath;
}

function activePersonKey() {
  return state.customPerson ? `custom:${state.customPerson.name}` : currentModel().id;
}

function activeGarmentKey() {
  return state.customGarment ? `custom:${state.customGarment.name}` : currentGarment().id;
}

function activeTitle() {
  const manual = els.clothsyTitleInput.value.trim();
  if (manual) return manual.slice(0, 140);
  const g = currentGarment();
  return g.clothsyTitle || buildClothsyTitle(g.name, g.category, g.fabric);
}

// 前端自动压缩优化至 <= 1280px JPEG (< 1.8 MB)，降低 Clothsy 上传与推理延迟
async function compressImageToJpegBlob(sourceBlobOrUrl, maxEdge = 1280, quality = 0.88) {
  const startedAt = performance.now();
  let bitmap;
  if (typeof sourceBlobOrUrl === "string") {
    const res = await fetch(sourceBlobOrUrl);
    if (!res.ok) throw new Error(`Failed to load asset: ${sourceBlobOrUrl}`);
    const blob = await res.blob();
    bitmap = await createImageBitmap(blob);
  } else {
    bitmap = await createImageBitmap(sourceBlobOrUrl);
  }

  const scale = Math.min(1, maxEdge / Math.max(bitmap.width, bitmap.height));
  const w = Math.max(1, Math.round(bitmap.width * scale));
  const h = Math.max(1, Math.round(bitmap.height * scale));

  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(bitmap, 0, 0, w, h);
  bitmap.close?.();

  const outBlob = await new Promise((resolve) => canvas.toBlob(resolve, "image/jpeg", quality));
  return {
    blob: outBlob,
    width: w,
    height: h,
    compressMs: Math.round(performance.now() - startedAt),
  };
}

function renderCatalogs() {
  els.modelGrid.innerHTML = "";
  for (const m of STUDIO_MODELS) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `thumb-card ${!state.customPerson && state.selectedModelId === m.id ? "active" : ""}`;
    btn.innerHTML = `
      <img src="${m.imagePath}" alt="${m.name}" loading="lazy" />
      <div class="thumb-info">
        <div class="thumb-title">${m.name}</div>
        <div class="thumb-sub">${m.label}</div>
      </div>
    `;
    btn.addEventListener("click", () => {
      state.customPerson = null;
      state.selectedModelId = m.id;
      els.heightInput.value = String(m.defaultHeightCm);
      els.weightInput.value = String(m.defaultWeightKg);
      els.personUploadMeta.textContent = "Client-side resize & optimize for fastest Clothsy upload";
      renderCatalogs();
      syncPairView();
    });
    els.modelGrid.appendChild(btn);
  }

  els.garmentGrid.innerHTML = "";
  for (const g of GARMENT_CATALOG) {
    const btn = document.createElement("button");
    btn.type = "button";
    btn.className = `thumb-card ${!state.customGarment && state.selectedGarmentId === g.id ? "active" : ""}`;
    btn.innerHTML = `
      <img src="${g.imagePath}" alt="${g.name}" loading="lazy" />
      <div class="thumb-info">
        <div class="thumb-title">${g.name}</div>
        <div class="thumb-sub">$${g.priceUsd} · ${g.baselineReturnPct}% return</div>
      </div>
    `;
    btn.addEventListener("click", () => {
      state.customGarment = null;
      state.selectedGarmentId = g.id;
      els.clothsyTitleInput.value = g.clothsyTitle;
      els.garmentUploadMeta.textContent = "Flat-lay or product photo ≤ 4 MB";
      renderCatalogs();
      syncPairView();
    });
    els.garmentGrid.appendChild(btn);
  }
}

function updateSplit(pct) {
  const clamped = Math.max(5, Math.min(95, Number(pct) || 50));
  els.afterClip.style.clipPath = `inset(0 0 0 ${100 - clamped}%)`;
  els.splitLine.style.left = `${100 - clamped}%`;
}

function updateTelemetryUI(metrics) {
  if (!metrics) {
    els.mCompress.textContent = "--";
    els.mUpload.textContent = "--";
    els.mInference.textContent = "--";
    els.mTotal.textContent = "--";
    return;
  }
  els.mCompress.textContent = `${metrics.compressMs} ms`;
  els.mUpload.textContent = `${metrics.uploadMs} ms`;
  els.mInference.textContent = `${(metrics.inferenceMs / 1000).toFixed(1)} s`;
  els.mTotal.textContent = `${metrics.totalSec} s (${metrics.tier})`;
}

function updateCopilotUI() {
  const garment = currentGarment();
  const hasLiveTryOn = state.activeSource === "live" || state.activeSource === "verified";
  const fit = recommendSizeAndFit({
    heightCm: els.heightInput.value,
    weightKg: els.weightInput.value,
    fitPreference: els.fitPrefSelect.value,
    garment,
    hasLiveTryOn,
  });

  els.recSizeValue.textContent = fit.recommendedSize;
  els.confidenceValue.textContent = `${fit.confidencePct}%`;
  els.bmiNote.textContent = `BMI ${fit.bmi}`;
  els.shoulderNote.textContent = fit.shoulderFit;
  els.chestNote.textContent = fit.chestEaseLabel;
  els.lengthNote.textContent = fit.lengthNote;

  els.riskDropBadge.textContent = `-${fit.returnRiskDropPct} pts`;
  els.barBaseline.style.width = `${fit.baselineReturnRatePct}%`;
  els.barPost.style.width = `${fit.postTryOnReturnRatePct}%`;
  els.baselinePctText.textContent = `${fit.baselineReturnRatePct}%`;
  els.postPctText.textContent = `${fit.postTryOnReturnRatePct}%`;
  els.savingsUsd.textContent = `$${fit.estimatedSavingsPer1kOrdersUsd.toLocaleString()}`;

  els.specBrand.textContent = state.customGarment ? "Custom Upload" : garment.brand;
  els.specPrice.textContent = state.customGarment ? "Custom SKU" : `${garment.sku} · $${garment.priceUsd}`;
  els.specFabric.textContent = state.customGarment ? "User Garment Photo" : garment.fabric;
  els.specIdem.textContent = computeIdempotencyKey(activePersonKey(), activeGarmentKey(), activeTitle());
}

function syncPairView() {
  const personName = state.customPerson ? state.customPerson.name : currentModel().name;
  const garmentName = state.customGarment ? state.customGarment.name : currentGarment().name;
  els.activePairSubtitle.textContent = `${personName} × ${garmentName}`;
  els.beforeImg.src = activePersonUrl();

  const pairKey = `${activePersonKey()}::${activeGarmentKey()}`;
  const idemKey = computeIdempotencyKey(activePersonKey(), activeGarmentKey(), activeTitle());

  if (state.resultCache.has(idemKey)) {
    const cached = state.resultCache.get(idemKey);
    state.activeResultUrl = cached.resultUrl;
    state.activeJobId = cached.jobId;
    state.activeSource = "live";
    state.lastMetrics = cached.metrics;
    els.afterImg.src = cached.resultUrl;
    els.resultSourceBadge.textContent = "Live Clothsy AI (Cached)";
    els.jobIdLabel.textContent = `Job: ${cached.jobId.slice(0, 12)}…`;
    updateTelemetryUI(cached.metrics);
  } else if (VERIFIED_SHOWCASE[pairKey]) {
    const v = VERIFIED_SHOWCASE[pairKey];
    state.activeResultUrl = v.resultPath;
    state.activeJobId = v.jobId;
    state.activeSource = "verified";
    state.lastMetrics = v.metrics;
    els.afterImg.src = v.resultPath;
    els.resultSourceBadge.textContent = "Verified Clothsy AI Run";
    els.jobIdLabel.textContent = `Job: ${v.jobId.slice(0, 12)}…`;
    updateTelemetryUI(v.metrics);
  } else {
    state.activeResultUrl = activePersonUrl();
    state.activeJobId = null;
    state.activeSource = "preview";
    state.lastMetrics = null;
    els.afterImg.src = activePersonUrl();
    els.resultSourceBadge.textContent = "Ready for Live Try-On";
    els.jobIdLabel.textContent = "Click 'Run Live Clothsy Try-On'";
    updateTelemetryUI(null);
  }

  updateCopilotUI();
}

function buildCustomKeyHeaders(extra = {}) {
  const customKey = els.customKeyInput?.value?.trim();
  if (customKey && customKey.startsWith("clothsy_")) {
    return { ...extra, "X-Clothsy-Api-Key": customKey };
  }
  return { ...extra };
}

async function uploadToClothsy(blob, filename) {
  const form = new FormData();
  form.append("file", blob, filename);
  const res = await fetch("/api/clothsy/upload", {
    method: "POST",
    headers: buildCustomKeyHeaders(),
    body: form,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);
  return data;
}

async function runLiveTryOn() {
  if (state.isRunning) return;
  if (!els.consentCheckbox.checked) {
    els.statusText.textContent = "Please confirm adult photo consent before calling Clothsy AI.";
    return;
  }

  const title = activeTitle();
  const idemKey = computeIdempotencyKey(activePersonKey(), activeGarmentKey(), title);

  if (state.resultCache.has(idemKey)) {
    els.statusText.textContent = "Loaded instant cached Clothsy AI result (0 extra credits consumed).";
    syncPairView();
    return;
  }

  state.isRunning = true;
  els.runTryOnBtn.disabled = true;
  els.loadingOverlay.hidden = false;
  els.loadingProgressBar.style.width = "16%";
  els.loadingStepTitle.textContent = "Step 1/3 · Pre-flight Image Optimization";
  els.loadingStepSub.textContent = "Resizing & compressing to crisp JPEG (< 1.8 MB) for lowest latency";

  const totalStart = performance.now();
  try {
    const personSrc = state.customPerson ? state.customPerson.blob : currentModel().imagePath;
    const garmentSrc = state.customGarment ? state.customGarment.blob : currentGarment().imagePath;

    const [pOpt, gOpt] = await Promise.all([
      compressImageToJpegBlob(personSrc),
      compressImageToJpegBlob(garmentSrc),
    ]);
    const compressMs = pOpt.compressMs + gOpt.compressMs;

    els.loadingProgressBar.style.width = "38%";
    els.loadingStepTitle.textContent = "Step 2/3 · Uploading to Clothsy AI";
    els.loadingStepSub.textContent = `Person ${(pOpt.blob.size / 1024).toFixed(0)} KB · Garment ${(gOpt.blob.size / 1024).toFixed(0)} KB`;

    const [pUp, gUp] = await Promise.all([
      uploadToClothsy(pOpt.blob, "person.jpg"),
      uploadToClothsy(gOpt.blob, "garment.jpg"),
    ]);
    const uploadMs = Math.max(pUp.uploadLatencyMs || 0, gUp.uploadLatencyMs || 0);

    els.loadingProgressBar.style.width = "55%";
    els.loadingStepTitle.textContent = "Step 3/3 · Clothsy AI Virtual Try-On";
    els.loadingStepSub.textContent = `Sending Idempotency-Key ${idemKey} & polling async result...`;

    const createRes = await fetch("/api/clothsy/tryon", {
      method: "POST",
      headers: buildCustomKeyHeaders({ "Content-Type": "application/json" }),
      body: JSON.stringify({
        personImageId: pUp.id,
        garmentImageId: gUp.id,
        title,
        consent: true,
        idempotencyKey: idemKey,
      }),
    });
    const created = await createRes.json();
    if (!createRes.ok) throw new Error(created.error || `Try-on creation failed (${createRes.status})`);

    const pollStart = performance.now();
    let resultUrl = null;
    let attempts = 0;

    while (attempts < 45) {
      attempts += 1;
      await new Promise((r) => setTimeout(r, 2500));
      const pct = Math.min(92, 55 + attempts * 3);
      els.loadingProgressBar.style.width = `${pct}%`;

      const pollRes = await fetch(`/api/clothsy/status/${encodeURIComponent(created.id)}`, {
        headers: buildCustomKeyHeaders(),
      });
      const polled = await pollRes.json();
      if (!pollRes.ok) {
        if (pollRes.status === 429 && polled.retryAfter) {
          await new Promise((r) => setTimeout(r, Number(polled.retryAfter) * 1000));
          continue;
        }
        throw new Error(polled.error || `Polling failed (${pollRes.status})`);
      }

      if (polled.status === "success" && polled.resultUrl) {
        resultUrl = polled.resultUrl;
        break;
      }
      if (polled.status === "failed") {
        throw new Error(polled.message || "Clothsy try-on failed (credit refunded).");
      }
    }

    if (!resultUrl) throw new Error("Clothsy try-on timed out. Please try again.");

    const inferenceMs = performance.now() - pollStart;
    const totalMs = performance.now() - totalStart;
    const metrics = summarizeLatencyMetrics({
      compressMs,
      uploadMs,
      submitMs: created.submitLatencyMs || 0,
      inferenceMs,
      totalMs,
    });

    const safeUrl = toSafeRenderUrl(resultUrl);
    state.resultCache.set(idemKey, {
      resultUrl: safeUrl,
      jobId: created.id,
      metrics,
      savedAt: Date.now(),
    });
    savePersistedCache(state.resultCache);
    state.activeResultUrl = safeUrl;
    state.activeJobId = created.id;
    state.activeSource = "live";
    state.lastMetrics = metrics;

    els.afterImg.src = safeUrl;
    els.resultSourceBadge.textContent = "Live Clothsy AI Result";
    els.jobIdLabel.textContent = `Job: ${created.id.slice(0, 12)}…`;
    updateTelemetryUI(metrics);
    updateCopilotUI();
    els.loadingProgressBar.style.width = "100%";
    els.statusText.textContent = `Success! Live Clothsy AI try-on completed in ${metrics.totalSec}s (${metrics.tier}).`;
  } catch (err) {
    els.statusText.textContent = `Error: ${err.message}`;
  } finally {
    state.isRunning = false;
    els.runTryOnBtn.disabled = false;
    els.loadingOverlay.hidden = true;
  }
}

function renderTray() {
  els.pinCount.textContent = String(state.pinnedLooks.length);
  if (state.pinnedLooks.length === 0) {
    els.trayGrid.innerHTML = `<div class="tray-empty">No looks pinned yet. Run a Clothsy AI try-on (or view a verified showcase) and click <strong>Pin to Compare Tray</strong> to compare up to 3 outfits side-by-side.</div>`;
    return;
  }
  els.trayGrid.innerHTML = "";
  for (const item of state.pinnedLooks) {
    const card = document.createElement("article");
    card.className = "tray-card";
    card.innerHTML = `
      <img src="${item.resultUrl}" alt="${item.garmentName} try-on" />
      <div class="tray-card-body">
        <div class="thumb-title">${item.garmentName}</div>
        <div class="thumb-sub">${item.personName} · Size ${item.size} · ${item.confidencePct}% Fit Confidence</div>
        <div class="thumb-sub">Latency: ${item.latencyText} · ${item.priceText}</div>
      </div>
    `;
    els.trayGrid.appendChild(card);
  }
}

async function exportFitCardPng() {
  const canvas = document.createElement("canvas");
  canvas.width = 1080;
  canvas.height = 600;
  const ctx = canvas.getContext("2d");

  ctx.fillStyle = "#0b0d14";
  ctx.fillRect(0, 0, 1080, 600);

  ctx.strokeStyle = "rgba(229, 193, 123, 0.45)";
  ctx.lineWidth = 2;
  ctx.strokeRect(18, 18, 1044, 564);

  const loadImg = (src) =>
    new Promise((resolve) => {
      const img = new Image();
      img.crossOrigin = "anonymous";
      img.onload = () => resolve(img);
      img.onerror = () => resolve(null);
      img.src = src;
    });

  const [beforePic, afterPic] = await Promise.all([
    loadImg(els.beforeImg.src),
    loadImg(els.afterImg.src),
  ]);

  if (beforePic) ctx.drawImage(beforePic, 42, 74, 300, 400);
  if (afterPic) ctx.drawImage(afterPic, 366, 74, 300, 400);

  ctx.fillStyle = "#e5c17b";
  ctx.font = "700 26px Georgia, serif";
  ctx.fillText("FitLens AI · Verified Virtual Fit Card", 42, 54);

  ctx.fillStyle = "#f3f4f8";
  ctx.font = "700 24px sans-serif";
  ctx.fillText(currentGarment().name.slice(0, 26), 700, 120);

  ctx.fillStyle = "#98a2b3";
  ctx.font = "500 18px sans-serif";
  ctx.fillText(`Recommended Size: ${els.recSizeValue.textContent}`, 700, 175);
  ctx.fillText(`Fit Confidence: ${els.confidenceValue.textContent}`, 700, 215);
  ctx.fillText(`Return Risk Drop: ${els.riskDropBadge.textContent}`, 700, 255);
  ctx.fillText(`Retailer ROI / 1k Orders: ${els.savingsUsd.textContent}`, 700, 295);
  ctx.fillText(`Clothsy Latency: ${els.mTotal.textContent}`, 700, 335);

  ctx.fillStyle = "#38bdf8";
  ctx.font = "600 16px sans-serif";
  ctx.fillText("AI-Generated Virtual Try-On · Powered by Clothsy AI", 42, 542);
  ctx.fillStyle = "#98a2b3";
  ctx.fillText("HackTheFashion Global'26 · FitLens AI", 700, 542);

  const link = document.createElement("a");
  link.download = `fitlens-card-${currentGarment().id}.png`;
  link.href = canvas.toDataURL("image/png");
  link.click();
  els.statusText.textContent = "Exported 1080×600 PNG Fit Card with AI-generated disclosure.";
}

async function init() {
  // 加载预先实测保存的 Verified Clothsy 展示数据（若存在）
  try {
    const vRes = await fetch("./assets/verified-runs.json");
    if (vRes.ok) VERIFIED_SHOWCASE = await vRes.json();
  } catch {
    VERIFIED_SHOWCASE = {};
  }

  // 检查服务端代理健康状态
  try {
    const hRes = await fetch("/api/health");
    const health = await hRes.json();
    if (health.ok && health.liveKeyConfigured) {
      els.apiHealthBadge.innerHTML = `<span class="dot"></span> Clothsy AI Proxy Live`;
    } else {
      els.apiHealthBadge.innerHTML = `<span class="dot"></span> Proxy Ready (Configure Key)`;
    }
  } catch {
    els.apiHealthBadge.innerHTML = `<span class="dot"></span> Static Showcase Mode`;
  }

  els.clothsyTitleInput.value = GARMENT_CATALOG[0].clothsyTitle;
  renderCatalogs();
  updateSplit(els.splitRange.value);
  syncPairView();
  renderTray();

  els.splitRange.addEventListener("input", (e) => updateSplit(e.target.value));
  els.runTryOnBtn.addEventListener("click", runLiveTryOn);
  els.loadVerifiedBtn.addEventListener("click", () => {
    const keys = Object.keys(VERIFIED_SHOWCASE);
    if (keys.length > 0) {
      const [mId, gId] = keys[0].split("::");
      state.customPerson = null;
      state.customGarment = null;
      state.selectedModelId = mId;
      state.selectedGarmentId = gId;
      els.clothsyTitleInput.value = currentGarment().clothsyTitle;
      renderCatalogs();
      syncPairView();
      els.statusText.textContent = "Loaded verified live Clothsy AI run (0 extra credits used).";
    } else {
      els.statusText.textContent = "No pre-saved showcase yet — click Run Live Clothsy Try-On!";
    }
  });

  els.heightInput.addEventListener("input", updateCopilotUI);
  els.weightInput.addEventListener("input", updateCopilotUI);
  els.fitPrefSelect.addEventListener("change", updateCopilotUI);
  els.clothsyTitleInput.addEventListener("input", updateCopilotUI);

  els.personFileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    state.customPerson = {
      name: file.name.replace(/\.[^.]+$/, ""),
      previewUrl: URL.createObjectURL(file),
      blob: file,
    };
    els.personUploadMeta.textContent = `Loaded ${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
    renderCatalogs();
    syncPairView();
  });

  els.garmentFileInput.addEventListener("change", (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    state.customGarment = {
      name: file.name.replace(/\.[^.]+$/, ""),
      previewUrl: URL.createObjectURL(file),
      blob: file,
    };
    els.garmentUploadMeta.textContent = `Loaded ${file.name} (${(file.size / 1024).toFixed(0)} KB)`;
    renderCatalogs();
    syncPairView();
  });

  els.pinLookBtn.addEventListener("click", () => {
    if (!state.activeResultUrl) return;
    if (state.pinnedLooks.length >= 3) {
      els.statusText.textContent = "Decision Tray holds up to 3 looks. Clear tray to compare a new batch.";
      return;
    }
    state.pinnedLooks.push({
      personName: state.customPerson ? state.customPerson.name : currentModel().name,
      garmentName: state.customGarment ? state.customGarment.name : currentGarment().name,
      resultUrl: state.activeResultUrl,
      size: els.recSizeValue.textContent,
      confidencePct: els.confidenceValue.textContent.replace("%", ""),
      latencyText: els.mTotal.textContent,
      priceText: state.customGarment ? "Custom" : `$${currentGarment().priceUsd}`,
    });
    renderTray();
    els.statusText.textContent = `Pinned look (${state.pinnedLooks.length}/3) to Multi-Look Decision Tray.`;
  });

  els.clearTrayBtn.addEventListener("click", () => {
    state.pinnedLooks = [];
    renderTray();
  });

  els.exportCardBtn.addEventListener("click", exportFitCardPng);
}

init();
