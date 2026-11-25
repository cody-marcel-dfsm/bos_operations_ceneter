import assert from 'node:assert/strict';
import test from 'node:test';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
const root=fileURLToPath(new URL('../',import.meta.url));
const methods=["Facts.test_repeated_full_sha_raw_read_and_fresh_final_read", "Facts.test_each_invocation_resets_and_decoding_is_independent", "Facts.test_current_HEAD_and_working_source_are_fresh", "Facts.test_failed_reads_and_invalid_JSON_are_never_cached", "Facts.test_removed_object_cannot_pass_final_fact_check", "Facts.test_replacement_ref_movement_is_not_hidden", "Facts.test_existing_replacement_route_uses_fresh_uncached_reads", "Facts.test_other_repository_is_not_a_fact_hit_and_orphan_ancestry_stays_fresh", "ConcernRetention.test_dependency_change_invalidates_relevant_concern", "Continuity.test_original_error_and_journal_survive_real_controller_loss", "Continuity.test_original_native_registration_plan_and_prepared_custody_verify", "Continuity.test_journal_replay_rejects_foreign_plan_packet_and_current_source", "Continuity.test_public_continuation_runs_missing_scope_without_repeating_completed_bodies", "Continuity.test_older_recovery_preserves_latest_ledger_invalidations_and_repair_count", "OwnedProcess.test_interrupted_registered_worker_is_drained_and_unrelated_process_survives", "PublicControl.test_prepared_publication_preserves_later_native_refusal", "PublicControl.test_publication_rechecks_consumed_validation_custody_after_commit", "PublicControl.test_publication_binds_exact_commit_receipt_digest_before_effect_consumption", "PublicControl.test_ssh_main_publication_requires_the_exact_remote_baseline_and_reads_it_back", "CohortControl.test_missing_incomplete_failed_and_missing_integration_cohorts_never_approve", "CohortControl.test_child_execution_failure_and_final_context_movement_fail_closed"];
for(const method of methods)test(method,()=>{
 const result=spawnSync('python3',['-B','tests/oracle_lifecycle_performance_test.py',method],{cwd:root,encoding:'utf8',timeout:120000,maxBuffer:2*1024*1024});
 assert.equal(result.status,0,result.stderr||String(result.error));
 const observation=JSON.parse(result.stdout.trim().split('\n').at(-1));
 assert.equal(observation.tests,1);assert.equal(observation.failures,0);assert.equal(observation.errors,0);assert.equal(observation.skips,0);assert.deepEqual(observation.selected,[method]);
});
