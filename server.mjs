// 本地开发与测试服务器：复用与 Netlify Functions 完全一致的 4 个服务端处理函数
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import uploadHandler from "./netlify/functions/clothsy-upload.mjs";
import tryonHandler from "./netlify/functions/clothsy-tryon.mjs";
import statusHandler from "./netlify/functions/clothsy-status.mjs";
import imageProxyHandler from "./netlify/functions/clothsy-image-proxy.mjs";
import healthHandler from "./netlify/functions/health.mjs";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, "public");

// 加载本地 .env 文件（仅本地开发用，绝不提交到 Git）
const envPath = path.join(__dirname, ".env");
if (fs.existsSync(envPath)) {
  for (const line of fs.readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq > 0) {
      const key = trimmed.slice(0, eq).trim();
      const val = trimmed.slice(eq + 1).trim();
      if (!process.env[key]) process.env[key] = val;
    }
  }
}

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
};

async function nodeReqToWebReq(req) {
  const url = `http://${req.headers.host || "127.0.0.1:8787"}${req.url}`;
  const headers = new Headers();
  for (const [k, v] of Object.entries(req.headers)) {
    if (Array.isArray(v)) headers.set(k, v.join(", "));
    else if (v !== undefined) headers.set(k, v);
  }
  const init = { method: req.method, headers };
  if (req.method !== "GET" && req.method !== "HEAD") {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    init.body = Buffer.concat(chunks);
  }
  return new Request(url, init);
}

async function sendWebRes(res, webRes) {
  res.statusCode = webRes.status;
  webRes.headers.forEach((value, key) => res.setHeader(key, value));
  const buf = Buffer.from(await webRes.arrayBuffer());
  res.end(buf);
}

const server = http.createServer(async (req, res) => {
  try {
    const parsed = new URL(req.url || "/", `http://${req.headers.host || "127.0.0.1:8787"}`);
    const pathname = parsed.pathname;

    if (pathname === "/api/health") {
      return await sendWebRes(res, await healthHandler(await nodeReqToWebReq(req)));
    }
    if (pathname === "/api/clothsy/upload") {
      return await sendWebRes(res, await uploadHandler(await nodeReqToWebReq(req)));
    }
    if (pathname === "/api/clothsy/tryon") {
      return await sendWebRes(res, await tryonHandler(await nodeReqToWebReq(req)));
    }
    if (pathname === "/api/clothsy/image") {
      return await sendWebRes(res, await imageProxyHandler(await nodeReqToWebReq(req)));
    }
    if (pathname.startsWith("/api/clothsy/status/")) {
      const id = pathname.slice("/api/clothsy/status/".length);
      return await sendWebRes(
        res,
        await statusHandler(await nodeReqToWebReq(req), { params: { id } })
      );
    }

    // 静态资源服务
    let filePath = path.join(PUBLIC_DIR, pathname === "/" ? "index.html" : pathname);
    filePath = path.normalize(filePath);
    if (!filePath.startsWith(PUBLIC_DIR) || !fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
      res.statusCode = 404;
      res.end("Not Found");
      return;
    }

    const ext = path.extname(filePath).toLowerCase();
    res.setHeader("Content-Type", MIME_TYPES[ext] || "application/octet-stream");
    fs.createReadStream(filePath).pipe(res);
  } catch (err) {
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ error: err?.message || "Internal server error" }));
  }
});

const PORT = Number(process.env.PORT || 8787);
server.listen(PORT, "127.0.0.1", () => {
  console.log(`FitLens AI dev server running at http://127.0.0.1:${PORT}`);
});
