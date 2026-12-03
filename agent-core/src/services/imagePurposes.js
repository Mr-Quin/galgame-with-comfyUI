// Purposes that can be routed to their own workflow. A purpose without its own
// route falls back to its parent's route.
export const IMAGE_ROUTE_PURPOSES = Object.freeze({
  chat: null,
  group: null,
  moments: null,
  events: null,
  schedule: null,
  mailbox: null,
  newspaper: 'moments',
  diary: 'moments',
  media: 'moments',
});

export function isRoutePurpose(value) {
  return Object.hasOwn(IMAGE_ROUTE_PURPOSES, value);
}

export function isRouteTarget(value) {
  if (value === 'turbo' || value === 'base') return true;
  return typeof value === 'string' && /\.json$/i.test(value) && !/[\\/]/.test(value) && !/\.profile\.json$/i.test(value);
}
