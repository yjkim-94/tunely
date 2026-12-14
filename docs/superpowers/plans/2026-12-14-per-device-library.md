# 기기별 보관함 분리 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 기기 하나 = 보관함 하나. 곡·재생목록 백업, 받는 곡 대기열, 푸시 알림을 기기별로 나누고, 복구 때 기기를 골라 이어받는다.

**Architecture:** 앱이 `localStorage`에 기기 번호를 만들고 모든 API 요청에 `X-Device-Id` 헤더로 싣는다. 서버(`api/index.py`)는 헤더로 행을 고르고, 헤더가 없으면 예전 방식(`legacy`/공용)으로 동작한다. Supabase 표 변경은 SQL 파일 하나로 사용자가 직접 실행한다.

**Tech Stack:** Next 16 정적 내보내기, React 19, Dexie, FastAPI(Vercel Python), Supabase PostgREST, `node --test`, `python -m unittest`.

**Spec:** `docs/superpowers/specs/2026-12-14-per-device-library-design.md`

## Global Constraints

- 기기 번호 형식: `^[A-Za-z0-9_-]{22}$`. 예약 번호 `legacy`는 형식에 맞지 않으므로 헤더로 올 수 없다.
- 헤더가 없으면 예전 방식(백업은 `legacy`, 대기열·알림은 `device_id` NULL)으로 동작. 헤더가 있는데 형식이 틀리면 400.
- `device_id`가 NULL인 예전 요청(jobs)은 어느 기기나 보고 받고 취소·재시도할 수 있다.
- 다른 기기 몫 요청을 받기·취소·재시도하면 404.
- 최근 사용 경고 기준: 7일(`7*86400*1000` ms).
- 기기 이름 최대 40자. 기본값은 iPad면 `"iPad"`, 아니면 `"iPhone"`.
- 첫 전체 업로드는 기기 번호가 생기는 즉시 시작한다. 이름 입력을 기다리지 않는다.
- PC 에이전트(`agent/`)와 `claim_job()`은 바꾸지 않는다.
- 화면은 `DESIGN.md` 토큰·컴포넌트만 쓴다. 새 값이 필요하면 `DESIGN.md`를 먼저 고친다.
- 문구는 기존 앱처럼 "~해요"체.

## Review Focus

1. 업데이트 직후 기존 기기: 이름 시트를 닫지 않아도 곡·재생목록 전체가 그 기기 몫으로 올라가야 한다 → Task 5 테스트 `initial backup key is per device`.
2. 예전 앱(헤더 없음)이 업데이트된 서버에 동기화: `legacy`에 써지고 실패하지 않아야 한다 → Task 2 테스트 `test_sync_without_header_writes_legacy`.
3. 업데이트 전에 요청한 곡(device_id NULL)을 새 앱이 받기: 받은 기기 몫으로 백업 → Task 2 테스트 `test_received_legacy_job_backs_up_to_receiver`.
4. 보관함에 곡이 있는 상태에서 다른 기기를 복구: 기기 번호를 바꾸지 않아야 한다 → Task 5 테스트 `shouldAdopt is false when library not empty`.
5. 같은 곡을 두 기기가 요청: 서로 다른 job이 생겨야 한다 → Task 3 테스트 `test_same_video_two_devices_two_jobs`.

---

### Task 1: DB 변경 SQL과 문서

**Files:**
- Create: `supabase/2026-12-14-per-device.sql`
- Modify: `README.md` (배포 > Supabase 문단, 구조 표의 보관함 백업 행)

- [ ] **Step 1: SQL 작성.** 다시 실행해도 안전해야 한다(`if not exists`, `drop constraint if exists`). 내용:
  - `devices(id text primary key, name text not null default '', created_at timestamptz not null default now(), last_seen timestamptz not null default now())`, RLS on.
  - `library_tracks`, `library_playlists`에 `device_id text not null default 'legacy'` 추가. 기존 기본 키를 지우고 각각 `(device_id, video_id)`, `(device_id, id)`로 다시 건다. 기존 키 이름은 SQL 안에서 `pg_constraint`로 찾아 지운다(이름을 가정하지 않는다).
  - `jobs`, `push_subscriptions`에 `device_id text` (NULL 허용) 추가, `jobs(device_id)` 인덱스.
