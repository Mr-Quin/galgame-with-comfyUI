/**
 * Image generation setup, in three layers:
 *   connections  where requests go (a ComfyUI server, a NovelAI endpoint and key)
 *   profiles     what is generated there (a ComfyUI workflow with its parameter
 *                values, or NovelAI model settings), each on one connection
 *   bindings     which profile each purpose uses, with a default and the
 *                ComfyUI profile used when a caller needs ComfyUI features
 * Everything is stored together under one settings key so references between
 * the layers are checked and saved as a unit.
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from '../config.js';
import { getSetting, setSetting } from '../db/settings.js';
import { normalizeNovelaiFormat, normalizeNovelaiKey, validateNovelaiUrl } from './novelaiClient.js';
import { IMAGE_PURPOSES, isImagePurpose, isWorkflowFile, purposeChain } from './imagePurposes.js';
import { ACTIVE_WORKFLOW, MOSS_WORKFLOW, PRO_WORKFLOW } from './workflowTemplates.js';
import { coerceParam, readWorkflowParams } from './workflowParams.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const WORKFLOW_DIR = path.join(__dirname, '..', '..', '..', 'workflow');
export const SETUP_KEY = 'image_setup_v1';

export const BUILTIN_PROFILES = Object.freeze([
  { id: 'turbo', name: 'Anima turbo', workflow: ACTIVE_WORKFLOW },
  { id: 'base', name: 'Anima base', workflow: PRO_WORKFLOW },
  { id: 'moss', name: 'MOSS-Image', workflow: MOSS_WORKFLOW },
]);
const BUILTIN_IDS = new Set(BUILTIN_PROFILES.map(profile => profile.id));
const FAMILIES = new Set(['auto', 'tag_hybrid', 'prose', 'layout_json']);

let setup = null;

const newId = prefix => `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
const text = (value, fallback = '') => typeof value === 'string' ? value : fallback;
const trimmedUrl = value => String(value || '').trim().replace(/\/+$/, '');

export function workflowPath(file) {
  return isWorkflowFile(file) ? path.join(WORKFLOW_DIR, file) : null;
}

function readGraph(file) {
  const wfPath = workflowPath(file);
  if (!wfPath || !fs.existsSync(wfPath)) return null;
  try { return JSON.parse(fs.readFileSync(wfPath, 'utf8')); } catch { return null; }
}

export function workflowParamsOf(file) {
  return readWorkflowParams(readGraph(file));
}

export function novelaiProfileDefaults() {
  const s = config.comfyui;
  return {
    model: s.novelaiModel || 'nai-diffusion-4-5-full', artist: s.novelaiArtist ?? '',
    width: s.novelaiWidth, height: s.novelaiHeight, steps: s.novelaiSteps, sampler: s.novelaiSampler,
    noiseSchedule: s.novelaiNoiseSchedule, guidance: s.novelaiGuidance,
    qualityPrompt: s.novelaiQualityPrompt ?? '', negativePrompt: s.novelaiNegativePrompt ?? '',
  };
}

// ── Normalising stored and submitted records ──

function cleanConnection(input, previous = null) {
  const kind = previous?.kind ?? (input.kind === 'novelai' ? 'novelai' : 'comfyui');
  const base = { id: previous?.id ?? newId('ic'), kind, name: text(input.name, previous?.name).trim() || (kind === 'novelai' ? 'NovelAI' : 'ComfyUI') };
  if (kind === 'comfyui') {
    const url = trimmedUrl(input.url ?? previous?.url);
    if (!/^https?:\/\/[^/\s]+/i.test(url)) throw new Error('ComfyUI 地址需要以 http:// 或 https:// 开头');
    return { ...base, url, tlsVerify: (input.tlsVerify ?? previous?.tlsVerify) !== false };
  }
  const apiFormat = normalizeNovelaiFormat(input.apiFormat ?? previous?.apiFormat);
  const url = apiFormat === 'official' ? '' : trimmedUrl(input.url ?? previous?.url);
  if (url) validateNovelaiUrl(url);
  const proxyUrl = String(input.proxyUrl ?? previous?.proxyUrl ?? '').trim();
  if (proxyUrl) validateNovelaiUrl(proxyUrl, '代理地址');
  let apiKey = previous?.apiKey ?? '';
  if (input.clearApiKey) apiKey = '';
  else if (typeof input.apiKey === 'string' && input.apiKey.trim()) apiKey = normalizeNovelaiKey(input.apiKey);
  return { ...base, apiFormat, url, proxyUrl, apiKey };
}

function cleanParams(file, values) {
  const declared = workflowParamsOf(file);
  const params = {};
  for (const { name, type } of declared) {
    if (!values || !Object.hasOwn(values, name)) continue;
    const value = coerceParam(type, values[name]);
    if (value !== undefined) params[name] = value;
  }
  return params;
}

function cleanProfile(input, previous, connections, { strict = true } = {}) {
  const kind = previous?.kind ?? (input.kind === 'novelai' ? 'novelai' : 'comfyui');
  const builtin = Boolean(previous?.builtin);
  const connectionId = String(input.connectionId ?? previous?.connectionId ?? '');
  const connection = connections.find(c => c.id === connectionId);
  if (!connection || connection.kind !== kind) throw new Error('请选择同类型的连接');
  const base = {
    id: previous?.id ?? newId('ip'), kind, builtin,
    name: builtin ? previous.name : text(input.name, previous?.name).trim() || '未命名配置',
    connectionId,
  };
  if (kind === 'comfyui') {
    const workflow = builtin ? previous.workflow : text(input.workflow, previous?.workflow);
    if (!isWorkflowFile(workflow) || (strict && !fs.existsSync(workflowPath(workflow)))) throw new Error('请选择 workflow 目录里的工作流');
    const family = FAMILIES.has(input.family ?? previous?.family) ? (input.family ?? previous?.family) : 'auto';
    const values = input.params ?? previous?.params;
    const params = strict ? cleanParams(workflow, values) : { ...(values && typeof values === 'object' ? values : {}) };
    return { ...base, workflow, family, params };
  }
  const merged = { ...novelaiProfileDefaults(), ...(previous || {}), ...input };
  const int = (value, min, max, fallback) => Math.min(max, Math.max(min, Number.parseInt(value, 10) || fallback));
  return {
    ...base,
    model: text(merged.model).trim() || 'nai-diffusion-4-5-full',
    artist: text(merged.artist), qualityPrompt: text(merged.qualityPrompt), negativePrompt: text(merged.negativePrompt),
    width: int(merged.width, 64, 4096, 1216), height: int(merged.height, 64, 4096, 832), steps: int(merged.steps, 1, 50, 28),
    sampler: text(merged.sampler) || 'k_euler_ancestral', noiseSchedule: text(merged.noiseSchedule) || 'karras',
    guidance: Number.isFinite(Number(merged.guidance)) ? Number(merged.guidance) : 5,
  };
}

function cleanBindings(input, profiles) {
  const byId = new Map(profiles.map(profile => [profile.id, profile]));
  const pick = (id, fallback) => byId.has(id) ? id : fallback;
  const defaultId = pick(input?.default, 'turbo');
  const fallback = byId.get(input?.comfyFallback)?.kind === 'comfyui' ? input.comfyFallback : 'turbo';
  const purposes = {};
  for (const [purpose, id] of Object.entries(input?.purposes || {})) {
    if (isImagePurpose(purpose) && byId.has(id)) purposes[purpose] = id;
  }
  return { default: defaultId, purposes, comfyFallback: fallback };
}

/** Repair a stored or migrated setup: builtins exist, references point somewhere real. */
export function normalizeSetup(raw = {}) {
  const connections = [];
  for (const item of Array.isArray(raw.connections) ? raw.connections : []) {
    try { connections.push(cleanConnection(item, { ...item, kind: item.kind === 'novelai' ? 'novelai' : 'comfyui', id: String(item.id || newId('ic')) })); }
    catch (err) { console.warn(`[imageSetup] Dropping connection ${item?.name || item?.id}: ${err.message}`); }
  }
  if (!connections.some(c => c.kind === 'comfyui')) {
    connections.unshift({ id: 'comfyui', kind: 'comfyui', name: 'ComfyUI', url: trimmedUrl(config.comfyui.url) || 'http://localhost:8188', tlsVerify: config.comfyui.tlsVerify !== false });
  }
  const firstComfy = connections.find(c => c.kind === 'comfyui').id;
  const profiles = [];
  for (const item of Array.isArray(raw.profiles) ? raw.profiles : []) {
    if (!item || BUILTIN_IDS.has(item.id)) continue;
    const kind = item.kind === 'novelai' ? 'novelai' : 'comfyui';
    const connectionId = connections.some(c => c.id === item.connectionId && c.kind === kind)
      ? item.connectionId : connections.find(c => c.kind === kind)?.id;
    if (!connectionId) continue;
    try { profiles.push(cleanProfile({ ...item, connectionId }, { ...item, kind, builtin: false, id: String(item.id) }, connections, { strict: false })); }
    catch (err) { console.warn(`[imageSetup] Dropping profile ${item.name || item.id}: ${err.message}`); }
  }
  const stored = new Map((raw.profiles || []).filter(p => BUILTIN_IDS.has(p?.id)).map(p => [p.id, p]));
  const builtins = BUILTIN_PROFILES.map(({ id, name, workflow }) => {
    const saved = stored.get(id);
    const connectionId = connections.some(c => c.id === saved?.connectionId && c.kind === 'comfyui') ? saved.connectionId : firstComfy;
    return {
      id, kind: 'comfyui', builtin: true, name, connectionId, workflow,
      family: FAMILIES.has(saved?.family) ? saved.family : 'auto',
      params: saved?.params && typeof saved.params === 'object' ? { ...saved.params } : {},
    };
  });
  const allProfiles = [...builtins, ...profiles];
  return {
    revision: Number.isSafeInteger(raw.revision) ? raw.revision : 0,
    connections, profiles: allProfiles, bindings: cleanBindings(raw.bindings, allProfiles),
  };
}

