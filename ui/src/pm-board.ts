/**
 * PM Integrated Board Tabs (Agenda/Approvals · Git/Branches · Team/Roster)
 *
 * Structure-driven reusable UI module for geonGraph Board Village.
 * Currently renders direct sample data (data input contract will be plugged in later
 * without changing tab layout or rendering components).
 */
import {
  renderInlineGitDiffPanel,
  type GitDiffUiState,
  type LiveRosterSnapshot,
} from "./command-center";

export interface PmBoardMeta {
  title: string;
  updated_at: string;
  operating_system: string;
  organization: string;
  source_mode: "sample" | "live";
}

export interface PendingReviewItem {
  id: string;
  team: string;
  session: string;
  model: string;
  summary: string;
  evidence_refs: string[];
  jev_score: string;
  pm_comment: string;
  approval_status: "pending" | "rework_required";
}

export interface AgendaIssueItem {
  id: string;
  status: "in_progress" | "waiting" | "blocked";
  status_label: string;
  owners: string[];
  channel_model: string;
  topic: string;
  ticket_label?: string;
  ticket_url?: string;
  next_action: string;
}

export interface GitRepoRow {
  group: string;
  included_in_main: boolean;
  name: string;
  url: string;
  branch?: string;
  branch_rev: string;
  origin_synced: boolean;
  main_rev: string;
  main_synced: boolean;
  tree_state: "clean" | "dirty" | "conflict" | "detached";
  dirty_count?: number;
  changed_preview?: string[];
  commit_subject?: string;
  commit_ts?: string;
  note: string;
}

export interface GitStatusSection {
  checked_at: string;
  active_branch: string;
  overall_summary: string;
  repositories: GitRepoRow[];
}

export interface LiveGitStatusPayload {
  ok: boolean;
  source_mode?: "live" | "standby" | "offline" | "unconfigured" | string;
  refresh_trigger?: "manual_button" | "commit_detected" | "pmo_snapshot" | string;
  repo_root?: string;
  checked_at?: string;
  checked_at_utc?: string;
  checked_at_ms?: number;
  commit_fingerprint?: string | null;
  head_count?: number;
  active_branch?: string;
  overall_summary?: string;
  repositories?: GitRepoRow[];
  commit_detected?: boolean;
  pmo_auto_refresh?: boolean;
  pmo_snapshot_path?: string;
  error?: string;
}

export interface PlTeamEntry {
  name: string;
  channel: string;
  legacy_ref: string;
  primary_model: string;
  jev_note: string;
  review_models: string[];
  escalation_model?: string;
  skills: string[];
  board_file: string;
  write_scope: string[];
}

export interface LightweightRoleEntry {
  name: string;
  channel: string;
  legacy_ref: string;
  model: string;
  jev_note: string;
  fallback_models: string[];
  skills: string[];
  board_file: string;
  approval_gate: string;
  prohibited: string[];
}

export interface PmBoardData {
  meta: PmBoardMeta;
  pending_reviews: PendingReviewItem[];
  sample_pending_review: PendingReviewItem;
  active_items: AgendaIssueItem[];
  git: GitStatusSection;
  channel_policy: string;
  pl_teams: PlTeamEntry[];
  lightweight_roles: LightweightRoleEntry[];
}

export interface PmBoardUiState {
  agendaFilter: "all" | "in_progress" | "waiting" | "blocked";
  showSampleReviewRow: boolean;
  gitGroupFilter: "all" | "non_app" | "app" | "issue";
  gitSearch: string;
  rosterViewMode: "cards" | "table";
}

export function createInitialPmBoardUiState(): PmBoardUiState {
  return {
    agendaFilter: "all",
    showSampleReviewRow: false,
    gitGroupFilter: "all",
    gitSearch: "",
    rosterViewMode: "cards",
  };
}

/**
 * Direct sample dataset (structure reference; to be replaced by external input schema later).
 */
