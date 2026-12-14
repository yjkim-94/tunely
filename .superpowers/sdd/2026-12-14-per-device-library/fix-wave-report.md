# Fix wave report

## C1 adopt on picker tap
- app/page.tsx: chooseDevice now only closes the picker and calls openRestore(device) (GET library?device=, read only). The restore state carries the source Device.
- runRestore(warned=false): before any playlist/song work, if shouldAdopt(src, this device, local tracks+playlists == 0) holds: if the source was active within 7 days and not yet confirmed, show the warning (deviceWarn, now rendered after the restore window so it is on top) and stop; "그래도 이어받기" calls runRestore(true). Then flushLibrary, POST devices/adopt, setDeviceId, setDeviceName (only if name non-empty, M2), resetForAdopt, loadDevices().
- The warning therefore only appears when an adopt will happen. Playlist count is included in the empty check (M5).
- api/index.py adopt: after the 404 check, 409 '이 기기에 이미 백업이 있어요.' if the caller's device has any library_tracks/library_playlists row (GET limit 1), before any PATCH/DELETE.
- Tests: new 409 test (no PATCH/DELETE issued), existing adopt test checks guard GETs.

## I1 1000-row cap
- GET /api/library pages via sb_pages (limit 1000, offset loop until short page; order added_at,video_id / updated_at,id). Test with 2005 rows.
- GET /api/devices reads view library_device_counts(device_id, tracks, playlists). SQL file section 4: create or replace view ... with (security_invoker = true), full outer join of two group-bys; guarded revoke from anon/authenticated if the roles exist. Not run against Postgres here (no server available).

## Minor
- device(): last_seen upsert wrapped in try/except, throttle kept; test added.
- Settings: separate name row removed; current device row shows "이름 · 이 기기" with "이름 바꾸기" button.

## Verification
- python3 -m unittest discover -s tests: 114 tests, only test_complete_sends_push_and_drops_expired fails (pre-existing http_ece).
- npm test 57/57; npm run typecheck clean; npm run build ok; prettier --check clean on page.tsx, lib/device.ts, lib/device.test.ts.
