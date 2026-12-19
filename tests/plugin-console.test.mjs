import assert from "node:assert/strict";
import { access, readFile, readdir } from "node:fs/promises";
import test from "node:test";
import { resolveProductSkills, root, transformProductSkillGuidance } from "../scripts/lib/package-model.mjs";

const generatedSkillRoots = [
  `${root}/clients/codex/plugins/bos/skills/bos-plugin-console`,
  `${root}/clients/claude/plugins/bos/skills/bos-plugin-console`,
  `${root}/clients/copilot/products/bos/skills/bos-plugin-console`,
  `${root}/clients/gemini/extensions/bos/skills/bos-plugin-console`
];

test("BOS Plugin Console is an instructions-only in-memory client feature", async () => {
  const sourceRoot = `${root}/source/platform/bos-plugin-console`;
  const sourceEntries = (await readdir(sourceRoot, { withFileTypes: true }))
    .map((entry) => entry.name)
    .sort();

  assert.deepEqual(sourceEntries, ["SKILL.md", "agents"]);

  const guidance = await readFile(`${sourceRoot}/SKILL.md`, "utf8");
  assert.match(guidance, /structuredContent/);
  assert.match(
    guidance,
    /generic[\s\S]*?Structured output[\s\S]*?unsupported[\s\S]*?presentation/i
  );
  assert.match(
    guidance,
    /safe URLs[\s\S]*?clickable Markdown links[\s\S]*?email[\s\S]*?phone/i
  );
  assert.match(
    guidance,
    /Never show raw JSON[\s\S]*?object[\s\S]*?Structured output/i
  );
  assert.match(
    guidance,
    /actual host control[\s\S]*?button[\s\S]*?toggle/i
  );
  assert.match(guidance, /client's content window/);
  assert.match(guidance, /never create a report file/i);
  assert.match(guidance, /start a local renderer or service/i);
  assert.match(guidance, /never directly inspect the local filesystem/i);
  assert.match(guidance, /Business[\s\S]*arguments carry no raw authority selector/i);
  assert.match(
    guidance,
    /protected resource's OAuth challenge[\s\S]*native login action[\s\S]*preserve the request[\s\S]*resume it afterward/i
  );
  assert.match(
    guidance,
    /HTTP 401[\s\S]*WWW-Authenticate[\s\S]*resource-metadata[\s\S]*native[\s\S]*Sign in/i
  );
  assert.match(
    guidance,
    /Never replace[\s\S]*plugin-install recommendation, external[\s\S]*install page/i
  );
  assert.doesNotMatch(guidance, /list_available_plugins_to_install/i);
  assert.doesNotMatch(guidance, /`request_plugin_install`/i);
  assert.match(
    guidance,
    /Preserve the current\s+request while the customer signs in/i
  );
  assert.match(
    guidance,
    /refresh live discovery of dynamic\s+domain-specific MCP services and tooling[\s\S]*continue this same request/i
  );
  assert.match(
    guidance,
    /manual navigation[\s\S]*Never ask[\s\S]*repeat\s+the\s+prompt/i
  );
  assert.match(guidance, /requested[\s\S]*confirmed default context[\s\S]*server-authorized[\s\S]*organization\/application\/installation\/eligible-role/i);
  assert.match(guidance, /selected context's advertised plugin-service inventory[\s\S]*exact current contract[\s\S]*no superseded setup method or output variant/i);
  assert.doesNotMatch(guidance, /client-preferences\.mjs|default_organization_label|context_id/i);
  assert.match(
    guidance,
    /Never[\s\S]*prior-task response[\s\S]*typed-settings cache[\s\S]*multi-organization summary/i
  );
});

test("Plugin Console resolves requested or default context with current server authority", async () => {
  const guidance = await readFile(
    `${root}/source/platform/bos-plugin-console/SKILL.md`,
    "utf8"
  );
  assert.match(
    guidance,
    /resolve the requested[\s\S]*confirmed default context from fresh authorized choices/i
  );
  assert.match(
    guidance,
    /server derives and revalidates the\s+selected inventory/i
  );
  assert.doesNotMatch(guidance, /context_id|org_id|role_id/i);
});

test("BOS distributes the in-memory Plugin Console to every supported client", async () => {
  const manifest = JSON.parse(await readFile(`${root}/products/bos/product.json`, "utf8"));
  assert(manifest.includes.includes("platform/bos-plugin-console"));
  const canonicalGuidance = await readFile(
    `${root}/source/platform/bos-plugin-console/SKILL.md`,
    "utf8"
  );

  const skills = await resolveProductSkills(manifest);
  assert(skills.some((skill) => skill.name === "bos-plugin-console"));

  for (const skillRoot of generatedSkillRoots) {
    await access(`${skillRoot}/SKILL.md`);
    await access(`${skillRoot}/agents/openai.yaml`);
    assert.equal(await readFile(`${skillRoot}/SKILL.md`, "utf8"),
      transformProductSkillGuidance(manifest, "bos-plugin-console", canonicalGuidance));
    const files = await listRelativeFiles(skillRoot);
    assert.deepEqual(files, ["SKILL.md", "agents/openai.yaml"]);
  }
});

test("generated Plugin Consoles preserve resource-level OAuth presentation", async () => {
  for (const generatedSkillRoot of generatedSkillRoots) {
    const guidance = await readFile(`${generatedSkillRoot}/SKILL.md`, "utf8");
    assert.match(
      guidance,
      /HTTP 401[\s\S]*WWW-Authenticate[\s\S]*resource-metadata[\s\S]*native[\s\S]*Sign in/i,
      `${generatedSkillRoot} must preserve native authentication presentation`
    );
    assert.doesNotMatch(guidance, /list_available_plugins_to_install/i);
    assert.doesNotMatch(guidance, /`request_plugin_install`/i);
  }
});

test("broad BOS server-settings requests stay in the in-memory console", async () => {
  const consoleGuidance = await readFile(
    `${root}/source/platform/bos-plugin-console/SKILL.md`,
    "utf8"
  );
  const settingsGuidance = await readFile(
    `${root}/source/platform/bos-plugin-settings/SKILL.md`,
    "utf8"
  );

  assert.match(consoleGuidance, /show the server settings for the BOS plugins/i);
  assert.match(consoleGuidance, /Do not invoke a product customer\s+initializer/i);
  assert.match(settingsGuidance, /## Route before preflight/);
  assert.match(
    settingsGuidance,
    /broad request[\s\S]*belongs to `bos-plugin-console`[\s\S]*before product customer initialization/i
  );
  assert.match(
    consoleGuidance,
    /all settings of one unambiguously named plugin[\s\S]*typed settings workflow/i
  );

  for (const skillRoot of [
    `${root}/clients/codex/plugins/education-center/skills/bos-plugin-settings`,
    `${root}/clients/claude/plugins/education-center/skills/bos-plugin-settings`,
    `${root}/clients/copilot/products/education-center/skills/bos-plugin-settings`,
    `${root}/clients/gemini/extensions/education-center/skills/bos-plugin-settings`
  ]) {
    const guidance = await readFile(`${skillRoot}/SKILL.md`, "utf8");
    assert.match(guidance, /## Route before preflight/);
    assert.doesNotMatch(guidance, /## Product initialization preflight/);
    assert.doesNotMatch(guidance, /config\/customer-settings\.json/);
  }
});

async function listRelativeFiles(rootPath, prefix = "") {
  const files = [];
  const entries = await readdir(rootPath, { withFileTypes: true });
  for (const entry of entries) {
    const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      files.push(...await listRelativeFiles(`${rootPath}/${entry.name}`, relative));
    } else {
      files.push(relative);
    }
  }
  return files.sort();
}

test("direct Console Connect and settings initialization share canonical configuration custody", async () => {
  const paths = [
    `${root}/source/platform/bos-plugin-console/SKILL.md`,
    `${root}/source/platform/bos-plugin-settings/SKILL.md`,
    `${root}/source/platform/bos-plugin-settings-initialization/SKILL.md`,
    ...generatedSkillRoots.map(path => `${path}/SKILL.md`),
    `${root}/clients/muse/plugins/bos/skills/bos-plugin-console/SKILL.md`
  ];
  for (const path of paths) {
    const text = await readFile(path, "utf8");
    assert.ok(text.includes("organization-configuration.md"), path);
    assert.doesNotMatch(text, /open the (?:returned |short-lived )?(?:BOS(?:-hosted)? )?(?:HTTPS )?credential[- ]collection|must show the provider credential collector/i, path);
  }
  const text = await readFile(paths[0], "utf8");
  const connect = text.slice(text.indexOf("## Connect"), text.indexOf("## Enable or disable"));
  assert.match(connect, /status-only console request free of setup effects/i);
  assert.match(connect, /original custody[\s\S]*exact read-only state action[\s\S]*never replay/i);
  assert.match(connect, /same selected context and existing BOS identity/i);
  assert.match(connect, /Private submission requires a verified app-only or host-private transport/i);
  assert.match(connect, /No eligible source, issuer or private transport means factual incomplete[\s\S]*no browser collector, file dialog, manual entry/i);
  assert.match(connect, /Genuine provider OAuth consent[\s\S]*exact BOS-returned consent/i);
  assert.match(connect, /never click, follow, launch or restart product[\s\S]*authentication[\s\S]*provider_recovery_identity_boundary/i);
});

test("desktop Connect keeps private input conditional on fresh host and service evidence", async () => {
  const ref = "bos-mcp-client/references/organization-configuration.md";
  const canonical = await readFile(`${root}/source/platform/${ref}`, "utf8");
  const procedure = canonical.split("### Verified private desktop input\n")[1]
    .split("## Business-read prerequisites")[0].replace(/\s+/gu, " ");
  // These cases validate the instructions shipped to a host, not a live enrollment.
  const cases = [
    ["no current native interface", /no verified pre-creation host interface for ChatGPT\/Codex Desktop, Claude Desktop, Copilot, Gemini or Muse.*stop before creating an input.*trusted installation registry.*authenticated connection manager.*unobservable binding makes the host unsupported/u],
    ["eligible private connection", /explicitly authorized setup.*Prefer an eligible managed source or supported issuer.*enrolled private deployment and grant.*tools\/list.*bos_list_context_tools.*bos_create_provider_credential_input.*_meta\.ui\.resourceUri.*ui:\/\/bos\/provider-credential-input\.html.*independent evidence.*authenticate app-only submission/u],
    ["ordinary or stale host", /Metadata alone cannot prove.*public directory.*ordinary OAuth alone.*generic tool card.*stale or mismatched evidence.*Stop before creation/u],
    ["original request", /creation tool once.*context_handle.*dependency_token.*awaiting_input.*operation_ref.*submission_ref.*unexpired.*secure_input.*state_action.*Never recreate input/u],
    ["private trusted gesture", /Only the mounted BOS view consumes.*bos\/privateInput.*original trusted interaction.*deliberate user action.*bos_submit_provider_credential_input.*outside model traffic.*Never call it from the model.*bos_execute/u],
    ["uncertain transaction", /bos_get_provider_configuration_status.*operation_ref.*uncertain.*observe only the original declared read-only status.*Never replay.*bos_resume_provider_configuration.*explicitly offers.*expired, denied, foreign or malformed/u],
    ["verified ready", /matching `input_ready` only.*closed reference-only.*bos_set_provider_credential.*dependency_token.*credential_input_ref.*configuration_authority_confirmed: true/u],
    ["invalid setter", /Raw-field, extra-field or mismatched setters receive no references or values.*never a universal runtime prerequisite/u],
    ["fresh enrollment", /fresh authenticated catalogs.*OAuth client and active grant.*unknown installation source.*reconnect, context change.*invalidates admission/u],
    ["unsupported bridge", /trusted MCP Apps capability negotiation.*cannot attest.*stop.*isolated mount.*authenticated tool bridge.*dependency digest.*Reject substituted frames/u],
    ["invalid creation", /Reject errors, unexpected properties.*missing required fields.*creation variant contains exactly.*state_action and secure_input.*X-BOS-Context-Handle.*secret_field.*value_schema/u],
    ["mismatched receipt", /original operation_ref in its arguments.*unchanged future expiry.*original submission and descriptor.*same creation linked to the original dependency.*null submission_ref and secure_input.*Never combine references/u],
    ["setter conditional", /both fresh setter schemas to be closed.*every business field required.*literal true.*Only the direct wrapper adds the required context_handle/u],
    ["receipt boundaries", /committed.*refresh context and service inventory.*configuration, provider read verification and business write evidence separately/u]
  ];
  for (const [scenario, expected] of cases) assert.match(procedure, expected, scenario);
  const sharedTools = new Set([
    "bos_list_context_tools", "bos_create_provider_credential_input", "bos_execute",
    "bos_submit_provider_credential_input", "bos_get_provider_configuration_status",
    "bos_resume_provider_configuration", "bos_set_provider_credential"
  ]);
  const isSharedProcedure = text =>
    !/https?:\/\/|\b(?:provider|application|tenant)(?:_id)?\s*(?:=|:|is\s+["'`])/iu.test(text) &&
    (text.match(/\bbos_\w+/gu) ?? []).every(name => sharedTools.has(name));
  assert.ok(isSharedProcedure(procedure));
  for (const branch of ["provider=example", "application_id: example", "bos_example_connect"]) {
    assert.equal(isSharedProcedure(`${procedure} ${branch}`), false);
  }
  for (const host of ["codex", "claude"]) {
    const base = `${root}/clients/${host}/plugins/bos/skills`;
    assert.equal(await readFile(`${base}/${ref}`, "utf8"), canonical);
    const entry = await readFile(`${base}/bos-plugin-console/SKILL.md`, "utf8");
    assert.match(entry, /Verified private desktop input[\s\S]*matching mounted private view[\s\S]*original operation for status/u);
  }
});

test("synthetic private receipt binds the original scoped creation and rejects substitutions", async () => {
  const { declaresAppRendering, matchingAdvertisements, matchesCreation, matchesReady } =
    await import("../source/platform/bos-mcp-client/scripts/private-input-checks.mjs");
  const negotiation = mimeTypes => ({
    capabilities: { extensions: { "io.modelcontextprotocol/ui": { mimeTypes } } }
  });
  const html = "text/html;profile=mcp-app";
  assert.ok(declaresAppRendering(negotiation([html])));
  for (const bad of [undefined, {}, negotiation(html), negotiation([]), negotiation([null, html]),
    negotiation(["text/html"]), negotiation(["text/html;profile=mcp-app-extra"])]) {
    assert.equal(declaresAppRendering(bad), false);
  }
  const descriptor = { name: "bos_create_provider_credential_input",
    _meta: { ui: { resourceUri: "ui://bos/provider-credential-input.html" } } };
  assert.ok(matchingAdvertisements(descriptor, structuredClone(descriptor)));
  for (const bad of [undefined, { ...descriptor, name: "other" }, { ...descriptor, _meta: {} },
    { ...descriptor, _meta: { ui: { resourceUri: "ui://other/private" } } }]) {
    assert.equal(matchingAdvertisements(descriptor, bad), false);
    assert.equal(matchingAdvertisements(bad, descriptor), false);
  }
  const ref = kind => `bos_cfg_${kind}_${"A".repeat(64)}`;
  const operation_ref = ref("op"), expires_at = "2030-01-01T00:00:00Z";
  const action = tool_name => ({ tool_name, arguments: { operation_ref } });
  const state_action = action("bos_get_provider_configuration_status");
  const secure_input = { method: "POST", uri: "/api/v1/plugin-configuration/provider/input/submit",
    context_header: "X-BOS-Context-Handle", private_tool: "bos_submit_provider_credential_input",
    visibility: ["app"], fields: ["submission_ref", "secret_value"], secret_field: "secret_value",
    profile: { encoding: "text", value_schema: { type: "string" } } };
  const receipt = { status: "awaiting_input", operation_ref, expires_at, state_action,
    submission_ref: ref("submission"), secure_input };
  const selected = { context_handle: "synthetic", dependency_token: ref("dep") };
  const original = { ...selected, receipt };
  const ready = { status: "input_ready", phase: "staged", operation_ref, expires_at, state_action,
    resume_action: action("bos_resume_provider_configuration"), requirements: [], connection: null,
    credential_input_ref: ref("input"), secure_input: null, submission_ref: null };
  const now = Date.parse(expires_at) - 1;
  for (const patch of [{ extra: true }, { status: "other" }, { operation_ref: "wrong" },
    { submission_ref: null }, { state_action: action("other") },
    { state_action: { ...state_action, arguments: { operation_ref: "different" } } }]) {
    assert.equal(matchesCreation({ ...receipt, ...patch }, now), false);
  }
  assert.ok(matchesCreation(receipt, now));
  assert.ok(matchesReady(original, selected, ready, now));
  assert.ok(matchesReady(original, selected, { ...ready, phase: "verified" }, now));
  assert.equal(matchesReady(original, selected, ready, now + 1), false);
  for (const patch of [{ uri: "/other" }, { visibility: ["model"] }, { fields: [] },
    { method: "GET" }, { private_tool: "wrong" }, { extra: true }, { profile: {} }]) {
    assert.equal(matchesCreation({ ...receipt, secure_input: { ...secure_input, ...patch } }, now), false);
  }
  for (const patch of [{ context_handle: "changed" }, { dependency_token: ref("dep").replaceAll("A", "B") }]) {
    assert.equal(matchesReady(original, { ...selected, ...patch }, ready, now), false);
  }
  for (const patch of [{ status: "pending" }, { status: "uncertain" }, { status: "expired" },
    { phase: "failed_verified" }, { extra: true }, { state_action: action("other") },
    { resume_action: { ...ready.resume_action, arguments: { operation_ref: "other" } } },
    { expires_at: "2031-01-01T00:00:00Z" }, { operation_ref: ref("op").replaceAll("A", "B") },
    { secure_input }, { submission_ref: receipt.submission_ref }, { credential_input_ref: null }]) {
    assert.equal(matchesReady(original, selected, { ...ready, ...patch }, now), false);
  }
});
