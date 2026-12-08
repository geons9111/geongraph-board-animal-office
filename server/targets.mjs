/**
 * Multi-platform target registry for geonGraph Board Village.
 *
 * Allows PMs to select and switch between:
 *  - WSL2 UNC paths (\\wsl.localhost\Ubuntu-24.04\...)
 *  - Linux VM / Dev Servers (SMB mapped drives like Y:\workspace\..., UNC \\172.x.x.x\..., or POSIX /opt/...)
 *  - Windows Local workspaces (C:\work\... with optional 1-level child workspace auto-discovery)
 *  - Fixture / Demo fallback roots
 *
 * Local custom targets are persisted to gitignored <PLUGIN_ROOT>/targets.json.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, "..");

export const VALID_TARGET_KINDS = new Set([
  "linux_vm",
  "wsl2",
  "windows",
  "fixture",
  "fallback",
]);

const SAFE_TARGET_ID_RE = /^[A-Za-z0-9._-]{1,64}$/;
const CHILD_SCAN_IGNORE = new Set([
  ".git",
  ".agents",
  ".github",
  "node_modules",
  "__pycache__",
  ".venv",
  "venv",
  "$RECYCLE.BIN",
  "System Volume Information",
]);

function normalizePathKey(p) {
  const resolved = path.resolve(String(p));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

const REMOTE_CIRCUIT_COOLDOWN_MS = 60_000;
const remoteVolumeCircuit = new Map();

/**
 * Extract the remote volume/share root for paths that may hang or fail when
 * a Linux VM / SMB share / WSL2 host is stopped while working on Windows.
 * Returns null for local system drive (C:\) and local POSIX paths.
 */
export function getRemoteVolumeRoot(rawPath) {
  const p = String(rawPath || "").trim();
  if (!p) return null;
  const unc = p.match(/^(\\\\[^\\]+\\[^\\]+)/);
  if (unc) {
    return { key: unc[1].toLowerCase(), root: unc[1] };
  }
  const drv = p.match(/^([a-z]):[\\/]/i);
  if (drv && drv[1].toLowerCase() !== "c") {
    const letter = drv[1].toUpperCase();
    return { key: `${letter.toLowerCase()}:\\`, root: `${letter}:\\` };
  }
  return null;
}

export function resetRemoteCircuitCache() {
  remoteVolumeCircuit.clear();
}

export function getRemoteCircuitSnapshot(nowMs = Date.now()) {
  const out = {};
  for (const [k, v] of remoteVolumeCircuit.entries()) {
    out[k] = {
      offline: v.offlineUntil > nowMs,
      remaining_ms: Math.max(0, v.offlineUntil - nowMs),
      last_error: v.lastError || null,
    };
  }
  return out;
}

/**
 * Fast-fail circuit breaker for disconnected remote volumes (e.g. SMB Y:\ when
 * Linux VM is stopped). Prevents 3-second polling on Windows from stalling.
 */
export function isRemotePathOffline(
  rawPath,
  { nowMs = Date.now(), forceRetry = false, cooldownMs = REMOTE_CIRCUIT_COOLDOWN_MS, statFn = fs.statSync } = {}
) {
  const vol = getRemoteVolumeRoot(rawPath);
  if (!vol) return false;

  const prev = remoteVolumeCircuit.get(vol.key);
  if (!forceRetry && prev && prev.offlineUntil > nowMs) {
    return true;
  }

  try {
    statFn(vol.root);
    remoteVolumeCircuit.delete(vol.key);
    return false;
  } catch (err) {
    remoteVolumeCircuit.set(vol.key, {
      offlineUntil: nowMs + cooldownMs,
      lastError: err && typeof err === "object" && "code" in err ? String(err.code) : "OFFLINE",
    });
    return true;
  }
}

export function safeStatWithCircuit(p, opts = undefined) {
  if (!p || isRemotePathOffline(p, opts)) return null;
  try {
    return fs.statSync(p);
  } catch {
    return null;
  }
}

function safeStat(p) {
  return safeStatWithCircuit(p);
}

