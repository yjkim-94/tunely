import unittest
from unittest.mock import patch
from fastapi.testclient import TestClient
from tests.test_api import FakeSupabase, JOB, _attempts
from api.index import app, _touched
D='a'*22
H={'X-Device-Id':D}
class Ready(FakeSupabase):
 def __init__(self,device_id=None):super().__init__();self.device_id=device_id
 async def __call__(self,method,path,**kw):
  r=await super().__call__(method,path,**kw)
  if method=='GET' and path=='/rest/v1/jobs':return [{'video_id':'QfzmglQwSCk','title':'t','artist':'a','duration':1,'source_codec':'aac','device_id':self.device_id}]
  return r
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
  for q,h,want in (('?device=legacy',H,'legacy'),('',H,D),('?device='+D,{},D),('',{},'legacy')):
   fake=FakeSupabase()
   with patch('api.index.sb',fake):self.assertEqual(self.c.get('/api/library'+q,headers=h).status_code,200)
   gets=[c[2]['params'] for c in fake.calls if c[0]=='GET']
   self.assertEqual(len(gets),2);self.assertTrue(all(p['device_id']=='eq.'+want for p in gets))
  with patch('api.index.sb',FakeSupabase()):self.assertEqual(self.c.get('/api/library?device=bad').status_code,400)
 def test_received_writes_to_receiver(self):
  fake=Ready(D)
  with patch('api.index.sb',fake):self.assertEqual(self.c.post(f'/api/jobs/{JOB}/received',headers=H).status_code,200)
  self.assertEqual(self.posts(fake,'/rest/v1/library_tracks')[0]['json']['device_id'],D)
  sel=[c[2] for c in fake.calls if c[:2]==('GET','/rest/v1/jobs')][0]['params']['select']
  self.assertIn('device_id',sel)
 def test_received_legacy_job_backs_up_to_receiver(self):
  fake=Ready(None)
  with patch('api.index.sb',fake):self.assertEqual(self.c.post(f'/api/jobs/{JOB}/received',headers=H).status_code,200)
  self.assertEqual(self.posts(fake,'/rest/v1/library_tracks')[0]['json']['device_id'],D)
 def test_device_touch_throttled(self):
  fake=FakeSupabase()
  with patch('api.index.sb',fake):
   for _ in range(3):self.c.get('/api/library',headers=H)
  touch=self.posts(fake,'/rest/v1/devices')
  self.assertEqual(len(touch),1);self.assertEqual(touch[0]['json'],{'id':D,'last_seen':'now'})
if __name__=='__main__':unittest.main()
