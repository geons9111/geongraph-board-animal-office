#!/usr/bin/env node
/**
 * Automated integration test for geonGraph Village (MCP + Work Queue + Security)
 * and Loopback Web Bridge (server/web-bridge.mjs).
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { redactSecrets, readVillageFileSafe } from "./village.mjs";
import { startWebBridge } from "./web-bridge.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, "..");

function loadOptionalMcpEnv() {
  const cfgPath = path.join(PLUGIN_ROOT, "mcp_config.json");
  if (!fs.existsSync(cfgPath)) return {};
  try {
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    return cfg?.mcpServers?.["geongraph-board"]?.env || {};
  } catch {
    return {};
  }
}

function createSyntheticVillageWorkspace() {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "gg-village-workspace-"));
  const winRoot = path.join(baseDir, "windows_workspace");
  const demoRoot = path.join(baseDir, "demo_task");
  const solRoot = path.join(baseDir, "sol");
  const brainRoot = path.join(baseDir, "brain");
  const winCfgDir = path.join(baseDir, "win_config");

  // 1. Live task awaiting PM review (Gate 3 PASS + verifying)
  const tReviewDir = path.join(winRoot, ".agents", ".tasks", "HRN-VILLAGE-REVIEW");
  fs.mkdirSync(path.join(tReviewDir, "assignments", "ASG-01"), { recursive: true });
  fs.mkdirSync(path.join(tReviewDir, "runs", "RUN-001"), { recursive: true });
  fs.writeFileSync(
    path.join(tReviewDir, "status.yml"),
    [
      "schema_version: '1.0'",
      "task_id: HRN-VILLAGE-REVIEW",
      "task_status: running",
      "request_version: 1",
      "updated_at: '2026-12-07T07:05:00Z'",
      "gate3_latest:",
      "  overall_status: pass",
      "  evidence_id: EV-VILLAGE-001",
      "assignments:",
      "  - assignment_id: ASG-01",
      "    status: verifying",
      "    plan_version: 1",
      "    runs_used: 1",
      "    max_runs: 4",
      "    active_run_id: null",
      "    latest_run_id: RUN-001",
    ].join("\n") + "\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(tReviewDir, "task-request.yml"),
    "schema_version: '1.0'\ntask_id: HRN-VILLAGE-REVIEW\npurpose: Verify RPG village review queue\nassignments:\n  - assignment_id: ASG-01\n    skill_name: village-builder\n    objective: Gate 3 PASS verification\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(tReviewDir, "assignments", "ASG-01", "board.yml"),
    "schema_version: '1.0'\nassignment_id: ASG-01\nleader_skill: village-builder\ndeclared_plan:\n  plan_version: 1\n  items: []\nobserved_actuals:\n  updated_by: pmo\n  items: []\nissues: []\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(tReviewDir, "runs", "RUN-001", "handoff.yml"),
    "member_agent: worker-01\nclaimed_status: completed\nsubmitted_at: '2026-12-07T07:04:00Z'\nsummary: Village verification run complete\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(tReviewDir, "events.jsonl"),
    JSON.stringify({
      seq: 1,
      ts: "2026-12-07T07:05:00Z",
      event_type: "gate3_passed",
      summary: "Gate 3 PASS recorded for HRN-VILLAGE-REVIEW",
    }) + "\n",
    "utf8"
  );

  // 2. Live closed task
  const tClosedDir = path.join(winRoot, ".agents", ".tasks", "HRN-VILLAGE-CLOSED");
  fs.mkdirSync(tClosedDir, { recursive: true });
  fs.writeFileSync(
    path.join(tClosedDir, "status.yml"),
    "schema_version: '1.0'\ntask_id: HRN-VILLAGE-CLOSED\ntask_status: completed\nrequest_version: 1\nupdated_at: '2026-12-07T06:30:00Z'\nassignments: []\n",
    "utf8"
  );

  // 3. Non-live Demo Fallback task
  const tDemoDir = path.join(demoRoot, ".agents", ".tasks", "HRN-DEMO-001");
  fs.mkdirSync(tDemoDir, { recursive: true });
  fs.writeFileSync(
    path.join(tDemoDir, "status.yml"),
    "schema_version: '1.0'\ntask_id: HRN-DEMO-001\ntask_status: running\nrequest_version: 1\nupdated_at: '2026-12-07T06:00:00Z'\nassignments: []\n",
    "utf8"
  );

  // 4. Sol evidence bundle & addendum
  const solEvDir = path.join(solRoot, "sol_evidence_7994b87");
  fs.mkdirSync(solEvDir, { recursive: true });
  fs.writeFileSync(path.join(solEvDir, "05_sol_minimum_bundle_index.md"), "# Bundle Index\n", "utf8");
  fs.writeFileSync(path.join(solEvDir, "04_sol_upload_summary_7994b87.md"), "# Summary\n", "utf8");
  fs.writeFileSync(path.join(solRoot, "pm_governance_design_addendum.md"), "# Addendum\n", "utf8");

  // 5. Synthetic PM brain session
  const brainLogs = path.join(brainRoot, "village-session-001", ".system_generated", "logs");
  fs.mkdirSync(brainLogs, { recursive: true });
  fs.writeFileSync(
    path.join(brainLogs, "transcript.jsonl"),
    JSON.stringify({
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-07T07:05:00Z",
      content: "Village integration test PM active",
    }) + "\n",
    "utf8"
  );

  // 6. PMO Windows config dir with live PID
  fs.mkdirSync(winCfgDir, { recursive: true });
  fs.writeFileSync(path.join(winCfgDir, "pmo-windows.pid"), `${process.pid}\n`, "utf8");

  return {
    baseDir,
    env: {
      HARNESS_WINDOWS_ROOT: winRoot,
      HARNESS_FALLBACK_ROOT: demoRoot,
      HARNESS_SOL_ROOT: solRoot,
      HARNESS_BRAIN_ROOT: brainRoot,
      HARNESS_WINDOWS_CONFIG_DIR: winCfgDir,
      HARNESS_TARGETS_FILE: "",
      HARNESS_VM_ROOT: "",
      HARNESS_WSL_ROOT: "",
      HARNESS_PRODUCT_ROOT: "",
      HARNESS_FIXTURE_ROOT: "",
    },
  };
}

const MCP_ENV = loadOptionalMcpEnv();
const BASE_ENV = {
  ...process.env,
  ...MCP_ENV,
};
const CONFIGURED_ROOTS = [
  BASE_ENV.HARNESS_VM_ROOT,
  BASE_ENV.HARNESS_TASK_ROOT,
  BASE_ENV.HARNESS_WINDOWS_ROOT,
  BASE_ENV.HARNESS_PRODUCT_ROOT,
  BASE_ENV.HARNESS_FALLBACK_ROOT,
  BASE_ENV.HARNESS_FIXTURE_ROOT,
].filter((r) => typeof r === "string" && r.trim());
const HAS_AUTHOR_LIVE_SET = ["HRN-20261207-002", "HRN-20261207-101", "HRN-20261207-001"].every((tid) =>
  CONFIGURED_ROOTS.some((r) => fs.existsSync(path.join(path.resolve(r.trim()), ".agents", ".tasks", tid, "status.yml")))
);

const SYNTHETIC = HAS_AUTHOR_LIVE_SET ? null : createSyntheticVillageWorkspace();
const SERVER_ENV = SYNTHETIC ? { ...BASE_ENV, ...SYNTHETIC.env } : BASE_ENV;

class StdioRpcClient {
  constructor(proc) {
    this.proc = proc;
    this.nextId = 1;
    this.pending = new Map();
    this.buffer = "";
    this.stderrChunks = [];

    proc.stdout.setEncoding("utf8");
    proc.stdout.on("data", (chunk) => {
      this.buffer += chunk;
      let nl;
      while ((nl = this.buffer.indexOf("\n")) !== -1) {
        const line = this.buffer.slice(0, nl).trim();
        this.buffer = this.buffer.slice(nl + 1);
        if (!line) continue;
        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }
        if (msg.id !== undefined && this.pending.has(msg.id)) {
          const { resolve, reject } = this.pending.get(msg.id);
          this.pending.delete(msg.id);
          if (msg.error) {
            reject(new Error(`JSON-RPC error ${msg.error.code}: ${msg.error.message}`));
          } else {
            resolve(msg.result);
          }
        }
      }
    });

    proc.stderr.setEncoding("utf8");
    proc.stderr.on("data", (chunk) => this.stderrChunks.push(chunk));
  }

  request(method, params = {}) {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for ${method}. stderr=${this.stderrChunks.join("")}`));
      }, 15000);
      this.pending.set(id, {
        resolve: (res) => {
          clearTimeout(timer);
          resolve(res);
        },
        reject: (err) => {
          clearTimeout(timer);
          reject(err);
        },
      });
      this.proc.stdin.write(payload);
    });
  }

  notify(method, params = {}) {
    this.proc.stdin.write(JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n");
  }
}

function httpRequest({ port, method = "GET", reqPath = "/", headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: "127.0.0.1",
        port,
        path: reqPath,
        method,
        headers,
      },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          resolve({
            statusCode: res.statusCode,
            headers: res.headers,
            text: Buffer.concat(chunks).toString("utf8"),
          });
        });
      }
    );
    req.on("error", reject);
    if (body !== null) {
      req.write(typeof body === "string" ? body : JSON.stringify(body));
    }
    req.end();
  });
}

async function run() {
  const results = [];

  // Part A: MCP stdio tests for village, work_queue, and app_read_village_file
  const serverPath = path.join(PLUGIN_ROOT, "server", "index.mjs");
  const proc = spawn(process.execPath, [serverPath], {
    stdio: ["pipe", "pipe", "pipe"],
    env: SERVER_ENV,
  });
  const rpc = new StdioRpcClient(proc);
  let sampleValidFile = null;
  let sampleTask = null;

  try {
    await rpc.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "geongraph-village-test", version: "1.0.0" },
    });
    rpc.notify("notifications/initialized", {});

    const openRes = await rpc.request("tools/call", {
      name: "open_board",
      arguments: {},
    });
    assert.ok(!openRes.isError, `open_board failed: ${JSON.stringify(openRes)}`);
    const snap = openRes.structuredContent;
    const snapBytes = Buffer.byteLength(JSON.stringify(snap), "utf8");
    assert.ok(snapBytes < 900 * 1024, `Snapshot too large for 1 MiB trajectory cap: ${snapBytes}B`);

    // 1. Village structure
    const v = snap.village;
    assert.ok(v && Array.isArray(v.houses) && v.houses.length === 6, `Expected 6 houses, got ${v?.houses?.length}`);
    const houseIds = new Set(v.houses.map((h) => h.id));
    for (const id of ["pm-hall", "pmo-tower", "wsl2-house", "windows-house", "sol-guild", "training-hut"]) {
      assert.ok(houseIds.has(id), `Missing house ${id}`);
    }
    assert.ok(Array.isArray(v.links) && v.links.length >= 8, `Expected >=8 links, got ${v?.links?.length}`);
    const forbiddenLink = v.links.find((l) => l.id === "forbidden-pm-direct");
    assert.ok(forbiddenLink && forbiddenLink.rule_kind === "forbidden", "Missing forbidden-pm-direct link");
    assert.ok(Array.isArray(v.dialogues) && v.dialogues.length > 0, "Expected non-empty dialogues");

    // Verify work_queue
    const wq = snap.work_queue;
    assert.ok(wq && wq.live_counts && wq.all_counts, "Missing work_queue counts");
    assert.ok(Array.isArray(wq.external_review_items), "Missing external_review_items");

    results.push({
      step: "1. Village payload & size",
      status: "PASS",
      detail: `houses=${v.houses.length}, links=${v.links.length}, dialogues=${v.dialogues.length}, ext_review=${wq.external_review_items.length}, bytes=${snapBytes}B`,
    });

    // 2. Exact live/closed/non-live classification
    const tasks = snap.available_tasks || [];
    const nonLive = tasks.filter((t) => t.is_live === false);

    if (!SYNTHETIC) {
      const t002 = tasks.find((t) => t.task_id === "HRN-20261207-002");
      const t101 = tasks.find((t) => t.task_id === "HRN-20261207-101");
      const t001 = tasks.find((t) => t.task_id === "HRN-20261207-001");

      assert.ok(t002, "HRN-20261207-002 not discovered");
      assert.equal(t002.is_live, true);
      assert.equal(t002.work_bucket, "needs_review", `Expected HRN-20261207-002 needs_review, got ${t002.work_bucket}`);
      assert.ok(
        (t002.review_reasons || []).some((r) => r.includes("Gate 3 PASS")),
        `Expected Gate 3 PASS reason for 002, got ${JSON.stringify(t002.review_reasons)}`
      );

      assert.ok(t101, "HRN-20261207-101 not discovered");
      assert.equal(t101.is_live, true);
      assert.equal(t101.work_bucket, "needs_review", `Expected HRN-20261207-101 needs_review, got ${t101.work_bucket}`);
      assert.ok(
        (t101.review_reasons || []).some((r) => r.includes("Gate 3 PASS")),
        `Expected Gate 3 PASS reason for 101, got ${JSON.stringify(t101.review_reasons)}`
      );

      assert.ok(t001, "HRN-20261207-001 not discovered");
      assert.equal(t001.is_live, true);
      assert.equal(t001.work_bucket, "closed", `Expected HRN-20261207-001 closed, got ${t001.work_bucket}`);

      assert.ok(nonLive.length >= 1, "Expected >=1 Demo/Fixture task with is_live=false");
      sampleTask = t101;
      sampleValidFile = path.join(t101.task_root, ".agents", ".tasks", t101.task_id, "status.yml");

      results.push({
        step: "2. Work Queue classification",
        status: "PASS",
        detail: `002=${t002.work_bucket}, 101=${t101.work_bucket}, 001=${t001.work_bucket}, non_live=${nonLive.length}, live_needs_review=${wq.live_counts.needs_review}`,
      });
    } else {
      const tReview = tasks.find((t) => t.task_id === "HRN-VILLAGE-REVIEW");
      const tClosed = tasks.find((t) => t.task_id === "HRN-VILLAGE-CLOSED");
      const tDemo = tasks.find((t) => t.task_id === "HRN-DEMO-001");

      assert.ok(tReview, "HRN-VILLAGE-REVIEW not discovered");
      assert.equal(tReview.is_live, true);
      assert.equal(tReview.work_bucket, "needs_review", `Expected needs_review, got ${tReview.work_bucket}`);
      assert.ok(
        (tReview.review_reasons || []).some((r) => r.includes("Gate 3 PASS")),
        `Expected Gate 3 PASS reason, got ${JSON.stringify(tReview.review_reasons)}`
      );

      assert.ok(tClosed, "HRN-VILLAGE-CLOSED not discovered");
      assert.equal(tClosed.is_live, true);
      assert.equal(tClosed.work_bucket, "closed", `Expected closed, got ${tClosed.work_bucket}`);

      assert.ok(tDemo, "HRN-DEMO-001 not discovered");
      assert.equal(tDemo.is_live, false);
      assert.ok(nonLive.length >= 1, "Expected >=1 Demo/Fixture task with is_live=false");
      assert.ok(wq.external_review_items.length >= 2, "Expected Sol external_review_items in synthetic workspace");

      sampleTask = tReview;
      sampleValidFile = path.join(tReview.task_root, ".agents", ".tasks", tReview.task_id, "status.yml");

      results.push({
        step: "2. Work Queue classification (standalone fixture)",
        status: "PASS",
        detail: `review=${tReview.work_bucket}, closed=${tClosed.work_bucket}, non_live=${nonLive.length}, live_needs_review=${wq.live_counts.needs_review}`,
      });
    }

    // 3. app_read_village_file security (allowed file + path traversal block)
    const okPreview = await rpc.request("tools/call", {
      name: "app_read_village_file",
      arguments: { file_path: sampleValidFile },
    });
    assert.ok(!okPreview.isError, `Expected valid file read, got ${JSON.stringify(okPreview)}`);
    assert.equal(okPreview.structuredContent?.ok, true);
    assert.ok(String(okPreview.structuredContent?.content || "").includes(sampleTask.task_id));

    const outsidePath =
      process.platform === "win32"
        ? "C:\\Windows\\System32\\drivers\\etc\\hosts"
        : "/etc/hosts";
    const blockedPreview = await rpc.request("tools/call", {
      name: "app_read_village_file",
      arguments: { file_path: outsidePath },
    });
    assert.equal(blockedPreview.isError, true, "Path outside allowed roots must fail");
    assert.equal(blockedPreview.structuredContent?.ok, false);

    const traversalPath = path.join(sampleTask.task_root, "..", "..", "Windows", "win.ini");
    const blockedTrav = await rpc.request("tools/call", {
      name: "app_read_village_file",
      arguments: { file_path: traversalPath },
    });
    assert.equal(blockedTrav.isError, true, "Dot-dot traversal must be blocked");

    // Secret redaction unit check with temp allowed dir (tokens assembled dynamically to avoid static false positives)
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "gg-secret-test-"));
    try {
      const secFile = path.join(tmpDir, "fake.env");
      const fakeOpenAi = ["s", "k-", "proj-", "1234567890abcdefghijklmnop"].join("");
      const fakeGh = ["gh", "p_", "1234567890abcdefghij1234567890"].join("");
      const fakeAuthHdr = ["Bea", "rer", " ", "super_secret_token_value_12345"].join("");
      fs.writeFileSync(
        secFile,
        [
          `OPENAI_KEY=${fakeOpenAi}`,
          `GH=${fakeGh}`,
          `Authorization: ${fakeAuthHdr}`,
          "api_key=my_very_secret_key_9999",
          "SAFE_LINE=hello_village",
        ].join("\n"),
        "utf8"
      );
      const secRes = readVillageFileSafe(secFile, [tmpDir]);
      assert.equal(secRes.ok, true);
      assert.ok(!secRes.content.includes("1234567890abcdefghij"), "OpenAI/GitHub token not redacted");
      assert.ok(!secRes.content.includes("super_secret_token"), "Auth header token not redacted");
      assert.ok(!secRes.content.includes("my_very_secret_key"), "api_key not redacted");
      assert.ok(secRes.content.includes("[REDACTED]"));
      assert.ok(secRes.content.includes("SAFE_LINE=hello_village"));
      assert.equal(redactSecrets("token=abcdef123456"), "token=[REDACTED]");
    } finally {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }

    results.push({
      step: "3. app_read_village_file & secret redaction",
      status: "PASS",
      detail: "valid_read=ok, outside_blocked=true, traversal_blocked=true, secret_redaction=verified",
    });
  } finally {
    proc.kill();
  }

  // Part B: Web Bridge loopback HTTP server integration test (--port 0 / ephemeral port)
  const savedEnv = {};
  if (SYNTHETIC?.env) {
    for (const [k, v] of Object.entries(SYNTHETIC.env)) {
      savedEnv[k] = process.env[k];
      process.env[k] = v;
    }
  }
  const bridge = await startWebBridge({ port: 0 });
  try {
    assert.equal(bridge.host, "127.0.0.1");
    assert.ok(bridge.port > 0);

    // 4. GET /
    const rootRes = await httpRequest({ port: bridge.port, reqPath: "/" });
    assert.equal(rootRes.statusCode, 200);
    assert.ok(rootRes.headers["content-type"]?.includes("text/html"));
    assert.ok(rootRes.text.includes('name="geongraph-transport" content="web-bridge"'));
    assert.ok(rootRes.text.includes("geonGraph VILLAGE"));
    assert.ok(rootRes.text.includes("top-mandatory-banner"));

    // 5. GET /api/health
    const healthRes = await httpRequest({ port: bridge.port, reqPath: "/api/health" });
    assert.equal(healthRes.statusCode, 200);
    const healthJson = JSON.parse(healthRes.text);
    assert.equal(healthJson.ok, true);
    assert.equal(healthJson.mode, "web-bridge");
    assert.equal(healthJson.port, bridge.port);

    // 6. GET /api/snapshot
    const snapRes = await httpRequest({ port: bridge.port, reqPath: "/api/snapshot" });
    assert.equal(snapRes.statusCode, 200);
    const webSnap = JSON.parse(snapRes.text);
    assert.ok(webSnap.village && webSnap.village.houses.length === 6);
    assert.ok(webSnap.work_queue && webSnap.top_mandatory);

    // 7. GET /api/file (valid + traversal blocked)
    const fileOkRes = await httpRequest({
      port: bridge.port,
      reqPath: `/api/file?path=${encodeURIComponent(sampleValidFile)}`,
    });
    assert.equal(fileOkRes.statusCode, 200);
    assert.equal(JSON.parse(fileOkRes.text).ok, true);

    const outsidePathWeb =
      process.platform === "win32"
        ? "C:\\Windows\\System32\\drivers\\etc\\hosts"
        : "/etc/hosts";
    const fileBlockedRes = await httpRequest({
      port: bridge.port,
      reqPath: `/api/file?path=${encodeURIComponent(outsidePathWeb)}`,
    });
    assert.equal(fileBlockedRes.statusCode, 403);
    assert.equal(JSON.parse(fileBlockedRes.text).ok, false);

    // 8. POST /api/command header enforcement & dry_run
    const cmdNoHdr = await httpRequest({
      port: bridge.port,
      method: "POST",
      reqPath: "/api/command",
      headers: { "Content-Type": "application/json" },
      body: { action: "handover", dry_run: true },
    });
    assert.equal(cmdNoHdr.statusCode, 403, "POST /api/command without X-GeonGraph-Client must return 403");

    const cmdOk = await httpRequest({
      port: bridge.port,
      method: "POST",
      reqPath: "/api/command",
      headers: {
        "Content-Type": "application/json",
        "X-GeonGraph-Client": "web-bridge",
      },
      body: {
        task_root: sampleTask.task_root,
        task_id: sampleTask.task_id,
        action: "handover",
        reason: "web-bridge integration test",
        dry_run: true,
      },
    });
    assert.equal(cmdOk.statusCode, 200, `Expected 200 for valid dry_run POST, got ${cmdOk.statusCode}: ${cmdOk.text}`);
    const cmdJson = JSON.parse(cmdOk.text);
    assert.equal(cmdJson.ok, true);
    assert.equal(cmdJson.dry_run, true);
    assert.equal(cmdJson.written, false);
    assert.ok(String(cmdJson.yaml_preview || "").includes("handover"));

    results.push({
      step: "4. Web Bridge HTTP endpoints & security",
      status: "PASS",
      detail: `url=${bridge.url}, health=200, snapshot=200, file_ok=200, file_traversal=403, cmd_no_hdr=403, cmd_dryrun=200`,
    });
  } finally {
    await new Promise((resolve) => bridge.server.close(resolve));
    if (SYNTHETIC?.env) {
      for (const [k, prev] of Object.entries(savedEnv)) {
        if (prev === undefined) delete process.env[k];
        else process.env[k] = prev;
      }
    }
    if (SYNTHETIC?.baseDir) {
      fs.rmSync(SYNTHETIC.baseDir, { recursive: true, force: true });
    }
  }

  console.log(JSON.stringify({ ok: true, results }, null, 2));
}

run().catch((err) => {
  console.error("VILLAGE TEST FAILED:", err);
  process.exit(1);
});
