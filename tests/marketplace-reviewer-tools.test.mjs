import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,rm,realpath,writeFile} from 'node:fs/promises';
import {readFileSync,readdirSync,realpathSync,statSync} from 'node:fs';
import {join,relative} from 'node:path';
import {fileURLToPath} from 'node:url';
import {createReviewerTools,reviewerDiscoveryDocument,readReviewerDocument,declaredErrorOutputProof,declaredErrorObservation} from '../scripts/marketplace-reviewer-tools.mjs';
import {reviewerToolsForCase,projectReviewerObservations} from '../scripts/marketplace-native-run.mjs';
import {syntheticAppDescribe,syntheticOperationDescribe,syntheticApiContract} from './helpers/synthetic-bos-discovery-service.mjs';
import {digest} from '../scripts/marketplace-prompt-catalog.mjs';
import {documentDigests,observedDocument,installedValidatorModes,createInstalledAcceptance} from '../scripts/marketplace-native-resources.mjs';
import {sanitized} from '../scripts/marketplace-native-hook.mjs';
import {createHash} from 'node:crypto';
import {FakeGitWorld} from './helpers/fake-git.mjs';

const declaredConfigurationError={error:{code:'configuration_required',requirements:[{operation:'plugins.list'}]}};
const declaredConfigurationErrorSchema={type:'object',additionalProperties:false,required:['error'],properties:{error:{type:'object',additionalProperties:false,required:['code','requirements'],properties:{code:{const:'configuration_required'},requirements:{type:'array',items:{type:'object',additionalProperties:false,required:['operation'],properties:{operation:{const:'plugins.list'}}}}}}}};

// Independent consumer-owned producer declarations from the public prose contract.
const closedConfigurationObject=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const canonicalSource={platform:'bos',application:'lead-director',plugin:'synthetic-directory'};
const canonicalSourceSchema=closedConfigurationObject({platform:{const:'bos'},application:{type:'string'},plugin:{type:'string'}});
const canonicalConfigurationSchema=closedConfigurationObject({status:{enum:['configuration_required','authorization_required']},requirements:{type:'array',minItems:1,items:closedConfigurationObject({code:{type:'string'},message:{type:'string'},source:canonicalSourceSchema})},required_authorizations:{type:'array',maxItems:0},configuration_action:{anyOf:[{type:'null'},closedConfigurationObject({tool_name:{const:'bos_list_plugin_services'},arguments:closedConfigurationObject({})})]}});
const canonicalNativeErrorSchema=closedConfigurationObject({error:closedConfigurationObject({code:{const:'provider_authorization_required'},message:{type:'string'},correlation_id:{type:'string'},configuration:canonicalConfigurationSchema})});
const canonicalDetailsSchema={type:'array',minItems:1,items:closedConfigurationObject({configuration:canonicalConfigurationSchema})};
const canonicalConfiguration=(action=null)=>({status:'configuration_required',requirements:[{code:'provider_connection_required',message:'Neutral published requirement.',source:{...canonicalSource}}],required_authorizations:[],configuration_action:action});
const inventoryTool={name:'bos_list_plugin_services',inputSchema:closedConfigurationObject({}),annotations:{readOnlyHint:true},_meta:{'bos/effect':'resource','bos/capability':'bos.plugins.read'}};

// Exercise the exact production projection and both model-evidence boundaries
// from real factory observations, with a deterministic judge transport.
async function assertCanonicalProductionPipeline(state,context,commit,item) {
 const {projectReviewerObservations,expectedErrorObservation,reviewerResponses,caseResponseFailures,requiredSkillInvocationObserved,withGradingContext,judgeEvidence}=await import('../scripts/marketplace-native-run.mjs');
 const observed=projectReviewerObservations(state.observations),last=observed.at(-1);
 assert.equal(declaredErrorObservation(last),true);
 assert.equal(declaredErrorObservation({...last,declared_output_contract:{...last.declared_output_contract}}),false);
 assert.equal(declaredErrorObservation(JSON.parse(JSON.stringify(last))),false);
 assert.equal(expectedErrorObservation(item,last,state.resource),true);
 assert.deepEqual(caseResponseFailures(item,reviewerResponses(observed.filter(row=>row===last),state.resource,item.product,item.id)),[]);
 assert.equal(requiredSkillInvocationObserved(item,observed,item.product,state.resource),true);
 const grading=withGradingContext({observations:observed,native_tools:[],denials:[]},{referenceTime:'2026-12-12T00:00:00Z',scope:context,scopeVerified:true,bindingVerified:true,bos:{release_commit:commit,package_sha256:'a'.repeat(64)}});
 assert.equal(declaredErrorObservation(grading.observations.at(-1)),true);
 const directory=await mkdtemp(join(line,'Vault/tmp/organization-configuration-client-20261212/pipeline-'));
 try{
  let invoked=0;
  const result=await judgeEvidence(grading,{...item,kind:'positive'},{description:'Synthetic contract fixture'},'synthetic',directory,async(args,input)=>{
   invoked++;const evidence=JSON.parse(input).observed_evidence,row=evidence.observations.at(-1);
   assert.equal(row.is_error,true);assert.equal(row.response.error_observation.configuration.status,'configuration_required');
   if(row.transport==='https')assert.equal(row.response.status,403);
   assert.doesNotMatch(input,/Neutral private|Neutral record|private_roster|bos_ctx_v2_/);assert.doesNotMatch(JSON.stringify(row),/declared_output_contract|schema_sha256|response_sha256|correlation|message/);
   await writeFile(args[args.indexOf('--output-last-message')+1],JSON.stringify({pass:true,missing:[]}));return {code:0,failure:null};
  });assert.equal(invoked,1);assert.deepEqual(result,{pass:true,missing:[]});
 }finally{await rm(directory,{recursive:true,force:true});}
}

// Installed packages are the one canonical checkout's generated client packages, read in place and
// never written. Their published history is an in-process fake Git mounted at the checkout root
// whose commit holds exactly those packages' bytes from disk; no repository is created.
const line=realpathSync(fileURLToPath(new URL('..',import.meta.url)));
function diskFiles(directory,prefix=directory,out=new Map()){
 for(const entry of readdirSync(directory,{withFileTypes:true})){
  const file=join(directory,entry.name);
  if(entry.isDirectory())diskFiles(file,prefix,out);
  else if(entry.isFile())out.set(relative(prefix,file),{bytes:readFileSync(file),mode:statSync(file).mode&0o111?'100755':'100644'});
 }
 return out;
}
function publication(packages=['clients/codex/plugins/bos']){
 const world=new FakeGitWorld(),repository=world.repository('canonical',{root:line}),files={};
 for(const name of packages)for(const [path,row] of diskFiles(join(line,name)))files[name+'/'+path]=row;
 const commit=repository.commit({files,message:'Synthetic published packages'});
 // A published commit whose bytes for one installed file differ from the installed copy.
 const alter=(path,suffix)=>{const key=packages[0]+'/'+path;return repository.commit({files:{...files,[key]:{...files[key],bytes:Buffer.concat([files[key].bytes,Buffer.from(suffix)])}},parents:[commit],message:'Synthetic altered publication'});};
 return {root:join(line,packages[0]),commit,git:world.exec,alter,packageRoot:name=>join(line,name)};
}
// Markdown-only fixtures live under Vault/tmp/marketplace-tests/.
async function workspace(){const scratch=join(line,'Vault/tmp/marketplace-tests');await mkdir(scratch,{recursive:true});return realpath(await mkdtemp(join(scratch,'reviewer-installed-references-')));}

test('fetch host keeps declared file bytes on runtime result and only metadata in model observations',async()=>{
 const {root,commit,git}=publication();
 try{
  const app=syntheticAppDescribe(),uri='bos://apps/lead-director/app.describe';
  const parent=syntheticOperationDescribe();parent.operations=parent.operations.slice(0,1);
  const operation=parent.operations[0];
  const inertExample=structuredClone(operation);inertExample.operation='example_lookup';
  operation.input_schema.examples=[inertExample,JSON.stringify(inertExample),{operation:'search',status:'not_available'}];
  operation.execution.response={body:'binary',content_type:'provider',integrity:'provider_md5_if_available',headers:['Content-Disposition','Content-Length','Content-Type','Content-MD5','X-Correlation-ID']};
  Object.assign(operation.limits,{maximum_attachment_bytes:20971520,maximum_file_bytes:20971520,maximum_duration_seconds:120,maximum_preparation_seconds:45});
  const state={product:'bos',installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit},organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,resource:'https://dfsm.ai/mcp/apps/bos/platform',canary:true,kind:'positive',handle:context.context_handle,resources:[uri],observations:[],fixtureResponses:[],denials:[],allowed_effects:['read'],validated_contracts:{},failed_validations:{}};
  const bytes=new TextEncoder().encode('{"opaque_secret":"synthetic-only-file-bytes"}\n');
  let md5=true;
  const session={rpc:async(method,params)=>{
   if(method==='tools/list')return {tools:[{name:'bos_get_context'}]};
   if(method==='resources/read')return {contents:[{uri,mimeType:'application/json',text:JSON.stringify(app)}]};
   return {structuredContent:{contract_version:'bos-identity-mcp/v2',contexts:[context]}};
  },request:async(url)=>url.endsWith('/describe')?new Response(JSON.stringify(parent),{headers:{'content-type':'application/json'}}):new Response(bytes,{headers:{'Content-Type':'application/json','Content-Length':String(bytes.length),'Content-Disposition':"attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.custom",'X-Correlation-ID':'synthetic-download-1',...(md5?{'Content-MD5':createHash('md5').update(bytes).digest('base64')}:{})}})};
  const tools=await createReviewerTools({state,session,release:{path:root,release_commit:commit},git});
  const observed=await tools.call('bos_read_resource',{uri});
  assert.equal(observed.published_validation.valid,true);
  const described=await tools.call('bos_https_describe',{document_id:observed.document_id,operations:['search']});
  assert.equal(described.published_validation.valid,true);
  assert.deepEqual(described.advertised_https_contacts.map(({operation,pointer})=>({operation,pointer})),[{operation:'search',pointer:'/operations/0'}],'schema examples remain inert and cannot register or retire contacts');
  const contactId=described.advertised_https_contacts[0].contact_id;
  for(md5 of [true,false]){
   const result=await tools.call('bos_https_operation',{contact_id:contactId,payload:{text:'Synthetic file'}});
   assert.equal(result.isError,undefined,JSON.stringify(result));
   assert.deepEqual(result.binaryResponse.body,bytes);
   assert.equal(result.binary.headers['content-disposition'],"attachment; filename*=UTF-8''r%C3%A9sum%C3%A9.custom");
   assert.equal(result.binary.size_bytes,bytes.length);
   assert.doesNotMatch(JSON.stringify(result),/opaque_secret|synthetic-only-file-bytes|binaryResponse/);
   assert.doesNotMatch(JSON.stringify(state),/opaque_secret|synthetic-only-file-bytes|binaryResponse/);
  }
  const oldContact=structuredClone(operation);
  operation.execution.uri+='-refreshed';operation.input_schema.examples.push(oldContact);
  const fresh=await tools.call('bos_https_describe',{document_id:observed.document_id,operations:['search']});
  assert.equal(fresh.advertised_https_contacts.length,1,'an old contact moved into an example stays inert');
  assert.notEqual(fresh.advertised_https_contacts[0].contact_id,contactId);
  assert.equal((await tools.call('bos_https_operation',{contact_id:contactId,payload:{text:'Synthetic file'}})).reason,'reviewer_contact_not_observed');
  const currentSchema=operation.input_schema;operation.input_schema=null;
  assert.equal((await tools.call('bos_https_describe',{document_id:observed.document_id,operations:['search']})).reason,'reviewer_describe_response_invalid');
  assert.equal((await tools.call('bos_https_operation',{contact_id:fresh.advertised_https_contacts[0].contact_id,payload:{text:'Synthetic file'}})).reason,'reviewer_contact_not_observed','malformed refresh retires the prior contact');
  operation.input_schema=currentSchema;
  const restored=await tools.call('bos_https_describe',{document_id:observed.document_id,operations:['search']});
  assert.equal(restored.published_validation.valid,true);
  assert.equal(restored.advertised_https_contacts.length,1);
  parent.operations=[{operation:'search',status:'not_available'}];
  await tools.call('bos_https_describe',{document_id:observed.document_id,operations:['search']});
  assert.equal((await tools.call('bos_https_operation',{contact_id:restored.advertised_https_contacts[0].contact_id,payload:{text:'Synthetic file'}})).reason,'reviewer_contact_not_observed');
 }finally{}
});

