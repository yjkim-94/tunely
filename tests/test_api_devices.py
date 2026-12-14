import contextlib, io, unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch
from fastapi.testclient import TestClient
from tests.test_api import FakeSupabase, JOB, AGENT, _attempts
from fastapi import HTTPException
from api.index import app, _touched, SupabaseError
D='a'*22
H={'X-Device-Id':D}
CODE='K7Q2M9XD'
class Ready(FakeSupabase):
 def __init__(self,device_id=None,status='ready'):super().__init__();self.device_id=device_id;self.status=status
 async def __call__(self,method,path,**kw):
  r=await super().__call__(method,path,**kw)
  if method=='GET' and path=='/rest/v1/jobs':return [{'video_id':'QfzmglQwSCk','title':'t','artist':'a','duration':1,'source_codec':'aac','device_id':self.device_id,'status':self.status}]
  return r
async def _noop():return None
class DeviceTests(unittest.TestCase):
 def setUp(self):
  _attempts.clear();_touched.clear();self.c=TestClient(app)
  self.assertEqual(self.c.post('/api/auth/login',json={'password':'test-password-only'}).status_code,200)
 def posts(self,fake,path):return [c[2] for c in fake.calls if c[:2]==('POST',path)]
 def test_malformed_device_header_400(self):
  fake=FakeSupabase()
  with patch('api.index.sb',fake):self.assertEqual(self.c.get('/api/library',headers={'X-Device-Id':'bad'}).status_code,400)
  self.assertEqual(self.posts(fake,'/rest/v1/devices'),[])
 def test_sync_without_header_writes_legacy(self):
  fake=FakeSupabase()
  with patch('api.index.sb',fake):self.assertEqual(self.c.post('/api/library/sync',json={'tracks':[{'video_id':'QfzmglQwSCk','title':'t','artist':'a','duration':1}]}).status_code,200)
  self.assertEqual(self.posts(fake,'/rest/v1/library_tracks')[0]['json'][0]['device_id'],'legacy')
  self.assertEqual(self.posts(fake,'/rest/v1/devices'),[])
 def test_sync_with_header_scopes_rows_and_deletes(self):
  fake=FakeSupabase()
  body={'tracks':[{'video_id':'QfzmglQwSCk','title':'t','artist':'a','duration':1}],'playlists':[{'id':'p'*8,'name':'n','tracks':[],'updated_at':1}],'delete_tracks':['QfzmglQwSCk'],'delete_playlists':['p'*8]}
  with patch('api.index.sb',fake):r=self.c.post('/api/library/sync',json=body,headers=H)
  self.assertEqual(r.status_code,200,r.text)
  self.assertEqual(self.posts(fake,'/rest/v1/library_tracks')[0]['json'][0]['device_id'],D)
  self.assertEqual(self.posts(fake,'/rest/v1/library_playlists')[0]['json'][0]['device_id'],D)
  for t in ('library_tracks','library_playlists'):
   dels=[c[2] for c in fake.calls if c[:2]==('DELETE','/rest/v1/'+t)]
   self.assertEqual(dels[0]['params']['device_id'],'eq.'+D)
 def test_library_get_filters_by_device(self):
  for q,h,want in (('?device=legacy',H,'legacy'),('',H,D),('?device='+D,H,D),('',{},'legacy')):
   fake=FakeSupabase()
   with patch('api.index.sb',fake):self.assertEqual(self.c.get('/api/library'+q,headers=h).status_code,200)
   gets=[c[2]['params'] for c in fake.calls if c[0]=='GET']
   self.assertEqual(len(gets),2);self.assertTrue(all(p['device_id']=='eq.'+want for p in gets))
  with patch('api.index.sb',FakeSupabase()):self.assertEqual(self.c.get('/api/library?device=bad').status_code,400)
 def test_library_pages_past_1000_rows(self):
  class Paged(FakeSupabase):
   async def __call__(self,method,path,**kw):
    await super().__call__(method,path,**kw)
    if method=='GET' and path=='/rest/v1/library_tracks':
     off=int(kw['params']['offset']);n=1000 if off<2000 else 5
     return [{'video_id':str(off+i)} for i in range(n)]
    return []
  fake=Paged()
  with patch('api.index.sb',fake):r=self.c.get('/api/library',headers=H)
  self.assertEqual(len(r.json()['tracks']),2005)
  ps=[c[2]['params'] for c in fake.calls if c[1]=='/rest/v1/library_tracks']
  self.assertEqual([p['offset'] for p in ps],['0','1000','2000']);self.assertTrue(all(p['limit']=='1000' for p in ps))
  self.assertEqual(ps[0]['order'],'added_at.asc,video_id.asc')
  pl=[c[2]['params'] for c in fake.calls if c[1]=='/rest/v1/library_playlists']
  self.assertEqual(len(pl),1);self.assertEqual(pl[0]['order'],'updated_at.asc,id.asc')
 def test_received_writes_to_receiver(self):
  fake=Ready(D)
  with patch('api.index.sb',fake):self.assertEqual(self.c.post(f'/api/jobs/{JOB}/received',headers=H).status_code,200)
  self.assertEqual(self.posts(fake,'/rest/v1/library_tracks')[0]['json']['device_id'],D)
  gets=[c[2] for c in fake.calls if c[:2]==('GET','/rest/v1/jobs')]
  self.assertEqual(len(gets),1)   # one lookup serves both the ownership check and the backup row
  self.assertIn('device_id',gets[0]['params']['select']);self.assertIn('status',gets[0]['params']['select'])
  self.assertNotIn('status',[k for k in gets[0]['params'] if k!='select'])
  self.assertEqual(self.calls_of(fake,'DELETE','/rest/v1/jobs')[0]['params']['status'],'eq.ready')
 def calls_of(self,fake,method,path):return [c[2] for c in fake.calls if c[:2]==(method,path)]
 def test_received_not_ready_skips_backup_but_still_deletes_ready_only(self):
  fake=Ready(D,status='processing')
  with patch('api.index.sb',fake):self.assertEqual(self.c.post(f'/api/jobs/{JOB}/received',headers=H).status_code,200)
  self.assertEqual(self.posts(fake,'/rest/v1/library_tracks'),[])
  self.assertEqual(len([c for c in fake.calls if c[:2]==('GET','/rest/v1/jobs')]),1)
  self.assertEqual(self.calls_of(fake,'DELETE','/rest/v1/jobs')[0]['params']['status'],'eq.ready')
 def test_received_legacy_job_refused_for_new_app_and_kept_for_old(self):
  fake=Ready(None)
  with patch('api.index.sb',fake):self.assertEqual(self.c.post(f'/api/jobs/{JOB}/received',headers=H).status_code,404)
  self.assertEqual(self.posts(fake,'/rest/v1/library_tracks'),[]);self.assertEqual(self.calls_of(fake,'DELETE','/rest/v1/jobs'),[])
  fake=Ready(None)
  with patch('api.index.sb',fake):self.assertEqual(self.c.post(f'/api/jobs/{JOB}/received').status_code,200)
  self.assertEqual(self.posts(fake,'/rest/v1/library_tracks')[0]['json']['device_id'],'legacy')
 def test_touch_failure_does_not_fail_request(self):
  class Down(FakeSupabase):
   async def __call__(self,method,path,**kw):
    if method=='POST' and path=='/rest/v1/devices':
     self.calls.append((method,path,kw));raise HTTPException(502,'x')
    return await super().__call__(method,path,**kw)
  fake=Down()
  with patch('api.index.sb',fake):
   self.assertEqual(self.c.get('/api/library',headers=H).status_code,200)
   self.assertEqual(self.c.get('/api/library',headers=H).status_code,200)
  self.assertEqual(len(self.posts(fake,'/rest/v1/devices')),2)   # a failed touch is not remembered: each request retries it
  self.assertNotIn(D,_touched)
 def test_device_touch_throttled(self):
  fake=FakeSupabase()
  with patch('api.index.sb',fake):
   for _ in range(3):self.c.get('/api/library',headers=H)
  touch=self.posts(fake,'/rest/v1/devices')
  self.assertEqual(len(touch),1);self.assertEqual(touch[0]['json'],{'id':D,'last_seen':'now'})
 def gets(self,fake,path):return [c[2] for c in fake.calls if c[:2]==('GET',path)]
 def test_create_job_sets_device_and_dedupes_per_device(self):
  fake=FakeSupabase()
  with patch('api.index.sb',fake):self.assertEqual(self.c.post('/api/jobs',json={'url':'https://youtu.be/QfzmglQwSCk'},headers=H).status_code,200)
  self.assertEqual(self.posts(fake,'/rest/v1/jobs')[0]['json']['device_id'],D)
  self.assertEqual(self.gets(fake,'/rest/v1/jobs')[0]['params']['device_id'],'eq.'+D)
 def test_create_job_without_header_is_legacy(self):
  fake=FakeSupabase()
  with patch('api.index.sb',fake):self.assertEqual(self.c.post('/api/jobs',json={'url':'https://youtu.be/QfzmglQwSCk'}).status_code,200)
  self.assertIsNone(self.posts(fake,'/rest/v1/jobs')[0]['json']['device_id'])
  self.assertEqual(self.gets(fake,'/rest/v1/jobs')[0]['params']['device_id'],'is.null')
 def test_same_video_two_devices_two_jobs(self):
  # Another device's job is filtered out by the dedupe query (empty result), so a new job is created.
  fake=FakeSupabase(existing=[])
  with patch('api.index.sb',fake):r=self.c.post('/api/jobs',json={'url':'https://youtu.be/QfzmglQwSCk'},headers={'X-Device-Id':'c'*22})
  self.assertEqual(r.status_code,200);self.assertEqual(len(self.posts(fake,'/rest/v1/jobs')),1)
  self.assertEqual(self.gets(fake,'/rest/v1/jobs')[0]['params']['device_id'],'eq.'+'c'*22)
 def test_list_jobs_filters_own_and_legacy(self):
  fake=FakeSupabase()
  with patch('api.index.sb',fake):
   self.assertEqual(self.c.get('/api/jobs',headers=H).status_code,200)
   self.assertEqual(self.c.get('/api/jobs').status_code,200)
  jobs=[g for g in self.gets(fake,'/rest/v1/jobs')]
  # A device sees only its own requests; a pre-device (old app) request is never shown to a new app.
  self.assertEqual(jobs[0]['params']['device_id'],'eq.'+D);self.assertNotIn('or',jobs[0]['params'])
  self.assertEqual(jobs[1]['params']['device_id'],'is.null');self.assertNotIn('or',jobs[1]['params'])
 def test_other_device_job_404(self):
  other='b'*22
  for method,url in (('post',f'/api/jobs/{JOB}/received'),('post',f'/api/jobs/{JOB}/retry'),('delete',f'/api/jobs/{JOB}')):
   fake=Ready(other)
   with patch('api.index.sb',fake):
    self.assertEqual(getattr(self.c,method)(url,headers=H).status_code,404,url)
    self.assertEqual(getattr(self.c,method)(url).status_code,404,url)   # no header: only NULL jobs
   self.assertEqual([c for c in fake.calls if c[0] in ('DELETE','PATCH')],[])
   fake=Ready(None)   # pre-device request: only an app without a device id (old version) may touch it
   with patch('api.index.sb',fake):
    self.assertEqual(getattr(self.c,method)(url,headers=H).status_code,404,url)
    self.assertEqual(getattr(self.c,method)(url).status_code,200,url)
   fake=Ready(D)
   with patch('api.index.sb',fake):self.assertEqual(getattr(self.c,method)(url,headers=H).status_code,200,url)
 def test_missing_job_stays_idempotent(self):
  with patch('api.index.sb',FakeSupabase()):
   self.assertEqual(self.c.delete(f'/api/jobs/{JOB}',headers=H).status_code,200)
   self.assertEqual(self.c.post(f'/api/jobs/{JOB}/received',headers=H).status_code,200)
 def complete(self,job_device):
  class Fake(FakeSupabase):
   async def __call__(self,method,path,**kw):
    r=await super().__call__(method,path,**kw)
    return [] if path=='/rest/v1/push_subscriptions' else r
  fake=Fake(existing=[{'id':JOB,'device_id':job_device}])
  with patch('api.index.sb',fake):
   self.assertEqual(self.c.post(f'/api/agent/jobs/{JOB}/complete',json={'title':'t','artist':'a','duration':1},headers=AGENT).status_code,200)
  return self.gets(fake,'/rest/v1/push_subscriptions')
 def fail(self,job_device):
  class Fake(FakeSupabase):
   async def __call__(self,method,path,**kw):
    r=await super().__call__(method,path,**kw)
    return [] if path=='/rest/v1/push_subscriptions' else r
  fake=Fake(existing=[{'id':JOB,'title':'곡 이름','device_id':job_device}])
  with patch('api.index.sb',fake),patch('api.index.remove_files',lambda ids:_noop()):
   self.assertEqual(self.c.post(f'/api/agent/jobs/{JOB}/fail',json={'error':'x'},headers=AGENT).status_code,200)
  return fake
 def test_fail_notifies_job_device_without_refetch(self):
  for dev in (D,None):
   fake=self.fail(dev)
   jobs=self.gets(fake,'/rest/v1/jobs');self.assertEqual(len(jobs),1)   # agent_job only; no re-read after the PATCH
   self.assertIn('device_id',jobs[0]['params']['select']);self.assertIn('title',jobs[0]['params']['select'])
   subs=self.gets(fake,'/rest/v1/push_subscriptions');self.assertEqual(len(subs),1)
   if dev:self.assertEqual(subs[0]['params']['device_id'],'eq.'+dev)
   else:self.assertNotIn('device_id',subs[0]['params'])
 def test_notify_targets_job_device(self):
  subs=self.complete(D);self.assertEqual(len(subs),1);self.assertEqual(subs[0]['params']['device_id'],'eq.'+D)
  subs=self.complete(None);self.assertEqual(len(subs),1);self.assertNotIn('device_id',subs[0]['params'])
 def test_subscribe_stores_device(self):
  keys={'p256dh':'B'+'A'*86,'auth':'A'*22};body={'endpoint':'https://web.push.apple.com/abc','keys':keys}
  fake=FakeSupabase()
  with patch('api.index.sb',fake):
   self.assertEqual(self.c.post('/api/push/subscribe',json=body,headers=H).status_code,200)
   self.assertEqual(self.c.post('/api/push/subscribe',json=body).status_code,200)
  posts=self.posts(fake,'/rest/v1/push_subscriptions')
  self.assertEqual(posts[0]['json']['device_id'],D)
  # An old app (no header) must not overwrite the device an existing subscription already has (merge-duplicates).
  self.assertNotIn('device_id',posts[1]['json'])
 def test_push_test_targets_this_device(self):
  fake=FakeSupabase()
  with patch('api.index.sb',fake):self.c.post('/api/push/test',headers=H)
  self.assertEqual(self.gets(fake,'/rest/v1/push_subscriptions')[0]['params']['device_id'],'eq.'+D)
