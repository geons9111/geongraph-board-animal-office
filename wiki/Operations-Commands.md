# 운영 및 관리 명령 가이드 (`Operations-Commands`)

모든 Windows 명령은 **Windows PowerShell** 기준으로 작성되었습니다.

---

## 1. Linux VM 상시 서비스 (`geongraph-board.service`, `127.0.0.1:4318`)

> 서비스 파일 위치: `$HOME/.config/systemd/user/geongraph-board.service` (`Linger=yes` 활성화)

```powershell
# 상태 확인
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> "systemctl --user status geongraph-board.service --no-pager"

# 최근 로그 확인 (50줄)
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> "journalctl --user -u geongraph-board.service -n 50 --no-pager"

# 실시간 로그 추적 (Ctrl+C로 종료)
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> "journalctl --user -u geongraph-board.service -f"

# 서비스 재시작 (코드/설정 갱신 후)
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> "systemctl --user restart geongraph-board.service && systemctl --user is-active geongraph-board.service"

# 서비스 일시 중지 / 다시 시작
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> "systemctl --user stop geongraph-board.service"
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> "systemctl --user start geongraph-board.service"

# 자동 기동 해제 및 완전 중지
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> "systemctl --user disable --now geongraph-board.service"

# Linger(로그아웃 후 상주) 상태 확인
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> "loginctl show-user <DEV_USER> -p Linger"

# VM 내부 헬스 직접 확인
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> "curl -fsS http://127.0.0.1:4318/api/health"
```

---

## 2. SSH 포트 포워딩 (Windows → Linux VM `4318`)

> VS Code Remote-SSH 연결 시 `4318` 포트가 자동 포워딩될 수 있으며, 일반 브라우저/별도 터미널에서는 아래 명령으로 터널을 엽니다.

```powershell
# 터널 시작 (포그라운드, 창을 닫거나 Ctrl+C로 종료)
ssh -o BatchMode=yes -o ServerAliveInterval=30 -o ExitOnForwardFailure=yes -N -L 4318:127.0.0.1:4318 <DEV_USER>@<DEV_SERVER_IP>

# 터널 헬스 확인 (접속 URL: http://127.0.0.1:4318/)
Invoke-RestMethod -Uri "http://127.0.0.1:4318/api/health"

# Windows에서 4318 포트를 점유 중인 프로세스 확인 및 종료
Get-NetTCPConnection -LocalPort 4318 -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,State,OwningProcess
# Stop-Process -Id <OwningProcess>
```

---

## 3. Windows 로컬 Web Bridge (`127.0.0.1:4317`)

```powershell
# 수동 기동 (접속 URL: http://127.0.0.1:4317/)
Set-Location "$HOME\.gemini\config\plugins\geongraph-board"
node server/web-bridge.mjs --port 4317

# 헬스 · 대상 목록 · 스냅샷 확인
Invoke-RestMethod -Uri "http://127.0.0.1:4317/api/health"
(Invoke-RestMethod -Uri "http://127.0.0.1:4317/api/targets").targets | Format-Table id,kind,enabled,scan_children,root -AutoSize

# 4317 포트 점유 프로세스 확인 및 종료
Get-NetTCPConnection -LocalPort 4317 -ErrorAction SilentlyContinue | Select-Object LocalAddress,LocalPort,State,OwningProcess
# Stop-Process -Id <OwningProcess>
```

---

## 4. 멀티 플랫폼 대상 관리 (`targets.json` · `/api/targets`)

- **UI에서 전환/추가**: 상단 우측 플랫폼 드롭다운 → `＋ 경로 추가 / 직접 선택…` (WSL2 `\\wsl.localhost\...` · Linux VM `Y:\...` · Windows `C:\work` 하위 자동 탐색 `scan_children` 지원)
- **오프라인 UNC 지연 방지**: WSL2 미기동 PC에서는 `targets.json`의 해당 항목을 `"enabled": false`로 두면 전체 스캔 지연 0ms로 유지되고, 드롭다운에서 직접 선택 시에만 연결을 시도합니다.

```powershell
# 현재 등록 대상 확인 (Windows 4317 / VM 4318)
(Invoke-RestMethod -Uri "http://127.0.0.1:4317/api/targets").targets | Format-Table id,kind,enabled,root -AutoSize
(Invoke-RestMethod -Uri "http://127.0.0.1:4318/api/targets").targets | Format-Table id,kind,enabled,root -AutoSize

# API로 새 대상 추가 (반드시 X-GeonGraph-Client: web-bridge 헤더 필요, 미포함 시 403 차단)
$body = @{
  id = "win-project-a"
  label = "Windows Project A"
  kind = "windows"
  root = "C:\work\project-a"
  scan_children = $false
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:4317/api/targets" -Headers @{"X-GeonGraph-Client"="web-bridge"} -ContentType "application/json" -Body $body
```

---

## 5. PM 거버넌스 확인 (`top_mandatory`) 및 상시 규칙 제어

