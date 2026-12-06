/**
 * geonGraph Village — Retro Pixel/Dot RPG Village Map, Work Queue Bar,
 * Team House & Link Inspector, Live Directory Tree, and RPG Dialogue Feed.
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

export interface VillageUnit {
  id: string;
  name: string;
  role: string;
  sprite: string;
  status: string;
  work_bucket?: string;
  active: boolean;
  quest_marker: "?" | "⚔" | "!" | "✔" | "·" | string;
  speech: string;
  meta: string;
  ts: string | null;
  task_id: string | null;
  task_root: string | null;
  review_reasons?: string[];
}

export interface VillageHouse {
  id: string;
  name: string;
  subtitle: string;
  icon: string;
  theme_color: string;
  roof_color: string;
  is_live: boolean;
  pos: { x: number; y: number };
  root_path: string | null;
  root_file_uri: string | null;
  quest_marker: "?" | "⚔" | "!" | "✔" | "·" | string;
  status_summary: string;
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

export interface VillageUiState {
  liveOnly: boolean;
  queueDrawerBucket: null | "needs_review" | "in_progress" | "closed";
  selectedHouseId: string;
  selectedLinkId: string | null;
  inspectorTab: "units" | "tree" | "links";
  showForbidden: boolean;
  dialogueFilter: "all" | "selected" | "pm-to-pmo" | "pmo-to-wsl2" | "pmo-to-windows" | "sol" | "pm-to-subagents";
  treeOpenPaths: Set<string>;
  filePreview: VillageFilePreview | null;
  filePreviewLoading: boolean;
}

export function createInitialVillageUiState(): VillageUiState {
  return {
    liveOnly: true,
    queueDrawerBucket: null,
    selectedHouseId: "pm-hall",
    selectedLinkId: null,
    inspectorTab: "units",
    showForbidden: false,
    dialogueFilter: "all",
    treeOpenPaths: new Set<string>([".agents/.tasks", "sol", "windows/.config/ai-harness", "wsl2/.config/ai-harness"]),
    filePreview: null,
    filePreviewLoading: false,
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
      return "PM 성채";
    case "pmo-tower":
      return "PMO 탑";
    case "wsl2-house":
      return "WSL2 팀";
    case "windows-house":
      return "Win 공방";
    case "sol-guild":
      return "Sol 길드";
    case "training-hut":
      return "훈련장";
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
      <button class="btn btn-xs ${ui.liveOnly ? "btn-active" : ""}" id="gg-live-toggle" title="Demo/Fixture 훈련장 표시 여부 전환">
        ${ui.liveOnly ? "Live 전용" : "+훈련장"}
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
    needs_review: "? 확인 필요 퀘스트 (PM 확인 · Gate 3 · 외부 리뷰)",
    in_progress: "⚔ 진행 중 퀘스트 (실행 · 폴링 중)",
    closed: "✔ 종료된 퀘스트 (completed / aborted / failed)",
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
              <button class="btn btn-xs" data-focus-house="${esc(t.house_id || "wsl2-house")}">마을 포커스</button>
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
              <span class="badge badge-info">Sol / 외부 확인</span>
              <strong>${esc(ex.title)}</strong>
            </div>
            <div class="row">
              <button class="btn btn-xs" data-focus-house="${esc(ex.house_id)}">Sol 길드 포커스</button>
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
    <section class="work-queue-bar" aria-label="글로벌 퀘스트 작업 큐">
      ${renderWorkQueueInlineControls(params)}
      ${renderWorkQueueDrawer(params)}
    </section>
  `;
}

/**
 * Render miniature 16-bit pixel character SVG sprite (12x12 grid scaled to 24x24).
 */