export const SAMPLE_PM_BOARD_DATA: PmBoardData = {
  meta: {
    title: "AI PM 통합 상황판 (샘플 미리보기)",
    updated_at: "2026-12-07 13:11 KST",
    operating_system: "Antigravity AI PM (Claude Sonnet 5.5)",
    organization: "기획통괄 → AI PM → PL/팀장(4개 팀) + 경량 실행 역할(2개 세션)",
    source_mode: "sample",
  },
  pending_reviews: [],
  sample_pending_review: {
    id: "R1",
    team: "devenv-cicd-automation",
    session: "Copilot CLI",
    model: "claude-sonnet-5.5",
    summary: "전 12개 리포지토리 Git 클린화 + a55 XML/JSON 동기화 · build.sh validate PASS",
    evidence_refs: ["task-report.yml", "build-validate.log"],
    jev_score: "JEV 0.96 (PASS)",
    pm_comment: "전 12개 브랜치·origin 일치 및 pre-commit/validate 통과 확인, 이상 없음",
    approval_status: "pending",
  },
  active_items: [
    {
      id: "A-01",
      status: "in_progress",
      status_label: "실행 중 (13:11 위임)",
      owners: ["devenv-cicd-automation"],
      channel_model: "Copilot CLI · claude-sonnet-5.5 승격",
      topic: "전 12개 리포지토리 Git 클린화 + 30_build/a55/sample-bsp-manifest 최신 갱신",
      next_action:
        "30_build/m7/source(R1)·90_common/devenv-ai-harness·슈퍼(.) 기스테이징분 커밋·Push + a55 XML/JSON 최신 동기화·build.sh validate 통과 확인 (--no-verify·--force·main 변경 금지)",
    },
    {
      id: "P4",
      status: "waiting",
      status_label: "후속 지시 대기",
      owners: [
        "devenv-cicd-automation",
        "system-design-team",
        "swe-requirements-architecture-team",
        "swe-detailed-design-unit-team",
      ],
      channel_model: "Copilot CLI (4개 팀 협업)",
      topic: "P4. PROJ-101 (비앱 1차 분리 main 반영 완료) → 후속 분리 티켓 PROJ-102",
      ticket_label: "PROJ-102",
      ticket_url: "https://example.atlassian.net/browse/PROJ-102",
      next_action:
        "recipes-support 검토 완료(JEV 0.97~0.99: perf-governor 양산 필수·분리 권고, ivi-run.sh는 app_ready_gate+return_request[bit2=0]만 양산 필수). 후속 대기: recipes-support 분리 · 비-Git 패키지화 · meta-sample-apps main 반영",
    },
  ],
  git: {
    checked_at: "2026-12-04 16:56 KST",
    active_branch: "feature/board-integration-v0.8.0-PROJ-101",
    overall_summary:
      "전 12 리포지토리 origin 일치 · 미커밋 0건 · 비앱 9개 main==origin/main==HEAD · build.sh validate = VALID",
    repositories: [
      {
        group: "비앱 1",
        included_in_main: true,
        name: ". (super)",
        url: "https://github.com/example-org/sample-platform/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "adc199f4",
        origin_synced: true,
        main_rev: "adc199f4",
        main_synced: true,
        tree_state: "clean",
        note: "a55 매니페스트 M7 동기화 추종, pre-commit 통과",
      },
      {
        group: "비앱 2",
        included_in_main: true,
        name: "30_build/a55/sample-bsp-manifest",
        url: "https://github.com/example-org/sample-bsp-platform/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "b03b6149",
        origin_synced: true,
        main_rev: "b03b6149",
        main_synced: true,
        tree_state: "clean",
        note: "XML sample-m7-freertos=78b80652 · JSON m7.sha256=42af8720 동기 · main 통합 완료",
      },
      {
        group: "비앱 3",
        included_in_main: true,
        name: "30_build/meta-sample-bsp/source",
        url: "https://github.com/example-org/meta-sample-bsp/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "b18d012c",
        origin_synced: true,
        main_rev: "b18d012c",
        main_synced: true,
        tree_state: "clean",
        note: "main 일치",
      },
      {
        group: "비앱 4",
        included_in_main: true,
        name: "30_build/m33/source",
        url: "https://github.com/example-org/meta-sample-m33/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "81301dad",
        origin_synced: true,
        main_rev: "81301dad",
        main_synced: true,
        tree_state: "clean",
        note: "main 통합 완료",
      },
      {
        group: "비앱 5",
        included_in_main: true,
        name: "30_build/m7/source",
        url: "https://github.com/example-org/sample-m7-freertos/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "78b80652",
        origin_synced: true,
        main_rev: "78b80652",
        main_synced: true,
        tree_state: "clean",
        note: "PROJ-103 main 통합 완료",
      },
      {
        group: "비앱 6",
        included_in_main: true,
        name: "30_build/meta-sample-base/source",
        url: "https://github.com/example-org/meta-sample-base/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "ea79fbce",
        origin_synced: true,
        main_rev: "ea79fbce",
        main_synced: true,
        tree_state: "clean",
        note: "main 통합 완료",
      },
      {
        group: "비앱 7",
        included_in_main: true,
        name: "60_sup-support/sample-platform-portal",
        url: "https://github.com/example-org/sample-platform-portal/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "c901ffae",
        origin_synced: true,
        main_rev: "c901ffae",
        main_synced: true,
        tree_state: "clean",
        note: "main 일치",
      },
      {
        group: "비앱 8",
        included_in_main: true,
        name: "90_common/devenv-ai-harness",
        url: "https://github.com/example-org/devenv-ai-harness/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "b4cfcea7",
        origin_synced: true,
        main_rev: "b4cfcea7",
        main_synced: true,
        tree_state: "clean",
        note: "R7 커밋 · main 통합 완료",
      },
      {
        group: "비앱 9",
        included_in_main: true,
        name: "90_common/tools",
        url: "https://github.com/example-org/sample-common-tools/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "10c7504f",
        origin_synced: true,
        main_rev: "10c7504f",
        main_synced: true,
        tree_state: "clean",
        note: "R7+R8 커밋 · main 통합 완료",
      },
      {
        group: "앱 1 (제외)",
        included_in_main: false,
        name: "30_build/meta-sample-apps/source",
        url: "https://github.com/example-org/meta-sample-apps/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "5df9d93d",
        origin_synced: true,
        main_rev: "— (미반영)",
        main_synced: false,
        tree_state: "clean",
        note: "main 통합 대상 외 · 신브랜치 전환 완료",
      },
      {
        group: "앱 2 (제외)",
        included_in_main: false,
        name: "90_common/eval-apps/sample-dashboard-a",
        url: "https://github.com/example-org/sample-dashboard-a/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "a4fc65ad",
        origin_synced: true,
        main_rev: "5064831d (미반영)",
        main_synced: false,
        tree_state: "clean",
        note: "main 통합 대상 외 · 신브랜치 전환 완료",
      },
      {
        group: "앱 3 (제외)",
        included_in_main: false,
        name: "90_common/eval-apps/sample-dashboard-b",
        url: "https://github.com/example-org/sample-dashboard-b/tree/feature/board-integration-v0.8.0-PROJ-101",
        branch_rev: "d7a36393",
        origin_synced: true,
        main_rev: "— (미반영)",
        main_synced: false,
        tree_state: "clean",
        note: "main 통합 대상 외 · 신브랜치 전환 완료",
      },
    ],
  },
  channel_policy:
    "전 팀 실행 채널: GitHub Copilot CLI 전용 · 허용 카탈로그(Anthropic · OpenAI · Google) 중립 JEV 배정 · 이종 계열 독립 리뷰 유지",
  pl_teams: [
    {
      name: "system-design-team",
      channel: "Copilot CLI",
      legacy_ref: "구 eaa58e69",
      primary_model: "claude-sonnet-5.5",
      jev_note: "0.58 (2위 opus 0.33, neon 0.07, sol 0.02)",
      review_models: ["gpt-6.2-sol", "gemini-4-neon"],
      escalation_model: "claude-opus-5.5",
      skills: ["spec-driven-development"],
      board_file: "시스템설계팀-상황판.md",
      write_scope: ["SYS.1~5", "10_sys/", "60_sup-support/01_spec-views/", ".drawio"],
    },
    {
      name: "swe-requirements-architecture-team",
      channel: "Copilot CLI",
      legacy_ref: "구 ea0526a5",
      primary_model: "claude-sonnet-5.5",
      jev_note: "0.81 통과 (opus 0.15, sol 0.03, neon 0.01)",
      review_models: ["gpt-6.2-sol", "gemini-4-neon"],
      skills: ["spec-driven-development"],
      board_file: "SWE2아키텍처팀-상황판.md",
      write_scope: ["SWE.1~2", "20_swe/21_swe1-requirements/", "20_swe/22_swe2-architecture/"],
    },
    {
      name: "swe-detailed-design-unit-team",
      channel: "Copilot CLI",
      legacy_ref: "구 3cf36fbb",
      primary_model: "claude-sonnet-5.5",
      jev_note: "0.47 (2위 opus 0.46, sol 0.06, neon 0.01)",
      review_models: ["gpt-6.2-sol", "gemini-4-neon"],
      escalation_model: "claude-opus-5.5 (고난도 C·안전)",
      skills: [
        "test-driven-development",
        "documentation-and-adrs",
        "api-and-interface-design",
        "incremental-implementation",
      ],
      board_file: "SW상세설계팀-상황판.md",
      write_scope: ["제품 소스 구현(Doxygen·안전성)", "20_swe/23_swe3-design/", "20_swe/24_swe4-unit/"],
    },
    {
      name: "devenv-cicd-automation",
      channel: "Copilot CLI",
      legacy_ref: "구 11d2091a·6abe276f",
      primary_model: "gpt-6-luna",
      jev_note: "0.41 (2위 haiku 0.39, sonnet 0.13, sol 0.04)",
      review_models: ["claude-haiku-5.5", "claude-sonnet-5.5", "gemini-4-neon"],
      escalation_model: "claude-sonnet-5.5 (복잡 하네스·Python)",
      skills: ["ci-cd-and-automation"],
      board_file: "devenv-cicd-automation-상황판.md",
      write_scope: [".github/", ".agents/", "90_common/", "30_build/(레이어·구성)", "포털/Git"],
    },
  ],
  lightweight_roles: [
    {
      name: "통합 빌드 실행",
      channel: "Copilot CLI",
      legacy_ref: "구 0cadc957",
      model: "gemini-4-hydrogen",
      jev_note: "0.55 (2위 haiku 0.25, luna 0.20, margin 0.30)",
      fallback_models: ["claude-haiku-5.5", "gpt-6-luna"],
      skills: ["target_sequence.py", "02-host-build.md"],
      board_file: "빌드전담팀-상황판.md",
      approval_gate: "VM build.sh · 패키징(C1, B0~B12) · build-run.yml 기록",
      prohibited: ["리포지토리 탐색 금지", "소스 수정 금지"],
    },
    {
      name: "실기 플래시·계측·진단",
      channel: "Copilot CLI",
      legacy_ref: "구 b0006fa6",
      model: "gemini-4-hydrogen",
      jev_note: "0.55 (2위 haiku 0.25, luna 0.20, margin 0.30)",
      fallback_models: ["claude-haiku-5.5", "gpt-6-luna"],
      skills: [
        "flash-target-dedicated-team",
        "boot-log-camera-preparation-team",
        "linux-target-diagnostics",
      ],
      board_file: "플래시및부트준비팀-상황판.md",
      approval_gate:
        "실기 플래시 쓰기(uuu.exe): hardware_approved: true 및 hardware_approval 증적 확인 필수 · 읽기 전용 UART/카메라/진단은 쓰기 게이트와 분리 수행",
      prohibited: ["물리 스위치 조작 금지"],
    },
  ],
};

