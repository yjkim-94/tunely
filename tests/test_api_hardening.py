import asyncio, os, time, unittest
from unittest.mock import patch
from fastapi import HTTPException
from fastapi.testclient import TestClient
from test_api import FakeSupabase, JOB, AGENT   # also sets the environment variables
import api.index as api
from api.index import app, _attempts, over_budget, in_list, client_ip, TRANSFER_BUDGET

MB = 1024 * 1024
CRON = {'Authorization': 'Bearer ' + 'c' * 32}
ORPHAN = '11111111-2222-4333-8444-555566667777'


class BudgetFunctionTest(unittest.TestCase):
    def test_fits_and_not(self):
        self.assertFalse(over_budget(0, 100 * MB))
        self.assertFalse(over_budget(800 * MB, 100 * MB))      # exactly 900 MB fits
        self.assertTrue(over_budget(800 * MB, 100 * MB + 1))
        self.assertTrue(over_budget(TRANSFER_BUDGET, 1))

    def test_single_oversized_file_is_let_through(self):
        self.assertFalse(over_budget(0, TRANSFER_BUDGET + 1))
        self.assertFalse(over_budget(500 * MB, 2000 * MB))


class ApiHardeningTest(unittest.TestCase):
    def setUp(self):
        _attempts.clear(); self.c = TestClient(app)

    def sign_in(self):
        self.assertEqual(self.c.post('/api/auth/login', json={'password': 'test-password-only'}).status_code, 200)

    # C1
    def test_uploads_507_when_budget_exceeded(self):
        fake = FakeSupabase(existing=[{'id': JOB, 'size': 600 * MB}])
        with patch('api.index.sb', fake):
            r = self.c.post(f'/api/agent/jobs/{JOB}/uploads', json={'parts': 10, 'size': 400 * MB}, headers=AGENT)
        self.assertEqual(r.status_code, 507)
        self.assertIn('서버 임시 공간이 가득 찼어요', r.json()['detail'])
        self.assertEqual([c for c in fake.calls if c[0] == 'PATCH'], [])
        q = [c for c in fake.calls if c[:2] == ('GET', '/rest/v1/jobs')][-1][2]['params']
        self.assertEqual((q['status'], q['id'], q['size']), ('in.(ready,processing)', 'neq.' + JOB, 'not.is.null'))

    def test_uploads_ok_within_budget_and_for_oversized_single_file(self):
        for existing_size, size in [(100 * MB, 100 * MB), (500 * MB, 1000 * MB)]:
            fake = FakeSupabase(existing=[{'id': JOB, 'size': existing_size}])
            with patch('api.index.sb', fake):
                r = self.c.post(f'/api/agent/jobs/{JOB}/uploads', json={'parts': 3, 'size': size}, headers=AGENT)
            self.assertEqual(r.status_code, 200)
            self.assertEqual([c for c in fake.calls if c[0] == 'PATCH'][0][2]['json'], {'parts': 3, 'size': size, 'updated_at': 'now'})

    def test_claim_is_gated_by_budget(self):
        claim=[{'id':JOB,'video_id':'QfzmglQwSCk','title':'t','artist':'a','duration':1,'thumbnail':None}]
        for held,expect in [(800*MB,True),(700*MB,False)]:   # 900MB budget - 100MB margin = 800MB
            fake=FakeSupabase(existing=[{'id':'x','size':held}],claim=claim)
            with patch('api.index.sb',fake):
                r=self.c.post('/api/agent/claim',headers=AGENT|{'X-Agent-Version':'2'}).json()
            self.assertEqual(r['job'] is None,expect)
            self.assertEqual('/rest/v1/rpc/claim_job' in [c[1] for c in fake.calls],not expect)
            self.assertIn(('POST','/rest/v1/agents'),[c[:2] for c in fake.calls])   # PC still shows online

    def test_claim_gate_ignores_stale_processing_rows(self):
        fake=FakeSupabase(existing=[],claim=[])
        with patch('api.index.sb',fake):
            self.c.post('/api/agent/claim',headers=AGENT)
        q=[c for c in fake.calls if c[:2]==('GET','/rest/v1/jobs')][0][2]['params']
        self.assertIn('status.eq.ready',q['or']);self.assertIn('and(status.eq.processing,updated_at.gte.',q['or'])
        from datetime import datetime
        ts=q['or'].split('updated_at.gte.')[1].rstrip(')')
        self.assertAlmostEqual(time.time()-datetime.fromisoformat(ts).timestamp(),900,delta=5)

    def test_progress_and_uploads_refresh_updated_at(self):
        fake=FakeSupabase(existing=[{'id':JOB}])
        with patch('api.index.sb',fake):
            self.assertEqual(self.c.post(f'/api/agent/jobs/{JOB}/progress',json={'stage':'다운로드','percent':5},headers=AGENT).status_code,200)
            self.assertEqual(self.c.post(f'/api/agent/jobs/{JOB}/uploads',json={'parts':1,'size':MB},headers=AGENT).status_code,200)
        patches=[c[2]['json'] for c in fake.calls if c[0]=='PATCH']
        self.assertEqual(len(patches),2)
        for p in patches: self.assertEqual(p['updated_at'],'now')

    # C2
    def test_cleanup_removes_orphan_folders_only(self):
        removed = []
        class Fake(FakeSupabase):
            async def __call__(self, method, path, **kw):
                if '/object/list/' in path and kw['json']['prefix'] == '':
                    self.calls.append((method, path, kw))
                    return [{'name': ORPHAN, 'id': None}, {'name': JOB, 'id': None}, {'name': '../etc'}, {'name': 'stray.txt'}]
                if method == 'GET' and path == '/rest/v1/jobs' and str(kw['params'].get('id', '')).startswith('in.('):
                    self.calls.append((method, path, kw))
                    return [{'id': JOB}]
                if method == 'DELETE' and path.startswith('/storage/'):
                    removed.extend(kw['json']['prefixes'])
                return await super().__call__(method, path, **kw)
        fake = Fake()
        with patch('api.index.sb', fake):
            r = TestClient(app).get('/api/cron/cleanup', headers=CRON).json()
        self.assertEqual(r['orphans_removed'], 1)
        self.assertTrue(removed and all(p.startswith(ORPHAN + '/') for p in removed))
        lookup = [c for c in fake.calls if c[:2] == ('GET', '/rest/v1/jobs') and c[2]['params'].get('id', '').startswith('in.(')][0]
        self.assertEqual(lookup[2]['params']['id'], f'in.({ORPHAN},{JOB})')

    def test_orphan_listing_failure_does_not_fail_cleanup(self):
        class Fake(FakeSupabase):
            async def __call__(self, method, path, **kw):
                if '/object/list/' in path and kw['json']['prefix'] == '':
                    raise HTTPException(502, 'x')
                return await super().__call__(method, path, **kw)
        with patch('api.index.sb', Fake()):
            r = TestClient(app).get('/api/cron/cleanup', headers=CRON)
        self.assertEqual(r.status_code, 200); self.assertEqual(r.json()['orphans_removed'], 0)

    # C4
    def test_thumbnail_is_fixed_server_side(self):
        self.sign_in()
        fake = FakeSupabase()
        with patch('api.index.sb', fake):
            self.c.post('/api/jobs', json={'url': 'https://youtu.be/QfzmglQwSCk', 'thumbnail': 'https://evil.test/x.jpg'})
        row = [c for c in fake.calls if c[:2] == ('POST', '/rest/v1/jobs')][0][2]['json']
        self.assertEqual(row['thumbnail'], 'https://i.ytimg.com/vi/QfzmglQwSCk/hqdefault.jpg')

    # C5
    def test_content_length_validation(self):
        r = self.c.post('/api/auth/login', content=b'{}', headers={'Content-Length': 'abc', 'Content-Type': 'application/json'})
        self.assertIn(r.status_code, (400, 422)); self.assertNotEqual(r.status_code, 200)
        r = self.c.post('/api/auth/login', content=b'{}', headers={'Content-Type': 'application/json', 'Content-Length': '-1'})
        self.assertEqual(r.status_code, 400)

    def test_chunked_body_without_length_is_counted(self):
        def big():
            for _ in range(20): yield b'x' * 1024
        r = self.c.post('/api/auth/login', content=big(), headers={'Content-Type': 'application/json'})
        self.assertEqual(r.status_code, 413)

    def test_chunked_small_body_still_reaches_the_handler(self):
        def small():
            yield b'{"password":'; yield b'"test-password-only"}'
        r = self.c.post('/api/auth/login', content=small(), headers={'Content-Type': 'application/json'})
        self.assertEqual(r.status_code, 200)

    # C6
    def test_playlist_id_validation_and_in_list_escaping(self):
        self.sign_in()
        with patch('api.index.sb', FakeSupabase()):
            ok = {'playlists': [{'id': '3f2b6c1e-1111-4222-8333-444455556666', 'name': 'n', 'tracks': []}], 'delete_playlists': ['abc_DEF-1']}
            self.assertEqual(self.c.post('/api/library/sync', json=ok).status_code, 200)
            self.assertEqual(self.c.post('/api/library/sync', json={'delete_playlists': ['a",id.neq.x']}).status_code, 400)
            self.assertEqual(self.c.post('/api/library/sync', json={'delete_playlists': ['x' * 65]}).status_code, 400)
            self.assertEqual(self.c.post('/api/library/sync', json={'playlists': [{'id': 'a b', 'name': 'n', 'tracks': []}]}).status_code, 422)
        self.assertEqual(in_list(['a\\b', 'c"d']), 'in.("a\\\\b","c\\"d")')

    # C8
    def test_library_sync_only_writes_sent_fields_grouped_by_keys(self):
        self.sign_in()
        fake = FakeSupabase()
        with patch('api.index.sb', fake):
            body = {'tracks': [
                {'video_id': 'QfzmglQwSCk', 'title': 't', 'artist': 'a', 'duration': 1},
                {'video_id': 'AAAAAAAAAAA', 'title': 't', 'artist': 'a', 'duration': 1, 'trim_start': None, 'trim_end': None},
                {'video_id': 'BBBBBBBBBBB', 'title': 't', 'artist': 'a', 'duration': 1}]}
            self.assertEqual(self.c.post('/api/library/sync', json=body).status_code, 200)
        posts = [c[2]['json'] for c in fake.calls if c[:2] == ('POST', '/rest/v1/library_tracks')]
        self.assertEqual(len(posts), 2)
        by_len = sorted(posts, key=len)
        self.assertEqual([r['video_id'] for r in by_len[1]], ['QfzmglQwSCk', 'BBBBBBBBBBB'])
        self.assertNotIn('trim_start', by_len[1][0]); self.assertNotIn('codec', by_len[1][0])
        self.assertIn('trim_start', by_len[0][0]); self.assertIsNone(by_len[0][0]['trim_start'])   # explicit null still clears

    # C9
    def test_push_403_removes_subscription(self):
        import httpx
        from backend import push
        sub = {'endpoint': 'https://web.push.apple.com/x', 'p256dh': 'p' * 20, 'auth': 'a' * 10}
        class Fake(FakeSupabase):
            async def __call__(self, method, path, **kw):
                if path == '/rest/v1/push_subscriptions' and method == 'GET':
                    self.calls.append((method, path, kw)); return [sub]
                return await super().__call__(method, path, **kw)
        fake = Fake()
        class FakeClient:
            def __init__(self, **kw): self.timeout = kw.get('timeout')
            async def __aenter__(self): return self
            async def __aexit__(self, *a): pass
            async def post(self, *a, **kw): return httpx.Response(403, text='bad jwt')
        with patch('api.index.sb', fake), patch('httpx.AsyncClient', FakeClient), \
             patch.object(push, 'request', lambda *a: ('https://web.push.apple.com/x', {}, b'')):
            sent = asyncio.run(api.notify({'title': 't', 'body': 'b'}))
        self.assertEqual(sent, 0)
        self.assertIn(('DELETE', '/rest/v1/push_subscriptions'), [c[:2] for c in fake.calls])

    # C10
    def test_client_ip_priority(self):
        from starlette.requests import Request
        def req(headers, client=('9.9.9.9', 1)):
            return Request({'type': 'http', 'headers': [(k.encode(), v.encode()) for k, v in headers.items()], 'client': client})
        self.assertEqual(client_ip(req({'x-vercel-forwarded-for': '1.1.1.1', 'x-real-ip': '2.2.2.2', 'x-forwarded-for': '3.3.3.3'})), '1.1.1.1')
        self.assertEqual(client_ip(req({'x-real-ip': '2.2.2.2', 'x-forwarded-for': '3.3.3.3'})), '2.2.2.2')
        self.assertEqual(client_ip(req({'x-forwarded-for': '3.3.3.3, 4.4.4.4'})), '3.3.3.3')
        self.assertEqual(client_ip(req({})), '9.9.9.9')
        self.assertEqual(client_ip(req({}, client=None)), 'unknown')

    def test_login_rate_limit_keyed_by_vercel_ip(self):
        for i in range(5):
            self.assertEqual(self.c.post('/api/auth/login', json={'password': 'bad'}, headers={'x-vercel-forwarded-for': '7.7.7.7'}).status_code, 401)
        self.assertEqual(self.c.post('/api/auth/login', json={'password': 'bad'}, headers={'x-vercel-forwarded-for': '7.7.7.7'}).status_code, 429)
        self.assertEqual(self.c.post('/api/auth/login', json={'password': 'bad'}, headers={'x-vercel-forwarded-for': '8.8.8.8'}).status_code, 401)

    # C7
    def test_vercel_json_security_headers(self):
        import json
        from pathlib import Path
        cfg = json.loads((Path(__file__).resolve().parent.parent / 'vercel.json').read_text())
        h = {x['key']: x['value'] for r in cfg['headers'] if r['source'] == '/(.*)' for x in r['headers']}
        self.assertEqual(h['Permissions-Policy'], 'camera=(), microphone=(), geolocation=()')
        self.assertEqual(h['Strict-Transport-Security'], 'max-age=31536000')


if __name__ == '__main__':
    unittest.main()