function renderPixelUnitSvg(sprite: string, size = 24): string {
  const palettes: Record<string, { hat: string; body: string; accent: string }> = {
    mayor: { hat: "#f5c542", body: "#8c2f39", accent: "#ffe8a3" },
    scout: { hat: "#4cc9f0", body: "#264653", accent: "#a8dadc" },
    guard_wsl: { hat: "#3fb950", body: "#1e3a5f", accent: "#7ee787" },
    guard_win: { hat: "#39c5cf", body: "#1d3557", accent: "#a5f3fc" },
    knight_wsl: { hat: "#52b788", body: "#2d6a4f", accent: "#d8f3dc" },
    smith_win: { hat: "#f4a261", body: "#3d405b", accent: "#ffd166" },
    judge: { hat: "#bc8cff", body: "#3c1e70", accent: "#e2ccff" },
    scribe: { hat: "#d2a8ff", body: "#2c2250", accent: "#fef3c7" },
    dummy: { hat: "#d29922", body: "#6c584c", accent: "#fde68a" },
  };
  const p = palettes[sprite] || palettes.scout;
  return `
    <svg width="${size}" height="${size}" viewBox="0 0 12 12" shape-rendering="crispEdges" aria-hidden="true">
      <rect x="3" y="1" width="6" height="2" fill="${p.hat}" />
      <rect x="2" y="2" width="8" height="1" fill="${p.hat}" />
      <rect x="3" y="3" width="6" height="3" fill="#f6d5b0" />
      <rect x="4" y="4" width="1" height="1" fill="#111827" />
      <rect x="7" y="4" width="1" height="1" fill="#111827" />
      <rect x="2" y="6" width="8" height="4" fill="${p.body}" />
      <rect x="5" y="6" width="2" height="3" fill="${p.accent}" />
      <rect x="3" y="10" width="2" height="2" fill="#1f2937" />
      <rect x="7" y="10" width="2" height="2" fill="#1f2937" />
    </svg>
  `;
}

/**
 * Pixel-art building SVG centered around (0, 0) for each of the 6 team houses.
 */
