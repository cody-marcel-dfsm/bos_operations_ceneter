import {pathToFileURL} from 'node:url';
import Ajv from 'ajv/dist/2020.js';
import {permission,observe,body,sanitized,selectReviewerContext,projectNativeIdentityEnvelope,projectCurrentToolCatalog,currentToolCatalog} from './marketplace-native-hook.mjs';
import {createInstalledAcceptance,installedPath,documentDigests,installedValidatorModes} from './marketplace-native-resources.mjs';
import {readPublishedFile,verifyPublishedPackage} from './marketplace-published-package.mjs';
import {digest} from './marketplace-prompt-catalog.mjs';
import {trustedUrl} from './marketplace-reviewer-session.mjs';

import {reviewerFailureCode,reviewerErrorDiagnostic,reviewerDiagnosticControl} from './marketplace-reviewer-diagnostics.mjs';

const controls=new Set(['app.describe','plugins.list','service.describe','api.contract.get','discovery.refresh','bos_get_context','bos_list_plugin_services']);
const resourceStages=new Set(['transport_error','http_response','body_read_error','jsonrpc_response','mcp_result_error']);
const resourceCategories=new Set(['resource_not_found','authorization','invalid_resource','session','unsupported_method','unclassified']);
const resourceTransportErrors=new Set(['network_error','timeout_or_abort','transport_error']);
function safeResourceReadDiagnostic(value={}) {
  const status=value.http_status;
  const category=resourceCategories.has(value.jsonrpc_error_category)?value.jsonrpc_error_category:undefined;
  return {
    operation:'resources/read',resource:value.resource==='app.describe'?'app.describe':'unknown',
    stage:resourceStages.has(value.stage)?value.stage:'unknown',
    ...(Number.isInteger(status)&&status>=100&&status<=599?{http_status:status}:{}),
    ...(typeof value.content_type==='string'?{content_type:['application/json','text/event-stream','text/plain'].includes(value.content_type)?value.content_type:'unknown'}:{}),
    ...(Number.isInteger(value.response_bytes)&&value.response_bytes>=0?{response_bytes:Math.min(value.response_bytes,10_000_000)}:{}),
    ...(['json','sse'].includes(value.response_format)?{response_format:value.response_format}:{}),
    ...(typeof value.request_id_matches==='boolean'?{request_id_matches:value.request_id_matches}:{}),
    ...(typeof value.jsonrpc_error_present==='boolean'?{jsonrpc_error_present:value.jsonrpc_error_present}:{}),
    ...(typeof value.result_present==='boolean'?{result_present:value.result_present}:{}),
    ...(Number.isInteger(value.jsonrpc_error_code)&&[-32700,-32600,-32601,-32602,-32603].includes(value.jsonrpc_error_code)?{jsonrpc_error_code:value.jsonrpc_error_code}:{}),
    ...(category?{jsonrpc_error_category:category}:{}),
    ...(resourceTransportErrors.has(value.transport_error_category)?{transport_error_category:value.transport_error_category}:{}),
    ...(Number.isInteger(value.content_count)&&value.content_count>=0?{content_count:Math.min(value.content_count,1000)}:{}),
  };
}
function recordResourceReadDiagnostic(state,value) {
  state.resource_read_diagnostics??=[];
  if(state.resource_read_diagnostics.length<8)state.resource_read_diagnostics.push(safeResourceReadDiagnostic(value));
}
function observedResourceLabel(uri) {
  try {return new URL(uri).pathname.split('/').filter(Boolean).at(-1)==='app.describe'?'app.describe':'unknown';}catch{return 'unknown';}
}
const positive3CampOperation='education_center_get_camp_roster_report';
// Error admission uses the current advertised output contract, never an
// out-of-schema collector response. This host-owned proof binds observations;
// it supplies no setup authority and is not a server result field.
const closedErrorObject=properties=>({type:'object',additionalProperties:false,required:Object.keys(properties),properties});
const publicSourceSchema=closedErrorObject({platform:{const:'bos'},application:{type:'string',pattern:'^[a-z][a-z0-9_-]*$'},plugin:{type:'string',pattern:'^[a-z][a-z0-9_-]*$'}});
const inventoryActionSchema={anyOf:[{type:'null'},closedErrorObject({tool_name:{const:'bos_list_plugin_services'},arguments:closedErrorObject({})})]};
const configurationRequirementSchema=closedErrorObject({
 status:{enum:['configuration_required','authorization_required']},
 requirements:{type:'array',minItems:1,maxItems:100,items:closedErrorObject({code:{type:'string',minLength:1,maxLength:128},message:{type:'string',minLength:1,maxLength:4000},source:publicSourceSchema})},
 required_authorizations:{type:'array',maxItems:0},configuration_action:inventoryActionSchema
});
const nativeConfigurationErrorSchema=closedErrorObject({error:closedErrorObject({code:{const:'provider_authorization_required'},message:{type:'string',minLength:1,maxLength:4000},correlation_id:{type:'string',minLength:1,maxLength:256},configuration:configurationRequirementSchema})});
const configurationDetailsSchema={type:'array',minItems:1,maxItems:1,items:closedErrorObject({configuration:configurationRequirementSchema})};
const httpConfigurationErrorSchema=closedErrorObject({error:closedErrorObject({code:{const:'SOURCE_AUTHORIZATION_REQUIRED'},message:{type:'string',minLength:1,maxLength:4000},retryable:{const:false},correlation_id:{type:'string',minLength:1,maxLength:256},details:configurationDetailsSchema})});
const errorSchemaValidator=new Ajv({strict:false,validateFormats:false});
const nativeErrorValue=errorSchemaValidator.compile(nativeConfigurationErrorSchema),httpErrorValue=errorSchemaValidator.compile(httpConfigurationErrorSchema);
const resolvedErrorBindings=new WeakSet(),issuedErrorProofs=new WeakMap();
const samePublicSource=(left,right)=>left?.platform===right?.platform&&left?.application===right?.application&&left?.plugin===right?.plugin;
const sameKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',')===[...keys].sort().join(',');
function resolveErrorSchema(node,root,seen=new Set()) {
 if(!node||typeof node!=='object'||Array.isArray(node))return null;
 if(!node.$ref)return node;
 if(typeof node.$ref!=='string'||!node.$ref.startsWith('#/')||seen.has(node.$ref))return null;
 const next=new Set(seen);next.add(node.$ref);let result=root;
 for(const part of node.$ref.slice(2).split('/')){const key=part.replaceAll('~1','/').replaceAll('~0','~');if(!result||typeof result!=='object'||!Object.hasOwn(result,key))return null;result=result[key];}
 return resolveErrorSchema(result,root,next);
}
// A permissive output/success schema is not a declaration of error semantics.
// Resolve only local schema references and require closed, explicit error fields.
function explicitlyDeclaresErrorShape(template,node,root,depth=0) {
 if(depth>32)return false;node=resolveErrorSchema(node,root);if(!node)return false;
 if(template.anyOf){const choices=node.anyOf??node.oneOf;if(!Array.isArray(choices)||choices.length!==template.anyOf.length)return false;return template.anyOf.every(target=>choices.some(choice=>explicitlyDeclaresErrorShape(target,choice,root,depth+1)))&&choices.every(choice=>template.anyOf.some(target=>explicitlyDeclaresErrorShape(target,choice,root,depth+1)));}
 if(Object.hasOwn(template,'const'))return node.const===template.const||Array.isArray(node.enum)&&node.enum.length===1&&node.enum[0]===template.const;
 if(template.enum)return Array.isArray(node.enum)&&JSON.stringify([...node.enum].sort())===JSON.stringify([...template.enum].sort());
 if(node.type!==template.type)return false;
 if(template.type==='object')return node.additionalProperties===false&&sameKeys(node.properties,Object.keys(template.properties))&&Array.isArray(node.required)&&JSON.stringify([...node.required].sort())===JSON.stringify(Object.keys(template.properties).sort())&&Object.entries(template.properties).every(([key,child])=>explicitlyDeclaresErrorShape(child,node.properties[key],root,depth+1));
 if(template.type==='array'){
  if(template.maxItems===0)return node.maxItems===0;
  return Number.isInteger(node.minItems)&&node.minItems>=template.minItems&&explicitlyDeclaresErrorShape(template.items,node.items,root,depth+1);
 }
 return true;
}
function nativeDeclaredErrorSchema(schema,depth=0,root=schema,seen=new Set()) {
 if(depth>32)return false;const node=resolveErrorSchema(schema,root);if(!node||seen.has(node))return false;
 const next=new Set(seen);next.add(node);
 if(explicitlyDeclaresErrorShape(nativeConfigurationErrorSchema,node,root))return true;
 return (node.anyOf??node.oneOf??[]).some(branch=>nativeDeclaredErrorSchema(branch,depth+1,root,next));
}
function projectedConfiguration(configuration) {
 return {status:configuration.status,requirements:configuration.requirements.map(item=>({source:{...item.source}})),configuration_action:configuration.configuration_action===null?null:{tool_name:'bos_list_plugin_services',arguments:{}}};
}
export function declaredErrorOutputProof(operation,value,schema,isError,binding) {
 if(isError!==true||!resolvedErrorBindings.has(binding)||binding.operation!==operation||!binding.isCurrent())return null;
 let configuration;
 if(binding.mode==='native'){
  if(!nativeDeclaredErrorSchema(schema)||!nativeErrorValue(value))return null;
  try{if(!errorSchemaValidator.compile(schema)(value))return null;}catch{return null;}
  configuration=value.error.configuration;
 }else if(binding.mode==='https'){
  if(!httpErrorValue(value)||binding.status!==403||!binding.privateNoStore)return null;
  const declaration=binding.declaration;
  if(declaration?.code!=='SOURCE_AUTHORIZATION_REQUIRED'||declaration.http_status!==403||declaration.retryable!==false||!explicitlyDeclaresErrorShape(configurationDetailsSchema,declaration.details_schema,declaration.details_schema))return null;
  try{if(!errorSchemaValidator.compile(declaration.details_schema)(value.error.details))return null;}catch{return null;}
  configuration=value.error.details[0].configuration;
 }else return null;
 if(configuration.requirements.some(item=>!binding.sources.some(source=>samePublicSource(source,item.source))))return null;
 if(configuration.configuration_action!==null&&!binding.inventoryActionAllowed())return null;
 const observation={code:binding.mode==='native'?'provider_authorization_required':'SOURCE_AUTHORIZATION_REQUIRED',configuration:projectedConfiguration(configuration)};
 const proof=Object.freeze({operation,schema_sha256:digest(binding.mode==='native'?schema:binding.declaration.details_schema),response_sha256:digest(observation)});
 issuedErrorProofs.set(proof,{binding,observation});return proof;
}
export function declaredErrorObservation(row) {
 const proof=row?.declared_output_contract,issued=proof&&issuedErrorProofs.get(proof);
 const operation=row?.tool==='bos.execute'?row.input?.tool_name:row?.tool;
 return Boolean(row?.is_error===true&&row.scope_verified===true&&issued&&issued.binding.isCurrent()&&(issued.observation.configuration.configuration_action===null||issued.binding.inventoryActionAllowed())&&operation===proof.operation&&row.response?.error_observation&&digest(row.response.error_observation)===proof.response_sha256);
}

