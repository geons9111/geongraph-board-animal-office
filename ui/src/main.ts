import {
  App,
  applyDocumentTheme,
  applyHostStyleVariables,
  type McpUiHostCapabilities,
  type McpUiHostContext,
} from "@modelcontextprotocol/ext-apps";
import { z } from "zod/v4";
import {
  createInitialVillageUiState,
  renderVillageSection,
  renderWorkQueueDrawer,
  renderWorkQueueInlineControls,
  type AvailableTaskItem,
  type VillageFilePreview,
  type VillageSnapshot,
  type VillageUiState,
  type WorkQueue,
} from "./village";
import {
  createInitialPmBoardUiState,
  renderGitTab,
  renderRosterTab,
  SAMPLE_PM_BOARD_DATA,
  type LiveGitStatusPayload,
  type PmBoardUiState,
} from "./pm-board";
import { renderWikiTab } from "./wiki-view";
import {
  createInitialCommandCenterUiState,
  renderCommandCenterView,
  type CommandCenterUiState,
  type GitDiffUiState,
  type LiveGitDiffPayload,
  type LiveRosterSnapshot,
} from "./command-center";

type AvailableTask = AvailableTaskItem;

interface Divergence {
  step_id: string;
  declared: string;
  observed: string;
  severity?: string;
  reason: string;
}

interface BoardSnapshot {
  assignment_id: string;
  leader_skill: string;
  objective: string;
  write_scope: string[];
  status: string;
  plan_version: number;
  runs_used: number;
  max_runs: number;
  active_run_id: string | null;
  latest_run_id: string | null;
  no_progress_streak: number;
  board_present: boolean;
  board_file_uri: string | null;
  absolute_rules_ref: {
    harness_readme_commit?: string;
    requirements_doc?: string;
    prohibited_summary?: string[];
  };
  declared_plan: {
    plan_version?: number;
    updated_at?: string | null;
    items: Array<Record<string, unknown>>;
  };
  observed_actuals: {
    updated_by?: string;
    updated_at?: string | null;
    items: Array<Record<string, unknown>>;
  };
  issues: Array<Record<string, unknown>>;
  divergences: Divergence[];
}

interface BoardEvent {
  seq?: number;
  ts?: string;
  timestamp?: string;
  event_type?: string;
  severity?: string;
  summary?: string;
  assignment_id?: string | null;
  run_id?: string | null;
  evidence_ref?: string | null;
}

interface PmHealth {
  level: "ok" | "warn" | "critical" | "unknown" | string;
  message: string;
  conversation_id: string | null;
  step_count: number;
  size_bytes: number;
  size_kb: number;
  estimated_tokens: number;
  estimated_tokens_note?: string;
  transcript_mtime: string | null;
}

interface TopMandatory {
  checked_at_utc: string;
  checked_at_kst: string;
  pm_health: PmHealth;
  pm_mandatory_rules: string[];
  board_absolute_rules: {
    prohibited_summary: string[];
    harness_readme_commits: string[];
    requirements_docs: string[];
  };
}

interface PlatformTarget {
  id: string;
  label: string;
  kind: "linux_vm" | "wsl2" | "windows" | "fixture" | "fallback" | string;
  root: string;
  scan_children: boolean;
  enabled?: boolean;
  standby?: boolean;
  pmo_config_dir?: string | null;
  exists: boolean;
  task_count: number;
}

interface Snapshot {
  generated_at: string;
  top_mandatory?: TopMandatory;
  task_root: string | null;
  task_id: string | null;
  active_target_id?: string;
  platform_targets?: PlatformTarget[];
  origin_kind?: string;
  origin_label?: string;
  wsl_distro?: string | null;
  available_tasks: AvailableTask[];
  work_queue?: WorkQueue;
  village?: VillageSnapshot;
  git_status?: LiveGitStatusPayload | null;
  live_roster?: LiveRosterSnapshot | null;
  task_request: Record<string, unknown>;
  status: Record<string, unknown>;
  boards: BoardSnapshot[];
  anomaly_counts: Record<string, number>;
  events: BoardEvent[];
  events_total: number;
  file_uris: {
    status_yml: string | null;
    task_request_yml: string | null;
    events_jsonl: string | null;
    boards: Record<string, string>;
  };
  error?: string;
}

interface SubmitResult {
  ok: boolean;
  command_outcome?: string;
  exit_code?: number;
  published_path?: string | null;
  reason?: string | null;
  warnings?: string[];
  lease_epoch?: number | null;
  dispatched?: boolean;
  dry_run: boolean;
  written: boolean;
  command_id: string;
  target_path: string;
  target_file_uri?: string;
  yaml_preview: string;
  pmo_cli_hint: string;
}

const ANOMALY_META: Array<[string, string, string]> = [
  ["plan_delayed", "계획 지연", "planned_end 초과"],
  ["report_missing", "보고 누락", "handoff/result 미존재"],
  ["process_exited", "프로세스 이탈", "실행 PID 소실"],
  ["no_progress", "무진전 (3창)", "3창 연속 진행 없음"],
  ["unobservable", "관측 불능", "PID/하트비트 불가"],
];

const ANOMALY_SET = new Set(ANOMALY_META.map(([k]) => k));
const PM_EVENT_SET = new Set([
  "handover",
  "pm_command_accepted",
  "pm_command_rejected",
  "gate3_executed",
  "task_completed",
  "task_aborted",
  "rerun_approved",
]);
const ACTIVE_BOARD_STATUSES = new Set([
  "assigned",
  "planning",
  "running",
  "verifying",
  "escalated",
]);

const ToggleAuxPaneResultSchema = z
  .object({
    isError: z.boolean().optional(),
  })
  .passthrough();

const POLL_INTERVAL_MS = 3000;
const POLL_INTERVAL_SEC = 3;

function detectWebBridgeMode(): boolean {
  if (typeof document !== "undefined" && document.querySelector('meta[name="geongraph-transport"][content="web-bridge"]')) {
    return true;
  }
  if (typeof window !== "undefined") {
    const proto = window.location.protocol;
    const host = window.location.hostname;
    if (
      (proto === "http:" || proto === "https:") &&
      (host === "127.0.0.1" || host === "localhost") &&
      window.parent === window
    ) {
      return true;
    }
  }
  return false;
}

const app = new App({ name: "geonGraph Board", version: "1.2.0" }, {});

const state = {
  transportMode: "mcp" as "mcp" | "web-bridge",
  snapshot: null as Snapshot | null,
  selectedTargetId: "all" as string,
  customTargetOpen: false,
  customTargetKind: "linux_vm" as "linux_vm" | "wsl2" | "windows" | "fixture",
  customTargetLabel: "",
  customTargetRoot: "",
  customTargetPmoDir: "",
  customTargetScanChildren: true,
  customTargetBusy: false,
  hostCaps: undefined as McpUiHostCapabilities | undefined,
  loading: true,
  refreshing: false,
  autoPoll: true,
  pollTimer: null as number | null,
  activeTab: "command" as
    | "command"
    | "village"
    | "all"
    | "pm"
    | "leaders"
    | "watch"
    | "intervene"
    | "git"
    | "roster"
    | "wiki",
  activeWikiPage: "Operations-Commands" as string,
  liveGitStatus: null as LiveGitStatusPayload | null,
  gitStatusLoading: false,
  gitStatusError: null as string | null,
  ccUi: createInitialCommandCenterUiState() as CommandCenterUiState,
  gitDiffState: {
    selectedRepo: null,
    loading: false,
    payload: null,
    error: null,
  } as GitDiffUiState,
  sidebarCollapsed: false,
  rulesExpanded: false,
  villageUi: createInitialVillageUiState() as VillageUiState,
  pmBoardUi: createInitialPmBoardUiState() as PmBoardUiState,
  leaderFilter: "all" as "all" | "diverged" | "active" | "completed",
  leaderSearch: "",
  partitionOpen: new Map<string, boolean>(),
  eventFilter: "all" as "all" | "alert" | "watch" | "pm",
  form: {
    action: "approve_rerun" as "handover" | "approve_rerun" | "abort_task",
    targetAssignmentId: "ASG-01",
    targetStepId: "STEP-01",
    senderClient: "antigravity" as "antigravity" | "github_copilot",
    senderId: "session-001",
    reason: "",
  },
  confirmWriteArmed: false,
  submitBusy: false,
  lastSubmit: null as SubmitResult | null,
  lastSubmitError: null as string | null,
  toast: null as { message: string; kind: "info" | "ok" | "err" } | null,
  toastTimer: null as number | null,
};

function esc(v: unknown): string {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function getEventTimestamp(ev: BoardEvent): string {
  return String(ev.ts || ev.timestamp || "");
}

function getOriginMeta(snap: Snapshot): { kind: string; label: string; cls: string } {
  if (snap.origin_kind && snap.origin_label) {
    if (snap.origin_kind === "wsl2_live" || snap.origin_kind === "linux_vm_live") {
      return { kind: snap.origin_kind, label: snap.origin_label, cls: "source-pill source-wsl2-live" };
    }
    if (snap.origin_kind === "wsl2_fixture") {
      return { kind: snap.origin_kind, label: snap.origin_label, cls: "source-pill source-wsl2-fixture" };
    }
    if (snap.origin_kind === "windows_local") {
      return { kind: snap.origin_kind, label: snap.origin_label, cls: "source-pill source-windows-local" };
    }
    if (snap.origin_kind === "demo_fallback") {
      return { kind: snap.origin_kind, label: snap.origin_label, cls: "source-pill source-demo" };
    }
    return { kind: snap.origin_kind, label: snap.origin_label, cls: "source-pill source-local" };
  }
  const root = String(snap.task_root || "");
  if (/^\\\\wsl(?:\.localhost|\$)\\([^\\]+)\\/i.test(root)) {
    const distro = root.match(/^\\\\wsl(?:\.localhost|\$)\\([^\\]+)\\/i)?.[1] || "Ubuntu-24.04";
    if (/[\\/]tests[\\/]fixtures[\\/]/i.test(root)) {
      return { kind: "wsl2_fixture", label: `WSL2 Fixture (${distro})`, cls: "source-pill source-wsl2-fixture" };
    }
    return { kind: "wsl2_live", label: `WSL2 Live (${distro})`, cls: "source-pill source-wsl2-live" };
  }
  if (/demo_task/i.test(root)) {
    return { kind: "demo_fallback", label: "Demo Fallback", cls: "source-pill source-demo" };
  }
  if (/^[a-z]:[\\/]/i.test(root)) {
    return { kind: "windows_local", label: "Windows Local", cls: "source-pill source-windows-local" };
  }
  return { kind: "local", label: "Local Workspace", cls: "source-pill source-local" };
}

function getFirstStepId(b: BoardSnapshot): string {
  const declFirst = b.declared_plan?.items?.[0]?.step_id;
  if (typeof declFirst === "string" && declFirst.trim()) return declFirst.trim();
  const obsFirst = b.observed_actuals?.items?.[0]?.step_id;
  if (typeof obsFirst === "string" && obsFirst.trim()) return obsFirst.trim();
  return "STEP-01";
}

function isPartitionOpen(key: string, defaultOpen: boolean): boolean {
  const saved = state.partitionOpen.get(key);
  return saved === undefined ? defaultOpen : saved;
}

function showToast(message: string, kind: "info" | "ok" | "err" = "info"): void {
  state.toast = { message, kind };
  if (state.toastTimer !== null) {
    window.clearTimeout(state.toastTimer);
  }
  state.toastTimer = window.setTimeout(() => {
    state.toast = null;
    renderToastOnly();
  }, 4200);
  renderToastOnly();
}

function renderToastOnly(): void {
  const existing = document.getElementById("gg-toast");
  if (!state.toast) {
    existing?.remove();
    return;
  }
  const el = existing || document.createElement("div");
  el.id = "gg-toast";
  el.className = `toast ${state.toast.kind}`;
  el.textContent = state.toast.message;
  if (!existing) {
    document.body.appendChild(el);
  }
}

async function copyTextSafe(text: string, label: string): Promise<void> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === "function") {
      await navigator.clipboard.writeText(text);
      showToast(`${label} 클립보드에 복사했습니다.`, "ok");
      return;
    }
  } catch {
    // Fall back to execCommand below
  }
  try {
    const ta = document.createElement("textarea");
    ta.value = text;
    ta.setAttribute("readonly", "true");
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    if (ok) {
      showToast(`${label} 클립보드에 복사했습니다.`, "ok");
      return;
    }
  } catch {
    // ignore
  }
  showToast("자동 복사가 차단되었습니다. 텍스트를 직접 선택해 복사하세요.", "err");
}

function applyHostContext(ctx?: McpUiHostContext): void {
  document.documentElement.setAttribute("data-theme", "dark");
  if (!ctx) return;
  applyDocumentTheme("dark");
  if (ctx.styles?.variables) {
    applyHostStyleVariables(ctx.styles.variables);
  }
}

