/**
 * Builds the first image setup from the settings that existed before it: the
 * ComfyUI address, the provider switch, the workflow mode with its hybrid scene
 * map and custom template, saved NovelAI configurations, per-purpose workflow
 * routes and each character's workflow. Runs once; the old keys stay in the
 * database untouched.
 */
import fs from 'fs';
import path from 'path';
import { getSetting, setSetting } from '../db/settings.js';
import { config } from '../config.js';
import { normalizeNovelaiFormat, normalizeNovelaiKey } from './novelaiClient.js';
import { isImagePurpose } from './imagePurposes.js';
import {
  BUILTIN_PROFILES, SETUP_KEY, WORKFLOW_DIR, getSetup, installImageSetup, normalizeSetup, novelaiProfileDefaults, readStoredSetup,
  saveBindings, workflowPath,
} from './imageSetup.js';

const HYBRID_SCENES = ['chat', 'group', 'moments', 'events', 'schedule', 'mailbox', 'town'];

function readJson(read, key) {
  try { return JSON.parse(read(key) ?? 'null'); } catch { return null; }
}

function novelaiConnectionKey(c) {
  return JSON.stringify([c.apiFormat, c.url, c.proxyUrl, c.apiKey]);
}

export function buildLegacySetup(read, characterWorkflows = []) {
  const s = config.comfyui;
  const connections = [{ id: 'comfyui', kind: 'comfyui', name: 'ComfyUI', url: s.url, tlsVerify: s.tlsVerify !== false }];
  const profiles = [];
  const fileProfiles = new Map(BUILTIN_PROFILES.map(p => [p.workflow, p.id]));
  const profileForFile = (file) => {
    if (fileProfiles.has(file)) return fileProfiles.get(file);
    if (!workflowPath(file) || !fs.existsSync(workflowPath(file))) return null;
    const id = `ip_wf${fileProfiles.size}`;
    profiles.push({ id, kind: 'comfyui', name: file.replace(/\.json$/i, ''), connectionId: 'comfyui', workflow: file, family: 'auto', params: {} });
    fileProfiles.set(file, id);
    return id;
  };
  const routeTarget = target => target === 'turbo' || target === 'base' ? target : profileForFile(target);

  // NovelAI: each saved configuration becomes a profile; identical endpoint and key share one connection.
  const novelaiConnections = new Map();
  const addNovelai = (snapshot, id, name) => {
    const connection = {
      kind: 'novelai', apiFormat: normalizeNovelaiFormat(snapshot.apiFormat),
      url: snapshot.apiFormat === 'official' ? '' : String(snapshot.url || ''), proxyUrl: String(snapshot.proxyUrl || ''),
      apiKey: normalizeNovelaiKey(snapshot.apiKey || ''),
    };
    const key = novelaiConnectionKey(connection);
    if (!novelaiConnections.has(key)) {
      const connectionId = `ic_nai${novelaiConnections.size}`;
      novelaiConnections.set(key, connectionId);
      connections.push({ ...connection, id: connectionId, name: novelaiConnections.size === 1 ? 'NovelAI' : `NovelAI ${novelaiConnections.size}` });
    }
    const { apiFormat, url, proxyUrl, apiKey, id: _id, name: _name, createdAt, ...settings } = snapshot;
    profiles.push({ ...novelaiProfileDefaults(), ...settings, id, kind: 'novelai', name, connectionId: novelaiConnections.get(key) });
    return id;
  };
  const live = {
    apiFormat: s.novelaiApiFormat, url: s.novelaiUrl, proxyUrl: s.novelaiProxyUrl,
    apiKey: read('novelai_api_key') ?? process.env.NOVELAI_API_KEY ?? '', ...novelaiProfileDefaults(),
  };
  const saved = readJson(read, 'novelai_profiles');
  const activeNovelaiId = read('active_novelai_profile_id');
  let novelaiDefault = null;
  for (const item of Array.isArray(saved) ? saved : []) {
    if (!item?.id) continue;
    // The live fields are the newest copy of the active configuration.
    const id = addNovelai(item.id === activeNovelaiId ? { ...item, ...live } : item, item.id, String(item.name || 'NovelAI'));
    if (item.id === activeNovelaiId) novelaiDefault = id;
  }
  if (!novelaiDefault && (s.imageProvider === 'novelai' || live.apiKey)) novelaiDefault = addNovelai(live, 'ip_novelai', 'NovelAI');
  novelaiDefault ??= profiles.find(p => p.kind === 'novelai')?.id ?? null;

  // ComfyUI: the workflow mode becomes the main ComfyUI profile.
  const wf = config.workflow || {};
  let comfyMain = wf.mode === 'base' ? 'base' : 'turbo';
  if (wf.mode === 'custom') comfyMain = profileForFile(wf.customTemplate) ?? 'turbo';
  const purposes = {};
  const novelaiDefaultOn = s.imageProvider === 'novelai' && novelaiDefault;
  if (wf.mode === 'hybrid' && !novelaiDefaultOn) {
    for (const scene of HYBRID_SCENES) {
      const choice = wf.scene?.[scene] === 'base' ? 'base' : 'turbo';
      if (choice !== comfyMain) purposes[scene] = choice;
    }
  }
  for (const [purpose, target] of Object.entries(wf.routes || {})) {
    const id = isImagePurpose(purpose) && routeTarget(target);
    if (id) purposes[purpose] = id;
  }
  const characters = new Map();
  for (const { id, file } of characterWorkflows) {
    const profileId = file && profileForFile(file);
    if (profileId) characters.set(id, profileId);
  }
  return {
    setup: {
      connections, profiles,
      bindings: { default: novelaiDefaultOn ? novelaiDefault : comfyMain, purposes, comfyFallback: comfyMain },
    },
    characters,
  };
}