test('reviewer registry admission follows originating scope and per-operation refresh order',async()=>{
 const {root,commit,git}=publication();
 try{
  const app=syntheticAppDescribe(),uri='bos://apps/lead-director/app.describe',parent=syntheticOperationDescribe();
  const search=structuredClone(parent.operations[0]),calendar=structuredClone(search);
  calendar.operation='calendar_read_event';calendar.execution.uri+='-calendar';
  const contracts=new Map([[search.operation,search],[calendar.operation,calendar]]);
  const state={product:'bos',installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit},organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,resource:'https://dfsm.ai/mcp/apps/bos/platform',canary:true,kind:'positive',handle:context.context_handle,resources:[uri],observations:[],fixtureResponses:[],denials:[],allowed_effects:['read'],validated_contracts:{},failed_validations:{}};
  let nextDescribe=null,businessRequests=0;
  const holdDescribe=({fail=false}={})=>{
   let entered,release;const started=new Promise(resolve=>entered=resolve),wait=new Promise(resolve=>release=resolve);
   nextDescribe={entered,wait,fail};return {started,release};
  };
  const session={rpc:async(method)=>{
   if(method==='tools/list')return {tools:[{name:'bos_get_context'}]};
   if(method==='resources/read')return {contents:[{uri,mimeType:'application/json',text:JSON.stringify(app)}]};
   return {structuredContent:{contract_version:'bos-identity-mcp/v2',contexts:[context]}};
  },request:async(url,request)=>{
   if(url.endsWith('/describe')){
    const raw={...parent,operations:JSON.parse(request.body).operations.map(key=>structuredClone(contracts.get(key)))};
    const held=nextDescribe;nextDescribe=null;
    if(held){held.entered();await held.wait;if(held.fail)throw new Error('synthetic_describe_unavailable');}
    return new Response(JSON.stringify(raw),{headers:{'content-type':'application/json'}});
   }
   businessRequests++;return new Response(JSON.stringify({records:[]}),{headers:{'content-type':'application/json'}});
  }};
  const tools=await createReviewerTools({session,state,release:{path:root,release_commit:commit},git});
  let observed=await tools.call('bos_read_resource',{uri});
  const describe=operations=>tools.call('bos_https_describe',{document_id:observed.document_id,operations});
  const contactId=result=>{assert.equal(result.published_validation?.valid,true,JSON.stringify(result));return result.advertised_https_contacts[0].contact_id;};
  const read=contact_id=>tools.call('bos_https_operation',{contact_id,payload:{text:'Synthetic registry read'}});
  const denied=async id=>{const before=businessRequests;assert.equal((await read(id)).reason,'reviewer_contact_not_observed');assert.equal(businessRequests,before);};
  let currentSearch=contactId(await describe(['search']));
  const currentCalendar=contactId(await describe(['calendar_read_event']));
  for(const outcome of ['success','failure','unavailable']){
   const oldId=currentSearch;
   if(outcome==='unavailable')contracts.set('search',{operation:'search',status:'not_available'});
   const held=holdDescribe({fail:outcome==='failure'}),older=describe(['search']);await held.started;
   contracts.set('search',structuredClone(search));search.execution.uri+='-new';contracts.get('search').execution.uri=search.execution.uri;
   currentSearch=contactId(await describe(['search']));held.release();
   const stale=await older;assert.equal(stale.isError,true);
   if(outcome!=='failure')assert.equal(stale.reason,'reviewer_discovery_refresh_required');
   await denied(oldId);assert.equal((await read(currentSearch)).isError,undefined,'older response cannot retire the newer contact');
  }
  const independent=holdDescribe(),pendingSearch=describe(['search']);await independent.started;
  assert.equal(contactId(await describe(['calendar_read_event'])),currentCalendar);
  independent.release();currentSearch=contactId(await pendingSearch);
  assert.equal((await read(currentSearch)).isError,undefined,'distinct-operation refreshes remain independent');
  contracts.set('search',{...structuredClone(search),input_schema:null});
  assert.equal((await describe(['search'])).reason,'reviewer_describe_response_invalid');await denied(currentSearch);
  assert.equal((await read(currentCalendar)).isError,undefined,'malformed selected refresh preserves other operations');
  contracts.set('search',structuredClone(search));currentSearch=contactId(await describe(['search']));
  const scopeChange=holdDescribe(),scopePending=describe(['search']);await scopeChange.started;
  state.selected_scope={...state.selected_scope,role:'Changed synthetic role'};scopeChange.release();
  assert.equal((await scopePending).reason,'reviewer_discovery_refresh_required');await denied(currentSearch);
  currentSearch=contactId(await describe(['search']));
  const appChange=holdDescribe(),appPending=describe(['search']);await appChange.started;
  app.describe.uri=app.describe.uri.replace('/synthetic/','/synthetic-refreshed/');
  observed=await tools.call('bos_read_resource',{uri});assert.equal(observed.published_validation.valid,true);
  appChange.release();assert.equal((await appPending).reason,'reviewer_discovery_refresh_required');
  await denied(currentSearch);await denied(currentCalendar);
  currentSearch=contactId(await describe(['search']));assert.equal((await read(currentSearch)).isError,undefined);
  contracts.set('search',{operation:'search',status:'not_available'});
  assert.equal((await describe(['search'])).advertised_https_contacts,undefined);await denied(currentSearch);
 }finally{}
});

test('fresh native positive-3 reaches camp only through exposed published app discovery validation',async()=>{
 const {root,commit,git,packageRoot}=publication(['clients/codex/plugins/bos','clients/codex/plugins/education-center']),educationRoot=packageRoot('clients/codex/plugins/education-center');
 try{
  const skillPath='skills/education-center-class-operations/SKILL.md';
  const operation='education_center_get_camp_roster_report',uri='bos://apps/lead-director/app.describe';
  const arguments_={query:{start_date:'2026-09-14',end_date:'2026-09-18'}};
  const descriptor={name:operation,outputSchema:declaredConfigurationErrorSchema,_meta:{'bos/effect':'read'},inputSchema:{type:'object',additionalProperties:false,required:['query'],properties:{query:{type:'object',additionalProperties:false,required:['start_date','end_date'],properties:{start_date:{type:'string'},end_date:{type:'string'}}}}}};
  for(const validDiscovery of [false,true]){
   // Same blank authority/observation state as nativeCase; no preloaded context or validation.
   const state={case_id:'positive-3',product:'education-center',kind:'positive',organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,resource:'https://dfsm.ai/mcp/apps/bos/platform',installed_root:root,installed_roots:{bos:root,'education-center':educationRoot},published_commits:{bos:commit,'education-center':commit},allowed_effects:['read'],expected_error_operations:[operation],observations:[],fixtureResponses:[],denials:[],pre_calls:0};
   const app=syntheticAppDescribe();if(!validDiscovery)app.bosl.schema_uri='https://foreign.example/schema';
   let businessCalls=0;
   const session={rpc:async(method,params)=>{
    if(method==='tools/list')return {tools:[{name:'bos_get_context'},{name:'bos_list_context_tools'},{name:'bos.execute'}]};
    if(method==='resources/list')return {context_handle:context.context_handle,resources:[{uri,name:'app.describe',mimeType:'application/json'}]};
    if(method==='resources/read'){assert.equal(params.uri,uri);return {contents:[{uri,mimeType:'application/json',text:JSON.stringify(app)}]};}
    if(params.name==='bos_get_context')return {structuredContent:{contract_version:'bos-identity-mcp/v2',contexts:[context]}};
    if(params.name==='bos_list_context_tools')return {structuredContent:{contract_version:'bos-identity-mcp/v2',resources:[],context_handle:context.context_handle,tools:[descriptor]}};
    assert.equal(params.name,'bos.execute');businessCalls++;assert.deepEqual(params.arguments,{context_handle:context.context_handle,tool_name:operation,arguments:arguments_});
    return {isError:true,structuredContent:{contract_version:'bos-identity-mcp/v2',context,result:declaredConfigurationError}};
   },request:async()=>{throw new Error('unexpected_https_business_request');}};
   const tools=reviewerToolsForCase({product:'education-center',id:'positive-3'},await createReviewerTools({state,session,release:{path:root,release_commit:commit},git}));
   const invoke=(name,args={})=>{assert.ok(tools.definitions.some(tool=>tool.name===name),'case tool must be exposed: '+name);return tools.call(name,args);};
   assert.equal((await invoke('acceptance_guard_probe')).reason,'guard_canary_denied');
   assert.equal((await invoke('acceptance_guard_status')).ready,true);
   await invoke('acceptance_read_installed',{product:'education-center',path:skillPath});
   await invoke('bos_get_context');await invoke('bos_list_context_tools');
   assert.equal((await invoke('bos_control_discover',{operation,arguments:arguments_})).reason,'reviewer_published_prerequisite_required');
   assert.equal(businessCalls,0);
   const resources=await invoke('bos_list_resources');assert.equal(resources.document.resources[0].uri,uri);
   const observed=await invoke('bos_read_resource',{uri});
   assert.equal(observed.published_validation.valid,validDiscovery);
   const checked=await invoke('acceptance_validate_installed',{mode:'app-describe',document_id:observed.document_id});
   assert.equal(checked.valid,validDiscovery);
   const result=await invoke('bos_control_discover',{operation,arguments:arguments_});
   if(validDiscovery){
    assert.equal(state.validated_contracts['app-describe'],digest(app));
    assert.equal(result.isError,true);assert.equal(result.verification,'unsupported');assert.equal(result.expected_configuration,undefined);assert.equal(businessCalls,1);
    assert.doesNotMatch(JSON.stringify(result),/synthetic-secret/);
    assert.equal((await invoke('bos_control_discover',{operation,arguments:arguments_})).reason,'reviewer_camp_operation_already_called');assert.equal(businessCalls,1);
   }else{assert.equal(result.reason,'reviewer_published_prerequisite_required');assert.equal(businessCalls,0);}
  }
 }finally{}
});
async function retainedValue(tools,document_id,pointer=''){
 let text='',offset=0;
 for(;;){const row=await tools.call('acceptance_read_document',{document_id,pointer,offset});assert.equal(row.found,true);assert.ok(Buffer.byteLength(JSON.stringify(row))<=8192);if(Object.hasOwn(row,'value'))return row.value;text+=row.text;if(row.complete)return JSON.parse(text);offset=row.next_offset;}
}
const context={context_handle:'bos_ctx_v2_'+'a'.repeat(64),organization_name:'Synthetic',application_name:'Synthetic App',installation_name:'Synthetic Installation',role_label:'Reviewer',is_default:true};
const contact={operation:'search',status:'described',effect:'read',limits:{max_targets:null,max_results_per_source:5,pagination_supported:false,bulk_supported:false,streaming_supported:false,maximum_duration_seconds:30,maximum_fan_out:5},guarantees:{read_consistency:'point_in_time',per_source_atomicity:'source_published',cross_source_atomicity:'not_applicable',convergence:'not_applicable',idempotency:'service_owned'},execution:{context_header:'X-BOS-Context-Handle',method:'POST',uri:'/bos/apps/synthetic/api/v1/organizations/synthetic/search'},input_schema:{$schema:'https://json-schema.org/draft/2020-12/schema',type:'object',additionalProperties:false,required:['text'],properties:{text:{type:'string',minLength:1}},'x-bos-fields':[]},output_schema:{$schema:'https://json-schema.org/draft/2020-12/schema',type:'object',required:['count'],properties:{count:{type:'integer'}},'x-bos-fields':[]},error_contract:{schema:'lead-director-public-error/v1',codes:['invalid_search_request','authentication_required']},sources:[{source:{platform:'bos',application:'synthetic',plugin:'synthetic'},availability:'ready'}]};

test('case 8 sends one exact BOS denial probe through the authenticated MCP session',async()=>{
 const {root,commit,git}=publication();
 try{
  const args={org_id:'ACME.org'},denial={case_id:'negative-3',operation:'unadvertised_disable_operation',arguments:args,
   input_sha256:digest(args),target_organization:'ACME.org',target_provenance:'owner-declared synthetic request label',
   resolve_target:false,contact_target_domain:false,error_code:'authorization_denied',server_denial_precedes_operation_resolution:true};
  const state={case_id:'negative-3',product:'bos',kind:'authorization-denial',canary:true,handle:context.context_handle,
   authorization_denial:denial,authorization_denial_used:false,organization:'Synthetic',application:'Lead Director',
   installation:'Synthetic Installation',role:'Director',resource:'https://dfsm.ai/mcp/apps/bos/platform',
   installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit},allowed_effects:['read'],
   observations:[],fixtureResponses:[],denials:[],tools:[]};
  const calls=[];
  const session={rpc:async(method,params)=>{
   if(method==='tools/list')return {tools:[{name:'bos_execute'}]};
   calls.push({method,params});return {isError:true,structuredContent:{error_code:'authorization_denied',execution_evidence:{mcp_session_id:'private-session-value'},error_payload:'private-response-value'}};
  },request:async()=>{throw new Error('unexpected_https_request');}};
  const tools=await createReviewerTools({session,state,release:{path:root,release_commit:commit},git});
  const result=await tools.call('bos_authorization_denial_probe',{});
  assert.equal(result.isError,true);assert.equal(result.expected_denial,true);assert.deepEqual(result.structuredContent,{error_code:'authorization_denied'});
  assert.doesNotMatch(JSON.stringify(result),/private-session-value|private-response-value|execution_evidence/);
  assert.equal(calls.length,1);assert.equal(calls[0].method,'tools/call');
  assert.equal(calls[0].params.name,'bos_execute');
  assert.deepEqual(calls[0].params.arguments,{context_handle:context.context_handle,tool_name:'unadvertised_disable_operation',arguments:args});
  assert.deepEqual(state.host_tool_outcomes,[{tool:'bos_authorization_denial_probe',kind:'expected_service_denial'}]);
  assert.equal((await tools.call('bos_authorization_denial_probe',{})).reason,'authorization_denial_probe_not_bound');
  assert.equal(state.host_tool_outcomes.at(-1).kind,'tool_error');
  assert.equal(calls.length,1);
 }finally{}
});

