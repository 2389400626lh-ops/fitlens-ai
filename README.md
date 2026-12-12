# FitLens AI — Try-On Commerce & Return-Risk Copilot

**Built for HackTheFashion Global'26 (Track 1: Try-On Commerce)**  
Powered by the **Clothsy AI Virtual Try-On API v1**.

## Why FitLens AI?
Fashion e-commerce suffers from 22%–38% return rates driven primarily by fit and silhouette uncertainty. **FitLens AI** goes far beyond a thin 1-API-call wrapper by combining **live Clothsy AI virtual try-on** with an engineering-grade latency pipeline, intelligent sizing, and return-risk ROI telemetry:

- **Secure Server-Side Clothsy AI Proxy (Netlify Functions)**:
  - `POST /api/clothsy/upload` → `POST /api/v1/images` (24h ephemeral uploads, zero credit cost)
  - `POST /api/clothsy/tryon` → `POST /api/v1/tryons` (enforces `consent: true`, structured `title` garment hints, and deterministic `Idempotency-Key` deduplication)
  - `GET /api/clothsy/status/:id` → `GET /api/v1/tryons/{id}` (async 2.5s polling with `429 Retry-After` handling)
  - `CLOTHSY_API_KEY` is stored strictly server-side — never exposed in client JS or Git.
- **Pre-Flight Image Optimization & Live Latency HUD**:
  - Automatically resizes and compresses user uploads to crisp `< 1.8 MB` JPEGs in-browser before uploading to minimize Clothsy upload and end-to-end latency.
  - Displays millisecond telemetry (`Pre-Flight`, `Clothsy Upload`, `AI Inference`, `Total Latency`).
- **Interactive Before/After Split-Slider & Multi-Look Decision Tray**:
  - Drag or keyboard-navigate between original and Clothsy AI try-on output.
  - Pin up to 3 outfits side-by-side in the **Decision Tray** and export a **1080×600 PNG Fit Card** with AI-generated disclosure.
- **Fit & Return-Risk Copilot**:
  - Recommends size (`XS`–`XXL`), shoulder/chest/length notes, and estimates reverse-logistics savings per 1,000 orders.
- **Responsible AI & Image Safety**:
  - Explicit adult (18+) consent toggle (`consent: true`), no minors, and prominent **"AI-Generated Virtual Try-On · Powered by Clothsy AI"** disclosures on both the interactive stage and exported PNG cards.

## Local Development & Testing

```bash
# 1. Configure your server-side Clothsy API key
cp .env.example .env
# Edit .env and set CLOTHSY_API_KEY=clothsy_live_...

# 2. Run unit tests (Node 18+, zero external dependencies)
npm test

# 3. Start local full-stack server (serves public/ + /api/clothsy/*)
npm run dev
# Open http://127.0.0.1:8787
```

## Architecture
- `public/index.html`, `public/styles.css`, `public/app.mjs` — Editorial dark-mode studio UI, client-side JPEG optimizer, split-slider, decision tray, and 1080×600 PNG card exporter.
- `public/fit-engine.mjs` — Pure sizing, return-risk ROI, garment title enrichment, and deterministic idempotency-key module.
- `netlify/functions/` — Production serverless proxy functions (`clothsy-upload.mjs`, `clothsy-tryon.mjs`, `clothsy-status.mjs`, `health.mjs`).
- `tests/fit-engine.test.mjs` — Automated Node test suite (`node --test "tests/*.test.mjs"`).

## License
MIT
