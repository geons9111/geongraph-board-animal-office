# geonGraph Board Village

**geonGraph AI Harness Loop**용 실시간 관측 상황판 및 **RPG 마을(RPG Village)** 인터페이스입니다.  
**Antigravity MCP App (`aux_pane` / `global`)**과 **로컬 루프백 웹 브리지(VS Code Simple Browser / 일반 브라우저)** 양쪽에서 동일한 단일 HTML 번들(`dist/app.html`, 외부 CDN 0건)을 실행할 수 있습니다.

---

## 주요 기능

1. **RPG 마을(6개 팀 하우스 & 실시간 토폴로지)**
   - **PM 본부 성채 (`pm-hall`)**: Antigravity PM 세션 헬스(`ok` / `warn` / `critical`) 및 최근 정찰 서브에이전트 활동 표시
   - **PMO 관제탑 (`pmo-tower`)**: Dual-OS(WSL2 · Windows) PMO 데몬 PID 상태 및 대기 `inbox/CMD-*.yml` 카운트
   - **WSL2 하네스 팀 (`wsl2-house`)**: WSL2 Live 태스크, 리더 스킬, Gate 3 결과 및 워커 인계(`handoff.yml`)
   - **Windows 로컬 공방 (`windows-house`)**: Windows Pure-Local 실행 태스크 및 스모크 현황
   - **Sol · 리뷰 길드 (`sol-guild`)**: 외부 리뷰 증빙 번들 및 설계 추가안 대기 현황
   - **훈련장 오두막 (`training-hut`)**: Demo Fallback / Fixture(비실전) 태스크 분리 관측
   - **토폴로지 링크 & 금지 경계 시각화**: 공식 허용 채널(`inbox/CMD-*.yml`, `pmo daemon`, 증빙 제출)과 절대 금지 경계(`PM → status.yml/board.yml 직접 수정·pmo.py tick 직접 실행 금지`)를 명확히 표시

2. **Work Queue 분류 & 상세 보드**
   - `needs_review` / `in_progress` / `closed` 자동 분류 및 Live / 전체 전환
   - 3구획 `board.yml`(선언 계획 · PMO 실측 · 이슈), 계획-실측 괴리(Divergence) 감지, 5종 이상 징후 감시, `events.jsonl` 타임라인
   - **안전한 PM 명령 작성(Append-only)**: `dry_run` YAML 미리보기 및 `inbox/CMD-*.yml` 전용 생성(`status.yml` / `board.yml` 직접 수정 절대 금지)

3. **상단 고정 PM 거버넌스 배너 (`top_mandatory`)**
   - KST 확인 시각, PM 세션 컨텍스트 헬스(`step_count`, `size_kb`, 추정 토큰), 필수 절대 규칙을 최상단에 고정
   - 초경량 CLI 조회 지원: `node scripts/read-top-mandatory.mjs [--conversation-id <id>] [--json]`

4. **보안 경계**
   - 파일 미리보기(`app_read_village_file` / `GET /api/file`): 허용된 마을 루트 내부만 허용(경로 탈출 및 심볼릭 링크 탈출 차단), 16 KiB 제한, 민감정보 자동 마스킹(`[REDACTED]`)
   - 웹 브리지(`server/web-bridge.mjs`): `127.0.0.1` 루프백 전용 바인딩, `POST /api/command` 시 루프백 `Host` + `X-GeonGraph-Client: web-bridge` 헤더 + 동일 오리진 검증 강제

---

## 크레딧 0 로컬 실행 (AI 토큰 소비 없음)

로컬 웹 브리지는 LLM 호출 없이 Node.js 로컬 HTTP 서버(`127.0.0.1`)로 동작하며 3초 주기 실시간 폴링을 지원합니다.

### 1. 설치 및 UI 빌드

```bash
npm ci
npm run build
```

> `npm run build` (`node scripts/build-ui.mjs`)는 `ui/src/main.ts`, `ui/src/village.ts`, `ui/src/styles.css`를 외부 CDN 없는 단일 CSP 준수 HTML 파일 `dist/app.html`로 번들링합니다.

### 2. 환경 설정

`mcp_config.example.json`을 참고해 로컬 전용 `mcp_config.json`(gitignored)을 생성하거나 환경변수로 경로를 지정합니다.