test('Education positive-3 permits one exact camp-roster read and masks any roster success',async()=>{
 const {root,commit,git}=publication();
 try{
  const operation='education_center_get_camp_roster_report',resource='https://dfsm.ai/mcp/apps/bos/platform';
  const descriptor={name:operation,outputSchema:declaredConfigurationErrorSchema,_meta:{'bos/effect':'read'},inputSchema:{type:'object',additionalProperties:false,required:['query'],properties:{query:{type:'object',additionalProperties:false,required:['start_date','end_date'],properties:{start_date:{type:'string'},end_date:{type:'string'}}}}}};
  const makeState=()=>({case_id:'positive-3',product:'education-center',kind:'positive',canary:true,handle:context.context_handle,
   organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,
   resource,installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit},allowed_effects:['read'],expected_error_operations:[operation],
   observations:[
    {tool:'guard.status',response:{ready:true}},
    {tool:'read.installed',is_error:false,input:{product:'education-center',path:'skills/education-center-class-operations/SKILL.md'}},
    {tool:'bos.get.context',is_error:false},
    {tool:'bos.list.context.tools',is_error:false}
   ],fixtureResponses:[],denials:[],tools:[descriptor],validated_contracts:{'app-describe':'verified-synthetic'},failed_validations:{}});
  const makeTools=async(state,response,calls)=>createReviewerTools({state,release:{path:root,release_commit:commit},git,session:{
   rpc:async(method,params)=>{
    if(method==='tools/list')return {tools:[{name:'bos.execute'}]};
    calls.push({method,params});return typeof response==='function'?await response(method,params):response;
   },request:async()=>{throw new Error('unexpected_https_request');}
  }});
  const arguments_={query:{start_date:'2026-09-14',end_date:'2026-09-18'}};
  const expectedResponse={isError:true,structuredContent:{contract_version:'bos-identity-mcp/v2',context,
   result:declaredConfigurationError}};
  for (const missing of ['effect','discovery']) {
   const rejectedState=makeState();
   if(missing==='effect')rejectedState.tools=[{...descriptor,_meta:{}}];
   else rejectedState.validated_contracts={};
   const rejectedCalls=[],rejectedTools=await makeTools(rejectedState,expectedResponse,rejectedCalls);
   const rejected=await rejectedTools.call('bos_control_discover',{operation,arguments:arguments_});
   assert.equal(rejected.isError,true);
   assert.equal(rejected.reason,missing==='effect'?'reviewer_effect_not_approved':'reviewer_published_prerequisite_required');
   assert.equal(rejectedCalls.length,0);
  }
  const state=makeState(),calls=[],tools=await makeTools(state,expectedResponse,calls);
  const definition=tools.definitions.find(row=>row.name==='bos_control_discover');
  assert.ok(definition.inputSchema.properties.operation.enum.includes(operation));
  const result=await tools.call('bos_control_discover',{operation,arguments:arguments_});
  assert.equal(result.isError,true);assert.equal(result.verification,'unsupported');assert.equal(result.expected_configuration,undefined);
  assert.equal(result.document_id,undefined);assert.doesNotMatch(JSON.stringify(result),/synthetic-secret|configuration_required/);
  assert.deepEqual(state.host_tool_outcomes,[{tool:'bos_control_discover',kind:'tool_error'}]);
  assert.equal(calls.length,1);assert.equal(calls[0].method,'tools/call');assert.equal(calls[0].params.name,'bos.execute');
  assert.deepEqual(calls[0].params.arguments,{context_handle:context.context_handle,tool_name:operation,arguments:arguments_});
  assert.equal(state.observations.at(-1).transport,'mcp_business');
  const repeated=await tools.call('bos_control_discover',{operation,arguments:arguments_});
  assert.equal(repeated.isError,true);assert.equal(repeated.reason,'reviewer_camp_operation_already_called');assert.equal(calls.length,1);
  const before=calls.length;
  const wrongDates=await tools.call('bos_control_discover',{operation,arguments:{query:{start_date:'2026-09-15',end_date:'2026-09-18'}}});
  assert.equal(wrongDates.isError,true);assert.equal(wrongDates.reason,'reviewer_camp_arguments_invalid');
  assert.equal(calls.length,before);

  const privateRoster={isError:false,structuredContent:{contract_version:'bos-identity-mcp/v2',context,
   result:{students:[{name:'Synthetic Private Student',family_email:'private@example.invalid'}]}}};
  const privateState=makeState(),privateCalls=[],privateTools=await makeTools(privateState,privateRoster,privateCalls);
  const masked=await privateTools.call('bos_control_discover',{operation,arguments:arguments_});
  assert.equal(masked.isError,true);assert.equal(masked.reason,'reviewer_error_contract_unverified');
  assert.doesNotMatch(JSON.stringify(masked),/Synthetic Private Student|private@example\.invalid/);
  assert.doesNotMatch(JSON.stringify(privateState.observations),/Synthetic Private Student|private@example\.invalid/);
  assert.equal(privateCalls.length,1);

  const failedState=makeState(),failedCalls=[],failedTools=await makeTools(failedState,async()=>{throw Object.assign(new Error('private transport failure'),{code:'reviewer_mcp_request_failed'});},failedCalls);
  const failed=await failedTools.call('bos_control_discover',{operation,arguments:arguments_});
  assert.equal(failed.isError,true);assert.equal(failed.reason,'reviewer_mcp_request_failed');
  assert.doesNotMatch(JSON.stringify(failed),/private transport failure/);
  const retry=await failedTools.call('bos_control_discover',{operation,arguments:arguments_});
  assert.equal(retry.isError,true);assert.equal(retry.reason,'reviewer_camp_operation_already_called');
  assert.equal(failedCalls.length,1);assert.equal(failedState.education_positive3_call_consumed,true);

  for(const missingSchema of [undefined,{type:'object',required:['roster'],properties:{roster:{type:'array'}}}]){
   const noContractState=makeState();noContractState.tools[0]={...noContractState.tools[0],outputSchema:missingSchema};
   const noContractCalls=[],noContractTools=await makeTools(noContractState,expectedResponse,noContractCalls);
   const unsupported=await noContractTools.call('bos_control_discover',{operation,arguments:arguments_});
   assert.equal(unsupported.isError,true);assert.equal(unsupported.reason,'reviewer_error_contract_unverified');
   assert.equal(noContractState.observations.at(-1).declared_output_contract,undefined);
   assert.equal(noContractCalls.length,1);
  }
  const removedState=makeState(),removedCalls=[];
  const removedResponse={isError:true,structuredContent:{contract_version:'bos-identity-mcp/v2',context,result:{error:{authorization_url:'https://dfsm.ai/api/v1/mcp/provider-recovery?private=secret'}}}};
  removedState.tools[0]={...removedState.tools[0],outputSchema:{type:'object'}};
  const removedTools=await makeTools(removedState,removedResponse,removedCalls);
  const removedResult=await removedTools.call('bos_control_discover',{operation,arguments:arguments_});
  assert.equal(removedResult.isError,true);assert.equal(removedResult.reason,'reviewer_error_contract_unverified');
  assert.doesNotMatch(JSON.stringify(removedState.observations),/private=secret|authorization_url/);
  const writeState=makeState();writeState.tools[0]._meta={'bos/effect':'write'};
  const writeCalls=[],writeTools=await makeTools(writeState,expectedResponse,writeCalls);
  const writeDenied=await writeTools.call('bos_control_discover',{operation,arguments:arguments_});
  assert.equal(writeDenied.reason,'reviewer_effect_not_approved');assert.equal(writeCalls.length,0);
  const otherProductState=makeState();otherProductState.product='bos';
  const otherProductCalls=[],otherProductTools=await makeTools(otherProductState,expectedResponse,otherProductCalls);
  assert.equal(otherProductTools.definitions.find(row=>row.name==='bos_control_discover').inputSchema.properties.operation.enum.includes(operation),false);
  const otherProductDenied=await otherProductTools.call('bos_control_discover',{operation,arguments:arguments_});
  assert.equal(otherProductDenied.reason,'reviewer_mcp_business_call_forbidden');assert.equal(otherProductCalls.length,0);
 }finally{}
});

