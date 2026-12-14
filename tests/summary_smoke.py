"""Real Node/SQLite -> HTTP/FastAPI -> mock inference -> WhatsApp socket fixture.
Uses entirely synthetic messages. No live account or provider credentials required.
"""
import json, os, secrets, subprocess, tempfile, threading, time, urllib.request
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
ROOT=Path(__file__).resolve().parents[1]
calls=[]
class Provider(BaseHTTPRequestHandler):
    def log_message(self,*args): pass
    def do_POST(self):
        payload=json.loads(self.rfile.read(int(self.headers['Content-Length'])))
        content=payload['messages'][-1]['content'].split('\n/no_think')[0]
        data=json.loads(content)
        assert 'sender' not in content and '@g.us' not in content and '@lid' not in content
        calls.append(data)
        ids=[]
        for row in data['records']: ids.extend(row.get('evidence',[row.get('id')]))
        item={'category':'decision','text':'اتفقوا على لقاء الجمعة','evidence':ids[:3]}
        body=json.dumps({'choices':[{'message':{'content':json.dumps({'items':[item]},ensure_ascii=False)}}]}).encode()
        self.send_response(200);self.send_header('Content-Type','application/json');self.end_headers();self.wfile.write(body)
server=ThreadingHTTPServer(('127.0.0.1',0),Provider)
threading.Thread(target=server.serve_forever,daemon=True).start()
with tempfile.TemporaryDirectory() as tmp:
    env={**os.environ,'INTERNAL_TOKEN':secrets.token_hex(32),'ADMIN_TOKEN':secrets.token_hex(32),'SESSION_KEY':secrets.token_hex(32),'SESSION_DB':tmp+'/session.sqlite','LLM_PROVIDER':'openai-compatible','LLM_BASE_URL':f'http://127.0.0.1:{server.server_port}/v1','LLM_MODEL':'mock-only','LLM_API_KEY':'synthetic-test-key','SUMMARIES_ENABLED':'true','BACKEND_URL':'http://127.0.0.1:19300'}
    process=subprocess.Popen(['python','-m','uvicorn','backend.app:app','--port','19300','--no-access-log'],cwd=ROOT,env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
    try:
        for _ in range(100):
            try: urllib.request.urlopen('http://127.0.0.1:19300/healthz',timeout=1);break
            except OSError: time.sleep(.05)
        else: raise AssertionError('backend did not start')
        script=r'''
import assert from 'node:assert/strict';
import {Store} from './store.js';
import {SummaryStore} from './summary-store.js';
import {Summaries,summaryCall} from './summaries.js';
import {Enrollment} from './enrollment.js';
import {Limiter,hash} from './policy.js';
import {createHandler} from './handler.js';
const g='synthetic@g.us',sender='admin@lid',out=[];
const store=new Store(process.env.SESSION_DB,process.env.SESSION_KEY),archive=new SummaryStore(store);
const groups=new Set(),enrollment=new Enrollment(),limiter=new Limiter();
const service=new Summaries({archive,enrollment,groups,baseGroups:new Set(),limiter,enabled:true});
const current={user:{id:'bot@s.whatsapp.net'},groupMetadata:async()=>({participants:[{id:sender,admin:'admin'}]}),sendMessage:async(group,m)=>{out.push(m.text);return {key:{id:'sent-'+out.length}};}};
const event=(text,id)=>({type:'notify',messages:[{key:{remoteJid:g,id,participant:sender},messageTimestamp:Date.now()/1000,message:{conversation:text}}]});
const handler=createHandler({current,groups,store,limiter,active:()=>true,summaries:service,answer:async()=>{throw Error('ordinary model not expected');},summarize:payload=>summaryCall(process.env.BACKEND_URL,process.env.INTERNAL_TOKEN,payload)});
const {code}=service.start();await handler(event('/belong enroll '+code,'enroll'));
assert.equal(archive.state(g).enabled,0);
const consent=service.pending.get(hash(g));await handler(event('/belong consent '+consent.code,'consent'));
assert.equal(archive.state(g).enabled,1);
for(let i=0;i<501;i++)await handler(event('اتفقنا على لقاء يوم الجمعة وخطة نشاط الشبيبة '+i,'message-'+i));
assert.equal(archive.stats(g).count,501);
const before=out.length;await handler(event('/belong لخصلي اخر 500 رسالة','summary'));
assert.equal(out.length,before+1);assert.match(out.at(-1),/ملخص من 500/);assert.match(out.at(-1),/الجمعة/);
await handler(event('/belong summary unenroll','unenroll'));assert.equal(archive.state(g).enrolled,0);assert.equal(archive.stats(g).count,0);assert.equal(groups.has(g),false);
store.close();console.log('PASS: synthetic admin consent, 501 passive messages, real summary HTTP pipeline, 500-message hierarchy, scoped unenrollment/deletion.');
'''
        subprocess.run(['node','--input-type=module','-e',script],cwd=ROOT/'whatsapp-gateway',env=env,check=True,timeout=60)
        assert len(calls)>1, 'hierarchical inference did not execute'
        print(f'PASS: {len(calls)} bounded mock-inference requests; zero live WhatsApp/provider calls.')
    finally:
        process.terminate();process.wait(timeout=10);server.shutdown()
