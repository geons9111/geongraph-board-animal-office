/**
 * Read-only Live Git Status & Commit-Driven Auto-Refresh Module
 * for geonGraph Board Village (HRN-REQ-043 B-side).
 *
 * Capabilities:
 *  1) On-demand live `git status` across super repository + `.gitmodules` submodules
 *     (triggered by UI "Git 상태 읽기" button via GET /api/git-status or app_read_git_status).
 *  2) Zero-subprocess Commit Fingerprint watcher: inspects `.git/HEAD`, resolved ref files,
 *     and `.git/modules/<sub >/HEAD` directly on disk (< 5 ms). Whenever ANY new commit
 *     occurs in super or any submodule, automatically refreshes the live git status cache.
 *  3) PMO-published snapshot reader: if PMO writes `~/.config/ai-harness/pmo-git-status.json`
 *     or `<repo>/.agents/.pmo-git-status.json` on commit, adopts it automatically when newer.
 *  4) VM/SMB offline circuit-breaker safe: never blocks Windows when Linux VM (Y:\) is stopped.
 */
import crypto from "node:crypto";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { isRemotePathOffline, safeStatWithCircuit } from "./targets.mjs";
import { redactSecrets } from "./village.mjs";

const MAX_SUBMODULES_DEFAULT = 24;
const GIT_CMD_TIMEOUT_MS = 4500;
const MAX_PREVIEW_LINES = 6;

const gitStatusCache = new Map();