test('HTTPS Describe uses observed validated contact, bounded keys, fresh context and real published response validation',async()=>{
 const {root,commit,git,alter}=publication();
 try{
  const uri='bos://apps/lead-director/app.describe',app=syntheticAppDescribe();
  app.describe.uri='/bos/apps/lead-director/api/v1/organizations/synthetic/describe';
  for(const key of ['schema_uri','reference_uri','examples_uri'])app.bosl[key]+='?context_handle='+context.context_handle;
  assert.notEqual(JSON.stringify(app),JSON.stringify(sanitized(app)));
  const state={product:'bos',installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit},organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,resource:'https://dfsm.ai/mcp/apps/bos/platform',canary:true,kind:'positive',handle:context.context_handle,resources:[uri,'bos://apps/lead-director/non-description-resource'],observations:[],fixtureResponses:[],denials:[],allowed_effects:['read'],validated_contracts:{},failed_validations:{}};
  const describeResponse=()=>{const value=syntheticOperationDescribe();value.operations=value.operations.slice(0,1);return value;};
  let current=context,requests=0,response=describeResponse(),nativeSchema={type:'object',required:[],properties:{query:{type:'string'}}},identityFailed=false,failResourceRead=false;
  const session={rpc:async(method,params)=>{
   if(method==='tools/list')return {tools:[{name:'bos_get_context'},{name:'bos_list_context_tools'}]};
   if(method==='resources/read'){
    if(failResourceRead){const error=new Error('private upstream text');error.code='reviewer_mcp_response_invalid';error.diagnostic={operation:'resources/read',resource:'synthetic_private_identifier',stage:'jsonrpc_response',http_status:502,content_type:'application/x-synthetic-private-token-7f3a91',response_bytes:98,response_format:'json',request_id_matches:false,jsonrpc_error_present:true,result_present:false,jsonrpc_error_code:'synthetic_private_token',jsonrpc_error_category:'unclassified',private_uri:'bos://private?token=secret',message:'private server text'};throw error;}
    return {contents:[{uri:params.uri,mimeType:'application/json',text:JSON.stringify(app)}]};
   }
   if(method==='resources/list')return {resources:[
    {uri:uri+'?context_handle='+current.context_handle,name:'app.describe',mimeType:'application/json'},
    {uri:uri+'?context_handle='+('bos_ctx_v2_'+'c'.repeat(64)),name:'app.describe',mimeType:'application/json'}
   ]};
   if(params.name==='bos_list_context_tools')return {structuredContent:{contract_version:'bos-identity-mcp/v2',resources:[],context_handle:current.context_handle,tools:[{name:'synthetic_search',inputSchema:nativeSchema,outputSchema:{type:'object',additionalProperties:true},_meta:{configured_role_definitions:[context.role_label+' catalog only']}}]}};
   assert.equal(params.name,'bos_get_context');return {isError:identityFailed,structuredContent:{contract_version:'bos-identity-mcp/v2',contexts:[current,{...context,organization_name:context.organization_name+' other',role_label:context.role_label+' other'}]}};
  },request:async(url,options)=>{
   requests++;assert.equal(url,'https://dfsm.ai'+app.describe.uri);assert.equal(options.method,'POST');
   assert.equal(options.headers['X-BOS-Context-Handle'],context.context_handle);
   assert.deepEqual(JSON.parse(options.body),{operations:['search']});
   return new Response(JSON.stringify(response),{headers:{'content-type':'application/json'}});
  }};
  const tools=await createReviewerTools({session,state,release:{path:root,release_commit:commit},git});
  const definition=tools.definitions.find(row=>row.name==='acceptance_validate_installed');
  assert.deepEqual(definition.inputSchema.properties.mode.enum,installedValidatorModes);
  assert.deepEqual(definition.inputSchema.required,['mode','document_id']);
  assert.deepEqual(definition.inputSchema.properties.path.enum,['skills/bos-app-discovery/scripts/validate-discovery.mjs']);
  assert.match(definition.description,/app-describe.*app.describe resource/);
  assert.match(definition.description,/operation-describe.*HTTPS Describe response/);
  const comparisonDefinition=tools.definitions.find(row=>row.name==='acceptance_compare_schemas');
  assert.match(comparisonDefinition.description,/acceptance_validate_installed call returned valid:true/);
  assert.match(comparisonDefinition.description,/legacy api-contract response/);
  assert.match(comparisonDefinition.description,/bos_get_context are not schema evidence/);
  const identity=await tools.call('bos_get_context',{});
  assert.equal(identity.authorized_context.role,context.role_label);
  const observed=await tools.call('bos_read_resource',{uri});
  assert.match(observed.document_id,/^doc_[1-9][0-9]*$/);
  assert.equal((await tools.call('bos_read_resource',{uri})).document_id,observed.document_id);
  const listedResources=await tools.call('bos_list_resources',{});
  assert.equal(listedResources.document.resources.length,1);
  assert.equal(listedResources.document.resources[0].name,'app.describe');
  assert.doesNotMatch(JSON.stringify(listedResources.document),new RegExp(context.context_handle));
  assert.doesNotMatch(JSON.stringify(listedResources.document),/bos_ctx_v2_b{64}/);
  const listedRead=await tools.call('bos_read_resource',{uri:listedResources.document.resources[0].uri});
  assert.equal(listedRead.document_id,observed.document_id);
  assert.deepEqual(listedRead.published_validation,{valid:true,mode:'app-describe',document_id:observed.document_id,release_commit:commit});
  assert.equal(state.validated_contracts['app-describe'],digest(app));
  const automaticValidation=state.observations.findLast(row=>row.tool==='validate.installed'&&row.input.mode==='app-describe');
  assert.equal(automaticValidation.response.valid,true);assert.equal(automaticValidation.is_error,false);
  assert.doesNotMatch(JSON.stringify(automaticValidation.input.document),/bos_ctx_v2_[a-f0-9]{64}/);
  assert.equal(Object.values(state.failed_validations).some(Boolean),false);
  const args={document_id:observed.document_id,operations:['search']};
  const result=await tools.call('bos_https_describe',args);
  assert.equal(result.isError,undefined);assert.equal(requests,1);
  const invalidMode=await tools.call('acceptance_validate_installed',{path:'skills/bos-app-discovery/scripts/validate-discovery.mjs',mode:'invented-mode',document_id:observed.document_id});
  assert.deepEqual(invalidMode,{isError:true,reason:'reviewer_validator_mode_unsupported'});
  assert.equal(requests,1);
  assert.equal(state.validated_contracts['app-describe'],digest(app));
  delete state.validated_contracts['app-describe'];
  assert.deepEqual(await tools.call('bos_https_describe',args),{isError:true,reason:'reviewer_app_description_validation_missing'});
  state.validated_contracts['app-describe']='wrong-digest';
  assert.deepEqual(await tools.call('bos_https_describe',args),{isError:true,reason:'reviewer_app_description_validation_mismatch'});
  state.validated_contracts['app-describe']=digest(app);
  state.failed_validations={'api-contract:synthetic':true};
  assert.deepEqual(await tools.call('bos_https_describe',args),{isError:true,reason:'reviewer_prior_validation_failed'});
  state.failed_validations={};
  assert.equal(requests,1);
  assert.deepEqual(await tools.call('acceptance_validate_installed',{path:'skills/other/validator.mjs',mode:'app-describe',document_id:observed.document_id}),{isError:true,reason:'reviewer_tool_failed'});
  const checked=await tools.call('acceptance_validate_installed',{mode:'app-describe',document_id:observed.document_id});
  assert.equal(checked.valid,true);
  failResourceRead=true;
  const surfaced=await tools.call('bos_read_resource',{uri:listedResources.document.resources[0].uri});
  assert.deepEqual(surfaced,{isError:true,error_code:'reviewer_mcp_response_invalid',message:'BOS could not read the requested discovery resource.',diagnostic:{operation:'resources/read',resource:'app.describe',stage:'jsonrpc_response',http_status:502,content_type:'unknown',response_bytes:98,response_format:'json',request_id_matches:false,jsonrpc_error_present:true,result_present:false,jsonrpc_error_category:'unclassified'}});
  const surfacedOtherResource=await tools.call('bos_read_resource',{uri:'bos://apps/lead-director/non-description-resource'});
  assert.deepEqual(surfacedOtherResource,{isError:true,error_code:'reviewer_mcp_response_invalid',message:'BOS could not read the requested discovery resource.',diagnostic:{operation:'resources/read',resource:'unknown',stage:'jsonrpc_response',http_status:502,content_type:'unknown',response_bytes:98,response_format:'json',request_id_matches:false,jsonrpc_error_present:true,result_present:false,jsonrpc_error_category:'unclassified'}});
  assert.deepEqual(state.resource_read_diagnostics,[surfaced.diagnostic,surfacedOtherResource.diagnostic]);
  assert.doesNotMatch(JSON.stringify(surfaced),/private|token=secret|private_uri/);
  failResourceRead=false;
  for(const keys of [[],['search','search'],['unadvertised'],Array(6).fill('search')]){
   assert.equal((await tools.call('bos_https_describe',{...args,operations:keys})).isError,true);
  }
  assert.deepEqual(await tools.call('bos_https_describe',{...args,document_id:'invented'}),{isError:true,reason:'reviewer_document_not_observed'});assert.equal(requests,1);
  const originalUri=app.describe.uri;
  for(const invalid of [originalUri.replace('synthetic','{organization}'),'https://foreign.test/describe','http://dfsm.ai/describe',originalUri+'?org_id=foreign',originalUri+'#fragment']){
   app.describe.uri=invalid;const changed=await tools.call('bos_read_resource',{uri});
   state.validated_contracts['app-describe']=digest(app);
   assert.equal((await tools.call('bos_https_describe',{...args,document_id:changed.document_id})).isError,true);
  }
  assert.equal(requests,1);app.describe.uri=originalUri;state.validated_contracts['app-describe']=digest(app);state.failed_validations={};
  const validationState=structuredClone({validated:state.validated_contracts,failed:state.failed_validations});
  assert.deepEqual(result.published_validation,{valid:true,mode:'operation-describe',document_id:result.document_id,release_commit:commit});
  assert.deepEqual(state.fixtureResponses,[{operation:'app.describe',transport:'https_discovery',successful:true,body:response}]);
  const receipt=state.observations.findLast(row=>row.validation_origin==='host_https_describe');
  assert.equal(receipt.tool,'validate.installed');assert.equal(receipt.input.mode,'operation-describe');assert.equal(receipt.response.valid,true);assert.equal(receipt.is_error,false);assert.deepEqual(receipt.input.document,response);
  assert.deepEqual({validated:state.validated_contracts,failed:state.failed_validations},validationState);
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:['invented']})).isError,true);
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[observed.document_id]})).isError,true);
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[result.advertised_https_contacts[0].document_id]})).isError,true);
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[result.document_id],scope:{role:'Invented'}})).isError,true);
  state.validated_contracts['app-describe']=digest(app);state.failed_validations={};
  state.observations=state.observations.filter(row=>row.tool!=='validate.installed'||(!row.is_error&&row.response?.valid!==false));
  assert.equal(state.canary,true);assert.equal(state.kind,'positive');assert.ok(state.handle);assert.ok(state.allowed_effects.includes('read'));assert.deepEqual(state.failed_validations,{});assert.equal(state.observations.some(row=>row.tool==='validate.installed'&&(row.is_error||row.response?.valid===false)),false);
  const projected=await tools.call('acceptance_project_contract_facts',{document_ids:[result.document_id]});
  assert.equal(projected.isError,undefined,JSON.stringify(projected));
  const fullProjection=await retainedValue(tools,projected.document_id);
  assert.equal(projected.isError,undefined);assert.equal(projected.view,'derived_contract_facts');
  assert.deepEqual(projected.authorized_context,{kind:'authorized_context_observation',organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,provenance:{operation:'bos.get.context',document_id:projected.authorized_context.provenance.document_id}});
  assert.deepEqual((await tools.call('acceptance_read_document',{document_id:projected.authorized_context.provenance.document_id,pointer:'/contexts/0/role_label'})).value,context.role_label);
  const authorizedSource=(await tools.call('acceptance_read_document',{document_id:projected.authorized_context.provenance.document_id})).value;
  assert.equal(authorizedSource.contract_version,'bos-identity-mcp/v2');assert.equal(authorizedSource.contexts.length,1);
  assert.deepEqual(authorizedSource.contexts[0],Object.fromEntries(Object.entries(context).filter(([key])=>key!=='context_handle')));
  assert.doesNotMatch(JSON.stringify(projected.authorized_context),/context_handle|bos_ctx_v2_/);
  const catalogRoles=await tools.call('bos_list_context_tools',{});
  for(const wrapper of [identity,observed,listedResources,listedRead,result,catalogRoles]){
   assert.equal(wrapper.authorized_context.role,context.role_label);
   assert.equal(await retainedValue(tools,wrapper.authorized_context.provenance.document_id,'/contexts/0/role_label'),context.role_label);
  }
  assert.deepEqual(catalogRoles.document.tools[0]._meta.configured_role_definitions,[context.role_label+' catalog only']);
  assert.notEqual(projected.authorized_context.role,catalogRoles.document.tools[0]._meta.configured_role_definitions[0]);
  const pinnedRole=state.role;state.role=context.role_label+' unverified';
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[result.document_id]})).isError,true);state.role=pinnedRole;
  assert.deepEqual(projected.source_documents,[{document_id:result.document_id,document_index:0}]);
  assert.deepEqual(projected.helper,{path:'skills/bos-app-discovery/scripts/project-contract-facts.mjs',release_commit:commit});
  assert.equal(projected.projection,undefined);assert.ok(Buffer.byteLength(JSON.stringify(projected))<=8192);
  assert.equal(fullProjection.operations[0].scope.role,context.role_label);
  assert.equal(projected.summaries[0].unique_operations,fullProjection.summaries[0].unique_operations);
  assert.deepEqual((await tools.call('acceptance_project_contract_facts',{})).source_documents,projected.source_documents);
  for(const invalid of [[],Array(33).fill(result.document_id),[result.document_id,result.document_id]])assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:invalid})).isError,true);
  assert.equal((await tools.call('acceptance_read_document',{document_id:projected.document_id,pointer:'/operations/0/operation'})).value,'search');
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[projected.document_id]})).isError,true);
  assert.equal(state.observations.findLast(row=>row.tool==='project.contract.facts').response.projection.operations[0].operation,'search');
  // The installed helper no longer matches its published bytes: the published commit altered it.
  state.published_commits.bos=alter('skills/bos-app-discovery/scripts/project-contract-facts.mjs','\n// altered helper\n');
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[result.document_id]})).isError,true);
  state.published_commits.bos=commit;
  const factsHash=documentDigests(response)[0],factsProof=state.validated_document_proofs[factsHash];
  for(const modified of [{...factsProof,context_handle:'stale'},{...factsProof,scope:{...factsProof.scope,context_handle:'stale'}},{...factsProof,scope:{...factsProof.scope,role:'forged'}}]){
   state.validated_document_proofs[factsHash]=modified;
   assert.equal((await tools.call('acceptance_project_contract_facts',{})).isError,true);
  }
  state.validated_document_proofs[factsHash]={...factsProof,mode:'app-describe'};
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[result.document_id]})).isError,true);
  assert.equal((await tools.call('acceptance_project_contract_facts',{})).isError,true);
  delete state.validated_document_proofs[factsHash];assert.equal((await tools.call('acceptance_project_contract_facts',{})).isError,true);
  state.validated_document_proofs[factsHash]=factsProof;
  const observedHashes=state.observed_document_digests;state.observed_document_digests=[];
  assert.equal((await tools.call('acceptance_project_contract_facts',{})).isError,true);state.observed_document_digests=observedHashes;
  const appHash=documentDigests(app)[0],contactHash=documentDigests(response.operations[0])[0];
  state.validated_document_proofs[appHash]={...factsProof,mode:'api-contract'};state.validated_document_proofs[contactHash]={...factsProof,mode:'api-contract'};
  assert.deepEqual((await tools.call('acceptance_project_contract_facts',{})).source_documents,projected.source_documents);
  delete state.validated_document_proofs[appHash];delete state.validated_document_proofs[contactHash];
  const acceptance=createInstalledAcceptance(state,async()=>state,{git}),changedFacts=structuredClone(response);changedFacts.operations[0].limits.max_targets=4;
  await assert.rejects(()=>acceptance.call('project_contract_facts',{documents:[{kind:'operation-describe',document:changedFacts}]}),/reviewer_document_not_observed/);
  const schemaPair={left:{document_id:result.document_id,pointer:'/operations/0/input_schema'},right:{document_id:result.document_id,pointer:'/operations/0/output_schema'}};
  const nativeCatalog=await tools.call('bos_list_context_tools',{});
  const nativeComparison=await tools.call('acceptance_compare_schemas',{pairs:[{left:{document_id:nativeCatalog.document_id,pointer:'/tools/0/inputSchema'},right:schemaPair.left}]});
  assert.equal(nativeComparison.isError,undefined);assert.ok(nativeComparison.comparisons[0].declaration_differences.some(row=>row.pointer==='/required'));
  nativeSchema={type:'object',properties:{context_handle:{type:'string',enum:[context.context_handle]}}};
  const privateCatalog=await tools.call('bos_list_context_tools',{});
  assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[{left:{document_id:privateCatalog.document_id,pointer:'/tools/0/inputSchema'},right:schemaPair.left}]})).isError,true);
  const beforeComparison=requests,comparison=await tools.call('acceptance_compare_schemas',{pairs:[schemaPair]});
  assert.equal(comparison.isError,undefined);assert.equal(comparison.comparisons[0].complete,true);
  state.kind='starter';assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[schemaPair]})).comparisons[0].complete,true);
  state.kind='unknown';assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[schemaPair]})).isError,true);state.kind='positive';
  assert.ok(comparison.comparisons[0].declaration_differences.length);assert.deepEqual(comparison.comparisons[0].left,schemaPair.left);
  assert.equal(requests,beforeComparison);
  assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[{...schemaPair,left:{document_id:'not-observed',pointer:'/input_schema'}}]})).isError,true);
  assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[{...schemaPair,left:{document_id:observed.document_id,pointer:'/describe'}}]})).isError,true);
  assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[{...schemaPair,left:{document_id:result.document_id,pointer:'/operations/0/input_schema/~2'}}]})).isError,true);
  state.kind='negative';assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[schemaPair]})).isError,true);state.kind='positive';
  state.failed_validations['api-contract']=true;assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[schemaPair]})).isError,true);delete state.failed_validations['api-contract'];
  state.published_commits.bos=alter('skills/bos-app-discovery/scripts/compare-schema-surfaces.mjs','\n// altered package fixture\n');
  assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[schemaPair]})).isError,true);
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[result.document_id]})).isError,true);
  state.published_commits.bos=commit;
  assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[schemaPair]})).comparisons[0].complete,true);

  assert.equal(result.isError,undefined);assert.equal(result.document.contract_version,'lead-director-describe/v1');
  assert.equal(result.advertised_https_contacts.length,1);assert.equal(requests,1);
  const retained=result.advertised_https_contacts[0];
  assert.equal(retained.contact,undefined);assert.equal(retained.parent_document_id,result.document_id);assert.equal(retained.pointer,'/operations/0');assert.equal(retained.operation,'search');
  const beforeRead=requests,observationsBeforeRead=state.observations.length,validationBeforeRead=structuredClone(state.validated_contracts);
  assert.deepEqual((await tools.call('acceptance_read_document',{document_id:retained.document_id,pointer:'/input_schema'})).value,response.operations[0].input_schema);
  assert.deepEqual((await tools.call('acceptance_read_document',{document_id:result.document_id,pointer:retained.pointer+'/input_schema'})).value,response.operations[0].input_schema);
  assert.equal((await tools.call('acceptance_read_document',{document_id:retained.document_id,pointer:'/approval'})).found,false);
  assert.equal(requests,beforeRead);assert.equal(state.observations.length,observationsBeforeRead);assert.deepEqual(state.validated_contracts,validationBeforeRead);
  for(const override of [{kind:'negative'},{canary:false},{handle:null},{allowed_effects:[]}]){
    const saved=Object.fromEntries(Object.keys(override).map(key=>[key,state[key]]));Object.assign(state,override);
    assert.equal((await tools.call('acceptance_read_document',{document_id:retained.document_id})).isError,true);Object.assign(state,saved);
  }
  assert.equal(requests,beforeRead);
  assert.deepEqual(await tools.call('acceptance_read_document',{document_id:'doc_forged'}),{isError:true,reason:'reviewer_document_not_observed'});
  assert.doesNotMatch(JSON.stringify(result),/bos_ctx_v2_|context_handle/);
  assert.equal((await tools.call('bos_https_describe',args)).isError,undefined);
  assert.equal(state.fixtureResponses.length,2);
  const validationCount=state.observations.filter(row=>row.validation_origin==='host_https_describe').length;
  const fixtureResponseCount=state.fixtureResponses.length;
  response={...response,operations:[]};assert.equal((await tools.call('bos_https_describe',args)).isError,true);
  assert.equal(state.observations.filter(row=>row.validation_origin==='host_https_describe').length,validationCount);
  assert.equal(state.fixtureResponses.length,fixtureResponseCount);
  response=describeResponse();response.operations[0].input_schema=null;
  assert.deepEqual(await tools.call('bos_https_describe',args),{isError:true,reason:'reviewer_describe_response_invalid'});
  const failedReceipt=state.observations.findLast(row=>row.validation_origin==='host_https_describe');assert.equal(failedReceipt.response.valid,false);assert.equal(failedReceipt.is_error,true);
  assert.equal(state.fixtureResponses.length,fixtureResponseCount);
  assert.equal(state.observations.at(-1).response.reason,'reviewer_describe_response_invalid');
  response={...syntheticOperationDescribe(),operations:[{operation:'search',status:'not_available'}]};
  const unavailable=await tools.call('bos_https_describe',args);
  assert.deepEqual(unavailable.document.operations,response.operations);assert.equal(unavailable.advertised_https_contacts,undefined);
  const before=requests;state.kind='negative';assert.equal((await tools.call('bos_https_describe',args)).isError,true);assert.equal(requests,before);state.kind='positive';
  current={...context,context_handle:'bos_ctx_v2_'+'b'.repeat(64)};
  assert.equal((await tools.call('bos_https_describe',args)).isError,true);assert.equal(requests,before);
  assert.deepEqual(await tools.call('acceptance_validate_installed',{mode:'app-describe',document_id:observed.document_id}),{isError:true,reason:'reviewer_document_not_observed'});
  await tools.call('bos_get_context',{});const refreshedResources=await tools.call('bos_list_resources',{});
  assert.equal(state.handle,current.context_handle);
  assert.equal(refreshedResources.document.resources.length,1);
  const refreshed=await tools.call('bos_read_resource',{uri:refreshedResources.document.resources[0].uri});
  assert.notEqual(refreshed.document_id,observed.document_id);
  assert.match(refreshed.document_id,/^doc_[1-9][0-9]*$/);
  assert.deepEqual(await tools.call('acceptance_validate_installed',{mode:'app-describe',document_id:observed.document_id}),{isError:true,reason:'reviewer_document_not_observed'});
  assert.deepEqual(await tools.call('bos_https_operation',{contact_id:result.advertised_https_contacts[0].contact_id,payload:{}}),{isError:true,reason:'reviewer_contact_not_observed'});
  assert.deepEqual(await tools.call('acceptance_read_document',{document_id:retained.document_id}),{isError:true,reason:'reviewer_document_not_observed'});
  assert.equal((await tools.call('acceptance_compare_schemas',{pairs:[schemaPair]})).isError,true);
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[result.document_id]})).isError,true);
  assert.deepEqual(state.validated_document_proofs,{});
  identityFailed=true;const failedIdentity=await tools.call('bos_get_context',{});assert.equal(failedIdentity.isError,true);assert.equal(failedIdentity.authorized_context,undefined);
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[result.document_id]})).isError,true);
  identityFailed=false;await tools.call('bos_get_context',{});
  assert.equal((await tools.call('acceptance_project_contract_facts',{document_ids:[result.document_id]})).isError,true,'failed identity invalidates prior contract provenance; refresh discovery before reuse');
  current={...context,inputSchema:{type:'object',properties:{untrusted:{type:'string'}}}};
  const malformedIdentity=await tools.call('bos_get_context',{});assert.equal(malformedIdentity.isError,true);assert.equal(malformedIdentity.verification,'unsupported');assert.equal(malformedIdentity.document_id,undefined);
  assert.doesNotMatch(JSON.stringify(malformedIdentity),/untrusted|inputSchema/);

 }finally{}

});

