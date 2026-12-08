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
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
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
import {
  expandTargetWorkspaceRoots,
  isRemotePathOffline,
  loadPlatformTargets,
  summarizePlatformTargets,
} from "./targets.mjs";
import { collectRepoGitDiff, getGitStatusForBoard } from "./git-status.mjs";
import { collectLiveRosterSnapshot } from "./roster.mjs";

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

export function classifyTaskRoot(rootPath, sourceHint, targetMeta = null) {
  if (!rootPath) {
    return { origin_kind: "unknown", origin_label: "미지정", wsl_distro: null };
  }
  const key = normalizeRootKey(rootPath);
  const vmKey = process.env.HARNESS_VM_ROOT ? normalizeRootKey(process.env.HARNESS_VM_ROOT) : "";
  const windowsKey = process.env.HARNESS_WINDOWS_ROOT ? normalizeRootKey(process.env.HARNESS_WINDOWS_ROOT) : "";
  const fixtureKey = process.env.HARNESS_FIXTURE_ROOT ? normalizeRootKey(process.env.HARNESS_FIXTURE_ROOT) : "";
  const fallbackKey = process.env.HARNESS_FALLBACK_ROOT ? normalizeRootKey(process.env.HARNESS_FALLBACK_ROOT) : "";
  const wslMatch = String(rootPath).match(/^\\\\wsl(?:\.localhost|\$)\\([^\\]+)\\/i);
  const distro = wslMatch ? wslMatch[1] : null;
  const uncServerMatch = !distro ? String(rootPath).match(/^\\\\([^\\]+)\\([^\\]+)/) : null;
  const isFixturePath =
    sourceHint === "fixture" ||
    targetMeta?.target_kind === "fixture" ||
    (fixtureKey && key === fixtureKey) ||
    /[\\/]tests[\\/]fixtures[\\/]/i.test(rootPath);
  const isDemoPath =
    sourceHint === "fallback" ||
    targetMeta?.target_kind === "fallback" ||
    (fallbackKey && key === fallbackKey) ||
    /[\\/]demo_task(?:[\\/]|$)/i.test(rootPath);
  const isExplicitWindows =
    sourceHint === "windows" ||
    targetMeta?.target_kind === "windows" ||
    (windowsKey && (key === windowsKey || key.startsWith(`${windowsKey}${path.sep}`)));
  const isLinuxVm =
    !isExplicitWindows &&
    (sourceHint === "linux_vm" ||
      targetMeta?.target_kind === "linux_vm" ||
      (vmKey && (key === vmKey || key.startsWith(`${vmKey}${path.sep}`))) ||
      Boolean(uncServerMatch) ||
      (process.platform !== "win32" && /^\//.test(String(rootPath))));
  const isWindowsLocal =
    isExplicitWindows ||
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
  if (isLinuxVm) {
    const label = targetMeta?.target_label
      ? `Linux VM · ${targetMeta.target_label}`
      : uncServerMatch
        ? `Dev Server (${uncServerMatch[1]})`
        : "Linux VM / Dev Server";
    return {
      origin_kind: "linux_vm_live",
      origin_label: label,
      wsl_distro: null,
    };
  }
  if (isWindowsLocal) {
    const label = targetMeta?.target_label && targetMeta.target_kind === "windows"
      ? `Windows · ${targetMeta.target_label}`
      : "Windows Local";
    return {
      origin_kind: "windows_local",
      origin_label: label,
      wsl_distro: null,
    };
  }
  return {
    origin_kind: "local",
    origin_label: "Local Workspace",
    wsl_distro: null,
  };
}

export function getCandidateRoots(explicitRoot, targetId = undefined) {
  const activeTargetId =
    typeof targetId === "string" && targetId.trim() && targetId.trim() !== "all"
      ? targetId.trim()
      : null;

  const configuredTargets = loadPlatformTargets(process.env);
  const selectedTargets = activeTargetId
    ? configuredTargets.filter((t) => t.id === activeTargetId)
    : configuredTargets.filter((t) => t.enabled !== false);

  const candidates = [];
  for (const t of selectedTargets) {
    for (const exp of expandTargetWorkspaceRoots(t)) {
      candidates.push(exp);
    }
  }

  if (!activeTargetId) {
    for (const c of [
      { root: process.env.HARNESS_VM_ROOT, source: "linux_vm" },
      { root: process.env.HARNESS_WSL_ROOT, source: "wsl2" },
      { root: process.env.HARNESS_TASK_ROOT, source: "workspace" },
      { root: process.env.HARNESS_WINDOWS_ROOT, source: "windows" },
      { root: process.env.HARNESS_PRODUCT_ROOT, source: "product" },
      { root: process.env.HARNESS_FALLBACK_ROOT, source: "fallback" },
      { root: process.env.HARNESS_FIXTURE_ROOT, source: "fixture" },
    ]) {
      if (c.root) candidates.push(c);
    }
  }

  if (explicitRoot && typeof explicitRoot === "string" && explicitRoot.trim()) {
    candidates.push({ root: explicitRoot.trim(), source: "explicit" });
  }

  const seen = new Set();
  const out = [];
  for (const c of candidates) {
    if (!c.root || typeof c.root !== "string" || !c.root.trim()) continue;
    const resolved = path.resolve(c.root.trim());
    const key = normalizeRootKey(resolved);
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({
      root: resolved,
      source: c.source,
      target_id: c.target_id || null,
      target_label: c.target_label || null,
      target_kind: c.target_kind || null,
    });
  }
  return out;
}

function discoverTasks(explicitRoot, targetId = undefined) {
  const roots = getCandidateRoots(explicitRoot, targetId);
  const forceRetry = Boolean(targetId && targetId !== "all");
  const discovered = [];
  for (const cand of roots) {
    const { root, source } = cand;
    if (isRemotePathOffline(root, { forceRetry })) continue;
    const tasksDir = path.join(root, ".agents", ".tasks");
    if (!fs.existsSync(tasksDir)) continue;
    let entries = [];
    try {
      entries = fs.readdirSync(tasksDir, { withFileTypes: true });
    } catch {
      continue;
    }
    const origin = classifyTaskRoot(root, source, cand);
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
          target_id: cand.target_id || null,
          target_kind: cand.target_kind || null,
          target_label: cand.target_label || null,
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
  const explicitTargetId =
    typeof args?.target_id === "string" && args.target_id.trim() && args.target_id.trim() !== "all"
      ? args.target_id.trim()
      : undefined;

  if (explicitTaskId && !SAFE_ID_RE.test(explicitTaskId)) {
    throw new Error(`Invalid task_id: ${explicitTaskId}`);
  }

  const available = discoverTasks(explicitRoot, explicitTargetId);

  if (explicitRoot && explicitTaskId) {
    const resolvedRoot = path.resolve(explicitRoot);
    const taskDir = path.join(resolvedRoot, ".agents", ".tasks", explicitTaskId);
    if (fs.existsSync(path.join(taskDir, "status.yml"))) {
      return { taskRoot: resolvedRoot, taskId: explicitTaskId, targetId: explicitTargetId || "all", available };
    }
  }

  if (explicitTaskId) {
    const match = available.find((t) => t.task_id === explicitTaskId);
    if (match) {
      return { taskRoot: match.task_root, taskId: match.task_id, targetId: explicitTargetId || "all", available };
    }
  }

  if (explicitRoot) {
    const key = normalizeRootKey(explicitRoot);
    const match = available.find((t) => normalizeRootKey(t.task_root) === key);
    if (match) {
      return { taskRoot: match.task_root, taskId: match.task_id, targetId: explicitTargetId || "all", available };
    }
  }

  if (available.length > 0) {
    return { taskRoot: available[0].task_root, taskId: available[0].task_id, targetId: explicitTargetId || "all", available };
  }

  return { taskRoot: null, taskId: null, targetId: explicitTargetId || "all", available };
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

function collectPmoConfigDirsForGit(env = process.env) {
  const dirs = [];
  const seen = new Set();
  const add = (p) => {
    if (!p || typeof p !== "string" || !p.trim()) return;
    const key = normalizeRootKey(p.trim());
    if (seen.has(key)) return;
    seen.add(key);
    dirs.push(p.trim());
  };
  for (const t of loadPlatformTargets(env)) {
    if (t.enabled !== false && t.pmo_config_dir) add(t.pmo_config_dir);
  }
  add(env.HARNESS_WINDOWS_CONFIG_DIR);
  add(env.HARNESS_VM_CONFIG_DIR);
  add(env.HARNESS_WSL_CONFIG_DIR);
  add(path.join(os.homedir(), ".config", "ai-harness"));
  return dirs;
}

function resolveDefaultGitRepoRoot(preferredRoot = null, env = process.env) {
  const isFixtureLike = (p) => /[\\/](?:tests[\\/]fixtures|demo_task)(?:[\\/]|$)/i.test(String(p || ""));
  const candidates = [];
  if (preferredRoot && typeof preferredRoot === "string" && preferredRoot.trim() && !isFixtureLike(preferredRoot)) {
    candidates.push(preferredRoot.trim());
  }
  for (const t of loadPlatformTargets(env)) {
    if (t.enabled !== false && t.kind !== "fixture" && t.kind !== "fallback" && !isFixtureLike(t.root)) {
      candidates.push(t.root);
    }
  }
  if (env.HARNESS_PRODUCT_ROOT && !isFixtureLike(env.HARNESS_PRODUCT_ROOT)) candidates.push(env.HARNESS_PRODUCT_ROOT);
  if (env.HARNESS_VM_ROOT && !isFixtureLike(env.HARNESS_VM_ROOT)) candidates.push(env.HARNESS_VM_ROOT);
  if (env.HARNESS_WINDOWS_ROOT && !isFixtureLike(env.HARNESS_WINDOWS_ROOT)) candidates.push(env.HARNESS_WINDOWS_ROOT);

  for (const c of candidates) {
    if (!c || isRemotePathOffline(c)) continue;
    try {
      if (fs.existsSync(path.join(path.resolve(c), ".git"))) {
        return path.resolve(c);
      }
    } catch {
      // ignore
    }
  }
  return candidates[0] ? path.resolve(candidates[0]) : null;
}

function normalizeCrossOsRepoRoot(explicitRoot, allowedRoots) {
  if (!explicitRoot) return null;
  if (process.platform === "win32" && explicitRoot.startsWith("/") && !explicitRoot.startsWith("//")) {
    const parts = explicitRoot.replace(/\/+$/, "").split("/").filter(Boolean);
    const base = (parts[parts.length - 1] || "").toLowerCase();
    if (base && Array.isArray(allowedRoots)) {
      const matched = allowedRoots.find((r) => path.basename(String(r)).toLowerCase() === base);
      if (matched) return path.resolve(matched);
    }
  }
  return explicitRoot;
}

export function readBoardGitStatus({ repo_root = undefined, force = false } = {}) {
  const allowedRoots = computeAllowedVillageRoots();
  const explicitRaw = typeof repo_root === "string" && repo_root.trim() ? repo_root.trim() : null;
  const explicit = normalizeCrossOsRepoRoot(explicitRaw, allowedRoots);
  const targetRepoRoot = explicit || resolveDefaultGitRepoRoot(null, process.env);
  return getGitStatusForBoard(targetRepoRoot, {
    force: Boolean(force),
    pmoConfigDirs: collectPmoConfigDirsForGit(process.env),
    allowedRoots,
  });
}

export function readBoardGitDiff({ repo_root = undefined, repo_name = ". (super)", max_bytes = 48000 } = {}) {
  const allowedRoots = computeAllowedVillageRoots();
  const explicitRaw = typeof repo_root === "string" && repo_root.trim() ? repo_root.trim() : null;
  const explicit = normalizeCrossOsRepoRoot(explicitRaw, allowedRoots);
  const targetRepoRoot = explicit || resolveDefaultGitRepoRoot(null, process.env);
  return collectRepoGitDiff(targetRepoRoot, repo_name, {
    allowedRoots,
    maxBytes: max_bytes,
  });
}

export function readBoardLiveRoster({ repo_root = undefined } = {}) {
  const allowedRoots = computeAllowedVillageRoots();
  const explicitRaw = typeof repo_root === "string" && repo_root.trim() ? repo_root.trim() : null;
  const explicit = normalizeCrossOsRepoRoot(explicitRaw, allowedRoots);
  const targetRepoRoot = explicit || resolveDefaultGitRepoRoot(null, process.env);
  return collectLiveRosterSnapshot(targetRepoRoot, { allowedRoots });
}

export function collectTaskSnapshot(taskRoot, taskId, availableTasks, options = {}) {
  const now = new Date();
  const generatedAt = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const conversationId = typeof options?.conversationId === "string" ? options.conversationId : undefined;
  const activeTargetId = typeof options?.targetId === "string" && options.targetId.trim() ? options.targetId.trim() : "all";
  const allTasksForTargetCounts = activeTargetId === "all" ? availableTasks : discoverTasks(undefined, undefined);
  const platformTargets = summarizePlatformTargets(allTasksForTargetCounts, process.env, activeTargetId);
  if (!taskRoot || !taskId) {
    const topMandatory = buildTopMandatory({ boards: [], conversationId, now });
    const gitRepoRoot = resolveDefaultGitRepoRoot(null, process.env);
    const gitStatus = gitRepoRoot
      ? readBoardGitStatus({ repo_root: gitRepoRoot, force: false })
      : null;
    const liveRoster = collectLiveRosterSnapshot(gitRepoRoot, {
      allowedRoots: computeAllowedVillageRoots(),
      now,
    });
    const villageBundle = buildVillageSnapshot({ availableTasks, topMandatory, gitStatus, liveRoster, now });
    return {
      generated_at: generatedAt,
      top_mandatory: topMandatory,
      task_root: null,
      task_id: null,
      active_target_id: activeTargetId,
      platform_targets: platformTargets,
      available_tasks: availableTasks,
      work_queue: villageBundle.work_queue,
      village: villageBundle.village,
      git_status: gitStatus,
      live_roster: liveRoster,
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
  const origin = classifyTaskRoot(taskRoot, matchedEntry?.source, matchedEntry || null);
  const topMandatory = buildTopMandatory({ boards, conversationId, now });
  const gitRepoRoot = resolveDefaultGitRepoRoot(taskRoot, process.env);
  const gitStatus = gitRepoRoot
    ? readBoardGitStatus({ repo_root: gitRepoRoot, force: false })
    : null;
  const liveRoster = collectLiveRosterSnapshot(gitRepoRoot, {
    allowedRoots: computeAllowedVillageRoots(),
    now,
  });
  const villageBundle = buildVillageSnapshot({ availableTasks, topMandatory, gitStatus, liveRoster, now });

  return {
    generated_at: generatedAt,
    top_mandatory: topMandatory,
    task_root: taskRoot,
    task_id: taskId,
    active_target_id: activeTargetId,
    platform_targets: platformTargets,
    origin_kind: origin.origin_kind,
    origin_label: origin.origin_label,
    wsl_distro: origin.wsl_distro,
    available_tasks: availableTasks,
    work_queue: villageBundle.work_queue,
    village: villageBundle.village,
    git_status: gitStatus,
    live_roster: liveRoster,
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
  command_id: z.string().regex(SAFE_ID_RE, "Invalid command_id").optional(),
  action: z.enum(["handover", "approve_rerun", "abort_task"]),
  target_assignment_id: z.string().regex(SAFE_ID_RE, "Invalid assignment_id").optional(),
  target_step_id: z.string().regex(SAFE_ID_RE, "Invalid step_id").optional(),
  sender_client: z.enum(["antigravity", "github_copilot"]).optional(),
  sender_id: z.string().trim().min(1).max(120).optional(),
  reason: z.string().max(400).optional(),
  dry_run: z.boolean().optional().default(true),
  submit_mode: z.enum(["auto", "inbox_only", "pmo_cli"]).optional().default("auto"),
  no_tick: z.boolean().optional().default(true),
});

const PMO_OUTCOME_EXIT_MAP = Object.freeze({
  accepted: 0,
  published_only: 0,
  dry_run_preview: 0,
  rejected: 1,
  duplicate_ignored: 1,
  runtime_error: 1,
  validation_error: 2,
  conflict_refused: 3,
});

export function exitCodeToHttpStatus(exitCode) {
  if (exitCode === 0) return 200;
  if (exitCode === 2) return 400;
  if (exitCode === 3) return 409;
  return 422;
}

/**
 * Normalize a `pmo.py submit` / `handover` JSON output + exit code (0/1/2/3)
 * into the canonical HRN-REQ-041 8-key contract.
 */
export function parsePmoCliSubmitOutput(stdoutText, rawExitCode, fallbackMeta = {}) {
  const exitCode = [0, 1, 2, 3].includes(Number(rawExitCode)) ? Number(rawExitCode) : 1;
  const fallbackOutcome =
    exitCode === 0
      ? "accepted"
      : exitCode === 2
        ? "validation_error"
        : exitCode === 3
          ? "conflict_refused"
          : "runtime_error";

  let parsed = null;
  const trimmed = String(stdoutText || "").trim();
  if (trimmed) {
    try {
      parsed = JSON.parse(trimmed);
    } catch {
      // Try last JSON object line in case non-JSON preamble appeared
      const lines = trimmed.split(/\r?\n/).reverse();
      for (const ln of lines) {
        if (ln.trim().startsWith("{")) {
          try {
            parsed = JSON.parse(ln.trim());
            break;
          } catch {
            // continue
          }
        }
      }
    }
  }

  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    return {
      ok: false,
      command_outcome: exitCode === 0 ? "runtime_error" : fallbackOutcome,
      command_id: fallbackMeta.command_id ?? null,
      published_path: null,
      reason: fallbackMeta.stderr || "pmo.py submit returned non-JSON output",
      warnings: [],
      lease_epoch: fallbackMeta.lease_epoch ?? null,
      dispatched: false,
      exit_code: exitCode === 0 ? 1 : exitCode,
    };
  }

  const outcome =
    typeof parsed.command_outcome === "string" && parsed.command_outcome in PMO_OUTCOME_EXIT_MAP
      ? parsed.command_outcome
      : fallbackOutcome;
  const normalizedExit =
    exitCode !== 0 ? exitCode : PMO_OUTCOME_EXIT_MAP[outcome] ?? 0;

  return {
    ok: Boolean(parsed.ok) && normalizedExit === 0,
    command_outcome: outcome,
    command_id: parsed.command_id ?? fallbackMeta.command_id ?? null,
    published_path: parsed.published_path ?? null,
    reason: parsed.reason ?? null,
    warnings: Array.isArray(parsed.warnings) ? parsed.warnings.map((w) => String(w)) : [],
    lease_epoch:
      parsed.lease_epoch !== undefined && parsed.lease_epoch !== null
        ? Number(parsed.lease_epoch)
        : fallbackMeta.lease_epoch ?? null,
    dispatched: Boolean(parsed.dispatched),
    exit_code: normalizedExit,
  };
}

function buildSubmitErrorResponse({
  command_outcome,
  exit_code,
  reason,
  command_id = null,
  published_path = null,
  warnings = [],
  lease_epoch = null,
  extras = {},
}) {
  const structured = {
    ok: false,
    command_outcome,
    command_id,
    published_path,
    reason,
    warnings,
    lease_epoch,
    dispatched: false,
    exit_code,
    written: false,
    ...extras,
  };
  return {
    isError: true,
    content: [{ type: "text", text: reason || `Command failed (${command_outcome})` }],
    structuredContent: structured,
  };
}

function invokePmoCliBridge({ pmoPyPath, pythonExe, taskRoot, taskId, action, relInboxPath, senderClient, senderId, noTick }) {
  const args =
    action === "handover"
      ? [
          pmoPyPath,
          "handover",
          "--task-root",
          taskRoot,
          "--task-id",
          taskId,
          "--holder-client",
          senderClient,
          "--holder-session-id",
          senderId,
        ]
      : [
          pmoPyPath,
          "submit",
          "--task-root",
          taskRoot,
          "--task-id",
          taskId,
          "--command-file",
          relInboxPath,
          ...(noTick ? ["--no-tick"] : []),
        ];

  const res = spawnSync(pythonExe, args, {
    encoding: "utf8",
    timeout: 20000,
    windowsHide: true,
  });

  if (res.error) {
    return parsePmoCliSubmitOutput("", 1, {
      stderr: `pmo.py execution error: ${res.error.message}`,
    });
  }
  return parsePmoCliSubmitOutput(res.stdout, res.status, {
    stderr: (res.stderr || "").trim() || null,
  });
}

export function handleSubmitPmCommand(rawArgs) {
  const parsed = SubmitPmCommandSchema.safeParse(rawArgs || {});
  if (!parsed.success) {
    return buildSubmitErrorResponse({
      command_outcome: "validation_error",
      exit_code: 2,
      reason: `Validation failed: ${parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
    });
  }

  const input = parsed.data;
  if (input.action === "approve_rerun" && (!input.target_assignment_id || !input.target_step_id)) {
    return buildSubmitErrorResponse({
      command_outcome: "validation_error",
      exit_code: 2,
      reason: "approve_rerun requires both target_assignment_id and target_step_id.",
    });
  }

  const resolved = resolveTargetTask({
    task_root: input.task_root,
    task_id: input.task_id,
  });
  if (!resolved.taskRoot || !resolved.taskId) {
    return buildSubmitErrorResponse({
      command_outcome: "validation_error",
      exit_code: 2,
      reason: "Target task could not be resolved.",
    });
  }

  const taskDir = path.join(resolved.taskRoot, ".agents", ".tasks", resolved.taskId);
  const statusPath = path.join(taskDir, "status.yml");
  const statusDoc = loadYamlOptional(statusPath);
  if (!statusDoc) {
    return buildSubmitErrorResponse({
      command_outcome: "validation_error",
      exit_code: 2,
      reason: `status.yml not found: ${statusPath}`,
    });
  }

  const now = new Date();
  const createdAt = now.toISOString().replace(/\.\d{3}Z$/, "Z");
  const tsCompact = createdAt.replace(/[-:]/g, "");
  const randId = crypto.randomBytes(2).toString("hex");
  const actionSlug = input.action.replace(/_/g, "-");
  const commandId = input.command_id || `CMD-${tsCompact}-${actionSlug}-${randId}`;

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
  const processedInboxPath = path.join(inboxDir, "processed", `${commandId}.yml`);
  const targetPath = path.join(inboxDir, `${commandId}.yml`);
  const relInboxPath = `inbox/${commandId}.yml`;
  const shellRoot = toWslShellPath(resolved.taskRoot);
  const pmoCliHint =
    input.action === "handover"
      ? `python3 scripts/pmo.py handover --task-root "${shellRoot}" --task-id "${resolved.taskId}" --holder-client "${senderClient}" --holder-session-id "${senderId}"`
      : `python3 scripts/pmo.py submit --task-root "${shellRoot}" --task-id "${resolved.taskId}" --command-file "${relInboxPath}"`;

  if (input.dry_run) {
    const structured = {
      ok: true,
      command_outcome: "dry_run_preview",
      command_id: commandId,
      published_path: null,
      reason: "dry_run=true (no disk mutation)",
      warnings: [],
      lease_epoch: leaseEpoch,
      dispatched: false,
      exit_code: 0,
      dry_run: true,
      written: false,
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

  // Conflict check (HRN-REQ-041 exit code 3: conflict_refused)
  const processedIds = Array.isArray(statusDoc.processed_command_ids)
    ? statusDoc.processed_command_ids.map((x) => String(x))
    : [];
  if (fs.existsSync(targetPath) || fs.existsSync(processedInboxPath) || processedIds.includes(commandId)) {
    return buildSubmitErrorResponse({
      command_outcome: "conflict_refused",
      exit_code: 3,
      command_id: commandId,
      lease_epoch: leaseEpoch,
      reason: `Refusing to overwrite or duplicate existing command_id: ${commandId}`,
      extras: {
        dry_run: false,
        task_root: resolved.taskRoot,
        task_id: resolved.taskId,
        action: input.action,
        target_path: targetPath,
        pmo_cli_hint: pmoCliHint,
      },
    });
  }

  // Optional direct `pmo.py submit` / `handover` invocation when explicitly configured
  const explicitPmoPy = process.env.HARNESS_PMO_PY ? path.resolve(process.env.HARNESS_PMO_PY) : null;
  const usePmoCli =
    (input.submit_mode === "pmo_cli" || process.env.HARNESS_USE_PMO_CLI === "1") &&
    explicitPmoPy &&
    fs.existsSync(explicitPmoPy);

  if (usePmoCli) {
    if (input.action !== "handover") {
      fs.mkdirSync(inboxDir, { recursive: true });
      fs.writeFileSync(targetPath, yamlText, { encoding: "utf8", flag: "wx" });
    }
    const pythonExe = process.env.HARNESS_PYTHON_EXE || (process.platform === "win32" ? "python" : "python3");
    const cliResult = invokePmoCliBridge({
      pmoPyPath: explicitPmoPy,
      pythonExe,
      taskRoot: resolved.taskRoot,
      taskId: resolved.taskId,
      action: input.action,
      relInboxPath,
      senderClient,
      senderId,
      noTick: input.no_tick,
    });
    const structured = {
      ...cliResult,
      dry_run: false,
      written: cliResult.ok || Boolean(cliResult.published_path),
      task_root: resolved.taskRoot,
      task_id: resolved.taskId,
      action: input.action,
      target_path: cliResult.published_path || targetPath,
      target_file_uri: toSafeFileUri(cliResult.published_path || targetPath),
      yaml_preview: yamlText,
      pmo_cli_hint: pmoCliHint,
    };
    if (!cliResult.ok) {
      return {
        isError: true,
        content: [{ type: "text", text: cliResult.reason || `pmo.py failed (${cliResult.command_outcome}, exit=${cliResult.exit_code})` }],
        structuredContent: structured,
      };
    }
    return {
      content: [{ type: "text", text: `pmo.py ${cliResult.command_outcome}: ${cliResult.command_id || commandId} (exit=0)` }],
      structuredContent: structured,
    };
  }

  fs.mkdirSync(inboxDir, { recursive: true });
  try {
    // Exclusive create ('wx') guarantees append-only non-overwrite even under races.
    fs.writeFileSync(targetPath, yamlText, { encoding: "utf8", flag: "wx" });
  } catch (err) {
    if (err && err.code === "EEXIST") {
      return buildSubmitErrorResponse({
        command_outcome: "conflict_refused",
        exit_code: 3,
        command_id: commandId,
        lease_epoch: leaseEpoch,
        reason: `Concurrent conflict refusing to overwrite existing inbox command: ${targetPath}`,
        extras: { dry_run: false, task_root: resolved.taskRoot, task_id: resolved.taskId, action: input.action, target_path: targetPath, pmo_cli_hint: pmoCliHint },
      });
    }
    return buildSubmitErrorResponse({
      command_outcome: "runtime_error",
      exit_code: 1,
      command_id: commandId,
      lease_epoch: leaseEpoch,
      reason: `Failed to write inbox command: ${err instanceof Error ? err.message : String(err)}`,
      extras: { dry_run: false, task_root: resolved.taskRoot, task_id: resolved.taskId, action: input.action, target_path: targetPath, pmo_cli_hint: pmoCliHint },
    });
  }

  const structured = {
    ok: true,
    command_outcome: "published_only",
    command_id: commandId,
    published_path: targetPath,
    reason: "Append-only inbox command published for PMO consumption",
    warnings: [],
    lease_epoch: leaseEpoch,
    dispatched: false,
    exit_code: 0,
    dry_run: false,
    written: true,
    task_root: resolved.taskRoot,
    task_id: resolved.taskId,
    action: input.action,
    target_path: targetPath,
    target_file_uri: toSafeFileUri(targetPath),
    yaml_preview: yamlText,
    pmo_cli_hint: pmoCliHint,
  };
  return {
    content: [{ type: "text", text: `Published inbox command ${commandId} (${structured.command_outcome}, exit=0)` }],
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
          target_id: {
            type: "string",
            description: "Optional configured platform target ID (e.g. linux-vm-dev, windows-work, wsl2-ubuntu, or 'all')",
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
          target_id: { type: "string" },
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
          command_id: { type: "string" },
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
          submit_mode: {
            type: "string",
            enum: ["auto", "inbox_only", "pmo_cli"],
          },
          no_tick: { type: "boolean" },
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
    {
      name: "app_read_git_status",
      title: "리포지토리 Git 상태 읽기 (읽기 전용 · 커밋 자동 갱신)",
      description:
        "App-only read-only tool to inspect live git status across super repository and submodules on demand, or return commit-triggered / PMO-published cached git status.",
      inputSchema: {
        type: "object",
        properties: {
          repo_root: {
            type: "string",
            description: "Optional workspace repository root path (must be inside an allowed root)",
          },
          force: {
            type: "boolean",
            description: "If true, immediately execute fresh read-only git status instead of returning cached snapshot",
          },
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
      name: "app_read_git_diff",
      title: "리포지토리 인라인 git diff 읽기 (읽기 전용)",
      description:
        "App-only read-only tool to inspect staged and unstaged unified git diff for the super repository or a registered .gitmodules submodule with path-traversal protection and secret redaction.",
      inputSchema: {
        type: "object",
        properties: {
          repo_root: {
            type: "string",
            description: "Optional workspace repository root path (must be inside an allowed root)",
          },
          repo_name: {
            type: "string",
            description: "Target repository name ('. (super)' for super repo, or a submodule path listed in .gitmodules)",
          },
        },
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
        { conversationId: args?.conversation_id, targetId: resolved.targetId }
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

    if (name === "app_read_git_status") {
      const repoRoot = typeof args?.repo_root === "string" ? args.repo_root : undefined;
      const force = Boolean(args?.force);
      const gitStatus = readBoardGitStatus({ repo_root: repoRoot, force });
      if (!gitStatus?.ok) {
        return {
          isError: true,
          content: [{ type: "text", text: gitStatus?.error || "Git 상태 조회 실패" }],
          structuredContent: gitStatus,
        };
      }
      return {
        content: [{ type: "text", text: `Git status (${gitStatus.refresh_trigger || gitStatus.source_mode}): ${gitStatus.overall_summary || gitStatus.repo_root}` }],
        structuredContent: gitStatus,
      };
    }

    if (name === "app_read_git_diff") {
      const repoRoot = typeof args?.repo_root === "string" ? args.repo_root : undefined;
      const repoName = typeof args?.repo_name === "string" ? args.repo_name : ". (super)";
      const diffRes = readBoardGitDiff({ repo_root: repoRoot, repo_name: repoName });
      if (!diffRes?.ok) {
        return {
          isError: true,
          content: [{ type: "text", text: diffRes?.error || "Git Diff 조회 실패" }],
          structuredContent: diffRes,
        };
      }
      return {
        content: [
          {
            type: "text",
            text: `Git diff [${diffRes.repo_name}] (${diffRes.branch}@${diffRes.branch_rev}): ${diffRes.files?.length ?? 0} changed files`,
          },
        ],
        structuredContent: diffRes,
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
