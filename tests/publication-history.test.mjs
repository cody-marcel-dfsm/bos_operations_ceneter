import test from "node:test";
import assert from "node:assert/strict";
import {readFile} from "node:fs/promises";
import {join} from "node:path";
import {execFileSync} from "node:child_process";
import {publicationHistory,credentialFindings,historicalPrivacy,historicalCredentials,historicalHeaderRecords} from "../scripts/check-publication-history.mjs";
import {createDeterministicZip} from "../scripts/lib/deterministic-zip.mjs";
import {FakeGitWorld} from "./helpers/fake-git.mjs";
// History is built in an in-process fake of Git (owner direction, Cody, 2026-12-10: no throw-away
// repositories). The fixture root is a path the fake answers for; nothing is written to disk.
const scratch=new URL("../Vault/tmp/publication-history/",import.meta.url).pathname;
let fixtures=0;
function fixture(){const world=new FakeGitWorld(),root=join(scratch,`fixture-${process.pid}-${++fixtures}`),repo=world.repository("fixture",{root});
 const commit=(path,text)=>{repo.write(path,text);return repo.commit({message:"Synthetic history content"});};
 const base=commit("README.md","Published synthetic baseline\n");
 const probe=(options={})=>publicationHistory({root,base,source:repo.headCommit(),git:world.exec,...options});
 return{world,repo,root,base,commit,probe,head:()=>repo.headCommit()};}
test("complete unpublished history passes with immutable input/policy inventory",async()=>{const f=fixture();f.commit("README.md","Permitted synthetic guidance\n");const report=await f.probe();assert.equal(report.status,"PASS");assert.equal(report.pairs,1);assert.match(report.inventory_sha256,/^[a-f0-9]{64}$/u);assert.equal(report.source,f.head());});
test("private sync with an unpublished common fork still rejects reverted secret bytes on a mapped path",async()=>{
 const f=fixture(),path="tests/feedback-evidence-guidance.test.mjs";
 const shared=f.commit(path,"Permitted shared conformance\n");
 const first=f.commit("AGENTS.md","Permitted first line\n");f.repo.checkout(shared,{branch:"peer"});
 f.commit(path,JSON.stringify({["access"+"_token"]:"synthetic-reverted-credential"}));
 const peer=f.commit(path,"Permitted shared conformance\n");f.repo.checkout("main");
 const merge=f.repo.commit({parents:[first,peer],message:"Private source sync"});
 assert.equal(f.world.execSync("git",["-C",f.root,"merge-base",`${merge}^1`,`${merge}^2`],{encoding:"utf8"}).trim(),shared);assert.notEqual(shared,f.base);
 const report=await f.probe();assert.equal(report.status,"REJECT");assert(report.findings.some(row=>row.classification==="credential_content"));
});
test("secret and customer content later reverted on an unpublished side branch remain rejected without exposing content",async t=>{
 for(const kind of["secret","customer"])await t.test(kind,async()=>{const f=fixture();const main=f.commit("AGENTS.md","Local permitted change\n");f.repo.checkout(f.base,{branch:"side"});
  const sensitive=kind==="secret"?JSON.stringify({["access"+"_token"]:"synthetic-sensitive-value"}):"Synthetic person "+"name"+"@"+["outside","net"].join(".");
  f.commit("README.md",sensitive);const side=f.commit("README.md","Published synthetic baseline\n");f.repo.checkout("main");f.repo.commit({parents:[main,side],message:"Preserve side history"});const report=await f.probe();assert.equal(report.status,"REJECT");assert(report.findings.some(row=>row.classification===(kind==="secret"?"credential_content":"customer_privacy_or_unapproved_binary")));assert(!JSON.stringify(report).includes(sensitive));
 });
});
test("merge-only resolution bytes are checked despite harmless parent files",async()=>{const f=fixture();const first=f.commit("AGENTS.md","Permitted main\n");f.repo.checkout(f.base,{branch:"side"});const side=f.commit("README.md","Permitted side\n");f.repo.checkout("main");
 const merge=f.repo.commit({parents:[first,side],message:"Synthetic resolution",files:{"AGENTS.md":"Permitted main\n","README.md":JSON.stringify({["refresh"+"_token"]:"synthetic-secret-resolution"})},ref:"refs/heads/resolution"});
 assert.equal(f.repo.headCommit(),first,"the resolution commit moves no branch the probe reads");
 const report=await publicationHistory({root:f.root,base:f.base,source:merge,git:f.world.exec});assert.equal(report.status,"REJECT");assert(report.findings.some(row=>row.classification==="credential_content"));});
