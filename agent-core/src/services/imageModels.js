import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { config } from '../config.js';
import { IMAGE_PROMPT_RULE, PROSE_IMAGE_PROMPT_RULE, LAYOUT_IMAGE_PROMPT_RULE } from '../builtinRules.js';
import { ACTIVE_WORKFLOW, PRO_WORKFLOW, resolveCustomWorkflowPath } from './workflowTemplates.js';
import { IMAGE_ROUTE_PURPOSES, isRoutePurpose } from './imagePurposes.js';
import { normalizeImageProvider } from './imageServiceHealth.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WORKFLOW_DIR = path.join(__dirname, '..', '..', '..', 'workflow');
const BASE_WORKFLOW_PATH = path.join(WORKFLOW_DIR, ACTIVE_WORKFLOW);
const PRO_WORKFLOW_PATH = path.join(WORKFLOW_DIR, PRO_WORKFLOW);

export const IMAGE_FAMILIES = Object.freeze({
  tag_hybrid: {
    rule: IMAGE_PROMPT_RULE,
    pipeline: { ragTags: true, countTags: true, escapeParens: true, lora: true, hires: true, globalPrompts: true },
  },
  prose: {
    rule: PROSE_IMAGE_PROMPT_RULE,
    pipeline: { ragTags: false, countTags: false, escapeParens: false, lora: false, hires: false, globalPrompts: false },
  },
  layout_json: {
    rule: LAYOUT_IMAGE_PROMPT_RULE,
    pipeline: { ragTags: false, countTags: false, escapeParens: false, lora: false, hires: false, globalPrompts: false },
  },
});

const PIPELINE_KEYS = Object.keys(IMAGE_FAMILIES.tag_hybrid.pipeline);
const MOSS_SIZE = { multiple: 16, minPixels: 1024 * 1024 };

let lastUsedWorkflowMode = (config.workflow?.mode === 'base') ? 'base' : 'turbo';

export function getLastWorkflowMode() {
  return lastUsedWorkflowMode;
}

export function workflowModeForPath(wfPath) {
  const name = path.basename(wfPath);
  if (name === PRO_WORKFLOW) return 'base';
  if (name === ACTIVE_WORKFLOW) return 'turbo';
  return name;
}

export function recordWorkflowUse(wfPath) {
  lastUsedWorkflowMode = workflowModeForPath(wfPath);
  return lastUsedWorkflowMode;
}

/**
 * 根据全局模式和场景选择工作流文件
 * @param {'chat'|'group'|'portrait'|'moments'|'events'|'schedule'|'mailbox'|'sticker'} [scene]
 * @returns {string} 工作流文件路径
 */
export function resolveWorkflowPath(scene) {
  const mode = config.workflow?.mode || 'turbo';
  if (mode === 'turbo') return BASE_WORKFLOW_PATH;
  if (mode === 'base') return PRO_WORKFLOW_PATH;

  // custom: 全局自定义工作流；文件缺失时回退 turbo，保证生图不中断
  if (mode === 'custom') {
    const custom = resolveCustomWorkflowPath(config.workflow?.customTemplate);
    if (custom) return custom;
    console.warn(`[imageSkill] Custom workflow "${config.workflow?.customTemplate || ''}" not found, falling back to turbo`);
    return BASE_WORKFLOW_PATH;
  }

  // hybrid: 根据场景选择
  if (mode === 'hybrid' && scene) {
    const scenePref = config.workflow.scene?.[scene] || 'turbo';
    return scenePref === 'base' ? PRO_WORKFLOW_PATH : BASE_WORKFLOW_PATH;
  }
  // hybrid + 无 scene: 沿用上一次实际使用的模式
  return lastUsedWorkflowMode === 'base' ? PRO_WORKFLOW_PATH : BASE_WORKFLOW_PATH;
}

function routeTargetPath(target) {
  if (target === 'turbo') return BASE_WORKFLOW_PATH;
  if (target === 'base') return PRO_WORKFLOW_PATH;
  return resolveCustomWorkflowPath(target);
}

/**
 * The purpose a request is routed by. A request that opts out of scene-based
 * workflow selection (workflowScene: null) is never routed.
 */
export function routePurpose({ purpose, scene, workflowScene } = {}) {
  if (workflowScene === null) return null;
  const value = purpose ?? scene;
  return isRoutePurpose(value) ? value : null;
}

