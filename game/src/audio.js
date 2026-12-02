// audio.js — synthesised WebAudio sounds only: no audio files, no network.
// Engine hum (two detuned oscillators through a low-pass filter, pitch follows
// speed), tyre skid (filtered noise), and countdown / lap beeps.

window.ECGP = window.ECGP || {};

/** Fresh audio state; the AudioContext starts on the first user gesture. */
ECGP.makeAudio = function makeAudio() {
  return {
    ctx: null,
    master: null,
    engineOscA: null,
    engineOscB: null,
    engineFilter: null,
    engineGain: null,
    skidSource: null,
    skidGain: null,
    skidFilter: null,
    muted: false,
    started: false,
  };
};

/** Create the context and the always-on engine + skid nodes. Call from a gesture. */
ECGP.startAudio = function startAudio(audio) {
  if (audio.started) return;
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    const ctx = new Ctx();
    audio.ctx = ctx;
    audio.master = ctx.createGain();
    audio.master.gain.value = audio.muted ? 0 : 0.5;
    audio.master.connect(ctx.destination);

    audio.engineFilter = ctx.createBiquadFilter();
    audio.engineFilter.type = 'lowpass';
    audio.engineFilter.frequency.value = 700;
    audio.engineGain = ctx.createGain();
    audio.engineGain.gain.value = 0;
    audio.engineOscA = ctx.createOscillator();
    audio.engineOscA.type = 'sawtooth';
    audio.engineOscA.frequency.value = 60;
    audio.engineOscB = ctx.createOscillator();
    audio.engineOscB.type = 'square';
    audio.engineOscB.frequency.value = 90;
    const oscBGain = ctx.createGain();
    oscBGain.gain.value = 0.4;
    audio.engineOscA.connect(audio.engineFilter);
    audio.engineOscB.connect(oscBGain);
    oscBGain.connect(audio.engineFilter);
    audio.engineFilter.connect(audio.engineGain);
    audio.engineGain.connect(audio.master);
    audio.engineOscA.start();
    audio.engineOscB.start();

    // Skid: a looped noise buffer through a band-pass filter.
    const len = ctx.sampleRate;
    const buffer = ctx.createBuffer(1, len, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
    audio.skidSource = ctx.createBufferSource();
    audio.skidSource.buffer = buffer;
    audio.skidSource.loop = true;
    audio.skidFilter = ctx.createBiquadFilter();
    audio.skidFilter.type = 'bandpass';
    audio.skidFilter.frequency.value = 900;
    audio.skidGain = ctx.createGain();
    audio.skidGain.gain.value = 0;
    audio.skidSource.connect(audio.skidFilter);
    audio.skidFilter.connect(audio.skidGain);
    audio.skidGain.connect(audio.master);
    audio.skidSource.start();

    audio.started = true;
  } catch (err) {
    audio.started = false;
  }
};

/** Update engine pitch and skid volume from the player's speed and drift. */
ECGP.updateEngineSound = function updateEngineSound(audio, speed, drifting, racing) {
  if (!audio.started || !audio.ctx) return;
  const t = audio.ctx.currentTime;
  const norm = Math.min(1, Math.abs(speed) / 560);
  const freq = 55 + norm * 165;
  audio.engineOscA.frequency.setTargetAtTime(freq, t, 0.05);
  audio.engineOscB.frequency.setTargetAtTime(freq * 1.5 + 3, t, 0.05);
  audio.engineFilter.frequency.setTargetAtTime(500 + norm * 1800, t, 0.08);
  audio.engineGain.gain.setTargetAtTime(racing ? 0.05 + norm * 0.09 : 0.02, t, 0.1);
  audio.skidGain.gain.setTargetAtTime(drifting && racing ? 0.12 : 0, t, 0.05);
};

/** A short beep at a frequency (countdown ticks, lap chime, finish fanfare). */
ECGP.playBeep = function playBeep(audio, freq, duration, when) {
  if (!audio.started || !audio.ctx || audio.muted) return;
  const t = audio.ctx.currentTime + (when || 0);
  const osc = audio.ctx.createOscillator();
  const gain = audio.ctx.createGain();
  osc.type = 'sine';
  osc.frequency.value = freq;
  gain.gain.setValueAtTime(0.22, t);
  gain.gain.exponentialRampToValueAtTime(0.001, t + duration);
  osc.connect(gain);
  gain.connect(audio.master);
  osc.start(t);
  osc.stop(t + duration + 0.02);
};

/** Toggle mute; returns the new muted state. */
ECGP.toggleMute = function toggleMute(audio) {
  audio.muted = !audio.muted;
  if (audio.master && audio.ctx) {
    audio.master.gain.setTargetAtTime(audio.muted ? 0 : 0.5, audio.ctx.currentTime, 0.02);
  }
  return audio.muted;
};
