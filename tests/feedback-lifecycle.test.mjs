import test from "node:test";
import assert from "node:assert/strict";
import {isDeepStrictEqual} from "node:util";
import {observeFeedback, feedbackRecovery, prepareFeedbackMutation, feedbackCommentPayload}
  from "../source/platform/submit-feedback/scripts/feedback-lifecycle.mjs";
import {createBosExternalDependencyAdapter}
  from "../source/platform/bos-external-dependency-adapter/scripts/external-dependency-adapter.mjs";
import {syntheticOperationDescribe} from "./helpers/synthetic-bos-discovery-service.mjs";

const feedbackId = "FB-2099-000001";
const member = "00000000-0000-4000-8000-000000000001";
const parent = "00000000-0000-4000-8000-000000000002";
const child = "00000000-0000-4000-8000-000000000003";
const statuses = ["open", "acknowledged", "in_progress", "resolved", "verified", "closed", "reopened", "wontfix"];
const closed = properties => ({$schema: "https://json-schema.org/draft/2020-12/schema", type: "object",
  properties, required: Object.keys(properties), additionalProperties: false, "x-bos-fields": []});
const text = {type: "string", minLength: 1};
const statusSchema = {enum: statuses};
const recordSchema = {type: "object", properties: {feedback_id: text, status: statusSchema,
  history: {type: "array", items: {type: "object"}}, comments: {type: "array", items: {type: "object"}},
  assigned_to: {type: ["string", "null"]}, attachments: {type: "array", items: {type: "object"}}},
  required: ["feedback_id", "status"], additionalProperties: false};
function contact(operation, input, effect = "write") {
  const value = structuredClone(syntheticOperationDescribe().operations[0]);
  Object.assign(value, {operation, effect, input_schema: input,
    output_schema: closed({result: recordSchema, media: {type: "array", items: {type: "object"}}})});
  Object.assign(value.execution, {method: "POST", uri: `/bos/apps/lead-director/api/v1/organizations/synthetic/feedback/${encodeURIComponent(operation)}`});
  return value;
}
const readContact = contact("fixture.feedback.read", closed({feedback_id: text}), "read");
const resolveContact = contact("feedback.resolve", closed({feedback_id: text, expected_status: statusSchema}));
const updateContact = contact("fixture.feedback.update", closed({feedback_id: text, expected_status: statusSchema, status: statusSchema}));
const triageContact = contact("fixture.feedback.triage", closed({feedback_id: text, expected_status: statusSchema,
  status: statusSchema, assigned_to: {type: ["string", "null"]}}));
const commentContact = contact("fixture.feedback.comment", closed({feedback_id: text,
  body: {type: "string", minLength: 1, maxLength: 4000}, parent_comment_id: {type: "string", format: "uuid"}}));
commentContact.input_schema.required = ["feedback_id", "body"];
const reply = record => ({status: 200, headers: {}, body: {result: {feedback_id: feedbackId, history: [], comments: [], ...record}, media: []}});
function client(record, {authorized = true, media = [], response,
  trustedContacts = [readContact, resolveContact, updateContact, triageContact]} = {}) {
  const requests = [];
  const hostTransport = {
    request: async request => {
      requests.push(structuredClone(request));
      const value = response ? structuredClone(response) : reply(record);
      if (value.body?.media) value.body.media = structuredClone(media);
      return value;
    },
    recoverAuthentication: async () => {throw new Error("Unexpected authentication recovery");},
    getProtectedResource: async () => "https://dfsm.ai/mcp/apps/bos/platform",
    captureExecutionScope: async () => async () => true,
    verifyExecutionIntent: async ({contract}) => {
      const trusted = trustedContacts.find(contact => contact.operation === contract.operation);
      return isDeepStrictEqual(contract, trusted) && (trusted.effect === "read" || authorized);
    }
  };
  const adapter = createBosExternalDependencyAdapter({hostTransport, contextProvider: {
    getCurrentContext: async () => ({contract_version: "bos-identity-mcp/v2", context: {
      context_handle: `bos_ctx_v2_${"a".repeat(64)}`, organization_name: "Example Organization",
      application_name: "Lead Director", installation_name: "Primary", role_label: "Operator", is_default: true}}),
    getExecutionContextHeader: async () => "X-BOS-Context-Handle"}});
  return {adapter, requests};
}
const prepare = (f, mutationContact, changes = {}, overrides = {}) => prepareFeedbackMutation({
  adapter: f.adapter, readContact, readOperation: readContact.operation, mutationContact,
  operation: mutationContact?.operation, feedbackId, changes, ...overrides});
const observe = (response, current = readContact, overrides = {}) => observeFeedback(response,
  {contact: current, operation: current.operation, feedbackId, ...overrides});

