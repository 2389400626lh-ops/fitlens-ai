// 服务端代理：上传人物或服装图片至 Clothsy AI（24h 有效期，免费不扣额度）
const CLOTHSY_BASE = "https://api.clothsyai.fabricvton.com/api/v1";
const MAX_BYTES = 4 * 1024 * 1024;
const ALLOWED_TYPES = new Set(["image/jpeg", "image/png", "image/jpg"]);

function getApiKey(req) {
  const custom = req?.headers?.get?.("x-clothsy-api-key")?.trim();
  if (custom && custom.startsWith("clothsy_")) return custom;
  if (typeof globalThis.Netlify !== "undefined" && globalThis.Netlify?.env?.get) {
    return globalThis.Netlify.env.get("CLOTHSY_API_KEY") || "";
  }
  return process.env.CLOTHSY_API_KEY || "";
}

export default async (req) => {
  if (req.method !== "POST") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const apiKey = getApiKey(req);
  if (!apiKey) {
    return Response.json(
      { error: "Server CLOTHSY_API_KEY is not configured." },
      { status: 503 }
    );
  }

  try {
    const incoming = await req.formData();
    const file = incoming.get("file");
    if (!file || typeof file === "string") {
      return Response.json({ error: "Missing image file field." }, { status: 400 });
    }

    if (file.size > MAX_BYTES) {
      return Response.json(
        { error: "Image exceeds Clothsy AI 4 MB limit." },
        { status: 413 }
      );
    }

    const mime = (file.type || "").toLowerCase();
    if (mime && !ALLOWED_TYPES.has(mime)) {
      return Response.json(
        { error: "Only JPEG and PNG images are supported by Clothsy AI." },
        { status: 415 }
      );
    }

    const outbound = new FormData();
    outbound.append("file", file, file.name || "upload.jpg");

    const startedAt = Date.now();
    const upstream = await fetch(`${CLOTHSY_BASE}/images`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
      body: outbound,
    });
    const uploadLatencyMs = Date.now() - startedAt;

    const payload = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return Response.json(
        {
          error: payload.message || payload.error || `Clothsy image upload failed (${upstream.status})`,
          status: upstream.status,
          retryAfter: upstream.headers.get("retry-after") || null,
        },
        { status: upstream.status }
      );
    }

    return Response.json({
      id: payload.id,
      expiresAt: payload.expiresAt || null,
      uploadLatencyMs,
    });
  } catch (err) {
    return Response.json(
      { error: err?.message || "Unexpected upload error." },
      { status: 500 }
    );
  }
};

export const config = {
  path: "/api/clothsy/upload",
  method: ["POST"],
};
