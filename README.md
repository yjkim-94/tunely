# Tunely

iPhone 홈 화면에 설치해 쓰는 개인용 음악 보관함 PWA입니다. 앱에서 YouTube를 검색해 저장을 누르면 집 Windows PC가 음원을 받아 M4A로 만들고, iPhone이 그 파일을 받아 기기 안(IndexedDB)에 보관합니다. 저장한 음악은 네트워크 없이도 재생됩니다.

<p align="center">
  <img src="docs/screenshots/library.png" width="160" alt="보관함: 곡 목록과 커버 색이 입혀진 미니 플레이어">
  <img src="docs/screenshots/search.png" width="160" alt="음악 찾기: 정렬 칩과 조회수가 표시된 검색 결과">
  <img src="docs/screenshots/queue.png" width="160" alt="PC 저장 대기열: 다운로드 진행률과 PC 연결 상태">
  <img src="docs/screenshots/player.png" width="160" alt="재생 화면: 커버 색 바탕과 리퀴드글래스 컨트롤">
  <img src="docs/screenshots/customize.png" width="160" alt="설정의 꾸미기: 화면 자동·밝게·어둡게 선택">
</p>
<p align="center"><sub>보관함 · 음악 찾기 · PC 저장 대기열 · 재생 화면 · 꾸미기 (예시 데이터)</sub></p>

> 앱 아이콘이 바뀌었습니다. 홈 화면에서 Tunely를 지우고 다시 추가하면 새 아이콘이 보입니다.

## 주요 기능

