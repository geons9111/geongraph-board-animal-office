/**
 * Read-only Live Team Roster & Skills Catalog Scanner
 * for geonGraph Dual-Mode Engineering Command Center.
 *
 * Scans:
 *  1) Live `team-roster.yml` in priority order (dynamic adapter discovery):
 *     - `<repoRoot>/90_common/devenv-ai-harness/adapters/<adapter>/team-roster.yml`
 *     - `<repoRoot>/adapters/<adapter>/team-roster.yml`
 *       (explicit `adapter` option / `HARNESS_ADAPTER` first, then non-default adapters, then `default`)
 *     - `<repoRoot>/.agents/teams/team-roster.yml`
 *  2) Live skills directory catalog (`.github/skills` or `90_common/devenv-ai-harness/skills`)
 *     via fast `readdirSync` (directories only, sorted, capped at 80).
 *
 * Strictly READ-ONLY and SMB/VM offline circuit-breaker safe.
 */
import fs from "node:fs";
import path from "node:path";
import yaml from "js-yaml";
import { formatKstTimestamp } from "./git-status.mjs";
import { isRemotePathOffline, safeStatWithCircuit } from "./targets.mjs";

const MAX_SKILLS_CATALOG = 80;
const SAFE_ADAPTER_RE = /^[A-Za-z0-9._-]+$/;

