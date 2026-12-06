#!/usr/bin/env node
/**
 * geonGraph AI Harness Loop — Stage 2 Antigravity MCP App Server
 *
 * Serves:
 *   - Resource ui://geongraph-board/app.html (text/html;profile=mcp-app)
 *   - Tool open_board (aux_pane + global entrypoints, read-only snapshot)
 *   - Tool read_top_mandatory (lightweight read-only PM governance & health header, no UI iframe)
 *   - App-only tool app_refresh_board (visibility: ["app"])
 *   - App-only tool app_submit_pm_command (visibility: ["app"], append-only inbox/*.yml writer; NEVER mutates status.yml or board.yml)
 */
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import yaml from "js-yaml";
import { z } from "zod";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ListResourcesRequestSchema,
  ListToolsRequestSchema,
  ReadResourceRequestSchema,
} from "@modelcontextprotocol/sdk/types.js";
import {
  buildTopMandatory,
  formatTopMandatoryHeader,
} from "./top-mandatory.mjs";
import {
  buildVillageSnapshot,
  computeAllowedVillageRoots,
  enrichAvailableTask,
  readVillageFileSafe,
} from "./village.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, "..");

const APP_RESOURCE_URI = "ui://geongraph-board/app.html";
const APP_MIME_TYPE = "text/html;profile=mcp-app";
const DEFAULT_APP_HTML_PATH = path.join(PLUGIN_ROOT, "dist", "app.html");

const ANOMALY_KEYS = [
  "plan_delayed",
  "report_missing",
  "process_exited",
  "no_progress",
  "unobservable",
];

const MAX_EVENTS_RETURNED = 150;
const SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;

function normalizeValue(val) {
  if (val instanceof Date) {
    return val.toISOString();
  }
  if (Array.isArray(val)) {
    return val.map(normalizeValue);
  }
  if (val && typeof val === "object") {
    const out = {};
    for (const [k, v] of Object.entries(val)) {
      out[k] = normalizeValue(v);
    }
    return out;
  }
  return val;
}

function loadYamlOptional(filePath) {
  try {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return null;
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const parsed = yaml.load(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return normalizeValue(parsed);
    }
    return null;
  } catch {
    return null;
  }
}

function loadEventsOptional(filePath) {
  try {
    if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
      return [];
    }
    const raw = fs.readFileSync(filePath, "utf8");
    const out = [];
    for (const line of raw.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      try {
        const obj = JSON.parse(trimmed);
        if (obj && typeof obj === "object" && !Array.isArray(obj)) {
          const normTs = String(obj.ts || obj.timestamp || "");
          out.push({
            ...obj,
            ts: normTs,
            timestamp: normTs,
          });
        }
      } catch {
        // Ignore malformed JSONL lines
      }
    }
    return out;
  } catch {
    return [];
  }
}

