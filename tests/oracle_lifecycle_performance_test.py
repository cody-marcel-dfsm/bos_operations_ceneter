"""Curated real native lifecycle fixtures; no network or model invocation."""
from pathlib import Path
import importlib.util,json,os,sys,tempfile,unittest
from unittest.mock import patch
from contextlib import contextmanager
import copy
ROOT=Path(__file__).resolve().parents[1];OUT=ROOT/'Vault/tmp/oracle-lifecycle-performance-fixtures';OUT.mkdir(parents=True,exist_ok=True)
sys.path.insert(0,str(ROOT));sys.path.insert(0,str(ROOT/'tests'))
from tools import validation_contract as v,oracle_approval as o,oracle_parallel as parallel
import oracle_spec_test as owned
import oracle_review_series as series
import publication_admission_test as pubtests
import oracle_lifecycle_test as lifecycle_tests
import oracle_parallel_test as parallel_tests
scope=getattr(v,'_raw_fact_verification',lambda f:f);measure=[]
class Facts(owned.Fixture):
 def setUp(self):
  original=tempfile.TemporaryDirectory
  def temporary(*a,**kw):kw['dir']=OUT;return original(*a,**kw)
  hook=patch.object(tempfile,'TemporaryDirectory',temporary);hook.start();self.addCleanup(hook.stop);super().setUp()
  (self.root/v.SELECTION).write_text('{"value":1}');self.head=self.commit('synthetic raw JSON object')
 def counted(self,body):
  original=v.subprocess.run;calls=[]
  def run(argv,*a,**kw):
   if list(argv[:2])==['git','show']:calls.append(tuple(argv))
   return original(argv,*a,**kw)
  with patch.object(v.subprocess,'run',side_effect=run):value=scope(body)(self.root)
  return value,len(calls)
 def test_repeated_full_sha_raw_read_and_fresh_final_read(self):
  def probe(root):return [v.blob(root,self.head,v.SELECTION) for _ in range(8)]
  result,count=self.counted(probe);self.assertEqual(result,[{'value':1}]*8);measure.append({'case':'eight_equivalent_literal_SHA_reads','git_show_calls':count,'expected_optimized':2})
  self.assertEqual(count,2)
 def test_each_invocation_resets_and_decoding_is_independent(self):
  def probe(root):
   first=v.blob(root,self.head,v.SELECTION);first['value']=99
   return v.blob(root,self.head,v.SELECTION)
  one,n1=self.counted(probe);two,n2=self.counted(probe);self.assertEqual(one,{'value':1});self.assertEqual(two,{'value':1});self.assertEqual(n1,2);self.assertEqual(n2,2)
 def test_current_HEAD_and_working_source_are_fresh(self):
  def probe(root):
   first=v.blob(root,'HEAD',v.SELECTION);(root/v.SELECTION).write_text('{"value":2}');self.commit('fresh current HEAD')
   second=v.blob(root,'HEAD',v.SELECTION);return first,second
  result,count=self.counted(probe);self.assertEqual(result,({'value':1},{'value':2}));self.assertEqual(count,2)
 def test_failed_reads_and_invalid_JSON_are_never_cached(self):
  def missing(root):return [v.blob(root,'0'*40,v.SELECTION) for _ in range(2)]
  result,count=self.counted(missing);self.assertEqual(result,[None,None]);self.assertEqual(count,2)
  (self.root/v.SELECTION).write_text('invalid synthetic JSON');bad=self.commit('invalid raw JSON')
  def invalid(root):
   for _ in range(2):
    with self.assertRaises(json.JSONDecodeError):v.blob(root,bad,v.SELECTION)
  _,count=self.counted(invalid);self.assertEqual(count,2)
 def test_removed_object_cannot_pass_final_fact_check(self):
  def probe(root):
   self.assertIsNotNone(v.blob(root,self.head,v.SELECTION));(root/'.git/objects'/self.head[:2]/self.head[2:]).unlink()
   if v.blob(root,self.head,v.SELECTION) is None:raise ValueError('fresh object missing')
  with self.assertRaises(ValueError):self.counted(probe)
 def test_replacement_ref_movement_is_not_hidden(self):
  (self.root/v.SELECTION).write_text('{"value":2}');other=self.commit('synthetic replacement content')
  def probe(root):
   one=v.blob(root,self.head,v.SELECTION);self.git('replace',self.head,other);two=v.blob(root,self.head,v.SELECTION)
   if one!=two:raise ValueError('raw replacement moved')
  with self.assertRaises(ValueError):self.counted(probe)
 def test_existing_replacement_route_uses_fresh_uncached_reads(self):
  (self.root/v.SELECTION).write_text('{"value":2}');other=self.commit('synthetic replacement content');self.git('replace',self.head,other)
  def probe(root):return [v.blob(root,self.head,v.SELECTION) for _ in range(3)]
  result,count=self.counted(probe);self.assertEqual(result,[{'value':2}]*3);self.assertEqual(count,3)
 def test_other_repository_is_not_a_fact_hit_and_orphan_ancestry_stays_fresh(self):
  other=owned.Fixture();other.setUp();self.addCleanup(other.doCleanups)
  (other.root/v.SELECTION).write_text('{"value":2}');different=other.commit('other owner object')
  def probe(root):
   one=v.blob(root,self.head,v.SELECTION);two=v.blob(other.root,different,v.SELECTION)
   orphan=self.git('commit-tree',self.git('rev-parse',self.head+'^{tree}'),'-m','synthetic orphan')
   self.assertNotEqual(v.subprocess.run(['git','merge-base','--is-ancestor',self.head,orphan],cwd=root,capture_output=True).returncode,0)
   return one,two
  result,_=self.counted(probe);self.assertEqual(result,({'value':1},{'value':2}))