export function inferTargetKindFromPath(rawPath) {
  const p = String(rawPath || "").trim();
  if (!p) return "windows";
  if (/^\\\\wsl(?:\.localhost|\$)\\/i.test(p)) return "wsl2";
  if (/[\\/]tests[\\/]fixtures[\\/]/i.test(p)) return "fixture";
  if (/[\\/]demo_task(?:[\\/]|$)/i.test(p)) return "fallback";
  if (/^\\\\[^\\]+\\/.test(p)) return "linux_vm";
  if (/^\//.test(p)) return "linux_vm";
  if (/^[a-z]:[\\/]/i.test(p)) return "windows";
  return "windows";
}

export function getTargetsFilePath(env = process.env) {
  if (typeof env.HARNESS_TARGETS_FILE === "string") {
    const trimmed = env.HARNESS_TARGETS_FILE.trim();
    if (!trimmed) return null;
    return path.resolve(trimmed);
  }
  return path.join(PLUGIN_ROOT, "targets.json");
}

function sanitizeTargetEntry(entry, idx = 0) {
  if (!entry || typeof entry !== "object") return null;
  const rawRoot = typeof entry.root === "string" ? entry.root.trim() : "";
  if (!rawRoot || rawRoot.includes("\0")) return null;

  const rawId =
    typeof entry.id === "string" && SAFE_TARGET_ID_RE.test(entry.id.trim())
      ? entry.id.trim()
      : `target-${idx + 1}`;
  const kind = VALID_TARGET_KINDS.has(entry.kind)
    ? entry.kind
    : inferTargetKindFromPath(rawRoot);
  const label =
    typeof entry.label === "string" && entry.label.trim()
      ? entry.label.trim().slice(0, 120)
      : rawRoot;
  const pmoConfigDir =
    typeof entry.pmo_config_dir === "string" &&
    entry.pmo_config_dir.trim() &&
    !entry.pmo_config_dir.includes("\0")
      ? entry.pmo_config_dir.trim()
      : null;

  return {
    id: rawId,
    label,
    kind,
    root: rawRoot,
    scan_children: Boolean(entry.scan_children),
    enabled: entry.enabled !== false,
    pmo_config_dir: pmoConfigDir,
  };
}

function readRawTargetsArray(env = process.env) {
  if (typeof env.HARNESS_TARGETS_JSON === "string") {
    try {
      const parsed = JSON.parse(env.HARNESS_TARGETS_JSON);
      if (Array.isArray(parsed)) return parsed;
      if (parsed && Array.isArray(parsed.targets)) return parsed.targets;
    } catch {
      return [];
    }
    return [];
  }

  const filePath = getTargetsFilePath(env);
  if (!filePath || !safeStat(filePath)?.isFile()) return [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    if (Array.isArray(parsed)) return parsed;
    if (parsed && Array.isArray(parsed.targets)) return parsed.targets;
  } catch {
    return [];
  }
  return [];
}

/**
 * Load all configured platform targets by merging:
 *  1) HARNESS_TARGETS_JSON or local gitignored targets.json
 *  2) Legacy env variables (HARNESS_VM_ROOT, HARNESS_WSL_ROOT, HARNESS_TASK_ROOT,
 *     HARNESS_WINDOWS_ROOT, HARNESS_PRODUCT_ROOT, HARNESS_FALLBACK_ROOT, HARNESS_FIXTURE_ROOT)
 */
export function loadPlatformTargets(env = process.env) {
  const out = [];
  const seenIds = new Set();
  const seenRoots = new Set();

  const pushUnique = (item) => {
    if (!item) return;
    const rk = normalizePathKey(item.root);
    if (seenRoots.has(rk)) return;
    let id = item.id;
    let suffix = 2;
    while (seenIds.has(id)) {
      id = `${item.id}-${suffix++}`;
    }
    seenIds.add(id);
    seenRoots.add(rk);
    out.push({ ...item, id });
  };

  const configured = readRawTargetsArray(env);
  for (let i = 0; i < configured.length; i++) {
    pushUnique(sanitizeTargetEntry(configured[i], i));
  }

  const envEntries = [
    {
      id: "env-linux-vm",
      label: "Linux VM / 개발서버",
      kind: "linux_vm",
      root: env.HARNESS_VM_ROOT,
      pmo_config_dir: env.HARNESS_VM_CONFIG_DIR || env.HARNESS_WSL_CONFIG_DIR || null,
      scan_children: false,
    },
    {
      id: "env-wsl2",
      label: "WSL2 워크스페이스",
      kind: "wsl2",
      root: env.HARNESS_WSL_ROOT,
      pmo_config_dir: env.HARNESS_WSL_CONFIG_DIR || null,
      scan_children: false,
    },
    {
      id: "env-task-root",
      label: "기본 하네스 루트",
      kind: env.HARNESS_TASK_ORIGIN && VALID_TARGET_KINDS.has(env.HARNESS_TASK_ORIGIN)
        ? env.HARNESS_TASK_ORIGIN
        : inferTargetKindFromPath(env.HARNESS_TASK_ROOT),
      root: env.HARNESS_TASK_ROOT,
      pmo_config_dir: env.HARNESS_WSL_CONFIG_DIR || null,
      scan_children: false,
    },
    {
      id: "env-windows-local",
      label: "Windows 로컬 워크스페이스",
      kind: "windows",
      root: env.HARNESS_WINDOWS_ROOT,
      pmo_config_dir: env.HARNESS_WINDOWS_CONFIG_DIR || null,
      scan_children: false,
    },
    {
      id: "env-product",
      label: "제품 워크스페이스",
      kind: inferTargetKindFromPath(env.HARNESS_PRODUCT_ROOT),
      root: env.HARNESS_PRODUCT_ROOT,
      pmo_config_dir: null,
      scan_children: false,
    },
    {
      id: "env-fallback",
      label: "Demo Fallback",
      kind: "fallback",
      root: env.HARNESS_FALLBACK_ROOT,
      pmo_config_dir: null,
      scan_children: false,
    },
    {
      id: "env-fixture",
      label: "Fixture (비실전)",
      kind: "fixture",
      root: env.HARNESS_FIXTURE_ROOT,
      pmo_config_dir: null,
      scan_children: false,
    },
  ];

  for (let i = 0; i < envEntries.length; i++) {
    if (!envEntries[i].root || typeof envEntries[i].root !== "string" || !envEntries[i].root.trim()) {
      continue;
    }
    pushUnique(sanitizeTargetEntry(envEntries[i], configured.length + i));
  }

  return out;
}

/**
 * Expand a single target into concrete workspace roots that contain `.agents/.tasks`.
 * When `scan_children` is true (e.g. `C:\work`, `Y:\workspace`, `\\wsl.localhost\...\workspace`),
 * also inspects 1-level child directories for `<child>/.agents/.tasks`.
 */
export function expandTargetWorkspaceRoots(target) {
  const roots = [];
  const seen = new Set();
  const base = path.resolve(target.root);
  const add = (r, childName = null) => {
    const key = normalizePathKey(r);
    if (seen.has(key)) return;
    seen.add(key);
    roots.push({
      root: r,
      source: target.kind,
      target_id: target.id,
      target_label: childName ? `${target.label} / ${childName}` : target.label,
      target_kind: target.kind,
    });
  };

  add(base, null);

  if (target.scan_children) {
    const st = safeStat(base);
    if (st && st.isDirectory()) {
      let entries = [];
      try {
        entries = fs.readdirSync(base, { withFileTypes: true });
      } catch {
        entries = [];
      }
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        if (ent.name.startsWith(".") || CHILD_SCAN_IGNORE.has(ent.name)) continue;
        const childRoot = path.join(base, ent.name);
        const childTasksDir = path.join(childRoot, ".agents", ".tasks");
        if (safeStat(childTasksDir)?.isDirectory()) {
          add(childRoot, ent.name);
        }
      }
    }
  }

  return roots;
}