function normalizeRootKey(p) {
  const resolved = path.resolve(p);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function toSafeFileUri(absPath) {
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

function toWslShellPath(p) {
  const m = String(p).match(/^\\\\wsl(?:\.localhost|\$)\\[^\\]+(\\.*)$/i);
  if (m) {
    return m[1].replace(/\\/g, "/");
  }
  return p;
}

export function classifyTaskRoot(rootPath, sourceHint) {
  if (!rootPath) {
    return { origin_kind: "unknown", origin_label: "미지정", wsl_distro: null };
  }
  const key = normalizeRootKey(rootPath);
  const windowsKey = process.env.HARNESS_WINDOWS_ROOT ? normalizeRootKey(process.env.HARNESS_WINDOWS_ROOT) : "";
  const fixtureKey = process.env.HARNESS_FIXTURE_ROOT ? normalizeRootKey(process.env.HARNESS_FIXTURE_ROOT) : "";
  const fallbackKey = process.env.HARNESS_FALLBACK_ROOT ? normalizeRootKey(process.env.HARNESS_FALLBACK_ROOT) : "";
  const wslMatch = String(rootPath).match(/^\\\\wsl(?:\.localhost|\$)\\([^\\]+)\\/i);
  const distro = wslMatch ? wslMatch[1] : null;
  const isFixturePath =
    sourceHint === "fixture" ||
    (fixtureKey && key === fixtureKey) ||
    /[\\/]tests[\\/]fixtures[\\/]/i.test(rootPath);
  const isDemoPath =
    sourceHint === "fallback" ||
    (fallbackKey && key === fallbackKey) ||
    /[\\/]demo_task(?:[\\/]|$)/i.test(rootPath);
  const isWindowsLocal =
    sourceHint === "windows" ||
    (windowsKey && key === windowsKey) ||
    /^[a-z]:[\\/]/i.test(String(rootPath));

  if (distro) {
    if (isFixturePath) {
      return {
        origin_kind: "wsl2_fixture",
        origin_label: `WSL2 Fixture (${distro})`,
        wsl_distro: distro,
      };
    }
    return {
      origin_kind: "wsl2_live",
      origin_label: `WSL2 Live (${distro})`,
      wsl_distro: distro,
    };
  }
  if (isDemoPath) {
    return {
      origin_kind: "demo_fallback",
      origin_label: "Demo Fallback",
      wsl_distro: null,
    };
  }
  if (isFixturePath) {
    return {
      origin_kind: "local_fixture",
      origin_label: "Local Fixture",
      wsl_distro: null,
    };
  }
  if (isWindowsLocal) {
    return {
      origin_kind: "windows_local",
      origin_label: "Windows Local",
      wsl_distro: null,
    };
  }
  return {
    origin_kind: "local",
    origin_label: "Local Workspace",
    wsl_distro: null,
  };
}

export function getCandidateRoots(explicitRoot) {
  const candidates = [
    { root: process.env.HARNESS_TASK_ROOT, source: "workspace" },
    { root: process.env.HARNESS_WINDOWS_ROOT, source: "windows" },
    { root: process.env.HARNESS_PRODUCT_ROOT, source: "product" },
    { root: process.env.HARNESS_FALLBACK_ROOT, source: "fallback" },
    { root: process.env.HARNESS_FIXTURE_ROOT, source: "fixture" },
    { root: explicitRoot, source: "explicit" },
  ];
  const seen = new Set();
  const out = [];
  for (const c of candidates) {
    if (!c.root || typeof c.root !== "string" || !c.root.trim()) continue;
    const resolved = path.resolve(c.root.trim());
    const key = normalizeRootKey(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ root: resolved, source: c.source });
  }
  return out;
}

function discoverTasks(explicitRoot) {
  const roots = getCandidateRoots(explicitRoot);
  const discovered = [];
  for (const { root, source } of roots) {
    const tasksDir = path.join(root, ".agents", ".tasks");
    if (!fs.existsSync(tasksDir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(tasksDir, { withFileTypes: true });
    } catch {
      continue;
    }
    const origin = classifyTaskRoot(root, source);
    const rootTasks = [];
    for (const ent of entries) {
      if (!ent.isDirectory()) continue;
      if (!SAFE_ID_RE.test(ent.name)) continue;
      const stPath = path.join(tasksDir, ent.name, "status.yml");
      if (!fs.existsSync(stPath)) continue;
      const st = loadYamlOptional(stPath) || {};
      rootTasks.push(
        enrichAvailableTask({
          task_root: root,
          task_id: ent.name,
          task_status: String(st.task_status || "unknown"),
          updated_at: String(st.updated_at || ""),
          source,
          origin_kind: origin.origin_kind,
          origin_label: origin.origin_label,
        })
      );
    }
    rootTasks.sort((a, b) => {
      if (a.updated_at !== b.updated_at) {
        return b.updated_at.localeCompare(a.updated_at);
      }
      return b.task_id.localeCompare(a.task_id);
    });
    discovered.push(...rootTasks);
  }
  return discovered;
}

export function resolveTargetTask(args) {
  const explicitRoot = typeof args?.task_root === "string" && args.task_root.trim() ? args.task_root.trim() : undefined;
  const explicitTaskId = typeof args?.task_id === "string" && args.task_id.trim() ? args.task_id.trim() : undefined;

  if (explicitTaskId && !SAFE_ID_RE.test(explicitTaskId)) {
    throw new Error(`Invalid task_id: ${explicitTaskId}`);
  }

  const available = discoverTasks(explicitRoot);

  if (explicitRoot && explicitTaskId) {
    const resolvedRoot = path.resolve(explicitRoot);
    const taskDir = path.join(resolvedRoot, ".agents", ".tasks", explicitTaskId);
    if (fs.existsSync(path.join(taskDir, "status.yml"))) {
      return { taskRoot: resolvedRoot, taskId: explicitTaskId, available };
    }
  }

  if (explicitTaskId) {
    const match = available.find((t) => t.task_id === explicitTaskId);
    if (match) {
      return { taskRoot: match.task_root, taskId: match.task_id, available };
    }
  }

  if (explicitRoot) {
    const key = normalizeRootKey(explicitRoot);
    const match = available.find((t) => normalizeRootKey(t.task_root) === key);
    if (match) {
      return { taskRoot: match.task_root, taskId: match.task_id, available };
    }
  }

  if (available.length > 0) {
    return { taskRoot: available[0].task_root, taskId: available[0].task_id, available };
  }

  return { taskRoot: null, taskId: null, available };
}

function computeDivergences(declaredItems, observedItems) {
  const obsByStep = new Map();
  for (const it of observedItems) {
    if (it && typeof it === "object" && it.step_id) {
      obsByStep.set(String(it.step_id), it);
    }
  }
  const divergences = [];
  for (const dit of declaredItems) {
    if (!dit || typeof dit !== "object") continue;
    const sid = String(dit.step_id || "");
    if (!sid) continue;
    const dstat = String(dit.declared_status || "");
    const oit = obsByStep.get(sid);
    const ostat = oit ? String(oit.observed_status || "") : "";

    if (
      dstat === "submitted" &&
      ["failed", "boundary_rejected", "timed_out", "aborted", "unobservable"].includes(ostat)
    ) {
      divergences.push({
        step_id: sid,
        declared: dstat,
        observed: ostat,
        severity: "error",
        reason: "Leader가 제출 완료(submitted)로 신고했으나 PMO 실측은 실패/차단 상태",
      });
    } else if (dstat === "submitted" && !ostat) {
      divergences.push({
        step_id: sid,
        declared: dstat,
        observed: "missing",
        severity: "warn",
        reason: "Leader가 제출 완료(submitted)로 신고했으나 PMO 실측 기록이 없음",
      });
    } else if (dstat === "in_progress" && ostat === "passed") {
      divergences.push({
        step_id: sid,
        declared: dstat,
        observed: ostat,
        severity: "warn",
        reason: "PMO 실측은 통과(passed)이나 Leader 신고 상태 미갱신",
      });
    } else if (dstat === "blocked" && ["running", "passed"].includes(ostat)) {
      divergences.push({
        step_id: sid,
        declared: dstat,
        observed: ostat,
        severity: "warn",
        reason: "Leader는 blocked로 신고했으나 PMO 실측은 진행/통과 상태",
      });
    }
  }
  return divergences;
}

export function collectTaskSnapshot(taskRoot, taskId, availableTasks, options = {}) {
  const now = new Date();
  const generatedAt = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const conversationId = typeof options?.conversationId === "string" ? options.conversationId : undefined;
  if (!taskRoot || !taskId) {
    const topMandatory = buildTopMandatory({ boards: [], conversationId, now });
    const villageBundle = buildVillageSnapshot({ availableTasks, topMandatory, now });
    return {
      generated_at: generatedAt,
      top_mandatory: topMandatory,
      task_root: null,
      task_id: null,
      available_tasks: availableTasks,
      work_queue: villageBundle.work_queue,
      village: villageBundle.village,
      task_request: {},
      status: {},
      boards: [],
      anomaly_counts: Object.fromEntries(ANOMALY_KEYS.map((k) => [k, 0])),
      events: [],
      events_total: 0,
      file_uris: { status_yml: null, task_request_yml: null, events_jsonl: null, boards: {} },
      error: "탐색 가능한 .agents/.tasks/<task_id>/status.yml 태스크를 찾지 못했습니다.",
    };
  }

  const taskDir = path.join(taskRoot, ".agents", ".tasks", taskId);
  const statusPath = path.join(taskDir, "status.yml");
  const reqPath = path.join(taskDir, "task-request.yml");
  const eventsPath = path.join(taskDir, "events.jsonl");

  const statusDoc = loadYamlOptional(statusPath);
  if (!statusDoc) {
    throw new Error(`status.yml missing or invalid: ${statusPath}`);
  }
  const reqDoc = loadYamlOptional(reqPath) || {};
  const allEvents = loadEventsOptional(eventsPath);

  const reqAsgById = new Map();
  for (const a of Array.isArray(reqDoc.assignments) ? reqDoc.assignments : []) {
    if (a && typeof a === "object" && a.assignment_id) {
      reqAsgById.set(String(a.assignment_id), a);
    }
  }

  const stAsgById = new Map();
  for (const a of Array.isArray(statusDoc.assignments) ? statusDoc.assignments : []) {
    if (a && typeof a === "object" && a.assignment_id) {
      stAsgById.set(String(a.assignment_id), a);
    }
  }

  const asgIds = [];
  for (const aid of [...stAsgById.keys(), ...reqAsgById.keys()]) {
    if (!asgIds.includes(aid)) asgIds.push(aid);
  }
  const asgDirRoot = path.join(taskDir, "assignments");
  if (fs.existsSync(asgDirRoot)) {
    try {
      for (const ent of fs.readdirSync(asgDirRoot, { withFileTypes: true })) {
        if (ent.isDirectory() && !asgIds.includes(ent.name)) {
          asgIds.push(ent.name);
        }
      }
    } catch {
      // ignore
    }
  }

  const boardFileUris = {};
  const boards = [];

  for (const aid of asgIds) {
    const boardPath = path.join(taskDir, "assignments", aid, "board.yml");
    const boardExists = fs.existsSync(boardPath) && fs.statSync(boardPath).isFile();
    const bdoc = boardExists ? loadYamlOptional(boardPath) || {} : {};
    const boardUri = boardExists ? toSafeFileUri(boardPath) : null;
    if (boardUri) {
      boardFileUris[aid] = boardUri;
    }

    const stAsg = stAsgById.get(aid) || {};
    const reqAsg = reqAsgById.get(aid) || {};

    const declaredPlan =
      bdoc.declared_plan && typeof bdoc.declared_plan === "object"
        ? bdoc.declared_plan
        : { plan_version: stAsg.plan_version || 1, updated_at: null, items: [] };
    const observedActuals =
      bdoc.observed_actuals && typeof bdoc.observed_actuals === "object"
        ? bdoc.observed_actuals
        : { updated_by: "pmo", updated_at: null, items: [] };

    const declaredItems = Array.isArray(declaredPlan.items) ? declaredPlan.items : [];
    const observedItems = Array.isArray(observedActuals.items) ? observedActuals.items : [];
    const issues = Array.isArray(bdoc.issues) ? bdoc.issues : [];
    const divergences = computeDivergences(declaredItems, observedItems);

    boards.push({
      assignment_id: aid,
      leader_skill: String(bdoc.leader_skill || reqAsg.skill_name || "unassigned"),
      objective: String(reqAsg.objective || ""),
      write_scope: Array.isArray(reqAsg.write_scope) ? reqAsg.write_scope : [],
      status: String(stAsg.status || "unknown"),
      plan_version: Number(stAsg.plan_version ?? declaredPlan.plan_version ?? 1),
      runs_used: Number(stAsg.runs_used ?? 0),
      max_runs: Number(stAsg.max_runs ?? reqAsg.budget?.max_runs ?? 4),
      active_run_id: stAsg.active_run_id ?? null,
      latest_run_id: stAsg.latest_run_id ?? null,
      no_progress_streak: Number(stAsg.no_progress_streak ?? 0),
      board_present: boardExists,
      board_file_uri: boardUri,
      absolute_rules_ref:
        bdoc.absolute_rules_ref && typeof bdoc.absolute_rules_ref === "object"
          ? bdoc.absolute_rules_ref
          : {},
      declared_plan: {
        ...declaredPlan,
        items: declaredItems,
      },
      observed_actuals: {
        ...observedActuals,
        items: observedItems,
      },
      issues,
      divergences,
    });
  }

  const anomalyCounts = Object.fromEntries(ANOMALY_KEYS.map((k) => [k, 0]));
  for (const ev of allEvents) {
    const et = String(ev.event_type || "");
    if (et in anomalyCounts) {
      anomalyCounts[et] += 1;
    }
  }

  const boundedEvents =
    allEvents.length > MAX_EVENTS_RETURNED
      ? allEvents.slice(allEvents.length - MAX_EVENTS_RETURNED)
      : allEvents;

  const fileUris = {
    status_yml: toSafeFileUri(statusPath),
    task_request_yml: fs.existsSync(reqPath) ? toSafeFileUri(reqPath) : null,
    events_jsonl: fs.existsSync(eventsPath) ? toSafeFileUri(eventsPath) : null,
    boards: boardFileUris,
  };

  const matchedEntry = availableTasks.find(
    (t) => normalizeRootKey(t.task_root) === normalizeRootKey(taskRoot) && t.task_id === taskId
  );
  const origin = classifyTaskRoot(taskRoot, matchedEntry?.source);
  const topMandatory = buildTopMandatory({ boards, conversationId, now });
  const villageBundle = buildVillageSnapshot({ availableTasks, topMandatory, now });

  return {
    generated_at: generatedAt,
    top_mandatory: topMandatory,
    task_root: taskRoot,
    task_id: taskId,
    origin_kind: origin.origin_kind,
    origin_label: origin.origin_label,
    wsl_distro: origin.wsl_distro,
    available_tasks: availableTasks,
    work_queue: villageBundle.work_queue,
    village: villageBundle.village,
    task_request: reqDoc,
    status: statusDoc,
    boards,
    anomaly_counts: anomalyCounts,
    events: boundedEvents,
    events_total: allEvents.length,
    file_uris: fileUris,
  };
}

function summarizeSnapshot(snap) {
  const header = formatTopMandatoryHeader(snap.top_mandatory);
  if (!snap.task_id) {
    return `${header}\n${snap.error || "No geonGraph tasks discovered."}`;
  }
  const st = snap.status || {};
  const gate3 = st.gate3_latest?.overall_status || "not_run";
  const divCount = snap.boards.reduce((acc, b) => acc + (b.divergences?.length || 0), 0);
  const anomalyTotal = Object.values(snap.anomaly_counts || {}).reduce((a, b) => a + Number(b || 0), 0);
  const summaryLine = [
    `geonGraph Board [${snap.task_id}] (${snap.origin_label || "unknown"}) status=${st.task_status || "unknown"} req=v${st.request_version ?? 1} gate3=${gate3}`,
    `assignments=${snap.boards.length}, divergences=${divCount}, anomalies=${anomalyTotal}, events=${snap.events_total}`,
    `root=${snap.task_root}`,
  ].join(" | ");
  return `${header}\n${summaryLine}`;
}

export function collectTopMandatoryFast(args = {}) {
  const conversationId =
    typeof args?.conversation_id === "string" && args.conversation_id.trim()
      ? args.conversation_id.trim()
      : undefined;
  const boards = [];
  try {
    const explicitRoot =
      typeof args?.task_root === "string" && args.task_root.trim() ? args.task_root.trim() : undefined;
    const explicitTaskId =
      typeof args?.task_id === "string" && args.task_id.trim() ? args.task_id.trim() : undefined;

    let targetTaskDir = null;
    if (explicitRoot && explicitTaskId && SAFE_ID_RE.test(explicitTaskId)) {
      const cand = path.join(path.resolve(explicitRoot), ".agents", ".tasks", explicitTaskId);
      if (fs.existsSync(cand)) targetTaskDir = cand;
    }
    if (!targetTaskDir) {
      const roots = getCandidateRoots(explicitRoot);
      for (const { root } of roots) {
        const tasksDir = path.join(root, ".agents", ".tasks");
        if (!fs.existsSync(tasksDir)) continue;
        let entries = [];
        try {
          entries = fs.readdirSync(tasksDir, { withFileTypes: true });
        } catch {
          continue;
        }
        const taskNames = entries
          .filter((e) => e.isDirectory() && SAFE_ID_RE.test(e.name))
          .map((e) => e.name)
          .sort((a, b) => b.localeCompare(a));
        if (explicitTaskId && taskNames.includes(explicitTaskId)) {
          targetTaskDir = path.join(tasksDir, explicitTaskId);
          break;
        }
        if (taskNames.length > 0) {
          targetTaskDir = path.join(tasksDir, taskNames[0]);
          break;
        }
      }
    }
    if (targetTaskDir) {
      const asgRoot = path.join(targetTaskDir, "assignments");
      if (fs.existsSync(asgRoot)) {
        for (const ent of fs.readdirSync(asgRoot, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const bdoc = loadYamlOptional(path.join(asgRoot, ent.name, "board.yml"));
          if (bdoc) {
            boards.push({ absolute_rules_ref: bdoc.absolute_rules_ref || {} });
          }
        }
      }
    }
  } catch {
    // Graceful fallback: always return top_mandatory even if task files are inaccessible
  }
  return buildTopMandatory({ boards, conversationId });
}

const SubmitPmCommandSchema = z.object({
  task_root: z.string().optional(),
  task_id: z.string().regex(SAFE_ID_RE, "Invalid task_id").optional(),
  action: z.enum(["handover", "approve_rerun", "abort_task"]),
  target_assignment_id: z.string().regex(SAFE_ID_RE, "Invalid assignment_id").optional(),
  target_step_id: z.string().regex(SAFE_ID_RE, "Invalid step_id").optional(),
  sender_client: z.enum(["antigravity", "github_copilot"]).optional(),
  sender_id: z.string().trim().min(1).max(120).optional(),
  reason: z.string().max(400).optional(),
  dry_run: z.boolean().optional().default(true),
});

export function handleSubmitPmCommand(rawArgs) {
  const parsed = SubmitPmCommandSchema.safeParse(rawArgs || {});
  if (!parsed.success) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `Validation failed: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
        },
      ],
    };
  }

  const input = parsed.data;
  if (input.action === "approve_rerun" && (!input.target_assignment_id || !input.target_step_id)) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: "approve_rerun requires both target_assignment_id and target_step_id.",
        },
      ],
    };
  }

  const resolved = resolveTargetTask({
    task_root: input.task_root,
    task_id: input.task_id,
  });
  if (!resolved.taskRoot || !resolved.taskId) {
    return {
      isError: true,
      content: [{ type: "text", text: "Target task could not be resolved." }],
    };
  }

  const taskDir = path.join(resolved.taskRoot, ".agents", ".tasks", resolved.taskId);
  const statusPath = path.join(taskDir, "status.yml");
  const statusDoc = loadYamlOptional(statusPath);
  if (!statusDoc) {
    return {
      isError: true,
      content: [{ type: "text", text: `status.yml not found: ${statusPath}` }],
    };
  }

  const now = new Date();
  const createdAt = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const tsCompact = createdAt.replace(/[-:]/g, "");
  const randId = crypto.randomBytes(2).toString("hex");
  const actionSlug = input.action.replace(/_/g, "-");
  const commandId = `CMD-${tsCompact}-${actionSlug}-${randId}`;

  const lease = statusDoc.pm_lease || {};
  const senderClient = input.sender_client || lease.holder_client || "antigravity";
  const senderId = input.sender_id || lease.holder_session_id || "session-antigravity";
  const leaseId = lease.lease_id || `LEASE-${tsCompact}-pm`;
  const leaseEpoch = Number(lease.lease_epoch ?? 1);
  const reqVersion = Number(statusDoc.request_version ?? 1);
  const expectedHash = statusDoc.current_result_set?.result_set_hash ?? null;

  const cmdDoc = {
    schema_version: "1.0",
    command_id: commandId,
    task_id: resolved.taskId,
    created_at: createdAt,
    sender_role: "pm",
    sender_id: senderId,
    sender_client: senderClient,
    lease_id: leaseId,
    lease_epoch: leaseEpoch,
    action: input.action,
    request_version: reqVersion,
    target_assignment_id: input.action === "approve_rerun" ? input.target_assignment_id || null : null,
    target_step_id: input.action === "approve_rerun" ? input.target_step_id || null : null,
    expected_result_set_hash: expectedHash,
    payload_ref: null,
  };

  const headerLines = [
    "# inbox/<command_id>.yml — Append-only PM command created via geongraph-board MCP App",
    "# Single consumer: PMO. Direct mutation of status.yml / board.yml is strictly prohibited.",
  ];
  if (input.reason && input.reason.trim()) {
    headerLines.push(`# operator_note: ${input.reason.trim().replace(/\r?\n/g, " ")}`);
  }
  const yamlBody = yaml.dump(cmdDoc, {
    noRefs: true,
    lineWidth: 120,
    quotingType: '"',
    forceQuotes: false,
  });
  const yamlText = `${headerLines.join("\n")}\n${yamlBody}`;

  const inboxDir = path.join(taskDir, "inbox");
  const targetPath = path.join(inboxDir, `${commandId}.yml`);
  const relInboxPath = `inbox/${commandId}.yml`;
  const shellRoot = toWslShellPath(resolved.taskRoot);
  const pmoCliHint = `bash scripts/pmo.sh submit --task-root "${shellRoot}" --task-id "${resolved.taskId}" --command-file "${relInboxPath}"`;

  if (input.dry_run) {
    const structured = {
      ok: true,
      dry_run: true,
      written: false,
      command_id: commandId,
      task_root: resolved.taskRoot,
      task_id: resolved.taskId,
      action: input.action,
      target_path: targetPath,
      yaml_preview: yamlText,
      pmo_cli_hint: pmoCliHint,
    };
    return {
      content: [{ type: "text", text: `Dry-run preview ready: ${commandId} (${input.action})` }],
      structuredContent: structured,
    };
  }

  fs.mkdirSync(inboxDir, { recursive: true });
  if (fs.existsSync(targetPath)) {
    return {
      isError: true,
      content: [{ type: "text", text: `Refusing to overwrite existing inbox command: ${targetPath}` }],
    };
  }

  // Exclusive create ('wx') guarantees append-only non-overwrite even under races.
  fs.writeFileSync(targetPath, yamlText, { encoding: "utf8", flag: "wx" });

  const structured = {
    ok: true,
    dry_run: false,
    written: true,
    command_id: commandId,
    task_root: resolved.taskRoot,
    task_id: resolved.taskId,
    action: input.action,
    target_path: targetPath,
    target_file_uri: toSafeFileUri(targetPath),
    yaml_preview: yamlText,
    pmo_cli_hint: pmoCliHint,
  };
  return {
    content: [{ type: "text", text: `Wrote inbox command ${commandId} to ${targetPath}` }],
    structuredContent: structured,
  };
}

export function readAppHtmlFresh() {
  const htmlPath = process.env.GEONGRAPH_BOARD_HTML
    ? path.resolve(process.env.GEONGRAPH_BOARD_HTML)
    : DEFAULT_APP_HTML_PATH;
  if (!fs.existsSync(htmlPath)) {
    throw new Error(`UI bundle not found at ${htmlPath}. Run 'npm run build' first.`);
  }
  return fs.readFileSync(htmlPath, "utf8");
}

const server = new Server(
  {
    name: "geongraph-board",
    version: "1.0.0",
  },
  {
    capabilities: {
      resources: {},
      tools: {},
    },
  }
);

server.setRequestHandler(ListResourcesRequestSchema, async () => ({
  resources: [
    {
      uri: APP_RESOURCE_URI,
      name: "geonGraph 상황판 UI",
      description: "Self-contained MCP App HTML view for geonGraph PM & Skill Leader status board.",
      mimeType: APP_MIME_TYPE,
      _meta: {
        ui: {
          prefersBorder: false,
        },
      },
    },
  ],
}));

server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
  if (request.params.uri !== APP_RESOURCE_URI) {
    throw new Error(`Unknown resource URI: ${request.params.uri}`);
  }
  const htmlText = readAppHtmlFresh();
  return {
    contents: [
      {
        uri: APP_RESOURCE_URI,
        mimeType: APP_MIME_TYPE,
        text: htmlText,
        _meta: {
          ui: {
            prefersBorder: false,
          },
        },
      },
    ],
  };
});