export function routedWorkflowPath(purpose) {
  const routes = config.workflow?.routes || {};
  for (let key = purpose; key; key = IMAGE_ROUTE_PURPOSES[key]) {
    const target = routes[key];
    if (!target) continue;
    const resolved = routeTargetPath(target);
    if (resolved) return resolved;
    console.warn(`[imageModels] Route ${key} → ${target} not found, using the workflow mode instead`);
    return null;
  }
  return null;
}

function graphNodes(graph) {
  if (Array.isArray(graph?.nodes)) {
    return graph.nodes.map(node => ({ type: node.type, values: node.widgets_values || [] }));
  }
  return Object.values(graph || {})
    .filter(node => node && typeof node === 'object' && node.class_type)
    .map(node => ({ type: node.class_type, values: Object.values(node.inputs || {}) }));
}

export function detectFamily(graph) {
  const moss = graphNodes(graph).some(node => /CLIPLoader$/.test(node.type || '') && node.values.includes('moss_image'));
  return moss ? 'prose' : 'tag_hybrid';
}

function stringField(value) {
  return typeof value === 'string' ? value : undefined;
}

function readSidecar(wfPath) {
  const sidecarPath = wfPath.replace(/\.json$/i, '.profile.json');
  if (sidecarPath === wfPath || !fs.existsSync(sidecarPath)) return { sidecar: null, sidecarPath, mtime: 0 };
  const mtime = fs.statSync(sidecarPath).mtimeMs;
  try {
    const sidecar = JSON.parse(fs.readFileSync(sidecarPath, 'utf8'));
    return { sidecar: sidecar && typeof sidecar === 'object' && !Array.isArray(sidecar) ? sidecar : null, sidecarPath, mtime };
  } catch (err) {
    console.warn(`[imageModels] Ignoring invalid ${path.basename(sidecarPath)}: ${err.message}`);
    return { sidecar: null, sidecarPath, mtime };
  }
}

function buildProfile(wfPath, graph, sidecar) {
  const detected = detectFamily(graph);
  const family = IMAGE_FAMILIES[sidecar?.family] ? sidecar.family : detected;
  const pipeline = { ...IMAGE_FAMILIES[family].pipeline };
  for (const key of PIPELINE_KEYS) {
    if (typeof sidecar?.pipeline?.[key] === 'boolean') pipeline[key] = sidecar.pipeline[key];
  }
  const defaults = {};
  for (const key of ['artist', 'quality', 'negative']) {
    const value = stringField(sidecar?.defaults?.[key]);
    if (value !== undefined) defaults[key] = value;
  }
  let size = detected === 'prose' ? { ...MOSS_SIZE } : null;
  if (sidecar?.size && typeof sidecar.size === 'object') {
    const multiple = Number.isInteger(sidecar.size.multiple) && sidecar.size.multiple > 0 ? sidecar.size.multiple : size?.multiple;
    const minPixels = Number(sidecar.size.minMegapixels) > 0 ? Math.round(sidecar.size.minMegapixels * 1024 * 1024) : size?.minPixels;
    size = multiple || minPixels ? { multiple: multiple || 1, minPixels: minPixels || 0 } : null;
  }
  return {
    file: path.basename(wfPath),
    family,
    pipeline,
    defaults,
    size,
    rule: stringField(sidecar?.rule)?.trim() || '',
  };
}

const TAG_PROFILE = Object.freeze({
  file: null, family: 'tag_hybrid', pipeline: IMAGE_FAMILIES.tag_hybrid.pipeline, defaults: {}, size: null, rule: '',
});

const profileCache = new Map();

/**
 * The model profile of a workflow file: its prompt family, pipeline switches,
 * defaults, size rules and extra rule text. An optional `<name>.profile.json`
 * next to the workflow overrides what is detected from the graph.
 */
export function workflowProfile(wfPath) {
  if (!wfPath || !fs.existsSync(wfPath)) return { ...TAG_PROFILE, file: wfPath ? path.basename(wfPath) : null };
  const mtime = fs.statSync(wfPath).mtimeMs;
  const { sidecar, mtime: sidecarMtime } = readSidecar(wfPath);
  const cached = profileCache.get(wfPath);
  if (cached && cached.mtime === mtime && cached.sidecarMtime === sidecarMtime) return cached.profile;
  let graph = null;
  try {
    graph = JSON.parse(fs.readFileSync(wfPath, 'utf8'));
  } catch {
    graph = null;
  }
  const profile = buildProfile(wfPath, graph, sidecar);
  profileCache.set(wfPath, { mtime, sidecarMtime, profile });
  return profile;
}