- **검색과 저장**: YouTube 검색어나 영상 URL로 찾고(최근 검색 10개를 칩으로 다시 불러올 수 있어요), 관련도·최신순·조회수순으로 정렬합니다. 결과마다 조회수와 업로드 시점(대략)을 표시하고, '더 보기'로 최대 60개까지 불러오며, 여러 곡을 골라 한 번에 저장합니다. 보관함에는 이 흐름으로 받은 곡만 들어갑니다(파일 직접 가져오기 없음).
- **PC 처리**: 저장 요청은 대기열에 쌓이고 PC 에이전트가 순서대로 처리합니다. PC가 꺼져 있으면 기다렸다가 켜지면 처리합니다.
- **AAC 우선**: YouTube의 AAC 음원(itag 140)이 있으면 재인코딩 없이 그대로 담아 빠르게 끝나고(음량 측정에 곡당 몇 초가 더 듭니다), 보관함에 `AAC 원본` 배지가 붙습니다. 없으면 Opus 등을 AAC로 변환합니다.
- **음량 맞춤**: PC 에이전트가 곡마다 음량을 측정해 -14 LUFS에 가깝게(최대 ±12dB, 클리핑 방지) 맞춰 곡 사이 볼륨 차이를 줄입니다. 30분 넘는 긴 음원은 건너뛰고, AAC 원본은 보정이 3dB 미만이면 그대로 복사해 `AAC 원본`을 유지합니다. 이미 받은 곡은 바뀌지 않으며, `agent\.env`에 `NORMALIZE_LOUDNESS=0`을 넣으면 끕니다.
- **긴 음원**: 10시간짜리 플레이리스트처럼 큰 파일은 40MB 조각으로 나눠 보내고, iPhone이 조각별로 저장했다가 재생할 때 합칩니다.
- **오프라인 재생**: 셔플, 한 곡/전체 반복, 0.5–2배속, 큰 재생 화면의 10초 앞·뒤 이동, 잠금 화면의 이전곡·다음곡 버튼(Media Session)을 지원하고, 다시 열면 재생 위치와 대기열을 복원합니다. 이전 버튼은 3초 넘게 들었으면 곡 처음으로 돌아갑니다.
- **대기열**: 셔플하면 대기열이 실제 재생 순서로 섞여(끄면 원래 순서로 복원), 큰 재생 화면의 ‘다음 재생’에서 곡을 빼거나 끌어서 순서를 바꿀 수 있습니다. 곡의 ⋯ 메뉴와 선택 모드에서 ‘다음에 재생’·‘대기열 끝에 추가’를 쓸 수 있습니다.
- **수면 타이머**: 15·30·45분, 1시간, 이 곡 끝나면 멈춥니다(소리 크기를 바꿀 수 있는 브라우저에서는 마지막 10초에 서서히 줄입니다).
- **재생목록**: 보관함에 저장된 곡 중에서 골라 담고, 손잡이를 끌어 순서를 바꿉니다. 카드의 재생 버튼·셔플 재생, ⋯ 메뉴의 이름 변경·삭제를 지원합니다.
- **보관함 정렬**: 최근 추가·오래된·제목·아티스트(아티스트별 묶음)·많이 들은·최근 들은 순. 재생 횟수는 곡 파일과 따로 저장하며 선택한 정렬은 기억합니다.
- **삭제 되돌리기**: 곡·재생목록을 지우면 8초 동안 ‘되돌리기’를 누를 수 있습니다(곡은 이 시간이 지나야 실제로 지웁니다).
- **구간 설정**: 무대 음원처럼 앞뒤에 멘트·박수가 있는 곡은 시작·끝을 정해 그 구간만 듣습니다. 파일은 자르지 않고 구간만 기억하며(보관함 백업에도 저장), PC가 파형을 함께 보내 주고 예전 곡은 10분 이하만 폰에서 파형을 그립니다. 시작 0.5초·끝 1초 페이드는 iPhone을 제외한 브라우저에서 적용됩니다.
- **꾸미기**: 무채색 화면([DESIGN.md](DESIGN.md)). 설정에서 화면(자동·밝게·어둡게)을 고르며 기기마다 저장됩니다. 색은 재생 중인 곡의 커버에서 가져와 미니 플레이어와 재생 화면에 입혀지고, 떠 있는 컨트롤에만 리퀴드글래스가 쓰입니다.
- **서버에 음원을 남기지 않음**: iPhone이 받는 즉시 서버의 음원 파일과 작업 기록을 지웁니다. 받지 않은 요청은 매일 도는 정리 Cron이 상태별로 지웁니다(완료 후 안 받은 곡·실패 기록은 7일, 대기 중 요청은 30일, 진단 로그는 7일).
- **푸시 알림**: PC가 곡을 준비하거나 저장에 실패하면 iPhone에 알림을 보냅니다(홈 화면에 추가한 앱, iOS 16.4 이상). 알림을 누르면 앱이 열리고 곡을 받습니다. 설정에서 켜고 끄며 테스트 알림을 보낼 수 있습니다.
- **보관함 백업·복구**: 곡 제목·아티스트·길이와 재생목록(이름·순서)만 텍스트로 서버에 백업합니다. 앱에서 고치거나 지운 내용은 자동으로 반영되고, 오프라인 변경은 다음 연결 때 보냅니다. 앱 데이터가 지워지면 설정의 ‘보관함 복구’에서 없는 곡을 골라 PC에 다시 받게 하고, 재생목록과 고친 제목도 되살립니다.

## 구조

```
iPhone PWA ──검색──▶ Vercel API (FastAPI + yt-dlp 검색)
     │ 저장 요청
     ▼
Vercel API ──▶ Supabase DB (jobs 대기열)
                    ▲  작업 가져가기 · 진행률 보고 (AGENT_TOKEN)
Windows PC 에이전트 ─┤  yt-dlp 다운로드 → FFmpeg M4A → 썸네일 jpg
                    └▶ Supabase Storage (40MB 조각, 서명 URL로 직접 업로드)
PWA ◀── 서명 URL로 조각 수신 → IndexedDB 저장 → 서버 파일·기록 삭제
```

Vercel에서 YouTube 다운로드를 시도하면 봇으로 판단되어 차단되기 때문에, 다운로드와 변환은 집 PC에서 합니다. Vercel은 검색, 로그인, 중계만 맡습니다.

| 구성 | 위치 | 역할 |
|---|---|---|
| PWA | `app/` (Next.js 정적 내보내기) | 검색·저장 요청, 수신, 보관함, 재생 |
| API | `api/index.py` (Vercel Python Function) | 로그인, 검색, 대기열, 에이전트 엔드포인트, 정리 Cron |
| 검색 워커 | `backend/worker.py` | yt-dlp 검색을 별도 프로세스로 실행 |
| PC 에이전트 | `agent/` | 대기열 처리, 다운로드·변환·업로드, 터미널 진행률 |
| 대기열·임시 파일 | Supabase | `jobs`·`agents` 테이블, `claim_job()` 함수, 비공개 `transfers` 버킷 |
| 보관함 백업 | Supabase · `app/sync.ts` | `devices`·`library_tracks`·`library_playlists` 테이블(기기별 `device_id`), IndexedDB 변경을 감지해 `/api/library/sync`로 전송 |

