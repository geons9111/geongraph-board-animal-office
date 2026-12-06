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
  return originKind === "wsl2_live" || originKind === "windows_local";
}

export function houseIdForOrigin(originKind) {
  if (originKind === "wsl2_live") return "wsl2-house";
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
    env.HARNESS_WSL_CONFIG_DIR,
    wslPidPath && safeStat(wslPidPath)?.isFile() ? path.dirname(wslPidPath) : null,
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
    // Sort dirs first, then most recently modified files first
    const items = [];
    for (const ent of entries) {
      if (TREE_IGNORE_DIRS.has(ent.name)) continue;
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

function extractSpeechFromTranscriptEntries(entries) {
  for (let i = entries.length - 1; i >= 0; i--) {
    const e = entries[i];
    if (e.type === "PLANNER_RESPONSE" && typeof e.content === "string" && e.content.trim()) {
      return {
        ts: String(e.created_at || ""),
        text: truncateText(e.content, 140),
        kind: "planner",
      };
    }
    if (e.type === "PLANNER_RESPONSE" && Array.isArray(e.tool_calls) && e.tool_calls.length > 0) {
      const tc = e.tool_calls[e.tool_calls.length - 1];
      const name = String(tc?.name || "tool");
      if (name === "send_message" && tc?.arguments?.Message) {
        return {
          ts: String(e.created_at || ""),
          text: truncateText(tc.arguments.Message, 140),
          kind: "subagent_report",
        };
      }
      if (name === "invoke_subagent" && tc?.arguments?.Role) {
        return {
          ts: String(e.created_at || ""),
          text: truncateText(`서브에이전트 호출: ${tc.arguments.Role}`, 140),
          kind: "subagent_invoke",
        };
      }
    }
    if (e.type === "USER_INPUT" && typeof e.content === "string" && e.content.trim()) {
      const raw = e.content.replace(/<\/?SYSTEM_MESSAGE>/g, "").trim();
      return {
        ts: String(e.created_at || ""),
        text: truncateText(raw, 140),
        kind: "user_input",
      };
    }
  }
  return null;
}

function inferSubagentRole(transcriptPath, entries) {
  const head = readHeadUtf8(transcriptPath, 4096);
  const firstLine = head.split(/\r?\n/)[0] || "";
  const combined = `${firstLine} ${entries.slice(0, 3).map((e) => String(e.content || "")).join(" ")}`;
  if (/RPG 마을|geongraph-board|상황판/i.test(combined)) return "상황판·RPG 빌더";
  if (/sol|리뷰|증빙|7994b87/i.test(combined)) return "Sol 증빙 정찰병";
  if (/pmo|daemon|데몬|wsl|windows/i.test(combined)) return "PMO 관제 정찰병";
  if (/테스트|pytest|smoke|검증/i.test(combined)) return "회귀 검증 정찰병";
  if (/sender=/i.test(combined)) return "위임 서브에이전트";
  return "정찰 서브에이전트";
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

  if (pmSession) {
    const entries = parseTranscriptEntries(pmSession.trPath);
    const speech = extractSpeechFromTranscriptEntries(entries);
    if (speech) {
      pmSpeech = speech.text;
      if (speech.ts) pmLastTs = speech.ts;
    }
    // Extract up to 5 recent PM planner/user utterances for dialogue feed
    let added = 0;
    for (let i = entries.length - 1; i >= 0 && added < 5; i--) {
      const e = entries[i];
      if (e.type === "PLANNER_RESPONSE" && typeof e.content === "string" && e.content.trim()) {
        dialogues.push({
          id: `brain-pm-${pmSession.id.slice(0, 6)}-${e.step_index ?? i}`,
          ts: String(e.created_at || pmSession.mtimeIso),
          from_house: "pm-hall",
          to_house: "pm-hall",
          link_id: "pm-to-subagents",
          speaker: `촌장 PM (${pmSession.id.slice(0, 6)})`,
          speaker_role: "pm",
          kind: "pm_utterance",
          text: truncateText(e.content, 160),
          file_uri: toSafeFileUri(pmSession.trPath),
          task_id: null,
        });
        added += 1;
      } else if (e.type === "PLANNER_RESPONSE" && Array.isArray(e.tool_calls)) {
        for (const tc of e.tool_calls) {
          if (tc?.name === "invoke_subagent" && tc?.arguments?.Role) {
            dialogues.push({
              id: `brain-inv-${pmSession.id.slice(0, 6)}-${e.step_index ?? i}`,
              ts: String(e.created_at || pmSession.mtimeIso),
              from_house: "pm-hall",
              to_house: "pm-hall",
              link_id: "pm-to-subagents",
              speaker: `촌장 PM → ${String(tc.arguments.Role)}`,
              speaker_role: "pm",
              kind: "subagent_invoke",
              text: truncateText(`정찰 위임: ${tc.arguments.Role} — ${tc.arguments.Prompt || ""}`, 160),
              file_uri: toSafeFileUri(pmSession.trPath),
              task_id: null,
            });
            added += 1;
            break;
          }
        }
      }
    }
  }

  units.push({
    id: `pm-${pmConvId ? pmConvId.slice(0, 8) : "mayor"}`,
    name: "촌장 PM",
    role: "Antigravity PM",
    sprite: "mayor",
    status: pmHealth.level || "unknown",
    active: Boolean(pmSession && nowMs - pmSession.mtimeMs <= ACTIVE_SUBAGENT_WINDOW_MS),
    quest_marker: pmHealth.level === "critical" ? "!" : pmHealth.level === "warn" ? "?" : "·",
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
      name: `정찰병 ${shortId.slice(0, 4)}`,
      role,
      sprite: "scout",
      status: isActive ? "running" : "idle",
      active: isActive,
      quest_marker: isActive ? "⚔" : "·",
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

function scanPmoTower(availableTasks, env, nowMs) {
  const { winDir, wslDir } = resolvePmoConfigDirs(env);
  const units = [];
  const treeNodes = [];

  // WSL2 Guard Captain
  const wslPidInfo = parsePidSource(env.HARNESS_WSL_PID, wslDir, "pmo-wsl.pid");
  let wslPid = wslPidInfo.pid;
  let wslStatus = "unknown";
  let wslSpeech = "WSL2 PMO PID 미탐지 (오프라인 또는 미기동)";
  let wslTs = wslPidInfo.pidStat
    ? wslPidInfo.pidStat.mtime.toISOString().replace(/\.\d{3}Z$/, "Z")
    : null;
  if (wslDir || wslPid) {
    const logPath = wslDir ? path.join(wslDir, "pmo-wsl.log") : null;
    const latestWslTask = availableTasks.find((t) => t.origin_kind === "wsl2_live");
    const latestWslMs = latestWslTask?.updated_at ? Date.parse(latestWslTask.updated_at) : 0;
    const recentlyHeartbeating = Boolean(latestWslMs && nowMs - latestWslMs <= 15 * 60 * 1000);
    const stLog = logPath ? safeStat(logPath) : null;
    let logTail = "";
    if (stLog && stLog.isFile()) {
      logTail = truncateText(readTailUtf8(logPath, 512), 80);
    }
    if (wslPid) {
      wslStatus =
        recentlyHeartbeating ||
        (wslPidInfo.pidStat && nowMs - wslPidInfo.pidStat.mtimeMs <= 60 * 60 * 1000) ||
        (!wslPidInfo.pidStat && Boolean(env.HARNESS_WSL_PID))
          ? "running"
          : "standby";
      wslSpeech = logTail
        ? `PID ${wslPid} 감시 중 · ${logTail}`
        : `WSL2 PMO 데몬 PID ${wslPid} 대기/관제 중`;
    }
    if (wslDir) {
      treeNodes.push(
        makeFolderWrapper(
          "wsl2/.config/ai-harness",
          wslDir,
          scanDirectoryTree(wslDir, { nowMs, maxDepth: 2, maxNodes: 24 }),
          nowMs
        )
      );
    }
  }
  units.push({
    id: "pmo-wsl2",
    name: "WSL2 경비대장",
    role: "PMO Daemon (WSL2)",
    sprite: "guard_wsl",
    status: wslStatus,
    active: wslStatus === "running",
    quest_marker: wslStatus === "running" ? "⚔" : wslPid ? "·" : "!",
    speech: wslSpeech,
    meta: wslPid ? `PID ${wslPid} · status/board 단일 writer` : "PID 미확인",
    ts: wslTs,
    task_id: null,
    task_root: null,
  });

  // Windows Guard Captain
  const winPidInfo = parsePidSource(env.HARNESS_WINDOWS_PID, winDir, "pmo-windows.pid");
  let winPid = winPidInfo.pid;
  let winStatus = "unknown";
  let winSpeech = "Windows PMO PID 미탐지 (오프라인 또는 미기동)";
  let winTs = winPidInfo.pidStat
    ? winPidInfo.pidStat.mtime.toISOString().replace(/\.\d{3}Z$/, "Z")
    : null;
  if (winPid) {
    const alive = isWindowsPidAlive(winPid);
    winStatus = alive ? "running" : "stopped";
    winSpeech = alive
      ? `Windows PMO 데몬 PID ${winPid} 실시간 가동 중 (inbox 폴링)`
      : `Windows PMO PID ${winPid} 기록됨 (현재 프로세스 비활성)`;
  }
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
    name: "Windows 경비대장",
    role: "PMO Daemon (Win)",
    sprite: "guard_win",
    status: winStatus,
    active: winStatus === "running",
    quest_marker: winStatus === "running" ? "⚔" : winPid ? "·" : "!",
    speech: winSpeech,
    meta: winPid ? `PID ${winPid} · ${winStatus}` : "PID 미확인",
    ts: winTs,
    task_id: null,
    task_root: null,
  });

  // Count pending inbox commands across live tasks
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

  return {
    winDir,
    wslDir,
    units,
    treeNodes,
    pendingInboxCount,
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
      title: "격리 Azure VM 실기 시험 (7994b87 조건부 Go · Stage 1~3 대기)",
      bucket: "needs_review",
      badges: ["7994b87 조건부 Go", "Stage 1~3 대기", `증빙 ${evidenceFileCount}개`],
      file_path: targetFile,
      file_uri: toSafeFileUri(targetFile),
      updated_at: stEv ? stEv.mtime.toISOString().replace(/\.\d{3}Z$/, "Z") : null,
      summary: "sol_evidence_7994b87 패키징 완료 · 격리 Azure VM 실기 시험(Stage 1~3) 대기 중",
    });

    if (summaryFilePath) {
      const stSum = safeStat(summaryFilePath);
      dialogues.push({
        id: "sol-verdict-7994b87",
        ts: stSum ? stSum.mtime.toISOString().replace(/\.\d{3}Z$/, "Z") : new Date(nowMs).toISOString().replace(/\.\d{3}Z$/, "Z"),
        from_house: "sol-guild",
        to_house: "pm-hall",
        link_id: "sol-to-pm",
        speaker: "심판관 Sol",
        speaker_role: "reviewer",
        kind: "sol_verdict",
        text: `7994b87 증빙(${evidenceFileCount}개 파일) 기준 조건부 Go — 격리 Azure VM Stage 1~3 실기 시험 대기`,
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
        speaker: "증빙 서기관",
        speaker_role: "scribe",
        kind: "sol_evidence",
        text: `05_sol_minimum_bundle_index.md 등 7994b87 증빙 ${evidenceFileCount}개 파일 패키징 완료`,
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
      speaker: "증빙 서기관",
      speaker_role: "scribe",
      kind: "design_addendum",
      text: "HRN-REQ-040 설계 추가안(pm_governance_design_addendum.md) 대기 중 — VM 시험 후 반영 예정",
      file_uri: toSafeFileUri(effectiveAddendumPath),
      task_id: null,
    });
  }

  units.push({
    id: "sol-judge",
    name: "심판관 Sol",
    role: "외부 아키텍처 리뷰어",
    sprite: "judge",
    status: evidenceDir ? "verifying" : "idle",
    active: false,
    quest_marker: evidenceDir ? "?" : "·",
    speech: evidenceDir
      ? "7994b87 조건부 Go · 격리 Azure VM 실기 시험(Stage 1~3) 합격 기준 대기 중"
      : "sol/ 증빙 번들 경로 미탐지",
    meta: evidenceDir ? `7994b87 기준 · ${externalReviewItems.length}건 확인 대기` : "대기",
    ts: externalReviewItems[0]?.updated_at || null,
    task_id: null,
    task_root: null,
  });

  units.push({
    id: "sol-scribe",
    name: "증빙 서기관",
    role: "Evidence Bundler",
    sprite: "scribe",
    status: evidenceFileCount > 0 ? "completed" : "idle",
    active: false,
    quest_marker: effectiveAddendumPath ? "?" : "✔",
    speech: evidenceFileCount > 0
      ? `sol_evidence_7994b87 (${evidenceFileCount}개 파일)${effectiveAddendumPath ? " + HRN-REQ-040 추가안 보관 중" : ""}`
      : "증빙 패키지 없음",
    meta: indexFilePath ? "05_sol_minimum_bundle_index.md" : "인덱스 미탐지",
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
      sprite: defaultSprite,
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

  const rawRoots = [
    env.HARNESS_TASK_ROOT,
    env.HARNESS_WINDOWS_ROOT,
    env.HARNESS_PRODUCT_ROOT,
    env.HARNESS_FALLBACK_ROOT,
    env.HARNESS_FIXTURE_ROOT,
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
      error: "접근 차단: 허용된 마을 하우스 디렉토리 외부 경로는 읽을 수 없습니다.",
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

export function buildVillageSnapshot({ availableTasks = [], topMandatory = null, now = new Date(), env = process.env } = {}) {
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
  const wslTasks = availableTasks.filter((t) => t.origin_kind === "wsl2_live");
  const winTasks = availableTasks.filter((t) => t.origin_kind === "windows_local");
  const trainingTasks = availableTasks.filter((t) => !t.is_live);

  // 5. Build Directory Trees for WSL2 / Windows / Training houses
  const wslRoot = env.HARNESS_TASK_ROOT ? path.resolve(env.HARNESS_TASK_ROOT) : null;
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
  const winUnits = buildTaskUnits(winTasks, "smith_win");
  const trainingUnits = buildTaskUnits(trainingTasks, "dummy");

  const countByBucket = (list) => ({
    needs_review: list.filter((t) => t.work_bucket === "needs_review").length,
    in_progress: list.filter((t) => t.work_bucket === "in_progress").length,
    closed: list.filter((t) => t.work_bucket === "closed").length,
  });

  const houses = [
    {
      id: "pm-hall",
      name: "PM 본부 성채",
      subtitle: "Antigravity PM · 서브에이전트 정찰대",
      icon: "🏰",
      theme_color: "#f5b841",
      roof_color: "#c98b1e",
      is_live: true,
      pos: { x: 450, y: 92 },
      root_path: pmScan.pmSessionDir,
      root_file_uri: toSafeFileUri(pmScan.pmSessionDir),
      quest_marker: summarizeHouseQuestMarker(pmScan.units),
      status_summary: `PM 헬스 ${topMandatory?.pm_health?.level || "unknown"} · 정찰병 ${Math.max(0, pmScan.units.length - 1)}명`,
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
      subtitle: "Dual-OS 단일 Writer (WSL2 · Windows)",
      icon: "🗼",
      theme_color: "#58a6ff",
      roof_color: "#1f6feb",
      is_live: true,
      pos: { x: 450, y: 274 },
      root_path: pmoScan.winDir || pmoScan.wslDir || null,
      root_file_uri: toSafeFileUri(pmoScan.winDir || pmoScan.wslDir),
      quest_marker: summarizeHouseQuestMarker(pmoScan.units),
      status_summary: `가동 경비대 ${pmoScan.units.filter((u) => u.active).length}/2 · 대기 inbox ${pmoScan.pendingInboxCount}건`,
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
      name: "WSL2 하네스 팀",
      subtitle: "Ubuntu-24.04 Live 워커 & Gate 3",
      icon: "🏠",
      theme_color: "#3fb950",
      roof_color: "#238636",
      is_live: true,
      pos: { x: 162, y: 274 },
      root_path: wslRoot,
      root_file_uri: toSafeFileUri(wslRoot),
      quest_marker: summarizeHouseQuestMarker(wslUnits),
      status_summary: `태스크 ${wslTasks.length}건 · 확인필요 ${countByBucket(wslTasks).needs_review} · 종료 ${countByBucket(wslTasks).closed}`,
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
      subtitle: "Pure-Local Windows 실행 & 스모크",
      icon: "⚒️",
      theme_color: "#39c5cf",
      roof_color: "#1b7c83",
      is_live: true,
      pos: { x: 738, y: 274 },
      root_path: winRoot,
      root_file_uri: toSafeFileUri(winRoot),
      quest_marker: summarizeHouseQuestMarker(winUnits),
      status_summary: `태스크 ${winTasks.length}건 · 확인필요 ${countByBucket(winTasks).needs_review} · 종료 ${countByBucket(winTasks).closed}`,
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
      name: "Sol · 리뷰 길드",
      subtitle: "외부 판정 · 증빙 번들 · 설계 추가안",
      icon: "📜",
      theme_color: "#bc8cff",
      roof_color: "#6e40c9",
      is_live: true,
      pos: { x: 450, y: 458 },
      root_path: solScan.solRoot,
      root_file_uri: toSafeFileUri(solScan.solRoot),
      quest_marker: summarizeHouseQuestMarker(solScan.units, solScan.externalReviewItems),
      status_summary: `외부 확인 대기 ${solScan.externalReviewItems.length}건 · 7994b87 조건부 Go`,
      counts: {
        units: solScan.units.length,
        needs_review: solScan.externalReviewItems.length,
        in_progress: 0,
        closed: 0,
      },
      units: solScan.units,
      task_ids: [],
      external_items: solScan.externalReviewItems,
      directory_tree: solScan.treeNodes,
    },
    {
      id: "training-hut",
      name: "훈련장 오두막",
      subtitle: "Demo Fallback · WSL2 Fixture (비실전)",
      icon: "🏕️",
      theme_color: "#d29922",
      roof_color: "#9e6a03",
      is_live: false,
      pos: { x: 752, y: 462 },
      root_path: env.HARNESS_FALLBACK_ROOT || env.HARNESS_FIXTURE_ROOT || null,
      root_file_uri: toSafeFileUri(env.HARNESS_FALLBACK_ROOT || env.HARNESS_FIXTURE_ROOT),
      quest_marker: summarizeHouseQuestMarker(trainingUnits),
      status_summary: `훈련 태스크 ${trainingTasks.length}건 (Live 필터 시 분리)`,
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
  const allDialogues = [...pmScan.dialogues, ...solScan.dialogues, ...taskDialogues];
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
      summary: "PM 컨텍스트 경량화를 위한 서브에이전트 정찰·검증·빌드 위임 채널",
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
      channel: "sol 증빙 번들",
      protocol_files: ["sol/sol_evidence_7994b87/", "evidence/gate3-*.json", "01_diff_*.diff"],
      rule_kind: "allowed",
      summary: "WSL2 하네스 팀이 회귀 로그·Diff·Gate 3 원본 증빙을 Sol 리뷰 길드에 제출",
    },
    {
      id: "windows-to-sol",
      from_house: "windows-house",
      to_house: "sol-guild",
      direction: "one_way",
      channel: "Win 스모크 증빙",
      protocol_files: ["evidence/gate3-*.json", "sol/win-smoke/"],
      rule_kind: "allowed",
      summary: "Windows 로컬 공방이 pure-local 스모크 결과와 Gate 3 증빙을 Sol 길드에 보고",
    },
    {
      id: "sol-to-pm",
      from_house: "sol-guild",
      to_house: "pm-hall",
      direction: "one_way",
      channel: "Sol 재판정 피드백",
      protocol_files: ["04_sol_upload_summary_7994b87.md", "05_sol_minimum_bundle_index.md", "pm_governance_design_addendum.md"],
      rule_kind: "allowed",
      summary: "Sol 리뷰 길드가 Go / 조건부 Go / Hold 판정과 합격 기준을 PM 본부에 전달",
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
      houses,
      links,
      dialogues: boundedDialogues,
    },
  };
}
