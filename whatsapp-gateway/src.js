import makeWASocket,{DisconnectReason,fetchLatestBaileysVersion} from '@whiskeysockets/baileys';
import pino from 'pino';
import QRCode from 'qrcode';
import {createServer} from 'node:http';
import {timingSafeEqual} from 'node:crypto';
import {createHandler} from './handler.js';
import {Enrollment} from './enrollment.js';
import {Store} from './store.js';
import {SummaryStore} from './summary-store.js';
import {Summaries,summaryCall} from './summaries.js';
import {eligible,extract,hash,Limiter,backendCall,reconnectDelay} from './policy.js';
process.umask(0o077);
// Some protocol dependencies bypass pino and print cryptographic session objects.
// Service diagnostics use only the fixed structured log() events below.
for(const method of ['log','info','warn','error','debug','trace','dir'])console[method]=()=>{};
const env=process.env;
for(const k of ['INTERNAL_TOKEN','ADMIN_TOKEN'])if((env[k]||'').length<32)throw Error(k+' requires 32+ characters');
if(env.INTERNAL_TOKEN===env.ADMIN_TOKEN)throw Error('Use distinct tokens');
const groups=new Set((env.TEST_GROUP_IDS||'').split(',').filter(Boolean));
if(env.PRODUCTION_APPROVED==='true')for(const g of (env.PRODUCTION_GROUP_IDS||'').split(',').filter(Boolean))groups.add(g);
const store=new Store(env.SESSION_DB||'/state/session.sqlite',env.SESSION_KEY);
// Protocol logs are disabled: library logs can contain credentials, JIDs and messages.
const silent=pino({level:'silent'});
const log=event=>process.stdout.write(JSON.stringify({time:new Date().toISOString(),event})+'\n');
let pairingRequested=false;
let socket,qr=null,connected=false,stopped=false,attempt=0,timer;
let compatibleVersion;
const cleaner=setInterval(()=>store.clean(),60000);cleaner.unref();
const limiter=new Limiter();
const enrollment=new Enrollment();
const summaryEnrollment=new Enrollment();
const baseGroups=new Set(groups);
const summaryArchive=new SummaryStore(store,{retentionDays:env.SUMMARY_RETENTION_DAYS,maxPerGroup:env.SUMMARY_MAX_PER_GROUP});
const summaries=new Summaries({archive:summaryArchive,enrollment:summaryEnrollment,groups,baseGroups,limiter,enabled:env.SUMMARIES_ENABLED==='true',timeZone:env.SUMMARY_TIMEZONE||'Asia/Damascus',adminIds:(env.SUMMARY_ADMIN_IDS||'').split(',').filter(Boolean),limits:{user:Number(env.SUMMARY_USER_LIMIT||4),group:Number(env.SUMMARY_GROUP_LIMIT||8),daily:Number(env.SUMMARY_DAILY_LIMIT||100)}});
setInterval(()=>summaryArchive.clean(),60000).unref();
function authorized(req){const a=Buffer.from(req.headers.authorization||''),b=Buffer.from('Bearer '+env.ADMIN_TOKEN);return a.length===b.length&&timingSafeEqual(a,b);}
const inboundDiagnostics={events:0,notify:0,append:0,group:0,own:0,fresh:0,stale:0};
const server=createServer(async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(req.url==='/healthz'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({alive:true,connected,paused:store.paused()}));}
 if(!authorized(req)){res.writeHead(401);return res.end();}
