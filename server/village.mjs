/**
 * geonGraph Village — Read-only backend scanner for:
 *  - Work Queue classification (needs_review | in_progress | closed)
 *  - 6 Team Houses (PM Hall, PMO Tower, WSL2 House, Windows House, Sol Guild, Training Hut)
 *  - Team-to-Team Topology Links (including forbidden boundary rule)
 *  - Live Unified RPG Dialogue Feed (events, inbox cmds, handoffs, transcripts, sol docs)
 *  - Live Directory Trees & Safe Read-Only File Preview with Secret Redaction
 *
 * Strictly READ-ONLY: never writes or mutates any harness or workspace file.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import yaml from "js-yaml";
import { resolveDefaultBrainRoot } from "./top-mandatory.mjs";
import { expandTargetWorkspaceRoots, isRemotePathOffline, loadPlatformTargets } from "./targets.mjs";

const ANOMALY_KEYS = [
  "plan_delayed",
  "report_missing",
  "process_exited",
  "no_progress",
  "unobservable",
];

const ANOMALY_LABELS_KO = {
  plan_delayed: "계획 지연",
  report_missing: "보고 누락",
  process_exited: "프로세스 이탈",
  no_progress: "무진전",
  unobservable: "관측 불능",
};

const CLOSED_STATUSES = new Set(["completed", "aborted", "failed", "cancelled"]);
const TREE_IGNORE_DIRS = new Set([".git", "node_modules", "__pycache__", ".venv", "venv"]);

const MAX_TREE_DEPTH = 3;
const MAX_TREE_NODES_PER_HOUSE = 50;
const RECENT_FILE_WINDOW_MS = 10 * 60 * 1000;
const ACTIVE_SUBAGENT_WINDOW_MS = 5 * 60 * 1000;
const SUBAGENT_SCAN_WINDOW_MS = 6 * 60 * 60 * 1000;
const TRANSCRIPT_TAIL_BYTES = 32 * 1024;
const MAX_PREVIEW_BYTES = 16 * 1024;
const MAX_DIALOGUES = 60;

const PEM_START = ["-----", "BEGIN"].join("");
const PEM_END = ["-----", "END"].join("");
const OPENAI_PREFIX = ["s", "k-"].join("");
const GH_PAT_PREFIX = ["github", "pat", ""].join("_");
const AWS_KEY_PREFIX = ["AK", "IA"].join("");

const SECRET_PATTERNS = [
  new RegExp(
    `${PEM_START} [A-Z0-9 ]*PRIVATE KEY-----[\\s\\S]*?${PEM_END} [A-Z0-9 ]*PRIVATE KEY-----`,
    "g"
  ),
  new RegExp(`\\b${OPENAI_PREFIX}(?:proj-|live-|test-)?[A-Za-z0-9_-]{16,}\\b`, "g"),
  /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b/g,
  new RegExp(`\\b${GH_PAT_PREFIX}[A-Za-z0-9_]{20,}\\b`, "g"),
  /\bAIza[0-9A-Za-z_-]{20,}\b/g,
  /\bxox[baprs]-[0-9A-Za-z-]{10,}\b/g,
  new RegExp(`\\b${AWS_KEY_PREFIX}[0-9A-Z]{16}\\b`, "g"),
  /\b(Bearer\s+)[A-Za-z0-9._~+/-]{12,}=*/gi,
  /\b((?:api[_-]?key|access[_-]?token|refresh[_-]?token|auth[_-]?token|client[_-]?secret|password|passwd|secret[_-]?key|private[_-]?key|webhook[_-]?secret|token)\s*[:=]\s*["']?)([^\s"',;}{`]{6,})(["']?)/gi,
];

export function redactSecrets(input) {
  let text = String(input ?? "");
  for (const re of SECRET_PATTERNS) {
    if (re.source.startsWith("\\b(Bearer")) {
      text = text.replace(re, "$1[REDACTED]");
    } else if (re.source.startsWith("\\b((?:api")) {
      text = text.replace(re, "$1[REDACTED]$3");
    } else {
      text = text.replace(re, "[REDACTED]");
    }
  }
  return text;
}

function truncateText(text, maxLen = 160) {
  const cleaned = redactSecrets(String(text ?? ""))
    .replace(/\s+/g, " ")
    .trim();
  if (cleaned.length <= maxLen) return cleaned;
  return `${cleaned.slice(0, Math.max(1, maxLen - 1))}…`;
}

function toSafeFileUri(absPath) {
  if (!absPath) return null;
  try {
    return pathToFileURL(absPath).href;
  } catch {
    const normalized = String(absPath).replace(/\\/g, "/");
    if (normalized.startsWith("//")) {
      return `file:${encodeURI(normalized)}`;
    }
    return `file:///${encodeURI(normalized.replace(/^\/+/, ""))}`;
  }
}

function normalizePathKey(p) {
  const resolved = path.resolve(String(p));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function safeStat(p) {
  if (!p || isRemotePathOffline(p)) return null;
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function loadYamlOptional(filePath) {
  try {
    const st = safeStat(filePath);
    if (!st || !st.isFile()) return null;
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = yaml.load(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed;
    }
    return null;
  } catch {
    return null;
  }
}

function loadEventsOptional(filePath) {
  try {
    const st = safeStat(filePath);
    if (!st || !st.isFile()) return [];
    const raw = fs.readFileSync(filePath, "utf8");
    const out = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          const ts = String(obj.ts || obj.timestamp || "");
          out.push({ ...obj, ts, timestamp: ts });
        }
      } catch {
        // skip malformed lines
      }
    }
    return out;
  } catch {
    return [];
  }
}

function readTailUtf8(filePath, maxBytes = TRANSCRIPT_TAIL_BYTES) {
  let fd = null;
  try {
    const st = safeStat(filePath);
    if (!st || !st.isFile() || st.size === 0) return "";
    const readSize = Math.min(st.size, maxBytes);
    const start = Math.max(0, st.size - readSize);
    const buf = Buffer.alloc(readSize);
    fd = fs.openSync(filePath, "r");
    fs.readSync(fd, buf, 0, readSize, start);
    let text = buf.toString("utf8");
    if (start > 0) {
      const firstNl = text.indexOf("\n");
      if (firstNl !== -1) text = text.slice(firstNl + 1);
    }
    return text;
  } catch {
    return "";
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function readHeadUtf8(filePath, maxBytes = 8192) {
  let fd = null;
  try {
    const st = safeStat(filePath);
    if (!st || !st.isFile() || st.size === 0) return "";
    const readSize = Math.min(st.size, maxBytes);
    const buf = Buffer.alloc(readSize);
    fd = fs.openSync(filePath, "r");
    fs.readSync(fd, buf, 0, readSize, 0);
    return buf.toString("utf8");
  } catch {
    return "";
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

function computeDivergencesCount(declaredItems, observedItems) {
  const obsByStep = new Map();
  for (const it of Array.isArray(observedItems) ? observedItems : []) {
    if (it && typeof it === "object" && it.step_id) {
      obsByStep.set(String(it.step_id), it);
    }
  }
  let count = 0;
  for (const dit of Array.isArray(declaredItems) ? declaredItems : []) {
    if (!dit || typeof dit !== "object" || !dit.step_id) continue;
    const dstat = String(dit.declared_status || "");
    const oit = obsByStep.get(String(dit.step_id));
    const ostat = oit ? String(oit.observed_status || "") : "";
    if (
      (dstat === "submitted" &&
        ["failed", "boundary_rejected", "timed_out", "aborted", "unobservable"].includes(ostat)) ||
      (dstat === "submitted" && !ostat) ||
      (dstat === "in_progress" && ostat === "passed") ||
      (dstat === "blocked" && ["running", "passed"].includes(ostat))
    ) {
      count += 1;
    }
  }
  return count;
}

export function isLiveOrigin(originKind) {
  return (
    originKind === "wsl2_live" ||
    originKind === "linux_vm_live" ||
    originKind === "windows_local"
  );
}

export function houseIdForOrigin(originKind) {
  if (originKind === "wsl2_live" || originKind === "linux_vm_live") return "wsl2-house";
  if (originKind === "windows_local") return "windows-house";
  return "training-hut";
}

/**
 * Enrich a discovered task entry with Work Queue classification, review reasons,
 * assignment summaries, and latest handoff summary. Pure read-only.
 */
export function enrichAvailableTask(baseTask) {
  const taskDir = path.join(baseTask.task_root, ".agents", ".tasks", baseTask.task_id);
  const statusDoc = loadYamlOptional(path.join(taskDir, "status.yml")) || {};
  const reqDoc = loadYamlOptional(path.join(taskDir, "task-request.yml")) || {};
  const events = loadEventsOptional(path.join(taskDir, "events.jsonl"));

  const taskStatus = String(statusDoc.task_status || baseTask.task_status || "unknown");
  const updatedAt = String(statusDoc.updated_at || baseTask.updated_at || "");

  const reqAsgMap = new Map();
  for (const a of Array.isArray(reqDoc.assignments) ? reqDoc.assignments : []) {
    if (a && typeof a === "object" && a.assignment_id) {
      reqAsgMap.set(String(a.assignment_id), a);
    }
  }

  const stAssignments = Array.isArray(statusDoc.assignments) ? statusDoc.assignments : [];
  let activeRunCount = 0;
  let verifyingCount = 0;
  let escalatedCount = 0;
  let divergenceCount = 0;
  let issueCount = 0;
  let latestRunIdOverall = null;
  const assignmentsSummary = [];

  for (const a of stAssignments) {
    if (!a || typeof a !== "object") continue;
    const aid = String(a.assignment_id || "ASG");
    const aStatus = String(a.status || "unknown");
    const activeRun = a.active_run_id ?? null;
    const latestRun = a.latest_run_id ?? null;
    if (activeRun !== null && String(activeRun).trim() !== "") activeRunCount += 1;
    if (aStatus === "verifying") verifyingCount += 1;
    if (aStatus === "escalated" || aStatus === "waiting_human") escalatedCount += 1;
    if (latestRun) latestRunIdOverall = String(latestRun);

    const bdoc = loadYamlOptional(path.join(taskDir, "assignments", aid, "board.yml")) || {};
    const declItems = Array.isArray(bdoc?.declared_plan?.items) ? bdoc.declared_plan.items : [];
    const obsItems = Array.isArray(bdoc?.observed_actuals?.items) ? bdoc.observed_actuals.items : [];
    const divs = computeDivergencesCount(declItems, obsItems);
    const issues = Array.isArray(bdoc?.issues)
      ? bdoc.issues.filter((i) => i && String(i.verification_result || "open") !== "passed").length
      : 0;
    divergenceCount += divs;
    issueCount += issues;

    const reqAsg = reqAsgMap.get(aid) || {};
    assignmentsSummary.push({
      assignment_id: aid,
      leader_skill: String(bdoc.leader_skill || reqAsg.skill_name || "leader"),
      status: aStatus,
      active_run_id: activeRun,
      latest_run_id: latestRun,
      runs_used: Number(a.runs_used ?? 0),
      max_runs: Number(a.max_runs ?? reqAsg.budget?.max_runs ?? 4),
      divergence_count: divs,
      issue_count: issues,
    });
  }

  const anomalyBreakdown = Object.fromEntries(ANOMALY_KEYS.map((k) => [k, 0]));
  for (const ev of events) {
    const et = String(ev.event_type || "");
    if (et in anomalyBreakdown) anomalyBreakdown[et] += 1;
  }
  const anomalyCount = Object.values(anomalyBreakdown).reduce((a, b) => a + b, 0);

  const rawGate3 = statusDoc.gate3_latest && typeof statusDoc.gate3_latest === "object" ? statusDoc.gate3_latest : null;
  const rawG3Stat = String(rawGate3?.overall_status || "").toLowerCase();
  const gate3Status = rawG3Stat === "pass" ? "pass" : rawG3Stat === "fail" ? "fail" : "none";
  const gate3EvidenceId = rawGate3?.evidence_id ? String(rawGate3.evidence_id) : null;

  const isLive = isLiveOrigin(baseTask.origin_kind);
  const pauseReason = statusDoc.pause_reason ? String(statusDoc.pause_reason) : null;

  // Work Queue bucket classification
  let workBucket = "in_progress";
  const reviewReasons = [];

  if (CLOSED_STATUSES.has(taskStatus)) {
    workBucket = "closed";
  } else {
    const statusNeedsReview = /escalat|wait|pause/i.test(taskStatus) || Boolean(pauseReason);
    const verifyingAwaitingPm = activeRunCount === 0 && verifyingCount > 0;
    const gate3Failed = gate3Status === "fail";

    if (
      escalatedCount > 0 ||
      statusNeedsReview ||
      divergenceCount > 0 ||
      anomalyCount > 0 ||
      gate3Failed ||
      verifyingAwaitingPm
    ) {
      workBucket = "needs_review";
      if (verifyingAwaitingPm) {
        reviewReasons.push(
          gate3Status === "pass"
            ? "Gate 3 PASS · PM 종결 확인 대기"
            : "검증 단계(verifying) · PM 확인 대기"
        );
      }
      if (gate3Failed) reviewReasons.push("Gate 3 FAIL · 재검증 필요");
      if (escalatedCount > 0) reviewReasons.push(`에스컬레이션 ${escalatedCount}건`);
      if (statusNeedsReview && !verifyingAwaitingPm) {
        reviewReasons.push(pauseReason ? `일시정지: ${truncateText(pauseReason, 36)}` : `상태 확인: ${taskStatus}`);
      }
      if (divergenceCount > 0) reviewReasons.push(`계획 괴리 ${divergenceCount}건`);
      for (const k of ANOMALY_KEYS) {
        if (anomalyBreakdown[k] > 0) {
          reviewReasons.push(`${ANOMALY_LABELS_KO[k]} ${anomalyBreakdown[k]}건`);
        }
      }
    } else {
      workBucket = "in_progress";
    }
  }

  // Latest handoff summary (for RPG speech bubbles)
  let latestHandoffSummary = "";
  let latestHandoffMember = "";
  if (latestRunIdOverall) {
    const hdoc = loadYamlOptional(path.join(taskDir, "runs", latestRunIdOverall, "handoff.yml"));
    if (hdoc) {
      latestHandoffSummary = truncateText(hdoc.summary || hdoc.notes_for_leader || "", 120);
      latestHandoffMember = String(hdoc.member_agent || "");
    }
  }

  const purpose = String(reqDoc.purpose || "").trim();
  const firstAsgObj = Array.isArray(reqDoc.assignments) ? String(reqDoc.assignments[0]?.objective || "").trim() : "";
  const objective = truncateText(purpose || firstAsgObj || baseTask.task_id, 120);

  return {
    ...baseTask,
    task_status: taskStatus,
    updated_at: updatedAt,
    purpose: truncateText(purpose, 160),
    objective,
    active_run_count: activeRunCount,
    verifying_count: verifyingCount,
    escalated_count: escalatedCount,
    divergence_count: divergenceCount,
    issue_count: issueCount,
    anomaly_count: anomalyCount,
    anomaly_breakdown: anomalyBreakdown,
    gate3_latest: gate3Status,
    gate3_evidence_id: gate3EvidenceId,
    is_live: isLive,
    work_bucket: workBucket,
    review_reasons: reviewReasons,
    house_id: houseIdForOrigin(baseTask.origin_kind),
    assignments_summary: assignmentsSummary,
    latest_handoff_summary: latestHandoffSummary,
    latest_handoff_member: latestHandoffMember,
  };
}

function resolveSolRoot(env = process.env) {
  const candidates = [
    env.HARNESS_SOL_ROOT,
    env.HARNESS_TASK_ROOT ? path.join(env.HARNESS_TASK_ROOT, "sol") : null,
    env.HARNESS_WINDOWS_ROOT ? path.join(env.HARNESS_WINDOWS_ROOT, "sol") : null,
    env.HARNESS_PRODUCT_ROOT ? path.join(env.HARNESS_PRODUCT_ROOT, "sol") : null,
  ];
  for (const c of candidates) {
    if (!c || typeof c !== "string" || !c.trim()) continue;
    const resolved = path.resolve(c.trim());
    const st = safeStat(resolved);
    if (st && st.isDirectory()) return resolved;
  }
  return null;
}

function parsePidSource(rawValue, fallbackDir, defaultFilename) {
  const trimmed = typeof rawValue === "string" ? rawValue.trim() : "";
  if (trimmed) {
    if (/^\d+$/.test(trimmed)) {
      const parsed = Number.parseInt(trimmed, 10);
      if (Number.isInteger(parsed) && parsed > 0) {
        return { pid: parsed, pidPath: null, pidStat: null };
      }
    }
    const st = safeStat(trimmed);
    if (st && st.isFile()) {
      const parsed = Number.parseInt(fs.readFileSync(trimmed, "utf8").trim(), 10);
      return {
        pid: Number.isInteger(parsed) && parsed > 0 ? parsed : null,
        pidPath: trimmed,
        pidStat: st,
      };
    }
  }
  if (fallbackDir) {
    const pidPath = path.join(fallbackDir, defaultFilename);
    const st = safeStat(pidPath);
    if (st && st.isFile()) {
      const parsed = Number.parseInt(fs.readFileSync(pidPath, "utf8").trim(), 10);
      return {
        pid: Number.isInteger(parsed) && parsed > 0 ? parsed : null,
        pidPath,
        pidStat: st,
      };
    }
  }
  return { pid: null, pidPath: null, pidStat: null };
}

function resolvePmoConfigDirs(env = process.env) {
  const winPidPath =
    typeof env.HARNESS_WINDOWS_PID === "string" &&
    env.HARNESS_WINDOWS_PID.trim() &&
    !/^\d+$/.test(env.HARNESS_WINDOWS_PID.trim())
      ? env.HARNESS_WINDOWS_PID.trim()
      : null;

  const winCandidates = [
    env.HARNESS_WINDOWS_CONFIG_DIR ? path.resolve(env.HARNESS_WINDOWS_CONFIG_DIR) : null,
    winPidPath && safeStat(winPidPath)?.isFile() ? path.dirname(path.resolve(winPidPath)) : null,
    path.join(os.homedir(), ".config", "ai-harness"),
  ].filter(Boolean);

  let winDir = null;
  for (const c of winCandidates) {
    const st = safeStat(c);
    if (st && st.isDirectory()) {
      winDir = c;
      break;
    }
  }

  const wslPidPath =
    typeof env.HARNESS_WSL_PID === "string" &&
    env.HARNESS_WSL_PID.trim() &&
    !/^\d+$/.test(env.HARNESS_WSL_PID.trim())
      ? env.HARNESS_WSL_PID.trim()
      : null;

  const wslDerivedFromHome =
    env.HARNESS_WSL_DISTRO && env.HARNESS_WSL_HOME
      ? `\\\\wsl.localhost\\${env.HARNESS_WSL_DISTRO.trim()}\\${env.HARNESS_WSL_HOME.trim().replace(/^\/+/, "").replace(/\//g, "\\")}\\.config\\ai-harness`
      : null;

  const wslCandidates = [
    env.HARNESS_VM_CONFIG_DIR,
    env.HARNESS_WSL_CONFIG_DIR,
    wslPidPath && safeStat(wslPidPath)?.isFile() ? path.dirname(wslPidPath) : null,
    ...loadPlatformTargets(env)
      .filter((t) => t.enabled !== false && (t.kind === "linux_vm" || t.kind === "wsl2") && t.pmo_config_dir)
      .map((t) => t.pmo_config_dir),
    wslDerivedFromHome,
    process.platform !== "win32" ? path.join(os.homedir(), ".config", "ai-harness") : null,
  ].filter(Boolean);

  let wslDir = null;
  for (const c of wslCandidates) {
    const st = safeStat(c);
    if (st && st.isDirectory()) {
      wslDir = c;
      break;
    }
  }
  return { winDir, wslDir };
}

function isWindowsPidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    if (err && err.code === "EPERM") return true;
    return false;
  }
}

function scanDirectoryTree(rootDir, { nowMs = Date.now(), maxDepth = MAX_TREE_DEPTH, maxNodes = MAX_TREE_NODES_PER_HOUSE, baseLabel = "" } = {}) {
  const stRoot = safeStat(rootDir);
  if (!stRoot || !stRoot.isDirectory()) return [];

  let count = 0;

  function walk(currentDir, relPrefix, depth) {
    if (depth > maxDepth || count >= maxNodes) return [];
    let entries;
    try {
      entries = fs.readdirSync(currentDir, { withFileTypes: true });
    } catch {
      return [];
    }
    // Bound per-directory stat fanout so large SMB/network folders (e.g. 400+ task dirs) stay fast.
    const filteredEntries = entries.filter((ent) => !TREE_IGNORE_DIRS.has(ent.name));
    const maxStatCandidates = Math.max(maxNodes * 2, 48);
    let candidateEntries = filteredEntries;
    if (filteredEntries.length > maxStatCandidates) {
      const priorityRank = (name) => {
        if (/^HRN-/i.test(name)) return 0;
        if (/^(?:status\.yml|board\.yml|events\.jsonl|task-request\.yml|handoff\.yml|result\.yml|inbox|assignments|runs|evidence)$/i.test(name)) return 1;
        return 2;
      };
      candidateEntries = [...filteredEntries]
        .sort((a, b) => {
          const pa = priorityRank(a.name);
          const pb = priorityRank(b.name);
          if (pa !== pb) return pa - pb;
          if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
          return b.name.localeCompare(a.name);
        })
        .slice(0, maxStatCandidates);
    }

    // Sort dirs first, then most recently modified files first
    const items = [];
    for (const ent of candidateEntries) {
      const abs = path.join(currentDir, ent.name);
      const st = safeStat(abs);
      if (!st) continue;
      items.push({ ent, abs, st });
    }
    items.sort((a, b) => {
      if (a.st.isDirectory() !== b.st.isDirectory()) {
        return a.st.isDirectory() ? -1 : 1;
      }
      if (b.st.mtimeMs !== a.st.mtimeMs) {
        return b.st.mtimeMs - a.st.mtimeMs;
      }
      return a.ent.name.localeCompare(b.ent.name);
    });

    const nodes = [];
    for (const { ent, abs, st } of items) {
      if (count >= maxNodes) break;
      count += 1;
      const isDir = st.isDirectory();
      const rel = relPrefix ? `${relPrefix}/${ent.name}` : ent.name;
      const isRecent = nowMs - st.mtimeMs <= RECENT_FILE_WINDOW_MS;
      let statusBadge = null;
      if (ent.name === "status.yml") statusBadge = "PMO";
      else if (ent.name === "board.yml") statusBadge = "3구획";
      else if (ent.name === "handoff.yml") statusBadge = "인계";
      else if (ent.name === "result.yml") statusBadge = "실측";
      else if (/^CMD-.*\.yml$/i.test(ent.name)) statusBadge = "명령";
      else if (/^gate3.*\.json$/i.test(ent.name)) statusBadge = "Gate3";
      else if (/\.pid$/i.test(ent.name)) statusBadge = "PID";
      else if (/addendum/i.test(ent.name)) statusBadge = "추가안";

      const node = {
        name: ent.name,
        rel_path: baseLabel ? `${baseLabel}/${rel}` : rel,
        abs_path: abs,
        file_uri: toSafeFileUri(abs),
        is_dir: isDir,
        size_bytes: isDir ? 0 : st.size,
        mtime_iso: st.mtime.toISOString().replace(/\.\d{3}Z$/, "Z"),
        is_recent: isRecent,
        status_badge: statusBadge,
        children: isDir && depth < maxDepth ? walk(abs, rel, depth + 1) : [],
      };
      nodes.push(node);
    }
    return nodes;
  }

  return walk(rootDir, "", 1);
}

function makeFolderWrapper(name, absPath, children, nowMs) {
  const st = safeStat(absPath);
  const mtimeIso = st ? st.mtime.toISOString().replace(/\.\d{3}Z$/, "Z") : null;
  const isRecent = Boolean(st && nowMs - st.mtimeMs <= RECENT_FILE_WINDOW_MS) || children.some((c) => c.is_recent);
  return {
    name,
    rel_path: name,
    abs_path: absPath,
    file_uri: toSafeFileUri(absPath),
    is_dir: true,
    size_bytes: 0,
    mtime_iso: mtimeIso,
    is_recent: isRecent,
    status_badge: null,
    children,
  };
}

function parseTranscriptEntries(transcriptPath) {
  const tail = readTailUtf8(transcriptPath, TRANSCRIPT_TAIL_BYTES);
  if (!tail) return [];
  const entries = [];
  for (const line of tail.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === "object") entries.push(obj);
    } catch {
      // ignore partial first line or malformed json
    }
  }
  return entries;
}