test("current customer digest policy scans historical Unicode and path content",async()=>{const f=fixture();const phrase="synthetic private phrase";f.commit("README.md",phrase);f.commit("README.md","Clean current file\n");const {createHash}=await import("node:crypto");const report=await f.probe({blockedDigests:new Set([createHash("sha256").update(phrase).digest("hex")])});assert.equal(report.status,"REJECT");});
test("same blob at a new private path and nonregular history remain rejected",async()=>{const f=fixture();f.commit("Vault/private.md","Published synthetic baseline\n");f.commit("README.md","Current clean\n");const report=await f.probe();assert.equal(report.status,"REJECT");assert(report.findings.some(row=>row.classification==="private_or_unclassified_path"));
 const g=fixture();g.repo.write("docs/link.md","README.md","120000");g.repo.commit({message:"Synthetic symbolic link"});g.commit("README.md","Current clean\n");const nonregular=await g.probe();assert.equal(nonregular.status,"REJECT");assert(nonregular.findings.some(row=>row.classification==="nonregular_source"));});
test("missing commit, foreign base, shallow and replace-object histories cannot create a pass",async()=>{const f=fixture();f.commit("README.md","Permitted current\n");const source=f.head();await assert.rejects(publicationHistory({root:f.root,base:"0".repeat(40),source,git:f.world.exec}));
 const foreign=f.world.repository("foreign",{root:join(scratch,`foreign-${process.pid}-${fixtures}`)});foreign.write("README.md","Unrelated root\n");const unrelated=foreign.commit({message:"Unrelated history"});
 await assert.rejects(publicationHistory({root:f.root,base:unrelated,source,git:f.world.exec}),"a base outside the source's history never passes");
 assert.equal((await f.probe()).status,"PASS");
 f.repo.shallow=true;await assert.rejects(f.probe(),/Original history required/);f.repo.shallow=false;
 f.world.execSync("git",["-C",f.root,"replace",source,f.base]);await assert.rejects(f.probe(),/Original history required/);});
test("historical ZIP entries retain privacy decoders and credential custody checks after archive removal",async()=>{
 const f=fixture(),sensitive=JSON.stringify({["access"+"_token"]:"synthetic-archive-credential"});
 f.commit("products/synthetic.zip",createDeterministicZip([{path:"data.json",content:Buffer.from(sensitive),mode:0o644}]));f.repo.write("products/synthetic.zip",null);f.repo.commit({message:"Preserve removed archive in history"});
 const report=await f.probe();assert.equal(report.status,"REJECT");assert(report.findings.some(row=>row.classification==="archive_credentials"));assert(!JSON.stringify(report).includes(sensitive));
});

test("credential classification retains existing filename/private-key/token patterns and instruction path treatment",()=>{
 assert(credentialFindings("source/fixture.mjs",Buffer.from(["-----BEGIN ","PRIVATE KEY-----"].join(""))).includes("credential_content"));assert(credentialFindings("credentials.json",Buffer.from("{}")).includes("credential_filename"));
 const path=["/Users/","synthetic/"].join("");assert(credentialFindings("source/fixture.mjs",Buffer.from(path)).includes("credential_content"));assert.deepEqual(credentialFindings("AGENTS.md",Buffer.from(path)),[]);
});
test("exact historical public protocol classification preserves raw rules and rejects mutations/copied paths/customer/credentials",async()=>{
 const {scanPrivacyFile,root}=await import("../scripts/check-customer-data.mjs");const {executableIdentity}=await import("../scripts/lib/privacy-coverage.mjs");
 const path="scripts/lib/runtime-skill-export.mjs",blob="7dab470bc8e3a1f647a2d2a5ec094e48be25f401",body=execFileSync("git",["--no-replace-objects","cat-file","blob",blob]);
 const config={blockedDigests:new Set((await readFile(join(root,"privacy/customer-identifiers.sha256"),"utf8")).split(/\s+/u)),approvedBinaryDigests:new Set((await readFile(join(root,"privacy/approved-binary-assets.sha256"),"utf8")).split(/\s+/u)),githubIdentities:JSON.parse(await readFile(join(root,"privacy/owned-github-pr-identities.json"))),archiveExecutable:(await executableIdentity("unzip")).path};
 // The current scanner admits the exact git SSH transport itself (isGitScpTransport); the
 // historical classification stays exact and narrow.
 const raw=await scanPrivacyFile(join(root,path),body,{},config);assert.deepEqual(raw.filter(row=>row.endsWith(": non-synthetic email address")),[]);
 const classified=await historicalPrivacy(path,blob,body,config);assert.deepEqual(classified.findings,[]);assert.equal(classified.classification.literal_count,1);assert.deepEqual(credentialFindings(path,body),[]);
 for(const variant of [{path:"scripts/copied.mjs",body},{path,body:Buffer.concat([body,Buffer.from("\n// changed")])}]){
  assert.equal((await historicalPrivacy(variant.path,blob,variant.body,config)).classification,null);
 }
 for(const variant of [{path,body:Buffer.concat([body,Buffer.from("\nname"+"@"+["outside","net"].join("."))])},{path,body:Buffer.concat([body,Buffer.from(JSON.stringify({["access"+"_token"]:"synthetic-added-credential"}))])}]){
  const result=await historicalPrivacy(variant.path,blob,variant.body,config);assert.equal(result.classification,null);assert(result.findings.length||credentialFindings(variant.path,variant.body).length);
 }
});

