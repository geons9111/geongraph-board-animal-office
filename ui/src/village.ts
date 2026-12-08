/**
 * geonGraph Office — Metropolitan Twin-Tower Animal Office Map, Work Queue Bar,
 * Team Office & Link Inspector, Live Directory Tree, and Realtime Dialogue Feed.
 *
 * Zero external CDN/font/image dependencies — 100% inline SVG + CSS pixel art.
 */

export interface AvailableTaskItem {
  task_root: string;
  task_id: string;
  task_status: string;
  updated_at: string;
  source: string;
  origin_kind?: string;
  origin_label?: string;
  purpose?: string;
  objective?: string;
  active_run_count?: number;
  verifying_count?: number;
  escalated_count?: number;
  divergence_count?: number;
  issue_count?: number;
  anomaly_count?: number;
  gate3_latest?: "pass" | "fail" | "none" | string;
  gate3_evidence_id?: string | null;
  is_live?: boolean;
  work_bucket?: "needs_review" | "in_progress" | "closed" | string;
  review_reasons?: string[];
  house_id?: string;
  latest_handoff_summary?: string;
}

export interface ExternalReviewItem {
  id: string;
  house_id: string;
  title: string;
  bucket: "needs_review" | "in_progress" | "closed" | string;
  badges: string[];
  file_path: string;
  file_uri: string | null;
  updated_at: string | null;
  summary: string;
}

export interface WorkQueueCounts {
  needs_review: number;
  task_needs_review?: number;
  external_needs_review?: number;
  in_progress: number;
  closed: number;
  total: number;
}

export interface WorkQueue {
  live_counts: WorkQueueCounts;
  all_counts: WorkQueueCounts;
  external_review_items: ExternalReviewItem[];
}

export interface VillageTreeNode {
  name: string;
  rel_path: string;
  abs_path: string;
  file_uri: string | null;
  is_dir: boolean;
  size_bytes: number;
  mtime_iso: string | null;
  is_recent: boolean;
  status_badge: string | null;
  children: VillageTreeNode[];
}

export interface VillageUnitActivity {
  ts?: string;
  badge: string;
  text: string;
  icon?: string;
}

export interface VillageUnit {
  id: string;
  name: string;
  role: string;
  sprite: string;
  status: string;
  work_bucket?: string;
  active: boolean;
  quest_marker: "?" | "⚔" | "!" | "✔" | "·" | string;
  action_badge?: string;
  recent_activities?: VillageUnitActivity[];
  speech: string;
  meta: string;
  ts: string | null;
  task_id: string | null;
  task_root: string | null;
  review_reasons?: string[];
}

export interface VillageTelemetryCard {
  label: string;
  value: string;
  tone?: "ok" | "warn" | "err" | "info" | string;
  sub?: string;
}

export interface VillageHouse {
  id: string;
  name: string;
  team_tag?: string;
  display_subtitle?: string;
  subtitle: string;
  icon: string;
  theme_color: string;
  roof_color: string;
  is_live: boolean;
  pos: { x: number; y: number };
  root_path: string | null;
  root_file_uri: string | null;
  quest_marker: "?" | "⚔" | "!" | "✔" | "·" | string;
  action_badge?: string;
  status_summary: string;
  telemetry_cards?: VillageTelemetryCard[];
  counts: {
    units: number;
    needs_review: number;
    in_progress: number;
    closed: number;
  };
  units: VillageUnit[];
  task_ids: string[];
  external_items?: ExternalReviewItem[];
  directory_tree: VillageTreeNode[];
}

export interface VillageHud {
  active_agents: number;
  total_agents: number;
  real_tasks_count: number;
  git_live: boolean;
  git_clean: number;
  git_total: number;
  git_dirty: number;
  git_fp: string | null;
  git_trigger: string | null;
  jev_count: number;
  pmo_vm_status: string;
  pmo_win_status: string;
  active_links: number;
  total_links: number;
}

export interface VillageLink {
  id: string;
  from_house: string;
  to_house: string;
  direction: "one_way" | "bidirectional";
  channel: string;
  protocol_files: string[];
  rule_kind: "allowed" | "forbidden";
  summary: string;
  recent_count: number;
  last_ts: string | null;
  active_recently: boolean;
}

export interface VillageDialogue {
  id: string;
  ts: string;
  from_house: string;
  to_house: string;
  link_id: string;
  speaker: string;
  speaker_role: string;
  kind: string;
  text: string;
  file_uri: string | null;
  task_id: string | null;
  is_live?: boolean;
}

export interface VillageSnapshot {
  generated_at: string;
  hud?: VillageHud;
  houses: VillageHouse[];
  links: VillageLink[];
  dialogues: VillageDialogue[];
}

export interface VillageFilePreview {
  ok: boolean;
  path?: string;
  name?: string;
  file_uri?: string | null;
  size_bytes?: number;
  mtime_iso?: string;
  truncated?: boolean;
  content?: string;
  error?: string;
}

export type VillageSkyWeather = "clear" | "cloudy" | "rain" | "snow";

export interface VillageUiState {
  liveOnly: boolean;
  queueDrawerBucket: null | "needs_review" | "in_progress" | "closed";
  selectedHouseId: string;
  selectedUnitId: string | null;
  selectedLinkId: string | null;
  inspectorTab: "units" | "tree" | "links";
  showForbidden: boolean;
  dialogueFilter: "all" | "selected" | "pm-to-pmo" | "pmo-to-wsl2" | "pmo-to-windows" | "sol" | "pm-to-subagents";
  treeOpenPaths: Set<string>;
  filePreview: VillageFilePreview | null;
  filePreviewLoading: boolean;
  skyHourOverride: number | null;
  weather: VillageSkyWeather;
}

export function createInitialVillageUiState(): VillageUiState {
  return {
    liveOnly: true,
    queueDrawerBucket: null,
    selectedHouseId: "pm-hall",
    selectedUnitId: null,
    selectedLinkId: null,
    inspectorTab: "units",
    showForbidden: false,
    dialogueFilter: "all",
    treeOpenPaths: new Set<string>([".agents/.tasks", "sol", "windows/.config/ai-harness", "wsl2/.config/ai-harness"]),
    filePreview: null,
    filePreviewLoading: false,
    skyHourOverride: null,
    weather: "clear",
  };
}