test("preparation binds one fresh read and validates declared input without performing a mutation", async () => {
  const f = client({status: "open"});
  const prepared = await prepare(f, updateContact, {status: "in_progress"});
  assert.deepEqual(prepared.payload, {feedback_id: feedbackId, expected_status: "open", status: "in_progress"});
  assert.equal(f.requests.length, 1);
  assert.deepEqual(JSON.parse(f.requests[0].body), {feedback_id: feedbackId});
  assert.equal(f.requests[0].headers["X-BOS-Context-Handle"], `bos_ctx_v2_${"a".repeat(64)}`);
  await f.adapter.invokeDiscoveredOperation(updateContact, prepared.payload);
  assert.equal(f.requests.length, 2);
});

test("a declared schema can admit a status absent from historical client vocabulary", async () => {
  const current = structuredClone(updateContact);
  current.input_schema.properties.status = {const: "ready_synthetic"};
  const f = client({status: "open"}, {trustedContacts: [readContact, current]});
  assert.equal((await prepare(f, current, {status: "ready_synthetic"})).payload.status, "ready_synthetic");
  await assert.rejects(prepare(f, current, {status: "closed"}), /current schema/);
  assert.equal(f.requests.length, 2);
});

test("current schema controls assignment and same-state previews while server authorization controls writes", async () => {
  const f = client({status: "acknowledged", assigned_to: null}, {authorized: false});
  assert.equal((await prepare(f, triageContact, {status: "acknowledged", assigned_to: member})).payload.assigned_to, member);
  assert.equal((await prepare(f, triageContact, {status: "acknowledged", assigned_to: null})).payload.assigned_to, null);
  await assert.rejects(prepare(f, updateContact, {status: "acknowledged", assigned_to: member}), /current schema/);
  const preview = await prepare(f, updateContact, {status: "resolved"});
  await assert.rejects(f.adapter.invokeDiscoveredOperation(updateContact, preview.payload), /review|intent/i);
  assert.equal(f.requests.length, 4);
});

test("completion input and response follow the exact current operation without a closed-status gate", async () => {
  const f = client({status: "open"});
  assert.deepEqual((await prepare(f, resolveContact)).payload, {feedback_id: feedbackId, expected_status: "open"});
  await assert.rejects(prepare(f, resolveContact, {status: "closed"}), /current schema/);
  const declared = structuredClone(resolveContact);
  declared.output_schema.properties.result.properties.status = {const: "in_progress"};
  const value = observe(reply({status: "in_progress"}), declared);
  assert.equal(value.operation, "feedback.resolve");
  assert.equal(value.status, "in_progress");
  assert.equal(value.next, "feedback_observed");
  assert.equal(Object.hasOwn(value, "reporter_satisfied"), false);
  assert.throws(() => observe(reply({status: "closed"}), declared), /current schema/);
});

test("missing, invalid and mismatched current contracts fail before transport", async () => {
  for (const field of ["input_schema", "output_schema"]) {
    for (const value of [undefined, {...closed({}), properties: {bad: {type: "invalid_type"}}}]) {
      const current = structuredClone(updateContact); current[field] = value;
      const f = client({status: "open"});
      await assert.rejects(prepare(f, current, {status: "resolved"}), /schema|contract/);
      assert.equal(f.requests.length, 0);
    }
  }
  const f = client({status: "open"});
  await assert.rejects(prepare(f, updateContact, {status: "resolved"}, {operation: "other.update"}), /exact current/);
  await assert.rejects(prepare(f, updateContact, {}, {readOperation: "other.read"}), /exact current/);
  assert.deepEqual(await prepare(f, null), {next: "capability_unavailable"});
  assert.equal(f.requests.length, 0);
});

test("selected identity and expected state cannot come from caller changes or foreign reads", async () => {
  const f = client({feedback_id: "FB-2099-000002", status: "open"});
  await assert.rejects(prepare(f, updateContact, {status: "resolved"}), /selected record/);
  for (const changes of [{feedback_id: "foreign"}, {expected_status: "closed"}]) {
    await assert.rejects(prepare(f, updateContact, changes), /fresh read supplies/);
  }
  assert.equal(f.requests.length, 1);
  const current = client({status: "undeclared"});
  await assert.rejects(prepare(current, updateContact, {status: "resolved"}), /current schema/);
  assert.equal(current.requests.length, 1);
});

test("malformed responses and unrelated operation receipts never become completion", () => {
  for (const response of [reply({status: "undeclared"}), {status: 200, body: {result: {feedback_id: feedbackId}}},
    {status: 202, body: reply({status: "open"}).body}, reply({feedback_id: "foreign", status: "open"})]) {
    assert.throws(() => observe(response, resolveContact), /schema|successful|selected record/);
  }
  assert.throws(() => observe(reply({status: "open"}), readContact, {operation: "feedback.resolve"}), /exact current/);
});

