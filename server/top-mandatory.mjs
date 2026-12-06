/**
 * Shared Top-of-Board Mandatory Governance & PM Session Context Health helpers
 * for geongraph-board MCP server and CLI helper.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

export const PM_MANDATORY_RULES = Object.freeze([
  "응답/작업 시작 전 본 상황판 최상단 강제 구역을 반드시 먼저 읽고 읽은 시각(KST)을 출력한다",
  "PM 대화창에서 pmo.py tick·워커·대량 테스트 직접 실행 금지 (반드시 inbox/CMD-*.yml 또는 서브에이전트 위임)",
  "PM 헬스가 주의(warn)/경고(critical)이면 즉시 사용자에게 /compact 또는 handover를 보고한다",
  "7개 고정 툴·제품 디렉토리·승인 없는 시크릿 커밋 금지 및 미검증 결과 성공 처리 금지",
]);

export const PM_HEALTH_THRESHOLDS = Object.freeze({
  warnSteps: 150,
  warnBytes: Math.round(1.5 * 1024 * 1024),
  criticalSteps: 300,
  criticalBytes: 3 * 1024 * 1024,
});

const SAFE_CONV_RE = /^[A-Za-z0-9._-]+$/;

export function formatKstTimestamp(date = new Date()) {
  const kst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const pad = (n) => String(n).padStart(2, "0");
  const yyyy = kst.getUTCFullYear();
  const mm = pad(kst.getUTCMonth() + 1);
  const dd = pad(kst.getUTCDate());
  const hh = pad(kst.getUTCHours());
  const mi = pad(kst.getUTCMinutes());
  const ss = pad(kst.getUTCSeconds());
  return `${yyyy}-${mm}-${dd} ${hh}:${mi}:${ss} KST`;
}

function countNonEmptyLines(filePath) {
  const buf = fs.readFileSync(filePath);
  let count = 0;
  let hasContent = false;
  for (let i = 0; i < buf.length; i++) {
    const b = buf[i];
    if (b === 10) {
      if (hasContent) count += 1;
      hasContent = false;
    } else if (b !== 13 && b !== 32 && b !== 9) {
      hasContent = true;
    }
  }
  if (hasContent) count += 1;
  return count;
}

export function resolveDefaultBrainRoot() {
  if (process.env.HARNESS_BRAIN_ROOT && process.env.HARNESS_BRAIN_ROOT.trim()) {
    return path.resolve(process.env.HARNESS_BRAIN_ROOT.trim());
  }
  return path.join(os.homedir(), ".gemini", "antigravity", "brain");
}

export function readPmSessionHealth(conversationId, brainRootOverride) {
  const brainRoot = brainRootOverride ? path.resolve(brainRootOverride) : resolveDefaultBrainRoot();
  const requestedId =
    typeof conversationId === "string" && conversationId.trim()
      ? conversationId.trim()
      : process.env.HARNESS_PM_CONVERSATION_ID?.trim() || null;

  const makeUnknown = (msg, convId = null) => ({
    level: "unknown",
    message: msg,
    conversation_id: convId,
    step_count: 0,
    size_bytes: 0,
    size_kb: 0,
    estimated_tokens: 0,
    estimated_tokens_note: "estimate(size_bytes/3.5)",
    transcript_mtime: null,
  });

  if (requestedId && !SAFE_CONV_RE.test(requestedId)) {
    return makeUnknown(`미확인: 유효하지 않은 conversation_id (${requestedId})`, null);
  }

  try {
    if (!fs.existsSync(brainRoot) || !fs.statSync(brainRoot).isDirectory()) {
      return makeUnknown("미확인: Antigravity brain 디렉토리를 찾을 수 없습니다", requestedId);
    }

    let targetConvId = null;
    let targetTranscript = null;
    let targetStat = null;

    if (requestedId) {
      const candidate = path.join(brainRoot, requestedId, ".system_generated", "logs", "transcript.jsonl");
      if (fs.existsSync(candidate)) {
        const st = fs.statSync(candidate);
        if (st.isFile()) {
          targetConvId = requestedId;
          targetTranscript = candidate;
          targetStat = st;
        }
      }
      if (!targetTranscript) {
        return makeUnknown(`미확인: 지정된 세션(${requestedId})의 transcript.jsonl 없음`, requestedId);
      }
    } else {
      const entries = fs.readdirSync(brainRoot, { withFileTypes: true });
      for (const ent of entries) {
        if (!ent.isDirectory()) continue;
        if (!SAFE_CONV_RE.test(ent.name)) continue;
        const candidate = path.join(brainRoot, ent.name, ".system_generated", "logs", "transcript.jsonl");
        try {
          if (!fs.existsSync(candidate)) continue;
          const st = fs.statSync(candidate);
          if (!st.isFile()) continue;
          if (!targetStat || st.mtimeMs > targetStat.mtimeMs) {
            targetConvId = ent.name;
            targetTranscript = candidate;
            targetStat = st;
          }
        } catch {
          // Skip unreadable candidate
        }
      }
      if (!targetTranscript || !targetStat) {
        return makeUnknown("미확인: 최근 PM 대화 로그(transcript.jsonl) 없음", null);
      }
    }

    const sizeBytes = targetStat.size;
    const sizeKb = Math.round((sizeBytes / 1024) * 10) / 10;
    const stepCount = countNonEmptyLines(targetTranscript);
    const estimatedTokens = Math.round(sizeBytes / 3.5);
    const transcriptMtime = targetStat.mtime.toISOString().replace(/\.\d{3}Z$/, "Z");

    let level = "ok";
    let message = "정상: PM 컨텍스트 경량 유지 중";
    if (
      stepCount >= PM_HEALTH_THRESHOLDS.criticalSteps ||
      sizeBytes >= PM_HEALTH_THRESHOLDS.criticalBytes
    ) {
      level = "critical";
      message = "경고: PM 컨텍스트 과부하 위험 — 즉시 /compact 또는 handover 권장";
    } else if (
      stepCount >= PM_HEALTH_THRESHOLDS.warnSteps ||
      sizeBytes >= PM_HEALTH_THRESHOLDS.warnBytes
    ) {
      level = "warn";
      message = "주의: PM 컨텍스트 누적 중 — 마일스톤 후 /compact 권장";
    }

    return {
      level,
      message,
      conversation_id: targetConvId,
      step_count: stepCount,
      size_bytes: sizeBytes,
      size_kb: sizeKb,
      estimated_tokens: estimatedTokens,
      estimated_tokens_note: "estimate(size_bytes/3.5)",
      transcript_mtime: transcriptMtime,
    };
  } catch (err) {
    return makeUnknown(
      `미확인: PM 헬스 점검 오류 (${err instanceof Error ? err.message : String(err)})`,
      requestedId
    );
  }
}

export function extractBoardAbsoluteRules(boards = []) {
  const prohibitedSet = new Set();
  const commitsSet = new Set();
  const docsSet = new Set();

  for (const b of Array.isArray(boards) ? boards : []) {
    const ref = b?.absolute_rules_ref;
    if (!ref || typeof ref !== "object") continue;
    if (Array.isArray(ref.prohibited_summary)) {
      for (const item of ref.prohibited_summary) {
        const s = String(item || "").trim();
        if (s) prohibitedSet.add(s);
      }
    }
    if (typeof ref.harness_readme_commit === "string" && ref.harness_readme_commit.trim()) {
      commitsSet.add(ref.harness_readme_commit.trim());
    }
    if (typeof ref.requirements_doc === "string" && ref.requirements_doc.trim()) {
      docsSet.add(ref.requirements_doc.trim());
    }
  }

  return {
    prohibited_summary: [...prohibitedSet],
    harness_readme_commits: [...commitsSet],
    requirements_docs: [...docsSet],
  };
}

export function buildTopMandatory({ boards = [], conversationId, brainRoot, now = new Date() } = {}) {
  return {
    checked_at_utc: now.toISOString().replace(/\.\d{3}Z$/, "Z"),
    checked_at_kst: formatKstTimestamp(now),
    pm_health: readPmSessionHealth(conversationId, brainRoot),
    pm_mandatory_rules: [...PM_MANDATORY_RULES],
    board_absolute_rules: extractBoardAbsoluteRules(boards),
  };
}

export function formatTopMandatoryHeader(topMandatory) {
  const tm = topMandatory || buildTopMandatory();
  const h = tm.pm_health || {};
  const rules = Array.isArray(tm.pm_mandatory_rules) ? tm.pm_mandatory_rules : PM_MANDATORY_RULES;
  const boardProhibited = Array.isArray(tm.board_absolute_rules?.prohibited_summary)
    ? tm.board_absolute_rules.prohibited_summary
    : [];
  const boardSummary = boardProhibited.length ? boardProhibited.join(" | ") : "로드된 보드 금지 요약 없음";
  return [
    `[상황판 최상단 확인 시각: ${tm.checked_at_kst}]`,
    `PM 헬스: ${h.level || "unknown"} (${h.step_count ?? 0} steps / ${h.size_kb ?? 0} KB / ~${h.estimated_tokens ?? 0} est.tok — ${h.message || "-"})`,
    `PM 필수 절대 규칙 (${rules.length}건): ${rules.map((r, i) => `${i + 1}) ${r}`).join(" / ")}`,
    `보드 금지 요약 (${boardProhibited.length}건): ${boardSummary}`,
  ].join("\n");
}
