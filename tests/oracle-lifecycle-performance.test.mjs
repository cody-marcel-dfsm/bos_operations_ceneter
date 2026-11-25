import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const methods=["Facts.test_repeated_full_sha_raw_read_and_fresh_final_read", "Timing.test_nested_native_phase_trace_reconciles_critical_path", "ConcernRetention.test_unrelated_source_delta_retains_closed_governing_concern", "PreparedHistory.test_real_prepared_publication_consumes_producer_history_checkpoint", "Scheduler.test_actual_wrapper_bounds_two_children_and_drains_owned_groups", "OriginWork.test_ordinary_native_producer_proves_effective_origin_once_after_review", "GroupCleanup.test_leader_close_preserves_bounded_owned_group_cleanup"];
const pythonEnvironment={...process.env};
delete pythonEnvironment.NODE_TEST_CONTEXT;
for(const method of methods)test(method,()=>{
 const result=spawnSync('python3',['-B','tests/oracle_lifecycle_performance_test.py',method],{cwd:root,encoding:'utf8',timeout:120000,maxBuffer:2*1024*1024,env:pythonEnvironment});
 assert.equal(result.status,0,result.stderr||String(result.error));
 const observation=JSON.parse(result.stdout.trim().split('\n').at(-1));
 assert.equal(observation.tests,1);assert.equal(observation.failures,0);assert.equal(observation.errors,0);assert.equal(observation.skips,0);assert.deepEqual(observation.selected,[method]);
});