| 환경변수 | 설명 |
| --- | --- |
| `HARNESS_TASK_ROOT` | WSL2 또는 기본 하네스 태스크 루트 (`.agents/.tasks/` 포함) |
| `HARNESS_WINDOWS_ROOT` | Windows 로컬 하네스 워크스페이스 루트 |
| `HARNESS_PRODUCT_ROOT` | 제품 저장소 루트 (선택) |
| `HARNESS_SOL_ROOT` | Sol 리뷰 증빙 디렉토리 (`sol/`) 경로 |
| `HARNESS_FALLBACK_ROOT` | Demo Fallback 태스크 루트 (비실전) |
| `HARNESS_FIXTURE_ROOT` | Fixture 태스크 루트 (비실전) |
| `HARNESS_BRAIN_ROOT` | Antigravity brain 루트 (미설정 시 `~/.gemini/antigravity/brain`) |
| `HARNESS_WINDOWS_CONFIG_DIR` | Windows PMO 설정/PID 디렉토리 (미설정 시 `~/.config/ai-harness`) |
| `HARNESS_WSL_CONFIG_DIR` | WSL2 PMO 설정/PID 디렉토리 |
| `HARNESS_WINDOWS_PID` / `HARNESS_WSL_PID` | PMO 데몬 PID 파일 경로 또는 PID 숫자 (선택) |
| `GEONGRAPH_BOARD_PORT` | 로컬 웹 브리지 포트 (기본 `4317`) |

---

## 실행 방법

### A. VS Code Simple Browser / 로컬 브라우저 (크레딧 0)

```bash
npm run serve:web
# 또는 포트 지정:
node server/web-bridge.mjs --port 4317
```

1. 터미널에 출력된 `http://127.0.0.1:4317/` 주소를 일반 브라우저에서 열거나,
2. VS Code에서 `Ctrl+Shift+P` → **`Simple Browser: Show`** → `http://127.0.0.1:4317/` 입력.

### B. Antigravity MCP App 플러그인으로 실행

1. 본 디렉토리를 Antigravity 플러그인 경로(예: `~/.gemini/config/plugins/geongraph-board`)에 배치합니다.
2. `mcp_config.example.json`을 복사해 `mcp_config.json`으로 만들고 로컬 환경 경로를 입력합니다.
3. `npm ci && npm run build` 실행 후 Antigravity에서 `open_board` (`geonGraph 상황판` aux_pane / global entrypoint) 또는 `read_top_mandatory` 도구를 호출합니다.

---

## 테스트 실행

환경변수나 `mcp_config.json`이 없는 깨끗한 체크아웃에서도 독립 임시 픽스처를 자동 생성해 전체 검증을 수행합니다.

```bash
# 1. MCP stdio 스모크 테스트 (initialize, tools/list, CSP, open_board, read_top_mandatory, dry_run)
npm run smoke

# 2. RPG 마을 & Work Queue & 파일 보안/마스킹 & Web Bridge 통합 테스트
npm run test:village

# 전체 실행
npm test
```

---

## 디렉토리 구조

```text
├── server/
│   ├── index.mjs          # Antigravity MCP App stdio 서버
│   ├── village.mjs        # RPG 마을 6개 하우스·Work Queue·대화 피드·안전 파일 프리뷰 스캐너
│   ├── top-mandatory.mjs  # 상단 거버넌스 & PM 세션 컨텍스트 헬스 계산기
│   ├── web-bridge.mjs     # 127.0.0.1 루프백 전용 HTTP 브리지
│   ├── smoke-test.mjs     # MCP 프로토콜/CSP/명령 dry_run 스모크 테스트
│   └── village-test.mjs   # RPG 마을/보안/Web Bridge 통합 테스트
├── ui/src/
│   ├── main.ts            # MCP App + Web Bridge 듀얼 트랜스포트 메인 UI
│   ├── village.ts         # RPG 마을 SVG 맵·하우스·유닛·대화·파일 트리 렌더러
│   └── styles.css         # 다크 테마 스타일시트
├── scripts/
│   ├── build-ui.mjs       # esbuild 단일 HTML 번들러 (dist/app.html 생성)
│   └── read-top-mandatory.mjs # 초경량 CLI 거버넌스 확인 스크립트
├── rules/AGENTS.md        # PM 상시 거버넌스 규칙 템플릿
├── dist/app.html          # 빌드된 단일 CSP 준수 HTML 번들
├── plugin.json            # Antigravity 플러그인 메타데이터
└── mcp_config.example.json # MCP 설정 예시 (플레이스홀더)
```