function esc(v: unknown): string {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function formatKstShort(iso: string | null | undefined): string {
  if (!iso) return "--:--:--";
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return String(iso).slice(11, 19) || String(iso);
  const kst = new Date(ms + 9 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${pad(kst.getUTCHours())}:${pad(kst.getUTCMinutes())}:${pad(kst.getUTCSeconds())}`;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes}B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)}KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)}MB`;
}

function houseShortLabel(houseId: string): string {
  switch (houseId) {
    case "pm-hall":
      return "PM 본부";
    case "pmo-tower":
      return "PMO·개발기반";
    case "wsl2-house":
      return "WSL2 팀";
    case "windows-house":
      return "Win 공방";
    case "sol-guild":
      return "QA 랩";
    case "training-hut":
      return "훈련 라운지";
    default:
      return houseId;
  }
}

function markerMeta(marker: string): { cls: string; label: string; color: string; bg: string } {
  if (marker === "!") return { cls: "qm-err", label: "경고", color: "#fff", bg: "#e5484d" };
  if (marker === "?") return { cls: "qm-review", label: "확인필요", color: "#1c1300", bg: "#f5c542" };
  if (marker === "⚔") return { cls: "qm-active", label: "진행중", color: "#021f26", bg: "#4cc9f0" };
  if (marker === "✔") return { cls: "qm-done", label: "종료", color: "#03220c", bg: "#46d160" };
  return { cls: "qm-idle", label: "대기", color: "#cbd5e1", bg: "#334155" };
}

/**
 * Inline compact Quest Queue pills + Live/Poll controls for the unified 1-row toolbar,
 * plus an optional expandable Quest Drawer rendered only when a bucket is clicked.
 */
export function renderWorkQueueInlineControls(params: {
  workQueue?: WorkQueue;
  ui: VillageUiState;
  autoPoll: boolean;
  pollIntervalSec: number;
}): string {
  const { workQueue, ui, autoPoll, pollIntervalSec } = params;
  const counts = ui.liveOnly
    ? workQueue?.live_counts || { needs_review: 0, in_progress: 0, closed: 0, total: 0 }
    : workQueue?.all_counts || { needs_review: 0, in_progress: 0, closed: 0, total: 0 };

  const qBtn = (
    bucket: "needs_review" | "in_progress" | "closed",
    icon: string,
    label: string,
    count: number,
    tone: string
  ) => {
    const active = ui.queueDrawerBucket === bucket;
    const pulse = bucket === "needs_review" && count > 0 ? "qpill-pulse" : "";
    return `
      <button
        class="qpill ${tone} ${active ? "qpill-selected" : ""} ${pulse}"
        data-queue-bucket="${bucket}"
        title="클릭해 ${label} 목록 열기/닫기"
      >
        <span class="qpill-ico">${icon}</span>
        <span>${label}</span>
        <span class="qpill-cnt mono">${count}</span>
      </button>
    `;
  };

  return `
    <div class="row compact-wq-group">
      ${qBtn("needs_review", "?", "확인 필요", counts.needs_review, "qpill-warn")}
      ${qBtn("in_progress", "⚔", "진행 중", counts.in_progress, "qpill-info")}
      ${qBtn("closed", "✔", "종료", counts.closed, "qpill-ok")}
      <button class="btn btn-xs ${ui.liveOnly ? "btn-active" : ""}" id="gg-live-toggle" title="Demo/Fixture 훈련·샌드박스 라운지 표시 여부 전환">
        ${ui.liveOnly ? "Live 전용" : "+훈련 라운지"}
      </button>
      <button class="btn btn-xs ${autoPoll ? "btn-success" : ""}" id="gg-wq-poll-btn" title="백그라운드 탭에서는 자동 일시정지">
        <span class="live-dot ${autoPoll ? "on" : ""}"></span>
        실시간 ${pollIntervalSec}초: ${autoPoll ? "ON" : "OFF"}
      </button>
    </div>
  `;
}

export function renderWorkQueueDrawer(params: {
  availableTasks: AvailableTaskItem[];
  workQueue?: WorkQueue;
  ui: VillageUiState;
}): string {
  const { availableTasks, workQueue, ui } = params;
  if (!ui.queueDrawerBucket) return "";

  const visibleTasks = ui.liveOnly
    ? availableTasks.filter((t) => t.is_live !== false)
    : availableTasks;
  const extItems = workQueue?.external_review_items || [];
  const bucket = ui.queueDrawerBucket;
  const matchedTasks = visibleTasks.filter((t) => (t.work_bucket || "in_progress") === bucket);
  const matchedExt = bucket === "needs_review" ? extItems.filter((e) => e.bucket === "needs_review") : [];
  const titleMap = {
    needs_review: "? 확인 필요 작업 (PM 확인 · Gate 3 · 외부 리뷰)",
    in_progress: "⚔ 진행 중 작업 (실행 · 폴링 중)",
    closed: "✔ 종료된 작업 (completed / aborted / failed)",
  };

  const taskCards = matchedTasks
    .map((t) => {
      const reasons = (t.review_reasons || [])
        .map((r) => `<span class="badge badge-warn">${esc(r)}</span>`)
        .join("");
      const g3 = t.gate3_latest && t.gate3_latest !== "none"
        ? `<span class="badge ${t.gate3_latest === "pass" ? "badge-ok" : "badge-err"}">Gate3:${esc(t.gate3_latest)}</span>`
        : "";
      return `
        <div class="qdrawer-item">
          <div class="row-between">
            <div class="row">
              <strong class="mono">${esc(t.task_id)}</strong>
              <span class="chip tiny">${esc(t.origin_label || t.source)}</span>
              <span class="badge">${esc(t.task_status)}</span>
              ${g3}
            </div>
            <div class="row">
              <button class="btn btn-xs" data-focus-house="${esc(t.house_id || "wsl2-house")}">오피스 포커스</button>
              <button
                class="btn btn-xs btn-primary"
                data-open-task-board="${esc(t.task_root)}:::${esc(t.task_id)}"
              >상세 보드</button>
            </div>
          </div>
          <div class="tiny muted">${esc(t.objective || t.purpose || "-")}</div>
          ${reasons ? `<div class="row">${reasons}</div>` : ""}
        </div>
      `;
    })
    .join("");

  const extCards = matchedExt
    .map(
      (ex) => `
        <div class="qdrawer-item qdrawer-ext">
          <div class="row-between">
            <div class="row">
              <span class="badge badge-info">리뷰 · 확인 대기</span>
              <strong>${esc(ex.title)}</strong>
            </div>
            <div class="row">
              <button class="btn btn-xs" data-focus-house="${esc(ex.house_id)}">QA 랩 포커스</button>
              <button class="btn btn-xs btn-primary" data-preview-file="${esc(ex.file_path)}">문서 미리보기</button>
            </div>
          </div>
          <div class="tiny muted">${esc(ex.summary)}</div>
          <div class="row">${ex.badges.map((b) => `<span class="chip tiny">${esc(b)}</span>`).join("")}</div>
        </div>
      `
    )
    .join("");

  return `
    <div class="qdrawer">
      <div class="row-between">
        <strong class="tiny">${esc(titleMap[bucket])} (${matchedTasks.length + matchedExt.length}건)</strong>
        <button class="btn btn-xs" data-close-qdrawer="1">닫기 ✕</button>
      </div>
      ${taskCards || extCards ? `<div class="qdrawer-list">${taskCards}${extCards}</div>` : `<div class="tiny muted">해당 분류의 항목이 없습니다.</div>`}
    </div>
  `;
}

/**
 * Legacy wrapper preserved for compatibility.
 */
export function renderWorkQueueBar(params: {
  availableTasks: AvailableTaskItem[];
  workQueue?: WorkQueue;
  ui: VillageUiState;
  autoPoll: boolean;
  pollIntervalSec: number;
}): string {
  return `
    <section class="work-queue-bar" aria-label="글로벌 작업 큐">
      ${renderWorkQueueInlineControls(params)}
      ${renderWorkQueueDrawer(params)}
    </section>
  `;
}

/**
 * Resolve the most specific anthropomorphized office animal sprite key for a unit.
 */
function resolveAnimalSprite(u: VillageUnit): string {
  const explicit = String(u.sprite || "").trim();
  const combined = `${u.name || ""} ${u.role || ""} ${u.id || ""}`;
  if (/devenv-cicd|개발기반/i.test(combined)) return "raccoon";
  if (/system-design|시스템설계/i.test(combined)) return "elephant";
  if (/swe-requirements|아키텍처/i.test(combined)) return "giraffe";
  if (explicit && explicit !== "knight_wsl") return explicit;
  if (/빌드|플래시|web\s*bridge/i.test(combined)) return "smith_win";
  if (/\bqa\b|리뷰어|기록원|심판관|서기관|\bjev\b|독립검증/i.test(combined)) return "judge";
  return explicit || "knight_wsl";
}

function animalEmojiForSprite(sprite: string): string {
  switch (sprite) {
    case "mayor":
      return "🦁";
    case "scout":
      return "🦊";
    case "guard_wsl":
    case "guard_win":
      return "🦉";
    case "raccoon":
      return "🦝";
    case "elephant":
      return "🐘";
    case "giraffe":
      return "🦒";
    case "smith_win":
    case "bear":
      return "🐻";
    case "judge":
    case "scribe":
    case "hawk":
      return "🦅";
    case "dummy":
    case "cat":
      return "🐱";
    default:
      return "🦫";
  }
}

/**
 * Render sharp 16x16 anthropomorphized office animal pixel-art sprite
 * wearing work outfits (zero external assets, crispEdges).
 */
function renderPixelUnitSvg(sprite: string, size = 34): string {
  let body = "";
  switch (sprite) {
    case "mayor": // 🦁 사자 PM (Golden fluffy mane + navy suit + gold/red tie)
      body = `
        <rect x="3" y="0" width="10" height="9" fill="#d97706" />
        <rect x="2" y="2" width="12" height="6" fill="#b45309" />
        <rect x="3" y="1" width="2" height="2" fill="#f59e0b" />
        <rect x="11" y="1" width="2" height="2" fill="#f59e0b" />
        <rect x="4" y="2" width="8" height="6" fill="#f59e0b" />
        <rect x="5" y="3" width="6" height="5" fill="#fde68a" />
        <rect x="6" y="4" width="1" height="1" fill="#111827" />
        <rect x="9" y="4" width="1" height="1" fill="#111827" />
        <rect x="7" y="5" width="2" height="1" fill="#78350f" />
        <rect x="6" y="6" width="4" height="2" fill="#fef3c7" />
        <rect x="3" y="9" width="10" height="5" fill="#1e3a5f" />
        <rect x="6" y="9" width="4" height="2" fill="#f8fafc" />
        <rect x="7" y="9" width="2" height="4" fill="#ef4444" />
        <rect x="7" y="10" width="2" height="1" fill="#f5c542" />
        <rect x="2" y="10" width="1" height="3" fill="#fde68a" />
        <rect x="13" y="10" width="1" height="3" fill="#fde68a" />
        <rect x="4" y="14" width="3" height="2" fill="#0f172a" />
        <rect x="9" y="14" width="3" height="2" fill="#0f172a" />
      `;
      break;

    case "scout": // 🦊 여우 에이전트 (Pointed orange ears, white muzzle, cyan hoodie + headset)
      body = `
        <rect x="2" y="0" width="3" height="3" fill="#ea580c" />
        <rect x="11" y="0" width="3" height="3" fill="#ea580c" />
        <rect x="2" y="0" width="1" height="1" fill="#1e293b" />
        <rect x="13" y="0" width="1" height="1" fill="#1e293b" />
        <rect x="3" y="1" width="1" height="2" fill="#fef3c7" />
        <rect x="12" y="1" width="1" height="2" fill="#fef3c7" />
        <rect x="3" y="3" width="10" height="5" fill="#f97316" />
        <rect x="4" y="6" width="8" height="2" fill="#fef3c7" />
        <rect x="5" y="4" width="1" height="2" fill="#0f172a" />
        <rect x="10" y="4" width="1" height="2" fill="#0f172a" />
        <rect x="7" y="6" width="2" height="1" fill="#111827" />
        <rect x="13" y="4" width="1" height="3" fill="#38bdf8" />
        <rect x="11" y="7" width="3" height="1" fill="#7dd3fc" />
        <rect x="1" y="10" width="2" height="3" fill="#ea580c" />
        <rect x="1" y="10" width="1" height="1" fill="#fef3c7" />
        <rect x="3" y="9" width="10" height="5" fill="#0284c7" />
        <rect x="6" y="9" width="4" height="2" fill="#bae6fd" />
        <rect x="7" y="11" width="2" height="3" fill="#0369a1" />
        <rect x="4" y="14" width="3" height="2" fill="#1e293b" />
        <rect x="9" y="14" width="3" height="2" fill="#1e293b" />
      `;
      break;

    case "guard_wsl": // 🦉 부엉이 PMO (Wise owl + round glasses + emerald/slate control vest)
    case "guard_win": {
      const vest = sprite === "guard_win" ? "#0e7490" : "#15803d";
      const trim = sprite === "guard_win" ? "#67e8f9" : "#86efac";
      body = `
        <rect x="3" y="0" width="2" height="2" fill="#78350f" />
        <rect x="11" y="0" width="2" height="2" fill="#78350f" />
        <rect x="3" y="2" width="10" height="6" fill="#92400e" />
        <rect x="4" y="3" width="3" height="3" fill="#e0f2fe" />
        <rect x="9" y="3" width="3" height="3" fill="#e0f2fe" />
        <rect x="5" y="4" width="1" height="1" fill="#f59e0b" />
        <rect x="10" y="4" width="1" height="1" fill="#f59e0b" />
        <rect x="7" y="4" width="2" height="1" fill="#94a3b8" />
        <rect x="7" y="6" width="2" height="2" fill="#f59e0b" />
        <rect x="3" y="8" width="10" height="6" fill="${vest}" />
        <rect x="5" y="9" width="6" height="4" fill="#fef3c7" />
        <rect x="6" y="10" width="1" height="1" fill="#b45309" />
        <rect x="9" y="10" width="1" height="1" fill="#b45309" />
        <rect x="3" y="9" width="1" height="4" fill="${trim}" />
        <rect x="12" y="9" width="1" height="4" fill="${trim}" />
        <rect x="5" y="14" width="2" height="2" fill="#f59e0b" />
        <rect x="9" y="14" width="2" height="2" fill="#f59e0b" />
      `;
      break;
    }

    case "raccoon": // 🦝 너구리 개발기반팀 (Bandit eye mask + silver fur + teal DevOps jacket)
      body = `
        <rect x="3" y="1" width="2" height="2" fill="#cbd5e1" />
        <rect x="11" y="1" width="2" height="2" fill="#cbd5e1" />
        <rect x="3" y="1" width="1" height="1" fill="#475569" />
        <rect x="12" y="1" width="1" height="1" fill="#475569" />
        <rect x="3" y="3" width="10" height="5" fill="#94a3b8" />
        <rect x="3" y="4" width="10" height="2" fill="#1e293b" />
        <rect x="5" y="4" width="1" height="1" fill="#f8fafc" />
        <rect x="10" y="4" width="1" height="1" fill="#f8fafc" />
        <rect x="5" y="6" width="6" height="2" fill="#f1f5f9" />
        <rect x="7" y="6" width="2" height="1" fill="#0f172a" />
        <rect x="1" y="10" width="2" height="3" fill="#475569" />
        <rect x="1" y="11" width="2" height="1" fill="#cbd5e1" />
        <rect x="3" y="9" width="10" height="5" fill="#0f766e" />
        <rect x="6" y="9" width="4" height="2" fill="#99f6e4" />
        <rect x="9" y="11" width="3" height="2" fill="#38bdf8" />
        <rect x="4" y="14" width="3" height="2" fill="#1e293b" />
        <rect x="9" y="14" width="3" height="2" fill="#1e293b" />
      `;
      break;

    case "elephant": // 🐘 코끼리 시스템설계팀 (Wide ears + curved trunk + indigo architect blazer)
      body = `
        <rect x="1" y="2" width="3" height="5" fill="#64748b" />
        <rect x="12" y="2" width="3" height="5" fill="#64748b" />
        <rect x="2" y="3" width="1" height="3" fill="#fda4af" />
        <rect x="13" y="3" width="1" height="3" fill="#fda4af" />
        <rect x="4" y="1" width="8" height="7" fill="#94a3b8" />
        <rect x="5" y="3" width="2" height="2" fill="#e0f2fe" />
        <rect x="9" y="3" width="2" height="2" fill="#e0f2fe" />
        <rect x="5" y="4" width="1" height="1" fill="#0f172a" />
        <rect x="10" y="4" width="1" height="1" fill="#0f172a" />
        <rect x="5" y="7" width="1" height="2" fill="#ffffff" />
        <rect x="10" y="7" width="1" height="2" fill="#ffffff" />
        <rect x="7" y="5" width="2" height="5" fill="#94a3b8" />
        <rect x="8" y="9" width="2" height="1" fill="#64748b" />
        <rect x="3" y="9" width="10" height="5" fill="#3730a3" />
        <rect x="6" y="9" width="4" height="2" fill="#c7d2fe" />
        <rect x="12" y="10" width="2" height="3" fill="#7dd3fc" />
        <rect x="4" y="14" width="3" height="2" fill="#475569" />
        <rect x="9" y="14" width="3" height="2" fill="#475569" />
      `;
      break;

    case "giraffe": // 🦒 기린 SWE 아키텍처팀 (Ossicone horns + spotted golden face + cobalt vest)
      body = `
        <rect x="5" y="0" width="1" height="2" fill="#92400e" />
        <rect x="10" y="0" width="1" height="2" fill="#92400e" />
        <rect x="3" y="2" width="2" height="1" fill="#facc15" />
        <rect x="11" y="2" width="2" height="1" fill="#facc15" />
        <rect x="5" y="1" width="6" height="8" fill="#facc15" />
        <rect x="6" y="2" width="1" height="1" fill="#92400e" />
        <rect x="9" y="5" width="1" height="1" fill="#92400e" />
        <rect x="5" y="3" width="1" height="1" fill="#0f172a" />
        <rect x="10" y="3" width="1" height="1" fill="#0f172a" />
        <rect x="5" y="6" width="6" height="2" fill="#fef08a" />
        <rect x="6" y="6" width="1" height="1" fill="#78350f" />
        <rect x="9" y="6" width="1" height="1" fill="#78350f" />
        <rect x="3" y="9" width="10" height="5" fill="#1d4ed8" />
        <rect x="6" y="9" width="4" height="3" fill="#f8fafc" />
        <rect x="7" y="9" width="2" height="3" fill="#60a5fa" />
        <rect x="4" y="14" width="3" height="2" fill="#92400e" />
        <rect x="9" y="14" width="3" height="2" fill="#92400e" />
      `;
      break;

    case "smith_win": // 🐻 곰 빌드·플래시 장인 (Round bear ears + tan snout + cyan/amber workshop apron)
    case "bear":
      body = `
        <rect x="2" y="1" width="3" height="2" fill="#78350f" />
        <rect x="11" y="1" width="3" height="2" fill="#78350f" />
        <rect x="3" y="1" width="1" height="1" fill="#fde68a" />
        <rect x="12" y="1" width="1" height="1" fill="#fde68a" />
        <rect x="3" y="2" width="10" height="6" fill="#92400e" />
        <rect x="5" y="4" width="1" height="1" fill="#0f172a" />
        <rect x="10" y="4" width="1" height="1" fill="#0f172a" />
        <rect x="6" y="5" width="4" height="3" fill="#fde68a" />
        <rect x="7" y="5" width="2" height="1" fill="#111827" />
        <rect x="2" y="9" width="12" height="5" fill="#0284c7" />
        <rect x="4" y="9" width="8" height="5" fill="#d97706" />
        <rect x="6" y="11" width="4" height="2" fill="#f59e0b" />
        <rect x="4" y="14" width="3" height="2" fill="#1e293b" />
        <rect x="9" y="14" width="3" height="2" fill="#1e293b" />
      `;
      break;

    case "judge": // 🦅 매 QA·리뷰어 (White crest + sharp yellow beak + visor + violet audit robe)
    case "scribe":
    case "hawk": {
      const robe = sprite === "scribe" ? "#4c1d95" : "#5b21b6";
      const accent = sprite === "scribe" ? "#e2ccff" : "#fbbf24";
      body = `
        <rect x="4" y="1" width="8" height="2" fill="#f8fafc" />
        <rect x="3" y="3" width="10" height="5" fill="#334155" />
        <rect x="5" y="4" width="2" height="1" fill="#38bdf8" />
        <rect x="9" y="4" width="2" height="1" fill="#fbbf24" />
        <rect x="7" y="5" width="2" height="3" fill="#facc15" />
        <rect x="7" y="7" width="1" height="1" fill="#d97706" />
        <rect x="3" y="8" width="10" height="6" fill="${robe}" />
        <rect x="6" y="9" width="4" height="4" fill="${accent}" />
        <rect x="12" y="9" width="2" height="4" fill="${sprite === "scribe" ? "#fef3c7" : "#a78bfa"}" />
        <rect x="4" y="14" width="3" height="2" fill="#f59e0b" />
        <rect x="9" y="14" width="3" height="2" fill="#f59e0b" />
      `;
      break;
    }

    case "dummy": // 🐱 고양이 인턴 (Pointy tabby ears + pink nose + whiskers + warm scarf)
    case "cat":
      body = `
        <rect x="3" y="0" width="2" height="3" fill="#f59e0b" />
        <rect x="11" y="0" width="2" height="3" fill="#f59e0b" />
        <rect x="3" y="1" width="1" height="2" fill="#fda4af" />
        <rect x="12" y="1" width="1" height="2" fill="#fda4af" />
        <rect x="3" y="3" width="10" height="5" fill="#fde68a" />
        <rect x="5" y="4" width="1" height="2" fill="#059669" />
        <rect x="10" y="4" width="1" height="2" fill="#059669" />
        <rect x="7" y="6" width="2" height="1" fill="#f43f5e" />
        <rect x="2" y="6" width="2" height="1" fill="#92400e" />
        <rect x="12" y="6" width="2" height="1" fill="#92400e" />
        <rect x="4" y="8" width="8" height="2" fill="#ea580c" />
        <rect x="3" y="10" width="10" height="4" fill="#475569" />
        <rect x="12" y="10" width="2" height="3" fill="#f59e0b" />
        <rect x="4" y="14" width="3" height="2" fill="#1e293b" />
        <rect x="9" y="14" width="3" height="2" fill="#1e293b" />
      `;
      break;

    default: // 🦫 비버 SWE 개발자 (knight_wsl / beaver: chestnut ears, dev glasses, cute buck teeth, emerald hoodie)
      body = `
        <rect x="3" y="1" width="2" height="2" fill="#78350f" />
        <rect x="11" y="1" width="2" height="2" fill="#78350f" />
        <rect x="3" y="2" width="10" height="6" fill="#92400e" />
        <rect x="4" y="3" width="3" height="2" fill="#38bdf8" />
        <rect x="9" y="3" width="3" height="2" fill="#38bdf8" />
        <rect x="5" y="4" width="1" height="1" fill="#0f172a" />
        <rect x="10" y="4" width="1" height="1" fill="#0f172a" />
        <rect x="7" y="4" width="2" height="1" fill="#1e293b" />
        <rect x="5" y="6" width="6" height="2" fill="#fcd34d" />
        <rect x="7" y="6" width="2" height="1" fill="#111827" />
        <rect x="7" y="7" width="2" height="2" fill="#ffffff" />
        <rect x="1" y="11" width="2" height="3" fill="#78350f" />
        <rect x="3" y="9" width="10" height="5" fill="#166534" />
        <rect x="6" y="9" width="4" height="2" fill="#86efac" />
        <rect x="7" y="11" width="2" height="2" fill="#22c55e" />
        <rect x="4" y="14" width="3" height="2" fill="#1e293b" />
        <rect x="9" y="14" width="3" height="2" fill="#1e293b" />
      `;
      break;
  }
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 16 16" shape-rendering="crispEdges" aria-hidden="true">
      ${body}
    </svg>
  `;
}

interface OfficeRoomMeta {
  floor: string;
  officeTitle: string;
  width: number;
  height: number;
}

function getOfficeRoomMeta(house: VillageHouse): OfficeRoomMeta {
  switch (house.id) {
    case "pm-hall":
      return { floor: "5F", officeTitle: "🦁 사자 PM 지휘본부", width: 336, height: 192 };
    case "pmo-tower":
      return { floor: "3F", officeTitle: "🦉 PMO · 🦝 개발기반팀", width: 336, height: 192 };
    case "wsl2-house":
      return { floor: "3F", officeTitle: "🦫 비버 SWE·Git 개발실", width: 344, height: 192 };
    case "sol-guild":
      return { floor: "2F", officeTitle: "🦅 매 QA·리뷰 랩", width: 344, height: 192 };
    case "windows-house":
      return { floor: "3F", officeTitle: "🐻 곰 빌드·플래시 공방", width: 344, height: 192 };
    case "training-hut":
      return { floor: "2F", officeTitle: "🐱 고양이 훈련·샌드박스", width: 344, height: 192 };
    default:
      return { floor: "1F", officeTitle: house.name, width: 336, height: 192 };
  }
}

/**
 * Subtle interior office backdrop SVG centered around (0, 0) inside a cutaway skyscraper floor.
 */
function renderOfficeInteriorBackdrop(houseId: string, themeColor: string, roomW: number): string {
  const innerW = roomW - 18;
  const x0 = -innerW / 2;
  // Shared glass window grid behind coworkers
  const windowGrid = `
    <rect x="${x0}" y="-60" width="${innerW}" height="114" rx="4" fill="#0d1521" opacity="0.72" />
    <line x1="${x0 + 78}" y1="-60" x2="${x0 + 78}" y2="54" stroke="#1e2d40" stroke-width="1" />
    <line x1="${x0 + 162}" y1="-60" x2="${x0 + 162}" y2="54" stroke="#1e2d40" stroke-width="1" />
    <line x1="${x0 + 246}" y1="-60" x2="${x0 + 246}" y2="54" stroke="#1e2d40" stroke-width="1" />
    <line x1="${x0}" y1="38" x2="${x0 + innerW}" y2="38" stroke="#243447" stroke-width="1.5" />
  `;

  switch (houseId) {
    case "pm-hall":
      return `
        ${windowGrid}
        <!-- Executive skyline panes & gold strategy monitor -->
        <rect x="-56" y="-54" width="112" height="24" rx="3" fill="#131f30" stroke="${themeColor}" stroke-width="0.9" opacity="0.65" />
        <rect x="-48" y="-48" width="28" height="4" fill="#f5b841" opacity="0.45" />
        <rect x="-48" y="-41" width="44" height="3" fill="#89ddff" opacity="0.4" />
        <rect x="8" y="-48" width="38" height="10" rx="2" fill="#1b2c42" />
      `;
    case "pmo-tower":
      return `
        ${windowGrid}
        <!-- Dual-OS Control Wallboard & CI/CD Rack -->
        <rect x="-148" y="-55" width="76" height="22" rx="3" fill="#101c2c" stroke="#3fb950" stroke-width="0.8" opacity="0.65" />
        <circle cx="-138" cy="-44" r="3" fill="#3fb950" opacity="0.8" />
        <rect x="-130" y="-47" width="46" height="5" fill="#58a6ff" opacity="0.4" />
        <rect x="72" y="-55" width="76" height="22" rx="3" fill="#101c2c" stroke="#39c5cf" stroke-width="0.8" opacity="0.65" />
        <circle cx="82" cy="-44" r="3" fill="#39c5cf" opacity="0.8" />
        <rect x="90" y="-47" width="46" height="5" fill="#2dd4bf" opacity="0.4" />
      `;
    case "wsl2-house":
      return `
        ${windowGrid}
        <!-- Emerald Git Wallboard & Dual-monitor developer workstations -->
        <rect x="-152" y="-55" width="90" height="22" rx="3" fill="#0f1f1a" stroke="#3fb950" stroke-width="0.8" opacity="0.65" />
        <rect x="-144" y="-49" width="34" height="4" fill="#3fb950" opacity="0.55" />
        <rect x="-144" y="-42" width="56" height="3" fill="#7ee787" opacity="0.35" />
        <rect x="66" y="-55" width="84" height="22" rx="3" fill="#111d2b" stroke="#22c55e" stroke-width="0.7" opacity="0.5" />
      `;
    case "sol-guild":
      return `
        ${windowGrid}
        <!-- Violet QA Oscilloscope & JEV Verdict Screen -->
        <rect x="-148" y="-55" width="84" height="22" rx="3" fill="#1a152e" stroke="#bc8cff" stroke-width="0.8" opacity="0.68" />
        <polyline points="-140,-42 -128,-48 -116,-40 -104,-50 -92,-42 -76,-46" fill="none" stroke="#c084fc" stroke-width="1.4" opacity="0.75" />
        <rect x="68" y="-55" width="80" height="22" rx="3" fill="#1a152e" stroke="#a855f7" stroke-width="0.8" opacity="0.55" />
      `;
    case "windows-house":
      return `
        ${windowGrid}
        <!-- Cyan Hardware Workbench & Web Bridge :4317 Monitor -->
        <rect x="-150" y="-55" width="84" height="22" rx="3" fill="#0f2029" stroke="#39c5cf" stroke-width="0.8" opacity="0.68" />
        <rect x="-142" y="-48" width="44" height="4" fill="#39c5cf" opacity="0.55" />
        <rect x="-142" y="-41" width="60" height="3" fill="#fbbf24" opacity="0.45" />
        <rect x="74" y="-55" width="76" height="22" rx="3" fill="#12212b" stroke="#38bdf8" stroke-width="0.7" opacity="0.55" />
      `;
    default: // training-hut
      return `
        ${windowGrid}
        <!-- Warm Amber Sandbox & Coffee Lounge -->
        <rect x="-148" y="-55" width="86" height="22" rx="3" fill="#231c12" stroke="#d29922" stroke-width="0.8" opacity="0.65" />
        <rect x="-140" y="-47" width="48" height="4" fill="#fbbf24" opacity="0.45" />
      `;
  }
}

/**
 * 3-Tower Twin-Skyscraper Coordinates (1360x760) with zero overlap:
 *  - Left Tower (Linux Dev Server): x=28..404 (center 216), 3F y=330, 2F y=575
 *  - Center Hub (HQ + PMO Skybridge): x=496..864 (center 680), 5F y=135, 3F y=425
 *  - Right Tower (Windows Local): x=956..1332 (center 1144), 3F y=330, 2F y=575
 */
const WIDE_HOUSE_POS: Record<string, { x: number; y: number }> = {
  "pm-hall": { x: 680, y: 135 },
  "pmo-tower": { x: 680, y: 425 },
  "wsl2-house": { x: 216, y: 330 },
  "sol-guild": { x: 216, y: 575 },
  "windows-house": { x: 1144, y: 330 },
  "training-hut": { x: 1144, y: 575 },
};

function getWidePos(house: VillageHouse): { x: number; y: number } {
  return WIDE_HOUSE_POS[house.id] || house.pos;
}

function shortUnitTag(u: VillageUnit): string {
  const sprite = resolveAnimalSprite(u);
  const ico = animalEmojiForSprite(sprite);
  const raw = String(u.name || "").trim();
  if (!raw) return `${ico}유닛`;
  if (/(?:촌장|사자)\s*PM/i.test(raw)) return `${ico}사자PM`;
  if (/개발기반/i.test(raw)) return `${ico}기반`;
  if (/시스템설계/i.test(raw)) return `${ico}설계`;
  if (/SWE\s*아키/i.test(raw)) return `${ico}아키`;
  if (/^SWE/i.test(raw)) return `${ico}SWE`;
  if (/빌드.*플래시/i.test(raw)) return `${ico}빌드`;
  if (/QA\s*·?\s*JEV|심판관\s*Sol/i.test(raw)) return `${ico}리뷰`;
  if (/^QA/i.test(raw)) return `${ico}QA`;
  if (/증빙\s*(?:기록원|서기관)/i.test(raw)) return `${ico}기록`;
  const gitMatch = raw.match(/Git\D*(\d+)/i);
  if (gitMatch) return `${ico}Git${gitMatch[1]}`;
  const scoutMatch = raw.match(/(?:정찰병|에이전트)\s+([A-Za-z0-9]+)/);
  if (scoutMatch) return `${ico}${scoutMatch[1].slice(0, 4)}`;
  if (/Windows\s*(?:PMO\s*관제사|경비대장)/i.test(raw)) return `${ico}Win`;
  if (/PMO\s*(?:관제사|경비대장)|Linux\s*VM.*(?:관제사|경비대장)|WSL2.*(?:관제사|경비대장)/i.test(raw)) return `${ico}VM`;
  const bridgeMatch = raw.match(/Web\s*Bridge\s*:?(\d+)/i);
  if (bridgeMatch) return `${ico}:${bridgeMatch[1]}`;
  if (/Web\s*Bridge/i.test(raw)) return `${ico}Brdg`;
  if (raw === ". (super)") return `${ico}super`;
  const hrnTail = raw.match(/^HRN-(?:\d+-)?([A-Za-z0-9]{2,6})$/i);
  if (hrnTail) return `${ico}#${hrnTail[1].slice(-4)}`;
  const cleaned = raw.replace(/^HRN-\d{8}-/i, "");
  return `${ico}${cleaned.length > 4 ? cleaned.slice(0, 4) : cleaned}`;
}

function extractUnitActionBubble(u: VillageUnit): { emoji: string; label: string } {
  const badge = String(u.action_badge || "").trim();
  const knownIcons = [
    "✏️", "📝", "📖", "🧪", "⚙️", "🔍", "🤝", "📨", "🔌", "🔧",
    "💬", "📥", "🧭", "💻", "🔨", "⚖️", "🌿", "⚒️", "📊", "⚔",
    "✅", "⚠️", "📁", "⚡", "🗼", "📜", "🏕️", "⬆️", "🦝", "🐘", "🦒",
  ];
  let emoji = "";
  for (const ico of knownIcons) {
    if (badge.includes(ico)) {
      emoji = ico;
      break;
    }
  }
  const stripped = badge
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/gu, "")
    .replace(/^[:\s·\-]+/, "")
    .trim();
  if (/편집/.test(stripped)) return { emoji: emoji || "✏️", label: "편집" };
  if (/생성/.test(stripped)) return { emoji: emoji || "📝", label: "작성" };
  if (/분석/.test(stripped)) return { emoji: emoji || "📖", label: "분석" };
  if (/검증/.test(stripped)) return { emoji: emoji || "🧪", label: "검증" };
  if (/웹검색/.test(stripped)) return { emoji: emoji || "🔍", label: "검색" };
  if (/위임/.test(stripped)) return { emoji: emoji || "🤝", label: "위임" };
  if (/Git|dirty|clean/i.test(stripped)) return { emoji: emoji || "🌿", label: "Git" };
  if (/CI|하네스/i.test(stripped)) return { emoji: emoji || "🦝", label: "CI/CD" };
  if (/Loopback|4317/i.test(stripped)) return { emoji: emoji || "⚒️", label: ":4317" };
  if (/빌드/.test(stripped)) return { emoji: emoji || "🔨", label: "빌드" };
  if (/JEV/i.test(stripped)) return { emoji: emoji || "⚖️", label: "JEV" };
  if (/SWE/i.test(stripped)) return { emoji: emoji || "💻", label: "SWE" };
  if (/아키/.test(stripped)) return { emoji: emoji || "🦒", label: "아키" };
  if (/설계/.test(stripped)) return { emoji: emoji || "🐘", label: "설계" };
  if (/실행/.test(stripped)) return { emoji: emoji || "⚔", label: "실행" };
  if (/대기/.test(stripped)) return { emoji: emoji || "⏸", label: "대기" };
  if (/감시/.test(stripped)) return { emoji: emoji || "🧭", label: "감시" };
  if (/완료/.test(stripped)) return { emoji: emoji || "✅", label: "완료" };
  if (stripped) {
    const short = stripped.split(/\s+/)[0].slice(0, 4);
    return { emoji: emoji || (u.active ? "⚡" : "·"), label: short };
  }
  if (u.active) return { emoji: emoji || "⚙️", label: "가동" };
  if (u.status === "completed") return { emoji: "✅", label: "완료" };
  if (u.status === "verifying") return { emoji: "?", label: "확인" };
  return { emoji: emoji || "·", label: "대기" };
}

function shortLinkChannelLabel(lnk: VillageLink): string {
  const cnt = lnk.recent_count > 0 ? ` (${lnk.recent_count})` : "";
  const compactCnt = lnk.recent_count > 0 ? `(${lnk.recent_count})` : "";
  switch (lnk.id) {
    case "pmo-to-wsl2":
      return `PMO↔Linux${compactCnt}`;
    case "pmo-to-windows":
      return `PMO↔Win${compactCnt}`;
    case "forbidden-pm-direct":
      return "직접 금지";
    case "wsl2-to-sol":
      return `QA 증빙${cnt}`;
    case "windows-to-sol":
      return `Win→QA 스모크${cnt}`;
    case "sol-to-pm":
      return `QA·JEV 판정${cnt}`;
    case "pm-to-pmo":
      return `inbox/CMD${cnt}`;
    case "pm-to-subagents":
      return `서브에이전트${cnt}`;
    default:
      return `${lnk.channel}${cnt}`;
  }
}

function getLinkPathDef(
  link: VillageLink,
  housesById: Map<string, VillageHouse>
): { d: string; labelX: number; labelY: number; maxPillW: number } | null {
  const fromH = housesById.get(link.from_house);
  const toH = housesById.get(link.to_house);
  if (!fromH || !toH) return null;
  const from = getWidePos(fromH);
  const to = getWidePos(toH);

  if (link.id === "pm-to-subagents") {
    return {
      d: `M ${from.x + 168} ${from.y - 26} C ${from.x + 272} ${from.y - 78}, ${from.x + 272} ${from.y + 22}, ${from.x + 168} ${from.y + 10}`,
      labelX: 1028,
      labelY: 102,
      maxPillW: 196,
    };
  }
  if (link.id === "pm-to-pmo") {
    return {
      d: `M ${from.x} ${from.y + 96} L ${to.x} ${to.y - 96}`,
      labelX: 680,
      labelY: 280,
      maxPillW: 190,
    };
  }
  if (link.id === "pmo-to-wsl2") {
    return {
      d: `M ${from.x - 168} 378 L ${to.x + 172} 378`,
      labelX: 450,
      labelY: 348,
      maxPillW: 84,
    };
  }
  if (link.id === "pmo-to-windows") {
    return {
      d: `M ${from.x + 168} 378 L ${to.x - 172} 378`,
      labelX: 910,
      labelY: 348,
      maxPillW: 84,
    };
  }
  if (link.id === "wsl2-to-sol") {
    return {
      d: `M ${from.x} ${from.y + 96} L ${to.x} ${to.y - 96}`,
      labelX: from.x,
      labelY: 452.5,
      maxPillW: 148,
    };
  }
  if (link.id === "windows-to-sol") {
    return {
      d: `M ${from.x - 172} ${from.y + 82} C 908 430, 914 595, 844 595 L ${to.x + 172} 595`,
      labelX: 680,
      labelY: 595,
      maxPillW: 186,
    };
  }
  if (link.id === "sol-to-pm") {
    return {
      d: `M ${from.x + 172} ${from.y - 60} C 474 515, 488 450, 488 378 L 488 158 C 488 124, 496 114, ${to.x - 168} 114`,
      labelX: 426,
      labelY: 112,
      maxPillW: 132,
    };
  }
  if (link.id === "forbidden-pm-direct") {
    return {
      d: `M ${from.x - 168} ${from.y + 54} Q 450 220, ${to.x + 172} ${to.y - 58}`,
      labelX: 450,
      labelY: 266,
      maxPillW: 80,
    };
  }

  return {
    d: `M ${from.x} ${from.y} L ${to.x} ${to.y}`,
    labelX: (from.x + to.x) / 2,
    labelY: (from.y + to.y) / 2,
    maxPillW: 160,
  };
}

interface SkyAtmosphereSpec {
  phase: "morning" | "day" | "dusk" | "night";
  phaseLabel: string;
  clockText: string;
  topColor: string;
  midColor: string;
  horizonColor: string;
  isNight: boolean;
  sunX: number;
  sunY: number;
  sunCore: string;
  sunHalo: string;
  moonX: number;
  moonY: number;
}

function computeSkyAtmosphere(ui: VillageUiState, generatedAt?: string): SkyAtmosphereSpec {
  const nowMs = Date.now();
  const kstDate = new Date(nowMs + 9 * 60 * 60 * 1000);
  let kstHour = kstDate.getUTCHours();
  let kstMin = kstDate.getUTCMinutes();
  if (generatedAt && Number.isNaN(nowMs)) {
    const m = String(generatedAt).match(/T(\d{2}):(\d{2})/);
    if (m) {
      kstHour = (Number(m[1]) + 9) % 24;
      kstMin = Number(m[2]);
    }
  }
  const pad = (n: number) => String(n).padStart(2, "0");
  const isOverride = ui.skyHourOverride !== null && Number.isFinite(ui.skyHourOverride);
  const hourFloat = isOverride ? Number(ui.skyHourOverride) : kstHour + kstMin / 60;
  const clockText = isOverride
    ? `${pad(Math.floor(hourFloat))}:00 KST (미리보기)`
    : `${pad(kstHour)}:${pad(kstMin)} KST`;

  // Celestial arc across 06:00..19:30 (avoiding Center 5F Penthouse 462..896 occlusion)
  const t = Math.max(0, Math.min(1, (hourFloat - 8.5) / 9.5));
  let sunX = 85 + t * 1135;
  let sunY = 124 - Math.sin(Math.max(0.06, t) * Math.PI) * 74;
  if (hourFloat >= 8.7 && hourFloat <= 9.3) {
    sunX = 140;
    sunY = 122;
  } else if (sunX >= 462 && sunX <= 896) {
    sunX = sunX < 610 ? 454 : 924;
    sunY = 54;
  }
  if (hourFloat >= 17.7 && hourFloat <= 18.4) {
    sunX = 1212;
    sunY = 118;
  }

  // Night crescent/full moon arc (around x=1082, y=66 at 22:00)
  const nightOffset = hourFloat >= 19.5 ? hourFloat - 19.5 : hourFloat + 4.5;
  const nightT = Math.max(0, Math.min(1, nightOffset / 10.5));
  const moonX = hourFloat >= 21.5 && hourFloat <= 22.5 ? 1082 : Math.round(920 + nightT * 310);
  const moonY = Math.round(82 - Math.sin(nightT * Math.PI) * 28);

  if (hourFloat >= 6.0 && hourFloat < 10.0) {
    return {
      phase: "morning",
      phaseLabel: "아침 일출",
      clockText,
      topColor: "#163554",
      midColor: "#356594",
      horizonColor: "#c88667",
      isNight: false,
      sunX: Math.round(sunX),
      sunY: Math.round(sunY),
      sunCore: "#fef08a",
      sunHalo: "#fb923c",
      moonX,
      moonY,
    };
  }
  if (hourFloat >= 10.0 && hourFloat < 16.5) {
    return {
      phase: "day",
      phaseLabel: "주간 맑음",
      clockText,
      topColor: "#153d63",
      midColor: "#245c8e",
      horizonColor: "#4881af",
      isNight: false,
      sunX: Math.round(sunX),
      sunY: Math.round(sunY),
      sunCore: "#fef9c3",
      sunHalo: "#facc15",
      moonX,
      moonY,
    };
  }
  if (hourFloat >= 16.5 && hourFloat < 19.5) {
    return {
      phase: "dusk",
      phaseLabel: "저녁 노을",
      clockText,
      topColor: "#171c36",
      midColor: "#593252",
      horizonColor: "#ba6244",
      isNight: false,
      sunX: Math.round(sunX),
      sunY: Math.round(sunY),
      sunCore: "#fed7aa",
      sunHalo: "#f97316",
      moonX,
      moonY,
    };
  }
  return {
    phase: "night",
    phaseLabel: "야간",
    clockText,
    topColor: "#080d18",
    midColor: "#111b2e",
    horizonColor: "#1a2538",
    isNight: true,
    sunX: 140,
    sunY: 122,
    sunCore: "#fef08a",
    sunHalo: "#fbbf24",
    moonX,
    moonY,
  };
}

function renderSkyWeatherEffectsSvg(weather: VillageSkyWeather, sky: SkyAtmosphereSpec): string {
  const clouds = [
    { x: 190, y: 84, s: 1.0, cls: "gg-cloud-slow" },
    { x: 432, y: 66, s: 0.78, cls: "gg-cloud-fast" },
    { x: 965, y: 78, s: 1.05, cls: "gg-cloud-slow" },
    { x: 1185, y: 96, s: 0.88, cls: "gg-cloud-fast" },
    { x: 315, y: 124, s: 0.82, cls: "gg-cloud-slow" },
  ];

  const cloudFill =
    weather === "rain"
      ? "#475569"
      : sky.isNight
        ? "#334155"
        : sky.phase === "dusk"
          ? "#9d6b7c"
          : "#dbeafe";
  const cloudOpacity = weather === "cloudy" || weather === "rain" ? "0.78" : weather === "snow" ? "0.62" : "0.24";

  const cloudsSvg =
    weather === "clear" && sky.isNight
      ? ""
      : (weather === "clear" ? clouds.slice(0, 2) : clouds)
          .map(
            (c) => `
          <g class="${c.cls}" transform="translate(${c.x}, ${c.y}) scale(${c.s})" opacity="${cloudOpacity}">
            <rect x="-34" y="-6" width="68" height="16" rx="8" fill="${cloudFill}" />
            <rect x="-22" y="-14" width="32" height="14" rx="7" fill="${cloudFill}" />
            <rect x="2" y="-11" width="22" height="12" rx="6" fill="${cloudFill}" />
          </g>
        `
          )
          .join("");

  if (weather === "cloudy") {
    return `
      <g style="pointer-events:none;">
        <rect x="0" y="0" width="1360" height="760" fill="rgba(15, 23, 42, 0.16)" />
        ${cloudsSvg}
      </g>
    `;
  }

  if (weather === "rain") {
    const drops: string[] = [];
    for (let i = 0; i < 34; i++) {
      const rx = ((i * 41 + 17) % 1330) + 15;
      const ry = (i * 59) % 620;
      const len = 14 + (i % 3) * 5;
      const animCls = i % 2 === 0 ? "gg-rain-drop-a" : "gg-rain-drop-b";
      drops.push(
        `<line class="${animCls}" x1="${rx}" y1="${ry}" x2="${rx - 5}" y2="${ry + len}" stroke="#7dd3fc" stroke-width="1.4" stroke-linecap="round" opacity="${0.34 + (i % 3) * 0.12}" />`
      );
    }
    return `
      <g style="pointer-events:none;">
        <rect x="0" y="0" width="1360" height="760" fill="rgba(12, 22, 38, 0.28)" />
        ${cloudsSvg}
        ${drops.join("")}
        <!-- Wet street specular sheen -->
        <rect x="40" y="716" width="240" height="2" fill="#38bdf8" opacity="0.22" />
        <rect x="560" y="726" width="290" height="2" fill="#38bdf8" opacity="0.22" />
        <rect x="980" y="718" width="260" height="2" fill="#38bdf8" opacity="0.22" />
      </g>
    `;
  }

  if (weather === "snow") {
    const flakes: string[] = [];
    for (let i = 0; i < 30; i++) {
      const sx = ((i * 47 + 23) % 1330) + 15;
      const sy = (i * 63) % 660;
      const sz = 2.5 + (i % 3) * 1.1;
      const animCls = i % 2 === 0 ? "gg-snow-flake-a" : "gg-snow-flake-b";
      flakes.push(
        `<rect class="${animCls}" x="${sx}" y="${sy}" width="${sz}" height="${sz}" rx="1" fill="#f8fafc" opacity="${0.55 + (i % 3) * 0.15}" />`
      );
    }
    return `
      <g style="pointer-events:none;">
        <rect x="0" y="0" width="1360" height="760" fill="rgba(186, 230, 253, 0.08)" />
        ${cloudsSvg}
        ${flakes.join("")}
        <!-- Subtle snow rim on tower rooftops -->
        <rect x="30" y="163" width="372" height="3" rx="1.5" fill="#e2e8f0" opacity="0.55" />
        <rect x="498" y="9" width="364" height="2.5" rx="1" fill="#e2e8f0" opacity="0.55" />
        <rect x="958" y="163" width="372" height="3" rx="1.5" fill="#e2e8f0" opacity="0.55" />
      </g>
    `;
  }

  // clear
  return `<g style="pointer-events:none;">${cloudsSvg}</g>`;
}

function renderVillageMapSvg(village: VillageSnapshot, ui: VillageUiState): string {
  const houses = village.houses || [];
  const visibleHouses = ui.liveOnly ? houses.filter((h) => h.is_live) : houses;
  const housesById = new Map(houses.map((h) => [h.id, h]));

  const visibleLinks = (village.links || []).filter((lnk) => {
    if (lnk.rule_kind === "forbidden" && !ui.showForbidden) return false;
    if (ui.liveOnly) {
      const fh = housesById.get(lnk.from_house);
      const th = housesById.get(lnk.to_house);
      if (fh && !fh.is_live) return false;
      if (th && !th.is_live) return false;
    }
    return true;
  });

  const sky = computeSkyAtmosphere(ui, village.generated_at);
  const celestialOpacity = ui.weather === "rain" ? "0.3" : ui.weather === "cloudy" ? "0.52" : "1";

  // Distant metropolitan skyline silhouettes behind the 3 main towers
  const bgTowers = [
    [12, 410, 44, 298], [418, 390, 32, 318], [452, 430, 38, 278],
    [872, 405, 36, 303], [912, 440, 36, 268], [1310, 415, 42, 293],
  ];
  const bgSkylineSvg = bgTowers
    .map(([bx, by, bw, bh]) => {
      const winDots: string[] = [];
      for (let wy = by + 16; wy < 690; wy += 24) {
        for (let wx = bx + 6; wx < bx + bw - 8; wx += 10) {
          if (((wx + wy) % 7) < 3) {
            const litColor =
              sky.isNight || sky.phase === "dusk"
                ? (wx + wy) % 5 === 0
                  ? "#f5b841"
                  : "#38bdf8"
                : "#64748b";
            const litOp = sky.isNight ? "0.55" : sky.phase === "dusk" ? "0.62" : "0.28";
            winDots.push(`<rect x="${wx}" y="${wy}" width="4" height="6" fill="${litColor}" opacity="${litOp}" />`);
          }
        }
      }
      return `
        <rect x="${bx}" y="${by}" width="${bw}" height="${bh}" fill="${sky.isNight ? "#0c1523" : "#162436"}" stroke="${sky.isNight ? "#162235" : "#22344c"}" stroke-width="1" />
        ${winDots.join("")}
      `;
    })
    .join("");

  // Twinkling stars (visible at night & dusk)
  const stars = [
    [68, 86, 2], [148, 66, 2], [244, 114, 1.5], [322, 74, 2], [392, 56, 1.5],
    [946, 48, 2], [1028, 36, 1.5], [1142, 62, 2], [1226, 44, 1.5], [1312, 82, 2],
  ];
  const starsSvg =
    sky.isNight || sky.phase === "dusk"
      ? stars
          .map(
            ([sx, sy, sr], idx) =>
              `<circle class="${idx % 2 === 0 ? "gg-star-twinkle" : ""}" cx="${sx}" cy="${sy}" r="${sr}" fill="#dbeafe" opacity="${sky.isNight ? (sr > 1.6 ? "0.78" : "0.48") : "0.24"}" />`
          )
          .join("")
      : "";

  // Sun (morning/day/dusk) or Crescent Moon (night)
  const celestialSvg = sky.isNight
    ? `
      <g transform="translate(${sky.moonX}, ${sky.moonY})" opacity="${celestialOpacity}" style="pointer-events:none;">
        <circle cx="0" cy="0" r="36" fill="url(#gg-moon-glow)" />
        <circle cx="0" cy="0" r="18" fill="#fef3c7" />
        <circle cx="7" cy="-4" r="15" fill="${sky.topColor}" />
      </g>
    `
    : `
      <g transform="translate(${sky.sunX}, ${sky.sunY})" opacity="${celestialOpacity}" style="pointer-events:none;">
        <circle cx="0" cy="0" r="46" fill="url(#gg-sun-glow)" />
        <circle cx="0" cy="0" r="22" fill="${sky.sunHalo}" opacity="0.45" />
        <circle cx="0" cy="0" r="16" fill="${sky.sunCore}" />
      </g>
    `;

  const weatherSvg = renderSkyWeatherEffectsSvg(ui.weather, sky);

  const linksSvg = visibleLinks
    .map((lnk) => {
      const def = getLinkPathDef(lnk, housesById);
      if (!def) return "";
      const isForbidden = lnk.rule_kind === "forbidden";
      const isSelected = ui.selectedLinkId === lnk.id;
      const isConnectedToHouse =
        !ui.selectedLinkId &&
        (lnk.from_house === ui.selectedHouseId || lnk.to_house === ui.selectedHouseId);
      const stroke = isForbidden
        ? "#f85149"
        : isSelected
          ? "#ffd166"
          : isConnectedToHouse
            ? "#7dd3fc"
            : lnk.active_recently
              ? "#38bdf8"
              : "#475569";
      const strokeWidth = isSelected ? 4.4 : isConnectedToHouse ? 3.5 : lnk.active_recently ? 2.8 : 2.1;
      const dash = isForbidden ? "8 5" : lnk.active_recently ? "7 4" : "4 5";
      const pathId = `gg-link-path-${lnk.id}`;

      const courierDot =
        !isForbidden && lnk.active_recently
          ? `
            <rect width="9" height="9" x="-4.5" y="-4.5" rx="2" fill="${isSelected ? "#ffd166" : "#58f287"}" stroke="#0b1220" stroke-width="1.4" shape-rendering="crispEdges">
              <animateMotion dur="${isSelected ? "2.5s" : "4.0s"}" repeatCount="indefinite" path="${def.d}" />
            </rect>
          `
          : "";

      const forbiddenCross = isForbidden
        ? `
          <g transform="translate(${def.labelX}, ${def.labelY - 22})">
            <rect x="-11" y="-11" width="22" height="22" rx="4" fill="#7f1d1d" stroke="#f85149" stroke-width="2" />
            <text x="0" y="5" text-anchor="middle" fill="#fecaca" font-size="14" font-weight="900">✕</text>
          </g>
        `
        : "";

      const lblText = shortLinkChannelLabel(lnk);
      const isNarrowGap = def.maxPillW <= 90;
      const pillW = isNarrowGap
        ? Math.min(def.maxPillW, Math.max(62, lblText.length * 6.0 + 10))
        : Math.min(def.maxPillW, Math.max(88, lblText.length * 7.8 + 18));
      const pillH = isNarrowGap ? 21 : 24;
      const pillY = -pillH / 2;
      const pillFontSize = isNarrowGap ? "9.8" : "11.5";

      return `
        <g class="rpg-link ${isSelected ? "selected" : ""}" data-village-link="${esc(lnk.id)}" style="cursor:pointer;">
          <title>${esc(lnk.channel)} — ${esc(lnk.summary)}</title>
          <path d="${def.d}" fill="none" stroke="transparent" stroke-width="20" />
          <path
            id="${esc(pathId)}"
            d="${def.d}"
            fill="none"
            stroke="${stroke}"
            stroke-width="${strokeWidth}"
            stroke-dasharray="${dash}"
            stroke-linecap="round"
            marker-end="${isForbidden ? "url(#gg-arr-red)" : isSelected ? "url(#gg-arr-gold)" : "url(#gg-arr-cyan)"}"
          />
          ${courierDot}
          ${forbiddenCross}
          <g transform="translate(${def.labelX}, ${def.labelY})">
            <rect
              x="${-pillW / 2}"
              y="${pillY}"
              width="${pillW}"
              height="${pillH}"
              rx="5"
              fill="${isForbidden ? "#3b0d0d" : isSelected ? "#1e293b" : "#0b1220"}"
              stroke="${isForbidden ? "#f85149" : isSelected ? "#ffd166" : "#475569"}"
              stroke-width="${isSelected ? "2.2" : "1.4"}"
            />
            <text x="0" y="${isNarrowGap ? "3.5" : "4"}" text-anchor="middle" fill="${isForbidden ? "#fecaca" : isSelected ? "#fef08a" : "#e2e8f0"}" font-size="${pillFontSize}" font-weight="800" font-family="ui-monospace, monospace">
              ${esc(lblText)}
            </text>
          </g>
        </g>
      `;
    })
    .join("");

  const housesSvg = visibleHouses
    .map((h) => {
      const pos = getWidePos(h);
      const meta = getOfficeRoomMeta(h);
      const roomW = meta.width;
      const roomH = meta.height;
      const halfW = roomW / 2;
      const halfH = roomH / 2;
      const isSelected = !ui.selectedLinkId && ui.selectedHouseId === h.id;
      const qm = markerMeta(h.quest_marker);

      // Sort active (LIVE) parallel units to the front so running teams always sit in visible desks
      const sortedUnits = [...h.units].sort((a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active)));
      const activeUnitsCount = h.units.filter((u) => u.active).length;
      const topUnit = sortedUnits[0];
      const rawSpeech = h.action_badge || topUnit?.action_badge || h.status_summary || topUnit?.speech || "";
      const speechPreview = rawSpeech.length > 34 ? `${rawSpeech.slice(0, 33)}…` : rawSpeech;

      const shownUnits = sortedUnits.slice(0, 4);
      const deskSpacing =
        shownUnits.length >= 4 ? 74 : shownUnits.length === 3 ? 88 : shownUnits.length === 2 ? 104 : 0;

      const unitActorsSvg = shownUnits
        .map((u, idx) => {
          const offset = (idx - (shownUnits.length - 1) / 2) * deskSpacing;
          const isUnitSelected = isSelected && ui.selectedUnitId === u.id;
          const spriteKey = resolveAnimalSprite(u);
          const tag = shortUnitTag(u);
          const bubble = extractUnitActionBubble(u);
          const bubbleText = `${bubble.emoji} ${bubble.label}`.trim();
          const bubbleW = Math.min(66, Math.max(46, bubbleText.length * 8.2 + 12));
          return `
            <g
              class="rpg-unit-actor ${isUnitSelected ? "selected" : ""}"
              transform="translate(${offset}, 4)"
              data-village-unit="${esc(h.id)}:::${esc(u.id)}"
              style="cursor:pointer;"
            >
              <title>${esc(u.name)} (${esc(u.role)}) — ${esc(u.action_badge || u.status)}: ${esc(u.speech)}</title>
              <rect x="-34" y="-48" width="68" height="86" fill="transparent" />
              ${
                isUnitSelected
                  ? `<ellipse class="rpg-unit-halo" cx="0" cy="0" rx="24" ry="23" fill="rgba(245, 197, 66, 0.2)" stroke="#ffd166" stroke-width="2.2" />`
                  : ""
              }
              <!-- Compact Action Speech Bubble right above animal's head -->
              <g transform="translate(0, -34)">
                <rect
                  x="${-bubbleW / 2}"
                  y="-10"
                  width="${bubbleW}"
                  height="19"
                  rx="5"
                  fill="${u.active ? "#0f2438" : "#0b1220"}"
                  stroke="${isUnitSelected ? "#ffd166" : u.active ? "#38bdf8" : "#475569"}"
                  stroke-width="${isUnitSelected || u.active ? "1.4" : "1"}"
                />
                <polygon points="-3,9 3,9 0,13" fill="${isUnitSelected ? "#ffd166" : u.active ? "#38bdf8" : "#475569"}" />
                <text x="0" y="3" text-anchor="middle" fill="${u.active ? "#e0f2fe" : "#cbd5e1"}" font-size="10.5" font-weight="700" font-family="ui-monospace, monospace">
                  ${esc(bubbleText)}
                </text>
              </g>

              <!-- 34px Anthropomorphized Office Animal Sprite -->
              <g transform="translate(-17, -17)">
                ${renderPixelUnitSvg(spriteKey, 34)}
              </g>
              ${
                u.active
                  ? `<circle class="rpg-unit-live-dot" cx="15" cy="-14" r="4" fill="#46d160" stroke="#0b1220" stroke-width="1.4" />`
                  : ""
              }

              <!-- Crisp Animal + Team Nameplate Pill below feet -->
              <g transform="translate(0, 27)">
                <rect
                  x="-34"
                  y="-8.5"
                  width="68"
                  height="17"
                  rx="4"
                  fill="${isUnitSelected ? "#3b2f0b" : "rgba(11, 18, 32, 0.96)"}"
                  stroke="${isUnitSelected ? "#ffd166" : h.theme_color}"
                  stroke-width="${isUnitSelected ? "1.6" : "1.1"}"
                />
                <text
                  x="0"
                  y="3.5"
                  text-anchor="middle"
                  fill="${isUnitSelected ? "#fef08a" : "#f8fafc"}"
                  font-size="10.2"
                  font-weight="800"
                  font-family="ui-monospace, monospace"
                >${esc(tag)}</text>
              </g>
            </g>
          `;
        })
        .join("");

      const overflowCount = Math.max(0, h.units.length - 4);
      const hasOverflow = overflowCount > 0;
      const ovW = overflowCount >= 10 ? 38 : 34;
      const ovCenterX = halfW - 34 - ovW / 2;

      // Place +N팀 overflow pill cleanly inside top room header strip (never overlapping 4th desk bubble)
      const overflowBadgeSvg = hasOverflow
        ? `
          <g transform="translate(${ovCenterX}, -80)">
            <title>총 ${h.units.length}팀 배정 (+${overflowCount}팀) · 클릭해 전체 팀원 보기</title>
            <rect x="${-ovW / 2}" y="-9" width="${ovW}" height="18" rx="9" fill="#1e293b" stroke="${h.theme_color}" stroke-width="1.2" />
            <text x="0" y="3.5" text-anchor="middle" fill="#7dd3fc" font-size="9.5" font-weight="800" font-family="ui-monospace, monospace">+${overflowCount}팀</text>
          </g>
        `
        : "";

      const parallelPillW = 66;
      const parallelRightEdge = hasOverflow ? halfW - 34 - ovW - 4 : halfW - 34;
      const parallelCenterX = parallelRightEdge - parallelPillW / 2;
      const countPillW = h.units.length >= 10 ? 38 : 32;
      const countCenterX = parallelRightEdge - countPillW / 2;

      const parallelPillSvg =
        activeUnitsCount >= 2
          ? `
            <g transform="translate(${parallelCenterX}, -80)">
              <rect x="${-parallelPillW / 2}" y="-10" width="${parallelPillW}" height="20" rx="10" fill="rgba(56, 189, 248, 0.16)" stroke="#38bdf8" stroke-width="1.2" />
              <text x="0" y="3.5" text-anchor="middle" fill="#7dd3fc" font-size="10" font-weight="800">⚡ 병렬 ${activeUnitsCount}팀</text>
            </g>
          `
          : `
            <g transform="translate(${countCenterX}, -80)">
              <rect x="${-countPillW / 2}" y="-9" width="${countPillW}" height="18" rx="9" fill="#162130" stroke="#334155" stroke-width="1" />
              <text x="0" y="3.5" text-anchor="middle" fill="#cbd5e1" font-size="10" font-weight="700" font-family="ui-monospace, monospace">${h.units.length}팀</text>
            </g>
          `;

      const questBadgeSvg =
        h.quest_marker && h.quest_marker !== "·"
          ? `
            <g class="rpg-qmarker ${qm.cls}" transform="translate(${halfW - 18}, -80)">
              <rect x="-11" y="-11" width="22" height="22" rx="5" fill="${qm.bg}" stroke="#0b1220" stroke-width="1.6" />
              <text x="0" y="5" text-anchor="middle" fill="${qm.color}" font-size="13.5" font-weight="900">${esc(h.quest_marker)}</text>
            </g>
          `
          : `
            <g transform="translate(${halfW - 18}, -80)">
              <circle cx="0" cy="0" r="8" fill="#162130" stroke="#334155" stroke-width="1" />
              <text x="0" y="3.5" text-anchor="middle" fill="#94a3b8" font-size="11" font-weight="800">·</text>
            </g>
          `;

      return `
        <g
          class="rpg-house ${isSelected ? "selected" : ""} ${h.is_live ? "" : "non-live"}"
          transform="translate(${pos.x}, ${pos.y})"
          data-village-house="${esc(h.id)}"
          style="cursor:pointer;"
        >
          <title>${esc(h.name)} (${esc(meta.floor)} ${esc(meta.officeTitle)}) — ${esc(h.status_summary)}</title>

          <!-- Cutaway Architectural Floor Card -->
          <rect
            x="${-halfW}"
            y="${-halfH}"
            width="${roomW}"
            height="${roomH}"
            rx="8"
            fill="#121b27"
            stroke="${isSelected ? "#f5c542" : h.theme_color}"
            stroke-width="${isSelected ? "2.6" : "1.6"}"
          />
          ${
            isSelected
              ? `<rect x="${-halfW - 3}" y="${-halfH - 3}" width="${roomW + 6}" height="${roomH + 6}" rx="10" fill="none" stroke="rgba(245, 197, 66, 0.35)" stroke-width="2" />`
              : ""
          }

          <!-- Top Floor Header Strip (strictly inside y=-96..-64) -->
          <path
            d="M ${-halfW + 1} ${-halfH + 8} Q ${-halfW + 1} ${-halfH + 1} ${-halfW + 8} ${-halfH + 1} L ${halfW - 8} ${-halfH + 1} Q ${halfW - 1} ${-halfH + 1} ${halfW - 1} ${-halfH + 8} L ${halfW - 1} -64 L ${-halfW + 1} -64 Z"
            fill="#0c131d"
          />
          <line x1="${-halfW + 1}" y1="-64" x2="${halfW - 1}" y2="-64" stroke="${isSelected ? "#f5c542" : h.theme_color}" stroke-width="1" opacity="0.55" />

          <!-- Floor Badge (5F / 3F / 2F) -->
          <rect x="${-halfW + 8}" y="-90" width="28" height="20" rx="4" fill="${h.theme_color}" opacity="0.22" stroke="${h.theme_color}" stroke-width="1" />
          <text x="${-halfW + 22}" y="-76" text-anchor="middle" fill="${h.theme_color}" font-size="11.5" font-weight="900" font-family="ui-monospace, monospace">${esc(meta.floor)}</text>

          <!-- Office Room Title -->
          <text x="${-halfW + 42}" y="-75.5" text-anchor="start" fill="#f8fafc" font-size="12" font-weight="800">
            ${esc(meta.officeTitle)}
          </text>

          ${parallelPillSvg}
          ${overflowBadgeSvg}
          ${questBadgeSvg}

          <!-- Subtle Interior Office Scene -->
          ${renderOfficeInteriorBackdrop(h.id, h.theme_color, roomW)}

          <!-- Clickable Animal Coworkers seated cleanly inside the floor -->
          ${unitActorsSvg}

          <!-- Bottom Live Status Bar (strictly inside y=+60..+88) -->
          <rect
            x="${-halfW + 8}"
            y="60"
            width="${roomW - 16}"
            height="28"
            rx="5"
            fill="#0b1220"
            stroke="${h.theme_color}"
            stroke-opacity="0.7"
            stroke-width="1.2"
          />
          <circle cx="${-halfW + 21}" cy="74" r="3.5" fill="${activeUnitsCount > 0 ? "#46d160" : h.theme_color}" />
          <text
            x="${-halfW + 31}"
            y="78"
            text-anchor="start"
            fill="#89ddff"
            font-size="11.5"
            font-weight="700"
            font-family="ui-monospace, monospace"
          >${esc(speechPreview)}</text>
        </g>
      `;
    })
    .join("");

  const trainingHiddenNote = ui.liveOnly
    ? `
      <g transform="translate(1144, 575)" opacity="0.52">
        <rect x="-172" y="-96" width="344" height="192" rx="8" fill="#101822" stroke="#475569" stroke-width="1.2" stroke-dasharray="6 4" />
        <text x="0" y="-12" text-anchor="middle" fill="#cbd5e1" font-size="13" font-weight="700">2F · 🐱 고양이 훈련·샌드박스 라운지</text>
        <text x="0" y="10" text-anchor="middle" fill="#94a3b8" font-size="11.5" font-family="ui-monospace, monospace">Live 전용 모드 숨김 (+훈련 라운지 클릭 시 표시)</text>
      </g>
    `
    : "";

  const skyBtn = (val: "auto" | "9" | "13" | "18" | "22", label: string) => {
    const active =
      (val === "auto" && ui.skyHourOverride === null) ||
      (val !== "auto" && ui.skyHourOverride === Number(val));
    return `<button class="btn btn-xs ${active ? "btn-active" : ""}" data-sky-hour="${val}" title="하늘 시간대 전환: ${label}">${label}</button>`;
  };
  const weatherBtn = (val: VillageSkyWeather, icon: string, title: string) =>
    `<button class="btn btn-xs ${ui.weather === val ? "btn-active" : ""}" data-sky-weather="${val}" title="날씨 전환: ${title}">${icon}</button>`;

  return `
    <div class="village-canvas-wrap">
      <div class="village-toolbar">
        <div class="row">
          <span class="rpg-title-chip">🏙️ geonGraph VILLAGE</span>
          <span class="tiny muted">동물 팀원·오피스 층·스카이브리지 클릭 → 실시간 상태/로그</span>
        </div>
        <div class="row sky-controls-group">
          <span class="badge badge-info mono tiny" title="현재 스카이 시간대: ${esc(sky.phaseLabel)}">🕒 ${esc(sky.clockText)}</span>
          <div class="sky-pill-group" role="group" aria-label="시간대 미리보기">
            ${skyBtn("auto", "실시간")}
            ${skyBtn("9", "09시")}
            ${skyBtn("13", "13시")}
            ${skyBtn("18", "18시")}
            ${skyBtn("22", "22시")}
          </div>
          <div class="sky-pill-group" role="group" aria-label="날씨 효과">
            ${weatherBtn("clear", "☀️", "맑음")}
            ${weatherBtn("cloudy", "⛅", "구름")}
            ${weatherBtn("rain", "🌧️", "비")}
            ${weatherBtn("snow", "❄️", "눈")}
          </div>
          <button class="btn btn-xs ${ui.showForbidden ? "btn-danger" : ""}" id="gg-toggle-forbidden">
            ${ui.showForbidden ? "✕ 금지 경계 표시 중" : "금지 경계 보기"}
          </button>
        </div>
      </div>

      <svg
        class="village-svg"
        viewBox="0 0 1360 760"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="geonGraph 동물농장 대도시 트윈타워 오피스 맵"
      >
        <defs>
          <linearGradient id="gg-dynamic-sky" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="${sky.topColor}" />
            <stop offset="56%" stop-color="${sky.midColor}" />
            <stop offset="100%" stop-color="${sky.horizonColor}" />
          </linearGradient>
          <radialGradient id="gg-sun-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="${sky.sunCore}" stop-opacity="0.95" />
            <stop offset="45%" stop-color="${sky.sunHalo}" stop-opacity="0.45" />
            <stop offset="100%" stop-color="${sky.sunHalo}" stop-opacity="0" />
          </radialGradient>
          <radialGradient id="gg-moon-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#fef3c7" stop-opacity="0.7" />
            <stop offset="100%" stop-color="#93c5fd" stop-opacity="0" />
          </radialGradient>
          <linearGradient id="gg-tower-body" x1="0%" y1="0%" x2="0%" y2="100%">
            <stop offset="0%" stop-color="#151f2d" />
            <stop offset="100%" stop-color="#0f1723" />
          </linearGradient>
          <marker id="gg-arr-cyan" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#7dd3fc" />
          </marker>
          <marker id="gg-arr-gold" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#ffd166" />
          </marker>
          <marker id="gg-arr-red" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">
            <path d="M 0 1 L 10 5 L 0 9 z" fill="#f85149" />
          </marker>
        </defs>

        <!-- Dynamic Time-of-Day City Skyline Backdrop -->
        <rect x="0" y="0" width="1360" height="760" fill="url(#gg-dynamic-sky)" />
        ${starsSvg}
        ${celestialSvg}
        ${bgSkylineSvg}

        <!-- City Street Avenue at bottom (y=708..760) -->
        <rect x="0" y="708" width="1360" height="52" fill="#0b111a" />
        <line x1="0" y1="708" x2="1360" y2="708" stroke="#263345" stroke-width="2" />
        <line x1="0" y1="734" x2="1360" y2="734" stroke="#293548" stroke-width="2" stroke-dasharray="18 14" />

        <!-- LEFT TOWER: 🐧 LINUX DEV SERVER TOWER (x=28..404) -->
        <g id="gg-tower-linux">
          <line x1="72" y1="132" x2="72" y2="164" stroke="#3fb950" stroke-width="2.5" />
          <circle cx="72" cy="130" r="4" fill="#46d160" />
          <rect x="28" y="164" width="376" height="544" rx="10" fill="url(#gg-tower-body)" stroke="#238636" stroke-width="2" />
          <!-- Emerald Rooftop Header (y=164..204) -->
          <rect x="28" y="164" width="376" height="40" rx="8" fill="#0d2218" stroke="#3fb950" stroke-width="1.6" />
          <text x="216" y="182" text-anchor="middle" fill="#7ee787" font-size="13.5" font-weight="900" font-family="ui-monospace, monospace">🐧 LINUX DEV SERVER TOWER</text>
          <text x="216" y="198" text-anchor="middle" fill="#94a3b8" font-size="10.5" font-weight="700" font-family="ui-monospace, monospace">Linux Dev Server · Remote Workspace</text>
          <!-- Internal Elevator Shaft 3F <-> 2F -->
          <rect x="202" y="426" width="28" height="53" fill="#0b131c" stroke="#2d4a3e" stroke-width="1.2" />
        </g>

        <!-- CENTER HUB TOWER: 🏙️ HQ · PMO SKYBRIDGE (x=496..864) -->
        <g id="gg-tower-hq">
          <line x1="680" y1="2" x2="680" y2="12" stroke="#f5b841" stroke-width="2.5" />
          <rect x="496" y="10" width="368" height="698" rx="10" fill="url(#gg-tower-body)" stroke="#3b5270" stroke-width="2" />
          <!-- Gold Crown Header (y=10..34) -->
          <rect x="496" y="10" width="368" height="24" rx="6" fill="#231c0b" stroke="#f5b841" stroke-width="1.5" />
          <text x="680" y="26.5" text-anchor="middle" fill="#fde68a" font-size="12" font-weight="900" font-family="ui-monospace, monospace">🏙️ HQ · PMO SKYBRIDGE</text>
          <!-- Central Glass Elevator Shaft (5F <-> 3F, y=231..329) -->
          <rect x="656" y="231" width="48" height="98" fill="#0a1626" stroke="#58a6ff" stroke-width="1.4" opacity="0.85" />
          <line x1="666" y1="231" x2="666" y2="329" stroke="#1e3a5f" stroke-width="1.2" />
          <line x1="694" y1="231" x2="694" y2="329" stroke="#1e3a5f" stroke-width="1.2" />
          <!-- Lower Glass Lobby Core (below 3F, y=528..696) -->
          <rect x="512" y="532" width="336" height="160" rx="8" fill="#0d1522" stroke="#26374d" stroke-width="1.2" />
          <text x="680" y="556" text-anchor="middle" fill="#64748b" font-size="11" font-weight="800" font-family="ui-monospace, monospace">DUAL-OS CONDUIT LOBBY · 1F</text>
        </g>

        <!-- RIGHT TOWER: 🪟 WINDOWS LOCAL TOWER (x=956..1332) -->
        <g id="gg-tower-windows">
          <line x1="1288" y1="132" x2="1288" y2="164" stroke="#39c5cf" stroke-width="2.5" />
          <circle cx="1288" cy="130" r="4" fill="#67e8f9" />
          <rect x="956" y="164" width="376" height="544" rx="10" fill="url(#gg-tower-body)" stroke="#1b7c83" stroke-width="2" />
          <!-- Sky-Blue Rooftop Header (y=164..204) -->
          <rect x="956" y="164" width="376" height="40" rx="8" fill="#0c2029" stroke="#39c5cf" stroke-width="1.6" />
          <text x="1144" y="182" text-anchor="middle" fill="#67e8f9" font-size="13.5" font-weight="900" font-family="ui-monospace, monospace">🪟 WINDOWS LOCAL TOWER</text>
          <text x="1144" y="198" text-anchor="middle" fill="#94a3b8" font-size="10.5" font-weight="700" font-family="ui-monospace, monospace">127.0.0.1:4317 · 윈도우 PC · C:\\work</text>
          <!-- Internal Shaft 3F <-> 2F -->
          <rect x="1130" y="426" width="28" height="53" fill="#0b151e" stroke="#204a56" stroke-width="1.2" />
        </g>

        <!-- LEFT & RIGHT GLASS SKYBRIDGES (y=366..390) -->
        <g id="gg-skybridges">
          <rect x="404" y="366" width="92" height="24" fill="rgba(88, 166, 255, 0.14)" stroke="#38bdf8" stroke-width="1.4" />
          <line x1="404" y1="366" x2="496" y2="390" stroke="#334155" stroke-width="1" opacity="0.55" />
          <line x1="404" y1="390" x2="496" y2="366" stroke="#334155" stroke-width="1" opacity="0.55" />

          <rect x="864" y="366" width="92" height="24" fill="rgba(57, 197, 207, 0.14)" stroke="#39c5cf" stroke-width="1.4" />
          <line x1="864" y1="366" x2="956" y2="390" stroke="#334155" stroke-width="1" opacity="0.55" />
          <line x1="864" y1="390" x2="956" y2="366" stroke="#334155" stroke-width="1" opacity="0.55" />
        </g>

        <!-- Top-left City Office Title Signboard (100% unobstructed in open sky) -->
        <g transform="translate(24, 18)">
          <rect x="0" y="0" width="398" height="34" rx="6" fill="rgba(11, 18, 32, 0.92)" stroke="#38bdf8" stroke-width="1.8" />
          <text x="199" y="21.5" text-anchor="middle" fill="#fef3c7" font-size="13.5" font-weight="800" font-family="ui-monospace, monospace">
            🏙️ geonGraph VILLAGE · 동물농장 대도시 오피스
          </text>
        </g>

        <!-- Legend box cleanly centered on bottom city avenue (y=714..748) -->
        <g transform="translate(24, 714)" font-family="ui-monospace, monospace" font-size="12">
          <rect x="0" y="0" width="602" height="34" rx="6" fill="rgba(11, 18, 32, 0.94)" stroke="#334155" stroke-width="1.4" />
          <text x="16" y="21.5" fill="#f5c542" font-weight="800">? 확인필요</text>
          <text x="108" y="21.5" fill="#4cc9f0" font-weight="800">⚔ 진행중</text>
          <text x="190" y="21.5" fill="#f85149" font-weight="800">! 경고</text>
          <text x="256" y="21.5" fill="#46d160" font-weight="800">✔ 종료</text>
          <text x="322" y="21.5" fill="#7dd3fc" font-weight="700">⚡ 병렬팀 가동 · 🦁🦊🦉🦝🦫🐘🦒🐻🦅🐱</text>
        </g>

        ${trainingHiddenNote}
        ${linksSvg}
        ${housesSvg}
        ${weatherSvg}
      </svg>
    </div>
  `;
}

