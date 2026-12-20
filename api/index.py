"""Vercel Python Function + local Uvicorn entrypoint."""
import asyncio, contextlib, contextvars, hashlib, hmac, json, os, re, secrets, signal, sys, time
from pathlib import Path
from datetime import datetime, timezone
from urllib.parse import parse_qs, urlparse
from fastapi import FastAPI, HTTPException, Request, Response, Depends
from fastapi.responses import StreamingResponse
from typing import Any, Literal
import httpx
from pydantic import BaseModel, Field, field_validator
from argon2 import PasswordHasher
from argon2.exceptions import VerificationError, InvalidHashError
from dotenv import load_dotenv
load_dotenv('.env.local')
app=FastAPI(docs_url=None,redoc_url=None,openapi_url=None)
TTL=30*24*60*60
RENEW_AFTER=24*60*60
COOKIE='soriham_session'
ROOT=Path(__file__).resolve().parent.parent/'backend'

class Login(BaseModel): password:str=Field(min_length=1,max_length=1024)
class Search(BaseModel):
    query:str=Field(min_length=1,max_length=200)
    sort:Literal['relevance','date','views']='relevance'
    limit:Literal[20,40,60]=20
class JobIn(BaseModel):
    url:str=Field(max_length=2048)
    title:str=Field(default='',max_length=300)
    artist:str=Field(default='',max_length=200)
    duration:int=Field(default=0,ge=0,le=86400)
    thumbnail:str|None=Field(default=None,max_length=2048)
class Progress(BaseModel):
    stage:str=Field(max_length=40)
    percent:int|None=Field(default=None,ge=0,le=100)
class Complete(BaseModel):
    title:str=Field(max_length=300)
    artist:str=Field(max_length=200)
    duration:int=Field(ge=0,le=86400)
    source_codec:str|None=Field(default=None,max_length=20)
    peaks:list[int]|None=Field(default=None,max_length=1000)
class Fail(BaseModel): error:str=Field(max_length=500)
VIDEO_ID=r'^[A-Za-z0-9_-]{11}$'
class LibTrack(BaseModel):
    video_id:str=Field(pattern=VIDEO_ID)
    title:str=Field(max_length=300)
    artist:str=Field(max_length=200)
    duration:int=Field(ge=0,le=86400)
    codec:str|None=Field(default=None,max_length=20)
    trim_start:float|None=Field(default=None,ge=0,le=86400)
    trim_end:float|None=Field(default=None,gt=0,le=86400)
PLAYLIST_ID=r'^[A-Za-z0-9_-]{1,64}$'
class LibPlaylist(BaseModel):
    id:str=Field(pattern=PLAYLIST_ID)
    name:str=Field(max_length=100)
    tracks:list[str]=Field(max_length=5000)
class LibSync(BaseModel):
    tracks:list[LibTrack]=Field(default=[],max_length=2000)
    delete_tracks:list[str]=Field(default=[],max_length=2000)
    playlists:list[LibPlaylist]=Field(default=[],max_length=200)
    delete_playlists:list[str]=Field(default=[],max_length=200)
class Uploads(BaseModel):
    parts:int=Field(ge=1,le=40)
    size:int=Field(ge=1)

def configured():
    if not os.getenv('APP_PASSWORD_HASH') or len(os.getenv('SESSION_SECRET',''))<32: raise HTTPException(503,'서버 비밀번호 설정이 필요합니다.')

def signature(value):
    return hmac.new(os.environ['SESSION_SECRET'].encode(),(value+os.environ['APP_PASSWORD_HASH']).encode(),hashlib.sha256).hexdigest()

def session_cookie_args():
    return dict(max_age=TTL,httponly=True,secure=os.getenv('COOKIE_SECURE','true').lower()!='false',samesite='strict',path='/')

def issue_session():
    expiry=int(time.time())+TTL; value=f'{expiry}.{secrets.token_hex(16)}'
    return value+'.'+signature(value)

def auth(request:Request):
    configured()
    try:
        token=request.cookies.get(COOKIE,''); expiry,nonce,sig=token.split('.')
        value=expiry+'.'+nonce
        if int(expiry)<=time.time() or int(expiry)>time.time()+TTL+60 or not hmac.compare_digest(signature(value),sig): raise ValueError()
    except (ValueError,TypeError): raise HTTPException(401,'다시 로그인해 주세요.')
    # Sliding expiry: at most one renewal a day. The middleware attaches the cookie to whatever response the endpoint returns.
    if int(expiry)-time.time()<TTL-RENEW_AFTER:
        request.state.renewed_session=issue_session()
    # Always the ORIGINAL token: it is the stable rate-limit key even if the client ignores Set-Cookie.
    return token

def canonical_url(value):
    try:
        u=urlparse(value)
        if u.scheme!='https' or u.username or u.password or u.port not in (None,443): raise ValueError()
        host=(u.hostname or '').lower()
        if host=='youtu.be': video=u.path.strip('/')
        elif host in ('youtube.com','www.youtube.com','m.youtube.com','music.youtube.com'):
            if u.path=='/watch': video=parse_qs(u.query).get('v',[''])[0]
            elif re.fullmatch(r'/(shorts|live|embed)/[\w-]{11}/?',u.path): video=u.path.strip('/').split('/')[1]
            else: raise ValueError()
        else: raise ValueError()
        if not re.fullmatch(r'[A-Za-z0-9_-]{11}',video): raise ValueError()
        return 'https://www.youtube.com/watch?v='+video
    except ValueError: raise HTTPException(400,'올바른 YouTube 영상 URL을 입력해 주세요.')