class Devices(FakeSupabase):
 def __init__(self,rows=(),tracks=(),playlists=(),rpc=None):super().__init__();self.rpc=rpc;self.rows=list(rows);self.tracks=list(tracks);self.playlists=list(playlists)
 async def __call__(self,method,path,**kw):
  r=await super().__call__(method,path,**kw)
  if path=='/rest/v1/rpc/adopt_device':
   if isinstance(self.rpc,Exception):raise self.rpc
   return self.rpc
  if method=='GET':
   if path=='/rest/v1/devices':
    p=kw.get('params',{})
    return [x for x in self.rows if all(k not in p or 'eq.'+x[k]==p[k] for k in ('id','code'))]
   if path=='/rest/v1/library_device_counts':
    ids=set(self.tracks)|set(self.playlists)
    want=kw.get('params',{}).get('device_id','')
    if want.startswith('in.('):ids&=set(want[4:-1].split(','))
    elif want.startswith('eq.'):ids&={want[3:]}
    return [{'device_id':d,'tracks':self.tracks.count(d),'playlists':self.playlists.count(d)} for d in ids]
  return r
def SbError(msg):return SupabaseError(502,'서버 저장소 요청에 실패했습니다.','{"code":"P0001","message":"%s"}'%msg)
class DeviceApiTests(unittest.TestCase):
 setUp=DeviceTests.setUp;posts=DeviceTests.posts
 def calls(self,fake,method,path):return [c[2] for c in fake.calls if c[:2]==(method,path)]
 def test_devices_returns_only_self_and_legacy(self):
  O='b'*22
  fake=Devices([{'id':D,'name':'iPad','code':CODE,'last_seen':'t1'},{'id':O,'name':'남','code':'ZZZZZZZZ','last_seen':'t2'}],tracks=[D,D,O,'legacy'],playlists=['legacy',D])
  with patch('api.index.sb',fake):r=self.c.get('/api/devices',headers=H)
  self.assertEqual(r.status_code,200,r.text)
  want={'device':{'name':'iPad','code':CODE,'tracks':2,'playlists':1,'last_seen':'t1'},'legacy':{'tracks':1,'playlists':1}}
  self.assertEqual({k:v for k,v in r.json().items() if k!='devices'},want)
  # old-frontend compatibility: `devices` holds only this device and legacy
  self.assertEqual(r.json()['devices'],[{'id':D,'name':'iPad','tracks':2,'playlists':1,'last_seen':'t1','current':True},{'id':'legacy','name':'','tracks':1,'playlists':1,'last_seen':None,'current':False}])
  self.assertNotIn(O,r.text);self.assertNotIn('ZZZZZZZZ',r.text)
  for c in self.calls(fake,'GET','/rest/v1/devices'):self.assertEqual(c['params']['id'],'eq.'+D)
  for c in self.calls(fake,'GET','/rest/v1/library_device_counts'):self.assertEqual(c['params']['device_id'],'in.(legacy,'+D+')')
  self.assertEqual([c for c in fake.calls if c[1] in ('/rest/v1/library_tracks','/rest/v1/library_playlists')],[])
 def test_devices_without_header_or_legacy(self):
  fake=Devices([{'id':D,'name':'','code':CODE,'last_seen':'t'}],tracks=[D])
  with patch('api.index.sb',fake):r=self.c.get('/api/devices')
  self.assertEqual(r.json(),{'device':None,'legacy':None,'devices':[]})
  self.assertEqual(self.calls(fake,'GET','/rest/v1/devices'),[])
  with patch('api.index.sb',Devices([{'id':D,'name':'','code':CODE,'last_seen':'t'}],tracks=[D])):r=self.c.get('/api/devices',headers=H)
  self.assertEqual(r.json()['device'],{'name':'','code':CODE,'tracks':1,'playlists':0,'last_seen':'t'})
  self.assertIsNone(r.json()['legacy']);self.assertEqual([d['id'] for d in r.json()['devices']],[D])
 def test_devices_creates_missing_row(self):
  class Late(Devices):
   async def __call__(self,method,path,**kw):
    if method=='POST' and path=='/rest/v1/devices' and kw.get('json',{}).get('id')==D and not self.rows:
     await FakeSupabase.__call__(self,method,path,**kw);self.created=True
     self.rows.append({'id':D,'name':'','code':CODE,'last_seen':'t'});return None
    return await super().__call__(method,path,**kw)
  fake=Late([]);fake.created=False
  with patch('api.index.sb',fake):r=self.c.get('/api/devices',headers=H)
  self.assertEqual(r.json()['device']['code'],CODE);self.assertTrue(fake.created)
 def test_touch_retried_after_failure(self):
  class Down(FakeSupabase):
   async def __call__(self,method,path,**kw):
    r=await super().__call__(method,path,**kw)
    if method=='POST' and path=='/rest/v1/devices':raise HTTPException(502,'x')
    return r
  with patch('api.index.sb',Down()):self.c.get('/api/library',headers=H)
  self.assertNotIn(D,_touched)
  fake=FakeSupabase()
  with patch('api.index.sb',fake):self.c.get('/api/library',headers=H)
  self.assertIn(D,_touched);self.assertEqual(len(self.posts(fake,'/rest/v1/devices')),1)
 def test_normalize_code(self):
  from api.index import normalize_code
  for raw in ('K7Q2M9XD','k7q2-m9xd',' k7q2 m9xd ','K7Q2-M9XD'):self.assertEqual(normalize_code(raw),CODE)
  for raw in ('','K7Q2M9X','K7Q2M9XDD','K7Q2M9X0','K7Q2M9XO','K7Q2M9X1','K7Q2M9XI','K7Q2M9XL','K7Q2!9XD'):self.assertIsNone(normalize_code(raw),raw)
 def test_lookup_normalizes_code(self):
  fake=Devices([{'id':'b'*22,'name':'친구','code':CODE,'last_seen':'t'}],tracks=['b'*22],playlists=['b'*22,'b'*22])
  with patch('api.index.sb',fake):r=self.c.post('/api/devices/lookup',json={'code':'k7q2-m9xd'})
  self.assertEqual(r.status_code,200,r.text)
  self.assertEqual(r.json(),{'name':'친구','tracks':1,'playlists':2,'last_seen':'t'})
  self.assertEqual(self.calls(fake,'GET','/rest/v1/devices')[0]['params']['code'],'eq.'+CODE)
 def test_lookup_hides_device_id(self):
  O='b'*22
  with patch('api.index.sb',Devices([{'id':O,'name':'n','code':CODE,'last_seen':'t'}])):r=self.c.post('/api/devices/lookup',json={'code':CODE},headers=H)
  self.assertNotIn(O,r.text);self.assertNotIn('id',r.json())
 def test_lookup_wrong_code_404(self):
  fake=Devices([{'id':'b'*22,'name':'n','code':CODE,'last_seen':'t'}])
  with patch('api.index.sb',fake):
   for code in ('AAAAAAAA','bad','','K7Q2M9X0'):
    r=self.c.post('/api/devices/lookup',json={'code':code});self.assertEqual(r.status_code,404,code);self.assertEqual(r.json()['detail'],'복구 코드가 맞지 않아요.')
  self.assertEqual([c for c in self.calls(fake,'GET','/rest/v1/devices') if c['params']['code']=='eq.bad'],[])   # malformed input never reaches the database
 def test_code_rate_limited(self):
  fake=Devices([{'id':'b'*22,'name':'n','code':CODE,'last_seen':'t'}])
  with patch('api.index.sb',fake):
   codes=[self.c.post('/api/devices/lookup',json={'code':'AAAAAAAA'}).status_code for _ in range(11)]
  self.assertEqual(codes,[404]*10+[429])
  with patch('api.index.sb',fake):   # lookup, library?code= and adopt share one budget
   self.assertEqual(self.c.get('/api/library?code='+CODE).status_code,429)
   self.assertEqual(self.c.post('/api/devices/adopt',json={'code':CODE},headers=H).status_code,429)
 def test_code_rate_limited_per_ip_across_sessions(self):
  fake=Devices([{'id':'b'*22,'name':'n','code':CODE,'last_seen':'t'}])
  with patch('api.index.sb',fake):
   codes=[]
   for _ in range(21):
    for k in [k for k in _attempts if k.startswith('code:')]:_attempts.pop(k)   # a fresh login token each time
    codes.append(self.c.post('/api/devices/lookup',json={'code':'AAAAAAAA'}).status_code)
  self.assertEqual(codes,[404]*20+[429])
 def test_library_by_code(self):
  O='b'*22
  fake=Devices([{'id':O,'name':'n','code':CODE,'last_seen':'t'}])
  with patch('api.index.sb',fake):r=self.c.get('/api/library?code=k7q2-m9xd',headers=H)
  self.assertEqual(r.status_code,200,r.text)
  gets=[c[2]['params'] for c in fake.calls if c[1] in ('/rest/v1/library_tracks','/rest/v1/library_playlists')]
  self.assertEqual(len(gets),2);self.assertTrue(all(p['device_id']=='eq.'+O for p in gets))
  with patch('api.index.sb',Devices([{'id':O,'name':'n','code':CODE,'last_seen':'t'}])):
   self.assertEqual(self.c.get('/api/library?code=AAAAAAAA',headers=H).status_code,404)
   self.assertEqual(self.c.get('/api/library?code=bad',headers=H).status_code,404)
 def test_library_other_device_id_400(self):
  fake=Devices()
  with patch('api.index.sb',fake):
   self.assertEqual(self.c.get('/api/library?device='+'b'*22,headers=H).status_code,400)
   self.assertEqual(self.c.get('/api/library?device='+D).status_code,400)   # no header: nobody's number is "own"
  self.assertEqual([c for c in fake.calls if c[1] in ('/rest/v1/library_tracks','/rest/v1/library_playlists')],[])
 def test_rename_requires_header_and_trims(self):
  fake=Devices()
  with patch('api.index.sb',fake):
   self.assertEqual(self.c.put('/api/devices/me',json={'name':'x'}).status_code,400)
   self.assertEqual(self.c.put('/api/devices/me',json={'name':'   '},headers=H).status_code,422)
   self.assertEqual(self.c.put('/api/devices/me',json={'name':'x'*41},headers=H).status_code,422)
   r=self.c.put('/api/devices/me',json={'name':'  내 아이패드 '},headers=H)
  self.assertEqual(r.status_code,200,r.text)
  named=[p['json'] for p in self.calls(fake,'POST','/rest/v1/devices') if 'name' in p['json']]
  self.assertEqual(named,[{'id':D,'name':'내 아이패드'}])
 def test_delete_only_legacy(self):
  fake=Devices()
  with patch('api.index.sb',fake):
   for target in (D,'b'*22,'bad'):self.assertEqual(self.c.delete('/api/devices/'+target,headers=H).status_code,404,target)
  self.assertEqual([c for c in fake.calls if c[0]=='DELETE'],[])
  fake=Devices()
  with patch('api.index.sb',fake):self.assertEqual(self.c.delete('/api/devices/legacy',headers=H).status_code,200)
  dels={c[1]:c[2]['params'] for c in fake.calls if c[0]=='DELETE'}
  self.assertEqual(dels,{'/rest/v1/library_tracks':{'device_id':'eq.legacy'},'/rest/v1/library_playlists':{'device_id':'eq.legacy'}})
 def test_adopt_by_code(self):
  O='b'*22
  fake=Devices([{'id':O,'name':'옛 기기','code':CODE,'last_seen':'t'}],rpc='옛 기기')
  with patch('api.index.sb',fake):r=self.c.post('/api/devices/adopt',json={'code':'k7q2 m9xd'},headers=H)
  self.assertEqual(r.status_code,200,r.text);self.assertEqual(r.json(),{'id':O,'name':'옛 기기','code':CODE})
  self.assertEqual(self.calls(fake,'POST','/rest/v1/rpc/adopt_device')[0]['json'],{'cur':D,'target':O})
  self.assertEqual([(c[0],c[1]) for c in fake.calls if c[0]!='GET' and c[1]!='/rest/v1/devices'],[('POST','/rest/v1/rpc/adopt_device')])
  self.assertEqual([c for c in fake.calls if c[0] in ('PATCH','DELETE')],[])
 def test_adopt_wrong_code_404(self):
  fake=Devices([{'id':'b'*22,'name':'x','code':CODE,'last_seen':'t'}])
  with patch('api.index.sb',fake):
   for code in ('AAAAAAAA','bad'):
    r=self.c.post('/api/devices/adopt',json={'code':code},headers=H);self.assertEqual(r.status_code,404);self.assertEqual(r.json()['detail'],'복구 코드가 맞지 않아요.')
  self.assertEqual(self.calls(fake,'POST','/rest/v1/rpc/adopt_device'),[])
 def test_adopt_own_code_400(self):
  fake=Devices([{'id':D,'name':'','code':CODE,'last_seen':'t'}])
  with patch('api.index.sb',fake):
   self.assertEqual(self.c.post('/api/devices/adopt',json={'code':CODE},headers=H).status_code,400)
   self.assertEqual(self.c.post('/api/devices/adopt',json={'code':CODE}).status_code,400)   # no header
  self.assertEqual(self.calls(fake,'POST','/rest/v1/rpc/adopt_device'),[])
 def test_adopt_maps_rpc_errors(self):
  O='b'*22
  for msg,status,detail in (('has_backup',409,'이 기기에 이미 백업이 있어요.'),('no_target',404,'기기를 찾을 수 없어요.')):
   fake=Devices([{'id':O,'name':'x','code':CODE,'last_seen':'t'}],rpc=SbError(msg))
   with patch('api.index.sb',fake):r=self.c.post('/api/devices/adopt',json={'code':CODE},headers=H)
   self.assertEqual(r.status_code,status,r.text);self.assertEqual(r.json()['detail'],detail)
  fake=Devices([{'id':O,'name':'x','code':CODE,'last_seen':'t'}],rpc=SbError('boom'))
  with patch('api.index.sb',fake):r=self.c.post('/api/devices/adopt',json={'code':CODE},headers=H)
  self.assertEqual(r.status_code,502);self.assertEqual(r.json()['detail'],'기기를 이어받지 못했어요. 잠시 후 다시 시도해 주세요. 백업은 바뀌지 않았어요.')
