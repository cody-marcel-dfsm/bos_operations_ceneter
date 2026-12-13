// Preview and observation consume the current contract. BOS decides permission,
// transitions and completion; this helper neither executes nor grants a mutation.
import Ajv2020 from "../../bos-workflow-orchestrator/scripts/vendor/ajv2020.bundle.mjs";
import {validateDiscoveredOperation, validatePayload as validateInputPayload}
  from "../../bos-external-dependency-adapter/scripts/external-dependency-adapter.mjs";

const identifier = value => typeof value === "string" && value.length > 0 && value.length <= 512 &&
  !/[\p{Cc}\p{Cf}]/u.test(value);
const uuid = value => typeof value === "string" &&
  /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/iu.test(value);
const object = value => value !== null && typeof value === "object" && !Array.isArray(value);

function currentContract(contact, operation, effect) {
  if (!identifier(operation) || contact?.operation !== operation || contact.effect !== effect ||
      contact.execution?.method !== "POST") {
    throw new TypeError("Use the exact current discovered feedback operation contract.");
  }
  // The adapter's canonical descriptor validator performs the same structural
  // and URI checks for preview and actual execution. Placeholder data is used
  // only to compile the contact; its real input is validated separately below.
  const {contact: snapshot} = validateDiscoveredOperation(contact, true, {});
  const ajv = new Ajv2020({allErrors: true, strict: false, validateFormats: false});
  let input, output;
  try {
    input = ajv.compile(snapshot.input_schema);
    output = ajv.compile(snapshot.output_schema);
  } catch {
    throw new TypeError("The current feedback input/output schema is invalid.");
  }
  return {contact: snapshot, input, output};
}
function requireSchema(validate, value, label) {
  if (!validate(value)) throw new TypeError(`Feedback ${label} does not match the current schema.`);
}
function requireInput(checked, value, label) {
  requireSchema(checked.input, value, label);
  validateInputPayload(value, checked.contact.input_schema);
}
function detail(response, checked, feedbackId) {
  if (response?.status !== 200) throw new TypeError("A successful current feedback response is required.");
  requireSchema(checked.output, response.body, "response");
  const record = response.body?.result;
  if (!object(record) || record.feedback_id !== feedbackId || !identifier(record.status)) {
    throw new TypeError("The feedback response changed the selected record or lacks its current state.");
  }
  return record;
}

export function observeFeedback(response, {contact, operation, feedbackId} = {}) {
  if (!identifier(feedbackId)) throw new TypeError("Select one current feedback record.");
  const checked = currentContract(contact, operation, contact?.effect);
  const record = detail(response, checked, feedbackId);
  const historicalReporterConfirmations = (Array.isArray(record.history) ? record.history : [])
    .filter(event => event?.resolution === "reporter_confirmed")
    .map(event => ({event_id: event.event_id, occurred_at: event.occurred_at}));
  // An exact operation and validated receipt are observations. Their current
  // declared semantics determine completion; a status or historical event alone
  // never labels reporter satisfaction or creates a second lifecycle.
  return {next: "feedback_observed", operation: checked.contact.operation,
    feedback_id: record.feedback_id, status: record.status, historicalReporterConfirmations};
}

export function feedbackRecovery(response, {uncertain = false} = {}) {
  if (uncertain) return {next: "read_feedback_before_deciding", replay: false};
  const code = response?.body?.error?.code;
  if (response?.status === 409 && code === "conflict") {
    return {next: "refresh_feedback", replay: false, code};
  }
  return {next: "report_error", replay: false, ...(typeof code === "string" ? {code} : {})};
}

export async function prepareFeedbackMutation({adapter, readContact, readOperation,
  mutationContact, operation, feedbackId, changes = {}}) {
  if (!identifier(feedbackId) || !object(changes) ||
      Object.hasOwn(changes, "feedback_id") || Object.hasOwn(changes, "expected_status")) {
    throw new TypeError("Select one feedback record; its fresh read supplies identity and expected state.");
  }
  if (!mutationContact) return {next: "capability_unavailable"};
  if (typeof adapter?.invokeDiscoveredOperation !== "function") {
    throw new TypeError("An uncached read through the existing BOS adapter is required.");
  }
  const read = currentContract(readContact, readOperation, "read");
  const mutation = currentContract(mutationContact, operation, "write");
  const readPayload = {feedback_id: feedbackId};
  requireInput(read, readPayload, "read input");
  const response = await adapter.invokeDiscoveredOperation(read.contact, readPayload);
  if (response.status !== 200) return feedbackRecovery(response);
  const record = detail(response, read, feedbackId);
  const payload = {feedback_id: feedbackId, expected_status: record.status, ...structuredClone(changes)};
  requireInput(mutation, payload, "mutation input");
  return {next: "review_feedback_change", operation: mutation.contact.operation, payload};
}

export function feedbackCommentPayload({record, contact, operation, body, parentCommentId}) {
  if (!object(record) || !identifier(record.feedback_id) || typeof body !== "string") {
    throw new TypeError("Use one feedback record and a plain-text comment.");
  }
  const checked = currentContract(contact, operation, "write");
  const payload = {feedback_id: record.feedback_id, body};
  if (parentCommentId !== undefined) {
    if (!uuid(parentCommentId) || !Array.isArray(record.comments) ||
        !record.comments.some(comment => comment.event_id === parentCommentId)) {
      throw new TypeError("Select the parent comment from this feedback record's fresh discussion.");
    }
    payload.parent_comment_id = parentCommentId;
  }
  requireInput(checked, payload, "comment input");
  return payload;
}