@app.middleware('http')
async def protection(request:Request,call_next):
    if request.method in ('POST','PUT','PATCH'):
        origin=request.headers.get('origin')
        # Explicit trusted origin is required in production. Browser requests always send Origin.
        expected=os.getenv('APP_ORIGIN')
        if origin and origin!=(expected or str(request.base_url).rstrip('/')): return Response(status_code=403)
        # Library sync sends the whole list once on first backup; everything else is tiny.
        limit=512*1024 if request.url.path=='/api/library/sync' else 128*1024 if request.url.path=='/api/debug/playback' else 8192
        length=request.headers.get('content-length')
        if length is not None:
            if not length.isascii() or not length.isdigit(): return Response(status_code=400)
            if int(length)>limit: return Response(status_code=413)
        else:
            # No Content-Length (chunked): count the real bytes, never trust the header's absence.
            chunks=[];total=0
            async for chunk in request.stream():
                total+=len(chunk)
                if total>limit: return Response(status_code=413)
                chunks.append(chunk)
            request._body=b''.join(chunks)
    response=await call_next(request)
    renewed=getattr(request.state,'renewed_session',None)
    if renewed and not any(h.startswith(COOKIE+'=') for h in response.headers.getlist('set-cookie')): response.set_cookie(COOKIE,renewed,**session_cookie_args())
    response.headers['Cache-Control']='no-store'
    response.headers['X-Content-Type-Options']='nosniff'
    return response

# Per-instance throttling; production adds Vercel Firewall rate limits.
_attempts={}
def rate(key,limit,period=60):
    now=time.monotonic()
    if len(_attempts)>2048:
        for k in list(_attempts):
            if now-_attempts[k][0]>period: _attempts.pop(k,None)
    start,count=_attempts.get(key,(now,0))
    if now-start>period: start,count=now,0
    if count>=limit: raise HTTPException(429,'잠시 후 다시 시도해 주세요.')
    _attempts[key]=(start,count+1)

# X-Device-Id picks the library; none means the pre-device behaviour. last_seen is touched at most every 10 minutes per device.
# The device id is a bearer credential for that device's backup: whoever knows it can read and write it. Treat it as secret as the
# recovery code: no API lists or returns ids (only adopt, to a code holder), and it must never be pasted into logs, chats or URLs.
DEVICE_ID=r'^[A-Za-z0-9_-]{22}$'
_touched={}
async def device(request:Request):
    dev=request.headers.get('x-device-id')
    if dev is None: return None
    if not re.fullmatch(DEVICE_ID,dev): raise HTTPException(400,'잘못된 기기 번호입니다.')
    now=time.monotonic()
    if now-_touched.get(dev,-1e9)>600:
        try:
            await sb('POST','/rest/v1/devices',json={'id':dev,'last_seen':'now'},headers={'Prefer':'resolution=merge-duplicates'})
            if len(_touched)>2048:
                for k in list(_touched):
                    if now-_touched[k]>600: _touched.pop(k,None)
            _touched[dev]=now   # only after a success: a failed touch is retried by the next request
        except Exception: pass  # last_seen is best-effort; the request's own queries report real outages
    return dev
def backup_key(dev): return dev or 'legacy'

def client_ip(request):
    """Caller IP for rate limits: Vercel's own headers first (not client-settable), then proxies, then the socket."""
    h=request.headers
    for name in ('x-vercel-forwarded-for','x-real-ip'):
        v=(h.get(name) or '').strip()
        if v: return v.split(',')[0].strip()
    v=(h.get('x-forwarded-for') or '').split(',')[0].strip()
    if v: return v
    return request.client.host if request.client else 'unknown'

@app.post('/api/auth/login')
async def login(body:Login,request:Request,response:Response):
    configured(); rate('login:'+client_ip(request),5,60)
    try: await asyncio.to_thread(PasswordHasher().verify,os.environ['APP_PASSWORD_HASH'],body.password)
    except (VerificationError,InvalidHashError): raise HTTPException(401,'비밀번호를 확인해 주세요.')
    token=issue_session()
    response.set_cookie(COOKIE,token,**session_cookie_args())
    return {'authenticated':True,'expires':int(token.split('.')[0])}

@app.get('/api/auth/session')
async def session(request:Request,token=Depends(auth)):
    return {'authenticated':True,'expires':int((getattr(request.state,'renewed_session',None) or token).split('.')[0])}

@app.post('/api/auth/logout')
async def logout(response:Response):
    response.delete_cookie(COOKIE,path='/');return {'ok':True}

@app.get('/api/health')
async def health(token=Depends(auth)):
    import yt_dlp.version
    storage=True
    try: seen=await agent_seen()
    except HTTPException as e:
        print('health: storage unavailable',e.status_code,file=sys.stderr,flush=True); seen=None; storage=False
    online=is_online(seen)
    return {'yt_dlp':yt_dlp.version.__version__,'agent_online':online,'agent_last_seen':seen,'configured':True,'storage':storage}

async def spawn(*args):
    return await asyncio.create_subprocess_exec(sys.executable,str(ROOT/'worker.py'),*args,stdout=asyncio.subprocess.PIPE,stderr=None,start_new_session=os.name!='nt',env={**os.environ,'PYTHONPATH':os.pathsep.join([str(ROOT.parent),*[p for p in sys.path if p]])})

async def stop(proc):
    if proc.returncode is None:
        with contextlib.suppress(ProcessLookupError):
            if os.name!='nt': os.killpg(proc.pid,signal.SIGTERM)
            else: proc.terminate()
        try: await asyncio.wait_for(proc.wait(),2)
        except asyncio.TimeoutError:
            with contextlib.suppress(ProcessLookupError):
                if os.name!='nt': os.killpg(proc.pid,signal.SIGKILL)
                else: proc.kill()
            await proc.wait()

