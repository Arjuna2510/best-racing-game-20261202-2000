// main.js — game loop, HUD, screens and wiring for the Ember Coast Grand Prix.
//
// States: title → countdown → racing → finished (plus pause over racing).
// The loop runs on a fixed 1/60 s step so the race is deterministic. A
// `?scene=start|race|finish` URL parameter jumps straight to a real game
// state, which is how the entry's screenshots were taken.

window.ECGP = window.ECGP || {};

ECGP.SPEED_KMH = 0.42;
ECGP.FIXED_DT = 1 / 60;

/** Build the game: canvas, track, race, renderer, input, audio, screens. */
ECGP.bootGame = function bootGame() {
  const canvas = document.getElementById('game-canvas');
  const ctx = canvas.getContext('2d');
  const samples = ECGP.buildTrackSamples();
  let race = ECGP.makeRace(samples);
  const renderer = ECGP.makeRenderer(samples);
  const input = ECGP.makeInput();
  const audio = ECGP.makeAudio();
  ECGP.attachKeyboard(input);

  const hud = {
    lap: document.getElementById('hud-lap'),
    speed: document.getElementById('hud-speed'),
    pos: document.getElementById('hud-pos'),
    time: document.getElementById('hud-time'),
    best: document.getElementById('hud-best'),
    message: document.getElementById('hud-message'),
    countdown: document.getElementById('countdown'),
    title: document.getElementById('screen-title'),
    results: document.getElementById('screen-results'),
    resultsBody: document.getElementById('results-body'),
    resultsTitle: document.getElementById('results-title'),
    pause: document.getElementById('screen-pause'),
    muteBtn: document.getElementById('btn-mute'),
  };

  let last = performance.now();
  let accumulator = 0;
  let frames = 0;

  function showOnly(screen) {
    hud.title.classList.toggle('hidden', screen !== 'title');
    hud.results.classList.toggle('hidden', screen !== 'results');
    hud.pause.classList.toggle('hidden', screen !== 'pause');
  }

  function startRace() {
    ECGP.startAudio(audio);
    race = ECGP.resetRace(race);
    race.state = 'countdown';
    showOnly(null);
    flashMessage('Lights out in 3… 2… 1…');
  }

  function restartRace() {
    startRace();
  }

  function togglePause() {
    if (race.state !== 'racing' && race.state !== 'countdown') return;
    race.paused = !race.paused;
    showOnly(race.paused ? 'pause' : null);
  }

  function toggleMute() {
    ECGP.startAudio(audio);
    const muted = ECGP.toggleMute(audio);
    hud.muteBtn.textContent = muted ? 'Sound: Off (M)' : 'Sound: On (M)';
  }

  function flashMessage(text) {
    hud.message.textContent = text;
    hud.message.classList.remove('hidden');
    race.messageTime = 2.4;
  }

  function handleEvent(event) {
    if (event.type === 'beep') ECGP.playBeep(audio, event.tone, 0.18);
    else if (event.type === 'go') flashMessage('GO! GO! GO!');
    else if (event.type === 'lap') {
      ECGP.playBeep(audio, 660, 0.15);
      ECGP.playBeep(audio, 990, 0.15, 0.12);
      flashMessage('Lap ' + event.lap + ' — ' + ECGP.formatTime(event.lapTime));
    } else if (event.type === 'playerFinish') {
      ECGP.playBeep(audio, 523, 0.2);
      ECGP.playBeep(audio, 659, 0.2, 0.18);
      ECGP.playBeep(audio, 784, 0.35, 0.36);
      flashMessage('Finished! ' + ECGP.formatTime(event.time));
    } else if (event.type === 'results') {
      showResults();
    }
  }

  function showResults() {
    const playerEntry = race.results.find((r) => r.isPlayer);
    hud.resultsTitle.textContent =
      playerEntry.rank === 1
        ? 'You win the Ember Coast Grand Prix!'
        : 'Finished P' + playerEntry.rank + ' — Ember Coast Grand Prix';
    hud.resultsBody.innerHTML = race.results
      .map(
        (r) =>
          '<tr class="' + (r.isPlayer ? 'player-row' : '') + '">' +
          '<td>' + r.rank + '</td>' +
          '<td><span class="dot" style="background:' + r.color + '"></span>' + r.name + ' #' + r.number + (r.isPlayer ? ' (YOU)' : '') + '</td>' +
          '<td>' + (r.time > 0 ? ECGP.formatTime(r.time) : 'DNF') + '</td>' +
          '</tr>'
      )
      .join('');
    showOnly('results');
  }

  // Buttons (mouse controls).
  ECGP.bindButton('btn-start', startRace);
  ECGP.bindButton('btn-restart', restartRace);
  ECGP.bindButton('btn-restart-results', restartRace);
  ECGP.bindButton('btn-pause', togglePause);
  ECGP.bindButton('btn-resume', togglePause);
  ECGP.bindButton('btn-mute', toggleMute);
  ECGP.bindButton('btn-restart-pause', restartRace);

  function resizeCanvas() {
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;
  }
  window.addEventListener('resize', resizeCanvas);
  resizeCanvas();

  /** One fixed step of simulation. */
  function step(dt) {
    if (input.startPressed && (race.state === 'title' || race.state === 'finished')) startRace();
    if (input.restartPressed) restartRace();
    if (input.pausePressed) togglePause();
    if (input.mutePressed) toggleMute();
    ECGP.clearOneShotInput(input);

    if (race.paused) return;
    const driveInput = ECGP.readDriveInput(input);
    const events = ECGP.stepRace(race, driveInput, dt);
    for (const event of events) handleEvent(event);

    // Skid marks + smoke while the player drifts; camera shake off-track.
    const player = race.player;
    if (player.drifting && race.state === 'racing') {
      ECGP.addSkidMark(renderer, player);
      if (frames % 2 === 0) ECGP.addSmokePuff(renderer, player);
    }
    if (player.offTrack && Math.abs(player.speed) > 100) renderer.shake = 5;

    ECGP.updateEngineSound(audio, player.speed, player.drifting, race.state === 'racing');
    if (race.messageTime > 0) {
      race.messageTime -= dt;
      if (race.messageTime <= 0) hud.message.classList.add('hidden');
    }
  }

  /** Update the DOM HUD from race state. */
  function updateHud() {
    const player = race.player;
    const lapShown = Math.min(ECGP.TOTAL_LAPS, player.lap + 1);
    hud.lap.textContent = 'LAP ' + lapShown + '/' + ECGP.TOTAL_LAPS;
    hud.speed.textContent = Math.round(Math.abs(player.speed) * ECGP.SPEED_KMH) + ' km/h';
    hud.pos.textContent = 'POS ' + race.positions[4] + '/5';
    hud.time.textContent = ECGP.formatTime(race.state === 'racing' || race.state === 'finished' ? race.raceTime : 0);
    hud.best.textContent = 'BEST ' + ECGP.formatTime(race.bestLap);
    const cd = race.state === 'countdown' ? Math.ceil(race.countdown) : 0;
    if (cd > 0) {
      hud.countdown.textContent = String(cd);
      hud.countdown.classList.remove('hidden');
    } else {
      hud.countdown.classList.add('hidden');
    }
  }

  function frame(now) {
    const elapsed = Math.min(0.1, (now - last) / 1000);
    last = now;
    accumulator += elapsed;
    let steps = 0;
    while (accumulator >= ECGP.FIXED_DT && steps < 5) {
      step(ECGP.FIXED_DT);
      accumulator -= ECGP.FIXED_DT;
      steps++;
    }
    frames++;
    ECGP.updateCamera(renderer, race, canvas.width, canvas.height, elapsed);
    ECGP.renderWorld(ctx, renderer, race, canvas.width, canvas.height, elapsed);
    ECGP.renderMinimap(ctx, race.samples, race.cars, canvas.width - 240, canvas.height - 160, 220, 140);
    updateHud();
    requestAnimationFrame(frame);
  }

  // Demo scenes for screenshots: real game states, reached directly.
  function applyScene(scene) {
    if (scene === 'start') {
      race.state = 'countdown';
      race.countdown = 2.95;
      race.countdownShown = 3;
      showOnly(null);
    } else if (scene === 'race') {
      race.state = 'racing';
      race.raceTime = 96.4;
      race.lapStartTime = 61.2;
      race.bestLap = 61.2;
      race.lastLapTime = 61.2;
      const total = race.samples.totalLength;
      const spots = [1.08, 1.13, 1.17, 1.05, 1.10];
      race.cars.forEach((car, i) => {
        car.progress = spots[i] * total;
        car.lap = 1;
        const p = ECGP.pointAtDistance(race.samples, car.progress);
        car.x = p.x;
        car.y = p.y;
        car.angle = p.angle;
        car.speed = 380 + i * 22;
        car.sampleIndex = ECGP.nearestSampleIndex(race.samples, car.x, car.y, 0);
      });
      race.positions = ECGP.computePositions(race);
      race.player.speed = 472;
      showOnly(null);
    } else if (scene === 'finish') {
      race.state = 'finished';
      race.raceTime = 187.342;
      race.bestLap = 59.814;
      race.results = [
        { rank: 1, name: 'Tide', number: '12', color: '#0e9aa8', time: 184.102, isPlayer: false },
        { rank: 2, name: 'Ember', number: '7', color: '#ff6a1a', time: 187.342, isPlayer: true },
        { rank: 3, name: 'Fern', number: '23', color: '#58b368', time: 189.907, isPlayer: false },
        { rank: 4, name: 'Plum', number: '31', color: '#8a5fc0', time: 193.455, isPlayer: false },
        { rank: 5, name: 'Solar', number: '44', color: '#f2c200', time: 198.210, isPlayer: false },
      ];
      race.player.lap = 3;
      showResults();
    }
  }

  const scene = new URLSearchParams(window.location.search).get('scene');
  if (scene) applyScene(scene);
  else showOnly('title');

  requestAnimationFrame(frame);

  // Test hooks (used by the maker's own play-tests, not by the game).
  window.__game = {
    race: () => race,
    start: startRace,
    restart: restartRace,
    input: () => input,
  };
  return { race: () => race, renderer, input, audio };
};

document.addEventListener('DOMContentLoaded', () => {
  ECGP.bootGame();
});