class Timing(unittest.TestCase):
 def test_nested_native_phase_trace_reconciles_critical_path(self):
  import time
  with tempfile.TemporaryDirectory(dir=OUT) as tmp:
   root=Path(tmp);run=root/'.git/oracle/runs/timing';run.mkdir(parents=True)
   if True:
    owner=o._METADATA_ROOT.set(root);token=o._RUN.set(run)
    try:
     started=time.monotonic()
     with o._phase('outer_seconds'):
      time.sleep(.01)
      with o._phase('inner_seconds'):time.sleep(.01)
     elapsed=time.monotonic()-started
    finally:o._RUN.reset(token);o._METADATA_ROOT.reset(owner)
   path=run/'timing-spans.json'
   self.assertTrue(path.is_file(),'Native nested timings provide no reconciled exclusive critical-path evidence')
   trace=json.loads(path.read_text());spans=trace['spans']
   self.assertEqual({s['name'] for s in spans},{'outer_seconds','inner_seconds'})
   self.assertTrue(all(s['exclusive_seconds']>=0 for s in spans))
   self.assertLessEqual(sum(s['exclusive_seconds'] for s in spans),elapsed+.02)
   self.assertGreaterEqual(sum(s['exclusive_seconds'] for s in spans),.019)

class ConcernRetention(series.ReviewSeries):
 def setUp(self):
  original=tempfile.TemporaryDirectory
  def temporary(*a,**kw):kw['dir']=OUT;return original(*a,**kw)
  hook=patch.object(tempfile,'TemporaryDirectory',temporary);hook.start();self.addCleanup(hook.stop);super().setUp()
 def assessed(self,context):
  result=self.result(context);rows=[]
  for concern in parallel.INTEGRATION_CHECKS:
   closure=context.get('integration_closures',{}).get(concern)
   scope=closure or parallel.integration_scope(context['candidate_tree'],context['publication_scope'],context['required_coverage_paths'],context['input_hashes'],context['prior_findings'])
   names=closure['paths'] if closure else [p for p in context['input_hashes'] if p.startswith('@proposal/') or p in context['guards']['authority_digests']]
   rows.append({'concern':concern,'status':'REVIEWED','scope':scope,'inputs':[{'path':p,'digest':context['input_hashes'][p]} for p in names],'reason':'Synthetic independent assessment of the complete native concern closure'})
  result['integration_checkpoints']=rows;return result
 def test_unrelated_source_delta_retains_closed_governing_concern(self):
  self.submit(self.assessed)
  self.git('commit','-qm','synthetic first independently assessed candidate')
  self.change('peer.py','unrelated peer change after governing assessment\n')
  self.submit(self.assessed)
  context=self.contexts[-1]
  self.assertIn('governing-criteria',{row['concern'] for row in context['reusable_integration']},'Whole-tree change discards unchanged governing concern evidence')
  self.assertEqual(context['candidate_tree'],o._review_tree(self.root))
 def test_dependency_change_invalidates_relevant_concern(self):
  self.submit(self.assessed);self.git('commit','-qm','synthetic assessed source')
  self.change('dependency.py','changed imported dependency\n');self.submit(self.assessed)
  self.assertNotIn('dependencies',{row['concern'] for row in self.contexts[-1]['reusable_integration']})