function statusBadge(raw: unknown): string {
  const s = String(raw || "unknown");
  let cls = "badge";
  if (["passed", "pass", "completed", "verified_closed", "accepted", "published_only", "dry_run_preview"].includes(s)) {
    cls = "badge badge-ok";
  } else if (
    [
      "failed",
      "fail",
      "error",
      "aborted",
      "stopped",
      "rejected",
      "runtime_error",
      "validation_error",
      "conflict_refused",
      "boundary_rejected",
      "escalated",
      "unobservable",
    ].includes(s)
  ) {
    cls = "badge badge-err";
  } else if (
    [
      "running",
      "stale",
      "duplicate_ignored",
      "verifying",
      "in_progress",
      "submitted",
      "pending_rerun",
      "timed_out",
      "waiting_human",
      "paused_budget",
      "paused_improvement",
      "open",
    ].includes(s)
  ) {
    cls = "badge badge-warn";
  }
  return `<span class="${cls}">${esc(s)}</span>`;
}

function budgetMeter(label: string, usedRaw: unknown, limitRaw: unknown): string {
  const used = Number(usedRaw || 0);
  const limit = Number(limitRaw || 0);
  const safeLimit = Math.max(1, limit || 1);
  const pct = Math.min(100, Math.round((used / safeLimit) * 100));
  const fillCls = pct >= 90 ? "meter-fill err" : pct >= 70 ? "meter-fill warn" : "meter-fill";
  return `
    <div class="subcard">
      <div class="row-between tiny">
        <span class="muted">${esc(label)}</span>
        <span class="mono"><strong>${used}</strong> / ${limit}</span>
      </div>
      <div class="meter-track"><div class="${fillCls}" style="width:${pct}%"></div></div>
    </div>
  `;
}

function syncFormDefaultsFromSnapshot(snap: Snapshot): void {
  const firstBoard = snap.boards?.[0];
  if (firstBoard) {
    const validIds = new Set(snap.boards.map((b) => b.assignment_id));
    if (!validIds.has(state.form.targetAssignmentId)) {
      state.form.targetAssignmentId = firstBoard.assignment_id;
    }
    const firstStep = getFirstStepId(firstBoard);
    if (!state.form.targetStepId) {
      state.form.targetStepId = firstStep;
    }
  }
  const lease = (snap.status?.pm_lease || {}) as Record<string, unknown>;
  if (typeof lease.holder_session_id === "string" && lease.holder_session_id) {
    if (state.form.senderId === "session-001") {
      state.form.senderId = lease.holder_session_id;
    }
  }
  if (lease.holder_client === "antigravity" || lease.holder_client === "github_copilot") {
    state.form.senderClient = lease.holder_client;
  }
}

function maybeAutoOpenFirstDirtyDiff(): void {
  if (state.activeTab !== "command") return;
  if (state.gitDiffState.selectedRepo || state.gitDiffState.loading) return;
  const effectiveGit = state.liveGitStatus || state.snapshot?.git_status || null;
  if (!effectiveGit?.ok || !Array.isArray(effectiveGit.repositories)) return;
  const firstDirty = effectiveGit.repositories.find(
    (r) => r.tree_state === "dirty" || r.tree_state === "conflict"
  );
  if (firstDirty?.name) {
    void handleReadGitDiff(firstDirty.name);
  }
}

function ingestToolResult(result: {
  structuredContent?: unknown;
  isError?: boolean;
  content?: Array<{ type?: string; text?: string }>;
}): void {
  state.loading = false;
  state.refreshing = false;
  if (result?.structuredContent && typeof result.structuredContent === "object") {
    const snap = result.structuredContent as Snapshot;
    state.snapshot = snap;
    syncFormDefaultsFromSnapshot(snap);
    if (snap.git_status) {
      const incoming = snap.git_status;
      if (incoming.ok && incoming.source_mode === "live") {
        const prevMs = state.liveGitStatus?.checked_at_ms || 0;
        const nextMs = incoming.checked_at_ms || 0;
        const fpChanged =
          Boolean(incoming.commit_fingerprint) &&
          incoming.commit_fingerprint !== state.liveGitStatus?.commit_fingerprint;
        if (!state.liveGitStatus || state.liveGitStatus.source_mode !== "live" || nextMs > prevMs || fpChanged) {
          state.liveGitStatus = incoming;
          state.gitStatusError = null;
          if (incoming.commit_detected) {
            const label =
              incoming.refresh_trigger === "pmo_snapshot"
                ? "PMO 커밋 스냅샷으로 Git 상태를 자동 갱신했습니다."
                : "새 커밋 감지: Git 상태를 자동 갱신했습니다.";
            showToast(label, "ok");
          }
        }
      } else if (!state.liveGitStatus || state.liveGitStatus.source_mode !== "live") {
        state.liveGitStatus = incoming;
      }
    }
  } else if (result?.isError) {
    const msg = result.content?.map((c) => c.text).filter(Boolean).join(" ") || "도구 실행 오류";
    showToast(msg, "err");
  }
  render();
  maybeAutoOpenFirstDirtyDiff();
}

async function refreshBoard(
  targetRoot?: string,
  targetTaskId?: string,
  silent = false,
  targetIdOverride?: string
): Promise<void> {
  if (state.refreshing) return;
  state.refreshing = true;
  if (!silent) render();
  try {
    const activeTargetId = targetIdOverride ?? state.selectedTargetId ?? "all";
    const root = targetRoot !== undefined ? targetRoot : targetIdOverride ? undefined : state.snapshot?.task_root ?? undefined;
    const tid = targetTaskId !== undefined ? targetTaskId : targetIdOverride ? undefined : state.snapshot?.task_id ?? undefined;

    if (state.transportMode === "web-bridge") {
      const qs = new URLSearchParams();
      if (activeTargetId && activeTargetId !== "all") qs.set("target_id", activeTargetId);
      if (root) qs.set("task_root", root);
      if (tid) qs.set("task_id", tid);
      const url = qs.toString() ? `/api/snapshot?${qs.toString()}` : "/api/snapshot";
      const resp = await fetch(url, { cache: "no-store" });
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const snap = (await resp.json()) as Snapshot;
      if (snap.active_target_id) state.selectedTargetId = snap.active_target_id;
      ingestToolResult({ structuredContent: snap });
      if (!silent) {
        showToast("상황판 데이터를 새로고침했습니다.", "ok");
      }
      return;
    }

    const args: Record<string, string> = {};
    if (activeTargetId && activeTargetId !== "all") args.target_id = activeTargetId;
    if (root) args.task_root = root;
    if (tid) args.task_id = tid;
    const res = await app.callServerTool({
      name: "app_refresh_board",
      arguments: args,
    });
    ingestToolResult(
      res as { structuredContent?: unknown; isError?: boolean; content?: Array<{ type?: string; text?: string }> }
    );
    if (!silent) {
      showToast("상황판 데이터를 새로고침했습니다.", "ok");
    }
  } catch (err) {
    state.refreshing = false;
    if (!silent) {
      showToast(`새로고침 실패: ${err instanceof Error ? err.message : String(err)}`, "err");
    }
    render();
  }
}

async function handleApplyCustomTarget(): Promise<void> {
  const rootPath = state.customTargetRoot.trim();
  if (!rootPath) {
    showToast("탐색할 경로(예: Y:\\workspace\\..., \\\\wsl.localhost\\..., C:\\work)를 입력해 주세요.", "err");
    return;
  }
  if (state.transportMode === "web-bridge") {
    state.customTargetBusy = true;
    render();
    try {
      const resp = await fetch("/api/targets", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-GeonGraph-Client": "web-bridge",
        },
        body: JSON.stringify({
          kind: state.customTargetKind,
          label: state.customTargetLabel.trim() || rootPath,
          root: rootPath,
          pmo_config_dir: state.customTargetPmoDir.trim() || null,
          scan_children: state.customTargetScanChildren,
        }),
      });
      const data = (await resp.json()) as { ok?: boolean; error?: string; target?: { id: string } };
      state.customTargetBusy = false;
      if (!resp.ok || !data.ok) {
        showToast(data.error || `HTTP ${resp.status}`, "err");
        render();
        return;
      }
      const newId = data.target?.id || "all";
      state.selectedTargetId = newId;
      state.customTargetOpen = false;
      showToast(`플랫폼 대상이 등록되었습니다: ${rootPath}`, "ok");
      await refreshBoard(undefined, undefined, true, newId);
    } catch (err) {
      state.customTargetBusy = false;
      showToast(`대상 등록 오류: ${err instanceof Error ? err.message : String(err)}`, "err");
      render();
    }
    return;
  }

  state.customTargetOpen = false;
  state.selectedTargetId = "all";
  await refreshBoard(rootPath, undefined, false, "all");
}

async function handleReadGitStatus(force = true): Promise<void> {
  if (state.gitStatusLoading) return;
  state.gitStatusLoading = true;
  state.gitStatusError = null;
  render();
  try {
    const preferredRoot =
      state.liveGitStatus?.repo_root ||
      state.snapshot?.git_status?.repo_root ||
      state.snapshot?.task_root ||
      undefined;

    if (state.transportMode === "web-bridge") {
      const qs = new URLSearchParams();
      if (force) qs.set("force", "1");
      if (preferredRoot) qs.set("repo_root", preferredRoot);
      const resp = await fetch(`/api/git-status?${qs.toString()}`, { cache: "no-store" });
      const data = (await resp.json()) as LiveGitStatusPayload;
      state.gitStatusLoading = false;
      if (!resp.ok || !data.ok) {
        state.gitStatusError = data.error || `HTTP ${resp.status}`;
        showToast(`Git 상태 조회 실패: ${state.gitStatusError}`, "err");
      } else {
        state.liveGitStatus = data;
        showToast(
          `Git 상태 실측 완료 (${data.repositories?.length ?? 0}개 리포지토리 · ${data.checked_at || ""})`,
          "ok"
        );
      }
      render();
      return;
    }

    const args: Record<string, unknown> = { force };
    if (preferredRoot) args.repo_root = preferredRoot;
    const res = await app.callServerTool({
      name: "app_read_git_status",
      arguments: args,
    });
    state.gitStatusLoading = false;
    if (res.isError) {
      const msg = (res.content || [])
        .map((c) => ("text" in c && typeof c.text === "string" ? c.text : ""))
        .filter(Boolean)
        .join(" ");
      state.gitStatusError = msg || "Git 상태 조회 실패";
      showToast(state.gitStatusError, "err");
    } else if (res.structuredContent && typeof res.structuredContent === "object") {
      const data = res.structuredContent as unknown as LiveGitStatusPayload;
      state.liveGitStatus = data;
      showToast(`Git 상태 실측 완료 (${data.repositories?.length ?? 0}개 리포지토리)`, "ok");
    }
    render();
  } catch (err) {
    state.gitStatusLoading = false;
    state.gitStatusError = err instanceof Error ? err.message : String(err);
    showToast(`Git 상태 조회 오류: ${state.gitStatusError}`, "err");
    render();
  }
}

async function handleReadGitDiff(repoName: string): Promise<void> {
  const targetName = (repoName || ". (super)").trim();
  state.gitDiffState = {
    selectedRepo: targetName,
    loading: true,
    payload: null,
    error: null,
  };
  render();

  try {
    const preferredRoot =
      state.liveGitStatus?.repo_root ||
      state.snapshot?.git_status?.repo_root ||
      state.snapshot?.task_root ||
      undefined;

    if (state.transportMode === "web-bridge") {
      const qs = new URLSearchParams();
      qs.set("repo_name", targetName);
      if (preferredRoot) qs.set("repo_root", preferredRoot);
      const resp = await fetch(`/api/git-diff?${qs.toString()}`, { cache: "no-store" });
      const data = (await resp.json()) as LiveGitDiffPayload;
      if (!resp.ok || !data.ok) {
        state.gitDiffState = {
          selectedRepo: targetName,
          loading: false,
          payload: null,
          error: data.error || `HTTP ${resp.status}`,
        };
        showToast(`Git Diff 조회 실패: ${state.gitDiffState.error}`, "err");
      } else {
        state.gitDiffState = {
          selectedRepo: targetName,
          loading: false,
          payload: data,
          error: null,
        };
      }
      render();
      return;
    }

    const args: Record<string, unknown> = { repo_name: targetName };
    if (preferredRoot) args.repo_root = preferredRoot;
    const res = await app.callServerTool({
      name: "app_read_git_diff",
      arguments: args,
    });
    if (res.isError) {
      const msg = (res.content || [])
        .map((c) => ("text" in c && typeof c.text === "string" ? c.text : ""))
        .filter(Boolean)
        .join(" ");
      state.gitDiffState = {
        selectedRepo: targetName,
        loading: false,
        payload: null,
        error: msg || "Git Diff 조회 실패",
      };
      showToast(state.gitDiffState.error || "Git Diff 조회 실패", "err");
    } else if (res.structuredContent && typeof res.structuredContent === "object") {
      state.gitDiffState = {
        selectedRepo: targetName,
        loading: false,
        payload: res.structuredContent as unknown as LiveGitDiffPayload,
        error: null,
      };
    } else {
      state.gitDiffState = {
        selectedRepo: targetName,
        loading: false,
        payload: null,
        error: "빈 응답이 반환되었습니다.",
      };
    }
    render();
  } catch (err) {
    state.gitDiffState = {
      selectedRepo: targetName,
      loading: false,
      payload: null,
      error: err instanceof Error ? err.message : String(err),
    };
    showToast(`Git Diff 조회 오류: ${state.gitDiffState.error}`, "err");
    render();
  }
}