test("fourteen exact bare-header negative fixtures retain every other original-byte rule",async()=>{
 const {createHash,generateKeyPairSync}=await import("node:crypto");
 const records=historicalHeaderRecords;
 assert.equal(records.length,14);const path="tests/oracle_spec_test.py";
 const actualKey=generateKeyPairSync("ed25519").privateKey.export({type:"pkcs8",format:"pem"});
 for(const record of records){
  const body=execFileSync("git",["--no-replace-objects","cat-file","blob",record.blob]);
  assert.equal(createHash("sha256").update(body).digest("hex"),record.sha256);
  assert(credentialFindings(path,body).includes("credential_content"),"raw fail-before remains reproducible");
  const result=historicalCredentials(path,record.blob,body);
  assert.deepEqual(result.findings,[]);assert.equal(result.classification.kind,"exact_historical_negative_fixture_key_header");
  assert.equal(result.classification.literal_count,1);assert.equal(result.classification.offset,record.offset);
  for(const variant of [{path:"tests/copied_spec.py",blob:record.blob,body},{path,blob:"0".repeat(40),body},
   {path,blob:record.blob,body:Buffer.concat([body,Buffer.from("\n# changed")])},
   {path,blob:record.blob,body:Buffer.concat([body,Buffer.from("\nname"+"@"+["outside","net"].join("."))])},
   {path,blob:record.blob,body:Buffer.concat([body,Buffer.from(JSON.stringify({["access"+"_token"]:"synthetic-added-credential"}))])},
   {path,blob:record.blob,body:Buffer.from(actualKey)}]){
   const inspected=historicalCredentials(variant.path,variant.blob,variant.body);
   assert.equal(inspected.classification,null);assert(inspected.findings.includes("credential_content"));
  }
 }
 // Customer traits receive the original full privacy decoder independently.
 const {root,scanPrivacyFile}=await import("../scripts/check-customer-data.mjs");
 const {executableIdentity}=await import("../scripts/lib/privacy-coverage.mjs");
 const config={blockedDigests:new Set(),approvedBinaryDigests:new Set(),githubIdentities:[],archiveExecutable:(await executableIdentity("unzip")).path};
 const body=execFileSync("git",["--no-replace-objects","cat-file","blob",records[0].blob]);
 const privacy=await scanPrivacyFile(join(root,path),Buffer.concat([body,Buffer.from("\nname"+"@"+["outside","net"].join("."))]),{},config);
 assert(privacy.some(row=>row.endsWith(": non-synthetic email address")));
});

test("every exact historical protocol record classifies only its own blob",async()=>{
 const {historicalProtocolRecords}=await import("../scripts/check-publication-history.mjs");
 const {root}=await import("../scripts/check-customer-data.mjs");const {executableIdentity}=await import("../scripts/lib/privacy-coverage.mjs");
 const config={blockedDigests:new Set((await readFile(join(root,"privacy/customer-identifiers.sha256"),"utf8")).split(/\s+/u)),approvedBinaryDigests:new Set((await readFile(join(root,"privacy/approved-binary-assets.sha256"),"utf8")).split(/\s+/u)),githubIdentities:JSON.parse(await readFile(join(root,"privacy/owned-github-pr-identities.json"))),archiveExecutable:(await executableIdentity("unzip")).path};
 assert.equal(historicalProtocolRecords.length,2);
 for(const record of historicalProtocolRecords){
  const body=execFileSync("git",["--no-replace-objects","cat-file","blob",record.blob]);
  const exact=await historicalPrivacy(record.path,record.blob,body,config);
  assert.deepEqual(exact.findings,[]);assert.equal(exact.classification.literal_count,record.literal_count);
  assert.equal((await historicalPrivacy("tests/copied.test.mjs",record.blob,body,config)).classification,null);
  const added=await historicalPrivacy(record.path,record.blob,Buffer.concat([body,Buffer.from("\nname"+"@"+["outside","net"].join("."))]),config);
  assert.equal(added.classification,null);assert(added.findings.length);
 }
});