function renderDirectoryTreeNodes(nodes: VillageTreeNode[], ui: VillageUiState, depth = 0): string {
  if (!nodes.length) {
    return `<div class="tiny muted" style="padding:6px;">표시할 파일 또는 디렉토리가 없습니다.</div>`;
  }
  return nodes
    .map((n) => {
      const padLeft = depth * 12;
      const recentDot = n.is_recent ? `<span class="tree-live-pill">LIVE</span>` : "";
      const badge = n.status_badge ? `<span class="badge badge-info tiny">${esc(n.status_badge)}</span>` : "";
      if (n.is_dir) {
        const isOpen = ui.treeOpenPaths.has(n.rel_path) || depth === 0;
        return `
          <details class="vtree-dir" data-vtree-dir="${esc(n.rel_path)}" ${isOpen ? "open" : ""}>
            <summary style="padding-left:${padLeft + 4}px;">
              <span class="row" style="gap:4px;min-width:0;">
                <span class="vtree-ico">📁</span>
                <span class="mono tiny">${esc(n.name)}</span>
                ${recentDot}
                ${badge}
              </span>
              <span class="mono tiny muted">${n.children.length}</span>
            </summary>
            <div class="vtree-children">
              ${renderDirectoryTreeNodes(n.children, ui, depth + 1)}
            </div>
          </details>
        `;
      }
      const isSelectedFile = ui.filePreview?.path === n.abs_path;
      return `
        <button
          class="vtree-file ${isSelectedFile ? "selected" : ""}"
          style="padding-left:${padLeft + 8}px;"
          data-preview-file="${esc(n.abs_path)}"
          title="${esc(n.abs_path)}"
        >
          <span class="row" style="gap:4px;min-width:0;flex:1;">
            <span class="vtree-ico">📄</span>
            <span class="mono tiny vtree-fname">${esc(n.name)}</span>
            ${recentDot}
            ${badge}
          </span>
          <span class="mono tiny muted">${esc(formatBytes(n.size_bytes))}</span>
        </button>
      `;
    })
    .join("");
}

