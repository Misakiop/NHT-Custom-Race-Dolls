/* ==========================================================================
   events/actions/registry.js — O(1) Click Action Dispatcher Registry
   Replaces the legacy 3,030-line 384-case switch statement.
   ========================================================================== */

const ACTION_HANDLERS = new Map();

export function registerActions(map) {
  for (const [act, fn] of Object.entries(map)) {
    if (ACTION_HANDLERS.has(act)) {
      throw new Error('Duplicate action handler: ' + act);
    }
    ACTION_HANDLERS.set(act, fn);
  }
}

export function dispatchAction(act, el, e) {
  const fn = ACTION_HANDLERS.get(act);
  if (!fn) return false;
  fn(el, e, act);
  return true;
}

export function registeredActionCount() {
  return ACTION_HANDLERS.size;
}
