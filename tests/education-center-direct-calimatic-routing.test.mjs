import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";

const repositoryRoot = path.resolve(import.meta.dirname, "..");

function read(relativePath) {
  return fs.readFileSync(path.join(repositoryRoot, relativePath), "utf8");
}

test("Education Center class operations route requested Calimatic access through BOS", () => {
  const skill = read("source/verticals/education-center/education-center-class-operations/SKILL.md");

  assert.match(skill, /use the BOS platform connection/i);
  assert.match(skill, /omit `org_id`,\s*`app_code`, `installed_app_id`, and `delegated_role_id`/i);
  assert.match(skill, /BOS\s+derives them from the authenticated installation/i);
  assert.match(skill, /Never use a direct provider\s+client/i);
  assert.match(skill, /secure handoff flow/i);
  assert.doesNotMatch(skill, /Settings\s*\/\s*Integrations|return here and let me know/i);
  assert.match(skill, /exact missing route, capability, scope, and freshness/i);
});

test("Education Center service routing preserves BOS scope while honoring evidence routes", () => {
  const skill = read("source/verticals/education-center/education-center-service-routing/SKILL.md");

  assert.match(skill, /Education Center product\s+MCP/i);
  assert.match(skill, /execute the selected application operation through its exact[\s\S]*deterministic HTTPS API/i);
  assert.match(skill, /my-crm-record-operations[\s\S]*discover its live Lead Director[\s\S]*contract through BOS[\s\S]*execute through the exact advertised deterministic HTTPS API/i);
  assert.doesNotMatch(skill, /execute through Education Center MCP/i);
  assert.match(skill, /Platform and application discovery use the same BOS connection/i);
  assert.match(skill, /source_routes\.calimatic[\s\S]*package default is BOS/i);
  assert.match(skill, /source_routes\.care_com/i);
  assert.match(skill, /connected_gmail[\s\S]*normal Gmail connector/i);
  assert.match(skill, /external connector supplies evidence only/i);
  assert.match(skill, /never changes BOS tenant, role, organization, or mutation authority/i);
  assert.match(skill, /org_id.*app_code.*installed_app_id.*delegated_role_id/is);
  assert.match(skill, /Calimatic API-key configuration uses eligible managed sources/i);
  assert.match(skill, /organization-configuration\.md/);
  assert.match(skill, /actual advertised output\/error contract[\s\S]*missing-configuration requirement[\s\S]*read-error contract is unavailable[\s\S]*unverified or\s+unsupported/i);
  assert.match(skill, /Never ask the\s+customer to paste the key into\s+chat[\s\S]*silently switch to\s+another source[\s\S]*Resume the original query only after BOS confirms provider\s+setup/i);
  assert.match(skill, /Connected setup[\s\S]*has no browser collector, dashboard, file or manual-secret fallback/i);
});

test("BOS request interception distinguishes Gmail OAuth from Calimatic API-key recovery", () => {
  const client = read("source/platform/bos-mcp-client/SKILL.md");

  assert.match(client, /request interceptor around every BOS domain[\s\S]*invocation on its discovered execution surface/i);
  assert.match(client, /OAuth:[\s\S]*exact returned provider consent action/i);
  assert.match(client, /API key:[\s\S]*eligible managed-source, provisioning[\s\S]*same BOS MCP\/API/i);
  assert.match(client, /model never receives key values/i);
  assert.match(client, /follow the exact[\s\S]*service-returned operation action/i);
  assert.doesNotMatch(client, /call `bos_resume_operation`/i);
  assert.match(client, /explicit request to connect or authenticate[\s\S]*server-returned recovery `next_action`/i);
  assert.match(client, /Missing source, issuer authority or transport[\s\S]*factual incomplete[\s\S]*no collector, browser, file or manual-secret fallback/i);
  assert.match(client, /Never launch\s+product authentication[\s\S]*provider recovery/i);
  assert.match(client, /preserve the original transaction[\s\S]*exact status action once[\s\S]*provider_recovery_identity_boundary/i);
  assert.match(client, /successful `bos_get_context`[\s\S]*BOS grant is already valid/i);
  assert.doesNotMatch(client, /go to (settings|the BOS dashboard)/i);
});

test("provider recovery cannot regress an authenticated client to product sign-in", () => {
  const integrity = read("source/platform/authentication-context-integrity/SKILL.md");
  const routing = read("source/verticals/education-center/education-center-service-routing/SKILL.md");
  const support = read("source/platform/bos-guided-support/references/support-state-machine.md");

  for (const contract of [integrity, routing, support]) {
    assert.match(contract, /provider_recovery_identity_boundary/i);
    assert.match(contract, /BOS (grant|connection|context)[\s\S]*(valid|authenticated)/i);
    assert.match(contract, /(do not|never)[\s\S]*(click|follow|launch|restart)[\s\S]*(product|Education Center)[\s\S]*(sign-in|sign in|authentication)/i);
  }
});
