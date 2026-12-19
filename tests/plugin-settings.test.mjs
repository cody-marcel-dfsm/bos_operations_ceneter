import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import test from "node:test";

import {
  listProducts,
  resolveProductSkills,
  root,
  validateProduct
} from "../scripts/lib/package-model.mjs";

test("settings failures reuse scoped reporting authority and keep unsolicited reports as drafts", async () => {
  const operation = (await readFile(
    `${root}/source/platform/bos-plugin-settings/SKILL.md`, "utf8"
  )).replace(/\s+/gu, " ");
  assert.match(operation, /Invoke `submit-feedback` when the user requests reporting or the failure is a necessary discovered-bug report within the authorized task or repair\./u);
  assert.match(operation, /That authority covers the sanitized report and necessary in-scope follow-ups without another confirmation\./u);
  assert.match(operation, /For an unsolicited report outside that scope, retain a draft and expose \*\*Report this issue\*\*\./u);
  assert.match(operation, /Never include credentials, tokens, raw authority identifiers, raw MCP payloads,/u);
  assert.doesNotMatch(operation, /Invoke `submit-feedback` only after the user requests reporting/u);
});

test("BOS and dependent products compose plugin settings through their owning connections", async () => {
  const products = await listProducts();
  for (const { manifest } of products) {
    assert.deepEqual(validateProduct(manifest), []);
    assert(
      manifest.includes.includes("platform/bos-plugin-settings"),
      `${manifest.name} must include bos-plugin-settings`
    );
    if (!manifest.plugin_settings_initializer) continue;
    assert(
      manifest.includes.includes("platform/bos-plugin-settings-initialization"),
      `${manifest.name} must include bos-plugin-settings-initialization`
    );
    assert.equal(
      manifest.plugin_settings_initializer,
      "bos-plugin-settings-initialization"
    );
  }
});

test("plugin settings skills encode cache-first reads and delegated resilient mutations", async () => {
  const operation = await readFile(
    `${root}/source/platform/bos-plugin-settings/SKILL.md`,
    "utf8"
  );
  const operationContract = await readFile(
    `${root}/source/platform/bos-plugin-settings/references/settings-operation-contract.md`,
    "utf8"
  );
  const initialization = await readFile(
    `${root}/source/platform/bos-plugin-settings-initialization/SKILL.md`,
    "utf8"
  );
  assert.match(operation, /cache hit[\s\S]*confirmed snapshot/i);
  assert.match(operation, /bos_get_plugin_settings/);
  assert.match(operation, /parallel settings mutation worker/i);
  assert.match(operation, /bos_prepare_plugin_settings/);
  assert.match(operation, /bos_apply_plugin_settings/);
  assert.match(operation, /status: committed/);
  assert.match(operation, /submit-feedback/);
  assert.match(
    operation,
    /request for all settings of one unambiguously named plugin[\s\S]*typed\s+settings workflow/i
  );
  assert.match(
    operation,
    /Codex Agent Harness[\s\S]*native[\s\S]*settings table[\s\S]*inline control/i
  );
  assert.match(
    operation,
    /never ask the user to type a value when the native control/i
  );
  assert.match(
    operation,
    /generic[\s\S]*?Structured output[\s\S]*?does not count as rendering/i
  );
  assert.match(
    operation,
    /URLs[\s\S]*?clickable Markdown links[\s\S]*?email[\s\S]*?phone/i
  );
  assert.match(
    operation,
    /objects[\s\S]*?nested labeled[\s\S]*?raw JSON/i
  );
  assert.match(
    operation,
    /Never label the user-facing result[\s\S]*?Structured output/i
  );
  assert.match(
    operation,
    /no HTML[\s\S]*report\s+file[\s\S]*renderer[\s\S]*UI\s+service/i
  );
  assert.match(operationContract, /exact returned state action[\s\S]*without replaying the mutation/i);
  assert.match(operationContract, /client does not create or manage an[\s\S]*attempt counter[\s\S]*retry schedule[\s\S]*reconciliation decision[\s\S]*execution state/i);
  assert.match(initialization, /after host-managed BOS authentication/i);
  assert.match(initialization, /customer\/client-settings initializer/i);
  assert.match(initialization, /requested[\s\S]*confirmed default organization\/app\/installation\/role[\s\S]*fresh authorized[\s\S]*contexts/i);
  assert.doesNotMatch(initialization, /client-preferences\.mjs|Default BOS organization|context_id/i);
  assert.match(initialization, /bos_list_plugin_services/);
  assert.match(initialization, /every server-returned plugin-service row/i);
  assert.match(initialization, /Never enumerate or[\s\S]*probe another organization/i);
  assert.match(initialization, /Preserve `connected` rows[\s\S]*never reconnect/i);
  assert.match(initialization, /`not_required` rows as ready/i);
  assert.match(initialization, /exactly one \*\*Connect\*\* action/i);
  assert.match(initialization, /bos_begin_plugin_service_connection/);
  assert.match(initialization, /bos_get_authorization_status/);
  assert.match(initialization, /Never silently enable a plugin/i);
  assert.match(initialization, /OAuth recovery contract declares[\s\S]*`bos_get_authorization_status`[\s\S]*poll it[\s\S]*refresh context and operation status[\s\S]*bos_list_plugin_services/i);
  assert.doesNotMatch(initialization, /refresh context and tools/i);
  assert.match(initialization, /Walk unresolved services one at a time/i);
  assert.match(initialization, /Return `connection_required`[\s\S]*preserve[\s\S]*pending request/i);
  assert.match(initialization, /no actionable connection row[\s\S]*receipt/i);
  assert.match(initialization, /bos_get_plugin_settings_initialization/);
  assert.match(initialization, /organization business profile/i);
  assert.match(initialization, /server-declared plugin configuration/i);
  assert.match(initialization, /routing, automation, and communication[\s\S]*preference/i);
  assert.match(
    initialization,
    /Never infer[\s\S]*provider[\s\S]*package (?:text|example)/i
  );
  assert.match(
    initialization,
    /enabled[\s\S]*selected[\s\S]*service[\s\S]*connection/i
  );
  assert.match(initialization, /bounded parallel research workers/i);
  assert.match(initialization, /Business Hours prioritizes the[\s\S]*client website/i);
  assert.match(initialization, /Persist no recommendation\s+before confirmation/i);
});

