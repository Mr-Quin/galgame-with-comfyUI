import { config } from '../config.js';
import { defaultComfyConnection, getSetup, resolveProfile } from './imageSetup.js';
import { checkNovelaiConnection } from './novelaiClient.js';
import { broadcast } from './unifiedStreamBus.js';

export const IMAGE_SERVICE_UNAVAILABLE = '图片服务未连接';
export const IMAGE_SERVICE_UNAVAILABLE_CODE = 'image_service_unavailable';

const TICK_MS = 15_000;
const DOWN_RECHECK_MS = 15_000;
const UP_RECHECK_MS = 30_000;

const newLocalState = url => ({ url, connected: null, checkedAt: null, detail: null, nextCheckAt: 0, checking: false });
// Only ComfyUI on this machine is health-tracked; remote hosts are tried directly.
const localStates = new Map();
let timer = null;

export const normalizeImageProvider = value => value === 'novelai' ? 'novelai' : 'comfyui';

function defaultConnection() {
  return resolveProfile({}).connection;
}

// On-demand diagnostics used by the settings page, including for remote providers.
export async function checkImageProviderConnection({ connection = defaultConnection(), model, timeoutMs } = {}) {
  if (connection.kind === 'novelai') {
    const profile = getSetup().profiles.find(p => p.kind === 'novelai' && p.connectionId === connection.id);
    return { provider: 'novelai', ...await checkNovelaiConnection({
      apiFormat: connection.apiFormat, url: connection.url, apiKey: connection.apiKey, proxyUrl: connection.proxyUrl,
      model: model ?? profile?.model ?? config.comfyui.novelaiModel, timeoutMs,
    }) };
  }
  return checkComfyConnection(connection.url, { timeoutMs });
}

async function checkComfyConnection(url, { timeoutMs, background = false } = {}) {
  const baseUrl = String(url || '').replace(/\/+$/, '');
  try {
    const cres = await fetch(`${baseUrl}/system_stats`, {
      signal: AbortSignal.timeout(timeoutMs ?? 3000),
      redirect: background ? 'manual' : 'follow',
    });
    if (cres.ok) {
      const stats = await cres.json().catch(() => ({}));
      return {
        connected: true,
        provider: 'comfyui',
        url: baseUrl,
        device: stats?.devices?.[0]?.name || stats?.system?.device || 'unknown',
        vram_total: stats?.devices?.[0]?.vram_total || 0,
      };
    }
    // An HTTP error from the health endpoint does not establish whether generation works.
    return { connected: background ? null : false, provider: 'comfyui', url: baseUrl, error: `HTTP ${cres.status}` };
  } catch (err) {
    return { connected: false, provider: 'comfyui', url: baseUrl, error: err?.cause?.code || err?.name || err?.message };
  }
}

function isLoopbackUrl(value) {
  try {
    const url = new URL(value);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return false;
    return url.hostname === 'localhost' || url.hostname === 'localhost.'
      || url.hostname === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(url.hostname);
  } catch {
    return false;
  }
}

export function captureLocalComfyHealth(connection = defaultComfyConnection()) {
  if (connection?.kind !== 'comfyui' || !isLoopbackUrl(connection.url)) return null;
  const url = String(connection.url).replace(/\/+$/, '');
  if (!localStates.has(url)) localStates.set(url, newLocalState(url));
  return localStates.get(url);
}

export function getImageServiceStatus() {
  const connection = defaultConnection();
  const available = !isImageProviderUnavailable(connection);
  const local = captureLocalComfyHealth();
  return {
    provider: connection.kind,
    connectionId: connection.id,
    available,
    message: available ? null : IMAGE_SERVICE_UNAVAILABLE,
    providers: {
      comfyui: { connected: local?.connected ?? null, checkedAt: local?.checkedAt ?? null, detail: local?.detail ?? null },
      novelai: { connected: null, checkedAt: null, detail: null },
    },
  };
}

function setLocalState(health, connected, detail) {
  if (localStates.get(health.url) !== health) return;
  const changed = health.connected !== connected;
  health.connected = connected;
  health.detail = detail || null;
  health.checkedAt = new Date().toISOString();
  health.nextCheckAt = Date.now() + (connected === false ? DOWN_RECHECK_MS : UP_RECHECK_MS);
  if (changed) {
    console.log(`[imageHealth] comfyui ${health.url} ${connected === false ? 'unreachable' : connected ? 'reachable' : 'unknown'}${detail ? ` (${detail})` : ''}`);
    broadcast('image_service_status', getImageServiceStatus());
  }
}

export function isImageProviderUnavailable(connection = defaultConnection()) {
  return captureLocalComfyHealth(connection)?.connected === false;
}

export function unavailableImageResult() {
  return { success: false, images: [], source: null, error: IMAGE_SERVICE_UNAVAILABLE, errorCode: IMAGE_SERVICE_UNAVAILABLE_CODE };
}

const TRANSPORT_CODES = /ECONNREFUSED|ECONNRESET|ETIMEDOUT|EHOSTUNREACH|ENETUNREACH|ENOTFOUND|EAI_AGAIN|UND_ERR_CONNECT_TIMEOUT|UND_ERR_SOCKET/;

export function reportComfyConnectionFailure(health, err) {
  const code = err?.cause?.code || err?.code;
  if (!TRANSPORT_CODES.test(code || '') && err?.message !== 'fetch failed' && err?.name !== 'TimeoutError') return false;
  if (health) setLocalState(health, false, code || err.message);
  return true;
}

export function reportComfyConnectionSuccess(health) {
  if (health && health.connected !== true) setLocalState(health, true, null);
}

async function checkLocal(health) {
  if (health.checking || Date.now() < health.nextCheckAt) return;
  health.checking = true;
  try {
    const result = await checkComfyConnection(health.url, { background: true });
    setLocalState(health, result.connected, result.error);
  } finally {
    health.checking = false;
  }
}

async function tick() {
  const urls = new Set();
  for (const connection of getSetup().connections) {
    const health = captureLocalComfyHealth(connection);
    if (health) urls.add(health.url);
  }
  for (const [url, health] of localStates) {
    if (!urls.has(url)) localStates.delete(url);
    else checkLocal(health);
  }
}

export function startImageServiceHealth() {
  if (timer) return;
  tick();
  timer = setInterval(tick, TICK_MS);
  timer.unref();
}

export function resetImageServiceHealth() {
  localStates.clear();
  broadcast('image_service_status', getImageServiceStatus());
  if (timer) tick();
}
