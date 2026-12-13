# BOS Feedback Client Contract

Use `bos_submit_feedback` through the package's static
`POST /mcp/apps/bos/platform` connection with the
host-supported BOS identity proof: OAuth or Muse's private identity API key.
Both use current selected-context authorization. Both route segments are immutable
human-readable package configuration; the client never derives them from an
installation ID or customer setting. Use the current advertised context boundary
and preserve each currently advertised operation's exact argument shape.
Execution authority fields never appear in the business request body; the client
never falls back to an unnamed endpoint. BOS validates the identity and current
selected organization, installation, eligible role, permissions and consent.

## Current capability discovery

Read the exact signed `bos-feedback-contract` resource advertised by the current
authenticated context catalog or resource listing. Follow its HTTPS Describe
contact and copy the authorized operation schemas, effects, limits and exact
POST contacts. Preserve the existing bearer/context boundary; business bodies
contain no actor, organization or execution-context selectors.

Use the currently advertised native feedback tools or exact discovered HTTPS
contact through the existing authenticated adapter. Replies, video and reporter
completion depend on current schemas and declared operation semantics. Resource
metadata adds no callable tool; preserve the host envelope and server denial.

## User authorization

An explicit send, submit, record or report-session request authorizes one
sanitized feedback submission without another confirmation. Authorized task or
repair work also covers necessary in-scope discovered-bug reports, evidence
continuations and links, and discussion follow-ups. Clarify material missing
scope, target or input, or a genuinely new action outside that authorization.
An unsolicited idea or complaint alone supplies no authority to submit unrelated
data. Preserve current selected-context and operation authorization, media
inspection, minimization, uncertain-result no-replay and reporter-completion
rules for every authorized action.

## Current submission schema

Read required fields, enums and bounds from the current exact tool or operation
schema. Common fields include `category`, `severity`, `target`, `title` and
`message`; select only declared target selectors and plain-text values. Current
schemas govern supported categories, media types and optional reply fields.

## Optional fields

- `related_targets`: up to 20 target objects for affected package surfaces
- `expected_behavior`, `actual_behavior`, `reproduction_summary`: up to 4000
  characters each
- `client_context`: allowlisted `client_name`, `client_version`, `platform`,
  and sanitized `correlation_id`
- `session_context` for `report session`:
  - `trigger`: exactly `report-session`
  - `session_goal`: required, up to 2000 characters
  - `observed_behavior`: up to 4000 characters
  - `edits_summary`: up to 6000 characters
  - `validation_summary`: up to 2000 characters
  - `unresolved_items`: up to 4000 characters

Unknown properties are invalid. Text fields remain plain text.

- `attachments`: up to five sanitized media files. Each object contains only `mime_type`
  (`image/png`, `image/jpeg`, `image/webp`, and, when declared, `video/mp4` or
  `video/webm`), `data_base64` (strict standard
  base64, at most 6,990,508 characters), and `sanitized: true`. Each decoded image
  is at most 5 MiB (5,242,880 bytes), with at most 16 million pixels; the submission
  total is at most 20 MiB before and after processing. Images retain the
  16-million-pixel limit and animated images are rejected. Accepted video is
  bounded to 30 seconds, 900 decoded frames and 1280×720 in either orientation;
  the service normalizes it to silent, metadata-stripped H264 MP4.
  The client visibly removes sensitive pixels before encoding and asserting
  `sanitized: true`. Server rasterization, audio removal and metadata stripping
  preserve visible content requiring sanitization. Public URLs, credentials,
  filesystem paths and remote fetching are excluded. Media remains private.

For `report session`, automatically inspect customer-owned extension manifests
matching the active customer and each affected product skill. Resolve the
customer from trusted client context and ask when it remains unresolved.
Include a plain-text summary of all typed override categories, keys, and
sanitized values in `session_context.edits_summary` or `message`. Do not add a
new payload property. Do not include absolute paths, raw manifests, tenant
identifiers, or legacy instruction bodies.

## Example