async function previewVillageFile(filePath: string): Promise<void> {
  if (!filePath) return;
  state.villageUi.filePreviewLoading = true;
  state.villageUi.filePreview = null;
  render();
  try {
    if (state.transportMode === "web-bridge") {
      const resp = await fetch(`/api/file?path=${encodeURIComponent(filePath)}`, { cache: "no-store" });
      const data = (await resp.json()) as VillageFilePreview;
      state.villageUi.filePreviewLoading = false;
      state.villageUi.filePreview = data;
      render();
      return;
    }

    const res = await app.callServerTool({
      name: "app_read_village_file",
      arguments: { file_path: filePath },
    });
    state.villageUi.filePreviewLoading = false;
    if (res.structuredContent && typeof res.structuredContent === "object") {
      state.villageUi.filePreview = res.structuredContent as unknown as VillageFilePreview;
    } else if (res.isError) {
      const msg = (res.content || [])
        .map((c) => ("text" in c && typeof c.text === "string" ? c.text : ""))
        .filter(Boolean)
        .join(" ");
      state.villageUi.filePreview = { ok: false, error: msg || "미리보기 실패" };
    }
    render();
  } catch (err) {
    state.villageUi.filePreviewLoading = false;
    state.villageUi.filePreview = {
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    };
    render();
  }
}

function startPollInterval(): void {
  if (state.pollTimer !== null) {
    window.clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
  if (!state.autoPoll) return;
  state.pollTimer = window.setInterval(() => {
    if (typeof document !== "undefined" && document.hidden) return;
    void refreshBoard(undefined, undefined, true);
  }, POLL_INTERVAL_MS);
}

function setAutoPoll(enabled: boolean, notify = true): void {
  state.autoPoll = enabled;
  startPollInterval();
  if (notify) {
    if (enabled) {
      showToast(`${POLL_INTERVAL_SEC}초 실시간 자동 갱신이 활성화되었습니다.`, "info");
    } else {
      showToast("실시간 자동 갱신을 중지했습니다.", "info");
    }
  }
  render();
}

async function openFileInAuxPane(uri: string | null | undefined, label: string): Promise<void> {
  if (state.transportMode === "web-bridge") {
    showToast("브라우저 모드에서는 디렉토리 트리의 파일 미리보기를 이용해 주세요.", "info");
    return;
  }
  if (!uri) {
    showToast(`${label} 파일이 존재하지 않습니다.`, "err");
    return;
  }
  try {
    const res = await app.request(
      {
        method: "com.google.antigravity/toggle-aux-pane",
        params: { tabType: "fileView", uri },
      } as never,
      ToggleAuxPaneResultSchema
    );
    if (res?.isError) {
      showToast(`${label} 열기 실패 (전역 뷰이거나 파일 URI를 열 수 없습니다).`, "err");
    } else {
      showToast(`${label} 파일을 보조 패널에서 열었습니다.`, "ok");
    }
  } catch (err: unknown) {
    const code = (err as { code?: number })?.code;
    if (code === -32601) {
      showToast("현재 호스트는 보조 패널 파일 열기(-32601)를 지원하지 않습니다.", "err");
    } else {
      showToast(`파일 열기 오류: ${err instanceof Error ? err.message : String(err)}`, "err");
    }
  }
}

function buildContextMarkdown(snap: Snapshot): string {
  const st = (snap.status || {}) as Record<string, unknown>;
  const req = (snap.task_request || {}) as Record<string, unknown>;
  const lease = (st.pm_lease || {}) as Record<string, unknown>;
  const gate3 = (st.gate3_latest || {}) as Record<string, unknown>;
  const origin = getOriginMeta(snap);
  const divs = snap.boards.flatMap((b) =>
    b.divergences.map(
      (d) => `- ${b.assignment_id}:${d.step_id} declared=${d.declared} vs observed=${d.observed} (${d.reason})`
    )
  );
  const anomalies = Object.entries(snap.anomaly_counts)
    .filter(([, count]) => count > 0)
    .map(([k, count]) => `${k}=${count}`);

  const tm = snap.top_mandatory;
  const healthLine = tm
    ? `- [상황판 최상단 확인 시각: ${tm.checked_at_kst}] PM 헬스=${tm.pm_health.level} (${tm.pm_health.step_count} steps / ${tm.pm_health.size_kb} KB — ${tm.pm_health.message})`
    : null;

  return [
    `# geonGraph 상황판 스냅샷 (${snap.task_id})`,
    healthLine,
    `- source: ${origin.label}`,
    `- task_root: ${snap.task_root}`,
    `- task_status: ${st.task_status || "unknown"} (request_version: v${st.request_version ?? 1})`,
    `- pm_lease: ${lease.holder_client || "-"} / ${lease.holder_session_id || "-"} (epoch ${lease.lease_epoch ?? 0})`,
    `- gate3_latest: ${gate3.overall_status || "not_run"} (${gate3.evidence_id || "-"})`,
    `- purpose: ${req.purpose || "-"}`,
    `- assignments (${snap.boards.length}): ${snap.boards.map((b) => `${b.assignment_id}[${b.leader_skill}:${b.status}, runs=${b.runs_used}/${b.max_runs}, streak=${b.no_progress_streak}]`).join(", ")}`,
    `- anomalies: ${anomalies.length ? anomalies.join(", ") : "없음"}`,
    divs.length ? `- divergences:\n${divs.join("\n")}` : `- divergences: 없음`,
  ]
    .filter(Boolean)
    .join("\n");
}

async function handleSendPmChatMessage(): Promise<void> {
  const snap = state.snapshot;
  if (!snap || !snap.task_id) return;
  const f = state.form;
  const origin = getOriginMeta(snap);
  const lines = [
    `[geonGraph PM 개입 지시] task_id=${snap.task_id} (${origin.label}) action=${f.action}`,
    f.action === "approve_rerun" ? `대상: ${f.targetAssignmentId} / ${f.targetStepId}` : null,
    `세션: ${f.senderClient}:${f.senderId}`,
    f.reason.trim() ? `사유/지시: ${f.reason.trim()}` : null,
    `※ status.yml/board.yml 직접 수정 금지. 정식 inbox/PMO 경로로 처리해 주세요.`,
  ].filter(Boolean);

  try {
    const res = await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: lines.join("\n") }],
    });
    if (res?.isError) {
      showToast("호스트가 채팅 메시지 전송을 거부했습니다.", "err");
    } else {
      showToast("채팅으로 PM 지시를 전송했습니다.", "ok");
    }
  } catch (err) {
    showToast(`채팅 전송 실패: ${err instanceof Error ? err.message : String(err)}`, "err");
  }
}

async function handleSendAssignmentPmMessage(assignmentId: string): Promise<void> {
  const snap = state.snapshot;
  if (!snap || !snap.task_id) return;
  const board = snap.boards.find((b) => b.assignment_id === assignmentId);
  if (!board) return;
  const firstStep = getFirstStepId(board);
  const origin = getOriginMeta(snap);
  const divSummary = board.divergences.length
    ? `괴리: ${board.divergences.map((d) => `${d.step_id}(declared=${d.declared} vs observed=${d.observed})`).join(", ")}`
    : null;
  const lines = [
    `[geonGraph 할당 PM 지시] task_id=${snap.task_id} (${origin.label})`,
    `대상 할당: ${board.assignment_id} (${board.leader_skill}) · Step: ${firstStep}`,
    `현재 상태: ${board.status} (runs ${board.runs_used}/${board.max_runs}, streak ${board.no_progress_streak})`,
    divSummary,
    `위 할당(${board.assignment_id}/${firstStep})의 현재 증적과 상태를 점검하고 필요한 정식 inbox/PMO 조치를 진행해 주세요.`,
  ].filter(Boolean);

  try {
    const res = await app.sendMessage({
      role: "user",
      content: [{ type: "text", text: lines.join("\n") }],
    });
    if (res?.isError) {
      showToast("호스트가 채팅 메시지 전송을 거부했습니다.", "err");
    } else {
      showToast(`${board.assignment_id} PM 지시를 채팅으로 전송했습니다.`, "ok");
    }
  } catch (err) {
    showToast(`채팅 전송 실패: ${err instanceof Error ? err.message : String(err)}`, "err");
  }
}

function handleFillAssignmentRerun(assignmentId: string, stepId: string): void {
  state.form.action = "approve_rerun";
  state.form.targetAssignmentId = assignmentId;
  state.form.targetStepId = stepId;
  state.confirmWriteArmed = false;
  if (state.activeTab !== "all" && state.activeTab !== "intervene") {
    state.activeTab = "intervene";
  }
  render();
  const sec = document.getElementById("gg-intervene-sec");
  if (sec) {
    sec.scrollIntoView({ behavior: "smooth", block: "start" });
    sec.classList.add("card-flash");
    window.setTimeout(() => sec.classList.remove("card-flash"), 1200);
  }
  showToast(`${assignmentId} / ${stepId} 재실행 승인 폼을 채웠습니다.`, "info");
}

async function handleAttachModelContext(): Promise<void> {
  const snap = state.snapshot;
  if (!snap || !snap.task_id) return;
  try {
    await app.updateModelContext({
      content: [{ type: "text", text: buildContextMarkdown(snap) }],
    });
    showToast("현재 상황판 스냅샷을 다음 채팅 컨텍스트에 첨부했습니다.", "ok");
  } catch (err) {
    showToast(`컨텍스트 첨부 실패: ${err instanceof Error ? err.message : String(err)}`, "err");
  }
}

async function handleSubmitInboxCommand(dryRun: boolean): Promise<void> {
  const snap = state.snapshot;
  if (!snap || !snap.task_id) {
    showToast("활성 태스크가 없습니다.", "err");
    return;
  }
  if (!dryRun && !state.confirmWriteArmed) {
    state.confirmWriteArmed = true;
    render();
    showToast("안전 확인: 한 번 더 클릭하면 inbox/*.yml 파일을 실제 생성합니다.", "info");
    return;
  }
  state.confirmWriteArmed = false;
  state.submitBusy = true;
  state.lastSubmitError = null;
  render();

  try {
    const args: Record<string, unknown> = {
      task_root: snap.task_root || undefined,
      task_id: snap.task_id,
      action: state.form.action,
      sender_client: state.form.senderClient,
      sender_id: state.form.senderId.trim() || undefined,
      reason: state.form.reason.trim() || undefined,
      dry_run: dryRun,
    };
    if (state.form.action === "approve_rerun") {
      args.target_assignment_id = state.form.targetAssignmentId.trim();
      args.target_step_id = state.form.targetStepId.trim();
    }

    if (state.transportMode === "web-bridge") {
      const resp = await fetch("/api/command", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "X-GeonGraph-Client": "web-bridge",
        },
        body: JSON.stringify(args),
      });
      const data = (await resp.json()) as SubmitResult & { error?: string };
      state.submitBusy = false;
      if (!resp.ok || !data.ok) {
        state.lastSubmitError = data.error || `HTTP ${resp.status}`;
        showToast(state.lastSubmitError, "err");
      } else {
        state.lastSubmit = data;
        if (dryRun) {
          showToast(`Dry-run YAML 미리보기 생성됨: ${state.lastSubmit.command_id}`, "ok");
        } else {
          showToast(`Inbox 파일 생성 완료: ${state.lastSubmit.command_id}`, "ok");
          void refreshBoard(undefined, undefined, true);
        }
      }
      render();
      return;
    }

    const res = await app.callServerTool({
      name: "app_submit_pm_command",
      arguments: args,
    });
    state.submitBusy = false;

    if (res.isError) {
      const msg = (res.content || [])
        .map((c) => ("text" in c && typeof c.text === "string" ? c.text : ""))
        .filter(Boolean)
        .join(" ");
      state.lastSubmitError = msg || "Inbox 명령 생성 실패";
      showToast(state.lastSubmitError, "err");
    } else if (res.structuredContent && typeof res.structuredContent === "object") {
      state.lastSubmit = res.structuredContent as unknown as SubmitResult;
      if (dryRun) {
        showToast(`Dry-run YAML 미리보기 생성됨: ${state.lastSubmit.command_id}`, "ok");
      } else {
        showToast(`Inbox 파일 생성 완료: ${state.lastSubmit.command_id}`, "ok");
        void refreshBoard(undefined, undefined, true);
      }
    }
    render();
  } catch (err) {
    state.submitBusy = false;
    state.lastSubmitError = err instanceof Error ? err.message : String(err);
    showToast(`명령 실행 오류: ${state.lastSubmitError}`, "err");
    render();
  }
}