function cleanUtteranceText(raw) {
  let s = String(raw || "");
  s = s.replace(/<ADDITIONAL_METADATA>[\s\S]*?<\/ADDITIONAL_METADATA>/gi, " ");
  s = s.replace(/<SYSTEM_MESSAGE>[\s\S]*?<\/SYSTEM_MESSAGE>/gi, " ");
  s = s.replace(/<\/?USER_REQUEST>/gi, " ");
  s = s.replace(/\[상황판 최상단 확인 시각:[^\]]*\]\s*PM 헬스:[^\n]*/g, " ");
  s = s.replace(/^>\s*\*\*선제 보고[^\n]*/gm, " ");
  s = s.replace(/^#+\s*/gm, "");
  s = s.replace(/\s+/g, " ").trim();
  return s;
}

function unwrapToolArg(val) {
  if (val === null || val === undefined) return "";
  const s = String(val).trim();
  if (s.length >= 2 && s.startsWith('"') && s.endsWith('"')) {
    try {
      const parsed = JSON.parse(s);
      if (typeof parsed === "string") return parsed.trim();
    } catch {
      return s.slice(1, -1).trim();
    }
  }
  return s;
}

function formatToolCallActivity(tc) {
  if (!tc || typeof tc !== "object") return null;
  const name = String(tc.name || "");
  const rawArgs = tc.args && typeof tc.args === "object"
    ? tc.args
    : tc.arguments && typeof tc.arguments === "object"
      ? tc.arguments
      : {};
  const arg = (...keys) => {
    for (const k of keys) {
      const v = unwrapToolArg(rawArgs[k]);
      if (v) return v;
    }
    return "";
  };
  const baseName = (p) => {
    if (!p || typeof p !== "string") return "";
    const parts = p.replace(/\\/g, "/").split("/").filter(Boolean);
    return parts[parts.length - 1] || p;
  };
  if (name === "edit_file") {
    const f = baseName(arg("Path", "path"));
    return { badge: `✏️ 편집: ${f || "파일"}`, text: `파일 수정 중: ${f || "코드"}`, icon: "✏️" };
  }
  if (name === "write_file") {
    const f = baseName(arg("Path", "path"));
    return { badge: `📝 생성: ${f || "파일"}`, text: `파일 작성 중: ${f || "문서/코드"}`, icon: "📝" };
  }
  if (name === "read_file") {
    const f = baseName(arg("Path", "path"));
    return { badge: `📖 분석: ${f || "파일"}`, text: `코드·문서 분석 중: ${f || "파일"}`, icon: "📖" };
  }
  if (name === "run_command") {
    const summary = arg("toolSummary", "CommandLine");
    const short = summary.length > 34 ? `${summary.slice(0, 33)}…` : summary;
    const isTest = /test|pytest|smoke|verify|build/i.test(summary);
    return {
      badge: `${isTest ? "🧪" : "⚙️"} ${short || "명령 실행"}`,
      text: `${isTest ? "빌드/검증" : "명령 실행"}: ${summary.slice(0, 76) || "shell"}`,
      icon: isTest ? "🧪" : "⚙️",
    };
  }
  if (name === "search_web") {
    const q = arg("query");
    return {
      badge: `🔍 웹검색: ${q.slice(0, 22)}${q.length > 22 ? "…" : ""}`,
      text: `외부 자료 벤치마크 검색: ${q.slice(0, 68)}`,
      icon: "🔍",
    };
  }
  if (name === "invoke_subagent") {
    const role = arg("Role") || "서브에이전트";
    return {
      badge: `🤝 위임: ${role.slice(0, 22)}`,
      text: `서브에이전트 위임: ${role}`,
      icon: "🤝",
    };
  }
  if (name === "send_message") {
    return {
      badge: "📨 에이전트 보고",
      text: truncateText(arg("Message") || "메시지 전달", 100),
      icon: "📨",
    };
  }
  if (name === "call_mcp_tool") {
    const t = arg("ToolName") || "mcp";
    return { badge: `🔌 MCP: ${t}`, text: `MCP 도구 호출: ${t}`, icon: "🔌" };
  }
  if (name) {
    return { badge: `🔧 ${name}`, text: `도구 실행: ${name}`, icon: "🔧" };
  }
  return null;
}

function extractRecentActivities(entries, maxItems = 4) {
  const out = [];
  for (let i = entries.length - 1; i >= 0 && out.length < maxItems; i--) {
    const e = entries[i];
    if (e.type === "PLANNER_RESPONSE" && Array.isArray(e.tool_calls)) {
      for (let j = e.tool_calls.length - 1; j >= 0 && out.length < maxItems; j--) {
        const act = formatToolCallActivity(e.tool_calls[j]);
        if (act) {
          out.push({
            ts: String(e.created_at || ""),
            badge: act.badge,
            text: act.text,
            icon: act.icon,
          });
        }
      }
    }
  }
  return out;
}

function extractSpeechFromTranscriptEntries(entries) {
  const recentActivities = extractRecentActivities(entries, 4);
  const latestAct = recentActivities[0] || null;
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type === "PLANNER_RESPONSE" && Array.isArray(e.tool_calls) && e.tool_calls.length > 0) {
      const tc = e.tool_calls[e.tool_calls.length - 1];
      const act = formatToolCallActivity(tc);
      if (act) {
        return {
          ts: String(e.created_at || ""),
          text: truncateText(act.text, 140),
          action_badge: act.badge,
          kind: String(tc?.name || "tool"),
          recent_activities: recentActivities,
        };
      }
    }
    if (e.type === "PLANNER_RESPONSE" && typeof e.content === "string" && e.content.trim()) {
      const cleaned = cleanUtteranceText(e.content);
      if (cleaned) {
        return {
          ts: String(e.created_at || ""),
          text: truncateText(cleaned, 140),
          action_badge: latestAct?.badge || "💬 응답 완료",
          kind: "planner",
          recent_activities: recentActivities,
        };
      }
    }
    if (e.type === "USER_INPUT" && typeof e.content === "string" && e.content.trim()) {
      const cleaned = cleanUtteranceText(e.content);
      if (cleaned) {
        return {
          ts: String(e.created_at || ""),
          text: truncateText(`요청 처리: ${cleaned}`, 140),
          action_badge: latestAct?.badge || "📥 요청 수신",
          kind: "user_input",
          recent_activities: recentActivities,
        };
      }
    }
  }
  return null;
}

