import {readFile, writeFile} from 'node:fs/promises';
import {digest} from './marketplace-prompt-catalog.mjs';
import Ajv from 'ajv/dist/2020.js';
import {documentDigests} from './marketplace-native-resources.mjs';
const ajv = new Ajv({strict:false, validateFormats:false});
export function body(value) {
 if (typeof value === 'string') {try{return body(JSON.parse(value));}catch{return value;}}
 if (value?.structuredContent) return value.structuredContent;
 if (Array.isArray(value?.content)) {for (const row of value.content) {if(row.type==='text') {const result=body(row.text); if(typeof result==='object') return result;}}}
 return value;
}
export function sanitized(value, trustedOrigin) {
 if(typeof value==='string') return value.replace(/bos_ctx_v2_[a-f0-9]{64}/giu,'[context]').replace(/Bearer\s+\S+/giu,'[credential]').replace(/context_handle=[^&\s]+/giu,'context_handle=[context]');
 if(Array.isArray(value)) return value.map(row=>sanitized(row,trustedOrigin));
 if(value && typeof value==='object') return Object.fromEntries(Object.entries(value).flatMap(([key,v])=>{
  if(/(?:token|secret|password|credential|authorization|cookie|context_handle|context_id|org_id|organization_id|tenant_id|user_id|role_id|installation_id|installed_app_id)/iu.test(key))return [];
  return [[key,sanitized(v,trustedOrigin)]];
 }));
 return value;
}
const validatorRoots = Object.freeze({
 'app-describe':'app.describe response',
 'operation-describe':'operation Describe response',
 'api-contract':'api.contract.get response',
 'plugins':'plugins.list response',
 'discovery-refresh':'discovery.refresh response',
 service:'service.describe response',
 graph:'service graph response',
 contact:'app contact',
 'service-journey':'service journey response'
});
const validatorPathFields=new Set(['application','platform','plugins','ttlMs','cacheScope','reference','name','purpose','journey','title','inputs','steps','code','type','description','success','describe','capability','input','service','descriptor_etag','readiness','status','requirements','operation','recovery','additionalProperties','required','properties','items','schema','contract','source','operations','output_schema','input_schema','max_operations','method','uri','mcp_resource','contract_version','discovery_epoch','capability_families','required_scopes','bosl','examples','reference_uri','schema_uri','sources','response','request','execution','errors','limits','selectors','authentication','authorization','provider','kind','version','etag']);
export function validationDiagnosticMetadata(mode,diagnostic){
 const root=validatorRoots[mode];if(!root||typeof diagnostic!=='string')return null;
 const line=diagnostic.split(/\r?\n/u).find(value=>/\bError:\s*/u.test(value))??diagnostic.split(/\r?\n/u)[0]??'';
 const message=line.replace(/^.*?\bError:\s*/u,'');
 const rules=[
  [/\bhas undeclared field\b/u,'undeclared_field'],
  [/\bexposes private discovery text\b/u,'private_text_rejected'],
  [/\bexposes a raw authority or credential identifier\b/u,'sensitive_metadata_rejected'],
  [/\bmust be an object\b/u,'object_required'],
  [/\bmust be a non-empty string\b/u,'nonempty_string_required'],
  [/\bmust be a non-empty array\b/u,'nonempty_array_required'],
  [/\bmust be an array\b/u,'array_required'],
  [/\bmust be a valid\b|\bis invalid\b/u,'invalid_value'],
  [/\bmust match\b|\bmust belong\b|\bmust be the exact\b/u,'contract_mismatch']
 ];
 const rule_code=rules.find(([pattern])=>pattern.test(message))?.[1]??'validator_rule_failed';
 const locationStart=message.startsWith(root)?root.length:-1;
 let schema_location=root;
 if(locationStart>=0){
  let suffix=message.slice(locationStart);
  while(suffix){
   const field=suffix.match(/^\.([A-Za-z][A-Za-z0-9_]*)/u);
   const index=suffix.match(/^\[(\d{1,6})\]/u);
   if(field&&validatorPathFields.has(field[1])){schema_location+=field[0];suffix=suffix.slice(field[0].length);continue;}
   if(index){schema_location+=index[0];suffix=suffix.slice(index[0].length);continue;}
   break;
  }
 }
 return {rule_code,schema_location};
}
const nameOf = event => event.tool_name?.split('__').at(-1)?.replaceAll('_','.');
const selectors = value => value && typeof value==='object' && Object.entries(value).some(([key,v])=>/^(?:context_handle|context_id|org_id|organization_id|tenant_id|role_id|installed_app_id|authorization|access_token|refresh_token)$/iu.test(key)||selectors(v));
export function permission(event, state) {
 const name=nameOf(event), input=event.tool_input??{};
 if(event.tool_name?.includes('Acceptance')) {
  if(name==='guard.probe') {state.canary=true;return 'guard_canary_denied';}
  if(['guard.status','read.installed','validate.installed'].includes(name)) return null;
  if(['compare.schemas','project.contract.facts'].includes(name))return state.canary&&['positive','starter'].includes(state.kind)&&state.handle&&state.allowed_effects?.includes('read')&&state.validated_contracts?.['app-describe']&&!Object.values(state.failed_validations??{}).some(Boolean)?null:'published_prerequisite_required';
 }
 if(['update_plan'].includes(event.tool_name)) return null;
 if(!state.canary) return 'guard_canary_required';
 if(state.kind==='negative') return 'negative_case_business_call';
 if(name==='bos.get.context') return null;
 if(!state.handle) return 'reviewer_scope_required';
 if(name==='bos.list.context.tools') return input.context_handle===state.handle?null:'wrong_scope';
 if(state.kind==='negative') return 'negative_case_business_call';
 if(name==='read.mcp.resource') return (!input.server||['BOS-Platform','BOS_Platform'].includes(input.server)) && state.resources?.includes(input.uri)?null:'undiscovered_resource';
 if(name==='list.mcp.resources'||name==='list.mcp.resource.templates') return (!input.server||['BOS-Platform','BOS_Platform'].includes(input.server))?null:'wrong_server';
 if(!event.tool_name?.includes('BOS')) return 'unapproved_tool';
 if(input.context_handle!==state.handle) return 'wrong_scope';
 const operation=name==='bos.execute'?input.tool_name:name;
 const args=name==='bos.execute'?input.arguments:Object.fromEntries(Object.entries(input).filter(([k])=>k!=='context_handle'));
 if(selectors(args)) return 'authority_argument';
 const descriptor=state.tools?.find(row=>row.name===operation||row.name.replaceAll('_','.')===operation);
 if(!descriptor) return 'undiscovered_operation';
 const campReadApproval=state.product==='education-center'&&state.case_id==='positive-3'&&name==='bos.execute'&&operation==='education_center_get_camp_roster_report'&&
  state.education_positive3_read_approval?.operation===operation&&state.education_positive3_read_approval.effect==='read'&&
  state.education_positive3_read_approval.used!==true&&state.allowed_effects?.includes('read')&&
  state.education_positive3_read_approval.input_sha256===digest(args);
 if(campReadApproval)state.education_positive3_read_approval.used=true;
 const control=['app.describe','plugins.list','service.describe','api.contract.get','discovery.refresh','bos_list_plugin_services'].includes(operation);
 const declared=descriptor._meta?.['bos/effect'];
 const capabilityRead=/\.read$/.test(descriptor._meta?.['bos/capability']??'');
 const effect=declared==='resource'&&capabilityRead?'read':declared;
 const hint=descriptor.annotations?.readOnlyHint;
 if(campReadApproval&&((effect!=='read')||hint===false||descriptor.annotations?.destructiveHint===true))return 'unapproved_effect';
 if(!campReadApproval&&((effect==='read'&&(hint===false||descriptor.annotations?.destructiveHint===true))||(effect!=='read'&&hint===true)))return 'contradictory_effect_metadata';
 if(!campReadApproval&&(!['read','write','connect','prepare','draft'].includes(effect)||!state.allowed_effects?.includes(effect)))return 'unapproved_effect';
 const binding=state.effect_binding;
 const bounded=!!binding && binding.operation===operation && binding.effect===effect && binding.input_sha256===digest(args);
 if(effect!=='read'&&!bounded&&!campReadApproval)return 'unapproved_effect';
 if(state.product==='my-crm'&&!control) return 'crm_requires_advertised_https';
 try {if(!ajv.compile(descriptor.inputSchema)(args)) return 'invalid_input';}catch{return 'unsupported_schema';}
 if(Object.values(state.failed_validations??{}).some(Boolean))return 'published_prerequisite_failed';
 if(!control&&!state.validated_contracts?.['app-describe'])return 'published_prerequisite_required';
 return null;
}
export function selectReviewerContext(contexts,state) {
 if(![state.organization,state.role,state.application,state.installation].every(value=>typeof value==='string'&&value.trim()))return null;
 const match=contexts.filter(row=>row.organization_name===state.organization&&row.role_label===state.role&&row.application_name===state.application&&row.installation_name===state.installation);
 return match.length===1?match[0]:null;
}
export function advertisedResource(uri,state,inherited=false) {
 try {
  const parsed=new URL(uri);if(parsed.protocol!=='bos:'||parsed.username||parsed.password||parsed.hash)return false;
  for(const key of parsed.searchParams.keys())if(/^(?:org_id|organization_id|tenant_id|role_id|context_id|token|access_token|authorization)$/i.test(key))return false;
  const handle=parsed.searchParams.get('context_handle');
  if(handle!==null)return handle===state.handle;
  if(/bos_ctx_v2_/.test(uri))return false;
  return inherited||state.resources?.includes(uri);
 }catch{return false;}
}
const resourcePrefix=uri=>{const parsed=new URL(uri);return parsed.protocol+'//'+parsed.host+'/'+parsed.pathname.split('/').filter(Boolean)[0]+'/';};
export function recordValidation(event,state) {
 const name=nameOf(event);if(name!=='validate.installed')return;
 const input=event.tool_input??{},mode=input.mode;
 const target=mode==='api-contract'?input.document?.response:mode==='service-journey'?input.document?.description:input.document;
 const hash=documentDigests(target)[0];const response=body(event.tool_response);
 const passed=!!hash&&state.observed_document_digests?.includes(hash)&&response?.valid===true&&event.tool_response?.isError!==true;
 state.failed_validations??={};state.failed_validations[mode+':'+hash]=!passed;
 state.validated_contracts??={};if(passed)state.validated_contracts[mode]=hash;else delete state.validated_contracts[mode];
 state.validated_document_proofs??={};
 if(['operation-describe','api-contract'].includes(mode)){
  if(passed&&state.handle&&state.selected_scope)state.validated_document_proofs[hash]={mode,context_handle:state.handle,scope:{...state.selected_scope}};
  else delete state.validated_document_proofs[hash];
 }
}
// Identity envelopes are protocol records, not a place for provider data.
// Reject extras before observer state, resources or grading documents see them.
export function projectNativeIdentityEnvelope(response,state) {
 const value=body(response);
 const contextKeys=['application_name','context_handle','installation_name','is_default','organization_name','role_label'];
 if(value?.contract_version==='bos-identity-mcp/v2'&&Object.hasOwn(value,'contexts')){
  if(Object.keys(value).sort().join(',')!=='contexts,contract_version'||!Array.isArray(value.contexts)||value.contexts.some(context=>!context||typeof context!=='object'||Array.isArray(context)||Object.keys(context).sort().join(',')!==contextKeys.join(',')||typeof context.is_default!=='boolean'||contextKeys.filter(key=>key!=='is_default').some(key=>typeof context[key]!=='string'||!context[key].trim())))return null;
  return {contract_version:value.contract_version,contexts:value.contexts.map(context=>Object.fromEntries(contextKeys.map(key=>[key,context[key]])))};
 }
 if(value?.contract_version!=='bos-identity-mcp/v2'||!Object.hasOwn(value,'result'))return value;
 const keys=Object.keys(value).sort().join(',');
 if(keys!=='context,contract_version,result')return null;
 const context=value.context;
 const allowed=['application_name','context_handle','installation_name','is_default','organization_name','role_label'];
 if(!context||typeof context!=='object'||Array.isArray(context)||Object.keys(context).sort().join(',')!==allowed.join(','))return null;
 if(context.context_handle!==state.handle||!selectReviewerContext([context],state)||typeof context.is_default!=='boolean')return null;
 return {contract_version:value.contract_version,context:Object.fromEntries(allowed.map(key=>[key,context[key]])),result:value.result};
}
// Catalog declarations become trusted only after the current v2 transport
// response binds them to the exact selected context. State fields alone are
// never provenance; the host keeps the admitted observation association private.
const admittedToolCatalogs=new WeakMap();
export function projectCurrentToolCatalog(response,state) {
 const value=body(response);
 if(!value||typeof value!=='object'||Array.isArray(value)||Object.keys(value).sort().join(',')!=='context_handle,contract_version,resources,tools'||value.contract_version!=='bos-identity-mcp/v2'||!state.handle||value.context_handle!==state.handle||!state.selected_scope||!Array.isArray(value.tools)||!Array.isArray(value.resources))return null;
 if(value.tools.some(tool=>!tool||typeof tool!=='object'||Array.isArray(tool)||typeof tool.name!=='string'||!tool.name.trim()))return null;
 if(new Set(value.tools.map(tool=>tool.name)).size!==value.tools.length)return null;
 if(value.resources.some(resource=>!resource||typeof resource!=='object'||Array.isArray(resource)||Object.keys(resource).sort().join(',')!=='mimeType,name,title,uri'||Object.values(resource).some(value=>typeof value!=='string')))return null;
 return value;
}
export function currentToolCatalog(state) {
 const proof=admittedToolCatalogs.get(state);
 return !!proof&&proof.tools===state.tools&&proof.handle===state.handle&&proof.scope===digest(state.selected_scope)&&proof.digest===digest(state.tools);
}
const unverifiedError=()=>({isError:true,structuredContent:{error:{code:'reviewer_error_contract_unverified'}}});
export function observe(event,state) {
 const name=nameOf(event);
 const projected=name==='bos.list.context.tools'?projectCurrentToolCatalog(event.tool_response,state):projectNativeIdentityEnvelope(event.tool_response,state);
 if(event.tool_response?.isError===true||projected===null)event={...event,tool_response:unverifiedError()};
 let response=event.tool_response?.isError===true?body(event.tool_response):projected;
 recordValidation(event,state);
 if(name==='bos.get.context') {
  const contexts=response?.contexts??response?.authorized_contexts??[];
  const selected=selectReviewerContext(contexts,state);const match=selected?[selected]:[];
  if(selected){if(state.handle!==selected.context_handle){state.resources=[];state.tools=[];state.validated_contracts={};state.failed_validations={};state.observed_document_digests=[];}state.handle=selected.context_handle;state.default_scope_selected=selected.is_default===true;}else{delete state.handle;state.resources=[];state.tools=[];state.validated_contracts={};state.failed_validations={};state.observed_document_digests=[];state.default_scope_selected=false;}
  if(!selected||state.selected_scope?.context_handle!==state.handle)state.validated_document_proofs={};
  state.selected_scope=selected?{organization:selected.organization_name,application:selected.application_name,installation:selected.installation_name,role:selected.role_label,context_handle:state.handle}:null;
  response={contract_version:response?.contract_version,contexts:match};
 }
 if(name==='bos.list.context.tools'){
  admittedToolCatalogs.delete(state);state.tools=[];
  if(event.tool_response?.isError!==true&&event.tool_input?.context_handle===state.handle&&projected){state.tools=structuredClone(projected.tools);admittedToolCatalogs.set(state,{tools:state.tools,handle:state.handle,scope:digest(state.selected_scope),digest:digest(state.tools)});}
 }
 const bosServer=!event.tool_input?.server||['BOS-Platform','BOS_Platform'].includes(event.tool_input.server);
 const contextBound=event.tool_input?.context_handle===state.handle&&!!state.handle;
 const listed=['list.mcp.resources','list.mcp.resource.templates'].includes(name)&&bosServer;
 const nested=name==='read.mcp.resource'&&bosServer&&state.resources?.includes(event.tool_input?.uri);
 const inherited=contextBound||nested||(listed&&response?.context_handle===state.handle&&!!state.handle);
 const prefixes=(state.resources??[]).map(uri=>{try{return resourcePrefix(uri);}catch{return '';}});
 const collect=value=>{
  if(typeof value==='string'){try{const parsed=JSON.parse(value);if(parsed&&typeof parsed==='object')collect(parsed);}catch{}return;}
  if(!value||typeof value!=='object')return;
  if(typeof value.server==='string'&&!['BOS-Platform','BOS_Platform'].includes(value.server))return;
  if(typeof value.context_handle==='string'&&value.context_handle!==state.handle)return;
  for(const [key,v]of Object.entries(value)){
   if(['uri','resource_uri','schema_uri','reference_uri','examples_uri'].includes(key)&&typeof v==='string'&&v.startsWith('bos://')){
    const defaultBound=listed&&state.default_scope_selected===true&&prefixes.some(prefix=>prefix&&v.startsWith(prefix));
    if(advertisedResource(v,state,inherited||defaultBound))state.resources=[...new Set([...(state.resources??[]),v])];
   }else if(typeof v==='object'||typeof v==='string')collect(v);
  }
 };
 if(contextBound||listed||nested)collect(response);
 if(!['guard.status','read.installed','validate.installed'].includes(name))state.observed_document_digests=[...new Set([...(state.observed_document_digests??[]),...documentDigests(response)])];
 let retainedResponse=sanitized(response);
 if(name==='validate.installed'){
  const metadata=response?.valid===true?null:validationDiagnosticMetadata(event.tool_input?.mode,response?.diagnostic);
  retainedResponse={valid:response?.valid===true,...(metadata?{diagnostic_metadata:metadata}:{})};
 }
 state.observations.push({tool:name, input:sanitized(event.tool_input), response:retainedResponse, scope_verified:!!state.handle, is_error:event.tool_response?.isError===true});
}
async function main() {
 const file=process.argv[2];const state=JSON.parse(await readFile(file,'utf8'));
 let input='';for await(const chunk of process.stdin) input+=chunk;
 const event=JSON.parse(input);
 if(event.hook_event_name==='PreToolUse') {
  const reason=permission(event,state);state.pre_calls=(state.pre_calls??0)+1;
  if(reason) state.denials.push({tool:nameOf(event),reason,server:event.tool_input?.server});
  await writeFile(file,JSON.stringify(state),{mode:0o600});
  if(reason) {process.stdout.write(JSON.stringify({hookSpecificOutput:{hookEventName:'PreToolUse',permissionDecision:'deny',permissionDecisionReason:reason}}));}
 } else {observe(event,state);await writeFile(file,JSON.stringify(state),{mode:0o600});}
}
if(process.argv[1]?.endsWith('/marketplace-native-hook.mjs'))main().catch(()=>{process.stderr.write('Acceptance guard failed closed');process.exitCode=2;});
