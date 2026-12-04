import fs from 'fs';
import path from 'path';
import { IMAGE_PROMPT_RULE, PROSE_IMAGE_PROMPT_RULE, LAYOUT_IMAGE_PROMPT_RULE } from '../builtinRules.js';
import { resolveProfile, workflowPath } from './imageSetup.js';

export const IMAGE_FAMILIES = Object.freeze({
  tag_hybrid: {
    rule: IMAGE_PROMPT_RULE,
    pipeline: { ragTags: true, countTags: true, escapeParens: true, lora: true, hires: true },
  },
  prose: {
    rule: PROSE_IMAGE_PROMPT_RULE,
    pipeline: { ragTags: false, countTags: false, escapeParens: false, lora: false, hires: false },
  },
  layout_json: {
    rule: LAYOUT_IMAGE_PROMPT_RULE,
    pipeline: { ragTags: false, countTags: false, escapeParens: false, lora: false, hires: false },
  },
});

const PIPELINE_KEYS = Object.keys(IMAGE_FAMILIES.tag_hybrid.pipeline);
const MOSS_SIZE = { multiple: 16, minPixels: 1024 * 1024 };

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

function readSidecar(wfPath) {
  const sidecarPath = wfPath.replace(/\.json$/i, '.profile.json');
  if (sidecarPath === wfPath || !fs.existsSync(sidecarPath)) return { sidecar: null, mtime: 0 };
  const mtime = fs.statSync(sidecarPath).mtimeMs;
  try {
    const sidecar = JSON.parse(fs.readFileSync(sidecarPath, 'utf8'));
    return { sidecar: sidecar && typeof sidecar === 'object' && !Array.isArray(sidecar) ? sidecar : null, mtime };
  } catch (err) {
    console.warn(`[imageModels] Ignoring invalid ${path.basename(sidecarPath)}: ${err.message}`);
    return { sidecar: null, mtime };
  }
}

function buildTraits(wfPath, graph, sidecar, familyOverride) {
  const detected = detectFamily(graph);
  const chosen = IMAGE_FAMILIES[familyOverride] ? familyOverride : sidecar?.family;
  const family = IMAGE_FAMILIES[chosen] ? chosen : detected;
  const pipeline = { ...IMAGE_FAMILIES[family].pipeline };
  for (const key of PIPELINE_KEYS) {
    if (typeof sidecar?.pipeline?.[key] === 'boolean') pipeline[key] = sidecar.pipeline[key];
  }
  let size = detected === 'prose' ? { ...MOSS_SIZE } : null;
  if (sidecar?.size && typeof sidecar.size === 'object') {
    const multiple = Number.isInteger(sidecar.size.multiple) && sidecar.size.multiple > 0 ? sidecar.size.multiple : size?.multiple;
    const minPixels = Number(sidecar.size.minMegapixels) > 0 ? Math.round(sidecar.size.minMegapixels * 1024 * 1024) : size?.minPixels;
    size = multiple || minPixels ? { multiple: multiple || 1, minPixels: minPixels || 0 } : null;
  }
  return {
    file: wfPath ? path.basename(wfPath) : null,
    family,
    pipeline,
    size,
    rule: typeof sidecar?.rule === 'string' ? sidecar.rule.trim() : '',
  };
}

export const TAG_TRAITS = Object.freeze({
  file: null, family: 'tag_hybrid', pipeline: IMAGE_FAMILIES.tag_hybrid.pipeline, size: null, rule: '',
});

const traitsCache = new Map();

/**
 * What the app needs to know about a workflow file: how its prompt is written,
 * which pipeline steps apply and how its size is rounded. Detected from the
 * graph, with an optional `<name>.profile.json` beside the workflow and the
 * profile's own family choice taking precedence.
 */
export function workflowTraits(wfPath, family = 'auto') {
  if (!wfPath || !fs.existsSync(wfPath)) return { ...TAG_TRAITS, file: wfPath ? path.basename(wfPath) : null };
  const mtime = fs.statSync(wfPath).mtimeMs;
  const { sidecar, mtime: sidecarMtime } = readSidecar(wfPath);
  const key = `${wfPath}|${family}`;
  const cached = traitsCache.get(key);
  if (cached && cached.mtime === mtime && cached.sidecarMtime === sidecarMtime) return cached.traits;
  let graph = null;
  try {
    graph = JSON.parse(fs.readFileSync(wfPath, 'utf8'));
  } catch {
    graph = null;
  }
  const traits = buildTraits(wfPath, graph, sidecar, family);
  traitsCache.set(key, { mtime, sidecarMtime, traits });
  return traits;
}

export function graphTraits(graph) {
  return buildTraits('', graph, null);
}

/**
 * Resolve, before any prompt is written, which profile, connection and
 * workflow a request will use. NovelAI profiles write tag prompts.
 */
export function resolveImageRoute(opts = {}) {
  const { purpose, profile, connection, provider } = resolveProfile(opts);
  if (provider !== 'comfyui') return { purpose, provider, profile, connection, wfPath: null, traits: TAG_TRAITS };
  const wfPath = workflowPath(profile.workflow);
  return { purpose, provider, profile, connection, wfPath, traits: workflowTraits(wfPath, profile.family) };
}

/**
 * The image prompt rule for a purpose. Requests that stay on a tag-style model
 * get the original rule object unchanged.
 */
export function getImagePromptRule(purpose, opts = {}) {
  const { traits } = resolveImageRoute({ ...opts, purpose, scene: opts.scene ?? purpose });
  if (traits.family === 'tag_hybrid' && !traits.rule) return IMAGE_PROMPT_RULE;
  const base = IMAGE_FAMILIES[traits.family].rule;
  if (!traits.rule) return base;
  return { ...base, rule_content: `${base.rule_content}\n${traits.rule}` };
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
