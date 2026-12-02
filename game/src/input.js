// input.js — keyboard and mouse input for the Ember Coast Grand Prix.
//
// Keyboard: arrows or WASD to drive, Space handbrake, P pause, R restart,
// M mute. Mouse: the on-screen Start / Restart / Pause / Sound buttons.
// The module keeps one shared state object; the game loop reads it each frame.

window.ECGP = window.ECGP || {};

/** Fresh input state. */
ECGP.makeInput = function makeInput() {
  return {
    keys: {},
    up: false,
    down: false,
    left: false,
    right: false,
    handbrake: false,
    pausePressed: false,
    restartPressed: false,
    mutePressed: false,
    startPressed: false,
  };
};

/** Read the driving input for this frame from the held keys. */
ECGP.readDriveInput = function readDriveInput(input) {
  const throttle = (input.up ? 1 : 0) + (input.down ? -1 : 0);
  const steer = (input.left ? -1 : 0) + (input.right ? 1 : 0);
  return { throttle, steer, handbrake: input.handbrake };
};

/** Attach keyboard listeners; returns a detach function. */
ECGP.attachKeyboard = function attachKeyboard(input) {
  const keyMap = {
    ArrowUp: 'up', KeyW: 'up',
    ArrowDown: 'down', KeyS: 'down',
    ArrowLeft: 'left', KeyA: 'left',
    ArrowRight: 'right', KeyD: 'right',
    Space: 'handbrake',
  };
  function onKeyDown(e) {
    const name = keyMap[e.code];
    if (name) {
      input[name] = true;
      e.preventDefault();
      return;
    }
    if (e.code === 'KeyP') {
      if (!e.repeat) input.pausePressed = true;
      e.preventDefault();
    } else if (e.code === 'KeyR') {
      if (!e.repeat) input.restartPressed = true;
      e.preventDefault();
    } else if (e.code === 'KeyM') {
      if (!e.repeat) input.mutePressed = true;
      e.preventDefault();
    } else if (e.code === 'Enter') {
      if (!e.repeat) input.startPressed = true;
    }
  }
  function onKeyUp(e) {
    const name = keyMap[e.code];
    if (name) input[name] = false;
  }
  window.addEventListener('keydown', onKeyDown);
  window.addEventListener('keyup', onKeyUp);
  return function detachKeyboard() {
    window.removeEventListener('keydown', onKeyDown);
    window.removeEventListener('keyup', onKeyUp);
  };
};

/** Wire a DOM button to set a flag when clicked. */
ECGP.bindButton = function bindButton(id, onClick) {
  const el = document.getElementById(id);
  if (!el) return;
  el.addEventListener('click', (e) => {
    e.preventDefault();
    onClick();
  });
};

/** Clear the one-shot flags after the game loop has consumed them. */
ECGP.clearOneShotInput = function clearOneShotInput(input) {
  input.pausePressed = false;
  input.restartPressed = false;
  input.mutePressed = false;
  input.startPressed = false;
};