class PreparedHistory(pubtests.PublicationAdmission):
 def setUp(self):
  original=tempfile.TemporaryDirectory
  def temporary(*a,**kw):kw['dir']=OUT;return original(*a,**kw)
  hook=patch.object(tempfile,'TemporaryDirectory',temporary);hook.start();self.addCleanup(hook.stop);super().setUp()
 def test_real_prepared_publication_consumes_producer_history_checkpoint(self):
  from tools import publication_admission as publication,shipment_state
  self.submit(True,authentication=True)
  self.fixture.submit(lambda context:dict(self.fixture.result(context),authentication_impact='AUTHENTICATION',owner_approval_status='MISSING',protected_effects={'active':[self.effect(context)],'dispositions':[]}))
  shipment_state.record_validated(self.root)
  owner=self.root/'Vault/tmp/performance-authority.json';owner.write_text('{}')
  authorization=self.native_authorize(owner)
  prepared=publication.prepare(self.root,'HEAD',self.ref,'main-promotion',authorization=Path(authorization['path']),execute=self.execute,refresh=False)
  original=v.require_history
  with patch.object(v,'require_history',wraps=original) as repeated:
   outcome=publication.publish_prepared(self.root,Path(prepared['prepared_file']),execute=self.execute)
  self.assertEqual(outcome['state'],'PUBLISHED')
  self.assertEqual(repeated.call_count,0,'Prepared native publication repeats complete historical authentication')

SCHEDULER_CHILD = r"""
import fcntl,json,os,subprocess,sys,time
from pathlib import Path
state=Path(os.environ['BOC_SYNTHETIC_SCHEDULER_STATE']);mode=os.environ['BOC_SYNTHETIC_SCHEDULER_MODE']
def update(change):
 with state.open('r+') as f:
  fcntl.flock(f,fcntl.LOCK_EX);value=json.load(f);change(value);f.seek(0);json.dump(value,f);f.truncate();f.flush()
def begin(value):
 value['active']+=1;value['maximum']=max(value['maximum'],value['active']);value['cases'].append(sys.argv[-1]);value['children'].append(os.getpid())
update(begin)
if mode!='normal':
 child=subprocess.Popen([sys.executable,'-c','import time;time.sleep(30)'])
 update(lambda value:value['descendants'].append(child.pid))
if mode=='failure':sys.exit(7)
if mode=='overflow':
 for _ in range(20):os.write(2,b'x'*131072)
 time.sleep(30)
if mode=='hang':time.sleep(30)
time.sleep(.04)
update(lambda value:value.__setitem__('active',value['active']-1))
print(json.dumps({'tests':1,'failures':0,'errors':0,'skips':0,'selected':[sys.argv[-1]]}))
"""

class Scheduler(unittest.TestCase):
 def test_actual_wrapper_bounds_two_children_and_drains_owned_groups(self):
  import os,signal,subprocess,time
  expected=[c+'.'+n for c,n in INTERACTIONS]+list(EXTERNAL)
  def alive(pid):
   state=subprocess.run(['ps','-p',str(pid),'-o','stat='],capture_output=True,text=True).stdout.strip()
   return bool(state and not state.startswith('Z'))
  unrelated=subprocess.Popen([sys.executable,'-c','import time;time.sleep(30)'],start_new_session=True)
  try:
   for mode in ('normal','failure','overflow','hang'):
    with tempfile.TemporaryDirectory(dir=OUT,prefix='scheduler-') as temporary:
     directory=Path(temporary);binary=directory/'bin';binary.mkdir();fake=binary/'python3'
     fake.write_text('#!'+sys.executable+'\n'+SCHEDULER_CHILD);fake.chmod(0o700)
     state=directory/'state.json';state.write_text(json.dumps({'active':0,'maximum':0,'cases':[],'children':[],'descendants':[]}))
     env={**os.environ,'PATH':str(binary)+os.pathsep+os.environ['PATH'],
          'BOC_SYNTHETIC_SCHEDULER_STATE':str(state),'BOC_SYNTHETIC_SCHEDULER_MODE':mode}
     command=['node','--test','--test-concurrency=1','tests/oracle-lifecycle-performance-integrity.test.mjs']
     process=subprocess.Popen(command,cwd=ROOT,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,start_new_session=True)
     try:
      if mode=='hang':
       deadline=time.monotonic()+5
       while time.monotonic()<deadline:
        try:
         if len(json.loads(state.read_text())['children'])>=2:break
        except json.JSONDecodeError:pass
        time.sleep(.02)
       process.terminate()
      stdout,stderr=process.communicate(timeout=8)
     finally:
      if process.poll() is None:
       os.killpg(process.pid,signal.SIGKILL);process.communicate()
     observed=json.loads(state.read_text())
     if mode=='normal':
      self.assertEqual(process.returncode,0,stderr)
      self.assertEqual(sorted(observed['cases']),sorted(expected));self.assertEqual(len(observed['cases']),len(set(observed['cases'])))
      self.assertEqual(observed['maximum'],2,'Actual selected wrapper serializes independent deterministic child cases')
      self.assertIn('# tests '+str(len(expected)),stdout)
     else:
      self.assertNotEqual(process.returncode,0,'Failed/cancelled/overflow fixture must never pass')
     deadline=time.monotonic()+3
     pids=[*observed['children'],*observed['descendants']]
     while any(alive(pid) for pid in pids) and time.monotonic()<deadline:time.sleep(.02)
     self.assertFalse([pid for pid in pids if alive(pid)],'Scheduler left an owned process group alive')
     self.assertIsNone(unrelated.poll(),'Scheduler cleanup signaled an unrelated process')
  finally:
   unrelated.terminate()
   try:unrelated.wait(timeout=2)
   except subprocess.TimeoutExpired:unrelated.kill();unrelated.wait()

