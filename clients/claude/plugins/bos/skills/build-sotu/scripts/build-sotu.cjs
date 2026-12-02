'use strict';
// Build state-of-the-union renderer. Dependency-free and pure: the host passes the
// feedback summaries and build ledger records it already read through its existing
// BOS connection; this file performs no I/O and returns chat Markdown.
const severities = ['blocking', 'high', 'medium', 'low'];
const statuses = new Set(['received', 'open', 'acknowledged', 'in_progress', 'resolved', 'verified', 'closed', 'wontfix', 'reopened']);
const buildCategories = new Set(['docs_only', 'site_docs', 'bug_fix', 'deep_bug_fix', 'feature']);
const buildStates = new Set(['queued', 'running', 'passed', 'failed', 'released']);
const SHAPE = {blocked: '⛔', flight: '⏳', released: '✅', sync: '⚠️', service: '🛠', client: '👤'};
const hex40 = /^[0-9a-f]{40}$/u;
const hex32 = /^[0-9a-f]{32}$/u;
const feedbackId = /^[A-Za-z0-9][A-Za-z0-9-]{0,63}$/u;
const isHex40 = value => typeof value === 'string' && hex40.test(value);
const isHex32 = value => typeof value === 'string' && hex32.test(value);

const fail = message => { throw new Error(`build_sotu_invalid: ${message}`); };
const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => typeof value === 'string' && value.trim().length > 0;
const ascii = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const has = (value, key) => Object.prototype.hasOwnProperty.call(value, key);

function instant(value, field) {
  if (typeof value !== 'string') fail(`${field} must be an RFC 3339 time`);
  const match = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d+))?(Z|[+-]\d{2}:\d{2})$/u.exec(value);
  if (!match) fail(`${field} needs an explicit timezone offset`);
  const [, year, month, day, hour, minute, second, fraction = '', zone] = match;
  const calendar = new Date(`${year}-${month}-${day}T00:00:00Z`);
  if (!Number.isFinite(calendar.getTime()) || calendar.getUTCFullYear() !== +year || calendar.getUTCMonth() + 1 !== +month ||
    calendar.getUTCDate() !== +day || +hour > 23 || +minute > 59 || +second > 59 ||
    (zone !== 'Z' && (+zone.slice(1, 3) > 23 || +zone.slice(4) > 59))) fail(`${field} is not a calendar time`);
  const ms = Date.parse(`${year}-${month}-${day}T${hour}:${minute}:${second}${zone}`);
  if (!Number.isFinite(ms)) fail(`${field} is not a time`);
  return {ms, fraction: fraction.replace(/0+$/u, '')};
}
const compareInstant = (a, b) => (a.ms - b.ms) || ascii(a.fraction, b.fraction);