function inferSubagentRole(transcriptPath, entries) {
  const head = readHeadUtf8(transcriptPath, 4096);
  const firstLine = head.split(/\r?\n/)[0] || "";
  const combined = `${firstLine} ${entries.slice(0, 3).map((e) => String(e.content || "")).join(" ")}`;
  if (/RPG 마을|오피스|geongraph-board|상황판/i.test(combined)) return "상황판·오피스 빌더";
  if (/sol|리뷰|증빙|7994b87/i.test(combined)) return "리뷰 에이전트";
  if (/pmo|daemon|데몬|wsl|windows/i.test(combined)) return "PMO 에이전트";
  if (/테스트|pytest|smoke|검증/i.test(combined)) return "검증 에이전트";
  if (/sender=/i.test(combined)) return "위임 서브에이전트";
  return "서브에이전트";
}

function scanPmBrain(topMandatory, nowMs) {
  const brainRoot = resolveDefaultBrainRoot();
  const pmConvId = topMandatory?.pm_health?.conversation_id || null;
  const units = [];
  const dialogues = [];
  let addendumFile = null;

  const pmHealth = topMandatory?.pm_health || { level: "unknown", step_count: 0, size_kb: 0 };
  let pmSpeech = pmHealth.message || "상황판 최상단 거버넌스 감시 중";
  let pmLastTs = pmHealth.transcript_mtime || new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z");

  const stBrain = safeStat(brainRoot);
  const sessions = [];

  if (stBrain && stBrain.isDirectory()) {
    let dirs = [];
    try {
      dirs = fs.readdirSync(brainRoot, { withFileTypes: true });
    } catch {
      dirs = [];
    }
    for (const ent of dirs) {
      if (!ent.isDirectory()) continue;
      const convDir = path.join(brainRoot, ent.name);
      // Check for pm_governance_design_addendum.md
      if (!addendumFile) {
        const candAdd = path.join(convDir, "pm_governance_design_addendum.md");
        const stAdd = safeStat(candAdd);
        if (stAdd && stAdd.isFile()) {
          addendumFile = {
            path: candAdd,
            uri: toSafeFileUri(candAdd),
            mtime: stAdd.mtime.toISOString().replace(/\.\d{3}Z$/, "Z"),
            size: stAdd.size,
          };
        }
      }
      const trPath = path.join(convDir, ".system_generated", "logs", "transcript.jsonl");
      const stTr = safeStat(trPath);
      if (!stTr || !stTr.isFile()) continue;
      sessions.push({
        id: ent.name,
        convDir,
        trPath,
        mtimeMs: stTr.mtimeMs,
        mtimeIso: stTr.mtime.toISOString().replace(/\.\d{3}Z$/, "Z"),
        size: stTr.size,
      });
    }
  }

  sessions.sort((a, b) => b.mtimeMs - a.mtimeMs);

  // Pick primary PM session
  const pmSession =
    (pmConvId && sessions.find((s) => s.id === pmConvId)) ||
    sessions[0] ||
    null;

  let pmActionBadge = "🧭 거버넌스 감시";
  let pmActivities = [];
  if (pmSession) {
    const entries = parseTranscriptEntries(pmSession.trPath);
    const speech = extractSpeechFromTranscriptEntries(entries);
    if (speech) {
      pmSpeech = speech.text;
      if (speech.ts) pmLastTs = speech.ts;
      if (speech.action_badge) pmActionBadge = speech.action_badge;
      if (Array.isArray(speech.recent_activities)) pmActivities = speech.recent_activities;
    }
    // Extract up to 5 recent PM planner/tool activities for dialogue feed
    let added = 0;
    for (let i = entries.length - 1; i >= 0 && added < 5; i--) {
      const e = entries[i];
      if (e.type === "PLANNER_RESPONSE" && Array.isArray(e.tool_calls) && e.tool_calls.length > 0) {
        const tc = e.tool_calls[e.tool_calls.length - 1];
        const act = formatToolCallActivity(tc);
        if (act) {
          dialogues.push({
            id: `brain-tc-${pmSession.id.slice(0, 6)}-${e.step_index ?? i}`,
            ts: String(e.created_at || pmSession.mtimeIso),
            from_house: "pm-hall",
            to_house: tc?.name === "invoke_subagent" ? "pm-hall" : "pm-hall",
            link_id: "pm-to-subagents",
            speaker: tc?.name === "invoke_subagent" ? `사자 PM → ${String(tc?.arguments?.Role || "서브에이전트")}` : `사자 PM (${act.icon})`,
            speaker_role: "pm",
            kind: tc?.name === "invoke_subagent" ? "subagent_invoke" : "tool_call",
            text: truncateText(act.text, 160),
            file_uri: toSafeFileUri(pmSession.trPath),
            task_id: null,
          });
          added += 1;
          continue;
        }
      }
      if (e.type === "PLANNER_RESPONSE" && typeof e.content === "string" && e.content.trim()) {
        const cleaned = cleanUtteranceText(e.content);
        if (!cleaned) continue;
        dialogues.push({
          id: `brain-pm-${pmSession.id.slice(0, 6)}-${e.step_index ?? i}`,
          ts: String(e.created_at || pmSession.mtimeIso),
          from_house: "pm-hall",
          to_house: "pm-hall",
          link_id: "pm-to-subagents",
          speaker: `사자 PM (${pmSession.id.slice(0, 6)})`,
          speaker_role: "pm",
          kind: "pm_utterance",
          text: truncateText(cleaned, 160),
          file_uri: toSafeFileUri(pmSession.trPath),
          task_id: null,
        });
        added += 1;
      }
    }
  }

  units.push({
    id: `pm-${pmConvId ? pmConvId.slice(0, 8) : "mayor"}`,
    name: "사자 PM",
    role: "Antigravity PM",
    sprite: "mayor",
    status: pmHealth.level || "unknown",
    active: Boolean(pmSession && nowMs - pmSession.mtimeMs <= ACTIVE_SUBAGENT_WINDOW_MS),
    quest_marker: pmHealth.level === "critical" ? "!" : pmHealth.level === "warn" ? "?" : "·",
    action_badge: pmActionBadge,
    recent_activities: pmActivities,
    speech: pmSpeech,
    meta: `${pmHealth.step_count ?? 0} steps · ${pmHealth.size_kb ?? 0} KB · ${pmConvId ? pmConvId.slice(0, 8) : "-"}`,
    ts: pmLastTs,
    task_id: null,
    task_root: null,
  });

  // Up to 4 recent subagents within 6 hours
  const subSessions = sessions
    .filter((s) => (!pmSession || s.id !== pmSession.id) && nowMs - s.mtimeMs <= SUBAGENT_SCAN_WINDOW_MS)
    .slice(0, 4);

  for (const sub of subSessions) {
    const entries = parseTranscriptEntries(sub.trPath);
    const role = inferSubagentRole(sub.trPath, entries);
    const speech = extractSpeechFromTranscriptEntries(entries);
    const isActive = nowMs - sub.mtimeMs <= ACTIVE_SUBAGENT_WINDOW_MS;
    const shortId = sub.id.slice(0, 8);
    units.push({
      id: `sub-${shortId}`,
      name: `에이전트 ${shortId.slice(0, 4)}`,
      role,
      sprite: "scout",
      status: isActive ? "running" : "idle",
      active: isActive,
      quest_marker: isActive ? "⚔" : "·",
      action_badge: speech?.action_badge || (isActive ? "⚔ 실행 중" : "⏸ 대기"),
      recent_activities: speech?.recent_activities || [],
      speech: speech?.text || `${role} 작업 대기/완료`,
      meta: `${Math.round(sub.size / 1024)} KB · ${isActive ? "LIVE 활성" : "최근 6h"}`,
      ts: speech?.ts || sub.mtimeIso,
      task_id: null,
      task_root: null,
    });

    if (speech) {
      dialogues.push({
        id: `brain-sub-${shortId}`,
        ts: speech.ts || sub.mtimeIso,
        from_house: "pm-hall",
        to_house: "pm-hall",
        link_id: "pm-to-subagents",
        speaker: `${role} (${shortId.slice(0, 4)})`,
        speaker_role: "subagent",
        kind: "subagent_report",
        text: speech.text,
        file_uri: toSafeFileUri(sub.trPath),
        task_id: null,
      });
    }
  }

  const treeRoot = pmSession ? pmSession.convDir : brainRoot;
  const directoryTree = stBrain?.isDirectory()
    ? [
        makeFolderWrapper(
          pmSession ? `brain/${pmSession.id.slice(0, 8)}` : "brain",
          treeRoot,
          scanDirectoryTree(treeRoot, { nowMs, maxDepth: 2, maxNodes: MAX_TREE_NODES_PER_HOUSE - 1 }),
          nowMs
        ),
      ]
    : [];

  return {
    brainRoot,
    pmSessionDir: treeRoot,
    units,
    dialogues,
    directoryTree,
    addendumFile,
  };
}

const HEARTBEAT_MIN_STALE_SEC = 60;

/**
 * Parse and validate `~/.config/ai-harness/pmo-heartbeat.json` (HRN-REQ-046, 10-key schema)
 * together with `pmo.pid` fallback, returning a deterministic liveness status:
 *   - "running"      : valid heartbeat with state="running" and fresh last_tick_utc (<= max(3*tick_interval_sec, 60s))
 *   - "stale"        : heartbeat state="running" with expired last_tick_utc, OR remote PID file without heartbeat
 *   - "stopped"      : heartbeat state="stopped", OR dead local Windows PID
 *   - "unobservable" : missing heartbeat & PID, or malformed/incomplete heartbeat JSON
 */
export function evaluatePmoLiveness({
  configDir = null,
  envPid = null,
  pidFilenames = ["pmo.pid"],
  logFilenames = ["pmo.log"],
  isLocalWindows = false,
  nowMs = Date.now(),
} = {}) {
  if (configDir && isRemotePathOffline(configDir, { nowMs })) {
    return {
      status: "unobservable",
      pid: null,
      ts: null,
      heartbeat: null,
      heartbeat_path: path.join(configDir, "pmo-heartbeat.json"),
      reason: "원격 볼륨/VM 오프라인 (자동 스킵 · Windows 단독 계속 동작)",
      logTail: "",
    };
  }
  let pidInfo = { pid: null, pidPath: null, pidStat: null };
  for (const fname of pidFilenames) {
    const cand = parsePidSource(pidInfo.pid ? null : envPid, configDir, fname);
    if (cand.pid) {
      pidInfo = cand;
      break;
    }
  }

  const logPath = configDir
    ? logFilenames.map((f) => path.join(configDir, f)).find((p) => safeStat(p)?.isFile()) || null
    : null;
  const logTail = logPath ? truncateText(readTailUtf8(logPath, 512), 80) : "";

  const hbPath = configDir ? path.join(configDir, "pmo-heartbeat.json") : null;
  const hbStat = hbPath ? safeStat(hbPath) : null;

  if (hbPath && hbStat && hbStat.isFile()) {
    let rawObj = null;
    try {
      rawObj = JSON.parse(fs.readFileSync(hbPath, "utf8"));
    } catch {
      return {
        status: "unobservable",
        pid: pidInfo.pid,
        ts: hbStat.mtime.toISOString().replace(/\.\d{3}Z$/, "Z"),
        heartbeat: null,
        heartbeat_path: hbPath,
        reason: "pmo-heartbeat.json JSON 파싱 실패",
        logTail,
      };
    }

    const validState = rawObj && (rawObj.state === "running" || rawObj.state === "stopped");
    const lastTickStr = typeof rawObj?.last_tick_utc === "string" ? rawObj.last_tick_utc.trim() : "";
    const lastTickMs = lastTickStr ? Date.parse(lastTickStr) : Number.NaN;
    const hbPid =
      Number.isInteger(rawObj?.pid) && rawObj.pid > 0
        ? rawObj.pid
        : Number.isInteger(Number(rawObj?.pid)) && Number(rawObj?.pid) > 0
          ? Number(rawObj.pid)
          : pidInfo.pid;
    const tickIntervalSec =
      Number.isFinite(Number(rawObj?.tick_interval_sec)) && Number(rawObj.tick_interval_sec) > 0
        ? Number(rawObj.tick_interval_sec)
        : 5;

    if (!validState || (rawObj.state === "running" && !Number.isFinite(lastTickMs))) {
      return {
        status: "unobservable",
        pid: hbPid,
        ts: hbStat.mtime.toISOString().replace(/\.\d{3}Z$/, "Z"),
        heartbeat: null,
        heartbeat_path: hbPath,
        reason: "pmo-heartbeat.json 필수 필드(state/last_tick_utc) 누락 또는 형식 오류",
        logTail,
      };
    }

    const normalizedHb = {
      schema_version: String(rawObj.schema_version || "1.0"),
      pid: hbPid ?? null,
      host: typeof rawObj.host === "string" ? rawObj.host : null,
      adapter: typeof rawObj.adapter === "string" ? rawObj.adapter : null,
      state: rawObj.state,
      started_at_utc: typeof rawObj.started_at_utc === "string" ? rawObj.started_at_utc : null,
      last_tick_utc: lastTickStr || null,
      tick_interval_sec: tickIntervalSec,
      pending_inbox_count:
        Number.isFinite(Number(rawObj.pending_inbox_count)) && Number(rawObj.pending_inbox_count) >= 0
          ? Number(rawObj.pending_inbox_count)
          : 0,
      active_task_ids: Array.isArray(rawObj.active_task_ids)
        ? rawObj.active_task_ids.map((v) => String(v))
        : [],
    };

    if (normalizedHb.state === "stopped") {
      return {
        status: "stopped",
        pid: normalizedHb.pid,
        ts: normalizedHb.last_tick_utc || hbStat.mtime.toISOString().replace(/\.\d{3}Z$/, "Z"),
        heartbeat: normalizedHb,
        heartbeat_path: hbPath,
        reason: `PMO 정상 정지 기록 (${normalizedHb.host || "host"}/${normalizedHb.adapter || "-"})`,
        logTail,
      };
    }

    const thresholdSec = Math.max(3 * tickIntervalSec, HEARTBEAT_MIN_STALE_SEC);
    const ageMs = nowMs - lastTickMs;
    const ageSec = Math.max(0, Math.round(ageMs / 1000));
    if (ageMs <= thresholdSec * 1000) {
      return {
        status: "running",
        pid: normalizedHb.pid,
        ts: normalizedHb.last_tick_utc,
        heartbeat: normalizedHb,
        heartbeat_path: hbPath,
        reason: `하트비트 정상 (${ageSec}s 전 · ${normalizedHb.host || "host"}/${normalizedHb.adapter || "-"} · inbox=${normalizedHb.pending_inbox_count})`,
        logTail,
      };
    }

    return {
      status: "stale",
      pid: normalizedHb.pid,
      ts: normalizedHb.last_tick_utc,
      heartbeat: normalizedHb,
      heartbeat_path: hbPath,
      reason: `하트비트 만료 (${ageSec}s > ${thresholdSec}s · PID 잔존 오판 방지)`,
      logTail,
    };
  }

  // Fallback when pmo-heartbeat.json is absent: NEVER falsely assume remote PID file alone is running.
  if (pidInfo.pid) {
    const pidTs = pidInfo.pidStat ? pidInfo.pidStat.mtime.toISOString().replace(/\.\d{3}Z$/, "Z") : null;
    if (isLocalWindows) {
      const alive = isWindowsPidAlive(pidInfo.pid);
      return {
        status: alive ? "running" : "stopped",
        pid: pidInfo.pid,
        ts: pidTs,
        heartbeat: null,
        heartbeat_path: hbPath,
        reason: alive
          ? `로컬 프로세스 PID ${pidInfo.pid} 활성 (pmo-heartbeat.json 미생성)`
          : `로컬 프로세스 PID ${pidInfo.pid} 비활성`,
        logTail,
      };
    }
    return {
      status: "stale",
      pid: pidInfo.pid,
      ts: pidTs,
      heartbeat: null,
      heartbeat_path: hbPath,
      reason: `PID ${pidInfo.pid} 파일만 존재 · pmo-heartbeat.json 미탐지 (생존 미확인)`,
      logTail,
    };
  }

  return {
    status: "unobservable",
    pid: null,
    ts: null,
    heartbeat: null,
    heartbeat_path: hbPath,
    reason: "pmo-heartbeat.json 및 PID 미탐지",
    logTail,
  };
}

