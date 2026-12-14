import {eligible,extract,hash} from './policy.js';
export function createHandler({current,groups,store,limiter,active,answer,summaries,summarize,log=()=>{}}){
 let busy=false;const notices=new Map();
 return async({messages,type})=>{
  if(type!=='notify'||!active())return;
  for(const m of messages){
   const g=m.key?.remoteJid;
   if(summaries){
    try{
     if(await summaries.control(current,m,type))continue;
     summaries.collect(current,m,type);
     if(await summaries.handle({current,m,active,summarize,log}))continue;
    }catch{log('summary_event_failed');continue;}
   }
   if(!eligible(m,{groups,botIds:[current.user?.id,current.user?.lid],sent:(g,id)=>store.sent(hash(g+':'+id))}))continue;
   if(!store.claim(hash(g+':'+m.key.id)))continue;
   if(busy){log('busy_drop');if(active()&&Date.now()-(notices.get(hash(g))||0)>30000){notices.set(hash(g),Date.now());try{const r=await current.sendMessage(g,{text:'عم حضر جواب لسؤال تاني هلق استنى شوي وبعدين عيد سؤالك 🙏'});if(r?.key?.id)store.remember(hash(g+':'+r.key.id));}catch{log('notice_failed');}}continue;}
if(!limiter.take(hash(g+':'+m.key.participant))||!limiter.take(hash(g),12)||!limiter.take('global',100,86400000)){log('rate_limited');continue;}busy=true;
   try{
    let reply;
    try{reply=await answer(extract(m).text.replace(/^\/belong\s*/i,'').replace(/@\d+/g,'').trim()||'مرحبا',hash(g+':'+m.key.participant));}
    catch{reply='صار عندي عطل صغير، جرّب تحكيني بعد شوي.';log('backend_unavailable');}
    if(active()){
     const result=await current.sendMessage(g,{text:reply});
     if(result?.key?.id)store.remember(hash(g+':'+result.key.id));
    }
   }catch{log('send_failed');}finally{busy=false;}
  }
 };
}
