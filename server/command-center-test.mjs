#!/usr/bin/env node
/**
 * Automated tests for Dual-Mode Engineering Command Center:
 *  1) collectRepoGitDiff on temp git repo with staged + unstaged edits (+/- lines, secret redaction)
 *     + traversal `../escape` & unregistered submodule blocked (forbidden: true)
 *  2) collectLiveRosterSnapshot parsing real YAML team-roster.yml + .github/skills/ dirs
 *  3) Web Bridge GET /api/git-diff (200 ok + 403 outside/traversal) and GET /api/roster (200 ok)
 *     + GET /api/snapshot live_roster wiring + dual-mode UI markers in dist/app.html
 */
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { collectRepoGitDiff, resetGitStatusCache } from "./git-status.mjs";
import { collectLiveRosterSnapshot } from "./roster.mjs";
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
  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "gg-command-center-test-"));
  const repoDir = path.join(tmpBase, "demo-workspace");
  const outsideDir = path.join(tmpBase, "outside-workspace");
  fs.mkdirSync(repoDir, { recursive: true });
  fs.mkdirSync(outsideDir, { recursive: true });

  const prevEnv = {
    HARNESS_TARGETS_FILE: process.env.HARNESS_TARGETS_FILE,
    HARNESS_TARGETS_JSON: process.env.HARNESS_TARGETS_JSON,
    HARNESS_VM_ROOT: process.env.HARNESS_VM_ROOT,
    HARNESS_TASK_ROOT: process.env.HARNESS_TASK_ROOT,
    HARNESS_WINDOWS_ROOT: process.env.HARNESS_WINDOWS_ROOT,
    HARNESS_PRODUCT_ROOT: process.env.HARNESS_PRODUCT_ROOT,
    HARNESS_VM_BOARD_URL: process.env.HARNESS_VM_BOARD_URL,
  };

  try {
    resetGitStatusCache();

    // 1. Setup git repo with staged + unstaged edits (including secret redaction check)
    gitExec(repoDir, ["init", "-b", "main"]);
    fs.writeFileSync(
      path.join(repoDir, "app.c"),
      "int main(void) {\n  int a = 1;\n  return a;\n}\n",
      "utf8"
    );
    fs.writeFileSync(path.join(repoDir, "notes.txt"), "line one\nline two\n", "utf8");
    gitExec(repoDir, ["add", "app.c", "notes.txt"]);
    gitExec(repoDir, ["commit", "-m", "initial commit"]);

    // Staged edit in app.c
    fs.writeFileSync(
      path.join(repoDir, "app.c"),
      "int main(void) {\n  int a = 42;\n  return a;\n}\n",
      "utf8"
    );
    gitExec(repoDir, ["add", "app.c"]);

    // Unstaged edit in notes.txt with a synthetic token to verify redaction
    const fakeSecret = ["gh", "p_", "1234567890abcdefghij1234567890"].join("");
    fs.writeFileSync(
      path.join(repoDir, "notes.txt"),
      `line one\nline two updated\ntoken=${fakeSecret}\n`,
      "utf8"
    );

    const diffOk = collectRepoGitDiff(repoDir, ". (super)", { allowedRoots: [repoDir] });
    assert.equal(diffOk.ok, true);
    assert.equal(diffOk.repo_name, ". (super)");
    assert.equal(diffOk.branch, "main");
    assert.ok(diffOk.branch_rev && diffOk.branch_rev !== "—");
    assert.ok(Array.isArray(diffOk.files) && diffOk.files.length >= 2);
    assert.ok(diffOk.staged_diff.includes("-  int a = 1;"), "Missing staged removed line");
    assert.ok(diffOk.staged_diff.includes("+  int a = 42;"), "Missing staged added line");
    assert.ok(diffOk.unstaged_diff.includes("-line two"), "Missing unstaged removed line");
    assert.ok(diffOk.unstaged_diff.includes("+line two updated"), "Missing unstaged added line");
    assert.ok(!diffOk.unstaged_diff.includes("1234567890abcdefghij"), "Secret token was not redacted in git diff!");
    assert.ok(diffOk.unstaged_diff.includes("[REDACTED]"), "Redacted marker missing in git diff");

    // Traversal & unregistered submodule checks
    const travRes = collectRepoGitDiff(repoDir, "../escape", { allowedRoots: [repoDir] });
    assert.equal(travRes.ok, false);
    assert.equal(travRes.forbidden, true, "../escape must be blocked with forbidden: true");

    const unregRes = collectRepoGitDiff(repoDir, "not-in-gitmodules/sub", { allowedRoots: [repoDir] });
    assert.equal(unregRes.ok, false);
    assert.equal(unregRes.forbidden, true, "Unregistered submodule must be blocked with forbidden: true");

    const outRes = collectRepoGitDiff(outsideDir, ". (super)", { allowedRoots: [repoDir] });
    assert.equal(outRes.ok, false);
    assert.equal(outRes.forbidden, true, "Outside allowedRoots must be blocked with forbidden: true");

    results.push({
      step: "1. collectRepoGitDiff (staged+unstaged +/- lines, secret redaction, traversal block)",
      status: "PASS",
      detail: `files=${diffOk.files.length}, branch=${diffOk.branch}@${diffOk.branch_rev}, traversal=forbidden, outside=forbidden`,
    });

    // 2. collectLiveRosterSnapshot (dynamic adapters/<adapter>/team-roster.yml + .github/skills/)
    const rosterDir = path.join(repoDir, "90_common", "devenv-ai-harness", "adapters", "sample");
    fs.mkdirSync(rosterDir, { recursive: true });
    fs.writeFileSync(
      path.join(rosterDir, "team-roster.yml"),
      [
        'version: "1.0"',
        "teams:",
        "  - id: swe-worker",
        '    name: "SWE Dedicated Engineer"',
        "    model: inherit",
        "    skills:",
        "      - test-driven-development",
        "      - documentation-and-adrs",
        "    responsibilities:",
        '      - "M7 FreeRTOS firmware implementation"',
        "    prohibited:",
        '      - "Direct hardware flashing"',
        "  - id: qa-verify-worker",
        '    name: "QA Worker"',
        "    model: flash",
        "    skills:",
        "      - linux-target-diagnostics",
        "    responsibilities:",
        '      - "Independent verification"',
        "    prohibited:",
        '      - "Modifying source code"',
      ].join("\n") + "\n",
      "utf8"
    );

    const skillsRoot = path.join(repoDir, ".github", "skills");
    fs.mkdirSync(path.join(skillsRoot, "test-driven-development"), { recursive: true });
    fs.mkdirSync(path.join(skillsRoot, "documentation-and-adrs"), { recursive: true });
    fs.mkdirSync(path.join(skillsRoot, "linux-target-diagnostics"), { recursive: true });
    fs.writeFileSync(path.join(skillsRoot, "README.md"), "# Skills\n", "utf8");

    const rosterSnap = collectLiveRosterSnapshot(repoDir, { allowedRoots: [repoDir] });
    assert.equal(rosterSnap.ok, true);
    assert.equal(rosterSnap.source_mode, "live");
    assert.equal(rosterSnap.version, "1.0");
    assert.equal(rosterSnap.teams.length, 2);
    assert.equal(rosterSnap.teams[0].id, "swe-worker");
    assert.equal(rosterSnap.teams[0].model, "inherit");
    assert.deepEqual(rosterSnap.skills_catalog, [
      "documentation-and-adrs",
      "linux-target-diagnostics",
      "test-driven-development",
    ]);

    results.push({
      step: "2. collectLiveRosterSnapshot (team-roster.yml + .github/skills/)",
      status: "PASS",
      detail: `version=${rosterSnap.version}, teams=${rosterSnap.teams.length}, skills=${rosterSnap.skills_catalog.length}`,
    });

    // 3. Web Bridge GET /api/git-diff + GET /api/roster + GET /api/snapshot + HTML markers (ephemeral port: 0)
    process.env.HARNESS_TARGETS_FILE = path.join(tmpBase, "empty-targets.json");
    process.env.HARNESS_TARGETS_JSON = "[]";
    process.env.HARNESS_VM_ROOT = repoDir;
    process.env.HARNESS_TASK_ROOT = repoDir;
    process.env.HARNESS_WINDOWS_ROOT = repoDir;
    process.env.HARNESS_PRODUCT_ROOT = repoDir;
    // Prevent proxy calls during unit test
    process.env.HARNESS_VM_BOARD_URL = "http://127.0.0.1:1";
    resetGitStatusCache();

    const bridge = await startWebBridge({ port: 0 });
    try {
      const diffHttpOk = await httpGet(
        bridge.port,
        `/api/git-diff?repo_root=${encodeURIComponent(repoDir)}&repo_name=${encodeURIComponent(". (super)")}`
      );
      assert.equal(diffHttpOk.statusCode, 200);
      const diffHttpJson = JSON.parse(diffHttpOk.text);
      assert.equal(diffHttpJson.ok, true);
      assert.ok(diffHttpJson.staged_diff.includes("+  int a = 42;"));
      assert.ok(diffHttpJson.unstaged_diff.includes("+line two updated"));

      const diffHttpTrav = await httpGet(
        bridge.port,
        `/api/git-diff?repo_root=${encodeURIComponent(repoDir)}&repo_name=${encodeURIComponent("../escape")}`
      );
      assert.equal(diffHttpTrav.statusCode, 403, "Traversal repo_name must return 403");

      const diffHttpOut = await httpGet(
        bridge.port,
        `/api/git-diff?repo_root=${encodeURIComponent(outsideDir)}&repo_name=.`
      );
      assert.equal(diffHttpOut.statusCode, 403, "Outside repo_root must return 403");

      const rosterHttpOk = await httpGet(
        bridge.port,
        `/api/roster?repo_root=${encodeURIComponent(repoDir)}`
      );
      assert.equal(rosterHttpOk.statusCode, 200);
      const rosterHttpJson = JSON.parse(rosterHttpOk.text);
      assert.equal(rosterHttpJson.ok, true);
      assert.equal(rosterHttpJson.source_mode, "live");
      assert.equal(rosterHttpJson.teams.length, 2);
      assert.equal(rosterHttpJson.skills_catalog.length, 3);

      const snapHttp = await httpGet(bridge.port, "/api/snapshot");
      assert.equal(snapHttp.statusCode, 200);
      const snapJson = JSON.parse(snapHttp.text);
      assert.equal(snapJson.live_roster?.source_mode, "live");
      assert.equal(snapJson.live_roster?.teams?.length, 2);

      const htmlRes = await httpGet(bridge.port, "/");
      assert.equal(htmlRes.statusCode, 200);
      assert.ok(htmlRes.text.includes("top-mandatory-banner"), "Missing top-mandatory-banner");
      assert.ok(htmlRes.text.includes("geonGraph VILLAGE"), "Missing geonGraph VILLAGE");
      assert.ok(htmlRes.text.includes('name="geongraph-transport" content="web-bridge"'), "Missing geongraph-transport");
      assert.ok(htmlRes.text.includes("커맨드 센터"), "Missing Dual-Mode Command Center label");
      assert.ok(htmlRes.text.includes("wb-mode-switch"), "Missing wb-mode-switch class");

      results.push({
        step: "3. Web Bridge /api/git-diff (200+403), /api/roster (200), /api/snapshot, dual-mode HTML",
        status: "PASS",
        detail: `git_diff=200, traversal=403, outside=403, roster=200(teams=2,skills=3), dual_mode_html=verified`,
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
  console.error("command-center-test failed:", err);
  process.exit(1);
});