function renderPixelBuildingGroup(houseId: string, roofColor: string, themeColor: string): string {
  switch (houseId) {
    case "pm-hall": // Citadel with battlements & golden banner
      return `
        <rect x="-46" y="-26" width="92" height="54" fill="#2b3445" stroke="#111827" stroke-width="2" />
        <rect x="-50" y="-36" width="18" height="14" fill="#3b475c" stroke="#111827" stroke-width="2" />
        <rect x="-16" y="-42" width="32" height="20" fill="${roofColor}" stroke="#111827" stroke-width="2" />
        <rect x="32" y="-36" width="18" height="14" fill="#3b475c" stroke="#111827" stroke-width="2" />
        <rect x="-46" y="-40" width="6" height="6" fill="#4b5a73" />
        <rect x="-38" y="-40" width="6" height="6" fill="#4b5a73" />
        <rect x="34" y="-40" width="6" height="6" fill="#4b5a73" />
        <rect x="42" y="-40" width="6" height="6" fill="#4b5a73" />
        <rect x="-2" y="-56" width="4" height="16" fill="#d4af37" />
        <rect x="2" y="-56" width="16" height="10" fill="${themeColor}" />
        <rect x="-12" y="4" width="24" height="24" fill="#5c3a21" stroke="#111827" stroke-width="2" />
        <rect x="-2" y="4" width="4" height="24" fill="#3e2615" />
        <rect x="-34" y="-12" width="12" height="12" fill="#ffd166" />
        <rect x="22" y="-12" width="12" height="12" fill="#ffd166" />
      `;
    case "pmo-tower": // Tall Dual-OS Beacon Watchtower
      return `
        <rect x="-28" y="-36" width="56" height="66" fill="#243044" stroke="#111827" stroke-width="2" />
        <rect x="-34" y="-46" width="68" height="14" fill="${roofColor}" stroke="#111827" stroke-width="2" />
        <rect x="-24" y="-56" width="12" height="10" fill="#3fb950" stroke="#111827" stroke-width="2" />
        <rect x="12" y="-56" width="12" height="10" fill="#39c5cf" stroke="#111827" stroke-width="2" />
        <rect x="-20" y="-52" width="4" height="4" fill="#d8f3dc" />
        <rect x="16" y="-52" width="4" height="4" fill="#e0fbfc" />
        <rect x="-10" y="-22" width="20" height="14" fill="#60a5fa" stroke="#111827" stroke-width="2" />
        <rect x="-6" y="-18" width="12" height="6" fill="#dbeafe" />
        <rect x="-10" y="6" width="20" height="24" fill="#1e293b" stroke="#111827" stroke-width="2" />
        <rect x="-6" y="10" width="12" height="16" fill="#38bdf8" opacity="0.45" />
      `;
    case "wsl2-house": // Timber & Emerald Guildhouse with chimney
      return `
        <rect x="20" y="-46" width="10" height="22" fill="#475569" stroke="#111827" stroke-width="2" />
        <rect x="22" y="-54" width="6" height="6" fill="#94a3b8" opacity="0.7" />
        <polygon points="-46,-16 0,-46 46,-16" fill="${roofColor}" stroke="#111827" stroke-width="2" />
        <rect x="-38" y="-16" width="76" height="44" fill="#2d3a34" stroke="#111827" stroke-width="2" />
        <rect x="-38" y="-16" width="76" height="6" fill="${themeColor}" opacity="0.55" />
        <rect x="-26" y="-2" width="14" height="12" fill="#7ee787" stroke="#111827" stroke-width="2" />
        <rect x="12" y="-2" width="14" height="12" fill="#7ee787" stroke="#111827" stroke-width="2" />
        <rect x="-8" y="8" width="16" height="20" fill="#6b4226" stroke="#111827" stroke-width="2" />
      `;
    case "windows-house": // Copper-roofed Forge Workshop
      return `
        <polygon points="-46,-16 0,-44 46,-16" fill="${roofColor}" stroke="#111827" stroke-width="2" />
        <rect x="-38" y="-16" width="76" height="44" fill="#23323b" stroke="#111827" stroke-width="2" />
        <rect x="-38" y="-16" width="76" height="6" fill="${themeColor}" opacity="0.55" />
        <rect x="-28" y="-4" width="18" height="14" fill="#38bdf8" stroke="#111827" stroke-width="2" />
        <rect x="-20" y="-4" width="2" height="14" fill="#111827" />
        <rect x="-28" y="2" width="18" height="2" fill="#111827" />
        <rect x="10" y="-4" width="18" height="14" fill="#fbbf24" stroke="#111827" stroke-width="2" />
        <rect x="-8" y="8" width="16" height="20" fill="#523620" stroke="#111827" stroke-width="2" />
      `;
    case "sol-guild": // Arcane Violet Review Library
      return `
        <polygon points="-48,-18 0,-48 48,-18" fill="${roofColor}" stroke="#111827" stroke-width="2" />
        <rect x="-40" y="-18" width="80" height="46" fill="#2a2240" stroke="#111827" stroke-width="2" />
        <rect x="-6" y="-36" width="12" height="12" fill="${themeColor}" stroke="#111827" stroke-width="2" />
        <rect x="-30" y="-4" width="14" height="16" fill="#d8b4fe" stroke="#111827" stroke-width="2" />
        <rect x="16" y="-4" width="14" height="16" fill="#d8b4fe" stroke="#111827" stroke-width="2" />
        <rect x="-10" y="6" width="20" height="22" fill="#4c1d95" stroke="#111827" stroke-width="2" />
        <rect x="-6" y="10" width="12" height="18" fill="#a78bfa" opacity="0.5" />
      `;
    default: // training-hut
      return `
        <polygon points="-38,-12 0,-38 38,-12" fill="${roofColor}" stroke="#111827" stroke-width="2" />
        <rect x="-30" y="-12" width="60" height="36" fill="#3d3124" stroke="#111827" stroke-width="2" />
        <rect x="-20" y="0" width="10" height="10" fill="#fde68a" stroke="#111827" stroke-width="2" />
        <rect x="4" y="6" width="14" height="18" fill="#5c4028" stroke="#111827" stroke-width="2" />
      `;
  }
}