@contextmanager
def origin_fixture():
 # Fixture-local context isolation preserves the real native constructor/guards.
 tokens=[(variable,variable.set(value)) for variable,value in
         ((o._RUN,None),(o._CONTROLLER,None),(o._TIMING_DIRECTORY,None),(o._TIMING_STACK,()))]
 case=owned.NativeDelta('runTest');case.setUp()
 try:
  for name in o.REVIEW_POLICY_MODULES:
   path=case.root/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_bytes((ROOT/name).read_bytes())
  for name in o.AUTHORITY_PATHS:
   path=case.root/name;path.parent.mkdir(parents=True,exist_ok=True);path.write_text('Synthetic native fixture authority\n')
  case.base=case.commit('native origin fixture source closure')
  prior,context,delta=case.prepared_delta();candidate=case.git('rev-parse','HEAD')
  archive=case.root/'.git/oracle/proposals'/(context['binding']['prior_proposal_sha256']+'.json')
  assert v.native_proposal_record(case.root,archive,prior,candidate)
  case.git('remote','add','origin','https://code.example.invalid/synthetic/repository.git')
  case.git('update-ref','refs/remotes/origin/main',candidate)
  yield case,prior,candidate
 finally:
  case.doCleanups()
  for variable,token in reversed(tokens):variable.reset(token)