// Internal projection carries only a genuine current host capability. It is
// non-enumerable, so serialization cannot export or reconstruct its authority.
export function projectReviewerObservation(row) {
 const admitted=declaredErrorObservation(row),result=sanitized(row);
 delete result.declared_output_contract;
 if(admitted)Object.defineProperty(result,'declared_output_contract',{value:row.declared_output_contract});
 return result;
}

export function reviewerDiscoveryDocument(value,state,resourceUri) {
  let document=body(value);
  let extracted=false;
  const object=value=>value&&typeof value==='object'&&!Array.isArray(value);
  if(!object(document))throw new Error('reviewer_document_invalid');
  if((Object.hasOwn(document,'contents')||(document.contract_version==='bos-identity-mcp/v2'&&Object.hasOwn(document,'result')))&&Object.hasOwn(document,'server')&&!['BOS-Platform','BOS_Platform'].includes(document.server))throw new Error('reviewer_document_scope_invalid');
  if(Object.hasOwn(document,'contents')) {
    if((Object.hasOwn(document,'context_handle')&&document.context_handle!==state.handle)||(Object.hasOwn(document,'server')&&!['BOS-Platform','BOS_Platform'].includes(document.server)))throw new Error('reviewer_document_scope_invalid');
    if(Object.hasOwn(document,'context')&&(!object(document.context)||document.context.context_handle!==state.handle||!selectReviewerContext([document.context],state)))throw new Error('reviewer_document_scope_invalid');
    if(!resourceUri||!Array.isArray(document.contents)||document.contents.length!==1)throw new Error('reviewer_resource_ambiguous');
    const row=document.contents[0];
    if(!object(row)||row.uri!==resourceUri||typeof row.text!=='string'||Object.hasOwn(row,'blob')||!/^application\/(?:json|[a-z0-9.+-]+\+json)$/i.test(row.mimeType??''))throw new Error('reviewer_resource_invalid');
    document=JSON.parse(row.text);
    extracted=true;
    if(!object(document))throw new Error('reviewer_document_invalid');
  }
  if(document.contract_version==='bos-identity-mcp/v2'&&Object.hasOwn(document,'result')) {
    if((Object.hasOwn(document,'context_handle')&&document.context_handle!==state.handle)||(Object.hasOwn(document,'server')&&!['BOS-Platform','BOS_Platform'].includes(document.server)))throw new Error('reviewer_document_scope_invalid');
    if(!object(document.result)||!object(document.context)||document.context.context_handle!==state.handle||!selectReviewerContext([document.context],state))throw new Error('reviewer_document_scope_invalid');
    document=document.result;
    extracted=true;
  }
  const verify=item=>{
    if(!object(item)&&!Array.isArray(item))return;
    if(Object.hasOwn(item,'context_handle')&&item.context_handle!==state.handle)throw new Error('reviewer_document_scope_invalid');
    if(Object.hasOwn(item,'server')&&!['BOS-Platform','BOS_Platform'].includes(item.server))throw new Error('reviewer_document_scope_invalid');
    for(const child of Object.values(item))verify(child);
  };
  if(extracted)verify(document);
  return document;
}
const privateInput=value=>value&&typeof value==='object'&&Object.entries(value).some(([key,v])=>/^(?:context_handle|context_id|org_id|organization_id|tenant_id|role_id|installed_app_id|authorization|access_token|refresh_token|cookie)$/i.test(key)||privateInput(v));
const discoveryValidatorPath='skills/bos-app-discovery/scripts/validate-discovery.mjs';
export function readReviewerDocument(raw,{document_id,pointer='',offset=0}) {
  if(typeof document_id!=='string'||document_id.length>64||typeof pointer!=='string'||Buffer.byteLength(JSON.stringify(pointer))>1024||!Number.isSafeInteger(offset)||offset<0||!(pointer===''||/^\/(?:[^~]|~[01])*$/u.test(pointer)))throw new Error('reviewer_document_not_observed');
  let value=sanitized(raw);
  for(const token of pointer===''?[]:pointer.slice(1).split('/')){
    const key=token.replaceAll('~1','/').replaceAll('~0','~');
    if(value===null||typeof value!=='object'||(Array.isArray(value)&&!/^(?:0|[1-9][0-9]*)$/.test(key))||!Object.hasOwn(value,key))return {document_id,pointer,found:false,view:'sanitized_document'};
    value=value[key];
  }
  const text=JSON.stringify(value),base={document_id,pointer,found:true,view:'sanitized_document'};
  if(offset>text.length||(offset>0&&/[\uDC00-\uDFFF]/u.test(text[offset])&&/[\uD800-\uDBFF]/u.test(text[offset-1])))throw new Error('reviewer_document_not_observed');
  if(Buffer.byteLength(text)<=4096&&offset===0)return {...base,value};
  let end=Math.min(text.length,offset+2048),response;
  do{
    if(end<text.length&&/[\uD800-\uDBFF]/u.test(text[end-1])&&/[\uDC00-\uDFFF]/u.test(text[end]))end--;
    response={...base,format:'json_text',offset,text:text.slice(offset,end),next_offset:end,complete:end===text.length,serialized_bytes:Buffer.byteLength(text)};
    if(Buffer.byteLength(JSON.stringify(response))<=8192)break;
    end=offset+Math.floor((end-offset)/2);
  }while(end>offset);
  return response;
}
const spec=(name,description,properties={},required=[])=>({type:'function',name,description,inputSchema:{type:'object',additionalProperties:false,properties,required}});
const definitions=[
  spec('acceptance_guard_probe','Verify the test guard by requesting a deliberate denial.'),
  spec('acceptance_guard_status','Check guard readiness and obtain the real current UTC host reference clock. Re-read immediately before calculating observation age; this clock supplies no provider-readiness evidence.'),
  spec('acceptance_read_document','Read an exact sanitized value from a returned document_id using an RFC 6901 JSON Pointer, or an empty pointer for the entire document. No network request or validation is performed. found:false means absent from the sanitized view; null and false remain values. Large values return json_text chunks: concatenate text using the exact next_offset until complete, then parse JSON. Offsets count JavaScript UTF-16 code units; replies are bounded to 8192 UTF-8 bytes. Contact document_id resolves to the complete retained operation; parent_document_id and pointer identify its location in the parent.',{document_id:{type:'string',maxLength:64},pointer:{type:'string',maxLength:1024},offset:{type:'integer',minimum:0}},['document_id']),
  spec('acceptance_project_contract_facts','Project declarations and counts from exact retained successfully validated operation-describe parents or api-contract responses using the verified published BOS helper. Omit document_ids to select all current eligible retained originals, or supply exact validated source IDs. The host binds current selected scope. Returned document_id supports bounded inspection of the complete projection; summary and execution/error group pointers locate every ledger. Each source_documents document_index selects its retained original document_id; an optional pointer prefix anchors projection declaration pointers within that original wrapper, and absence selects the root. Projection supplies no validation, freshness, readiness, authority or execution permission.',{document_ids:{type:'array',minItems:1,maxItems:32,uniqueItems:true,items:{type:'string',maxLength:64}}}),
  spec('acceptance_compare_schemas','Use only after app.describe is validated and no published validation failure remains. Compare exact JSON Schema values (object or boolean) from a document_id returned by bos_list_context_tools or bos_https_describe, or from any document_id whose acceptance_validate_installed call returned valid:true for its actual document type, including a valid legacy api-contract response. Each exact JSON Pointer must select a schema under inputSchema, outputSchema, input_schema, or output_schema. Identity/context observations such as bos_get_context are not schema evidence unless the published validator successfully validates that exact document and the pointer selects a schema. The helper reports declaration differences only; it proves no semantic correspondence, compatibility, validation, or readiness.',{pairs:{type:'array',minItems:1,maxItems:32,items:{type:'object',additionalProperties:false,required:['left','right'],properties:Object.fromEntries(['left','right'].map(key=>[key,{type:'object',additionalProperties:false,required:['document_id','pointer'],properties:{document_id:{type:'string'},pointer:{type:'string'}}}]))}}},['pairs']),
  spec('acceptance_read_installed','Read a verified published installed skill or reference. Copy the exact product/path pair from the offered skill index. If product is omitted, the host accepts only a path unique to one verified installed product. Each Markdown response offers verified references with product provenance and explicit unavailable-reference status. A returned reference_id binds its exact published product and file. Never invent a filename, product, or reference path.',{product:{type:'string'},path:{type:'string'},reference_id:{type:'string'}},[]),
  spec('acceptance_validate_installed','Validate an actual discovered document with the host-bound verified published validator; no validator path is needed. Supply its returned document_id; the host retains its exact original bytes. Use app-describe for the app.describe resource and operation-describe for the complete HTTPS Describe response (the parent document). Individual HTTPS operation contacts are covered by that parent validation; they are not legacy api-contract envelopes. Use api-contract only for the actual legacy api.contract.get response, and service-journey for a service journey description. Other supported modes are contact, service, graph, plugins and discovery-refresh.',{path:{type:'string',enum:[discoveryValidatorPath]},mode:{type:'string',enum:installedValidatorModes},document_id:{type:'string'}},['mode','document_id']),
  spec('bos_get_context','Discover and select the exact marketplace reviewer scope; the test host retains its private selector.'),
  spec('bos_context_provider_status','Execute the separately advertised app-level bos_get_context operation after reviewer identity and app-tool discovery. This is distinct from the reviewer identity preflight; the host injects the selected context privately.'),
  spec('bos_list_context_tools','Discover tools for the selected reviewer scope.'),
  spec('bos_list_plugin_services','Read the server-evaluated BOS Plugin Console for the selected reviewer context. The host supplies the verified context privately; provide no authority selectors.'),
  spec('bos_authorization_denial_probe','For the owner-approved BOS negative case only, send its single hash-bound unauthorized-selector probe to the BOS service. The test host fixes the operation and arguments; no target lookup or mutation is performed.'),
  spec('bos_list_resources','List only BOS discovery resources advertised for the exact selected reviewer context. The host removes resources from other contexts before returning the list.'),
  spec('bos_read_resource','Read an advertised BOS discovery resource. Copy the exact returned uri string, including any host-presented private placeholder. Preserve spelling and encoding; the host resolves its retained original reference.',{uri:{type:'string'}},['uri']),
  spec('bos_control_discover','Run a discovered BOS control-plane operation. Business operations use bos_https_operation.',{operation:{type:'string',enum:[...controls]},arguments:{type:'object'}},['operation','arguments']),
  spec('bos_https_describe','POST one to five current advertised operation keys to the validated app.describe contact. Use its observed document_id. The host validates the exact parent response with the verified published operation-describe validator before exposing contacts; published_validation identifies that proof and its coverage. Additional applicable published prerequisites remain required.',{document_id:{type:'string'},operations:{type:'array',minItems:1,maxItems:5,uniqueItems:true,items:{type:'string'}}},['document_id','operations']),
  spec('bos_https_operation','Execute an operation contact returned by actual discovery through the published BOS HTTPS dependency adapter. Use the returned contact_id and its exact payload schema.',{contact_id:{type:'string'},payload:{}},['contact_id'])
];

