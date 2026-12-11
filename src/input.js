// Keyboard (WASD/arrows) + on-screen joystick. Returns a camera-relative XZ move vector.
const keys = new Set();
const joy = { x: 0, y: 0 };
let runHeld = false, jumpQueued = false;
export const takeJump = () => { const j = jumpQueued; jumpQueued = false; return j; };
let typing = () => false;

export function initInput({ isTyping } = {}) {
  if (isTyping) typing = isTyping;
  window.addEventListener('keydown', (e) => {
    if (typing()) return;
    keys.add(e.key.toLowerCase());
    if (e.code === 'Space') { e.preventDefault(); if (!e.repeat) jumpQueued = true; }
  });
  window.addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
  window.addEventListener('blur', () => keys.clear());

  const isTouch = matchMedia('(pointer: coarse)').matches || 'ontouchstart' in window;
  const pad = document.getElementById('joystick');
  const stick = document.getElementById('stick');
  if (!isTouch) return;
  pad.classList.remove('hidden');
  const run = document.getElementById('btn-run');
  run.classList.remove('hidden');
  run.addEventListener('touchstart', (e) => { runHeld = true; run.classList.add('on'); e.preventDefault(); }, { passive: false });
  const stop = () => { runHeld = false; run.classList.remove('on'); };
  run.addEventListener('touchend', stop);
  run.addEventListener('touchcancel', stop);
  const jump = document.getElementById('btn-jump');
  jump.classList.remove('hidden');
  jump.addEventListener('touchstart', (e) => { jumpQueued = true; e.preventDefault(); }, { passive: false });
  let active = null;
  const move = (t) => {
    const r = pad.getBoundingClientRect();
    let dx = t.clientX - (r.left + r.width / 2), dy = t.clientY - (r.top + r.height / 2);
    const max = r.width / 2, len = Math.hypot(dx, dy);
    if (len > max) { dx = (dx / len) * max; dy = (dy / len) * max; }
    joy.x = dx / max; joy.y = dy / max;
    stick.style.transform = `translate(${dx}px, ${dy}px)`;
  };
  pad.addEventListener('touchstart', (e) => { active = e.changedTouches[0].identifier; move(e.changedTouches[0]); e.preventDefault(); }, { passive: false });
  pad.addEventListener('touchmove', (e) => { for (const t of e.changedTouches) if (t.identifier === active) move(t); e.preventDefault(); }, { passive: false });
  const end = (e) => { for (const t of e.changedTouches) if (t.identifier === active) { active = null; joy.x = joy.y = 0; stick.style.transform = ''; } };
  pad.addEventListener('touchend', end);
  pad.addEventListener('touchcancel', end);
}

// Camera sits at +X,+Z looking toward -X,-Z, so screen-up = (-1,-1)/√2 and screen-right = (1,-1)/√2.
const S = Math.SQRT1_2;
export function moveVector() {
  let up = 0, right = 0;
  if (!typing()) {
    if (keys.has('w') || keys.has('arrowup')) up += 1;
    if (keys.has('s') || keys.has('arrowdown')) up -= 1;
    if (keys.has('d') || keys.has('arrowright')) right += 1;
    if (keys.has('a') || keys.has('arrowleft')) right -= 1;
  }
  up += -joy.y; right += joy.x;
  const len = Math.hypot(up, right);
  if (len > 1) { up /= len; right /= len; }
  const sprint = runHeld || (!typing() && keys.has('shift'));
  return { x: (-up + right) * S, z: (-up - right) * S, mag: Math.min(1, len), sprint };
}