function scanPmoTower(availableTasks, env, nowMs) {
  const { winDir, wslDir } = resolvePmoConfigDirs(env);
  const units = [];
  const treeNodes = [];

  const statusMarker = (st) => {
    if (st === "running") return "⚔";
    if (st === "stopped") return "·";
    return "!";
  };

  // Linux VM / WSL2 Guard Captain (HRN-REQ-046)
  const wslEval = evaluatePmoLiveness({
    configDir: wslDir,
    envPid: env.HARNESS_VM_PID || env.HARNESS_WSL_PID,
    pidFilenames: ["pmo.pid", "pmo-vm.pid", "pmo-wsl.pid"],
    logFilenames: ["pmo.log", "pmo-vm.log", "pmo-wsl.log"],
    isLocalWindows: false,
    nowMs,
  });
  const wslPid = wslEval.pid;
  const wslStatus = wslEval.status;
  const wslHb = wslEval.heartbeat;
  const wslSpeech = wslEval.logTail
    ? `${wslEval.reason} · ${wslEval.logTail}`
    : wslEval.reason;
  const wslMeta = wslHb
    ? `PID ${wslPid ?? "-"} · ${wslStatus} · ${wslHb.host || "-"}/${wslHb.adapter || "-"} · tasks=${wslHb.active_task_ids.length}`
    : wslPid
      ? `PID ${wslPid} · ${wslStatus} · status/board 단일 writer`
      : `${wslStatus} · 하트비트/PID 미확인`;

  if (wslDir) {
    treeNodes.push(
      makeFolderWrapper(
        "linux-vm/.config/ai-harness",
        wslDir,
        scanDirectoryTree(wslDir, { nowMs, maxDepth: 2, maxNodes: 24 }),
        nowMs
      )
    );
  }
  units.push({
    id: "pmo-wsl2",
    name: wslHb?.adapter ? `PMO 관제사 (${wslHb.adapter})` : "Linux VM PMO 관제사",
    role: wslHb?.host ? `PMO Daemon (${wslHb.host})` : "PMO Daemon (Linux VM / WSL2)",
    sprite: "guard_wsl",
    status: wslStatus,
    liveness_status: wslStatus,
    active: wslStatus === "running",
    quest_marker: statusMarker(wslStatus),
    speech: wslSpeech,
    meta: wslMeta,
    ts: wslEval.ts,
    heartbeat: wslHb,
    task_id: null,
    task_root: null,
  });

  // Windows Guard Captain (HRN-REQ-046)
  const winEval = evaluatePmoLiveness({
    configDir: winDir,
    envPid: env.HARNESS_WINDOWS_PID,
    pidFilenames: ["pmo.pid", "pmo-windows.pid"],
    logFilenames: ["pmo.log", "pmo-windows.log"],
    isLocalWindows: true,
    nowMs,
  });
  const winPid = winEval.pid;
  const winStatus = winEval.status;
  const winHb = winEval.heartbeat;
  const winSpeech = winEval.logTail
    ? `${winEval.reason} · ${winEval.logTail}`
    : winEval.reason;
  const winMeta = winHb
    ? `PID ${winPid ?? "-"} · ${winStatus} · ${winHb.host || "-"}/${winHb.adapter || "-"}`
    : winPid
      ? `PID ${winPid} · ${winStatus}`
      : `${winStatus} · 하트비트/PID 미확인`;

  if (winDir) {
    treeNodes.push(
      makeFolderWrapper(
        "windows/.config/ai-harness",
        winDir,
        scanDirectoryTree(winDir, { nowMs, maxDepth: 2, maxNodes: 24 }),
        nowMs
      )
    );
  }
  units.push({
    id: "pmo-windows",
    name: "Windows PMO 관제사",
    role: winHb?.host ? `PMO Daemon (${winHb.host})` : "PMO Daemon (Win)",
    sprite: "guard_win",
    status: winStatus,
    liveness_status: winStatus,
    active: winStatus === "running",
    quest_marker: statusMarker(winStatus),
    speech: winSpeech,
    meta: winMeta,
    ts: winEval.ts,
    heartbeat: winHb,
    task_id: null,
    task_root: null,
  });

  // Count pending inbox commands across live tasks (or heartbeat reported count)
  let pendingInboxCount = 0;
  for (const t of availableTasks) {
    if (!t.is_live) continue;
    const inboxDir = path.join(t.task_root, ".agents", ".tasks", t.task_id, "inbox");
    const st = safeStat(inboxDir);
    if (!st || !st.isDirectory()) continue;
    try {
      for (const ent of fs.readdirSync(inboxDir, { withFileTypes: true })) {
        if (ent.isFile() && /^CMD-.*\.yml$/i.test(ent.name)) {
          pendingInboxCount += 1;
        }
      }
    } catch {
      // ignore
    }
  }
  if (pendingInboxCount === 0) {
    pendingInboxCount = (wslHb?.pending_inbox_count || 0) + (winHb?.pending_inbox_count || 0);
  }

  return {
    winDir,
    wslDir,
    units,
    treeNodes,
    pendingInboxCount,
    pmoHeartbeats: {
      linux_vm: { status: wslStatus, pid: wslPid, heartbeat: wslHb, reason: wslEval.reason },
      windows: { status: winStatus, pid: winPid, heartbeat: winHb, reason: winEval.reason },
    },
  };
}

function scanSolGuild(solRoot, addendumFromBrain, nowMs) {
  const units = [];
  const externalReviewItems = [];
  const dialogues = [];
  const treeNodes = [];

  let evidenceDir = null;
  let evidenceFileCount = 0;
  let indexFilePath = null;
  let summaryFilePath = null;
  let solAddendumPath = null;

  if (solRoot) {
    const evCand = path.join(solRoot, "sol_evidence_7994b87");
    if (safeStat(evCand)?.isDirectory()) {
      evidenceDir = evCand;
      // Count packaged files
      const stack = [evCand];
      while (stack.length > 0) {
        const cur = stack.pop();
        let ents = [];
        try {
          ents = fs.readdirSync(cur, { withFileTypes: true });
        } catch {
          continue;
        }
        for (const e of ents) {
          const full = path.join(cur, e.name);
          if (e.isDirectory()) {
            if (!TREE_IGNORE_DIRS.has(e.name)) stack.push(full);
          } else if (e.isFile()) {
            evidenceFileCount += 1;
            if (e.name === "05_sol_minimum_bundle_index.md") indexFilePath = full;
            if (e.name === "04_sol_upload_summary_7994b87.md") summaryFilePath = full;
            if (e.name === "pm_governance_design_addendum.md") solAddendumPath = full;
          }
        }
      }
    }

    const rootAddCand = path.join(solRoot, "pm_governance_design_addendum.md");
    if (!solAddendumPath && safeStat(rootAddCand)?.isFile()) {
      solAddendumPath = rootAddCand;
    }

    treeNodes.push(
      makeFolderWrapper(
        "sol",
        solRoot,
        scanDirectoryTree(solRoot, { nowMs, maxDepth: MAX_TREE_DEPTH, maxNodes: MAX_TREE_NODES_PER_HOUSE - 2 }),
        nowMs
      )
    );
  }

  const effectiveAddendumPath = solAddendumPath || addendumFromBrain?.path || null;
  if (effectiveAddendumPath && !solAddendumPath) {
    const stAdd = safeStat(effectiveAddendumPath);
    if (stAdd && stAdd.isFile()) {
      treeNodes.push({
        name: "pm_governance_design_addendum.md",
        rel_path: "brain/pm_governance_design_addendum.md",
        abs_path: effectiveAddendumPath,
        file_uri: toSafeFileUri(effectiveAddendumPath),
        is_dir: false,
        size_bytes: stAdd.size,
        mtime_iso: stAdd.mtime.toISOString().replace(/\.\d{3}Z$/, "Z"),
        is_recent: nowMs - stAdd.mtimeMs <= RECENT_FILE_WINDOW_MS,
        status_badge: "추가안",
        children: [],
      });
    }
  }

  // Build external review items from real scanned files
  if (evidenceDir) {
    const targetFile = indexFilePath || summaryFilePath || evidenceDir;
    const stEv = safeStat(targetFile);
    externalReviewItems.push({
      id: "ext-sol-7994b87",
      house_id: "sol-guild",
      title: "격리 Azure VM 실기 시험 (조건부 Go · Stage 1~3 대기)",
      bucket: "needs_review",
      badges: ["조건부 Go", "Stage 1~3 대기", `증빙 ${evidenceFileCount}개`],
      file_path: targetFile,
      file_uri: toSafeFileUri(targetFile),
      updated_at: stEv ? stEv.mtime.toISOString().replace(/\.\d{3}Z$/, "Z") : null,
      summary: "리뷰 증빙 번들 패키징 완료 · 격리 Azure VM 실기 시험(Stage 1~3) 대기 중",
    });

    if (summaryFilePath) {
      const stSum = safeStat(summaryFilePath);
      dialogues.push({
        id: "sol-verdict-7994b87",
        ts: stSum ? stSum.mtime.toISOString().replace(/\.\d{3}Z$/, "Z") : new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
        from_house: "sol-guild",
        to_house: "pm-hall",
        link_id: "sol-to-pm",
        speaker: "QA · JEV 리뷰어",
        speaker_role: "reviewer",
        kind: "qa_verdict",
        text: `리뷰 증빙(${evidenceFileCount}개 파일) 기준 조건부 Go — 격리 Azure VM Stage 1~3 실기 시험 대기`,
        file_uri: toSafeFileUri(summaryFilePath),
        task_id: null,
      });
    }
    if (indexFilePath) {
      const stIdx = safeStat(indexFilePath);
      dialogues.push({
        id: "sol-bundle-index-7994b87",
        ts: stIdx ? stIdx.mtime.toISOString().replace(/\.\d{3}Z$/, "Z") : new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
        from_house: "wsl2-house",
        to_house: "sol-guild",
        link_id: "wsl2-to-sol",
        speaker: "증빙 기록원",
        speaker_role: "scribe",
        kind: "qa_evidence",
        text: `리뷰 증빙 인덱스 등 증빙 ${evidenceFileCount}개 파일 패키징 완료`,
        file_uri: toSafeFileUri(indexFilePath),
        task_id: null,
      });
    }
  }

  if (effectiveAddendumPath) {
    const stAdd = safeStat(effectiveAddendumPath);
    const addTs = stAdd ? stAdd.mtime.toISOString().replace(/\.\d{3}Z$/, "Z") : null;
    externalReviewItems.push({
      id: "ext-hrn-req-040",
      house_id: "sol-guild",
      title: "HRN-REQ-040 설계 추가안 (VM 시험 후 반영 대기)",
      bucket: "needs_review",
      badges: ["HRN-REQ-040", "VM 시험 후 반영"],
      file_path: effectiveAddendumPath,
      file_uri: toSafeFileUri(effectiveAddendumPath),
      updated_at: addTs,
      summary: "pm_governance_design_addendum.md 작성 완료 · 격리 VM 시험 통과 후 본선 반영 대기",
    });
    dialogues.push({
      id: "sol-addendum-req040",
      ts: addTs || new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
      from_house: "sol-guild",
      to_house: "pm-hall",
      link_id: "sol-to-pm",
      speaker: "증빙 기록원",
      speaker_role: "scribe",
      kind: "design_addendum",
      text: "HRN-REQ-040 설계 추가안(pm_governance_design_addendum.md) 대기 중 — VM 시험 후 반영 예정",
      file_uri: toSafeFileUri(effectiveAddendumPath),
      task_id: null,
    });
  }

  units.push({
    id: "sol-judge",
    name: "QA · JEV 리뷰어",
    role: "독립 아키텍처 리뷰어",
    sprite: "judge",
    status: evidenceDir ? "verifying" : "idle",
    active: false,
    quest_marker: evidenceDir ? "?" : "·",
    speech: evidenceDir
      ? "조건부 Go · 격리 Azure VM 실기 시험(Stage 1~3) 합격 기준 대기 중"
      : "리뷰 증적 대기 중",
    meta: evidenceDir ? `독립 리뷰 · ${externalReviewItems.length}건 확인 대기` : "대기",
    ts: externalReviewItems[0]?.updated_at || null,
    task_id: null,
    task_root: null,
  });

  units.push({
    id: "sol-scribe",
    name: "증빙 기록원",
    role: "Evidence Bundler",
    sprite: "scribe",
    status: evidenceFileCount > 0 ? "completed" : "idle",
    active: false,
    quest_marker: effectiveAddendumPath ? "?" : "✔",
    speech: evidenceFileCount > 0
      ? `증빙 번들 (${evidenceFileCount}개 파일)${effectiveAddendumPath ? " + HRN-REQ-040 추가안 보관 중" : ""}`
      : "증빙 패키지 없음",
    meta: indexFilePath ? "증빙 번들 인덱스 확인됨" : "인덱스 미탐지",
    ts: externalReviewItems[1]?.updated_at || externalReviewItems[0]?.updated_at || null,
    task_id: null,
    task_root: null,
  });

  return {
    solRoot,
    units,
    externalReviewItems,
    dialogues,
    treeNodes,
    addendumPath: effectiveAddendumPath,
  };
}

function taskQuestMarker(t) {
  if (t.work_bucket === "closed") return "✔";
  if (t.escalated_count > 0 || t.divergence_count > 0 || t.anomaly_count > 0 || t.gate3_latest === "fail") {
    return "!";
  }
  if (t.work_bucket === "needs_review") return "?";
  return "⚔";
}