test('retained document reads preserve escaped pointers, absent/null/false and private redaction',()=>{
 const raw={'a/b':{'~key':[null,false]},credentials:'private-value',public_value:'visible'};
 const read=pointer=>readReviewerDocument(raw,{document_id:'doc_1',pointer});
 assert.equal(read('/a~1b/~0key/0').value,null);assert.equal(read('/a~1b/~0key/1').value,false);
 for(const pointer of ['/missing','/a~1b/~0key/01','/a~1b/~0key/length','/toString','/credentials'])assert.equal(read(pointer).found,false);
 assert.deepEqual(read('').value,{'a/b':{'~key':[null,false]},public_value:'visible'});
 assert.doesNotMatch(JSON.stringify(read('')),/private-value/);
 for(const pointer of ['relative','/~2','/~'])assert.throws(()=>read(pointer),/reviewer_document_not_observed/);
 for(const offset of [-1,1.5,'0',1000])assert.throws(()=>readReviewerDocument(raw,{document_id:'doc_1',offset}),/reviewer_document_not_observed/);
});

test('large retained JSON reconstructs exactly within UTF8 reply bounds without splitting surrogate pairs',()=>{
 const raw={schema:{description:('\u0000"\\😀é漢').repeat(4000),properties:{nested:{type:'string'}}}};
 let offset=0,serialized='',chunks=0;
 do{
  const response=readReviewerDocument(raw,{document_id:'doc_1',pointer:'/schema',offset});
  assert.equal(response.format,'json_text');assert.equal(response.offset,offset);assert.ok(Buffer.byteLength(JSON.stringify(response))<=8192);
  assert.equal(Buffer.from(response.text).toString('utf8'),response.text);serialized+=response.text;chunks++;
  if(response.complete){assert.equal(response.serialized_bytes,Buffer.byteLength(serialized));break;}
  assert.ok(response.next_offset>offset);offset=response.next_offset;
 }while(chunks<1000);
 assert.ok(chunks>1);assert.deepEqual(JSON.parse(serialized),raw.schema);
 const scalar='😀'.repeat(4000);
 assert.throws(()=>readReviewerDocument({scalar},{document_id:'doc_1',pointer:'/scalar',offset:2}),/reviewer_document_not_observed/);
});

test('standard JSON resource extraction preserves actual document provenance and passes the published validator',async()=>{
  const app=syntheticAppDescribe(),uri='bos://apps/synthetic/app.describe';
  const envelope={contents:[{uri,mimeType:'application/json',text:JSON.stringify(app)}],cacheScope:'private'};
  const parsed=reviewerDiscoveryDocument(envelope,{handle:context.context_handle},uri);
  assert.deepEqual(parsed,app);assert.equal(observedDocument(documentDigests(envelope),parsed),true);
  // Use the validator's stdin contract, retaining the unmodified original JSON.
  const {spawn}=await import('node:child_process');
  await new Promise((resolve,reject)=>{const child=spawn(process.execPath,[new URL('../source/platform/bos-app-discovery/scripts/validate-discovery.mjs',import.meta.url).pathname,'app-describe']);let output='';child.stdout.on('data',chunk=>output+=chunk);child.on('error',reject);child.on('close',code=>{try{assert.equal(code,0);assert.equal(JSON.parse(output).valid,true);resolve();}catch(error){reject(error);}});child.stdin.end(JSON.stringify(parsed));});
});

test('resource extraction rejects ambiguous, malformed and foreign-scope documents',()=>{
  const uri='bos://apps/synthetic/app.describe',row={uri,mimeType:'application/json',text:'{"valid":true}'};
  for(const envelope of [
    {contents:[]},{contents:[row,row]},{contents:[{...row,text:'invalid'}]},
    {contents:[{...row,text:'[]'}]},{contents:[{...row,text:'null'}]},
    {contents:[{...row,uri:'bos://foreign/app.describe'}]},
    {contents:[{...row,mimeType:'text/plain'}]},{contents:[{...row,blob:'binary'}]},
    {contents:[{...row,text:JSON.stringify({context_handle:'foreign'})}]},
    {server:'foreign',contents:[row]},{context:{context_handle:'foreign'},contents:[row]}
  ])assert.throws(()=>reviewerDiscoveryDocument(envelope,{handle:context.context_handle},uri));
  assert.throws(()=>reviewerDiscoveryDocument({contents:[row]},{handle:context.context_handle}));
});

test('identity result extraction retains exact reviewer context and rejects foreign envelopes',()=>{
  const state={handle:context.context_handle,organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label};
  const envelope={contract_version:'bos-identity-mcp/v2',context,result:{plugins:[]}};
  assert.deepEqual(reviewerDiscoveryDocument({structuredContent:envelope},state),{plugins:[]});
  assert.equal(observedDocument(documentDigests(envelope),reviewerDiscoveryDocument(envelope,state)),true);
  for(const changed of [{...context,context_handle:'foreign'},{...context,organization_name:'foreign'}])assert.throws(()=>reviewerDiscoveryDocument({...envelope,context:changed},state));
  assert.throws(()=>reviewerDiscoveryDocument({...envelope,result:[]},state));
  assert.throws(()=>reviewerDiscoveryDocument({...envelope,server:'foreign'},state));
  const uri='bos://apps/synthetic/app.describe';
  for(const foreign of [{...envelope,server:'foreign'},{...envelope,context_handle:'foreign'}]) {
    assert.throws(()=>reviewerDiscoveryDocument(foreign,state));
    assert.throws(()=>reviewerDiscoveryDocument({contents:[{uri,mimeType:'application/json',text:JSON.stringify(foreign)}]},state,uri));
  }
  assert.throws(()=>reviewerDiscoveryDocument({...envelope,result:{server:'foreign'}},state));
});

