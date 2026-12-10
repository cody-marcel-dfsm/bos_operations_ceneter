import test from "node:test";
import assert from "node:assert/strict";
import {mkdtemp, realpath, writeFile, readFile, chmod, rm, lstat} from "node:fs/promises";
import {join} from "node:path";
import {spawn} from "node:child_process";
import {planNotificationHost, installNotificationHost, verifyNotificationHost, recordNotificationHook,
  retireNotificationHost} from "../scripts/install-notification-host.mjs";
import {NotificationHostError} from "../source/host-runtime/bos-journey-notifications/protected-files.mjs";
import {acquireCompanionLease, callCompanion} from "../source/host-runtime/bos-journey-notifications/muse-companion-host.mjs";
import {notificationFixture} from "./helpers/synthetic-notifications.mjs";
import {hostSourceHistory, project} from "./helpers/notification-host-source.mjs";
import {compactScratch} from "./helpers/scratch.mjs";

// An owned installed host process. Readiness and closure are the child's own events: its
// first stdout line reporting started:true, and its close. No timer paces either one.
function ownedChild(children,args,executable=process.execPath){
  const child=spawn(executable,args,{stdio:["pipe","pipe","pipe"]});
  const state={child,stdout:"",stderr:"",closed:false,error:null,code:null,signal:null};children.push(state);
  const diagnostic=()=>JSON.stringify({code:state.code,signal:state.signal,error:state.error,stderr:state.stderr.slice(0,2000)});
  let started,failed;const readiness=new Promise((resolve,reject)=>{started=resolve;failed=reject;});readiness.catch(()=>{});
  const startedLine=line=>{try{return JSON.parse(line).started===true;}catch{return false;}};
  child.stdout.on("data",data=>{state.stdout+=data;if(state.stdout.split("\n").slice(0,-1).some(startedLine))started();});
  child.stderr.on("data",data=>{state.stderr+=data;});
  child.on("error",error=>{state.error=error.code??error.name;failed(new Error("Installed host failed to start: "+diagnostic()));});
  child.stdin.on("error",error=>{state.error??=error.code??error.name;});
  state.done=new Promise(resolve=>child.once("close",(code,signal)=>{state.closed=true;state.code=code;state.signal=signal;
    failed(new Error("Installed host exited before readiness: "+diagnostic()));resolve(code);}));
  state.ready=()=>readiness;
  state.stop=async()=>{if(state.closed)return;child.kill("SIGTERM");await state.done;assert.ok(state.closed,"Owned installed host did not close after termination");};
  return state;
}
// Helper cases. Each child is an inline Node program whose output is sequenced by its own stdin,
// so readiness is observed purely from events.
const childProgram=text=>["--input-type=module","-e",text];
test("owned-child readiness resolves only on a complete started line split across stdout chunks", async t => {
  const children=[];t.after(()=>Promise.all(children.map(child=>child.stop())));
  const owned=ownedChild(children,childProgram(`process.stdout.write('{"ready":false}\\n{"star');
    process.stdin.once("data",()=>{process.stdout.write('ted":true}\\n');});`));
  let resolved=false;const ready=owned.ready().then(()=>{resolved=true;});
  await new Promise(resolve=>owned.child.stdout.once("data",resolve));
  await new Promise(resolve=>setImmediate(resolve));
  assert.equal(resolved,false,"a partial line must not count as readiness");
  owned.child.stdin.write("next\n");await ready;assert.equal(resolved,true);
  await owned.stop();assert.equal(owned.closed,true);assert.equal(owned.signal,"SIGTERM");
});
test("owned-child readiness rejects with diagnostics when the child exits or fails to spawn first", async t => {
  const children=[];t.after(()=>Promise.all(children.map(child=>child.stop())));
  const exited=ownedChild(children,childProgram(`process.stderr.write("synthetic startup failure");process.stdout.write('{"started":false}\\n');process.exit(3);`));
  await assert.rejects(exited.ready(),error=>/exited before readiness/u.test(error.message)&&/synthetic startup failure/u.test(error.message)&&/"code":3/u.test(error.message));
  const scratch=compactScratch("hi");t.after(()=>rm(scratch,{recursive:true,force:true}));
  const missing=ownedChild(children,[join(scratch,"missing-entry.mjs")]);
  await assert.rejects(missing.ready(),/exited before readiness/u);
  // An executable that does not exist fails at spawn; the rejection carries the spawn error.
  const unspawned=ownedChild(children,[],join(scratch,"missing-executable"));
  await assert.rejects(unspawned.ready(),error=>/failed to start/u.test(error.message)&&/"error":"ENOENT"/u.test(error.message));
  await unspawned.done;assert.equal(unspawned.closed,true);
});
test("immutable published host closure installs atomically, verifies modes and preserves native lifecycle custody", async t => {
  const temporary = await realpath(compactScratch("hi")),children=[];
  t.after(async()=>{const outcomes=await Promise.allSettled(children.map(child=>child.stop()));const failure=outcomes.find(row=>row.status==="rejected");if(failure)throw failure.reason;await rm(temporary,{recursive:true,force:true});});
  // The canonical checkout is the install source, read in place; its published history is an
  // in-process fake Git world (no repository is created) injected as the installer's runner.
  const history = hostSourceHistory(), source = project, root = temporary, runGit = history.runGit;
  const revision = history.revision;
  await assert.rejects(planNotificationHost({sourceRoot: source, revision, runGit}), NotificationHostError);
  history.publish(revision);
  const plan = await planNotificationHost({sourceRoot: source, revision, runGit});
  assert.ok(plan.files.length >= 12); assert.ok(plan.files.every(file => !file.path.includes("Vault") && !file.path.includes("clients/")));
  assert.ok(plan.files.some(file => file.path.endsWith("muse-hook.sh") && file.mode === 0o755));
  const install = await installNotificationHost({sourceRoot: source, root, revision, runGit});
  assert.equal(install.native_hook_installed, false); assert.equal(install.version, history.version);
  const destination = join(root, "releases", revision);
  assert.deepEqual(await verifyNotificationHost(destination), plan);
  assert.equal((await lstat(root)).mode & 0o777, 0o700);
  assert.equal((await lstat(join(root, "active.json"))).mode & 0o777, 0o600);
  const observation = enabled => ({id: "synthetic-hook", enabled, version: 1, script_path: install.hook_path, observed_at: new Date().toISOString(),
    poll_interval_secs: 5, script_timeout_secs: 60, prompt: install.hook_definition_plan.prompt, delivery: {surface: "main"}});
  assert.equal((await recordNotificationHook({root, observation: observation(true)})).enabled, true);
  await assert.rejects(installNotificationHost({sourceRoot: source, root, revision, runGit}), NotificationHostError);
  // This exercises the actual installed entrypoint/lease/IPC/stdin boundary. The
  // selected loopback port has no service; it proves no authenticated SSE/wake.
  const credential = join(root, "existing-credential.txt"), context = "bos_ctx_v2_" + "2".repeat(64);
  await writeFile(credential, "synthetic-existing-key", {mode: 0o600});
  const monitor=ownedChild(children,[join(destination, "source/host-runtime/bos-journey-notifications/muse-companion-cli.mjs"),
    "monitor", "--root", root, "--credential-file", credential]);
  monitor.child.stdin.end(JSON.stringify({origin: "https://127.0.0.1:9", contextHandle: context, sourceContract: notificationFixture().contract,
    identities: ["synthetic-journey"], taskIntent: "Continue the synthetic task through fresh state.", lifetimeMs: 30000, intentConfirmed: true}));
  await monitor.ready();
  try {
    assert.equal((await callCompanion(join(root, "run", "control.json"), "poll")).pending, false);
    assert.equal((await callCompanion(join(root, "run", "control.json"), "retire")).retired, true);
  } catch (error) {
    await monitor.stop(); throw new Error("Synthetic installed monitor readback failed: " + error.reason + "; " + monitor.stderr);
  }
  assert.equal(await monitor.done, 0, monitor.stderr); assert.ok(!monitor.stdout.includes(context)); assert.ok(!monitor.stdout.includes("synthetic-existing-key"));
  const release = await acquireCompanionLease(join(root, "run"));
  await assert.rejects(installNotificationHost({sourceRoot: source, root, revision, observedHook: observation(false), runGit}), NotificationHostError);
  await release();
  const name = plan.files.find(file => file.path.endsWith("notification-host.mjs")).path;
  const original = await readFile(join(destination, name));
  await writeFile(join(destination, name), "changed");
  await assert.rejects(verifyNotificationHost(destination), NotificationHostError);
  await writeFile(join(destination, name), original);
  await writeFile(join(destination, "unknown-file"), "preserve");
  await assert.rejects(verifyNotificationHost(destination), NotificationHostError);
  assert.equal(await readFile(join(destination, "unknown-file"), "utf8"), "preserve"); await rm(join(destination, "unknown-file"));
  await chmod(join(destination, name), 0o600); await assert.rejects(verifyNotificationHost(destination), NotificationHostError);
  await chmod(join(destination, name), 0o644);
  // A later published revision installs beside the first; the canonical bytes are read, never patched.
  const next = history.commitAgain("Synthetic upgrade"); history.publish(next);
  const upgraded = await installNotificationHost({sourceRoot: source, root, revision: next, observedHook: observation(false), runGit});
  assert.equal(upgraded.revision, next); assert.ok(await verifyNotificationHost(destination));
  assert.ok(await verifyNotificationHost(join(root, "releases", next)));
  // Rollback consumes the same published bytes and an inactive lease; no files are patched.
  // The source checkout must match its selected immutable revision.
  history.repository.checkout(revision);
  await installNotificationHost({sourceRoot: source, root, revision, runGit});
  await recordNotificationHook({root, observation: observation(false)});
  await retireNotificationHost({root, observedHook: observation(false)});
  assert.equal(JSON.parse(await readFile(join(root, "active.json"))).status, "retired");
  assert.ok(await verifyNotificationHost(destination));
  const discussion=await installNotificationHost({sourceRoot:source,root,revision,observedHook:observation(false),mode:"feedback",runGit});
  assert.equal(discussion.native_hook_installed,false);
  assert.equal(discussion.hook_definition_plan.initial_state,"disabled");
  const selected=JSON.parse(await readFile(join(root,"active.json")));
  assert.equal(selected.mode,"feedback");assert.equal(selected.hook,null);
  assert(discussion.hook_definition_plan.prompt.includes("worker-comment"));
  const immutable=await verifyNotificationHost(destination);
  for(const suffix of ["vendor/ws.bundle.mjs","vendor/WS-LICENSE.txt","vendor/ws.provenance.json","feedback-discussion-host.mjs"]){
    assert(immutable.files.some(row=>row.path.endsWith(suffix)));
  }
  // The previous journey prompt is insufficient for the new fixed item mode.
  await assert.rejects(recordNotificationHook({root,observation:observation(true)}),NotificationHostError);
  const disabled=ownedChild(children,[join(destination,"source/host-runtime/bos-journey-notifications/muse-companion-cli.mjs"),
    "discussion-monitor","--root",root,"--credential-file",credential]);
  disabled.child.stdin.end("{}");assert.equal(await disabled.done,1);
  const own=await installNotificationHost({sourceRoot:source,root,revision,mode:"onboarding",runGit});
  assert.equal(own.hook_definition_plan.initial_state,"disabled");
  assert.match(own.hook_definition_plan.prompt,/metadata-only/u);
  assert.equal(JSON.parse(await readFile(join(root,"active.json"))).hook,null);
  assert(immutable.files.some(row=>row.path.endsWith("customer-onboarding-host.mjs")));
  assert(immutable.files.some(row=>row.path.endsWith("ada/scripts/customer-onboarding.mjs")));
  await assert.rejects(recordNotificationHook({root,observation:observation(true)}),NotificationHostError);
  await recordNotificationHook({root,observation:{...observation(true),prompt:own.hook_definition_plan.prompt}});
  const onboarding=ownedChild(children,[join(destination,"source/host-runtime/bos-journey-notifications/muse-companion-cli.mjs"),
    "onboarding-monitor","--root",root,"--credential-file",credential]);
  onboarding.child.stdin.end(JSON.stringify({protectedResource:"https://127.0.0.1:9/mcp/apps/bos/platform",taskIntent:"Inspect synthetic own onboarding",lifetimeMs:30000,intentConfirmed:true}));
  await onboarding.ready();
  assert.equal((await callCompanion(join(root,"run","control.json"),"onboarding-read",{payload:{}})).available,false);
  assert.equal((await callCompanion(join(root,"run","control.json"),"poll")).pending,false);
  await callCompanion(join(root,"run","control.json"),"retire");assert.equal(await onboarding.done,0,onboarding.stderr);
  assert(!onboarding.stdout.includes("synthetic-existing-key"));
  const vendor=join(destination,"source/host-runtime/bos-journey-notifications/vendor/ws.bundle.mjs");
  const vendorBytes=await readFile(vendor);await writeFile(vendor,"changed vendor");
  await assert.rejects(verifyNotificationHost(destination),NotificationHostError);await writeFile(vendor,vendorBytes);
});
