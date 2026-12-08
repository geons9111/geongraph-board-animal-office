#!/usr/bin/env node
/**
 * Automated contract tests for HRN-REQ-046 & HRN-REQ-041 (External Plugin B-side):
 *  - HRN-REQ-046: pmo-heartbeat.json (10-key schema) + pmo.pid -> running / stale / stopped / unobservable
 *  - HRN-REQ-041: app_submit_pm_command & POST /api/command -> pmo.py submit 8-key JSON + exit codes 0/1/2/3 + dry_run
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  exitCodeToHttpStatus,
  handleSubmitPmCommand,
  parsePmoCliSubmitOutput,
} from "./index.mjs";
import { buildVillageSnapshot, evaluatePmoLiveness } from "./village.mjs";
import { startWebBridge } from "./web-bridge.mjs";

const EIGHT_KEYS = [
  "ok",
  "command_outcome",
  "command_id",
  "published_path",
  "reason",
  "warnings",
  "lease_epoch",
  "dispatched",
];

function assertEightKeys(obj, label) {
  for (const k of EIGHT_KEYS) {
    assert.ok(Object.prototype.hasOwnProperty.call(obj, k), `${label}: missing key '${k}'`);
  }
}

function httpRequest({ port, method = "GET", reqPath = "/", headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port, path: reqPath, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({ statusCode: res.statusCode, text: Buffer.concat(chunks).toString("utf8") })
        );
      }
    );
    req.on("error", reject);
    if (body !== null) req.write(typeof body === "string" ? body : JSON.stringify(body));
    req.end();
  });
}

async function run() {
  const results = [];
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "gg-req041-046-"));
  const cfgDir = path.join(tmpBase, "ai-harness-cfg");
  const taskRoot = path.join(tmpBase, "workspace");
  const taskDir = path.join(taskRoot, ".agents", ".tasks", "HRN-20261207-004");
  fs.mkdirSync(cfgDir, { recursive: true });
  fs.mkdirSync(path.join(taskDir, "assignments", "ASG-01"), { recursive: true });

  const statusPath = path.join(taskDir, "status.yml");
  const initialStatusText = [
    'schema_version: "1.0"',
    "task_id: HRN-20261207-004",
    "task_status: running",
    "request_version: 2",
    'updated_at: "2026-12-07T11:00:00Z"',
    "pm_lease:",
    "  holder_client: antigravity",
    "  holder_session_id: pm-session-041",
    "  lease_id: LEASE-20261207T110000Z-pm01",
    "  lease_epoch: 3",
    "processed_command_ids: []",
    "assignments: []",
  ].join("\n") + "\n";
  fs.writeFileSync(statusPath, initialStatusText, "utf8");

  const prevEnv = {
    HARNESS_TARGETS_FILE: process.env.HARNESS_TARGETS_FILE,
    HARNESS_VM_CONFIG_DIR: process.env.HARNESS_VM_CONFIG_DIR,
    HARNESS_WSL_CONFIG_DIR: process.env.HARNESS_WSL_CONFIG_DIR,
    HARNESS_TASK_ROOT: process.env.HARNESS_TASK_ROOT,
    HARNESS_VM_ROOT: process.env.HARNESS_VM_ROOT,
    HARNESS_WINDOWS_ROOT: process.env.HARNESS_WINDOWS_ROOT,
    HARNESS_FIXTURE_ROOT: process.env.HARNESS_FIXTURE_ROOT,
    HARNESS_FALLBACK_ROOT: process.env.HARNESS_FALLBACK_ROOT,
    HARNESS_PRODUCT_ROOT: process.env.HARNESS_PRODUCT_ROOT,
  };

  try {
    // =========================================================================
    // HRN-REQ-046: pmo-heartbeat.json (10-key) + pmo.pid liveness state machine
    // =========================================================================
    const fixedNowMs = Date.parse("2026-12-07T11:05:00Z");

    // TC-HRN-046-P1: Fresh 10-key running heartbeat
    fs.writeFileSync(path.join(cfgDir, "pmo.pid"), "24680\n", "utf8");
    const freshHb = {
      schema_version: "1.0",
      pid: 24680,
      host: "dev-vm-01",
      adapter: "sample",
      state: "running",
      started_at_utc: "2026-12-07T10:00:00Z",
      last_tick_utc: "2026-12-07T11:04:45Z", // 15s ago <= 60s threshold
      tick_interval_sec: 5,
      pending_inbox_count: 2,
      active_task_ids: ["HRN-20261207-004"],
    };
    fs.writeFileSync(path.join(cfgDir, "pmo-heartbeat.json"), JSON.stringify(freshHb, null, 2), "utf8");

    const evRunning = evaluatePmoLiveness({
      configDir: cfgDir,
      pidFilenames: ["pmo.pid"],
      nowMs: fixedNowMs,
    });
    assert.equal(evRunning.status, "running");
    assert.equal(evRunning.pid, 24680);
    assert.equal(evRunning.heartbeat.host, "dev-vm-01");
    assert.equal(evRunning.heartbeat.adapter, "sample");
    assert.equal(evRunning.heartbeat.pending_inbox_count, 2);
    assert.deepEqual(evRunning.heartbeat.active_task_ids, ["HRN-20261207-004"]);

    // Verify buildVillageSnapshot exposes pmo_heartbeats & unit liveness_status="running"
    const vRunning = buildVillageSnapshot({
      availableTasks: [],
      now: new Date(fixedNowMs),
      env: { HARNESS_VM_CONFIG_DIR: cfgDir, HARNESS_TARGETS_FILE: "" },
    });
    const pmoHouse = vRunning.village.houses.find((h) => h.id === "pmo-tower");
    const vmUnit = pmoHouse.units.find((u) => u.id === "pmo-wsl2");
    assert.equal(vmUnit.status, "running");
    assert.equal(vmUnit.liveness_status, "running");
    assert.equal(vmUnit.active, true);
    assert.equal(vRunning.village.pmo_heartbeats.linux_vm.status, "running");

    // TC-HRN-046-N1: PID exists + expired last_tick_utc -> stale (NEVER false running!)
    fs.writeFileSync(
      path.join(cfgDir, "pmo-heartbeat.json"),
      JSON.stringify({ ...freshHb, last_tick_utc: "2026-12-07T11:02:00Z" }), // 180s ago > 60s
      "utf8"
    );
    const evStale = evaluatePmoLiveness({
      configDir: cfgDir,
      pidFilenames: ["pmo.pid"],
      nowMs: fixedNowMs,
    });
    assert.equal(evStale.status, "stale");

    // TC-HRN-046-N2: stopped / malformed JSON / missing heartbeat with PID-only / empty
    fs.writeFileSync(
      path.join(cfgDir, "pmo-heartbeat.json"),
      JSON.stringify({ ...freshHb, state: "stopped" }),
      "utf8"
    );
    assert.equal(
      evaluatePmoLiveness({ configDir: cfgDir, pidFilenames: ["pmo.pid"], nowMs: fixedNowMs }).status,
      "stopped"
    );

    fs.writeFileSync(path.join(cfgDir, "pmo-heartbeat.json"), "{broken json", "utf8");
    assert.equal(
      evaluatePmoLiveness({ configDir: cfgDir, pidFilenames: ["pmo.pid"], nowMs: fixedNowMs }).status,
      "unobservable"
    );

    fs.rmSync(path.join(cfgDir, "pmo-heartbeat.json"), { force: true });
    assert.equal(
      evaluatePmoLiveness({ configDir: cfgDir, pidFilenames: ["pmo.pid"], isLocalWindows: false, nowMs: fixedNowMs }).status,
      "stale",
      "Remote PID-only without heartbeat must be stale, never running"
    );

    fs.rmSync(path.join(cfgDir, "pmo.pid"), { force: true });
    assert.equal(
      evaluatePmoLiveness({ configDir: cfgDir, pidFilenames: ["pmo.pid"], isLocalWindows: false, nowMs: fixedNowMs }).status,
      "unobservable"
    );

    results.push({
      step: "1. HRN-REQ-046 pmo-heartbeat.json (10-key) + pmo.pid liveness",
      status: "PASS",
      detail: "running=ok, stale_expired=ok, stopped=ok, malformed=unobservable, pid_only_remote=stale, missing=unobservable",
    });

    // =========================================================================
    // HRN-REQ-041: 8-key JSON contract + exit codes 0/1/2/3 + dry_run + bridge
    // =========================================================================
    process.env.HARNESS_TARGETS_FILE = "";
    process.env.HARNESS_TASK_ROOT = taskRoot;
    delete process.env.HARNESS_VM_ROOT;
    delete process.env.HARNESS_WINDOWS_ROOT;
    delete process.env.HARNESS_FIXTURE_ROOT;
    delete process.env.HARNESS_FALLBACK_ROOT;
    delete process.env.HARNESS_PRODUCT_ROOT;

    // 2a. parsePmoCliSubmitOutput exit codes 0/1/2/3
    const p0 = parsePmoCliSubmitOutput(
      JSON.stringify({
        ok: true,
        command_outcome: "accepted",
        command_id: "CMD-TEST-0",
        published_path: "inbox/CMD-TEST-0.yml",
        reason: null,
        warnings: [],
        lease_epoch: 3,
        dispatched: true,
      }),
      0
    );
    assertEightKeys(p0, "exit0");
    assert.equal(p0.ok, true);
    assert.equal(p0.exit_code, 0);
    assert.equal(p0.command_outcome, "accepted");
    assert.equal(p0.dispatched, true);
    assert.equal(exitCodeToHttpStatus(0), 200);

    const p1 = parsePmoCliSubmitOutput(
      JSON.stringify({
        ok: false,
        command_outcome: "rejected",
        command_id: "CMD-TEST-1",
        published_path: "inbox/CMD-TEST-1.yml",
        reason: "stale lease_epoch",
        warnings: ["lease mismatch"],
        lease_epoch: 4,
        dispatched: false,
      }),
      1
    );
    assertEightKeys(p1, "exit1");
    assert.equal(p1.ok, false);
    assert.equal(p1.exit_code, 1);
    assert.equal(p1.command_outcome, "rejected");
    assert.equal(exitCodeToHttpStatus(1), 422);

    const p2 = parsePmoCliSubmitOutput(
      JSON.stringify({
        ok: false,
        command_outcome: "validation_error",
        command_id: null,
        published_path: null,
        reason: "missing task",
        warnings: [],
        lease_epoch: null,
        dispatched: false,
      }),
      2
    );
    assertEightKeys(p2, "exit2");
    assert.equal(p2.exit_code, 2);
    assert.equal(p2.command_outcome, "validation_error");
    assert.equal(exitCodeToHttpStatus(2), 400);

    const p3 = parsePmoCliSubmitOutput(
      JSON.stringify({
        ok: false,
        command_outcome: "conflict_refused",
        command_id: "CMD-DUP-1",
        published_path: null,
        reason: "file exists",
        warnings: [],
        lease_epoch: 3,
        dispatched: false,
      }),
      3
    );
    assertEightKeys(p3, "exit3");
    assert.equal(p3.exit_code, 3);
    assert.equal(p3.command_outcome, "conflict_refused");
    assert.equal(exitCodeToHttpStatus(3), 409);

    results.push({
      step: "2. HRN-REQ-041 pmo.py submit 8-key JSON & exit codes 0/1/2/3 parser",
      status: "PASS",
      detail: "exit0=accepted(200), exit1=rejected(422), exit2=validation_error(400), exit3=conflict_refused(409)",
    });

    // 2b. handleSubmitPmCommand dry_run + real publish + conflict (exit 3) + validation (exit 2)
    const dryRes = handleSubmitPmCommand({
      task_root: taskRoot,
      task_id: "HRN-20261207-004",
      command_id: "CMD-20261207T110500Z-approve-rerun-0001",
      action: "approve_rerun",
      target_assignment_id: "ASG-01",
      target_step_id: "STEP-01",
      dry_run: true,
    });
    assert.ok(!dryRes.isError);
    assertEightKeys(dryRes.structuredContent, "dry_run");
    assert.equal(dryRes.structuredContent.ok, true);
    assert.equal(dryRes.structuredContent.exit_code, 0);
    assert.equal(dryRes.structuredContent.command_outcome, "dry_run_preview");
    assert.equal(dryRes.structuredContent.published_path, null);
    assert.equal(dryRes.structuredContent.written, false);
    assert.equal(dryRes.structuredContent.lease_epoch, 3);
    assert.ok(!fs.existsSync(path.join(taskDir, "inbox")), "dry_run must NOT create inbox/");
    assert.ok(dryRes.structuredContent.pmo_cli_hint.includes("python3 scripts/pmo.py submit"));

    // Web Bridge HTTP contract tests for POST /api/command
    const bridge = await startWebBridge({ port: 0 });
    try {
      const hdrs = {
        "Content-Type": "application/json",
        "X-GeonGraph-Client": "web-bridge",
      };

      // Validation error -> exit_code 2 -> HTTP 400
      const valHttp = await httpRequest({
        port: bridge.port,
        method: "POST",
        reqPath: "/api/command",
        headers: hdrs,
        body: {
          task_root: taskRoot,
          task_id: "HRN-20261207-004",
          action: "approve_rerun",
          dry_run: true,
        },
      });
      assert.equal(valHttp.statusCode, 400);
      const valJson = JSON.parse(valHttp.text);
      assertEightKeys(valJson, "http_validation");
      assert.equal(valJson.exit_code, 2);
      assert.equal(valJson.command_outcome, "validation_error");

      // Real publish -> exit_code 0 -> HTTP 200
      const pubHttp = await httpRequest({
        port: bridge.port,
        method: "POST",
        reqPath: "/api/command",
        headers: hdrs,
        body: {
          task_root: taskRoot,
          task_id: "HRN-20261207-004",
          command_id: "CMD-20261207T110500Z-approve-rerun-0001",
          action: "approve_rerun",
          target_assignment_id: "ASG-01",
          target_step_id: "STEP-01",
          dry_run: false,
        },
      });
      assert.equal(pubHttp.statusCode, 200);
      const pubJson = JSON.parse(pubHttp.text);
      assertEightKeys(pubJson, "http_publish");
      assert.equal(pubJson.ok, true);
      assert.equal(pubJson.exit_code, 0);
      assert.equal(pubJson.command_outcome, "published_only");
      assert.ok(pubJson.published_path && fs.existsSync(pubJson.published_path));
      assert.equal(fs.readFileSync(statusPath, "utf8"), initialStatusText, "status.yml must NEVER be mutated");

      // Duplicate command_id collision -> exit_code 3 -> HTTP 409
      const dupHttp = await httpRequest({
        port: bridge.port,
        method: "POST",
        reqPath: "/api/command",
        headers: hdrs,
        body: {
          task_root: taskRoot,
          task_id: "HRN-20261207-004",
          command_id: "CMD-20261207T110500Z-approve-rerun-0001",
          action: "approve_rerun",
          target_assignment_id: "ASG-01",
          target_step_id: "STEP-01",
          dry_run: false,
        },
      });
      assert.equal(dupHttp.statusCode, 409);
      const dupJson = JSON.parse(dupHttp.text);
      assertEightKeys(dupJson, "http_conflict");
      assert.equal(dupJson.ok, false);
      assert.equal(dupJson.exit_code, 3);
      assert.equal(dupJson.command_outcome, "conflict_refused");

      results.push({
        step: "3. HRN-REQ-041 MCP & Web Bridge dry_run / publish / validation(2->400) / conflict(3->409)",
        status: "PASS",
        detail: "dry_run=0(no_disk), validation=2(400), publish=0(200,status_unchanged), conflict=3(409)",
      });
    } finally {
      await new Promise((resolve) => bridge.server.close(resolve));
    }

    console.log(JSON.stringify({ ok: true, results }, null, 2));
  } finally {
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("req-041-046-test failed:", err);
  process.exit(1);
});