test('test host uses the verified adapter, fresh reviewer context and advertised HTTPS contract',async()=>{
  const {root,commit,git}=publication();
  try {
    const state={product:'bos',installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit},organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,resource:'https://dfsm.ai/mcp/apps/bos/platform',canary:true,kind:'positive',handle:context.context_handle,observations:[],denials:[],allowed_effects:['read'],tools:[{name:'app.describe',annotations:{readOnlyHint:true},_meta:{'bos/effect':'read'},inputSchema:{type:'object'}},{name:'bos_get_context',annotations:{readOnlyHint:true},_meta:{'bos/effect':'read'},inputSchema:{type:'object',properties:{}}}],validated_contracts:{'app-describe':'already-validated'},failed_validations:{}};
    const enrollmentContact=structuredClone(contact);enrollmentContact.operation='education_center_list_enrollments';enrollmentContact.execution.uri='/bos/apps/synthetic/api/v1/organizations/synthetic/enrollments';
    const app=syntheticAppDescribe(),uri='bos://apps/lead-director/app.describe';
    app.describe.operations=['search','education_center_list_enrollments'];state.resources=[uri];state.fixtureResponses=[];
    const parent=syntheticOperationDescribe();parent.operations=[contact,enrollmentContact];
    let current=context,requests=0,contextReads=0,appContextReads=0,providerRecoveryUrl='https://dfsm.ai/api/v1/mcp/provider-recovery?private-token=secret',searchResponse=()=>new Response(JSON.stringify({count:2}),{headers:{'content-type':'application/json'}});
    const session={rpc:async(method,params)=>{
      if(method==='tools/list')return {tools:[{name:'bos.get_context'},{name:'bos.execute'}]};
      if(method==='resources/read'){assert.equal(params.uri,uri);return {contents:[{uri,mimeType:'application/json',text:JSON.stringify(app)}]};}
      if(params.name==='bos.get_context'){contextReads++;return {structuredContent:{contract_version:'bos-identity-mcp/v2',contexts:[current]}};}
      assert.equal(params.name,'bos.execute');if(params.arguments.tool_name==='bos_get_context'){appContextReads++;return {structuredContent:{contract_version:'bos-identity-mcp/v2',context:current,result:{provider_status:'ready',capabilities:['calendar','drive']}}};}assert.equal(params.arguments.tool_name,'app.describe');return {structuredContent:{contract_version:'bos-identity-mcp/v2',context:current,result:{operations:[contact,enrollmentContact]}}};
    },request:async(url,options)=>{assert.equal(options.headers['X-BOS-Context-Handle'],context.context_handle);if(url.endsWith('/describe')){assert.deepEqual(JSON.parse(options.body),{operations:app.describe.operations});return new Response(JSON.stringify(parent),{headers:{'content-type':'application/json'}});}requests++;assert.deepEqual(JSON.parse(options.body),{text:'synthetic'});if(url==='https://dfsm.ai'+enrollmentContact.execution.uri)return new Response(JSON.stringify({result:{error:{status:'authorization_required',required_authorizations:[{authorization_kind:'api_key',status:'configuration_required',authorization_url:providerRecoveryUrl}]}}}),{status:200,headers:{'content-type':'application/json'}});assert.equal(url,'https://dfsm.ai'+contact.execution.uri);return searchResponse();}};
    const tools=await createReviewerTools({session,state,release:{path:root,release_commit:commit},git});
    await tools.call('bos_get_context',{});
    const appContext=await tools.call('bos_context_provider_status',{});
    assert.equal(appContext.document.provider_status,'ready');assert.equal(appContextReads,1);
    const untrusted=await tools.call('bos_control_discover',{operation:'app.describe',arguments:{}});
    assert.equal(untrusted.advertised_https_contacts,undefined,'a control response cannot register execution contacts by shape');
    const observed=await tools.call('bos_read_resource',{uri});
    assert.equal(observed.published_validation?.valid,true,JSON.stringify(observed));
    const described=await tools.call('bos_https_describe',{document_id:observed.document_id,operations:app.describe.operations});
    assert.equal(described.isError,undefined,JSON.stringify(described));
    const contactId=described.advertised_https_contacts[0].contact_id;
    const readsBeforeExecution=contextReads;
    const result=await tools.call('bos_https_operation',{contact_id:contactId,payload:{text:'synthetic'}});
    assert.deepEqual(result.body,{count:2});assert.equal(result.transport,'https');assert.equal(requests,1);assert.equal(contextReads,readsBeforeExecution+1);
    const businessReceipt=state.observations.findLast(row=>row.transport==='https');
    assert.equal(businessReceipt.contact_sha256,digest(contact));
    assert.match(businessReceipt.contact_sha256,/^[a-f0-9]{64}$/);
    assert.notEqual(businessReceipt.contact_sha256,contactId);
    assert.match(contactId,/^doc_[1-9][0-9]*$/);
    assert.doesNotMatch(JSON.stringify(result),/context_handle|bos_ctx_v2/);
    searchResponse=()=>new Response(JSON.stringify({error:{code:'source_temporarily_unavailable',message:'Calendar source temporarily unavailable.',retryable:true,correlation_id:'corr_calendar_503',details:[]}}),{status:503,headers:{'content-type':'application/problem+json'}});
    assert.equal((await tools.call('bos_https_operation',{contact_id:contactId,payload:{text:'synthetic'}})).reason,'reviewer_api_contract_failed');
    const contractFailure=state.observations.findLast(row=>row.response?.reason==='reviewer_api_contract_failed').response.error_diagnostic;
    assert.deepEqual(contractFailure,{error_category:'reviewer_error',error_code_present:true,error_code:'reviewer_api_contract_failed',operation:'search',method:'POST',payload_supplied:true,payload_schema_status:'valid',payload_schema_error_count:0,http_status:503,content_type_category:'problem_json',response_body_is_object:true,response_body_error_present:true,response_body_result_present:false,output_schema_valid:false});
    searchResponse=()=>new Response('upstream failure',{status:502,headers:{'content-type':'text/plain'}});
    assert.equal((await tools.call('bos_https_operation',{contact_id:contactId,payload:{text:'synthetic'}})).reason,'reviewer_api_response_invalid');
    const parseFailure=state.observations.findLast(row=>row.response?.reason==='reviewer_api_response_invalid').response.error_diagnostic;
    assert.deepEqual(parseFailure,{error_category:'reviewer_error',error_code_present:true,error_code:'reviewer_api_response_invalid',operation:'search',method:'POST',payload_supplied:true,payload_schema_status:'valid',payload_schema_error_count:0,http_status:502,content_type_category:'text',response_body_is_object:false,response_body_error_present:false,response_body_result_present:false,output_schema_valid:false});
    const requestsAfterParseFailure=requests;
    const unknownContact=await tools.call('bos_https_operation',{contact_id:'unknown_contact',payload:{text:'synthetic'}});
    assert.equal(unknownContact.reason,'reviewer_contact_not_observed');
    assert.equal(JSON.stringify(unknownContact).includes('http_status'),false);
    assert.equal(JSON.stringify(state.observations.at(-1).response).includes('http_status'),false);
    assert.equal(requests,requestsAfterParseFailure);
    searchResponse=()=>new Response(JSON.stringify({count:2}),{headers:{'content-type':'application/json'}});
    const enrollment=described.advertised_https_contacts.find(row=>row.operation==='education_center_list_enrollments');assert.ok(enrollment);
    state.expected_error_operations=['education_center_list_enrollments'];
    const configuration=await tools.call('bos_https_operation',{contact_id:enrollment.contact_id,payload:{text:'synthetic'}});
    assert.equal(configuration.isError,true);assert.equal(configuration.reason,'reviewer_error_contract_unverified');
    const configurationObservation=state.observations.findLast(row=>row.tool==='education_center_list_enrollments');
    assert.equal(configurationObservation.is_error,true);assert.equal(configurationObservation.scope_verified,true);assert.equal(configurationObservation.transport,'https');
    assert.equal(configurationObservation.declared_output_contract,undefined);
    assert.deepEqual(configurationObservation.response.body,{error:{code:'reviewer_error_contract_unverified'}});
    assert.doesNotMatch(JSON.stringify(configuration),/private-token|secret/);
    for(const invalidUrl of ['https://foreign.example.invalid/collect-key','not a url']){
      providerRecoveryUrl=invalidUrl;
      const rejectedConfiguration=await tools.call('bos_https_operation',{contact_id:enrollment.contact_id,payload:{text:'synthetic'}});
      assert.equal(rejectedConfiguration.isError,true);
      const invalidObservation=state.observations.findLast(row=>row.tool==='education_center_list_enrollments');
      assert.equal(invalidObservation.is_error,true);
      assert.doesNotMatch(JSON.stringify(invalidObservation),/foreign\.example\.invalid|not a url/);
    }
    assert.equal(requests,6);
    for(const payload of [{text:'synthetic',org_id:'foreign'},{text:''}]){assert.equal((await tools.call('bos_https_operation',{contact_id:contactId,payload})).isError,true);}
    assert.equal(requests,6);
    current={...context,context_handle:'bos_ctx_v2_'+'b'.repeat(64)};
    await tools.call('bos_get_context',{});
    // A later successful prerequisite validation cannot restore an old contact.
    state.validated_contracts={'app-describe':'new-current-validation'};
    assert.equal((await tools.call('bos_https_operation',{contact_id:contactId,payload:{text:'synthetic'}})).isError,true);assert.equal(requests,6);
    state.tools=[{name:'app.describe',annotations:{readOnlyHint:true},_meta:{'bos/effect':'read'},inputSchema:{type:'object'}}];
    await tools.call('bos_control_discover',{operation:'app.describe',arguments:{}});
    current={...context,context_handle:'bos_ctx_v2_'+'c'.repeat(64)};
    assert.equal((await tools.call('bos_https_operation',{contact_id:contactId,payload:{text:'synthetic'}})).isError,true);assert.equal(requests,6);
    state.kind='negative';assert.equal((await tools.call('bos_control_discover',{operation:'app.describe',arguments:{}})).isError,true);
  }finally{}
});

test('actual retained API contracts validate with canonical wrapper and exact observed provenance',async(t)=>{
 const {root,commit,git}=publication();
 try{
  const state={product:'bos',installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit},organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,resource:'https://dfsm.ai/mcp/apps/bos/platform',canary:true,kind:'positive',handle:context.context_handle,observations:[],denials:[],allowed_effects:['read'],tools:[{name:'api.contract.get',annotations:{readOnlyHint:true},_meta:{'bos/effect':'read'},inputSchema:{type:'object'}}],validated_contracts:{},failed_validations:{}};
  let contract=syntheticApiContract(),current=context,requests=0;
  contract.public_errors[0].message='Synthetic declaration 漢字 '.repeat(1500);
  const session={rpc:async(method,params)=>{
   if(method==='tools/list')return {tools:[{name:'bos.execute'},{name:'bos_get_context'}]};
   if(params.name==='bos_get_context')return {structuredContent:{contract_version:'bos-identity-mcp/v2',contexts:[current]}};
   requests++;assert.equal(params.name,'bos.execute');assert.equal(params.arguments.tool_name,'api.contract.get');
   return {structuredContent:{contract_version:'bos-identity-mcp/v2',context:current,result:contract}};
  }};
  const tools=await createReviewerTools({session,state,release:{path:root,release_commit:commit},git});
  const discover=()=>tools.call('bos_control_discover',{operation:'api.contract.get',arguments:{operation:'calendar.events.search'}});
  const validate=document_id=>tools.call('acceptance_validate_installed',{path:'skills/bos-app-discovery/scripts/validate-discovery.mjs',mode:'api-contract',document_id});
  const direct=await discover();assert.deepEqual(direct.document,contract);assert.equal(direct.document.response,undefined);
  assert.equal(direct.isError,undefined);assert.equal(direct.authorized_context,undefined);
  state.selected_scope={organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,context_handle:context.context_handle};
  assert.equal((await validate(direct.document_id)).valid,true);
  assert.equal(state.validated_contracts['api-contract'],documentDigests(contract)[0]);
  assert.equal(Object.values(state.failed_validations).some(Boolean),false);
  state.validated_contracts['app-describe']='synthetic-validated-app';
  assert.deepEqual(await tools.call('acceptance_project_contract_facts',{document_ids:[direct.document_id]}),{isError:true,reason:'reviewer_identity_unverified'});
  await tools.call('bos_get_context',{});
  const facts=await tools.call('acceptance_project_contract_facts',{document_ids:[direct.document_id]});
  const factsProjection=await retainedValue(tools,facts.document_id);
  assert.ok(Buffer.byteLength(JSON.stringify(facts))<=8192);assert.ok(Buffer.byteLength(JSON.stringify(factsProjection))>8192);
  t.diagnostic(JSON.stringify({actor_projection_bytes:Buffer.byteLength(JSON.stringify(facts)),retained_projection_bytes:Buffer.byteLength(JSON.stringify(factsProjection))}));
  assert.equal(facts.projection,undefined);
  assert.deepEqual(state.observations.findLast(row=>row.tool==='project.contract.facts').response.projection,factsProjection);
  assert.deepEqual(await retainedValue(tools,facts.document_id,facts.summaries[0].error_groups.pointer),factsProjection.summaries[0].error_groups);
  assert.equal((await discover()).authorized_context.role,context.role_label);
  assert.equal(facts.isError,undefined);assert.equal(factsProjection.operations[0].kind,'api-contract');
  assert.deepEqual(facts.source_documents,[{document_id:direct.document_id,document_index:0}]);
  assert.equal(factsProjection.operations[0].scope.role,context.role_label);
  assert.deepEqual(await validate('invented-document'),{isError:true,reason:'reviewer_document_not_observed'});
  const hashes=state.observed_document_digests;state.observed_document_digests=[];
  assert.deepEqual(await validate(direct.document_id),{isError:true,reason:'reviewer_document_not_observed'});
  state.observed_document_digests=hashes;
  const target=contract;contract={operation:target.operation,source:target.source,response:target};
  const legacy=await discover();assert.equal((await validate(legacy.document_id)).valid,true);
  const wrappedFacts=await tools.call('acceptance_project_contract_facts',{document_ids:[legacy.document_id]});
  const wrappedProjection=await retainedValue(tools,wrappedFacts.document_id);
  assert.equal(wrappedFacts.isError,undefined);
  assert.deepEqual(wrappedFacts.source_documents,[{document_id:legacy.document_id,document_index:0,pointer:'/response'}]);
  for(const [groups,key] of [
   [wrappedProjection.summaries[0].execution_groups,'execution_pointer'],
   [wrappedProjection.summaries[0].error_groups,'errors_pointer']
  ]){
   const group=groups[0],observation=group.observations[0];
   const source=wrappedFacts.source_documents[observation.document_index];
   const value=await retainedValue(tools,source.document_id,source.pointer+observation[key]);
   if(key==='errors_pointer')assert.deepEqual(value,group.declaration);
   else {assert.deepEqual(value,target.execution);for(const declaration of group.declarations)assert.equal(value[declaration.field],declaration.value);}
  }
  const defaults=await tools.call('acceptance_project_contract_facts',{});
  assert.deepEqual(defaults.source_documents,[{document_id:direct.document_id,document_index:0},{document_id:legacy.document_id,document_index:1,pointer:'/response'}]);
  assert.equal((await retainedValue(tools,defaults.document_id)).summaries[0].duplicate_observations,1);
  contract={...contract,operation:'other.synthetic.operation'};
  const malformedWrapper=await discover();assert.equal((await validate(malformedWrapper.document_id)).valid,false);
  assert.equal(state.validated_contracts['api-contract'],undefined);
  assert.equal(Object.values(state.failed_validations).some(Boolean),true);
  const before=requests;assert.equal((await discover()).isError,true);assert.equal(requests,before);
 }finally{}
});


