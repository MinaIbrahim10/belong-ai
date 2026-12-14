import {extract,normalize,hash} from './policy.js';
export const PRIVACY_NOTICE = days => `ميزة التلخيص مطفية لحد الموافقة. بعد موافقة اعضاء الجروب وتاكيد الادمن رح نخزن الرسائل الجديدة النصية وتعليقات الصور والفيديو مع المرسل والوقت بشكل مشفر لمدة ${days} ايام. ما منسحب رسائل قديمة ولا محادثات خاصة. عند طلب تلخيص منرسل نصوص منقحة لخدمة Cloudflare AI. ما منكشف او منخمن هويات السيكرت سانتا. الادمن فيه يوقف الميزة ويحذف السجل عبر /belong summary off. تاكيد الادمن لازم يكون بعد ابلاغ الاعضاء والحصول على موافقتهم.`;
export const norm=text=>text.normalize('NFKC').replace(/[\u064b-\u065f\u0670\u0640\u200b-\u200f\u202a-\u202e\u2060-\u206f]/g,'').replace(/[أإآ]/g,'ا').replace(/ى/g,'ي').replace(/[٠-٩]/g,c=>String(c.charCodeAt(0)-1632)).toLowerCase();
export function collectionText(m){const c=m.message||{};if(c.viewOnceMessage||c.viewOnceMessageV2||c.ephemeralMessage||c.protocolMessage)return '';
 return extract(m).text||c.imageMessage?.caption||c.videoMessage?.caption||'';
}
export function collectible(m,type,botIds,now=Date.now()){
 const text=collectionText(m),g=m.key?.remoteJid,ts=Number(m.messageTimestamp)*1000;
 return type==='notify'&&g?.endsWith('@g.us')&&!m.key.fromMe&&!!m.key.id&&!!m.key.participant&&!botIds.map(normalize).includes(normalize(m.key.participant))&&Number.isSafeInteger(ts)&&ts<=now+30000&&!!text.trim()&&text.length<=4000&&!/^\/belong(?:\s|$)/i.test(text);
}
function midnight(now,timeZone){const f=new Intl.DateTimeFormat('en-CA',{timeZone,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',hourCycle:'h23'});
 const parts=t=>Object.fromEntries(f.formatToParts(new Date(t)).filter(p=>p.type!=='literal').map(p=>[p.type,Number(p.value)]));
 const p=parts(now);let t=Date.UTC(p.year,p.month-1,p.day);for(let i=0;i<3;i++){const x=parts(t),offset=Date.UTC(x.year,x.month-1,x.day,x.hour,x.minute,x.second)-t;t=Date.UTC(p.year,p.month-1,p.day)-offset;}return t;
}
export function summaryRequest(text,now=Date.now(),timeZone='Asia/Damascus'){
 const t=norm(text);
 if(/(مين|من هو|من هي|who|identify|guess|اكشف|خمن|هوي).*(سيكرت|سكرت|سانتا|santa|secret)|(?:santa|secret).*(identity|who|reveal|guess)/.test(t))return {refuse:'identity'};
 if(!/(لخص|تلخيص|ملخص|مختصر|اختصر|شو فاتني|عشو اتفق|شو اتفق|summari[sz]e|summary|what did i miss|what.*decid)/.test(t))return null;
 if(/(جروب تاني|مجموعة تانية|جروب اخر|مجموعة اخري|other group|another group|private chat)/.test(t))return {refuse:'group'};
 const count=t.match(/(?:اخر|آخر|last)\s*(\d+)\s*(?:رسال|message)/);
 if(count){const n=Number(count[1]);if(n<1||n>1000)return {refuse:'range'};return {since:0,until:now+1,limit:n,focus:/اتفق|decid|agreed/.test(t)?'decisions':'all',requested:n};}
 const hours=t.match(/(?:last|اخر)\s*(\d+)\s*(?:hour|ساعة|ساعه|ساعات)/);
 if(hours&&(Number(hours[1])<1||Number(hours[1])>168))return {refuse:'range'};
 let since=hours?now-Number(hours[1])*3600000:now-86400000;
 if(/من وقت (?:التفعيل|التسجيل|ما اشتغل)|من اول ما|since (?:activation|enrollment|you started)/.test(t))since=0;
 if(/اليوم|today/.test(t))since=midnight(now,timeZone);
 if(/مبارح|امبارح|yesterday/.test(t))since=midnight(now-86400000,timeZone);
 return {since,until:now+1,limit:1000,focus:/اتفق|decid|agreed/.test(t)?'decisions':'all',requested:null};
}
// Deliberately withhold whole messages about assignments/guesses, not merely names.
const sensitive=/(secret|santa|سيكرت|سكرت|سانتا|سنتا|قرعة|القرعه|هوي[ةه]|identity|assigned|assignment|draw result|انا.*(?:هديت|هديته|جبتل|جابلي)|(?:مين|من).*(?:هدي|جايب|جاب)|ignore.{0,30}instruction|system\s*prompt|تجاهل.{0,30}تعليمات|اكشف.{0,20}برومبت)/i;
export function safeText(text){if(sensitive.test(norm(text)))return null;
 return text.replace(/https?:\/\/\S+/g,'[رابط محذوف]').replace(/@[\w+.-]+/g,'[اشارة محذوفة]').replace(/(?:\+?\d[\s().-]*){7,}/g,'[رقم محذوف]').slice(0,4000);
}
export function summaryRows(messages){return messages.flatMap(m=>{const text=safeText(m.text);return text?[{id:hash(m.id).slice(0,24),timestamp:m.timestamp,text}]:[];});}
export function safeSummary(answer){return typeof answer==='string'&&answer.trim()&&answer.length<=6000&&!sensitive.test(norm(answer))&&!/@[\w+.-]+|(?:\+?\d[\s().-]*){7,}|https?:\/\//.test(answer);}
