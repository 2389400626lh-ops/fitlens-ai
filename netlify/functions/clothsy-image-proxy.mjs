// 同源图片代理：仅放行 Clothsy AI 结果图域名，避免前端 Canvas 导出 PNG 卡片时触发跨域污染
const ALLOWED_PREFIX = "https://api.clothsyai.fabricvton.com/";

export function isAllowedClothsyImageUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || ""));
    return (
      parsed.protocol === "https:" &&
      parsed.hostname === "api.clothsyai.fabricvton.com" &&
      parsed.pathname.startsWith("/i/")
    );
  } catch {
    return false;
  }
}

export default async (req) => {
  if (req.method !== "GET") {
    return Response.json({ error: "Method not allowed" }, { status: 405 });
  }

  const reqUrl = new URL(req.url);
  const target = reqUrl.searchParams.get("url") || "";
  if (!target.startsWith(ALLOWED_PREFIX) || !isAllowedClothsyImageUrl(target)) {
    return Response.json(
      { error: "Only official Clothsy AI result image URLs are allowed." },
      { status: 400 }
    );
  }

  try {
    const upstream = await fetch(target);
    if (!upstream.ok) {
      return Response.json(
        { error: `Upstream image fetch failed (${upstream.status})` },
        { status: upstream.status }
      );
    }
    const contentType = upstream.headers.get("content-type") || "image/jpeg";
    const buf = await upstream.arrayBuffer();
    return new Response(buf, {
      status: 200,
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=3600",
      },
    });
  } catch (err) {
    return Response.json(
      { error: err?.message || "Image proxy error." },
      { status: 500 }
    );
  }
};

export const config = {
  path: "/api/clothsy/image",
  method: ["GET"],
};