server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [
    {
      name: "open_board",
      title: "geonGraph 상황판",
      description:
        "Open the live geonGraph AI Harness PM & Skill Leader status board (status.yml, 3-partition board.yml, 5-way anomaly watch, events.jsonl, and safe inbox command submission). All arguments are optional for empty entrypoint launch.",
      inputSchema: {
        type: "object",
        properties: {
          task_root: {
            type: "string",
            description: "Optional workspace root containing .agents/.tasks/",
          },
          task_id: {
            type: "string",
            description: "Optional task ID (e.g. HRN-20261206-001)",
          },
          conversation_id: {
            type: "string",
            description: "Optional Antigravity conversation ID for PM session health check",
          },
        },
        additionalProperties: false,
      },
      _meta: {
        ui: {
          resourceUri: APP_RESOURCE_URI,
        },
        "com.google.antigravity/ui": {
          entrypoints: [
            { type: "aux_pane", title: "geonGraph 상황판" },
            { type: "global", title: "geonGraph 상황판" },
          ],
        },
      },
    },
    {
      name: "read_top_mandatory",
      title: "상황판 최상단 강제 구역 읽기",
      description:
        "Fast (<50ms) read-only governance check returning the pinned top-of-board mandatory section (checked_at_kst, pm_health, pm_mandatory_rules, board_absolute_rules) without opening the UI iframe. PM must read this before every reply or work kickoff.",
      inputSchema: {
        type: "object",
        properties: {
          task_root: {
            type: "string",
            description: "Optional workspace root containing .agents/.tasks/",
          },
          task_id: {
            type: "string",
            description: "Optional task ID to extract board_absolute_rules from",
          },
          conversation_id: {
            type: "string",
            description: "Optional Antigravity conversation ID for PM session health check",
          },
        },
        additionalProperties: false,
      },
    },
    {
      name: "app_refresh_board",
      title: "Refresh geonGraph board snapshot",
      description: "App-only tool to reload the live task snapshot for task_root and task_id.",
      inputSchema: {
        type: "object",
        properties: {
          task_root: { type: "string" },
          task_id: { type: "string" },
          conversation_id: { type: "string" },
        },
        additionalProperties: false,
      },
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    {
      name: "app_submit_pm_command",
      title: "Submit PM inbox command",
      description:
        "App-only tool that validates an action (handover | approve_rerun | abort_task) and writes an append-only schema-valid CMD-*.yml to .agents/.tasks/<task_id>/inbox/ (or returns dry_run YAML preview). Never mutates status.yml or board.yml directly.",
      inputSchema: {
        type: "object",
        properties: {
          task_root: { type: "string" },
          task_id: { type: "string" },
          action: {
            type: "string",
            enum: ["handover", "approve_rerun", "abort_task"],
          },
          target_assignment_id: { type: "string" },
          target_step_id: { type: "string" },
          sender_client: {
            type: "string",
            enum: ["antigravity", "github_copilot"],
          },
          sender_id: { type: "string" },
          reason: { type: "string" },
          dry_run: { type: "boolean" },
        },
        required: ["action"],
        additionalProperties: false,
      },
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
    {
      name: "app_read_village_file",
      title: "Read village directory file preview",
      description:
        "App-only read-only tool to safely preview up to 16 KiB of a file inside allowed geonGraph Village house directories with path-traversal protection and secret redaction.",
      inputSchema: {
        type: "object",
        properties: {
          file_path: {
            type: "string",
            description: "Absolute path of a file within an allowed village house root",
          },
        },
        required: ["file_path"],
        additionalProperties: false,
      },
      _meta: {
        ui: {
          visibility: ["app"],
        },
      },
    },
  ],
}));

