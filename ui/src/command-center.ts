/**
 * geonGraph Dual-Mode Engineering Command Center
 *
 * High-density live engineering view paired with the Ambient Office Map via
 * a 1-click segmented switch:
 *  1. Top KPI Bar (Active Agents · 12-Repo Git · Live Roster · PMO Liveness · Git Refresh)
 *  2. 4-Column Live Kanban Board (Waiting/Needs Review · In Progress · Code Review Dirty/JEV · Done/Clean)
 *  3. 12-Repo Git & Inline Unified `git diff` Viewer (Left repo selector / Right syntax-highlighted diff)
 *  4. Split Bottom: Active Agent Tool-Call Timeline (Left) + Live Team Roster & `.github/skills/` Explorer (Right)
 *
 * Zero external CDN dependencies — 100% CSP-compliant.
 */
import type { AvailableTaskItem, VillageSnapshot, WorkQueue } from "./village";
import type { GitRepoRow, LiveGitStatusPayload } from "./pm-board";

export interface LiveGitDiffFile {
  status: string;
  path: string;
}

export interface LiveGitDiffPayload {
  ok: boolean;
  repo_root?: string;
  repo_name?: string;
  branch?: string;
  branch_rev?: string;
  files?: LiveGitDiffFile[];
  stat?: string;
  staged_diff?: string;
  unstaged_diff?: string;
  truncated?: boolean;
  checked_at?: string;
  forbidden?: boolean;
  offline?: boolean;
  error?: string;
}

export interface LiveRosterTeam {
  id: string;
  name: string;
  model: string;
  skills: string[];
  responsibilities: string[];
  prohibited: string[];
}

export interface LiveRosterSnapshot {
  ok: boolean;
  source_mode: "live" | "empty" | string;
  repo_root: string | null;
  roster_path: string | null;
  version: string | null;
  teams: LiveRosterTeam[];
  skills_catalog: string[];
  checked_at?: string;
  offline?: boolean;
  error?: string;
}

export interface GitDiffUiState {
  selectedRepo: string | null;
  loading: boolean;
  payload: LiveGitDiffPayload | null;
  error: string | null;
}

export interface CommandCenterUiState {
  diffSection: "all" | "unstaged" | "staged";
  skillSearch: string;
}

