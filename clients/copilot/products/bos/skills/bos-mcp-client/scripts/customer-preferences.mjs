import { mkdir, readFile, rename, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { randomUUID } from 'node:crypto';

const PLUGIN_NAME = /^[a-z0-9](?:[a-z0-9-]{0,62})$/;

function preferencesRoot() {
  const root = process.platform === 'darwin' ? join(homedir(), 'Library', 'Application Support')
    : process.platform === 'win32' ? process.env.APPDATA || join(homedir(), 'AppData', 'Roaming')
    : process.env.XDG_CONFIG_HOME || join(homedir(), '.config');
  return join(root, 'BOS');
}
function requirePluginName(pluginName) {
  if (typeof pluginName !== 'string' || !PLUGIN_NAME.test(pluginName)) {
    throw new Error('Plugin name must be a lowercase package slug');
  }
  return pluginName;
}
export function pluginPreferencesPath(pluginName = 'bos') {
  return join(preferencesRoot(), 'plugins', requirePluginName(pluginName), 'customer-preferences.json');
}
function normalizeDefault(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      typeof value.organization_name !== 'string' || !value.organization_name.trim()) return null;
  const allowed = new Set(['organization_name', 'installation_name', 'role_label']);
  if (Object.entries(value).some(([key, entry]) => !allowed.has(key) ||
      typeof entry !== 'string' || entry.length > 200 ||
      /[\r\n\u0000-\u001f\u007f]/.test(entry))) return null;
  return { ...value };
}
export function validDefault(value) {
  return normalizeDefault(value) !== null;
}
async function readValue(path, pluginName) {
  const value = JSON.parse(await readFile(path, 'utf8'));
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Invalid customer preferences');
  const default_context = normalizeDefault(value.default_context);
  if (!default_context || value.schema_version !== 'bos.plugin-customer-preferences/v1' ||
      value.plugin_name !== pluginName ||
      Object.keys(value).some(key => !['schema_version', 'plugin_name', 'default_context'].includes(key))) {
    throw new Error('Invalid customer preferences');
  }
  return { schema_version: value.schema_version, plugin_name: pluginName, default_context };
}

export async function readPluginPreferences(pluginName, path = pluginPreferencesPath(pluginName)) {
  if (arguments.length > 2) throw new TypeError('Use the canonical plugin preference path only');
  const name = requirePluginName(pluginName);
  try {
    return await readValue(path, name);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}
export async function savePluginPreferences(pluginName, default_context, path = pluginPreferencesPath(pluginName)) {
  const name = requirePluginName(pluginName);
  const normalized = normalizeDefault(default_context);
  if (!normalized) throw new Error('Invalid default context preference');
  const value = { schema_version: 'bos.plugin-customer-preferences/v1', plugin_name: name, default_context: normalized };
  await mkdir(dirname(path), { recursive: true, mode: 0o700 });
  const temporary = `${path}.${randomUUID()}.tmp`;
  await writeFile(temporary, JSON.stringify(value, null, 2) + '\n', { mode: 0o600, flag: 'wx' });
  await rename(temporary, path);
  return readPluginPreferences(name, path);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const pluginName = process.argv[3] || 'bos';
  if (process.argv[2] === 'read') console.log(JSON.stringify(await readPluginPreferences(pluginName)));
  else if (process.argv[2] === 'save') {
    let input = '';
    for await (const chunk of process.stdin) input += chunk;
    console.log(JSON.stringify(await savePluginPreferences(pluginName, JSON.parse(input))));
  } else throw new Error('Use read [plugin] or save [plugin]; save accepts confirmed preference JSON on standard input');
}