function renderTopMandatoryParts(snap: Snapshot): { healthBarHtml: string; rulesCardHtml: string } {
  const tm = snap.top_mandatory;
  const h = tm?.pm_health;
  const level = String(h?.level || "unknown");

  let pillCls = "badge";
  let pillLabel = "미확인";
  let bannerCls = "top-mandatory-banner health-unknown";
  if (level === "ok") {
    pillCls = "badge badge-ok";
    pillLabel = "정상";
    bannerCls = "top-mandatory-banner health-ok";
  } else if (level === "warn") {
    pillCls = "badge badge-warn";
    pillLabel = "주의 · /compact 권장";
    bannerCls = "top-mandatory-banner health-warn";
  } else if (level === "critical") {
    pillCls = "badge badge-err";
    pillLabel = "경고 · 즉시 /compact·handover";
    bannerCls = "top-mandatory-banner health-critical";
  }

  const checkedKst = tm?.checked_at_kst || snap.generated_at || "-";
  const stepCount = h?.step_count ?? 0;
  const sizeKb = h?.size_kb ?? 0;
  const estTok = h?.estimated_tokens ?? 0;
  const healthMsg = h?.message || "PM 세션 헬스 정보 대기 중";
  const convShort = h?.conversation_id ? String(h.conversation_id).slice(0, 8) : "-";

  const pmRules = Array.isArray(tm?.pm_mandatory_rules) && tm.pm_mandatory_rules.length
    ? tm.pm_mandatory_rules
    : [
        "응답/작업 시작 전 본 상황판 최상단 강제 구역을 반드시 먼저 읽고 읽은 시각(KST)을 출력한다",
        "PM 대화창에서 pmo.py tick·워커·대량 테스트 직접 실행 금지 (반드시 inbox/CMD-*.yml 또는 서브에이전트 위임)",
        "PM 헬스가 주의(warn)/경고(critical)이면 즉시 사용자에게 /compact 또는 handover를 보고한다",
        "7개 고정 툴·제품 디렉토리·승인 없는 시크릿 커밋 금지 및 미검증 결과 성공 처리 금지",
      ];

  const bar = tm?.board_absolute_rules;
  const prohibited = Array.isArray(bar?.prohibited_summary) ? bar.prohibited_summary : [];
  const docRefs = [
    ...(Array.isArray(bar?.requirements_docs) ? bar.requirements_docs : []),
    ...(Array.isArray(bar?.harness_readme_commits)
      ? bar.harness_readme_commits.map((c) => `commit:${c.slice(0, 10)}`)
      : []),
  ];

  const rulePairs: Array<[string | null, string | null]> = [];
  for (let i = 0; i < pmRules.length; i += 2) {
    rulePairs.push([pmRules[i] ?? null, pmRules[i + 1] ?? null]);
  }
  const rulesTableRows = rulePairs
    .map(([left, right], rowIdx) => {
      const n1 = rowIdx * 2 + 1;
      const n2 = rowIdx * 2 + 2;
      return `
        <tr>
          <td class="mrule-num">${n1}</td>
          <td class="mrule-text">${esc(left || "")}</td>
          ${
            right
              ? `<td class="mrule-num">${n2}</td><td class="mrule-text">${esc(right)}</td>`
              : `<td class="mrule-num"></td><td class="mrule-text"></td>`
          }
        </tr>
      `;
    })
    .join("");
  const boardChipsHtml = prohibited.length
    ? `
      <div class="mandatory-board-rules">
        <span class="tiny muted" style="font-weight:600;">보드 금지 요약 (${prohibited.length}):</span>
        <div class="row">${prohibited.map((p) => `<span class="chip chip-rule">${esc(p)}</span>`).join("")}</div>
      </div>
    `
    : "";

  const healthBarHtml = `
    <section class="${bannerCls} pm-health-singleline" aria-label="최상단 PM 세션 헬스">
      <div class="mandatory-row-health-single">
        <span class="mandatory-eyebrow">PM 세션 헬스</span>
        <span class="${pillCls}">${esc(pillLabel)}</span>
        <span class="mono tiny mandatory-health-stats" title="conversation: ${esc(h?.conversation_id || "-")} · estimate(bytes/3.5)">
          <strong>${stepCount}</strong> steps · <strong>${sizeKb}</strong> KB · ~${estTok} est.tok
          <span class="muted">(${esc(convShort)})</span>
        </span>
        <span class="mandatory-health-msg-inline" title="${esc(healthMsg)}">${esc(healthMsg)}</span>
        <span class="checked-kst-pill mono" title="UTC: ${esc(tm?.checked_at_utc || "-")}">
          확인 시각: ${esc(checkedKst)}
        </span>
      </div>
    </section>
  `;

  const rulesCardHtml = `
    <section class="top-mandatory-rules-card ${state.rulesExpanded ? "expanded" : "collapsed"}" aria-label="최상단 강제 절대 규칙">
      <div class="mandatory-row-rules">
        <div class="row-between">
          <div class="row" style="gap:8px;min-width:0;">
            <strong class="tiny mandatory-rules-title">최상단 강제 절대 규칙 (${pmRules.length}개 · 읽기 전용 · 대답/작업 전 필수 확인)</strong>
            ${prohibited.length ? `<span class="badge tiny">금지 요약 ${prohibited.length}건</span>` : ""}
            ${docRefs.length ? `<span class="mono tiny muted break-all">${esc(docRefs.join(" · "))}</span>` : ""}
          </div>
          <button
            class="btn btn-xs"
            id="gg-toggle-rules-btn"
            aria-expanded="${state.rulesExpanded}"
          >${state.rulesExpanded ? "규칙 접기 ▲" : "규칙 펼치기 ▼"}</button>
        </div>
        <div class="${state.rulesExpanded ? "" : "hidden"}">
          <div class="table-wrap mandatory-rules-table-wrap">
            <table class="mandatory-rules-table">
              <tbody>${rulesTableRows}</tbody>
            </table>
          </div>
          ${boardChipsHtml}
        </div>
      </div>
    </section>
  `;

  return { healthBarHtml, rulesCardHtml };
}