function esc(v: unknown): string {
  return String(v == null ? "" : v)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function renderSampleNoticeBar(meta: PmBoardMeta): string {
  const modeBadge =
    meta.source_mode === "sample"
      ? `<span class="badge badge-warn">샘플 미리보기 · 포맷 연동 전</span>`
      : `<span class="badge badge-ok">LIVE 연동</span>`;
  return `
    <div class="pm-board-meta-strip">
      <div class="row" style="min-width:0;">
        ${modeBadge}
        <strong class="tiny">${esc(meta.operating_system)}</strong>
        <span class="tiny muted">|</span>
        <span class="tiny muted">${esc(meta.organization)}</span>
      </div>
      <span class="mono tiny muted">기준 갱신: ${esc(meta.updated_at)}</span>
    </div>
  `;
}

export function renderAgendaTab(data: PmBoardData, ui: PmBoardUiState): string {
  const reviews = ui.showSampleReviewRow
    ? [data.sample_pending_review, ...data.pending_reviews]
    : data.pending_reviews;

  const filteredAgenda = data.active_items.filter((it) => {
    if (ui.agendaFilter === "all") return true;
    return it.status === ui.agendaFilter;
  });

  const filterBtn = (id: PmBoardUiState["agendaFilter"], label: string, count: number) =>
    `<button class="btn btn-xs ${ui.agendaFilter === id ? "btn-active" : ""}" data-agenda-filter="${id}">${label} (${count})</button>`;

  const reviewRows = reviews.length
    ? reviews
        .map(
          (r) => `
          <tr>
            <td class="mono"><strong>${esc(r.id)}</strong></td>
            <td>
              <div><strong>${esc(r.team)}</strong></div>
              <div class="mono tiny muted">${esc(r.session)} · ${esc(r.model)}</div>
            </td>
            <td>
              <div>${esc(r.summary)}</div>
              <div class="row" style="margin-top:4px;">
                ${r.evidence_refs.map((e) => `<span class="chip mono">${esc(e)}</span>`).join("")}
              </div>
            </td>
            <td>
              <div><span class="badge badge-ok">${esc(r.jev_score)}</span></div>
              <div class="tiny" style="margin-top:3px;">${esc(r.pm_comment)}</div>
            </td>
            <td>
              <span class="badge ${r.approval_status === "pending" ? "badge-warn" : "badge-err"}">
                ${r.approval_status === "pending" ? "확인 대기" : "재작업 필요"}
              </span>
            </td>
          </tr>
        `
        )
        .join("")
    : `
      <tr>
        <td colspan="5" class="muted tiny" style="text-align:center;padding:14px;">
          현재 전담팀 보고 확인 대기 항목이 없습니다. (우측 <strong>샘플 행 보기</strong> 버튼으로 등록 시 화면을 미리 볼 수 있습니다.)
        </td>
      </tr>
    `;

  const statusPill = (st: AgendaIssueItem["status"], label: string) => {
    const cls = st === "in_progress" ? "badge-info" : st === "blocked" ? "badge-err" : "badge-warn";
    return `<span class="badge ${cls}">${esc(label)}</span>`;
  };

  const agendaRows = filteredAgenda.length
    ? filteredAgenda
        .map(
          (it) => `
          <tr>
            <td>${statusPill(it.status, it.status_label)}</td>
            <td>
              <div class="row">${it.owners.map((o) => `<span class="chip mono">${esc(o)}</span>`).join("")}</div>
              <div class="mono tiny muted" style="margin-top:4px;">${esc(it.channel_model)}</div>
            </td>
            <td>
              <strong>${esc(it.topic)}</strong>
              ${it.ticket_label ? `<div class="mono tiny muted" style="margin-top:2px;">티켓: ${esc(it.ticket_label)}</div>` : ""}
            </td>
            <td class="tiny">${esc(it.next_action)}</td>
          </tr>
        `
        )
        .join("")
    : `<tr><td colspan="4" class="muted tiny">선택한 상태의 현안이 없습니다.</td></tr>`;

  return `
    <div class="pm-tab-stack" data-sec="pm-agenda">
      ${renderSampleNoticeBar(data.meta)}

      <div class="wb-split-2col">
        <section class="card">
          <div class="row-between">
            <div>
              <h2 class="title-md">전담팀 보고 확인 대기 (§2.1 승인 게이트)</h2>
              <div class="tiny muted">AI PM(JEV + 한 줄 코멘트) 검증 통과 건만 등록 · 최종 확인 완료 시 목록에서 제거</div>
            </div>
            <div class="row">
              <span class="badge ${reviews.length ? "badge-warn" : "badge-ok"}">대기 ${reviews.length}건</span>
              <button class="btn btn-xs ${ui.showSampleReviewRow ? "btn-active" : ""}" id="gg-toggle-sample-review">
                ${ui.showSampleReviewRow ? "빈 상태 보기" : "샘플 행 보기"}
              </button>
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>ID</th><th>전담팀 · 세션 (모델)</th><th>작업 요약 · 증적</th><th>AI PM 최종 판단 (JEV + 코멘트)</th><th>확인 상태</th>
                </tr>
              </thead>
              <tbody>${reviewRows}</tbody>
            </table>
          </div>
        </section>

        <section class="card">
          <div class="row-between">
            <h2 class="title-md">현재 핵심 현안 및 다음 조치 (§2)</h2>
            <div class="row">
              ${filterBtn("all", "전체", data.active_items.length)}
              ${filterBtn("in_progress", "실행 중", data.active_items.filter((i) => i.status === "in_progress").length)}
              ${filterBtn("waiting", "대기", data.active_items.filter((i) => i.status === "waiting").length)}
              ${filterBtn("blocked", "블로커", data.active_items.filter((i) => i.status === "blocked").length)}
            </div>
          </div>

          <div class="table-wrap">
            <table>
              <thead>
                <tr>
                  <th>상태</th><th>담당 PL/팀장 · 실행 세션</th><th>작업 주제</th><th>진행 요약 / 다음 조치</th>
                </tr>
              </thead>
              <tbody>${agendaRows}</tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  `;
}

export function renderGitTab(
  data: PmBoardData,
  ui: PmBoardUiState,
  liveOpts?: {
    liveGit?: LiveGitStatusPayload | null;
    loading?: boolean;
    error?: string | null;
    gitDiffState?: GitDiffUiState;
    diffSection?: "all" | "unstaged" | "staged";
  }
): string {
  const liveGit = liveOpts?.liveGit || null;
  const isLive = Boolean(liveGit?.ok && liveGit.source_mode === "live" && Array.isArray(liveGit.repositories));
  const loading = Boolean(liveOpts?.loading);
  const errMsg = liveOpts?.error || (liveGit && !liveGit.ok ? liveGit.error || null : null);

  const g: GitStatusSection = isLive
    ? {
        checked_at: liveGit?.checked_at || "-",
        active_branch: liveGit?.active_branch || "unknown",
        overall_summary: liveGit?.overall_summary || "",
        repositories: liveGit?.repositories || [],
      }
    : data.git;

  const total = g.repositories.length;
  const cleanCount = g.repositories.filter((r) => r.tree_state === "clean").length;
  const issueCount = g.repositories.filter((r) => r.tree_state !== "clean" || !r.origin_synced).length;
  const nonAppRepos = g.repositories.filter((r) => r.included_in_main);
  const nonAppSynced = nonAppRepos.filter((r) => r.main_synced).length;
  const appRepos = g.repositories.filter((r) => !r.included_in_main);

  const q = ui.gitSearch.trim().toLowerCase();
  const filtered = g.repositories.filter((r) => {
    if (ui.gitGroupFilter === "non_app" && !r.included_in_main) return false;
    if (ui.gitGroupFilter === "app" && r.included_in_main) return false;
    if (ui.gitGroupFilter === "issue" && r.tree_state === "clean" && r.origin_synced) return false;
    if (q) {
      const hay = `${r.group} ${r.name} ${r.branch || ""} ${r.branch_rev} ${r.main_rev} ${r.note} ${(r.changed_preview || []).join(" ")}`.toLowerCase();
      if (!hay.includes(q)) return false;
    }
    return true;
  });

  const gfBtn = (id: PmBoardUiState["gitGroupFilter"], label: string, count: number) =>
    `<button class="btn btn-xs ${ui.gitGroupFilter === id ? "btn-active" : ""}" data-git-filter="${id}">${label} (${count})</button>`;

  const triggerLabelMap: Record<string, string> = {
    manual_button: "수동 git status 조회",
    commit_detected: "커밋 감지 자동 갱신",
    pmo_snapshot: "PMO 커밋 스냅샷 연동",
  };
  const triggerText = isLive
    ? triggerLabelMap[String(liveGit?.refresh_trigger || "manual_button")] || "LIVE 실측"
    : "샘플 미리보기 · 버튼 클릭 시 실측";
  const fpShort = liveGit?.commit_fingerprint ? String(liveGit.commit_fingerprint).slice(0, 10) : null;

  const rowsHtml = filtered.length
    ? filtered
        .map((r) => {
          const isDirtyRow = r.tree_state === "dirty" || r.tree_state === "conflict";
          const treeBadge =
            r.tree_state === "clean"
              ? `<span class="badge badge-ok">clean</span>`
              : `<div class="row" style="gap:5px;">
                   <span class="badge badge-err">${esc(r.tree_state)}${r.dirty_count ? ` (${r.dirty_count})` : ""}</span>
                   <button class="btn btn-xs btn-primary" data-open-git-diff="${esc(r.name)}">🔍 Diff 보기</button>
                 </div>`;
          const mainCell = r.included_in_main
            ? `<span class="mono">${esc(r.main_rev)}</span> ${r.main_synced ? `<span class="badge badge-ok">일치</span>` : `<span class="badge badge-warn">차이</span>`}`
            : `<span class="mono muted">${esc(r.main_rev)}</span>`;
          const previewHtml =
            Array.isArray(r.changed_preview) && r.changed_preview.length > 0
              ? `<div class="mono tiny muted" style="margin-top:4px;white-space:pre-line;">${esc(r.changed_preview.join("\n"))}${r.dirty_count && r.dirty_count > r.changed_preview.length ? `\n… 외 ${r.dirty_count - r.changed_preview.length}건` : ""}</div>`
              : "";
          return `
            <tr class="${isDirtyRow ? "git-row-dirty" : ""}">
              <td class="mono tiny"><span class="chip ${r.included_in_main ? "" : "chip-muted"}">${esc(r.group)}</span></td>
              <td class="mono">
                <strong>${esc(r.name)}</strong>
                ${r.branch && r.branch !== g.active_branch ? `<div class="tiny muted">branch: ${esc(r.branch)}</div>` : ""}
              </td>
              <td class="mono">
                ${esc(r.branch_rev)}
                ${r.origin_synced ? `<span class="tiny muted">(= origin)</span>` : `<span class="badge badge-warn">미동기</span>`}
              </td>
              <td>${mainCell}</td>
              <td>${treeBadge}</td>
              <td class="tiny">
                <div>${esc(r.note)}</div>
                ${previewHtml}
              </td>
            </tr>
          `;
        })
        .join("")
    : `<tr><td colspan="6" class="muted tiny">필터 또는 검색 조건에 일치하는 리포지토리가 없습니다.</td></tr>`;

  const metaForBar: PmBoardMeta = isLive
    ? {
        ...data.meta,
        source_mode: "live",
        updated_at: g.checked_at,
      }
    : data.meta;

  return `
    <div class="pm-tab-stack" data-sec="pm-git">
      ${renderSampleNoticeBar(metaForBar)}

      <section class="card">
        <div class="row-between">
          <div class="row" style="gap:8px;">
            <h2 class="title-md">전체 브랜치 및 Git 정합성 (§3)</h2>
            <span class="badge ${isLive ? "badge-ok" : "badge-warn"}">${esc(triggerText)}</span>
            <span class="badge badge-info" title="리포지토리 HEAD/서브모듈 커밋 해시 변경 감지 및 PMO pmo-git-status.json 자동 반영">
              ⚡ 커밋 감지 자동 갱신 ON${fpShort ? ` · #${esc(fpShort)}` : ""}
            </span>
          </div>
          <div class="row" style="gap:8px;">
            <span class="mono tiny muted">조회 기준: ${esc(g.checked_at)}</span>
            <button class="btn btn-primary" id="gg-git-refresh-btn" ${loading ? "disabled" : ""}>
              ${loading ? "⏳ git status 조회 중…" : "🔄 Git 상태 읽기 (git status)"}
            </button>
          </div>
        </div>

        ${
          liveGit?.repo_root
            ? `<div class="mono tiny muted break-all">대상 리포지토리: <strong>${esc(liveGit.repo_root)}</strong>${liveGit.head_count ? ` (감시 HEAD ${liveGit.head_count}개 · 커밋 발생 시 자동 갱신)` : ""}</div>`
            : ""
        }
        ${errMsg ? `<div class="banner err"><strong>Git 상태 조회 안내</strong><div>${esc(errMsg)}</div></div>` : ""}

        <div class="pm-kpi-grid">
          <div class="subcard">
            <div class="title-sm">기준 작업 브랜치</div>
            <div class="mono tiny break-all"><strong>${esc(g.active_branch)}</strong></div>
          </div>
          <div class="subcard">
            <div class="title-sm">작업 트리 정합</div>
            <div class="row">
              <span class="badge ${issueCount === 0 ? "badge-ok" : "badge-err"}">${cleanCount}/${total} clean</span>
              <span class="tiny muted">이상/미커밋 ${issueCount}건</span>
            </div>
          </div>
          <div class="subcard">
            <div class="title-sm">main 통합 대상</div>
            <div class="row">
              <span class="badge badge-ok">비앱 ${nonAppSynced}/${nonAppRepos.length} 일치</span>
              <span class="chip">제외 ${appRepos.length}건</span>
            </div>
          </div>
          <div class="subcard">
            <div class="title-sm">전체 정합 요약</div>
            <div class="tiny">${esc(g.overall_summary)}</div>
          </div>
        </div>

        <div class="row-between" style="margin-top:8px;">
          <div class="row">
            ${gfBtn("all", "전체", total)}
            ${gfBtn("non_app", "비앱(통합)", nonAppRepos.length)}
            ${gfBtn("app", "앱(제외)", appRepos.length)}
            ${gfBtn("issue", "이상/dirty", issueCount)}
          </div>
          <input id="gg-git-search" class="pm-search-input" type="text" value="${esc(ui.gitSearch)}" placeholder="리포지토리명 · 커밋 해시 · 파일명 검색..." />
        </div>

        <div class="table-wrap" style="margin-top:6px;">
          <table>
            <thead>
              <tr>
                <th>구분</th><th>리포지토리</th><th>작업 브랜치 HEAD</th><th>main (= origin/main)</th><th>트리</th><th>비고 · 변경 내역</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        </div>
      </section>

      ${
        liveOpts?.gitDiffState &&
        (liveOpts.gitDiffState.selectedRepo ||
          liveOpts.gitDiffState.loading ||
          liveOpts.gitDiffState.payload ||
          liveOpts.gitDiffState.error)
          ? `
            <section class="card" data-sec="pm-git-inline-diff">
              <div class="row-between">
                <h2 class="title-md">🔍 선택 리포지토리 인라인 git diff</h2>
                <span class="mono tiny muted">${esc(liveOpts.gitDiffState.selectedRepo || "")}</span>
              </div>
              ${renderInlineGitDiffPanel({
                gitDiffState: liveOpts.gitDiffState,
                diffSection: liveOpts.diffSection || "all",
              })}
            </section>
          `
          : ""
      }
    </div>
  `;
}

export function renderRosterTab(
  data: PmBoardData,
  ui: PmBoardUiState,
  liveRoster?: LiveRosterSnapshot | null
): string {
  const hasLiveRoster = Boolean(liveRoster?.ok && liveRoster.source_mode === "live");
  const liveRosterSection = hasLiveRoster
    ? `
      <section class="card" data-sec="pm-roster-live">
        <div class="row-between">
          <div class="row" style="gap:8px;">
            <span class="badge badge-ok">LIVE 연동</span>
            <h2 class="title-md">실시간 팀 편성 (${liveRoster?.teams.length ?? 0}팀 · ${liveRoster?.skills_catalog.length ?? 0}스킬)</h2>
            ${liveRoster?.version ? `<span class="chip mono tiny">v${esc(liveRoster.version)}</span>` : ""}
          </div>
          <span class="mono tiny muted">${esc(liveRoster?.checked_at || "")}</span>
        </div>
        ${
          liveRoster?.roster_path
            ? `<div class="mono tiny muted break-all">소스: <strong>${esc(liveRoster.roster_path)}</strong></div>`
            : ""
        }
        <div class="pm-roster-grid">
          ${(liveRoster?.teams || [])
            .map(
              (t) => `
              <article class="subcard pm-roster-card">
                <div class="row-between">
                  <div>
                    <strong>${esc(t.name)}</strong>
                    <span class="mono tiny muted" style="margin-left:6px;">${esc(t.id)}</span>
                  </div>
                  <span class="badge badge-ok mono">${esc(t.model)}</span>
                </div>
                <div class="tiny">
                  <strong>담당 스킬:</strong>
                  <div class="row" style="margin-top:3px;">
                    ${t.skills.map((s) => `<span class="chip mono">${esc(s)}</span>`).join("")}
                  </div>
                </div>
                ${
                  t.responsibilities.length
                    ? `<div class="tiny"><strong>책임 범위:</strong><ul class="cc-bullet-list">${t.responsibilities.map((r) => `<li>${esc(r)}</li>`).join("")}</ul></div>`
                    : ""
                }
                ${
                  t.prohibited.length
                    ? `<div class="row">${t.prohibited.map((p) => `<span class="badge badge-err">금지: ${esc(p)}</span>`).join("")}</div>`
                    : ""
                }
              </article>
            `
            )
            .join("")}
        </div>
        ${
          liveRoster?.skills_catalog?.length
            ? `
              <div class="subcard">
                <strong class="tiny">🧩 .github/skills/ 실측 카탈로그 (${liveRoster.skills_catalog.length}개)</strong>
                <div class="row" style="gap:5px;margin-top:4px;">
                  ${liveRoster.skills_catalog.map((s) => `<span class="chip mono tiny">${esc(s)}</span>`).join("")}
                </div>
              </div>
            `
            : ""
        }
      </section>
    `
    : "";
  const plHtml =
    ui.rosterViewMode === "cards"
      ? `
        <div class="pm-roster-grid">
          ${data.pl_teams
            .map(
              (t) => `
              <article class="subcard pm-roster-card">
                <div class="row-between">
                  <strong class="mono">${esc(t.name)}</strong>
                  <span class="badge badge-info">${esc(t.channel)}</span>
                </div>
                <div class="tiny muted">${esc(t.legacy_ref)} · 전용판: <span class="mono">${esc(t.board_file)}</span></div>

                <div class="pm-model-box">
                  <div class="tiny"><strong>주 모델:</strong> <span class="badge badge-ok">${esc(t.primary_model)}</span> <span class="mono tiny muted">${esc(t.jev_note)}</span></div>
                  <div class="tiny"><strong>이종 리뷰:</strong> ${t.review_models.map((m) => `<span class="chip mono">${esc(m)}</span>`).join(" ")}</div>
                  ${t.escalation_model ? `<div class="tiny"><strong>승격:</strong> <span class="badge badge-warn">${esc(t.escalation_model)}</span></div>` : ""}
                </div>

                <div class="tiny">
                  <strong>담당 스킬:</strong>
                  <div class="row" style="margin-top:3px;">${t.skills.map((s) => `<span class="chip mono">${esc(s)}</span>`).join("")}</div>
                </div>
                <div class="tiny">
                  <strong>담당 범위 · 쓰기 경계:</strong>
                  <div class="row" style="margin-top:3px;">${t.write_scope.map((w) => `<span class="chip chip-scope mono">${esc(w)}</span>`).join("")}</div>
                </div>
              </article>
            `
            )
            .join("")}
        </div>
      `
      : `
        <div class="table-wrap">
          <table>
            <thead>
              <tr>
                <th>전담 PL/팀장</th><th>채널</th><th>주 / 리뷰 / 승격 모델 (JEV)</th><th>담당 스킬</th><th>쓰기 경계</th>
              </tr>
            </thead>
            <tbody>
              ${data.pl_teams
                .map(
                  (t) => `
                  <tr>
                    <td><strong class="mono">${esc(t.name)}</strong><div class="tiny muted">${esc(t.board_file)}</div></td>
                    <td><span class="badge badge-info">${esc(t.channel)}</span></td>
                    <td class="tiny">
                      <div>주: <strong>${esc(t.primary_model)}</strong> (${esc(t.jev_note)})</div>
                      <div>리뷰: ${esc(t.review_models.join(", "))}${t.escalation_model ? ` · 승격: ${esc(t.escalation_model)}` : ""}</div>
                    </td>
                    <td class="mono tiny">${esc(t.skills.join(", "))}</td>
                    <td class="mono tiny">${esc(t.write_scope.join(", "))}</td>
                  </tr>
                `
                )
                .join("")}
            </tbody>
          </table>
        </div>
      `;

  const lwHtml = `
    <div class="pm-roster-grid">
      ${data.lightweight_roles
        .map(
          (r) => `
          <article class="subcard pm-roster-card">
            <div class="row-between">
              <strong>${esc(r.name)}</strong>
              <span class="badge badge-info">${esc(r.channel)}</span>
            </div>
            <div class="tiny muted">${esc(r.legacy_ref)} · 전용판: <span class="mono">${esc(r.board_file)}</span></div>

            <div class="pm-model-box">
              <div class="tiny"><strong>경량 모델:</strong> <span class="badge badge-ok">${esc(r.model)}</span> <span class="mono tiny muted">${esc(r.jev_note)}</span></div>
              <div class="tiny"><strong>대체:</strong> ${r.fallback_models.map((m) => `<span class="chip mono">${esc(m)}</span>`).join(" ")}</div>
            </div>

            <div class="tiny">
              <strong>절차 · 스킬:</strong>
              <div class="row" style="margin-top:3px;">${r.skills.map((s) => `<span class="chip mono">${esc(s)}</span>`).join("")}</div>
            </div>
            <div class="tiny"><strong>실행 범위 · 승인 게이트:</strong> ${esc(r.approval_gate)}</div>
            <div class="row">
              ${r.prohibited.map((p) => `<span class="badge badge-err">금지: ${esc(p)}</span>`).join("")}
            </div>
          </article>
        `
        )
        .join("")}
    </div>
  `;

  return `
    <div class="pm-tab-stack" data-sec="pm-roster">
      ${liveRosterSection}
      ${renderSampleNoticeBar(data.meta)}

      <div class="banner">
        <strong>채널 · 모델 라우팅 정책</strong>
        <div class="tiny">${esc(data.channel_policy)}</div>
      </div>

      <div class="wb-split-roster">
        <section class="card">
          <div class="row-between">
            <h2 class="title-md">전담 PL/팀장 편성 (§4.1 · ${data.pl_teams.length}개 팀)</h2>
            <div class="row">
              <button class="btn btn-xs ${ui.rosterViewMode === "cards" ? "btn-active" : ""}" data-roster-view="cards">카드 뷰</button>
              <button class="btn btn-xs ${ui.rosterViewMode === "table" ? "btn-active" : ""}" data-roster-view="table">표 뷰</button>
            </div>
          </div>
          ${plHtml}
        </section>

        <section class="card">
          <h2 class="title-md">프롬프트 직결 경량 실행 역할 (§4.2 · ${data.lightweight_roles.length}개 역할)</h2>
          ${lwHtml}
        </section>
      </div>
    </div>
  `;
}
