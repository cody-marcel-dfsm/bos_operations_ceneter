import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import vm from 'node:vm';
import {createRequire} from 'node:module';
const require = createRequire(import.meta.url);
const root = new URL('../', import.meta.url);
const source = '../source/platform/feedback-next/scripts/feedback-next.cjs';
const load = () => require(source).nextFeedback;
const row = (feedback_id, overrides = {}) => ({feedback_id,title:'Synthetic feedback',category:'rollout',status:'open',severity:'high',created_at:'2099-01-01T00:00:00Z',...overrides});
const page = (feedback, next_cursor=null) => ({structuredContent:{result:{feedback,next_cursor}},isError:false});
const options = listFeedback => ({category:'rollout',view:'team',categorySupported:true,contextHandle:'synthetic-fresh-handle',listFeedback});
const cursor = item => ({created_at:item.created_at,feedback_id:item.feedback_id});

test('next-item route precedes exhaustive review and public executable is packaged',async()=>{
 const text=await readFile(new URL('source/platform/submit-feedback/SKILL.md',root),'utf8');
 assert.ok(text.indexOf('## Next item in a lane') >= 0);
 assert.ok(text.indexOf('## Next item in a lane') < text.indexOf('## Complete feedback review'));
 assert.match(text,/feedback-next/);
 assert.match(text,/Broad review requests retain/);
 const product=JSON.parse(await readFile(new URL('products/bos/product.json',root)));
 assert.ok(product.includes.includes('platform/feedback-next'));
 assert.equal(typeof load(),'function');
});

test('selection ranks states, severity, UTC instants and stable IDs across sequential pages',async()=>{
 const first=[row('Z',{severity:'low',created_at:'2099-03-01T00:00:00Z'}),row('A',{severity:'blocking',created_at:'2099-02-01T00:00:00Z'})];
 const second=[row('C',{created_at:'2099-01-01T00:00:00Z'}),row('B',{severity:'blocking',created_at:'2098-12-31T17:00:00-07:00',status:'reopened'}),row('A0',{severity:'blocking',status:'acknowledged'}),row('0',{status:'resolved',severity:'blocking',created_at:'2097-01-01T00:00:00Z'})];
 const calls=[];let active=false;
 const result=await load()(options(async args=>{assert.equal(active,false);active=true;calls.push(args);await Promise.resolve();active=false;return calls.length===1?page(first,cursor(first.at(-1))):page(second);}));
 assert.deepEqual(result,{result:{feedback:second[2]}});
 assert.deepEqual(calls,[{context_handle:'synthetic-fresh-handle',view:'team',category:'rollout',limit:100},{context_handle:'synthetic-fresh-handle',view:'team',category:'rollout',limit:100,cursor:cursor(first.at(-1))}]);
});

test('submillisecond timestamps order exactly and valid nonactionable states produce null',async()=>{
 const items=[row('A',{created_at:'2099-01-01T00:00:00.000002Z'}),row('B',{created_at:'2099-01-01T00:00:00.000001Z'})];
 assert.equal((await load()(options(async()=>page(items)))).result.feedback.feedback_id,'B');
 for(const status of ['received','resolved','verified','closed','wontfix']) assert.deepEqual(await load()(options(async()=>page([row('A',{status})]))),{result:{feedback:null}});
 assert.deepEqual(await load()(options(async()=>page([]))),{result:{feedback:null}});
});

test('schema-compatible local category filter preserves selected view and omits unsupported category',async()=>{
 const calls=[];const wanted=row('A');
 const result=await load()({...options(async args=>{calls.push(args);return page([row('B',{category:'demo',severity:'blocking'}),wanted]);}),categorySupported:false,view:'mine'});
 assert.deepEqual(result,{result:{feedback:wanted}});
 assert.deepEqual(calls,[{context_handle:'synthetic-fresh-handle',view:'mine',limit:100}]);
});

test('unavailable bridge and invalid scope fail before reads',async()=>{
 for(const edit of [{listFeedback:null},{contextHandle:''},{category:'invented'},{view:'unknown'},{categorySupported:undefined}]) {
  let calls=0;await assert.rejects(load()({...options(async()=>{calls++;return page([]);}),...edit}));assert.equal(calls,0);
 }
 await assert.rejects(load()({...options(null)}),/host_capability_unavailable/);
});

test('malformed rows and impossible or timezone-free timestamps never yield a winner',async()=>{
 const bad=[{category:'demo'},{category:'invented'},{status:'future'},{severity:'urgent'},{feedback_id:''},{title:''},{created_at:'2099-02-30T00:00:00Z'},{created_at:'2099-01-01T00:00:00'},{created_at:'2099-01-01T24:00:00Z'},{created_at:'2099-01-01T00:00:00+25:00'}];
 for(const edit of bad) await assert.rejects(load()(options(async()=>page([row('A'),row('B',edit)]))));
});