function renderPmSection(snap: Snapshot): string {
  const st = (snap.status || {}) as Record<string, unknown>;
  const req = (snap.task_request || {}) as Record<string, unknown>;
  const lease = (st.pm_lease || {}) as Record<string, unknown>;
  const usage = (st.usage || {}) as Record<string, unknown>;
  const budget = (req.budget || {}) as Record<string, unknown>;
  const gate3 = (st.gate3_latest || {}) as Record<string, unknown>;
  const crs = (st.current_result_set || {}) as Record<string, unknown>;
  const reqRuns = Array.isArray(crs.required_runs) ? (crs.required_runs as Array<Record<string, unknown>>) : [];

  const rsHash = String(crs.result_set_hash || "null");
  const rsShort = rsHash.length > 24 ? `${rsHash.slice(0, 20)}…` : rsHash;

  const reqRunsHtml = reqRuns.length
    ? reqRuns
        .map((rr) => {
          const sha = String(rr.result_sha256 || "null");
          const shaShort = sha.length > 18 ? `${sha.slice(0, 15)}…` : sha;
          return `
            <tr>
              <td class="mono">${esc(rr.assignment_id)}</td>
              <td class="mono">${esc(rr.step_id)}</td>
              <td class="mono">${esc(rr.run_id)}</td>
              <td>${statusBadge(rr.run_status)}</td>
              <td class="mono">${esc(rr.facts_verified)}</td>
              <td class="mono muted" title="${esc(sha)}">${esc(shaShort)}</td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="6" class="muted tiny">등록된 required_runs가 없습니다.</td></tr>`;

  return `
    <section class="card" data-sec="pm">
      <div class="row-between">
        <h2 class="title-md">1. PM 전체 현황 (status.yml · 단일 writer: PMO)</h2>
        <div class="row">
          <span class="mono tiny muted" title="${esc(rsHash)}">hash: ${esc(rsShort)}</span>
          ${
            snap.file_uris.status_yml
              ? `<button class="btn btn-xs" data-open-uri="${esc(snap.file_uris.status_yml)}" data-open-label="status.yml">status.yml 열기</button>`
              : ""
          }
          ${
            snap.file_uris.task_request_yml
              ? `<button class="btn btn-xs" data-open-uri="${esc(snap.file_uris.task_request_yml)}" data-open-label="task-request.yml">request 열기</button>`
              : ""
          }
        </div>
      </div>

      <div class="wb-split-pm">
        <div class="wb-col-stack">
          <div class="grid-auto">
            <div class="subcard">
              <div class="title-sm">활성 PM Lease (pm_lease)</div>
              <div class="mono"><strong>${esc(lease.holder_client || "-")}</strong> · epoch ${esc(lease.lease_epoch ?? 0)}</div>
              <div class="mono tiny muted break-all">${esc(lease.lease_id || "-")}</div>
              <div class="mono tiny muted">session: ${esc(lease.holder_session_id || "-")}</div>
            </div>
            <div class="subcard">
              <div class="title-sm">Gate 3 최신 판정 (gate3_latest)</div>
              <div class="row">${statusBadge(gate3.overall_status || "not_run")} <span class="mono">${esc(gate3.evidence_id || "-")}</span></div>
              <div class="mono tiny muted">executed: ${esc(gate3.executed_at || "-")}</div>
              <div class="tiny muted break-all">git_root: <span class="mono">${esc(req.target_git_root || "-")}</span></div>
            </div>
            <div class="subcard">
              <div class="title-sm">작업 목적 · 일시중지 사유</div>
              <div>${esc(req.purpose || "-")}</div>
              <div class="mono tiny muted">pause_reason: ${esc(st.pause_reason ?? "null")}</div>
            </div>
          </div>

          <div class="grid-meters">
            ${budgetMeter("총 실행 (runs_total)", usage.runs_total, budget.max_runs_total ?? 12)}
            ${budgetMeter("경과 시간 (wall_min)", usage.wall_minutes_elapsed, budget.max_wall_minutes ?? 120)}
            ${budgetMeter("외부 호출 (external)", usage.external_calls_used, budget.max_external_calls ?? 10)}
          </div>
        </div>

        <div class="subcard">
          <div class="title-sm">필수 결과 세트 (current_result_set.required_runs)</div>
          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ASG</th><th>Step</th><th>Run</th><th>Status</th><th>Verified</th><th>SHA256</th>
                </tr>
              </thead>
              <tbody>${reqRunsHtml}</tbody>
            </table>
          </div>
        </div>
      </div>
    </section>
  `;
}

function filterBoards(boards: BoardSnapshot[]): BoardSnapshot[] {
  const q = state.leaderSearch.trim().toLowerCase();
  return boards.filter((b) => {
    if (state.leaderFilter === "diverged" && !(b.divergences && b.divergences.length > 0)) {
      return false;
    }
    if (state.leaderFilter === "active" && !ACTIVE_BOARD_STATUSES.has(b.status)) {
      return false;
    }
    if (state.leaderFilter === "completed" && b.status !== "completed") {
      return false;
    }
    if (q) {
      const stepIds = [
        ...(b.declared_plan?.items || []).map((it) => String(it.step_id || "")),
        ...(b.observed_actuals?.items || []).map((it) => String(it.step_id || "")),
      ];
      const hay = `${b.assignment_id} ${b.leader_skill} ${stepIds.join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });
}

function renderLeaderCardsHtml(boards: BoardSnapshot[]): string {
  const canMessage = Boolean(state.hostCaps?.message);
  const filtered = filterBoards(boards);
  if (!filtered.length) {
    return `<div class="card tiny muted">필터 또는 검색 조건에 일치하는 할당이 없습니다.</div>`;
  }

  return filtered
    .map((b) => {
      const rules = b.absolute_rules_ref || {};
      const prohibited = Array.isArray(rules.prohibited_summary) ? rules.prohibited_summary : [];
      const prohibitedHtml = prohibited.length
        ? prohibited.map((p) => `<span class="chip">${esc(p)}</span>`).join("")
        : `<span class="tiny muted">금지 요약 미등록</span>`;

      const divHtml = (b.divergences || [])
        .map(
          (dv) => `
          <div class="banner ${dv.severity === "error" ? "err" : ""}">
            <div class="row-between">
              <strong>신고·실측 괴리 (${esc(dv.step_id)})</strong>
              <span class="mono tiny">declared=${esc(dv.declared)} vs observed=${esc(dv.observed)}</span>
            </div>
            <div>${esc(dv.reason)}</div>
          </div>
        `
        )
        .join("");

      const declItems = b.declared_plan?.items || [];
      const declRows = declItems.length
        ? declItems
            .map(
              (it) => `
              <tr>
                <td class="mono">${esc(it.step_id)}</td>
                <td>${esc(it.work_name)}</td>
                <td class="mono">${esc(it.owner)}</td>
                <td class="mono muted">${esc(it.model)}</td>
                <td class="mono muted">${esc(it.planned_end || "-")}</td>
                <td>${statusBadge(it.declared_status)}</td>
              </tr>
            `
            )
            .join("")
        : `<tr><td colspan="6" class="muted tiny">선언된 계획 항목 없음</td></tr>`;

      const obsItems = b.observed_actuals?.items || [];
      const obsRows = obsItems.length
        ? obsItems
            .map((it) => {
              const hb = it.long_running_build_heartbeat;
              const hbTxt = hb && typeof hb === "object" ? JSON.stringify(hb) : String(hb ?? "-");
              return `
                <tr>
                  <td class="mono">${esc(it.step_id)}</td>
                  <td class="mono">${esc(it.latest_run_id || "-")}</td>
                  <td>${statusBadge(it.observed_status)}</td>
                  <td class="mono muted">${esc(it.actual_end || "-")}</td>
                  <td class="mono tiny muted break-all">${esc(it.progress_evidence_ref || "-")}</td>
                  <td class="mono tiny muted">${esc(hbTxt)}</td>
                </tr>
              `;
            })
            .join("")
        : `<tr><td colspan="6" class="muted tiny">PMO 실측 기록 없음</td></tr>`;

      const issues = b.issues || [];
      const issuesHtml = issues.length
        ? issues
            .map(
              (iss) => `
              <div class="subcard">
                <div class="row-between">
                  <span class="mono"><strong>${esc(iss.issue_id || "ISS")}</strong> · ${esc(iss.summary)}</span>
                  ${statusBadge(iss.verification_result || "open")}
                </div>
                <div class="tiny muted">대책: ${esc(iss.countermeasure || "-")} · 기한: <span class="mono">${esc(iss.due_at || "-")}</span></div>
              </div>
            `
            )
            .join("")
        : `<div class="tiny muted">열린 과제(issues) 없음</div>`;

      const firstStep = getFirstStepId(b);
      const rulesKey = `${b.assignment_id}:rules`;
      const declKey = `${b.assignment_id}:decl`;
      const obsKey = `${b.assignment_id}:obs`;
      const rulesOpen = isPartitionOpen(rulesKey, false);
      const declOpen = isPartitionOpen(declKey, true);
      const obsOpen = isPartitionOpen(obsKey, true);

      return `
        <article class="card">
          <div class="row-between">
            <div class="row">
              <strong class="mono">${esc(b.assignment_id)}</strong>
              <span class="chip mono">${esc(b.leader_skill)}</span>
              ${statusBadge(b.status)}
              ${b.divergences.length ? `<span class="badge badge-err">괴리 ${b.divergences.length}</span>` : ""}
              ${b.board_present ? "" : `<span class="badge badge-warn">board.yml 미생성</span>`}
            </div>
            <div class="row">
              <span class="chip mono">plan v${b.plan_version}</span>
              <span class="chip mono">runs ${b.runs_used}/${b.max_runs}</span>
              <span class="chip mono">streak ${b.no_progress_streak}</span>
              ${
                b.board_file_uri
                  ? `<button class="btn btn-xs" data-open-uri="${esc(b.board_file_uri)}" data-open-label="${esc(b.assignment_id)}/board.yml">board.yml 열기</button>`
                  : ""
              }
            </div>
          </div>

          <div class="row-between">
            <div class="tiny muted">${esc(b.objective || "할당 목적 미기록")}</div>
            <div class="row">
              <button class="btn btn-xs btn-primary" data-fill-rerun-asg="${esc(b.assignment_id)}" data-fill-rerun-step="${esc(firstStep)}">이 할당 재실행 채우기</button>
              ${
                canMessage
                  ? `<button class="btn btn-xs btn-success" data-send-asg-pm="${esc(b.assignment_id)}">이 할당 PM 지시 전송</button>`
                  : ""
              }
            </div>
          </div>

          ${divHtml}

          <details class="partition" data-part-key="${esc(rulesKey)}" ${rulesOpen ? "open" : ""}>
            <summary>
              <span class="row">
                <span class="part-chevron">▶</span>
                <span class="title-sm">구획 1 · absolute_rules_ref (읽기 전용 · 금지 ${prohibited.length}건)</span>
              </span>
              <span class="mono tiny muted">${esc(rules.requirements_doc || "-")} · ${esc(String(rules.harness_readme_commit || "-").slice(0, 12))}</span>
            </summary>
            <div class="part-body">
              <div class="row" style="padding-top:6px;">${prohibitedHtml}</div>
            </div>
          </details>

          <details class="partition" data-part-key="${esc(declKey)}" ${declOpen ? "open" : ""}>
            <summary>
              <span class="row">
                <span class="part-chevron">▶</span>
                <span class="title-sm">구획 2A · declared_plan (${declItems.length}) &amp; issues (${issues.length}) · writer: ${esc(b.leader_skill)}</span>
              </span>
              <span class="mono tiny muted">updated: ${esc(b.declared_plan?.updated_at || "-")}</span>
            </summary>
            <div class="part-body">
              <div class="table-wrap" style="padding-top:4px;">
                <table>
                  <thead>
                    <tr><th>Step</th><th>작업명</th><th>담당</th><th>모델</th><th>계획 종료</th><th>신고</th></tr>
                  </thead>
                  <tbody>${declRows}</tbody>
                </table>
              </div>
              <div style="display:flex;flex-direction:column;gap:5px;">${issuesHtml}</div>
            </div>
          </details>

          <details class="partition" data-part-key="${esc(obsKey)}" ${obsOpen ? "open" : ""}>
            <summary>
              <span class="row">
                <span class="part-chevron">▶</span>
                <span class="title-sm">구획 2B · observed_actuals (${obsItems.length}) · writer: PMO 전용</span>
              </span>
              <span class="mono tiny muted">updated: ${esc(b.observed_actuals?.updated_at || "-")}</span>
            </summary>
            <div class="part-body">
              <div class="table-wrap" style="padding-top:4px;">
                <table>
                  <thead>
                    <tr><th>Step</th><th>Run</th><th>실측</th><th>종료</th><th>증적 경로</th><th>하트비트</th></tr>
                  </thead>
                  <tbody>${obsRows}</tbody>
                </table>
              </div>
            </div>
          </details>
        </article>
      `;
    })
    .join("");
}

function renderLeadersSection(snap: Snapshot): string {
  const boards = snap.boards || [];
  if (!boards.length) {
    return `
      <section class="card" data-sec="leaders">
        <h2 class="title-md">2. Skill Leader 3구획 상황판 (board.yml)</h2>
        <div class="muted tiny">할당된 Skill Leader 상황판이 없습니다.</div>
      </section>
    `;
  }

  const divergedCnt = boards.filter((b) => b.divergences.length > 0).length;
  const activeCnt = boards.filter((b) => ACTIVE_BOARD_STATUSES.has(b.status)).length;
  const completedCnt = boards.filter((b) => b.status === "completed").length;

  const lfBtn = (id: "all" | "diverged" | "active" | "completed", label: string, count: number) =>
    `<button class="btn btn-xs ${state.leaderFilter === id ? "btn-active" : ""}" data-lfilter="${id}">${label} (${count})</button>`;

  return `
    <section data-sec="leaders" style="display:flex;flex-direction:column;gap:8px;">
      <div class="row-between" style="padding:0 2px;">
        <h2 class="title-md">2. Skill Leader 3구획 상황판 (board.yml)</h2>
        <span class="tiny muted">총 ${boards.length}개 할당</span>
      </div>
      <div class="leader-toolbar">
        <div class="row">
          ${lfBtn("all", "전체", boards.length)}
          ${lfBtn("diverged", "괴리 발생", divergedCnt)}
          ${lfBtn("active", "진행중", activeCnt)}
          ${lfBtn("completed", "완료", completedCnt)}
        </div>
        <input
          id="gg-leader-search"
          type="text"
          class="search-input mono"
          value="${esc(state.leaderSearch)}"
          placeholder="assignment / skill / step 검색…"
          aria-label="리더 상황판 검색"
        />
      </div>
      <div id="gg-leader-cards" style="display:flex;flex-direction:column;gap:10px;">
        ${renderLeaderCardsHtml(boards)}
      </div>
    </section>
  `;
}

function renderWatchSection(snap: Snapshot): string {
  const maxStreak = Math.max(0, ...(snap.boards || []).map((b) => Number(b.no_progress_streak || 0)));
  const tilesHtml = ANOMALY_META.map(([code, label, desc]) => {
    const count = Number(snap.anomaly_counts?.[code] || 0);
    const extra = code === "no_progress" && maxStreak > 0 ? ` · streak ${maxStreak}` : "";
    const cls =
      count > 0
        ? "anomaly-tile active-err"
        : code === "no_progress" && maxStreak > 0
          ? "anomaly-tile active-warn"
          : "anomaly-tile";
    return `
      <div class="${cls}">
        <div class="row-between">
          <strong class="tiny">${esc(label)}</strong>
          <span class="mono tiny"><strong>${count}건${esc(extra)}</strong></span>
        </div>
        <div class="mono tiny muted">${esc(code)}</div>
        <div class="tiny muted">${esc(desc)}</div>
      </div>
    `;
  }).join("");

  const events = snap.events || [];
  const filtered = events.filter((ev) => {
    if (state.eventFilter === "alert") return ev.severity === "warn" || ev.severity === "error";
    if (state.eventFilter === "watch") return ANOMALY_SET.has(String(ev.event_type || ""));
    if (state.eventFilter === "pm") return PM_EVENT_SET.has(String(ev.event_type || ""));
    return true;
  });

  const eventsHtml = filtered.length
    ? filtered
        .slice()
        .reverse()
        .map((ev) => {
          const sev = String(ev.severity || "info");
          const sevBadge =
            sev === "error"
              ? `<span class="badge badge-err">error</span>`
              : sev === "warn"
                ? `<span class="badge badge-warn">warn</span>`
                : `<span class="badge badge-ok">${esc(sev)}</span>`;
          const refs = [ev.assignment_id, ev.run_id].filter(Boolean).join(" / ");
          const evTime = getEventTimestamp(ev);
          return `
            <div class="event-item">
              <div class="row-between">
                <div class="row">
                  <span class="mono tiny muted">#${esc(ev.seq ?? "-")}</span>
                  ${sevBadge}
                  <strong class="mono tiny">${esc(ev.event_type || "-")}</strong>
                  ${refs ? `<span class="mono tiny muted">${esc(refs)}</span>` : ""}
                </div>
                <span class="mono tiny muted">${esc(evTime)}</span>
              </div>
              <div>${esc(ev.summary || "")}</div>
              ${ev.evidence_ref ? `<div class="mono tiny muted break-all">${esc(ev.evidence_ref)}</div>` : ""}
            </div>
          `;
        })
        .join("")
    : `<div class="subcard tiny muted">조건에 맞는 이벤트가 없습니다.</div>`;

  const filterBtn = (id: "all" | "alert" | "watch" | "pm", label: string) =>
    `<button class="btn btn-xs ${state.eventFilter === id ? "btn-active" : ""}" data-evfilter="${id}">${label}</button>`;

  return `
    <section class="card" data-sec="watch">
      <div class="row-between">
        <h2 class="title-md">3. board_watch 5종 이상 감시 · events.jsonl (${snap.events_total})</h2>
        <div class="row">
          ${filterBtn("all", "전체")}
          ${filterBtn("alert", "경고·오류")}
          ${filterBtn("watch", "5종 감시")}
          ${filterBtn("pm", "PM/게이트")}
          ${
            snap.file_uris.events_jsonl
              ? `<button class="btn btn-xs" data-open-uri="${esc(snap.file_uris.events_jsonl)}" data-open-label="events.jsonl">events 열기</button>`
              : ""
          }
        </div>
      </div>
      <div class="grid-anomalies">${tilesHtml}</div>
      <div style="display:flex;flex-direction:column;gap:6px;max-height:300px;overflow:auto;">
        ${eventsHtml}
      </div>
    </section>
  `;
}

function renderInterventionSection(snap: Snapshot): string {
  const canMessage = Boolean(state.hostCaps?.message);
  const canContext = Boolean(state.hostCaps?.updateModelContext);
  const needsTarget = state.form.action === "approve_rerun";

  const previewHtml = state.lastSubmit
    ? `
      <div class="subcard">
        <div class="row-between">
          <span class="title-sm">${state.lastSubmit.written ? "실제 생성된 Inbox 명령" : "Inbox Dry-Run 미리보기"} · <span class="mono">${esc(state.lastSubmit.command_id)}</span></span>
          <div class="row">
            ${state.lastSubmit.command_outcome ? statusBadge(state.lastSubmit.command_outcome) : ""}
            ${state.lastSubmit.exit_code !== undefined ? `<span class="chip mono">exit=${esc(state.lastSubmit.exit_code)}</span>` : ""}
            ${state.lastSubmit.lease_epoch !== undefined && state.lastSubmit.lease_epoch !== null ? `<span class="chip mono">epoch=${esc(state.lastSubmit.lease_epoch)}</span>` : ""}
            <span class="chip mono">dispatched=${esc(Boolean(state.lastSubmit.dispatched))}</span>
            ${
              state.lastSubmit.target_file_uri
                ? `<button class="btn btn-xs" data-open-uri="${esc(state.lastSubmit.target_file_uri)}" data-open-label="${esc(state.lastSubmit.command_id)}.yml">생성 파일 열기</button>`
                : ""
            }
          </div>
        </div>
        <div class="mono tiny muted break-all">published_path: ${esc(state.lastSubmit.published_path ?? "(dry_run · 미생성)")}</div>
        ${state.lastSubmit.reason ? `<div class="tiny muted">reason: ${esc(state.lastSubmit.reason)}</div>` : ""}
        ${Array.isArray(state.lastSubmit.warnings) && state.lastSubmit.warnings.length ? `<div class="tiny muted">warnings: ${esc(state.lastSubmit.warnings.join(" | "))}</div>` : ""}
        <pre class="code-box">${esc(state.lastSubmit.yaml_preview)}</pre>
        <div class="row-between">
          <span class="tiny muted">PMO 단일 입구 CLI:</span>
          <button class="btn btn-xs btn-primary" id="gg-copy-cli-btn">CLI 복사</button>
        </div>
        <pre class="code-box">${esc(state.lastSubmit.pmo_cli_hint)}</pre>
      </div>
    `
    : "";

  const errHtml = state.lastSubmitError
    ? `<div class="banner err"><strong>명령 처리 오류</strong><div>${esc(state.lastSubmitError)}</div></div>`
    : "";

  const previewBoxHtml =
    previewHtml ||
    `
      <div class="subcard wb-preview-placeholder">
        <div class="title-sm">8키 계약 · YAML 미리보기 / PMO 단일 입구 CLI</div>
        <div class="tiny muted">좌측에서 개입 동작을 입력한 뒤 <strong>Inbox Dry-Run 미리보기</strong>를 누르면 디스크 변경 없이 8키 계약 JSON, 생성될 YAML, <code>pmo.py submit</code> CLI 명령을 이 패널에서 바로 확인할 수 있습니다.</div>
      </div>
    `;

  return `
    <section class="card" id="gg-intervene-sec" data-sec="intervene">
      <div class="row-between">
        <h2 class="title-md">4. PM · 리더 직접 개입 (단일 writer 준수 · inbox 전용)</h2>
        <span class="tiny muted">status.yml / board.yml 직접 수정 금지</span>
      </div>

      <div class="wb-split-2col">
        <div class="wb-col-stack">
          <div class="grid-form">
            <div class="field">
              <label for="gg-action">개입 동작 (action)</label>
              <select id="gg-action">
                <option value="approve_rerun" ${state.form.action === "approve_rerun" ? "selected" : ""}>approve_rerun (재실행 승인)</option>
                <option value="handover" ${state.form.action === "handover" ? "selected" : ""}>handover (PM 세션 인수)</option>
                <option value="abort_task" ${state.form.action === "abort_task" ? "selected" : ""}>abort_task (태스크 중단)</option>
              </select>
            </div>
            <div class="field ${needsTarget ? "" : "hidden"}">
              <label for="gg-asg">Target Assignment ID</label>
              <input id="gg-asg" type="text" class="mono" value="${esc(state.form.targetAssignmentId)}" placeholder="ASG-01" />
            </div>
            <div class="field ${needsTarget ? "" : "hidden"}">
              <label for="gg-step">Target Step ID</label>
              <input id="gg-step" type="text" class="mono" value="${esc(state.form.targetStepId)}" placeholder="STEP-01" />
            </div>
            <div class="field">
              <label for="gg-client">PM Client</label>
              <select id="gg-client">
                <option value="antigravity" ${state.form.senderClient === "antigravity" ? "selected" : ""}>antigravity</option>
                <option value="github_copilot" ${state.form.senderClient === "github_copilot" ? "selected" : ""}>github_copilot</option>
              </select>
            </div>
            <div class="field">
              <label for="gg-sender">PM Session ID</label>
              <input id="gg-sender" type="text" class="mono" value="${esc(state.form.senderId)}" placeholder="session-001" />
            </div>
          </div>

          <div class="field">
            <label for="gg-reason">운영자 사유 / PM 지시 메모 (선택)</label>
            <input id="gg-reason" type="text" value="${esc(state.form.reason)}" placeholder="예: STEP-01 실패 로그 확인 후 재실행 승인" />
          </div>

          <div class="row">
            <button class="btn btn-primary" id="gg-dryrun-btn" ${state.submitBusy || !snap.task_id ? "disabled" : ""}>Inbox Dry-Run 미리보기</button>
            <button class="btn ${state.confirmWriteArmed ? "btn-danger" : ""}" id="gg-write-btn" ${state.submitBusy || !snap.task_id ? "disabled" : ""}>
              ${state.confirmWriteArmed ? "확인: 실제 inbox/*.yml 쓰기 확정" : "Inbox 명령 실제 쓰기"}
            </button>
            ${
              canMessage
                ? `<button class="btn btn-success" id="gg-chat-btn" ${!snap.task_id ? "disabled" : ""}>채팅으로 PM 지시 전송</button>`
                : ""
            }
            ${
              canContext
                ? `<button class="btn" id="gg-ctx-btn" ${!snap.task_id ? "disabled" : ""}>현재 상황 컨텍스트 첨부</button>`
                : ""
            }
          </div>
          ${
            !canMessage && !canContext
              ? `<div class="tiny muted">※ 현재 뷰(예: 웹 브리지/전역 사이드바)에는 연결된 대화가 없어 채팅/컨텍스트 버튼이 숨겨졌습니다.</div>`
              : ""
          }
          ${errHtml}
        </div>

        <div class="wb-col-stack">
          ${previewBoxHtml}
        </div>
      </div>
    </section>
  `;
}

function bindLeaderCardEvents(container: ParentNode): void {
  container.querySelectorAll<HTMLButtonElement>("[data-open-uri]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const uri = btn.getAttribute("data-open-uri");
      const label = btn.getAttribute("data-open-label") || "파일";
      void openFileInAuxPane(uri, label);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-fill-rerun-asg]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const asg = btn.getAttribute("data-fill-rerun-asg") || "ASG-01";
      const step = btn.getAttribute("data-fill-rerun-step") || "STEP-01";
      handleFillAssignmentRerun(asg, step);
    });
  });

  container.querySelectorAll<HTMLButtonElement>("[data-send-asg-pm]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const asg = btn.getAttribute("data-send-asg-pm");
      if (asg) void handleSendAssignmentPmMessage(asg);
    });
  });

  container.querySelectorAll<HTMLDetailsElement>("details[data-part-key]").forEach((det) => {
    det.addEventListener("toggle", () => {
      const key = det.getAttribute("data-part-key");
      if (key) {
        state.partitionOpen.set(key, det.open);
      }
    });
  });
}

function render(): void {
  const root = document.getElementById("app");
  if (!root) return;

  if (state.loading && !state.snapshot) {
    root.innerHTML = `
      <div class="loading-shell">
        <div class="spinner" aria-hidden="true"></div>
        <div>geonGraph 상황판 데이터를 불러오는 중...</div>
      </div>
    `;
    return;
  }

  const snap = state.snapshot;
  if (!snap) {
    root.innerHTML = `
      <div class="shell">
        <div class="card">
          <h1 class="title-lg">geonGraph 상황판</h1>
          <div class="muted">표시할 스냅샷이 없습니다. 새로고침을 눌러 주세요.</div>
          <div><button class="btn btn-primary" id="gg-refresh-btn">새로고침</button></div>
        </div>
      </div>
    `;
    document.getElementById("gg-refresh-btn")?.addEventListener("click", () => {
      void refreshBoard();
    });
    return;
  }

  const st = (snap.status || {}) as Record<string, unknown>;
  const origin = getOriginMeta(snap);
  const tasks = snap.available_tasks || [];
  const targets = snap.platform_targets || [];
  const activeTargetId = state.selectedTargetId || snap.active_target_id || "all";
  const targetIcon = (kind: string) => {
    if (kind === "linux_vm") return "🖥️";
    if (kind === "wsl2") return "🐧";
    if (kind === "windows") return "🪟";
    if (kind === "fixture" || kind === "fallback") return "🏕️";
    return "📁";
  };
  const targetOptions = [
    `<option value="all" ${activeTargetId === "all" ? "selected" : ""}>🌐 전체 플랫폼 (${targets.length})</option>`,
    ...targets.map((tg) => {
      const sel = activeTargetId === tg.id ? "selected" : "";
      const avail = tg.standby ? "선택 시 연결" : tg.exists ? `${tg.task_count}건` : "미연결";
      return `<option value="${esc(tg.id)}" ${sel}>${targetIcon(tg.kind)} ${esc(tg.label)} [${avail}]</option>`;
    }),
    `<option value="__custom__">＋ 경로 추가 / 직접 선택…</option>`,
  ].join("");

  const customTargetDrawer = state.customTargetOpen
    ? `
      <div class="target-custom-drawer">
        <div class="row-between">
          <strong class="tiny">플랫폼 대상 경로 선택 / 추가 (WSL2 · Linux VM / 개발서버 · Windows C:\\work 이하)</strong>
          <button class="btn btn-xs" id="gg-target-cancel-btn">닫기</button>
        </div>
        <div class="target-custom-grid">
          <select id="gg-target-kind" class="compact-task-select" aria-label="플랫폼 종류">
            <option value="linux_vm" ${state.customTargetKind === "linux_vm" ? "selected" : ""}>🖥️ Linux VM / 개발서버 (SMB Y:\\ · \\\\172.x.x.x)</option>
            <option value="wsl2" ${state.customTargetKind === "wsl2" ? "selected" : ""}>🐧 WSL2 (\\\\wsl.localhost\\...)</option>
            <option value="windows" ${state.customTargetKind === "windows" ? "selected" : ""}>🪟 Windows 로컬 (C:\\work 이하 등)</option>
            <option value="fixture" ${state.customTargetKind === "fixture" ? "selected" : ""}>🏕️ Fixture / 테스트</option>
          </select>
          <input id="gg-target-root" type="text" value="${esc(state.customTargetRoot)}" placeholder="예: Y:\\workspace\\sample-platform | \\\\wsl.localhost\\Ubuntu-24.04\\... | C:\\work" />
          <input id="gg-target-label" type="text" value="${esc(state.customTargetLabel)}" placeholder="표시 이름 (선택)" />
          <input id="gg-target-pmo" type="text" value="${esc(state.customTargetPmoDir)}" placeholder="PMO 설정 디렉토리 (선택, 예: Y:\\.config\\ai-harness)" />
        </div>
        <div class="row-between">
          <label class="tiny row" style="cursor:pointer;">
            <input id="gg-target-scan-children" type="checkbox" ${state.customTargetScanChildren ? "checked" : ""} />
            하위 프로젝트 폴더 자동 탐색 (C:\\work\\* 등 1단계 하위 폴더의 .agents/.tasks 포함)
          </label>
          <button class="btn btn-xs btn-primary" id="gg-target-apply-btn" ${state.customTargetBusy ? "disabled" : ""}>
            ${state.customTargetBusy ? "적용 중…" : state.transportMode === "web-bridge" ? "저장 및 전환" : "이 경로로 전환"}
          </button>
        </div>
      </div>
    `
    : "";

  const selectedKey = `${snap.task_root || ""}:::${snap.task_id || ""}`;
  const taskOptions = tasks.length
    ? tasks
        .map((t) => {
          const val = `${t.task_root}:::${t.task_id}`;
          const sel = val === selectedKey ? "selected" : "";
          const tag = t.origin_label || t.source;
          return `<option value="${esc(val)}" ${sel}>[${esc(tag)}] ${esc(t.task_id)} · ${esc(t.task_status)}</option>`;
        })
        .join("")
    : `<option value="">탐색된 태스크 없음</option>`;

  const navItem = (
    id:
      | "command"
      | "village"
      | "all"
      | "pm"
      | "leaders"
      | "watch"
      | "intervene"
      | "git"
      | "roster"
      | "wiki",
    icon: string,
    label: string,
    badge?: string | number
  ) => `
    <button class="wb-nav-item ${state.activeTab === id ? "active" : ""}" data-tab="${id}">
      <span class="wb-nav-label"><span>${icon}</span><span>${esc(label)}</span></span>
      ${badge !== undefined ? `<span class="wb-nav-badge">${esc(badge)}</span>` : ""}
    </button>
  `;

  const viewTitles: Record<typeof state.activeTab, [string, string]> = {
    command: ["⚡ 엔지니어링 커맨드 센터", "현안·승인·리뷰 통합 칸반 · 12-Repo 인라인 git diff · 에이전트 타임라인 · Live 로스터"],
    village: ["🏢 오피스 동물농장 관제", "대도시 트윈타워 동물농장 오피스 · 실시간 대화 로그 · 오피스 인스펙터"],
    all: ["📊 통합 대시보드", "PM 현황 · 5종 감시 · 리더 보드 · PM 개입을 좌우 분할로 통합 관측"],
    pm: ["🧭 PM 현황", "status.yml · PM Lease · Gate 3 최신 판정 · 필수 결과 세트"],
    leaders: ["🧑‍💼 스킬 리더 보드", "3구획 board.yml (선언 계획 · PMO 실측 · 이슈 및 괴리 감지)"],
    watch: ["👁️ 이상 감시 · 이벤트", "board_watch 5종 이상 징후 및 events.jsonl 실시간 타임라인"],
    intervene: ["⚡ PM 직접 개입", "단일 Writer 준수 · inbox/CMD-*.yml 8키 계약 발행 및 Dry-Run"],
    git: ["🌿 Git · 브랜치 정합성", "§3 멀티 리포지토리 작업 브랜치 · main 동기화 · 트리 상태"],
    roster: ["👥 팀 · 모델 편성", "§4.1 전담 PL/팀장 · §4.2 경량 실행 역할 · JEV 모델 라우팅"],
    wiki: ["📖 운영 Wiki · 관리 명령", "VM systemd 서비스 · SSH 터널 · 빌드/테스트 · PMO 연동 명령"],
  };

  const showCommand = state.activeTab === "command";
  const showVillage = state.activeTab === "village";
  const showAll = state.activeTab === "all";
  const showPm = state.activeTab === "pm";
  const showLeaders = state.activeTab === "leaders";
  const showWatch = state.activeTab === "watch";
  const showIntervene = state.activeTab === "intervene";
  const showGit = state.activeTab === "git";
  const showRoster = state.activeTab === "roster";
  const showWiki = state.activeTab === "wiki";
  const webBridgeBadge =
    state.transportMode === "web-bridge"
      ? `<span class="badge badge-ok" title="127.0.0.1 로컬 HTTP 브리지 (AI 크레딧 소모 0)">WEB BRIDGE · 0원</span>`
      : `<span class="badge badge-info">MCP APP</span>`;

  const { healthBarHtml, rulesCardHtml } = renderTopMandatoryParts(snap);
  const [viewTitle, viewSubtitle] = viewTitles[state.activeTab];
  const effectiveLiveGit = state.liveGitStatus || snap.git_status || null;
  const rosterBadgeCount =
    snap.live_roster?.ok && snap.live_roster.source_mode === "live" && snap.live_roster.teams.length > 0
      ? snap.live_roster.teams.length
      : SAMPLE_PM_BOARD_DATA.pl_teams.length + SAMPLE_PM_BOARD_DATA.lightweight_roles.length;

  const mainContentHtml = showAll
    ? `
      <div class="wb-all-stack">
        ${
          snap.task_id
            ? `<div class="wb-split-2col">${renderPmSection(snap)}${renderWatchSection(snap)}</div>`
            : ""
        }
        ${snap.task_id ? renderLeadersSection(snap) : ""}
        ${renderInterventionSection(snap)}
      </div>
    `
    : `
      ${
        showCommand
          ? renderCommandCenterView({
              village: snap.village,
              workQueue: snap.work_queue,
              availableTasks: tasks,
              liveGit: effectiveLiveGit,
              gitLoading: state.gitStatusLoading,
              gitError: state.gitStatusError,
              liveRoster: snap.live_roster || null,
              gitDiffState: state.gitDiffState,
              ccUi: state.ccUi,
              pmHealth: snap.top_mandatory?.pm_health,
            })
          : ""
      }
      ${showVillage ? renderVillageSection(snap.village, state.villageUi) : ""}
      ${snap.task_id && showPm ? renderPmSection(snap) : ""}
      ${snap.task_id && showLeaders ? renderLeadersSection(snap) : ""}
      ${snap.task_id && showWatch ? renderWatchSection(snap) : ""}
      ${showIntervene ? renderInterventionSection(snap) : ""}
      ${
        showGit
          ? renderGitTab(SAMPLE_PM_BOARD_DATA, state.pmBoardUi, {
              liveGit: effectiveLiveGit,
              loading: state.gitStatusLoading,
              error: state.gitStatusError,
              gitDiffState: state.gitDiffState,
              diffSection: state.ccUi.diffSection,
            })
          : ""
      }
      ${showRoster ? renderRosterTab(SAMPLE_PM_BOARD_DATA, state.pmBoardUi, snap.live_roster || null) : ""}
      ${showWiki ? renderWikiTab(state.activeWikiPage) : ""}
    `;

  root.innerHTML = `
    <div class="shell wb-root">
      ${healthBarHtml}

      <div class="wb-shell ${state.sidebarCollapsed ? "sidebar-collapsed" : ""}">
        <aside class="wb-sidebar" aria-label="주 내비게이션 사이드바">
          <div class="wb-sidebar-brand">
            <div class="row" style="gap:6px;">
              <strong class="wb-brand-title">geonGraph</strong>
              ${webBridgeBadge}
            </div>
            <button class="btn btn-xs" id="gg-sidebar-collapse-btn" title="사이드바 접기">◀</button>
          </div>

          <div class="wb-sidebar-section">
            <div class="wb-section-label">대상 플랫폼 · 태스크</div>
            <select id="gg-target-select" class="wb-select" aria-label="플랫폼/서버 경로 선택" title="대상 플랫폼 전환 (Linux VM / WSL2 / Windows C:\work 등)">
              ${targetOptions}
            </select>
            <select id="gg-task-select" class="wb-select" aria-label="태스크 및 소스 선택" title="활성 태스크 전환">
              ${taskOptions}
            </select>
          </div>

          <nav class="wb-sidebar-section" aria-label="실시간 하네스 관측">
            <div class="wb-section-label">실시간 하네스 관측</div>
            <div class="wb-nav-list">
              ${navItem("command", "⚡", "커맨드 센터")}
              ${navItem("village", "🏢", "오피스 맵")}
              ${navItem("all", "📊", "통합 대시보드")}
              ${navItem("pm", "🧭", "PM 현황")}
              ${navItem("leaders", "🧑‍💼", "리더 보드", snap.boards.length)}
              ${navItem("watch", "👁️", "감시 · 이벤트", snap.events_total)}
              ${navItem("intervene", "⚡", "PM 개입")}
            </div>
          </nav>

          <nav class="wb-sidebar-section" aria-label="PM 통합 상황판">
            <div class="wb-section-label">PM 통합판 · 운영</div>
            <div class="wb-nav-list">
              ${navItem(
                "git",
                "🌿",
                "Git · 브랜치",
                state.liveGitStatus?.source_mode === "live" && state.liveGitStatus.repositories
                  ? state.liveGitStatus.repositories.length
                  : SAMPLE_PM_BOARD_DATA.git.repositories.length
              )}
              ${navItem("roster", "👥", "팀 · 편성", rosterBadgeCount)}
              ${navItem("wiki", "📖", "운영 Wiki")}
            </div>
          </nav>

          <div class="wb-sidebar-section">
            <div class="wb-section-label">Work Queue · 자동 갱신</div>
            ${renderWorkQueueInlineControls({
              workQueue: snap.work_queue,
              ui: state.villageUi,
              autoPoll: state.autoPoll,
              pollIntervalSec: POLL_INTERVAL_SEC,
            })}
          </div>
        </aside>

        <main class="wb-main">
          <header class="header-bar wb-topbar">
            <div class="row-between">
              <div class="row" style="gap:10px;min-width:0;">
                ${
                  state.sidebarCollapsed
                    ? `<button class="btn btn-xs btn-primary" id="gg-sidebar-expand-btn" title="사이드바 열기">☰ 메뉴</button>`
                    : ""
                }
                <div class="wb-view-heading">
                  <h1 class="title-lg">${esc(viewTitle)}</h1>
                  <span class="tiny muted">${esc(viewSubtitle)}</span>
                </div>
              </div>

              <div class="row">
                <div class="wb-mode-switch" role="tablist" aria-label="듀얼 모드 전환">
                  <button
                    class="wb-mode-btn ${state.activeTab === "command" ? "active" : ""}"
                    data-tab="command"
                    role="tab"
                    aria-selected="${state.activeTab === "command"}"
                  >⚡ 커맨드 센터</button>
                  <button
                    class="wb-mode-btn ${state.activeTab === "village" ? "active" : ""}"
                    data-tab="village"
                    role="tab"
                    aria-selected="${state.activeTab === "village"}"
                  >🏢 오피스 맵</button>
                </div>
                <span class="${origin.cls}" title="task_root: ${esc(snap.task_root || "-")}">
                  <span class="dot" aria-hidden="true"></span>
                  ${esc(origin.label)}
                </span>
                ${snap.task_id ? `<span class="chip mono">${esc(snap.task_id)}</span>` : ""}
                ${snap.task_id ? statusBadge(st.task_status) : ""}
                <button class="btn btn-xs btn-primary" id="gg-refresh-btn" ${state.refreshing ? "disabled" : ""} title="수동 새로고침 (갱신: ${esc(snap.generated_at)})">
                  ${state.refreshing ? "갱신…" : "↻ 새로고침"}
                </button>
              </div>
            </div>

            ${customTargetDrawer}
            ${renderWorkQueueDrawer({
              availableTasks: tasks,
              workQueue: snap.work_queue,
              ui: state.villageUi,
            })}
          </header>

          ${rulesCardHtml}

          ${snap.error ? `<div class="banner err"><strong>태스크 미탐색</strong><div>${esc(snap.error)}</div></div>` : ""}

          ${mainContentHtml}
        </main>
      </div>
    </div>
  `;

  bindEvents();
  renderToastOnly();
}

function bindEvents(): void {
  document.getElementById("gg-sidebar-collapse-btn")?.addEventListener("click", () => {
    state.sidebarCollapsed = true;
    render();
  });

  document.getElementById("gg-sidebar-expand-btn")?.addEventListener("click", () => {
    state.sidebarCollapsed = false;
    render();
  });

  document.getElementById("gg-toggle-rules-btn")?.addEventListener("click", () => {
    state.rulesExpanded = !state.rulesExpanded;
    render();
  });

  document.getElementById("gg-refresh-btn")?.addEventListener("click", () => {
    void refreshBoard();
  });

  document.getElementById("gg-poll-btn")?.addEventListener("click", () => {
    setAutoPoll(!state.autoPoll);
  });

  document.getElementById("gg-wq-poll-btn")?.addEventListener("click", () => {
    setAutoPoll(!state.autoPoll);
  });

  document.getElementById("gg-live-toggle")?.addEventListener("click", () => {
    state.villageUi.liveOnly = !state.villageUi.liveOnly;
    if (state.villageUi.liveOnly && state.villageUi.selectedHouseId === "training-hut") {
      state.villageUi.selectedHouseId = "pm-hall";
    }
    render();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-queue-bucket]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const b = btn.getAttribute("data-queue-bucket") as "needs_review" | "in_progress" | "closed" | null;
      if (!b) return;
      state.villageUi.queueDrawerBucket = state.villageUi.queueDrawerBucket === b ? null : b;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-close-qdrawer]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.villageUi.queueDrawerBucket = null;
      render();
    });
  });

  document.querySelectorAll<HTMLElement>("[data-focus-house]").forEach((el) => {
    el.addEventListener("click", () => {
      const hid = el.getAttribute("data-focus-house");
      if (!hid) return;
      state.activeTab = "village";
      state.villageUi.selectedLinkId = null;
      state.villageUi.selectedHouseId = hid;
      state.villageUi.selectedUnitId = null;
      if (hid === "training-hut") state.villageUi.liveOnly = false;
      state.villageUi.queueDrawerBucket = null;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-open-task-board]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const val = btn.getAttribute("data-open-task-board");
      if (!val || !val.includes(":::")) return;
      const [rootPath, taskId] = val.split(":::");
      state.activeTab = "all";
      state.villageUi.queueDrawerBucket = null;
      state.confirmWriteArmed = false;
      state.lastSubmit = null;
      state.lastSubmitError = null;
      void refreshBoard(rootPath, taskId);
    });
  });

  // Village map & inspector bindings
  document.getElementById("gg-toggle-forbidden")?.addEventListener("click", () => {
    state.villageUi.showForbidden = !state.villageUi.showForbidden;
    if (!state.villageUi.showForbidden && state.villageUi.selectedLinkId === "forbidden-pm-direct") {
      state.villageUi.selectedLinkId = null;
    }
    render();
  });

  document.querySelectorAll<HTMLButtonElement>("[data-sky-hour]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const raw = btn.getAttribute("data-sky-hour");
      state.villageUi.skyHourOverride = raw === "auto" || !raw ? null : Number(raw);
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-sky-weather]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const w = btn.getAttribute("data-sky-weather") as VillageUiState["weather"] | null;
      if (w) {
        state.villageUi.weather = w;
        render();
      }
    });
  });

  document.querySelectorAll<Element>("[data-village-unit]").forEach((el) => {
    el.addEventListener("click", (ev) => {
      ev.stopPropagation();
      const raw = el.getAttribute("data-village-unit");
      if (!raw || !raw.includes(":::")) return;
      const [houseId, unitId] = raw.split(":::");
      state.villageUi.selectedLinkId = null;
      state.villageUi.selectedHouseId = houseId;
      state.villageUi.selectedUnitId = unitId;
      state.villageUi.inspectorTab = "units";
      state.villageUi.filePreview = null;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-clear-unit]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.villageUi.selectedUnitId = null;
      render();
    });
  });

  document.querySelectorAll<Element>("[data-village-house]").forEach((el) => {
    el.addEventListener("click", () => {
      const hid = el.getAttribute("data-village-house");
      if (!hid) return;
      state.villageUi.selectedLinkId = null;
      state.villageUi.selectedHouseId = hid;
      state.villageUi.selectedUnitId = null;
      state.villageUi.filePreview = null;
      render();
    });
  });

  document.querySelectorAll<Element>("[data-village-link]").forEach((el) => {
    el.addEventListener("click", () => {
      const lid = el.getAttribute("data-village-link");
      if (!lid) return;
      state.villageUi.selectedLinkId = lid;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-clear-link]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.villageUi.selectedLinkId = null;
      render();
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-vinsp-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const tab = btn.getAttribute("data-vinsp-tab") as VillageUiState["inspectorTab"] | null;
      if (tab) {
        state.villageUi.inspectorTab = tab;
        render();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-vdlg-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.getAttribute("data-vdlg-filter") as VillageUiState["dialogueFilter"] | null;
      if (f) {
        state.villageUi.dialogueFilter = f;
        render();
      }
    });
  });

  document.querySelectorAll<HTMLDetailsElement>("details[data-vtree-dir]").forEach((det) => {
    det.addEventListener("toggle", () => {
      const key = det.getAttribute("data-vtree-dir");
      if (!key) return;
      if (det.open) state.villageUi.treeOpenPaths.add(key);
      else state.villageUi.treeOpenPaths.delete(key);
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-preview-file]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const fp = btn.getAttribute("data-preview-file");
      if (fp) {
        if (state.activeTab !== "village") {
          state.activeTab = "village";
        }
        state.villageUi.queueDrawerBucket = null;
        void previewVillageFile(fp);
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-close-preview]").forEach((btn) => {
    btn.addEventListener("click", () => {
      state.villageUi.filePreview = null;
      render();
    });
  });

  document.getElementById("gg-target-select")?.addEventListener("change", (ev) => {
    const val = (ev.target as HTMLSelectElement).value;
    if (val === "__custom__") {
      state.customTargetOpen = true;
      render();
      return;
    }
    state.customTargetOpen = false;
    state.selectedTargetId = val || "all";
    state.confirmWriteArmed = false;
    state.lastSubmit = null;
    state.lastSubmitError = null;
    void refreshBoard(undefined, undefined, false, state.selectedTargetId);
  });

  document.getElementById("gg-target-cancel-btn")?.addEventListener("click", () => {
    state.customTargetOpen = false;
    render();
  });

  document.getElementById("gg-target-kind")?.addEventListener("change", (ev) => {
    state.customTargetKind = (ev.target as HTMLSelectElement).value as typeof state.customTargetKind;
  });

  document.getElementById("gg-target-root")?.addEventListener("input", (ev) => {
    state.customTargetRoot = (ev.target as HTMLInputElement).value;
  });

  document.getElementById("gg-target-label")?.addEventListener("input", (ev) => {
    state.customTargetLabel = (ev.target as HTMLInputElement).value;
  });

  document.getElementById("gg-target-pmo")?.addEventListener("input", (ev) => {
    state.customTargetPmoDir = (ev.target as HTMLInputElement).value;
  });

  document.getElementById("gg-target-scan-children")?.addEventListener("change", (ev) => {
    state.customTargetScanChildren = (ev.target as HTMLInputElement).checked;
  });

  document.getElementById("gg-target-apply-btn")?.addEventListener("click", () => {
    void handleApplyCustomTarget();
  });

  document.getElementById("gg-task-select")?.addEventListener("change", (ev) => {
    const val = (ev.target as HTMLSelectElement).value;
    if (!val.includes(":::")) return;
    const [rootPath, taskId] = val.split(":::");
    state.confirmWriteArmed = false;
    state.lastSubmit = null;
    state.lastSubmitError = null;
    void refreshBoard(rootPath, taskId);
  });

  document.querySelectorAll<HTMLButtonElement>("[data-tab]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const t = btn.getAttribute("data-tab") as typeof state.activeTab | null;
      if (t) {
        state.activeTab = t;
        render();
        if (t === "command") {
          maybeAutoOpenFirstDirtyDiff();
        }
      }
    });
  });

  document.getElementById("gg-toggle-sample-review")?.addEventListener("click", () => {
    state.pmBoardUi.showSampleReviewRow = !state.pmBoardUi.showSampleReviewRow;
    render();
  });

  document.getElementById("gg-git-refresh-btn")?.addEventListener("click", () => {
    void handleReadGitStatus(true);
  });

  document.getElementById("gg-cc-git-refresh-btn")?.addEventListener("click", () => {
    void handleReadGitStatus(true);
  });

  document.querySelectorAll<HTMLElement>("[data-open-git-diff]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const repoName = btn.getAttribute("data-open-git-diff") || ". (super)";
      void handleReadGitDiff(repoName);
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-cc-diff-sec]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const sec = btn.getAttribute("data-cc-diff-sec") as CommandCenterUiState["diffSection"] | null;
      if (sec) {
        state.ccUi.diffSection = sec;
        render();
      }
    });
  });

  document.getElementById("gg-copy-diff-btn")?.addEventListener("click", () => {
    const p = state.gitDiffState.payload;
    if (!p?.ok) return;
    const combined = [
      p.staged_diff ? `# STAGED (${p.repo_name})\n${p.staged_diff}` : "",
      p.unstaged_diff ? `# UNSTAGED (${p.repo_name})\n${p.unstaged_diff}` : "",
    ]
      .filter(Boolean)
      .join("\n\n");
    if (combined) {
      void copyTextSafe(combined, "Git Diff를");
    } else {
      showToast("복사할 Diff 내용이 없습니다.", "info");
    }
  });

  const ccSkillSearchInput = document.getElementById("gg-cc-skill-search") as HTMLInputElement | null;
  ccSkillSearchInput?.addEventListener("input", () => {
    const pos = ccSkillSearchInput.selectionStart ?? ccSkillSearchInput.value.length;
    state.ccUi.skillSearch = ccSkillSearchInput.value;
    render();
    const nextInput = document.getElementById("gg-cc-skill-search") as HTMLInputElement | null;
    if (nextInput) {
      nextInput.focus();
      nextInput.setSelectionRange(pos, pos);
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-git-filter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.getAttribute("data-git-filter") as PmBoardUiState["gitGroupFilter"] | null;
      if (f) {
        state.pmBoardUi.gitGroupFilter = f;
        render();
      }
    });
  });

  const gitSearchInput = document.getElementById("gg-git-search") as HTMLInputElement | null;
  gitSearchInput?.addEventListener("input", () => {
    const pos = gitSearchInput.selectionStart ?? gitSearchInput.value.length;
    state.pmBoardUi.gitSearch = gitSearchInput.value;
    render();
    const nextInput = document.getElementById("gg-git-search") as HTMLInputElement | null;
    if (nextInput) {
      nextInput.focus();
      nextInput.setSelectionRange(pos, pos);
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-roster-view]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const m = btn.getAttribute("data-roster-view") as PmBoardUiState["rosterViewMode"] | null;
      if (m) {
        state.pmBoardUi.rosterViewMode = m;
        render();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-wiki-page]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const pid = btn.getAttribute("data-wiki-page");
      if (pid) {
        state.activeWikiPage = pid;
        render();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-wiki-copy]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const cid = btn.getAttribute("data-wiki-copy");
      const el = cid ? document.getElementById(cid) : null;
      if (el?.textContent) {
        void copyTextSafe(el.textContent, "관리 명령을");
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>("[data-lfilter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.getAttribute("data-lfilter") as typeof state.leaderFilter | null;
      if (f) {
        state.leaderFilter = f;
        render();
      }
    });
  });

  const searchInput = document.getElementById("gg-leader-search") as HTMLInputElement | null;
  searchInput?.addEventListener("input", () => {
    state.leaderSearch = searchInput.value;
    const cardsContainer = document.getElementById("gg-leader-cards");
    if (cardsContainer && state.snapshot) {
      cardsContainer.innerHTML = renderLeaderCardsHtml(state.snapshot.boards || []);
      bindLeaderCardEvents(cardsContainer);
    }
  });

  document.querySelectorAll<HTMLButtonElement>("[data-evfilter]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const f = btn.getAttribute("data-evfilter") as typeof state.eventFilter | null;
      if (f) {
        state.eventFilter = f;
        render();
      }
    });
  });

  // Bind open-uri on non-leader sections (village, PM, watch, intervention)
  document.querySelectorAll<HTMLElement>("[data-sec='village'], [data-sec='pm'], [data-sec='watch'], [data-sec='intervene']").forEach((sec) => {
    sec.querySelectorAll<HTMLButtonElement>("[data-open-uri]").forEach((btn) => {
      btn.addEventListener("click", () => {
        const uri = btn.getAttribute("data-open-uri");
        const label = btn.getAttribute("data-open-label") || "파일";
        void openFileInAuxPane(uri, label);
      });
    });
  });

  // Bind leader card events (open-uri, fill-rerun, send-pm, details toggle)
  const leaderCards = document.getElementById("gg-leader-cards");
  if (leaderCards) {
    bindLeaderCardEvents(leaderCards);
  }

  document.getElementById("gg-action")?.addEventListener("change", (ev) => {
    state.form.action = (ev.target as HTMLSelectElement).value as typeof state.form.action;
    state.confirmWriteArmed = false;
    render();
  });

  document.getElementById("gg-asg")?.addEventListener("input", (ev) => {
    state.form.targetAssignmentId = (ev.target as HTMLInputElement).value;
    state.confirmWriteArmed = false;
  });

  document.getElementById("gg-step")?.addEventListener("input", (ev) => {
    state.form.targetStepId = (ev.target as HTMLInputElement).value;
    state.confirmWriteArmed = false;
  });

  document.getElementById("gg-client")?.addEventListener("change", (ev) => {
    state.form.senderClient = (ev.target as HTMLSelectElement).value as typeof state.form.senderClient;
    state.confirmWriteArmed = false;
  });

  document.getElementById("gg-sender")?.addEventListener("input", (ev) => {
    state.form.senderId = (ev.target as HTMLInputElement).value;
    state.confirmWriteArmed = false;
  });

  document.getElementById("gg-reason")?.addEventListener("input", (ev) => {
    state.form.reason = (ev.target as HTMLInputElement).value;
  });

  document.getElementById("gg-dryrun-btn")?.addEventListener("click", () => {
    state.confirmWriteArmed = false;
    void handleSubmitInboxCommand(true);
  });

  document.getElementById("gg-write-btn")?.addEventListener("click", () => {
    void handleSubmitInboxCommand(false);
  });

  document.getElementById("gg-chat-btn")?.addEventListener("click", () => {
    void handleSendPmChatMessage();
  });

  document.getElementById("gg-ctx-btn")?.addEventListener("click", () => {
    void handleAttachModelContext();
  });

  document.getElementById("gg-copy-cli-btn")?.addEventListener("click", () => {
    if (state.lastSubmit?.pmo_cli_hint) {
      void copyTextSafe(state.lastSubmit.pmo_cli_hint, "PMO CLI 명령을");
    }
  });
}