test("BOS runtime verification requires the complete native settings tool path", async () => {
  const bos = (await listProducts()).find(
    ({ manifest }) => manifest.name === "bos"
  )?.manifest;
  assert(bos);
  for (const tool of [
    "bos_list_plugin_services",
    "bos_get_plugin_settings",
    "bos_prepare_plugin_settings",
    "bos_apply_plugin_settings"
  ]) {
    assert(
      bos.runtime_verification_tools.includes(tool),
      `BOS runtime verification must require ${tool}`
    );
  }
});

test("Education Center runtime verification requires initialization and connection tools", async () => {
  const education = (await listProducts()).find(
    ({ manifest }) => manifest.name === "education-center"
  )?.manifest;
  assert(education);
  for (const tool of [
    "bos_list_plugin_services",
    "bos_begin_plugin_service_connection",
    "bos_get_authorization_status",
    "bos_get_plugin_settings_initialization",
    "bos_prepare_plugin_settings",
    "bos_apply_plugin_settings"
  ]) {
    assert(
      education.runtime_verification_tools.includes(tool),
      `Education Center runtime verification must require ${tool}`
    );
  }
});

test("active generated clients contain equivalent plugin settings skills and helper", async () => {
  const education = (await listProducts()).find(
    ({ manifest }) => manifest.name === "education-center"
  )?.manifest;
  assert(education);
  const skills = await resolveProductSkills(education);
  assert(skills.some(({ name }) => name === "bos-plugin-settings"));
  assert(skills.some(({ name }) => name === "bos-plugin-settings-initialization"));

  for (const clientRoot of [
    `${root}/clients/codex/plugins/education-center/skills`,
    `${root}/clients/claude/plugins/education-center/skills`,
    `${root}/clients/copilot/products/education-center/skills`,
    `${root}/clients/gemini/extensions/education-center/skills`
  ]) {
    await access(`${clientRoot}/bos-plugin-settings/SKILL.md`);
    await access(`${clientRoot}/bos-plugin-settings-initialization/SKILL.md`);
    await access(`${clientRoot}/bos-mcp-client/scripts/plugin-settings-cache.mjs`);
    await access(
      `${clientRoot}/bos-mcp-client/references/plugin-settings-cache-protocol.md`
    );
  }
});