function inferAnimalSprite(text, fallback = "knight_wsl") {
  const s = String(text || "");
  if (/system-design|시스템설계|sys\.|10_sys|spec-driven/i.test(s)) return "elephant";
  if (/swe-requirements|아키텍처|architecture|21_swe1|22_swe2/i.test(s)) return "giraffe";
  if (/devenv-cicd|개발기반|ci-cd|하네스|harness|portal|doxygen/i.test(s)) return "raccoon";
  if (/build-flash|빌드|플래시|uuu\.exe/i.test(s)) return "smith_win";
  if (/qa-verify|독립검증|uart|camera|opencv|\bsol\b|리뷰|\bjev\b/i.test(s)) return "judge";
  if (/swe-detailed|swe-worker|\bswe\b|test-driven|m7|driver|dts|git/i.test(s)) return "knight_wsl";
  return fallback;
}

function buildTaskUnits(tasks, defaultSprite) {
  return tasks.map((t) => {
    const firstAsg = t.assignments_summary?.[0];
    const leaderSkill = firstAsg?.leader_skill || "leader";
    const marker = taskQuestMarker(t);
    let speech = t.latest_handoff_summary;
    if (!speech) {
      if (t.review_reasons?.length) {
        speech = t.review_reasons.join(" · ");
      } else if (t.work_bucket === "closed") {
        speech = `태스크 종료 (${t.task_status}) · ${t.objective}`;
      } else {
        speech = `${t.objective}`;
      }
    }
    return {
      id: `unit-${t.task_id}`,
      name: t.task_id,
      role: `${leaderSkill} · ${t.origin_label}`,
      sprite: inferAnimalSprite(`${leaderSkill} ${t.objective || ""}`, defaultSprite),
      status: t.task_status,
      work_bucket: t.work_bucket,
      active: t.active_run_count > 0,
      quest_marker: marker,
      speech: truncateText(speech, 130),
      meta: `gate3=${t.gate3_latest} · ${t.work_bucket} · ${t.review_reasons?.[0] || t.task_status}`,
      ts: t.updated_at,
      task_id: t.task_id,
      task_root: t.task_root,
      review_reasons: t.review_reasons || [],
    };
  });
}

function collectTaskDialogues(availableTasks) {
  const out = [];

  for (const t of availableTasks) {
    const taskDir = path.join(t.task_root, ".agents", ".tasks", t.task_id);
    const houseId = t.house_id;
    const pmoLinkId =
      houseId === "wsl2-house"
        ? "pmo-to-wsl2"
        : houseId === "windows-house"
          ? "pmo-to-windows"
          : "pmo-to-wsl2";

    // 1. events.jsonl (take last 12 per task)
    const eventsPath = path.join(taskDir, "events.jsonl");
    const events = loadEventsOptional(eventsPath);
    const recentEvents = events.slice(-12);
    for (const ev of recentEvents) {
      const et = String(ev.event_type || "event");
      const isPmEvent = /pm_command|handover|rerun_approved|task_aborted/i.test(et);
      const isGate3 = /gate3/i.test(et);
      const fromH = isPmEvent ? "pm-hall" : isGate3 ? houseId : "pmo-tower";
      const toH = isPmEvent ? "pmo-tower" : isGate3 ? "pmo-tower" : houseId;
      const linkId = isPmEvent ? "pm-to-pmo" : pmoLinkId;
      out.push({
        id: `ev-${t.task_id}-${ev.seq ?? Math.random().toString(36).slice(2, 7)}`,
        ts: String(ev.ts || ev.timestamp || t.updated_at || ""),
        from_house: fromH,
        to_house: toH,
        link_id: linkId,
        speaker: isPmEvent ? `PM (${t.task_id})` : isGate3 ? `${t.task_id} Gate3` : `PMO (${t.task_id})`,
        speaker_role: isPmEvent ? "pm" : isGate3 ? "worker" : "pmo",
        kind: et,
        text: truncateText(ev.summary || `${et} (${t.task_id})`, 160),
        file_uri: toSafeFileUri(eventsPath),
        task_id: t.task_id,
        is_live: t.is_live,
      });

      if (isGate3 && t.is_live) {
        out.push({
          id: `g3sol-${t.task_id}-${ev.seq ?? 0}`,
          ts: String(ev.ts || ev.timestamp || t.updated_at || ""),
          from_house: houseId,
          to_house: "sol-guild",
          link_id: houseId === "windows-house" ? "windows-to-sol" : "wsl2-to-sol",
          speaker: `${t.task_id} 증빙 보고`,
          speaker_role: "worker",
          kind: "gate3_evidence",
          text: truncateText(ev.summary || `Gate3 증빙 생성 (${t.task_id})`, 160),
          file_uri: toSafeFileUri(eventsPath),
          task_id: t.task_id,
          is_live: t.is_live,
        });
      }
    }

    // 2. inbox/CMD-*.yml & inbox/processed/CMD-*.yml
    for (const sub of ["inbox", path.join("inbox", "processed")]) {
      const dir = path.join(taskDir, sub);
      if (!safeStat(dir)?.isDirectory()) continue;
      let ents = [];
      try {
        ents = fs.readdirSync(dir, { withFileTypes: true });
      } catch {
        continue;
      }
      for (const ent of ents) {
        if (!ent.isFile() || !/^CMD-.*\.yml$/i.test(ent.name)) continue;
        const fp = path.join(dir, ent.name);
        const doc = loadYamlOptional(fp);
        if (!doc) continue;
        out.push({
          id: `cmd-${t.task_id}-${doc.command_id || ent.name}`,
          ts: String(doc.created_at || t.updated_at || ""),
          from_house: "pm-hall",
          to_house: "pmo-tower",
          link_id: "pm-to-pmo",
          speaker: `PM → PMO (${doc.sender_id || "pm"})`,
          speaker_role: "pm",
          kind: `cmd_${doc.action || "command"}`,
          text: truncateText(
            `[${t.task_id}] ${doc.action || "cmd"} (${sub.includes("processed") ? "처리됨" : "대기중"}) ${doc.target_assignment_id ? `${doc.target_assignment_id}/${doc.target_step_id || ""}` : ""}`,
            160
          ),
          file_uri: toSafeFileUri(fp),
          task_id: t.task_id,
          is_live: t.is_live,
        });
      }
    }

    // 3. runs/*/handoff.yml
    const runsDir = path.join(taskDir, "runs");
    if (safeStat(runsDir)?.isDirectory()) {
      let runEnts = [];
      try {
        runEnts = fs.readdirSync(runsDir, { withFileTypes: true });
      } catch {
        runEnts = [];
      }
      for (const rent of runEnts.slice(-4)) {
        if (!rent.isDirectory()) continue;
        const hPath = path.join(runsDir, rent.name, "handoff.yml");
        const hdoc = loadYamlOptional(hPath);
        if (hdoc) {
          out.push({
            id: `handoff-${t.task_id}-${rent.name}`,
            ts: String(hdoc.submitted_at || t.updated_at || ""),
            from_house: houseId,
            to_house: "pmo-tower",
            link_id: pmoLinkId,
            speaker: `${hdoc.member_agent || "worker"} (${t.task_id}/${rent.name})`,
            speaker_role: "worker",
            kind: "handoff",
            text: truncateText(hdoc.summary || hdoc.notes_for_leader || `handoff (${hdoc.claimed_status || "-"})`, 160),
            file_uri: toSafeFileUri(hPath),
            task_id: t.task_id,
            is_live: t.is_live,
          });
        }
      }
    }
  }

  return out;
}

function summarizeHouseQuestMarker(units, extraItems = []) {
  if (units.some((u) => u.quest_marker === "!")) return "!";
  if (units.some((u) => u.quest_marker === "?") || extraItems.some((e) => e.bucket === "needs_review")) return "?";
  if (units.some((u) => u.quest_marker === "⚔")) return "⚔";
  if (units.some((u) => u.quest_marker === "✔")) return "✔";
  return "·";
}

function computeQueueCounts(tasks, externalReviewItems = [], liveOnly = false) {
  const filtered = liveOnly ? tasks.filter((t) => t.is_live) : tasks;
  let needs_review = 0;
  let in_progress = 0;
  let closed = 0;
  for (const t of filtered) {
    if (t.work_bucket === "needs_review") needs_review += 1;
    else if (t.work_bucket === "closed") closed += 1;
    else in_progress += 1;
  }
  const extReview = externalReviewItems.filter((e) => e.bucket === "needs_review").length;
  return {
    needs_review: needs_review + extReview,
    task_needs_review: needs_review,
    external_needs_review: extReview,
    in_progress,
    closed,
    total: filtered.length + externalReviewItems.length,
  };
}

