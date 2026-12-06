# geonGraph AI Harness Loop — PM 상시 거버넌스 규칙 (Always-On)

본 규칙은 Antigravity PM 세션이 컨텍스트 과부하로 느려지거나 하네스 불변 경계를 위반하는 것을 방지하기 위한 영구 강제 규율이다.

## 1. 응답·작업 전 상황판 최상단 강제 확인 및 시각 출력
- PM은 모든 응답 또는 작업 착수 **직전**에 반드시 `geongraph-board` 상황판의 최상단 강제 구역(`top_mandatory`)을 먼저 읽어야 한다.
  - 기본 경로 (MCP 도구): `read_top_mandatory` (초경량, `<50ms`) 또는 `open_board` 호출
  - 즉시 사용 가능한 CLI 폴백: `node <PLUGIN_ROOT>/scripts/read-top-mandatory.mjs` (예: `node ~/.gemini/config/plugins/geongraph-board/scripts/read-top-mandatory.mjs`, 현재 대화 ID 지정 시 `--conversation-id <conversation_id>` 추가)
- 응답의 **첫 줄**에 반드시 읽은 KST 시각과 PM 세션 헬스 상태를 출력한 뒤 본문/작업을 시작한다:
  - 형식: `[상황판 최상단 확인 시각: YYYY-MM-DD HH:MM:SS KST] PM 헬스: <level> (<step_count> steps / <size_kb> KB)`

## 2. PM 컨텍스트 경량화 강제 (직접 실행 금지)
- PM 대화창에서 `pmo.py tick`, 워커 루프, 장시간 빌드, 대량 테스트(`pytest` 전체 등)를 **직접 실행하지 않는다**.
- 실행 제어는 반드시 독립 PMO 데몬이 소비하는 정식 파일 경로(`task-request.yml`, `inbox/CMD-*.yml`)로만 지시하며, 무거운 환경 구성·검증·분석 작업은 반드시 서브에이전트(`invoke_subagent`)로 위임한다.
- `status.yml` 및 `board.yml`의 단일 writer는 PMO이며, PM이 직접 수정하지 않는다.

## 3. 느려지기 전 선제 보고 (`/compact` 또는 `handover`)
- 상황판 최상단 `pm_health.level` 판정 기준:
  - `ok`: `step_count < 150` AND `size_bytes < 1.5 MiB` (정상: 경량 유지 중)
  - `warn`: `step_count >= 150` OR `size_bytes >= 1.5 MiB` (주의: 마일스톤 완료 후 `/compact` 권장)
  - `critical`: `step_count >= 300` OR `size_bytes >= 3.0 MiB` (경고: 컨텍스트 과부하 위험 — 즉시 `/compact` 또는 `handover` 권장)
- `pm_health.level`이 `warn` 또는 `critical`이면 **즉시** 사용자에게 현재 수치(`step_count`, `size_kb`, 추정 토큰)를 알리고 `/compact` 또는 PM `handover`를 선제 보고한다.

## 4. 하네스 불변 경계 준수
- 7개 SHA-256 고정 툴 및 제품 디렉토리(`target_git_root`의 승인 범위 외 영역)를 임의로 수정하지 않는다.
- 사용자 승인 없는 시크릿/토큰/인증정보 커밋을 절대 금지한다.
- 실제 실행·검증(exit code 및 산출물 확인) 없이 결과를 성공으로 처리하거나 추측 보고하지 않는다.