// Server-supplied text is data: strip control/format characters, collapse whitespace,
// escape Markdown and HTML metacharacters, and bound the length.
function inert(value, limit) {
  if (value === null || value === undefined) return '';
  if (typeof value !== 'string') fail('text field must be a string');
  let clean = value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ').replace(/\s+/gu, ' ').trim();
  const chars = Array.from(clean);
  if (chars.length > limit) clean = `${chars.slice(0, limit - 1).join('')}…`;
  return clean.replace(/[\\`*_{}[\]<>()#|~!&$]/gu, ch => `\\${ch}`);
}

function ids(list, field) {
  if (!Array.isArray(list) || list.length > 50) fail(`${field} must be a bounded list`);
  for (const id of list) if (typeof id !== 'string' || !feedbackId.test(id)) fail(`${field} holds a malformed feedback ID`);
  return [...new Set(list)];
}

function validateItem(row) {
  if (!object(row) || typeof row.feedback_id !== 'string' || !feedbackId.test(row.feedback_id) || !text(row.title) ||
    !text(row.category) || !statuses.has(row.status) || !severities.includes(row.severity)) fail('malformed feedback summary');
  if (row.waiting_on !== undefined && row.waiting_on !== null && row.waiting_on !== 'client' && row.waiting_on !== 'server') fail('unknown waiting_on');
  return {
    id: row.feedback_id, title: row.title, lane: row.category, status: row.status, severity: row.severity,
    created: instant(row.created_at, 'created_at'), waiting: row.waiting_on ?? null
  };
}

function validateBuild(row) {
  if (!object(row) || !isHex32(row.ticket_id) || !buildCategories.has(row.category) || !isHex40(row.commit) ||
    !buildStates.has(row.state)) fail('malformed build record');
  if (row.job !== null && row.job !== undefined && !text(row.job)) fail('malformed build job');
  if (row.number !== null && row.number !== undefined && !(Number.isInteger(row.number) && row.number >= 0)) fail('malformed build number');
  const claimed = row.claimed_commits ?? [];
  if (!Array.isArray(claimed) || claimed.length > 200 || claimed.some(c => !isHex40(c))) fail('malformed claimed_commits');
  const tests = row.failed_tests ?? [];
  if (!Array.isArray(tests) || tests.length > 8 || tests.some(t => typeof t !== 'string')) fail('malformed failed_tests');
  for (const field of ['failed_phase', 'blocker']) if (row[field] !== null && row[field] !== undefined && typeof row[field] !== 'string') fail(`malformed ${field}`);
  return {
    ticket: row.ticket_id, job: row.job ?? null, number: row.number ?? null, category: row.category, commit: row.commit,
    commits: new Set([row.commit, ...claimed]), state: row.state, phase: row.failed_phase ?? null, blocker: row.blocker ?? null,
    tests, feedback: ids(row.feedback_ids ?? [], 'feedback_ids'), insertedText: row.inserted_at, inserted: instant(row.inserted_at, 'inserted_at')
  };
}

function validateRelease(row) {
  if (row === null) return null;
  if (!object(row) || row.environment !== 'staging' || !text(row.revision) || !isHex40(row.source_commit) ||
    typeof row.image_digest !== 'string' || !/^sha256:[0-9a-f]{64}$/u.test(row.image_digest)) fail('malformed release record');
  return {revision: row.revision, commit: row.source_commit, digest: row.image_digest, deployedText: row.deployed_at, deployed: instant(row.deployed_at, 'deployed_at')};
}

function validateCodeline(row) {
  if (row === null) return null;
  if (!object(row) || !isHex40(row.published_head) || !isHex40(row.serving_commit) ||
    !Array.isArray(row.commits) || row.commits.length > 200) fail('malformed codeline record');
  const seen = new Set();
  const commits = row.commits.map(c => {
    if (!object(c) || !isHex40(c.commit) || typeof c.subject !== 'string') fail('malformed codeline commit');
    if (seen.has(c.commit)) fail('duplicate codeline commit');
    seen.add(c.commit);
    instant(c.published_at, 'published_at');
    return {commit: c.commit, subject: c.subject, feedback: ids(c.feedback_ids ?? [], 'feedback_ids')};
  });
  return {head: row.published_head, serving: row.serving_commit, commits};
}

const short = commit => commit.slice(0, 7);
const buildLabel = b => (b.job !== null && b.number !== null ? `${inert(b.job, 80)} #${b.number}` : `ticket ${b.ticket.slice(0, 8)}`);
const newestFirst = (a, b) => compareInstant(b.inserted, a.inserted) || ascii(a.ticket, b.ticket);

function age(from, now) {
  const minutes = Math.max(0, Math.floor((now.ms - from.ms) / 60000));
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 48) return `${hours} h ${minutes % 60} min ago`;
  return `${Math.floor(hours / 24)} d ${hours % 24} h ago`;
}

function commitState(commit, builds) {
  if (builds === undefined) return {kind: 'unknown', note: 'build state not reported', build: null};
  const carrier = builds.filter(b => b.commits.has(commit)).sort(newestFirst)[0];
  if (!carrier) return {kind: 'sync', note: 'published with no build', build: null};
  if (carrier.state === 'failed') return {kind: 'blocked', note: 'blocked', build: carrier};
  if (carrier.state === 'released') return {kind: 'sync', note: 'released yet not on staging', build: carrier};
  return {kind: 'flight', note: carrier.state === 'passed' ? 'passed, awaiting release' : carrier.state, build: carrier};
}

function buildShape(state) {
  return state === 'failed' ? SHAPE.blocked : state === 'released' ? SHAPE.released : SHAPE.flight;
}

function blockerLine(build) {
  const parts = [`${buildLabel(build)} (${build.category})`];
  if (build.phase) parts.push(`phase: ${inert(build.phase, 80)}`);
  if (build.tests.length) parts.push(`failing tests: ${build.tests.map(t => inert(t, 120)).join(', ')}`);
  if (build.blocker) parts.push(inert(build.blocker, 500));
  return parts.join(' · ');
}

function failedCarriers(pending) {
  const seen = new Map();
  for (const p of pending) if (p.state.kind === 'blocked' && !seen.has(p.state.build.ticket)) seen.set(p.state.build.ticket, p.state.build);
  return [...seen.values()].sort(newestFirst);
}

function streamState(id, pending, builds) {
  if (builds === undefined) return {kind: 'unknown', blockers: []};
  if (pending.length) {
    const blockers = failedCarriers(pending);
    if (blockers.length) return {kind: 'blocked', blockers};
    if (pending.some(p => p.state.kind === 'sync')) return {kind: 'sync', blockers: []};
    return {kind: 'flight', blockers: []};
  }
  // The newest build naming the item decides; only a released build is deployment evidence.
  const newest = builds.filter(b => b.feedback.includes(id)).sort(newestFirst)[0];
  if (!newest) return {kind: 'none', blockers: []};
  if (newest.state === 'failed') return {kind: 'blocked', blockers: [newest]};
  return {kind: newest.state === 'released' ? 'released' : 'flight', blockers: []};
}

const stateText = {
  blocked: `${SHAPE.blocked} blocked`, flight: `${SHAPE.flight} in flight`, sync: `${SHAPE.sync} out of sync`,
  released: `${SHAPE.released} released to staging`, none: 'no build in the window', unknown: 'build state not reported'
};

function waitingText(stream) {
  if (stream.state.kind === 'blocked') return `${SHAPE.service} service (a blocked build holds the service)`;
  if (stream.item.waiting === 'server') return `${SHAPE.service} service`;
  if (stream.item.waiting === 'client') return `${SHAPE.client} client`;
  return 'not reported';
}

const kindShape = {blocked: SHAPE.blocked, flight: SHAPE.flight, sync: SHAPE.sync, unknown: ''};
const kindOrder = ['blocked', 'flight', 'sync', 'unknown'];

function pendingSummary(pending) {
  const groups = new Map();
  for (const p of pending) {
    const key = JSON.stringify([kindOrder.indexOf(p.state.kind), p.state.note]);
    groups.set(key, (groups.get(key) || 0) + 1);
  }
  const parts = [...groups.entries()].sort((a, b) => ascii(a[0], b[0])).map(([key, count]) => {
    const [order, note] = JSON.parse(key);
    const shape = kindShape[kindOrder[order]];
    return `${shape ? `${shape} ` : ''}${count} ${note}`;
  });
  return `${pending.length} (${parts.join(', ')})`;
}

function renderBuildSotu({now, items, ledger, explanations, queueCoverage} = {}) {
  const nowInstant = instant(now, 'now');
  if (queueCoverage !== 'organization' && queueCoverage !== 'caller') fail('queueCoverage must state organization or caller coverage');
  if (!Array.isArray(items)) fail('items must be the feedback summaries read');
  if (!object(ledger)) fail('ledger must be an object of the reads performed');
  for (const key of Object.keys(ledger)) if (!['release', 'builds', 'codeline'].includes(key)) fail(`unknown ledger read ${key}`);
  const notes = explanations === undefined ? {} : explanations;
  if (!object(notes)) fail('explanations must map feedback IDs to text');

  const byId = new Map();
  for (const row of items) { const item = validateItem(row); if (!byId.has(item.id)) byId.set(item.id, item); }
  const release = has(ledger, 'release') ? validateRelease(ledger.release) : undefined;
  const codeline = has(ledger, 'codeline') ? validateCodeline(ledger.codeline) : undefined;
  let builds;
  if (has(ledger, 'builds')) {
    if (!Array.isArray(ledger.builds) || ledger.builds.length > 100) fail('builds must be the bounded builds.list window');
    builds = ledger.builds.map(validateBuild);
    const tickets = new Set();
    for (const b of builds) { if (tickets.has(b.ticket)) fail('duplicate ticket_id'); tickets.add(b.ticket); }
  }
  const knownBuilds = builds ?? [];
  const pendingCommits = (codeline ? codeline.commits : []).map(c => ({...c, state: commitState(c.commit, builds)}));
  const pendingSet = new Set(pendingCommits.map(c => c.commit));

  const streams = [...byId.values()].map(item => {
    const pending = pendingCommits.filter(c => c.feedback.includes(item.id));
    const own = knownBuilds.filter(b => b.feedback.includes(item.id)).sort(newestFirst);
    return {item, pending, own, state: streamState(item.id, pending, builds)};
  });
  const sev = s => severities.indexOf(s);
  const lanes = new Map();
  for (const s of streams) { if (!lanes.has(s.item.lane)) lanes.set(s.item.lane, []); lanes.get(s.item.lane).push(s); }
  const laneRows = [...lanes.entries()].map(([name, rows]) => {
    rows.sort((a, b) => (Number(b.state.kind === 'blocked') - Number(a.state.kind === 'blocked')) || (sev(a.item.severity) - sev(b.item.severity)) ||
      compareInstant(a.item.created, b.item.created) || ascii(a.item.id, b.item.id));
    return {name, rows, blocked: rows.some(r => r.state.kind === 'blocked'), top: Math.min(...rows.map(r => sev(r.item.severity)))};
  }).sort((a, b) => (Number(b.blocked) - Number(a.blocked)) || (a.top - b.top) || ascii(a.name, b.name));
  const blockedLanes = laneRows.filter(l => l.blocked).map(l => l.name);

  const out = [];
  if (queueCoverage === 'caller') out.push(`**${SHAPE.sync} Incomplete: the feedback queue covers only the caller's own items${blockedLanes.length ? `; blocked swim lanes among them: ${blockedLanes.map(l => inert(l, 80)).join(', ')}` : ''}.**`);
  else if (builds === undefined) out.push(`**${SHAPE.sync} Blocked lanes cannot be determined: builds.list is not advertised.**`);
  else out.push(blockedLanes.length ? `**${SHAPE.blocked} Blocked swim lanes: ${blockedLanes.map(l => inert(l, 80)).join(', ')}.**` : '**No swim lane is blocked.**');
  out.push('');
  if (release === undefined) out.push(`- ${SHAPE.sync} Staging release: not reported (releases.current is not advertised).`);
  else if (release === null) out.push('- Staging release: none recorded.');
  else out.push(`- Staging last deployed: ${inert(release.deployedText, 40)} (${age(release.deployed, nowInstant)}), revision ${inert(release.revision, 120)}.`);
  let commitsBehind;
  if (codeline === undefined) commitsBehind = 'commits: not reported (codeline.status not advertised)';
  else if (codeline === null) commitsBehind = 'commits: not reported (no code-line record)';
  else commitsBehind = `${codeline.commits.length}${codeline.commits.length === 200 ? ' or more' : ''} commit${codeline.commits.length === 1 ? '' : 's'}`;
  let buildsBehind;
  if (builds === undefined) buildsBehind = 'builds: not reported (builds.list not advertised)';
  else {
    let behind = null;
    if (codeline) behind = knownBuilds.filter(b => b.state !== 'released' && [...b.commits].some(c => pendingSet.has(c)));
    else if (release) behind = knownBuilds.filter(b => b.state !== 'released' && compareInstant(b.inserted, release.deployed) > 0);
    if (behind === null) buildsBehind = `builds: not reported (no code-line or release record${release === undefined ? '; releases.current not advertised' : ''})`;
    else buildsBehind = `${behind.length} build${behind.length === 1 ? '' : 's'}`;
  }
  const behindKnown = !buildsBehind.includes('not reported') || !commitsBehind.includes('not reported');
  out.push(`- ${behindKnown ? '' : `${SHAPE.sync} `}Staging is behind by ${buildsBehind} and ${commitsBehind}.`);
  if (builds !== undefined) {
    if (!knownBuilds.length) out.push('- Build window: no builds in the window.');
    else out.push(`- Build window: newest ${knownBuilds.length} build${knownBuilds.length === 1 ? '' : 's'}, oldest inserted ${inert([...knownBuilds].sort(newestFirst)[knownBuilds.length - 1].insertedText, 40)}.`);
    const queued = knownBuilds.filter(b => b.state === 'queued').length;
    if (queued && !knownBuilds.some(b => b.state === 'running')) out.push(`- ${SHAPE.sync} Pipeline stalled: ${queued} build${queued === 1 ? '' : 's'} queued and none running.`);
  }
  if (release && codeline && release.commit !== codeline.serving) out.push(`- ${SHAPE.sync} Staging serves ${short(release.commit)} while the code-line record names ${short(codeline.serving)}.`);
  const gap = pendingCommits.filter(c => c.feedback.length === 0);
  if (gap.length) out.push(`- ${SHAPE.sync} Handoff-contract gap: ${gap.length} commit${gap.length === 1 ? " names" : "s name"} no feedback item.`);
  const trace = [];
  if (codeline) trace.push(`published head ${short(codeline.head)}`, `code-line serving ${short(codeline.serving)}`);
  if (release) trace.push(`release ${short(release.commit)}`, `image ${release.digest.slice(0, 19)}…`);
  if (trace.length) out.push(`- trace: ${trace.join(' · ')}`);

  if (!laneRows.length) out.push('', 'No active feedback items.');
  for (const lane of laneRows) {
    out.push('', `### ${lane.blocked ? `${SHAPE.blocked} ` : ''}${inert(lane.name, 80)}`);
    for (const s of lane.rows) {
      out.push(`- ${stateText[s.state.kind]} · **${inert(s.item.id, 64)}** ${inert(s.item.title, 160)} · severity: ${s.item.severity} · item status: ${s.item.status} · waiting on: ${waitingText(s)}`);
      if (s.own.length) out.push(`  - builds: ${s.own.slice(0, 3).map(b => `${buildShape(b.state)} ${buildLabel(b)} (${b.category}) ${b.state}`).join(' · ')}`);
      if (s.pending.length) out.push(`  - commits not on staging: ${pendingSummary(s.pending)}`);
      for (const b of s.state.blockers) out.push(`  - blocker: ${blockerLine(b)}`);
      if (s.state.kind === 'blocked' && has(notes, s.item.id)) out.push(`  - explanation: ${inert(notes[s.item.id], 300)}`);
    }
  }

  if (gap.length) {
    out.push('', `### ${SHAPE.sync} Commits with no feedback item (handoff-contract gap)`);
    for (const c of gap) out.push(`- ${short(c.commit)} ${inert(c.subject, 200)} · ${kindShape[c.state.kind] ? `${kindShape[c.state.kind]} ` : ''}${c.state.note}`);
  }

  const outside = new Set();
  for (const b of knownBuilds) for (const id of b.feedback) if (!byId.has(id)) outside.add(id);
  for (const c of pendingCommits) for (const id of c.feedback) if (!byId.has(id)) outside.add(id);
  if (outside.size) {
    out.push('', '### Items outside the active queue');
    for (const id of [...outside].sort(ascii)) {
      const state = streamState(id, pendingCommits.filter(c => c.feedback.includes(id)), builds);
      out.push(`- ${stateText[state.kind]} · **${id}**${state.blockers.length ? ` · blocker: ${state.blockers.map(blockerLine).join(' / ')}` : ''}`);
    }
  }

  const needsExplanation = streams.filter(s => s.state.blockers.some(b => !b.blocker)).map(s => s.item.id).sort(ascii);
  return {markdown: `${out.join('\n')}\n`, blocked_lanes: blockedLanes, needs_explanation: needsExplanation};
}

// Context selection: the requested organization's contexts, one per application
// installation, resolved by the canonical context rules and never by list order.
// The organization and any role choice come from the user, never from this file.
function selectContexts(contexts, {organization, roleSelections = []} = {}) {
  if (!Array.isArray(contexts)) fail('contexts must be the bos_get_context list');
  for (const c of contexts) if (!object(c) || !text(c.context_handle) || !text(c.organization_name) || !text(c.application_name) || !text(c.role_label)) fail('malformed context');
  if (!Array.isArray(roleSelections) || roleSelections.some(r => !object(r) || !text(r.application_name) || !text(r.role_label))) fail('malformed role selection');
  const names = [...new Set(contexts.map(c => c.organization_name))].sort(ascii);
  let chosen = organization;
  if (chosen === undefined || chosen === null || chosen === '') {
    if (names.length !== 1) throw new Error('organization_required: name the organization to report on');
    chosen = names[0];
  }
  if (typeof chosen !== 'string') fail('organization must be a name');
  const mine = contexts.filter(c => c.organization_name === chosen);
  if (!mine.length) throw new Error('organization_not_authorized: no current context for the requested organization');
  const groups = new Map();
  for (const c of mine) {
    const key = JSON.stringify([c.application_name, c.installation_name ?? null]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(c);
  }
  for (const r of roleSelections) {
    const key = JSON.stringify([r.application_name, r.installation_name ?? null]);
    const matching = roleSelections.filter(o => JSON.stringify([o.application_name, o.installation_name ?? null]) === key);
    if (!groups.has(key) || matching.length !== 1) throw new Error(`role_selection_required: the selection for ${r.application_name} matches no single installation of the organization`);
  }
  const handles = [];
  for (const [key, group] of [...groups.entries()].sort((x, y) => ascii(x[0], y[0]))) {
    const [application, installation] = JSON.parse(key);
    const selections = roleSelections.filter(r => r.application_name === application && (r.installation_name ?? null) === installation);
    const labels = group.map(c => c.role_label);
    const distinct = new Set(labels).size === labels.length;
    let pick = null;
    if (selections.length === 1) {
      const matches = group.filter(c => c.role_label === selections[0].role_label);
      if (matches.length === 1) pick = matches[0];
    } else if (selections.length === 0) {
      if (group.length === 1) pick = group[0];
      else if (distinct) {
        const defaults = group.filter(c => c.is_default === true);
        if (defaults.length === 1) pick = defaults[0];
      }
    }
    if (!pick) throw new Error(`role_selection_required: choose one role for ${application}${installation ? ` (${installation})` : ''}`);
    handles.push(pick.context_handle);
  }
  return handles;
}

// Reads every active item of each selected installation through the host's native
// bos_list_feedback callable. Sequential, read-only, no retry; any failure fails all.
async function collectFeedback({contextHandles, listFeedback, viewSupported, signal} = {}) {
  if (typeof listFeedback !== 'function') throw new Error('host_capability_unavailable: authenticated native list callable bridge required');
  if (!Array.isArray(contextHandles) || !contextHandles.length || contextHandles.some(h => !text(h)) || typeof viewSupported !== 'boolean') fail('select fresh contexts and current schema support');
  const items = [];
  const seen = new Set();
  for (const handle of contextHandles) {
    const cursors = new Set();
    let cursor;
    let previous;
    for (;;) {
      if (signal && signal.aborted) fail('cancelled');
      const args = {context_handle: handle, limit: 100};
      if (viewSupported) args.view = 'team';
      if (cursor) args.cursor = JSON.parse(JSON.stringify(cursor));
      const envelope = await listFeedback(args);
      if (signal && signal.aborted) fail('cancelled');
      const data = envelope && envelope.structuredContent;
      if (!object(envelope) || envelope.isError === true || !object(data) || has(data, 'error') || !object(data.result) || has(data.result, 'error')) fail('native list read failed');
      const page = data.result.feedback;
      if (!Array.isArray(page) || page.length > 100) fail('malformed feedback page');
      for (const row of page) {
        validateItem(row);
        if (!seen.has(row.feedback_id)) { seen.add(row.feedback_id); items.push(row); }
      }
      const next = data.result.next_cursor;
      if (next === null || next === undefined) break;
      if (!object(next) || !text(next.feedback_id) || Object.keys(next).sort().join(',') !== 'created_at,feedback_id') fail('malformed cursor');
      const at = instant(next.created_at, 'cursor');
      if (!page.length) fail('empty page with continuation');
      const key = JSON.stringify([at.ms, at.fraction, next.feedback_id]);
      if (cursors.has(key) || (previous && ((compareInstant(at, previous.at) || ascii(next.feedback_id, previous.id)) >= 0))) fail('cursor cycle or nonprogress');
      cursors.add(key);
      previous = {at, id: next.feedback_id};
      cursor = next;
    }
  }
  return items;
}

module.exports = {selectContexts, collectFeedback, renderBuildSotu};