```json
{
  "category": "enhancement",
  "severity": "medium",
  "target": {
    "type": "package",
    "product_name": "education-center",
    "product_version": "0.4.8"
  },
  "related_targets": [
    {
      "type": "skill",
      "product_name": "education-center",
      "skill_name": "education-center-class-operations"
    }
  ],
  "title": "Include session-derived feedback",
  "message": "Allow the user to submit a sanitized summary of the active task and package-owned skill edits.",
  "session_context": {
    "trigger": "report-session",
    "session_goal": "Improve package feedback capture.",
    "edits_summary": "Added a session-report workflow to the feedback skill.",
    "validation_summary": "Skill and package validation passed."
  }
}
```

## Success

Validate the current success receipt before reporting delivery. Retain the
actual `feedback_id`, returned timestamp, canonical target and sanitized
correlation. Inspect returned attachment IDs, MIME types and sizes. The receipt
is immutable evidence of that submission; obtain current tracking state from a
fresh authorized detail read.

## Private tracking and discussion

Discover the current list, detail, comment, update, triage and completion
operations on the same BOS connection. Use each exact input/output schema,
method, contact and declared semantics. The server revalidates current
membership, role, installation and operation grants on every request.

Current discovery controls read/comment visibility, supported views and filters,
status transitions, assignment and participation rules, implementation
verification and reporter completion. Use the exact operation whose declared
meaning matches the requested action. Read fresh uncached same-record detail
before preparing any change and derive expected state from that read when its
input schema requires it. Assignment and display labels confer no authority.
Report missing transition or completion metadata needed for a requested decision
as the exact unavailable contract; create no local lifecycle or permission table.

Validate the current operation's actual response schema and selected feedback
identity. Distinguish implementation verification, resolution, reporter
acceptance and archival through the currently declared semantics. A schema-valid
record alone supplies no completion meaning; that meaning must belong to the
matching current operation. Preserve historical statuses, attribution and
`reporter_confirmed` events as observations. History alone establishes no
current satisfaction, participation or write authority.

The packaged `feedback-lifecycle.mjs` validates current descriptors and schemas,
reads the same selected record and prepares only declared business changes. Its
preview performs no mutation. Its observation binds a validated response to the
actual operation and current state; the caller uses the operation's declared
semantics for completion. The existing adapter and server enforce current
scope, intent proof and permission. Missing or denied operations preserve that
result without another route or scope.

For replies, copy the parent from that record's fresh comments and validate the
current optional parent field. Replies can receive replies when declared.
Render body text inertly and preserve server attribution; attribution creates
no permission. The same text under a different parent is a distinct reply.

Preserve records, discussion, identities and screenshots as private data.
Continue pagination with the same selection and filters, following returned
comment/history cursors until the requested discussion is complete. Each page
is current, and historical ordering guarantees come only from its contract.
HTTPS detail keeps its record at `result` and full media once at top-level
`media`; native MCP presents image blocks or video resource blobs. Match media
with returned attachment metadata, display unknown formats as safe metadata,
and keep bytes, data URLs and public links out of logs. Preserve concealed
missing/inaccessible responses without inferring record existence.

Create and resolve events retain notification intent for a configured authorized
team recipient. Notices contain the feedback ID and event only; the recipient
signs in to read the report. A receipt does not prove notification delivery.
The native read/comment tools alone create no push subscription.
Active item observation uses the freshly advertised `feedback.items.wait` through
the existing signed-in BOS connection, or the currently advertised discussion
descriptor with an admitted authenticated socket host, as described in
[item-discussion.md](item-discussion.md).
An unsupported host retains ordinary tracking; poll only for the requested
interval and duration. Issues, discussion and media remain private;
only separately authorized code patches may become public.

## Add evidence to an existing discussion

Inspect the current operation schemas before declaring a capability unavailable.
Comments are text-only in the current contract; attachment support belongs to
`feedback.create` / `bos_submit_feedback`. A missing `attachments` field on the
comment operation does not mean feedback cannot carry media. Use a direct
attachment operation only if actually advertised; never invent comment fields,
endpoints, upload URLs or relationship fields. HTTPS calls use the returned
method and URI through the existing BOS adapter; native tools retain their own
advertised envelope. Do not pass an HTTPS descriptor as `bos_execute` arguments.

