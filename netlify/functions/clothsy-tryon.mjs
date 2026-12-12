// 服务端代理：发起 Clothsy AI 异步虚拟试衣任务（强制校验用户成人授权与幂等键）
const CLOTHSY_BASE = "https://api.clothsyai.fabricvton.com/api/v1";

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
    const body = await req.json();
    if (body?.consent !== true) {
      return Response.json(
        { error: "Explicit adult photo consent (consent: true) is required." },
        { status: 400 }
      );
    }

    const hasPerson = Boolean(body.personImageId) !== Boolean(body.personImageUrl);
    const hasGarment = Boolean(body.garmentImageId) !== Boolean(body.garmentImageUrl);
    if (!hasPerson || !hasGarment) {
      return Response.json(
        { error: "Provide exactly one person source (Id or Url) and one garment source (Id or Url)." },
        { status: 400 }
      );
    }

    const requestBody = {
      consent: true,
      ...(body.personImageId
        ? { personImageId: body.personImageId }
        : { personImageUrl: body.personImageUrl }),
      ...(body.garmentImageId
        ? { garmentImageId: body.garmentImageId }
        : { garmentImageUrl: body.garmentImageUrl }),
      ...(body.title ? { title: String(body.title).slice(0, 140) } : {}),
    };

    const headers = {
      Authorization: `Bearer ${apiKey}`,
      "Content-Type": "application/json",
    };
    if (body.idempotencyKey) {
      headers["Idempotency-Key"] = String(body.idempotencyKey).slice(0, 128);
    }

    const startedAt = Date.now();
    const upstream = await fetch(`${CLOTHSY_BASE}/tryons`, {
      method: "POST",
      headers,
      body: JSON.stringify(requestBody),
    });
    const submitLatencyMs = Date.now() - startedAt;

    const payload = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return Response.json(
        {
          error: payload.message || payload.error || `Clothsy try-on request failed (${upstream.status})`,
          status: upstream.status,
          retryAfter: upstream.headers.get("retry-after") || null,
        },
        { status: upstream.status }
      );
    }

    return Response.json({
      id: payload.id,
      status: payload.status || "pending",
      pollUrl: payload.pollUrl || `/api/v1/tryons/${payload.id}`,
      submitLatencyMs,
    });
  } catch (err) {
    return Response.json(
      { error: err?.message || "Unexpected try-on creation error." },
      { status: 500 }
    );
  }
};

export const config = {
  path: "/api/clothsy/tryon",
  method: ["POST"],
};
