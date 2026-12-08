#!/usr/bin/env node
/**
 * geonGraph Board — Loopback-Only Local HTTP Web Bridge
 *
 * Allows opening the exact same single-file dist/app.html UI (RPG Village + Work Queue +
 * PM/Leader/Watch/Intervene Board) inside VS Code Simple Browser or any local browser
 * with zero AI token/credit cost and live 3-second polling.
 *
 * Security boundaries:
 *  - Strictly binds to 127.0.0.1 only (never 0.0.0.0)
 *  - GET /api/file reuses readVillageFileSafe (path-traversal defense + secret redaction)
 *  - POST /api/command requires loopback Host + X-GeonGraph-Client: web-bridge header
 *    and delegates exclusively to append-only inbox/CMD-*.yml handler (never mutates status.yml/board.yml)
 */
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  collectTaskSnapshot,
  exitCodeToHttpStatus,
  handleSubmitPmCommand,
  readAppHtmlFresh,
  readBoardGitDiff,
  readBoardGitStatus,
  readBoardLiveRoster,
  resolveTargetTask,
} from "./index.mjs";
import {
  computeAllowedVillageRoots,
  readVillageFileSafe,
} from "./village.mjs";
import {
  deletePlatformTarget,
  loadPlatformTargets,
  savePlatformTarget,
} from "./targets.mjs";
import { seedGitStatusCache } from "./git-status.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, "..");

const BIND_HOST = "127.0.0.1";
const DEFAULT_PORT = 4317;
const MAX_BODY_BYTES = 64 * 1024;

export function hydrateEnvFromMcpConfig() {
  try {
    const cfgPath = path.join(PLUGIN_ROOT, "mcp_config.json");
    if (!fs.existsSync(cfgPath)) return;
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    const envDefaults = cfg?.mcpServers?.["geongraph-board"]?.env || {};
    for (const [k, v] of Object.entries(envDefaults)) {
      if (process.env[k] === undefined && typeof v === "string") {
        process.env[k] = v;
      }
    }
  } catch {
    // Ignore config read errors; rely on existing process.env
  }
}

function parsePort(argv = process.argv.slice(2)) {
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--port" && argv[i + 1] !== undefined) {
      const n = Number.parseInt(argv[i + 1], 10);
      if (Number.isInteger(n) && n >= 0 && n <= 65535) return n;
    }
    if (argv[i].startsWith("--port=")) {
      const n = Number.parseInt(argv[i].slice("--port=".length), 10);
      if (Number.isInteger(n) && n >= 0 && n <= 65535) return n;
    }
  }
  if (process.env.GEONGRAPH_BOARD_PORT !== undefined) {
    const n = Number.parseInt(process.env.GEONGRAPH_BOARD_PORT, 10);
    if (Number.isInteger(n) && n >= 0 && n <= 65535) return n;
  }
  return DEFAULT_PORT;
}

function sendJson(res, statusCode, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(statusCode, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });
  res.end(body);
}

function isLoopbackHostHeader(hostHeader) {
  if (typeof hostHeader !== "string" || !hostHeader.trim()) return false;
  const h = hostHeader.trim().toLowerCase();
  return /^(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(h);
}

function isAllowedOriginHeader(originHeader) {
  if (!originHeader) return true;
  const o = String(originHeader).trim().toLowerCase();
  return (
    /^https?:\/\/(?:127\.0\.0\.1|localhost)(?::\d{1,5})?$/.test(o) ||
    o.startsWith("vscode-webview://")
  );
}

function readJsonBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on("data", (chunk) => {
      total += chunk.length;
      if (total > MAX_BODY_BYTES) {
        reject(new Error("Request body too large"));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => {
      try {
        const raw = Buffer.concat(chunks).toString("utf8").trim();
        const parsed = raw ? JSON.parse(raw) : {};
        resolve(parsed);
      } catch {
        reject(new Error("Invalid JSON body"));
      }
    });
    req.on("error", reject);
  });
}