// ── State and persistence ──

function syncMirrors() {
  // Older readers (speech GPU policy, image health, photo studio, the frontend's
  // provider flag) still look at these fields; they follow the setup.
  const comfy = defaultComfyConnection();
  config.comfyui.url = comfy.url;
  config.comfyui.tlsVerify = comfy.tlsVerify;
  config.comfyui.imageProvider = getProfile(setup.bindings.default)?.kind === 'novelai' ? 'novelai' : 'comfyui';
  if (setup.connections.some(c => c.kind === 'comfyui' && c.tlsVerify === false)) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
  else delete process.env.NODE_TLS_REJECT_UNAUTHORIZED;
}

export function installImageSetup(next) {
  setup = normalizeSetup(next);
  syncMirrors();
  return setup;
}

function commit(next) {
  const normalized = normalizeSetup({ ...next, revision: (setup?.revision ?? 0) + 1 });
  setSetting(SETUP_KEY, JSON.stringify(normalized));
  setup = normalized;
  syncMirrors();
  return setup;
}

export function readStoredSetup() {
  const raw = getSetting(SETUP_KEY);
  if (!raw) return null;
  try { return JSON.parse(raw); } catch { return null; }
}

function current() {
  if (!setup) installImageSetup(readStoredSetup() ?? {});
  return setup;
}