@app.post('/api/search')
async def search(body:Search,request:Request,token=Depends(auth)):
    rate('search:'+token,30)
    proc=await spawn('search',body.query.strip(),body.sort,str(body.limit))
    try:
        async with asyncio.timeout(45):
            task=asyncio.create_task(proc.communicate())
            try:
                while not task.done():
                    if await request.is_disconnected(): raise HTTPException(499,'검색을 취소했습니다.')
                    await asyncio.sleep(.2)
                stdout,_=await task
            finally:
                if not task.done(): task.cancel()
        if proc.returncode: raise HTTPException(502,'YouTube 검색에 실패했습니다. 서버 접근 제한 또는 네트워크 상태를 확인해 주세요.')
        return json.loads(stdout)['items']
    except TimeoutError: raise HTTPException(504,'검색 시간이 초과되었습니다.')
    finally: await stop(proc)

# ---------------------------------------------------------------------------
# Download queue. Windows PC agent does the YouTube work; Supabase holds the
# queue (jobs table) and the transient files (transfers bucket).
BUCKET='transfers'
JOB_FIELDS='id,video_id,title,artist,duration,thumbnail,status,progress,stage,error,created_at,ready_at,parts,size,source_codec,peaks,device_id'
AGENT_ONLINE=30
# Cleanup cron: how long each kind of row is kept (processing rows are left to claim_job).
READY_DAYS=7      # by ready_at: finished on the PC but never received by the phone
FAILED_DAYS=7     # by created_at
QUEUED_DAYS=30    # by created_at
LOG_DAYS=7        # playback_logs, by received_at
SIGN_BATCH=200
TRANSFER_BUDGET=900*1024*1024   # Supabase free plan Storage is 1GB; keep headroom for covers and metadata
CLAIM_MARGIN=100*1024*1024   # claim stops this far below the budget
BUDGET_FULL='서버 임시 공간이 가득 찼어요. iPhone에서 앱을 열어 받은 곡이 정리되면 이어서 처리돼요.'

def over_budget(used,size,budget=TRANSFER_BUDGET):
    """True when `size` more bytes would not fit next to the other jobs' `used` bytes. A file that is
    bigger than the whole budget on its own is let through (it could never fit, so it would wait forever)."""
    return size<=budget and used+size>budget

def supabase():
    url=os.getenv('SUPABASE_URL','').rstrip('/');key=os.getenv('SUPABASE_SECRET_KEY','')
    if not url or not key: raise HTTPException(503,'서버 저장소(Supabase) 설정이 필요합니다.')
    return httpx.AsyncClient(base_url=url,headers={'apikey':key,'Authorization':'Bearer '+key},timeout=15)

# One Supabase client shared by all sb() calls inside a `shared_client()` block (e.g. one /api/jobs request).
_shared=contextvars.ContextVar('sb_client',default=None)

@contextlib.asynccontextmanager
async def shared_client():
    async with supabase() as c:
        token=_shared.set(c)
        try: yield c
        finally: _shared.reset(token)

class SupabaseError(HTTPException):
    """A Supabase 4xx/5xx. `body` is Supabase's own error text (never sent to the client) so callers can map known errors."""
    def __init__(self,status,detail,body=''):
        super().__init__(status,detail);self.body=body

async def sb(method,path,**kw):
    try:
        c=_shared.get()
        if c is not None: r=await c.request(method,path,**kw)
        else:
            async with supabase() as c: r=await c.request(method,path,**kw)
    except httpx.HTTPError as e:
        print('supabase unreachable',method,path,type(e).__name__,file=sys.stderr,flush=True)
        raise HTTPException(503,'서버 저장소(Supabase)에 연결할 수 없어요. 잠시 후 다시 시도해 주세요.')
    if r.status_code>=400:
        print('supabase',method,path,r.status_code,r.text[:300],file=sys.stderr,flush=True)
        raise SupabaseError(502,'서버 저장소 요청에 실패했습니다.',r.text)
    return r.json() if r.content else None

def audio_paths(job_id,parts):
    # parts is None for jobs uploaded by an older agent as a single audio.m4a.
    return [f'{job_id}/audio.m4a'] if not parts else [f'{job_id}/audio.{i:03d}' for i in range(parts)]

def base(): return os.getenv('SUPABASE_URL','').rstrip('/')+'/storage/v1'

async def signed_downloads(paths):
    data=await sb('POST',f'/storage/v1/object/sign/{BUCKET}',json={'expiresIn':3600,'paths':paths})
    urls={d['path']:d.get('signedURL') for d in data}
    if any(not urls.get(p) for p in paths): raise HTTPException(502,'전송 파일을 찾을 수 없습니다.')
    return [base()+urls[p] for p in paths]

async def sign_many(paths):
    """{path: url or None}. One batched request; entries Supabase reports as errors (missing file) map to None."""
    out={}
    for i in range(0,len(paths),SIGN_BATCH):
        chunk=paths[i:i+SIGN_BATCH]
        data=await sb('POST',f'/storage/v1/object/sign/{BUCKET}',json={'expiresIn':3600,'paths':chunk})
        for d in data or []:
            if d.get('path') and d.get('signedURL') and not d.get('error'): out[d['path']]=base()+d['signedURL']
    return {p:out.get(p) for p in paths}

TRANSFER_MISSING='PC가 보낸 파일을 찾을 수 없어요. 취소 후 다시 저장해 주세요.'

async def signed_upload(path):
    data=await sb('POST',f'/storage/v1/object/upload/sign/{BUCKET}/{path}',headers={'x-upsert':'true'})
    return base()+data['url']

async def remove_files(job_ids):
    for j in job_ids:
        listed=await sb('POST',f'/storage/v1/object/list/{BUCKET}',json={'prefix':j+'/','limit':1000})
        paths=[f'{j}/{o["name"]}' for o in listed or []]
        if paths: await sb('DELETE',f'/storage/v1/object/{BUCKET}',json={'prefixes':paths})

async def remove_files_quietly(job_ids):
    # A leftover file is harmless (the row is gone); never let it fail the caller.
    try: await remove_files(job_ids)
    except Exception as e: print('remove_files failed',type(e).__name__,str(e)[:200],file=sys.stderr,flush=True)