server.setRequestHandler(CallToolRequestSchema, async (request) => {
  const { name, arguments: args } = request.params;

  try {
    if (name === "read_top_mandatory") {
      const topMandatory = collectTopMandatoryFast(args || {});
      return {
        content: [{ type: "text", text: formatTopMandatoryHeader(topMandatory) }],
        structuredContent: topMandatory,
      };
    }

    if (name === "open_board" || name === "app_refresh_board") {
      const resolved = resolveTargetTask(args || {});
      const snapshot = collectTaskSnapshot(
        resolved.taskRoot,
        resolved.taskId,
        resolved.available,
        { conversationId: args?.conversation_id }
      );
      return {
        content: [{ type: "text", text: summarizeSnapshot(snapshot) }],
        structuredContent: snapshot,
      };
    }

    if (name === "app_submit_pm_command") {
      return handleSubmitPmCommand(args || {});
    }

    if (name === "app_read_village_file") {
      const filePath = typeof args?.file_path === "string" ? args.file_path : "";
      const preview = readVillageFileSafe(filePath, computeAllowedVillageRoots());
      if (!preview.ok) {
        return {
          isError: true,
          content: [{ type: "text", text: preview.error || "파일 미리보기 실패" }],
          structuredContent: preview,
        };
      }
      return {
        content: [{ type: "text", text: `Read preview: ${preview.name} (${preview.size_bytes}B)` }],
        structuredContent: preview,
      };
    }

    return {
      isError: true,
      content: [{ type: "text", text: `Unknown tool: ${name}` }],
    };
  } catch (err) {
    return {
      isError: true,
      content: [
        {
          type: "text",
          text: `Error executing ${name}: ${err instanceof Error ? err.message : String(err)}`,
        },
      ],
    };
  }
});

async function main() {
  const transport = new StdioServerTransport();
  await server.connect(transport);
}

const isDirectEntry =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectEntry) {
  main().catch((err) => {
    console.error("[geongraph-board] Fatal server error:", err);
    process.exit(1);
  });
}