export function getSetup() {
  return current();
}

export function getConnection(id) {
  return current().connections.find(c => c.id === id) || null;
}

export function getProfile(id) {
  return current().profiles.find(p => p.id === id) || null;
}

export function defaultComfyConnection() {
  return current().connections.find(c => c.kind === 'comfyui');
}

function maskKey(key) {
  if (!key) return { hasApiKey: false, apiKeyPreview: '' };
  return { hasApiKey: true, apiKeyPreview: key.length <= 12 ? '***' : `${key.slice(0, 5)}...${key.slice(-4)}` };
}

export function publicImageSetup() {
  const { revision, connections, profiles, bindings } = current();
  return {
    revision,
    connections: connections.map(({ apiKey, ...rest }) => rest.kind === 'novelai' ? { ...rest, ...maskKey(apiKey) } : rest),
    profiles: structuredClone(profiles),
    bindings: structuredClone(bindings),
    purposes: IMAGE_PURPOSES,
    defaultComfyConnectionId: defaultComfyConnection().id,
  };
}

// ── Editing ──

/** A connection as typed in the editor, with the stored key filled in, for testing before saving. */
export function draftConnection(input) {
  const previous = input?.id ? current().connections.find(c => c.id === input.id) : null;
  return cleanConnection(input || {}, previous);
}

export function saveConnection(input) {
  const state = current();
  const previous = input.id ? state.connections.find(c => c.id === input.id) : null;
  if (input.id && !previous) throw new Error('连接不存在');
  const connection = cleanConnection(input, previous);
  const connections = previous ? state.connections.map(c => c.id === connection.id ? connection : c) : [...state.connections, connection];
  commit({ ...state, connections });
  return connection.id;
}