// Register all handlers BEFORE connect() so no initial notification is missed.
app.ontoolinput = () => {
  state.loading = true;
  render();
};

app.ontoolresult = (result) => {
  ingestToolResult(
    result as { structuredContent?: unknown; isError?: boolean; content?: Array<{ type?: string; text?: string }> }
  );
};

app.onhostcontextchanged = (ctx) => {
  applyHostContext(ctx);
};

async function boot(): Promise<void> {
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (!document.hidden && state.autoPoll) {
        void refreshBoard(undefined, undefined, true);
      }
    });
  }

  if (detectWebBridgeMode()) {
    state.transportMode = "web-bridge";
    if (typeof window !== "undefined") {
      const qTab = new URLSearchParams(window.location.search).get("tab");
      if (qTab === "agenda") {
        state.activeTab = "command";
      } else if (qTab && ["command", "village", "all", "pm", "leaders", "watch", "intervene", "git", "roster", "wiki"].includes(qTab)) {
        state.activeTab = qTab as typeof state.activeTab;
      }
    }
    if (typeof document !== "undefined") {
      document.body.classList.add("web-bridge-mode");
    }
    state.hostCaps = {};
    startPollInterval();
    await refreshBoard(undefined, undefined, true);
    state.loading = false;
    render();
    return;
  }

  try {
    await app.connect();
    state.hostCaps = app.getHostCapabilities();
    applyHostContext(app.getHostContext());
    startPollInterval();
    render();
  } catch (err) {
    state.loading = false;
    const root = document.getElementById("app");
    if (root) {
      root.innerHTML = `
        <div class="shell">
          <div class="banner err">
            <strong>MCP App 호스트 연결 실패</strong>
            <div>${esc(err instanceof Error ? err.message : String(err))}</div>
          </div>
        </div>
      `;
    }
  }
}

void boot();
