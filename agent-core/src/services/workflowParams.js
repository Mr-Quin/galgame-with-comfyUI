// A workflow declares a setting by titling a node `参数:<name>`. The node's first
// widget holds the default; a profile stores its own value under <name>.
const PARAM_TITLE = /^参数[:：]\s*(.+)$/;

function paramType(node, value) {
  if (typeof value === 'boolean') return 'bool';
  if (typeof value === 'number') return /Int/i.test(node.type || '') || Number.isInteger(value) && !/Float/i.test(node.type || '') ? 'int' : 'float';
  return /Multiline/i.test(node.type || '') ? 'multiline' : 'text';
}

export function paramName(title) {
  return PARAM_TITLE.exec(String(title || '').trim())?.[1].trim() || null;
}

export function readWorkflowParams(graph) {
  const params = [];
  const seen = new Set();
  for (const node of graph?.nodes || []) {
    const name = paramName(node.title);
    if (!name || seen.has(name) || !Array.isArray(node.widgets_values) || !node.widgets_values.length) continue;
    const value = node.widgets_values[0];
    if (!['string', 'number', 'boolean'].includes(typeof value)) continue;
    seen.add(name);
    params.push({ name, type: paramType(node, value), default: value });
  }
  return params;
}

export function coerceParam(type, value) {
  if (value === undefined || value === null) return undefined;
  if (type === 'bool') return value === true || value === 'true';
  if (type === 'int' || type === 'float') {
    const number = Number(value);
    if (!Number.isFinite(number)) return undefined;
    return type === 'int' ? Math.round(number) : number;
  }
  return String(value);
}

export function applyWorkflowParams(wf, values = {}) {
  const declared = new Map(readWorkflowParams(wf).map(param => [param.name, param]));
  for (const node of wf.nodes || []) {
    const name = paramName(node.title);
    const param = name && declared.get(name);
    if (!param || !Object.hasOwn(values, name)) continue;
    const value = coerceParam(param.type, values[name]);
    if (value !== undefined) node.widgets_values[0] = value;
  }
  return wf;
}
