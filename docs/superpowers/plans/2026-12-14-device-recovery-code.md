# 기기 복구 코드 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 각자 자기 기기만 보고, 다시 설치한 뒤에는 복구 코드로 자기 기기 백업을 찾는다.

**Architecture:** `devices.code` 칸과 기본값 함수(SQL), 코드 기반 조회·이어받기 API(`api/index.py`), 설정·복구 화면(`app/page.tsx`).

**Tech Stack:** FastAPI + Supabase PostgREST, Next 16 정적 내보내기, `python -m unittest`, `node --test`.

**Spec:** `docs/superpowers/specs/2026-12-14-device-recovery-code-design.md` (선행: `2026-12-14-per-device-library-design.md`)

## Global Constraints

- 코드 문자 `23456789ABCDEFGHJKMNPQRSTUVWXYZ`, 8자, 표시 `XXXX-XXXX`, 입력은 대문자화 후 `-`·공백 제거.
- 다른 기기의 번호·이름·백업은 코드 없이 어떤 API로도 나오지 않는다.
- 코드 조회·이어받기 호출 제한 `rate('code:'+token, 10)`.
- 틀린 코드 404 `'복구 코드가 맞지 않아요.'`.
- 기기 번호 없는 예전 앱 요청은 지금처럼 동작한다(legacy 백업, NULL 요청).
- 화면은 DESIGN.md만, 문구는 "~해요"체.
- 음원·백업 보존: 폰 안 음원, `library_tracks`·`library_playlists` 행을 지우는 새 경로를 만들지 않는다. 정리 Cron은 백업 행 0·jobs 0·`last_seen` 30일 초과인 `devices` 행만 지운다.

## Review Focus

1. 다른 기기 번호를 알아도 `GET /api/library?device=<번호>`로 백업을 읽을 수 없다 → Task 1 `test_library_other_device_id_400`.
2. 소문자·하이픈·공백이 섞인 코드 입력도 찾는다 → Task 1 `test_lookup_normalizes_code`, Task 2 `normalizeCode` 테스트.
3. 받을 곡이 남은 빈 기기는 정리되지 않는다 → Task 1 `test_cleanup_keeps_device_with_jobs`.
4. 코드 대입은 1분 10번에서 막힌다 → Task 1 `test_code_rate_limited`.
5. 이어받은 뒤 화면의 이름·코드가 새 기기 값으로 바뀐다 → Task 2 화면 확인.

---

### Task 1: SQL과 서버

**Files:** Modify `supabase/2026-12-14-per-device.sql`(끝에 5절 추가), `api/index.py`, `README.md`(관리자 복구), Test `tests/test_api_devices.py`

**Interfaces:**
- SQL: `gen_device_code() returns text`(위 문자로 8자 무작위, `gen_random_bytes` 대신 `random()` 허용), `devices.code text not null unique default gen_device_code()`(기존 행 채움; 다시 실행해도 안전).
- `def normalize_code(s: str) -> str | None` — 대문자화, `-`·공백 제거, 8자이고 문자 집합 안이면 반환, 아니면 None.
- API: 스펙의 `GET /api/devices`, `POST /api/devices/lookup`, `GET /api/library?code=`, `POST /api/devices/adopt {code}`, `DELETE /api/devices/{id}`(legacy만), 정리 Cron의 `devices_removed`.

- [ ] Step 1: 실패하는 테스트 — `test_devices_returns_only_self_and_legacy`(응답에 다른 기기 없음, code 포함), `test_lookup_normalizes_code`(`'k7q2-m9xd'` → `code=eq.K7Q2M9XD`로 조회), `test_lookup_wrong_code_404`, `test_lookup_hides_device_id`, `test_code_rate_limited`(11번째 429), `test_library_by_code`(코드로 찾은 기기의 행만 조회), `test_library_other_device_id_400`, `test_adopt_by_code`(RPC에 찾은 번호 전달, 응답 `{id, name, code}`), `test_adopt_wrong_code_404`, `test_adopt_own_code_400`, `test_delete_only_legacy`(다른 번호 404), `test_cleanup_removes_empty_stale_devices`(31일), `test_cleanup_keeps_device_with_jobs`, `test_cleanup_keeps_recent_or_backed_up_devices`(29일 빈 기기, 31일이지만 곡 1개인 기기는 남음), `test_cleanup_never_deletes_backup_rows`(library_tracks/library_playlists DELETE 호출 없음). 기존 기기 목록·삭제·adopt 테스트는 새 규칙으로 고친다.
- [ ] Step 2: `python3 -m unittest tests.test_api_devices` 실패 확인.
- [ ] Step 3: 구현. README "배포" 아래 "기기 복구 코드 되찾기·바꾸기" 단락(Table Editor 방법 + `select name, code, last_seen from devices order by last_seen desc;` / `update devices set code = gen_device_code() where name = '…';`).
- [ ] Step 4: `python3 -m unittest discover -s tests` (http_ece 기존 실패 1개만 허용).
- [ ] Step 5: 커밋.