export function deleteConnection(id) {
  const state = current();
  const connection = state.connections.find(c => c.id === id);
  if (!connection) throw new Error('连接不存在');
  if (connection.kind === 'comfyui' && state.connections.filter(c => c.kind === 'comfyui').length === 1) {
    throw new Error('至少保留一个 ComfyUI 连接');
  }
  const users = state.profiles.filter(p => p.connectionId === id && !p.builtin);
  if (users.length) throw new Error(`还有配置在用这个连接：${users.map(p => p.name).join('、')}`);
  commit({ ...state, connections: state.connections.filter(c => c.id !== id) });
}

export function saveProfile(input) {
  const state = current();
  const previous = input.id ? state.profiles.find(p => p.id === input.id) : null;
  if (input.id && !previous) throw new Error('配置不存在');
  const profile = cleanProfile(input, previous, state.connections);
  const profiles = previous ? state.profiles.map(p => p.id === profile.id ? profile : p) : [...state.profiles, profile];
  commit({ ...state, profiles });
  return profile.id;
}

export function deleteProfile(id) {
  const state = current();
  const profile = state.profiles.find(p => p.id === id);
  if (!profile) throw new Error('配置不存在');
  if (profile.builtin) throw new Error('内置配置不能删除');
  const { bindings } = state;
  if (bindings.default === id || bindings.comfyFallback === id || Object.values(bindings.purposes).includes(id)) {
    throw new Error('这个配置还在用途分配里，请先改掉分配');
  }
  commit({ ...state, profiles: state.profiles.filter(p => p.id !== id) });
}

export function saveBindings(input) {
  const state = current();
  const byId = new Map(state.profiles.map(p => [p.id, p]));
  if (!byId.has(input?.default)) throw new Error('请选择默认配置');
  if (byId.get(input?.comfyFallback)?.kind !== 'comfyui') throw new Error('请选择一个 ComfyUI 配置作为备用');
  commit({ ...state, bindings: input });
}

// ── Resolution ──

/** The binding key a request is routed by; workflowScene: null opts out of per-purpose binding. */
export function routePurpose({ purpose, scene, workflowScene } = {}) {
  if (workflowScene === null && !purpose) return null;
  const value = purpose ?? workflowScene ?? scene;
  return isImagePurpose(value) ? value : null;
}

function boundProfileId(purpose) {
  const { bindings } = current();
  for (const key of purposeChain(purpose)) {
    if (bindings.purposes[key]) return bindings.purposes[key];
  }
  return bindings.default;
}

/**
 * A character's own ComfyUI choice: a profile id, or (from older data) a bare
 * workflow filename, which then runs on the connection of the profile it replaces.
 */
function characterProfile(value, replaced) {
  if (!value) return null;
  const byId = getProfile(value);
  if (byId) return byId.kind === 'comfyui' ? byId : null;
  const builtin = BUILTIN_PROFILES.find(p => p.workflow === value);
  if (builtin) return getProfile(builtin.id);
  if (!isWorkflowFile(value) || !fs.existsSync(workflowPath(value))) return null;
  return { ...replaced, id: `${replaced.id}:${value}`, builtin: false, name: value, workflow: value, family: 'auto', params: {} };
}

/**
 * Pick the profile and connection for a request before its prompt is written.
 * opts.profileId pins a profile (a frozen batch); opts.requireComfy (or the older
 * imageProvider: 'comfyui') moves a NovelAI choice to the ComfyUI backup profile;
 * opts.customWorkflow is the character's own ComfyUI choice.
 */
export function resolveProfile(opts = {}) {
  const state = current();
  const purpose = routePurpose(opts);
  let profile = (opts.profileId && getProfile(opts.profileId)) || getProfile(boundProfileId(purpose));
  const requireComfy = opts.requireComfy === true || opts.imageProvider === 'comfyui';
  if (requireComfy && profile.kind !== 'comfyui') profile = getProfile(state.bindings.comfyFallback);
  if (profile.kind === 'comfyui') profile = characterProfile(opts.customWorkflow, profile) || profile;
  const connection = getConnection(profile.connectionId) || defaultComfyConnection();
  return { purpose, profile, connection, provider: profile.kind };
}