function renderFilePreviewBox(ui: VillageUiState): string {
  if (ui.filePreviewLoading) {
    return `<div class="subcard tiny muted">파일 안전 미리보기 불러오는 중...</div>`;
  }
  const fp = ui.filePreview;
  if (!fp) return "";
  if (!fp.ok) {
    return `
      <div class="banner err">
        <div class="row-between">
          <strong>미리보기 차단/오류</strong>
          <button class="btn btn-xs" data-close-preview="1">닫기</button>
        </div>
        <div>${esc(fp.error || "파일을 읽을 수 없습니다.")}</div>
      </div>
    `;
  }
  return `
    <div class="subcard vpreview-box">
      <div class="row-between">
        <div class="row" style="min-width:0;">
          <strong class="mono tiny">${esc(fp.name || "file")}</strong>
          <span class="badge badge-ok tiny">읽기 전용 · 시크릿 마스킹</span>
          ${fp.truncated ? `<span class="badge badge-warn tiny">16KB 절단</span>` : ""}
        </div>
        <div class="row">
          ${
            fp.file_uri
              ? `<button class="btn btn-xs" data-open-uri="${esc(fp.file_uri)}" data-open-label="${esc(fp.name || "file")}">패널 열기</button>`
              : ""
          }
          <button class="btn btn-xs" data-close-preview="1">닫기</button>
        </div>
      </div>
      <div class="mono tiny muted break-all">${esc(fp.path || "")}</div>
      <pre class="code-box vpreview-code">${esc(fp.content || "")}</pre>
    </div>
  `;
}

