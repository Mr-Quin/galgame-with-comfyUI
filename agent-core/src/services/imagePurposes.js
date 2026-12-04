// Purposes that can be bound to their own image profile. A purpose without its
// own binding follows its parent, then the default profile.
export const IMAGE_PURPOSES = Object.freeze([
  { id: 'chat', name: '私聊', parent: null },
  { id: 'group', name: '群聊', parent: null },
  { id: 'moments', name: '朋友圈', parent: null },
  { id: 'newspaper', name: '日报', parent: 'moments' },
  { id: 'diary', name: '日记', parent: 'moments' },
  { id: 'media', name: '媒体', parent: 'moments' },
  { id: 'events', name: '奇遇', parent: null },
  { id: 'schedule', name: '日程', parent: null },
  { id: 'mailbox', name: '信箱', parent: null },
  { id: 'town', name: '小镇素材', parent: null },
]);

const PARENTS = new Map(IMAGE_PURPOSES.map(purpose => [purpose.id, purpose.parent]));

export function isImagePurpose(value) {
  return PARENTS.has(value);
}

export function purposeChain(purpose) {
  const chain = [];
  for (let key = purpose; key && PARENTS.has(key); key = PARENTS.get(key)) chain.push(key);
  return chain;
}

export function isWorkflowFile(value) {
  return typeof value === 'string' && /\.json$/i.test(value) && !/[\\/]/.test(value) && !/\.profile\.json$/i.test(value);
}