def origin_producer(mode='normal'):
 with origin_fixture() as (case,prior,candidate):
  pointer=case.root/'.git/oracle/lifecycle-origin.json';before=pointer.read_bytes()
  original_archive=case.root/json.loads(before)['proposal_file'];original_bytes=original_archive.read_bytes()
  original=o._proposal_origin;stage={'reviewed':False,'post_calls':0,'all_calls':0}
  config=case.root/'.git/config';config_before=config.read_bytes()
  old_selection=(case.root/v.SELECTION).read_bytes();old_proposal=o.proposal_path(case.root).read_bytes()
  def observed(*args,**kwargs):
   stage['all_calls']+=1
   if stage['reviewed']:stage['post_calls']+=1
   result=original(*args,**kwargs)
   if stage['reviewed'] and mode=='late_input':
    folder=case.root/'.git/oracle/lifecycle-completions';folder.mkdir(exist_ok=True);(folder/'unassessed.json').write_text('{}')
   if stage['reviewed'] and mode=='late_config':case.git('config','user.name','Changed synthetic configuration')
   if stage['reviewed'] and mode=='late_source':
    (case.root/'README.md').write_text('Late descendant after complete proof\n');case.commit('late source movement')
   return result
  def reviewer(*args):
   stage['reviewed']=True
   if mode=='reviewer_error':raise o.OracleApprovalError('Synthetic independent reviewer execution failure')
   if mode=='missing_observed':pointer.unlink()
   if mode=='tamper_pointer':pointer.write_bytes(before+b' ')
   if mode=='tamper_archive':original_archive.write_bytes(original_bytes+b' ')
   if mode=='transitive':
    folder=case.root/'.git/oracle/lifecycle-completions';folder.mkdir(exist_ok=True);(folder/'unassessed.json').write_text('{}')
   if mode=='config_failure':case.git('config','extensions.objectFormat','invalid-synthetic-format')
   if mode=='descendant':
    (case.root/'README.md').write_text('Legitimate descendant before complete proof\n');case.commit('legitimate source advancement')
   if mode=='orphan':
    orphan=case.git('commit-tree',case.git('rev-parse','HEAD^{tree}'),'-m','unrelated synthetic root')
    case.git('update-ref','refs/heads/main',orphan)
   selected=dict(copy.deepcopy(prior['selection']),revision_of=prior['contract_sha256'])
   return dict(owned.APPROVED,review_status='COMPLETE',verdict='REJECTED' if mode=='rejected' else 'APPROVED',validation_selection=selected)
  failure=None;result=None
  try:
   with patch.object(o,'_review_settings_binding',return_value={'model':'synthetic','reasoning_effort':None}),patch.object(o,'_fresh_origin',return_value=candidate),patch.object(o,'_proposal_origin',side_effect=observed):
    result=o.review_proposal(case.root,'Problem: repeated native origin work. Cause: duplicate completed history. Recommended change: preserve fresh native checks once.',[],None,reviewer)
  except Exception as exc:failure=exc
  finally:
   # Restore only controlled synthetic config data so cold result inspection works.
   if mode=='config_failure':config.write_bytes(config_before)
  preserved=pointer.exists() and pointer.read_bytes()==before
  unchanged=(case.root/v.SELECTION).read_bytes()==old_selection and o.proposal_path(case.root).read_bytes()==old_proposal
  return {'stage':stage,'result':result,'failure':failure,'origin_preserved':preserved,
          'active_unchanged':unchanged,'original_archive_preserved':original_archive.read_bytes()==original_bytes}

def check_origin_boundary_controls(assertions):
 for mode in ('missing_observed','tamper_pointer','tamper_archive','transitive','config_failure','orphan','reviewer_error','late_input','late_config','late_source'):
  with assertions.subTest(origin_boundary=mode):
   value=origin_producer(mode)
   assertions.assertIsNotNone(value['failure'],'Actual native producer must refuse '+mode)
   assertions.assertTrue(value['active_unchanged'],'Failed native proof published an active proposal/selector: '+mode)
 for mode in ('descendant','rejected'):
  with assertions.subTest(origin_boundary=mode):
   value=origin_producer(mode);assertions.assertIsNone(value['failure'],str(value['failure']))
   assertions.assertEqual(value['result']['verdict'],'REJECTED' if mode=='rejected' else 'APPROVED')
   assertions.assertTrue(value['origin_preserved']);assertions.assertTrue(value['original_archive_preserved'])
 with origin_fixture() as (case,prior,candidate):
  pointer=case.root/'.git/oracle/lifecycle-origin.json';before=pointer.read_bytes();pointer.unlink()
  archive=case.root/'.git/oracle/proposals';raw=next(path.read_bytes() for path in archive.glob('*.json') if json.loads(path.read_bytes()).get('validation_contract')==prior)
  original=o._proposal_origin
  with patch.object(o,'_proposal_origin',wraps=original) as proof:
   returned=o._record_lifecycle_origin(case.root,raw)
  assertions.assertEqual(returned,pointer);assertions.assertEqual(pointer.read_bytes(),before)
  assertions.assertEqual(proof.call_count,1,'Initial discovery must retain the complete native proof')

class OriginWork(unittest.TestCase):
 def test_ordinary_native_producer_proves_effective_origin_once_after_review(self):
  value=origin_producer();self.assertIsNone(value['failure'],str(value['failure']))
  self.assertEqual(value['result']['verdict'],'APPROVED');self.assertTrue(value['origin_preserved']);self.assertTrue(value['original_archive_preserved'])
  measure.append({'case':'ordinary_native_origin_calls','post_review_full_origin_calls':value['stage']['post_calls'],'overall_full_origin_calls':value['stage']['all_calls']})
  self.assertEqual(value['stage']['post_calls'],1,'Native proposal repeats full effective-origin proof after reviewer completion')
  check_origin_boundary_controls(self)

class OriginInteraction(parallel_tests.ParallelReview):
 def test_child_execution_failure_and_final_context_movement_fail_closed(self):
  super().test_child_execution_failure_and_final_context_movement_fail_closed()
  check_origin_boundary_controls(self)