/** Install the stored setup, or build and save it from the older settings on first start. */
export function loadImageSetup(db) {
  const stored = readStoredSetup();
  if (stored) {
    installImageSetup(stored);
    return;
  }
  const read = db.prepare('SELECT setting_value FROM system_settings WHERE setting_key = ?').pluck();
  const characterWorkflows = db.prepare(`SELECT id, custom_workflow AS file FROM characters WHERE custom_workflow IS NOT NULL AND custom_workflow != ''`).all();
  const { setup, characters } = buildLegacySetup(key => read.get(key), characterWorkflows);
  const normalized = normalizeSetup(setup);
  db.transaction(() => {
    const update = db.prepare('UPDATE characters SET custom_workflow = ? WHERE id = ?');
    for (const [id, profileId] of characters) update.run(profileId, id);
    db.prepare('INSERT OR REPLACE INTO system_settings (setting_key, setting_value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)')
      .run(SETUP_KEY, JSON.stringify(normalized));
  })();
  installImageSetup(normalized);
  console.log(`[imageSetup] Migrated image settings: ${normalized.connections.length} connection(s), ${normalized.profiles.length} profile(s), ${characters.size} character workflow(s)`);
}

/**
 * On the first start where ComfyUI's model folder can be read, a machine that
 * only has the anima base model moves the bindings that point at turbo to base.
 * Runs once; the marker is set only after the folder was found.
 */
export function autoDetectAnimaModel() {
  const MARKER_KEY = 'workflow_mode_auto_detected';
  if (getSetting(MARKER_KEY) === 'true') return { skipped: true, reason: 'already_detected' };
  try {
    const launcherConfigPath = path.resolve(WORKFLOW_DIR, '..', 'launcher_config.json');
    if (!fs.existsSync(launcherConfigPath)) return { skipped: true, reason: 'launcher_config_not_found' };
    const comfyuiExe = JSON.parse(fs.readFileSync(launcherConfigPath, 'utf-8')).comfyui_exe;
    if (!comfyuiExe) return { skipped: true, reason: 'comfyui_exe_not_configured' };
    const modelsDir = path.resolve(path.dirname(comfyuiExe), 'ComfyUI', 'models', 'diffusion_models');
    if (!fs.existsSync(modelsDir)) return { skipped: true, reason: 'diffusion_models_dir_not_found' };
    const names = fs.readdirSync(modelsDir, { withFileTypes: true }).filter(e => e.isFile()).map(e => e.name.toLowerCase());
    setSetting(MARKER_KEY, 'true');
    if (names.some(n => n.includes('anima_turbo')) || !names.some(n => n.includes('anima_base'))) {
      return { detected: true, changed: false };
    }
    const { bindings } = getSetup();
    const swap = id => id === 'turbo' ? 'base' : id;
    saveBindings({
      default: swap(bindings.default),
      comfyFallback: swap(bindings.comfyFallback),
      purposes: Object.fromEntries(Object.entries(bindings.purposes).map(([k, v]) => [k, swap(v)])),
    });
    console.log('[imageSetup] Only the anima base model is installed; turbo bindings now use base');
    return { detected: true, changed: true };
  } catch (err) {
    console.warn('[imageSetup] autoDetectAnimaModel failed:', err.message);
    return { skipped: true, reason: 'error', error: err.message };
  }
}