/**
 * Summarize targets for UI dropdown (existence, kind, label, root).
 */
export function summarizePlatformTargets(availableTasks = [], env = process.env, activeTargetId = "all") {
  const targets = loadPlatformTargets(env);
  return targets.map((t) => {
    const shouldProbe = t.enabled !== false || t.id === activeTargetId;
    if (!shouldProbe) {
      return {
        id: t.id,
        label: t.label,
        kind: t.kind,
        root: t.root,
        scan_children: t.scan_children,
        enabled: false,
        pmo_config_dir: t.pmo_config_dir,
        exists: false,
        standby: true,
        task_count: 0,
      };
    }
    const expanded = expandTargetWorkspaceRoots(t);
    const rootKeys = new Set(expanded.map((e) => normalizePathKey(e.root)));
    const taskCount = availableTasks.filter((task) =>
      rootKeys.has(normalizePathKey(task.task_root))
    ).length;
    const exists = Boolean(safeStat(t.root)?.isDirectory());
    return {
      id: t.id,
      label: t.label,
      kind: t.kind,
      root: t.root,
      scan_children: t.scan_children,
      enabled: true,
      pmo_config_dir: t.pmo_config_dir,
      exists,
      standby: false,
      task_count: taskCount,
    };
  });
}

/**
 * Upsert or remove a target in local gitignored targets.json.
 */