CRON={'Authorization':'Bearer '+'c'*32}
class Cleanup(FakeSupabase):
 """devices/backup/job rows with real filtering, so a keep/remove decision is checked end to end."""
 def __init__(self,days,backed=(),jobs=()):super().__init__();self.days=dict(days);self.backed=set(backed);self.jobs=set(jobs);self.orders=[]
 async def __call__(self,method,path,**kw):
  r=await super().__call__(method,path,**kw);p=kw.get('params',{})
  ids=lambda v:set(v[4:-1].split(',')) if v.startswith('in.(') else {v[3:]}
  if path=='/rest/v1/devices' and method in ('GET','DELETE'):
   cutoff=datetime.fromisoformat(p['last_seen'][3:]);assert p['last_seen'].startswith('lt.')
   gt=p['id'][3:] if p.get('id','').startswith('gt.') else None
   old=[i for i,d in sorted(self.days.items()) if datetime.now(timezone.utc)-timedelta(days=d)<cutoff and (gt is not None and i>gt or gt is None and ('id' not in p or i in ids(p['id'])))]
   if method=='GET':
    self.orders.append(p.get('order'));return [{'id':i} for i in old[:int(p.get('limit',len(old)))]]
   for i in old:self.days.pop(i)
   return [{'id':i} for i in old]
  if method=='GET' and path=='/rest/v1/library_device_counts':return [{'device_id':d} for d in ids(p['device_id']) if d in self.backed]
  if method=='GET' and path=='/rest/v1/jobs' and 'device_id' in p:return [{'device_id':d} for d in ids(p['device_id']) if d in self.jobs]
  if method=='GET':return []
  return r
