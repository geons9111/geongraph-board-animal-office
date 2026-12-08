#!/usr/bin/env node
/**
 * Automated tests for Live Git Status Button & Commit-Driven Auto-Refresh (HRN-REQ-043 B-side):
 *  1) Manual on-demand `git status` (force=true) on real git repo
 *  2) Dirty working tree detection (`dirty_count` + `changed_preview`)
 *  3) Automatic refresh when a new `git commit` occurs (zero-subprocess fingerprint delta -> refresh_trigger="commit_detected")
 *  4) Automatic adoption of PMO-published `pmo-git-status.json` when newer (refresh_trigger="pmo_snapshot")
 *  5) Web Bridge GET /api/git-status?force=1 (HTTP 200) and outside-allowed-root defense (HTTP 403)
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import {
  computeGitCommitFingerprint,
  getGitStatusForBoard,
  resetGitStatusCache,
} from "./git-status.mjs";
import { startWebBridge } from "./web-bridge.mjs";

function gitExec(cwd, args) {
  const res = spawnSync("git", args, {
    cwd,
    encoding: "utf8",
    windowsHide: true,
    env: {
      ...process.env,
      GIT_AUTHOR_NAME: "Test User",
      GIT_AUTHOR_EMAIL: "test@example.com",
      GIT_COMMITTER_NAME: "Test User",
      GIT_COMMITTER_EMAIL: "test@example.com",
    },
  });
  assert.equal(res.status, 0, `git ${args.join(" ")} failed: ${res.stderr}`);
  return String(res.stdout || "").trim();
}

function httpGet(port, reqPath) {
  return new Promise((resolve, reject) => {
    const req = http.request({ hostname: "127.0.0.1", port, path: reqPath, method: "GET" }, (res) => {
      const chunks = [];
      res.on("data", (c) => chunks.push(c));
      res.on("end", () =>
        resolve({ statusCode: res.statusCode, text: Buffer.concat(chunks).toString("utf8") })
      );
    });
    req.on("error", reject);
    req.end();
  });
}

async function run() {
  const results = [];
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "gg-git-status-test-"));
  const repoDir = path.join(tmpBase, "demo-repo");
  const outsideDir = path.join(tmpBase, "outside-repo");
  const pmoCfgDir = path.join(tmpBase, "pmo-cfg");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });
  fs.mkdirSync(pmoCfgDir, { recursive: true });

  const prevEnv = {
    HARNESS_TARGETS_FILE: process.env.HARNESS_TARGETS_FILE,
    HARNESS_TARGETS_JSON: process.env.HARNESS_TARGETS_JSON,
    HARNESS_VM_ROOT: process.env.HARNESS_VM_ROOT,
    HARNESS_TASK_ROOT: process.env.HARNESS_TASK_ROOT,
    HARNESS_WINDOWS_ROOT: process.env.HARNESS_WINDOWS_ROOT,
    HARNESS_PRODUCT_ROOT: process.env.HARNESS_PRODUCT_ROOT,
    HARNESS_WINDOWS_CONFIG_DIR: process.env.HARNESS_WINDOWS_CONFIG_DIR,
  };

  try {
    resetGitStatusCache();

    // Initialize clean git repo with initial commit
    gitExec(repoDir, ["init", "-b", "main"]);
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Demo\n", "utf8");
    gitExec(repoDir, ["add", "README.md"]);
    gitExec(repoDir, ["commit", "-m", "initial commit"]);
    const rev1 = gitExec(repoDir, ["rev-parse", "--short=8", "HEAD"]);

    // 1. Manual button force=true live git status
    const manual1 = getGitStatusForBoard(repoDir, {
      force: true,
      pmoConfigDirs: [pmoCfgDir],
      allowedRoots: [repoDir],
    });
    assert.equal(manual1.ok, true);
    assert.equal(manual1.source_mode, "live");
    assert.equal(manual1.refresh_trigger, "manual_button");
    assert.equal(manual1.active_branch, "main");
    assert.equal(manual1.repositories.length, 1);
    assert.equal(manual1.repositories[0].branch_rev, rev1);
    assert.equal(manual1.repositories[0].tree_state, "clean");
    results.push({
      step: "1. Manual on-demand git status (force=true)",
      status: "PASS",
      detail: `branch=${manual1.active_branch}, rev=${rev1}, state=clean`,
    });

    // 2. Dirty working tree detection
    fs.writeFileSync(path.join(repoDir, "README.md"), "# Demo updated\n", "utf8");
    const manualDirty = getGitStatusForBoard(repoDir, {
      force: true,
      pmoConfigDirs: [pmoCfgDir],
      allowedRoots: [repoDir],
    });
    assert.equal(manualDirty.ok, true);
    assert.equal(manualDirty.repositories[0].tree_state, "dirty");
    assert.equal(manualDirty.repositories[0].dirty_count, 1);
    assert.ok(manualDirty.repositories[0].changed_preview.some((l) => l.includes("README.md")));
    results.push({
      step: "2. Dirty tree & changed_preview detection",
      status: "PASS",
      detail: `state=dirty, dirty_count=1, preview=${manualDirty.repositories[0].changed_preview[0]}`,
    });

    // 3. New git commit -> passive poll (force=false) automatically detects commit & refreshes!
    const fpBefore = computeGitCommitFingerprint(repoDir).fingerprint;
    gitExec(repoDir, ["add", "README.md"]);
    gitExec(repoDir, ["commit", "-m", "second commit triggers auto-refresh"]);
    const rev2 = gitExec(repoDir, ["rev-parse", "--short=8", "HEAD"]);
    const fpAfter = computeGitCommitFingerprint(repoDir).fingerprint;
    assert.notEqual(fpAfter, fpBefore, "Commit fingerprint must change on new commit");

    const autoOnCommit = getGitStatusForBoard(repoDir, {
      force: false,
      pmoConfigDirs: [pmoCfgDir],
      allowedRoots: [repoDir],
    });
    assert.equal(autoOnCommit.ok, true);
    assert.equal(autoOnCommit.refresh_trigger, "commit_detected");
    assert.equal(autoOnCommit.commit_detected, true);
    assert.equal(autoOnCommit.repositories[0].branch_rev, rev2);
    assert.equal(autoOnCommit.repositories[0].tree_state, "clean");

    // Subsequent passive poll with no new commit returns instant cache hit
    const cachedPoll = getGitStatusForBoard(repoDir, {
      force: false,
      pmoConfigDirs: [pmoCfgDir],
      allowedRoots: [repoDir],
    });
    assert.equal(cachedPoll.cache_hit, true);
    assert.equal(cachedPoll.repositories[0].branch_rev, rev2);
    results.push({
      step: "3. Commit-driven auto-refresh (passive poll detects commit delta)",
      status: "PASS",
      detail: `rev1=${rev1} -> rev2=${rev2}, trigger=${autoOnCommit.refresh_trigger}, next_poll_cache_hit=true`,
    });

    // 4. PMO-published pmo-git-status.json newer snapshot auto-adoption
    const futureUtc = new Date(Date.now() + 30_000).toISOString().replace(/\.\d{3}Z$/, "Z");
    fs.writeFileSync(
      path.join(pmoCfgDir, "pmo-git-status.json"),
      JSON.stringify(
        {
          schema_version: "1.0",
          repo_root: repoDir,
          checked_at_utc: futureUtc,
          active_branch: "main",
          overall_summary: "PMO post-commit hook published snapshot",
          repositories: [
            {
              group: "Super",
              included_in_main: true,
              name: ". (super)",
              url: "",
              branch: "main",
              branch_rev: rev2,
              origin_synced: true,
              main_rev: rev2,
              main_synced: true,
              tree_state: "clean",
              note: "published by PMO",
            },
          ],
        },
        null,
        2
      ),
      "utf8"
    );
    const pmoAdopted = getGitStatusForBoard(repoDir, {
      force: false,
      pmoConfigDirs: [pmoCfgDir],
      allowedRoots: [repoDir],
    });
    assert.equal(pmoAdopted.ok, true);
    assert.equal(pmoAdopted.refresh_trigger, "pmo_snapshot");
    assert.equal(pmoAdopted.overall_summary, "PMO post-commit hook published snapshot");
    results.push({
      step: "4. PMO-published pmo-git-status.json auto-adoption",
      status: "PASS",
      detail: `trigger=${pmoAdopted.refresh_trigger}, repos=${pmoAdopted.repositories.length}`,
    });

    // 5. Web Bridge GET /api/git-status & security boundary
    process.env.HARNESS_TARGETS_FILE = "";
    delete process.env.HARNESS_TARGETS_JSON;
    delete process.env.HARNESS_VM_ROOT;
    delete process.env.HARNESS_TASK_ROOT;
    process.env.HARNESS_WINDOWS_ROOT = repoDir;
    process.env.HARNESS_PRODUCT_ROOT = repoDir;
    process.env.HARNESS_WINDOWS_CONFIG_DIR = pmoCfgDir;
    resetGitStatusCache();

    const bridge = await startWebBridge({ port: 0 });
    try {
      const okRes = await httpGet(
        bridge.port,
        `/api/git-status?repo_root=${encodeURIComponent(repoDir)}&force=1`
      );
      assert.equal(okRes.statusCode, 200);
      const okJson = JSON.parse(okRes.text);
      assert.equal(okJson.ok, true);
      assert.equal(okJson.repositories[0].branch_rev, rev2);

      const blockedRes = await httpGet(
        bridge.port,
        `/api/git-status?repo_root=${encodeURIComponent(outsideDir)}&force=1`
      );
      assert.equal(blockedRes.statusCode, 403, "Outside allowed root must return 403");

      results.push({
        step: "5. Web Bridge GET /api/git-status (200 ok + 403 outside-root block)",
        status: "PASS",
        detail: `ok=200(rev=${okJson.repositories[0].branch_rev}), outside=403`,
      });
    } finally {
      await new Promise((resolve) => bridge.server.close(resolve));
    }

    console.log(JSON.stringify({ ok: true, results }, null, 2));
  } finally {
    resetGitStatusCache();
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    fs.rmSync(tmpBase, { recursive: true, force: true });
  }
}

run().catch((err) => {
  console.error("git-status-test failed:", err);
  process.exit(1);
});