export function savePlatformTarget(input, env = process.env) {
  const filePath = getTargetsFilePath(env);
  if (!filePath) {
    return { ok: false, error: "targets.json 경로가 비활성화되어 있습니다." };
  }

  const rawRoot = typeof input?.root === "string" ? input.root.trim() : "";
  if (!rawRoot || rawRoot.includes("\0")) {
    return { ok: false, error: "유효한 대상 경로(root)를 입력해 주세요." };
  }

  const kind = VALID_TARGET_KINDS.has(input?.kind)
    ? input.kind
    : inferTargetKindFromPath(rawRoot);
  const label =
    typeof input?.label === "string" && input.label.trim()
      ? input.label.trim().slice(0, 120)
      : rawRoot;
  const slug = label
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 32);
  const id =
    typeof input?.id === "string" && SAFE_TARGET_ID_RE.test(input.id.trim())
      ? input.id.trim()
      : `${kind}-${slug || Date.now().toString(36)}`;
  const pmoConfigDir =
    typeof input?.pmo_config_dir === "string" &&
    input.pmo_config_dir.trim() &&
    !input.pmo_config_dir.includes("\0")
      ? input.pmo_config_dir.trim()
      : null;

  const entry = {
    id,
    label,
    kind,
    root: rawRoot,
    scan_children: Boolean(input?.scan_children),
    pmo_config_dir: pmoConfigDir,
  };

  let existing = [];
  if (safeStat(filePath)?.isFile()) {
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
      existing = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed?.targets)
          ? parsed.targets
          : [];
    } catch {
      existing = [];
    }
  }

  const sanitized = existing
    .map((e, i) => sanitizeTargetEntry(e, i))
    .filter(Boolean);
  const idx = sanitized.findIndex((t) => t.id === entry.id);
  if (idx >= 0) {
    sanitized[idx] = entry;
  } else {
    sanitized.push(entry);
  }

  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(
    filePath,
    JSON.stringify({ schema_version: "1.0", targets: sanitized }, null, 2) + "\n",
    "utf8"
  );

  return {
    ok: true,
    target: entry,
    targets: sanitized,
    file_path: filePath,
  };
}

export function deletePlatformTarget(targetId, env = process.env) {
  const filePath = getTargetsFilePath(env);
  if (!filePath || !safeStat(filePath)?.isFile()) {
    return { ok: false, error: "targets.json 파일이 없습니다." };
  }
  if (typeof targetId !== "string" || !SAFE_TARGET_ID_RE.test(targetId.trim())) {
    return { ok: false, error: "유효하지 않은 target_id입니다." };
  }
  let existing = [];
  try {
    const parsed = JSON.parse(fs.readFileSync(filePath, "utf8"));
    existing = Array.isArray(parsed)
      ? parsed
      : Array.isArray(parsed?.targets)
        ? parsed.targets
        : [];
  } catch {
    existing = [];
  }
  const next = existing
    .map((e, i) => sanitizeTargetEntry(e, i))
    .filter((t) => t && t.id !== targetId.trim());

  fs.writeFileSync(
    filePath,
    JSON.stringify({ schema_version: "1.0", targets: next }, null, 2) + "\n",
    "utf8"
  );
  return { ok: true, removed_id: targetId.trim(), targets: next };
}