export function createWebBridgeServer(getActualPort) {
  return http.createServer(async (req, res) => {
    try {
      const reqUrl = new URL(req.url || "/", `http://${BIND_HOST}`);
      const pathname = reqUrl.pathname;
      const method = (req.method || "GET").toUpperCase();

      if (method === "GET" && (pathname === "/" || pathname === "/index.html")) {
        const htmlRaw = readAppHtmlFresh();
        const metaTag = '  <meta name="geongraph-transport" content="web-bridge" />\n';
        const html = htmlRaw.includes("<head>")
          ? htmlRaw.replace("<head>", `<head>\n${metaTag}`)
          : `${metaTag}${htmlRaw}`;
        res.writeHead(200, {
          "Content-Type": "text/html; charset=utf-8",
          "Cache-Control": "no-store",
          "X-Content-Type-Options": "nosniff",
        });
        res.end(html);
        return;
      }

      if (method === "GET" && pathname === "/api/health") {
        sendJson(res, 200, {
          ok: true,
          mode: "web-bridge",
          host: BIND_HOST,
          port: getActualPort(),
        });
        return;
      }

      if (method === "GET" && pathname === "/api/snapshot") {
        const taskRoot = reqUrl.searchParams.get("task_root") || undefined;
        const taskId = reqUrl.searchParams.get("task_id") || undefined;
        const targetId = reqUrl.searchParams.get("target_id") || undefined;
        const conversationId = reqUrl.searchParams.get("conversation_id") || undefined;
        const resolved = resolveTargetTask({ task_root: taskRoot, task_id: taskId, target_id: targetId });
        const snapshot = collectTaskSnapshot(
          resolved.taskRoot,
          resolved.taskId,
          resolved.available,
          { conversationId, targetId: resolved.targetId }
        );
        sendJson(res, 200, snapshot);
        return;
      }

      if (method === "GET" && pathname === "/api/targets") {
        sendJson(res, 200, {
          ok: true,
          targets: loadPlatformTargets(process.env),
        });
        return;
      }

      if (method === "POST" && pathname === "/api/targets") {
        const hostHdr = req.headers.host;
        const clientHdr = req.headers["x-geongraph-client"];
        const originHdr = req.headers.origin;

        if (!isLoopbackHostHeader(hostHdr)) {
          sendJson(res, 403, { ok: false, error: "Forbidden: Host must be 127.0.0.1 or localhost." });
          return;
        }
        if (String(clientHdr || "").trim() !== "web-bridge") {
          sendJson(res, 403, { ok: false, error: "Forbidden: Missing required X-GeonGraph-Client: web-bridge header." });
          return;
        }
        if (!isAllowedOriginHeader(originHdr)) {
          sendJson(res, 403, { ok: false, error: "Forbidden: Cross-origin POST rejected." });
          return;
        }

        const body = await readJsonBody(req);
        if (body && body.op === "delete" && typeof body.id === "string") {
          const del = deletePlatformTarget(body.id, process.env);
          sendJson(res, del.ok ? 200 : 400, del);
          return;
        }
        const saved = savePlatformTarget(body, process.env);
        sendJson(res, saved.ok ? 200 : 400, saved);
        return;
      }

      if (method === "GET" && pathname === "/api/git-status") {
        const repoRoot = reqUrl.searchParams.get("repo_root") || undefined;
        const forceParam = reqUrl.searchParams.get("force");
        const force = forceParam === "1" || forceParam === "true";
        let result = readBoardGitStatus({ repo_root: repoRoot, force });

        // On Windows SMB shares where Samba vetoes `.git`, transparently ask peer Linux VM board (127.0.0.1:4318) on force=1
        if (
          process.platform === "win32" &&
          force &&
          (!result?.ok || result?.pmo_snapshot_path) &&
          !result?.forbidden
        ) {
          const peerBase = (process.env.HARNESS_VM_BOARD_URL || "http://127.0.0.1:4318").replace(/\/+$/, "");
          const isSelf = peerBase.endsWith(`:${getActualPort()}`);
          if (!isSelf && peerBase.startsWith("http://127.0.0.1:")) {
            try {
              const ctrl = new AbortController();
              const timer = setTimeout(() => ctrl.abort(), 8000);
              const peerResp = await fetch(`${peerBase}/api/git-status?force=1`, { signal: ctrl.signal });
              clearTimeout(timer);
              if (peerResp.ok) {
                const peerJson = await peerResp.json();
                if (peerJson && peerJson.ok) {
                  result = peerJson;
                  if (repoRoot || result.repo_root) {
                    seedGitStatusCache(repoRoot || result.repo_root, result);
                  }
                }
              }
            } catch {
              // Peer VM board unreachable (e.g. VM stopped) -> keep local fallback result without stalling
            }
          }
        }

        if (!result?.ok) {
          const status = result?.forbidden ? 403 : result?.offline ? 503 : 400;
          sendJson(res, status, result || { ok: false, error: "Git status unavailable" });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      if (method === "GET" && pathname === "/api/git-diff") {
        const repoRoot = reqUrl.searchParams.get("repo_root") || undefined;
        const repoName = reqUrl.searchParams.get("repo_name") || ". (super)";
        let result = readBoardGitDiff({ repo_root: repoRoot, repo_name: repoName });

        // On Windows SMB shares where Samba hides `.git`, transparently proxy to peer Linux VM board (127.0.0.1:4318)
        if (process.platform === "win32" && !result?.ok && !result?.forbidden) {
          const peerBase = (process.env.HARNESS_VM_BOARD_URL || "http://127.0.0.1:4318").replace(/\/+$/, "");
          const isSelf = peerBase.endsWith(`:${getActualPort()}`);
          if (!isSelf && peerBase.startsWith("http://127.0.0.1:")) {
            try {
              const ctrl = new AbortController();
              const timer = setTimeout(() => ctrl.abort(), 6000);
              const peerQs = new URLSearchParams({ repo_name: repoName });
              const peerResp = await fetch(`${peerBase}/api/git-diff?${peerQs.toString()}`, {
                signal: ctrl.signal,
              });
              clearTimeout(timer);
              const peerJson = await peerResp.json().catch(() => null);
              if (peerResp.ok && peerJson && peerJson.ok) {
                result = peerJson;
              } else if (peerResp.status === 403 && peerJson && peerJson.forbidden) {
                result = peerJson;
              }
            } catch {
              // Peer VM board unreachable -> graceful offline fallback
            }
          }
        }

        if (!result?.ok) {
          const status = result?.forbidden ? 403 : result?.offline ? 503 : 400;
          sendJson(res, status, result || { ok: false, error: "Git diff unavailable" });
          return;
        }
        sendJson(res, 200, result);
        return;
      }

      if (method === "GET" && pathname === "/api/roster") {
        const repoRoot = reqUrl.searchParams.get("repo_root") || undefined;
        const roster = readBoardLiveRoster({ repo_root: repoRoot });
        if (!roster?.ok) {
          const status = roster?.forbidden ? 403 : 400;
          sendJson(res, status, roster || { ok: false, error: "Roster unavailable" });
          return;
        }
        sendJson(res, 200, roster);
        return;
      }

      if (method === "GET" && pathname === "/api/file") {
        const filePath = reqUrl.searchParams.get("path") || "";
        const preview = readVillageFileSafe(filePath, computeAllowedVillageRoots());
        if (!preview.ok) {
          const status = /접근 차단/.test(preview.error || "") ? 403 : 400;
          sendJson(res, status, preview);
          return;
        }
        sendJson(res, 200, preview);
        return;
      }

      if (method === "POST" && pathname === "/api/command") {
        const hostHdr = req.headers.host;
        const clientHdr = req.headers["x-geongraph-client"];
        const originHdr = req.headers.origin;

        if (!isLoopbackHostHeader(hostHdr)) {
          sendJson(res, 403, { ok: false, error: "Forbidden: Host must be 127.0.0.1 or localhost." });
          return;
        }
        if (String(clientHdr || "").trim() !== "web-bridge") {
          sendJson(res, 403, { ok: false, error: "Forbidden: Missing required X-GeonGraph-Client: web-bridge header." });
          return;
        }
        if (!isAllowedOriginHeader(originHdr)) {
          sendJson(res, 403, { ok: false, error: "Forbidden: Cross-origin POST rejected." });
          return;
        }

        const body = await readJsonBody(req);
        const result = handleSubmitPmCommand(body);
        const payload = result.structuredContent || {
          ok: !result.isError,
          command_outcome: result.isError ? "runtime_error" : "published_only",
          command_id: null,
          published_path: null,
          reason: null,
          warnings: [],
          lease_epoch: null,
          dispatched: false,
          exit_code: result.isError ? 1 : 0,
        };
        if (result.isError) {
          const errMsg =
            payload.reason ||
            (result.content || []).map((c) => c.text).filter(Boolean).join(" ") ||
            "Command failed";
          const status = exitCodeToHttpStatus(payload.exit_code ?? 2);
          sendJson(res, status, { ...payload, ok: false, error: errMsg });
          return;
        }
        sendJson(res, 200, payload);
        return;
      }

      sendJson(res, 404, { ok: false, error: `Not found: ${method} ${pathname}` });
    } catch (err) {
      sendJson(res, 500, {
        ok: false,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  });
}

export function startWebBridge({ port = parsePort() } = {}) {
  hydrateEnvFromMcpConfig();
  let actualPort = port;
  const server = createWebBridgeServer(() => actualPort);

  return new Promise((resolve, reject) => {
    server.once("error", reject);
    server.listen(port, BIND_HOST, () => {
      const addr = server.address();
      actualPort = typeof addr === "object" && addr ? addr.port : port;
      resolve({
        server,
        host: BIND_HOST,
        port: actualPort,
        url: `http://${BIND_HOST}:${actualPort}/`,
      });
    });
  });
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntry) {
  startWebBridge()
    .then(({ url, port }) => {
      console.log(`[geongraph-board:web-bridge] Listening on ${url} (loopback-only, port=${port})`);
      // Lightweight 5-second zero-subprocess commit watcher: detects any new commit and auto-refreshes git status
      if (process.env.GEONGRAPH_GIT_WATCH !== "0") {
        setInterval(() => {
          try {
            readBoardGitStatus({ force: false });
          } catch {
            // Never crash web-bridge on background commit check
          }
        }, 5000).unref();
      }
    })
    .catch((err) => {
      console.error("[geongraph-board:web-bridge] Fatal startup error:", err);
      process.exit(1);
    });
}