GROUP_CLEANUP_CHILD=r'''import fcntl,json,os,subprocess,sys,time
from pathlib import Path
state=Path(os.environ['BOC_GROUP_STATE']);lock=Path(os.environ['BOC_GROUP_LOCK']);method=sys.argv[-1]
def exists(pid):
 try:os.kill(pid,0);return True
 except ProcessLookupError:return False
 except PermissionError:return True
def descendant_live(pid):
 if not pid:return False
 result=subprocess.run(['ps','-p',str(pid),'-o','stat='],capture_output=True,text=True,timeout=1)
 value=result.stdout.strip();return bool(value and not value.startswith('Z'))
def update(change):
 with lock.open('a+') as guard:
  fcntl.flock(guard,fcntl.LOCK_EX);value=json.loads(state.read_text());change(value)
  temporary=state.with_name(state.name+'.'+str(os.getpid()));temporary.write_text(json.dumps(value));temporary.replace(state)
  fcntl.flock(guard,fcntl.LOCK_UN)
def register(value):
 value['workers'].append({'pid':os.getpid(),'group':os.getpgrp(),'method':method,'active':True})
 groups={row['group'] for row in value['workers'] if row['active'] and exists(row['pid'])}
 if descendant_live(value.get('descendant')):groups.add(value['descendant_group'])
 value['maximum_groups']=max(value['maximum_groups'],len(groups))
update(register)
if method==os.environ['BOC_GROUP_TARGET']:
 Path(os.environ['BOC_GROUP_MARKER']).write_text(str(os.getpgrp()))
 child=subprocess.Popen([sys.executable,'-c','import os,signal,time;from pathlib import Path;signal.signal(signal.SIGTERM,signal.SIG_IGN);Path(os.environ["BOC_GROUP_READY"]).write_text(str(os.getpid()));time.sleep(30)'],stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 update(lambda value:value.update(descendant=child.pid,descendant_group=os.getpgrp()))
 ready=Path(os.environ['BOC_GROUP_READY']);limit=time.monotonic()+3
 while not ready.exists() and time.monotonic()<limit:time.sleep(.01)
 update(lambda value:value.update(ready=ready.exists()))
 mode=os.environ['BOC_GROUP_MODE']
 if mode in ('cancellation','timeout'):time.sleep(30)
 if mode=='overflow':
  for _ in range(20):os.write(2,b'x'*131072)
  time.sleep(30)
 if mode=='failure':
  update(lambda value:[row.update(active=False) for row in value['workers'] if row['pid']==os.getpid()]);sys.exit(7)
else:time.sleep(.06)
update(lambda value:[row.update(active=False) for row in value['workers'] if row['pid']==os.getpid()])
print(json.dumps({'tests':1,'failures':0,'errors':0,'skips':0,'selected':[method]}))
'''
GROUP_CLEANUP_CLOCK=r'''import {appendFileSync} from 'node:fs';
const realSetTimeout=globalThis.setTimeout;
globalThis.setTimeout=function(callback,milliseconds,...arguments_){
 if(milliseconds===120000&&new Error().stack.includes('oracle-lifecycle-performance-integrity.test.mjs')){
  appendFileSync(process.env.BOC_GROUP_CLOCK,JSON.stringify({requested:milliseconds,actualWrapper:true})+'\n');
  return realSetTimeout(callback,500,...arguments_);
 }
 return realSetTimeout(callback,milliseconds,...arguments_);
};
'''
class GroupCleanup(unittest.TestCase):
 def test_leader_close_preserves_bounded_owned_group_cleanup(self):
  import signal,subprocess,time
  expected=[c+'.'+n for c,n in INTERACTIONS]+list(EXTERNAL)
  def alive(pid):
   value=subprocess.run(['ps','-p',str(pid),'-o','stat='],capture_output=True,text=True).stdout.strip()
   return bool(value and not value.startswith('Z'))
  def snapshot(path):
   try:return json.loads(path.read_text())
   except (OSError,ValueError):return {}
  unrelated=subprocess.Popen([sys.executable,'-c','import time;time.sleep(120)'],start_new_session=True,stdin=subprocess.DEVNULL,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
  protected={os.getpgrp(),os.getpgid(unrelated.pid)}
  try:
   for mode in ('normal','failure','cancellation','overflow','timeout'):
    with self.subTest(group_cleanup=mode),tempfile.TemporaryDirectory(dir=OUT,prefix='leader-close-') as temporary:
     directory=Path(temporary);binary=directory/'bin';binary.mkdir();fake=binary/'python3'
     fake.write_text('#!'+sys.executable+'\n'+GROUP_CLEANUP_CHILD);fake.chmod(0o700)
     state=directory/'state.json';state.write_text(json.dumps({'workers':[],'maximum_groups':0,'ready':False}))
     marker=directory/'group';ready=directory/'ready';clock=directory/'clock.jsonl';shim=directory/'clock.mjs';shim.write_text(GROUP_CLEANUP_CLOCK)
     environment={**os.environ,'PATH':str(binary)+os.pathsep+os.environ['PATH'],'BOC_GROUP_STATE':str(state),'BOC_GROUP_LOCK':str(directory/'lock'),'BOC_GROUP_TARGET':'CohortControl.test_child_execution_failure_and_final_context_movement_fail_closed','BOC_GROUP_MARKER':str(marker),'BOC_GROUP_READY':str(ready),'BOC_GROUP_MODE':mode,'BOC_GROUP_CLOCK':str(clock)}
     environment.pop('NODE_TEST_CONTEXT',None)
     command=['node',*(['--import',str(shim)] if mode=='timeout' else []),'--test','--test-concurrency=1','tests/oracle-lifecycle-performance-integrity.test.mjs']
     process=subprocess.Popen(command,cwd=ROOT,env=environment,stdout=subprocess.PIPE,stderr=subprocess.PIPE,text=True,start_new_session=True)
     try:
      if mode=='cancellation':
       limit=time.monotonic()+5
       while time.monotonic()<limit and process.poll() is None and not snapshot(state).get('ready'):time.sleep(.02)
       self.assertTrue(snapshot(state).get('ready'),'Cancellation must reach a ready SIGTERM-ignoring descendant')
       process.terminate()
      stdout,stderr=process.communicate(timeout=10);observed=snapshot(state)
      self.assertTrue(observed.get('ready'),'Probe failed before real descendant readiness: '+stderr)
      self.assertIn('descendant',observed)
      time.sleep(2.2)
      survivor=alive(observed['descendant'])
      measure.append({'case':'leader_close_group_cleanup','mode':mode,'wrapper_status':process.returncode,'surviving_descendant':survivor,'maximum_owned_groups':observed['maximum_groups']})
      self.assertFalse(survivor,'Owned SIGTERM-ignoring descendant survived leader/pipe closure and cleanup deadline')
      self.assertLessEqual(observed['maximum_groups'],2,'Resource slot was reused while its owned group remained alive')
      methods=[row['method'] for row in observed['workers']]
      self.assertEqual(len(methods),len(set(methods)));self.assertTrue(set(methods)<=set(expected))
      self.assertIsNone(unrelated.poll(),'Cleanup signalled an unrelated process')
      if mode!='normal':self.assertNotEqual(process.returncode,0,'Faulted or cancelled wrapper must not pass')
      if mode=='overflow':self.assertIn('2MiB',stdout+stderr)
      if mode=='timeout':
       self.assertIn('120000ms deadline',stdout+stderr)
       requests=[json.loads(line) for line in clock.read_text().splitlines()]
       self.assertTrue(requests);self.assertTrue(all(row=={'requested':120000,'actualWrapper':True} for row in requests))
     finally:
      if process.poll() is None:
       try:os.killpg(process.pid,signal.SIGTERM)
       except ProcessLookupError:pass
       try:process.communicate(timeout=2)
       except subprocess.TimeoutExpired:
        os.killpg(process.pid,signal.SIGKILL);process.communicate()
      owned=snapshot(state);groups={row['group'] for row in owned.get('workers',[])}
      if marker.exists():
       try:groups.add(int(marker.read_text()))
       except ValueError:pass
      for group in groups:
       if group>1 and group not in protected:
        try:os.killpg(group,signal.SIGKILL)
        except (ProcessLookupError,PermissionError):pass
      pids={row['pid'] for row in owned.get('workers',[])}
      if owned.get('descendant'):pids.add(owned['descendant'])
      if ready.exists():
       try:pids.add(int(ready.read_text()))
       except ValueError:pass
      for pid in pids:
       if pid>1 and pid not in {os.getpid(),unrelated.pid} and alive(pid):
        try:os.kill(pid,signal.SIGKILL)
        except (ProcessLookupError,PermissionError):pass
      limit=time.monotonic()+2
      while any(alive(pid) for pid in pids) and time.monotonic()<limit:time.sleep(.02)
      if any(alive(pid) for pid in pids):raise RuntimeError('Fixture cleanup left an owned live process')
  finally:
   unrelated.terminate()
   try:unrelated.wait(timeout=2)
   except subprocess.TimeoutExpired:unrelated.kill();unrelated.wait()

FOCUSED=[('Facts', 'test_repeated_full_sha_raw_read_and_fresh_final_read'), ('Timing', 'test_nested_native_phase_trace_reconciles_critical_path'), ('ConcernRetention', 'test_unrelated_source_delta_retains_closed_governing_concern'), ('PreparedHistory', 'test_real_prepared_publication_consumes_producer_history_checkpoint'), ('Scheduler', 'test_actual_wrapper_bounds_two_children_and_drains_owned_groups'), ('OriginWork', 'test_ordinary_native_producer_proves_effective_origin_once_after_review'), ('GroupCleanup', 'test_leader_close_preserves_bounded_owned_group_cleanup')]
INTERACTIONS=[('Facts',n) for n in Facts.__dict__ if n.startswith('test_')]+[('ConcernRetention','test_dependency_change_invalidates_relevant_concern')]
EXTERNAL={
 'Continuity.test_original_error_and_journal_survive_real_controller_loss':(lifecycle_tests.InterruptedRunContinuity,'test_original_error_and_journal_survive_real_controller_loss'),
 'Continuity.test_original_native_registration_plan_and_prepared_custody_verify':(lifecycle_tests.InterruptedRunContinuity,'test_original_native_registration_plan_and_prepared_custody_verify'),
 'Continuity.test_journal_replay_rejects_foreign_plan_packet_and_current_source':(lifecycle_tests.InterruptedRunContinuity,'test_journal_replay_rejects_foreign_plan_packet_and_current_source'),
 'Continuity.test_public_continuation_runs_missing_scope_without_repeating_completed_bodies':(lifecycle_tests.InterruptedRunContinuity,'test_public_continuation_runs_missing_scope_without_repeating_completed_bodies'),
 'Continuity.test_older_recovery_preserves_latest_ledger_invalidations_and_repair_count':(lifecycle_tests.InterruptedRunContinuity,'test_older_recovery_preserves_latest_ledger_invalidations_and_repair_count'),
 'OwnedProcess.test_interrupted_registered_worker_is_drained_and_unrelated_process_survives':(parallel_tests.InterruptedOwnedProcess,'test_interrupted_registered_worker_is_drained_and_unrelated_process_survives'),
 'PublicControl.test_prepared_publication_preserves_later_native_refusal':(PreparedHistory,'test_prepared_publication_preserves_later_native_refusal'),
 'PublicControl.test_publication_rechecks_consumed_validation_custody_after_commit':(PreparedHistory,'test_publication_rechecks_consumed_validation_custody_after_commit'),
 'PublicControl.test_publication_binds_exact_commit_receipt_digest_before_effect_consumption':(PreparedHistory,'test_publication_binds_exact_commit_receipt_digest_before_effect_consumption'),
 'PublicControl.test_ssh_main_publication_requires_the_exact_remote_baseline_and_reads_it_back':(PreparedHistory,'test_ssh_main_publication_requires_the_exact_remote_baseline_and_reads_it_back'),
 'CohortControl.test_missing_incomplete_failed_and_missing_integration_cohorts_never_approve':(parallel_tests.ParallelReview,'test_missing_incomplete_failed_and_missing_integration_cohorts_never_approve'),
 'CohortControl.test_child_execution_failure_and_final_context_movement_fail_closed':(OriginInteraction,'test_child_execution_failure_and_final_context_movement_fail_closed')}
if __name__=='__main__':
 selected=sys.argv[1:]
 declared={c+'.'+n:(globals()[c],n) for c,n in FOCUSED+INTERACTIONS};declared.update(EXTERNAL)
 if len(selected)!=len(set(selected)) or not selected or any(n not in declared for n in selected):raise SystemExit('Select exact declared lifecycle performance cases')
 original=tempfile.TemporaryDirectory
 def temporary(*a,**kw):kw['dir']=OUT;return original(*a,**kw)
 with patch.object(tempfile,'TemporaryDirectory',side_effect=temporary):
  suite=unittest.TestSuite(declared[n][0](declared[n][1]) for n in selected)
  result=unittest.TextTestRunner(verbosity=2).run(suite)
 print(json.dumps({'tests':result.testsRun,'failures':len(result.failures),'errors':len(result.errors),'skips':len(result.skipped),'measurements':measure,'selected':selected,'declared_unique':len(declared)}))
 sys.exit(not result.wasSuccessful())