if(req.method==='POST'&&req.url==='/diagnostics/release-buffer'){if(!connected||!socket?.ws?.isOpen){res.writeHead(409);return res.end();}const released=socket.ev.flush();res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({released,buffering:socket.ev.isBuffering()}));}
if(req.method==='GET'&&req.url==='/diagnostics/inbound'){res.writeHead(200,{'Content-Type':'application/json'});return res.end(JSON.stringify({...inboundDiagnostics,buffering:socket?.ev?.isBuffering?.()??null,socket_open:socket?.ws?.isOpen??null,account_suffix:socket?.user?.id?.split(':')[0]?.split('@')[0]?.slice(-4)||null}));}
 if(req.method==='POST'&&req.url==='/pair'){
  if(!store.paused()||!qr||!socket||connected||stopped||pairingRequested){res.writeHead(409);return res.end('Pairing session unavailable');}
  let number='';
  req.setTimeout(5000,()=>req.destroy());
  try{
   for await(const chunk of req){
    number+=chunk.toString();
    if(number.length>16){res.writeHead(400);res.end('Invalid input');return;}
   }
   if(!/^[1-9][0-9]{6,14}$/.test(number)){res.writeHead(400);return res.end('Invalid input');}
   if(pairingRequested||!qr||connected||stopped){res.writeHead(409);return res.end('Pairing session unavailable');}
   pairingRequested=true;
   const code=await socket.requestPairingCode(number);
   return res.end(code);
  }catch{if(!res.headersSent)res.writeHead(502);return res.end('Pairing failed');}
 }
 if(req.method==='GET'&&req.url==='/qr'&&qr){res.setHeader('Content-Type','image/png');return res.end(await QRCode.toBuffer(qr));}
 if(req.method==='POST'&&req.url==='/summary/enroll'){if(!connected||stopped||store.paused()||!summaries.enabled){res.writeHead(409);return res.end('active linked gateway and feature flag required');}res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(summaries.start()));}
 if(req.method==='GET'&&req.url==='/summary/enrollment'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify({...summaryEnrollment.status(),last_attempt:summaries.lastAttempt||null}));}
 if(req.method==='POST'&&req.url==='/enroll'){if(!store.paused()){res.writeHead(409);return res.end('pause first');}res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(enrollment.start()));}
 if(req.method==='GET'&&req.url==='/enrollment'){res.setHeader('Content-Type','application/json');return res.end(JSON.stringify(enrollment.status()));}
 if(req.method==='POST'&&req.url==='/pause'){store.pause(true);res.end('paused');return;}
 if(req.method==='POST'&&req.url==='/resume'){if(stopped||!groups.size){res.writeHead(409);return res.end('configure groups and restart if disconnected');}store.pause(false);res.end('resumed');return;}
 if(req.method==='POST'&&req.url==='/disconnect'){store.pause(true);stopped=true;clearTimeout(timer);socket?.end(undefined);connected=false;qr=null;res.end('disconnected');return;}
 res.writeHead(404);res.end();
});
server.listen(Number(env.PORT||8080),env.ADMIN_BIND||'127.0.0.1');
async function connect(){
 if(stopped)return;
 pairingRequested=false;
 const {state,saveCreds}=store.auth();
 if(!compatibleVersion){
  const result=await fetchLatestBaileysVersion();
  if(!result.isLatest||!Array.isArray(result.version)||result.version.length!==3||!result.version.every(Number.isSafeInteger))throw Error('compatible_version_unavailable');
  compatibleVersion=result.version;
 }

 socket=makeWASocket({version:compatibleVersion,auth:state,logger:silent,syncFullHistory:false,shouldSyncHistoryMessage:()=>false,markOnlineOnConnect:false,shouldIgnoreJid:jid=>jid.endsWith('@g.us')&&!groups.has(jid)&&!enrollment.active()&&!summaryEnrollment.active(),getMessage:async()=>undefined});
 const current=socket;
 current.ev.on('creds.update',()=>{try{saveCreds();}catch{store.pause(true);stopped=true;current.end(undefined);log('session_save_failed');}});
 current.ev.on('connection.update',u=>{
  if(current!==socket)return;
  if(u.qr){qr=u.qr;log('linking_required');}
  if(u.connection==='open'){connected=true;qr=null;attempt=0;log('connected');}
  if(u.connection==='close'){
   connected=false;qr=null;if(stopped)return;
   const code=u.lastDisconnect?.error?.output?.statusCode;
   if(Number.isInteger(code))log('connection_closed_status_'+code);
   if(code===405){stopped=true;store.pause(true);log('compatible_client_rejected');return;}
   const delay=reconnectDelay(code,attempt++);
   if(delay===null||attempt>10){stopped=true;store.pause(true);log('manual_reconnect_required');return;}
   clearTimeout(timer);timer=setTimeout(()=>connect().catch(()=>{stopped=true;log('connect_failed');}),delay);log('reconnecting');
  }
 });
 current.ev.on('messages.upsert',({messages,type})=>{inboundDiagnostics.events++;if(type==='notify')inboundDiagnostics.notify++;if(type==='append')inboundDiagnostics.append++;for(const m of messages){if(m.key?.remoteJid?.endsWith('@g.us'))inboundDiagnostics.group++;if(m.key?.fromMe)inboundDiagnostics.own++;const age=Date.now()-Number(m.messageTimestamp)*1000;if(Number.isFinite(age)&&age>=-30000&&age<=120000)inboundDiagnostics.fresh++;else inboundDiagnostics.stale++;}if(store.paused())for(const m of messages)enrollment.accept(m,type);});
 current.ev.on('messages.delete',update=>{if(!summaries.enabled||!update.keys)return;for(const key of update.keys)if(typeof key.remoteJid==='string'&&typeof key.id==='string'){try{summaryArchive.deleteMessage(key.remoteJid,key.id);}catch{log('summary_delete_failed');}}});
 current.ev.on('messages.upsert',createHandler({current,groups,store,limiter,
  summaries,summarize:payload=>summaryCall(env.BACKEND_URL||'http://backend:8000',env.INTERNAL_TOKEN,payload),
  active:()=>!stopped&&!store.paused()&&connected&&current===socket,
  answer:(text,conversation)=>backendCall(env.BACKEND_URL||'http://backend:8000',env.INTERNAL_TOKEN,text,fetch,conversation),log}));
}
process.on('SIGTERM',()=>{stopped=true;clearTimeout(timer);clearInterval(cleaner);socket?.end(undefined);server.close();store.close();process.exit(0);});
if(env.CONNECT_WHATSAPP==='true')connect().catch(()=>{stopped=true;log('connect_failed');});
else log('offline_mode');