def is_online(seen):
    return bool(seen) and time.time()-datetime.fromisoformat(seen).timestamp()<AGENT_ONLINE

def job_id(value):
    if not re.fullmatch(r'[0-9a-f-]{36}',value): raise HTTPException(404,'작업을 찾을 수 없습니다.')
    return value

async def agent_seen():
    rows=await sb('GET','/rest/v1/agents',params={'select':'last_seen','order':'last_seen.desc','limit':'1'})
    return rows[0]['last_seen'] if rows else None

@app.post('/api/jobs')
async def create_job(body:JobIn,token=Depends(auth),dev=Depends(device)):
    rate('jobs:'+token,60)
    video=canonical_url(body.url).rsplit('=',1)[1]
    existing=await sb('GET','/rest/v1/jobs',params={'select':JOB_FIELDS,'video_id':'eq.'+video,'status':'in.(queued,processing,ready)','device_id':'eq.'+dev if dev else 'is.null'})
    if existing: return existing[0]
    row={'video_id':video,'title':body.title or 'YouTube '+video,'artist':body.artist,'duration':body.duration,
         'thumbnail':f'https://i.ytimg.com/vi/{video}/hqdefault.jpg','device_id':dev}   # fixed host: the client's value is ignored
    rows=await sb('POST','/rest/v1/jobs',params={'select':JOB_FIELDS},json=row,headers={'Prefer':'return=representation'})
    return rows[0]

@app.get('/api/jobs')
async def list_jobs(token=Depends(auth),dev=Depends(device)):
    # Only this device's own requests. A pre-device request (old app version, NULL) is left to old apps:
    # a new app taking it would store another person's song.
    mine={'device_id':'eq.'+dev if dev else 'is.null'}
    async with shared_client():
        rows=await sb('GET','/rest/v1/jobs',params={'select':JOB_FIELDS,'status':'in.(queued,processing,ready,failed)','order':'created_at.asc',**mine})
        ready=[r for r in rows if r['status']=='ready']
        paths=[p for r in ready for p in [*audio_paths(r['id'],r['parts']),r['id']+'/cover.jpg']]
        urls=await sign_many(paths) if paths else {}
        for row in ready:
            # One row with a missing file must not hide the others: it gets transfer_error and no URLs.
            audio=[urls.get(p) for p in audio_paths(row['id'],row['parts'])]
            if all(audio):
                row['audio_urls']=audio;row['cover_url']=urls.get(row['id']+'/cover.jpg')
            else:
                row['audio_urls']=[];row['cover_url']=None;row['transfer_error']=TRANSFER_MISSING
        seen=await agent_seen()
        return {'jobs':rows,'agent':{'online':is_online(seen),'last_seen':seen}}

async def own_job(id,dev):
    # A missing row stays a no-op (idempotent); a row of another device is refused. NULL rows are only for apps without a device id.
    rows=await sb('GET','/rest/v1/jobs',params={'select':'device_id','id':'eq.'+id})
    if rows and rows[0].get('device_id')!=dev: raise HTTPException(404,'다른 기기의 요청이에요.')

@app.post('/api/jobs/{id}/received')
async def received(id:str,token=Depends(auth),dev=Depends(device)):
    id=job_id(id)
    # One lookup serves the ownership check and the backup row (status is checked here, not in the query).
    rows=await sb('GET','/rest/v1/jobs',params={'select':'video_id,title,artist,duration,source_codec,device_id,status','id':'eq.'+id})
    j=rows[0] if rows else None
    if j and j.get('device_id')!=dev: raise HTTPException(404,'다른 기기의 요청이에요.')
    if j and j.get('status')=='ready':
        # Text-only library backup; keep an existing row so titles edited on the phone survive a restore.
        await sb('POST','/rest/v1/library_tracks',json={'device_id':backup_key(dev),'video_id':j['video_id'],'title':j['title'],'artist':j['artist'],'duration':j['duration'],'codec':j['source_codec']},
                 headers={'Prefer':'resolution=ignore-duplicates'})
    # The audio is on the phone now. Delete the row first: if that fails nothing is lost and the
    # phone retries; a leftover file is only garbage (a ready row without its file would not be).
    await sb('DELETE','/rest/v1/jobs',params={'id':'eq.'+id,'status':'eq.ready'})
    await remove_files_quietly([id])
    return {'ok':True}

@app.post('/api/jobs/{id}/retry')
async def retry(id:str,token=Depends(auth),dev=Depends(device)):
    id=job_id(id)
    await own_job(id,dev)
    await sb('PATCH','/rest/v1/jobs',params={'id':'eq.'+id,'status':'eq.failed'},json={'status':'queued','error':None,'progress':None,'stage':None})
    return {'ok':True}

@app.delete('/api/jobs/{id}')
async def cancel_job(id:str,token=Depends(auth),dev=Depends(device)):
    id=job_id(id)
    await own_job(id,dev)
    await sb('DELETE','/rest/v1/jobs',params={'id':'eq.'+id})
    await remove_files([id])
    return {'ok':True}

def agent(request:Request):
    expected=os.getenv('AGENT_TOKEN','')
    given=request.headers.get('authorization','').removeprefix('Bearer ')
    if len(expected)<32 or not hmac.compare_digest(given.encode(),expected.encode()): raise HTTPException(401,'에이전트 인증 실패')

def agent_name(request):
    return re.sub(r'[^\w.-]','',request.headers.get('x-agent-name','pc'))[:40] or 'pc'

async def touch_agent(request):
    await sb('POST','/rest/v1/agents',json={'id':agent_name(request),'last_seen':'now'},headers={'Prefer':'resolution=merge-duplicates'})