// Validate real product composition and relative-link delivery, including the
// common reference used by provider recovery and both setup entry points.
test("all active products deliver the same canonical organization configuration reference", async () => {
  const reference = await readFile(
    `${root}/source/platform/bos-mcp-client/references/organization-configuration.md`, "utf8"
  );
  const products = (await listProducts()).filter(({ manifest }) => manifest.release_status !== "disabled");
  for (const { manifest } of products) {
    const skills = await resolveProductSkills(manifest);
    const client = skills.find(skill => skill.name === "bos-mcp-client");
    assert.ok(client, `${manifest.name}: existing BOS client dependency`);
    for (const skill of ["bos-plugin-settings", "bos-plugin-settings-initialization"]) {
      assert.ok(skills.some(row => row.name === skill), `${manifest.name}: ${skill}`);
    }
  }
  for (const clientRoot of [
    "clients/codex/plugins", "clients/claude/plugins", "clients/copilot/products",
    "clients/gemini/extensions", "clients/muse/plugins"
  ]) {
    for (const { manifest } of products) {
      const productRoot = `${root}/${clientRoot}/${manifest.name}/skills`;
      const delivered = `${productRoot}/bos-mcp-client/references/organization-configuration.md`;
      assert.equal(await readFile(delivered, "utf8"), reference, delivered);
      const composed = new Set((await resolveProductSkills(manifest)).map(row => row.name));
      for (const skill of ["bos-mcp-client", "bos-plugin-settings", "bos-plugin-settings-initialization", "bos-plugin-console"].filter(name => composed.has(name))) {
        const text = await readFile(`${productRoot}/${skill}/SKILL.md`, "utf8");
        assert.ok(text.includes("organization-configuration.md"), `${productRoot}/${skill}: shared entry`);
      }
    }
  }
});

test("settings and initialization route private input through the same desktop procedure", async () => {
  const shared = "bos-mcp-client/references/organization-configuration.md";
  const canonical = await readFile(`${root}/source/platform/${shared}`, "utf8");
  for (const host of ["codex", "claude"]) {
    for (const product of ["bos", "education-center"]) {
      const base = `${root}/clients/${host}/plugins/${product}`;
      const generated = await readFile(`${base}/skills/${shared}`, "utf8");
      assert.equal(generated, canonical);
      const checks = "bos-mcp-client/scripts/private-input-checks.mjs";
      assert.equal(await readFile(`${base}/skills/${checks}`, "utf8"),
        await readFile(`${root}/source/platform/${checks}`, "utf8"));
      const manifest = JSON.parse(await readFile(`${base}/.bos-product.json`, "utf8"));
      assert.doesNotMatch(JSON.stringify(manifest), /bos_(?:set_provider_credential|submit_provider_credential_input)/u);
      for (const path of ["bos-mcp-client", "bos-plugin-settings", "bos-plugin-settings-initialization"]) {
        const entry = await readFile(`${base}/skills/${path}/SKILL.md`, "utf8");
        assert.match(entry, /organization-configuration\.md[\s\S]*Verified private desktop input[\s\S]*original operation/u);
        assert.doesNotMatch(entry, /bos_submit_provider_credential_input|bos_set_provider_credential/u);
        if (path !== "bos-mcp-client") assert.match(entry, /incomplete/u);
      }
    }
  }
});

test("synthetic scoped and direct completion require closed reference-only setters", async () => {
  const { matchesSetter } = await import("../source/platform/bos-mcp-client/scripts/private-input-checks.mjs");
  for (const direct of [true, false]) {
    const properties = {
      dependency_token: { type: "string", pattern: "^bos_cfg_dep_[A-Za-z0-9_-]{64}$" },
      credential_input_ref: { type: "string", pattern: "^bos_cfg_input_[A-Za-z0-9_-]{64}$" },
      configuration_authority_confirmed: { type: "boolean", const: true },
      ...(direct ? { context_handle: { type: "string" } } : {})
    };
    const schema = { type: "object", required: Object.keys(properties), additionalProperties: false, properties };
    assert.ok(matchesSetter(schema, direct));
    assert.equal(matchesSetter(schema, !direct), false);
    for (const override of [{ additionalProperties: true }, { required: [] },
      { properties: { ...properties, secret_value: { type: "string" } } },
      { properties: { ...properties, credential_input_ref: { type: "string" } } },
      { properties: { ...properties, configuration_authority_confirmed: { type: "boolean" } } }]) {
      assert.equal(matchesSetter({ ...schema, ...override }, direct), false);
    }
  }
});