export function createInitialCommandCenterUiState(): CommandCenterUiState {
  return {
    diffSection: "all",
    skillSearch: "",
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

function renderUnifiedDiffLines(rawDiff: string): string {
  if (!rawDiff || !rawDiff.trim()) {
    return `<div class="muted tiny" style="padding:10px;">표시할 Unified Diff 라인이 없습니다.</div>`;
  }
  const lines = rawDiff.split(/\r?\n/);
  const html = lines
    .map((line) => {
      let cls = "diff-line diff-line-ctx";
      if (
        line.startsWith("diff --git ") ||
        line.startsWith("index ") ||
        line.startsWith("--- ") ||
        line.startsWith("+++ ") ||
        line.startsWith("new file mode") ||
        line.startsWith("deleted file mode")
      ) {
        cls = "diff-line diff-line-hdr";
      } else if (line.startsWith("@@")) {
        cls = "diff-line diff-line-hunk";
      } else if (line.startsWith("+")) {
        cls = "diff-line diff-line-add";
      } else if (line.startsWith("-")) {
        cls = "diff-line diff-line-del";
      }
      return `<div class="${cls}">${esc(line || " ")}</div>`;
    })
    .join("");
  return `<pre class="diff-pre">${html}</pre>`;
}

export function renderInlineGitDiffPanel(params: {
  gitDiffState: GitDiffUiState;
  diffSection: "all" | "unstaged" | "staged";
  compactTitle?: boolean;
}): string {
  const { gitDiffState, diffSection } = params;
  const sel = gitDiffState.selectedRepo;

  if (gitDiffState.loading) {
    return `
      <div class="cc-diff-viewer">
        <div class="loading-shell" style="min-height:180px;">
          <div class="spinner" aria-hidden="true"></div>
          <div class="tiny muted"><strong>${esc(sel || ". (super)")}</strong> git diff 조회 중...</div>
        </div>
      </div>
    `;
  }

  if (gitDiffState.error) {
    return `
      <div class="cc-diff-viewer">
        <div class="banner err">
          <strong>Git Diff 조회 실패 (${esc(sel || "-")})</strong>
          <div class="tiny">${esc(gitDiffState.error)}</div>
        </div>
      </div>
    `;
  }

  const p = gitDiffState.payload;
  if (!p || !p.ok) {
    return `
      <div class="cc-diff-viewer cc-diff-empty">
        <div class="muted" style="font-weight:700;">🔍 인라인 Unified Git Diff 뷰어</div>
        <div class="tiny muted">좌측 리포지토리 목록 또는 칸반 카드의 <strong>Diff 보기</strong> 버튼을 클릭하면 Staged / Unstaged 코드 변경분과 파일 통계를 바로 확인할 수 있습니다.</div>
      </div>
    `;
  }

  const files = Array.isArray(p.files) ? p.files : [];
  const staged = String(p.staged_diff || "");
  const unstaged = String(p.unstaged_diff || "");
  const hasStaged = staged.trim().length > 0;
  const hasUnstaged = unstaged.trim().length > 0;

  const filePills = files.length
    ? files
        .slice(0, 24)
        .map((f) => {
          const stCls =
            f.status.includes("D")
              ? "badge-err"
              : f.status.includes("A") || f.status.includes("?")
                ? "badge-ok"
                : "badge-warn";
          return `<span class="chip mono"><span class="badge ${stCls}" style="padding:0 5px;margin-right:4px;">${esc(f.status)}</span>${esc(f.path)}</span>`;
        })
        .join("")
    : `<span class="badge badge-ok">작업 트리 Clean (변경 파일 0건)</span>`;

  const secBtn = (id: "all" | "unstaged" | "staged", label: string) =>
    `<button class="btn btn-xs ${diffSection === id ? "btn-active" : ""}" data-cc-diff-sec="${id}">${label}</button>`;

  let diffBodyHtml = "";
  if (!hasStaged && !hasUnstaged) {
    diffBodyHtml =
      files.length > 0
        ? `<div class="subcard tiny muted">추적되지 않은(untracked) 파일만 존재하거나 텍스트 diff가 비어 있습니다. 상단 파일 목록을 확인하세요.</div>`
        : `<div class="subcard tiny muted">현재 Staged / Unstaged 변경 사항이 없는 Clean 상태입니다.</div>`;
  } else if (diffSection === "staged") {
    diffBodyHtml = hasStaged
      ? renderUnifiedDiffLines(staged)
      : `<div class="subcard tiny muted">Staged 변경 사항이 없습니다.</div>`;
  } else if (diffSection === "unstaged") {
    diffBodyHtml = hasUnstaged
      ? renderUnifiedDiffLines(unstaged)
      : `<div class="subcard tiny muted">Unstaged 변경 사항이 없습니다.</div>`;
  } else {
    const parts: string[] = [];
    if (hasStaged) {
      parts.push(
        `<div class="cc-diff-subhdr"><span class="badge badge-ok">STAGED (git diff --staged)</span></div>${renderUnifiedDiffLines(staged)}`
      );
    }
    if (hasUnstaged) {
      parts.push(
        `<div class="cc-diff-subhdr"><span class="badge badge-warn">UNSTAGED (git diff)</span></div>${renderUnifiedDiffLines(unstaged)}`
      );
    }
    diffBodyHtml = parts.join("");
  }

  return `
    <div class="cc-diff-viewer">
      <div class="row-between cc-diff-head">
        <div class="row" style="gap:6px;min-width:0;">
          <strong class="mono">${esc(p.repo_name || ". (super)")}</strong>
          <span class="badge badge-info mono">${esc(p.branch || "unknown")}@${esc(p.branch_rev || "—")}</span>
          ${p.truncated ? `<span class="badge badge-warn">48KB 상한 절단됨</span>` : ""}
          ${p.checked_at ? `<span class="mono tiny muted">${esc(p.checked_at)}</span>` : ""}
        </div>
        <div class="row" style="gap:6px;">
          ${secBtn("all", "전체")}
          ${secBtn("unstaged", `Unstaged${hasUnstaged ? " ●" : ""}`)}
          ${secBtn("staged", `Staged${hasStaged ? " ●" : ""}`)}
          <button class="btn btn-xs" id="gg-copy-diff-btn" title="현재 Diff를 클립보드에 복사">📋 Diff 복사</button>
        </div>
      </div>

      <div class="row" style="gap:5px;flex-wrap:wrap;">
        ${filePills}
        ${files.length > 24 ? `<span class="tiny muted">… 외 ${files.length - 24}개</span>` : ""}
      </div>

      ${p.stat ? `<pre class="diff-stat-pre">${esc(p.stat)}</pre>` : ""}

      <div class="cc-diff-scroll">
        ${diffBodyHtml}
      </div>
    </div>
  `;
}

export function renderCommandCenterView(params: {
  village?: VillageSnapshot;
  workQueue?: WorkQueue;
  availableTasks: AvailableTaskItem[];
  liveGit: LiveGitStatusPayload | null;
  gitLoading: boolean;
  gitError: string | null;
  liveRoster: LiveRosterSnapshot | null;
  gitDiffState: GitDiffUiState;
  ccUi: CommandCenterUiState;
  pmHealth?: {
    level: string;
    step_count: number;
    size_kb: number;
    message?: string;
  };
}): string {
  const {
    village,
    workQueue,
    availableTasks,
    liveGit,
    gitLoading,
    gitError,
    liveRoster,
    gitDiffState,
    ccUi,
    pmHealth,
  } = params;

  const hud = village?.hud;
  const houses = village?.houses || [];
  const pmHall = houses.find((h) => h.id === "pm-hall");
  const pmUnits = pmHall?.units || [];

  const activeAgents = hud?.active_agents ?? pmUnits.filter((u) => u.active).length;
  const totalAgents = hud?.total_agents ?? pmUnits.length;

  const isGitLive = Boolean(liveGit?.ok && liveGit.source_mode === "live" && Array.isArray(liveGit.repositories));
  const repos: GitRepoRow[] = isGitLive && liveGit?.repositories ? liveGit.repositories : [];
  const gitTotal = isGitLive ? repos.length : hud?.git_total ?? 0;
  const gitClean = isGitLive ? repos.filter((r) => r.tree_state === "clean").length : hud?.git_clean ?? 0;
  const gitDirty = isGitLive
    ? repos.filter((r) => r.tree_state === "dirty" || r.tree_state === "conflict").length
    : hud?.git_dirty ?? 0;
  const gitFp = (liveGit?.commit_fingerprint || hud?.git_fp || "")?.slice(0, 8);

  const rosterLive = Boolean(liveRoster?.ok && liveRoster.source_mode === "live");
  const rosterTeams = liveRoster?.teams || [];
  const rosterSkills = liveRoster?.skills_catalog || [];

  const pmoVm = hud?.pmo_vm_status || "standby";
  const pmoWin = hud?.pmo_win_status || "standby";
  const pmoTone = pmoVm === "running" || pmoWin === "running" ? "ok" : "warn";

  // 1) Top KPI Bar
  const kpiBarHtml = `
    <section class="cc-kpi-bar" aria-label="커맨드 센터 핵심 지표">
      <div class="cc-kpi-card ${activeAgents > 0 ? "tone-ok" : "tone-info"}">
        <span class="cc-kpi-label">🤖 Active Agents</span>
        <strong class="cc-kpi-val mono">${activeAgents}/${totalAgents} LIVE</strong>
        <span class="tiny muted">PM 본관 + 실시간 서브에이전트</span>
      </div>

      <div class="cc-kpi-card ${isGitLive ? (gitDirty > 0 ? "tone-err" : "tone-ok") : "tone-warn"}">
        <span class="cc-kpi-label">🌿 12-Repo Git</span>
        <strong class="cc-kpi-val mono">
          ${isGitLive ? `clean ${gitClean}/${gitTotal} · dirty ${gitDirty}` : "대기 · 버튼으로 실측"}
          ${gitFp ? ` · #${esc(gitFp)}` : ""}
        </strong>
        <span class="tiny muted">${isGitLive ? esc(liveGit?.checked_at || "LIVE") : "커밋 감지 자동 갱신 대기"}</span>
      </div>

      <div class="cc-kpi-card ${rosterLive ? "tone-ok" : "tone-info"}">
        <span class="cc-kpi-label">👥 Live Roster</span>
        <strong class="cc-kpi-val mono">${rosterTeams.length}팀 · ${rosterSkills.length}스킬</strong>
        <span class="tiny muted">${rosterLive ? "team-roster.yml + .github/skills" : "로스터 미연동"}</span>
      </div>

      <div class="cc-kpi-card tone-${pmoTone}">
        <span class="cc-kpi-label">🛰️ PMO Liveness</span>
        <strong class="cc-kpi-val mono">VM:${esc(pmoVm)} · Win:${esc(pmoWin)}</strong>
        <span class="tiny muted">단일 Writer 하트비트 관측</span>
      </div>

      <div class="cc-kpi-actions">
        <button class="btn btn-primary" id="gg-cc-git-refresh-btn" ${gitLoading ? "disabled" : ""}>
          ${gitLoading ? "⏳ 조회 중…" : "🔄 Git 상태 읽기"}
        </button>
        <button class="btn btn-xs" data-tab="village" title="오피스 동물농장 맵으로 전환">🏢 오피스 맵</button>
      </div>
    </section>
  `;

  // 2) 4-Column Live Kanban Board
  const extItems = workQueue?.external_review_items || [];
  const waitingTasks = availableTasks.filter((t) => t.work_bucket === "needs_review");
  const waitingExt = extItems.filter((e) => e.bucket === "needs_review");
  const inProgressTasks = availableTasks.filter((t) => t.work_bucket === "in_progress");
  const activePmUnits = pmUnits.filter((u) => u.active);
  const dirtyRepos = repos.filter((r) => r.tree_state === "dirty" || r.tree_state === "conflict");
  const closedTasks = availableTasks.filter((t) => t.work_bucket === "closed");

  const col1Cards: string[] = [];
  for (const t of waitingTasks.slice(0, 6)) {
    col1Cards.push(`
      <article class="cc-kcard tone-warn">
        <div class="row-between">
          <strong class="mono cc-kcard-title">${esc(t.task_id)}</strong>
          <span class="badge badge-warn">${esc(t.task_status)}</span>
        </div>
        <div class="tiny">${esc(t.objective || t.purpose || "")}</div>
        ${
          t.review_reasons?.length
            ? `<div class="row">${t.review_reasons.slice(0, 2).map((r) => `<span class="chip tiny">${esc(r)}</span>`).join("")}</div>`
            : ""
        }
        <div class="row-between cc-kcard-meta">
          <span class="tiny muted">${esc(t.origin_label || t.source)}</span>
          <button class="btn btn-xs" data-open-task-board="${esc(`${t.task_root}:::${t.task_id}`)}">상세</button>
        </div>
      </article>
    `);
  }
  for (const e of waitingExt.slice(0, 4)) {
    col1Cards.push(`
      <article class="cc-kcard tone-warn">
        <div class="row-between">
          <strong class="cc-kcard-title">${esc(e.title)}</strong>
          <span class="badge badge-warn">확인 필요</span>
        </div>
        <div class="tiny muted">${esc(e.summary)}</div>
        <div class="row-between cc-kcard-meta">
          <div class="row">${(e.badges || []).slice(0, 2).map((b) => `<span class="chip tiny">${esc(b)}</span>`).join("")}</div>
          ${e.file_path ? `<button class="btn btn-xs" data-preview-file="${esc(e.file_path)}">파일 보기</button>` : ""}
        </div>
      </article>
    `);
  }

  const col2Cards: string[] = [];
  for (const u of activePmUnits.slice(0, 6)) {
    col2Cards.push(`
      <article class="cc-kcard tone-info">
        <div class="row-between">
          <strong class="cc-kcard-title">${esc(u.name)}</strong>
          <span class="badge badge-info">${esc(u.action_badge || "LIVE")}</span>
        </div>
        <div class="tiny">${esc(u.speech || u.role)}</div>
        <div class="row-between cc-kcard-meta">
          <span class="mono tiny muted">${esc(u.meta || u.role)}</span>
          <button class="btn btn-xs" data-focus-house="pm-hall">오피스 관측</button>
        </div>
      </article>
    `);
  }
  for (const t of inProgressTasks.slice(0, 4)) {
    col2Cards.push(`
      <article class="cc-kcard tone-info">
        <div class="row-between">
          <strong class="mono cc-kcard-title">${esc(t.task_id)}</strong>
          <span class="badge badge-info">${esc(t.task_status)}</span>
        </div>
        <div class="tiny">${esc(t.objective || t.purpose || "")}</div>
        <div class="row-between cc-kcard-meta">
          <span class="tiny muted">${esc(t.origin_label || t.source)}</span>
          <button class="btn btn-xs" data-open-task-board="${esc(`${t.task_root}:::${t.task_id}`)}">상세</button>
        </div>
      </article>
    `);
  }

  const col3Cards: string[] = [];
  for (const r of dirtyRepos.slice(0, 8)) {
    col3Cards.push(`
      <article class="cc-kcard tone-err">
        <div class="row-between">
          <strong class="mono cc-kcard-title">${esc(r.name)}</strong>
          <span class="badge badge-err">${esc(r.tree_state)}${r.dirty_count ? ` (${r.dirty_count})` : ""}</span>
        </div>
        <div class="mono tiny muted">${esc(r.branch || liveGit?.active_branch || "")}@${esc(r.branch_rev)}</div>
        ${
          r.changed_preview?.length
            ? `<div class="mono tiny muted" style="white-space:pre-line;">${esc(r.changed_preview.slice(0, 3).join("\n"))}</div>`
            : ""
        }
        <div class="row-between cc-kcard-meta">
          <span class="tiny muted">${esc(r.group)}</span>
          <button class="btn btn-xs btn-primary" data-open-git-diff="${esc(r.name)}">🔍 Diff 보기</button>
        </div>
      </article>
    `);
  }
  for (const e of extItems.filter((x) => x.bucket !== "needs_review").slice(0, 4)) {
    col3Cards.push(`
      <article class="cc-kcard tone-info">
        <div class="row-between">
          <strong class="cc-kcard-title">${esc(e.title)}</strong>
          <span class="badge badge-info">QA/JEV</span>
        </div>
        <div class="tiny muted">${esc(e.summary)}</div>
      </article>
    `);
  }

  const col4Cards: string[] = [];
  if (isGitLive) {
    col4Cards.push(`
      <article class="cc-kcard tone-ok">
        <div class="row-between">
          <strong class="cc-kcard-title">🌿 Clean 리포지토리</strong>
          <span class="badge badge-ok">${gitClean}/${gitTotal} CLEAN</span>
        </div>
        <div class="tiny muted">${esc(liveGit?.overall_summary || "작업 트리 정합")}</div>
        <div class="row-between cc-kcard-meta">
          <span class="mono tiny muted">${esc(liveGit?.checked_at || "")}</span>
          <button class="btn btn-xs" data-tab="git">전체 표 보기</button>
        </div>
      </article>
    `);
  }
  for (const t of closedTasks.slice(0, 5)) {
    col4Cards.push(`
      <article class="cc-kcard tone-ok">
        <div class="row-between">
          <strong class="mono cc-kcard-title">${esc(t.task_id)}</strong>
          <span class="badge badge-ok">${esc(t.task_status)}</span>
        </div>
        <div class="tiny muted">${esc(t.objective || t.purpose || "")}</div>
      </article>
    `);
  }

  const renderCol = (title: string, count: number, cards: string[], emptyMsg: string) => `
    <div class="cc-kanban-col">
      <div class="cc-kanban-col-hdr">
        <strong>${title}</strong>
        <span class="wb-nav-badge">${count}</span>
      </div>
      <div class="cc-kanban-cards">
        ${cards.length ? cards.join("") : `<div class="cc-empty-slot tiny muted">${emptyMsg}</div>`}
      </div>
    </div>
  `;

  const kanbanHtml = `
    <section class="card" data-sec="cc-kanban">
      <div class="row-between">
        <h2 class="title-md">📋 실시간 엔지니어링 칸반 (4-Column Live Board)</h2>
        <span class="tiny muted">현안 · 승인 대기 · 활성 에이전트 · Dirty 리포지토리 · QA/JEV · 완료 건을 실시간 통합 추적</span>
      </div>
      <div class="cc-kanban-grid">
        ${renderCol("📥 대기 / 확인 필요", waitingTasks.length + waitingExt.length, col1Cards, "확인 대기 항목 없음")}
        ${renderCol("⚔️ 진행 중", activePmUnits.length + inProgressTasks.length, col2Cards, "현재 실행 중인 유닛 없음")}
        ${renderCol("🔍 코드 리뷰 (Dirty · QA/JEV)", dirtyRepos.length + extItems.filter((x) => x.bucket !== "needs_review").length, col3Cards, "Dirty 리포지토리 없음 (전량 Clean)")}
        ${renderCol("✅ 완료 / Clean", closedTasks.length + (isGitLive ? gitClean : 0), col4Cards, "완료된 태스크 없음")}
      </div>
    </section>
  `;

  // 3) 12-Repo Git & Inline git diff Code Viewer (Left/Right Split)
  const sortedRepos = [...repos].sort((a, b) => {
    const aDirty = a.tree_state === "dirty" || a.tree_state === "conflict" ? 0 : 1;
    const bDirty = b.tree_state === "dirty" || b.tree_state === "conflict" ? 0 : 1;
    if (aDirty !== bDirty) return aDirty - bDirty;
    return a.name.localeCompare(b.name);
  });

  const repoListHtml = sortedRepos.length
    ? sortedRepos
        .map((r) => {
          const isDirty = r.tree_state === "dirty" || r.tree_state === "conflict";
          const isSelected = gitDiffState.selectedRepo === r.name;
          return `
            <button
              class="cc-repo-item ${isSelected ? "active" : ""} ${isDirty ? "dirty" : ""}"
              data-open-git-diff="${esc(r.name)}"
              title="${esc(r.name)} 인라인 git diff 보기"
            >
              <div class="row-between" style="width:100%;">
                <span class="mono cc-repo-name">${esc(r.name)}</span>
                <span class="badge ${isDirty ? "badge-err" : "badge-ok"}">
                  ${isDirty ? `dirty (${r.dirty_count || 1})` : "clean"}
                </span>
              </div>
              <div class="row-between tiny muted" style="width:100%;">
                <span class="mono">${esc(r.branch || liveGit?.active_branch || "")}@${esc(r.branch_rev)}</span>
                <span>${esc(r.group)}</span>
              </div>
            </button>
          `;
        })
        .join("")
    : `
      <div class="cc-empty-slot">
        <div class="tiny muted">실시간 Git 상태가 아직 로드되지 않았습니다.</div>
        <button class="btn btn-xs btn-primary" data-open-git-diff=". (super)">. (super) Diff 바로 읽기</button>
      </div>
    `;

  const gitDiffSectionHtml = `
    <section class="card" data-sec="cc-git-diff">
      <div class="row-between">
        <div>
          <h2 class="title-md">🌿 12-Repo Git & 인라인 git diff 코드 뷰어</h2>
          <div class="tiny muted">Dirty 리포지토리가 상단에 고정됩니다. 리포지토리를 클릭하면 즉시 Unified Diff를 표시합니다.</div>
        </div>
        <div class="row" style="gap:6px;">
          ${liveGit?.repo_root ? `<span class="chip mono tiny">${esc(liveGit.repo_root)}</span>` : ""}
          <button class="btn btn-xs" data-tab="git">🌿 전체 Git 표</button>
        </div>
      </div>
      ${gitError ? `<div class="banner err"><strong>Git 오류</strong><div class="tiny">${esc(gitError)}</div></div>` : ""}
      <div class="cc-diff-split">
        <div class="cc-repo-list" role="listbox" aria-label="리포지토리 목록">
          ${repoListHtml}
        </div>
        ${renderInlineGitDiffPanel({ gitDiffState, diffSection: ccUi.diffSection })}
      </div>
    </section>
  `;

  // 4) Split Bottom: Active Agent Tool-Call Timeline (Left) + Live Team Roster & Skills Explorer (Right)
  const pmStepPct = pmHealth ? Math.min(100, Math.round((pmHealth.step_count / 300) * 100)) : 0;
  const pmGaugeCls =
    pmHealth?.level === "critical" ? "err" : pmHealth?.level === "warn" ? "warn" : "ok";

  const agentCardsHtml = pmUnits.length
    ? pmUnits
        .map((u, idx) => {
          const isPm = idx === 0 || /사자|촌장|PM/i.test(u.name);
          const acts = Array.isArray(u.recent_activities) ? u.recent_activities : [];
          return `
            <article class="subcard cc-agent-card ${u.active ? "active" : ""}">
              <div class="row-between">
                <div class="row" style="gap:6px;">
                  <strong>${esc(u.name)}</strong>
                  <span class="badge ${u.active ? "badge-ok" : "badge-info"}">${esc(u.action_badge || (u.active ? "LIVE" : "대기"))}</span>
                </div>
                <span class="mono tiny muted">${esc(u.meta || u.role)}</span>
              </div>

              ${
                isPm && pmHealth
                  ? `
                    <div class="cc-gauge-wrap">
                      <div class="row-between tiny muted">
                        <span>PM 컨텍스트 게이지 (${esc(pmHealth.level.toUpperCase())})</span>
                        <span class="mono">${pmHealth.step_count}/300 steps · ${pmHealth.size_kb} KB</span>
                      </div>
                      <div class="cc-gauge-track">
                        <div class="cc-gauge-fill ${pmGaugeCls}" style="width:${pmStepPct}%"></div>
                      </div>
                    </div>
                  `
                  : ""
              }

              <div class="tiny">${esc(u.speech || "")}</div>

              ${
                acts.length
                  ? `
                    <div class="vunit-activity-list">
                      ${acts.map((a) => `<span class="chip tiny" title="${esc(a.text)}">${esc(a.badge)}</span>`).join("")}
                    </div>
                  `
                  : `<div class="tiny muted">최근 도구 호출 기록 없음</div>`
              }
            </article>
          `;
        })
        .join("")
    : `<div class="cc-empty-slot tiny muted">관측된 PM/서브에이전트 세션이 없습니다.</div>`;

  const skillFilter = ccUi.skillSearch.trim().toLowerCase();
  const filteredSkills = skillFilter
    ? rosterSkills.filter((s) => s.toLowerCase().includes(skillFilter))
    : rosterSkills;

  const rosterCardsHtml = rosterTeams.length
    ? rosterTeams
        .map(
          (t) => `
          <article class="subcard cc-roster-card">
            <div class="row-between">
              <div>
                <strong>${esc(t.name)}</strong>
                <span class="mono tiny muted" style="margin-left:6px;">(${esc(t.id)})</span>
              </div>
              <span class="badge badge-ok mono">${esc(t.model)}</span>
            </div>
            ${
              t.skills.length
                ? `<div class="row" style="gap:4px;">${t.skills.map((s) => `<span class="chip mono tiny">${esc(s)}</span>`).join("")}</div>`
                : ""
            }
            ${
              t.responsibilities.length
                ? `<ul class="cc-bullet-list tiny">${t.responsibilities.map((r) => `<li>${esc(r)}</li>`).join("")}</ul>`
                : ""
            }
            ${
              t.prohibited.length
                ? `<div class="row" style="gap:4px;">${t.prohibited.map((p) => `<span class="badge badge-err">금지: ${esc(p)}</span>`).join("")}</div>`
                : ""
            }
          </article>
        `
        )
        .join("")
    : `<div class="cc-empty-slot tiny muted">live team-roster.yml을 찾지 못했습니다.</div>`;

  const bottomSplitHtml = `
    <div class="cc-bottom-split">
      <section class="card" data-sec="cc-agents">
        <div class="row-between">
          <div>
            <h2 class="title-md">🧭 활성 에이전트 · 도구 호출 타임라인</h2>
            <div class="tiny muted">사자 PM 및 서브에이전트 실시간 활동 · 컨텍스트 헬스</div>
          </div>
          <button class="btn btn-xs btn-primary" data-tab="intervene">⚡ PM 개입</button>
        </div>
        <div class="cc-agent-list">
          ${agentCardsHtml}
        </div>
      </section>

      <section class="card" data-sec="cc-roster">
        <div class="row-between">
          <div>
            <h2 class="title-md">👥 Live 팀 편성 · 스킬 카탈로그</h2>
            <div class="tiny muted">
              ${
                rosterLive
                  ? `<span class="badge badge-ok">LIVE 연동</span> ${esc(liveRoster?.version ? `v${liveRoster.version}` : "")} · ${rosterTeams.length}팀 · ${rosterSkills.length}스킬`
                  : "team-roster.yml 미연동"
              }
            </div>
          </div>
          <button class="btn btn-xs" data-tab="roster">👥 전체 편성표</button>
        </div>

        <div class="cc-roster-list">
          ${rosterCardsHtml}
        </div>

        <div class="subcard cc-skills-wrap">
          <div class="row-between">
            <strong class="tiny">🧩 .github/skills/ 카탈로그 (${filteredSkills.length}/${rosterSkills.length})</strong>
            <input
              id="gg-cc-skill-search"
              class="pm-search-input"
              style="min-width:170px;padding:4px 8px;font-size:13px;"
              type="text"
              value="${esc(ccUi.skillSearch)}"
              placeholder="스킬 검색..."
            />
          </div>
          <div class="row" style="gap:4px;max-height:140px;overflow:auto;">
            ${
              filteredSkills.length
                ? filteredSkills.map((s) => `<span class="chip mono tiny">${esc(s)}</span>`).join("")
                : `<span class="tiny muted">일치하는 스킬이 없습니다.</span>`
            }
          </div>
        </div>
      </section>
    </div>
  `;

  return `
    <div class="cc-root" data-sec="command-center">
      ${kpiBarHtml}
      ${kanbanHtml}
      ${gitDiffSectionHtml}
      ${bottomSplitHtml}
    </div>
  `;
}