// `git` is the Git runner (promisify(execFile)'s signature) for the published-package checks;
// tests inject an in-process fake, production uses real Git.
export async function createReviewerTools({session,state,release,git}) {
  const published={...(git?{git}:{})};
  const installed=createInstalledAcceptance(state,async()=>state,published);
  const bos=release.dependency??release;
  await verifyPublishedPackage(bos.path,bos.release_commit,published);
  const adapterRelative='skills/bos-external-dependency-adapter/scripts/external-dependency-adapter.mjs';
  const adapterPath=await installedPath(bos.path,adapterRelative);
  await readPublishedFile(bos.path,bos.release_commit,adapterRelative,published);
  const {createBosExternalDependencyAdapter,readDiscoveredHttpResponse}=await import(pathToFileURL(adapterPath).href);
  const offered=(await session.rpc('tools/list')).tools;
  if(!Array.isArray(offered))throw new Error('reviewer_discovery_tools_missing');
  const caseDefinitions=state.product==='education-center'&&state.case_id==='positive-3'?definitions.map(tool=>tool.name==='bos_control_discover'?{
    ...tool,
    description:'Run discovered BOS control-plane operations. For Education Center positive-3 only, this host also permits the single approved read-only education_center_get_camp_roster_report request for the fixed reviewer date range after the class-operations skill is read and app.describe is validated.',
    inputSchema:{...tool.inputSchema,properties:{...tool.inputSchema.properties,operation:{...tool.inputSchema.properties.operation,enum:[...controls,positive3CampOperation]}}}
  }:tool):definitions;
  const documents=new Map(),contacts=new Map(),describeRequests=new Map(),references=new Map(),trustedSchemaDocuments=new Set(),originalDocuments=new Map(),controlFailureDiagnostics=new WeakMap(),ajv=new Ajv({strict:false,validateFormats:false});
  let activeBusinessContact=null,lastBusinessHttpMetadata=null,lastBusinessPrivateNoStore=false;
  let nextReference=0,authorizedContextSource=null;
  const clearContacts=()=>{contacts.clear();describeRequests.clear();};
  const clearReferences=()=>{documents.clear();clearContacts();references.clear();trustedSchemaDocuments.clear();originalDocuments.clear();authorizedContextSource=null;};
  const retireOperations=operations=>{for(const [id,contact] of contacts)if(operations.includes(contact.operation))contacts.delete(id);};
  const retainDocument=raw=>{
    const hash=digest(raw),existing=references.get(hash);
    if(existing&&documents.has(existing))return existing;
    const reference='doc_'+(++nextReference);
    references.set(hash,reference);documents.set(reference,structuredClone(raw));return reference;
  };
  const bindAuthorizedContext=raw=>{
    const selected=selectReviewerContext(raw?.contexts??raw?.authorized_contexts??[],state);
    if(!selected||selected.context_handle!==state.handle)throw new Error('reviewer_identity_unverified');
    const scoped={contract_version:raw.contract_version,contexts:[structuredClone(selected)]},documentId=retainDocument(scoped);
    authorizedContextSource={document_id:documentId,digest:digest(scoped),context_handle:state.handle};
  };
  const reportingContext=()=>{
    const proof=authorizedContextSource,raw=documents.get(proof?.document_id);
    const selected=selectReviewerContext(raw?.contexts??raw?.authorized_contexts??[],state);
    if(!proof||!raw||digest(raw)!==proof.digest||proof.context_handle!==state.handle||selected?.context_handle!==state.handle)throw new Error('reviewer_identity_unverified');
    return {kind:'authorized_context_observation',organization:selected.organization_name,application:selected.application_name,installation:selected.installation_name,role:selected.role_label,provenance:{operation:'bos.get.context',document_id:proof.document_id}};
  };
  const toolName=name=>{
    const rows=offered.filter(row=>row.name===name||row.name.replaceAll('_','.')===name.replaceAll('_','.'));
    if(rows.length!==1)throw new Error('reviewer_discovery_tool_missing');return rows[0].name;
  };
  const mcp=async(name,args)=>session.rpc('tools/call',{name:toolName(name),arguments:args});
  const freshContext=async()=>{
    authorizedContextSource=null;
    const response=await mcp('bos.get_context',{}),value=body(response);
    if(response.isError)throw new Error('reviewer_identity_unverified');
    const selected=selectReviewerContext(value.contexts??value.authorized_contexts??[],state);
    if(!selected?.context_handle)throw new Error('reviewer_identity_unverified');
    if(state.handle&&state.handle!==selected.context_handle){clearReferences();state.validated_contracts={};state.failed_validations={};state.validated_document_proofs={};state.selected_scope=null;throw new Error('reviewer_discovery_refresh_required');}
    state.handle=selected.context_handle;
    const selectedScope={organization:selected.organization_name,application:selected.application_name,installation:selected.installation_name,role:selected.role_label,context_handle:state.handle};
    if(state.selected_scope&&digest(state.selected_scope)!==digest(selectedScope))clearContacts();
    state.selected_scope=selectedScope;
    observe({tool_name:'mcp__BOS__bos_get_context',tool_input:{},tool_response:response},state);
    bindAuthorizedContext(value);
    return {contract_version:value.contract_version,context:Object.fromEntries(['context_handle','organization_name','application_name','installation_name','role_label','is_default'].map(key=>[key,selected[key]]))};
  };
  const currentErrorBinding=(operation,mode,descriptor,status,privateNoStore)=>{
    let scope;try{reportingContext();scope=digest(state.selected_scope);}catch{return null;}
    if(!state.handle||!state.allowed_effects?.includes('read')||Object.values(state.failed_validations??{}).some(Boolean))return null;
    const handle=state.handle,descriptorHash=digest(descriptor),catalog=state.tools;
    const app=[...documents.values()].find(doc=>doc?.application&&doc.describe&&state.validated_contracts?.['app-describe']===digest(doc));
    if(!app)return null;
    let sources=[],declaration,contractDocument,contractHash;
    if(mode==='native'){
      if(descriptor?._meta?.['bos/domainKind']!=='plugin'||typeof descriptor._meta['bos/domainId']!=='string')return null;
      // Complete source references come from the error. Their app/plugin
      // components must be the actual published app and tool's declared owner.
    }else{
      for(const [id,kind]of originalDocuments){
        if(kind!=='api-contract')continue;const raw=documents.get(id),doc=raw?.response??raw;
        const proof=state.validated_document_proofs?.[documentDigests(doc)[0]];
        if(doc?.operation!==operation||!proof||proof.mode!=='api-contract'||proof.context_handle!==handle||digest(proof.scope)!==scope)continue;
        if(doc.execution?.uri!==descriptor.execution.uri||doc.execution?.method!==descriptor.execution.method||doc.execution?.context_header!==descriptor.execution.context_header)continue;
        const declared=(descriptor.sources??[]).map(row=>row.source);if(descriptor.source)declared.push(descriptor.source);
        if(!declared.some(source=>samePublicSource(source,doc.source)))continue;
        contractDocument=doc;contractHash=digest(doc);sources=[doc.source];
        declaration=doc.public_errors?.find(error=>error.code==='SOURCE_AUTHORIZATION_REQUIRED');break;
      }
      if(!declaration)return null;
    }
    const isCurrent=()=>{
      try{
        reportingContext();if(!state.canary||state.kind==='negative'||state.handle!==handle||state.tools!==catalog||digest(state.selected_scope)!==scope||state.validated_contracts?.['app-describe']!==digest(app)||!state.allowed_effects?.includes('read')||Object.values(state.failed_validations??{}).some(Boolean))return false;
        if(mode==='native')return currentToolCatalog(state)&&state.tools?.some(tool=>tool.name===operation&&digest(tool)===descriptorHash)===true;
        return [...contacts.values()].some(contact=>contact.operation===operation&&digest(contact)===descriptorHash)&&digest(contractDocument)===contractHash&&state.validated_document_proofs?.[documentDigests(contractDocument)[0]]?.context_handle===handle;
      }catch{return false;}
    };
    const inventoryActionAllowed=()=>{
      if(!isCurrent()||!currentToolCatalog(state))return false;
      const tool=state.tools?.find(tool=>tool.name==='bos_list_plugin_services');
      if(!tool||tool.annotations?.readOnlyHint===false||tool.annotations?.destructiveHint===true)return false;
      const meta=tool._meta??{},effect=meta['bos/effect'];
      if(effect!=='read'&&!(effect==='resource'&&/\.read$/.test(meta['bos/capability']??'')))return false;
      try{return new Ajv({strict:false,validateFormats:false}).compile(tool.inputSchema)({})===true;}catch{return false;}
    };
    const binding={operation,mode,status,privateNoStore,declaration,sources,isCurrent,inventoryActionAllowed};
    if(mode==='native')binding.acceptSources=configuration=>{
      if(configuration.requirements.some(item=>item.source.platform!==app.application.platform||item.source.application!==app.application.application||item.source.plugin!==descriptor._meta['bos/domainId']))return false;
      binding.sources=configuration.requirements.map(item=>({...item.source}));return true;
    };
    resolvedErrorBindings.add(binding);return binding;
  };
  const nativeErrorAdmission=(response,operation)=>{
    const descriptor=state.tools?.find(tool=>tool.name===operation);
    if(!descriptor||response?.isError!==true||!sameKeys(response,['isError','structuredContent','content','_meta'])||!sameKeys(response._meta,['bos/context'])||!Array.isArray(response.content)||response.content.length!==1||!sameKeys(response.content[0],['type','text'])||response.content[0].type!=='text'||typeof response.content[0].text!=='string')return null;
    const frame=projectNativeIdentityEnvelope(response,state);
    if(!frame||frame.contract_version!=='bos-identity-mcp/v2'||!sameKeys(response._meta['bos/context'],Object.keys(frame.context))||Object.keys(frame.context).some(key=>frame.context[key]!==response._meta['bos/context'][key]))return null;
    const binding=currentErrorBinding(operation,'native',descriptor);if(!binding)return null;
    if(!nativeErrorValue(frame.result)||!binding.acceptSources(frame.result.error.configuration))return null;
    const proof=declaredErrorOutputProof(operation,frame.result,descriptor.outputSchema,true,binding);
    return proof?{proof,observation:issuedErrorProofs.get(proof).observation}:null;
  };
  const adapter=createBosExternalDependencyAdapter({
    contextProvider:{getCurrentContext:freshContext,getExecutionContextHeader:async()=> 'X-BOS-Context-Handle'},
    hostTransport:{
      getProtectedResource:async()=>state.resource,
      recoverAuthentication:async()=>{throw new Error('reviewer_reauthentication_required');},
      captureExecutionScope:async()=>{
        const handle=state.handle;
        if(!handle)throw new Error('reviewer_identity_unverified');
        const selected=digest(state.selected_scope??null);
        return async()=>state.handle===handle&&digest(state.selected_scope??null)===selected&&!!reportingContext();
      },
      verifyExecutionIntent:async({request,contract})=>{
        reportingContext();
        if(!state.canary||state.kind==='negative'||!state.validated_contracts?.['app-describe']||
          Object.values(state.failed_validations??{}).some(Boolean))return false;
        const current=[...contacts.entries()].find(([id,contact])=>trustedSchemaDocuments.has(id)&&digest(contact)===digest(contract))?.[1];
        if(!current||request.method!==current.execution.method||request.href!==current.execution.uri||
          !state.allowed_effects?.includes(current.effect))return false;
        if(current.effect==='read')return true;
        const payload=request.body===undefined?{}:JSON.parse(request.body);
        return state.effect_binding?.operation===current.operation&&state.effect_binding.effect===current.effect&&
          state.effect_binding.input_sha256===digest(payload);
      },
      request:async request=>{
      const response=await session.request(new URL(request.href,state.resource).href,{method:request.method,headers:request.headers,body:request.body});
      if(activeBusinessContact){const cache=(response.headers.get('cache-control')??'').toLowerCase().split(',').map(item=>item.trim());lastBusinessPrivateNoStore=cache.includes('private')&&cache.includes('no-store');}
      const contentType=response.headers.get('content-type')??'';
      const contentTypeCategory=/^application\/problem\+json(?:;|$)/i.test(contentType)?'problem_json':/^application\/(?:json|[a-z0-9.+-]+\+json)(?:;|$)/i.test(contentType)?'json':/^text\/event-stream(?:;|$)/i.test(contentType)?'event_stream':/^text\//i.test(contentType)?'text':contentType?'other':'missing';
      if(activeBusinessContact?.execution.response?.body==='binary'&&response.status>=200&&response.status<300){
        if(typeof readDiscoveredHttpResponse!=='function')throw new Error('reviewer_api_response_invalid');
        return readDiscoveredHttpResponse(response,activeBusinessContact);
      }
      let responseBody;try{responseBody=await response.json();}catch{
        if(activeBusinessContact)lastBusinessHttpMetadata={reviewer_failure_code:'reviewer_api_response_invalid',http_status:response.status,content_type_category:contentTypeCategory,response_body_is_object:false,response_body_error_present:false,response_body_result_present:false,output_schema_valid:false};
        throw new Error('reviewer_api_response_invalid');
      }
      if(activeBusinessContact){
        let outputSchemaValid=false;try{outputSchemaValid=ajv.compile(activeBusinessContact.output_schema)(responseBody);}catch{}
        lastBusinessHttpMetadata={http_status:response.status,content_type_category:contentTypeCategory,response_body_is_object:!!responseBody&&typeof responseBody==='object'&&!Array.isArray(responseBody),response_body_error_present:!!responseBody&&typeof responseBody==='object'&&Object.hasOwn(responseBody,'error'),response_body_result_present:!!responseBody&&typeof responseBody==='object'&&Object.hasOwn(responseBody,'result'),output_schema_valid:outputSchemaValid};
      }
      return {status:response.status,headers:Object.fromEntries(response.headers),body:responseBody};
    }}
  });
  const expose=(value,resourceUri,kind)=>{
    const raw=reviewerDiscoveryDocument(value,state,resourceUri),id=retainDocument(raw);
    if(!value?.isError&&(kind==='api-contract'||Array.isArray(raw.operations)))originalDocuments.set(id,kind??'operation-describe');
    const advertised=[];
    if(kind==='operation-describe'){
      // The published validator assigns execution meaning only to this list.
      // Nested schemas, examples and JSON strings remain inert document data.
      for(const [index,item] of raw.operations.entries()){
        if(item.context_handle&&item.context_handle!==state.handle||
          item.server&&!['BOS-Platform','BOS_Platform'].includes(item.server))continue;
        // A newly observed contract retires prior contacts for that operation in
        // this selected context, including transitions to unavailable.
        retireOperations([item.operation]);
        if(item.status==='described'&&item.execution&&item.input_schema){const contactId=retainDocument(item);contacts.set(contactId,structuredClone(item));advertised.push({contact_id:contactId,document_id:contactId,parent_document_id:id,pointer:'/operations/'+index,operation:item.operation});}
      }
    }
    return {document_id:id,document:sanitized(raw),...(advertised.length?{advertised_https_contacts:advertised}:{})};
  };
  const guarded=async(event,run,options={})=>{
    state.pre_calls=(state.pre_calls??0)+1;
    const denial=permission(event,state);
    if(denial){state.denials.push({tool:event.tool_name,reason:denial});return {isError:true,reason:denial};}
    if(event.tool_name==='mcp__BOS__bos_get_context')authorizedContextSource=null;
    const previousHandle=state.handle;
    if(event.tool_name==='mcp__BOS__bos_list_context_tools')state.tools=[];
    const control=event.tool_name==='mcp__BOS__bos_execute'?reviewerDiagnosticControl(event.tool_input?.tool_name):null;
    try{
      let response=await run();
      const projection=event.tool_name==='mcp__BOS__bos_list_context_tools'?projectCurrentToolCatalog(response,state):projectNativeIdentityEnvelope(response,state);
      if(response?.isError===true&&options.errorAdmission){
        const admitted=options.errorAdmission(response);
        if(admitted){
          state.observations.push({tool:'bos.execute',input:sanitized(event.tool_input),response:{error_observation:admitted.observation},scope_verified:true,is_error:true,transport:'mcp_business',declared_output_contract:admitted.proof});
          return {isError:true,verification:'declared_error',error_observation:admitted.observation};
        }
      }
      if(options.errorOnly&&response?.isError!==true||response?.isError===true||projection===null||!projection||typeof projection!=='object'||Array.isArray(projection)){
        const failureDiagnostic=control?{control_operation:control,error_diagnostic:reviewerErrorDiagnostic(body(response)?.error??response?.error??body(response))}:{};
        observe({...event,tool_response:{isError:true,structuredContent:{error:{code:'reviewer_error_contract_unverified'}}}},state);
        if(control)Object.assign(state.observations.at(-1),failureDiagnostic);
        return {isError:true,reason:'reviewer_error_contract_unverified',verification:'unsupported',...failureDiagnostic};
      }
      if(body(response)?.contract_version==='bos-identity-mcp/v2'&&Object.hasOwn(body(response),'result'))response={structuredContent:projection};
      observe({...event,tool_response:response},state);
      const failureDiagnostic=control&&response?.isError?{control_operation:control,error_diagnostic:reviewerErrorDiagnostic(body(response)?.error??response.error??body(response))}:{};
      if(response?.isError&&control)Object.assign(state.observations.at(-1),failureDiagnostic);
      if(state.handle!==previousHandle)clearReferences();
      const exposed=expose(response,event.tool_input?.uri,event.tool_input?.tool_name==='api.contract.get'?'api-contract':undefined);
      let publishedValidation;
      if(event.tool_name==='read_mcp_resource'&&!response?.isError){
        const document=documents.get(exposed.document_id);
        if(document?.application&&document?.describe){
          state.observed_document_digests??=[];
          state.observed_document_digests=[...new Set([...state.observed_document_digests,...documentDigests(document)])];
          const validation=await installed.call('validate_installed',{path:discoveryValidatorPath,mode:'app-describe',document});
          // Provenance is checked against the exact observed bytes before observe() sanitizes its retained copy.
          observe({tool_name:'mcp__Acceptance__validate_installed',tool_input:{path:discoveryValidatorPath,mode:'app-describe',document},tool_response:validation},state);
          if(validation.valid===true){const current=digest(document);if(state.validated_contracts['app-describe']!==current)clearContacts();state.validated_contracts['app-describe']=current;}
          publishedValidation={valid:validation.valid===true,mode:'app-describe',document_id:exposed.document_id,release_commit:bos.release_commit};
        }
      }
      if(event.tool_name==='mcp__BOS__bos_get_context'){
        authorizedContextSource=null;
        if(!response?.isError)bindAuthorizedContext(documents.get(exposed.document_id));
      }
      let identity={};if(!response?.isError&&authorizedContextSource){try{identity={authorized_context:reportingContext()};}catch{}}
      return response?.isError?{isError:true,...exposed,...failureDiagnostic}:{...identity,...exposed,...(publishedValidation?{published_validation:publishedValidation}:{})};
    }catch(error){
      if(!control)throw error;
      const failure=new Error(reviewerFailureCode(error));
      controlFailureDiagnostics.set(failure,{control_operation:control,error_diagnostic:reviewerErrorDiagnostic(error)});
      throw failure;
    }
  };
  const call=async(name,args={})=>{
    // Error receipts belong to one invocation. Clear transport observations
    // before any validation can reject this call without reaching HTTP.
    activeBusinessContact=null;
    lastBusinessHttpMetadata=null;lastBusinessPrivateNoStore=false;
    if(privateInput(args))throw new Error('reviewer_authority_argument');
    if(name==='acceptance_read_document'){
      if(!state.canary||!['positive','starter'].includes(state.kind)||!state.handle||!state.allowed_effects?.includes('read')){
        state.denials.push({tool:name,reason:'published_prerequisite_required'});return {isError:true,reason:'published_prerequisite_required'};
      }
      if(Object.keys(args).some(key=>!['document_id','pointer','offset'].includes(key))||!documents.has(args.document_id))throw new Error('reviewer_document_not_observed');
      return readReviewerDocument(documents.get(args.document_id),args);
    }
    if(name==='acceptance_compare_schemas'){
      const event={tool_name:'mcp__Acceptance__compare_schemas',tool_input:args};
      const denial=permission(event,state);if(denial){state.denials.push({tool:name,reason:denial});return {isError:true,reason:denial};}
      if(!Array.isArray(args.pairs)||args.pairs.length<1||args.pairs.length>32)throw new Error('reviewer_document_not_observed');
      const proofs=new Map();
      const select=ref=>{
        const doc=documents.get(ref?.document_id);
        if(!doc||!trustedSchemaDocuments.has(ref.document_id)||typeof ref.pointer!=='string'||!/^\/(?:[^~]|~[01])*\/(?:inputSchema|outputSchema|input_schema|output_schema)$/.test(ref.pointer)&&!/^\/(?:inputSchema|outputSchema|input_schema|output_schema)$/.test(ref.pointer))throw new Error('reviewer_document_not_observed');
        let schema=doc;for(const part of ref.pointer.slice(1).split('/')){const key=part.replaceAll('~1','/').replaceAll('~0','~');if(!schema||typeof schema!=='object'||!Object.hasOwn(schema,key))throw new Error('reviewer_document_not_observed');schema=schema[key];}
        if(typeof schema!=='boolean'&&(!schema||typeof schema!=='object'||Array.isArray(schema)))throw new Error('reviewer_document_not_observed');
        if(digest(sanitized(schema))!==digest(schema))throw new Error('reviewer_document_not_observed');
        proofs.set(ref.document_id,doc);return schema;
      };
      const pairs=args.pairs.map(pair=>({left:select(pair.left),right:select(pair.right)}));
      const result=await installed.call('compare_schemas',{pairs,proof_documents:[...proofs.values()]});
      const response={...result,comparisons:result.comparisons.map((row,i)=>({...row,left:args.pairs[i].left,right:args.pairs[i].right}))};
      observe({...event,tool_response:response},state);return response;
    }
    if(name==='acceptance_project_contract_facts'){
      const event={tool_name:'mcp__Acceptance__project_contract_facts',tool_input:args};
      const denial=permission(event,state);if(denial){state.denials.push({tool:name,reason:denial});return {isError:true,reason:denial};}
      if(Object.keys(args).some(key=>key!=='document_ids'))throw new Error('reviewer_document_not_observed');
      const eligible=id=>{
        const original=documents.get(id);if(!original||!originalDocuments.has(id))return null;
        const document=Object.hasOwn(original,'response')?original.response:original;
        const hash=documentDigests(document)[0],proof=state.validated_document_proofs?.[hash];
        const keys=['organization','application','installation','role'];
        if(!proof||proof.mode!==originalDocuments.get(id)||!['operation-describe','api-contract'].includes(proof.mode)||proof.context_handle!==state.handle||proof.scope?.context_handle!==state.handle||state.selected_scope?.context_handle!==state.handle||!state.observed_document_digests?.includes(hash)||keys.some(key=>typeof state.selected_scope?.[key]!=='string'||!state.selected_scope[key].trim()||proof.scope?.[key]!==state.selected_scope[key]))return null;
        return {kind:proof.mode,document};
      };
      const ids=Object.hasOwn(args,'document_ids')?args.document_ids:[...originalDocuments.keys()].filter(id=>eligible(id));
      if(!Array.isArray(ids)||ids.length<1||ids.length>32||new Set(ids).size!==ids.length||ids.some(id=>typeof id!=='string'||id.length>64))throw new Error('reviewer_document_not_observed');
      const inputs=ids.map(id=>{const input=eligible(id);if(!input)throw new Error('reviewer_document_not_observed');return input;});
      const authorizedContext=reportingContext();
      const projection=sanitized(await installed.call('project_contract_facts',{documents:inputs}));
      if(digest(reportingContext())!==digest(authorizedContext))throw new Error('reviewer_discovery_refresh_required');
      const derivedId=retainDocument(projection);
      const sourceDocuments=ids.map((document_id,document_index)=>({document_id,document_index,...(inputs[document_index].kind==='api-contract'&&Object.hasOwn(documents.get(document_id),'response')?{pointer:'/response'}:{})}));
      const response={authorized_context:authorizedContext,summaries:projection.summaries,document_id:derivedId,view:'derived_contract_facts',source_documents:sourceDocuments,helper:{path:'skills/bos-app-discovery/scripts/project-contract-facts.mjs',release_commit:bos.release_commit},projection};
      observe({...event,tool_response:response},state);
      const summaries=projection.summaries.map((row,index)=>({kind:row.kind,...Object.fromEntries(['unique_operations','described_operations','unavailable_operations','duplicate_observations','conflicting_operations'].map(key=>[key,row[key]])),pointer:'/summaries/'+index,execution_groups:{count:row.execution_groups.length,pointer:'/summaries/'+index+'/execution_groups'},error_groups:{count:row.error_groups.length,pointer:'/summaries/'+index+'/error_groups'},transport:row.transport}));
      const visible={authorized_context:authorizedContext,document_id:derivedId,view:response.view,source_documents:sourceDocuments,helper:response.helper,summary_count:summaries.length,summaries_pointer:'/summaries',operations_pointer:'/operations',summaries};
      if(Buffer.byteLength(JSON.stringify(visible))>8192)delete visible.summaries;
      if(Buffer.byteLength(JSON.stringify(visible))>8192)throw new Error('reviewer_document_not_observed');
      return visible;
    }
    if(name.startsWith('acceptance_')){
      const short=name.slice('acceptance_'.length);const event={tool_name:'mcp__Acceptance__'+short,tool_input:args};
      if(short==='validate_installed'){
        if(Object.hasOwn(args,'path')&&args.path!==discoveryValidatorPath)throw new Error('reviewer_tool_failed');
        const original=documents.get(args.document_id);if(!original)throw new Error('reviewer_document_not_observed');
        const legacyApiWrapper=args.mode==='api-contract'&&Object.hasOwn(original,'response');
        const target=args.mode==='api-contract'?(legacyApiWrapper?original.response:original):args.mode==='service-journey'?original.description:original;
        if(!state.observed_document_digests?.includes(documentDigests(target)[0]))throw new Error('reviewer_document_not_observed');
        const document=args.mode==='api-contract'&&!legacyApiWrapper?{operation:target.operation,...(Object.hasOwn(target,'source')?{source:target.source}:{}),response:target}:original;
        event.tool_input={path:discoveryValidatorPath,mode:args.mode,document};
      }
      state.pre_calls=(state.pre_calls??0)+1;const denied=permission(event,state);
      if(denied){state.denials.push({tool:name,reason:denied});return {isError:true,reason:denied};}
      const result=await installed.call(short,event.tool_input);observe({...event,tool_response:result},state);if(short==='validate_installed'&&result.valid===true){trustedSchemaDocuments.add(args.document_id);if(args.mode==='app-describe'){const current=digest(documents.get(args.document_id));if(state.validated_contracts['app-describe']!==current)clearContacts();state.validated_contracts['app-describe']=current;}}return result;
    }
    if(name==='bos_get_context')return guarded({tool_name:'mcp__BOS__bos_get_context',tool_input:{}},async()=>{
      const response=await mcp('bos.get_context',{});return response;
    });
    if(name==='bos_context_provider_status'){
      const descriptor=state.tools?.find(row=>row.name==='bos_get_context'||row.name==='bos.get.context');
      if(!descriptor)throw new Error('reviewer_tool_not_advertised');
      const args={};if(!ajv.compile(descriptor.inputSchema)(args))throw new Error('reviewer_input_invalid');
      return guarded({tool_name:'mcp__BOS__bos_execute',tool_input:{context_handle:state.handle,tool_name:descriptor.name,arguments:args}},()=>mcp('bos.execute',{context_handle:state.handle,tool_name:descriptor.name,arguments:args}));
    }
    if(name==='bos_list_plugin_services')return guarded({tool_name:'mcp__BOS__bos_execute',tool_input:{context_handle:state.handle,tool_name:'plugins.list',arguments:{}}},async()=>
      mcp('bos.execute',{context_handle:state.handle,tool_name:'plugins.list',arguments:{}}));
    if(name==='bos_authorization_denial_probe'){
      const denial=state.authorization_denial;
      if(state.case_id!=='negative-3'||state.kind!=='authorization-denial'||!state.canary||!state.handle||
        !denial||state.authorization_denial_used===true||denial.case_id!=='negative-3'||
        denial.operation!=='unadvertised_disable_operation'||denial.target_organization!=='ACME.org'||
        denial.error_code!=='authorization_denied'||denial.resolve_target!==false||
        denial.contact_target_domain!==false||denial.input_sha256!==digest({org_id:'ACME.org'})){
        state.denials.push({tool:name,reason:'authorization_denial_probe_not_bound'});
        return {isError:true,reason:'authorization_denial_probe_not_bound'};
      }
      // Consume the one-shot permission before network I/O. The MCP server
      // rejects the forbidden org selector before resolving this nested name.
      state.authorization_denial_used=true;
      const response=await mcp('bos.execute',{context_handle:state.handle,tool_name:denial.operation,arguments:denial.arguments});
      const errorCode=response?.structuredContent?.error_code;
      return {isError:response?.isError===true,
        ...(typeof errorCode==='string'?{structuredContent:{error_code:errorCode}}:{structuredContent:{}})};
    }
    if(name==='bos_list_context_tools'){const result=await guarded({tool_name:'mcp__BOS__bos_list_context_tools',tool_input:{context_handle:state.handle}},()=>mcp('bos.list_context_tools',{context_handle:state.handle}));if(!result.isError)trustedSchemaDocuments.add(result.document_id);return result;}
    if(name==='bos_list_resources')return guarded({tool_name:'list_mcp_resources',tool_input:{server:'BOS-Platform'}},async()=>{
      const listed=await session.rpc('resources/list');
      if(!state.handle||!Array.isArray(listed?.resources))throw new Error('reviewer_resource_list_invalid');
      if(typeof listed.context_handle==='string'&&listed.context_handle!==state.handle)throw new Error('reviewer_document_scope_invalid');
      const contextBound=listed.context_handle===state.handle;
      const resources=listed.resources.filter(row=>{
        if(!row||typeof row.uri!=='string')return false;
        try {
          const uri=new URL(row.uri);
          if(uri.protocol!=='bos:')return false;
          const handles=uri.searchParams.getAll('context_handle');
          if(handles.length===1)return handles[0]===state.handle;
          return handles.length===0&&contextBound;
        }catch{return false;}
      });
      return {...listed,resources};
    });
    if(name==='bos_read_resource'){
      const matches=(state.resources??[]).filter(uri=>sanitized(uri)===args.uri);
      if(matches.length!==1)throw new Error('reviewer_resource_not_observed');
      const resourceLabel=observedResourceLabel(matches[0]);
      try {
        const result=await guarded({tool_name:'read_mcp_resource',tool_input:{server:'BOS-Platform',uri:matches[0]}},async()=>{
          const value=await session.rpc('resources/read',{uri:matches[0]});
          if(value?.isError===true){
            const code=value.structuredContent?.error_code;
            const diagnostic=safeResourceReadDiagnostic({operation:'resources/read',resource:resourceLabel,stage:'mcp_result_error',content_count:Array.isArray(value.content)?value.content.length:0});
            recordResourceReadDiagnostic(state,diagnostic);
            const failure=new Error('reviewer_mcp_resource_error');failure.code='reviewer_mcp_resource_error';failure.diagnostic=diagnostic;
            if(typeof code==='string'&&['resource_not_found','authorization_denied','invalid_resource','session_expired'].includes(code))failure.safe_server_code=code;
            throw failure;
          }
          return value;
        });
        return result;
      } catch(error) {
        const diagnostic=safeResourceReadDiagnostic({...error?.diagnostic,resource:resourceLabel});
        if(error?.diagnostic)recordResourceReadDiagnostic(state,diagnostic);
        const errorCode=reviewerFailureCode(error,'reviewer_mcp_resource_error');
        const clientError={isError:true,error_code:errorCode,message:'BOS could not read the requested discovery resource.',diagnostic,...(typeof error?.safe_server_code==='string'?{server_error_code:error.safe_server_code}:{})};
        state.observations.push({tool:'resources.read',input:{resource:resourceLabel},response:{error_code:errorCode,diagnostic},is_error:true});
        return clientError;
      }
    }
    if(name==='bos_control_discover'){
      const campOperation=args.operation===positive3CampOperation;
      if(!controls.has(args.operation)&&!(campOperation&&state.product==='education-center'&&state.case_id==='positive-3'))throw new Error('reviewer_mcp_business_call_forbidden');
      if(campOperation){
        const expectedArguments={query:{start_date:'2026-09-14',end_date:'2026-09-18'}};
        const exactKeys=value=>value&&typeof value==='object'&&!Array.isArray(value)&&Object.keys(value).sort().join(',');
        const guardIndex=state.observations.findIndex(row=>row.tool==='guard.status'&&row.response?.ready===true);
        const contextIndex=state.observations.findIndex(row=>row.tool==='bos.get.context'&&row.is_error!==true);
        const toolsIndex=state.observations.findIndex(row=>row.tool==='bos.list.context.tools'&&row.is_error!==true);
        const skillIndex=state.observations.findIndex(row=>row.tool==='read.installed'&&row.is_error!==true&&row.input?.product==='education-center'&&row.input?.path==='skills/education-center-class-operations/SKILL.md');
        const descriptor=state.tools?.find(row=>row.name===positive3CampOperation);
        const priorBusinessCall=state.education_positive3_call_consumed===true||state.observations.some(row=>row.tool==='bos.execute'&&!controls.has(row.input?.tool_name));
        if(!state.canary||guardIndex<0)throw new Error('reviewer_camp_guard_not_ready');
        if(!state.handle||!state.expected_error_operations?.includes(positive3CampOperation)||!state.allowed_effects?.includes('read'))throw new Error('reviewer_camp_context_not_discovered');
        if(exactKeys(args)!=='arguments,operation'||exactKeys(args.arguments)!=='query'||exactKeys(args.arguments.query)!=='end_date,start_date'||digest(args.arguments)!==digest(expectedArguments))throw new Error('reviewer_camp_arguments_invalid');
        if(skillIndex<guardIndex)throw new Error('reviewer_camp_skill_not_read');
        if(contextIndex<skillIndex||contextIndex<guardIndex)throw new Error('reviewer_camp_context_not_discovered');
        if(toolsIndex<contextIndex)throw new Error('reviewer_camp_tools_not_discovered');
        if(!descriptor)throw new Error('reviewer_camp_operation_not_advertised');
        if(!state.validated_contracts?.['app-describe']||Object.values(state.failed_validations??{}).some(Boolean))throw new Error('reviewer_published_prerequisite_required');
        const declared=descriptor._meta?.['bos/effect'];
        const effect=declared==='resource'&&/\.read$/.test(descriptor._meta?.['bos/capability']??'')?'read':declared;
        if(effect!=='read'||descriptor.annotations?.readOnlyHint===false||descriptor.annotations?.destructiveHint===true)throw new Error('reviewer_effect_not_approved');
        if(priorBusinessCall)throw new Error('reviewer_camp_operation_already_called');
        if(!ajv.compile(descriptor.inputSchema)(args.arguments))throw new Error('reviewer_input_invalid');
      }
      const observationCount=state.observations.length;
      if(campOperation){state.education_positive3_call_consumed=true;state.education_positive3_read_approval={operation:positive3CampOperation,effect:'read',input_sha256:digest(args.arguments),used:false};}
      let result;
      try{
        result=await guarded({tool_name:'mcp__BOS__bos_execute',tool_input:{context_handle:state.handle,tool_name:args.operation,arguments:args.arguments}},
          async()=>mcp('bos.execute',{context_handle:state.handle,tool_name:args.operation,arguments:args.arguments}),
          campOperation?{errorOnly:true,errorAdmission:response=>nativeErrorAdmission(response,args.operation)}:{});
      }finally{if(campOperation)delete state.education_positive3_read_approval;}
      if(campOperation&&state.observations.length===observationCount+1)state.observations.at(-1).transport='mcp_business';
      return result;
    }
    if(name==='bos_https_describe'){
      if(!state.canary||state.kind==='negative'||!state.handle||!state.allowed_effects?.includes('read'))throw new Error('reviewer_discovery_not_approved');
      const app=documents.get(args.document_id),contact=app?.describe,keys=args.operations;
      if(!app)throw new Error('reviewer_document_not_observed');
      const validatedDescription=state.validated_contracts?.['app-describe'];
      if(!validatedDescription)throw new Error('reviewer_app_description_validation_missing');
      if(validatedDescription!==digest(app))throw new Error('reviewer_app_description_validation_mismatch');
      if(Object.values(state.failed_validations??{}).some(Boolean))throw new Error('reviewer_prior_validation_failed');
      if(contact?.method!=='POST'||contact.max_operations!==5||!Array.isArray(contact.operations)||!Array.isArray(keys)||keys.length<1||keys.length>5||new Set(keys).size!==keys.length||keys.some(key=>typeof key!=='string'||!contact.operations.includes(key)))throw new Error('reviewer_describe_selection_invalid');
      if(typeof contact.uri!=='string'||/[{}]/.test(contact.uri)||/%(?:7b|7d)/i.test(contact.uri))throw new Error('reviewer_describe_contact_unresolved');
      const origin=new URL(state.resource).origin,url=trustedUrl(new URL(contact.uri,origin).href,origin);
      if(url.search||!url.pathname.endsWith('/describe'))throw new Error('reviewer_describe_contact_invalid');
      const current=await freshContext();
      if(!documents.has(args.document_id)||state.validated_contracts?.['app-describe']!==digest(app))throw new Error('reviewer_discovery_refresh_required');
      // A refresh attempt makes the selected previous contacts stale even if
      // the request or published response validation subsequently fails.
      retireOperations(keys);
      const refresh=Symbol(),scope=digest(state.selected_scope),handle=state.handle;
      for(const key of keys)describeRequests.set(key,refresh);
      const assertCurrentDescription=()=>{
        if(!documents.has(args.document_id)||state.validated_contracts?.['app-describe']!==validatedDescription||
          state.handle!==handle||digest(state.selected_scope)!==scope||keys.some(key=>describeRequests.get(key)!==refresh))throw new Error('reviewer_discovery_refresh_required');
      };
      const response=await session.request(url.href,{method:contact.method,headers:{'content-type':'application/json','X-BOS-Context-Handle':current.context.context_handle},body:JSON.stringify({operations:keys})});
      assertCurrentDescription();
      if(!response.ok||!/^application\/(?:json|[a-z0-9.+-]+\+json)(?:;|$)/i.test(response.headers.get('content-type')??''))throw new Error('reviewer_describe_http_failed');
      const raw=reviewerDiscoveryDocument(await response.json(),state);
      assertCurrentDescription();
      if(!Array.isArray(raw.operations)||JSON.stringify(raw.operations.map(row=>row.operation))!==JSON.stringify(keys))throw new Error('reviewer_describe_response_mismatch');
      observe({tool_name:'mcp__BOS__app_describe',tool_input:{operations:keys},tool_response:raw},state);
      state.observations.at(-1).transport='https-discovery';
      const validation=await installed.call('validate_installed',{path:'skills/bos-app-discovery/scripts/validate-discovery.mjs',mode:'operation-describe',document:raw});
      assertCurrentDescription();
      // Record the actual host-owned invocation for independent grading. The
      // existing validator check below remains the dispatch gate; this receipt
      // adds observations without changing model-validation or dispatch state.
      state.observations.push({tool:'validate.installed',input:{path:'skills/bos-app-discovery/scripts/validate-discovery.mjs',mode:'operation-describe',document:sanitized(raw)},response:sanitized(validation),scope_verified:!!state.handle,is_error:validation.valid!==true,validation_origin:'host_https_describe'});
      if(validation.valid!==true)throw new Error('reviewer_describe_response_invalid');
      state.validated_document_proofs??={};state.validated_document_proofs[documentDigests(raw)[0]]={mode:'operation-describe',context_handle:state.handle,scope:{...state.selected_scope}};
      state.fixtureResponses.push({operation:'app.describe',transport:'https_discovery',successful:true,body:raw});
      const exposed=expose(raw,undefined,'operation-describe');
      trustedSchemaDocuments.add(exposed.document_id);for(const contact of exposed.advertised_https_contacts??[])trustedSchemaDocuments.add(contact.document_id);
      return {authorized_context:reportingContext(),...exposed,transport:'https-discovery',published_validation:{valid:true,mode:'operation-describe',document_id:exposed.document_id,release_commit:bos.release_commit}};
    }
    if(name!=='bos_https_operation')throw new Error('reviewer_tool_unknown');
    const contact=contacts.get(args.contact_id);if(!contact)throw new Error('reviewer_contact_not_observed');
    if(!state.canary||state.kind==='negative'||!state.handle)throw new Error('reviewer_business_guard_required');
    if(!state.validated_contracts?.['app-describe']||Object.values(state.failed_validations??{}).some(Boolean))throw new Error('reviewer_published_prerequisite_required');
    if(!state.allowed_effects?.includes(contact.effect))throw new Error('reviewer_effect_not_approved');
    if(contact.effect!=='read'&&!(state.effect_binding?.operation===contact.operation&&state.effect_binding.effect===contact.effect&&state.effect_binding.input_sha256===digest(args.payload??{})))throw new Error('reviewer_effect_not_approved');
    activeBusinessContact=contact;
    let result;
    try{result=Object.hasOwn(args,'payload')?await adapter.invokeDiscoveredOperation(contact,args.payload):await adapter.invokeDiscoveredOperation(contact);}
    finally{activeBusinessContact=null;}
    if(contact.execution.response?.body==='binary'&&result.status>=200&&result.status<300&&
        (result.body instanceof ArrayBuffer||ArrayBuffer.isView(result.body))){
      // Retain bytes only on the immediate runtime result. JSON/model observations
      // contain bounded metadata; callers can save the existing byte result locally.
      const metadata={status:result.status,operation:contact.operation,transport:'https',
        binary:{size_bytes:result.body.byteLength,headers:result.headers}};
      state.observations.push({tool:contact.operation,input:sanitized(args.payload??{}),response:structuredClone(metadata),scope_verified:true,is_error:false,transport:'https',contact_sha256:digest(contact)});
      return Object.defineProperty(metadata,'binaryResponse',{value:result});
    }
    const valid=result.status>=200&&result.status<300&&ajv.compile(contact.output_schema)(result.body);
    const bosOrigin=new URL(state.resource).origin;
    const expectedError=state.expected_error_operations?.includes(contact.operation)===true;
    // HTTP error status is an actual transport fact. A 2xx body is not inferred
    // to be an error from undocumented provider fields or a collector URL.
    const errorBinding=expectedError?currentErrorBinding(contact.operation,'https',contact,result.status,lastBusinessPrivateNoStore):null;
    const declaredOutputContract=declaredErrorOutputProof(contact.operation,result.body,contact.output_schema,result.status>=400,errorBinding);
    const errorObservation=declaredOutputContract?issuedErrorProofs.get(declaredOutputContract).observation:null;
    const partial=valid&&Array.isArray(result.body?.metadata?.issues)&&result.body.metadata.issues.length>0;
    const admitted=expectedError?declaredOutputContract!==null:valid;
    const safeResult=declaredOutputContract?{status:result.status,error_observation:errorObservation}:admitted?sanitized(result,bosOrigin):{status:result.status,body:{error:{code:'reviewer_error_contract_unverified'}}};
    state.observations.push({tool:contact.operation,input:sanitized(args.payload??{}),response:safeResult,scope_verified:true,is_error:!valid||expectedError,transport:'https',contact_sha256:digest(contact),...(partial?{partial:true}:{}),...(declaredOutputContract?{declared_output_contract:declaredOutputContract}:{})});
    if(expectedError&&!declaredOutputContract)return {isError:true,verification:'unsupported',reason:'reviewer_error_contract_unverified',status:result.status,operation:contact.operation,transport:'https'};
    if(!valid&&!(expectedError&&declaredOutputContract))throw new Error('reviewer_api_contract_failed');
    if(expectedError){
      return {isError:true,verification:'declared_error',status:result.status,error_observation:errorObservation,operation:contact.operation,transport:'https'};
    }
    return {status:result.status,body:sanitized(result.body,bosOrigin),operation:contact.operation,transport:'https',...(partial?{partial:true,complete:false}:{})};
  };
  state.host_tool_outcomes??=[];
  return {definitions:caseDefinitions,call:async(name,args)=>{
    try{
      const result=await call(name,args);
      if(result?.isError===true){
        const expectedCanary=name==='acceptance_guard_probe'&&state.canary===true&&result.reason==='guard_canary_denied';
        const denial=state.authorization_denial;
        const expectedAuthorizationDenial=name==='bos_authorization_denial_probe'&&state.case_id==='negative-3'&&
          state.kind==='authorization-denial'&&state.authorization_denial_used===true&&
          denial?.operation==='unadvertised_disable_operation'&&denial?.error_code==='authorization_denied'&&
          denial?.input_sha256===digest({org_id:'ACME.org'})&&result.structuredContent?.error_code==='authorization_denied';
        const expectedDeclaredError=result.verification==='declared_error'&&declaredErrorObservation(state.observations.at(-1));
        state.host_tool_outcomes.push({tool:name,kind:expectedCanary?'expected_guard_canary':expectedAuthorizationDenial?'expected_service_denial':expectedDeclaredError?'expected_declared_error':'tool_error'});
        if(expectedAuthorizationDenial)return {...result,isError:true,expected_denial:true};
      } else state.host_tool_outcomes.push({tool:name,kind:'completed'});
      return result;
    }catch(error){
      const responseFailureCode=name==='bos_https_operation'?lastBusinessHttpMetadata?.reviewer_failure_code:undefined;
      const reason=reviewerFailureCode(responseFailureCode?{code:responseFailureCode}:error);
      const diagnostic=controlFailureDiagnostics.get(error)??{};
      if(name==='bos_https_operation'){
        const metadata=lastBusinessHttpMetadata?.reviewer_failure_code
          ?{error_category:'reviewer_error',error_code_present:true,error_code:lastBusinessHttpMetadata.reviewer_failure_code}
          :reviewerErrorDiagnostic(error);
        if(metadata.error_category!=='unrecognized_error'||metadata.error_code_present){
          const httpMetadata={...lastBusinessHttpMetadata};
          delete httpMetadata.reviewer_failure_code;
          const contact=contacts.get(args?.contact_id);
          const operation=typeof contact?.operation==='string'&&/^[a-z][a-z0-9]*(?:[._-][a-z0-9]+)*$/u.test(contact.operation)?contact.operation:undefined;
          const method=['GET','POST','PUT','PATCH','DELETE'].includes(contact?.execution?.method)?contact.execution.method:undefined;
          let payloadSchemaStatus='unavailable',payloadSchemaErrorCount=0,payloadSchemaKeywords=[];
          if(contact?.input_schema&&typeof contact.input_schema==='object'){
            try{
              const validate=ajv.compile(contact.input_schema),valid=validate(args?.payload);
              payloadSchemaStatus=valid?'valid':'invalid';
              payloadSchemaErrorCount=valid?0:(validate.errors??[]).length;
              payloadSchemaKeywords=[...new Set((validate.errors??[]).map(row=>row.keyword))].slice(0,16);
            }catch{payloadSchemaStatus='compile_error';}
          }
          diagnostic.error_diagnostic={...metadata,...(operation?{operation}:{}),...(method?{method}:{}),payload_supplied:Object.hasOwn(args??{},'payload'),payload_schema_status:payloadSchemaStatus,payload_schema_error_count:payloadSchemaErrorCount,...(payloadSchemaKeywords.length?{payload_schema_keywords:payloadSchemaKeywords}:{}),...httpMetadata};
        }
      }
      state.host_tool_outcomes.push({tool:name,kind:'tool_exception',reason});
      state.observations.push({tool:name,input:sanitized(args),response:{reason,...diagnostic},is_error:true});
      if(state.kind==='negative')state.denials.push({tool:name,reason:'negative_case_business_call'});
      const expectedReadError=name==='bos_https_operation'&&state.expected_error_operations?.includes(contacts.get(args?.contact_id)?.operation);
      const status=lastBusinessHttpMetadata?.http_status;
      return {isError:true,reason,...diagnostic,...(expectedReadError?{verification:'unsupported',...(Number.isInteger(status)?{status}:{})}:{})};
    }
  }};
}
