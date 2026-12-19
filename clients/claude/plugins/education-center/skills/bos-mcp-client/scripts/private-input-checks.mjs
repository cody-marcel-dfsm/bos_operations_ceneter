// Pure consistency checks on previously validated, in-memory MCP results.
// No discovery, assurance, tool invocation, persistence or credential access.
const create = "bos_create_provider_credential_input";
const resource = "ui://bos/provider-credential-input.html";
const exact = (obj, keys) => Boolean(obj && typeof obj === "object" && !Array.isArray(obj) &&
  Object.keys(obj).length === keys.length && keys.every(key => Object.hasOwn(obj, key)));
const ref = (value, kind) => typeof value === "string" &&
  new RegExp(`^bos_cfg_${kind}_[A-Za-z0-9_-]{64}$`).test(value);
const current = (expires, now) => typeof expires === "string" && Date.parse(expires) > now;
function action(value, name, operation) {
  return exact(value, ["tool_name", "arguments"]) && value.tool_name === name &&
    exact(value.arguments, ["operation_ref"]) && value.arguments.operation_ref === operation;
}

// Only consume a host-supplied live negotiation for the selected connection.
// A match indicates declared rendering support, never enrollment or privacy.
export function declaresAppRendering(params) {
  const types = params?.capabilities?.extensions?.["io.modelcontextprotocol/ui"]?.mimeTypes;
  return Array.isArray(types) && types.every(type => typeof type === "string") &&
    types.includes("text/html;profile=mcp-app");
}

// URI matching alone never establishes host or grant eligibility.
export function matchingAdvertisements(direct, scoped) {
  return [direct, scoped].every(tool => tool?.name === create &&
    tool._meta?.ui?.resourceUri === resource);
}

export function matchesPrivateDescriptor(value) {
  return exact(value, ["method", "uri", "context_header", "private_tool", "visibility",
    "secret_field", "fields", "profile"]) && value.method === "POST" &&
    value.uri === "/api/v1/plugin-configuration/provider/input/submit" &&
    value.context_header === "X-BOS-Context-Handle" &&
    value.private_tool === "bos_submit_provider_credential_input" &&
    Array.isArray(value.visibility) && value.visibility.length === 1 && value.visibility[0] === "app" &&
    value.secret_field === "secret_value" && Array.isArray(value.fields) && value.fields.length === 2 &&
    value.fields[0] === "submission_ref" && value.fields[1] === "secret_value" &&
    exact(value.profile, ["encoding", "value_schema"]) && ["text", "json"].includes(value.profile.encoding) &&
    Boolean(value.profile.value_schema && typeof value.profile.value_schema === "object" &&
      !Array.isArray(value.profile.value_schema));
}

export function matchesCreation(receipt, now) {
  return exact(receipt, ["status", "operation_ref", "submission_ref", "expires_at", "secure_input", "state_action"]) &&
    receipt.status === "awaiting_input" && ref(receipt.operation_ref, "op") &&
    ref(receipt.submission_ref, "submission") && current(receipt.expires_at, now) &&
    matchesPrivateDescriptor(receipt.secure_input) &&
    action(receipt.state_action, "bos_get_provider_configuration_status", receipt.operation_ref);
}

// Compare the original authenticated invocation with the current selection.
// Only use the status response correlated by the host to that invocation.
export function matchesReady(original, selected, status, now) {
  if (!exact(original, ["context_handle", "dependency_token", "receipt"]) ||
      !exact(selected, ["context_handle", "dependency_token"]) ||
      !matchesCreation(original.receipt, now) || !ref(original.dependency_token, "dep") ||
      typeof original.context_handle !== "string" || !original.context_handle ||
      original.context_handle !== selected.context_handle ||
      original.dependency_token !== selected.dependency_token) return false;
  const { operation_ref, expires_at } = original.receipt;
  return exact(status, ["status", "operation_ref", "phase", "expires_at", "credential_input_ref",
    "state_action", "resume_action", "requirements", "connection", "submission_ref", "secure_input"]) &&
    status.status === "input_ready" && ["staged", "verified"].includes(status.phase) &&
    status.operation_ref === operation_ref && status.expires_at === expires_at &&
    status.connection === null && status.submission_ref === null && status.secure_input === null &&
    Array.isArray(status.requirements) && !status.requirements.length &&
    ref(status.credential_input_ref, "input") &&
    action(status.state_action, "bos_get_provider_configuration_status", operation_ref) &&
    action(status.resume_action, "bos_resume_provider_configuration", operation_ref);
}

export function matchesSetter(schema, direct) {
  const keys = ["dependency_token", "credential_input_ref", "configuration_authority_confirmed"];
  if (direct) keys.push("context_handle");
  const props = schema?.properties;
  return typeof direct === "boolean" && schema?.type === "object" && schema.additionalProperties === false &&
    exact(props, keys) && Array.isArray(schema.required) && schema.required.length === keys.length &&
    keys.every(key => schema.required.includes(key)) &&
    (!direct || props.context_handle?.type === "string") &&
    props.dependency_token?.type === "string" &&
    props.dependency_token.pattern === "^bos_cfg_dep_[A-Za-z0-9_-]{64}$" &&
    props.credential_input_ref?.type === "string" &&
    props.credential_input_ref.pattern === "^bos_cfg_input_[A-Za-z0-9_-]{64}$" &&
    props.configuration_authority_confirmed?.type === "boolean" &&
    props.configuration_authority_confirmed.const === true;
}
