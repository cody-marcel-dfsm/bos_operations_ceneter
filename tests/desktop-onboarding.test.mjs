import assert from "node:assert/strict";
import { existsSync, readFileSync } from "node:fs";
import test from "node:test";

const file = path => new URL("../" + path, import.meta.url);
const json = path => JSON.parse(readFileSync(file(path), "utf8"));
const readme = readFileSync(file("README.md"), "utf8");
const first = readme.split("## One BOS login")[0];
const guide = first.replace(/[*`]/g, "").replace(/\s+/g, " ");
const repository = "https://github.com/cody-marcel-dfsm/bos_operations_ceneter";

test("desktop first run leads with short host-specific steps and separates reference material", () => {
  assert.match(first, /^# BOS Operations Center Packages\s+## First-time setup/);
  assert.match(guide, /under 15 minutes.*access/i);
  assert.ok(guide.split(" ").length < 420);
  assert.doesNotMatch(first, /npm run|\.mcp\.json|secret.manager|bearer.token/i);
  for (const anchor of ["claude-coworkdesktop", "chatgptcodex-desktop", "required-independent-crm-product"]) {
    assert.ok(first.includes("](#" + anchor + ")"));
  }
  assert.match(readme, /### Required independent CRM product[\s\S]+published My CRM installation/);
  assert.match(readme, /### ChatGPT\/Codex Desktop[\s\S]+#### Maintainer verification and recovery[\s\S]+install:verify:codex-runtime/);
});

for (const [host, path] of [["claude", ".claude-plugin/marketplace.json"], ["codex", ".agents/plugins/marketplace.json"]]) {
  test(host + " marketplace and bundled connector match the guide", () => {
    const catalog = json(path);
    assert.ok(first.includes(repository));
    assert.ok(guide.includes(catalog.interface?.displayName ?? catalog.name));
    for (const name of ["bos", "education-center"]) {
      const source = catalog.plugins.find(p => p.name === name).source;
      const root = typeof source === "string" ? source : source.path;
      const plugin = json(root + "/." + host + "-plugin/plugin.json");
      assert.equal(plugin.name, name);
      assert.equal(plugin.version, json("package.json").version);
      assert.ok(guide.includes((plugin.displayName ?? plugin.interface.displayName) + " (" + name + ")"));
      if (name === "bos") {
        const connectors = json(root + "/" + plugin.mcpServers).mcpServers;
        assert.deepEqual(Object.keys(connectors), ["BOS-Platform"]);
        assert.ok(guide.includes("BOS-Platform"));
      } else {
        assert.equal(plugin.mcpServers, undefined);
        assert.equal(existsSync(file(root + "/.mcp.json")), false);
      }
    }
  });
}

test("desktop navigation, identity choice and recovery are explicit", () => {
  assert.match(guide, /Claude.*personal.*work.*workspace/i);
  assert.match(guide, /Plugins.*Customize → Plugins.*Add → Add marketplace → Add from a repository/);
  assert.match(guide, /Codex.*Git ref.*main.*Sparse paths.*empty/i);
  assert.match(guide, /Connect.*Google.*email.*BOS/i);
  assert.match(guide, /Use another account/);
  assert.match(guide, /workspace owner/i);
  assert.match(guide, /separate.*provider/i);
  assert.match(guide, /one shared connection/i);
  assert.match(guide, /Claude.*Connect is missing.*same workspace.*owner.*enable.*BOS-Platform/i);
  assert.match(guide, /do not add a second connector/i);
});

test("first task requests one read, preserves privacy and defines a successful result", () => {
  assert.match(guide, /new (?:Cowork |Codex )?task/i);
  const prompt = first.split("\n").filter(line => line.startsWith("> ")).join(" ");
  assert.match(prompt, /organization.*app.*role/i);
  assert.match(prompt, /one read-only.*count/i);
  assert.match(prompt, /no names.*personal records/i);
  assert.match(prompt, /do not change/i);
  assert.match(guide, /zero.*valid/i);
  assert.match(guide, /passwords.*chat/i);
});
