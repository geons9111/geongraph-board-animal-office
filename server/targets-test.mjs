#!/usr/bin/env node
/**
 * Automated tests for multi-platform target selection (D4):
 *  - WSL2 (\\wsl.localhost\...), Linux VM / Dev Server (SMB Y:\ / UNC \\172.x.x.x),
 *    Windows Local (C:\work\* with 1-level scan_children)
 *  - target_id filtering & snapshot platform_targets payload
 *  - Web Bridge /api/targets security (403 without header) & persistence
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { classifyTaskRoot, collectTaskSnapshot, resolveTargetTask } from "./index.mjs";
import {
  getRemoteCircuitSnapshot,
  isRemotePathOffline,
  resetRemoteCircuitCache,
} from "./targets.mjs";
import { houseIdForOrigin, isLiveOrigin } from "./village.mjs";
import { startWebBridge } from "./web-bridge.mjs";

function writeMinimalTask(rootDir, taskId) {
  const taskDir = path.join(rootDir, ".agents", ".tasks", taskId);
  fs.mkdirSync(path.join(taskDir, "assignments", "ASG-01"), { recursive: true });
  fs.writeFileSync(
    path.join(taskDir, "status.yml"),
    `schema_version: "1.0"\ntask_id: ${taskId}\ntask_status: running\nrequest_version: 1\nupdated_at: "2026-12-07T11:00:00Z"\n`,
    "utf8"
  );
  fs.writeFileSync(
    path.join(taskDir, "task-request.yml"),
    `schema_version: "1.0"\ntask_id: ${taskId}\npurpose: Multi-platform target test (${taskId})\n`,
    "utf8"
  );
}

function httpRequest({ port, method = "GET", reqPath = "/", headers = {}, body = null }) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { hostname: "127.0.0.1", port, path: reqPath, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            statusCode: res.statusCode,
            text: Buffer.concat(chunks).toString("utf8"),
          })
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
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "gg-targets-test-"));
  const vmRoot = path.join(tmpBase, "vm_dev");
  const winWorkContainer = path.join(tmpBase, "win_work");
  const winSubProject = path.join(winWorkContainer, "sub-app");
  const targetsFile = path.join(tmpBase, "targets.json");

  writeMinimalTask(vmRoot, "HRN-VM-001");
  writeMinimalTask(winSubProject, "HRN-WIN-WORK-001");

  const prevEnv = {
    HARNESS_TARGETS_FILE: process.env.HARNESS_TARGETS_FILE,
    HARNESS_TARGETS_JSON: process.env.HARNESS_TARGETS_JSON,
    HARNESS_VM_ROOT: process.env.HARNESS_VM_ROOT,
    HARNESS_TASK_ROOT: process.env.HARNESS_TASK_ROOT,
    HARNESS_WINDOWS_ROOT: process.env.HARNESS_WINDOWS_ROOT,
  };

  try {
    // 1. Origin classification checks
    const cWsl = classifyTaskRoot("\\\\wsl.localhost\\Ubuntu-24.04\\home\\geon\\workspace\\proj");
    assert.equal(cWsl.origin_kind, "wsl2_live");
    assert.equal(isLiveOrigin(cWsl.origin_kind), true);
    assert.equal(houseIdForOrigin(cWsl.origin_kind), "wsl2-house");

    const cUncVm = classifyTaskRoot("\\\\192.0.2.10\\devuser\\workspace\\sample-platform");
    assert.equal(cUncVm.origin_kind, "linux_vm_live");
    assert.equal(isLiveOrigin(cUncVm.origin_kind), true);
    assert.equal(houseIdForOrigin(cUncVm.origin_kind), "wsl2-house");

    const cSmbVm = classifyTaskRoot("Y:\\workspace\\sample-platform", "linux_vm", {
      target_kind: "linux_vm",
      target_label: "Linux Dev VM",
    });
    assert.equal(cSmbVm.origin_kind, "linux_vm_live");
    assert.equal(houseIdForOrigin(cSmbVm.origin_kind), "wsl2-house");

    const cWin = classifyTaskRoot("C:\\work\\project-a", "windows", {
      target_kind: "windows",
      target_label: "Windows C:\\work",
    });
    assert.equal(cWin.origin_kind, "windows_local");
    assert.equal(houseIdForOrigin(cWin.origin_kind), "windows-house");

    results.push({
      step: "1. Multi-platform origin classification (WSL2 / SMB VM / UNC VM / Windows)",
      status: "PASS",
      detail: `wsl=${cWsl.origin_kind}, unc_vm=${cUncVm.origin_kind}, smb_vm=${cSmbVm.origin_kind}, win=${cWin.origin_kind}`,
    });

    // 2. targets.json + scan_children + target_id filtering
    fs.writeFileSync(
      targetsFile,
      JSON.stringify(
        {
          schema_version: "1.0",
          targets: [
            {
              id: "linux-vm-test",
              label: "Linux VM Test",
              kind: "linux_vm",
              root: vmRoot,
              scan_children: false,
            },
            {
              id: "win-work-test",
              label: "Windows C:\\work Test",
              kind: "windows",
              root: winWorkContainer,
              scan_children: true,
            },
          ],
        },
        null,
        2
      ),
      "utf8"
    );

    delete process.env.HARNESS_TARGETS_JSON;
    delete process.env.HARNESS_VM_ROOT;
    delete process.env.HARNESS_TASK_ROOT;
    delete process.env.HARNESS_WINDOWS_ROOT;
    process.env.HARNESS_TARGETS_FILE = targetsFile;

    const allRes = resolveTargetTask({ target_id: "all" });
    const allIds = allRes.available.map((t) => t.task_id);
    assert.ok(allIds.includes("HRN-VM-001"), "Should discover Linux VM task");
    assert.ok(allIds.includes("HRN-WIN-WORK-001"), "Should discover child project under C:\\work");

    const vmOnly = resolveTargetTask({ target_id: "linux-vm-test" });
    assert.deepEqual(vmOnly.available.map((t) => t.task_id), ["HRN-VM-001"]);
    assert.equal(vmOnly.available[0].origin_kind, "linux_vm_live");

    const winOnly = resolveTargetTask({ target_id: "win-work-test" });
    assert.deepEqual(winOnly.available.map((t) => t.task_id), ["HRN-WIN-WORK-001"]);
    assert.equal(winOnly.available[0].origin_kind, "windows_local");

    const snap = collectTaskSnapshot(vmOnly.taskRoot, vmOnly.taskId, vmOnly.available, {
      targetId: "linux-vm-test",
    });
    assert.equal(snap.active_target_id, "linux-vm-test");
    assert.ok(Array.isArray(snap.platform_targets) && snap.platform_targets.length >= 2);
    assert.equal(snap.village.houses.find((h) => h.id === "wsl2-house")?.name, "Linux VM · WSL2 하네스 팀");

    results.push({
      step: "2. scan_children & target_id switching",
      status: "PASS",
      detail: `all=${allIds.join(",")}, vmOnly=${vmOnly.taskId}, winOnly=${winOnly.taskId}`,
    });

    // 3. Web Bridge /api/targets security & CRUD
    const bridge = await startWebBridge({ port: 0 });
    try {
      const listRes = await httpRequest({ port: bridge.port, reqPath: "/api/targets" });
      assert.equal(listRes.statusCode, 200);
      const listBody = JSON.parse(listRes.text);
      assert.equal(listBody.ok, true);
      assert.ok(listBody.targets.some((t) => t.id === "linux-vm-test"));

      const unauthPost = await httpRequest({
        port: bridge.port,
        method: "POST",
        reqPath: "/api/targets",
        headers: { "Content-Type": "application/json" },
        body: { id: "blocked-t", kind: "wsl2", root: "\\\\wsl.localhost\\Ubuntu-24.04\\home\\test" },
      });
      assert.equal(unauthPost.statusCode, 403, "POST /api/targets without X-GeonGraph-Client must be 403");

      const okPost = await httpRequest({
        port: bridge.port,
        method: "POST",
        reqPath: "/api/targets",
        headers: {
          "Content-Type": "application/json",
          "X-GeonGraph-Client": "web-bridge",
        },
        body: {
          id: "wsl2-added",
          label: "WSL2 Added",
          kind: "wsl2",
          root: "\\\\wsl.localhost\\Ubuntu-24.04\\home\\geon\\workspace",
          scan_children: true,
        },
      });
      assert.equal(okPost.statusCode, 200);
      const postBody = JSON.parse(okPost.text);
      assert.equal(postBody.ok, true);
      assert.equal(postBody.target.id, "wsl2-added");

      const snapRes = await httpRequest({
        port: bridge.port,
        reqPath: "/api/snapshot?target_id=win-work-test",
      });
      assert.equal(snapRes.statusCode, 200);
      const snapJson = JSON.parse(snapRes.text);
      assert.equal(snapJson.active_target_id, "win-work-test");
      assert.equal(snapJson.task_id, "HRN-WIN-WORK-001");

      results.push({
        step: "3. Web Bridge /api/targets security & /api/snapshot?target_id",
        status: "PASS",
        detail: `list=200, post_no_hdr=403, post_ok=200, snap_filtered=${snapJson.task_id}`,
      });
    } finally {
      await new Promise((resolve) => bridge.server.close(resolve));
    }

    // 4. Remote/VM offline circuit breaker (Windows continues without stalling when VM stops)
    resetRemoteCircuitCache();
    let probeCalls = 0;
    const failingStat = () => {
      probeCalls += 1;
      const err = new Error("ENOENT");
      err.code = "ENOENT";
      throw err;
    };
    const now0 = 1_700_000_000_000;
    assert.equal(isRemotePathOffline("Y:\\workspace\\proj", { nowMs: now0, statFn: failingStat }), true);
    assert.equal(probeCalls, 1, "First probe should check volume root once");
    assert.equal(isRemotePathOffline("Y:\\.config\\ai-harness", { nowMs: now0 + 5_000, statFn: failingStat }), true);
    assert.equal(probeCalls, 1, "Second probe within cooldown must short-circuit without calling statFn");
    assert.equal(isRemotePathOffline("C:\\work\\proj", { nowMs: now0 + 5_000, statFn: failingStat }), false);
    assert.equal(probeCalls, 1, "Local C:\\ path must never trigger remote circuit");
    const snapCircuit = getRemoteCircuitSnapshot(now0 + 5_000);
    assert.equal(snapCircuit["y:\\"]?.offline, true);
    // Recovery after cooldown when VM comes back online
    assert.equal(isRemotePathOffline("Y:\\workspace\\proj", { nowMs: now0 + 65_000, statFn: () => ({}) }), false);
    assert.equal(getRemoteCircuitSnapshot(now0 + 65_000)["y:\\"], undefined);
    resetRemoteCircuitCache();

    results.push({
      step: "4. Remote/VM offline circuit breaker (Windows non-blocking resilience)",
      status: "PASS",
      detail: "first_probe=1, cached_shortcircuit=ok, local_c_bypass=ok, auto_recover_after_cooldown=ok",
    });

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
  console.error("targets-test failed:", err);
  process.exit(1);
});
