// input.js — keyboard and touch, flattened into one snapshot the simulation
// reads. Presentation layer: it touches the DOM but holds no game logic.
//
// The snapshot has two parts, and the difference matters:
//   state.<action>   held right now — movement and fire read this
//   pressed(action)  went down during THIS simulation step — menus, pause,
//                    the superzapper and anything else that must fire once
//                    per press read this. Aged by endFrame().

const KEYMAP = {
  ArrowLeft: 'left', KeyA: 'left',
  ArrowRight: 'right', KeyD: 'right',
  ArrowUp: 'up', KeyW: 'up',
  ArrowDown: 'down', KeyS: 'down',
  Space: 'fire', KeyX: 'fire', KeyJ: 'fire',
  ShiftLeft: 'zap', ShiftRight: 'zap', KeyZ: 'zap', KeyK: 'zap',
  Enter: 'start',
  KeyP: 'pause',
  KeyR: 'restart',
  KeyM: 'mute',
  KeyN: 'music',
  KeyB: 'sfx',
  KeyC: 'crt',
};

export const ACTIONS = [
  'left', 'right', 'up', 'down', 'fire', 'zap', 'start',
  'pause', 'restart', 'mute', 'music', 'sfx', 'crt',
];

/**
 * @param {HTMLElement|null} touchRoot container holding #zone-spin, #btn-fire, #btn-zap
 */
export function createInput(touchRoot) {
  const state = {};
  for (const a of ACTIONS) state[a] = false;
  const just = new Set();

  const set = (action, down) => {
    if (down && !state[action]) just.add(action);
    state[action] = down;
  };

  addEventListener('keydown', e => {
    const a = KEYMAP[e.code];
    if (!a) return;
    // Ignore auto-repeat: a held key must not read as a fresh press every
    // ~30ms, or one long press on the superzapper empties both charges.
    if (e.repeat) {
      e.preventDefault();
      return;
    }
    set(a, true);
    e.preventDefault();
  });
  addEventListener('keyup', e => {
    const a = KEYMAP[e.code];
    if (a) set(a, false);
  });
  // A window that loses focus mid-press never sees the keyup, and the claw
  // spins forever. Drop everything held.
  addEventListener('blur', () => {
    for (const a of ACTIONS) state[a] = false;
  });

  const markTouch = () => {
    if (!document.body.classList.contains('touch')) document.body.classList.add('touch');
  };

  // Bound on the WINDOW, and this is the only reason the touch UI is ever
  // reachable. #touch-ui is display:none until <body> gets the class, and a
  // display:none subtree does not hit-test — so the handlers below, which are
  // all bound to children of it, can never fire on their own. Revealing the
  // controls from inside the hidden controls is a deadlock: the game shipped
  // once with exactly that, and was unplayable on every phone.
  //
  // Left permanently attached rather than {once:true} so a stray first touch
  // outside any control still counts. markTouch is idempotent.
  addEventListener('touchstart', markTouch, { passive: true });

  if (touchRoot) {
    bindButton(touchRoot.querySelector('#btn-fire'), 'fire', set, markTouch);
    bindButton(touchRoot.querySelector('#btn-zap'), 'zap', set, markTouch);
    bindSpinZone(touchRoot.querySelector('#zone-spin'), set, markTouch);
  }

  return {
    state,
    pressed: n => just.has(n),
    endFrame: () => just.clear(),
  };
}

function bindButton(el, action, set, markTouch) {
  if (!el) return;
  const down = e => {
    markTouch();
    set(action, true);
    e.preventDefault();
  };
  const up = e => {
    set(action, false);
    e.preventDefault();
  };
  el.addEventListener('touchstart', down, { passive: false });
  el.addEventListener('touchend', up, { passive: false });
  el.addEventListener('touchcancel', up, { passive: false });
}

/**
 * The spin zone: hold the left half to spin one way, the right half the other.
 * Individual touches are tracked by identifier so a second thumb, or one that
 * slides across the midpoint, resolves correctly instead of latching.
 */
function bindSpinZone(el, set, markTouch) {
  if (!el) return;
  const side = new Map(); // identifier -> 'left' | 'right'

  const sideOf = touch => {
    const rect = el.getBoundingClientRect();
    return touch.clientX < rect.left + rect.width / 2 ? 'left' : 'right';
  };
  const apply = () => {
    const held = new Set(side.values());
    set('left', held.has('left'));
    set('right', held.has('right'));
  };

  el.addEventListener('touchstart', e => {
    markTouch();
    for (const t of e.changedTouches) side.set(t.identifier, sideOf(t));
    apply();
    e.preventDefault();
  }, { passive: false });

  el.addEventListener('touchmove', e => {
    for (const t of e.changedTouches) {
      if (side.has(t.identifier)) side.set(t.identifier, sideOf(t));
    }
    apply();
    e.preventDefault();
  }, { passive: false });

  const release = e => {
    for (const t of e.changedTouches) side.delete(t.identifier);
    apply();
    e.preventDefault();
  };
  el.addEventListener('touchend', release, { passive: false });
  el.addEventListener('touchcancel', release, { passive: false });
}