async def agent_job(id,status='processing'):
    rows=await sb('GET','/rest/v1/jobs',params={'select':'id,title,device_id','id':'eq.'+job_id(id),'status':'eq.'+status})
    if not rows: raise HTTPException(409,'이미 취소되었거나 처리 중이 아닌 작업입니다.')
    return rows[0]

@app.post('/api/agent/claim')
async def claim(request:Request,_=Depends(agent)):
    await touch_agent(request)   # idle polling keeps the PC "online" too
    # Do not hand out work while the temporary space is (nearly) full: the upload would only be refused (507).
    # Processing rows older than claim_job's 15-minute reclaim (updated_at) are stale and not counted.
    fresh=datetime.fromtimestamp(time.time()-15*60,timezone.utc).isoformat()
    held=await sb('GET','/rest/v1/jobs',params={'select':'id,size','size':'not.is.null','or':f'(status.eq.ready,and(status.eq.processing,updated_at.gte.{fresh}))'})
    if sum(int(r.get('size') or 0) for r in held or [])>=TRANSFER_BUDGET-CLAIM_MARGIN: return {'job':None}
    rows=await sb('POST','/rest/v1/rpc/claim_job',json={'agent':agent_name(request)})
    if not rows: return {'job':None}
    job=rows[0]
    out={k:job[k] for k in ('id','video_id','title','artist','duration','thumbnail')}|{'url':'https://www.youtube.com/watch?v='+job['video_id']}
    if request.headers.get('x-agent-version')!='2':
        # Older agents upload one audio.m4a straight after claiming.
        out['upload']={'audio':await signed_upload(job['id']+'/audio.m4a'),'cover':await signed_upload(job['id']+'/cover.jpg')}
    return {'job':out}

@app.post('/api/agent/jobs/{id}/uploads')
async def agent_uploads(request:Request,id:str,body:Uploads,_=Depends(agent)):
    await agent_job(id);await touch_agent(request)
    others=await sb('GET','/rest/v1/jobs',params={'select':'id,size','status':'in.(ready,processing)','size':'not.is.null','id':'neq.'+id})
    used=sum(int(r.get('size') or 0) for r in others or [])
    if over_budget(used,body.size): raise HTTPException(507,BUDGET_FULL)
    await sb('PATCH','/rest/v1/jobs',params={'id':'eq.'+id,'status':'eq.processing'},json={'parts':body.parts,'size':body.size,'updated_at':'now'})
    return {'audio':[await signed_upload(p) for p in audio_paths(id,body.parts)],'cover':await signed_upload(id+'/cover.jpg')}

@app.post('/api/agent/jobs/{id}/progress')
async def agent_progress(request:Request,id:str,body:Progress,_=Depends(agent)):
    await agent_job(id);await touch_agent(request)
    await sb('PATCH','/rest/v1/jobs',params={'id':'eq.'+id,'status':'eq.processing'},json={'stage':body.stage,'progress':body.percent,'updated_at':'now'})
    return {'ok':True}

@app.post('/api/agent/jobs/{id}/complete')
async def agent_complete(request:Request,id:str,body:Complete,_=Depends(agent)):
    job=await agent_job(id);await touch_agent(request)
    await sb('PATCH','/rest/v1/jobs',params={'id':'eq.'+id,'status':'eq.processing'},json={'status':'ready','title':body.title,'artist':body.artist,'duration':body.duration,'source_codec':body.source_codec,'peaks':[max(0,min(100,v)) for v in body.peaks] if body.peaks else None,'stage':'전송 대기','progress':100,'ready_at':'now'})
    await notify({'title':'저장 준비 완료','body':f'{body.title} · Tunely를 열면 보관함에 담아요.','tag':id},job.get('device_id'))
    return {'ok':True}

@app.post('/api/agent/jobs/{id}/requeue')
async def agent_requeue(request:Request,id:str,_=Depends(agent)):
    # Used after the agent upgrades yt-dlp mid-run: try this song again with the new version.
    await agent_job(id);await touch_agent(request)
    await sb('PATCH','/rest/v1/jobs',params={'id':'eq.'+id,'status':'eq.processing'},json={'status':'queued','progress':None,'stage':None})
    return {'ok':True}

@app.post('/api/agent/jobs/{id}/fail')
async def agent_fail(request:Request,id:str,body:Fail,_=Depends(agent)):
    job=await agent_job(id);await touch_agent(request)
    await sb('PATCH','/rest/v1/jobs',params={'id':'eq.'+id,'status':'eq.processing'},json={'status':'failed','error':re.sub(r'\S*\?token=\S+','[URL]',body.error),'stage':None})
    await remove_files([id])
    await notify({'title':'저장 실패','body':f'{job.get("title") or "곡"} · 앱에서 다시 시도할 수 있어요.','tag':id},job.get('device_id'))
    return {'ok':True}

UUID_RE=re.compile(r'[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}')

async def remove_orphan_folders():
    """Delete transfers/<job id>/ folders whose job row no longer exists. Only UUID-named folders; failures are logged."""
    removed=0
    try:
        folders=[];offset=0
        while offset<20000:
            page=await sb('POST',f'/storage/v1/object/list/{BUCKET}',json={'prefix':'','limit':1000,'offset':offset}) or []
            folders+=[o['name'] for o in page if isinstance(o.get('name'),str) and UUID_RE.fullmatch(o['name'])]
            if len(page)<1000: break
            offset+=1000
        for i in range(0,len(folders),50):
            batch=folders[i:i+50]
            rows=await sb('GET','/rest/v1/jobs',params={'select':'id','id':'in.('+','.join(batch)+')'})
            alive={r['id'] for r in rows or []}
            gone=[f for f in batch if f not in alive]
            if gone:
                await remove_files(gone);removed+=len(gone)
    except Exception as e: print('cleanup: orphan folders not cleaned',type(e).__name__,str(e)[:200],file=sys.stderr,flush=True)
    return removed