function renderDialogueItemsHtml(dialogues: VillageDialogue[], emptyMsg = "표시할 대화가 없습니다."): string {
  if (!dialogues.length) {
    return `<div class="tiny muted" style="padding:8px;">${esc(emptyMsg)}</div>`;
  }
  return dialogues
    .map((d) => {
      const roleCls =
        d.speaker_role === "pm"
          ? "dlg-role-pm"
          : d.speaker_role === "pmo"
            ? "dlg-role-pmo"
            : d.speaker_role === "reviewer" || d.speaker_role === "scribe"
              ? "dlg-role-sol"
              : d.speaker_role === "subagent"
                ? "dlg-role-sub"
                : "dlg-role-worker";
      const route =
        d.from_house === d.to_house
          ? houseShortLabel(d.from_house)
          : `${houseShortLabel(d.from_house)} → ${houseShortLabel(d.to_house)}`;
      return `
        <div class="rpg-dlg-row">
          <div class="row-between">
            <div class="row" style="gap:5px;">
              <span class="mono tiny muted">${esc(formatKstShort(d.ts))}</span>
              <span class="dlg-speaker ${roleCls}">${esc(d.speaker)}</span>
              <span class="chip tiny">${esc(route)}</span>
              <span class="mono tiny muted">${esc(d.kind)}</span>
            </div>
            ${
              d.file_uri
                ? `<button class="btn btn-xs" data-open-uri="${esc(d.file_uri)}" data-open-label="${esc(d.kind)}">원본</button>`
                : ""
            }
          </div>
          <div class="rpg-dlg-text">“${esc(d.text)}”</div>
        </div>
      `;
    })
    .join("");
}

