import {searchRequest,searchArchive} from './history-search.js';
import {attributionMetadata,renderAttribution} from './attribution.js';
import {randomBytes,timingSafeEqual} from 'node:crypto';
import {extract,eligible,hash,normalize} from './policy.js';
import {collectible,collectionText,summaryRequest,summaryRows,safeSummary,PRIVACY_NOTICE} from './summary-policy.js';
export class Summaries {
 constructor({archive,enrollment,groups,baseGroups,limiter,enabled=false,timeZone='Asia/Damascus',clock=Date.now,adminIds=[],limits={user:4,group:8,daily:100}}){
  Object.assign(this,{archive,enrollment,groups,baseGroups,limiter,enabled,timeZone,clock});
  this.limits={};for(const [key,max] of Object.entries({user:10,group:20,daily:100})){const n=Number(limits[key]);this.limits[key]=Number.isSafeInteger(n)&&n>=1&&n<=max?n:({user:4,group:8,daily:100})[key];}
this.adminIds=new Set(adminIds.map(normalize));this.pending=new Map();this.running=false;
  if(enabled)for(const group of archive.groups())groups.add(group);
 }
 start(){if(!this.enabled)throw Error('feature_disabled');for(const [g,p] of this.pending)if(p.until<=this.clock())this.pending.delete(g);return this.enrollment.start('summary');}
 async admin(current,group,sender){
  if(this.adminIds.size&&!this.adminIds.has(normalize(sender))){this.lastAdminFailure='operator_admin_allowlist';return false;}
  try{const metadata=await current.groupMetadata(group);
   // A community parent/announcement channel is not implicitly an ordinary subgroup.
   if(metadata.isCommunity||metadata.isCommunityAnnounce){this.lastAdminFailure='ordinary_subgroup_required';return false;}
   const verified=metadata.participants.some(p=>[p.id,p.lid,p.phoneNumber].filter(Boolean).map(normalize).includes(normalize(sender))&&['admin','superadmin'].includes(p.admin));
   if(!verified)this.lastAdminFailure='current_group_admin_required';return verified;
  }catch{this.lastAdminFailure='group_metadata_unavailable';return false;}
 }
 async send(current,g,text){const result=await current.sendMessage(g,{text});if(result?.key?.id)this.archive.store.remember(hash(g+':'+result.key.id));}
 async control(current,m,type){
  if(!this.enabled||type!=='notify'||m.key?.fromMe||!m.key?.participant||!m.key.remoteJid?.endsWith('@g.us'))return false;
  const g=m.key.remoteJid,sender=m.key.participant,text=extract(m).text.trim(),age=this.clock()-Number(m.messageTimestamp)*1000;
  if(!Number.isFinite(age)||age< -30000||age>120000)return false;
  const enrolling=/^\/belong enroll [a-f0-9]{24}$/.test(text)&&this.enrollment.pending?.purpose==='summary';
  const consenting=/^\/belong consent [a-f0-9]{24}$/.test(text);
  const command=text.match(/^\/belong summary (off|status|delete|unenroll|attribution (?:on|off))$/i);
  if(!enrolling&&!consenting&&!command)return false;
  if(!this.limiter.take('summary-admin:'+hash(g+':'+sender),10,60000)||!this.limiter.take('summary-admin-group:'+hash(g),30,60000))return true;
  if(!await this.admin(current,g,sender)){
   if(enrolling&&text==='/belong enroll '+this.enrollment.pending?.code){
    this.lastAttempt={time:this.clock(),reason:this.lastAdminFailure||'group_admin_verification_failed'};
    await this.send(current,g,this.lastAdminFailure==='group_metadata_unavailable'?'وصل الامر بس ما قدرت اتحقق من صلاحيات الادمن هلق. ما تم تفعيل الجمع.':'وصل امر التسجيل بس لازم يبعته ادمن هالجروب نفسه. ما تم تفعيل جمع الرسائل.');
   }
   return true;
  }
  if(enrolling)this.lastAttempt={time:this.clock(),reason:'admin_verified'};
  if(enrolling){
   if(this.archive.state(g)?.enabled){await this.send(current,g,'التلخيص مفعل مسبقا.');return true;}
   if(!this.enrollment.accept(m,type))return true;
   this.archive.enroll(g);this.groups.add(g);
   const code=randomBytes(12).toString('hex');this.pending.set(hash(g),{code,sender:normalize(sender),until:this.clock()+300000});
   this.enrollment.result={...this.enrollment.result,purpose:'summary',consent_command:'/belong consent '+code};
   await this.send(current,g,PRIVACY_NOTICE(this.archive.retentionDays)+'\nبعد موافقة الاعضاء نفس الادمن بيكتب:\n/belong consent '+code);
   return true;
  }
  if(consenting){
   const pending=this.pending.get(hash(g)),given=Buffer.from(text.split(' ').at(-1));
   if(!pending||pending.until<=this.clock()||pending.sender!==normalize(sender))return true;
   const expected=Buffer.from(pending.code);if(given.length!==expected.length||!timingSafeEqual(given,expected))return true;
   this.archive.consent(g,sender);this.pending.delete(hash(g));
   await this.send(current,g,'تم تفعيل جمع الرسائل الجديدة والتلخيص لهالجروب فقط بناء على تاكيد الادمن موافقة الاعضاء. ما عندي سجل قبل هاللحظة.');return true;
  }
  if(!this.archive.state(g)?.enrolled)return true;
  const action=command[1].toLowerCase();
  if(action.startsWith('attribution ')){if(!this.archive.state(g)?.enabled)return true;const on=action.endsWith(' on');this.archive.setAttribution(g,on);await this.send(current,g,on?'تم تفعيل اسماء العرض ونسبة الرسائل والردود المباشرة لهالجروب فقط. الاسماء من واتساب مو هوية موثقة وما بتنبعت للمودل كبيانات تعريف. ما بكشف ولا بخمن هويات السيكرت سانتا. الاسماء القديمة الناقصة بتظهر كعضو مرقم.':'تم ايقاف اظهار اسماء المرسلين بالتلخيص لهالجروب.');return true;}
if(action==='status'){const state=this.archive.state(g),stats=this.archive.stats(g);await this.send(current,g,`التلخيص ${state.enabled?'مفعل':'موقوف'} — الرسائل المتاحة ${stats.count} — الاحتفاظ ${Math.min(this.archive.retentionDays,state.retention_days)} ايام.`);return true;}
  this.pending.delete(hash(g));
  if(action==='delete'){this.archive.purge(g);await this.send(current,g,'تم حذف سجل التلخيص والكاش لهالجروب. جمع الرسائل الجديدة بيضل حسب حالة التفعيل.');}
  else{if(this.archive.state(g)?.enabled)this.archive.setAttribution(g,false);this.archive.disable(g,{unenroll:action==='unenroll'});if(action==='unenroll'&&!this.baseGroups.has(g))this.groups.delete(g);await this.send(current,g,'تم ايقاف التلخيص وحذف سجله لهالجروب. اعادة التفعيل بتحتاج تسجيل وموافقة جديدة.');}
  return true;
 }
 collect(current,m,type){
  if(!this.enabled||!collectible(m,type,[current.user?.id,current.user?.lid],this.clock()))return;
  this.archive.add(m.key.remoteJid,{id:m.key.id,sender:m.key.participant,timestamp:Number(m.messageTimestamp)*1000,text:collectionText(m),...(this.archive.attribution(m.key.remoteJid)?attributionMetadata(m):{})});
 }
 async handle({current,m,active,summarize,log=()=>{}}){
  if(!this.enabled)return false;
  if(!eligible(m,{groups:this.groups,botIds:[current.user?.id,current.user?.lid],sent:(group,id)=>this.archive.store.sent(hash(group+':'+id)),now:this.clock()}))return false;
  const text=extract(m).text.replace(/^\/belong\s*/i,'').replace(/@\d+/g,'').trim();
  const search=searchRequest(text,this.clock(),this.timeZone);const summary=summaryRequest(text,this.clock(),this.timeZone);const request=search?.refuse?search:(summary||search);if(!request)return false;
  const g=m.key.remoteJid;
  if(!this.archive.store.claim(hash(g+':'+m.key.id)))return true;
  if(!this.limiter.take('summary-invoke:'+hash(g+':'+m.key.participant),4,60000)||!this.limiter.take('summary-notices:'+hash(g),12,60000))return true;
  let searchAnswer='';const reply=text=>active()?this.send(current,g,searchAnswer?searchAnswer+'\n\n'+text:text):Promise.resolve();
  if(request.refuse){await reply(request.refuse==='identity'?'ما بكشف ولا بخمن هويات المشاركين.':request.refuse==='group'?'بقدر لخص رسائل هالجروب فقط.':'اطلب لحد 1000 رسالة او اخر 168 ساعة ضمن مدة الاحتفاظ.');return true;}
  const state=this.archive.state(g);if(!state?.enabled||!state.enrolled){await reply('التلخيص مو مفعل بموافقة هالجروب. خلي الادمن يسجل الجروب وياكد موافقة الاعضاء اول.');return true;}
  if(search&&!search.refuse){
   if(!this.limiter.take('history-search-user:'+hash(g+':'+m.key.participant),4,600000)||!this.limiter.take('history-search-group:'+hash(g),12,600000)){await reply('وصلنا حد البحث بهالجروب مؤقتا. جرب بعد عشر دقايق. البحث ما بيستهلك طلبات المودل.');return true;}
   try{searchAnswer=await searchArchive(this.archive,g,search,{timeZone:this.timeZone,excludeId:m.key.id});}catch{log('history_search_failed');await reply('ما قدرت كمل البحث هلق. ما رح اخترع نتيجة.');return true;}
   if(!searchAnswer||!active())return true;
   if(!summary||search.clarify){await this.send(current,g,searchAnswer);return true;}
  }
  if(this.running){await reply('في طلب تلخيص قيد التنفيذ هلق. جرب بعد ما يخلص.');return true;}

  const messages=this.archive.select(g,request),rows=summaryRows(messages);
  if(!rows.length){await reply('ما عندي سجل كافي وآمن للفترة المطلوبة. بجمع بس من بعد الموافقة والرسائل القديمة او المحذوفة مو متاحة.');return true;}
  let chars=0;const bounded=[];for(const row of [...rows].reverse()){if(chars+row.text.length>180000)break;chars+=row.text.length;bounded.unshift(row);}
  const attribution=this.archive.attribution(g);const key=hash(JSON.stringify([state.epoch,request.focus,bounded,attribution]));
  const cached=this.archive.cached(g,key);
  if(cached){await reply(cached);return true;}
const blocked=this.archive.takeSummaryBudget(g,m.key.participant,this.limits);if(blocked){const label={user:'طلباتك الشخصية',group:'طلبات هالجروب',daily:'الحد اليومي للبوت'}[blocked.scope];await reply('وصلنا حد '+label+'. جرب بعد حوالي '+Math.ceil(blocked.seconds/60)+' دقيقة. هاد حد داخلي لحماية الحصة المجانية.');return true;}
  this.running=true;
  try{
   if(active()&&bounded.length>50)await this.send(current,g,'عم حضر ملخص الرسائل هلق. ممكن ياخد شوي خصوصي اذا السجل طويل. لا تعيد الطلب لحد ما رد عليك.');
   let result=await summarize({group:hash(g),focus:request.focus,messages:bounded,include_evidence:attribution});if(attribution)result=renderAttribution(result,messages);
   if(!active()||this.archive.state(g)?.epoch!==state.epoch||!this.archive.state(g)?.enabled||bounded.some(row=>row.timestamp+Math.min(this.archive.retentionDays,state.retention_days)*86400000<=this.clock()))return true;
   if(!safeSummary(result))throw Error('unsafe_summary');
   const stats=this.archive.stats(g);
   const answer=`ملخص من ${bounded.length} رسالة منقحة متاحة بس. السجل جزئي وقد لا يغطي كل الفترة او العدد المطلوب. بدأ التسجيل ${new Date(state.consent_at).toISOString()} وآخر رسالة متاحة ${new Date(stats.newest).toISOString()}.\nما بكشف ولا بخمن هويات السيكرت سانتا.\n\n${result}`;
   this.archive.cache(g,key,answer,state.epoch);await reply(answer);
  }catch(error){const code=['unsafe_summary','unsafe_attribution','unknown_attribution_evidence','summary_backend_unavailable','invalid_summary'].includes(error?.message)?error.message:'validation';log('summary_failed_'+code);await reply('ما قدرت كمل التلخيص هلق. جرب بعد شوي.');}finally{this.running=false;}
  return true;
 }
}
export async function summaryCall(url,token,payload,fetcher=fetch){
 const response=await fetcher(url+'/summarize',{method:'POST',headers:{'Content-Type':'application/json',Authorization:'Bearer '+token},body:JSON.stringify(payload),signal:AbortSignal.timeout(245000)});
 if(!response.ok)throw Error('summary_backend_unavailable');const body=await response.json();
 if(typeof body.answer!=='string'||body.answer.length>6000)throw Error('invalid_summary');return body.answer;
}