### Task 2: 화면

**Files:** Modify `app/page.tsx`, `app/lib/device.ts`, `app/lib/device.test.ts`, `scripts/shots.mjs`

**Interfaces:**
- Consumes: Task 1 API.
- `app/lib/device.ts`: `normalizeCode(s: string): string | null`(서버와 같은 규칙), `formatCode(code: string): string`(`XXXX-XXXX`).

- [ ] Step 1: 실패하는 테스트 — `normalizeCode`(소문자·하이픈·공백, 7자 거부, `O`·`1` 거부), `formatCode`.
- [ ] Step 2: `npm test` 실패 확인.
- [ ] Step 3: 구현. 설정 기기 카드와 복구 시트는 스펙 "화면"대로. 다른 기기 목록·삭제 코드는 제거. 복구 시트의 코드 입력은 `POST devices/lookup` → 맞으면 그 정보로 복구 창(`GET library?code=`), 이어받기는 `POST devices/adopt {code}` → 응답 `{id, name, code}`로 `setDeviceId(id)`, `setDeviceName(name)`, `resetForAdopt()`, 화면의 코드 갱신. `scripts/shots.mjs` 모의 응답 갱신.
- [ ] Step 4: `npm test && npm run typecheck && npm run build`, prettier, 390×844 캡처(설정 카드, 복구 시트)를 스크래치에 남겨 확인.
- [ ] Step 5: 커밋.

### Task 3: 당겨서 새로 고침

**Files:** Create `app/pull.tsx`(훅/컴포넌트), `app/lib/pull.ts` + `app/lib/pull.test.ts`(순수 계산), Modify `app/page.tsx`, `app/styles/*.css`(필요 시), `DESIGN.md`(새 패턴이므로 "당겨서 새로 고침" 항목 추가: 표시 위치·크기·토큰)

**Interfaces:**
- `app/lib/pull.ts`: `pullDistance(dy: number): number`(저항: 당긴 거리를 줄여 최대 96px), `shouldRefresh(distance: number): boolean`(64px 이상).
- 동작: 스크롤이 맨 위(`scrollTop <= 0`)일 때만, 터치로 아래로 당기면 상단에 DESIGN.md 토큰으로 만든 작은 표시(회전 아이콘)가 따라 내려오고, 64px 넘겨 놓으면 새로 고침 중 표시 후 `refresh()`(보관함 다시 읽기) + 받을 곡 목록 즉시 확인 + `flushLibrary()` + 설정 화면이면 기기 정보 다시 읽기. 끝나면 표시가 올라간다. 재생은 멈추지 않는다. 가로 스크롤·시트·전체 재생 화면·재생 위치 막대 위에서는 동작하지 않는다. `prefers-reduced-motion`이면 애니메이션 없이 표시만.

- [ ] Step 1: 실패하는 테스트 — `pullDistance`(0→0, 증가하지만 96 이하, 단조 증가), `shouldRefresh`(63 false, 64 true).
- [ ] Step 2: `npm test` 실패 확인.
- [ ] Step 3: 구현. DESIGN.md 먼저 갱신.
- [ ] Step 4: `npm test && npm run typecheck && npm run build`, prettier, Playwright 터치 에뮬레이션으로 당김 캡처(당기는 중, 새로 고침 중)를 스크래치에 남겨 확인.
- [ ] Step 5: 커밋.