- [ ] **Step 2: README 갱신.** Supabase 문단에 "기기별 보관함: `supabase/2026-12-14-per-device.sql`을 SQL 편집기에서 한 번 실행" 한 줄, 구조 표에 `devices` 표 언급.
- [ ] **Step 3: Commit** `git add supabase README.md && git commit -m "Add per-device library SQL"`

### Task 2: 서버 — 기기 헤더와 백업

**Files:**
- Modify: `api/index.py`
- Test: `tests/test_api_devices.py` (새 파일, `tests/test_api.py`의 `FakeSupabase`·환경 설정을 import)

**Interfaces:**
- Produces: `DEVICE_ID = r'^[A-Za-z0-9_-]{22}$'`; `def device(request: Request) -> str | None` (FastAPI 의존성: 헤더 없음 → `None`, 형식 틀림 → 400, 맞으면 `devices`에 `{'id':..,'last_seen':'now'}` merge-duplicates upsert를 기기별 10분에 한 번만 하고 번호를 돌려준다); `def backup_key(dev: str | None) -> str` (`dev or 'legacy'`).
- `GET /api/library` 에 선택 쿼리 `device` (형식 검사, `legacy` 허용, 없으면 헤더의 기기, 그것도 없으면 `legacy`).

- [ ] **Step 1: 실패하는 테스트 작성** (`tests/test_api_devices.py`):
  - `test_malformed_device_header_400`: `X-Device-Id: bad` 로 `GET /api/library` → 400.
  - `test_sync_without_header_writes_legacy`: 헤더 없이 sync에 곡 1개 → `library_tracks` POST 행의 `device_id == 'legacy'`.
  - `test_sync_with_header_scopes_rows_and_deletes`: 헤더 `D='a'*22` → POST 행 `device_id == D`; `delete_tracks` DELETE params에 `device_id: 'eq.'+D` 포함. 재생목록도 같다.
  - `test_library_get_filters_by_device`: `GET /api/library?device=legacy` → 두 GET 모두 params `device_id == 'eq.legacy'`; `?device=` 없이 헤더 D → `eq.D`.
  - `test_received_writes_to_receiver`: 헤더 D로 `POST /api/jobs/{JOB}/received` → `library_tracks` POST json의 `device_id == D`.
  - `test_received_legacy_job_backs_up_to_receiver`: job 행의 `device_id`가 None이어도 위와 같이 D.
  - `test_device_touch_throttled`: 같은 헤더로 요청 3번 → `devices` POST 1번.
- [ ] **Step 2: 실행해 실패 확인** `python -m unittest tests.test_api_devices -v` → FAIL.
- [ ] **Step 3: 구현.** `device` 의존성과 `backup_key`를 추가하고 `library`, `library_sync`, `received`에 적용. `received`는 job 조회 select에 `device_id`를 넣는다(Task 3에서 권한 검사에 씀).
- [ ] **Step 4: 통과 확인** `python -m unittest discover -s tests` → 모두 PASS (기존 테스트 포함).
- [ ] **Step 5: Commit** `git commit -m "Scope library backup by device"`

### Task 3: 서버 — 대기열과 알림

**Files:**
- Modify: `api/index.py`
- Test: `tests/test_api_devices.py`

**Interfaces:**
- Consumes: `device` 의존성 (Task 2).
- Produces: `async def notify(message, device: str | None = None)` — `device`가 있으면 `push_subscriptions` GET에 `device_id=eq.<device>`, 없으면 전체.
- `JOB_FIELDS`에 `device_id` 추가.

- [ ] **Step 1: 실패하는 테스트 작성:**
  - `test_create_job_sets_device_and_dedupes_per_device`: 헤더 D로 요청 → POST json `device_id == D`, 중복 조회 GET params에 `device_id: 'eq.'+D`.
  - `test_same_video_two_devices_two_jobs`: 기존 job이 다른 기기 몫이면(Fake GET이 빈 목록) 새 job POST가 일어난다. (중복 조회가 기기로 걸러지는지를 위 테스트와 함께 고정.)
  - `test_list_jobs_filters_own_and_legacy`: 헤더 D로 `GET /api/jobs` → jobs GET params에 `or: '(device_id.eq.D,device_id.is.null)'`. 헤더 없음 → `device_id: 'is.null'`.
  - `test_other_device_job_404`: Fake가 job `device_id='b'*22`를 돌려줄 때 헤더 D로 received·retry·cancel → 404. `device_id` None이면 200.
  - `test_notify_targets_job_device`: `agent_complete`에서 job `device_id=D` → `push_subscriptions` GET params `device_id == 'eq.'+D`. NULL이면 필터 없음.
  - `test_subscribe_stores_device`: 헤더 D로 `push/subscribe` → POST json `device_id == D`; 헤더 없음 → `device_id` None.
  - `test_push_test_targets_this_device`: 헤더 D로 `push/test` → GET params에 `device_id`.