function renderVillageInspector(village: VillageSnapshot, ui: VillageUiState): string {
  const housesById = new Map((village.houses || []).map((h) => [h.id, h]));

  // Mode 1: Link Inspector
  if (ui.selectedLinkId) {
    const link = (village.links || []).find((l) => l.id === ui.selectedLinkId);
    if (link) {
      const fromH = housesById.get(link.from_house);
      const toH = housesById.get(link.to_house);
      const linkDialogues = (village.dialogues || []).filter((d) => d.link_id === link.id);
      const isForbidden = link.rule_kind === "forbidden";
      return `
        <aside class="village-inspector rpg-panel">
          <div class="row-between">
            <div class="row">
              <span class="badge ${isForbidden ? "badge-err" : "badge-ok"}">${isForbidden ? "✕ 금지 경계" : "공식 채널"}</span>
              <strong class="title-md">${esc(link.channel)}</strong>
            </div>
            <button class="btn btn-xs" data-clear-link="1">오피스로</button>
          </div>

          <div class="subcard">
            <div class="row-between">
              <div class="row">
                <button class="btn btn-xs" data-village-house="${esc(link.from_house)}">${esc(fromH?.icon || "")} ${esc(fromH?.name || link.from_house)}</button>
                <span class="mono">${link.direction === "bidirectional" ? "↔" : isForbidden ? "✕→" : "→"}</span>
                <button class="btn btn-xs" data-village-house="${esc(link.to_house)}">${esc(toH?.icon || "")} ${esc(toH?.name || link.to_house)}</button>
              </div>
              <span class="mono tiny muted">최근 ${link.recent_count}건</span>
            </div>
            <div class="tiny">${esc(link.summary)}</div>
            <div class="row">
              ${link.protocol_files.map((pf) => `<span class="chip mono tiny">${esc(pf)}</span>`).join("")}
            </div>
          </div>

          <div class="subcard">
            <div class="title-sm">두 팀 간 실제 대화 · 이벤트 (${linkDialogues.length})</div>
            <div class="rpg-dlg-list compact">
              ${renderDialogueItemsHtml(
                linkDialogues,
                isForbidden
                  ? "금지 경계는 정상적으로 차단되어 이벤트가 없습니다."
                  : "이 채널의 최근 기록된 이벤트가 없습니다."
              )}
            </div>
          </div>
        </aside>
      `;
    }
  }

  // Mode 2: House Inspector
  const house = housesById.get(ui.selectedHouseId) || village.houses?.[0];
  if (!house) {
    return `<aside class="village-inspector rpg-panel"><div class="tiny muted">표시할 오피스 팀이 없습니다.</div></aside>`;
  }

  const qm = markerMeta(house.quest_marker);
  const roomMeta = getOfficeRoomMeta(house);
  const sortedInspectorUnits = [...house.units].sort(
    (a, b) => Number(Boolean(b.active)) - Number(Boolean(a.active))
  );
  const activeUnitsCount = house.units.filter((u) => u.active).length;
  const selectedUnit = ui.selectedUnitId
    ? house.units.find((u) => u.id === ui.selectedUnitId) || null
    : null;
  const tabBtn = (id: "units" | "tree" | "links", label: string) =>
    `<button class="btn btn-xs ${ui.inspectorTab === id ? "btn-active" : ""}" data-vinsp-tab="${id}">${label}</button>`;

  const renderSpotlightHtml = (u: VillageUnit) => {
    const uqm = markerMeta(u.quest_marker);
    const spriteKey = resolveAnimalSprite(u);
    const reasonsHtml = (u.review_reasons || [])
      .map((r) => `<span class="badge badge-warn tiny">${esc(r)}</span>`)
      .join("");
    const activitiesHtml =
      Array.isArray(u.recent_activities) && u.recent_activities.length > 0
        ? `<div class="vunit-activity-list">${u.recent_activities
            .slice(0, 4)
            .map((a) => `<span class="chip mono tiny" title="${esc(a.text)}">${esc(a.badge)}</span>`)
            .join("")}</div>`
        : "";
    return `
      <div class="vunit-spotlight" aria-label="선택된 팀원 실시간 상태">
        <div class="row-between">
          <strong class="tiny vunit-spotlight-title">👤 선택된 동물 팀원 실시간 상태</strong>
          <div class="row" style="gap:5px;">
            ${
              u.task_id && u.task_root
                ? `<button class="btn btn-xs btn-primary" data-open-task-board="${esc(u.task_root)}:::${esc(u.task_id)}">상세 보드</button>`
                : ""
            }
            <button class="btn btn-xs" data-clear-unit="1">전체 팀원 보기</button>
          </div>
        </div>
        <div class="row" style="align-items:flex-start;gap:10px;">
          <div class="vunit-avatar vunit-avatar-lg">
            ${renderPixelUnitSvg(spriteKey, 38)}
            ${u.quest_marker !== "·" ? `<span class="vunit-qm" style="background:${uqm.bg};color:${uqm.color};">${esc(u.quest_marker)}</span>` : ""}
          </div>
          <div class="vunit-info">
            <div class="row" style="gap:6px;">
              <strong class="mono" style="font-size:15.5px;">${esc(animalEmojiForSprite(spriteKey))} ${esc(u.name)}</strong>
              <span class="tiny muted">${esc(u.role)}</span>
              ${u.active ? `<span class="badge badge-ok tiny">LIVE</span>` : `<span class="badge tiny">${esc(u.status)}</span>`}
              ${u.action_badge ? `<span class="badge badge-info tiny">${esc(u.action_badge)}</span>` : ""}
            </div>
            <div class="vunit-speech">💬 ${esc(u.speech)}</div>
            ${activitiesHtml}
            <div class="mono tiny muted">${esc(u.meta)}</div>
            ${reasonsHtml ? `<div class="row">${reasonsHtml}</div>` : ""}
          </div>
        </div>
      </div>
    `;
  };

  let bodyHtml = "";
  if (ui.inspectorTab === "units") {
    const spotlightHtml = selectedUnit ? renderSpotlightHtml(selectedUnit) : "";
    const unitsHtml = sortedInspectorUnits.length
      ? sortedInspectorUnits
          .map((u) => {
            const uqm = markerMeta(u.quest_marker);
            const spriteKey = resolveAnimalSprite(u);
            const isUnitSel = Boolean(selectedUnit && selectedUnit.id === u.id);
            const reasonsHtml = (u.review_reasons || [])
              .map((r) => `<span class="badge badge-warn tiny">${esc(r)}</span>`)
              .join("");
            return `
              <div class="vunit-card ${isUnitSel ? "unit-selected" : ""} ${u.active ? "unit-live" : ""}">
                <div class="vunit-avatar">
                  ${renderPixelUnitSvg(spriteKey, 30)}
                  ${u.quest_marker !== "·" ? `<span class="vunit-qm" style="background:${uqm.bg};color:${uqm.color};">${esc(u.quest_marker)}</span>` : ""}
                </div>
                <div class="vunit-info">
                  <div class="row-between">
                    <div class="row" style="gap:5px;">
                      <strong class="mono">${esc(animalEmojiForSprite(spriteKey))} ${esc(u.name)}</strong>
                      <span class="tiny muted">${esc(u.role)}</span>
                      ${u.active ? `<span class="badge badge-ok tiny">LIVE</span>` : ""}
                      ${u.action_badge ? `<span class="badge badge-info tiny">${esc(u.action_badge)}</span>` : ""}
                    </div>
                    <div class="row" style="gap:4px;">
                      <button
                        class="btn btn-xs ${isUnitSel ? "btn-active" : ""}"
                        data-village-unit="${esc(house.id)}:::${esc(u.id)}"
                        title="이 팀원 실시간 상태 포커스"
                      >${isUnitSel ? "선택됨" : "포커스"}</button>
                      ${
                        u.task_id && u.task_root
                          ? `<button class="btn btn-xs btn-primary" data-open-task-board="${esc(u.task_root)}:::${esc(u.task_id)}">상세 보드</button>`
                          : ""
                      }
                    </div>
                  </div>
                  <div class="vunit-speech">💬 ${esc(u.speech)}</div>
                  ${
                    Array.isArray(u.recent_activities) && u.recent_activities.length > 0
                      ? `<div class="vunit-activity-list">${u.recent_activities
                          .slice(0, 3)
                          .map((a) => `<span class="chip mono tiny" title="${esc(a.text)}">${esc(a.badge)}</span>`)
                          .join("")}</div>`
                      : ""
                  }
                  <div class="mono tiny muted">${esc(u.meta)}</div>
                  ${reasonsHtml ? `<div class="row">${reasonsHtml}</div>` : ""}
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="tiny muted">현재 배치된 팀원/태스크가 없습니다.</div>`;

    const extHtml = (house.external_items || []).length
      ? `
        <div class="subcard">
          <div class="title-sm">외부 확인 대기 항목 (${house.external_items!.length})</div>
          ${house.external_items!
            .map(
              (ex) => `
              <div class="vext-item">
                <div class="row-between">
                  <strong class="tiny">${esc(ex.title)}</strong>
                  <button class="btn btn-xs btn-primary" data-preview-file="${esc(ex.file_path)}">미리보기</button>
                </div>
                <div class="tiny muted">${esc(ex.summary)}</div>
                <div class="row">${ex.badges.map((b) => `<span class="chip tiny">${esc(b)}</span>`).join("")}</div>
              </div>
            `
            )
            .join("")}
        </div>
      `
      : "";

    bodyHtml = `${spotlightHtml}<div class="vunits-list">${unitsHtml}${extHtml}</div>${renderFilePreviewBox(ui)}`;
  } else if (ui.inspectorTab === "tree") {
    bodyHtml = `
      <div class="vtree-wrap">
        ${renderDirectoryTreeNodes(house.directory_tree || [], ui, 0)}
      </div>
      ${renderFilePreviewBox(ui)}
    `;
  } else {
    const houseLinks = (village.links || []).filter(
      (l) => l.from_house === house.id || l.to_house === house.id
    );
    const houseDialogues = (village.dialogues || [])
      .filter((d) => d.from_house === house.id || d.to_house === house.id)
      .slice(0, 15);
    bodyHtml = `
      <div class="subcard">
        <div class="title-sm">송·수신 연결 채널 (${houseLinks.length})</div>
        <div class="vlink-pills">
          ${houseLinks
            .map((l) => {
              const dir = l.from_house === house.id ? (l.direction === "bidirectional" ? "↔" : "→") : "←";
              const peer = l.from_house === house.id ? houseShortLabel(l.to_house) : houseShortLabel(l.from_house);
              return `
                <button class="btn btn-xs ${l.rule_kind === "forbidden" ? "btn-danger" : ""}" data-village-link="${esc(l.id)}">
                  ${esc(dir)} ${esc(peer)} · ${esc(l.channel)} (${l.recent_count})
                </button>
              `;
            })
            .join("")}
        </div>
      </div>
      <div class="subcard">
        <div class="title-sm">이 팀의 최근 대화 (${houseDialogues.length})</div>
        <div class="rpg-dlg-list compact">
          ${renderDialogueItemsHtml(houseDialogues, "이 팀과 관련된 최근 대화가 없습니다.")}
        </div>
      </div>
    `;
  }

  return `
    <aside class="village-inspector rpg-panel">
      <div class="row-between">
        <div class="row" style="min-width:0;">
          <span class="badge badge-info tiny mono">${esc(roomMeta.floor)}</span>
          <strong class="title-md">${esc(house.name)}</strong>
          ${
            activeUnitsCount >= 2
              ? `<span class="badge badge-ok vunit-parallel-pill tiny">⚡ 동시 가동 ${activeUnitsCount}팀</span>`
              : activeUnitsCount === 1
                ? `<span class="badge badge-ok tiny">⚡ 가동 1팀</span>`
                : ""
          }
          ${
            house.quest_marker !== "·"
              ? `<span class="badge" style="background:${qm.bg};color:${qm.color};border-color:${qm.bg};">${esc(house.quest_marker)} ${esc(qm.label)}</span>`
              : ""
          }
        </div>
        ${
          house.root_file_uri
            ? `<button class="btn btn-xs" data-open-uri="${esc(house.root_file_uri)}" data-open-label="${esc(house.name)}">루트</button>`
            : ""
        }
      </div>
      <div class="row" style="gap:6px;">
        ${house.team_tag ? `<span class="badge badge-info tiny">${esc(house.team_tag)}</span>` : ""}
        <span class="tiny muted">${esc(roomMeta.officeTitle)} · ${esc(house.display_subtitle || house.subtitle)} · ${esc(house.status_summary)}</span>
      </div>
      ${house.root_path ? `<div class="mono tiny muted break-all">${esc(house.root_path)}</div>` : ""}

      ${
        Array.isArray(house.telemetry_cards) && house.telemetry_cards.length > 0
          ? `
            <div class="vh-telemetry-grid">
              ${house.telemetry_cards
                .map(
                  (c) => `
                  <div class="vh-kpi vh-kpi-${esc(c.tone || "info")}">
                    <div class="tiny muted">${esc(c.label)}</div>
                    <div class="mono vh-kpi-val">${esc(c.value)}</div>
                    ${c.sub ? `<div class="mono tiny muted break-all">${esc(c.sub)}</div>` : ""}
                  </div>
                `
                )
                .join("")}
            </div>
          `
          : ""
      }

      <div class="row" style="border-top:1px solid var(--bd-secondary);padding-top:6px;">
        ${tabBtn("units", `팀원·태스크 (${house.units.length})`)}
        ${tabBtn("tree", "디렉토리 트리")}
        ${tabBtn("links", "연결·대화")}
      </div>

      ${bodyHtml}
    </aside>
  `;
}

function renderVillageDialogueBox(village: VillageSnapshot, ui: VillageUiState): string {
  const all = village.dialogues || [];
  const filtered = all.filter((d) => {
    if (ui.liveOnly && d.is_live === false) return false;
    if (ui.dialogueFilter === "all") return true;
    if (ui.dialogueFilter === "selected") {
      if (ui.selectedLinkId) return d.link_id === ui.selectedLinkId;
      return d.from_house === ui.selectedHouseId || d.to_house === ui.selectedHouseId;
    }
    if (ui.dialogueFilter === "sol") {
      return d.from_house === "sol-guild" || d.to_house === "sol-guild";
    }
    return d.link_id === ui.dialogueFilter;
  });

  const fBtn = (id: VillageUiState["dialogueFilter"], label: string) =>
    `<button class="btn btn-xs ${ui.dialogueFilter === id ? "btn-active" : ""}" data-vdlg-filter="${id}">${label}</button>`;

  return `
    <section class="rpg-dialogue-box">
      <div class="row-between">
        <div class="row">
          <span class="rpg-title-chip">💬 실시간 팀 대화 · 이벤트 로그</span>
          <span class="mono tiny muted">${filtered.length} / ${all.length}건</span>
        </div>
        <div class="row">
          ${fBtn("all", "전체")}
          ${fBtn("selected", "선택 대상")}
          ${fBtn("pm-to-pmo", "PM→PMO")}
          ${fBtn("pmo-to-wsl2", "PMO↔WSL2")}
          ${fBtn("pmo-to-windows", "PMO↔Win")}
          ${fBtn("sol", "QA·리뷰")}
          ${fBtn("pm-to-subagents", "서브에이전트")}
        </div>
      </div>
      <div class="rpg-dlg-list">
        ${renderDialogueItemsHtml(filtered.slice(0, 30), "선택된 필터에 해당하는 실시간 대화가 없습니다.")}
      </div>
    </section>
  `;
}

function renderVillageHudStrip(village: VillageSnapshot): string {
  const hud = village.hud;
  if (!hud) return "";
  const gitVal = hud.git_live
    ? `clean ${hud.git_clean}/${hud.git_total}${hud.git_dirty > 0 ? ` · dirty ${hud.git_dirty}` : ""}`
    : "Git 탭에서 조회";
  const gitTone = hud.git_live ? (hud.git_dirty > 0 ? "warn" : "ok") : "info";
  return `
    <div class="village-hud-grid" aria-label="오피스 실시간 텔레메트리 HUD">
      <button class="vhud-card vhud-info" data-focus-house="pm-hall" title="PM 지휘본부 포커스">
        <span class="vhud-label">🤖 활성 에이전트</span>
        <strong class="mono vhud-val">${hud.active_agents} / ${hud.total_agents} LIVE</strong>
      </button>
      <button class="vhud-card vhud-info" data-focus-house="wsl2-house" title="Linux VM · WSL2 하네스 팀 포커스">
        <span class="vhud-label">📋 실전 태스크</span>
        <strong class="mono vhud-val">${hud.real_tasks_count}건 탐지</strong>
      </button>
      <button class="vhud-card vhud-${gitTone}" data-tab="git" title="Git · 브랜치 탭으로 이동">
        <span class="vhud-label">🌿 멀티 리포 Git</span>
        <strong class="mono vhud-val">${esc(gitVal)}${hud.git_fp ? ` · #${esc(hud.git_fp)}` : ""}</strong>
      </button>
      <button class="vhud-card vhud-${hud.jev_count > 0 ? "ok" : "info"}" data-focus-house="sol-guild" title="QA · 독립 리뷰 랩 포커스">
        <span class="vhud-label">⚖️ JEV · 리뷰</span>
        <strong class="mono vhud-val">${hud.jev_count}건 수집</strong>
      </button>
      <button class="vhud-card vhud-${hud.pmo_vm_status === "running" || hud.pmo_win_status === "running" ? "ok" : "warn"}" data-focus-house="pmo-tower" title="PMO 관제탑 포커스">
        <span class="vhud-label">🗼 PMO 생존</span>
        <strong class="mono vhud-val">VM:${esc(hud.pmo_vm_status)} · Win:${esc(hud.pmo_win_status)}</strong>
      </button>
      <button class="vhud-card vhud-${hud.active_links > 0 ? "ok" : "info"}" data-focus-house="windows-house" title="Windows 로컬 공방 포커스">
        <span class="vhud-label">🔗 활성 통신 링크</span>
        <strong class="mono vhud-val">${hud.active_links} / ${hud.total_links} 활성</strong>
      </button>
    </div>
  `;
}

export function renderVillageSection(village: VillageSnapshot | undefined, ui: VillageUiState): string {
  if (!village || !Array.isArray(village.houses)) {
    return `
      <section class="card">
        <h2 class="title-md">🏢 geonGraph 대도시 오피스</h2>
        <div class="tiny muted">오피스 스냅샷을 불러오는 중입니다. 새로고침을 눌러 주세요.</div>
      </section>
    `;
  }

  return `
    <section class="village-root" data-sec="village" aria-label="geonGraph 오피스 관제 뷰">
      ${renderVillageHudStrip(village)}
      ${renderVillageMapSvg(village, ui)}
      <div class="village-bottom-grid">
        ${renderVillageDialogueBox(village, ui)}
        ${renderVillageInspector(village, ui)}
      </div>
    </section>
  `;
}