DEVICE_IDLE_DAYS=30
async def remove_idle_devices(cutoff):
    """Delete devices rows that nothing refers to: no backup rows, no requests, unseen since cutoff. Backup rows are never touched."""
    removed=0
    try:
        after=''   # keyset paging by id: stays correct while rows are deleted, and kept devices are not read again
        while True:
            params={'select':'id','last_seen':'lt.'+cutoff,'order':'id.asc','limit':str(PAGE)}
            if after: params['id']='gt.'+after
            stale=[r['id'] for r in await sb('GET','/rest/v1/devices',params=params) or []]
            for i in range(0,len(stale),50):
                batch=stale[i:i+50];ids='in.('+','.join(batch)+')'
                used={r['device_id'] for r in await sb('GET','/rest/v1/library_device_counts',params={'select':'device_id','device_id':ids}) or []}
                used|={r['device_id'] for r in await sb('GET','/rest/v1/jobs',params={'select':'device_id','device_id':ids}) or []}
                free=[d for d in batch if d not in used]
                if not free: continue
                # last_seen is checked again here: a device that opened the app since the read above stays.
                gone=await sb('DELETE','/rest/v1/devices',params={'id':'in.('+','.join(free)+')','last_seen':'lt.'+cutoff,'select':'id'},headers={'Prefer':'return=representation'})
                removed+=len(gone or [])
            if len(stale)<PAGE: break
            after=stale[-1]
    except Exception as e: print('cleanup: devices not cleaned',type(e).__name__,str(e)[:200],file=sys.stderr,flush=True)
    return removed

@app.get('/api/cron/cleanup')
async def cleanup(request:Request):
    secret=os.getenv('CRON_SECRET','')
    if len(secret)<16 or not hmac.compare_digest(request.headers.get('authorization','').encode(),('Bearer '+secret).encode()): raise HTTPException(401)
    def before(days): return datetime.fromtimestamp(time.time()-days*86400,timezone.utc).isoformat()
    rules=[('ready','ready_at',before(READY_DAYS)),('failed','created_at',before(FAILED_DAYS)),('queued','created_at',before(QUEUED_DAYS))]
    deleted=0;errors=0;seen=set()
    for status,column,cutoff in rules:   # processing rows are never touched (claim_job reclaims them)
        old=await sb('GET','/rest/v1/jobs',params={'select':'id','status':'eq.'+status,column:'lt.'+cutoff})
        ids=[r['id'] for r in old or [] if r['id'] not in seen]
        seen.update(ids)
        for i in range(0,len(ids),50):
            batch=ids[i:i+50]
            try: gone=await sb('DELETE','/rest/v1/jobs',params={'id':'in.('+','.join(batch)+')','status':'eq.'+status,'select':'id'},headers={'Prefer':'return=representation'})
            except HTTPException:
                errors+=len(batch);continue   # keep the files; the next run retries
            gone=[r['id'] for r in gone or []]   # only rows really deleted (a retried/changed row is skipped)
            deleted+=len(gone)
            if gone: await remove_files_quietly(gone)
    orphans=await remove_orphan_folders()
    devices_removed=await remove_idle_devices(before(DEVICE_IDLE_DAYS))
    logs=True
    try: await sb('DELETE','/rest/v1/playback_logs',params={'received_at':'lt.'+before(LOG_DAYS)})
    except HTTPException as e:
        logs=False;print('cleanup: playback_logs not cleaned',e.status_code,file=sys.stderr,flush=True)
    return {'deleted':deleted,'errors':errors,'logs_cleaned':logs,'orphans_removed':orphans,'devices_removed':devices_removed}

# ---------------------------------------------------------------------------
# Library backup: titles, artists and playlists only (never audio), so the
# library can be re-requested after the phone loses its app data.
PAGE=1000  # Supabase caps one response at max-rows (1000 by default)
async def sb_pages(path,params):
    out=[]
    while True:
        rows=await sb('GET',path,params={**params,'limit':str(PAGE),'offset':str(len(out))}) or []
        out+=rows
        if len(rows)<PAGE: return out

@app.get('/api/library')
async def library(request:Request,token=Depends(auth),dev=Depends(device),device:str|None=None,code:str|None=None):
    # Own library, the pre-device backup, or (with the recovery code) another device's. Another device's number alone opens nothing.
    if code is not None: key='eq.'+(await device_by_code(token,code,request))['id']
    elif device is None: key='eq.'+backup_key(dev)
    elif device=='legacy' or (dev and device==dev): key='eq.'+device
    else: raise HTTPException(400,'잘못된 기기 번호입니다.')
    tracks=await sb_pages('/rest/v1/library_tracks',{'select':'video_id,title,artist,duration,codec,trim_start,trim_end,added_at','device_id':key,'order':'added_at.asc,video_id.asc'})
    playlists=await sb_pages('/rest/v1/library_playlists',{'select':'id,name,tracks,updated_at','device_id':key,'order':'updated_at.asc,id.asc'})
    return {'tracks':tracks,'playlists':playlists}

def in_list(values):
    return 'in.('+','.join('"'+v.replace('\\','\\\\').replace('"','\\"')+'"' for v in values)+')'