- [ ] **Step 2: 실패 확인** `python -m unittest tests.test_api_devices -v`.
- [ ] **Step 3: 구현.** 받기·취소·재시도는 먼저 `jobs`를 `select=device_id`로 조회해 다른 기기 몫이면 404(`'다른 기기의 요청이에요.'`). 헤더 없는 예전 앱은 `device_id` NULL 요청만 다룰 수 있다.
- [ ] **Step 4: 전체 통과 확인** `python -m unittest discover -s tests`.
- [ ] **Step 5: Commit** `git commit -m "Route jobs and push notifications to the requesting device"`

### Task 4: 서버 — 기기 API

**Files:**
- Modify: `api/index.py`
- Test: `tests/test_api_devices.py`

**Interfaces:**
- `GET /api/devices` → `{'devices': [{'id','name','tracks','playlists','last_seen','current'}]}`. `devices` 행 + `legacy`(곡이나 재생목록이 하나라도 있을 때만, `name: ''`, `last_seen: None`). 곡·재생목록 수는 `library_tracks`/`library_playlists`를 `select=device_id`로 받아 파이썬에서 센다.
- `PUT /api/devices/me` 본문 `{'name': str(1..40, 앞뒤 공백 제거)}` → 헤더 필수(없으면 400). `devices` upsert.
- `DELETE /api/devices/{id}` → `id`가 헤더와 같으면 409. `legacy` 허용. 그 기기의 `library_tracks`, `library_playlists`, `devices` 행 삭제.
- `POST /api/devices/adopt` 본문 `{'target': DEVICE_ID}` → 헤더 필수. `target == 헤더`면 400, `devices`에 없으면 404. 순서: `jobs`·`push_subscriptions`의 `device_id` 헤더값→target PATCH, 헤더 기기의 백업 행과 `devices` 행 삭제, target `last_seen` 갱신. 응답 `{'id': target, 'name': ...}`.

- [ ] **Step 1: 실패하는 테스트:** `test_devices_list_counts_and_legacy`, `test_devices_list_omits_empty_legacy`, `test_rename_requires_header_and_trims`, `test_delete_self_409`, `test_delete_device_removes_rows`, `test_adopt_moves_jobs_and_push_then_deletes_old`, `test_adopt_unknown_404`, `test_adopt_self_400`. 각 테스트는 `fake.calls`의 메서드·경로·params로 확인한다.
- [ ] **Step 2: 실패 확인.**
- [ ] **Step 3: 구현.** 모든 기기 API에 `rate('devices:'+token, 30)`.
- [ ] **Step 4: 전체 통과 확인.**
- [ ] **Step 5: Commit** `git commit -m "Add device list, rename, delete and adopt API"`

### Task 5: 앱 — 기기 번호와 동기화

**Files:**
- Create: `app/lib/device.ts`, `app/lib/device.test.ts`, `app/device.ts`
- Modify: `app/sync.ts`, `app/page.tsx` (`api()` 헤더만)

**Interfaces:**
- `app/lib/device.ts` (순수):
  - `isDeviceId(s: unknown): s is string`
  - `newDeviceId(rand: (n: number) => Uint8Array): string` — 16바이트 → base64url 22자.
  - `defaultDeviceName(ua: string, maxTouchPoints: number): "iPad" | "iPhone"` — UA에 `iPad`가 있거나 `Macintosh`이면서 `maxTouchPoints > 1`이면 iPad.
  - `recentlyActive(lastSeen: string | null, now: number): boolean` — 7일 이내.
  - `shouldAdopt(target: string, current: string, localTracks: number): boolean` — `target !== 'legacy' && target !== current && localTracks === 0`.
