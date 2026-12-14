import test from "node:test";
import assert from "node:assert/strict";
import {join} from "node:path";
import {publicationHistory,credentialFindings} from "../scripts/check-publication-history.mjs";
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
test("the range delta passes with immutable input/policy inventory",async()=>{const f=fixture();f.commit("README.md","Permitted synthetic guidance\n");const report=await f.probe();assert.equal(report.status,"PASS");assert.equal(report.pairs,1);assert.match(report.inventory_sha256,/^[a-f0-9]{64}$/u);assert.equal(report.source,f.head());});

// Owner direction, Cody, 2026-12-14: "It should only be checking deltas" and "the process itself should
// only be validating changes, not the full commit history." The check reads one two-tree diff of base
// and source and scans each added or changed path's candidate blob.
const secret=()=>JSON.stringify({["access"+"_token"]:"synthetic-candidate-credential"});
const customer=()=>"Synthetic person "+"name"+"@"+["outside","net"].join(".");
test("a secret or customer value in a changed candidate file is rejected without exposing content",async t=>{
 for(const [kind,value,classification] of [["secret",secret(),"credential_content"],["customer",customer(),"customer_privacy_or_unapproved_binary"]])await t.test(kind,async()=>{
  const f=fixture();f.commit("AGENTS.md","Permitted change\n");f.commit("README.md",value);const report=await f.probe();
  assert.equal(report.status,"REJECT");assert(report.findings.some(row=>row.classification===classification));assert(!JSON.stringify(report).includes(value));
 });
});
test("current customer digest policy scans candidate content",async()=>{const f=fixture();const phrase="synthetic private phrase";f.commit("README.md",phrase);const {createHash}=await import("node:crypto");const report=await f.probe({blockedDigests:new Set([createHash("sha256").update(phrase).digest("hex")])});assert.equal(report.status,"REJECT");});
test("a value introduced and then removed within the range passes, on the line, a side branch or a merge parent",async t=>{
 for(const kind of["secret","customer"])await t.test(kind,async()=>{const value=kind==="secret"?secret():customer();
  const f=fixture();f.commit("README.md",value);f.commit("README.md","Published synthetic baseline\n");f.commit("AGENTS.md","Permitted change\n");
  const line=await f.probe();assert.equal(line.status,"PASS");assert.equal(line.pairs,1);
  const g=fixture();const main=g.commit("AGENTS.md","Local permitted change\n");g.repo.checkout(g.base,{branch:"side"});g.commit("README.md",value);const side=g.commit("README.md","Published synthetic baseline\n");
  g.repo.checkout("main");g.repo.commit({parents:[main,side],message:"Mingled side history"});const merged=await g.probe();assert.equal(merged.status,"PASS");assert.equal(merged.pairs,1);
 });
});
test("a removed ZIP archive is not scanned; a candidate ZIP keeps its entry checks",async()=>{
 const zip=createDeterministicZip([{path:"data.json",content:Buffer.from(secret()),mode:0o644}]);
 const f=fixture();f.commit("products/synthetic.zip",zip);f.repo.write("products/synthetic.zip",null);f.repo.commit({message:"Remove the archive"});f.commit("AGENTS.md","Permitted change\n");
 assert.equal((await f.probe()).status,"PASS");
 const g=fixture();g.commit("products/synthetic.zip",zip);const report=await g.probe();assert.equal(report.status,"REJECT");assert(report.findings.some(row=>row.classification==="archive_credentials"));assert(!JSON.stringify(report).includes(secret()));
});
test("unchanged and deleted paths are not scanned, and an empty net delta passes",async()=>{
 const f=fixture();const reads=[];const git=(file,args,options)=>{if(args.includes("cat-file"))reads.push(args.at(-1));return f.world.exec(file,args,options);};
 const blob=f.world.execSync("git",["-C",f.root,"rev-parse",`${f.base}:README.md`],{encoding:"utf8"}).trim();
 f.commit("AGENTS.md","Permitted change\n");const changed=f.world.execSync("git",["-C",f.root,"rev-parse",`${f.head()}:AGENTS.md`],{encoding:"utf8"}).trim();
 const report=await publicationHistory({root:f.root,base:f.base,source:f.head(),git});assert.equal(report.status,"PASS");assert.equal(report.pairs,1);
 assert(!reads.includes(blob),"the unchanged README.md blob is never read");assert(reads.includes(changed));
 const g=fixture();g.repo.write("README.md",null);g.repo.commit({message:"Delete the baseline file"});const deleted=await g.probe();assert.equal(deleted.status,"PASS");assert.equal(deleted.pairs,0);
 const h=fixture();h.commit("README.md","Temporary\n");h.commit("README.md","Published synthetic baseline\n");const empty=await h.probe();assert.equal(empty.status,"PASS");assert.equal(empty.pairs,0);
});
test("same blob at a new private path and nonregular history remain rejected",async()=>{const f=fixture();f.commit("Vault/private.md","Published synthetic baseline\n");f.commit("README.md","Current clean\n");const report=await f.probe();assert.equal(report.status,"REJECT");assert(report.findings.some(row=>row.classification==="private_or_unclassified_path"));
 const g=fixture();g.repo.write("docs/link.md","README.md","120000");g.repo.commit({message:"Synthetic symbolic link"});g.commit("README.md","Current clean\n");const nonregular=await g.probe();assert.equal(nonregular.status,"REJECT");assert(nonregular.findings.some(row=>row.classification==="nonregular_source"));});
test("missing commit, foreign base, shallow and replace-object histories cannot create a pass",async()=>{const f=fixture();f.commit("README.md","Permitted current\n");const source=f.head();await assert.rejects(publicationHistory({root:f.root,base:"0".repeat(40),source,git:f.world.exec}));
 const foreign=f.world.repository("foreign",{root:join(scratch,`foreign-${process.pid}-${fixtures}`)});foreign.write("README.md","Unrelated root\n");const unrelated=foreign.commit({message:"Unrelated history"});
 await assert.rejects(publicationHistory({root:f.root,base:unrelated,source,git:f.world.exec}),"a base outside the source's history never passes");
 assert.equal((await f.probe()).status,"PASS");
 f.repo.shallow=true;await assert.rejects(f.probe(),/Original history required/);f.repo.shallow=false;
 f.world.execSync("git",["-C",f.root,"replace",source,f.base]);await assert.rejects(f.probe(),/Original history required/);});

test("credential classification retains existing filename/private-key/token patterns and instruction path treatment",()=>{
 assert(credentialFindings("source/fixture.mjs",Buffer.from(["-----BEGIN ","PRIVATE KEY-----"].join(""))).includes("credential_content"));assert(credentialFindings("credentials.json",Buffer.from("{}")).includes("credential_filename"));
 const path=["/Users/","synthetic/"].join("");assert(credentialFindings("source/fixture.mjs",Buffer.from(path)).includes("credential_content"));assert.deepEqual(credentialFindings("AGENTS.md",Buffer.from(path)),[]);
});