export function graphProfile(graph) {
  return buildProfile('', graph, null);
}

/**
 * Resolve, before any prompt is written, which provider, workflow and model
 * profile a request will use. An explicit route always means ComfyUI.
 */
export function resolveImageRoute(opts = {}) {
  const purpose = routePurpose(opts);
  const routed = purpose ? routedWorkflowPath(purpose) : null;
  const provider = routed ? 'comfyui' : normalizeImageProvider(opts.imageProvider ?? config.comfyui.imageProvider);
  if (provider !== 'comfyui') return { purpose, provider, wfPath: null, profile: TAG_PROFILE };
  const custom = opts.customWorkflow ? path.join(WORKFLOW_DIR, opts.customWorkflow) : null;
  const workflowScene = opts.workflowScene !== undefined ? opts.workflowScene : opts.scene;
  const wfPath = custom && fs.existsSync(custom) ? custom : (routed || resolveWorkflowPath(workflowScene));
  return { purpose, provider, wfPath, profile: workflowProfile(wfPath) };
}

/**
 * The image prompt rule for a purpose. Requests that stay on a tag-style model
 * get the original rule object unchanged.
 */
export function getImagePromptRule(purpose, opts = {}) {
  const { profile } = resolveImageRoute({ ...opts, purpose, scene: opts.scene ?? purpose });
  if (profile.family === 'tag_hybrid' && !profile.rule) return IMAGE_PROMPT_RULE;
  const base = IMAGE_FAMILIES[profile.family].rule;
  if (!profile.rule) return base;
  return { ...base, rule_content: `${base.rule_content}\n${profile.rule}` };
}

export function fitImageSize(width, height, size) {
  if (!size || !(width > 0) || !(height > 0)) return { width, height };
  let w = width;
  let h = height;
  if (size.minPixels && w * h < size.minPixels) {
    const scale = Math.sqrt(size.minPixels / (w * h));
    w *= scale;
    h *= scale;
  }
  const m = size.multiple || 1;
  return { width: Math.max(m, Math.round(w / m) * m), height: Math.max(m, Math.round(h / m) * m) };
}

function parseLayoutDraft(text) {
  const raw = String(text || '').trim().replace(/^```(?:json)?\s*|\s*```$/g, '');
  if (!raw.startsWith('{')) return null;
  try {
    const draft = JSON.parse(raw);
    if (!draft || typeof draft !== 'object' || typeof draft.caption !== 'string' || !Array.isArray(draft.items)) return null;
    return draft;
  } catch {
    return null;
  }
}

/**
 * Compile a layout draft (0-1000 top-left boxes) into the MOSS-Image layout
 * prompt: compact JSON with yxyx boxes in pixels around the canvas centre,
 * the same form ComfyUI's MOSSImageLayoutPrompt node emits. Anything that is
 * not a valid draft is returned unchanged and used as a plain prompt.
 */
export function compileLayoutPrompt(text, width, height) {
  const draft = parseLayoutDraft(text);
  if (!draft) return text;
  const clamp = v => Math.min(1000, Math.max(0, Number(v)));
  const items = [];
  for (const item of draft.items) {
    if (!item || !Array.isArray(item.box) || item.box.length !== 4 || item.box.some(v => !Number.isFinite(Number(v)))) continue;
    const [x0, y0, x1, y1] = item.box.map(clamp);
    if (!(x1 > x0) || !(y1 > y0)) continue;
    const label = ['text', 'character', 'object'].includes(item.label) ? item.label : 'object';
    const out = { label, caption: String(item.caption || '').trim() };
    if (label === 'text' && typeof item.text === 'string' && item.text.trim()) out.text = item.text;
    out.bbox = [
      Math.floor(y0 * height / 1000) - Math.floor(height / 2),
      Math.floor(x0 * width / 1000) - Math.floor(width / 2),
      Math.ceil(y1 * height / 1000) - Math.floor(height / 2),
      Math.ceil(x1 * width / 1000) - Math.floor(width / 2),
    ];
    items.push(out);
  }
  if (!items.length) return draft.caption.trim();
  return JSON.stringify({
    summary: { caption: draft.caption.trim() }, items, bbox_coord_space: 'abs_centralized', bbox_format: 'yxyx',
  });
}