test('error envelopes, interrupted and denied pages preserve failure without retry or partial success',async()=>{
 for(const error of [{isError:true,structuredContent:{result:{feedback:[]}}},{structuredContent:{error:{code:'authorization_denied'}}},{structuredContent:{result:{}}},{content:[{type:'text',text:'{"result":{"feedback":[]}}'}]}]) await assert.rejects(load()(options(async()=>error)));
 for(const failure of [()=>{throw new Error('denied');},()=>({structuredContent:{error:{code:'forbidden'}}})]) {
  let calls=0;await assert.rejects(load()(options(async()=>{calls++;return calls===1?page([row('A')],cursor(row('A'))):failure();})));assert.equal(calls,2);
 }
 const controller=new AbortController();let calls=0;
 await assert.rejects(load()({...options(async()=>{calls++;controller.abort();return page([row('A')]);}),signal:controller.signal}),/cancel/i);assert.equal(calls,1);
});

test('malformed, repeated, nonprogressing cursors and duplicate IDs refuse incomplete selection',async()=>{
 for(const value of ['bad',{}, {...cursor(row('A')),extra:true},{created_at:'invalid',feedback_id:'A'}]) await assert.rejects(load()(options(async()=>page([row('A')],value))));
 let calls=0;await assert.rejects(load()(options(async()=>{calls++;return page([row(calls===1?'A':'B')],cursor(row('A')));})));assert.equal(calls,2);
 calls=0;await assert.rejects(load()(options(async()=>{calls++;return calls===1?page([row('A')],cursor(row('A'))):page([row('A')]);})));assert.equal(calls,2);
 calls=0;await assert.rejects(load()(options(async()=>{calls++;return calls===1?page([row('B')],cursor(row('B'))):page([row('A')],cursor(row('Z')));})));assert.equal(calls,2);
 await assert.rejects(load()(options(async()=>page([],cursor(row('A'))))));
});

test('generated consumers execute canonical bytes and preserve routing/preflights',async()=>{
 const canonical=await readFile(new URL('source/platform/feedback-next/scripts/feedback-next.cjs',root),'utf8');
 for(const client of ['codex','claude','copilot','gemini','muse']) {
  const base=client==='copilot'?'clients/copilot/products/bos/skills/':client==='gemini'?`clients/${client}/extensions/bos/skills/`:`clients/${client}/plugins/bos/skills/`;
  const bytes=await readFile(new URL(`${base}feedback-next/scripts/feedback-next.cjs`,root),'utf8');assert.equal(bytes,canonical);
  const module={exports:{}};new Function('module','exports',bytes)(module,module.exports);
  assert.equal((await module.exports.nextFeedback(options(async()=>page([row('A')])))).result.feedback.feedback_id,'A');
  assert.deepEqual(await module.exports.nextFeedback(options(async()=>page([]))),{result:{feedback:null}});
  await assert.rejects(module.exports.nextFeedback(options(null)),/host_capability_unavailable/);
  const skill=await readFile(new URL(`${base}feedback-next/SKILL.md`,root),'utf8');assert.match(skill,/bos_get_context/);assert.match(skill,/mutation/i);
  const submit=await readFile(new URL(`${base}submit-feedback/SKILL.md`,root),'utf8');assert.match(submit,/## Next item in a lane/);
 }
});

test('host runtime executes unmodified helper without structuredClone or AbortController',async()=>{
 const bytes=await readFile(new URL('source/platform/feedback-next/scripts/feedback-next.cjs',root),'utf8');
 const module={exports:{}};vm.runInNewContext(bytes,{module,structuredClone:undefined,AbortController:undefined});
 let calls=0;const result=await module.exports.nextFeedback(options(async()=>++calls===1?page([row('B')],cursor(row('B'))):page([row('A')])));
 assert.equal(result.result.feedback.feedback_id,'A');assert.equal(calls,2);
});


test('requested query and status persist across pages and unsupported or violated refinements fail',async()=>{
 const calls=[];const first=row('B',{status:'in_progress',title:'matching title'}),second=row('A',{status:'in_progress',title:'Matching title'});
 const filters={query:'matching title',status:'in_progress',supportedFilters:['query','status']};
 const result=await load()({...options(async args=>{calls.push(args);return calls.length===1?page([first],cursor(first)):page([second]);}),...filters});
 assert.equal(result.result.feedback.feedback_id,'A');assert.equal(calls.length,2);
 for(const args of calls){assert.equal(args.query,filters.query);assert.equal(args.status,filters.status);}
 let count=0;await assert.rejects(load()({...options(async()=>{count++;return page([]);}),query:'refinement'}));assert.equal(count,0);
 for(const bad of [row('A',{title:'unrelated',status:'in_progress'}),row('A',{title:'matching title',status:'open'})])await assert.rejects(load()({...options(async()=>page([bad])),...filters}));
});