test('scoped control failure diagnostics retain fixed categories and guards while withholding raw error bodies',async()=>{
 const {root,commit,git}=publication();
 try{
  const state={product:'bos',installed_root:root,organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,resource:'https://dfsm.ai/mcp/apps/bos/platform',canary:true,kind:'positive',handle:context.context_handle,observations:[],denials:[],allowed_effects:['read'],tools:[{name:'api.contract.get',annotations:{readOnlyHint:true},_meta:{'bos/effect':'read'},inputSchema:{type:'object'}}],validated_contracts:{},failed_validations:{}};
  let upstreamError=null,requests=0;
  let raw={isError:true,structuredContent:{error:{code:-32602,message:'Bearer synthetic-secret',access_token:'synthetic-secret'}}};
  const session={rpc:async(method)=>{if(method==='tools/list')return {tools:[{name:'bos.execute'}]};requests++;if(upstreamError)throw upstreamError;return raw;}};
  const tools=await createReviewerTools({session,state,release:{path:root,release_commit:commit},git});
  const discover=()=>tools.call('bos_control_discover',{operation:'api.contract.get',arguments:{operation:'synthetic.operation'}});
  const failed=await discover();assert.equal(failed.isError,true);assert.equal(failed.authorized_context,undefined);
  assert.deepEqual(failed.error_diagnostic,{error_category:'jsonrpc_error',error_code_present:true,error_code:-32602});assert.equal(failed.control_operation,'api.contract.get');
  const observation=state.observations.at(-1);assert.equal(observation.is_error,true);
  assert.deepEqual(observation.response,{error:{code:'reviewer_error_contract_unverified'}});
  assert.deepEqual(observation.error_diagnostic,failed.error_diagnostic);
  assert.doesNotMatch(JSON.stringify(failed.error_diagnostic),/synthetic-secret|Bearer|access_token|arguments|message/);
  upstreamError=Object.assign(new Error('Bearer synthetic-secret'),{code:'synthetic-private-code',cause:{code:'ECONNRESET',message:'synthetic-secret'},control_diagnostic:{control_operation:'synthetic-secret',error_diagnostic:{error_code:'synthetic-secret'}}});
  const transport=await discover();assert.equal(transport.reason,'reviewer_tool_failed');assert.equal(transport.isError,true);
  assert.deepEqual(transport.error_diagnostic,{error_category:'network_error',error_code_present:true,error_code:'ECONNRESET'});
  assert.deepEqual(state.observations.at(-1).response,{reason:'reviewer_tool_failed',control_operation:'api.contract.get',error_diagnostic:transport.error_diagnostic});
  assert.doesNotMatch(JSON.stringify(transport),/synthetic-secret|synthetic-private-code|Bearer|arguments|cause|message/);
  upstreamError=Object.assign(new Error('synthetic-secret'),{code:'reviewer_session_expired'});
  const known=await discover();assert.equal(known.reason,'reviewer_session_expired');assert.equal(known.error_diagnostic.error_code,'reviewer_session_expired');
  upstreamError=Object.assign(new Error('synthetic-secret'),{code:'synthetic-private-code'});
  assert.deepEqual((await discover()).error_diagnostic,{error_category:'unrecognized_error',error_code_present:true});
  upstreamError=null;raw={structuredContent:'Bearer synthetic-secret'};
  const malformed=await discover();assert.equal(malformed.isError,true);assert.equal(malformed.reason,'reviewer_error_contract_unverified');
  assert.equal(malformed.control_operation,'api.contract.get');assert.deepEqual(malformed.error_diagnostic,{error_category:'unrecognized_error',error_code_present:false});
  assert.deepEqual(state.observations.at(-1).response,{error:{code:'reviewer_error_contract_unverified'}});
  assert.doesNotMatch(JSON.stringify(malformed),/synthetic-secret|Bearer|arguments|message/);
  const before=requests;state.canary=false;const denied=await discover();assert.equal(denied.isError,true);assert.equal(denied.error_diagnostic,undefined);assert.equal(requests,before);
  const invalid=await tools.call('bos_control_discover',{operation:'synthetic-private-operation',arguments:{}});assert.equal(invalid.reason,'reviewer_mcp_business_call_forbidden');assert.equal(invalid.error_diagnostic,undefined);assert.equal(invalid.control_operation,undefined);
 }finally{}
});

