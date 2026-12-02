// race.js — the race itself: state machine (title → countdown → racing →
// finished), lap counting by track progress, live positions, timing, and the
// four AI drivers who follow the racing line with seeded per-car skill.

window.ECGP = window.ECGP || {};

ECGP.TOTAL_LAPS = 3;
ECGP.COUNTDOWN_SECONDS = 3;

/** One AI driver's personality: top speed, acceleration, racing-line offset. */
ECGP.AI_SKILL = [
  { name: 'Tide', topSpeed: 0.985, accel: 1.0, lane: 0.35, wobble: 0.10 },
  { name: 'Fern', topSpeed: 0.955, accel: 0.97, lane: -0.4, wobble: 0.14 },
  { name: 'Plum', topSpeed: 0.925, accel: 0.94, lane: 0.5, wobble: 0.18 },
  { name: 'Solar', topSpeed: 0.895, accel: 0.91, lane: -0.55, wobble: 0.22 },
];

/** Fresh race state: five cars on the grid, player at the back of the pack. */
ECGP.makeRace = function makeRace(samples) {
  const rand = ECGP.makeSeededRandom(20261202);
  const cars = [];
  const grid = [
    { livery: 1, dist: 90, lane: -1 },
    { livery: 2, dist: 90, lane: 1 },
    { livery: 3, dist: 30, lane: -1 },
    { livery: 4, dist: 30, lane: 1 },
    { livery: 0, dist: 30, lane: 0 },
  ];
  for (let i = 0; i < grid.length; i++) {
    const g = grid[i];
    const car = ECGP.makeCar(samples, g.livery, g.dist, g.lane);
    car.sampleIndex = ECGP.nearestSampleIndex(samples, car.x, car.y, 0);
    car.progress = g.dist;
    cars.push(car);
  }
  return {
    samples,
    cars,
    player: cars[4],
    state: 'title',
    countdown: ECGP.COUNTDOWN_SECONDS,
    countdownShown: 3,
    raceTime: 0,
    lapStartTime: 0,
    bestLap: 0,
    lastLapTime: 0,
    positions: [1, 2, 3, 4, 5],
    rand,
    results: null,
    paused: false,
    muted: false,
    message: '',
    messageTime: 0,
  };
};

/** Advance continuous progress for a car from its nearest sample index. */
ECGP.updateCarProgress = function updateCarProgress(race, car) {
  const samples = race.samples;
  const n = samples.length;
  const idx = ECGP.nearestSampleIndex(samples, car.x, car.y, car.sampleIndex);
  let delta = idx - car.sampleIndex;
  if (delta > n / 2) delta -= n;
  if (delta < -n / 2) delta += n;
  car.sampleIndex = idx;
  const dist = ECGP.distanceOfIndex(samples, idx);
  const lapLength = samples.totalLength;
  // Unwrap progress across the start line.
  let target = car.lap * lapLength + dist;
  while (target < car.progress - lapLength / 2) target += lapLength;
  while (target > car.progress + lapLength / 2) target -= lapLength;
  car.progress = target;
  const newLap = Math.floor(car.progress / lapLength);
  if (newLap > car.lap) {
    car.lap = newLap;
    return true; // crossed the line
  }
  return false;
};

/** Rank cars by total progress; returns 1-based position for each car index. */
ECGP.computePositions = function computePositions(race) {
  const order = race.cars
    .map((car, i) => ({ i, progress: car.finished ? 1e9 - car.finishTime : car.progress }))
    .sort((a, b) => b.progress - a.progress);
  const positions = new Array(race.cars.length);
  order.forEach((entry, rank) => {
    positions[entry.i] = rank + 1;
  });
  return positions;
};

/** Format seconds as M:SS.mmm. */
ECGP.formatTime = function formatTime(seconds) {
  if (!seconds || seconds <= 0) return '--:--.---';
  const m = Math.floor(seconds / 60);
  const s = seconds - m * 60;
  return m + ':' + s.toFixed(3).padStart(6, '0');
};

