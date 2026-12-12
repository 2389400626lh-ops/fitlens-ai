import test from "node:test";
import assert from "node:assert/strict";
import {
  GARMENT_CATALOG,
  buildClothsyTitle,
  recommendSizeAndFit,
  computeIdempotencyKey,
  summarizeLatencyMetrics,
} from "../public/fit-engine.mjs";
import { isAllowedClothsyImageUrl } from "../netlify/functions/clothsy-image-proxy.mjs";

test("recommendSizeAndFit boosts confidence and cuts return risk when live Clothsy try-on is verified", () => {
  const blazer = GARMENT_CATALOG[0];
  const before = recommendSizeAndFit({
    heightCm: 178,
    weightKg: 72,
    fitPreference: "regular",
    garment: blazer,
    hasLiveTryOn: false,
  });
  const after = recommendSizeAndFit({
    heightCm: 178,
    weightKg: 72,
    fitPreference: "regular",
    garment: blazer,
    hasLiveTryOn: true,
  });

  assert.equal(after.recommendedSize, "M");
  assert.ok(after.confidencePct > before.confidencePct);
  assert.ok(after.postTryOnReturnRatePct < before.postTryOnReturnRatePct);
  assert.ok(after.estimatedSavingsPer1kOrdersUsd > before.estimatedSavingsPer1kOrdersUsd);
});

test("recommendSizeAndFit adjusts size up for relaxed preference on structured garments", () => {
  const coat = GARMENT_CATALOG[2];
  const regular = recommendSizeAndFit({
    heightCm: 168,
    weightKg: 58,
    fitPreference: "regular",
    garment: coat,
  });
  const relaxed = recommendSizeAndFit({
    heightCm: 168,
    weightKg: 58,
    fitPreference: "relaxed",
    garment: coat,
  });
  assert.notEqual(regular.recommendedSize, relaxed.recommendedSize);
});

test("computeIdempotencyKey is deterministic and sensitive to garment/title changes", () => {
  const k1 = computeIdempotencyKey("model-alex", "navy-blazer", "Navy wool blazer");
  const k2 = computeIdempotencyKey("model-alex", "navy-blazer", "Navy wool blazer");
  const k3 = computeIdempotencyKey("model-alex", "olive-jacket", "Olive overshirt");
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
  assert.match(k1, /^fitlens-[0-9a-f]{8}-[0-9a-f]{8}$/);
});

test("buildClothsyTitle caps length at 140 chars and joins non-empty parts", () => {
  const title = buildClothsyTitle("A".repeat(120), "Outerwear", "100% Wool");
  assert.ok(title.length <= 140);
  assert.ok(title.includes("Outerwear"));
});

test("summarizeLatencyMetrics classifies speed tiers accurately", () => {
  const fast = summarizeLatencyMetrics({ compressMs: 85, uploadMs: 620, submitMs: 310, inferenceMs: 11200 });
  assert.equal(fast.tier, "Ultra-Fast");
  assert.equal(fast.totalSec, 12.2);
});

test("isAllowedClothsyImageUrl strictly allowlists official Clothsy result URLs only", () => {
  assert.equal(isAllowedClothsyImageUrl("https://api.clothsyai.fabricvton.com/i/abc123.jpg"), true);
  assert.equal(isAllowedClothsyImageUrl("https://evil.example.com/i/abc123.jpg"), false);
  assert.equal(isAllowedClothsyImageUrl("http://127.0.0.1/i/abc123.jpg"), false);
  assert.equal(isAllowedClothsyImageUrl("https://api.clothsyai.fabricvton.com/api/v1/tryons"), false);
});