```powershell
# 초경량 CLI로 현재 PM 세션 헬스 및 KST 확인 시각 조회
node "$HOME\.gemini\config\plugins\geongraph-board\scripts\read-top-mandatory.mjs"

# 특정 대화 ID 지정 + JSON 출력
node "$HOME\.gemini\config\plugins\geongraph-board\scripts\read-top-mandatory.mjs" --conversation-id <conversation_id> --json

# 상시 규칙(rules/AGENTS.md)만 일시 비활성화 / 복구 (MCP 도구·웹 브리지는 유지)
# Rename-Item "$HOME\.gemini\config\plugins\geongraph-board\rules\AGENTS.md" "AGENTS.md.disabled"
# Rename-Item "$HOME\.gemini\config\plugins\geongraph-board\rules\AGENTS.md.disabled" "AGENTS.md"
```

---

## 6. 빌드 · 테스트 · Windows ↔ Linux VM 동기화

```powershell
# 1) Windows UI 번들 빌드 및 전체 6종 자동 테스트
Set-Location "$HOME\.gemini\config\plugins\geongraph-board"
npm run build
npm test

# 개별 테스트 실행
npm run smoke
npm run test:village
npm run test:targets
npm run test:req041-046
npm run test:git-status
npm run test:command-center
```

```powershell
# 2) Windows 변경분을 Linux VM으로 동기화 후 재시작 및 검증
$src = "$HOME\.gemini\config\plugins\geongraph-board"
$dst = "<DEV_USER>@<DEV_SERVER_IP>:/home/<DEV_USER>/.gemini/config/plugins/geongraph-board"
scp -o BatchMode=yes "$src\package.json" "$dst/"
scp -o BatchMode=yes "$src\server\*.mjs" "$dst/server/"
scp -o BatchMode=yes "$src\ui\src\*" "$dst/ui/src/"
scp -o BatchMode=yes "$src\dist\app.html" "$dst/dist/"
scp -o BatchMode=yes "$src\wiki\*.md" "$dst/wiki/"
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> 'export PATH="$HOME/.local/opt/node/bin:$PATH" && cd ~/.gemini/config/plugins/geongraph-board && npm test && systemctl --user restart geongraph-board.service && systemctl --user is-active geongraph-board.service'
```

---

## 7. PMO 연동 점검 (`HRN-REQ-046` 하트비트 · `HRN-REQ-041` 명령 계약)

### 7.1 PMO 생존 상태 확인 (`HRN-REQ-046`)

```powershell
# VM PMO 하트비트 및 PID 파일 확인
ssh -o BatchMode=yes <DEV_USER>@<DEV_SERVER_IP> "ls -la ~/.config/ai-harness/ && cat ~/.config/ai-harness/pmo-heartbeat.json 2>/dev/null || echo 'NO_HEARTBEAT'"

# 상황판 API가 판정한 PMO 생존 상태 확인 (running / stale / stopped / unobservable)
(Invoke-RestMethod -Uri "http://127.0.0.1:4318/api/snapshot").village.pmo_heartbeats | ConvertTo-Json -Depth 4
```

### 7.2 PM 명령 `dry_run` 및 종료코드 매핑 (`HRN-REQ-041`)

| `pmo.py submit` 종료코드 | `command_outcome` | Web Bridge HTTP | 의미 |
| :---: | --- | :---: | --- |
| `0` | `accepted` / `published_only` / `dry_run_preview` | `200` | 정상 수리 · 게시 완료 · 무변경 미리보기 |
| `1` | `rejected` / `duplicate_ignored` / `runtime_error` | `422` | 소비 거부 · 중복 무시 · 실행 오류 |
| `2` | `validation_error` | `400` | 인자·스키마 오류 · 미초기화 태스크 |
| `3` | `conflict_refused` | `409` | 동일 `command_id` 또는 파일 충돌 거부 |

```powershell
# Dry-Run 미리보기 테스트 (디스크 무변경)
$cmd = @{
  action = "approve_rerun"
  target_assignment_id = "ASG-01"
  target_step_id = "STEP-01"
  dry_run = $true
} | ConvertTo-Json
Invoke-RestMethod -Method Post -Uri "http://127.0.0.1:4318/api/command" -Headers @{"X-GeonGraph-Client"="web-bridge"} -ContentType "application/json" -Body $cmd
```

---

## 8. 장애 복구 및 체크리스트

| 증상 | 점검 및 복구 명령 |
| --- | --- |
| `http://127.0.0.1:4318/` 접속 불가 | ① Windows SSH 터널 생존 확인(`Get-NetTCPConnection -LocalPort 4318`) → 미연결 시 2절 터널 명령 재실행<br>② VM 서비스 확인(`systemctl --user is-active geongraph-board.service`) → `restart` |
| VM `targets=0`으로 표시됨 | VM `targets.json` 문법 검증: `ssh <DEV_USER>@<DEV_SERVER_IP> "node -e 'JSON.parse(require(\"fs\").readFileSync(process.env.HOME + \"/.gemini/config/plugins/geongraph-board/targets.json\",\"utf8\")); console.log(\"OK\")'"` |
| UI 변경 사항이 브라우저에 안 보임 | `npm run build` 후 브라우저 강제 새로고침(`Ctrl+F5`) (서버 재시작 없이 `dist/app.html` 즉시 반영) |
| 전체 롤백 (플러그인 제거) | ① VM: `systemctl --user disable --now geongraph-board.service` + `rm ~/.config/systemd/user/geongraph-board.service`<br>② Windows/VM: `~/.gemini/config/plugins/geongraph-board` 디렉토리 삭제 또는 이름 변경 |
