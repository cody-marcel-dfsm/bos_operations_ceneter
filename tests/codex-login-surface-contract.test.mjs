import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { access, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import test from "node:test";
import { codexPluginMcpManifest, readJson, root } from "../scripts/lib/package-model.mjs";
import { inspectOAuthAuthorizeTarget } from "../scripts/lib/product-mcp-contract.mjs";
import { verifyCodexLoginEvidence } from "../scripts/verify-codex-login-evidence.mjs";
import { temporaryDirectory } from "./helpers/temporary-directory.mjs";

const pluginRoot = join(root, "clients", "codex", "plugins", "bos");
const product = await readJson(join(root, "products", "bos", "product.json"));

test("Codex native URL construction preserves exactly one discovered BOS resource", () => {
  const server = codexPluginMcpManifest(product).mcpServers["BOS-Platform"];
  const sdkUrl = new URL(product.oauth.authorization_endpoint);
  sdkUrl.searchParams.set("code_challenge", "A".repeat(43));
  sdkUrl.searchParams.set("code_challenge_method", "S256");
  sdkUrl.searchParams.set("resource", product.mcp_resource_url);
  // Codex 0.160.0 perform_oauth_login.rs appends an optional configured override
  // to the SDK URL, which already carries its discovered resource indicator.
  if (server.oauth_resource) sdkUrl.searchParams.append("resource", server.oauth_resource);
  assert.deepEqual(sdkUrl.searchParams.getAll("resource"), [product.mcp_resource_url]);
  assert.deepEqual(inspectOAuthAuthorizeTarget(sdkUrl.href, product.mcp_resource_url, product.oauth), []);
  for (const resource of [product.mcp_resource_url, "https://example.invalid/mcp"]) {
    const invalid = new URL(sdkUrl);
    invalid.searchParams.append("resource", resource);
    assert.ok(inspectOAuthAuthorizeTarget(invalid.href, product.mcp_resource_url, product.oauth)
      .some(({ code }) => code === "oauth_resource_target"));
  }
});

test("generated contracts require durable product-owned OAuth resources", async () => {
  const login = await readJson(join(root, "contracts", "codex-login-surface.v1.json"));
  const connection = await readJson(join(root, "contracts", "product-mcp-connections.v1.json"));
  assert.equal(login.package_binding_acceptance.oauth_resource_must_be_omitted, true);
  assert.equal(login.package_binding_acceptance.server_required, false);
  assert.equal(login.package_binding_acceptance.authenticated_business_execution_required, true);
  assert.equal(login.package_binding_acceptance.rejected_refresh_token_behavior, "HOST_REAUTHENTICATION_ACTION");
  assert.equal(login.package_binding_acceptance.startup_timeout_sec, 180);
  assert.equal(login.visual_acceptance.review_required_fields.reviewer, "VITR");
  assert.equal(connection.connection_policy, "EACH_PRODUCT_OWNS_ONE_SCOPED_MCP");
  assert.ok(connection.products.every(({ codex_mcp_startup_timeout_sec }) =>
    codex_mcp_startup_timeout_sec === 180
  ));
});

test("BOS Codex package derives authentication from its bundled MCP resource", async () => {
  const plugin = JSON.parse(await readFile(join(pluginRoot, ".codex-plugin/plugin.json"), "utf8"));
  const mcp = JSON.parse(await readFile(join(pluginRoot, ".mcp.json"), "utf8"));
  assert.equal(plugin.mcpServers, "./.mcp.json");
  assert.equal("apps" in plugin, false);
  assert.deepEqual(mcp, {
    mcpServers: {
      "BOS-Platform": {
        type: "http",
        url: "https://dfsm.ai/mcp/apps/bos/platform",
        required: false,
        startup_timeout_sec: 180,
        tool_timeout_sec: 180
      }
    }
  });
  await assert.rejects(access(join(pluginRoot, ".app.json")));
});
test("Codex login evidence remains pending without native UI evidence", async () => {
  const report = await verifyCodexLoginEvidence();
  assert.equal(report.ok, false);
  assert.equal(report.oauth_authorization_endpoint, "https://dfsm.ai/api/v1/mcp/oauth/authorize");
  assert.equal(/openai|chatgpt/i.test(JSON.stringify(report.package_binding)), false);
  assert.match(report.failure, /screenshot is missing/);
});
test("Codex login evidence accepts a matching screenshot and Vitr receipt", async t => {
  const directory = await temporaryDirectory(t, "bos-codex-login-");
  const screenshot = join(directory, `${product.version}-connect-button.png`);
  const review = join(directory, `${product.version}-connect-button.review.json`);
  const image = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(2048)
  ]);
  await writeFile(screenshot, image);
  await writeFile(review, JSON.stringify({
    schema_version: "1",
    product_version: product.version,
    screenshot: `${product.version}-connect-button.png`,
    screenshot_sha256: createHash("sha256").update(image).digest("hex"),
    surface: "GPT_PLUGIN_DETAIL",
    visible_action: "Connect",
    observed_authorization_target: "https://dfsm.ai/api/v1/mcp/oauth/authorize",
    reviewer: "VITR",
    verdict: "APPROVED"
  }));
  const report = await verifyCodexLoginEvidence({ screenshot, review });
  assert.equal(report.ok, true);
  assert.equal(report.visible_action, "Connect");
  assert.equal(report.observed_authorization_target, "https://dfsm.ai/api/v1/mcp/oauth/authorize");
  // The retired reviewer name is refused on an otherwise identical receipt.
  const receipt = JSON.parse(await readFile(review, "utf8"));
  await writeFile(review, JSON.stringify({ ...receipt, reviewer: "ORACLE" }));
  const retired = await verifyCodexLoginEvidence({ screenshot, review });
  assert.equal(retired.ok, false);
  assert.match(retired.failure, /Vitr visual review receipt does not match/);
});
test("Codex login evidence rejects an OpenAI authorization target", async t => {
  const directory = await temporaryDirectory(t, "bos-codex-login-wrong-target-");
  const screenshot = join(directory, `${product.version}-connect-button.png`);
  const review = join(directory, `${product.version}-connect-button.review.json`);
  const image = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    Buffer.alloc(2048)
  ]);
  await writeFile(screenshot, image);
  await writeFile(review, JSON.stringify({
    schema_version: "1",
    product_version: product.version,
    screenshot: `${product.version}-connect-button.png`,
    screenshot_sha256: createHash("sha256").update(image).digest("hex"),
    surface: "GPT_PLUGIN_DETAIL",
    visible_action: "Connect",
    observed_authorization_target: "https://auth.openai.com/about-you",
    reviewer: "VITR",
    verdict: "APPROVED"
  }));
  const report = await verifyCodexLoginEvidence({ screenshot, review });
  assert.equal(report.ok, false);
  assert.equal(report.observed_authorization_target, null);
  assert.match(report.failure, /exact BOS authorization target/);
});