Existing user authorization for the report or task covers both creating an
in-scope evidence continuation and linking it to the existing discussion when
needed to deliver the evidence. Proceed without an additional confirmation;
clarify only material missing scope, target or input, or a new action outside
that authorization. Preserve the sanitization rules above. Read the original
report in the same selected scope, retain its original target, and inspect and
sanitize the media before asserting `sanitized: true`. Explain that the continuation creates another private
report: it is not an in-place attachment to a comment. Reference the original
feedback ID in supported title/message text; retain the original discussion and
lifecycle as the primary work item.

Create one continuation using only supported submission fields. Link the actual
`feedback_id` from its successful receipt in a text comment on the original.
For a reply, copy `parent_comment_id` from that original record's current
`comments[].event_id`; follow advertised pagination to find an older parent.
Read back the continuation's attachment metadata/media and read back the original
comment, parent and attribution before reporting delivery. Follow the worked
JSON inputs below when present, or the reference's example; illustrative IDs
never authorize a write.

If creating succeeds but linking fails, report partial delivery, retain the new
ID in the current task, and do not create another continuation. Resolve the link
using current authority and the service's response. An uncertain write follows
only the exact service-returned state action; never blindly replay either write.
Honor Retry-After. If a required capability is unavailable or authority is denied,
preserve a sanitized draft and state the exact missing step; do not switch scope,
change the original lifecycle, or claim the evidence was linked.

These are synthetic sample inputs. Replace sample IDs with actual returned IDs,
copy the original target, and replace the tiny synthetic PNG with media you have
inspected and sanitized. They are business bodies for the discovered HTTPS
operations; native calls additionally use their live-declared context envelope.
Do not execute these samples unchanged.

1. Read the original through discovered `feedback.get`. After applicable
   authorization, submit through discovered `feedback.create`:

```json
{
  "category": "other",
  "severity": "low",
  "target": {"type": "general"},
  "title": "Evidence continuation for FB-2099-000001",
  "message": "Additional sanitized evidence for FB-2099-000001. Continue discussion and lifecycle on the original report.",
  "attachments": [{
    "mime_type": "image/png",
    "data_base64": "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
    "sanitized": true
  }]
}
```

2. If the successful receipt returns `result.feedback_id: FB-2099-000002`,
   read that report with discovered `feedback.get` and verify its media.
   Then use discovered `comments.create` on the original:

```json
{
  "feedback_id": "FB-2099-000001",
  "body": "Sanitized evidence is attached to continuation report FB-2099-000002.",
  "parent_comment_id": "11111111-1111-4111-8111-111111111111"
}
```

3. Replace the sample parent with an actual event ID from the original's fresh
   comments; omit it for a flat comment. Read the original again and verify the
   saved link and attribution. Return both IDs and the verified delivery status.

## Errors

- `authentication_required`: follow current host-owned recovery on the existing BOS connection.
- `context_required`: resolve exact context.
- `authorization_denied`: report missing permission.
- `invalid_request`: correct named fields only.
- `invalid_target`: correct the selector.
- `rate_limited`: report retry time.
- `service_unavailable`: follow an exact returned state
  action when supplied; otherwise report the temporary service failure.
- `conflict`: refresh the current record and reconsider the requested change.

For HTTP 409 with `error.code: conflict`, perform a fresh detail read and
reconsider the requested change using current history/discussion/status.
`error.reason: feedback_status_conflict` is diagnostic text, never a second
machine code. An uncertain mutation also requires observation before another
write decision. A 403 missing/inaccessible response preserves the service's
concealed record boundary. Honor actual Retry-After/retry_after on rate limits;
dependency unavailability supplies no retry permission.

Consume only the exact string in the BOS response's `error.code`. Do not infer
a classification from HTTP status, inspect a secondary reason as an alias, or
translate a code into a client-owned vocabulary.

The client supplies no request identity, idempotency key, attempt identity,
retry counter, reconciliation state, or execution state. BOS Service derives
request identity and owns idempotency, bounded retries, and uncertain-outcome
reconciliation.


## Paired connection and design handoff

Follow [the connection and handoff procedure](item-discussion.md) for transport
selection, the same-item peer exchange, an expected complete design and its read
acknowledgment, active returned-cursor continuation, gaps and uncertain writes.
A substantive correlated peer response can fulfill the handshake; committed comment
storage alone proves no peer participation. An expired journey wait is re-armed only
through its current returned state/actions and establishes no transport deadline or
idle wake. Keep all existing disclosure, sanitization, media and lifecycle boundaries.
