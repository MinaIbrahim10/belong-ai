import {hash} from './policy.js';
import {randomBytes} from 'node:crypto';
// Additive tables in the existing encrypted session database. Never open auth rows.
export class SummaryStore {
 constructor(store,{clock=Date.now,retentionDays=7,maxPerGroup=10000}={}){
  this.store=store;this.db=store.db;this.clock=clock;
  this.retentionDays=Math.max(1,Math.min(30,Math.trunc(Number(retentionDays))||7));
  this.maxPerGroup=Math.max(500,Math.min(50000,Math.trunc(Number(maxPerGroup))||10000));
  this.db.exec(`PRAGMA secure_delete=ON; CREATE TABLE IF NOT EXISTS summary_groups(g TEXT PRIMARY KEY, identity BLOB NOT NULL, enrolled INTEGER NOT NULL, enabled INTEGER NOT NULL, consent_at INTEGER, epoch TEXT NOT NULL, approver BLOB, retention_days INTEGER NOT NULL);
   CREATE TABLE IF NOT EXISTS summary_messages(g TEXT NOT NULL,id TEXT NOT NULL,ts INTEGER NOT NULL,expires INTEGER NOT NULL,body BLOB NOT NULL,PRIMARY KEY(g,id));
   CREATE INDEX IF NOT EXISTS summary_message_time ON summary_messages(g,ts,id);
   CREATE INDEX IF NOT EXISTS summary_message_expiry ON summary_messages(expires);
   CREATE TABLE IF NOT EXISTS summary_cache(g TEXT NOT NULL,k TEXT NOT NULL,expires INTEGER NOT NULL,body BLOB NOT NULL,PRIMARY KEY(g,k));`);
 }
 groups(){return this.db.prepare('SELECT identity FROM summary_groups WHERE enrolled=1').all().map(r=>this.store.unseal(r.identity));}
 state(group){return this.db.prepare('SELECT enrolled,enabled,consent_at,epoch,retention_days FROM summary_groups WHERE g=?').get(hash(group));}
 enroll(group){if(!group?.endsWith('@g.us'))throw Error('invalid_group');
  const g=hash(group),state=this.state(group);if(state?.enabled)throw Error('already_enabled');
  this.db.prepare('INSERT INTO summary_groups VALUES (?,?,1,0,NULL,?,NULL,?) ON CONFLICT(g) DO UPDATE SET enrolled=1,enabled=0,consent_at=NULL,epoch=excluded.epoch,approver=NULL,retention_days=excluded.retention_days').run(g,this.store.seal(group),randomBytes(16).toString('hex'),this.retentionDays);
 }
 consent(group,sender){const state=this.state(group);if(!state?.enrolled||state.enabled)throw Error('invalid_consent_state');
  this.db.prepare('UPDATE summary_groups SET enabled=1,consent_at=?,epoch=?,approver=? WHERE g=?').run(this.clock(),randomBytes(16).toString('hex'),this.store.seal(sender),hash(group));
 }
 disable(group,{unenroll=false}={}){this.db.exec('BEGIN');try{
  this.db.prepare('UPDATE summary_groups SET enabled=0,enrolled=?,epoch=?,consent_at=NULL,approver=NULL WHERE g=?').run(unenroll?0:1,randomBytes(16).toString('hex'),hash(group));
  this.purge(group);this.db.exec('COMMIT');
 }catch(e){this.db.exec('ROLLBACK');throw e;}}
 purge(group){const g=hash(group);for(const t of ['summary_messages','summary_cache'])this.db.prepare(`DELETE FROM ${t} WHERE g=?`).run(g);
  this.db.prepare('UPDATE summary_groups SET epoch=? WHERE g=?').run(randomBytes(16).toString('hex'),g);
 }
 clean(){const now=this.clock();this.db.prepare("DELETE FROM control WHERE k LIKE 'summary-budget-%' AND json_valid(v) AND json_extract(v,'$.end')<=?").run(now);this.db.prepare('DELETE FROM summary_messages WHERE expires<=? OR ts<=?').run(now,now-this.retentionDays*86400000);this.db.prepare('DELETE FROM summary_cache WHERE expires<=?').run(now);}
 add(group,{id,sender,timestamp,text,displayName=null,replyTo=null}){
  const state=this.state(group),now=this.clock(),ts=Number(timestamp);
  if(!state?.enrolled||!state.enabled||typeof id!=='string'||!id||typeof sender!=='string'||!sender||typeof text!=='string'||!text.trim()||text.length>4000||!Number.isSafeInteger(ts)||ts<state.consent_at||ts>now+30000||ts<=now-this.retentionDays*86400000)return false;
  const g=hash(group),key=hash(id),expires=ts+Math.min(this.retentionDays,state.retention_days)*86400000;
  const changed=this.db.prepare('INSERT OR IGNORE INTO summary_messages VALUES (?,?,?,?,?)').run(g,key,ts,expires,this.store.seal({group,id,sender,timestamp:ts,text,displayName,replyTo})).changes===1;
  if(changed){this.db.prepare('DELETE FROM summary_cache WHERE g=?').run(g);
   this.db.prepare('DELETE FROM summary_messages WHERE g=? AND id IN (SELECT id FROM summary_messages WHERE g=? ORDER BY ts DESC,id DESC LIMIT -1 OFFSET ?)').run(g,g,this.maxPerGroup);}
  return changed;
 }
 deleteMessage(group,id){const g=hash(group);this.db.prepare('DELETE FROM summary_messages WHERE g=? AND id=?').run(g,hash(id));this.db.prepare('DELETE FROM summary_cache WHERE g=?').run(g);this.db.prepare('UPDATE summary_groups SET epoch=? WHERE g=?').run(randomBytes(16).toString('hex'),g);}
 select(group,{since=0,until=this.clock()+1,limit=500}={}){
  this.clean();const state=this.state(group);if(!state?.enabled||!state.enrolled)return [];
  return this.db.prepare('SELECT body FROM summary_messages WHERE g=? AND ts>=? AND ts<? ORDER BY ts DESC,id DESC LIMIT ?').all(hash(group),Math.max(since,state.consent_at),until,Math.min(1000,Math.max(1,limit))).reverse().map(row=>this.store.unseal(row.body));
 }
 searchPage(group,{since=0,until=this.clock()+1,cursor=null}={}){
  this.clean();const state=this.state(group);if(!state?.enabled||!state.enrolled)return [];
  const low=Math.max(since,state.consent_at),g=hash(group);
  const rows=cursor?this.db.prepare('SELECT id,ts,body FROM summary_messages WHERE g=? AND ts>=? AND ts<? AND (ts>? OR (ts=? AND id>?)) ORDER BY ts,id LIMIT 200').all(g,low,until,cursor.ts,cursor.ts,cursor.id):this.db.prepare('SELECT id,ts,body FROM summary_messages WHERE g=? AND ts>=? AND ts<? ORDER BY ts,id LIMIT 200').all(g,low,until);
  return rows.map(row=>({cursor:{ts:row.ts,id:row.id},message:this.store.unseal(row.body)}));
 }
 stats(group){this.clean();return this.db.prepare('SELECT count(*) AS count,min(ts) AS oldest,max(ts) AS newest FROM summary_messages WHERE g=?').get(hash(group));}
 cached(group,key){const row=this.db.prepare('SELECT body FROM summary_cache WHERE g=? AND k=? AND expires>?').get(hash(group),key,this.clock());return row?this.store.unseal(row.body):null;}
 cache(group,key,answer,epoch){if(this.state(group)?.epoch!==epoch||!this.state(group)?.enabled)return false;
  this.db.prepare('INSERT OR REPLACE INTO summary_cache VALUES (?,?,?,?)').run(hash(group),key,this.clock()+120000,this.store.seal(answer));return true;}
 attribution(group){return this.db.prepare('SELECT v FROM control WHERE k=?').get('summary-attribution:'+hash(group))?.v==='true';}
 setAttribution(group,enabled){
  if(!this.state(group)?.enabled)throw Error('inactive_summary_group');
  this.db.prepare('INSERT OR REPLACE INTO control(k,v) VALUES (?,?)').run('summary-attribution:'+hash(group),String(enabled));
  this.db.prepare('DELETE FROM summary_cache WHERE g=?').run(hash(group));
  this.db.prepare('UPDATE summary_groups SET epoch=? WHERE g=?').run(randomBytes(16).toString('hex'),hash(group));
 }
 takeSummaryBudget(group,sender,limits){
  const now=this.clock(),specs=[['user','summary-budget-user:'+hash(group+':'+sender),limits.user,600000],['group','summary-budget-group:'+hash(group),limits.group,600000],['daily','summary-budget-global',limits.daily,86400000]];
  this.db.exec('BEGIN IMMEDIATE');
  try{const counters=specs.map(([scope,key,max,window])=>{const raw=this.db.prepare('SELECT v FROM control WHERE k=?').get(key);let count=raw?JSON.parse(raw.v):null;if(!count||count.end<=now)count={n:0,end:now+window};return {scope,key,max,count};});
   const blocked=counters.find(c=>c.count.n>=c.max);
   if(blocked){this.db.exec('ROLLBACK');return {scope:blocked.scope,seconds:Math.max(1,Math.ceil((blocked.count.end-now)/1000))};}
   for(const c of counters)this.db.prepare('INSERT OR REPLACE INTO control(k,v) VALUES (?,?)').run(c.key,JSON.stringify({...c.count,n:c.count.n+1}));
   this.db.exec('COMMIT');return null;
  }catch(e){this.db.exec('ROLLBACK');throw e;}
 }

}