- `app/device.ts` (브라우저): `deviceId(): string` (없으면 `newDeviceId(crypto.getRandomValues 기반)`로 만들어 `localStorage['tunely-device-id']`에 저장), `setDeviceId(id: string): void`, `deviceName(): string | null`, `setDeviceName(name: string): void` (`localStorage['tunely-device-name']`).
- `app/sync.ts`: `INIT`을 `"tunely-sync-init-v2:" + deviceId()`로. 새 export `resetForAdopt(): void` — 보낼 목록과 `seq`를 비우고, 새 기기 번호의 INIT을 완료로 표시하고, `LAST`를 지운다(호출 전에 `setDeviceId`가 끝나 있어야 한다).
- `api()`: 모든 요청 헤더에 `"X-Device-Id": deviceId()`. 앱이 실행될 때마다 하는 기존 푸시 재등록(`push/subscribe`)도 이 헤더를 싣게 되어, 기존 구독에 기기 번호가 붙는다.

- [ ] **Step 1: 실패하는 테스트** (`app/lib/device.test.ts`): 형식(22자 통과, `legacy`·21자·`+` 거부), `newDeviceId`가 고정 바이트에서 고정 문자열을 내고 `isDeviceId`를 통과, iPad/iPhone 판정 3경우(iPad UA, iPadOS 데스크톱 UA + 5 터치포인트, iPhone UA), `recentlyActive`(6일 전 true, 8일 전 false, null false), `shouldAdopt`(빈 보관함+다른 기기 true, `legacy` false, 같은 기기 false, `shouldAdopt is false when library not empty`).
- [ ] **Step 2: 실패 확인** `npm test`.
- [ ] **Step 3: 구현.** `app/sync.ts`에 `initial backup key is per device` 성질을 지킨다: 기기 번호가 바뀌면 INIT 키도 바뀐다. 기존 `tunely-sync-init-v1` 값은 읽지 않는다(업데이트 후 한 번 전체 업로드가 일어나야 함).
- [ ] **Step 4: 확인** `npm test && npm run typecheck`.
- [ ] **Step 5: Commit** `git commit -m "Give each install a device id and send it with every request"`

### Task 6: 앱 — 이름, 기기 관리, 복구 화면

**Files:**
- Modify: `app/page.tsx`, `scripts/shots.mjs` (새 API `devices`·`devices/me`·`devices/adopt` 모의 응답), `app/styles/screens.css` (필요할 때만), `DESIGN.md` (새 패턴이 생길 때만)

**Interfaces:**
- Consumes: Task 4 API, Task 5 `deviceName/setDeviceName/setDeviceId/resetForAdopt/recentlyActive/shouldAdopt/defaultDeviceName`.

- [ ] **Step 1: 이름 시트.** 로그인 후 `deviceName()`이 null이면 기존 시트(다이얼로그) 형식으로 "이 기기 이름" 입력을 띄운다. 기본값 `defaultDeviceName(...)`, 저장 시 `PUT devices/me` 후 `setDeviceName`. 닫기(나중에)를 누르면 다음 실행 때 다시 묻는다. 동기화·첫 업로드는 시트와 무관하게 이미 돌고 있어야 한다.
- [ ] **Step 2: 설정 > 저장과 백업에 "기기" 카드.** 이 기기 이름과 "이름 바꾸기", 기기 목록(이름 또는 "기기 구분 전 백업"/"이름 없는 기기", 곡 N · 재생목록 N, 마지막 사용 날짜). 이 기기 줄은 "이 기기" 표시만, 다른 줄은 "백업 지우기"(확인 다이얼로그: "‘{이름}’의 백업을 지울까요? 그 기기 안의 음악은 지워지지 않아요.").
- [ ] **Step 3: 복구 흐름.** "보관함 복구" → `GET devices` 기기 고르기 시트 → 고르면:
  - `recentlyActive(last_seen)`이고 이 기기가 아니면 경고 문구 "이 기기가 아직 사용 중일 수 있어요. 이어받으면 두 앱이 같은 보관함을 함께 고치게 돼요."와 "그래도 이어받기"/"취소".
  - `shouldAdopt(...)`면 `POST devices/adopt` → `setDeviceId(target)`, `setDeviceName(name)`, `resetForAdopt()`.
  - 이어서 기존 복구 창을 `GET library?device=<target>` 데이터로 연다(`openRestore`가 기기 인자를 받게 한다). 나머지(곡 선택, 다시 받기)는 그대로.
- [ ] **Step 4: 확인** `npm test && npm run typecheck && npm run build`, `scripts/shots.mjs`로 설정·복구 시트 캡처를 열어 DESIGN.md 위반(새 색·간격)이 없는지 본다.
- [ ] **Step 5: Commit** `git commit -m "Add device naming, device list and per-device restore"`