작업 상태는 `queued → processing → ready → (수신 후 삭제)`이며, 실패하면 `failed`가 되고 앱에서 재시도할 수 있습니다. 처리 중 15분 넘게 소식이 없는 작업은 자동으로 `queued`로 돌아갑니다.

## iPhone에서 사용하기

1. iPhone Safari에서 배포 주소(`https://tunely-play.vercel.app`)를 엽니다.
2. 공유 → **홈 화면에 추가**로 설치하고, 앱 전용 비밀번호로 로그인합니다. 로그인은 쓸 때마다 자동으로 연장되며, 마지막 사용 후 30일 동안 쓰지 않으면 다시 로그인합니다.
3. ‘찾기’에서 곡을 고르고 **Tunely에 담기**를 누릅니다.
4. PC가 처리를 마치면, 앱이 열려 있는 동안 자동으로 받아 보관함에 넣습니다. iOS PWA는 백그라운드에서 받을 수 없으므로, 앱을 열어야 수신이 시작됩니다.

앱을 열 때마다 새 버전이 있는지 확인합니다. 새 버전이 준비되면 재생 중이 아닐 때 ‘새 버전이 있어요 · 다시 열기’ 알림이 뜨고, 누르면 바로 적용됩니다(설정 하단에서도 적용할 수 있습니다). 설정의 버전 표시(`v0.1.0 · 커밋`)로 어떤 빌드인지 확인합니다. 서버가 3초 안에 응답하지 않으면 저장된 화면을 먼저 보여 줍니다.

**저장 안전 규칙**: 이미 기기에 저장된 곡은 자동으로 지우거나 덮어쓰지 않습니다. 긴 곡의 받다 만 조각은 그 곡이 보관함에 없을 때만 정리하고, 수신 실패 시 1분 → 5분 → 15분 간격으로 다시 시도합니다(저장 공간이 부족하면 ‘재시도’를 눌러야 다시 받습니다).

## Windows PC 에이전트 설정

필요한 것은 Git과 인터넷 연결뿐입니다. Python·Deno·FFmpeg를 시스템에 설치하지 않고, 모두 저장소 폴더 안에만 받습니다.

1. 한글·공백이 없는 경로에 저장소를 받습니다. 예: `D:\tunely`
   ```bash
   git clone https://github.com/yjkim-94/tunely.git
   ```
2. `agent\.env.example`을 `agent\.env`로 복사하고 값을 채웁니다. `AGENT_TOKEN`은 Vercel 환경변수와 같은 값이며, 비밀번호처럼 다룹니다.
   ```
   TUNELY_URL=https://tunely-play.vercel.app
   AGENT_TOKEN=...
   ```
3. 저장소 루트의 `run-agent.bat`을 실행합니다. 첫 실행은 설치 때문에 몇 분 걸립니다.

`run-agent.bat`은 `agent\start-agent.ps1`을 실행하고, 이 스크립트가 매번 아래 순서로 진행합니다.

