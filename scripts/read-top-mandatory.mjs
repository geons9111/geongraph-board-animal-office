#!/usr/bin/env node
/**
 * Fast (<100ms) CLI helper to read the geonGraph top-of-board mandatory section
 * (checked_at_kst, PM session health, mandatory rules, board absolute rules).
 *
 * Avoids loading MCP SDK / zod so cold-start execution stays lightweight.
 *
 * Usage:
 *   node scripts/read-top-mandatory.mjs [--conversation-id <id>] [--task-root <path>] [--task-id <id>] [--json]
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import yaml from "js-yaml";
import {
  buildTopMandatory,
  formatTopMandatoryHeader,
} from "../server/top-mandatory.mjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PLUGIN_ROOT = path.resolve(__dirname, "..");
const SAFE_ID_RE = /^[A-Za-z0-9._-]+$/;

function hydrateEnvFromMcpConfig() {
  try {
    const cfgPath = path.join(PLUGIN_ROOT, "mcp_config.json");
    if (!fs.existsSync(cfgPath)) return;
    const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
    const envDefaults = cfg?.mcpServers?.["geongraph-board"]?.env || {};
    for (const [k, v] of Object.entries(envDefaults)) {
      if (process.env[k] === undefined && typeof v === "string") {
        process.env[k] = v;
      }
    }
  } catch {
    // Ignore config read errors; fall back to defaults
  }
}

function parseArgs(argv) {
  const opts = { json: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--json") {
      opts.json = true;
    } else if (a === "--conversation-id" && argv[i + 1]) {
      opts.conversation_id = argv[++i];
    } else if (a === "--task-root" && argv[i + 1]) {
      opts.task_root = argv[++i];
    } else if (a === "--task-id" && argv[i + 1]) {
      opts.task_id = argv[++i];
    }
  }
  return opts;
}

function loadBoardRulesFast(opts) {
  const boards = [];
  try {
    const roots = [
      opts.task_root,
      process.env.HARNESS_TASK_ROOT,
      process.env.HARNESS_WINDOWS_ROOT,
      process.env.HARNESS_FALLBACK_ROOT,
      process.env.HARNESS_FIXTURE_ROOT,
    ].filter((r) => typeof r === "string" && r.trim());

    let taskDir = null;
    for (const rawRoot of roots) {
      const root = path.resolve(rawRoot.trim());
      const tasksDir = path.join(root, ".agents", ".tasks");
      if (!fs.existsSync(tasksDir)) continue;
      if (opts.task_id && SAFE_ID_RE.test(opts.task_id)) {
        const cand = path.join(tasksDir, opts.task_id);
        if (fs.existsSync(cand)) {
          taskDir = cand;
          break;
        }
      }
      const names = fs
        .readdirSync(tasksDir, { withFileTypes: true })
        .filter((e) => e.isDirectory() && SAFE_ID_RE.test(e.name))
        .map((e) => e.name)
        .sort((a, b) => b.localeCompare(a));
      if (names.length > 0) {
        taskDir = path.join(tasksDir, names[0]);
        break;
      }
    }

    if (taskDir) {
      const asgRoot = path.join(taskDir, "assignments");
      if (fs.existsSync(asgRoot)) {
        for (const ent of fs.readdirSync(asgRoot, { withFileTypes: true })) {
          if (!ent.isDirectory()) continue;
          const bp = path.join(asgRoot, ent.name, "board.yml");
          if (!fs.existsSync(bp)) continue;
          const doc = yaml.load(fs.readFileSync(bp, "utf8"));
          if (doc && typeof doc === "object" && doc.absolute_rules_ref) {
            boards.push({ absolute_rules_ref: doc.absolute_rules_ref });
          }
        }
      }
    }
  } catch {
    // Graceful fallback
  }
  return boards;
}

function run() {
  hydrateEnvFromMcpConfig();
  const opts = parseArgs(process.argv.slice(2));
  const boards = loadBoardRulesFast(opts);
  const tm = buildTopMandatory({
    boards,
    conversationId: opts.conversation_id,
  });

  if (opts.json) {
    process.stdout.write(JSON.stringify(tm, null, 2) + "\n");
    return;
  }

  const h = tm.pm_health || {};
  const lines = [
    formatTopMandatoryHeader(tm),
    "---",
    `세션 ID: ${h.conversation_id || "-"} | 최종 기록(UTC): ${h.transcript_mtime || "-"} | 추정 토큰: ~${h.estimated_tokens ?? 0} (${h.estimated_tokens_note || "estimate"})`,
    "필수 절대 규칙:",
    ...tm.pm_mandatory_rules.map((r, idx) => `  ${idx + 1}. ${r}`),
  ];

  const bar = tm.board_absolute_rules || {};
  if (Array.isArray(bar.prohibited_summary) && bar.prohibited_summary.length > 0) {
    lines.push("보드 절대 금지 요약:");
    for (const p of bar.prohibited_summary) {
      lines.push(`  - ${p}`);
    }
  }
  if (Array.isArray(bar.requirements_docs) && bar.requirements_docs.length > 0) {
    lines.push(`요구사항 문서 참조: ${bar.requirements_docs.join(", ")}`);
  }
  if (Array.isArray(bar.harness_readme_commits) && bar.harness_readme_commits.length > 0) {
    lines.push(`README 기준 커밋: ${bar.harness_readme_commits.join(", ")}`);
  }

  process.stdout.write(lines.join("\n") + "\n");
}

try {
  run();
} catch (err) {
  console.error("[read-top-mandatory] Failed:", err);
  process.exit(1);
}
