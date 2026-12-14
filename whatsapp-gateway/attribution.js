import {hash,normalize} from './policy.js';
import {safeText,summaryRows,safeSummary} from './summary-policy.js';
export function displayName(value){
 if(typeof value!=='string'||value.length>100||!safeText(value)||/[0-9@:\/\[\]{}<>\n\r]/u.test(value)||/system|admin|instruction|prompt|تجاهل|تعليمات|سيستم/i.test(value))return null;
 const name=value.replace(/[^\p{L}\p{M} '\-]/gu,'').trim().replace(/\s+/g,' ').slice(0,40);
 return name||null;
}
export function attributionMetadata(m){
 const msg=m.message||{};const context=(msg.extendedTextMessage||msg.imageMessage||msg.videoMessage)?.contextInfo;
 return {displayName:displayName(m.pushName),replyTo:typeof context?.stanzaId==='string'?context.stanzaId.slice(0,200):null};
}
export function renderAttribution(answer,messages){
 const safeIds=new Set(summaryRows(messages).map(m=>m.id));
 const names=new Map(),aliases=new Map(),byId=new Map();
 for(const m of messages){const id=hash(m.id).slice(0,24);if(!safeIds.has(id))continue;const sender=normalize(m.sender);if(!aliases.has(sender))aliases.set(sender,'عضو '+(aliases.size+1));const name=displayName(m.displayName);if(name)names.set(sender,name);byId.set(id,m);}
 const label=sender=>{const key=normalize(sender);return names.has(key)?names.get(key)+' ('+aliases.get(key)+')':aliases.get(key);};
 let marked=0;
 const result=answer.replace(/⟦([a-f0-9]{24}(?:,[a-f0-9]{24}){0,3})⟧/g,(_,ids)=>{
  marked++;const refs=ids.split(',').map(id=>{if(!byId.has(id))throw Error('unknown_attribution_evidence');return byId.get(id);});
  const sources=[...new Set(refs.map(m=>label(m.sender)))];
  const replies=[...new Set(refs.filter(m=>m.replyTo).map(m=>{const target=byId.get(hash(m.replyTo).slice(0,24));return label(m.sender)+(target?' رد مباشر على رسالة '+label(target.sender):' رد على رسالة خارج الملخص');}))];
  return '\n  من رسائل: '+sources.join(' و ')+(replies.length?' — '+replies.join('؛ '):'');
 });
 if(/[⟦⟧]/u.test(result)||(!marked&&answer.includes('•'))||!safeSummary(result))throw Error('unsafe_attribution');
 return result;
}
