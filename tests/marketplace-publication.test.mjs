import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,mkdir,writeFile,rm,symlink,realpath} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {verifyPublishedPackage,readPublishedFile,assertPackageOwnedBinding} from '../scripts/marketplace-published-package.mjs';
import {FakeGitWorld} from './helpers/fake-git.mjs';
// Published history is an in-process fake Git (no repository is created); the installed package
// bytes the module compares against it are real files under Vault/tmp/marketplace-tests/.
const scratch=fileURLToPath(new URL('../Vault/tmp/marketplace-tests/',import.meta.url));
async function workspace(t,prefix){
 await mkdir(scratch,{recursive:true});const dir=await realpath(await mkdtemp(join(scratch,prefix)));
 t.after(()=>rm(dir,{recursive:true,force:true}));
 const world=new FakeGitWorld(),repository=world.repository('published',{root:dir});
 return {dir,world,repository,git:world.exec};
}
async function generatedFixture(t){
 const {dir,world,repository,git}=await workspace(t,'generated-publication-'),pkg=join(dir,'dist/my-crm');
 const entries=[
  ['.codex-plugin/plugin.json','{"name":"my-crm","version":"1.0.0"}\n'],
  ['clients/codex/plugins/my-crm/.codex-plugin/plugin.json','{"name":"my-crm","version":"1.0.0"}\n'],['examples/README.md','Public example\n'],['README.md','Public readme\n'],
  ['skills/example/SKILL.md','Public generated skill\n'],['src/client.json','{"value":1}\n']
 ];
 const sources={'package.json':'{"name":"my-crm","version":"1.0.0"}\n'};
 for(const [name,bytes] of entries){
  const source=name==='README.md'||name.startsWith('examples/')||name.startsWith('src/')||name.startsWith('clients/')?name:'plugins/my-crm/'+name;
  sources[source]=bytes;
  await mkdir(join(pkg,name,'..'),{recursive:true});await writeFile(join(pkg,name),bytes);
 }
 // The published commit carries the generated sources only; dist/ stays unpublished.
 const commit=repository.commit({files:sources,message:'Published generated sources'});
 const files=entries.map(([path,bytes])=>({path,sha256:createHash('sha256').update(bytes).digest('hex')}));
 const content=createHash('sha256').update(files.map(row=>row.path+'\0'+row.sha256+'\n').join('')).digest('hex');
 const manifest=JSON.stringify({schema:'my-crm.release/v1',name:'my-crm',version:'1.0.0',files,content_sha256:content},null,2)+'\n';
 await writeFile(join(pkg,'release-manifest.json'),manifest);
 return {dir,pkg,commit,entries,manifest,content,sources,repository,git,world};
}
test('existing generated release verifies against published objects and its exact public manifest',async t=>{
 const f=await generatedFixture(t);const options={git:f.git};
 assert.equal((await f.git('git',['ls-tree','-r','--name-only',f.commit,'--','dist/my-crm'],{cwd:f.dir})).stdout,'');
 assert.equal(await verifyPublishedPackage(f.pkg,f.commit,options),f.content);
 assert.equal((await readPublishedFile(f.pkg,f.commit,'skills/example/SKILL.md',options)).toString(),'Public generated skill\n');
 assert.equal((await readPublishedFile(f.pkg,f.commit,'clients/codex/plugins/my-crm/.codex-plugin/plugin.json',options)).toString(),'{"name":"my-crm","version":"1.0.0"}\n');
 // An unpublished working-tree source edit never changes what the published commit holds.
 f.repository.write('plugins/my-crm/skills/example/SKILL.md','Unpublished working tree\n');
 await mkdir(join(f.dir,'plugins/my-crm/skills/example'),{recursive:true});await writeFile(join(f.dir,'plugins/my-crm/skills/example/SKILL.md'),'Unpublished working tree\n');
 assert.equal(await verifyPublishedPackage(f.pkg,f.commit,options),f.content);
});
test('generated publication rejects altered bytes, inventory, manifest and symlinked files',async t=>{
 const f=await generatedFixture(t),options={git:f.git};const rejected=()=>assert.rejects(verifyPublishedPackage(f.pkg,f.commit,options),e=>e.acceptance_reason==='installed_package_not_published');
 const skill=join(f.pkg,'skills/example/SKILL.md');
 await writeFile(skill,'Unpublished bytes\n');await rejected();
 await assert.rejects(readPublishedFile(f.pkg,f.commit,'skills/example/SKILL.md',options),/Unpublished package bytes/);
 await writeFile(skill,'Public generated skill\n');
 await writeFile(join(f.pkg,'hidden.txt'),'Ignored addition\n');await rejected();await rm(join(f.pkg,'hidden.txt'));
 await rm(join(f.pkg,'src/client.json'));await rejected();await writeFile(join(f.pkg,'src/client.json'),'{"value":1}\n');
 assert.equal(await verifyPublishedPackage(f.pkg,f.commit,options),f.content,'the restored package verifies again');
 const manifest=JSON.parse(f.manifest);manifest.version='2.0.0';
 await writeFile(join(f.pkg,'release-manifest.json'),JSON.stringify(manifest,null,2)+'\n');await rejected();
 await writeFile(join(f.pkg,'release-manifest.json'),f.manifest);
 await writeFile(join(f.pkg,'release-manifest.json'),f.manifest.trim());await rejected();
 await writeFile(join(f.pkg,'release-manifest.json'),f.manifest);
 await mkdir(join(f.dir,'plugins/my-crm/skills/example'),{recursive:true});await writeFile(join(f.dir,'plugins/my-crm/skills/example/SKILL.md'),'Public generated skill\n');
 await rm(skill);await symlink(join(f.dir,'plugins/my-crm/skills/example/SKILL.md'),skill);await rejected();
});
test('generated publication rejects published symbolic-link inputs',async t=>{
 const f=await generatedFixture(t);
 const commit=f.repository.commit({files:{...f.sources,'plugins/my-crm/skills/example/SKILL.md':{mode:'120000',bytes:'other.md'}},message:'Unsupported symbolic input'});
 await assert.rejects(verifyPublishedPackage(f.pkg,commit,{git:f.git}),e=>e.acceptance_reason==='installed_package_not_published');
});
test('publication evidence rejects ignored additions, altered bytes and untracked package roots',async t=>{
 const {dir,repository,git}=await workspace(t,'marketplace-publication-'),options={git};
 await mkdir(join(dir,'pkg/skills/example'),{recursive:true});
 await writeFile(join(dir,'pkg/skills/example/SKILL.md'),'Published skill\n');
 const commit=repository.commit({files:{'.gitignore':'pkg/ignored/\nlocal-package/\n','pkg/skills/example/SKILL.md':'Published skill\n'},message:'Published fixture'}),pkg=join(dir,'pkg');
 assert.match(await verifyPublishedPackage(pkg,commit,options),/^[a-f0-9]{64}$/);
 // A file Git would ignore is still an unpublished addition to the installed package.
 await mkdir(join(pkg,'ignored'),{recursive:true});await writeFile(join(pkg,'ignored/SKILL.md'),'Unpublished addition');
 await assert.rejects(verifyPublishedPackage(pkg,commit,options),error=>error.acceptance_reason==='installed_package_not_published');
 await rm(join(pkg,'ignored'),{recursive:true});
 await writeFile(join(pkg,'skills/example/SKILL.md'),'Changed skill');
 await assert.rejects(readPublishedFile(pkg,commit,'skills/example/SKILL.md',options),/Unpublished package bytes/);
 await mkdir(join(dir,'local-package'),{recursive:true});await writeFile(join(dir,'local-package/SKILL.md'),'Ignored package');
 await assert.rejects(verifyPublishedPackage(join(dir,'local-package'),commit,options),error=>error.acceptance_reason==='installed_package_not_published');
});
test('equivalent manual BOS bindings and competing package owners fail provenance',()=>{
 const binding={url:'https://example.test/mcp'},owner='bos@fixture';
 assert.doesNotThrow(()=>assertPackageOwnedBinding({},[owner],owner,binding));
 assert.throws(()=>assertPackageOwnedBinding({'BOS-Platform':binding},[owner],owner,binding));
 assert.throws(()=>assertPackageOwnedBinding({manual:binding},[owner],owner,binding));
 assert.throws(()=>assertPackageOwnedBinding({},[owner,'other@fixture'],owner,binding));
 assert.throws(()=>assertPackageOwnedBinding({},['other@fixture'],owner,binding));
});