/**
 * Wide 1280x550 coordinates so all 6 team houses, enlarged buildings,
 * signboards (15-16px), speech strips (12px), and channel pills (12.5px)
 * spread generously across the full width with zero overlap.
 */
const WIDE_HOUSE_POS: Record<string, { x: number; y: number }> = {
  "pm-hall": { x: 640, y: 102 },
  "pmo-tower": { x: 640, y: 286 },
  "wsl2-house": { x: 215, y: 286 },
  "windows-house": { x: 1065, y: 286 },
  "sol-guild": { x: 640, y: 462 },
  "training-hut": { x: 1075, y: 466 },
};

function getWidePos(house: VillageHouse): { x: number; y: number } {
  return WIDE_HOUSE_POS[house.id] || house.pos;
}

function getLinkPathDef(
  link: VillageLink,
  housesById: Map<string, VillageHouse>
): { d: string; labelX: number; labelY: number } | null {
  const fromH = housesById.get(link.from_house);
  const toH = housesById.get(link.to_house);
  if (!fromH || !toH) return null;
  const from = getWidePos(fromH);
  const to = getWidePos(toH);

  if (link.id === "pm-to-subagents") {
    return {
      d: `M ${from.x + 74} ${from.y - 16} C ${from.x + 210} ${from.y - 76}, ${from.x + 210} ${from.y + 42}, ${from.x + 76} ${from.y + 22}`,
      labelX: from.x + 238,
      labelY: from.y - 12,
    };
  }
  if (link.id === "pm-to-pmo") {
    return {
      d: `M ${from.x} ${from.y + 76} L ${to.x} ${to.y - 82}`,
      labelX: from.x + 128,
      labelY: (from.y + to.y) / 2 - 2,
    };
  }
  if (link.id === "pmo-to-wsl2") {
    return {
      d: `M ${from.x - 54} ${from.y} L ${to.x + 70} ${to.y}`,
      labelX: (from.x + to.x) / 2 + 8,
      labelY: from.y - 24,
    };
  }
  if (link.id === "pmo-to-windows") {
    return {
      d: `M ${from.x + 54} ${from.y} L ${to.x - 70} ${to.y}`,
      labelX: (from.x + to.x) / 2 - 8,
      labelY: from.y - 24,
    };
  }
  if (link.id === "wsl2-to-sol") {
    return {
      d: `M ${from.x + 16} ${from.y + 72} Q ${from.x + 68} ${to.y - 8}, ${to.x - 78} ${to.y - 4}`,
      labelX: 374,
      labelY: 438,
    };
  }
  if (link.id === "windows-to-sol") {
    return {
      d: `M ${from.x - 24} ${from.y + 72} Q ${from.x - 86} ${to.y - 34}, ${to.x + 78} ${to.y - 8}`,
      labelX: 882,
      labelY: 416,
    };
  }
  if (link.id === "sol-to-pm") {
    return {
      d: `M ${from.x - 78} ${from.y + 18} C 56 502, 48 106, ${to.x - 78} ${to.y - 4}`,
      labelX: 196,
      labelY: 112,
    };
  }
  if (link.id === "forbidden-pm-direct") {
    return {
      d: `M ${from.x - 68} ${from.y + 22} L ${to.x + 50} ${to.y - 68}`,
      labelX: 438,
      labelY: 170,
    };
  }

  return {
    d: `M ${from.x} ${from.y} L ${to.x} ${to.y}`,
    labelX: (from.x + to.x) / 2,
    labelY: (from.y + to.y) / 2,
  };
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

  // Pixel trees decoration distributed nicely around the wide 1280x550 map
  const trees = [
    [92, 62], [156, 48], [330, 56], [964, 52], [1160, 62], [1222, 114],
    [1224, 232], [58, 376], [96, 480], [344, 514], [898, 512], [1226, 390],
  ];
  const treesSvg = trees
    .map(
      ([tx, ty]) => `
      <g transform="translate(${tx},${ty}) scale(1.25)" shape-rendering="crispEdges" opacity="0.88">
        <rect x="-3" y="4" width="6" height="10" fill="#5c3a21" />
        <rect x="-10" y="-8" width="20" height="14" fill="#1b4332" />
        <rect x="-6" y="-14" width="12" height="8" fill="#2d6a4f" />
        <rect x="-2" y="-10" width="4" height="4" fill="#40916c" />
      </g>
    `
    )
    .join("");

  // Warm torch lanterns around central PMO cobblestone plaza
  const lanterns = [
    [540, 212], [740, 212], [540, 358], [740, 358],
  ];
  const lanternsSvg = lanterns
    .map(
      ([lx, ly]) => `
      <g transform="translate(${lx},${ly}) scale(1.2)">
        <circle cx="0" cy="-6" r="18" fill="url(#gg-torch-glow)" />
        <rect x="-2" y="-6" width="4" height="14" fill="#475569" shape-rendering="crispEdges" />
        <rect x="-3" y="-11" width="6" height="6" fill="#fbbf24" shape-rendering="crispEdges" />
      </g>
    `
    )
    .join("");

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
            : "#64748b";
      const strokeWidth = isSelected ? 4.8 : isConnectedToHouse ? 3.8 : 2.8;
      const dash = isForbidden ? "9 6" : lnk.active_recently ? "8 5" : "5 6";
      const pathId = `gg-link-path-${lnk.id}`;

      const courierDot =
        !isForbidden && lnk.active_recently
          ? `
            <rect width="10" height="10" x="-5" y="-5" fill="${isSelected ? "#ffd166" : "#58f287"}" stroke="#0b1220" stroke-width="1.5" shape-rendering="crispEdges">
              <animateMotion dur="${isSelected ? "2.6s" : "4.2s"}" repeatCount="indefinite" path="${def.d}" />
            </rect>
          `
          : "";

      const forbiddenCross = isForbidden
        ? `
          <g transform="translate(${def.labelX}, ${def.labelY - 22})">
            <rect x="-13" y="-13" width="26" height="26" rx="3" fill="#7f1d1d" stroke="#f85149" stroke-width="2.2" />
            <text x="0" y="6" text-anchor="middle" fill="#fecaca" font-size="16" font-weight="900">✕</text>
          </g>
        `
        : "";

      const lblText = lnk.recent_count > 0 ? `${lnk.channel} (${lnk.recent_count})` : lnk.channel;
      const pillW = Math.min(248, Math.max(122, lblText.length * 8.6 + 24));

      return `
        <g class="rpg-link ${isSelected ? "selected" : ""}" data-village-link="${esc(lnk.id)}" style="cursor:pointer;">
          <path d="${def.d}" fill="none" stroke="transparent" stroke-width="22" />
          <path
            id="${esc(pathId)}"
            d="${def.d}"
            fill="none"
            stroke="${stroke}"
            stroke-width="${strokeWidth}"
            stroke-dasharray="${dash}"
            stroke-linecap="square"
            marker-end="${isForbidden ? "url(#gg-arr-red)" : isSelected ? "url(#gg-arr-gold)" : "url(#gg-arr-cyan)"}"
          />
          ${courierDot}
          ${forbiddenCross}
          <g transform="translate(${def.labelX}, ${def.labelY})">
            <rect
              x="${-pillW / 2}"
              y="-13"
              width="${pillW}"
              height="26"
              rx="5"
              fill="${isForbidden ? "#3b0d0d" : isSelected ? "#1e293b" : "#0b1220"}"
              stroke="${isForbidden ? "#f85149" : isSelected ? "#ffd166" : "#475569"}"
              stroke-width="${isSelected ? "2.4" : "1.6"}"
            />
            <text x="0" y="4.5" text-anchor="middle" fill="${isForbidden ? "#fecaca" : isSelected ? "#fef08a" : "#e2e8f0"}" font-size="12.5" font-weight="800" font-family="ui-monospace, monospace">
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
      const isSelected = !ui.selectedLinkId && ui.selectedHouseId === h.id;
      const qm = markerMeta(h.quest_marker);
      const topUnit = h.units[0];
      const rawSpeech = topUnit?.speech || h.status_summary;
      const speechPreview = rawSpeech.length > 26 ? `${rawSpeech.slice(0, 25)}…` : rawSpeech;
      const miniSprites = h.units
        .slice(0, 5)
        .map((u, idx) => {
          const offset = (idx - Math.min(4, h.units.length - 1) / 2) * 26;
          return `
            <g transform="translate(${offset - 11}, 36)">
              ${renderPixelUnitSvg(u.sprite, 22)}
              ${u.active ? `<circle cx="19" cy="4" r="3.5" fill="#46d160" stroke="#0b1220" stroke-width="1.2" />` : ""}
            </g>
          `;
        })
        .join("");

      const badgeText = `${h.name}`;
      const plateW = Math.max(162, badgeText.length * 13 + 30);
      const speechW = Math.min(238, Math.max(164, speechPreview.length * 8.4 + 22));

      return `
        <g
          class="rpg-house ${isSelected ? "selected" : ""} ${h.is_live ? "" : "non-live"}"
          transform="translate(${pos.x}, ${pos.y})"
          data-village-house="${esc(h.id)}"
          style="cursor:pointer;"
        >
          <!-- Ground shadow / selection pad -->
          <ellipse
            cx="0"
            cy="42"
            rx="84"
            ry="24"
            fill="${isSelected ? "rgba(245, 197, 66, 0.24)" : "rgba(0, 0, 0, 0.42)"}"
            stroke="${isSelected ? "#f5c542" : "none"}"
            stroke-width="${isSelected ? "3" : "0"}"
            stroke-dasharray="${isSelected ? "8 4" : ""}"
          />

          <!-- Enlarged 1.38x Building Pixel Art -->
          <g transform="scale(1.38)" shape-rendering="crispEdges">
            ${renderPixelBuildingGroup(h.id, h.roof_color, h.theme_color)}
          </g>

          <!-- Quest Marker floating above roof -->
          ${
            h.quest_marker && h.quest_marker !== "·"
              ? `
                <g class="rpg-qmarker ${qm.cls}" transform="translate(66, -56)">
                  <rect x="-15" y="-15" width="30" height="30" rx="5" fill="${qm.bg}" stroke="#0b1220" stroke-width="2.5" shape-rendering="crispEdges" />
                  <text x="0" y="6.5" text-anchor="middle" fill="${qm.color}" font-size="18" font-weight="900">${esc(h.quest_marker)}</text>
                </g>
              `
              : ""
          }

          <!-- Enlarged House Name Signboard -->
          <g transform="translate(0, -76)">
            <rect
              x="${-plateW / 2}"
              y="-14"
              width="${plateW}"
              height="28"
              rx="5"
              fill="${isSelected ? "#261f0d" : "#0b1220"}"
              stroke="${isSelected ? "#f5c542" : h.theme_color}"
              stroke-width="${isSelected ? "2.8" : "2"}"
            />
            <text x="0" y="5.5" text-anchor="middle" fill="#f8fafc" font-size="15.5" font-weight="800">
              ${esc(badgeText)}
            </text>
          </g>

          <!-- Resident Pixel Characters in front yard -->
          ${miniSprites}

          <!-- Readable Speech / Status Strip -->
          <g transform="translate(0, 72)">
            <rect x="${-speechW / 2}" y="-12" width="${speechW}" height="24" rx="4" fill="rgba(11, 18, 32, 0.94)" stroke="#475569" stroke-width="1.3" />
            <text x="0" y="4" text-anchor="middle" fill="#f1f5f9" font-size="12" font-weight="600" font-family="ui-monospace, monospace">
              ${esc(speechPreview)}
            </text>
          </g>
        </g>
      `;
    })
    .join("");

  return `
    <div class="village-canvas-wrap">
      <div class="village-toolbar">
        <div class="row">
          <span class="rpg-title-chip">🏘 geonGraph VILLAGE</span>
          <span class="tiny muted">하우스 클릭 → 아래 인스펙터에서 디렉토리·팀원 확인 · 연결선 클릭 → 팀 간 프로토콜·대화 필터</span>
        </div>
        <div class="row">
          <button class="btn btn-xs ${ui.showForbidden ? "btn-danger" : ""}" id="gg-toggle-forbidden">
            ${ui.showForbidden ? "✕ 금지 경계 표시 중" : "금지 경계 보기"}
          </button>
        </div>
      </div>

      <svg
        class="village-svg"
        viewBox="0 0 1280 550"
        preserveAspectRatio="xMidYMid meet"
        role="img"
        aria-label="geonGraph RPG 마을 팀 토폴로지 맵"
      >
        <defs>
          <pattern id="gg-grass-tile" width="28" height="28" patternUnits="userSpaceOnUse">
            <rect width="28" height="28" fill="#13201b" />
            <rect x="0" y="0" width="14" height="14" fill="#162620" />
            <rect x="14" y="14" width="14" height="14" fill="#15241e" />
            <rect x="5" y="19" width="3" height="3" fill="#1f3a2e" />
            <rect x="20" y="7" width="3" height="3" fill="#1f3a2e" />
          </pattern>
          <radialGradient id="gg-torch-glow" cx="50%" cy="50%" r="50%">
            <stop offset="0%" stop-color="#fbbf24" stop-opacity="0.58" />
            <stop offset="100%" stop-color="#fbbf24" stop-opacity="0" />
          </radialGradient>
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

        <!-- Forest grass floor -->
        <rect x="0" y="0" width="1280" height="550" fill="url(#gg-grass-tile)" />

        <!-- Cobblestone central plaza around PMO Tower -->
        <rect x="524" y="204" width="232" height="164" rx="14" fill="#242b36" stroke="#374151" stroke-width="2.5" />
        <rect x="542" y="218" width="196" height="136" rx="10" fill="#2b3340" />

        <!-- Wide cobblestone village roads -->
        <g stroke="#2c3542" stroke-width="28" stroke-linecap="square" opacity="0.86">
          <line x1="640" y1="150" x2="640" y2="210" />
          <line x1="276" y1="286" x2="532" y2="286" />
          <line x1="748" y1="286" x2="1004" y2="286" />
          <line x1="640" y1="364" x2="640" y2="412" />
        </g>

        <!-- Village signpost -->
        <g transform="translate(26, 18)" shape-rendering="crispEdges">
          <rect x="0" y="0" width="236" height="32" fill="#2b1e12" stroke="#b08968" stroke-width="2.5" />
          <text x="118" y="21" text-anchor="middle" fill="#fef3c7" font-size="14" font-weight="800" font-family="ui-monospace, monospace">
            geonGraph VILLAGE
          </text>
        </g>

        <!-- Legend box bottom-left -->
        <g transform="translate(22, 506)" font-family="ui-monospace, monospace" font-size="12.5">
          <rect x="0" y="0" width="376" height="32" rx="5" fill="rgba(11, 18, 32, 0.9)" stroke="#475569" stroke-width="1.5" />
          <text x="14" y="21" fill="#f5c542" font-weight="800">? 확인필요</text>
          <text x="112" y="21" fill="#4cc9f0" font-weight="800">⚔ 진행중</text>
          <text x="198" y="21" fill="#f85149" font-weight="800">! 경고</text>
          <text x="272" y="21" fill="#46d160" font-weight="800">✔ 종료</text>
        </g>

        ${treesSvg}
        ${lanternsSvg}
        ${linksSvg}
        ${housesSvg}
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
            <button class="btn btn-xs" data-clear-link="1">하우스로</button>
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
    return `<aside class="village-inspector rpg-panel"><div class="tiny muted">표시할 하우스가 없습니다.</div></aside>`;
  }

  const qm = markerMeta(house.quest_marker);
  const tabBtn = (id: "units" | "tree" | "links", label: string) =>
    `<button class="btn btn-xs ${ui.inspectorTab === id ? "btn-active" : ""}" data-vinsp-tab="${id}">${label}</button>`;

  let bodyHtml = "";
  if (ui.inspectorTab === "units") {
    const unitsHtml = house.units.length
      ? house.units
          .map((u) => {
            const uqm = markerMeta(u.quest_marker);
            const reasonsHtml = (u.review_reasons || [])
              .map((r) => `<span class="badge badge-warn tiny">${esc(r)}</span>`)
              .join("");
            return `
              <div class="vunit-card">
                <div class="vunit-avatar">
                  ${renderPixelUnitSvg(u.sprite, 28)}
                  ${u.quest_marker !== "·" ? `<span class="vunit-qm" style="background:${uqm.bg};color:${uqm.color};">${esc(u.quest_marker)}</span>` : ""}
                </div>
                <div class="vunit-info">
                  <div class="row-between">
                    <div class="row" style="gap:5px;">
                      <strong class="mono">${esc(u.name)}</strong>
                      <span class="tiny muted">${esc(u.role)}</span>
                      ${u.active ? `<span class="badge badge-ok tiny">LIVE</span>` : ""}
                    </div>
                    ${
                      u.task_id && u.task_root
                        ? `<button class="btn btn-xs btn-primary" data-open-task-board="${esc(u.task_root)}:::${esc(u.task_id)}">상세 보드</button>`
                        : ""
                    }
                  </div>
                  <div class="vunit-speech">💬 ${esc(u.speech)}</div>
                  <div class="mono tiny muted">${esc(u.meta)}</div>
                  ${reasonsHtml ? `<div class="row">${reasonsHtml}</div>` : ""}
                </div>
              </div>
            `;
          })
          .join("")
      : `<div class="tiny muted">현재 거주 중인 유닛/태스크가 없습니다.</div>`;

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

    bodyHtml = `<div class="vunits-list">${unitsHtml}${extHtml}</div>${renderFilePreviewBox(ui)}`;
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
          <span style="font-size:16px;">${esc(house.icon)}</span>
          <strong class="title-md">${esc(house.name)}</strong>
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
      <div class="tiny muted">${esc(house.subtitle)} · ${esc(house.status_summary)}</div>
      ${house.root_path ? `<div class="mono tiny muted break-all">${esc(house.root_path)}</div>` : ""}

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
          <span class="rpg-title-chip">💬 실시간 마을 대화창</span>
          <span class="mono tiny muted">${filtered.length} / ${all.length}건</span>
        </div>
        <div class="row">
          ${fBtn("all", "전체")}
          ${fBtn("selected", "선택 대상")}
          ${fBtn("pm-to-pmo", "PM→PMO")}
          ${fBtn("pmo-to-wsl2", "PMO↔WSL2")}
          ${fBtn("pmo-to-windows", "PMO↔Win")}
          ${fBtn("sol", "Sol 리뷰")}
          ${fBtn("pm-to-subagents", "PM 정찰")}
        </div>
      </div>
      <div class="rpg-dlg-list">
        ${renderDialogueItemsHtml(filtered.slice(0, 30), "선택된 필터에 해당하는 실시간 대화가 없습니다.")}
      </div>
    </section>
  `;
}

export function renderVillageSection(village: VillageSnapshot | undefined, ui: VillageUiState): string {
  if (!village || !Array.isArray(village.houses)) {
    return `
      <section class="card">
        <h2 class="title-md">🏘 geonGraph RPG 마을</h2>
        <div class="tiny muted">마을 스냅샷을 불러오는 중입니다. 새로고침을 눌러 주세요.</div>
      </section>
    `;
  }

  return `
    <section class="village-root" data-sec="village" aria-label="geonGraph RPG 마을 뷰">
      ${renderVillageMapSvg(village, ui)}
      <div class="village-bottom-grid">
        ${renderVillageDialogueBox(village, ui)}
        ${renderVillageInspector(village, ui)}
      </div>
    </section>
  `;
}
