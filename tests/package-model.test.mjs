import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { access, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { scratchRoot } from "./helpers/scratch.mjs";
import { join } from "node:path";
import { promisify } from "node:util";
import test from "node:test";
import {
  listProducts,
  copilotMcpManifest,
  geminiExtensionManifest,
  geminiPluginManifest,
  geminiPluginMcpManifest,
  injectOrganizationScopePreflight,
  injectProductInitializationPreflight,
  injectSettingsPreflight,
  materializeMcpUrl,
  ownsHostConnection,
  oauthTargetContract,
  pathExists,
  pluginManifest,
  productLongDescription,
  productInitializationIndependentSkills,
  transformProductSkillGuidance,
  resolveProductSkills,
  root,
  walkFiles,
  validateProduct
} from "../scripts/lib/package-model.mjs";
import {
  productRuntimeOwnershipMetadata
} from "../scripts/lib/product-contracts.mjs";
import {customerDataFindings} from "../scripts/check-customer-data.mjs";

const execFileAsync = promisify(execFile);
const privateVaultAvailable = await pathExists(`${root}/Vault/docs/architecture.md`);
const canonicalBosProduct = JSON.parse(await readFile(
  `${root}/products/bos/product.json`,
  "utf8"
));

test("canonical distributable skills contain no customer-specific settings", async () => {
  const files = (await walkFiles(`${root}/source`)).filter((path) =>
    /\/(platform|capabilities|verticals)\//.test(path)
  );
  const blockedDigests = new Set((await readFile(
    `${root}/privacy/customer-identifiers.sha256`,
    "utf8"
  )).split(/\s+/u).filter(Boolean));
  const failures = [];
  for (const path of files) {
    const content = await readFile(path, "utf8");
    if (customerDataFindings(content, path, blockedDigests).length) failures.push(path);
  }
  assert.deepEqual(failures, []);
});

test("canonical and generated customer packages contain no personal absolute paths", async () => {
  const files = [
    ...(await walkFiles(`${root}/source`)),
    ...(await walkFiles(`${root}/clients`))
  ].filter((path) => /\.(?:md|json|mjs|js|ts|toml|ya?ml|py)$/i.test(path));
  const failures = [];
  for (const path of files) {
    if (/\/Users\/[A-Za-z0-9._-]+\//.test(await readFile(path, "utf8"))) {
      failures.push(path);
    }
  }
  assert.deepEqual(failures, []);
});

test("packaged guidance never instructs clients to send raw authority selectors", async () => {
  const files = [
    ...(await walkFiles(`${root}/source`)),
    ...(await walkFiles(`${root}/clients`))
  ].filter((path) => /\.(?:md|json|ya?ml)$/i.test(path));
  const authorityFields = [
    "org_id",
    "app_code",
    "installed_app_id",
    "delegated_role_id"
  ];
  const failures = [];

  for (const path of files) {
    const content = await readFile(path, "utf8");
    const paragraphs = content.split(/\n\s*\n/);
    for (const paragraph of paragraphs) {
      const hasEveryAuthorityField = authorityFields.every((field) =>
        paragraph.includes(field)
      );
      const directsTransmission = /\b(?:pass|send|include|provide|supply)\b/i.test(
        paragraph
      );
      const rejectsTransmission = /\b(?:never|do not|omit|exclude|without|reject)\b/i.test(
        paragraph
      );
      if (hasEveryAuthorityField && directsTransmission && !rejectsTransmission) {
        failures.push(path);
        break;
      }
    }
  }

  assert.deepEqual(failures, []);
});

test("canonical and generated guidance never creates client mutation identity or retry state", async () => {
  const files = [
    ...(await walkFiles(`${root}/source`)),
    ...(await walkFiles(`${root}/clients`))
  ].filter((path) => /\.(?:md|json|ya?ml)$/i.test(path));
  const clientState = /\b(?:client_submission_id|client_idempotency_key|idempotency_key|attempt_id|retry_count|reconciliation_state|execution_state)\b/i;
  const directsState = /\b(?:create|generate|provide|send|supply|reuse|retain|preserve|put|include|set)\b/i;
  const rejectsState = /\b(?:never|do not|does not|no client|omit|exclude|forbid|forbidden|reject|without)\b/i;
  const failures = [];

  for (const path of files) {
    const content = await readFile(path, "utf8");
    for (const paragraph of content.split(/\n\s*\n/)) {
      if (
        clientState.test(paragraph) &&
        directsState.test(paragraph) &&
        !rejectsState.test(paragraph)
      ) {
        failures.push(path);
        break;
      }
    }
  }

  assert.deepEqual(failures, []);
});

test("canonical and generated guidance never schedules client API retries", async () => {
  const files = [
    ...(await walkFiles(`${root}/source`)),
    ...(await walkFiles(`${root}/clients`))
  ].filter((path) => /\.(?:md|json|ya?ml)$/i.test(path));
  const directives = [
    /wait briefly[^.]*retry/i,
    /retry that exact operation/i,
    /bounded read-only timeout retry/i,
    /retry the interrupted read-only operation/i,
    /refresh[^.]*retry discovery once/i,
    /resume[^.]*with bounded retry/i,
    /before retrying once/i
  ];
  const failures = [];
  for (const path of files) {
    const content = await readFile(path, "utf8");
    if (directives.some((pattern) => pattern.test(content))) failures.push(path);
  }
  assert.deepEqual(failures, []);
});

test("BOS packages ship MCP-optional visual guided support on every client", async () => {
  const products = await listProducts();
  const bos = products.find(({ manifest }) => manifest.name === "bos");
  assert(bos, "bos product must exist");
  assert(bos.manifest.includes.includes("platform/bos-guided-support"));

  const skills = await resolveProductSkills(bos.manifest);
  const support = skills.find((skill) => skill.name === "bos-guided-support");
  assert(support, "bos must include guided support");

  const guidance = await readFile(support.skillFile, "utf8");
  const states = await readFile(
    `${support.sourcePath}/references/support-state-machine.md`,
    "utf8"
  );
  const runbooks = await readFile(
    `${support.sourcePath}/references/client-runbooks.md`,
    "utf8"
  );
  const visual = await readFile(
    `${support.sourcePath}/references/visual-support.md`,
    "utf8"
  );

  assert.match(guidance, /MCP is an enhancement, never a prerequisite/i);
  assert.match(guidance, /Install.*Load.*Register.*Sign in.*Discover.*Verify/s);
  assert.match(guidance, /Preserve\s+progress the user already reported/i);
  assert.match(guidance, /one safe, bounded, authenticated read succeeds/i);
  assert.match(states, /A later-stage error never proves an earlier stage failed/i);
  assert.match(runbooks, /ChatGPT\/Codex Desktop/);
  assert.match(runbooks, /Claude Cowork\/Desktop/);
  assert.match(runbooks, /GitHub Copilot CLI or VS Code/);
  assert.match(runbooks, /Gemini CLI/);
  assert.match(runbooks, /Google Antigravity 2\.0 Desktop/);
  assert.match(visual, /one high-contrast circle or rounded rectangle/i);
  assert.match(visual, /Never fabricate a vendor\s+screenshot/i);

  for (const skillRoot of [
    `${root}/clients/codex/plugins/bos/skills/bos-guided-support`,
    `${root}/clients/claude/plugins/bos/skills/bos-guided-support`,
    `${root}/clients/copilot/products/bos/skills/bos-guided-support`,
    `${root}/clients/gemini/extensions/bos/skills/bos-guided-support`
  ]) {
    await access(`${skillRoot}/SKILL.md`);
    await access(`${skillRoot}/agents/openai.yaml`);
    await access(`${skillRoot}/assets/connection-journey.svg`);
  }
});

test("BOS packages ship identity-context per-app discovery on every client", async () => {
  const products = await listProducts();
  const bos = products.find(({ manifest }) => manifest.name === "bos");
  assert(bos, "bos product must exist");
  assert(bos.manifest.includes.includes("platform/bos-app-discovery"));

  const skills = await resolveProductSkills(bos.manifest);
  const discovery = skills.find((skill) => skill.name === "bos-app-discovery");
  assert(discovery, "bos must include app discovery");
  const guidance = await readFile(discovery.skillFile, "utf8");
  const sourceGuidance = await readFile(`${discovery.sourcePath}/SKILL.md`, "utf8");
  const contract = await readFile(
    `${discovery.sourcePath}/references/discovery-contract.md`,
    "utf8"
  );
  assert.match(guidance, /GPT owns request routing, planning, service selection/i);
  assert.match(guidance, /BOS MCP[\s\S]*installed-app directory/i);
  assert.match(guidance, /selected app MCP/i);
  assert.match(guidance, /deterministic HTTPS API/i);
  assert.match(guidance, /host_capability_unavailable/);
  assert.match(guidance, /no browser[\s\S]*DOM[\s\S]*cached selector/i);
  assert.match(guidance, /connection's exact[\s\S]*organization[\s\S]*application[\s\S]*installation[\s\S]*role grant/i);
  assert.match(sourceGuidance, /Ordered evidence workflow for a full inventory/i);
  assert.match(sourceGuidance, /\*\*Authorized context\*\* row[\s\S]*Copy its public labels\s+verbatim from the selected current `bos\.get\.context` row/i);
  assert.match(sourceGuidance, /`authorized_context` reporting row[\s\S]*exact\s+source reference/i);
  assert.match(sourceGuidance, /user explicitly requests configured role definitions[\s\S]*\*\*Configured application role metadata\*\*/i);
  assert.match(contract, /\*\*Authorized context\*\* row[\s\S]*Copy each public label verbatim[\s\S]*selected current `bos\.get\.context` row/i);
  assert.match(contract, /Include configured role definitions only when the user requests them[\s\S]*separate type \*\*Configured application role metadata\*\*/i);
  assert.match(sourceGuidance, /Keep app\/service lists, identity summaries, readiness checks, and tool\/workflow\s+availability lists within their requested facts/i);
  assert.match(sourceGuidance, /complete contract audit\s+requires an explicit detailed or comprehensive request/i);
  assert.match(sourceGuidance, /\*\*Tools and workflows:\*\*[\s\S]*`journey_registration\.contract`[\s\S]*exact `capability` and `input`[\s\S]*validate the actual response with `api-contract`/i);
  assert.match(sourceGuidance, /For a read-only assessment of journey feasibility[\s\S]*raw BOSL input\/output schemas[\s\S]*Read additional advertised BOSL schema, reference, or examples resources when[\s\S]*required grammar or feasibility evidence missing/i);
  assert.match(sourceGuidance, /separate\s+rows for each native operation \(including each alias\), each described public\s+operation, and each schema-comparison result/i);
  assert.match(sourceGuidance, /one entry for every submitted pair and result/i);
  assert.match(sourceGuidance, /only through its exact advertised\s+contract reference; similar names or schemas do not establish a counterpart/i);
  assert.match(sourceGuidance, /submitted\s+schema pairs and returned comparison results/i);
  assert.match(sourceGuidance, /No observed\s+counterpart[\s\S]*execution\s+mode[\s\S]*validation result/i);
  assert.match(sourceGuidance, /Use fresh authorized contexts[\s\S]*Reconcile every access claim against those rows/i);
  assert.match(sourceGuidance, /`journey_runtime` as journey runtime/i);
  assert.match(sourceGuidance, /Include zero-input `\{\}` actions as\s+available actions/i);
  assert.match(sourceGuidance, /report failed validation separately from any observed\s+recovery/i);
  const inventorySteps = [
    "1. **Bind identity.**",
    "2. **Enumerate the sources.**",
    "3. **Resolve and validate each contract.**",
    "4. **Compare only observed schemas.**",
    "5. **Complete every ledger row.**",
    "6. **Reconcile access, readiness, and freshness.**",
    "7. **Audit, then write.**"
  ];
  const inventoryStepOffsets = inventorySteps.map((step) =>
    sourceGuidance.indexOf(step)
  );
  assert(inventoryStepOffsets.every((offset) => offset >= 0));
  assert(inventoryStepOffsets.every((offset, index) =>
    index === 0 || offset > inventoryStepOffsets[index - 1]
  ));
  assert.match(sourceGuidance, /Do not call schema comparison with a\s+document ID or schema pointer until that exact document and pointer have\s+been returned and validated in this assessment/i);
  assert.match(sourceGuidance, /exact `evaluation_reference_time` when the current task or reviewer supplies\s+one; otherwise use the latest verified guard `reference_time`/i);
  assert.match(sourceGuidance, /label the\s+inventory incomplete and identify the affected rows before any summary/i);
  assert.match(sourceGuidance, /Report a version only when declared, and say\s+`not declared` otherwise/i);
  assert.match(sourceGuidance, /pagination_supported/i);
  assert.match(guidance, /## Requests to compare application API contracts/);
  assert.match(guidance, /For live `bos-identity-mcp\/v2`, follow this order[\s\S]*exact `app\.describe` resource advertised[\s\S]*exact URI[\s\S]*validate[\s\S]*`app-describe`/i);
  assert.match(guidance, /Match each operation named by the request to the exact keys[\s\S]*`describe\.operations`[\s\S]*host-authenticated HTTPS Describe capability/i);
  assert.match(guidance, /For a create-and-update comparison, request\s+both `create` and `update` together in one batch when those exact keys are\s+advertised/i);
  assert.match(guidance, /Report execution transport only when the operation's `execution\.transport`\s+field explicitly declares it[\s\S]*HTTPS Describe is the contract retrieval\s+transport[\s\S]*enumerate every field and\s+literal value present in each operation's `limits` object/i);
  assert.match(guidance, /Do not finish from native MCP\s+tool descriptors[\s\S]*schema-difference\s+output alone/i);
  assert.match(guidance, /use the validated returned operation objects as\s+the evidence for required and optional fields, effects, bounds, limits,\s+pagination, and error declarations/i);
  assert.match(guidance, /Do not use `acceptance_compare_schemas` or\s+`compare\.schemas` to establish any of those declarations/i);
  assert.match(guidance, /only after\s+the exact source documents have been observed and validated[\s\S]*copy each returned\s+`document_id` and exact schema JSON Pointer/i);
  assert.match(guidance, /Never guess,\s+reuse, or reconstruct a document identifier or schema pointer/i);
  assert.match(guidance, /\*\*Required before writing any API contract comparison:\*\*[\s\S]*`app\.describe` resource is not the operation-level HTTPS Describe response[\s\S]*reviewer-native\s+runtime, call `bos_https_describe`[\s\S]*`document_id` copied from the validated\s+resource and `operations` copied from `describe\.operations`[\s\S]*`operations: \["create", "update"\]`[\s\S]*Do not complete from\s+`app\.describe` alone/i);
  assert.match(guidance, /If the requested operation key is not advertised[\s\S]*report that part\s+of the comparison as unresolved/i);
  assert.doesNotMatch(guidance, /default_organization_label|client-preferences\.mjs|context_id/i);
  assert.match(contract, /`app\.describe`/);
  assert.match(contract, /`graph\.describe`/);
  assert.match(contract, /`services\.list`/);
  assert.match(contract, /`api\.contract\.get`/);
  assert.match(contract, /separate rows for each\s+advertised native operation[\s\S]*each schema-comparison result/i);
  assert.match(contract, /through the exact advertised\s+contract\s+reference; structural similarity does not establish a relationship/i);
  assert.match(contract, /submitted\s+schema pairs,[\s\S]*returned\s+comparison results,[\s\S]*unresolved rows/i);
  assert.match(contract, /one exact selected-identity row, coverage\s+totals, and a source-keyed reconciliation table/i);
  assert.match(contract, /Report an empty\s+input schema as a valid zero-input action[\s\S]*validation failure and recovery/i);
  assert.match(contract, /No observed counterpart[\s\S]*journey_runtime[\s\S]*unresolved rows/i);
  assert.match(contract, /audience-bound/i);
  assert.match(contract, /stale, wrong-identity or mismatched operation-context handle fails closed/i);
  await access(`${discovery.sourcePath}/scripts/validate-discovery.mjs`);
  await access(`${discovery.sourcePath}/scripts/project-contract-facts.mjs`);
  assert.match(sourceGuidance, /Use the projection's complete `execution` and `limits` rows[\s\S]*every declared field and literal value/i);
  assert.match(sourceGuidance, /public operation-Describe counts and API-contract counts describe\s+separate sets/i);
  assert.match(contract, /Keep public\s+operation-Describe counts separate from API-contract registration\/native counts/i);
  for (const reportingGuidance of [sourceGuidance, contract]) {
    assert.match(reportingGuidance, /default selection[\s\S]*omit\s+`document_ids`[\s\S]*current retained, successfully validated[\s\S]*operation-Describe[\s\S]*API-contract originals/i);
    assert.match(reportingGuidance, /`source_documents`[\s\S]*requested[\s\S]*no\s+missing\s+discovery or validation/i);
    assert.match(reportingGuidance, /`summaries_pointer`[\s\S]*`summary_count`[\s\S]*`operations_pointer`/i);
    assert.match(reportingGuidance, /`execution_groups`\/`error_groups`[\s\S]*`count` and `pointer`/i);
    assert.match(reportingGuidance, /summaries\s+are omitted[\s\S]*`summaries_pointer` first[\s\S]*every referenced group\s+completely[\s\S]*chunk offsets until complete/i);
    assert.match(reportingGuidance, /same typed row from[\s\S]*successful scoped[\s\S]*discovery\s+wrappers?/i);
    assert.match(reportingGuidance, /`summaries\.execution_groups`[\s\S]*every public operation and actual API-contract or\s+registration operation/i);
    assert.match(reportingGuidance, /method, transport,[\s\S]*context-header tuple/i);
    assert.match(reportingGuidance, /every declared response field:[\s\S]*binary header\s+names[\s\S]*event-stream query encoding, resume header, limits and reconnect\s+bounds/i);
    assert.match(reportingGuidance, /body(?:\/| and )content type/i);
    assert.match(reportingGuidance, /null transport[\s\S]*independently\s+declared method[\s\S]*context.header/i);
    assert.match(reportingGuidance, /`summaries\.error_groups`[\s\S]*general public errors[\s\S]*operation-specific or source-specific\s+errors[\s\S]*declared HTTP status[\s\S]*retryability value/i);
    assert.match(reportingGuidance, /source observations[\s\S]*declaration pointers/i);
    assert.match(reportingGuidance, /reconcile[\s\S]*every execution and error group/i);
    assert.match(reportingGuidance, /Print original-source field provenance in the final execution and error\s+ledgers for every group observation/i);
    assert.match(reportingGuidance, /`document_index` through `source_documents`[\s\S]*original `document_id`[\s\S]*`pointer` prefix/i);
    assert.match(reportingGuidance, /prefix plus `execution_pointer` plus `\/`[\s\S]*RFC 6901 escaped `field`/i);
    assert.match(reportingGuidance, /`response_pointer`[\s\S]*actually declared\s+child path/i);
    assert.match(reportingGuidance, /binary[\s\S]*(?:actual source array indexes|`\/headers` array indexes)/i);
    assert.match(reportingGuidance, /`\/query_encoding`[\s\S]*`\/resume_header`[\s\S]*`\/limits`[\s\S]*`\/reconnect`[\s\S]*original nested keys/i);
    assert.match(reportingGuidance, /absent headers[\s\S]*observed response object/i);
    assert.match(reportingGuidance, /`errors_pointer`[\s\S]*exact observed child\s+paths[\s\S]*HTTP status[\s\S]*retryability/i);
    assert.match(reportingGuidance, /explicit null retains[\s\S]*real field pointer[\s\S]*absent field[\s\S]*without inventing a missing\s+field pointer or response pointer/i);
  }

  for (const clientPath of [
    `${root}/clients/codex/plugins/bos/skills/bos-app-discovery/SKILL.md`,
    `${root}/clients/claude/plugins/bos/skills/bos-app-discovery/SKILL.md`,
    `${root}/clients/copilot/products/bos/skills/bos-app-discovery/SKILL.md`,
    `${root}/clients/gemini/extensions/bos/skills/bos-app-discovery/SKILL.md`
  ]) {
    const clientGuidance = await readFile(clientPath, "utf8");
    assert.match(clientGuidance, /## App discovery workflow/);
    assert.match(clientGuidance, /Keep app\/service lists, identity summaries, readiness checks, and tool\/workflow\s+availability lists within their requested facts/i);
    assert.match(clientGuidance, /complete contract audit\s+requires an explicit detailed or comprehensive request/i);
    assert.match(clientGuidance, /\*\*Tools and workflows:\*\*[\s\S]*`journey_registration\.contract`[\s\S]*exact `capability` and `input`[\s\S]*validate the actual response with `api-contract`/i);
    assert.match(clientGuidance, /For a read-only assessment of journey feasibility[\s\S]*raw BOSL input\/output schemas/i);
    let previousStepOffset = -1;
    for (const step of inventorySteps) {
      const stepOffset = clientGuidance.indexOf(step);
      assert(stepOffset > previousStepOffset, `${clientPath} must package inventory step ${step}`);
      previousStepOffset = stepOffset;
    }
    assert.match(clientGuidance, /Do not call schema comparison with a\s+document ID or schema pointer until that exact document and pointer have\s+been returned and validated in this assessment/i);
    assert.match(clientGuidance, /exact `evaluation_reference_time` when the current task or reviewer supplies\s+one; otherwise use the latest verified guard `reference_time`/i);
    assert.match(clientGuidance, /## Requests to compare application API contracts/);
    assert.match(clientGuidance, /For a create-and-update comparison, request\s+both `create` and `update` together in one batch when those exact keys are\s+advertised/i);
    assert.match(clientGuidance, /Report execution transport only when the operation's `execution\.transport`\s+field explicitly declares it[\s\S]*HTTPS Describe is the contract retrieval\s+transport[\s\S]*enumerate every field and\s+literal value present in each operation's `limits` object/i);
    assert.match(clientGuidance, /Do not finish from native MCP\s+tool descriptors[\s\S]*schema-difference\s+output alone/i);
    assert.match(clientGuidance, /Do not use `acceptance_compare_schemas` or\s+`compare\.schemas` to establish any of those declarations/i);
    assert.match(clientGuidance, /only after\s+the exact source documents have been observed and validated[\s\S]*copy each returned\s+`document_id` and exact schema JSON Pointer/i);
    assert.match(clientGuidance, /\*\*Required before writing any API contract comparison:\*\*[\s\S]*`app\.describe` resource is not the operation-level HTTPS Describe response[\s\S]*reviewer-native\s+runtime, call `bos_https_describe`[\s\S]*`document_id` copied from the validated\s+resource and `operations` copied from `describe\.operations`[\s\S]*`operations: \["create", "update"\]` in one request[\s\S]*exactly once[\s\S]*Do not complete from\s+`app\.describe` alone/i);
  }
});

test("Education Center packages include customer-neutral settings defaults", async () => {
  for (const path of [
    `${root}/clients/codex/plugins/education-center/config/customer-settings.template.json`,
    `${root}/clients/claude/plugins/education-center/config/customer-settings.template.json`,
    `${root}/clients/copilot/products/education-center/config/customer-settings.template.json`,
    `${root}/clients/gemini/extensions/education-center/config/customer-settings.template.json`
  ]) {
    const settings = JSON.parse(await readFile(path, "utf8"));
    assert.equal(settings.schema_version, "1");
    assert.equal(settings.brand_display_name, "");
    assert.equal(settings.organization_display_name, "");
    assert.equal(settings.organization_website_url, "");
    assert.equal(settings.location_display_name, "");
    assert.equal(settings.timezone, "");
    assert.equal(settings.mailboxes.care_com, "");
    assert.equal(settings.mailboxes.parent_communications, "");
    assert.deepEqual(settings.source_routes, {
      calimatic: "bos",
      lead_director: "bos",
      calendar: "bos",
      parent_communications: "bos",
      care_com: "bos"
    });
  }
});

test("settings products declare an included initializer", async () => {
  const education = (await listProducts()).find(
    ({ manifest }) => manifest.name === "education-center"
  )?.manifest;
  assert(education);
  assert.equal(
    education.settings_initializer,
    "education-center-customer-initialization"
  );
  assert.equal(
    education.plugin_settings_initializer,
    "bos-plugin-settings-initialization"
  );
  assert.deepEqual(validateProduct(education), []);

  const withoutInitializer = { ...education };
  delete withoutInitializer.settings_initializer;
  assert.match(
    validateProduct(withoutInitializer).join("\n"),
    /settings_template and settings_initializer must be declared together/
  );
  assert.match(
    validateProduct({ ...education, settings_initializer: "missing-skill" }).join("\n"),
    /settings_initializer must name an included skill/
  );
});

test("BOS-dependent runtimes preserve domain identity without a separate connection", async () => {
  const education = (await listProducts()).find(
    ({ manifest }) => manifest.name === "education-center"
  )?.manifest;
  assert(education);
  assert.deepEqual(validateProduct(education), []);
  assert.match(
    validateProduct({ ...education, plugin_settings_initializer: "missing-skill" })
      .join("\n"),
    /plugin_settings_initializer must name an included skill/
  );
  assert.equal(education.runtime, "bos");
  assert.deepEqual(education.dependencies, ["bos"]);
  assert.equal(education.application_name, "leaddirector");
  assert.equal(education.mcp_group_name, undefined);
  assert.equal(education.mcp_resource_url, undefined);
  assert.equal(education.codex_app_id, undefined);
});

test("settings preflight injection preserves frontmatter and adds resumable initialization", () => {
  const source = "---\nname: example\ndescription: Example.\n---\n\n# Example\n";
  const output = injectSettingsPreflight(source, "initialize-example");
  assert.match(output, /^---\nname: example\ndescription: Example\.\n---/);
  assert.match(output, /validate its customer-owned `config\/customer-settings\.json`/i);
  assert.match(output, /invoke `initialize-example`[\s\S]*immediately/i);
  assert.match(output, /initializer is already active[\s\S]*without invoking it again/i);
  assert.match(output, /Preserve the user's original request/i);
  assert.match(output, /resume the original request automatically/i);
});

test("scoped authorization preflight forbids client-selected authority", () => {
  const source = "---\nname: example\ndescription: Example.\n---\n\n# Example\n";
  const output = injectOrganizationScopePreflight(source);
  assert.match(output, /^---\nname: example\ndescription: Example\.\n---/);
  assert.match(output, /## Scoped authorization preflight/);
  assert.match(output, /server revalidates[\s\S]*organization[\s\S]*application[\s\S]*installation[\s\S]*role/i);
  assert.match(output, /restricted grants retain their exact original ceilings/i);
  assert.doesNotMatch(output, /legacy scoped-grant|single-context rules|scoped authorization flow/i);
  assert.match(output, /Never add[\s\S]*`context_id`[\s\S]*authority selector/i);
});

test("every ordinary product skill receives one scoped authorization preflight", async () => {
  for (const { manifest } of await listProducts()) {
    for (const skill of await resolveProductSkills(manifest)) {
      const guidance = await readFile(skill.skillFile, "utf8");
      const transformed = transformProductSkillGuidance(
        manifest,
        skill.name,
        guidance
      );
      const isInitializer = skill.name === manifest.settings_initializer ||
        skill.name === manifest.plugin_settings_initializer;
      if (productInitializationIndependentSkills.has(skill.name) || isInitializer) {
        continue;
      }
      assert.match(
        transformed,
        /## Scoped authorization preflight/,
        `${manifest.name}/${skill.name}`
      );
      assert.equal(
        transformed.match(/## Scoped authorization preflight/g)?.length,
        1,
        `${manifest.name}/${skill.name}`
      );
    }
  }
});

test("every active client package carries the scoped authorization preflight", async () => {
  const clientRoots = {
    codex: (name) => `${root}/clients/codex/plugins/${name}/skills`,
    claude: (name) => `${root}/clients/claude/plugins/${name}/skills`,
    copilot: (name) => `${root}/clients/copilot/products/${name}/skills`,
    gemini: (name) => `${root}/clients/gemini/extensions/${name}/skills`,
    muse: (name) => `${root}/clients/muse/plugins/${name}/skills`
  };
  for (const { manifest } of await listProducts()) {
    if (manifest.release_status !== "active") continue;
    for (const skill of await resolveProductSkills(manifest)) {
      const isInitializer = skill.name === manifest.settings_initializer ||
        skill.name === manifest.plugin_settings_initializer;
      if (productInitializationIndependentSkills.has(skill.name) || isInitializer) {
        continue;
      }
      for (const client of manifest.clients) {
        const path = `${clientRoots[client](manifest.name)}/${skill.name}/SKILL.md`;
        const guidance = await readFile(path, "utf8");
        assert.equal(
          guidance.match(/## Scoped authorization preflight/g)?.length,
          1,
          path
        );
      }
    }
  }
});

test("product initialization preflight orders client settings before plugin settings", () => {
  const source = "---\nname: example\ndescription: Example skill guidance.\n---\n\n# Example\n";
  const output = injectProductInitializationPreflight(source, {
    settingsInitializer: "initialize-client-settings",
    pluginSettingsInitializer: "initialize-plugin-settings"
  });
  assert.match(output, /## Product initialization preflight/);
  assert.match(
    output,
    /invoke `initialize-client-settings`[\s\S]*Invoke `initialize-plugin-settings`/i
  );
  assert.match(output, /preserve the pending request/i);
  assert.match(output, /live[\s\S]*plugin-service inventory/i);
  assert.match(output, /organization business profile/i);
  assert.match(output, /service-routing mismatch/i);
  assert.match(output, /enabled, selected services/i);
  assert.match(output, /resume the original request automatically/i);
});

test("every generated Education Center domain skill enforces first-run initialization", async () => {
  const education = (await listProducts()).find(
    ({ manifest }) => manifest.name === "education-center"
  )?.manifest;
  assert(education);
  const skills = await resolveProductSkills(education);
  const roots = [
    `${root}/clients/codex/plugins/education-center/skills`,
    `${root}/clients/claude/plugins/education-center/skills`,
    `${root}/clients/copilot/products/education-center/skills`,
    `${root}/clients/copilot/skills`,
    `${root}/clients/gemini/extensions/education-center/skills`
  ];
  for (const clientRoot of roots) {
    for (const skill of skills) {
      const guidance = await readFile(`${clientRoot}/${skill.name}/SKILL.md`, "utf8");
      if (skill.name === education.settings_initializer) {
        assert.match(guidance, /Run this workflow immediately after installing or upgrading/i);
        continue;
      }
      if (skill.name === education.plugin_settings_initializer) {
        assert.match(guidance, /## Product first-run preflight/, `${clientRoot}/${skill.name}`);
        assert.doesNotMatch(guidance, /## Product initialization preflight/);
        continue;
      }
      if (productInitializationIndependentSkills.has(skill.name)) {
        if (skill.name === "bos-plugin-settings") {
          assert.match(guidance, /## Route before preflight/);
        }
        assert.doesNotMatch(guidance, /## Product initialization preflight/);
        assert.doesNotMatch(guidance, /config\/customer-settings\.json/);
        continue;
      }
      assert.match(guidance, /## Product initialization preflight/, `${clientRoot}/${skill.name}`);
      assert.match(guidance, /missing file, an incomplete[\s\S]*or an invalid value/i);
      assert.match(guidance, /invoke `education-center-customer-initialization`[\s\S]*immediately/i);
      assert.match(guidance, /invoke `bos-plugin-settings-initialization`/i);
      assert.match(guidance, /reuse the product's authenticated host-owned BOS plugin binding across logical sessions/i);
      assert.match(guidance, /Only a verified identity failure requires its existing native sign-in action/);
      assert.match(guidance, /HTTP 429\/503 preserves Retry-After and stops the attempt without another grant/);
      assert.match(guidance, /resume the original request automatically/i);
    }
  }
});

test("Education Center packages include governed single-lead Agent Call operations", async () => {
  const products = await listProducts();
  const educationCenter = products.find(
    ({ manifest }) => manifest.name === "education-center"
  );
  assert(educationCenter, "education-center product must exist");
  assert(
    educationCenter.manifest.includes.includes(
      "capabilities/agent-call-operations"
    )
  );

  const skills = await resolveProductSkills(educationCenter.manifest);
  const agentCalls = skills.find(
    (skill) => skill.name === "agent-call-operations"
  );
  assert(agentCalls, "education-center must include Agent Call operations");

  const guidance = await readFile(agentCalls.skillFile, "utf8");
  const contract = await readFile(
    `${agentCalls.sourcePath}/references/capability-contract.md`,
    "utf8"
  );
  assert.match(guidance, /my-crm-record-operations/);
  assert.match(guidance, /lead_director_search_leads/);
  assert.doesNotMatch(guidance, /education_center_search_leads/);
  assert.match(guidance, /education_center_initiate_agent_call/);
  assert.match(guidance, /attributes\.available_actions\[\][\s\S]*agent_call/i);
  assert.match(
    guidance,
    /action is absent[\s\S]*stop before provider recovery or connection setup/i
  );
  assert.match(guidance, /arguments\.lead_id[\s\S]*absent or ambiguous/i);
  assert.match(guidance, /Never pass[\s\S]*record_ref[\s\S]*as `lead_id`/i);
  assert.match(guidance, /education_center_get_agent_call_status/);
  assert.match(guidance, /same-task continuation controls/);
  assert.match(guidance, /Do not end the task/);
  assert.doesNotMatch(guidance, /Refresh or reconnect.*then retry/i);
  assert.match(guidance, /exactly one lead/i);
  assert.match(guidance, /Supply no client idempotency key[\s\S]*BOS Service derives the request identity/i);
  assert.match(guidance, /exact service-returned continuation or state action/i);
  assert.match(guidance, /Never\s+resubmit the semantic dispatch request as recovery/i);
  assert.match(guidance, /follow-up questions[\s\S]*read-only/i);
  assert.match(guidance, /never invoke the call mutation/i);
  assert.match(guidance, /exact[\s\S]*service-returned bodyless state action/i);
  assert.match(guidance, /Never construct a status request[\s\S]*or replay the mutation/i);
  assert.match(guidance, /Wait exactly the[\s\S]*service-declared interval/i);
  assert.match(guidance, /Never choose a polling cadence/i);
  assert.match(guidance, /Call requested; completion not confirmed/i);
  assert.match(guidance, /Never say `dispatched`\s*from `accepted`/i);
  assert.match(guidance, /Omit internal[\s\S]*CRM status/i);
  assert.match(guidance, /provider call reference[\s\S]*call-log ID/i);
  assert.match(guidance, /Call failed — send this screenshot to BOS\s+support/i);
  assert.match(guidance, /Error code:[\s\S]*Support reference:[\s\S]*Call placement:/i);
  assert.match(guidance, /Not returned by BOS/i);
  assert.match(guidance, /invalid error\s+response[\s\S]*public tool name and timestamp/i);
  assert.match(guidance, /never replace it with a generic phrase[\s\S]*indeterminate server\s+error/i);
  assert.match(guidance, /Do not infer a root cause/i);
  assert.match(guidance, /Keep[\s\S]*repair instructions out of the user-facing error/i);
  assert.match(guidance, /authorization[\s\S]*exact secure[\s\S]*recovery action[\s\S]*BOS Service/i);
  assert.match(guidance, /After recovery is current[\s\S]*exact service-returned continuation or state action/i);
  assert.match(contract, /UUID[\s\S]*available_actions\[\][\s\S]*arguments\.lead_id/i);
  assert.match(contract, /never use[\s\S]*record_ref/i);
  assert.match(contract, /public schema excludes[\s\S]*org_id[\s\S]*phone numbers/i);
  assert.match(contract, /Metadata `run_as_role` applies only to autonomous/i);
  assert.match(contract, /without dispatching a second provider call/i);
  assert.match(contract, /latest persisted call for that lead/i);
  assert.match(contract, /It never dispatches or retries/i);
  assert.match(contract, /authenticated actor and server-selected[\s\S]*actor role/i);
  assert.match(contract, /run_as_role` applies only to autonomous/i);
  assert.match(contract, /status discovery[\s\S]*selected voice service is disconnected/i);
  assert.doesNotMatch(`${guidance}\n${contract}`, /\b(?:Twilio|Retell)\b/i);
});

test("Education Center packages include governed SendGrid campaign operations", async () => {
  const products = await listProducts();
  const educationCenter = products.find(
    ({ manifest }) => manifest.name === "education-center"
  );
  assert(educationCenter, "education-center product must exist");
  assert(
    educationCenter.manifest.includes.includes(
      "capabilities/sendgrid-campaign-operations"
    )
  );

  const skills = await resolveProductSkills(educationCenter.manifest);
  const sendgrid = skills.find(
    (skill) => skill.name === "sendgrid-campaign-operations"
  );
  assert(sendgrid, "education-center must include SendGrid campaign operations");

  const guidance = await readFile(sendgrid.skillFile, "utf8");
  const contract = await readFile(
    `${sendgrid.sourcePath}/references/capability-contract.md`,
    "utf8"
  );
  const workflow = await readFile(
    `${sendgrid.sourcePath}/references/client-workflow.md`,
    "utf8"
  );
  assert.match(guidance, /installed BOS platform connection/i);
  assert.match(guidance, /through the BOS platform MCP/i);
  assert.doesNotMatch(guidance, /installed BOS OAuth connection/i);
  assert.match(guidance, /Calimatic[\s\S]*Lead Director[\s\S]*Gmail/i);
  assert.match(guidance, /explicit approval[\s\S]*list send/i);
  assert.match(`${guidance}\n${contract}`, /education_center_send_sendgrid_campaign/);
  assert.match(guidance, /HTTP 202[\s\S]*accepted[\s\S]*delivered[\s\S]*authenticated/i);
  assert.match(guidance, /Supply no client idempotency key[\s\S]*returned state action/i);
  assert.match(contract, /pause, resume, cancel, or reschedule/i);
  assert.match(contract, /unique human opens[\s\S]*unique human clicks/i);
  assert.match(contract, /Source membership or prior correspondence alone does not establish consent/i);
  assert.match(guidance, /manifest refresh[\s\S]*same-task continuation/i);
  assert.match(guidance, /deterministic test send[\s\S]*list send/i);
  assert.match(guidance, /HTTP 202[\s\S]*accepted/i);
  assert.match(contract, /Upsert capability issue/i);
  assert.match(workflow, /returning\s+seasonal families[\s\S]*recent trials/i);
  assert.match(workflow, /display exactly[\s\S]*UTF-8 subject[\s\S]*physical address/i);
  await access(`${sendgrid.sourcePath}/scripts/validate_campaign_workflow_trace.py`);
});

test("SendGrid campaign skills require permission-based audiences", async () => {
  for (const relativePath of [
    "source/capabilities/sendgrid-campaigns/SKILL.md",
    "source/capabilities/sendgrid-campaign-operations/SKILL.md"
  ]) {
    const guidance = await readFile(`${root}/${relativePath}`, "utf8");
    assert.match(
      guidance,
      /documented (?:marketing )?(?:permission|consent)/i,
      relativePath
    );
    assert.match(
      guidance,
      /(?:purchased|rented)[\s\S]*scraped[\s\S]*harvested[\s\S]*inferred/i,
      relativePath
    );
    assert.match(
      guidance,
      /never (?:bypass|evade)[\s\S]*(?:unsubscribe|suppression|complaint|bounce)/i,
      relativePath
    );
  }
});

test("configurable review outreach resolves delivery services from the organization profile", async () => {
  const guidance = await readFile(
    `${root}/source/capabilities/review-outreach/SKILL.md`,
    "utf8"
  );
  const contract = await readFile(
    `${root}/source/capabilities/review-outreach/references/capability-contract.md`,
    "utf8"
  );
  const copyPolicy = await readFile(
    `${root}/source/capabilities/review-outreach/references/outreach-copy.md`,
    "utf8"
  );
  const templateWorkflow = await readFile(
    `${root}/source/capabilities/review-outreach/references/drive-html-template-workflow.md`,
    "utf8"
  );
  assert.match(guidance, /server-owned organization business profile/i);
  assert.match(guidance, /never maps a channel to a provider/i);
  assert.match(guidance, /Never substitute a delivery service or channel/i);
  assert.match(contract, /client supplies no provider choice/i);
  assert.doesNotMatch(
    `${guidance}\n${contract}\n${copyPolicy}\n${templateWorkflow}`,
    /\b(?:Twilio|SendGrid)\b/i
  );
});

test("review outreach is limited to consented existing families", async () => {
  const guidance = await readFile(
    `${root}/source/capabilities/review-outreach/SKILL.md`,
    "utf8"
  );
  const contract = await readFile(
    `${root}/source/capabilities/review-outreach/references/capability-contract.md`,
    "utf8"
  );
  const copyPolicy = await readFile(
    `${root}/source/capabilities/review-outreach/references/outreach-copy.md`,
    "utf8"
  );
  const policy = `${guidance}\n${contract}\n${copyPolicy}`;

  assert.match(guidance, /documented (?:permission|consent)/i);
  assert.match(guidance, /existing[\s\S]*(?:family|families)[\s\S]*(?:class|camp|service)/i);
  assert.match(
    guidance,
    /(?:enrollment|attendance|source membership|prior correspondence)[\s\S]*does not\s+establish consent/i
  );
  assert.match(
    guidance,
    /(?:purchased|rented)[\s\S]*scraped[\s\S]*harvested[\s\S]*inferred/i
  );
  assert.match(
    policy,
    /never\s+(?:bypass|evade)[\s\S]*(?:opt-out|unsubscribe)[\s\S]*suppression[\s\S]*(?:complaint|bounce|do-not-contact)/i
  );
  assert.match(policy, /stop immediately[\s\S]*(?:opt-out|unsubscribe|do-not-contact)/i);
  assert.match(guidance, /zero sends/i);
});

test("SendGrid client trace validates the governed 229-recipient acceptance path", async () => {
  const temporary = await mkdtemp(join(scratchRoot("package-model"), "sendgrid-client-trace-"));
  try {
    const tracePath = join(temporary, "trace.json");
    const metrics = (requested, suppressed, prepared, accepted, delivered) => ({
      requested,
      suppressed,
      prepared,
      accepted,
      rejected: prepared - accepted,
      delivered,
      bounced: accepted - delivered,
      unique_human_opens: 0,
      unique_human_clicks: 0,
      unsubscribes: 0,
      complaints: 0,
      conversions: 0,
      authenticated_delivery_events: delivered > 0,
      category: "ownership-transition",
      reporting_cutoff: "2026-08-20T18:00:00Z"
    });
    const trace = {
      schema_version: "education-center-sendgrid-campaign-trace/v1",
      connection: "bos",
      context_verified: true,
      same_task_continuation_supported: true,
      manifest_refresh_policy: [
        "initial_connection",
        "oauth_reconnection",
        "permission_change",
        "plugin_update",
        "capability_refresh",
        "session_replacement"
      ],
      manifest_refreshes: [{
        trigger: "capability_refresh",
        manifest_fingerprint: "sha256:manifest-v2",
        context_revalidated: true,
        preserved_fields: [
          "active_user_request",
          "campaign_draft",
          "audience_identity",
          "approval_state"
        ]
      }],
      session: {
        request_hash: "sha256:request",
        draft_id: "draft-1",
        audience_id: "audience-1",
        campaign_id: "campaign-1"
      },
      expected_eligible: 229,
      expected_named_recipients: ["Max", "Jeremy"],
      audience: {
        matched: 248,
        unique: 235,
        eligible: 229,
        excluded: 6,
        suppressed: 6,
        counts_by_source: { calimatic: 120, lead_director: 115 },
        counts_by_cohort: { returning_spring: 112, camp_customers: 139 },
        suppression_counts: { unsubscribed: 3, bounced: 2, do_not_email: 1 },
        provenance_preserved: true,
        overlapping_tags_preserved: true,
        named_recipients: [
          { display_name: "Max", included: true, governed_update: true },
          { display_name: "Jeremy", included: true, governed_update: true }
        ]
      },
      content_preview: {
        displayed_fields: [
          "subject_utf8",
          "html_utf8",
          "plain_text_utf8",
          "sender",
          "reply_to",
          "campaign_dates",
          "contact_information",
          "category",
          "unsubscribe_configuration",
          "tracking_configuration",
          "physical_address"
        ],
        exact_utf8_displayed: true,
        content_hash: "sha256:utf8-content",
        audience_version: "audience-v2",
        category: "ownership-transition"
      },
      approval: {
        explicit: true,
        send_action: "list_send",
        content_hash: "sha256:utf8-content",
        audience_version: "audience-v2"
      },
      operations: [
        {
          sequence: 1,
          mode: "test",
          service_result: {
            operation_ref: "bos-operation:test-send",
            http_status: 202,
            outcome: "accepted"
          },
          semantic_replay_result: {
            operation_ref: "bos-operation:test-send",
            http_status: 202,
            outcome: "accepted"
          },
          audience_count: 1
        },
        {
          sequence: 2,
          mode: "live",
          service_result: {
            operation_ref: "bos-operation:live-send",
            http_status: 202,
            outcome: "accepted"
          },
          semantic_replay_result: {
            operation_ref: "bos-operation:live-send",
            http_status: 202,
            outcome: "accepted"
          },
          audience_count: 229
        }
      ],
      statistics: {
        test: metrics(1, 0, 1, 1, 1),
        live: metrics(235, 6, 229, 229, 227)
      },
      diagnostics: {
        legacy_filesystem_token_used: false,
        repository_sender_script_used: false,
        direct_database_access_used: false,
        raw_sendgrid_credential_used: false,
        raw_recipient_addresses_exposed: false,
        hashed_recipient_identities: true
      },
      missing_capabilities: []
    };
    await writeFile(tracePath, JSON.stringify(trace));
    const validator =
      `${root}/source/capabilities/sendgrid-campaign-operations/scripts/validate_campaign_workflow_trace.py`;
    const { stdout } = await execFileAsync("python3", [validator, tracePath]);
    assert.deepEqual(JSON.parse(stdout), { errors: [], status: "valid" });

    const invalidTrace = structuredClone(trace);
    invalidTrace.org_id = "actor-supplied-authority";
    invalidTrace.approval.content_hash = "sha256:stale-content";
    invalidTrace.missing_capabilities = ["audience_update"];
    invalidTrace.capability_issue = {};
    await writeFile(tracePath, JSON.stringify(invalidTrace));
    await assert.rejects(
      execFileAsync("python3", [validator, tracePath]),
      (error) => {
        const result = JSON.parse(error.stdout);
        const message = result.errors.join("\n");
        assert.match(message, /forbidden authority keys: org_id/i);
        assert.match(message, /approval content hash is stale/i);
        assert.match(message, /capability issue missing issue_id/i);
        return true;
      }
    );

    const divergentReplay = structuredClone(trace);
    divergentReplay.operations[1].semantic_replay_result.operation_ref =
      "bos-operation:divergent-send";
    await writeFile(tracePath, JSON.stringify(divergentReplay));
    await assert.rejects(
      execFileAsync("python3", [validator, tracePath]),
      (error) => {
        const result = JSON.parse(error.stdout);
        assert.match(
          result.errors.join("\n"),
          /live semantic replay did not return the same service-owned result/i
        );
        return true;
      }
    );
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
});

test("application runtime packages ship agent-owned MCP lifecycle recovery", async () => {
  const products = await listProducts();
  for (const product of products.filter(({ manifest }) => manifest.runtime)) {
    const name = product.manifest.name;
    const skills = await resolveProductSkills(product.manifest);
    const client = skills.find((skill) => skill.name === "bos-mcp-client");
    assert(client, `${name} must include bos-mcp-client`);
    const guidance = await readFile(client.skillFile, "utf8");
    assert.match(guidance, /BOS owns the shared connection lifecycle/i);
    assert.match(guidance, /reconnect or reinitialize/i);
    assert.match(guidance, /Never ask the user to reconnect the product, resend the request/i);
    assert.match(guidance, /plugin\/package[\s\S]*transport\/session replacement/i);
    assert.match(guidance, /server-schema (?:updates|changes)/i);
    assert.match(guidance, /dynamic\s+domain-specific MCP services and tooling/i);
    assert.match(guidance, /permission[\s\S]*role[\s\S]*plugin-enable(?:ment)?[\s\S]*capability[\s\S]*provider[\s\S]*refresh live tool discovery/i);
    assert.match(guidance, /sanitized continuation envelope/i);
    assert.match(guidance, /same-task session/i);
    assert.match(guidance, /exact service-returned state action/i);
    assert.match(guidance, /first-action callable discovery procedure has run[\s\S]*establish a binding problem/i);
    assert.match(guidance, /Do not stop at\s+diagnosing client registration/i);
    assert.match(guidance, /invalid_client/i);
    assert.match(guidance, /stale host-owned public-client registration/i);
    assert.match(guidance, /dynamic\s+client registration/i);
    assert.match(guidance, /same sealed\s+product resource/i);
    assert.match(guidance, /restart authorization once/i);
    assert.match(guidance, /authorization_required/i);
    assert.match(guidance, /provider_authorization_required[\s\S]*original operation and recovery references[\s\S]*organization configuration/i);
    assert.match(guidance, /request interceptor around every BOS domain[\s\S]*invocation on its discovered execution surface/i);
    assert.match(guidance, /eligible managed-source, provisioning and\s+reference-only configuration actions through the same BOS MCP\/API\s+connection/i);
    assert.match(guidance, /Calimatic portal configuration/i);
    assert.match(guidance, /encrypted credential persistence; the model never receives key values/i);
    assert.match(guidance, /follow the exact[\s\S]*service-returned operation action[\s\S]*without asking the user to resubmit/i);
    assert.doesNotMatch(guidance, /call `bos_resume_operation`/i);
    assert.doesNotMatch(guidance, /unnamed endpoint as.*runtime connection/is);
    assert.match(guidance, /shared local document cache/i);
    assert.match(guidance, /current authorized\s+contexts/i);
    assert.match(guidance, /requested\/default app context through the same connection/i);
    assert.match(guidance, /request exactly those intervals plus\s+changes after its cursor/i);
    assert.match(guidance, /sync_completed_at/);
    await access(`${client.sourcePath}/scripts/shared-cache-consumer.mjs`);
    await assert.rejects(
      access(`${client.sourcePath}/scripts/document-cache.mjs`),
      (error) => error?.code === "ENOENT"
    );
    await access(`${client.sourcePath}/references/document-cache-protocol.md`);
    await access(`${client.sourcePath}/references/runtime-continuation-contract.md`);
  }
});

test("Codex reauthentication exposes native user-controlled authentication", async () => {
  const client = await readFile(
    `${root}/source/platform/bos-mcp-client/SKILL.md`,
    "utf8"
  );
  const stateMachine = await readFile(
    `${root}/source/platform/bos-guided-support/references/support-state-machine.md`,
    "utf8"
  );
  const runbook = await readFile(
    `${root}/source/platform/bos-guided-support/references/client-runbooks.md`,
    "utf8"
  );

  assert.match(client, /reauthenticationRequired/i);
  assert.match(client, /mcpServers: "\.\/\.mcp\.json"/i);
  assert.match(client, /remote HTTP entry at the BOS platform resource/i);
  assert.match(client, /no\s+`\.app\.json`\s+for Codex/i);
  assert.match(client, /HTTP 401[\s\S]*WWW-Authenticate[\s\S]*resource-metadata/i);
  assert.match(client, /After consent[\s\S]*dynamic\s+domain-specific MCP services and tooling/i);
  assert.match(client, /current authorized\s+contexts/i);
  assert.match(client, /call[\s\S]*`bos_get_context`[\s\S]*resume the original request/i);
  assert.match(client, /invalid_grant[\s\S]*Refresh token[\s\S]*replay detected/i);
  assert.match(client, /stop the refresh retry loop[\s\S]*fresh consent/i);
  assert.match(client, /Do not\s+invoke a CLI login/i);
  assert.match(client, /Do not use\s+generic app-permission tools/i);
  assert.match(
    client,
    /From BOS Operations Center, never enter[\s\S]*paste-ready prompt for a server-side\s+agent/i
  );
  assert.match(client, /refresh[\s\S]*`bos_get_context`[\s\S]*resume/i);
  assert.match(
    stateMachine,
    /reauthenticationRequired[\s\S]*Sign in[\s\S]*never[\s\S]*unavailable tools/i
  );
  assert.match(
    stateMachine,
    /invalid_grant[\s\S]*Refresh token replay[\s\S]*Sign in[\s\S]*stop the refresh retry/i
  );
  assert.match(
    stateMachine,
    /host has no[\s\S]*package MCP[\s\S]*binding/i
  );
  assert.match(
    runbook,
    /mcpServers: "\.\/\.mcp\.json"[\s\S]*remote HTTP entry using that product's/i
  );

  for (const path of [
    `${root}/clients/codex/plugins/bos/skills/bos-mcp-client/SKILL.md`,
    `${root}/clients/codex/plugins/education-center/skills/bos-mcp-client/SKILL.md`
  ]) {
    const generated = await readFile(path, "utf8");
    assert.match(generated, /reauthenticationRequired/i, path);
    assert.match(generated, /mcpServers: "\.\/\.mcp\.json"/i, path);
    assert.match(generated, /HTTP 401[\s\S]*WWW-Authenticate[\s\S]*resource-metadata/i, path);
    assert.match(generated, /After consent[\s\S]*dynamic\s+domain-specific MCP services and tooling/i, path);
    assert.match(generated, /current authorized\s+contexts/i, path);
    assert.doesNotMatch(generated, /codex mcp login/i, path);
    assert.match(generated, /Do not use\s+generic app-permission tools/i, path);
  }
});

test("implementation skill hands server work to the owning repository", async () => {
  const implementation = await readFile(
    `${root}/source/platform/implementation/SKILL.md`,
    "utf8"
  );

  assert.match(implementation, /Repository ownership boundary/i);
  assert.match(
    implementation,
    /Never enter or mutate a BOS server repository from an Operations Center task/i
  );
  assert.match(implementation, /paste-ready prompt for an agent running in the owning\s+server repository/i);
  assert.match(implementation, /server-side agent\s+independently\s+determines/i);
  assert.match(implementation, /npm run contract:check/i);
  assert.match(implementation, /npm run\s+contract:oauth-discovery-live/i);
  assert.match(implementation, /npm run\s+contract:oauth-live/i);
  assert.match(
    implementation,
    /Return exactly one continuous\s+Markdown prompt as the entire server handoff response/i
  );
});

test("repository release skill cannot cross into the BOS server repository", async () => {
  const shipIt = await readFile(
    `${root}/.agents/skills/ship-it/SKILL.md`,
    "utf8"
  );
  const repositoryInstructions = await readFile(`${root}/AGENTS.md`, "utf8");

  assert.match(shipIt, /ships BOS Operations Center only/i);
  assert.match(shipIt, /never creates or uses a sibling server worktree/i);
  assert.match(shipIt, /paste-ready prompt for an agent operating in the owning server\s+repository/i);
  assert.match(repositoryInstructions, /Never edit, commit, push, merge, or deploy BOS server code/i);
  assert.match(repositoryInstructions, /paste-ready prompt for an agent operating in\s+the owning server repository/i);
  assert.match(shipIt, /client-owned Operations Center acceptance suite/i);
  assert.match(shipIt, /contract:oauth-discovery-live/i);
  assert.match(shipIt, /exactly one continuous Markdown prompt/i);
  assert.match(repositoryInstructions, /contract:oauth-discovery-live/i);
  assert.match(repositoryInstructions, /exactly one continuous\s+Markdown prompt/i);
});

test("shipped product-MCP contracts retain native host authentication without private Vault inputs", async () => {
  const contract = JSON.parse(await readFile(`${root}/contracts/product-mcp-connections.v1.json`, "utf8"));
  assert.equal(contract.request_time_authentication.unauthenticated_transport_result, "HTTP_401_WWW_AUTHENTICATE");
  assert.equal(contract.request_time_authentication.operation_authorization, "SERVER_EVALUATED_ON_TOOLS_CALL");
  const foundation = contract.products.find(product => product.name === "bos");
  assert.equal(foundation.resource_url, "https://dfsm.ai/mcp/apps/bos/platform");
  assert.equal(foundation.oauth.authorization_endpoint, "https://dfsm.ai/api/v1/mcp/oauth/authorize");
  for (const name of ["bos", "education-center"]) {
    const directory = `${root}/clients/codex/plugins/${name}`;
    assert.equal(await pathExists(`${directory}/.app.json`), false);
    const manifest = JSON.parse(await readFile(`${directory}/.codex-plugin/plugin.json`, "utf8"));
    const metadata = JSON.parse(await readFile(`${directory}/.bos-product.json`, "utf8"));
    if (name === "education-center") {
      assert.equal(manifest.mcpServers, undefined);
      assert.equal(await pathExists(`${directory}/.mcp.json`), false);
      assert.equal(metadata.connection_owner, "bos");
      assert.equal(metadata.authentication, "bos_dependency");
      continue;
    }
    assert.equal(manifest.mcpServers, "./.mcp.json");
    const mcp = JSON.parse(await readFile(`${directory}/.mcp.json`, "utf8"));
    assert.equal(Object.keys(mcp.mcpServers).length, 1);
    const connection = Object.values(mcp.mcpServers)[0];
    assert.equal(connection.url, foundation.resource_url);
    assert.deepEqual(Object.keys(connection).sort(), ["required", "startup_timeout_sec", "tool_timeout_sec", "type", "url"]);
  }
});

test("guided support classifies OAuth invalid_client as registration recovery", async () => {
  const stateMachine = await readFile(
    `${root}/source/platform/bos-guided-support/references/support-state-machine.md`,
    "utf8"
  );
  assert.match(stateMachine, /invalid_client[\s\S]*Register product MCP/i);
  assert.match(stateMachine, /discard[\s\S]*stale[\s\S]*registration/i);
  assert.doesNotMatch(stateMachine, /invalid_client[\s\S]{0,120}Provider ready/i);
});

test("generated clients ship stale OAuth registration recovery", async () => {
  for (const path of [
    `${root}/clients/codex/plugins/bos/skills/bos-mcp-client/SKILL.md`,
    `${root}/clients/codex/plugins/education-center/skills/bos-mcp-client/SKILL.md`,
    `${root}/clients/claude/plugins/bos/skills/bos-mcp-client/SKILL.md`,
    `${root}/clients/claude/plugins/education-center/skills/bos-mcp-client/SKILL.md`,
    `${root}/clients/copilot/products/bos/skills/bos-mcp-client/SKILL.md`,
    `${root}/clients/copilot/products/education-center/skills/bos-mcp-client/SKILL.md`,
    `${root}/clients/copilot/skills/bos-mcp-client/SKILL.md`,
    `${root}/clients/gemini/extensions/bos/skills/bos-mcp-client/SKILL.md`,
    `${root}/clients/gemini/extensions/education-center/skills/bos-mcp-client/SKILL.md`
  ]) {
    const guidance = await readFile(path, "utf8");
    assert.match(guidance, /invalid_client/i, path);
    assert.match(guidance, /stale host-owned public-client registration/i, path);
    assert.match(guidance, /restart authorization once/i, path);
  }
});

test("generated runtime clients expose only the injected shared-cache consumer", async () => {
  const canonical = await readFile(
    `${root}/source/platform/bos-mcp-client/scripts/shared-cache-consumer.mjs`
  );
  for (const path of [
    `${root}/clients/codex/plugins/education-center/skills/bos-mcp-client/scripts`,
    `${root}/clients/claude/plugins/education-center/skills/bos-mcp-client/scripts`,
    `${root}/clients/copilot/products/education-center/skills/bos-mcp-client/scripts`,
    `${root}/clients/copilot/skills/bos-mcp-client/scripts`,
    `${root}/clients/gemini/extensions/education-center/skills/bos-mcp-client/scripts`
  ]) {
    assert.deepEqual(await readFile(`${path}/shared-cache-consumer.mjs`), canonical, path);
    for (const privateScript of ["document-cache.mjs", "journey-contract-cache.mjs"]) {
      await assert.rejects(
        readFile(`${path}/${privateScript}`),
        (error) => error?.code === "ENOENT",
        `${path}/${privateScript}`
      );
    }
  }
});

test("director planner repairs missing customer settings before resuming", async () => {
  const guidance = await readFile(
    `${root}/source/verticals/education-center/education-center-director-daily-planner/SKILL.md`,
    "utf8"
  );
  assert.match(guidance, /`education-center-customer-initialization` when customer settings are missing/i);
  assert.match(guidance, /run `education-center-customer-initialization` immediately/i);
  assert.doesNotMatch(guidance, /Stop when the setting is absent or invalid/);
});

test("director daily planner is camp-first at day-level detail", async () => {
  const guidance = await readFile(
    `${root}/source/verticals/education-center/education-center-director-daily-planner/SKILL.md`,
    "utf8"
  );
  const dailyContract = await readFile(
    `${root}/source/verticals/education-center/education-center-director-daily-planner/references/planner-content.md`,
    "utf8"
  );
  assert.match(guidance, /selected day[\s\S]*daily planner/);
  assert.match(guidance, /same camp-first operating hierarchy[\s\S]*day-level detail/i);
  assert.match(guidance, /material events in the following 48 hours/i);
  assert.match(dailyContract, /## Camps today/);
  assert.match(
    dailyContract,
    /Primary family phone[\s\S]*Enrollment source[\s\S]*Attendance\/arrival state/
  );
  assert.match(dailyContract, /Paid enrollment[\s\S]*Care\.com[\s\S]*Bright Horizons/);
  assert.match(dailyContract, /## Camp-family calls and exceptions/);
  assert.match(dailyContract, /## Today's timeline and upcoming events/);
  assert.match(guidance, /30 days before the reporting-period start/);
  assert.match(dailyContract, /explicitly assigned[\s\S]*camp occurrence and date/);
});

test("director report visuals use a bounded mobile-first Mermaid fallback", async () => {
  const guidance = await readFile(
    `${root}/source/verticals/education-center/education-center-director-daily-planner/SKILL.md`,
    "utf8"
  );
  const visualContract = await readFile(
    `${root}/source/verticals/education-center/education-center-director-daily-planner/references/mobile-visual.md`,
    "utf8"
  );

  assert.match(guidance, /references\/mobile-visual\.md/);
  assert.match(visualContract, /mobile-first/i);
  assert.match(visualContract, /Never create local HTML or emit a `visualize` content reference/i);
  assert.match(visualContract, /standard Markdown by default/i);
  assert.match(visualContract, /`flowchart TB`/);
  assert.match(visualContract, /never use[^\n]*`timeline`[^\n]*`gantt`[^\n]*`xychart`/i);
  assert.match(visualContract, /no more than seven nodes/i);
  assert.match(visualContract, /32 visible characters/i);
  assert.match(visualContract, /personally identifiable\s+information/i);
  assert.match(visualContract, /accessible text summary/i);
});

test("camp enrollment reports render the accepted weekly image and deduped family contacts", async () => {
  const classGuidance = await readFile(
    `${root}/source/verticals/education-center/education-center-class-operations/SKILL.md`,
    "utf8"
  );
  const directorGuidance = await readFile(
    `${root}/source/verticals/education-center/education-center-director-daily-planner/SKILL.md`,
    "utf8"
  );
  const directorFrontmatter = directorGuidance.split("---")[1];

  assert.match(
    classGuidance,
    /camp enrollments for next week with student names per\s+day and family phone numbers/i
  );
  assert.match(classGuidance, /five-column\s+Monday-Friday image/i);
  assert.match(classGuidance, /repeat each child on every day/i);
  assert.match(classGuidance, /`Student — Camp`/i);
  assert.match(classGuidance, /Include each family once/i);
  assert.match(classGuidance, /Keep phone\s+numbers out of the image/i);
  assert.match(classGuidance, /PNG output[\s\S]*SVG otherwise/i);
  assert.match(classGuidance, /Never substitute Mermaid, a Markdown-only\s+roster/i);
  assert.match(
    classGuidance,
    /run the shared document-cache\s+`begin` → source gap\/delta → `commit` → `read` workflow/i
  );
  assert.match(
    classGuidance,
    /generate from the covered cache without a\s+source content query/i
  );
  assert.match(
    classGuidance,
    /missing daily fields in one summary response do not prove that occurrence data\s+is unavailable/i
  );
  assert.match(
    classGuidance,
    /A partial or unavailable source never suppresses the image when another source\s+returned exact day-level placements/i
  );
  assert.match(
    classGuidance,
    /Do not print `daily occurrence data unavailable`/i
  );
  const renderer =
    `${root}/source/verticals/education-center/education-center-class-operations/scripts/render_week_calendar.py`;
  await access(renderer);

  const temporary = await mkdtemp(join(scratchRoot("package-model"), "camp-roster-calendar-"));
  try {
    const input = join(temporary, "week.json");
    const output = join(temporary, "week.svg");
    await writeFile(input, JSON.stringify({
      title: "Education Center Camps — Test Week",
      bh_label: "Provisional BH",
      days: [
        {
          date: "Mon Aug 10",
          paid: [{ name: "Johnny Example", camp: "Minecraft" }],
          bh: [{ name: "Jordan Example", camp: "Minecraft" }],
          care_com: [{ name: "Jamie Example", camp: "Roblox" }]
        },
        { date: "Tue Aug 11", paid: [{ name: "Johnny Example", camp: "Minecraft" }] },
        { date: "Wed Aug 12" },
        { date: "Thu Aug 13" },
        { date: "Fri Aug 14" }
      ]
    }));
    await execFileAsync("python3", [renderer, input, output]);
    const svg = await readFile(output, "utf8");
    assert.match(svg, /Johnny Example — Minecraft/);
    assert.match(svg, /Jordan Example — Minecraft/);
    assert.match(svg, /Jamie Example — Roblox/);
    assert.match(svg, /Confirmed Care\.com/);
    assert.match(svg, /Headcount: 3/);
  } finally {
    await rm(temporary, { recursive: true, force: true });
  }
  assert.match(
    directorGuidance,
    /request asks only for a class or camp roster[\s\S]*execute `education-center-class-operations`/i
  );
  assert.doesNotMatch(
    directorFrontmatter,
    /class or enrollment summary, family contact sheet/i
  );
});

test("director skill handles weekly summaries with requested or default context", async () => {
  const guidance = await readFile(
    `${root}/source/verticals/education-center/education-center-director-daily-planner/SKILL.md`,
    "utf8"
  );
  assert.match(guidance, /weekly summary, weekly director report, week-in-review/i);
  assert.match(guidance, /current local[\s\S]*Monday-through-Sunday/i);
  assert.doesNotMatch(guidance, /most recently completed[\s\S]*Monday-through-Sunday/i);
  assert.match(guidance, /“For my director” identifies\s+the report audience/i);
  assert.match(guidance, /Clarify only unresolved safe[\s\S]*organization, installation or eligible-role labels/i);
  assert.match(guidance, /Require one[\s\S]*selected, currently authorized context/i);
  assert.match(guidance, /Never ask whether to use Education Center operations, email, Calendar/i);
  assert.match(guidance, /every camp[\s\S]*student roster by day/i);
  assert.match(guidance, /primary family phone/i);
  assert.match(guidance, /Paid enrollment[\s\S]*Care\.com[\s\S]*Bright Horizons/i);
  assert.match(guidance, /parent communication notes[\s\S]*this week's camps/i);
  assert.match(guidance, /upcoming Calendar events/i);
  const weeklyContract = await readFile(
    `${root}/source/verticals/education-center/education-center-director-daily-planner/references/weekly-summary-content.md`,
    "utf8"
  );
  assert.match(weeklyContract, /## Camps this week/);
  assert.match(weeklyContract, /Day\/date[\s\S]*Primary family phone[\s\S]*Enrollment source/);
  assert.match(weeklyContract, /## Family calls and camp exceptions/);
  assert.match(weeklyContract, /## Upcoming events/);
  assert.match(weeklyContract, /confirmed but unassigned[\s\S]*Needs review/);
});

test("BOS starter prompts use concrete customer language", async () => {
  const product = (await listProducts()).find(
    ({ manifest }) => manifest.name === "bos"
  )?.manifest;
  assert(product);
  assert.deepEqual(product.default_prompts, [
    "List the BOS apps and public services accessible to my organization.",
    "Show me the tools and workflows available in each BOS app.",
    "Check which BOS apps are connected and ready to use."
  ]);
});

test("camp and student evidence honor customer-owned Care.com source routing", async () => {
  for (const relativePath of [
    "source/verticals/education-center/education-center-class-operations/SKILL.md",
    "source/verticals/education-center/education-center-student-operations/SKILL.md"
  ]) {
    const guidance = await readFile(`${root}/${relativePath}`, "utf8");
    assert.match(guidance, /source_routes\.care_com/i);
    assert.match(guidance, /`education_center_search_email_evidence`/);
    if (relativePath.includes("education-center-class-operations")) {
      assert.match(guidance, /email-account-routing/i);
    }
    assert.match(guidance, /normal Gmail connector/i);
    assert.match(guidance, /bounded lookback of up to 180 days/i);
    assert.match(guidance, /mailboxes\.care_com/i);
  }
});

test("service routing composes package defaults with preserved customer settings", async () => {
  const guidance = await readFile(
    `${root}/source/verticals/education-center/education-center-service-routing/SKILL.md`,
    "utf8"
  );
  assert.match(guidance, /customer-settings\.template\.json[\s\S]*recursively overlay/i);
  assert.match(guidance, /Package builds never rewrite the customer overlay/i);
  assert.match(guidance, /source_routes\.care_com/i);
  assert.match(guidance, /connected_gmail[\s\S]*email-account-routing/i);
  assert.match(guidance, /brand_display_name/);
  assert.match(guidance, /terminology\.brand_display_name/);
  assert.match(guidance, /customer-facing[\s\S]*franchise or brand/i);
  assert.match(guidance, /inert display text/i);
  assert.match(
    guidance,
    /server-owned[\s\S]*semantic service[\s\S]*routing[\s\S]*provider names/i
  );
});

test("email routing delivers authorized Gmail attachments as embedded resources", async () => {
  const guidance = await readFile(
    `${root}/source/capabilities/email-account-routing/SKILL.md`,
    "utf8"
  );
  assert.match(guidance, /thread_id.*message_id.*attachment_id/is);
  assert.match(guidance, /discover the current context's callable BOS tool/i);
  assert.match(guidance, /Gmail attachment download, declares a resource effect/i);
  assert.match(guidance, /bos_list_context_tools[\s\S]*bos_execute/i);
  assert.match(guidance, /exact returned tool name/i);
  assert.doesNotMatch(guidance, /gmail_get_attachment|education_center_download_email_attachment/i);
  assert.match(guidance, /provider-derived filename and MIME type/i);
  assert.match(guidance, /returned embedded resource as the downloadable result/i);
  assert.match(guidance, /raw bytes alone are an embedded downloadable resource/i);
  assert.match(guidance, /ephemeral response content/i);
  assert.match(guidance, /browser session or separate browser\s+sign-in is outside this routing path/i);
});

test("every Education Center skill applies tenant brand terminology only to display copy", async () => {
  const product = (await listProducts()).find(
    ({ manifest }) => manifest.name === "education-center"
  )?.manifest;
  assert(product);
  const skills = await resolveProductSkills(product);
  for (const skill of skills.filter(({ name }) => name.startsWith("education-center-"))) {
    const guidance = await readFile(skill.skillFile, "utf8");
    assert.match(guidance, /brand_display_name/, skill.name);
    assert.match(guidance, /customer-facing/, skill.name);
    assert.match(
      guidance,
      /brand_display_name[\s\S]*(?:Keep technical|Never interpolate)[\s\S]*identifiers/i,
      skill.name
    );
  }
});

test("Education Center initialization proposes sourced defaults with one-step acceptance", async () => {
  const guidance = await readFile(
    `${root}/source/verticals/education-center/education-center-customer-initialization/SKILL.md`,
    "utf8"
  );
  assert.match(
    guidance,
    /Recommended defaults[\s\S]*brand display name[\s\S]*organization\s+display name[\s\S]*location\s+display name[\s\S]*IANA timezone/i
  );
  assert.match(guidance, /Reply \*\*Use these defaults\*\*[\s\S]*accept all values/i);
  assert.match(guidance, /status and source/i);
  assert.match(guidance, /bos-mcp-client[\s\S]*live-tool discovery/i);
  assert.match(guidance, /Complete authentication before asking any customer-settings question/i);
  assert.match(guidance, /Connect\/Sign in[\s\S]*context discovery[\s\S]*present the recommendation/i);
  assert.match(guidance, /Claude and ChatGPT\/Codex alike[\s\S]*BOS plugin's own package-owned `\.mcp\.json` binding/i);
  assert.match(guidance, /authentication_required[\s\S]*preserve the initialization draft[\s\S]*ask[\s\S]*no settings questions/i);
  assert.match(guidance, /store it as `brand_display_name`/i);
  assert.match(guidance, /selected authorized context's organization label/i);
  assert.match(
    guidance,
    /official page for the selected[\s\S]*organization \*\*and location\*\*/i
  );
  assert.match(
    guidance,
    /confirmed brand[\s\S]*canonical organization label[\s\S]*location label[\s\S]*research the public web/i
  );
  assert.match(
    guidance,
    /official first-party[\s\S]*location landing page[\s\S]*generic brand homepage/i
  );
  assert.match(
    guidance,
    /matching organization\/location[\s\S]*(?:locality|address)/i
  );
  assert.match(
    guidance,
    /generic brand homepage as unresolved[\s\S]*known franchise location/i
  );
  assert.match(
    guidance,
    /public website research may resolve the official URL[\s\S]*never establishes or[\s\S]*changes customer identity/i
  );
  assert.doesNotMatch(guidance, /set-default-organization|client-preferences\.mjs|plugin-settings-initialization/i);
});

test("plugin settings research requires the confirmed franchise location website", async () => {
  const [guidance, contract] = await Promise.all([
    readFile(
      `${root}/source/platform/bos-plugin-settings-initialization/SKILL.md`,
      "utf8"
    ),
    readFile(
      `${root}/source/platform/bos-plugin-settings-initialization/references/initialization-contract.md`,
      "utf8"
    )
  ]);
  assert.match(
    guidance,
    /confirmed location-specific client website[\s\S]*generic brand homepage[\s\S]*unresolved[\s\S]*customer-settings initialization/i
  );
  assert.match(
    contract,
    /official[\s\S]*location-specific website[\s\S]*location-match evidence/i
  );
});

test("Bright Horizons report prompts deterministically generate the reimbursement workbook", async () => {
  const skillRoot = `${root}/source/verticals/education-center/education-center-invoice-operations`;
  const guidance = await readFile(`${skillRoot}/SKILL.md`, "utf8");
  const contract = await readFile(
    `${skillRoot}/references/bright-horizons-workbook.md`,
    "utf8"
  );
  const operatingRules = await readFile(
    `${skillRoot}/references/bright-horizons-operating-rules.md`,
    "utf8"
  );
  const builder = await readFile(
    `${skillRoot}/scripts/build_bh_invoice.mjs`,
    "utf8"
  );
  const template = JSON.parse(await readFile(
    `${skillRoot}/assets/bright-horizons-reimbursement-template.json`,
    "utf8"
  ));

  assert.match(guidance, /create a Bright Horizons report for last week/i);
  assert.match(guidance, /deterministic reimbursement\s+workbook-generation intent/i);
  assert.match(guidance, /Never invoke[\s\S]*reimbursement-report generation/i);
  assert.match(guidance, /reconcile every\s+candidate child-day[\s\S]*before building/i);
  assert.match(guidance, /one short summary plus the\s+attached workbook/i);
  assert.match(contract, /commands[\s\S]*create a Bright Horizons report for last week/i);
  assert.match(contract, /billing disposition[\s\S]*active[\s\S]*timely cancellation[\s\S]*late cancellation[\s\S]*post-start cancellation/i);
  assert.match(contract, /candidate child-day set[\s\S]*union of Calimatic[\s\S]*provider evidence/i);
  assert.match(contract, /Calimatic-only[\s\S]*provider-confirmed[\s\S]*unresolved/i);
  assert.match(contract, /row\.rate_per_day[\s\S]*50%/i);
  assert.match(contract, /attached final[\s\S]*`\.xlsx` workbook/i);
  assert.match(operatingRules, /tenant-configured provider route/i);
  assert.match(operatingRules, /configured provider billing\s+route/i);
  assert.doesNotMatch(operatingRules, /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i);
  assert.match(operatingRules, /two business days[\s\S]*5:00\s+p\.m\./i);
  assert.match(operatingRules, /mark[\s\S]*paid only after[\s\S]*funds/i);
  assert.match(operatingRules, /each business day[\s\S]*dated export|normalized\s+snapshot/i);
  assert.match(operatingRules, /within 45 calendar days/i);
  assert.match(operatingRules, /peer discussion[\s\S]*never override/i);
  assert.doesNotMatch(contract, /\$103\.00 is configured/i);
  assert.match(builder, /bright-horizons-reimbursement-template\.json/);
  assert.match(builder, /"rate_per_day"/);
  assert.doesNotMatch(builder, /configuredRatePerDay\s*=\s*103/);
  assert.doesNotMatch(builder, /(?<!path\.)resolve\(process\.cwd\(\)/);
  assert.equal(
    template.schema_version,
    "bright-horizons-reimbursement-template/v1"
  );
  assert.equal(template.worksheet_name, "Invoice");
  assert.deepEqual(template.detail.headers, [
    "Employee Name",
    "Employer",
    "Case #",
    "# of Children",
    "Date of Care",
    "# of Hours of Care",
    "Rate per Day",
    "Amount",
    "Other Comments"
  ]);
});

test("Bright Horizons builder validates the distributed template and reimbursement totals", async () => {
  const directory = await mkdtemp(join(scratchRoot("package-model"), "bos-bh-invoice-"));
  const inputPath = join(directory, "input.json");
  await writeFile(inputPath, JSON.stringify({
    date_submitted: "2026-08-11",
    center_name: "Example Center",
    address: "Example Address",
    billing_contact_name: "Example Billing Contact",
    phone_number: "555-0100",
    invoice_reference_number: "EXAMPLE_7",
    rate_per_day: 103,
    period_start: "2026-08-03",
    period_end: "2026-08-09",
    rows: [
      {
        employee_name: "Employee B",
        employer: "Employer",
        case_number: "CASE-2",
        number_of_children: 1,
        date_of_care: "2026-08-04",
        hours_of_care: 7,
        rate_per_day: 51.5,
        other_comments: "Late cancellation — 50% rate"
      },
      {
        employee_name: "Employee A",
        employer: "Employer",
        case_number: "CASE-1",
        number_of_children: 2,
        date_of_care: "2026-08-03",
        hours_of_care: 7,
        other_comments: ""
      }
    ]
  }));
  try {
    const { stdout } = await execFileAsync(
      process.execPath,
      [
        `${root}/source/verticals/education-center/education-center-invoice-operations/scripts/build_bh_invoice.mjs`,
        inputPath,
        "--validate-only"
      ],
      { cwd: root }
    );
    const result = JSON.parse(stdout);
    assert.equal(result.template_schema_version, "bright-horizons-reimbursement-template/v1");
    assert.equal(result.invoice_reference, "EXAMPLE_7");
    assert.equal(result.child_day_count, 3);
    assert.equal(result.invoice_total, 257.5);
    assert.equal(result.period_start, "2026-08-03");
    assert.equal(result.period_end, "2026-08-09");
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test("client distributions include the Bright Horizons reimbursement template", async () => {
  for (const path of [
    `${root}/clients/codex/plugins/education-center/skills/education-center-invoice-operations/assets/bright-horizons-reimbursement-template.json`,
    `${root}/clients/claude/plugins/education-center/skills/education-center-invoice-operations/assets/bright-horizons-reimbursement-template.json`,
    `${root}/clients/copilot/products/education-center/skills/education-center-invoice-operations/assets/bright-horizons-reimbursement-template.json`,
    `${root}/clients/gemini/extensions/education-center/skills/education-center-invoice-operations/assets/bright-horizons-reimbursement-template.json`
  ]) {
    await access(path);
  }
});

test("client distributions include deterministic Bright Horizons operating rules", async () => {
  for (const path of [
    `${root}/clients/codex/plugins/education-center/skills/education-center-invoice-operations/references/bright-horizons-operating-rules.md`,
    `${root}/clients/claude/plugins/education-center/skills/education-center-invoice-operations/references/bright-horizons-operating-rules.md`,
    `${root}/clients/copilot/products/education-center/skills/education-center-invoice-operations/references/bright-horizons-operating-rules.md`,
    `${root}/clients/gemini/extensions/education-center/skills/education-center-invoice-operations/references/bright-horizons-operating-rules.md`
  ]) {
    await access(path);
  }
});

test("parent communications owns the configured email-evidence route", async () => {
  const guidance = await readFile(
    `${root}/source/verticals/education-center/education-center-parent-communications/SKILL.md`,
    "utf8"
  );
  assert.match(guidance, /source_routes\.parent_communications/i);
  assert.match(guidance, /mailboxes\.parent_communications/i);
  assert.match(guidance, /email-account-routing/i);
  assert.match(guidance, /read-only correspondence evidence/i);
  assert.match(guidance, /never substitute Gmail for those channels/i);
});

test("canonical and generated skills contain no removed use-bos references", async () => {
  const roots = [`${root}/source`, `${root}/clients`];
  const failures = [];
  for (const directory of roots) {
    for (const path of await walkFiles(directory)) {
      if (!path.endsWith("SKILL.md")) continue;
      const guidance = await readFile(path, "utf8");
      if (/\buse-bos\b/.test(guidance)) failures.push(path);
    }
  }
  assert.deepEqual(failures, []);
});

test("all product manifests validate and resolve unique skills", async () => {
  const products = await listProducts();
  assert.equal(products.length, 3);
  for (const { path, manifest } of products) {
    assert.deepEqual(validateProduct(manifest, path), []);
    const skills = await resolveProductSkills(manifest);
    assert.equal(skills.length, new Set(skills.map((skill) => skill.name)).size);
  }
});

test("BOS marketplace metadata explains the platform and links to its website", async () => {
  const bos = (await listProducts()).find(
    ({ manifest }) => manifest.name === "bos"
  )?.manifest;
  assert(bos);
  assert.equal(bos.display_name, "BOS Platform");
  assert.ok(bos.description.length <= 30);
  assert.match(bos.description, /controlled AI workflows/i);
  assert.match(bos.long_description, /owns the authenticated BOS platform MCP connection/);
  assert.match(bos.long_description, /required foundation for dependent products/);
  assert.match(bos.long_description, /service gateway/);
  assert.match(bos.long_description, /authoritative business state and data stores/);
  assert.match(bos.long_description, /Authorized inputs and results/);
  assert.match(bos.long_description, /server-authorized organization, application, installation, and role selection per operation/);
  assert.doesNotMatch(bos.long_description, /static (?:registry|operation|tool|schema|catalog)/i);
  assert.match(bos.long_description, /server-enforced scope, evidence, and approvals/);
  assert.equal(bos.website_url, "https://dfsm.ai");
  assert.equal(bos.brand_color, "#061638");
  assert.equal(bos.composer_icon, "assets/bos-logo.png");
  assert.equal(bos.logo, "assets/bos-logo.png");

  const codex = pluginManifest(bos);
  assert.equal(codex.description, bos.long_description);
  assert.equal(codex.homepage, bos.website_url);
  assert.equal(codex.interface.shortDescription, bos.description);
  assert.equal(codex.interface.longDescription, bos.long_description);
  assert.equal(codex.interface.websiteURL, bos.website_url);
  assert.equal(codex.interface.brandColor, bos.brand_color);
  assert.equal(codex.interface.composerIcon, "./assets/bos-logo.png");
  assert.equal(codex.interface.logo, "./assets/bos-logo.png");
  await access(`${root}/products/bos/assets/bos-logo.png`);
  await access(`${root}/clients/codex/plugins/bos/assets/bos-logo.png`);
});

test("Education Operation Center marketplace metadata presents specific cross-system workflows", async () => {
  const education = (await listProducts()).find(
    ({ manifest }) => manifest.name === "education-center"
  )?.manifest;
  assert(education);
  assert.equal(education.display_name, "Education Operation Center");
  assert.ok(education.description.length <= 80);
  assert.match(education.description, /scheduling, partners, invoicing, and enrollment/i);
  for (const area of ["instructor scheduling", "family scheduling", "class scheduling", "partner relationship interactions", "invoicing", "enrollment information and statuses"]) {
    assert.ok(education.long_description.includes(area), area);
  }
  assert.match(education.long_description, /synthetic example, Example Learning Center/);
  assert.match(education.long_description, /example\.test partnership invoices/);
  assert.doesNotMatch(education.long_description, /Bright Horizons|Northstar Coding Academy/);
  assert.match(education.long_description, /payment records in its configured accounting system/);
  assert.match(education.long_description, /source-linked exception ledger/);
  assert.match(education.long_description, /requires BOS plus independently distributed My CRM/);
  assert.match(education.long_description, /both through BOS's existing authenticated connection/);
  assert.match(education.long_description, /deterministic workflow/);
  assert.match(education.long_description, /preserving human judgment, approvals/);
  assert.deepEqual(education.default_prompts, [
    "Initialize my education center, including its customer-facing brand name.",
    "Create today's education center operations plan.",
    "Give me a weekly summary for my director."
  ]);
  assert.equal(new Set(education.default_prompts).size, 3);
  assert.ok(education.default_prompts.every((prompt) => prompt.length <= 128));
  assert.ok(education.default_prompts.every((prompt) => !/Bright Horizons|Northstar Coding Academy/.test(prompt)));
  assert.equal(education.website_url, "https://dfsm.ai");
  assert.equal(education.brand_color, "#061638");
  assert.equal(education.composer_icon, "assets/education-center-logo.png");
  assert.equal(education.logo, "assets/education-center-logo.png");

  const codex = pluginManifest(education);
  assert.equal(codex.description, education.long_description);
  assert.equal(codex.interface.displayName, education.display_name);
  assert.equal(codex.interface.shortDescription, education.description);
  assert.equal(codex.interface.longDescription, education.long_description);
  assert.equal(codex.interface.websiteURL, education.website_url);
  assert.equal(codex.interface.brandColor, education.brand_color);
  assert.equal(codex.interface.composerIcon, "./assets/education-center-logo.png");
  assert.equal(codex.interface.logo, "./assets/education-center-logo.png");
  await access(`${root}/products/education-center/assets/education-center-logo.png`);
  await access(`${root}/clients/codex/plugins/education-center/assets/education-center-logo.png`);
});

test("GPT and every generated client publish one canonical product description", async () => {
  for (const { manifest: product } of await listProducts()) {
    if (product.release_status !== "active") continue;
    const description = productLongDescription(product);
    const submission = JSON.parse(await readFile(
      `${root}/products/${product.name}/${product.openai_submission.import_file}`,
      "utf8"
    ));
    const codex = JSON.parse(await readFile(
      `${root}/clients/codex/plugins/${product.name}/.codex-plugin/plugin.json`,
      "utf8"
    ));
    const claude = JSON.parse(await readFile(
      `${root}/clients/claude/plugins/${product.name}/.claude-plugin/plugin.json`,
      "utf8"
    ));
    const claudeMarketplace = JSON.parse(await readFile(
      `${root}/clients/claude/.claude-plugin/marketplace.json`,
      "utf8"
    ));
    const rootClaudeMarketplace = JSON.parse(await readFile(
      `${root}/.claude-plugin/marketplace.json`,
      "utf8"
    ));
    const gemini = JSON.parse(await readFile(
      `${root}/clients/gemini/extensions/${product.name}/gemini-extension.json`,
      "utf8"
    ));
    const antigravity = JSON.parse(await readFile(
      `${root}/clients/gemini/extensions/${product.name}/plugin.json`,
      "utf8"
    ));
    const copilotReadme = await readFile(
      `${root}/clients/copilot/products/${product.name}/README.md`,
      "utf8"
    );

    assert.equal(submission.app_info.description, description, `${product.name} GPT`);
    assert.equal(codex.description, description, `${product.name} Codex`);
    assert.equal(codex.interface.longDescription, description, `${product.name} Codex interface`);
    assert.equal(claude.description, description, `${product.name} Claude`);
    assert.equal(
      claudeMarketplace.plugins.find(({ name }) => name === product.name)?.description,
      description,
      `${product.name} Claude marketplace`
    );
    assert.equal(
      rootClaudeMarketplace.plugins.find(({ name }) => name === product.name)?.description,
      description,
      `${product.name} root Claude marketplace`
    );
    assert.equal(gemini.description, description, `${product.name} Gemini`);
    assert.equal(
      antigravity.description,
      `${description} Client package release ${product.version}.`,
      `${product.name} Antigravity`
    );
    assert.match(copilotReadme, new RegExp(description.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  }
});

test("products retain application identity while BOS owns active transport", async () => {
  const products = await listProducts();
  assert.deepEqual(
    Object.fromEntries(
      products.map(({ manifest }) => [
        manifest.name,
        [manifest.application_name, manifest.mcp_group_name]
      ])
    ),
    {
      bos: ["bos", "platform"],
      "education-center": ["leaddirector", undefined],
      "video-ads": ["leaddirector", "video-ads"]
    }
  );
  for (const { manifest } of products) {
    assert.equal("mcp_application" in manifest, false);
    assert.equal("mcp_resource_group" in manifest, false);
    assert.equal("installed_app_id" in manifest, false);
  }
});

test("runtime package model materializes only owned connections", async () => {
  for (const { manifest } of await listProducts()) {
    if (!ownsHostConnection(manifest)) {
      assert.throws(() => materializeMcpUrl(manifest), /Only the connection owner/);
      assert.equal(pluginManifest(manifest).mcpServers, undefined);
      continue;
    }
    const expected = manifest.mcp_resource_url;
    assert.equal(materializeMcpUrl(manifest), expected);
    const gemini = await geminiExtensionManifest(manifest);
    assert.equal(gemini.mcpServers[manifest.mcp_server_name ?? manifest.mcp_group_name].httpUrl, expected);
    assert.deepEqual(gemini.mcpServers[manifest.mcp_server_name ?? manifest.mcp_group_name].oauth, { enabled: true });
    assert.doesNotMatch(JSON.stringify(gemini), /BOS_INSTALLED_APP_ID|installed_app_id/);
    const geminiDesktop = await geminiPluginMcpManifest(manifest);
    assert.equal(geminiDesktop.mcpServers[manifest.mcp_server_name ?? manifest.mcp_group_name].serverUrl, expected);
    const copilot = await copilotMcpManifest(manifest);
    assert.equal(copilot.mcpServers[manifest.mcp_server_name ?? manifest.mcp_group_name].url, expected);
    assert.equal(copilot.mcpServers[manifest.mcp_server_name ?? manifest.mcp_group_name].headers, undefined);
  }
});

test("BOS OAuth targets and generated product metadata derive from product.json", async () => {
  const expected = canonicalBosProduct.oauth;
  assert.deepEqual(oauthTargetContract(canonicalBosProduct), expected);
  for (const path of [
    "clients/codex/plugins/bos/.bos-product.json",
    "clients/claude/plugins/bos/.bos-product.json",
    "clients/copilot/products/bos/.bos-product.json",
    "clients/gemini/extensions/bos/.bos-product.json"
  ]) {
    const generated = JSON.parse(await readFile(`${root}/${path}`, "utf8"));
    assert.deepEqual(generated.oauth, expected, path);
  }
  const codexMcp = JSON.parse(await readFile(
    `${root}/clients/codex/plugins/bos/.mcp.json`,
    "utf8"
  ));
  assert.deepEqual(codexMcp, {
    mcpServers: {
      "BOS-Platform": {
        type: "http",
        url: canonicalBosProduct.mcp_resource_url,
        required: false,
        startup_timeout_sec: canonicalBosProduct.codex_mcp_startup_timeout_sec,
        tool_timeout_sec: canonicalBosProduct.codex_mcp_tool_timeout_sec
      }
    }
  });
});

test("runtime products declare credential-free OAuth bindings", async () => {
  const runtimeProducts = (await listProducts())
    .map(({ manifest }) => manifest)
    .filter(ownsHostConnection);
  for (const product of runtimeProducts) {
    const gemini = await geminiExtensionManifest(product);
    assert.equal(gemini.settings, undefined);
    assert.equal(gemini.mcpServers[product.mcp_server_name ?? product.mcp_group_name].headers, undefined);
    const copilot = await copilotMcpManifest(product);
    assert.equal(copilot.mcpServers[product.mcp_server_name ?? product.mcp_group_name].headers, undefined);
  }
});

test("Copilot products bundle GitHub's repository MCP configuration", async () => {
  for (const { manifest: product } of await listProducts()) {
    if (product.release_status === "disabled") continue;
    if (!product.clients.includes("copilot")) continue;
    const productRoot = `${root}/clients/copilot/products/${product.name}`;
    if (!ownsHostConnection(product)) {
      await assert.rejects(access(`${productRoot}/.github/mcp.json`));
      const readme = await readFile(`${productRoot}/README.md`, "utf8");
      assert.match(readme, /uses the BOS connection/i);
      continue;
    }
    const config = JSON.parse(
      await readFile(`${productRoot}/.github/mcp.json`, "utf8")
    );
    assert.deepEqual(Object.keys(config.mcpServers), [product.mcp_server_name ?? product.mcp_group_name]);
    assert.deepEqual(config.mcpServers[product.mcp_server_name ?? product.mcp_group_name], {
      type: "http",
      url: product.mcp_resource_url,
      tools: ["*"]
    });
    assert.doesNotMatch(
      JSON.stringify(config),
      /BOS_INSTALLED_APP_ID|installed_app_id/
    );
    const readme = await readFile(`${productRoot}/README.md`, "utf8");
    assert.equal(config.mcpServers[product.mcp_server_name ?? product.mcp_group_name].headers, undefined);
    assert.match(readme, /complete BOS sign-in/i);
    assert.match(
      readme,
      new RegExp(product.mcp_resource_url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    );
  }
});

test("package schema requires product-owned runtime and BOS dependencies", () => {
  const base = {
    schema_version: "1",
    name: "bos",
    version: "1.0.0",
    display_name: "Example",
    description: "Example runtime package.",
    publisher: "Example Publisher",
    category: "Productivity",
    authentication: "ON_INSTALL",
    dependencies: [],
    release_status: "active",
    clients: ["codex"],
    includes: ["platform/bos-mcp-client"],
    runtime: "bos",
    connection_owner: "bos",
    application_name: "bos",
    mcp_group_name: "platform",
    mcp_resource_url: "https://example.com/mcp/apps/bos/platform",
    codex_mcp_startup_timeout_sec: 180,
    codex_mcp_tool_timeout_sec: 180,
    oauth: {
      authorization_server_issuer: "https://example.com",
      authorization_endpoint: "https://example.com/api/v1/mcp/oauth/authorize",
      identity_provider: "google",
      identity_provider_authorization_endpoint: "https://accounts.google.com/o/oauth2/v2/auth",
      provider_account_selection_policy: "ALWAYS_SELECT_ACCOUNT",
      provider_account_selection_prompt: "select_account"
    },
    runtime_verification_tools: ["bos_get_context"],
    openai_submission: {
      import_file: "openai/openai-marketplace-test-cases.json",
      directory_icon: "openai/directory-icon.png",
      composer_icon: "openai/composer-icon.png",
      skills_archive: "openai/bos-skills.zip"
    },
    default_prompts: []
  };
  assert.deepEqual(validateProduct(base), []);
  assert.deepEqual(
    validateProduct({
      ...base,
      long_description: "A longer marketplace description.",
      website_url: "https://example.com"
    }),
    []
  );
  assert.match(
    validateProduct({ ...base, website_url: "http://example.com" }).join("\n"),
    /website_url must be an absolute HTTPS URL/
  );
  assert.match(
    validateProduct({ ...base, includes: ["platform/planning"] }).join("\n"),
    /runtime requires platform\/bos-mcp-client/
  );
  assert.match(
    validateProduct({ ...base, mcp_application: "leaddirector" }).join("\n"),
    /unknown field mcp_application/
  );
  assert.match(
    validateProduct({ ...base, credential_env_var: "EXAMPLE_BOS_CREDENTIAL" }).join("\n"),
    /unknown field credential_env_var/
  );
  const { mcp_group_name: _removed, ...incomplete } = base;
  assert.match(validateProduct(incomplete).join("\n"), /runtime requires application_name, mcp_group_name/);
  const { oauth: _oauthRemoved, ...missingOAuth } = base;
  assert.match(
    validateProduct(missingOAuth).join("\n"),
    /runtime requires a complete OAuth target contract/
  );
  assert.match(
    validateProduct({
      ...base,
      oauth: { ...base.oauth, authorization_endpoint: "https://other.example/authorize" }
    }).join("\n"),
    /authorization_endpoint must be an exact HTTPS endpoint on the authorization-server issuer/
  );
  assert.match(
    validateProduct({
      ...base,
      oauth: { ...base.oauth, identity_provider: "other" }
    }).join("\n"),
    /identity_provider must be google/
  );
  assert.match(
    validateProduct({
      ...base,
      oauth: { ...base.oauth, provider_account_selection_prompt: "consent" }
    }).join("\n"),
    /must require select_account/
  );
  assert.match(
    validateProduct({ ...base, codex_connector: {} }).join("\n"),
    /unknown field codex_connector/
  );
  assert.match(
    validateProduct({ ...base, name: "education-center", authentication: "ON_USE" }).join("\n"),
    /subservice products must depend on bos/
  );
  assert.match(
    validateProduct({ ...base, authentication: "ON_USE" }).join("\n"),
    /BOS authentication must be ON_INSTALL/
  );
  assert.match(
    validateProduct({ ...base, codex_mcp_startup_timeout_sec: 30 }).join("\n"),
    /codex_mcp_startup_timeout_sec greater than 30/
  );
  for (const value of [undefined, 0, 30, 180.5, "180"]) {
    assert.match(
      validateProduct({ ...base, codex_mcp_tool_timeout_sec: value }).join("\n"),
      /codex_mcp_tool_timeout_sec greater than 30/
    );
  }
  const subservice = {
    ...base,
    name: "education-center",
    authentication: "ON_USE",
    dependencies: ["bos"],
    application_name: "leaddirector",
    mcp_group_name: "education-center",
    mcp_resource_url: "https://example.com/mcp/apps/leaddirector/education-center",
    includes: ["platform/bos-mcp-client"]
  };
  for (const field of ["mcp_group_name", "mcp_resource_url", "oauth", "codex_mcp_startup_timeout_sec", "codex_mcp_tool_timeout_sec"]) delete subservice[field];
  assert.deepEqual(validateProduct(subservice), []);
  const independentDependency = {
    name: "my-crm",
    distribution: "independent",
    required_skills: ["my-crm-record-operations", "my-crm-customer-journey"],
    required_runtime_verification_tools: [
      "lead_director_search_leads",
      "lead_director_get_customer_journey"
    ]
  };
  assert.deepEqual(validateProduct({
    ...subservice,
    independent_product_dependencies: [independentDependency]
  }), []);
  assert.match(validateProduct({
    ...subservice,
    independent_product_dependencies: [{
      ...independentDependency,
      distribution: "same-marketplace"
    }]
  }).join("\n"), /independent product distribution must be independent/);
  assert.match(validateProduct({
    ...subservice,
    independent_product_dependencies: [{
      ...independentDependency,
      name: "bos"
    }]
  }).join("\n"), /independent product dependency names must be unique external products/);
  assert.match(validateProduct({
    ...subservice,
    independent_product_dependencies: [{
      ...independentDependency,
      required_skills: []
    }]
  }).join("\n"), /required_skills must contain unique public names/);
  assert.match(validateProduct({
    ...subservice,
    independent_product_dependencies: [{
      ...independentDependency,
      transport: "bos"
    }]
  }).join("\n"), /complete closed contract/);
  assert.match(validateProduct({ ...subservice, oauth: base.oauth }).join("\n"), /dependent products cannot declare oauth/);
  assert.match(validateProduct({ ...subservice, connection_owner: subservice.name }).join("\n"), /BOS connection ownership/);
  assert.match(
    validateProduct({ ...subservice, authentication: "ON_INSTALL" }).join("\n"),
    /subservice authentication policy must be ON_USE/
  );
});

test("Video Ads composes workflows with its own disabled product endpoint", async () => {
  const products = await listProducts();
  const videoAds = products.find(
    ({ manifest }) => manifest.name === "video-ads"
  )?.manifest;
  assert(videoAds);
  assert.equal(videoAds.brand_color, "#061638");
  assert.equal(videoAds.composer_icon, "assets/marketing-director-logo.png");
  assert.equal(videoAds.logo, "assets/marketing-director-logo.png");
  const manifest = pluginManifest(videoAds);
  assert.equal(manifest.interface.composerIcon, "./assets/marketing-director-logo.png");
  assert.equal(manifest.interface.logo, "./assets/marketing-director-logo.png");
  await access(`${root}/products/video-ads/assets/marketing-director-logo.png`);
  assert.equal(videoAds.runtime, "bos");
  assert.deepEqual(videoAds.dependencies, ["bos"]);
  assert.equal(videoAds.application_name, "leaddirector");
  assert.equal(videoAds.mcp_group_name, "video-ads");
  assert.equal(videoAds.release_status, "disabled");
  assert.equal("credential_env_var" in videoAds, false);
  const skills = await resolveProductSkills(videoAds);
  assert.deepEqual(
    skills.map((skill) => skill.name),
    [
      "bos-mcp-client",
      "bos-plugin-settings",
      "bos-plugin-settings-initialization",
      "submit-feedback",
      "manage-customer-extension",
      "video-ad-briefing",
      "video-ad-generation",
      "video-ad-drive-delivery"
    ]
  );
});

test("disabled products are absent while active runtime products remain scoped", async () => {
  await access(`${root}/clients/codex/plugins/bos/.mcp.json`);
  await assert.rejects(access(`${root}/clients/codex/plugins/video-ads`));
  await access(`${root}/clients/claude/plugins/bos/.mcp.json`);
  await assert.rejects(access(`${root}/clients/claude/plugins/video-ads`));
  await assert.rejects(access(`${root}/clients/codex/plugins/education-center/.mcp.json`));
  const codexMcp = JSON.parse(await readFile(
    `${root}/clients/codex/plugins/bos/.mcp.json`,
    "utf8"
  ));
  assert.deepEqual(codexMcp, {
    mcpServers: {
      "BOS-Platform": {
        type: "http",
        url: canonicalBosProduct.mcp_resource_url,
        required: false,
        startup_timeout_sec: canonicalBosProduct.codex_mcp_startup_timeout_sec,
        tool_timeout_sec: canonicalBosProduct.codex_mcp_tool_timeout_sec
      }
    }
  });
  await assert.rejects(access(`${root}/clients/codex/plugins/bos/.app.json`));
  await assert.rejects(
    access(`${root}/clients/claude/plugins/education-center/.mcp.json`)
  );
});

test("disabled product inventory is generated for idempotent client pruning", async () => {
  const inventory = JSON.parse(
    await readFile(`${root}/clients/disabled-products.json`, "utf8")
  );
  assert.deepEqual(inventory, {
    schema_version: "1",
    products: [
      {
        name: "video-ads",
        application_name: "leaddirector",
        mcp_group_name: "video-ads"
      }
    ]
  });
});

test("BOS owns OAuth and Education Center delegates through its dependency", async () => {
  const educationManifest = (await listProducts()).find(
    ({ manifest }) => manifest.name === "education-center"
  ).manifest;
  const codexRoot = `${root}/clients/codex/plugins/bos`;
  const metadata = JSON.parse(await readFile(`${codexRoot}/.bos-product.json`, "utf8"));
  const plugin = JSON.parse(await readFile(`${codexRoot}/.codex-plugin/plugin.json`, "utf8"));
  const codexMcp = JSON.parse(await readFile(`${codexRoot}/.mcp.json`, "utf8"));
  assert.equal(metadata.application_name, "bos");
  assert.equal(metadata.mcp_group_name, "platform");
  assert.equal(metadata.resource_url, codexMcp.mcpServers["BOS-Platform"].url);
  assert.equal(Object.hasOwn(codexMcp.mcpServers["BOS-Platform"], "oauth_resource"), false);
  assert.equal(codexMcp.mcpServers["BOS-Platform"].required, false);
  assert.equal(
    codexMcp.mcpServers["BOS-Platform"].startup_timeout_sec,
    canonicalBosProduct.codex_mcp_startup_timeout_sec
  );
  assert.equal(plugin.mcpServers, "./.mcp.json");
  assert.equal(plugin.apps, undefined);
  await assert.rejects(access(`${codexRoot}/.app.json`));

  const claudeRoot = `${root}/clients/claude/plugins/bos`;
  const claudeMetadata = JSON.parse(await readFile(
    `${claudeRoot}/.bos-product.json`,
    "utf8"
  ));
  const claudePlugin = JSON.parse(await readFile(
    `${claudeRoot}/.claude-plugin/plugin.json`,
    "utf8"
  ));
  assert.equal("connection_scope" in claudeMetadata, false);
  assert.equal(
    claudeMetadata.resource_url,
    canonicalBosProduct.mcp_resource_url
  );
  assert.equal(claudePlugin.mcpServers, "./.mcp.json");
  assert.equal("userConfig" in claudePlugin, false);
  const claudeMcp = JSON.parse(await readFile(`${claudeRoot}/.mcp.json`, "utf8"));
  assert.deepEqual(claudeMcp, {
    mcpServers: {
      "BOS-Platform": {
        type: "http",
        url: canonicalBosProduct.mcp_resource_url
      }
    }
  });
  await assert.rejects(access(`${claudeRoot}/CONNECTORS.md`));
  const educationRoot = `${root}/clients/codex/plugins/education-center`;
  await assert.rejects(access(`${educationRoot}/.app.json`));
  const educationMetadata = JSON.parse(await readFile(`${educationRoot}/.bos-product.json`, "utf8"));
  assert.equal(educationMetadata.connection_owner, "bos");
  assert.deepEqual(educationMetadata.dependency_products, ["bos", "my-crm"]);
  assert.deepEqual(
    educationMetadata.independent_product_dependencies,
    educationManifest.independent_product_dependencies
  );
  assert.equal(educationMetadata.authentication, "bos_dependency");
  assert.equal(educationMetadata.resource_url, undefined);
});

test("Claude distribution is a marketplace of self-contained plugins", async () => {
  const marketplace = JSON.parse(
    await readFile(
      `${root}/clients/claude/.claude-plugin/marketplace.json`,
      "utf8"
    )
  );
  assert.equal(marketplace.name, "bos-education-center");
  assert.equal(
    marketplace.plugins.every(({ version }) => version === undefined),
    true,
    "Claude marketplace entries must defer to plugin.json as the single version authority"
  );
  assert.deepEqual(
    marketplace.plugins.map(({ name, source }) => ({ name, source })),
    [
      { name: "bos", source: "./plugins/bos" },
      {
        name: "education-center",
        source: "./plugins/education-center"
      },
    ]
  );
  await assert.rejects(
    access(`${root}/clients/claude/.claude-plugin/plugin.json`),
    /ENOENT/
  );
  await assert.rejects(access(`${root}/clients/claude/.mcp.json`), /ENOENT/);
  const educationCenterReadme = await readFile(
    `${root}/clients/claude/plugins/education-center/README.md`,
    "utf8"
  );
  assert.match(educationCenterReadme, /authenticated adult/);
  assert.match(educationCenterReadme, /Students and minors are data subjects/);
  assert.match(educationCenterReadme, /minimum-necessary disclosure/);
  assert.match(educationCenterReadme, /https:\/\/dfsm\.ai\/apps\/bos\/privacy\.html/);

  await access(`${root}/.claude-plugin/marketplace.json`);

  const educationCenterManifest = JSON.parse(
    await readFile(
      `${root}/clients/claude/plugins/education-center/.claude-plugin/plugin.json`,
      "utf8"
    )
  );
  assert.equal(educationCenterManifest.mcpServers, undefined);
  assert.equal("userConfig" in educationCenterManifest, false);
  await assert.rejects(
    access(`${root}/clients/claude/plugins/education-center/.mcp.json`)
  );

  await assert.rejects(access(`${root}/clients/claude/plugins/video-ads`));
});

test("generated clients use host-native BOS connections without local transport", async () => {
  for (const client of ["codex", "claude", "copilot", "gemini", "muse"]) {
    const files = await walkFiles(`${root}/clients/${client}`);
    assert.equal(files.some((path) => /bos_mcp_broker\.py$/.test(path)), false);
    assert.equal(files.some((path) => /__pycache__|\.pyc$|\/bin\//.test(path)), false);
    for (const path of files.filter((path) => path.endsWith(".mcp.json"))) {
      const content = await readFile(path, "utf8");
      assert.doesNotMatch(content, /"command"|"stdio"|127\.0\.0\.1/);
    }
  }
});

test("one Gemini extension bundles CLI and Antigravity Desktop with OAuth MCP", async () => {
  const products = await listProducts();
  for (const { manifest: product } of products) {
    if (product.release_status === "disabled") continue;
    if (!product.clients.includes("gemini")) continue;
    const extensionRoot = `${root}/clients/gemini/extensions/${product.name}`;
    const manifest = JSON.parse(
      await readFile(`${extensionRoot}/gemini-extension.json`, "utf8")
    );
    const desktopPlugin = JSON.parse(
      await readFile(`${extensionRoot}/plugin.json`, "utf8")
    );
    const readme = await readFile(`${extensionRoot}/README.md`, "utf8");
    assert.equal(manifest.name, product.name);
    assert.equal(manifest.version, product.version);
    assert.deepEqual(desktopPlugin, geminiPluginManifest(product));
    assert.match(
      desktopPlugin.description,
      new RegExp(`Client package release ${product.version.replaceAll(".", "\\.")}\\.$`)
    );
    assert.match(
      readme,
      new RegExp(`gemini extensions install clients/gemini/extensions/${product.name}`)
    );
    assert.match(readme, /\/extensions list/);
    assert.match(readme, /\/skills list/);
    assert.match(readme, new RegExp(`gemini extensions update ${product.name}`));
    assert.match(readme, /Antigravity 2\.0 Desktop/);
    assert.match(readme, /~\/\.gemini\/config\/plugins\//);
    assert.match(readme, /scripts\/clean-install-antigravity\.sh/);
    assert.match(readme, /DELETE ALL BOS ANTIGRAVITY CUSTOMIZATIONS/);
    assert.match(readme, /clean install/i);
    assert.match(readme, /without backups/);
    if (!ownsHostConnection(product)) {
      assert.equal(manifest.mcpServers, undefined);
      await assert.rejects(access(`${extensionRoot}/mcp_config.json`));
      assert.match(readme, /uses the BOS connection/i);
      continue;
    }
    assert.match(readme, new RegExp(`/mcp auth ${product.mcp_server_name ?? product.mcp_group_name}`));
    assert.match(readme, /Settings > Customizations/);
    assert.match(readme, /Authenticate/);
    assert.match(
      readme,
      new RegExp(product.mcp_resource_url.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"))
    );
    assert.deepEqual(Object.keys(manifest.mcpServers), [product.mcp_server_name ?? product.mcp_group_name]);
    const server = manifest.mcpServers[product.mcp_server_name ?? product.mcp_group_name];
    assert.equal(
      server.httpUrl,
      product.mcp_resource_url
    );
    assert.equal(server.url, undefined);
    assert.equal(server.command, undefined);
    assert.deepEqual(server.oauth, { enabled: true });
    assert.equal(server.headers, undefined);
    assert.equal(manifest.settings, undefined);
    const desktopMcp = JSON.parse(
      await readFile(`${extensionRoot}/mcp_config.json`, "utf8")
    );
    assert.deepEqual(desktopMcp, await geminiPluginMcpManifest(product));
    assert.equal(
      desktopMcp.mcpServers[product.mcp_server_name ?? product.mcp_group_name].serverUrl,
      product.mcp_resource_url
    );
    assert.doesNotMatch(
      JSON.stringify(manifest),
      /BOS_INSTALLED_APP_ID|installed_app_id/
    );

    const skills = await resolveProductSkills(product);
    for (const skill of skills) {
      await access(`${extensionRoot}/skills/${skill.name}/SKILL.md`);
    }
  }
});

test("Gemini client package provides one CLI and desktop extension umbrella", async () => {
  const readme = await readFile(`${root}/clients/gemini/README.md`, "utf8");
  assert.match(readme, /gemini extensions install clients\/gemini\/extensions\/bos/);
  assert.match(
    readme,
    /gemini extensions install clients\/gemini\/extensions\/education-center/
  );
  assert.match(readme, /Antigravity 2\.0 Desktop/);
  assert.match(readme, /~\/\.gemini\/config\/plugins/);
  assert.match(readme, /scripts\/clean-install-antigravity\.sh/);
  assert.match(readme, /DELETE ALL BOS ANTIGRAVITY CUSTOMIZATIONS/);
  assert.match(readme, /clean installer/);
  assert.match(readme, /without backups/);
  assert.match(readme, /After each Git pull, restart Antigravity/);
  assert.match(readme, /\/mcp auth BOS-Platform/);
  assert.match(readme, /Settings > Customizations/);
  assert.doesNotMatch(readme, /API key|sensitive BOS setting/i);
  assert.match(readme, /\/extensions list/);
  assert.match(readme, /\/skills list/);
});

test("feedback contract uses the BOS app with service-owned request identity", async () => {
  const metadata = JSON.parse(await readFile(
    `${root}/clients/codex/plugins/bos/.bos-product.json`,
    "utf8"
  ));
  const codexMcp = JSON.parse(await readFile(
    `${root}/clients/codex/plugins/bos/.mcp.json`,
    "utf8"
  ));
  const url = canonicalBosProduct.mcp_resource_url;
  assert.equal(metadata.resource_url, url);
  assert.equal(metadata.resource_url, codexMcp.mcpServers["BOS-Platform"].url);
  assert.doesNotMatch(JSON.stringify({ metadata, codexMcp }), /BOS_INSTALLED_APP_ID/);

  const skill = await readFile(
    `${root}/source/platform/submit-feedback/SKILL.md`,
    "utf8"
  );
  const contract = await readFile(
    `${root}/source/platform/submit-feedback/references/feedback-contract.md`,
    "utf8"
  );
  assert.match(skill, /Do not send execution-scope fields/);
  assert.match(skill, /explicit request[\s\S]*confirmed default[\s\S]*fresh authorized contexts/i);
  assert.match(skill, /Clarify unresolved safe-label choices/i);
  assert.match(skill, /authentication[\s\S]*recovery only for rejected identity proof/i);
  assert.doesNotMatch(skill, /Select exactly one authorized scope/i);
  assert.match(skill, /Supply no client submission identity[\s\S]*BOS Service derives request identity/i);
  assert.match(skill, /follow only the exact service-returned state action/i);
  assert.match(skill, /Do not claim triage, assignment, prioritization/);
  const expectedErrorCodes = [
    "authentication_required",
    "context_required",
    "authorization_denied",
    "invalid_request",
    "invalid_target",
    "rate_limited",
    "service_unavailable",
    "conflict"
  ];
  const feedbackErrorCodes = (content) => {
    const errorSection = content.split("## Errors\n", 2)[1].split("\nThe client supplies", 1)[0];
    return [...errorSection.matchAll(/^- `([a-z][a-z0-9_]*)`:/gmu)]
      .map((match) => match[1]);
  };
  assert.deepEqual(feedbackErrorCodes(contract), expectedErrorCodes);
  assert.doesNotMatch(
    contract,
    /missing_bos_authentication|missing_or_ambiguous_scope|feedback_create_not_allowed|invalid_feedback_payload|feedback_target_not_resolved|feedback_rate_limit_exceeded|feedback_storage_unavailable|idempotency_conflict|`forbidden`|`unavailable`|`409`/u
  );
  assert.match(contract, /exact string in the BOS response's `error\.code`/u);
  assert.match(contract, /Do not infer[\s\S]*HTTP status[\s\S]*secondary reason[\s\S]*client-owned vocabulary/u);
  assert.doesNotMatch(contract, /"org_id"|"app_code"|"installed_app_id"/);

  const products = await listProducts();
  const roots = {
    codex: `${root}/clients/codex/plugins`,
    claude: `${root}/clients/claude/plugins`,
    copilot: `${root}/clients/copilot/products`,
    gemini: `${root}/clients/gemini/extensions`,
    muse: `${root}/clients/muse/plugins`
  };
  for (const {manifest} of products) {
    if (manifest.release_status === "disabled") continue;
    const skills = await resolveProductSkills(manifest);
    if (!skills.some((entry) => entry.name === "submit-feedback")) continue;
    for (const client of manifest.clients) {
      const generated = await readFile(
        `${roots[client]}/${manifest.name}/skills/submit-feedback/references/feedback-contract.md`,
        "utf8"
      );
      assert.deepEqual(
        feedbackErrorCodes(generated),
        expectedErrorCodes,
        `${client}/${manifest.name} feedback error vocabulary`
      );
    }
  }
});

test("Education Center composition contains only approved shared runtime foundations", async () => {
  const products = await listProducts();
  const byName = Object.fromEntries(
    products.map(({ manifest }) => [manifest.name, manifest])
  );
  const educationCenter = await resolveProductSkills(byName["education-center"]);
  assert(educationCenter.some((skill) => skill.name === "education-center-class-operations"));
  assert(educationCenter.some((skill) => skill.name === "education-center-customer-initialization"));
  const bos = await resolveProductSkills(byName.bos);
  const bosNames = new Set(bos.map((skill) => skill.name));
  const shared = educationCenter
    .filter((skill) => bosNames.has(skill.name))
    .map((skill) => skill.name);
  assert.deepEqual(shared, [
    "bos-mcp-client",
    "bos-plugin-settings",
    "bos-plugin-settings-initialization",
    "submit-feedback",
    "manage-customer-extension"
  ]);
});

test("every product and client ships tenant extension management metadata", async () => {
  const products = await listProducts();
  const roots = {
    codex: (name) => `${root}/clients/codex/plugins/${name}`,
    claude: (name) => `${root}/clients/claude/plugins/${name}`,
    copilot: (name) => `${root}/clients/copilot/products/${name}`,
    gemini: (name) => `${root}/clients/gemini/extensions/${name}`,
    muse: (name) => `${root}/clients/muse/plugins/${name}`
  };
  for (const { manifest } of products) {
    if (manifest.release_status === "disabled") {
      for (const productRoot of Object.values(roots).map((resolver) =>
        resolver(manifest.name)
      )) {
        await assert.rejects(access(productRoot));
      }
      continue;
    }
    for (const client of manifest.clients) {
      const productRoot = roots[client](manifest.name);
      const metadata = JSON.parse(
        await readFile(`${productRoot}/.bos-product.json`, "utf8")
      );
      assert.deepEqual(metadata, {
        schema_version: "2",
        name: manifest.name,
        version: manifest.version,
        client,
        ...(client === "codex" ? {
          runtime_verification_tools: manifest.runtime_verification_tools,
        } : {}),
        application_name: manifest.application_name,
        ...(ownsHostConnection(manifest) ? {
          mcp_group_name: manifest.mcp_group_name,
          mcp_server_name: manifest.mcp_server_name ?? manifest.mcp_group_name,
          resource_url: manifest.mcp_resource_url,
          ...(client === "muse" ? {} : {oauth: manifest.oauth}),
          ...(client === "codex" ? {
            codex_mcp_startup_timeout_sec: manifest.codex_mcp_startup_timeout_sec,
            codex_mcp_tool_timeout_sec: manifest.codex_mcp_tool_timeout_sec
          } : {})
        } : {}),
        ...productRuntimeOwnershipMetadata(manifest, "bos", client)
      });
      const manager = await readFile(
        `${productRoot}/skills/manage-customer-extension/SKILL.md`,
        "utf8"
      );
      assert.match(manager, /asks to update, customize, override, specialize/);
      assert.match(manager, /<product-root>\/\.bos-package-state\.json/);
      assert.match(
        manager,
        /~\/\.agents\/bos-education-center-marketplace\/plugins\/<product>\/skills/
      );
      assert.match(manager, /Report\s+the resolved physical extension path before writing it/);
      assert.match(manager, /config\/customer-settings\.json.*product-wide/s);
      assert.match(manager, /\.bos-extension\.json.*per-skill/s);
    }
  }
});

test("generated feedback skill automatically discovers customer customizations", async () => {
  const products = await listProducts();
  for (const { manifest } of products) {
    if (manifest.release_status === "disabled") continue;
    const skills = await resolveProductSkills(manifest);
    if (!skills.some((skill) => skill.name === "submit-feedback")) continue;
    for (const client of manifest.clients) {
      const roots = {
        codex: `${root}/clients/codex/plugins/${manifest.name}`,
        claude: `${root}/clients/claude/plugins/${manifest.name}`,
        copilot: `${root}/clients/copilot/products/${manifest.name}`,
        gemini: `${root}/clients/gemini/extensions/${manifest.name}`,
        muse: `${root}/clients/muse/plugins/${manifest.name}`
      };
      const feedbackRoot = `${roots[client]}/skills/submit-feedback`;
      const skill = await readFile(`${feedbackRoot}/SKILL.md`, "utf8");
      assert.match(skill, /automatically discover customer-owned extensions/i);
      await access(`${feedbackRoot}/scripts/discover-customizations.mjs`);
    }
  }
});

test("generated clients exclude Python cache and bytecode files", async () => {
  for (const client of ["codex", "claude", "copilot", "gemini", "muse"]) {
    const files = await walkFiles(`${root}/clients/${client}`);
    assert.equal(
      files.some(
        (path) => path.includes("/__pycache__/") || path.endsWith(".pyc")
      ),
      false
    );
  }
});

test("customer installation guidance contains no maintainer build commands", async () => {
  const readme = await readFile(`${root}/README.md`, "utf8");
  const installSection = readme.split("## Install\n")[1]
    .split("## Customer onboarding\n")[0];
  const normalizedInstallSection = installSection
    .replace(/^>\s?/gm, "")
    .replace(/\s+/g, " ");
  assert.doesNotMatch(installSection, /npm run (?:build|release(?::check|:customer)?)/);
  assert.match(installSection, /Education Operation Center/);
  assert.doesNotMatch(installSection, /(?<!Operation )Education Center/);
  assert.doesNotMatch(installSection, /clone this repository/i);
  assert.doesNotMatch(installSection, /unreleased development version/i);
  assert.match(installSection, /host's sign-in flow/i);
  assert.match(installSection, /paste:/i);
  assert.doesNotMatch(
    installSection,
    /EDUCATION_CENTER_BOS_API_KEY|bearer_token_env_var|user_config\.bos_api_key|gcloud|gcp-secret-name/i
  );
  assert.match(
    normalizedInstallSection,
    /authorization is incomplete.*package-owned.*\.mcp\.json.*authentication.*absent.*activation defect.*do not launch authentication.*unavailable-data report/i
  );
});

test("README routes customer, development, and credential-free release validation explicitly", async () => {
  const readme = await readFile(`${root}/README.md`, "utf8");
  const repositoryPackage = JSON.parse(await readFile(`${root}/package.json`, "utf8"));
  const environmentIndex = readme.split("## Choose your environment\n")[1]
    .split("## Install\n")[0];
  const installSection = readme.split("## Install\n")[1]
    .split("## Customer onboarding\n")[0];
  const developmentSection = readme.split("## Local plugin development\n")[1]
    .split("## Release validation\n")[0];
  const releaseSection = readme.split("## Release validation\n")[1]
    .split("## Other clients\n")[0];

  for (const destination of [
    "#chatgptcodex-desktop",
    "#claude-coworkdesktop",
    "#local-plugin-development",
    "#release-validation",
    "#other-clients"
  ]) {
    assert.match(environmentIndex, new RegExp(`\\(${destination}\\)`));
  }

  assert.match(installSection, /Open a new Codex task and paste:/);
  assert.ok(
    installSection.includes(
      `Current source package release: \`${repositoryPackage.version}\``
    )
  );
  assert.match(installSection, /Customize → Plugins/);
  assert.match(installSection, /host's sign-in flow/i);
  assert.doesNotMatch(
    installSection,
    /EDUCATION_CENTER_BOS_API_KEY|EDUCATION_CENTER_SMOKE_TIME_ZONE/
  );
  assert.match(developmentSection, /codex plugin marketplace add https:\/\/github.com/);
  assert.match(developmentSection, /published Git marketplace/);
  assert.doesNotMatch(developmentSection, /plugin marketplace add \.\/|npm run dev:link:codex/);
  assert.match(releaseSection, /npm run release:check/);
  assert.match(releaseSection, /credential-free and local/i);
  assert.match(releaseSection, /OpenAI skill-snapshot ZIP/i);
  assert.match(releaseSection, /creates no ad-hoc\s+release ZIPs, tarballs, customer archives/i);
  assert.match(releaseSection, /performs no\s+live MCP call/i);
  assert.doesNotMatch(releaseSection, /ACCESS_TOKEN|SMOKE_TIME_ZONE/);
  assert.equal(repositoryPackage.scripts.build, "npm run build:packages");
  assert.equal(
    repositoryPackage.scripts["release:check"],
    "npm run check && npm run check:privacy && npm run check:publication && npm test"
  );
  assert.equal(
    repositoryPackage.scripts["acceptance:post-release"],
    "npm run contract:oauth-discovery-live -- --format json && npm run contract:oauth-login-trigger-live -- --format json && npm run acceptance:codex-login -- --json && npm run acceptance:codex-request-time-login"
  );
  for (const removed of [
    "build:artifacts",
    "check:build",
    "release:customer",
    "smoke:mcp:education-center",
    "smoke:mcp:education-center-data",
    "smoke:mcp:video-ads"
  ]) {
    assert.equal(repositoryPackage.scripts[removed], undefined);
  }
});

test("release sources contain no archive builders or noninteractive OAuth gate", async () => {
  const retiredReleaseToken = [
    "EDUCATION_CENTER", "RELEASE", "OAUTH", "ACCESS", "TOKEN"
  ].join("_");
  const currentReleaseSources = [
    `${root}/package.json`,
    `${root}/README.md`,
    `${root}/.agents/skills/ship-it/SKILL.md`,
    ...(privateVaultAvailable ? [`${root}/Vault/docs/architecture.md`] : [])
  ];
  for (const path of currentReleaseSources) {
    const content = await readFile(path, "utf8");
    assert.equal(content.includes(retiredReleaseToken), false);
    assert.doesNotMatch(content, /create_(?:release|customer_zip)\.py/);
  }
  for (const removedPath of [
    `${root}/scripts/create_release.py`,
    `${root}/scripts/create_customer_zip.py`,
    `${root}/scripts/check-build-output.mjs`,
    `${root}/scripts/smoke-mcp-connection.mjs`,
    `${root}/scripts/smoke-education-center-director-query.mjs`
  ]) {
    assert.equal(await pathExists(removedPath), false);
  }
});

test("ship-it releases through the build, whose release step runs the release branch, its CI run and the fast-forward of main", async () => {
  const workflow = await readFile(
    `${root}/.agents/skills/ship-it/SKILL.md`,
    "utf8"
  );
  assert.match(workflow, /`main` advances only through the build's release step, which runs\s+`release:publish`/);
  assert.match(workflow, /Work on canonical main throughout implementation, validation, review and commit/);
  assert.match(workflow, /The release ref is `release\/<version>`/);
  assert.match(workflow, /runs\s+`release:prepare`, which creates that branch ref at the final approved release\s+commit/);
  assert.match(workflow, /## Release through the build[\s\S]*git fetch origin\ngit rebase origin\/main\nnpm run ship\n/);
  assert.match(workflow, /npm run ship -- --resume <ticket>/);
  assert.match(workflow, /not uploaded/);
  assert.doesNotMatch(workflow, /npm run release:(prepare|publish)|forward merge/);
  assert.match(workflow, /tools\/vitr review <spec>/);
  assert.match(workflow, /Claude organization marketplace/i);
  assert.match(workflow, /publisher cannot force a\s+refresh/i);
  assert.match(workflow, /official Anthropic marketplace/i);
  assert.match(workflow, /codex plugin marketplace upgrade/i);
  assert.match(workflow, /OpenAI Platform/i);
  assert.doesNotMatch(workflow, /pull request|publication_admission/i);
  assert.equal(
    workflow.indexOf("## The release branch") <
      workflow.indexOf("## Create the release version"),
    true,
    "release-ref planning must precede the version bump"
  );
});

test("ship-it invocation is the approval for push and merge", async () => {
  const workflow = await readFile(
    `${root}/.agents/skills/ship-it/SKILL.md`,
    "utf8"
  );
  const interfaceMetadata = await readFile(
    `${root}/.agents/skills/ship-it/agents/openai.yaml`,
    "utf8"
  );

  assert.match(workflow, /complete,[\s\S]*unambiguous execution instructions/i);
  assert.match(workflow, /explicit and final[\s\S]*approval/i);
  assert.match(workflow, /complete evolving, reviewed release payload[\s\S]*submitting it to the build[\s\S]*fast-forward of the default branch/i);
  assert.match(workflow, /exact prospective[\s\S]*explicitly approve submitting[\s\S]*npm run ship[\s\S]*bos_operations_ceneter\.git[\s\S]*fast-forwards `main`/i);
  assert.match(workflow, /before the final version, payload,[\s\S]*commit hashes exist/i);
  assert.match(workflow, /remains attached to the final reviewed[\s\S]*values/i);
  assert.match(workflow, /never requires the user to restate the[\s\S]*destination or approve the concrete result again/i);
  assert.match(workflow, /ask zero conversational approval, confirmation, or intent questions/i);
  assert.match(workflow, /expanded[\s\S]*release payload is approved/i);
  assert.match(workflow, /every repository file amended before completion/i);
  assert.match(workflow, /never classify[\s\S]*amended repository file as unrelated/i);
  assert.match(workflow, /include it[\s\S]*inspect it[\s\S]*validation relevant to it/i);
  assert.match(workflow, /never create a new approval boundary/i);
  assert.match(workflow, /blocker[\s\S]*declaratively/i);
  assert.match(workflow, /exact resolved remote URL,[\s\S]*final reviewed commit/i);
  assert.match(workflow, /never\s+characterize the final commit as a newly introduced payload/i);
  assert.match(workflow, /resolved push remote to equal[\s\S]*bos_operations_ceneter\.git/i);
  assert.match(workflow, /Submit to the build without asking a\s+question/i);
  assert.doesNotMatch(workflow, /authority the user has not provided/i);
  assert.match(
    interfaceMetadata,
    /explicit, complete, prospective, and final approval[\s\S]*bos_operations_ceneter\.git[\s\S]*before the final version, payload, branch, and commit hashes exist[\s\S]*ask zero approval, confirmation, or intent questions/i
  );
});

test("desktop marketplace versions match the repository release", async () => {
  const repositoryPackage = JSON.parse(await readFile(`${root}/package.json`, "utf8"));
  const expectedVersion = repositoryPackage.version;
  const packageManifest = JSON.parse(await readFile(
    `${root}/package-manifest.json`,
    "utf8"
  ));
  const claudeMarketplace = JSON.parse(await readFile(
    `${root}/clients/claude/.claude-plugin/marketplace.json`,
    "utf8"
  ));

  assert.equal(packageManifest.version, expectedVersion);
  assert.deepEqual(
    Object.keys(packageManifest.clients).sort(),
    ["claude", "codex", "copilot", "gemini", "muse"]
  );
  assert.equal(
    claudeMarketplace.plugins.every(({ version }) => version === undefined),
    true
  );

  for (const clientManifest of [
    "clients/codex/plugins/bos/.codex-plugin/plugin.json",
    "clients/codex/plugins/education-center/.codex-plugin/plugin.json",
    "clients/claude/plugins/bos/.claude-plugin/plugin.json",
    "clients/claude/plugins/education-center/.claude-plugin/plugin.json"
  ]) {
    const manifest = JSON.parse(await readFile(`${root}/${clientManifest}`, "utf8"));
    assert.equal(manifest.version, expectedVersion, clientManifest);
  }
});

test("generated client marketplaces expose native Claude and Codex desktop packages", async () => {
  const codex = JSON.parse(await readFile(
    `${root}/clients/codex/.agents/plugins/marketplace.json`,
    "utf8"
  ));
  const claude = JSON.parse(await readFile(
    `${root}/clients/claude/.claude-plugin/marketplace.json`,
    "utf8"
  ));
  assert.deepEqual(codex.plugins.map(({ name, source, policy }) => ({
    name,
    path: source.path,
    authentication: policy.authentication
  })), [
    {
      name: "bos",
      path: "./plugins/bos",
      authentication: "ON_INSTALL"
    },
    {
      name: "education-center",
      path: "./plugins/education-center",
      authentication: "ON_USE"
    }
  ]);
  assert.deepEqual(claude.plugins.map(({ name, source }) => ({ name, source })), [
    { name: "bos", source: "./plugins/bos" },
    {
      name: "education-center",
      source: "./plugins/education-center"
    }
  ]);
  const repositoryCodex = JSON.parse(await readFile(
    `${root}/.agents/plugins/marketplace.json`,
    "utf8"
  ));
  const repositoryClaude = JSON.parse(await readFile(
    `${root}/.claude-plugin/marketplace.json`,
    "utf8"
  ));
  assert.deepEqual(repositoryCodex.plugins.map(({ name, source }) => ({
    name,
    path: source.path
  })), [
    { name: "bos", path: "./clients/codex/plugins/bos" },
    { name: "education-center", path: "./clients/codex/plugins/education-center" }
  ]);
  assert.deepEqual(repositoryClaude.plugins.map(({ name, source }) => ({ name, source })), [
    { name: "bos", source: "./clients/claude/plugins/bos" },
    { name: "education-center", source: "./clients/claude/plugins/education-center" }
  ]);
});

test("the Vitr reviewer is repository-local and excluded from customer packages", async () => {
  const product = JSON.parse(await readFile(`${root}/products/bos/product.json`, "utf8"));
  const repositoryInstructions = await readFile(`${root}/AGENTS.md`, "utf8");
  const reviewer = await readFile(`${root}/tools/vitr-reviewer.md`, "utf8");

  assert.equal(product.includes.some(name => /oracle|vitr/i.test(name)), false);
  assert.match(repositoryInstructions, /tools\/vitr review/);
  assert.match(repositoryInstructions, /Customer BOS\s+plugins and generated client packages never distribute them/);
  assert.match(reviewer, /## The reviewer itself/);
  assert.equal(await pathExists(`${root}/.agents/skills/oracle`), false);
  assert.equal(await pathExists(`${root}/source/platform/oracle/SKILL.md`), false);

  for (const clientRoot of [
    "clients/codex/plugins",
    "clients/claude/plugins",
    "clients/copilot/products",
    "clients/gemini/extensions",
    "clients/muse/plugins"
  ]) {
    for (const name of ["oracle", "vitr", "vitr-ask", "vitr-propose", "vitr-review", "vitr-build-to-spec"]) {
      assert.equal(
        await pathExists(`${root}/${clientRoot}/bos/skills/${name}/SKILL.md`),
        false,
        `${clientRoot} must not distribute the repository reviewer (${name})`
      );
    }
  }
});

test("migrated BOS personal workflows are canonical and generated for every applicable client", async () => {
  const customerMarkers = /(?:\/Users\/[A-Za-z0-9._-]+|@[A-Za-z0-9.-]+\.(?!example\b|invalid\b|test\b)[A-Za-z]{2,})/iu;
  const bosSkills = [
    "bos-visual-output",
    "campaign-offer-marketing-sales",
    "collision-call-audit-email",
    "collision-repair-proposal-builder",
    "corporate-counsel",
    "email-account-routing",
    "landing-page-copywriting",
    "marketing-analysis",
    "meta-ads-conversion-optimization",
    "sendgrid-campaigns",
    "seo-improvement-loop"
  ];
  const educationSkills = [
    "camp-capacity-planning",
    "local-school-market-research",
    "partnership-proposal-builder"
  ];
  const clientRoots = {
    codex: "clients/codex/plugins",
    claude: "clients/claude/plugins",
    copilot: "clients/copilot/products",
    gemini: "clients/gemini/extensions",
    muse: "clients/muse/plugins"
  };
  for (const [client, clientRoot] of Object.entries(clientRoots)) {
    for (const skill of bosSkills) {
      const text = await readFile(`${root}/${clientRoot}/bos/skills/${skill}/SKILL.md`, "utf8");
      assert.doesNotMatch(text, customerMarkers);
    }
    for (const skill of educationSkills) {
      const text = await readFile(
        `${root}/${clientRoot}/education-center/skills/${skill}/SKILL.md`,
        "utf8"
      );
      assert.doesNotMatch(text, customerMarkers);
    }
  }
  await access(`${root}/.agents/skills/codex-token-usage-analysis/SKILL.md`);
});

test("My CRM remains external while BOS supplies its installable platform dependency", async () => {
  const products = await listProducts();
  const bos = products.find(({ manifest }) => manifest.name === "bos").manifest;
  const bosSkills = await resolveProductSkills(bos);
  const sourceFiles = await walkFiles(`${root}/source/capabilities`);
  assert.equal(products.some(({ manifest }) => manifest.name === "my-crm"), false);
  assert.equal(await pathExists(`${root}/products/my-crm`), false);
  assert.deepEqual(
    sourceFiles.filter((path) => path.split("/").some((part) => part.startsWith("my-crm"))),
    []
  );
  assert(bosSkills.some(({ name }) => name === "authentication-context-integrity"));
  assert(bosSkills.some(({ name }) => name === "bos-mcp-client"));
  assert.equal(bosSkills.some(({ name }) => name === "bos-app-discovery"), true);
  assert.equal(bosSkills.some(({ name }) => name.startsWith("my-crm")), false);
  assert.deepEqual(bos.dependencies, []);
});


test("Education Center delegates generic CRM skills to independent My CRM on every client", async () => {
  const products = await listProducts();
  const education = products.find(({ manifest }) => manifest.name === "education-center").manifest;
  const skills = await resolveProductSkills(education);
  assert.equal(skills.some(({ name }) => name === "crm-customer-journey"), false);
  assert.equal(skills.some(({ name }) => name === "crm-record-operations"), false);
  assert.deepEqual(education.dependencies, ["bos"]);
  assert.deepEqual(education.independent_product_dependencies.map(({ name }) => name), ["my-crm"]);
  for (const retired of [
    "source/capabilities/crm-customer-journey/SKILL.md",
    "source/capabilities/crm-record-operations/SKILL.md"
  ]) {
    assert.equal(await pathExists(`${root}/${retired}`), false, retired);
  }
  for (const clientRoot of [
    "clients/claude/plugins", "clients/codex/plugins",
    "clients/copilot/products", "clients/gemini/extensions"
  ]) {
    for (const retired of ["crm-customer-journey", "crm-record-operations"]) {
      assert.equal(await pathExists(
        `${root}/${clientRoot}/education-center/skills/${retired}/SKILL.md`
      ), false);
    }
    const routing = await readFile(
      `${root}/${clientRoot}/education-center/skills/education-center-service-routing/SKILL.md`,
      "utf8"
    );
    assert.match(routing, /my-crm-record-operations/);
    assert.match(routing, /my-crm-customer-journey/);
    assert.match(routing, /dependency-required instruction/i);
  }
});

test("Education Center retains organization-described graph routing through My CRM", async () => {
  const routing = await readFile(
    `${root}/source/verticals/education-center/education-center-service-routing/SKILL.md`,
    "utf8"
  );
  assert.match(routing, /my-crm-customer-journey/);
  assert.match(routing, /current-state-to-goal graph/i);
  assert.match(routing, /advertised graph and canonical goals/i);
  assert.match(routing, /partial-evidence presentation/i);
  assert.doesNotMatch(routing, /education_center_get_customer_journey/);
  const visual = await readFile(`${root}/source/platform/bos-visual-output/SKILL.md`, "utf8");
  assert.doesNotMatch(visual, /one record outside journey-position work/);
});

test("Calimatic-first student lookup completes within Education Center while generic routing retains CRM graph resolution", async () => {
  const routing = await readFile(
    `${root}/source/verticals/education-center/education-center-service-routing/SKILL.md`,
    "utf8"
  );
  assert.match(
    routing,
    /Calimatic[\s\S]*named-person[\s\S]*Lead Director[\s\S]*crm-customer-journey/i
  );
  assert.match(
    routing,
    /no matching Lead Director record[\s\S]*verified current\s+state[\s\S]*standalone[\s\S]*graph\s+node/i
  );
  assert.match(
    routing,
    /external evidence[\s\S]*never[\s\S]*Lead Director (?:graph )?membership/i
  );
  assert.match(routing, /partial-evidence contract/i);
  assert.match(routing, /standalone current-state graph node/i);
  const products = await listProducts();
  const educationCenter = products.find(({manifest}) => manifest.name === "education-center").manifest;
  const ownedSkills = new Set((await resolveProductSkills(educationCenter)).map(({name}) => name));
  const knownSkills = new Set((await Promise.all(products.map(({manifest}) => resolveProductSkills(manifest))))
    .flat().map(({name}) => name));
  for (const skillRoot of [
    "source/verticals/education-center",
    "clients/codex/plugins/education-center/skills",
    "clients/claude/plugins/education-center/skills",
    "clients/copilot/products/education-center/skills",
    "clients/copilot/skills",
    "clients/gemini/extensions/education-center/skills"
  ]) {
    const students = await readFile(
      `${root}/${skillRoot}/education-center-student-operations/SKILL.md`, "utf8"
    );
    assert.doesNotMatch(students, /my\s*-?\s*crm|crm-customer-journey|dependency-required instruction|bos-visual-output|email-account-routing/i);
    for (const [, name] of students.matchAll(/`([^`\n]+)`/g)) {
      if (knownSkills.has(name)) assert(ownedSkills.has(name), `${skillRoot}: ${name} is outside Education Center`);
    }
    assert.match(students, /explicitly names an application or source[\s\S]*route to that application before applying domain-word/i);
    assert.match(students, /When no source is named, use Calimatic student and enrollment tools/i);
    assert.match(students, /settings and context only/i);
    assert.match(students, /Lead Director lookup and state-read operations[\s\S]*available to Education Center/i);
    assert.match(students, /Compare only[\s\S]*verified Calimatic and Lead Director state/i);
    assert.match(students, /Return the verified Calimatic result[\s\S]*no matching Lead Director record[\s\S]*capability is unavailable/i);
    assert.match(students, /Calimatic result never proves Lead Director graph membership/i);
    assert.match(students, /Lead Director graph\s+matching requires the CRM plugin/i);
    assert.match(students, /without invoking\s+another plugin's skills/i);
    assert.match(students, /authorization denials[\s\S]*BOS recovery/i);
    assert.match(students, /Broad roster[\s\S]*aggregate scope/i);
  }
});


test("focused Agent Call resolves records through My CRM canonical discovery", async () => {
  const guidance = await readFile(
    `${root}/source/capabilities/agent-call-operations/SKILL.md`, "utf8"
  );
  assert.match(guidance, /my-crm-record-operations/);
  assert.match(guidance, /lead_director_search_leads/);
  assert.match(guidance, /task-scoped BOS contract/i);
  assert.match(guidance, /dependency-required instruction/i);
  assert.doesNotMatch(guidance, /education_center_search_leads/);
});


test("BOS bootstraps callable tools before resource or UI diagnostics", async () => {
  const s = await readFile(`${root}/source/platform/bos-mcp-client/SKILL.md`, "utf8");
  assert.match(s, /## First action: resolve the callable BOS tool/);
  assert(s.indexOf("## First action:") < s.indexOf("## Current-host"));
  assert.match(s, /ALL_TOOLS/);
  assert.match(s, /resource list is not a tool inventory/);
  assert.doesNotMatch(s, /BOS plugin and runtime binding immediately/);
  assert.match(s, /UI access denial does not establish/);
});


test("resource operation schemas supplement frozen callable envelopes without expanding authority", async () => {
  for (const prefix of ["source/platform", ...["codex/plugins", "claude/plugins", "copilot/products", "gemini/extensions", "muse/plugins"].map(client => `clients/${client}/bos/skills`)]) {
    const guidance = await readFile(`${root}/${prefix}/bos-mcp-client/SKILL.md`, "utf8");
    const continuation = await readFile(`${root}/${prefix}/bos-mcp-client/references/runtime-continuation-contract.md`, "utf8");
    assert.match(guidance, /## Resource-owned operation schemas/);
    assert.match(guidance, /already callable[\s\S]*host.*argument envelope/i);
    assert.match(guidance, /same authenticated connection[\s\S]*context[\s\S]*application[\s\S]*operation/i);
    assert.match(guidance, /open.*changes[\s\S]*required fields[\s\S]*read-only[\s\S]*idempotency/i);
    assert.match(guidance, /Never add host-rejected top-level fields/);
    assert.match(guidance, /explicit denial[\s\S]*replay/i);
    assert.doesNotMatch(guidance, /only against\s+the refreshed manifest/);
    assert.match(continuation, /Resource-owned operation schemas/);
  }
});

test("feedback review uses the plugin connection and leaves no feedback unread", async () => {
  const feedback = await readFile(`${root}/source/platform/submit-feedback/SKILL.md`, "utf8");
  const client = await readFile(`${root}/source/platform/bos-mcp-client/SKILL.md`, "utf8");
  for (const required of [
    "## Feedback API access",
    "## Complete feedback review",
    "every authorized context returned by a",
    "current contract's completed/history selection",
    "current schemas",
    "every returned list cursor",
    "helper scripts",
    "minted keys",
    "separate deployment"
  ]) assert(feedback.includes(required), required);
  assert.match(feedback, /current discovery determines whether views differ or a\s+view argument is ignored/);
  assert.match(feedback, /read every in-scope item and all returned\s+comment\/history pages/);
  assert.doesNotMatch(feedback, /lists the reporter's own submissions/);
  const contract = await readFile(`${root}/source/platform/submit-feedback/references/feedback-contract.md`, "utf8");
  assert.match(contract, /operation schemas, effects, limits and exact\s+POST contacts/);
  assert.match(contract, /business bodies\s+contain no actor, organization or execution-context selectors/);
  assert.match(contract, /currently advertised operation's exact argument shape/);
  assert.doesNotMatch(contract, /Lists contain only the caller's own|at most 100\s+comments/);
  assert.match(client, /BOS feedback skill's\s+\*\*Feedback API access\*\*/);
});