@app.post('/api/library/sync')
async def library_sync(body:LibSync,token=Depends(auth),dev=Depends(device)):
    rate('library:'+token,120)
    for t in body.delete_tracks:
        if not re.fullmatch(VIDEO_ID,t): raise HTTPException(400,'잘못된 곡 ID입니다.')
    for p in body.delete_playlists:
        if not re.fullmatch(PLAYLIST_ID,p): raise HTTPException(400,'잘못된 재생목록 ID입니다.')
    merge={'Prefer':'resolution=merge-duplicates'}
    # Only fields the client really sent are written (an omitted field keeps its stored value);
    # PostgREST needs identical keys per batch, so rows are grouped by their key set.
    key=backup_key(dev);groups={}
    for t in body.tracks:
        row={'device_id':key,**t.model_dump(exclude_unset=True)};groups.setdefault(tuple(sorted(row)),[]).append(row)
    for rows in groups.values(): await sb('POST','/rest/v1/library_tracks',json=rows,headers=merge)
    if body.playlists: await sb('POST','/rest/v1/library_playlists',json=[{'device_id':key,**p.model_dump()} for p in body.playlists],headers=merge)
    for i in range(0,len(body.delete_tracks),100):
        await sb('DELETE','/rest/v1/library_tracks',params={'device_id':'eq.'+key,'video_id':in_list(body.delete_tracks[i:i+100])})
    for i in range(0,len(body.delete_playlists),100):
        await sb('DELETE','/rest/v1/library_playlists',params={'device_id':'eq.'+key,'id':in_list(body.delete_playlists[i:i+100])})
    return {'ok':True}

# ---------------------------------------------------------------------------
# Devices: one library per device. Listing, renaming, deleting and adopting (restore onto another device's library).
class DeviceName(BaseModel):
    name:str=Field(min_length=1,max_length=40)
    @field_validator('name',mode='before')
    @classmethod
    def strip(cls,v): return v.strip() if isinstance(v,str) else v
class CodeIn(BaseModel): code:str=Field(max_length=64)

# Recovery code: 8 characters without 0/O/1/I/L; typed input is upper-cased and stripped of '-' and spaces.
CODE_CHARS='23456789ABCDEFGHJKMNPQRSTUVWXYZ'
def normalize_code(s:str)->str|None:
    c=re.sub(r'[-\s]','',s).upper()
    return c if len(c)==8 and all(ch in CODE_CHARS for ch in c) else None

def own_device(dev):
    if dev is None: raise HTTPException(400,'기기 번호가 필요합니다.')
    return dev

async def device_by_code(token,raw,request):
    """The devices row (id,name,last_seen) for a recovery code, or 404. All code guessing shares one throttle, per session and per caller IP
    (in-memory per instance: the cross-instance limit is a Vercel Firewall rule, see README)."""
    rate('code:'+token,10)
    rate('code-ip:'+client_ip(request),20)
    code=normalize_code(raw)
    rows=await sb('GET','/rest/v1/devices',params={'select':'id,name,last_seen','code':'eq.'+code,'limit':'1'}) if code else None
    if not rows: raise HTTPException(404,'복구 코드가 맞지 않아요.')
    return rows[0]

async def backup_counts(ids):
    n=await sb('GET','/rest/v1/library_device_counts',params={'select':'device_id,tracks,playlists','device_id':'in.('+','.join(ids)+')'}) or []
    return {r['device_id']:(r['tracks'],r['playlists']) for r in n}

@app.get('/api/devices')
async def devices(token=Depends(auth),dev=Depends(device)):
    # Only this device and the pre-device backup; other devices are reachable only by their code.
    rate('devices:'+token,30)
    ids=['legacy']+([dev] if dev else [])
    counts=await backup_counts(ids)
    me=None
    if dev:
        q={'select':'name,code,last_seen','id':'eq.'+dev,'limit':'1'}
        rows=await sb('GET','/rest/v1/devices',params=q)
        if not rows:   # the touch in device() failed or was cleaned up: create the row now (the code comes from the column default)
            await sb('POST','/rest/v1/devices',json={'id':dev,'last_seen':'now'},headers={'Prefer':'resolution=merge-duplicates'})
            rows=await sb('GET','/rest/v1/devices',params=q)
        if rows:
            t,p=counts.get(dev,(0,0));me={'name':rows[0]['name'],'code':rows[0]['code'],'tracks':t,'playlists':p,'last_seen':rows[0]['last_seen']}
    t,p=counts.get('legacy',(0,0))
    leg={'tracks':t,'playlists':p} if t or p else None
    # Compatibility for a phone still on the previous frontend, which reads `devices`: only this device and legacy, never another device.
    # TODO remove after 2027-02-01, once cached old bundles are gone. The current frontend ignores it.
    old=([{'id':dev,'name':me['name'],'tracks':me['tracks'],'playlists':me['playlists'],'last_seen':me['last_seen'],'current':True}] if me else [])
    if leg: old.append({'id':'legacy','name':'','tracks':t,'playlists':p,'last_seen':None,'current':False})
    return {'device':me,'legacy':leg,'devices':old}

@app.post('/api/devices/lookup')
async def lookup_device(body:CodeIn,request:Request,token=Depends(auth)):
    row=await device_by_code(token,body.code,request)
    t,p=(await backup_counts([row['id']])).get(row['id'],(0,0))
    return {'name':row['name'],'tracks':t,'playlists':p,'last_seen':row['last_seen']}

@app.put('/api/devices/me')
async def rename_device(body:DeviceName,token=Depends(auth),dev=Depends(device)):
    rate('devices:'+token,30)
    own_device(dev)
    await sb('POST','/rest/v1/devices',json={'id':dev,'name':body.name},headers={'Prefer':'resolution=merge-duplicates'})
    return {'id':dev,'name':body.name}

@app.post('/api/devices/adopt')
async def adopt_device(body:CodeIn,request:Request,token=Depends(auth),dev=Depends(device)):
    own_device(dev)
    row=await device_by_code(token,body.code,request)
    if row['id']==dev: raise HTTPException(400,'지금 쓰는 기기의 코드예요.')
    # One database transaction (see adopt_device in supabase/2026-12-14-per-device.sql): a refused adopt changes nothing.
    try: name=await sb('POST','/rest/v1/rpc/adopt_device',json={'cur':dev,'target':row['id']})
    except SupabaseError as e:
        if 'has_backup' in e.body: raise HTTPException(409,'이 기기에 이미 백업이 있어요.')
        if 'no_target' in e.body: raise HTTPException(404,'기기를 찾을 수 없어요.')
        raise HTTPException(502,'기기를 이어받지 못했어요. 잠시 후 다시 시도해 주세요. 백업은 바뀌지 않았어요.')
    return {'id':row['id'],'name':name or '','code':normalize_code(body.code)}

