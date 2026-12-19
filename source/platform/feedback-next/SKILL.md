---
name: feedback-next
description: Select the next actionable feedback item in a named category or lane through the existing authenticated BOS connection, using deterministic pagination and ordering. Use for next-item requests rather than a complete feedback review.
metadata:
  version: "0.0.13"
  requires: "{\"bos-mcp-client\":\"0.0.27\"}"
---

# Next Feedback Item

Load `bos-mcp-client`, call the actual discovered `bos_get_context`, and select
one fresh authorized context from the requested scope or confirmed default.
Resolve ambiguous scope or lane before reading. Discover the current native
`bos_list_feedback` callable and its argument schema. Use the requested view;
when none is specified, use `team` if its live schema supports it.

Run the packaged [scripts/feedback-next.cjs](scripts/feedback-next.cjs) export
`nextFeedback({category, view, categorySupported, contextHandle, listFeedback, signal?, query?, status?, supportedFilters?})`
in the host's executable JavaScript runtime. Set `categorySupported` from the
current native schema. Preserve every requested query and status refinement,
passing their unchanged values and setting `supportedFilters` to those field
names only when present in the live schema. Resolve an unsupported refinement
before execution; never silently omit it. Supply the selected handle and a callback that invokes
only that actual native callable with the helper's arguments and returns its
unmodified MCP envelope. The helper sends category when supported; otherwise
it reads the same queue and filters locally. Keep authentication in the host.

A host with Node and a callable bridge can load the file with `require`. A host
that exposes native tools only in another JavaScript runtime can read this
installed skill's file through its supported file reader, then evaluate the
unmodified dependency-free CommonJS source with `new Function('module',
'exports', source)(module, module.exports)`, where `module = {exports: {}}`.
Invoke `module.exports.nextFeedback` in that same runtime with the actual native
callback. Resolve the file relative to this installed skill; customer execution
requires no maintainer checkout. If script loading or the native callable bridge
is unavailable, report `host_capability_unavailable` and preserve the request.

The helper reads sequential pages at limit 100 in the same context, view and
category, following every cursor. It returns only `{result:{feedback:summary|null}}`.
It selects open, acknowledged, in_progress or reopened items by blocking, high,
medium, low severity, then oldest UTC creation instant and stable feedback ID.
This client selection policy supplies no server assignment or lifecycle authority.
Null means complete successful enumeration found no matching actionable item.

Propagate a failed, denied, cancelled or malformed page and cursor cycle as a
failure with no partial winner. Follow the connection skill's published recovery
when applicable. Create no feedback cache, credential transport, HTTP fallback,
retry loop or lifecycle mutation. Report only the selected summary or empty lane;
continue an authorized repair by reading that item's complete current discussion.
