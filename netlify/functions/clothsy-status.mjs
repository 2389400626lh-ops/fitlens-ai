// 服务端代理：轮询 Clothsy AI 试衣任务状态并返回结果图链接
const CLOTHSY_BASE = "https://api.clothsyai.fabricvton.com/api/v1";

function getApiKey(req) {
  const custom = req?.headers?.get?.("x-clothsy-api-key")?.trim();
  if (custom && custom.startsWith("clothsy_")) return custom;
  if (typeof globalThis.Netlify !== "undefined" && globalThis.Netlify?.env?.get) {
    return globalThis.Netlify.env.get("CLOTHSY_API_KEY") || "";
  }
  return process.env.CLOTHSY_API_KEY || "";
}

export default async (req, context) => {
  if (req.method !== "GET") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const apiKey = getApiKey(req);
  if (!apiKey) {
    return Response.json(
      { error: "Server CLOTHSY_API_KEY is not configured." },
      { status: 503 }
    );
  }

  const id = context?.params?.id || new URL(req.url).pathname.split("/").pop();
  if (!id || !/^[a-zA-Z0-9_-]+$/.test(id)) {
    return Response.json({ error: "Invalid try-on job ID." }, { status: 400 });
  }

  try {
    const startedAt = Date.now();
    const upstream = await fetch(`${CLOTHSY_BASE}/tryons/${encodeURIComponent(id)}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${apiKey}`,
      },
    });
    const pollLatencyMs = Date.now() - startedAt;

    const payload = await upstream.json().catch(() => ({}));
    if (!upstream.ok) {
      return Response.json(
        {
          error: payload.message || payload.error || `Clothsy status poll failed (${upstream.status})`,
          status: upstream.status,
          retryAfter: upstream.headers.get("retry-after") || null,
        },
        { status: upstream.status }
      );
    }

    return Response.json({
      id: payload.id || id,
      status: payload.status || "pending",
      resultUrl: payload.resultUrl || null,
      message: payload.message || null,
      pollLatencyMs,
    });
  } catch (err) {
    return Response.json(
      { error: err?.message || "Unexpected status poll error." },
      { status: 500 }
    );
  }
};

export const config = {
  path: "/api/clothsy/status/:id",
  method: ["GET"],
};