@app.delete('/api/devices/{id}')
async def delete_device(id:str,token=Depends(auth)):
    # Only the pre-device backup can be deleted; a device's backup is never deleted through the API.
    rate('devices:'+token,30)
    if id!='legacy': raise HTTPException(404,'기기를 찾을 수 없어요.')
    for t in ('library_tracks','library_playlists'): await sb('DELETE','/rest/v1/'+t,params={'device_id':'eq.legacy'})
    return {'ok':True}

# ---------------------------------------------------------------------------
# Web Push: tell the phone a song is ready. Only installed PWAs (iOS 16.4+) can subscribe.
class PushKeys(BaseModel):
    p256dh:str=Field(min_length=10,max_length=200)
    auth:str=Field(min_length=4,max_length=100)
class PushSub(BaseModel):
    endpoint:str=Field(max_length=1024)
    keys:PushKeys
class PushEndpoint(BaseModel): endpoint:str=Field(max_length=1024)

def push_ready():
    from backend import push
    if not push.configured(): raise HTTPException(503,'알림 설정(VAPID 키)이 필요합니다.')
    return push

@app.get('/api/push/key')
async def push_key(token=Depends(auth)):
    return {'key':push_ready().public_key()}

@app.post('/api/push/subscribe')
async def push_subscribe(body:PushSub,token=Depends(auth),dev=Depends(device)):
    push=push_ready()
    if not push.allowed_endpoint(body.endpoint): raise HTTPException(400,'지원하지 않는 알림 주소입니다.')
    await sb('POST','/rest/v1/push_subscriptions',json={'endpoint':body.endpoint,'p256dh':body.keys.p256dh,'auth':body.keys.auth,**({'device_id':dev} if dev else {})},headers={'Prefer':'resolution=merge-duplicates'})
    return {'ok':True}

@app.post('/api/push/unsubscribe')
async def push_unsubscribe(body:PushEndpoint,token=Depends(auth)):
    await sb('DELETE','/rest/v1/push_subscriptions',params={'endpoint':'eq.'+body.endpoint})
    return {'ok':True}

@app.post('/api/push/test')
async def push_test(token=Depends(auth),dev=Depends(device)):
    rate('push:'+token,5)
    sent=await notify({'title':'Tunely 알림','body':'알림이 잘 도착했어요.','tag':'test'},dev)
    if not sent: raise HTTPException(404,'알림을 받을 기기가 없습니다. 이 기기에서 알림을 다시 켜 주세요.')
    return {'sent':sent}

async def notify(message,device:str|None=None):
    """Send to the device's subscriptions (every one without a device); never fails the caller. Expired subscriptions are removed."""
    try:
        from backend import push
        if not push.configured(): return 0
        subs=await sb('GET','/rest/v1/push_subscriptions',params={'select':'endpoint,p256dh,auth',**({'device_id':'eq.'+device} if device else {})})
        subject=os.getenv('APP_ORIGIN') or 'https://tunely-play.vercel.app'
        import httpx
        sent=0
        async with httpx.AsyncClient(timeout=5) as c:
            for sub in subs:
                if not push.allowed_endpoint(sub['endpoint']): continue
                url,headers,body=push.request(sub,message,subject)
                try: r=await asyncio.wait_for(c.post(url,headers=headers,content=body),5)
                except (httpx.HTTPError,asyncio.TimeoutError) as e:
                    print('push error',type(e).__name__,file=sys.stderr,flush=True); continue
                if r.status_code in (403,404,410):   # 403: the VAPID key changed since this device subscribed
                    print('push: removing subscription',r.status_code,r.text[:200],file=sys.stderr,flush=True)
                    await sb('DELETE','/rest/v1/push_subscriptions',params={'endpoint':'eq.'+sub['endpoint']})
                elif r.status_code>=400: print('push',r.status_code,r.text[:200],file=sys.stderr,flush=True)
                else: sent+=1
        return sent
    except Exception as e:
        print('notify failed',type(e).__name__,str(e)[:200],file=sys.stderr,flush=True)
        return 0

# ---------------------------------------------------------------------------
# Temporary playback diagnostics (next track sometimes does not start on iPhone).
MAX_EVENTS=300;MAX_EVENT_KEYS=16;MAX_TEXT=200
class PlaybackLog(BaseModel):
    device:str=Field(default='',max_length=300)
    events:list[dict[str,Any]]=Field(max_length=MAX_EVENTS)

    @field_validator('events')
    @classmethod
    def clean(cls,events):
        # Keep each entry small and flat: at most 16 keys, text cut to 200 chars, only
        # text/number/bool/null values (nested values are dropped, not rejected, so a client
        # that sends something extra still gets its batch accepted).
        out=[]
        for e in events:
            row={}
            for k,v in e.items():
                if len(row)>=MAX_EVENT_KEYS: break
                if isinstance(v,str): row[str(k)[:40]]=v[:MAX_TEXT]
                elif v is None or isinstance(v,(bool,int,float)): row[str(k)[:40]]=v
            out.append(row)
        return out

@app.post('/api/debug/playback')
async def debug_playback(body:PlaybackLog,token=Depends(auth),dev=Depends(device)):
    rate('playlog:'+token,30)
    # Tell phones apart by a short hash: the id itself is a backup credential and must not reach logs.
    tag=f"d:{hashlib.sha256(dev.encode()).hexdigest()[:8]} " if dev else ''
    await sb('POST','/rest/v1/playback_logs',json={'device':tag+body.device,'events':body.events})
    return {'ok':True}