class CleanupTests(unittest.TestCase):
 setUp=DeviceTests.setUp
 def run_cleanup(self,fake):
  with patch('api.index.sb',fake),patch('api.index.remove_orphan_folders',lambda:_noop()):r=self.c.get('/api/cron/cleanup',headers=CRON)
  self.assertEqual(r.status_code,200,r.text);return r.json()
 def test_cleanup_removes_empty_stale_devices(self):
  fake=Cleanup({'a'*22:31,'b'*22:90});j=self.run_cleanup(fake)
  self.assertEqual(j['devices_removed'],2);self.assertEqual(fake.days,{})
  dels=[c for c in fake.calls if c[:2]==('DELETE','/rest/v1/devices')]
  self.assertTrue(all(d[2]['params']['last_seen'].startswith('lt.') for d in dels))   # re-checked at delete time: a device seen meanwhile survives
 def test_cleanup_keeps_device_with_jobs(self):
  fake=Cleanup({'a'*22:40},jobs={'a'*22});j=self.run_cleanup(fake)
  self.assertEqual(j['devices_removed'],0);self.assertIn('a'*22,fake.days)
 def test_cleanup_keeps_recent_or_backed_up_devices(self):
  fake=Cleanup({'a'*22:29,'b'*22:31,'c'*22:31},backed={'b'*22});j=self.run_cleanup(fake)
  self.assertEqual(j['devices_removed'],1);self.assertEqual(set(fake.days),{'a'*22,'b'*22})
 def test_cleanup_never_deletes_backup_rows(self):
  fake=Cleanup({'a'*22:31,'b'*22:60},backed={'b'*22});self.run_cleanup(fake)
  self.assertEqual([c for c in fake.calls if c[0]=='DELETE' and c[1] in ('/rest/v1/library_tracks','/rest/v1/library_playlists')],[])
 def test_cleanup_pages_past_a_full_page_of_kept_devices(self):
  kept=['%022d'%i for i in range(5)];gone=['z'*22,'y'*22]   # every device on the first pages is backed up
  fake=Cleanup({**{k:40 for k in kept},**{k:40 for k in gone}},backed=kept)
  with patch('api.index.PAGE',2):j=self.run_cleanup(fake)
  self.assertEqual(j['devices_removed'],2);self.assertEqual(set(fake.days),set(kept))
  self.assertTrue(len(fake.orders)>=4);self.assertEqual(set(fake.orders),{'id.asc'})
  gets=[c[2]['params'] for c in fake.calls if c[:2]==('GET','/rest/v1/devices')]
  self.assertNotIn('id',gets[0]);self.assertTrue(all(g['id'].startswith('gt.') for g in gets[1:]))
 def test_cleanup_devices_failure_does_not_fail_cleanup(self):
  class Down(Cleanup):
   async def __call__(self,method,path,**kw):
    if path=='/rest/v1/devices':raise HTTPException(502,'x')
    return await super().__call__(method,path,**kw)
  with contextlib.redirect_stderr(io.StringIO()):j=self.run_cleanup(Down({'a'*22:99}))
  self.assertEqual(j['devices_removed'],0)
if __name__=='__main__':unittest.main()
