// 本地卡牌渲染服务：静态托管 dist/，用常驻 Chromium 调用 /render.html。
// 只监听 127.0.0.1，不要暴露到公网。
/* global process, Buffer */
import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";

import { parseDraft } from "../src/parserNode.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROJECT_ROOT = path.resolve(__dirname, "..");
const DIST_DIR = path.resolve(process.env.STATIC_DIR || path.join(PROJECT_ROOT, "dist"));
const HOST = process.env.HOST || "127.0.0.1";
const PORT = Number(process.env.PORT || 8788);
const RENDER_URL = `http://127.0.0.1:${PORT}/render.html`;
const MAX_BODY_BYTES = 12 * 1024 * 1024;

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".svg": "image/svg+xml",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf"
};

function sendJson(res, status, payload) {
  const body = Buffer.from(JSON.stringify(payload), "utf8");
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Content-Length": body.length,
    "Cache-Control": "no-store"
  });
  res.end(body);
}

function httpError(message, status) {
  const error = new Error(message);
  error.status = status;
  return error;
}

function readBody(req, limit = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > limit) {
        reject(httpError("请求体过大", 413));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function parseOrThrow(draft) {
  try {
    return parseDraft(draft);
  } catch (error) {
    throw httpError(String(error), 422);
  }
}

function toRenderCard(body, contentType) {
  const text = body.toString("utf8").trim();
  if (!text) {
    throw httpError("缺少卡牌内容", 400);
  }

  if (contentType.includes("application/json")) {
    let payload;
    try {
      payload = JSON.parse(text);
    } catch {
      throw httpError("JSON 解析失败", 400);
    }

    if (typeof payload === "string") {
      return parseOrThrow(payload);
    }
    if (payload && typeof payload.draft === "string") {
      const card = parseOrThrow(payload.draft);
      return mergeExtras(card, payload);
    }
    if (payload && payload.card && typeof payload.card === "object") {
      return mergeExtras({ ...payload.card }, payload);
    }
    if (payload && typeof payload.name === "string") {
      return payload;
    }
    throw httpError("JSON 需要包含 draft 或 card 字段", 400);
  }

  // 其他类型（text/plain 等）直接当作文字稿
  return parseOrThrow(text);
}

function mergeExtras(card, payload) {
  if (payload.illustration) {
    card.illustration = payload.illustration;
  }
  if (payload.illustrationOptions) {
    card.illustrationOptions = payload.illustrationOptions;
  }
  if (payload.format) {
    card.format = payload.format;
  }
  return card;
}

async function serveStatic(req, res) {
  const url = new URL(req.url, `http://${req.headers.host || HOST}`);
  let pathname = decodeURIComponent(url.pathname);
  if (pathname === "/") {
    pathname = "/index.html";
  }

  const filePath = path.join(DIST_DIR, pathname);
  if (filePath !== DIST_DIR && !filePath.startsWith(DIST_DIR + path.sep)) {
    sendJson(res, 403, { error: "Forbidden" });
    return;
  }

  let stat;
  try {
    stat = await fsp.stat(filePath);
  } catch {
    sendJson(res, 404, { error: "Not Found" });
    return;
  }
  if (!stat.isFile()) {
    sendJson(res, 404, { error: "Not Found" });
    return;
  }

  res.writeHead(200, {
    "Content-Type": MIME_TYPES[path.extname(filePath).toLowerCase()] || "application/octet-stream",
    "Content-Length": stat.size,
    "Cache-Control": "no-cache"
  });
  if (req.method === "HEAD") {
    res.end();
    return;
  }
  fs.createReadStream(filePath).pipe(res);
}

let browser = null;
let context = null;
let page = null;

async function closeBrowser() {
  page = null;
  context = null;
  if (browser) {
    try {
      await browser.close();
    } catch {
      // 忽略关闭失败
    }
  }
  browser = null;
}

async function preparePage(target) {
  target.on("pageerror", (error) => console.error("[render-page]", error.message));
  await target.goto(RENDER_URL, { waitUntil: "load", timeout: 30000 });
  await target.waitForFunction("window.__cardRendererReady === true", null, { timeout: 30000 });
}

async function ensurePage() {
  if (!browser || !browser.isConnected()) {
    await closeBrowser();
    browser = await chromium.launch({ headless: true });
    context = await browser.newContext({
      viewport: { width: 1600, height: 1200 },
      deviceScaleFactor: 1,
      colorScheme: "light"
    });
    page = await context.newPage();
    await preparePage(page);
    return page;
  }

  if (!page || page.isClosed()) {
    page = await context.newPage();
    await preparePage(page);
  }
  return page;
}

//单页渲染必须串行，避免多个请求同时操作同一个 canvas
let queue = Promise.resolve();
function serialize(task) {
  const run = queue.then(task, task);
  queue = run.then(
    () => undefined,
    () => undefined
  );
  return run;
}

async function renderImage(card) {
  return serialize(async () => {
    const target = await ensurePage();
    try {
      const dataUrl = await target.evaluate((data) => window.renderCard(data), card);
      const match = /^data:([^;,]+);base64,(.+)$/s.exec(dataUrl || "");
      if (!match) {
        throw new Error("渲染结果格式异常");
      }
      return {
        mime: match[1],
        buffer: Buffer.from(match[2], "base64")
      };
    } catch (error) {
      //页面可能已崩溃，下次请求重新准备
      page = null;
      throw error;
    }
  });
}

const server = http.createServer(async (req, res) => {
  try {
    const url = new URL(req.url, `http://${req.headers.host || HOST}`);

    if (req.method === "GET" && url.pathname === "/health") {
      sendJson(res, 200, {
        ok: true,
        browser: Boolean(browser && browser.isConnected())
      });
      return;
    }

    if (req.method === "POST" && url.pathname === "/render") {
      const startedAt = Date.now();
      const body = await readBody(req);
      let card;
      try {
        card = toRenderCard(body, req.headers["content-type"] || "");
      } catch (error) {
        sendJson(res, error.status || 422, { error: error.message });
        return;
      }

      try {
        const { mime, buffer } = await renderImage(card);
        res.writeHead(200, {
          "Content-Type": mime,
          "Content-Length": buffer.length,
          "Cache-Control": "no-store",
          "X-Render-Ms": String(Date.now() - startedAt)
        });
        res.end(buffer);
      } catch (error) {
        console.error("[render]", error);
        sendJson(res, 500, { error: error instanceof Error ? error.message : String(error) });
      }
      return;
    }

    if (req.method === "GET" || req.method === "HEAD") {
      await serveStatic(req, res);
      return;
    }

    sendJson(res, 405, { error: "Method Not Allowed" });
  } catch (error) {
    console.error("[server]", error);
    if (!res.headersSent) {
      sendJson(res, 500, { error: "Internal Server Error" });
    } else {
      res.end();
    }
  }
});

if (!fs.existsSync(path.join(DIST_DIR, "render.html"))) {
  console.error(`[card-render] 未找到 ${path.join(DIST_DIR, "render.html")}`);
  console.error("[card-render] 请先在项目根目录执行 npm run build");
  process.exit(1);
}

server.listen(PORT, HOST, () => {
  console.log(`[card-render] listening on http://${HOST}:${PORT}`);
  console.log(`[card-render] static: ${DIST_DIR}`);
  console.log(`[card-render] POST /render  { "draft": "卡名\\n3/2/2 ~法师随从\\n描述" }`);
});

async function shutdown() {
  console.log("[card-render] shutting down");
  server.close();
  await closeBrowser();
  process.exit(0);
}
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
