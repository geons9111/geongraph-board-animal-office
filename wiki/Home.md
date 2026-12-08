# geonGraph Board Village — 운영 Wiki

**전 플랫폼 PM 공용 실시간 관측 상황판**(`Antigravity MCP App` + `Zero-Credit 로컬 Web Bridge`)의 설치 구조, 접속 주소, 운영 관리 명령을 정리한 Wiki입니다.

---

## 문서 목차

- **[Home](./Home.md)** — 전체 구성 · 접속 주소 · 경로 맵 (현재 페이지)
- **[Operations-Commands](./Operations-Commands.md)** — VM `systemd` 서비스 · SSH 터널 · Windows 로컬 브리지 · 빌드/테스트 · 동기화 · PMO 연동 · 장애 복구 명령 모음

---

## 접속 주소 요약 (방식 A-1 병행 운영)

| 환경 | 접속 URL | 실행 주체 | 주요 용도 |
| --- | --- | --- | --- |
| **Linux VM 상시 서비스 (고속)** | `http://127.0.0.1:4318/` | VM `systemd --user` (`geongraph-board.service`) + SSH 터널 | VM 로컬 디스크 초고속 관측(`~200ms`) · VM PMO 하트비트(`~/.config/ai-harness`) |
| **Windows 로컬 서비스** | `http://127.0.0.1:4317/` | Windows 로컬 Node.js (`server/web-bridge.mjs`) | Antigravity PM Brain 세션 헬스 · Windows `C:\work` 이하 · SMB `Y:\` |
| **Antigravity MCP App** | `open_board` / `read_top_mandatory` | Antigravity 글로벌 플러그인 자동 로드 | 보조 패널(`aux_pane`) · 전역 뷰 · 상단 거버넌스 조회 |

---

## 전체 구성도

```mermaid
flowchart LR
    subgraph WIN["Windows 11 워크스테이션"]
        BR["브라우저 / VS Code Simple Browser"]
        AGY["Antigravity IDE (MCP App)"]
        W4317["Windows Web Bridge (127.0.0.1:4317)"]
        TUN["SSH 로컬 터널 (-L 4318:127.0.0.1:4318)"]
        BR -->|"PM 헬스 · C:/work · SMB"| W4317
        BR -->|"VM 고속 관측"| TUN
        AGY -->|"MCP stdio"| W4317
    end

    subgraph VM["Linux VM (<DEV_SERVER_IP>)"]
        S4318["systemd --user: geongraph-board.service (127.0.0.1:4318)"]
        PMO["PMO 데몬 (~/.config/ai-harness/pmo-heartbeat.json)"]
        TASKS["작업 계약 (.agents/.tasks/)"]
        TUN -->|"암호화 터널"| S4318
        S4318 -->|"읽기 전용 · inbox Append-Only"| TASKS
        S4318 -->|"생존 관측 (HRN-REQ-046)"| PMO
    end

    style WIN fill:#e3f2fd,stroke:#1565c0,color:#000000
    style VM fill:#e8f5e9,stroke:#2e7d32,color:#000000
    style BR fill:#fff8e1,stroke:#f57c00,color:#000000
    style AGY fill:#fff8e1,stroke:#f57c00,color:#000000
    style W4317 fill:#ffffff,stroke:#1565c0,color:#000000
    style TUN fill:#eceff1,stroke:#455a64,color:#000000
    style S4318 fill:#c8e6c9,stroke:#1b5e20,color:#000000
    style PMO fill:#ffffff,stroke:#2e7d32,color:#000000
    style TASKS fill:#ffffff,stroke:#2e7d32,color:#000000
```

---

## 주요 경로 맵

| 구분 | Windows 11 | Linux VM (`<DEV_SERVER_IP>`) |
| --- | --- | --- |
| 플러그인 루트 | `$HOME\.gemini\config\plugins\geongraph-board` | `$HOME/.gemini/config/plugins/geongraph-board` |
| 대상 설정 (로컬 전용) | `<PLUGIN_ROOT>\targets.json` | `<PLUGIN_ROOT>/targets.json` |
| MCP 설정 (로컬 전용) | `<PLUGIN_ROOT>\mcp_config.json` | `<PLUGIN_ROOT>/mcp_config.json` |
| 상시 거버넌스 규칙 | `<PLUGIN_ROOT>\rules\AGENTS.md` | `<PLUGIN_ROOT>/rules/AGENTS.md` |
| `systemd` 유닛 | — | `$HOME/.config/systemd/user/geongraph-board.service` |
| PMO 하트비트·PID | `$HOME\.config\ai-harness\` | `$HOME/.config/ai-harness/` (SMB: `Y:\.config\ai-harness\`) |