function normalizeKey(p) {
  const resolved = path.resolve(String(p));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

export function resetGitStatusCache() {
  gitStatusCache.clear();
}

export function seedGitStatusCache(repoRoot, snapshot) {
  if (!repoRoot || !snapshot?.ok) return;
  const cacheKey = normalizeKey(path.resolve(String(repoRoot)));
  gitStatusCache.set(cacheKey, {
    snapshot,
    baselineFingerprint: snapshot.commit_fingerprint || null,
  });
}

export function formatKstTimestamp(date = new Date()) {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  return `${kst.getUTCFullYear()}-${pad(kst.getUTCMonth() + 1)}-${pad(kst.getUTCDate())} ${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}:${pad(kst.getUTCSeconds())} KST`;
}

function isWithinAllowedRoots(targetPath, allowedRoots) {
  if (!Array.isArray(allowedRoots) || allowedRoots.length === 0) return true;
  const resolved = path.resolve(String(targetPath));
  const key = normalizeKey(resolved);
  for (const root of allowedRoots) {
    if (!root) continue;
    const rKey = normalizeKey(root);
    if (key === rKey) return true;
    const prefix = rKey.endsWith(path.sep) ? rKey : `${rKey}${path.sep}`;
    if (key.startsWith(prefix)) return true;
  }
  return false;
}

function safeReadUtf8(filePath) {
  try {
    if (!safeStatWithCircuit(filePath)?.isFile()) return null;
    return fs.readFileSync(filePath, "utf8");
  } catch {
    return null;
  }
}

/**
 * Resolve the actual .git directory for a repo or submodule (handles `gitdir:` pointer files).
 */
function resolveGitDir(repoDir) {
  const dotGit = path.join(repoDir, ".git");
  const st = safeStatWithCircuit(dotGit);
  if (!st) return null;
  if (st.isDirectory()) return dotGit;
  if (st.isFile()) {
    const raw = safeReadUtf8(dotGit);
    if (!raw) return null;
    const m = raw.match(/^\s*gitdir:\s*(.+?)\s*$/im);
    if (!m) return null;
    return path.resolve(repoDir, m[1].trim());
  }
  return null;
}

/**
 * Resolve HEAD commit hash purely by reading .git files (zero git subprocess).
 */
function readHeadHashFromGitDir(gitDir) {
  if (!gitDir) return null;
  const headRaw = safeReadUtf8(path.join(gitDir, "HEAD"));
  if (!headRaw) return null;
  const trimmed = headRaw.trim();
  const refMatch = trimmed.match(/^ref:\s*(\S+)$/i);
  if (!refMatch) {
    return trimmed.slice(0, 40);
  }
  const refName = refMatch[1];
  const looseRef = safeReadUtf8(path.join(gitDir, ...refName.split("/")));
  if (looseRef && looseRef.trim()) {
    return `${refName}@${looseRef.trim().slice(0, 40)}`;
  }
  const packed = safeReadUtf8(path.join(gitDir, "packed-refs"));
  if (packed) {
    for (const line of packed.split(/\r?\n/)) {
      if (!line || line.startsWith("#") || line.startsWith("^")) continue;
      const parts = line.trim().split(/\s+/);
      if (parts.length >= 2 && parts[1] === refName) {
        return `${refName}@${parts[0].slice(0, 40)}`;
      }
    }
  }
  return `${refName}@unborn`;
}

/**
 * Parse `.gitmodules` entries (name, path, url) without spawning git.
 */
export function parseGitmodules(repoRoot) {
  const raw = safeReadUtf8(path.join(repoRoot, ".gitmodules"));
  if (!raw) return [];
  const entries = [];
  let current = null;
  for (const line of raw.split(/\r?\n/)) {
    const sec = line.match(/^\s*\[submodule\s+"([^"]+)"\]\s*$/);
    if (sec) {
      if (current && current.path) entries.push(current);
      current = { name: sec[1], path: "", url: "" };
      continue;
    }
    if (!current) continue;
    const kv = line.match(/^\s*(path|url)\s*=\s*(.+?)\s*$/);
    if (kv) {
      current[kv[1]] = kv[2].trim();
    }
  }
  if (current && current.path) entries.push(current);
  return entries;
}

/**
 * Compute a lightweight commit fingerprint for super repo + all submodules
 * using direct `.git` file reads (no subprocess). Changes whenever any commit
 * or branch switch occurs in super or any submodule.
 */
export function computeGitCommitFingerprint(repoRoot) {
  if (!repoRoot || isRemotePathOffline(repoRoot)) {
    return { ok: false, fingerprint: null, head_count: 0, heads: {} };
  }
  const resolved = path.resolve(repoRoot);
  const superGitDir = resolveGitDir(resolved);
  if (!superGitDir) {
    return { ok: false, fingerprint: null, head_count: 0, heads: {} };
  }

  const heads = {};
  const superHead = readHeadHashFromGitDir(superGitDir);
  if (superHead) heads["."] = superHead;

  const submodules = parseGitmodules(resolved).slice(0, MAX_SUBMODULES_DEFAULT);
  for (const sub of submodules) {
    const subDir = path.join(resolved, sub.path);
    const subGitDir = resolveGitDir(subDir) || path.join(superGitDir, "modules", sub.name);
    const h = readHeadHashFromGitDir(subGitDir);
    if (h) heads[sub.path] = h;
  }

  const keys = Object.keys(heads).sort();
  const payload = keys.map((k) => `${k}=${heads[k]}`).join("\n");
  const fingerprint = crypto.createHash("sha256").update(payload).digest("hex").slice(0, 16);
  return {
    ok: true,
    fingerprint,
    head_count: keys.length,
    heads,
  };
}

function runGit(repoDir, args, timeoutMs = GIT_CMD_TIMEOUT_MS) {
  const res = spawnSync("git", ["--no-optional-locks", ...args], {
    cwd: repoDir,
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 2 * 1024 * 1024,
  });
  return {
    ok: res.status === 0 && !res.error,
    stdout: String(res.stdout || "").trim(),
    stderr: String(res.stderr || "").trim(),
    status: res.status,
  };
}

function runGitRaw(repoDir, args, timeoutMs = GIT_CMD_TIMEOUT_MS) {
  const res = spawnSync("git", ["--no-optional-locks", ...args], {
    cwd: repoDir,
    encoding: "utf8",
    timeout: timeoutMs,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024,
  });
  return {
    ok: res.status === 0 && !res.error,
    stdout: String(res.stdout || ""),
    stderr: String(res.stderr || "").trim(),
    status: res.status,
  };
}

function truncateUtf8Bytes(input, maxBytes) {
  const text = String(input ?? "");
  const limit = Math.max(0, Number(maxBytes) || 0);
  const buf = Buffer.from(text, "utf8");
  if (buf.length <= limit) {
    return { text, truncated: false, bytes: buf.length };
  }
  const sliced = buf.subarray(0, limit).toString("utf8");
  return {
    text: `${sliced}\n... [truncated at ${limit} bytes]`,
    truncated: true,
    bytes: limit,
  };
}

function inspectSingleRepo(repoDir, meta) {
  const branchRes = runGit(repoDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const revRes = runGit(repoDir, ["rev-parse", "--short=8", "HEAD"]);
  const statusRes = runGit(repoDir, ["status", "--porcelain"]);
  const logRes = runGit(repoDir, ["log", "-1", "--format=%s%x1f%cI"]);

  const branch = branchRes.ok && branchRes.stdout ? branchRes.stdout : "unknown";
  const branchRev = revRes.ok && revRes.stdout ? revRes.stdout : "—";
  const isDetached = branch === "HEAD";

  // Origin sync check (local remote-tracking ref, zero network)
  let originSynced = false;
  if (!isDetached && branch !== "unknown" && branchRev !== "—") {
    const origRes = runGit(repoDir, ["rev-parse", "--short=8", `refs/remotes/origin/${branch}`]);
    if (origRes.ok && origRes.stdout) {
      originSynced = origRes.stdout === branchRev;
    }
  }

  // Main sync check (local main or origin/main)
  let mainRev = "—";
  let mainSynced = false;
  const mainLocal = runGit(repoDir, ["rev-parse", "--short=8", "refs/heads/main"]);
  const mainRemote = mainLocal.ok && mainLocal.stdout
    ? mainLocal
    : runGit(repoDir, ["rev-parse", "--short=8", "refs/remotes/origin/main"]);
  if (mainRemote.ok && mainRemote.stdout) {
    mainRev = mainRemote.stdout;
    mainSynced = branchRev !== "—" && mainRev === branchRev;
  }

  // Porcelain parsing
  const porcelainLines = statusRes.ok && statusRes.stdout
    ? statusRes.stdout.split(/\r?\n/).filter((l) => l.trim().length > 0)
    : [];
  const hasConflict = porcelainLines.some((l) => /^(?:UU|AA|DD|AU|UA|DU|UD)\s/.test(l));
  let treeState = "clean";
  if (hasConflict) treeState = "conflict";
  else if (porcelainLines.length > 0) treeState = "dirty";
  else if (isDetached) treeState = "detached";

  const [subjectRaw = "", commitTsRaw = ""] = (logRes.ok ? logRes.stdout : "").split("\x1f");
  const commitSubject = subjectRaw.trim();
  const commitTs = commitTsRaw.trim();

  let url = meta.url || "";
  if (!url) {
    const remoteUrl = runGit(repoDir, ["remote", "get-url", "origin"]);
    if (remoteUrl.ok && remoteUrl.stdout) url = remoteUrl.stdout;
  }

  const noteParts = [];
  if (treeState === "dirty") noteParts.push(`미커밋 ${porcelainLines.length}건`);
  else if (treeState === "conflict") noteParts.push(`충돌 ${porcelainLines.length}건`);
  else if (treeState === "detached") noteParts.push("detached HEAD");
  if (commitSubject) noteParts.push(commitSubject.slice(0, 90));

  return {
    group: meta.group,
    included_in_main: meta.included_in_main,
    name: meta.name,
    url,
    branch,
    branch_rev: branchRev,
    origin_synced: originSynced,
    main_rev: mainRev,
    main_synced: mainSynced,
    tree_state: treeState,
    dirty_count: porcelainLines.length,
    changed_preview: porcelainLines.slice(0, MAX_PREVIEW_LINES),
    commit_subject: commitSubject,
    commit_ts: commitTs,
    note: noteParts.join(" · ") || "clean",
  };
}

/**
 * Execute live read-only `git status` across super repo + `.gitmodules` submodules.
 */
export function collectLiveGitStatus(
  repoRoot,
  { refreshTrigger = "manual_button", maxSubmodules = MAX_SUBMODULES_DEFAULT, now = new Date() } = {}
) {
  const resolved = path.resolve(String(repoRoot));
  if (isRemotePathOffline(resolved)) {
    return {
      ok: false,
      offline: true,
      repo_root: resolved,
      error: "원격 볼륨/VM 오프라인 (자동 스킵 · Windows 단독 계속 동작)",
    };
  }
  const superGitDir = resolveGitDir(resolved);
  if (!superGitDir) {
    return {
      ok: false,
      offline: false,
      repo_root: resolved,
      error: `Git 리포지토리가 아닙니다 (.git 미탐지): ${resolved}`,
    };
  }

  const fp = computeGitCommitFingerprint(resolved);
  const repos = [];

  repos.push(
    inspectSingleRepo(resolved, {
      group: "Super",
      included_in_main: true,
      name: ". (super)",
      url: "",
    })
  );

  const submodules = parseGitmodules(resolved).slice(0, maxSubmodules);
  let nonAppIdx = 1;
  let appIdx = 1;
  for (const sub of submodules) {
    const subDir = path.join(resolved, sub.path);
    if (!resolveGitDir(subDir)) continue;
    const isAppExcluded = /(?:meta-[^-]+-apps|eval-apps)/i.test(sub.path);
    const group = isAppExcluded ? `앱 ${appIdx++} (제외)` : `서브 ${nonAppIdx++}`;
    repos.push(
      inspectSingleRepo(subDir, {
        group,
        included_in_main: !isAppExcluded,
        name: sub.path.replace(/\\/g, "/"),
        url: sub.url || "",
      })
    );
  }

  const total = repos.length;
  const cleanCount = repos.filter((r) => r.tree_state === "clean").length;
  const dirtyCount = repos.filter((r) => r.tree_state === "dirty" || r.tree_state === "conflict").length;
  const originSyncedCount = repos.filter((r) => r.origin_synced).length;
  const activeBranch = repos[0]?.branch || "unknown";
  const checkedAtUtc = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const checkedAtKst = formatKstTimestamp(now);

  const overallSummary = `총 ${total}개 리포지토리 · clean ${cleanCount}/${total} · 미커밋/이상 ${dirtyCount}건 · origin 일치 ${originSyncedCount}/${total}`;

  return {
    ok: true,
    source_mode: "live",
    refresh_trigger: refreshTrigger,
    repo_root: resolved,
    checked_at: checkedAtKst,
    checked_at_utc: checkedAtUtc,
    checked_at_ms: now.getTime(),
    commit_fingerprint: fp.fingerprint,
    head_count: fp.head_count,
    active_branch: activeBranch,
    overall_summary: overallSummary,
    repositories: repos,
    pmo_auto_refresh: true,
  };
}

function repoBasenameKey(p) {
  if (!p || typeof p !== "string") return "";
  const cleaned = p.trim().replace(/[\\/]+$/, "");
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  return (parts[parts.length - 1] || "").toLowerCase();
}

export function writeBoardGitStatusMirror(snapshot, pmoConfigDirs = []) {
  if (!snapshot?.ok || !Array.isArray(pmoConfigDirs) || pmoConfigDirs.length === 0) return null;
  for (const dir of pmoConfigDirs) {
    if (!dir || typeof dir !== "string" || !dir.trim()) continue;
    if (isRemotePathOffline(dir)) continue;
    const st = safeStatWithCircuit(dir);
    if (!st || !st.isDirectory()) continue;
    try {
      const target = path.join(dir.trim(), "board-git-status.json");
      const tmp = `${target}.tmp.${process.pid}.${Date.now()}`;
      fs.writeFileSync(tmp, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
      fs.renameSync(tmp, target);
      return target;
    } catch {
      // Best-effort mirror write; never fail read path
    }
  }
  return null;
}

/**
 * Read a PMO-published (or peer board commit-watcher) git status JSON snapshot
 * from `~/.config/ai-harness/pmo-git-status.json`, `board-git-status.json`,
 * or `<repoRoot>/.agents/.pmo-git-status.json`.
 */
export function readPmoGitStatusSnapshot(pmoConfigDirs = [], repoRoot = null) {
  const candidates = [];
  if (repoRoot) {
    candidates.push({ path: path.join(path.resolve(repoRoot), ".agents", ".pmo-git-status.json"), kind: "pmo_snapshot" });
  }
  for (const dir of pmoConfigDirs) {
    if (dir && typeof dir === "string" && dir.trim()) {
      candidates.push({ path: path.join(dir.trim(), "pmo-git-status.json"), kind: "pmo_snapshot" });
      candidates.push({ path: path.join(dir.trim(), "board-git-status.json"), kind: "commit_detected" });
    }
  }

  let best = null;
  for (const cand of candidates) {
    const filePath = cand.path;
    if (isRemotePathOffline(filePath)) continue;
    const st = safeStatWithCircuit(filePath);
    if (!st || !st.isFile()) continue;
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      if (!parsed || !Array.isArray(parsed.repositories)) continue;
      if (repoRoot && parsed.repo_root) {
        const sameFull = normalizeKey(parsed.repo_root) === normalizeKey(repoRoot);
        const sameBase = repoBasenameKey(parsed.repo_root) && repoBasenameKey(parsed.repo_root) === repoBasenameKey(repoRoot);
        if (!sameFull && !sameBase) continue;
      }
      const tsMs = Date.parse(parsed.checked_at_utc || "") || st.mtimeMs;
      if (!best || tsMs > best.checked_at_ms) {
        best = {
          ok: true,
          source_mode: "live",
          refresh_trigger: parsed.refresh_trigger || cand.kind,
          repo_root: parsed.repo_root || (repoRoot ? path.resolve(repoRoot) : ""),
          checked_at: parsed.checked_at || formatKstTimestamp(new Date(tsMs)),
          checked_at_utc: parsed.checked_at_utc || new Date(tsMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
          checked_at_ms: tsMs,
          commit_fingerprint: parsed.commit_fingerprint || null,
          head_count: Number(parsed.head_count ?? parsed.repositories.length),
          active_branch: String(parsed.active_branch || parsed.repositories[0]?.branch || "unknown"),
          overall_summary: String(parsed.overall_summary || `PMO 자동 갱신 · ${parsed.repositories.length}개 리포지토리`),
          repositories: parsed.repositories,
          pmo_snapshot_path: filePath,
          pmo_auto_refresh: true,
        };
      }
    } catch {
      // Ignore malformed JSON
    }
  }
  return best;
}

/**
 * Unified board entry point:
 *  - force=true  : immediately execute live `git status` ("manual_button") and update cache.
 *  - force=false : check PMO-published snapshot + zero-subprocess commit fingerprint.
 *                  If a new commit occurred since baseline/last scan, automatically re-run
 *                  live `git status` ("commit_detected") so the board stays fresh on every commit!
 */
export function getGitStatusForBoard(
  repoRoot,
  {
    force = false,
    pmoConfigDirs = [],
    allowedRoots = null,
    now = new Date(),
  } = {}
) {
  if (!repoRoot || typeof repoRoot !== "string" || !repoRoot.trim()) {
    return {
      ok: false,
      source_mode: "unconfigured",
      error: "조회할 리포지토리 경로(repo_root)가 지정되지 않았습니다.",
    };
  }
  const resolved = path.resolve(repoRoot.trim());
  if (allowedRoots && !isWithinAllowedRoots(resolved, allowedRoots)) {
    return {
      ok: false,
      forbidden: true,
      repo_root: resolved,
      error: `허용된 워크스페이스 외부 경로는 Git 상태 조회가 차단됩니다: ${resolved}`,
    };
  }
  if (isRemotePathOffline(resolved)) {
    return {
      ok: false,
      offline: true,
      source_mode: "offline",
      repo_root: resolved,
      error: "원격 볼륨/VM 오프라인 (자동 스킵 · Windows 단독 계속 동작)",
    };
  }

  const cacheKey = normalizeKey(resolved);
  const cached = gitStatusCache.get(cacheKey) || null;

  // 1) Explicit user button click → run fresh live git status now
  if (force) {
    const live = collectLiveGitStatus(resolved, { refreshTrigger: "manual_button", now });
    if (live.ok) {
      gitStatusCache.set(cacheKey, {
        snapshot: live,
        baselineFingerprint: live.commit_fingerprint,
      });
      if (process.platform !== "win32") {
        writeBoardGitStatusMirror(live, pmoConfigDirs);
      }
      return live;
    }
    // Fallback for SMB-mapped shares where Samba vetoes `.git`: return latest PMO/VM snapshot if available
    const pmoFallback = readPmoGitStatusSnapshot(pmoConfigDirs, resolved);
    if (pmoFallback) {
      gitStatusCache.set(cacheKey, {
        snapshot: pmoFallback,
        baselineFingerprint: pmoFallback.commit_fingerprint || cached?.baselineFingerprint || null,
      });
      return pmoFallback;
    }
    return { ...live, dot_git_hidden: true };
  }

  // 2) Passive poll: check PMO-published snapshot first (written by PMO or peer VM watcher on commit)
  const pmoSnap = readPmoGitStatusSnapshot(pmoConfigDirs, resolved);
  const cachedMs = cached?.snapshot?.checked_at_ms || 0;
  if (pmoSnap && pmoSnap.checked_at_ms > cachedMs) {
    const fp = computeGitCommitFingerprint(resolved);
    gitStatusCache.set(cacheKey, {
      snapshot: pmoSnap,
      baselineFingerprint: fp.fingerprint || pmoSnap.commit_fingerprint || cached?.baselineFingerprint || null,
    });
    return { ...pmoSnap, commit_detected: true };
  }

  // 3) Zero-subprocess Commit Fingerprint watch: auto-refresh whenever ANY commit lands!
  const fp = computeGitCommitFingerprint(resolved);
  if (!fp.ok) {
    return cached?.snapshot || {
      ok: true,
      source_mode: "standby",
      repo_root: resolved,
      commit_fingerprint: null,
      head_count: 0,
      pmo_auto_refresh: true,
    };
  }

  if (!cached) {
    // Establish initial baseline without spawning git subprocesses on cold page open
    gitStatusCache.set(cacheKey, {
      snapshot: null,
      baselineFingerprint: fp.fingerprint,
    });
    return {
      ok: true,
      source_mode: "standby",
      repo_root: resolved,
      commit_fingerprint: fp.fingerprint,
      head_count: fp.head_count,
      pmo_auto_refresh: true,
    };
  }

  if (cached.baselineFingerprint && fp.fingerprint !== cached.baselineFingerprint) {
    // New commit detected in super or submodule → auto-refresh live git status!
    const live = collectLiveGitStatus(resolved, { refreshTrigger: "commit_detected", now });
    if (live.ok) {
      gitStatusCache.set(cacheKey, {
        snapshot: live,
        baselineFingerprint: live.commit_fingerprint || fp.fingerprint,
      });
      if (process.platform !== "win32") {
        writeBoardGitStatusMirror(live, pmoConfigDirs);
      }
      return { ...live, commit_detected: true };
    }
  }

  if (cached.snapshot) {
    return { ...cached.snapshot, cache_hit: true };
  }

  return {
    ok: true,
    source_mode: "standby",
    repo_root: resolved,
    commit_fingerprint: fp.fingerprint,
    head_count: fp.head_count,
    pmo_auto_refresh: true,
  };
}

/**
 * Collect strictly read-only inline `git diff` (staged + unstaged + stat + porcelain files)
 * for either the super repository or a submodule strictly listed in `.gitmodules`.
 */
export function collectRepoGitDiff(
  repoRoot,
  repoName = ". (super)",
  { allowedRoots = null, maxBytes = 48000, now = new Date() } = {}
) {
  if (!repoRoot || typeof repoRoot !== "string" || !repoRoot.trim()) {
    return {
      ok: false,
      error: "조회할 리포지토리 경로(repo_root)가 지정되지 않았습니다.",
    };
  }

  const resolved = path.resolve(repoRoot.trim());
  if (allowedRoots && !isWithinAllowedRoots(resolved, allowedRoots)) {
    return {
      ok: false,
      forbidden: true,
      repo_root: resolved,
      error: `허용된 워크스페이스 외부 경로는 Git Diff 조회가 차단됩니다: ${resolved}`,
    };
  }

  if (isRemotePathOffline(resolved)) {
    return {
      ok: false,
      offline: true,
      repo_root: resolved,
      error: "원격 볼륨/VM 오프라인 (자동 스킵 · Windows 단독 계속 동작)",
    };
  }

  const rawName = String(repoName ?? ". (super)").trim();
  let targetDir = resolved;
  let resolvedRepoName = ". (super)";

  if (rawName !== "" && rawName !== ". (super)" && rawName !== ".") {
    const normReq = rawName.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    if (
      rawName.includes("..") ||
      normReq.includes("..") ||
      normReq.includes("\0") ||
      path.isAbsolute(rawName) ||
      /^[a-zA-Z]:/.test(rawName)
    ) {
      return {
        ok: false,
        forbidden: true,
        repo_root: resolved,
        repo_name: rawName,
        error: `허용되지 않은 리포지토리 경로(상위 경로 탐색/절대 경로 차단): ${rawName}`,
      };
    }

    const submodules = parseGitmodules(resolved);
    const matched = submodules.find(
      (sub) => sub.path.replace(/\\/g, "/").replace(/^\/+|\/+$/g, "") === normReq
    );
    if (!matched) {
      return {
        ok: false,
        forbidden: true,
        repo_root: resolved,
        repo_name: rawName,
        error: `.gitmodules에 등록되지 않은 리포지토리 경로는 차단됩니다: ${rawName}`,
      };
    }

    targetDir = path.resolve(resolved, matched.path);
    if (!isWithinAllowedRoots(targetDir, [resolved])) {
      return {
        ok: false,
        forbidden: true,
        repo_root: resolved,
        repo_name: rawName,
        error: `서브모듈 경로가 워크스페이스 범위를 벗어납니다: ${rawName}`,
      };
    }
    resolvedRepoName = matched.path.replace(/\\/g, "/");
  }

  if (!resolveGitDir(targetDir)) {
    return {
      ok: false,
      dot_git_hidden: true,
      repo_root: resolved,
      repo_name: resolvedRepoName,
      error: `Git 리포지토리가 아니거나 .git이 숨겨져 있습니다: ${targetDir}`,
    };
  }

  const branchRes = runGit(targetDir, ["rev-parse", "--abbrev-ref", "HEAD"]);
  const revRes = runGit(targetDir, ["rev-parse", "--short=8", "HEAD"]);
  const statusRes = runGitRaw(targetDir, ["status", "--porcelain"]);
  const statUnstagedRes = runGitRaw(targetDir, ["diff", "--stat"]);
  const statStagedRes = runGitRaw(targetDir, ["diff", "--staged", "--stat"]);
  const stagedRes = runGitRaw(targetDir, ["diff", "--staged"]);
  const unstagedRes = runGitRaw(targetDir, ["diff"]);

  const files = [];
  if (statusRes.ok && statusRes.stdout) {
    for (const line of statusRes.stdout.split(/\r?\n/)) {
      if (!line || line.length < 3) continue;
      const stCode = line.slice(0, 2).trim() || "M";
      const fPath = line.slice(3).trim();
      if (fPath) {
        files.push({ status: stCode, path: fPath });
      }
    }
  }

  const statParts = [];
  const rawStagedStat = statStagedRes.ok ? statStagedRes.stdout.trim() : "";
  const rawUnstagedStat = statUnstagedRes.ok ? statUnstagedRes.stdout.trim() : "";
  if (rawStagedStat) statParts.push(`[staged]\n${rawStagedStat}`);
  if (rawUnstagedStat) statParts.push(rawStagedStat ? `[unstaged]\n${rawUnstagedStat}` : rawUnstagedStat);
  const statClean = redactSecrets(statParts.join("\n\n"));

  const rawStaged = redactSecrets(stagedRes.ok ? stagedRes.stdout : "");
  const rawUnstaged = redactSecrets(unstagedRes.ok ? unstagedRes.stdout : "");

  const limitTotal = Math.max(1024, Number(maxBytes) || 48000);
  const stagedFullBytes = Buffer.byteLength(rawStaged, "utf8");
  const unstagedFullBytes = Buffer.byteLength(rawUnstaged, "utf8");

  let stagedLimit = limitTotal;
  let unstagedLimit = limitTotal;
  if (stagedFullBytes + unstagedFullBytes > limitTotal) {
    const half = Math.floor(limitTotal / 2);
    if (stagedFullBytes <= half) {
      stagedLimit = stagedFullBytes;
      unstagedLimit = limitTotal - stagedFullBytes;
    } else if (unstagedFullBytes <= half) {
      unstagedLimit = unstagedFullBytes;
      stagedLimit = limitTotal - unstagedFullBytes;
    } else {
      stagedLimit = half;
      unstagedLimit = limitTotal - half;
    }
  }

  const stagedCut = truncateUtf8Bytes(rawStaged, stagedLimit);
  const unstagedCut = truncateUtf8Bytes(rawUnstaged, unstagedLimit);

  return {
    ok: true,
    repo_root: resolved,
    repo_name: resolvedRepoName,
    branch: branchRes.ok && branchRes.stdout ? branchRes.stdout : "unknown",
    branch_rev: revRes.ok && revRes.stdout ? revRes.stdout : "—",
    files,
    stat: statClean,
    staged_diff: stagedCut.text,
    unstaged_diff: unstagedCut.text,
    truncated: Boolean(stagedCut.truncated || unstagedCut.truncated),
    checked_at: formatKstTimestamp(now),
  };
}
