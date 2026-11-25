import assert from 'node:assert/strict';
import test,{describe} from 'node:test';
import {spawn} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
// Fixed dispatch priority uses measured case costs to fill both owned slots.
// Membership, per-case isolation, assertions and deadlines stay identical.
const methods=["CohortControl.test_child_execution_failure_and_final_context_movement_fail_closed", "PublicControl.test_prepared_publication_preserves_later_native_refusal", "PublicControl.test_publication_rechecks_consumed_validation_custody_after_commit", "Continuity.test_older_recovery_preserves_latest_ledger_invalidations_and_repair_count", "Continuity.test_original_error_and_journal_survive_real_controller_loss", "Continuity.test_original_native_registration_plan_and_prepared_custody_verify", "Continuity.test_public_continuation_runs_missing_scope_without_repeating_completed_bodies", "Continuity.test_journal_replay_rejects_foreign_plan_packet_and_current_source", "PublicControl.test_publication_binds_exact_commit_receipt_digest_before_effect_consumption", "PublicControl.test_ssh_main_publication_requires_the_exact_remote_baseline_and_reads_it_back", "ConcernRetention.test_dependency_change_invalidates_relevant_concern", "OwnedProcess.test_interrupted_registered_worker_is_drained_and_unrelated_process_survives", "Facts.test_other_repository_is_not_a_fact_hit_and_orphan_ancestry_stays_fresh", "Facts.test_each_invocation_resets_and_decoding_is_independent", "Facts.test_existing_replacement_route_uses_fresh_uncached_reads", "Facts.test_failed_reads_and_invalid_JSON_are_never_cached", "Facts.test_repeated_full_sha_raw_read_and_fresh_final_read", "Facts.test_replacement_ref_movement_is_not_hidden", "Facts.test_current_HEAD_and_working_source_are_fresh", "Facts.test_removed_object_cannot_pass_final_fact_check", "CohortControl.test_missing_incomplete_failed_and_missing_integration_cohorts_never_approve"];
const active=new Set();
let stopping=false;
function stopAll(){stopping=true;for(const child of active)child.stopOwned('Owned runner cancelled');process.exitCode=1;}
process.once('SIGTERM',stopAll);process.once('SIGINT',stopAll);
process.once('exit',()=>{for(const child of active){try{process.kill(-child.pid,'SIGKILL');}catch(error){if(error.code!=='ESRCH')process.exitCode=1;}}});
function runCase(method){
 if(stopping)return Promise.resolve({status:1,stdout:'',stderr:'Owned runner cancelled'});
 if(process.platform==='win32')return Promise.resolve({status:1,stdout:'',stderr:'Owned process-group isolation unavailable'});
 return new Promise(resolve=>{
  const pythonEnvironment={...process.env};delete pythonEnvironment.NODE_TEST_CONTEXT;
  const child=spawn('python3',['-B','tests/oracle_lifecycle_performance_test.py',method],{cwd:root,stdio:['ignore','pipe','pipe'],detached:true,env:pythonEnvironment});
  active.add(child);
  let stdout=[],stderr=[],bytes=0,problem=null,childClosed=false,settled=false,exitCode=null,draining=false;
  let deadline=null,killTimer=null,cleanupTimer=null,pollTimer=null;
  const groupState=()=>{
   if(!child.pid)return 'gone';
   try{process.kill(-child.pid,0);return 'present';}
   catch(error){return error.code==='ESRCH'?'gone':'unknown';}
  };
  const kill=signal=>{
   if(!child.pid||settled)return;
   try{process.kill(-child.pid,signal);}
   catch(error){if(error.code!=='ESRCH'&&error.code!=='EPERM')problem??='Owned group termination failed';}
  };
  const settle=unconfirmed=>{
   if(settled)return;settled=true;
   clearTimeout(deadline);clearTimeout(killTimer);clearTimeout(cleanupTimer);clearTimeout(pollTimer);
   // Unknown groups retain their ownership slot through failed-run exit cleanup.
   if(!unconfirmed)active.delete(child);
   resolve({status:problem?1:exitCode??1,stdout:Buffer.concat(stdout).toString('utf8'),stderr:problem??Buffer.concat(stderr).toString('utf8')});
  };
  const checkDrain=()=>{
   clearTimeout(pollTimer);pollTimer=null;
   if(settled)return;
   if(childClosed&&groupState()==='gone'){settle(false);return;}
   if(childClosed)pollTimer=setTimeout(checkDrain,20);
  };
  const drain=()=>{
   if(settled||draining)return;draining=true;
   kill('SIGTERM');
   killTimer=setTimeout(()=>{
    if(groupState()!=='gone')kill('SIGKILL');
    checkDrain();
   },1000);
   cleanupTimer=setTimeout(()=>{
    if(settled)return;
    problem??='Owned process-group drainage could not be confirmed';stopping=true;
    for(const other of active)if(other!==child)other.stopOwned('Owned runner stopped after unconfirmed group drainage');
    if(groupState()!=='gone')kill('SIGKILL');
    child.stdout?.destroy();child.stderr?.destroy();child.unref();
    settle(groupState()!=='gone');
   },2000);
   checkDrain();
  };
  child.stopOwned=reason=>{problem??=reason;drain();};
  deadline=setTimeout(()=>child.stopOwned('Owned child exceeded120000ms deadline'),120000);
  const collect=(chunks,data)=>{
   if(settled)return;
   bytes+=data.length;
   if(bytes>2*1024*1024){stdout=[];stderr=[];child.stopOwned('Owned child output exceeded2MiB');}
   else if(!problem)chunks.push(data);
  };
  child.stdout.on('data',data=>collect(stdout,data));child.stderr.on('data',data=>collect(stderr,data));
  child.on('error',error=>child.stopOwned('Owned child launch failed: '+error.code));
  child.on('exit',drain);
  child.on('close',code=>{childClosed=true;exitCode=code;clearTimeout(deadline);drain();checkDrain();});
 });
}

describe('isolated lifecycle controls',{concurrency:2},()=>{
 for(const method of methods)test(method,async()=>{
  const result=await runCase(method);
  assert.equal(result.status,0,result.stderr||String(result.error));
  const observation=JSON.parse(result.stdout.trim().split('\n').at(-1));
  assert.equal(observation.tests,1);assert.equal(observation.failures,0);assert.equal(observation.errors,0);assert.equal(observation.skips,0);assert.deepEqual(observation.selected,[method]);
 });
});