export function computeAllowedVillageRoots(env = process.env) {
  const brainRoot = resolveDefaultBrainRoot();
  const solRoot = resolveSolRoot(env);
  const { winDir, wslDir } = resolvePmoConfigDirs(env);

  const targetRoots = [];
  for (const t of loadPlatformTargets(env)) {
    if (t.enabled === false) continue;
    targetRoots.push(t.root);
    if (t.pmo_config_dir) targetRoots.push(t.pmo_config_dir);
    for (const exp of expandTargetWorkspaceRoots(t)) {
      targetRoots.push(exp.root);
    }
  }

  const rawRoots = [
    env.HARNESS_VM_ROOT,
    env.HARNESS_WSL_ROOT,
    env.HARNESS_TASK_ROOT,
    env.HARNESS_WINDOWS_ROOT,
    env.HARNESS_PRODUCT_ROOT,
    env.HARNESS_FALLBACK_ROOT,
    env.HARNESS_FIXTURE_ROOT,
    ...targetRoots,
    solRoot,
    brainRoot,
    winDir,
    wslDir,
  ];

  const out = [];
  const seen = new Set();
  for (const r of rawRoots) {
    if (!r || typeof r !== "string" || !r.trim()) continue;
    const resolved = path.resolve(r.trim());
    const key = normalizePathKey(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(resolved);
  }
  return out;
}

function isPathInsideRoot(candidatePath, rootPath) {
  const cand = normalizePathKey(candidatePath);
  const root = normalizePathKey(rootPath);
  if (cand === root) return true;
  const sep = root.endsWith(path.sep) ? "" : path.sep;
  return cand.startsWith(`${root}${sep}`);
}

/**
 * Safe read-only file preview for Village Directory Tree.
 * Enforces strict path traversal protection against allowed village roots
 * and redacts secrets before returning up to 16 KiB.
 */
export function readVillageFileSafe(filePath, allowedRoots = computeAllowedVillageRoots()) {
  if (typeof filePath !== "string" || !filePath.trim()) {
    return { ok: false, error: "file_path가 비어 있습니다." };
  }
  if (filePath.includes("\0")) {
    return { ok: false, error: "허용되지 않는 경로 문자(NUL)가 포함되었습니다." };
  }

  const resolved = path.resolve(filePath.trim());
  const allowedMatch = allowedRoots.some((root) => isPathInsideRoot(resolved, root));
  if (!allowedMatch) {
    return {
      ok: false,
      error: "접근 차단: 허용된 오피스 디렉토리 외부 경로는 읽을 수 없습니다.",
    };
  }

  const st = safeStat(resolved);
  if (!st || !st.isFile()) {
    return { ok: false, error: "파일을 찾을 수 없거나 일반 파일이 아닙니다." };
  }

  // Symlink escape defense
  try {
    const realTarget = fs.realpathSync(resolved);
    const realAllowed = allowedRoots.some((root) => {
      try {
        return isPathInsideRoot(realTarget, fs.realpathSync(root));
      } catch {
        return isPathInsideRoot(realTarget, root);
      }
    });
    if (!realAllowed) {
      return {
        ok: false,
        error: "접근 차단: 심볼릭 링크가 허용된 루트 경계를 벗어납니다.",
      };
    }
  } catch {
    // UNC paths on Windows may throw on realpathSync; resolved check already passed
  }

  let fd = null;
  try {
    const readBytes = Math.min(st.size, MAX_PREVIEW_BYTES);
    const buf = Buffer.alloc(readBytes);
    fd = fs.openSync(resolved, "r");
    fs.readSync(fd, buf, 0, readBytes, 0);
    const rawText = buf.toString("utf8");
    const redacted = redactSecrets(rawText);
    return {
      ok: true,
      path: resolved,
      name: path.basename(resolved),
      file_uri: toSafeFileUri(resolved),
      size_bytes: st.size,
      mtime_iso: st.mtime.toISOString().replace(/\.\d{3}Z$/, "Z"),
      truncated: st.size > MAX_PREVIEW_BYTES,
      content: redacted,
    };
  } catch (err) {
    return {
      ok: false,
      error: `파일 읽기 오류: ${err instanceof Error ? err.message : String(err)}`,
    };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

/**
 * Fast bounded scanner for real project `.agents/.tasks/` folders that use
 * `task-request.yml` / `task-report.yml` / `build-run.yml` (even without `status.yml`).
 * Caps at top 10 newest task folders so SMB scans stay fast (< 300 ms).
 */
function scanRealProjectTasks(rootDir, nowMs, maxTasks = 10) {
  const out = { tasks: [], jevRecords: [], dialogues: [] };
  if (!rootDir || isRemotePathOffline(rootDir)) return out;
  const tasksDir = path.join(path.resolve(rootDir), ".agents", ".tasks");
  if (!safeStat(tasksDir)?.isDirectory()) return out;

  let entries = [];
  try {
    entries = fs.readdirSync(tasksDir, { withFileTypes: true });
  } catch {
    return out;
  }

  const dirNames = entries
    .filter((e) => e.isDirectory() && !e.name.startsWith(".") && !e.name.startsWith("_"))
    .map((e) => e.name)
    .sort((a, b) => b.localeCompare(a))
    .slice(0, maxTasks);

  for (const tid of dirNames) {
    const tdir = path.join(tasksDir, tid);
    const reqPath = path.join(tdir, "task-request.yml");
    const repPath = path.join(tdir, "task-report.yml");
    const bldPath = path.join(tdir, "build-run.yml");
    const req = loadYamlOptional(reqPath);
    const rep = loadYamlOptional(repPath);
    const bld = !req && !rep ? loadYamlOptional(bldPath) : null;
    if (!req && !rep && !bld) continue;

    const repStat = safeStat(repPath) || safeStat(reqPath) || safeStat(bldPath);
    const tsIso = repStat ? repStat.mtime.toISOString().replace(/\.\d{3}Z$/, "Z") : new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z");
    const rawStatus = String(rep?.status || rep?.result || bld?.status || (req ? "in_progress" : "unknown"));
    const isClosed = /完了|completed|pass|closed|done|ok/i.test(rawStatus);
    const isBlocked = /保留|fail|error|block|중단/i.test(rawStatus);
    const teamSkill = String(
      req?.team?.skill ||
        (typeof req?.team === "string" ? req.team : "") ||
        rep?.team ||
        (bld ? "build-runner" : "project-team")
    );
    const purpose = String(req?.purpose || rep?.purpose || rep?.summary || bld?.target || tid);
    const recent = repStat ? nowMs - repStat.mtimeMs <= 24 * 60 * 60 * 1000 : false;

    out.tasks.push({
      task_id: tid,
      task_root: path.resolve(rootDir),
      team_skill: teamSkill,
      purpose: truncateText(purpose, 110),
      status: rawStatus,
      is_closed: isClosed,
      is_blocked: isBlocked,
      recent,
      ts: tsIso,
      file_uri: toSafeFileUri(rep ? repPath : req ? reqPath : bldPath),
    });

    if (Array.isArray(rep?.jev_records)) {
      for (const jr of rep.jev_records.slice(0, 4)) {
        if (!jr || typeof jr !== "object") continue;
        const prob = jr.probability ?? jr.confidence ?? jr.score ?? null;
        out.jevRecords.push({
          task_id: tid,
          question: truncateText(String(jr.question || jr.topic || jr.id || "JEV 판정"), 80),
          result: String(jr.result || jr.selected || jr.choice || "recorded"),
          probability: prob !== null && prob !== undefined ? String(prob) : "-",
          method: String(jr.method || "jev"),
          ts: tsIso,
          file_uri: toSafeFileUri(repPath),
        });
      }
    }

    if (out.dialogues.length < 6) {
      out.dialogues.push({
        id: `real-task-${tid}`,
        ts: tsIso,
        from_house: "wsl2-house",
        to_house: isClosed ? "pmo-tower" : "pm-hall",
        link_id: "pmo-to-wsl2",
        speaker: `${teamSkill} (${tid.slice(0, 18)})`,
        speaker_role: "worker",
        kind: rep ? "task_report" : bld ? "build_run" : "task_request",
        text: truncateText(`[${rawStatus}] ${purpose}`, 150),
        file_uri: toSafeFileUri(rep ? repPath : req ? reqPath : bldPath),
        task_id: tid,
        is_live: true,
      });
    }
  }
  return out;
}

/**
 * Lightweight local Windows workshop scanner so `windows-house` surfaces
 * real Windows workspaces (`C:\work\*`) + running geonGraph Web Bridge status.
 */
function scanWindowsWorkshop(winRoot, nowMs, env = process.env) {
  const units = [];
  const cards = [];
  const dialogues = [];
  const projects = [];

  if (winRoot && !isRemotePathOffline(winRoot) && safeStat(winRoot)?.isDirectory()) {
    try {
      const ents = fs.readdirSync(winRoot, { withFileTypes: true });
      for (const e of ents) {
        if (!e.isDirectory() || e.name.startsWith(".")) continue;
        projects.push(e.name);
        if (projects.length >= 6) break;
      }
    } catch {
      // ignore
    }
  }

  const port = env.GEONGRAPH_BOARD_PORT || "4317";
  const nowIso = new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z");
  units.push({
    id: "win-bridge-unit",
    name: `Web Bridge :${port}`,
    role: "Windows Local 관제 엔진",
    sprite: "smith_win",
    status: "running",
    work_bucket: "in_progress",
    active: true,
    quest_marker: "⚔",
    action_badge: `⚒️ Loopback :${port} LIVE`,
    speech: `Windows 단독 무중단 가동 중 · VM 오프라인 서킷 브레이커 활성 · 로컬 프로젝트 ${projects.length}개`,
    meta: `127.0.0.1:${port} · ${winRoot || "C:\\work"}`,
    ts: nowIso,
    task_id: null,
    task_root: winRoot || null,
  });

  for (const proj of projects.slice(0, 3)) {
    const pDir = path.join(winRoot, proj);
    const hasGit = Boolean(safeStat(path.join(pDir, ".git")));
    units.push({
      id: `win-proj-${proj}`,
      name: proj,
      role: hasGit ? "Windows Git 프로젝트" : "Windows 로컬 폴더",
      sprite: "smith_win",
      status: "idle",
      work_bucket: "in_progress",
      active: false,
      quest_marker: "·",
      action_badge: hasGit ? "🌿 로컬 Git" : "📁 워크스페이스",
      speech: `${pDir} (${hasGit ? "Git 리포지토리 연결됨" : "로컬 작업 디렉토리"})`,
      meta: pDir,
      ts: nowIso,
      task_id: null,
      task_root: pDir,
    });
  }

  cards.push(
    { label: "Windows Web Bridge", value: `127.0.0.1:${port}`, tone: "ok", sub: "0원 로컬 폴링 · VM 독립" },
    { label: "로컬 워크스페이스", value: `${projects.length}개 프로젝트`, tone: "info", sub: winRoot || "C:\\work" }
  );

  dialogues.push({
    id: "win-workshop-live",
    ts: nowIso,
    from_house: "windows-house",
    to_house: "pmo-tower",
    link_id: "pmo-to-windows",
    speaker: `Windows 공방 (:${port})`,
    speaker_role: "worker",
    kind: "workshop_status",
    text: `Windows 로컬 관제 브리지 가동 중 · ${projects.length ? `탐지 워크스페이스: ${projects.join(", ")}` : "로컬 대기"}`,
    file_uri: winRoot ? toSafeFileUri(winRoot) : null,
    task_id: null,
    is_live: true,
  });

  return { units, cards, dialogues, projects };
}

export function buildVillageSnapshot({ availableTasks = [], topMandatory = null, gitStatus = null, liveRoster = null, now = new Date(), env = process.env } = {}) {
  const nowMs = now.getTime();
  const generatedAt = now.toISOString().replace(/\.\d{3}Z$/, "Z");

  // 1. Scan PM Brain
  const pmScan = scanPmBrain(topMandatory, nowMs);

  // 2. Scan PMO Tower
  const pmoScan = scanPmoTower(availableTasks, env, nowMs);

  // 3. Scan Sol Guild
  const solRoot = resolveSolRoot(env);
  const solScan = scanSolGuild(solRoot, pmScan.addendumFile, nowMs);

  // 4. Partition tasks by house
  const wslTasks = availableTasks.filter(
    (t) => t.origin_kind === "wsl2_live" || t.origin_kind === "linux_vm_live"
  );
  const hasLinuxVm =
    wslTasks.some((t) => t.origin_kind === "linux_vm_live") ||
    Boolean(env.HARNESS_VM_ROOT) ||
    loadPlatformTargets(env).some((t) => t.kind === "linux_vm");
  const winTasks = availableTasks.filter((t) => t.origin_kind === "windows_local");
  const trainingTasks = availableTasks.filter((t) => !t.is_live);

  // 5. Build Directory Trees for Linux VM / WSL2 / Windows / Training houses
  const firstRemoteTarget = loadPlatformTargets(env).find(
    (t) => t.kind === "linux_vm" || t.kind === "wsl2"
  );
  const wslRoot = env.HARNESS_VM_ROOT
    ? path.resolve(env.HARNESS_VM_ROOT)
    : env.HARNESS_TASK_ROOT
      ? path.resolve(env.HARNESS_TASK_ROOT)
      : firstRemoteTarget
        ? path.resolve(firstRemoteTarget.root)
        : null;

  // P0-1: Multi-format real project `.agents/.tasks/` + JEV harvester (fast bounded top-10)
  const realProjectScan = scanRealProjectTasks(wslRoot, nowMs, 10);

  // P0-2: Live Git status summary (from git-status.mjs / PMO snapshot)
  const hasLiveGit = Boolean(gitStatus?.ok && gitStatus.source_mode === "live" && Array.isArray(gitStatus.repositories));
  const gitRepos = hasLiveGit ? gitStatus.repositories : [];
  const gitTotal = gitRepos.length;
  const gitClean = gitRepos.filter((r) => r.tree_state === "clean").length;
  const gitDirty = gitRepos.filter((r) => r.tree_state === "dirty" || r.tree_state === "conflict").length;
  const gitFpShort = gitStatus?.commit_fingerprint ? String(gitStatus.commit_fingerprint).slice(0, 8) : null;

  const wslTree = [];
  if (wslRoot) {
    const wslTasksDir = path.join(wslRoot, ".agents", ".tasks");
    if (safeStat(wslTasksDir)?.isDirectory()) {
      wslTree.push(
        makeFolderWrapper(
          ".agents/.tasks",
          wslTasksDir,
          scanDirectoryTree(wslTasksDir, { nowMs, maxDepth: MAX_TREE_DEPTH, maxNodes: 34 }),
          nowMs
        )
      );
    }
    const wslSolDir = path.join(wslRoot, "sol");
    if (safeStat(wslSolDir)?.isDirectory()) {
      wslTree.push(
        makeFolderWrapper(
          "sol",
          wslSolDir,
          scanDirectoryTree(wslSolDir, { nowMs, maxDepth: 2, maxNodes: 14 }),
          nowMs
        )
      );
    }
  }

  const winRoot = env.HARNESS_WINDOWS_ROOT ? path.resolve(env.HARNESS_WINDOWS_ROOT) : null;
  const winTree = [];
  if (winRoot) {
    const winTasksDir = path.join(winRoot, ".agents", ".tasks");
    if (safeStat(winTasksDir)?.isDirectory()) {
      winTree.push(
        makeFolderWrapper(
          ".agents/.tasks",
          winTasksDir,
          scanDirectoryTree(winTasksDir, { nowMs, maxDepth: MAX_TREE_DEPTH, maxNodes: MAX_TREE_NODES_PER_HOUSE - 1 }),
          nowMs
        )
      );
    }
  }

  const trainingTree = [];
  for (const [label, r] of [
    ["demo_fallback/.agents/.tasks", env.HARNESS_FALLBACK_ROOT],
    ["wsl2_fixture/.agents/.tasks", env.HARNESS_FIXTURE_ROOT],
  ]) {
    if (!r) continue;
    const td = path.join(path.resolve(r), ".agents", ".tasks");
    if (safeStat(td)?.isDirectory()) {
      trainingTree.push(
        makeFolderWrapper(
          label,
          td,
          scanDirectoryTree(td, { nowMs, maxDepth: 2, maxNodes: 22 }),
          nowMs
        )
      );
    }
  }

  const wslUnits = buildTaskUnits(wslTasks, "knight_wsl");
  const extraDialogues = [];

  // Enrich wsl2-house with live 12-repo Git status unit & real project task units
  if (hasLiveGit) {
    const dirtyNames = gitRepos
      .filter((r) => r.tree_state !== "clean")
      .slice(0, 3)
      .map((r) => `${r.name}(${r.dirty_count || r.tree_state})`)
      .join(", ");
    wslUnits.unshift({
      id: "wsl-live-git",
      name: `Git · ${gitTotal}개 리포`,
      role: gitStatus.active_branch || "git-status",
      sprite: "knight_wsl",
      status: gitDirty > 0 ? "verifying" : "completed",
      work_bucket: gitDirty > 0 ? "needs_review" : "closed",
      active: true,
      quest_marker: gitDirty > 0 ? "?" : "✔",
      action_badge: `🌿 clean ${gitClean}/${gitTotal}${gitDirty > 0 ? ` · dirty ${gitDirty}` : ""}`,
      speech: dirtyNames
        ? `미커밋 감지: ${dirtyNames} · #${gitFpShort || "-"}`
        : `전 ${gitTotal}개 리포지토리 clean · #${gitFpShort || "-"} (${gitStatus.checked_at || ""})`,
      meta: `${gitStatus.refresh_trigger || "live"} · ${gitStatus.checked_at || "-"}`,
      ts: gitStatus.checked_at_utc || generatedAt,
      task_id: null,
      task_root: gitStatus.repo_root || wslRoot,
    });
    // Also surface notable dirty / unsynced / recently committed repos as live units
    const notableRepos = [
      ...gitRepos.filter((r) => r.tree_state !== "clean"),
      ...gitRepos.filter((r) => r.tree_state === "clean" && !r.origin_synced),
      ...gitRepos.filter((r) => r.tree_state === "clean" && r.origin_synced),
    ].slice(0, 3);
    for (const rp of notableRepos) {
      const isDirty = rp.tree_state !== "clean";
      wslUnits.push({
        id: `wsl-repo-${rp.name.replace(/[^a-zA-Z0-9_-]/g, "_")}`,
        name: rp.name,
        role: `${rp.group || "repo"} · ${rp.branch_rev || "-"}`,
        sprite: "knight_wsl",
        status: isDirty ? "verifying" : "completed",
        work_bucket: isDirty ? "needs_review" : "closed",
        active: isDirty,
        quest_marker: isDirty ? "?" : "✔",
        action_badge: isDirty
          ? `📝 dirty (${rp.dirty_count || 1}건)`
          : rp.origin_synced
            ? "✅ clean (=origin)"
            : "⬆️ 미푸시 커밋",
        speech: rp.note || `${rp.branch || ""} @ ${rp.branch_rev || ""}`,
        meta: `HEAD ${rp.branch_rev || "-"} · main ${rp.main_rev || "-"}${rp.origin_synced ? " · origin 일치" : " · origin 미동기"}`,
        ts: rp.commit_ts || gitStatus.checked_at_utc || generatedAt,
        task_id: null,
        task_root: gitStatus.repo_root || wslRoot,
      });
    }
    extraDialogues.push({
      id: `git-live-${gitFpShort || "now"}`,
      ts: gitStatus.checked_at_utc || generatedAt,
      from_house: "wsl2-house",
      to_house: "pmo-tower",
      link_id: "pmo-to-wsl2",
      speaker: `Git 감시 (${gitTotal}개 리포)`,
      speaker_role: "pmo",
      kind: gitStatus.refresh_trigger || "git_status",
      text: `${gitStatus.overall_summary || `clean ${gitClean}/${gitTotal}`} (#${gitFpShort || "-"})`,
      file_uri: gitStatus.pmo_snapshot_path ? toSafeFileUri(gitStatus.pmo_snapshot_path) : null,
      task_id: null,
      is_live: true,
    });
  }

  const seenTaskIds = new Set(wslUnits.map((u) => u.task_id).filter(Boolean));
  for (const rt of realProjectScan.tasks.slice(0, 5)) {
    if (seenTaskIds.has(rt.task_id)) continue;
    seenTaskIds.add(rt.task_id);
    wslUnits.push({
      id: `real-${rt.task_id}`,
      name: rt.task_id,
      role: rt.team_skill,
      sprite: inferAnimalSprite(`${rt.team_skill} ${rt.purpose || ""}`, "knight_wsl"),
      status: rt.is_closed ? "completed" : rt.is_blocked ? "escalated" : "running",
      work_bucket: rt.is_closed ? "closed" : rt.is_blocked ? "needs_review" : "in_progress",
      active: !rt.is_closed && rt.recent,
      quest_marker: rt.is_blocked ? "!" : rt.is_closed ? "✔" : "⚔",
      action_badge: rt.is_closed ? "✅ 완료 보고" : rt.is_blocked ? "⚠️ 보류/확인" : "⚔ 실전 진행",
      speech: rt.purpose,
      meta: `${rt.status} · ${rt.team_skill}`,
      ts: rt.ts,
      task_id: null,
      task_root: rt.task_root,
    });
  }

  // Enrich windows-house with live Windows workshop units when winTasks is empty
  const winUnits = buildTaskUnits(winTasks, "smith_win");
  const winWorkshop = scanWindowsWorkshop(winRoot, nowMs, env);
  if (winUnits.length === 0) {
    winUnits.push(...winWorkshop.units);
    extraDialogues.push(...winWorkshop.dialogues);
  }

  // Enrich sol-guild with real harvested JEV verdicts when external sol/ folder is absent
  const solUnits = solScan.units.slice();
  const realJevRecords = realProjectScan.jevRecords.slice();
  if (solScan.externalReviewItems.length === 0 && realJevRecords.length === 0) {
    // Harvest recent JEV / PASS verification summaries from PM & subagent sessions
    for (const u of pmScan.units) {
      const txt = String(u.speech || "");
      if (/JEV|PASS|ensemble|unanimous|검증|테스트/i.test(txt)) {
        realJevRecords.push({
          task_id: u.name,
          question: truncateText(txt, 86),
          result: /PASS|unanimous/i.test(txt) ? "PASS" : "recorded",
          probability: /3\/3/.test(txt) ? "3/3 (1.0)" : "verified",
          method: /ensemble/i.test(txt) ? "ensemble" : "session",
          ts: u.ts || generatedAt,
          file_uri: pmScan.pmSessionDir ? toSafeFileUri(pmScan.pmSessionDir) : null,
        });
      }
    }
  }
  if (solScan.externalReviewItems.length === 0 && realJevRecords.length > 0) {
    solUnits.length = 0;
    const latestJev = realJevRecords[0];
    solUnits.push({
      id: "sol-judge-jev",
      name: "QA · JEV 리뷰어",
      role: "독립 판정 · 확률 검증기",
      sprite: "judge",
      status: "completed",
      active: true,
      quest_marker: "✔",
      action_badge: `⚖️ JEV ${realJevRecords.length}건 판정`,
      speech: `최근 JEV: ${latestJev.question} → ${latestJev.result} (${latestJev.probability})`,
      meta: `${realJevRecords.length}건 실전 JEV 증적 수집됨`,
      ts: latestJev.ts,
      task_id: null,
      task_root: wslRoot,
    });
    for (const jr of realJevRecords.slice(1, 4)) {
      solUnits.push({
        id: `jev-${jr.task_id}-${jr.result}`,
        name: jr.task_id.slice(0, 18),
        role: `JEV (${jr.method})`,
        sprite: "scribe",
        status: "completed",
        active: false,
        quest_marker: "✔",
        action_badge: `📊 ${jr.result} (${jr.probability})`,
        speech: jr.question,
        meta: `결과=${jr.result} · 확률=${jr.probability}`,
        ts: jr.ts,
        task_id: null,
        task_root: wslRoot,
      });
    }
    extraDialogues.push({
      id: `jev-verdict-${latestJev.task_id}`,
      ts: latestJev.ts,
      from_house: "sol-guild",
      to_house: "pm-hall",
      link_id: "sol-to-pm",
      speaker: "QA · JEV 리뷰어",
      speaker_role: "reviewer",
      kind: "jev_verdict",
      text: `${latestJev.task_id}: ${latestJev.question} → ${latestJev.result} (p=${latestJev.probability})`,
      file_uri: latestJev.file_uri,
      task_id: latestJev.task_id,
      is_live: true,
    });
    extraDialogues.push({
      id: `jev-submit-${latestJev.task_id}`,
      ts: latestJev.ts,
      from_house: "wsl2-house",
      to_house: "sol-guild",
      link_id: "wsl2-to-sol",
      speaker: "실전 태스크 보고",
      speaker_role: "scribe",
      kind: "jev_record",
      text: `${realJevRecords.length}건의 task-report.yml JEV 판정 기록 동기화 완료`,
      file_uri: latestJev.file_uri,
      task_id: latestJev.task_id,
      is_live: true,
    });
  }

  const trainingUnits = buildTaskUnits(trainingTasks, "dummy");

  // Map real liveRoster.teams into actual named resident units (when not already represented)
  const rosterTeams = Array.isArray(liveRoster?.teams) ? liveRoster.teams : [];
  const sweTeam = rosterTeams.find((t) => t?.id === "swe-worker" || t?.id === "swe-detailed-design-unit-team") || null;
  const sysDesignTeam = rosterTeams.find((t) => t?.id === "system-design-team") || null;
  const sweArchTeam = rosterTeams.find((t) => t?.id === "swe-requirements-architecture-team") || null;
  const devInfraTeam = rosterTeams.find((t) => t?.id === "devenv-cicd-automation") || null;
  const buildTeam = rosterTeams.find((t) => t?.id === "build-flash-worker") || null;
  const qaTeam = rosterTeams.find((t) => t?.id === "qa-verify-worker") || null;

  // Place 🦝 개발기반팀 (devenv-cicd-automation) explicitly in Central Hub pmo-tower bridging Linux & Windows
  const devInfraActive = Boolean(
    hasLiveGit ||
      pmoScan.pmoHeartbeats.linux_vm.status === "running" ||
      pmoScan.pmoHeartbeats.windows.status === "running"
  );
  pmoScan.units.push({
    id: "devinfra-cicd",
    name: "개발기반팀",
    role: devInfraTeam?.name
      ? `devenv-cicd-automation · ${devInfraTeam.model || "gpt-6-luna"}`
      : "devenv-cicd-automation · CI/CD·하네스",
    sprite: "raccoon",
    status: hasLiveGit ? (gitDirty > 0 ? "verifying" : "running") : devInfraActive ? "running" : "ready",
    work_bucket: hasLiveGit && gitDirty > 0 ? "needs_review" : "in_progress",
    active: devInfraActive,
    quest_marker: hasLiveGit && gitDirty > 0 ? "?" : devInfraActive ? "⚔" : "·",
    action_badge: hasLiveGit
      ? `🦝 Git·CI #${gitFpShort || "live"}`
      : "🦝 CI/CD·하네스",
    speech: hasLiveGit
      ? `Dual-OS 커밋감시·CI/CD 가동 중 · Git ${gitClean}/${gitTotal} clean${gitDirty > 0 ? ` · dirty ${gitDirty}` : ""} · 플러그인 브리지`
      : devInfraTeam?.responsibilities?.[0] ||
        "CI/CD · AI 하네스 · Git 인프라 · Doxygen 포털 · Dual-OS 브리지 관리 중",
    meta: `devenv-cicd-automation · ${hasLiveGit ? gitStatus.active_branch || "git-watch" : "ci-cd-and-automation"}${
      Array.isArray(devInfraTeam?.skills) && devInfraTeam.skills.length
        ? ` · ${devInfraTeam.skills.slice(0, 3).join(", ")}`
        : ""
    }`,
    ts: hasLiveGit ? (gitStatus.checked_at_utc || generatedAt) : generatedAt,
    task_id: null,
    task_root: wslRoot || winRoot || null,
  });

  if (sweArchTeam && !wslUnits.some((u) => u.id === "roster-swe-arch")) {
    wslUnits.unshift({
      id: "roster-swe-arch",
      name: "SWE 아키텍처",
      role: "swe-requirements-architecture-team",
      sprite: "giraffe",
      status: wslTasks.some((t) => t.active_run_count > 0) ? "running" : "ready",
      work_bucket: "in_progress",
      active: Boolean(wslTasks.some((t) => t.active_run_count > 0)),
      quest_marker: "·",
      action_badge: "🦒 SWE 아키",
      speech: truncateText(
        sweArchTeam.responsibilities?.[0] || "SWE.1 요구사항 · SWE.2 아키텍처 경계 설계",
        130
      ),
      meta: `${sweArchTeam.name || "SWE Architecture Team"} · model=${sweArchTeam.model || "inherit"}`,
      ts: generatedAt,
      task_id: null,
      task_root: wslRoot,
    });
  }

  if (sysDesignTeam && !wslUnits.some((u) => u.id === "roster-system-design")) {
    wslUnits.unshift({
      id: "roster-system-design",
      name: "시스템설계",
      role: "system-design-team",
      sprite: "elephant",
      status: wslTasks.some((t) => t.active_run_count > 0) ? "running" : "ready",
      work_bucket: "in_progress",
      active: Boolean(wslTasks.some((t) => t.active_run_count > 0)),
      quest_marker: "·",
      action_badge: "🐘 시스템설계",
      speech: truncateText(
        sysDesignTeam.responsibilities?.[0] || "SYS.1~5 시스템 요구·아키텍처 사양 정합성",
        130
      ),
      meta: `${sysDesignTeam.name || "System Design Team"} · model=${sysDesignTeam.model || "inherit"}`,
      ts: generatedAt,
      task_id: null,
      task_root: wslRoot,
    });
  }

  if (sweTeam && !wslUnits.some((u) => u.id === "roster-swe-worker" || u.name === "SWE 팀")) {
    wslUnits.unshift({
      id: "roster-swe-worker",
      name: "SWE 팀",
      role: "M7/Linux 드라이버·DTS",
      sprite: "knight_wsl",
      status: gitDirty > 0 || wslTasks.some((t) => t.active_run_count > 0) ? "running" : "ready",
      work_bucket: gitDirty > 0 ? "needs_review" : "in_progress",
      active: Boolean(gitDirty > 0 || wslTasks.some((t) => t.active_run_count > 0)),
      quest_marker: gitDirty > 0 ? "⚔" : "·",
      action_badge: "💻 SWE",
      speech: truncateText(
        sweTeam.responsibilities?.[0] || "M7 FreeRTOS 펌웨어 및 Linux 드라이버·DTS 구현",
        130
      ),
      meta: `${sweTeam.name || "SWE Dedicated Engineer"} · model=${sweTeam.model || "inherit"}${
        Array.isArray(sweTeam.skills) && sweTeam.skills.length
          ? ` · ${sweTeam.skills.slice(0, 3).join(", ")}`
          : ""
      }`,
      ts: generatedAt,
      task_id: null,
      task_root: wslRoot,
    });
  }

  if (buildTeam && !winUnits.some((u) => u.id === "roster-build-flash-worker" || u.name === "빌드·플래시")) {
    winUnits.unshift({
      id: "roster-build-flash-worker",
      name: "빌드·플래시",
      role: "Ninja/uuu.exe 전담",
      sprite: "smith_win",
      status: winTasks.some((t) => t.active_run_count > 0) ? "running" : "ready",
      work_bucket: "in_progress",
      active: Boolean(winTasks.some((t) => t.active_run_count > 0)),
      quest_marker: winTasks.some((t) => t.active_run_count > 0) ? "⚔" : "·",
      action_badge: "🔨 빌드·플래시",
      speech: truncateText(
        buildTeam.responsibilities?.[0] || "Ninja M7 단일 빌드 및 Windows pwsh uuu.exe 플래시 전담",
        130
      ),
      meta: `${buildTeam.name || "Build & Flash Dedicated Worker"} · model=${buildTeam.model || "flash"}${
        Array.isArray(buildTeam.skills) && buildTeam.skills.length
          ? ` · ${buildTeam.skills.slice(0, 3).join(", ")}`
          : ""
      }`,
      ts: generatedAt,
      task_id: null,
      task_root: winRoot,
    });
  }

  if (qaTeam && !solUnits.some((u) => u.id === "roster-qa-verify-worker" || u.name === "QA·검증")) {
    const insertIdx = solUnits.length > 0 ? 1 : 0;
    solUnits.splice(insertIdx, 0, {
      id: "roster-qa-verify-worker",
      name: "QA·검증",
      role: "UART/카메라 독립검증",
      sprite: "judge",
      status: solScan.externalReviewItems.length > 0 ? "verifying" : "ready",
      work_bucket: solScan.externalReviewItems.length > 0 ? "needs_review" : "in_progress",
      active: false,
      quest_marker: solScan.externalReviewItems.length > 0 ? "?" : "·",
      action_badge: "🧪 QA 검증",
      speech: truncateText(
        qaTeam.responsibilities?.[0] || "UART 부트 로그·레지스터 및 OpenCV 카메라 독립 검증",
        130
      ),
      meta: `${qaTeam.name || "Independent Verification & QA Worker"} · model=${qaTeam.model || "flash"}${
        Array.isArray(qaTeam.skills) && qaTeam.skills.length
          ? ` · ${qaTeam.skills.slice(0, 3).join(", ")}`
          : ""
      }`,
      ts: generatedAt,
      task_id: null,
      task_root: solScan.solRoot || wslRoot,
    });
  }

  const wslTeamTag = hasLiveGit
    ? `SWE 개발 · Git ${gitTotal}리포`
    : sweTeam
      ? `SWE 개발 · ${sweTeam.model || "inherit"}`
      : "SWE 개발 · M7/Linux";
  const winPort = env.GEONGRAPH_BOARD_PORT || "4317";
  const winTeamTag = `빌드·플래시 · Win :${winPort}`;
  const solTeamTag = "QA·독립검증 · JEV";

  const countByBucket = (list) => ({
    needs_review: list.filter((t) => t.work_bucket === "needs_review").length,
    in_progress: list.filter((t) => t.work_bucket === "in_progress").length,
    closed: list.filter((t) => t.work_bucket === "closed").length,
  });

  // OpenUI-style structured per-house telemetry cards
  const pmCards = [
    {
      label: "PM 컨텍스트 헬스",
      value: `${topMandatory?.pm_health?.level || "unknown"} (${topMandatory?.pm_health?.step_count ?? 0} steps)`,
      tone: topMandatory?.pm_health?.level === "critical" ? "err" : topMandatory?.pm_health?.level === "warn" ? "warn" : "ok",
      sub: `${topMandatory?.pm_health?.size_kb ?? 0} KB · ~${topMandatory?.pm_health?.estimated_tokens ?? 0} tok`,
    },
    {
      label: "활성 에이전트",
      value: `${pmScan.units.filter((u) => u.active).length} / ${pmScan.units.length} LIVE`,
      tone: "info",
      sub: pmScan.units[0]?.action_badge || "감시 중",
    },
  ];
  const pmoCards = [
    {
      label: "Linux VM PMO",
      value: pmoScan.pmoHeartbeats.linux_vm.status,
      tone: pmoScan.pmoHeartbeats.linux_vm.status === "running" ? "ok" : "warn",
      sub: pmoScan.pmoHeartbeats.linux_vm.reason || "하트비트 대기",
    },
    {
      label: "개발기반팀 (CI/CD·하네스)",
      value: hasLiveGit ? `#${gitFpShort || "-"} (${gitStatus.refresh_trigger || "live"})` : "Dual-OS 브리지",
      tone: hasLiveGit ? (gitDirty > 0 ? "warn" : "ok") : "info",
      sub: hasLiveGit ? `${gitClean}/${gitTotal} clean · ${gitStatus.checked_at || ""}` : "devenv-cicd-automation · 5초 감시",
    },
  ];
  const wslCards = [
    {
      label: "멀티 리포 Git 정합",
      value: hasLiveGit ? `clean ${gitClean}/${gitTotal} (dirty ${gitDirty})` : "미조회 (Git 탭에서 읽기)",
      tone: hasLiveGit ? (gitDirty > 0 ? "warn" : "ok") : "info",
      sub: hasLiveGit ? `${gitStatus.active_branch || "-"} · #${gitFpShort || "-"}` : "커밋 발생 시 자동 갱신",
    },
    {
      label: "최근 실전 태스크",
      value: `${realProjectScan.tasks.length + wslTasks.length}건 탐지`,
      tone: "info",
      sub: realProjectScan.tasks[0] ? `최신: ${realProjectScan.tasks[0].task_id}` : "대기 중",
    },
  ];
  const solCards = solScan.externalReviewItems.length > 0
    ? [
        { label: "외부 확인 대기", value: `${solScan.externalReviewItems.length}건`, tone: "warn", sub: "조건부 Go · 실기 시험 대기" },
      ]
    : [
        { label: "수집된 JEV 판정", value: `${realJevRecords.length}건`, tone: realJevRecords.length > 0 ? "ok" : "info", sub: realJevRecords[0] ? `${realJevRecords[0].result} (${realJevRecords[0].probability})` : "최근 task-report 스캔" },
      ];

  const houses = [
    {
      id: "pm-hall",
      name: "PM 지휘본부",
      team_tag: "PM 총괄 · 서브에이전트",
      display_subtitle: "Antigravity PM · 서브에이전트 오피스",
      subtitle: "Antigravity PM · 서브에이전트 오피스",
      icon: "🦁",
      theme_color: "#f5b841",
      roof_color: "#c98b1e",
      is_live: true,
      pos: { x: 680, y: 135 },
      root_path: pmScan.pmSessionDir,
      root_file_uri: toSafeFileUri(pmScan.pmSessionDir),
      quest_marker: summarizeHouseQuestMarker(pmScan.units),
      action_badge: pmScan.units[0]?.action_badge || "🧭 감시 중",
      status_summary: `PM 헬스 ${topMandatory?.pm_health?.level || "unknown"} · 활성 ${pmScan.units.filter((u) => u.active).length}/${pmScan.units.length}명`,
      telemetry_cards: pmCards,
      counts: {
        units: pmScan.units.length,
        needs_review: topMandatory?.pm_health?.level === "warn" || topMandatory?.pm_health?.level === "critical" ? 1 : 0,
        in_progress: pmScan.units.filter((u) => u.active).length,
        closed: 0,
      },
      units: pmScan.units,
      task_ids: [],
      directory_tree: pmScan.directoryTree,
    },
    {
      id: "pmo-tower",
      name: "PMO 관제탑",
      team_tag: "🦉 PMO 단일Writer · 🦝 개발기반팀",
      display_subtitle: "Dual-OS PMO 관제 · 개발기반팀 (devenv-cicd-automation · CI/CD·하네스)",
      subtitle: "Dual-OS PMO 관제 · 개발기반팀 (CI/CD·하네스·Git)",
      icon: "🦉",
      theme_color: "#58a6ff",
      roof_color: "#1f6feb",
      is_live: true,
      pos: { x: 680, y: 425 },
      root_path: pmoScan.winDir || pmoScan.wslDir || null,
      root_file_uri: toSafeFileUri(pmoScan.winDir || pmoScan.wslDir),
      quest_marker: summarizeHouseQuestMarker(pmoScan.units),
      action_badge: hasLiveGit ? `🦝 CI·커밋감시 #${gitFpShort || "-"}` : `🦉 VM=${pmoScan.pmoHeartbeats.linux_vm.status}`,
      status_summary: `VM=${pmoScan.pmoHeartbeats.linux_vm.status} · Win=${pmoScan.pmoHeartbeats.windows.status} · 개발기반 ${devInfraActive ? "LIVE" : "대기"}`,
      telemetry_cards: pmoCards,
      counts: {
        units: pmoScan.units.length,
        needs_review: pmoScan.pendingInboxCount,
        in_progress: pmoScan.units.filter((u) => u.active).length,
        closed: 0,
      },
      units: pmoScan.units,
      task_ids: [],
      directory_tree: pmoScan.treeNodes,
    },
    {
      id: "wsl2-house",
      name: hasLinuxVm ? "Linux VM · WSL2 하네스 팀" : "WSL2 하네스 팀",
      team_tag: wslTeamTag,
      display_subtitle: sweTeam
        ? `${sweTeam.name} (${sweTeam.model || "inherit"}) · ${wslTeamTag}`
        : wslTeamTag,
      subtitle: hasLinuxVm ? `SWE 개발 · Dev Server / WSL2 · Git ${gitTotal || 12}리포` : "SWE 개발 · Ubuntu-24.04 Live 워커 & Gate 3",
      icon: "🦫",
      theme_color: "#3fb950",
      roof_color: "#238636",
      is_live: true,
      pos: { x: 216, y: 330 },
      root_path: wslRoot,
      root_file_uri: toSafeFileUri(wslRoot),
      quest_marker: summarizeHouseQuestMarker(wslUnits),
      action_badge: hasLiveGit
        ? `🌿 ${gitClean}/${gitTotal} clean${gitDirty > 0 ? ` · ${gitDirty} dirty` : ""}`
        : `📋 실전 ${realProjectScan.tasks.length + wslTasks.length}건`,
      status_summary: hasLiveGit
        ? `Git clean ${gitClean}/${gitTotal} (dirty ${gitDirty}) · 실전 태스크 ${realProjectScan.tasks.length + wslTasks.length}건`
        : `태스크 ${wslTasks.length + realProjectScan.tasks.length}건 · 확인필요 ${countByBucket(wslTasks).needs_review} · 종료 ${countByBucket(wslTasks).closed}`,
      telemetry_cards: wslCards,
      counts: {
        units: wslUnits.length,
        ...countByBucket(wslTasks),
      },
      units: wslUnits,
      task_ids: wslTasks.map((t) => t.task_id),
      directory_tree: wslTree,
    },
    {
      id: "windows-house",
      name: "Windows 로컬 공방",
      team_tag: winTeamTag,
      display_subtitle: buildTeam
        ? `${buildTeam.name} (${buildTeam.model || "flash"}) · Win :${winPort}`
        : winTeamTag,
      subtitle: `빌드·플래시 전담 · Pure-Local Windows · Web Bridge :${winPort}`,
      icon: "🐻",
      theme_color: "#39c5cf",
      roof_color: "#1b7c83",
      is_live: true,
      pos: { x: 1144, y: 330 },
      root_path: winRoot,
      root_file_uri: toSafeFileUri(winRoot),
      quest_marker: summarizeHouseQuestMarker(winUnits),
      action_badge: winUnits[0]?.action_badge || "⚒️ 로컬 가동",
      status_summary: winTasks.length > 0
        ? `태스크 ${winTasks.length}건 · 확인필요 ${countByBucket(winTasks).needs_review} · 종료 ${countByBucket(winTasks).closed}`
        : `Web Bridge :${winPort} LIVE · 로컬 프로젝트 ${winWorkshop.projects.length}개`,
      telemetry_cards: winWorkshop.cards,
      counts: {
        units: winUnits.length,
        ...countByBucket(winTasks),
      },
      units: winUnits,
      task_ids: winTasks.map((t) => t.task_id),
      directory_tree: winTree,
    },
    {
      id: "sol-guild",
      name: "QA · 독립 리뷰 랩",
      team_tag: solTeamTag,
      display_subtitle: qaTeam
        ? `${qaTeam.name} (${qaTeam.model || "flash"}) · JEV·독립검증`
        : solTeamTag,
      subtitle: "QA·독립검증 · JEV 판정 · 증빙 번들",
      icon: "🦅",
      theme_color: "#bc8cff",
      roof_color: "#6e40c9",
      is_live: true,
      pos: { x: 216, y: 575 },
      root_path: solScan.solRoot || wslRoot,
      root_file_uri: toSafeFileUri(solScan.solRoot || wslRoot),
      quest_marker: summarizeHouseQuestMarker(solUnits, solScan.externalReviewItems),
      action_badge: solScan.externalReviewItems.length > 0
        ? `📜 확인 대기 ${solScan.externalReviewItems.length}건`
        : realJevRecords.length > 0
          ? `⚖️ JEV ${realJevRecords.length}건 수집`
          : "📜 리뷰 대기",
      status_summary: solScan.externalReviewItems.length > 0
        ? `외부 확인 대기 ${solScan.externalReviewItems.length}건 · 조건부 Go`
        : realJevRecords.length > 0
          ? `실전 JEV 판정 ${realJevRecords.length}건 · 최근 ${realJevRecords[0].result} (${realJevRecords[0].probability})`
          : "JEV · 독립 리뷰 증적 대기 중",
      telemetry_cards: solCards,
      counts: {
        units: solUnits.length,
        needs_review: solScan.externalReviewItems.length,
        in_progress: 0,
        closed: realJevRecords.length,
      },
      units: solUnits,
      task_ids: [],
      external_items: solScan.externalReviewItems,
      directory_tree: solScan.treeNodes,
    },
    {
      id: "training-hut",
      name: "훈련 · 샌드박스 라운지",
      team_tag: "Demo · Fixture 훈련장",
      display_subtitle: "Demo Fallback · WSL2 Fixture (비실전)",
      subtitle: "Demo Fallback · WSL2 Fixture (비실전)",
      icon: "🐱",
      theme_color: "#d29922",
      roof_color: "#9e6a03",
      is_live: false,
      pos: { x: 1144, y: 575 },
      root_path: env.HARNESS_FALLBACK_ROOT || env.HARNESS_FIXTURE_ROOT || null,
      root_file_uri: toSafeFileUri(env.HARNESS_FALLBACK_ROOT || env.HARNESS_FIXTURE_ROOT),
      quest_marker: summarizeHouseQuestMarker(trainingUnits),
      action_badge: `🏕️ Fixture ${trainingTasks.length}건`,
      status_summary: `훈련 태스크 ${trainingTasks.length}건 (Live 필터 시 분리)`,
      telemetry_cards: [],
      counts: {
        units: trainingUnits.length,
        ...countByBucket(trainingTasks),
      },
      units: trainingUnits,
      task_ids: trainingTasks.map((t) => t.task_id),
      directory_tree: trainingTree,
    },
  ];

  // 6. Unified Dialogues
  const taskDialogues = collectTaskDialogues(availableTasks);
  const allDialogues = [
    ...pmScan.dialogues,
    ...solScan.dialogues,
    ...realProjectScan.dialogues,
    ...extraDialogues,
    ...taskDialogues,
  ];
  allDialogues.sort((a, b) => String(b.ts || "").localeCompare(String(a.ts || "")));
  const boundedDialogues = allDialogues.slice(0, MAX_DIALOGUES);

  // 7. Topology Links
  const rawLinks = [
    {
      id: "pm-to-pmo",
      from_house: "pm-hall",
      to_house: "pmo-tower",
      direction: "one_way",
      channel: "inbox/CMD · task-request",
      protocol_files: ["inbox/CMD-*.yml", "task-request.yml"],
      rule_kind: "allowed",
      summary: "PM이 독립 PMO 데몬에게 명령을 전달하는 유일한 공식 append-only 경로",
    },
    {
      id: "pm-to-subagents",
      from_house: "pm-hall",
      to_house: "pm-hall",
      direction: "bidirectional",
      channel: "invoke_subagent / send_message",
      protocol_files: ["brain/*/transcript.jsonl"],
      rule_kind: "allowed",
      summary: "PM 컨텍스트 경량화를 위한 서브에이전트 분석·검증·빌드 위임 채널",
    },
    {
      id: "pmo-to-wsl2",
      from_house: "pmo-tower",
      to_house: "wsl2-house",
      direction: "bidirectional",
      channel: "pmo daemon (WSL2)",
      protocol_files: ["status.yml", "board.yml", "handoff.yml", "result.yml", "events.jsonl"],
      rule_kind: "allowed",
      summary: "PMO 단일 writer가 WSL2 하네스 팀의 status/board를 갱신하고 handoff·result·Gate3를 실측 수집",
    },
    {
      id: "pmo-to-windows",
      from_house: "pmo-tower",
      to_house: "windows-house",
      direction: "bidirectional",
      channel: "pmo daemon (Win)",
      protocol_files: ["status.yml", "board.yml", "handoff.yml", "result.yml", "events.jsonl"],
      rule_kind: "allowed",
      summary: "PMO 단일 writer가 Windows 로컬 공방의 워커 실행과 status/board를 실시간 관제",
    },
    {
      id: "wsl2-to-sol",
      from_house: "wsl2-house",
      to_house: "sol-guild",
      direction: "one_way",
      channel: "QA 증빙 제출",
      protocol_files: ["evidence/gate3-*.json", "task-report.yml", "01_diff_*.diff"],
      rule_kind: "allowed",
      summary: "Linux VM · WSL2 하네스 팀이 회귀 로그·Diff·Gate 3 원본 증빙을 QA · 독립 리뷰 랩에 제출",
    },
    {
      id: "windows-to-sol",
      from_house: "windows-house",
      to_house: "sol-guild",
      direction: "one_way",
      channel: "Win 스모크 증빙",
      protocol_files: ["evidence/gate3-*.json", "smoke-test.mjs"],
      rule_kind: "allowed",
      summary: "Windows 로컬 공방이 pure-local 스모크 결과와 Gate 3 증빙을 QA · 독립 리뷰 랩에 보고",
    },
    {
      id: "sol-to-pm",
      from_house: "sol-guild",
      to_house: "pm-hall",
      direction: "one_way",
      channel: "QA·JEV 판정 보고",
      protocol_files: ["task-report.yml (jev_records)", "pm_governance_design_addendum.md"],
      rule_kind: "allowed",
      summary: "QA · 독립 리뷰 랩이 Go / 조건부 Go / Hold 판정과 합격 기준을 PM 지휘본부에 전달",
    },
    {
      id: "forbidden-pm-direct",
      from_house: "pm-hall",
      to_house: "wsl2-house",
      direction: "one_way",
      channel: "✕ 직접 쓰기·tick 금지",
      protocol_files: ["status.yml (직접 수정 금지)", "board.yml (직접 수정 금지)", "pmo.py tick (직접 실행 금지)"],
      rule_kind: "forbidden",
      summary: "절대 불변 경계: PM은 status.yml/board.yml을 직접 수정하거나 pmo.py tick·워커를 대화창에서 직접 실행할 수 없음",
    },
  ];

  const links = rawLinks.map((lnk) => {
    const matching = boundedDialogues.filter((d) => d.link_id === lnk.id);
    const lastTs = matching[0]?.ts || null;
    const lastMs = lastTs ? Date.parse(lastTs) : 0;
    const activeRecently = Boolean(lastMs && nowMs - lastMs <= 60 * 60 * 1000);
    return {
      ...lnk,
      recent_count: matching.length,
      last_ts: lastTs,
      active_recently: lnk.rule_kind === "allowed" && (activeRecently || matching.length > 0),
    };
  });

  const activeLinksCount = links.filter((l) => l.active_recently).length;
  const hud = {
    active_agents: pmScan.units.filter((u) => u.active).length,
    total_agents: pmScan.units.length,
    real_tasks_count: realProjectScan.tasks.length + wslTasks.length + winTasks.length,
    git_live: hasLiveGit,
    git_clean: gitClean,
    git_total: gitTotal,
    git_dirty: gitDirty,
    git_fp: gitFpShort,
    git_trigger: hasLiveGit ? gitStatus.refresh_trigger || "live" : null,
    jev_count: realJevRecords.length + solScan.externalReviewItems.length,
    pmo_vm_status: pmoScan.pmoHeartbeats.linux_vm.status,
    pmo_win_status: pmoScan.pmoHeartbeats.windows.status,
    active_links: activeLinksCount,
    total_links: links.length,
  };

  const workQueue = {
    live_counts: computeQueueCounts(availableTasks, solScan.externalReviewItems, true),
    all_counts: computeQueueCounts(availableTasks, solScan.externalReviewItems, false),
    external_review_items: solScan.externalReviewItems,
  };

  return {
    generated_at: generatedAt,
    work_queue: workQueue,
    village: {
      generated_at: generatedAt,
      hud,
      houses,
      links,
      dialogues: boundedDialogues,
      pmo_heartbeats: pmoScan.pmoHeartbeats,
    },
  };
}
