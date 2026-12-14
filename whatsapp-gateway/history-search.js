import {setImmediate as yieldTurn} from 'node:timers/promises';
import {norm,safeText,summaryRequest} from './summary-policy.js';
import {displayName} from './attribution.js';

const searchNorm=text=>norm(text).replace(/\s+/g,' ').trim();

// Literal archive search only. Never ask the model to infer identities or invent matches.
export function searchRequest(text,now=Date.now(),timeZone='Asia/Damascus'){
 const t=norm(text);
 const explicit=/^(?:search|ابحث|دور|فتش)(?:\s|$)/.test(t);
 const mentioned=/(?:انذكر|انحكي عن|ذكر لاسم|ذكر اسمي|اسمي.*(?:انذكر|مذكور)|اسمي فيها|was .{1,60} mentioned|(?:mention|mentioned).{0,30}(?:my name|me)|بقولولي|بينادوني|my name is|call me)/.test(t);
 const history=/(?:رسائل|رسايل|المحادث|الحكي|المجموعة|الجروب|group|messages|chat|history)/.test(t);
 if(!explicit&&!mentioned&&!(history&&/(?:ابحث|دور على|فتش عن)/.test(t)))return null;
 const guarded=summaryRequest('لخص '+text,now,timeZone);
 if(guarded?.refuse)return guarded;
 // Reject private/cross-group lookups before extracting search text.
 if(/خاص|private|dm\b|other group|another group|جروب تاني|مجموعة تانية|جروب اخر/.test(t))return {refuse:'group'};
 let raw=[];
 for(const match of text.matchAll(/["“«]([^"”»]{1,80})["”»]/gu))raw.push(match[1]);
 if(!raw.length){
  const aliases=text.match(/(?:بقولولي|بيقولولي|بينادوني|اسمي هو|my name is|call me)\s*[:：]?\s*(.{1,180})$/iu);
  const command=text.match(/^(?:search|ابحث(?:\s+عن)?|دور(?:\s+على)?|فتش(?:\s+عن)?)\s*[:：]?\s*(.{1,180})$/iu);
  const english=text.match(/\bwas\s+(.{1,60}?)\s+mentioned\b/iu);
  const candidate=aliases?.[1]||command?.[1]||english?.[1];
  if(candidate)raw=candidate.split(/\s+(?:أو|او|or)\s+|[|،,]/iu);
 }
 const terms=[...new Set(raw.map(x=>x.replace(/\s+(?:بالرسائل|بالرسايل|بالمجموعة|بالجروب|in (?:the )?(?:group|messages|chat))(?:\s.*)?$/iu,'').replace(/[؟?!.,؛]+$/u,'').trim()).filter(Boolean))];
 if(!terms.length)return {kind:'search',clarify:true};
 if(terms.length>6||terms.some(x=>x.length>60||!safeText(x)||safeText(x)!==x||/[\r\n\u0000-\u001f]/u.test(x)))return {kind:'search',clarify:true};
 // Search the entire retained post-consent archive unless an explicit time window is given.
 const timed=/(?:اليوم|مبارح|امبارح|yesterday|today|last\s+\d+\s+hour|اخر\s+\d+\s+ساع)/.test(t);
 return {kind:'search',terms:terms.map(searchNorm),labels:terms,since:timed?guarded.since:0,until:now+1};
}

export async function searchArchive(archive,group,request,{timeZone='Asia/Damascus',excludeId=null}={}){
 if(request.clarify)return 'فيني ابحث حرفيا برسائل هالجروب المحفوظة من بعد التفعيل. اكتب الاسم او العبارة بين علامتي اقتباس مثلا: /belong search "فيفو" | "الاخت فيفيان". ما بخمن اسمك من حسابك.';
 const state=archive.state(group);
 if(!state?.enabled||!state.enrolled)return null;
 const bounds={since:request.since,until:request.until};
 let cursor=null,scanned=0,matches=0;const samples=[],sampleTimes=[];
 const format=new Intl.DateTimeFormat('ar-SY',{timeZone,month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
 for(;;){
  if(archive.state(group)?.epoch!==state.epoch)return null;
  const batch=archive.searchPage(group,{...bounds,cursor});
  if(!batch.length)break;
  for(const row of batch){
   if(row.message.id===excludeId)continue;
   scanned++;const text=safeText(row.message.text);if(!text)continue;
   const normalized=searchNorm(text);if(!request.terms.some(term=>normalized.includes(term)))continue;
   matches++;
   if(samples.length<5){
    // Show a bounded literal excerpt around a hit, not a generated interpretation.
    const hit=request.terms.map(term=>normalized.indexOf(term)).filter(i=>i>=0).sort((a,b)=>a-b)[0];
    // NFKC/diacritics can shift offsets; find a matching window in the original string.
    let excerpt=text;
    if(text.length>240){const windows=[];for(let start=0;start<text.length;start+=80)windows.push(text.slice(start,start+240));excerpt=windows.find(w=>request.terms.some(term=>searchNorm(w).includes(term)))||text.slice(Math.max(0,hit-60),Math.max(0,hit-60)+240);}
    excerpt=excerpt.replace(/[\r\n\t]+/g,' ').replace(/[*_~`]/g,'').trim();
    const name=archive.attribution(group)?displayName(row.message.displayName):null;
    sampleTimes.push(row.message.timestamp);
    samples.push('• '+format.format(new Date(row.message.timestamp))+(name?' — اسم العرض '+name:'')+'\n  «'+excerpt+'»');
   }
  }
  cursor=batch.at(-1).cursor;
  // Yield between indexed pages; do not block WhatsApp on a large archive.
  await yieldTurn();
 }
 const current=archive.state(group);
 if(!current?.enabled||current.epoch!==state.epoch||sampleTimes.some(ts=>ts+Math.min(archive.retentionDays,state.retention_days)*86400000<=archive.clock()))return null;
 const coverage='بحثت حرفيا في '+scanned+' رسالة محفوظة بهالجروب ضمن الفترة المطلوبة من بعد التفعيل بتاريخ '+format.format(new Date(state.consent_at))+'. الاحتفاظ لحد '+Math.min(archive.retentionDays,state.retention_days)+' ايام وحذف الرسائل وحد التخزين ممكن يخلوا السجل ناقص.';
 const result=matches?'لقيت '+matches+' رسالة منقحة بتطابق الاسم او العبارة. هاد ذكر نصي مو اثبات انه الكلام عن نفس الشخص. بعرض لحد 5 امثلة:\n'+samples.join('\n'):'ما لقيت تطابق نصي ضمن السجل المنقح المتاح. هاد مو دليل ان الاسم ما انذكر ابدا.';
 return coverage+'\n'+result+'\nالبحث ما بيشمل حكي قبل التفعيل او محادثات خاصة او رسائل محذوفة او مستثناة لحماية الخصوصية.';
}
