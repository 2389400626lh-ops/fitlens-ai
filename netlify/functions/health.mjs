// 健康检查接口：仅返回服务端是否已配置 Clothsy API Key，绝不暴露密钥明文
function getApiKey() {
  if (typeof globalThis.Netlify !== "undefined" && globalThis.Netlify?.env?.get) {
    return globalThis.Netlify.env.get("CLOTHSY_API_KEY") || "";
  }
  return process.env.CLOTHSY_API_KEY || "";
}

export default async () => {
  return Response.json({
    ok: true,
    provider: "Clothsy AI Virtual Try-On API v1",
    liveKeyConfigured: Boolean(getApiKey()),
  });
};

export const config = {
  path: "/api/health",
  method: ["GET"],
};
