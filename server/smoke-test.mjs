#!/usr/bin/env node
/**
 * Automated stdio JSON-RPC smoke test for geongraph-board MCP App server.
 *
 * Verifies:
 *  1. initialize succeeds with resources & tools capabilities
 *  2. tools/list contains open_board (aux_pane & global entrypoints + ui:// resourceUri),
 *     app_refresh_board & app_submit_pm_command (visibility: ["app"])
 *  3. resources/read for ui://geongraph-board/app.html returns mimeType text/html;profile=mcp-app,
 *     non-empty HTML < 10 MiB, and NO external <script src="http or <link ... href="http tags
 *  4. tools/call open_board with {} auto-discovers a task and returns valid structuredContent
 *     with task_id and boards
 *  5. tools/call app_refresh_board succeeds, and app_submit_pm_command with dry_run: true
 *     returns valid YAML preview without mutating disk
 */
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import { classifyTaskRoot } from "./index.mjs";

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

function createSyntheticSmokeWorkspace() {
  const baseDir = fs.mkdtempSync(path.join(os.tmpdir(), "gg-smoke-workspace-"));
  const winRoot = path.join(baseDir, "windows_workspace");
  const fixRoot = path.join(baseDir, "tests", "fixtures", "pos_01_complete");
  const brainRoot = path.join(baseDir, "brain");

  // 1. Live Windows Local task fixture
  const taskDir = path.join(winRoot, ".agents", ".tasks", "HRN-SMOKE-001");
  const asgDir = path.join(taskDir, "assignments", "ASG-01");
  fs.mkdirSync(asgDir, { recursive: true });
  fs.writeFileSync(
    path.join(taskDir, "status.yml"),
    [
      "schema_version: '1.0'",
      "task_id: HRN-SMOKE-001",
      "task_status: running",
      "request_version: 1",
      "updated_at: '2026-12-07T07:00:00Z'",
      "pm_lease:",
      "  holder_client: antigravity",
      "  holder_session_id: smoke-pm-session",
      "  lease_id: LEASE-SMOKE-001",
      "  lease_epoch: 1",
      "gate3_latest:",
      "  overall_status: pass",
      "  evidence_id: EV-SMOKE-001",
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
    path.join(taskDir, "task-request.yml"),
    [
      "schema_version: '1.0'",
      "task_id: HRN-SMOKE-001",
      "purpose: Smoke test verification task",
      "assignments:",
      "  - assignment_id: ASG-01",
      "    skill_name: harness-builder",
      "    objective: Verify geonGraph MCP board snapshot and dry-run command flow",
    ].join("\n") + "\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(asgDir, "board.yml"),
    [
      "schema_version: '1.0'",
      "assignment_id: ASG-01",
      "leader_skill: harness-builder",
      "absolute_rules_ref:",
      "  requirements_doc: docs/harness-requirements.md@v3.1",
      "  prohibited_summary:",
      "    - status.yml 직접 수정 금지",
      "declared_plan:",
      "  plan_version: 1",
      "  items:",
      "    - step_id: STEP-01",
      "      declared_status: submitted",
      "observed_actuals:",
      "  updated_by: pmo",
      "  items:",
      "    - step_id: STEP-01",
      "      observed_status: passed",
      "issues: []",
    ].join("\n") + "\n",
    "utf8"
  );
  fs.writeFileSync(
    path.join(taskDir, "events.jsonl"),
    JSON.stringify({
      seq: 1,
      ts: "2026-12-07T07:00:00Z",
      event_type: "gate3_passed",
      summary: "Gate 3 passed in smoke workspace",
    }) + "\n",
    "utf8"
  );

  // 2. Fixture root task
  const fixTaskDir = path.join(fixRoot, ".agents", ".tasks", "HRN-FIXTURE-001");
  fs.mkdirSync(fixTaskDir, { recursive: true });
  fs.writeFileSync(
    path.join(fixTaskDir, "status.yml"),
    "schema_version: '1.0'\ntask_id: HRN-FIXTURE-001\ntask_status: completed\nrequest_version: 1\nupdated_at: '2026-12-07T06:00:00Z'\nassignments: []\n",
    "utf8"
  );

  // 3. Synthetic PM brain session transcript
  const logsDir = path.join(brainRoot, "smoke-session-001", ".system_generated", "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  fs.writeFileSync(
    path.join(logsDir, "transcript.jsonl"),
    JSON.stringify({
      step_index: 1,
      type: "PLANNER_RESPONSE",
      created_at: "2026-12-07T07:00:00Z",
      content: "Smoke test PM session active",
    }) + "\n",
    "utf8"
  );

  return {
    baseDir,
    env: {
      HARNESS_WINDOWS_ROOT: winRoot,
      HARNESS_FIXTURE_ROOT: fixRoot,
      HARNESS_BRAIN_ROOT: brainRoot,
    },
  };
}

const MCP_ENV = loadOptionalMcpEnv();
const BASE_ENV = {
  ...process.env,
  ...MCP_ENV,
};
const HAS_CONFIGURED_ROOT = [
  BASE_ENV.HARNESS_TASK_ROOT,
  BASE_ENV.HARNESS_WINDOWS_ROOT,
  BASE_ENV.HARNESS_PRODUCT_ROOT,
  BASE_ENV.HARNESS_FALLBACK_ROOT,
  BASE_ENV.HARNESS_FIXTURE_ROOT,
].some((r) => typeof r === "string" && r.trim() && fs.existsSync(path.join(path.resolve(r.trim()), ".agents", ".tasks")));

const SYNTHETIC = HAS_CONFIGURED_ROOT ? null : createSyntheticSmokeWorkspace();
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
    proc.stderr.on("data", (chunk) => {
      this.stderrChunks.push(chunk);
    });
  }

  request(method, params = {}) {
    const id = this.nextId++;
    const payload = JSON.stringify({ jsonrpc: "2.0", id, method, params }) + "\n";
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout waiting for ${method}. stderr=${this.stderrChunks.join("")}`));
      }, 10000);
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
    const payload = JSON.stringify({ jsonrpc: "2.0", method, params }) + "\n";
    this.proc.stdin.write(payload);
  }
}

async function main() {
  const serverPath = path.join(PLUGIN_ROOT, "server", "index.mjs");
  const proc = spawn(process.execPath, [serverPath], {
    stdio: ["pipe", "pipe", "pipe"],
    env: SERVER_ENV,
  });

  const rpc = new StdioRpcClient(proc);
  const results = [];

  try {
    // 1. initialize
    const initRes = await rpc.request("initialize", {
      protocolVersion: "2024-11-05",
      capabilities: {},
      clientInfo: { name: "geongraph-smoke-test", version: "1.0.0" },
    });
    assert.ok(initRes.capabilities?.resources, "Missing resources capability");
    assert.ok(initRes.capabilities?.tools, "Missing tools capability");
    rpc.notify("notifications/initialized", {});
    results.push({ step: "1. initialize", status: "PASS", detail: `server=${initRes.serverInfo?.name}@${initRes.serverInfo?.version}` });

    // 2. tools/list
    const toolsRes = await rpc.request("tools/list", {});
    const tools = toolsRes.tools || [];
    const byName = new Map(tools.map((t) => [t.name, t]));

    const openBoard = byName.get("open_board");
    assert.ok(openBoard, "open_board tool missing");
    assert.equal(openBoard._meta?.ui?.resourceUri, "ui://geongraph-board/app.html");
    const entrypoints = openBoard._meta?.["com.google.antigravity/ui"]?.entrypoints || [];
    assert.ok(
      entrypoints.some((e) => e.type === "aux_pane" && e.title === "geonGraph 상황판"),
      "Missing aux_pane entrypoint"
    );
    assert.ok(
      entrypoints.some((e) => e.type === "global" && e.title === "geonGraph 상황판"),
      "Missing global entrypoint"
    );

    const readTopTool = byName.get("read_top_mandatory");
    assert.ok(readTopTool, "read_top_mandatory tool missing");
    assert.ok(!readTopTool._meta?.ui?.visibility, "read_top_mandatory must be callable directly by model/PM");

    const refreshTool = byName.get("app_refresh_board");
    assert.ok(refreshTool, "app_refresh_board tool missing");
    assert.deepEqual(refreshTool._meta?.ui?.visibility, ["app"]);

    const submitTool = byName.get("app_submit_pm_command");
    assert.ok(submitTool, "app_submit_pm_command tool missing");
    assert.deepEqual(submitTool._meta?.ui?.visibility, ["app"]);

    results.push({ step: "2. tools/list", status: "PASS", detail: `tools=[${tools.map((t) => t.name).join(", ")}]` });

    // 3. resources/read
    const resList = await rpc.request("resources/list", {});
    assert.ok(
      (resList.resources || []).some((r) => r.uri === "ui://geongraph-board/app.html" && r.mimeType === "text/html;profile=mcp-app"),
      "Resource not advertised properly in resources/list"
    );

    const readRes = await rpc.request("resources/read", {
      uri: "ui://geongraph-board/app.html",
    });
    const content = readRes.contents?.[0];
    assert.ok(content, "resources/read returned empty contents");
    assert.equal(content.mimeType, "text/html;profile=mcp-app");
    assert.equal(content._meta?.ui?.prefersBorder, false);
    const html = String(content.text || "");
    const htmlBytes = Buffer.byteLength(html, "utf8");
    assert.ok(htmlBytes > 500, `HTML unexpectedly small: ${htmlBytes}`);
    assert.ok(htmlBytes < 10 * 1024 * 1024, `HTML exceeds 10 MiB: ${htmlBytes}`);
    assert.ok(!/<script[^>]+src\s*=\s*["']https?:/i.test(html), "External <script src=http...> detected!");
    assert.ok(!/<link[^>]+href\s*=\s*["']https?:/i.test(html), "External <link href=http...> detected!");
    assert.ok(!/new Function/.test(html), "CSP unsafe-eval new Function detected!");
    assert.ok(html.includes("괴리 발생") && html.includes("진행중") && html.includes("완료"), "Missing leader filter pills in bundle");
    assert.ok(html.includes("이 할당 재실행 채우기") && html.includes("이 할당 PM 지시 전송"), "Missing per-card quick buttons in bundle");
    assert.ok(html.includes("timestamp") && html.includes("CLI 복사"), "Missing normalized timestamp or CLI copy button in bundle");
    assert.ok(html.includes("top-mandatory-banner"), "Missing top-mandatory-banner in dist/app.html");
    results.push({ step: "3. resources/read", status: "PASS", detail: `mime=${content.mimeType}, size=${htmlBytes}B, CSP-clean, top-mandatory-banner verified` });

    // 4. tools/call open_board with {}
    const openRes = await rpc.request("tools/call", {
      name: "open_board",
      arguments: {},
    });
    assert.ok(!openRes.isError, `open_board returned isError: ${JSON.stringify(openRes)}`);
    const snap = openRes.structuredContent;
    assert.ok(snap && typeof snap === "object", "open_board missing structuredContent");
    assert.ok(typeof snap.task_id === "string" && snap.task_id.length > 0, "open_board missing task_id");
    assert.ok(Array.isArray(snap.boards) && snap.boards.length >= 1, "open_board missing boards");
    assert.ok(snap.file_uris?.status_yml?.startsWith("file://"), "open_board missing file_uris.status_yml");
    assert.ok(typeof snap.origin_kind === "string" && typeof snap.origin_label === "string", "open_board missing origin_kind/origin_label");

    const KST_RE = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} KST$/;
    const VALID_HEALTH_LEVELS = new Set(["ok", "warn", "critical", "unknown"]);
    const tm = snap.top_mandatory;
    assert.ok(tm && typeof tm === "object", "open_board missing top_mandatory");
    assert.match(String(tm.checked_at_kst || ""), KST_RE, `Invalid checked_at_kst: ${tm.checked_at_kst}`);
    assert.ok(tm.pm_health && VALID_HEALTH_LEVELS.has(tm.pm_health.level), `Invalid pm_health.level: ${tm.pm_health?.level}`);
    assert.equal(typeof tm.pm_health.step_count, "number", "pm_health.step_count must be number");
    assert.equal(typeof tm.pm_health.size_bytes, "number", "pm_health.size_bytes must be number");
    assert.ok(Array.isArray(tm.pm_mandatory_rules) && tm.pm_mandatory_rules.length >= 4, "pm_mandatory_rules must have >= 4 entries");
    const openText = String(openRes.content?.[0]?.text || "");
    assert.ok(openText.startsWith("[상황판 최상단 확인 시각:"), `open_board text must start with mandatory header, got: ${openText.slice(0, 80)}`);
    assert.ok(openText.includes("PM 헬스:"), "open_board text must include PM 헬스");
    results.push({
      step: "4. tools/call open_board {}",
      status: "PASS",
      detail: `task_id=${snap.task_id}, origin=${snap.origin_label}, kst=${tm.checked_at_kst}, pm_health=${tm.pm_health.level}(${tm.pm_health.step_count} steps/${tm.pm_health.size_kb}KB), rules=${tm.pm_mandatory_rules.length}`,
    });

    // 4a. tools/call read_top_mandatory
    const topRes = await rpc.request("tools/call", {
      name: "read_top_mandatory",
      arguments: {},
    });
    assert.ok(!topRes.isError, `read_top_mandatory returned isError: ${JSON.stringify(topRes)}`);
    const topSc = topRes.structuredContent;
    assert.ok(topSc && typeof topSc === "object", "read_top_mandatory missing structuredContent");
    assert.match(String(topSc.checked_at_kst || ""), KST_RE, `Invalid read_top_mandatory checked_at_kst: ${topSc.checked_at_kst}`);
    assert.ok(topSc.pm_health && VALID_HEALTH_LEVELS.has(topSc.pm_health.level), "read_top_mandatory invalid pm_health.level");
    assert.equal(typeof topSc.pm_health.step_count, "number");
    assert.equal(typeof topSc.pm_health.size_bytes, "number");
    assert.ok(Array.isArray(topSc.pm_mandatory_rules) && topSc.pm_mandatory_rules.length >= 4);
    const topText = String(topRes.content?.[0]?.text || "");
    assert.ok(topText.startsWith("[상황판 최상단 확인 시각:"), "read_top_mandatory text missing KST header");
    results.push({
      step: "4a. tools/call read_top_mandatory",
      status: "PASS",
      detail: `kst=${topSc.checked_at_kst}, pm_health=${topSc.pm_health.level}(${topSc.pm_health.step_count} steps/${topSc.pm_health.size_kb}KB)`,
    });

    // 4b. Verify WSL2 UNC classification & fixture root resolution
    const wslFixtureRoot = SERVER_ENV.HARNESS_FIXTURE_ROOT;
    if (wslFixtureRoot && wslFixtureRoot.startsWith("\\\\wsl.localhost\\") && fs.existsSync(wslFixtureRoot)) {
      const wslRes = await rpc.request("tools/call", {
        name: "open_board",
        arguments: { task_root: wslFixtureRoot },
      });
      assert.ok(!wslRes.isError, `open_board (WSL2) returned isError: ${JSON.stringify(wslRes)}`);
      const wslSnap = wslRes.structuredContent;
      assert.ok(wslSnap?.task_root?.startsWith("\\\\wsl.localhost\\"), `Expected WSL2 task_root, got ${wslSnap?.task_root}`);
      assert.equal(wslSnap?.origin_kind, "wsl2_fixture", `Expected origin_kind=wsl2_fixture, got ${wslSnap?.origin_kind}`);
      assert.ok(wslSnap?.origin_label?.includes("WSL2 Fixture"), `Expected WSL2 Fixture in origin_label, got ${wslSnap?.origin_label}`);
      assert.ok(typeof wslSnap?.task_id === "string" && wslSnap.task_id.length > 0, "WSL2 snapshot missing task_id");
      assert.ok(wslSnap.file_uris?.status_yml?.startsWith("file://wsl.localhost/"), `Expected file://wsl.localhost/ URI, got ${wslSnap.file_uris?.status_yml}`);
      results.push({
        step: "4b. WSL2 UNC root resolution",
        status: "PASS",
        detail: `task_id=${wslSnap.task_id}, origin=${wslSnap.origin_label}, uri=${wslSnap.file_uris.status_yml}`,
      });
    } else {
      const sampleWslFixture = "\\\\wsl.localhost\\Ubuntu-24.04\\workspace\\project\\tests\\fixtures\\pos_01_complete";
      const clsWslFixture = classifyTaskRoot(sampleWslFixture, "fixture");
      assert.equal(clsWslFixture.origin_kind, "wsl2_fixture");
      assert.equal(clsWslFixture.origin_label, "WSL2 Fixture (Ubuntu-24.04)");
      const clsWslLive = classifyTaskRoot("\\\\wsl.localhost\\Ubuntu-24.04\\workspace\\project", "workspace");
      assert.equal(clsWslLive.origin_kind, "wsl2_live");
      assert.equal(clsWslLive.origin_label, "WSL2 Live (Ubuntu-24.04)");

      if (wslFixtureRoot && fs.existsSync(wslFixtureRoot)) {
        const fixRes = await rpc.request("tools/call", {
          name: "open_board",
          arguments: { task_root: wslFixtureRoot },
        });
        assert.ok(!fixRes.isError, `open_board (fixture) returned isError: ${JSON.stringify(fixRes)}`);
        assert.equal(fixRes.structuredContent?.origin_kind, "local_fixture");
      }
      results.push({
        step: "4b. WSL2 UNC & fixture root classification",
        status: "PASS",
        detail: `wsl2_fixture=${clsWslFixture.origin_label}, wsl2_live=${clsWslLive.origin_label}`,
      });
    }

    // 4c. Verify Windows Local origin classification for HARNESS_WINDOWS_ROOT & live temp Windows task root
    const winEnvRoot = SERVER_ENV.HARNESS_WINDOWS_ROOT || "C:\\workspace\\Ai-HarnessLoop-geonGraph";
    const prevWinEnv = process.env.HARNESS_WINDOWS_ROOT;
    process.env.HARNESS_WINDOWS_ROOT = winEnvRoot;
    try {
      const clsWinHint = classifyTaskRoot(winEnvRoot, "windows");
      assert.equal(clsWinHint.origin_kind, "windows_local");
      assert.equal(clsWinHint.origin_label, "Windows Local");
      const clsWinExplicit = classifyTaskRoot(winEnvRoot, "explicit");
      assert.equal(clsWinExplicit.origin_kind, "windows_local");
      assert.equal(clsWinExplicit.origin_label, "Windows Local");
    } finally {
      if (prevWinEnv === undefined) delete process.env.HARNESS_WINDOWS_ROOT;
      else process.env.HARNESS_WINDOWS_ROOT = prevWinEnv;
    }

    const tmpWinRoot = fs.mkdtempSync(path.join(os.tmpdir(), "gg-win-local-"));
    try {
      const tmpTaskDir = path.join(tmpWinRoot, ".agents", ".tasks", "HRN-WIN-SMOKE");
      fs.mkdirSync(tmpTaskDir, { recursive: true });
      fs.writeFileSync(
        path.join(tmpTaskDir, "status.yml"),
        "schema_version: '1.0'\ntask_id: HRN-WIN-SMOKE\ntask_status: running\nrequest_version: 1\nupdated_at: '2026-12-06T16:35:00Z'\nassignments: []\n",
        "utf8"
      );
      const winRes = await rpc.request("tools/call", {
        name: "open_board",
        arguments: { task_root: tmpWinRoot, task_id: "HRN-WIN-SMOKE" },
      });
      assert.ok(!winRes.isError, `open_board (Windows Local) returned isError: ${JSON.stringify(winRes)}`);
      const winSnap = winRes.structuredContent;
      if (process.platform === "win32") {
        assert.equal(winSnap?.origin_kind, "windows_local", `Expected origin_kind=windows_local, got ${winSnap?.origin_kind}`);
        assert.equal(winSnap?.origin_label, "Windows Local", `Expected origin_label='Windows Local', got ${winSnap?.origin_label}`);
      } else {
        assert.equal(winSnap?.origin_kind, "linux_vm_live", `Expected origin_kind=linux_vm_live on POSIX, got ${winSnap?.origin_kind}`);
      }
      assert.equal(winSnap?.task_id, "HRN-WIN-SMOKE");
      results.push({
        step: "4c. Windows Local origin classification",
        status: "PASS",
        detail: `env_root=${winEnvRoot}, origin=${winSnap.origin_label}, task_id=${winSnap.task_id}`,
      });
    } finally {
      fs.rmSync(tmpWinRoot, { recursive: true, force: true });
    }

    // 5. tools/call app_refresh_board & app_submit_pm_command (dry_run: true)
    const refreshRes = await rpc.request("tools/call", {
      name: "app_refresh_board",
      arguments: { task_root: snap.task_root, task_id: snap.task_id },
    });
    assert.ok(!refreshRes.isError, "app_refresh_board returned isError");
    assert.equal(refreshRes.structuredContent?.task_id, snap.task_id);

    const inboxDir = path.join(snap.task_root, ".agents", ".tasks", snap.task_id, "inbox");
    const inboxBefore = fs.existsSync(inboxDir) ? fs.readdirSync(inboxDir).sort() : [];

    const firstAsg = snap.boards[0].assignment_id;
    const submitRes = await rpc.request("tools/call", {
      name: "app_submit_pm_command",
      arguments: {
        task_root: snap.task_root,
        task_id: snap.task_id,
        action: "approve_rerun",
        target_assignment_id: firstAsg,
        target_step_id: "STEP-01",
        reason: "smoke test dry run",
        dry_run: true,
      },
    });
    assert.ok(!submitRes.isError, `app_submit_pm_command returned isError: ${JSON.stringify(submitRes)}`);
    const subSc = submitRes.structuredContent;
    assert.equal(subSc?.dry_run, true);
    assert.equal(subSc?.written, false);
    assert.match(
      String(subSc?.command_id || ""),
      /^CMD-\d{8}T\d{6}Z-approve-rerun-[0-9a-f]{4}$/,
      `command_id must be hyphenated (CMD-<ts>-approve-rerun-<hex>), got ${subSc?.command_id}`
    );
    assert.ok(typeof subSc?.yaml_preview === "string" && subSc.yaml_preview.includes("approve_rerun"));
    const parsedYaml = yaml.load(subSc.yaml_preview);
    assert.match(String(subSc?.command_id || ""), /^CMD-\d{8}T\d{6}Z-[a-z0-9-]+$/);
    assert.equal(parsedYaml.command_id, subSc?.command_id);
    assert.equal(parsedYaml.schema_version, "1.0");
    assert.equal(parsedYaml.action, "approve_rerun");
    assert.equal(parsedYaml.task_id, snap.task_id);
    assert.equal(parsedYaml.target_assignment_id, firstAsg);
    assert.equal(parsedYaml.target_step_id, "STEP-01");

    const inboxAfter = fs.existsSync(inboxDir) ? fs.readdirSync(inboxDir).sort() : [];
    assert.deepEqual(inboxAfter, inboxBefore, "dry_run mutated inbox directory!");

    results.push({
      step: "5. app_refresh_board & app_submit_pm_command (dry_run)",
      status: "PASS",
      detail: `cmd=${subSc.command_id}, disk_unchanged=true`,
    });

    console.log(JSON.stringify({ ok: true, results }, null, 2));
  } finally {
    proc.kill();
    if (SYNTHETIC?.baseDir) {
      fs.rmSync(SYNTHETIC.baseDir, { recursive: true, force: true });
    }
  }
}

main().catch((err) => {
  console.error("SMOKE TEST FAILED:", err);
  process.exit(1);
});