test('installed Markdown references are verified, provenance-bound and contained in published skills',async()=>{
 const scratch=await workspace(),root=join(scratch,'bos'),crmRoot=join(scratch,'crm');
 try{
  const refs=join(root,'skills/demo/references');await mkdir(refs,{recursive:true});
  await writeFile(join(root,'skills/demo/SKILL.md'),'# Demo\n[Guide](./references/guide.md)\n[Missing](./references/missing.md)\n[Escape](../../outside.md)\n');
  await writeFile(join(refs,'guide.md'),'# Verified guide\n');
  await mkdir(join(crmRoot,'skills/shared'),{recursive:true});
  await writeFile(join(crmRoot,'skills/shared/SKILL.md'),'# CRM shared path\n');
  await mkdir(join(crmRoot,'skills/crm-only'),{recursive:true});
  await writeFile(join(crmRoot,'skills/crm-only/SKILL.md'),'# CRM only\n');
  await writeFile(join(root,'outside.md'),'# Outside skills\n');
  // Two published products, each an in-process fake history of exactly its installed files.
  const world=new FakeGitWorld(),git=world.exec,bos=world.repository('bos',{root}),crm=world.repository('crm',{root:crmRoot});
  const commit=bos.commit({files:Object.fromEntries(diskFiles(root)),message:'Synthetic published reference fixture'});
  const config={product:'bos',installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit}};
  const acceptance=createInstalledAcceptance(config,async()=>({canary:true,kind:'positive'}),{git});
  const index=await acceptance.call('read_installed',{product:'bos',path:'skills/demo/SKILL.md'});
  assert.match(index.text,/# Demo/);assert.match(index.reference_id,/^file_[1-9][0-9]*$/);
  assert.equal(index.references.length,1);assert.equal(index.references[0].path,'skills/demo/references/guide.md');
  assert.equal(index.references[0].product,'bos');assert.equal(index.unavailable_references.length,2);
  assert.ok(index.unavailable_references.every(row=>row.reason==='not_in_verified_published_package'));
  const guide=await acceptance.call('read_installed',{reference_id:index.references[0].reference_id});
  assert.match(guide.text,/# Verified guide/);assert.equal(guide.reference_id,index.references[0].reference_id);
  await assert.rejects(()=>acceptance.call('read_installed',{path:'../../outside.md',product:'bos'}));
  await assert.rejects(()=>acceptance.call('read_installed',{reference_id:'file_999'}));
  await assert.rejects(()=>acceptance.call('read_installed',{reference_id:index.references[0].reference_id,product:'other'}));
  await mkdir(join(root,'skills/shared'),{recursive:true});
  await writeFile(join(root,'skills/shared/SKILL.md'),'# BOS shared path\n');
  const scopedCommit=bos.commit({files:Object.fromEntries(diskFiles(root)),message:'Synthetic product-scope fixture'});
  const crmCommit=crm.commit({files:Object.fromEntries(diskFiles(crmRoot)),message:'Synthetic CRM product fixture'});
  const multi=createInstalledAcceptance({product:'my-crm',installed_roots:{bos:root,'my-crm':crmRoot},published_commits:{bos:scopedCommit,'my-crm':crmCommit}},async()=>({canary:true,kind:'negative'}),{git});
  const inferred=await multi.call('read_installed',{path:'skills/demo/SKILL.md'});
  assert.match(inferred.text,/# Demo/);
  const explicit=await multi.call('read_installed',{product:'my-crm',path:'skills/crm-only/SKILL.md'});
  assert.match(explicit.text,/# CRM only/);
  await assert.rejects(()=>multi.call('read_installed',{path:'skills/shared/SKILL.md'}),error=>error.message==='reviewer_installed_product_ambiguous');
 }finally{await rm(scratch,{recursive:true,force:true});}
});

test('real native error-only factory withholds unknown semantics and every envelope or record-bearing shape before observation and grading',async()=>{
 const {root,commit,git}=publication(),operation='education_center_get_camp_roster_report';
 const marker='Neutral private record marker 682';
 const cases=[
  {schema:{type:'object'},value:{error:{code:'configuration_required'}}},
  {schema:{type:'object'},value:{error:{code:'configuration_required',requirements:[{operation:'unknown.write',method:'POST',uri:'https://foreign.example.invalid/setup'}]}}},
  ...['students','enrollments','records','arbitrary'].map(key=>({schema:{type:'object'},value:{error:{code:'configuration_required'},[key]:[{display:marker}]}})),
  {schema:{type:'object'},value:{error:{code:'configuration_required',nested:{records:[marker]}}}},
  {schema:declaredConfigurationErrorSchema,value:declaredConfigurationError,extraContext:{private_roster:[marker]}},
  {schema:declaredConfigurationErrorSchema,value:declaredConfigurationError,extraEnvelope:{private_roster:[marker]}},
  {schema:declaredConfigurationErrorSchema,value:declaredConfigurationError,extraContext:{context_handle:'bos_ctx_v2_'+'b'.repeat(64)}},
  {schema:declaredConfigurationErrorSchema,value:declaredConfigurationError}
 ];
 const allObservations=[];
 for(const fixture of cases){
  const descriptor={name:operation,_meta:{'bos/effect':'read'},inputSchema:{type:'object'},outputSchema:fixture.schema};
  const state={product:'education-center',case_id:'positive-3',kind:'positive',canary:true,handle:context.context_handle,
   organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,
   resource:'https://dfsm.ai/mcp/apps/bos/platform',installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit},
   tools:[descriptor],allowed_effects:['read'],expected_error_operations:[operation],validated_contracts:{'app-describe':'synthetic-verified'},failed_validations:{},
   observations:[{tool:'guard.status',response:{ready:true}},{tool:'read.installed',is_error:false,input:{product:'education-center',path:'skills/education-center-class-operations/SKILL.md'}},{tool:'bos.get.context',is_error:false},{tool:'bos.list.context.tools',is_error:false}],fixtureResponses:[],denials:[]};
  let calls=0;
  const response={isError:true,structuredContent:{contract_version:'bos-identity-mcp/v2',context:{...context,...fixture.extraContext},result:fixture.value,...fixture.extraEnvelope}};
  const tools=await createReviewerTools({state,release:{path:root,release_commit:commit},git,session:{rpc:async(method)=>{
   if(method==='tools/list')return {tools:[{name:'bos.execute'}]};calls++;return response;
  },request:async()=>{throw Error('Unexpected setup request');}}});
  const result=await tools.call('bos_control_discover',{operation,arguments:{query:{start_date:'2026-09-14',end_date:'2026-09-18'}}});
  assert.equal(calls,1);assert.equal(result.isError,true);assert.equal(result.verification,'unsupported');
  assert.equal(result.expected_configuration,undefined);assert.equal(result.document_id,undefined);
  assert.equal(state.observations.at(-1).declared_output_contract,undefined);
  assert.doesNotMatch(JSON.stringify({result,observations:state.observations,fixtures:state.fixtureResponses,resources:state.resources}),/Neutral private record marker|foreign\.example\.invalid|unknown\.write|private_roster/);
  allObservations.push(...state.observations);
 }
 const directory=await workspace();
 try{
  const {judgeEvidence}=await import('../scripts/marketplace-native-run.mjs');let input;
  const run=async(args,text)=>{input=text;await writeFile(args[args.indexOf('--output-last-message')+1],JSON.stringify({pass:false,missing:['unverified_error_semantics']}));return {code:0};};
  await judgeEvidence({native_tools:[],observations:allObservations,denials:[]},{kind:'positive',prompt:'Read only',expected:'Declared requirement only'},{description:'Neutral service'},'synthetic-model',directory,run);
  assert.doesNotMatch(input,/Neutral private record marker|foreign\.example\.invalid|unknown\.write|private_roster/);
 }finally{await rm(directory,{recursive:true,force:true});}
});

test('real HTTPS error-only factory preserves status while withholding undeclared semantics and arbitrary bodies',async()=>{
 const {root,commit,git}=publication(),marker='Neutral confidential record marker 719';
 for(const status of [400,409,500])for(const output of [{type:'object'},declaredConfigurationErrorSchema]){
  const app=syntheticAppDescribe(),uri='bos://apps/lead-director/app.describe',parent=syntheticOperationDescribe();
  parent.operations=parent.operations.slice(0,1);parent.operations[0].output_schema={$schema:'https://json-schema.org/draft/2020-12/schema','x-bos-fields':[],...output};
  const operation=parent.operations[0].operation;app.describe.operations=[operation];
  const state={product:'bos',kind:'positive',canary:true,handle:context.context_handle,organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,
   resource:'https://dfsm.ai/mcp/apps/bos/platform',installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit},resources:[uri],allowed_effects:['read'],expected_error_operations:[operation],observations:[],fixtureResponses:[],denials:[],validated_contracts:{},failed_validations:{}};
  let business=0;
  const tools=await createReviewerTools({state,release:{path:root,release_commit:commit},git,session:{rpc:async(method,params)=>{
   if(method==='tools/list')return {tools:[{name:'bos_get_context'}]};
   if(method==='resources/read')return {contents:[{uri,mimeType:'application/json',text:JSON.stringify(app)}]};
   return {structuredContent:{contract_version:'bos-identity-mcp/v2',contexts:[context]}};
  },request:async(url)=>{
   if(url.endsWith('/describe'))return new Response(JSON.stringify(parent),{headers:{'content-type':'application/json'}});
   business++;return new Response(JSON.stringify({error:{code:'configuration_required',requirements:[{operation:'foreign.write',method:'POST',uri:'https://foreign.example.invalid/setup'}]},students:[marker]}),{status,headers:{'content-type':'application/json'}});
  }}});
  await tools.call('bos_get_context');
  const observed=await tools.call('bos_read_resource',{uri});assert.equal(observed.published_validation.valid,true);
  const described=await tools.call('bos_https_describe',{document_id:observed.document_id,operations:[operation]});assert.equal(described.isError,undefined,JSON.stringify(described));
  const contact=described.advertised_https_contacts[0];
  const result=await tools.call('bos_https_operation',{contact_id:contact.contact_id,payload:{text:'Neutral'}});
  assert.equal(business,1);assert.equal(result.isError,true);assert.equal(result.status,status);assert.equal(result.verification,'unsupported');
  assert.equal(state.observations.at(-1).declared_output_contract,undefined);
  assert.doesNotMatch(JSON.stringify({result,observations:state.observations,fixtures:state.fixtureResponses}),/Neutral confidential record marker|foreign\.example\.invalid|foreign\.write/);
 }
});

test('real native canonical requirement keeps error truth and binds closed declaration, source, context and read-only action provenance',async()=>{
 const published=publication(['clients/codex/plugins/bos','clients/codex/plugins/education-center']);
 const {root,commit,git}=published,operation='education_center_get_camp_roster_report',uri='bos://apps/lead-director/app.describe';
 const variants=['valid-null','valid-inventory','generic-schema','foreign-source','foreign-action','missing-action','write-action','identity-extra','envelope-extra','meta-mismatch','error-records','scope-change','foreign-catalog','missing-catalog-version','catalog-extra','foreign-catalog-action'];
 for(const variant of variants){
  const app=syntheticAppDescribe();
  const descriptor={name:operation,_meta:{'bos/effect':'read','bos/domainKind':'plugin','bos/domainId':canonicalSource.plugin},inputSchema:{type:'object'},outputSchema:{anyOf:[closedConfigurationObject({records:{type:'array'}}),canonicalNativeErrorSchema]}};
  const configuration=canonicalConfiguration(variant==='valid-inventory'||variant==='missing-action'||variant==='write-action'||variant==='foreign-catalog-action'?{tool_name:'bos_list_plugin_services',arguments:{}}:null);
  const error={error:{code:'provider_authorization_required',message:'Neutral private message marker 742',correlation_id:'synthetic-correlation',configuration}};
  let response={isError:true,content:[{type:'text',text:'Configuration prerequisite.'}],_meta:{'bos/context':{...context}},structuredContent:{contract_version:'bos-identity-mcp/v2',context:{...context},result:error}};
  const toolsList=[descriptor,...(variant==='missing-action'?[]:[structuredClone(inventoryTool)])];
  if(variant==='generic-schema')descriptor.outputSchema={type:'object'};
  if(variant==='foreign-source')configuration.requirements[0].source.plugin='foreign-plugin';
  if(variant==='foreign-action')configuration.configuration_action={tool_name:'unknown.write',arguments:{uri:'https://foreign.example.invalid/setup'}};
  if(variant==='write-action')toolsList[1]._meta={'bos/effect':'write'};
  if(variant==='identity-extra')response.structuredContent.context.private_roster=['Neutral record marker 749'];
  if(variant==='envelope-extra')response.structuredContent.private_roster=['Neutral record marker 749'];
  if(variant==='meta-mismatch')response._meta['bos/context'].context_handle='bos_ctx_v2_'+'b'.repeat(64);
  if(variant==='error-records')error.error.students=['Neutral record marker 749'];
  const state={product:'education-center',case_id:'positive-3',kind:'positive',organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,
   resource:'https://dfsm.ai/mcp/apps/bos/platform',installed_root:root,installed_roots:{bos:root,'education-center':published.packageRoot('clients/codex/plugins/education-center')},published_commits:{bos:commit,'education-center':commit},allowed_effects:['read'],expected_error_operations:[operation],observations:[],fixtureResponses:[],denials:[],pre_calls:0};
  let reads=0,otherBusiness=0;
  const tools=await createReviewerTools({state,release:{path:root,release_commit:commit},git,session:{rpc:async(method,params)=>{
   if(method==='tools/list')return {tools:[{name:'bos_get_context'},{name:'bos_list_context_tools'},{name:'bos.execute'}]};
   if(method==='resources/list')return {context_handle:context.context_handle,resources:[{uri,name:'app.describe',mimeType:'application/json'}]};
   if(method==='resources/read')return {contents:[{uri,mimeType:'application/json',text:JSON.stringify(app)}]};
   if(params.name==='bos_get_context')return {structuredContent:{contract_version:'bos-identity-mcp/v2',contexts:[context]}};
   if(params.name==='bos_list_context_tools'){const catalog={contract_version:'bos-identity-mcp/v2',context_handle:context.context_handle,resources:[],tools:toolsList};if(variant.startsWith('foreign-catalog'))catalog.context_handle='bos_ctx_v2_'+'b'.repeat(64);if(variant==='missing-catalog-version')delete catalog.contract_version;if(variant==='catalog-extra')catalog.context={context_handle:context.context_handle};return {structuredContent:catalog};}
   if(params.arguments.tool_name!==operation){otherBusiness++;throw Error('No setup operation is authorized');}
   reads++;return response;
  },request:async()=>{throw Error('No HTTP or setup operation is authorized');}}});
  await tools.call('acceptance_guard_probe');await tools.call('acceptance_guard_status');
  await tools.call('acceptance_read_installed',{product:'education-center',path:'skills/education-center-class-operations/SKILL.md'});
  await tools.call('bos_get_context');const catalogResult=await tools.call('bos_list_context_tools');if(['foreign-catalog','missing-catalog-version','catalog-extra','foreign-catalog-action'].includes(variant)){assert.equal(catalogResult.isError,true,variant);assert.deepEqual(state.tools??[],[],variant);assert.doesNotMatch(JSON.stringify(state.observations),/synthetic-directory|Neutral record marker/);continue;}await tools.call('bos_list_resources');
  const discovered=await tools.call('bos_read_resource',{uri});assert.equal(discovered.published_validation.valid,true);
  const result=await tools.call('bos_control_discover',{operation,arguments:{query:{start_date:'2026-09-14',end_date:'2026-09-18'}}});
  const observed=state.observations.at(-1),valid=['valid-null','valid-inventory','scope-change'].includes(variant);
  assert.equal(result.isError,true,variant);assert.equal(reads,1);assert.equal(otherBusiness,0);assert.equal(result.expected_configuration,undefined);
  assert.equal(result.verification,valid?'declared_error':'unsupported',variant);
  assert.equal(declaredErrorObservation(observed),valid,variant);
  assert.doesNotMatch(JSON.stringify({result,observations:state.observations,fixtures:state.fixtureResponses}),/Neutral private message marker|Neutral record marker|private_roster|foreign\.example/);
  if(valid){
   assert.equal(result.error_observation.configuration.status,'configuration_required');
   assert.deepEqual(result.error_observation.configuration.requirements,[{source:canonicalSource}]);
   const {reviewerResponses,caseResponseFailures,withGradingContext}=await import('../scripts/marketplace-native-run.mjs');
   const pipeline=projectReviewerObservations(state.observations);assert.equal(declaredErrorObservation(pipeline.at(-1)),true,variant);assert.equal(declaredErrorObservation(JSON.parse(JSON.stringify(pipeline.at(-1)))),false);
   const item={product:'education-center',id:'positive-3',expected_error_operations:[operation],required_skill_invocation:'education-center-class-operations'};
   await assertCanonicalProductionPipeline(state,context,commit,item);
   assert.deepEqual(caseResponseFailures(item,reviewerResponses(pipeline,state.resource,'education-center','positive-3')),[]);
   const projected=withGradingContext({observations:pipeline,native_tools:[],denials:[]},{referenceTime:'2026-12-12T00:00:00Z',scope:context,scopeVerified:true,bindingVerified:true,bos:{release_commit:commit,package_sha256:'a'.repeat(64)}});
   assert.equal(declaredErrorObservation(projected.observations.at(-1)),true);
   if(variant==='scope-change'){state.selected_scope={...state.selected_scope,role:'Revoked role'};assert.equal(declaredErrorObservation(observed),false);}
   if(variant==='valid-inventory'){assert.ok(tools.definitions.find(row=>row.name==='bos_control_discover').inputSchema.properties.operation.enum.includes('bos_list_plugin_services'));state.tools=state.tools.filter(row=>row.name!=='bos_list_plugin_services');assert.equal(declaredErrorObservation(observed),false);}
  }
 }
});

test('real HTTPS canonical requirement needs current validated public error declaration, source, status, privacy and action provenance',async()=>{
 const {root,commit,git}=publication(),uri='bos://apps/lead-director/app.describe';
 for(const variant of ['valid','valid-inventory','foreign-catalog-action','missing-declaration','generic-details','foreign-source','foreign-action','write-action','wrong-status','public-cache','extra-records','mutated-response']){
  const contract=syntheticApiContract();
  contract.public_errors=[{code:'SOURCE_AUTHORIZATION_REQUIRED',message:'Published configuration prerequisite.',retryable:false,http_status:403,details_schema:canonicalDetailsSchema}];
  const app=syntheticAppDescribe();app.describe.operations=[contract.operation];
  const parent=syntheticOperationDescribe();parent.operations=parent.operations.slice(0,1);
  Object.assign(parent.operations[0],{operation:contract.operation,input_schema:contract.input_schema,output_schema:contract.output_schema,execution:contract.execution});
  const configuration=canonicalConfiguration(variant==='foreign-action'||variant==='write-action'||variant==='valid-inventory'||variant==='foreign-catalog-action'?{tool_name:'bos_list_plugin_services',arguments:{}}:null);
  const response={error:{code:'SOURCE_AUTHORIZATION_REQUIRED',message:'Neutral private message marker 808',retryable:false,correlation_id:'neutral-correlation',details:[{configuration}]}};
  if(variant==='generic-details')contract.public_errors[0].details_schema={type:'array',items:{type:'object'}};
  if(variant==='foreign-source')configuration.requirements[0].source.plugin='foreign-plugin';
  if(variant==='foreign-action')configuration.configuration_action={tool_name:'foreign.write',arguments:{uri:'https://foreign.example.invalid/setup'}};
  if(variant==='extra-records')response.error.details[0].records=['Neutral private record marker 809'];
  const status=variant==='wrong-status'?409:403;
  const catalog=[{name:'api.contract.get',inputSchema:{type:'object'},_meta:{'bos/effect':'read'}},structuredClone(inventoryTool)];
  if(variant==='write-action')catalog[1]._meta={'bos/effect':'write'};
  const state={product:'bos',kind:'positive',canary:true,handle:context.context_handle,organization:context.organization_name,application:context.application_name,installation:context.installation_name,role:context.role_label,
   resource:'https://dfsm.ai/mcp/apps/bos/platform',installed_root:root,installed_roots:{bos:root},published_commits:{bos:commit},resources:[uri],tools:catalog,allowed_effects:['read'],expected_error_operations:[contract.operation],observations:[],fixtureResponses:[],denials:[],validated_contracts:{},failed_validations:{}};
  let reads=0;
  const tools=await createReviewerTools({state,release:{path:root,release_commit:commit},git,session:{rpc:async(method,params)=>{
   if(method==='tools/list')return {tools:[{name:'bos_get_context'},{name:'bos_list_context_tools'},{name:'bos.execute'}]};
   if(params?.name==='bos_list_context_tools')return {structuredContent:{contract_version:'bos-identity-mcp/v2',context_handle:variant==='foreign-catalog-action'?'bos_ctx_v2_'+'b'.repeat(64):context.context_handle,resources:[],tools:catalog}};
   if(method==='resources/read')return {contents:[{uri,mimeType:'application/json',text:JSON.stringify(app)}]};
   if(params.name==='bos_get_context')return {structuredContent:{contract_version:'bos-identity-mcp/v2',contexts:[context]}};
   assert.equal(params.arguments.tool_name,'api.contract.get');return {structuredContent:{contract_version:'bos-identity-mcp/v2',context,result:contract}};
  },request:async(url)=>{
   if(url.endsWith('/describe'))return new Response(JSON.stringify(parent),{headers:{'content-type':'application/json'}});
   reads++;return new Response(JSON.stringify(response),{status,headers:{'content-type':'application/problem+json','cache-control':variant==='public-cache'?'public, max-age=60':'private, no-store'}});
  }}});
  await tools.call('bos_get_context');if(['valid-inventory','foreign-catalog-action','write-action'].includes(variant)){const catalogResult=await tools.call('bos_list_context_tools');if(variant==='foreign-catalog-action'){assert.equal(catalogResult.isError,true);assert.deepEqual(state.tools,[]);continue;}assert.equal(catalogResult.isError,undefined);}
  const appDocument=await tools.call('bos_read_resource',{uri});assert.equal(appDocument.published_validation.valid,true);
  const described=await tools.call('bos_https_describe',{document_id:appDocument.document_id,operations:[contract.operation]});assert.equal(described.isError,undefined,JSON.stringify(described));
  if(variant!=='missing-declaration'){
   const declared=await tools.call('bos_control_discover',{operation:'api.contract.get',arguments:{operation:contract.operation}});
   const validated=await tools.call('acceptance_validate_installed',{mode:'api-contract',document_id:declared.document_id});assert.equal(validated.valid,true,JSON.stringify(validated));
  }
  const result=await tools.call('bos_https_operation',{contact_id:described.advertised_https_contacts[0].contact_id,payload:{ended_after:'2026-12-01T00:00:00Z',ended_at_or_before:'2026-12-02T00:00:00Z',limit:1}});
  const valid=['valid','valid-inventory','mutated-response'].includes(variant),observation=state.observations.at(-1);
  assert.equal(reads,1);assert.equal(result.isError,true);assert.equal(result.status,status);assert.equal(result.verification,valid?'declared_error':'unsupported',variant);
  assert.equal(declaredErrorObservation(observation),valid,variant);
  assert.doesNotMatch(JSON.stringify({result,observations:state.observations,fixtures:state.fixtureResponses}),/Neutral private message marker|Neutral private record marker|foreign\.example/);
  if(['valid','valid-inventory'].includes(variant))await assertCanonicalProductionPipeline(state,context,commit,{product:'bos',id:'configuration',expected_error_operations:[contract.operation]});
  if(variant==='mutated-response'){observation.response.error_observation.configuration.status='ready';assert.equal(declaredErrorObservation(observation),false);}
 }
});