function normalizeKey(p) {
  const resolved = path.resolve(String(p));
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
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

function toStringArray(val) {
  if (!Array.isArray(val)) return [];
  return val
    .map((item) => String(item ?? "").trim())
    .filter((s) => s.length > 0);
}

function normalizeTeamEntry(raw, idx) {
  if (!raw || typeof raw !== "object") return null;
  const id = String(raw.id || `team-${idx + 1}`).trim();
  const name = String(raw.name || id).trim();
  const model = String(raw.model || "inherit").trim();
  return {
    id,
    name,
    model,
    skills: toStringArray(raw.skills),
    responsibilities: toStringArray(raw.responsibilities),
    prohibited: toStringArray(raw.prohibited),
  };
}

function discoverAdapterRosterCandidates(adaptersBaseDir, preferredAdapter) {
  if (isRemotePathOffline(adaptersBaseDir)) return [];
  const st = safeStatWithCircuit(adaptersBaseDir);
  if (!st || !st.isDirectory()) return [];

  const out = [];
  const seen = new Set();
  const pushUnique = (p) => {
    const key = normalizeKey(p);
    if (seen.has(key)) return;
    seen.add(key);
    out.push(p);
  };

  if (preferredAdapter && SAFE_ADAPTER_RE.test(preferredAdapter)) {
    pushUnique(path.join(adaptersBaseDir, preferredAdapter, "team-roster.yml"));
  }

  try {
    const entries = fs.readdirSync(adaptersBaseDir, { withFileTypes: true });
    const adapterDirs = [];
    for (const ent of entries) {
      if (!ent.name || ent.name.startsWith(".")) continue;
      let isDir = ent.isDirectory();
      if (!isDir && ent.isSymbolicLink()) {
        const targetSt = safeStatWithCircuit(path.join(adaptersBaseDir, ent.name));
        isDir = Boolean(targetSt && targetSt.isDirectory());
      }
      if (isDir) adapterDirs.push(ent.name);
    }
    // Prefer specific project adapters over "default" fallback
    adapterDirs.sort((a, b) => {
      const aDef = a.toLowerCase() === "default" ? 1 : 0;
      const bDef = b.toLowerCase() === "default" ? 1 : 0;
      if (aDef !== bDef) return aDef - bDef;
      return a.localeCompare(b);
    });
    for (const dirName of adapterDirs) {
      pushUnique(path.join(adaptersBaseDir, dirName, "team-roster.yml"));
    }
  } catch {
    // Ignore unreadable directory
  }

  return out;
}

function scanSkillsCatalog(repoRoot) {
  const candidates = [
    path.join(repoRoot, ".github", "skills"),
    path.join(repoRoot, "90_common", "devenv-ai-harness", "skills"),
  ];
  for (const dir of candidates) {
    if (isRemotePathOffline(dir)) continue;
    const st = safeStatWithCircuit(dir);
    if (!st || !st.isDirectory()) continue;
    try {
      const entries = fs.readdirSync(dir, { withFileTypes: true });
      const names = [];
      for (const ent of entries) {
        if (!ent.name || ent.name.startsWith(".")) continue;
        let isDir = ent.isDirectory();
        if (!isDir && ent.isSymbolicLink()) {
          const targetSt = safeStatWithCircuit(path.join(dir, ent.name));
          isDir = Boolean(targetSt && targetSt.isDirectory());
        }
        if (isDir) {
          names.push(ent.name);
        }
      }
      names.sort((a, b) => a.localeCompare(b));
      if (names.length > 0) {
        return names.slice(0, MAX_SKILLS_CATALOG);
      }
    } catch {
      // Try next fallback candidate
    }
  }
  return [];
}

/**
 * Collect live team-roster.yml and skills catalog from repoRoot.
 */
export function collectLiveRosterSnapshot(
  repoRoot,
  { allowedRoots = null, adapter = null, now = new Date() } = {}
) {
  const checkedAt = formatKstTimestamp(now);
  if (!repoRoot || typeof repoRoot !== "string" || !repoRoot.trim()) {
    return {
      ok: true,
      source_mode: "empty",
      repo_root: null,
      roster_path: null,
      version: null,
      teams: [],
      skills_catalog: [],
      checked_at: checkedAt,
    };
  }

  const resolved = path.resolve(repoRoot.trim());
  if (allowedRoots && !isWithinAllowedRoots(resolved, allowedRoots)) {
    return {
      ok: false,
      forbidden: true,
      source_mode: "empty",
      repo_root: resolved,
      roster_path: null,
      version: null,
      teams: [],
      skills_catalog: [],
      checked_at: checkedAt,
      error: `허용된 워크스페이스 외부 경로는 팀 편성 조회가 차단됩니다: ${resolved}`,
    };
  }

  if (isRemotePathOffline(resolved)) {
    return {
      ok: true,
      offline: true,
      source_mode: "empty",
      repo_root: resolved,
      roster_path: null,
      version: null,
      teams: [],
      skills_catalog: [],
      checked_at: checkedAt,
      error: "원격 볼륨/VM 오프라인 (자동 스킵)",
    };
  }

  const preferredAdapter =
    (typeof adapter === "string" && adapter.trim()) ||
    (typeof process.env.HARNESS_ADAPTER === "string" && process.env.HARNESS_ADAPTER.trim()) ||
    null;

  const rosterCandidates = [
    ...discoverAdapterRosterCandidates(
      path.join(resolved, "90_common", "devenv-ai-harness", "adapters"),
      preferredAdapter
    ),
    ...discoverAdapterRosterCandidates(path.join(resolved, "adapters"), preferredAdapter),
    path.join(resolved, ".agents", "teams", "team-roster.yml"),
  ];

  let foundPath = null;
  let version = null;
  let teams = [];

  for (const cand of rosterCandidates) {
    if (isRemotePathOffline(cand)) continue;
    const st = safeStatWithCircuit(cand);
    if (!st || !st.isFile()) continue;
    try {
      const raw = fs.readFileSync(cand, "utf8");
      const parsed = yaml.load(raw);
      if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
        foundPath = cand;
        version = parsed.version !== undefined && parsed.version !== null ? String(parsed.version) : null;
        if (Array.isArray(parsed.teams)) {
          teams = parsed.teams.map(normalizeTeamEntry).filter(Boolean);
        }
        break;
      }
    } catch {
      // Ignore malformed candidate and continue
    }
  }

  const skillsCatalog = scanSkillsCatalog(resolved);
  const sourceMode = teams.length > 0 || skillsCatalog.length > 0 ? "live" : "empty";

  return {
    ok: true,
    source_mode: sourceMode,
    repo_root: resolved,
    roster_path: foundPath,
    version,
    teams,
    skills_catalog: skillsCatalog,
    checked_at: checkedAt,
  };
}