1. **자동 업데이트**: `git pull`로 최신 코드를 받습니다. 폴더 안 코드를 직접 고친 내용이 있거나 git이 없으면 건너뜁니다.
2. **uv**: PyPI의 공식 배포 파일을 받아 SHA-256을 확인한 뒤 `tools\uv\uv.exe`에 둡니다.
3. **Python 3.12**: uv가 `tools\python`에 설치합니다. PATH와 Windows 레지스트리는 건드리지 않습니다.
4. **패키지**: `tools\venv`에 yt-dlp, FFmpeg(`imageio-ffmpeg`), Deno(PyPI `deno`)를 설치합니다. `agent\requirements.txt`가 바뀔 때만 다시 설치하고, yt-dlp는 매번 최신으로 올립니다.
5. **실행**: 곡마다 `tmp\` 안에 작업 폴더를 만들고 끝나면 지웁니다. 시작할 때와 종료할 때 `tmp\`를 비우므로, 강제 종료로 남은 파일도 다음 실행 때 정리됩니다. yt-dlp·Deno·uv 캐시는 `tools\cache\`에 둡니다.

예전 방식으로 만든 저장소 루트의 `.venv`는 첫 실행 때 지웁니다. 에이전트를 지우려면 저장소 폴더를 통째로 삭제하면 됩니다.

창이 떠 있는 동안 대기열을 처리하고, 터미널에 단계별 진행률을 한 줄로 갱신합니다.

```
[15:43:27] 처리 시작: ...
  다운로드 [##########----------]  50%  8.0/15.9 MB · 2.0 MB/s
  M4A 정리 [####################] 100%  2초
  업로드   [####################] 100%  조각 1/1 · 전체 8.8 MB
[15:43:35]   완료 · 8.8 MB · 1개 조각 업로드
```

**로그인할 때 자동 실행**: `Win + R` → `shell:startup`으로 연 폴더에 저장소 루트의 `run-agent.bat` 바로가기를 넣습니다. 바로가기 속성의 ‘실행’을 ‘최소화’로 바꾸면 작업 표시줄에만 떠 있습니다.

**업데이트**: 시작할 때 코드와 yt-dlp를 최신으로 받습니다. 켜 둔 동안에도 대기 중일 때 6시간마다 확인해, yt-dlp 새 버전이 있으면 설치 후 에이전트를 다시 시작하고 새 코드가 있으면 받아서 다시 시작합니다. 다운로드가 실패하면 yt-dlp 새 버전을 바로 확인하고(1시간에 한 번), 새 버전이 있으면 그 곡을 대기열로 되돌려 다시 시도합니다.

**네트워크 오류 대응**: 처리 중에는 20초마다 상태를 서버에 알려 PC가 온라인으로 보이게 합니다. 진행률 전송이 실패해도 처리는 계속하고, 업로드 주소 요청·완료 보고는 2·5·15초 간격으로 최대 3회 다시 시도합니다. 대기 중에는 새 요청을 5초에서 시작해 최대 15초 간격으로 확인합니다.

| 증상 | 조치 |
|---|---|
| `Deno 없음` | ARM 기반 Windows는 PyPI Deno가 없어 생략됩니다. `agent\.env`에 `DENO_PATH`로 직접 지정 |
| `자동 업데이트 건너뜀` | 폴더 안 코드를 고쳤다면 `git status`로 확인 후 되돌리기 |
| `서버 연결 실패` 반복 | `agent\.env`의 `TUNELY_URL`과 인터넷 연결 확인 |
| HTTP 401 | `AGENT_TOKEN` 값이나 앞뒤 공백 확인 |
| `업로드 실패 (HTTP 413)` | 구버전 에이전트입니다. 창을 닫고 다시 실행(자동 업데이트) |
| `Sign in to confirm you're not a bot` | YouTube가 봇 확인을 요구한 경우입니다. 에이전트는 그 곡을 대기열로 되돌리고 30분간 새 작업을 쉬며, 같은 곡에서 3번 연속이면 실패 처리합니다. 브라우저에서 내보낸 `cookies.txt` 경로를 `agent\.env`의 `COOKIES_FILE`에 지정하세요(로그인 정보와 같으니 공유 금지, `tools\` 폴더는 Git에서 제외됩니다) |
| `서버 임시 공간이 가득 찼어요` | 받지 않은 곡이 서버에 900MB 가까이 쌓인 상태입니다. 서버는 그동안 새 작업을 내주지 않고(800MB 이상이면 대기), 업로드가 거절되면 에이전트가 그 곡을 되돌리고 5→10→20→30분 간격으로 다시 시도하며, iPhone에서 앱을 열어 곡을 받으면 풀립니다 |

## 배포 (Vercel + Supabase)

이 프로젝트는 **Next.js 정적 내보내기 + Python Function 하나**입니다. `vercel.json`에 빌드 명령(`npm run build`), 출력 폴더(`out`), 함수 설정, 매일 도는 정리 Cron(`/api/cron/cleanup`)이 들어 있습니다. 이 Cron은 오래된 작업 외에, 작업 기록이 없는 `transfers` 버킷의 고아 폴더(UUID 이름만)도 지웁니다. 서버는 받지 않은 임시 파일을 합쳐 900MB까지만 받고(초과하면 업로드 요청에 HTTP 507), 보안 헤더(`X-Frame-Options`, `Permissions-Policy`, `Strict-Transport-Security` 등)는 `vercel.json`에서 설정합니다. main 브랜치에 병합하면 Production에 배포됩니다.

**Supabase**: 프로젝트를 만들고 `jobs`·`agents` 테이블, `claim_job()` 함수, 비공개 `transfers` 버킷을 둡니다. 모든 테이블에 RLS를 켜고, 서버 키로만 접근합니다. 무료 플랜은 파일당 50MB, Storage 전체 1GB 제한이 있어 조각 크기를 40MB로 정했습니다.

**기기별 보관함**: `supabase/2026-12-14-per-device.sql`을 **새 버전을 배포하기 전에** Supabase SQL 편집기에서 실행합니다(다시 실행해도 안전). 이전에 실행했어도 새 버전을 배포하기 전에 한 번 더 실행해 `adopt_device()` 함수를 만들어 두세요. `devices` 표를 만들고, 보관함 백업·대기열·푸시 구독에 `device_id` 열을 더합니다. 기존 백업은 `legacy`로 남습니다.

**기기 복구 코드 되찾기·바꾸기**: 새 버전을 배포하기 전에 같은 SQL 파일(6절)을 다시 실행하면 `devices.code` 열이 생기고 기존 기기에 코드가 채워집니다. 사용자가 코드를 잃어버리면 Supabase 대시보드 Table Editor에서 `devices` 표를 열어 이름이나 `last_seen`으로 기기를 찾고 `code` 값을 읽어 알려 주세요. 새 코드가 필요하면 `code` 칸을 직접 고치면 됩니다. SQL 편집기에서는 다음처럼 합니다.

```sql
select name, code, last_seen from devices order by last_seen desc;
update devices set code = gen_device_code() where name = '…';
```

SQL 파일 끝의 `notify pgrst, 'reload schema';`가 PostgREST 스키마 캐시를 다시 읽게 합니다. 실행한 뒤에도 서버가 `code` 열을 못 찾는다면(400/502) 이 한 줄만 다시 실행하세요.

**복구 코드의 한계(코드로는 더 줄일 수 없는 부분)**
- 코드 추측 제한은 함수 인스턴스별 메모리에 있습니다. 세션 토큰당 분당 10회와 접속 IP당 분당 20회를 함께 걸지만, 인스턴스끼리는 횟수를 나누지 않습니다. 코드는 31자 중 8자(약 8.5×10¹¹ 가지)라 추측이 사실상 어렵지만, 전체 인스턴스를 합친 제한은 Vercel Firewall의 Rate Limit 규칙을 `/api/devices/lookup`, `/api/devices/adopt`, `/api/library`(`code=` 쿼리)에 걸어 두세요.
- 기기 번호(`X-Device-Id`)는 그 기기 백업의 열쇠입니다. 번호를 아는 사람은 그 기기의 백업을 읽고 쓸 수 있으니 복구 코드만큼 비밀로 다루고, 로그·채팅·주소창에 붙여 넣지 마세요. 서버는 번호를 목록으로 알려 주지 않고 복구 코드를 아는 사람에게만 이어받기 응답으로 돌려줍니다.

코드는 헷갈리는 0·O·1·I·L을 뺀 8자입니다. 백업 행은 이 작업으로 바뀌거나 지워지지 않습니다. 정리 Cron은 백업·받을 곡이 없고 30일 넘게 쓰이지 않은 `devices` 행만 지웁니다.

**Vercel 환경변수**

| 이름 | 내용 |
|---|---|
| `APP_PASSWORD_HASH` | 앱 비밀번호의 Argon2 해시 (`scripts/configure.py`로 생성, `$` 포함 그대로) |
| `SESSION_SECRET` | 세션 서명 키 (32자 이상) |
| `APP_ORIGIN` | 서비스 주소, 예: `https://tunely-play.vercel.app` |
| `COOKIE_SECURE` | `true` |
| `SUPABASE_URL` | Supabase 프로젝트 URL |
| `SUPABASE_SECRET_KEY` | Supabase 대시보드 → Project Settings → API Keys의 secret key |
| `AGENT_TOKEN` | PC 에이전트 인증 토큰 (PC의 `agent\.env`와 같은 값) |
| `CRON_SECRET` | 정리 Cron 인증 값 |
| `VAPID_PRIVATE_KEY` | 웹 푸시 서명 키(P-256 개인키, base64url). 공개키는 서버가 계산해 앱에 전달 |

Preview 배포는 Vercel 로그인 보호와 Production 전용 환경변수 때문에 에이전트·로그인 확인용으로 쓸 수 없습니다.

## 디자인

화면 디자인 규칙(색·글꼴·간격·모서리·아이콘·컴포넌트 상태·접근성)은 [DESIGN.md](DESIGN.md)에 있습니다. UI를 고치기 전에 먼저 읽습니다.

## 개발

Node.js 20.9 이상과 Python 3.12 이상이 필요합니다.

```bash
npm ci
python3 -m venv .venv
.venv/bin/python -m pip install -r requirements.txt
.venv/bin/python scripts/configure.py
npm run dev
```

`http://localhost:3000`에서 설정한 비밀번호로 로그인합니다. `npm run dev`가 Next.js와 Python API(8000번 포트)를 함께 실행합니다. Windows에서는 `.venv\Scripts\python.exe`를 씁니다.

루트 `requirements.txt`는 Vercel 함수용(검색만)이고, PC 에이전트는 FFmpeg 등을 포함한 `agent/requirements.txt`를 씁니다.

**검사**

```bash
npm run typecheck
```
```bash
npm test
```
```bash
npm run build
```
```bash
.venv/bin/python -m unittest discover -s tests -v
```

백엔드 테스트는 로그인·세션 만료·출처 검사·URL 검증·호출 제한, 대기열 등록·중복 방지·수신 후 삭제, 에이전트 인증·조각 업로드 URL·취소 충돌, 검색 정렬 전달, 오류 문구의 서명 URL 제거, 정리 Cron 인증, 서버 임시 공간 예산(507), 고아 폴더 정리, 보관함 동기화의 필드 보존·ID 검증, 요청 크기 검사, 로그인 IP 선택, 에이전트의 봇 확인 판단·썸네일 호스트 제한을 확인합니다. Supabase와 YouTube 통신은 테스트에서 대체하므로 실제 다운로드 성공을 보장하지 않습니다.

앱의 순수 로직(대기열·정렬·구간·표기)은 `app/lib/*.test.ts`에서 Node 내장 테스트 러너로 확인합니다. TypeScript를 그대로 실행하므로 **Node 22.18 이상**(또는 23 이상)이 필요하고, GitHub Actions(`.github/workflows/ci.yml`)가 push·PR마다 타입 검사, `npm test`, Python 테스트를 돌립니다.

## 제약과 주의사항

- iOS PWA는 백그라운드 다운로드가 불가능해, 앱이 열려 있을 때만 PC에서 처리된 곡을 받습니다.
- 음악은 iPhone의 웹 저장소에만 있습니다. iOS 저장 공간 정리나 앱·웹사이트 데이터 삭제 시 사라질 수 있고, 백업·기기 간 동기화는 없습니다.
- 업로드 시점은 YouTube의 “1년 전” 같은 문구를 환산한 대략적인 값입니다.
- 로그인 호출 제한은 함수 인스턴스별이며 IP는 `x-vercel-forwarded-for` → `x-real-ip` → `x-forwarded-for` 첫 값 순으로 봅니다. 전역 제한(전체 인스턴스 합산)은 Vercel Firewall의 Rate Limit 규칙으로 설정하세요.
- Content-Security-Policy(CSP)는 설정하지 않았습니다. Next 정적 내보내기가 넣는 인라인 스크립트와 충돌하기 때문이며, nonce/해시 방식으로 바꾸는 작업이 필요합니다.
- 개인용 앱입니다. 저장할 권리가 있는 콘텐츠만 이용하세요.

참고: [yt-dlp](https://github.com/yt-dlp/yt-dlp), [Vercel Python 런타임](https://vercel.com/docs/functions/runtimes/python), [Supabase Storage](https://supabase.com/docs/guides/storage).