/** One AI driver's control input for this frame. */
ECGP.aiDriveInput = function aiDriveInput(race, car, skillIndex, dt) {
  const skill = ECGP.AI_SKILL[skillIndex];
  const samples = race.samples;
  const rand = race.rand;
  // Look ahead along the racing line; the wobble makes each driver imperfect.
  const lookahead = 120 + Math.abs(car.speed) * 0.55;
  const target = ECGP.pointAtDistance(samples, car.progress + lookahead);
  const lane = skill.lane * 26 + Math.sin(race.raceTime * 0.7 + skillIndex * 2.1) * skill.wobble * 30;
  const tx = target.x + Math.cos(target.angle + Math.PI / 2) * lane;
  const ty = target.y + Math.sin(target.angle + Math.PI / 2) * lane;
  const desired = Math.atan2(ty - car.y, tx - car.x);
  const steer = Math.max(-1, Math.min(1, ECGP.angleDifference(desired, car.angle) * 1.6));

  // Brake for the corner ahead: the sharper the bend, the slower the target.
  const bend = Math.abs(ECGP.curvatureAhead(samples, car.progress, 260));
  let targetSpeed = 560 * skill.topSpeed;
  if (bend > 0.35) targetSpeed = 300;
  else if (bend > 0.18) targetSpeed = 420;
  else if (bend > 0.08) targetSpeed = 500;
  const throttle = car.speed < targetSpeed ? skill.accel : (car.speed > targetSpeed + 40 ? -0.7 : 0);

  // Tiny seeded jitter so the field never looks glued to a rail.
  const jitter = (rand() - 0.5) * 0.06;
  return { throttle, steer: steer + jitter, handbrake: false };
};

/** Step the whole race by dt seconds. Returns events the main loop should announce. */
ECGP.stepRace = function stepRace(race, playerInput, dt) {
  const events = [];
  if (race.state === 'countdown') {
    race.countdown -= dt;
    const shown = Math.ceil(race.countdown);
    if (shown !== race.countdownShown && shown > 0) {
      race.countdownShown = shown;
      events.push({ type: 'beep', tone: 440 });
    }
    if (race.countdown <= 0) {
      race.state = 'racing';
      race.raceTime = 0;
      race.lapStartTime = 0;
      events.push({ type: 'beep', tone: 880 });
      events.push({ type: 'go' });
    }
    return events;
  }
  if (race.state !== 'racing') return events;

  race.raceTime += dt;
  const totalLength = race.samples.totalLength;

  for (let i = 0; i < race.cars.length; i++) {
    const car = race.cars[i];
    if (car.finished) continue;
    const input = i === 4 ? playerInput : ECGP.aiDriveInput(race, car, i, dt);
    const idx = ECGP.keepCarOnTrack(car, race.samples);
    const off = ECGP.lateralOffset(race.samples, idx, car.x, car.y);
    const onTrack = Math.abs(off) <= ECGP.TRACK_WIDTH / 2 + 14;
    car.offTrack = !onTrack;
    ECGP.stepCarPhysics(car, input, dt, { onTrack });
    const crossed = ECGP.updateCarProgress(race, car);
    if (crossed && i === 4) {
      const lapTime = race.raceTime - race.lapStartTime;
      race.lapStartTime = race.raceTime;
      race.lastLapTime = lapTime;
      if (race.bestLap === 0 || lapTime < race.bestLap) race.bestLap = lapTime;
      events.push({ type: 'lap', lap: car.lap + 1, lapTime });
      if (car.lap >= ECGP.TOTAL_LAPS) {
        car.finished = true;
        car.finishTime = race.raceTime;
        events.push({ type: 'playerFinish', time: race.raceTime });
      }
    }
    if (crossed && car.lap >= ECGP.TOTAL_LAPS && i !== 4) {
      car.finished = true;
      car.finishTime = race.raceTime;
    }
  }

  // Simple car-to-car bump: push overlapping cars apart.
  for (let i = 0; i < race.cars.length; i++) {
    for (let j = i + 1; j < race.cars.length; j++) {
      const a = race.cars[i];
      const b = race.cars[j];
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const d = Math.hypot(dx, dy);
      if (d > 0.01 && d < 40) {
        const push = (40 - d) / 2;
        const ux = dx / d;
        const uy = dy / d;
        a.x -= ux * push;
        a.y -= uy * push;
        b.x += ux * push;
        b.y += uy * push;
        a.speed *= 0.985;
        b.speed *= 0.985;
      }
    }
  }

  race.positions = ECGP.computePositions(race);

  // Everyone finished? Build the results table.
  const allDone = race.cars.every((c) => c.finished);
  if (race.player.finished && (allDone || race.raceTime - race.player.finishTime > 12)) {
    race.state = 'finished';
    const order = race.cars
      .map((car, i) => ({ car, i, time: car.finished ? car.finishTime : race.raceTime + (totalLength - (car.progress % totalLength)) / 200 }))
      .sort((a, b) => a.time - b.time);
    race.results = order.map((entry, rank) => ({
      rank: rank + 1,
      name: entry.car.livery.name,
      number: entry.car.livery.number,
      color: entry.car.livery.body,
      time: entry.car.finished ? entry.car.finishTime : 0,
      isPlayer: entry.i === 4,
    }));
    events.push({ type: 'results' });
  }
  return events;
};

/** Reset the race to a fresh grid (restart). */
ECGP.resetRace = function resetRace(race) {
  const fresh = ECGP.makeRace(race.samples);
  fresh.state = 'countdown';
  fresh.countdown = ECGP.COUNTDOWN_SECONDS;
  fresh.countdownShown = 3;
  return fresh;
};