test("unordered historical confirmation remains an attributed observation of history", () => {
  const history = [{event_id: parent, status: "closed", resolution: "reporter_confirmed", occurred_at: "2099-01-01T00:00:00Z"},
    {event_id: child, status: "reopened", occurred_at: "2099-01-01T00:00:00Z"}];
  for (const events of [history, [...history].reverse()]) {
    const value = observe(reply({status: "reopened", history: events}));
    assert.equal(value.operation, readContact.operation);
    assert.equal(value.next, "feedback_observed");
    assert.equal(Object.hasOwn(value, "resolution"), false);
    assert.deepEqual(value.historicalReporterConfirmations, [{event_id: parent, occurred_at: history[0].occurred_at}]);
  }
});

test("conflict, denial and uncertain outcomes preserve no-replay with no scope switch", async () => {
  const conflict = {status: 409, body: {error: {code: "conflict", message: "State changed", retryable: false, correlation_id: "synthetic-conflict", details: []}}};
  const f = client({}, {response: conflict});
  assert.deepEqual(await prepare(f, updateContact, {status: "resolved"}), {next: "refresh_feedback", replay: false, code: "conflict"});
  const denied = client({}, {response: {status: 403, body: {error: {code: "authorization_denied", message: "Denied", retryable: false, correlation_id: "synthetic-denial", details: []}}}});
  assert.deepEqual(await prepare(denied, updateContact, {status: "resolved"}), {next: "report_error", replay: false, code: "authorization_denied"});
  assert.equal(f.requests.length, 1); assert.equal(denied.requests.length, 1);
  assert.deepEqual(feedbackRecovery(undefined, {uncertain: true}), {next: "read_feedback_before_deciding", replay: false});
  assert.deepEqual(feedbackRecovery({status: 409, body: {error: {reason: "feedback_status_conflict"}}}), {next: "report_error", replay: false});
});

test("comment payloads use current schema and an existing same-record reply parent", () => {
  const record = {feedback_id: feedbackId, comments: [{event_id: parent}, {event_id: child, parent_comment_id: parent}]};
  const options = {record, contact: commentContact, operation: commentContact.operation, body: "<script>Inert text</script>"};
  assert.equal(feedbackCommentPayload({...options, parentCommentId: child}).parent_comment_id, child);
  assert.throws(() => feedbackCommentPayload({...options, parentCommentId: member}), /this feedback/);
  assert.throws(() => feedbackCommentPayload({...options, parentCommentId: "invented"}), /this feedback/);
  assert.equal(feedbackCommentPayload({...options, body: "😀".repeat(4000)}).body.length, 8000);
  assert.throws(() => feedbackCommentPayload({...options, body: "a".repeat(4001)}), /current schema/);
  const flat = structuredClone(commentContact); delete flat.input_schema.properties.parent_comment_id;
  assert.throws(() => feedbackCommentPayload({...options, contact: flat, parentCommentId: child}), /current schema/);
});

test("current attachment schemas preserve image and video bounds and sanitized media", async () => {
  const image = contact("fixture.feedback.submit", closed({attachments: {type: "array", maxItems: 5, items: closed({
    mime_type: {enum: ["image/png", "image/jpeg", "image/webp"]}, data_base64: {type: "string", maxLength: 6990508}, sanitized: {const: true}})}}));
  const video = structuredClone(image); video.input_schema.properties.attachments.items.properties.mime_type.enum.push("video/mp4", "video/webm");
  const attachment = {mime_type: "image/png", data_base64: "c3ludGhldGlj", sanitized: true};
  const trustedContacts = [image]; const f = client({status: "open"}, {trustedContacts});
  await f.adapter.invokeDiscoveredOperation(image, {attachments: [attachment]});
  await assert.rejects(f.adapter.invokeDiscoveredOperation(image, {attachments: [{...attachment, mime_type: "video/mp4"}]}), /schema|payload/i);
  trustedContacts.splice(0, 1, video);
  await f.adapter.invokeDiscoveredOperation(video, {attachments: [{...attachment, mime_type: "video/mp4"}]});
  await assert.rejects(f.adapter.invokeDiscoveredOperation(video, {attachments: [{...attachment, sanitized: false}]}), /schema|payload/i);
  await assert.rejects(f.adapter.invokeDiscoveredOperation(video, {attachments: Array(6).fill(attachment)}), /schema|payload/i);
  assert.equal(f.requests.length, 2);
});

test("media stays at its returned top level and never enters lifecycle summaries", async () => {
  const media = [{attachment_id: "synthetic-video", mime_type: "video/mp4", data_base64: "c3ludGhldGlj"}];
  const f = client({status: "open", attachments: [{attachment_id: "synthetic-video", mime_type: "video/mp4"}]}, {media});
  const response = await f.adapter.invokeDiscoveredOperation(readContact, {feedback_id: feedbackId});
  assert.deepEqual(response.body.media, media);
  const summary = observe(response);
  assert.equal(Object.hasOwn(summary, "media"), false);
  assert.equal(JSON.stringify(summary).includes("c3ludGhldGlj"), false);
});
