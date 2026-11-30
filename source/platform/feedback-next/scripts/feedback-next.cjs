'use strict';
// Dependency-free: the host supplies its existing authenticated native callable.
const categories = new Set(['bug','enhancement','usability','documentation','incorrect-result','missing-capability','demo','rollout','performance','other']);
const statuses = new Set(['received','open','acknowledged','in_progress','resolved','verified','closed','wontfix','reopened']);
const actionable = new Set(['open','acknowledged','in_progress','reopened']);
const severity = {blocking:0,high:1,medium:2,low:3};
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const fail = message => {throw new Error(`feedback_selection_failed: ${message}`);};
const clone = value => JSON.parse(JSON.stringify(value));
const ascii = (a,b) => a < b ? -1 : a > b ? 1 : 0;
function instant(value) {
 if(typeof value !== 'string') fail('invalid creation timestamp');
 const match=/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/u.exec(value);
 if(!match) fail('RFC3339 timestamp with timezone required');
 const [,year,month,day,hour,minute,second,fraction='',zone]=match;
 const calendar=new Date(`${year}-${month}-${day}T00:00:00Z`);
 if(!Number.isFinite(calendar.getTime()) || calendar.getUTCFullYear()!==+year || calendar.getUTCMonth()+1!==+month || calendar.getUTCDate()!==+day || +hour>23 || +minute>59 || +second>59 || (zone!=='Z' && (+zone.slice(1,3)>23 || +zone.slice(4)>59))) fail('invalid calendar timestamp');
 const seconds=Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}${zone}`);
 if(!Number.isFinite(seconds)) fail('invalid timestamp');
 return {seconds,fraction:fraction.replace(/0+$/u,'')};
}
const compareInstant = (a,b) => a.seconds-b.seconds || ascii(a.fraction,b.fraction);
function validateRow(row) {
 if(!object(row) || !text(row.feedback_id) || !text(row.title) || !categories.has(row.category) || !statuses.has(row.status) || !Object.hasOwn(severity,row.severity)) fail('malformed feedback summary');
 return instant(row.created_at);
}
function validateCursor(value) {
 if(!object(value) || Object.keys(value).sort().join(',')!=='created_at,feedback_id' || !text(value.feedback_id)) fail('malformed cursor');
 return instant(value.created_at);
}
function compareCursor(a,b) {return compareInstant(instant(a.created_at),instant(b.created_at)) || ascii(a.feedback_id,b.feedback_id);}
function cancelled(signal) {if(signal?.aborted) fail('cancelled');}
async function nextFeedback({category,view,categorySupported,contextHandle,listFeedback,signal,query,status,supportedFilters=[]}={}) {
 if(typeof listFeedback!=='function') throw new Error('host_capability_unavailable: authenticated native list callable bridge required');
 if(!categories.has(category) || !['mine','team'].includes(view) || typeof categorySupported!=='boolean' || !text(contextHandle)) fail('select a fresh context, category, view and current schema support');
 for(const [name,value] of [['query',query],['status',status]]) {
  if(value===undefined) continue;
  if(!Array.isArray(supportedFilters) || !supportedFilters.includes(name)) fail('requested filter unsupported by live schema');
  if(name==='query' ? value!==null && typeof value!=='string' : value!==null && (!statuses.has(value) || value==='received')) fail('invalid requested filter');
 }
 const ids=new Set(), cursors=new Set();let cursor, best=null, bestTime;
 do {
  cancelled(signal);
  const args={context_handle:contextHandle,view,limit:100};
  if(categorySupported) args.category=category;
  if(query!==undefined) args.query=query;
  if(status!==undefined) args.status=status;
  if(cursor) args.cursor=clone(cursor);
  const envelope=await listFeedback(args);
  cancelled(signal);
  const data=envelope?.structuredContent;
  if(!object(envelope) || envelope.isError===true || !object(data) || Object.hasOwn(data,'error') || !object(data.result) || Object.hasOwn(data.result,'error')) fail('native list read failed');
  const result=data.result;
  if(!Array.isArray(result.feedback) || result.feedback.length>100) fail('malformed feedback page');
  for(const row of result.feedback) {
   const time=validateRow(row);
   if(ids.has(row.feedback_id)) fail('duplicate feedback ID');
   ids.add(row.feedback_id);
   if(status!=null && row.status!==status) fail('server status mismatch');
   if(query!=null && !row.title.toLowerCase().includes(query.toLowerCase())) fail('server query mismatch');
   if(categorySupported && row.category!==category) fail('server category mismatch');
   if(row.category!==category || !actionable.has(row.status)) continue;
   const order=best ? severity[row.severity]-severity[best.severity] || compareInstant(time,bestTime) || ascii(row.feedback_id,best.feedback_id) : -1;
   if(order<0) {best=clone(row);bestTime=time;}
  }
  const next=result.next_cursor;
  if(next===null || next===undefined) break;
  validateCursor(next);
  if(!result.feedback.length) fail('empty page with continuation');
  const key=JSON.stringify([instant(next.created_at),next.feedback_id]);
  if(cursors.has(key) || (cursor && compareCursor(next,cursor)>=0)) fail('cursor cycle or nonprogress');
  cursors.add(key);cursor=clone(next);
 } while(true);
 cancelled(signal);
 return {result:{feedback:best}};
}
module.exports={nextFeedback};
