// car.js — one race car: arcade physics (accelerate, brake, steer, drift,
// off-track slowdown, wall push-back) and the top-down drawing of the car.
//
// A car's state is x, y (world px), angle (rad), speed (px/s, forward +) and
// a drift flag the renderer reads for skid marks and smoke. Physics run on a
// fixed step so a race replays the same way every time.

window.ECGP = window.ECGP || {};

ECGP.CAR_LENGTH = 46;
ECGP.CAR_WIDTH = 24;

/** The five cars of the Ember Coast Grand Prix, told apart by colour. */
ECGP.CAR_LIVERY = [
  { name: 'Ember', body: '#ff6a1a', roof: '#ffd23f', stripe: '#ffffff', number: '7' },
  { name: 'Tide', body: '#0e9aa8', roof: '#083b4d', stripe: '#ffffff', number: '12' },
  { name: 'Fern', body: '#58b368', roof: '#1d5c2e', stripe: '#ffffff', number: '23' },
  { name: 'Plum', body: '#8a5fc0', roof: '#3d2358', stripe: '#ffe9a8', number: '31' },
  { name: 'Solar', body: '#f2c200', roof: '#7a5200', stripe: '#222222', number: '44' },
];

/** Make a car at a track distance, on the grid slot `lane` (-1, 0, 1). */
ECGP.makeCar = function makeCar(samples, liveryIndex, dist, lane) {
  const p = ECGP.pointAtDistance(samples, dist);
  const nx = Math.cos(p.angle + Math.PI / 2);
  const ny = Math.sin(p.angle + Math.PI / 2);
  return {
    livery: ECGP.CAR_LIVERY[liveryIndex],
    x: p.x + nx * lane * 26 - Math.cos(p.angle) * 0,
    y: p.y + ny * lane * 26,
    angle: p.angle,
    speed: 0,
    steer: 0,
    drifting: false,
    offTrack: false,
    sampleIndex: 0,
    progress: dist,
    lap: 0,
    finished: false,
    finishTime: 0,
  };
};

/**
 * Step one car's physics by dt seconds.
 * input: { throttle: -1..1, steer: -1..1, handbrake: bool }
 * trackState: { onTrack: bool } — supplied by the race module.
 */
ECGP.stepCarPhysics = function stepCarPhysics(car, input, dt, trackState) {
  const MAX_SPEED = 560;
  const MAX_REVERSE = 160;
  const ACCEL = 430;
  const BRAKE = 760;
  const DRAG = 0.55;

  // Longitudinal: throttle, brake/reverse, drag, off-track cap.
  if (input.throttle > 0) {
    car.speed += ACCEL * input.throttle * dt;
  } else if (input.throttle < 0) {
    if (car.speed > 8) car.speed += BRAKE * input.throttle * dt;
    else car.speed += ACCEL * 0.55 * input.throttle * dt;
  }
  car.speed -= car.speed * DRAG * dt;
  if (input.handbrake) car.speed -= car.speed * 2.4 * dt;
  if (trackState && !trackState.onTrack) {
    // Grass and gravel bleed speed hard.
    car.speed -= car.speed * 1.5 * dt;
    if (car.speed > 200) car.speed = Math.max(200, car.speed - 500 * dt);
  }
  if (car.speed > MAX_SPEED) car.speed = MAX_SPEED;
  if (car.speed < -MAX_REVERSE) car.speed = -MAX_REVERSE;

  // Steering: sharper at low speed, gentle at full speed; handbrake kicks the tail out.
  const speedFactor = Math.min(1, Math.abs(car.speed) / 240);
  const steerRate = 2.9 * (0.45 + 0.55 * (1 - Math.min(1, Math.abs(car.speed) / MAX_SPEED)));
  car.steer += (input.steer - car.steer) * Math.min(1, dt * 10);
  const direction = car.speed >= 0 ? 1 : -1;
  car.angle += car.steer * steerRate * speedFactor * direction * dt * (input.handbrake ? 1.7 : 1);

  // Drift: hard steering at speed, or the handbrake, slides the car sideways.
  const lateralSlip = Math.abs(car.steer) * Math.abs(car.speed);
  car.drifting = (input.handbrake && Math.abs(car.speed) > 120) || lateralSlip > 430;
  if (car.drifting) {
    car.speed -= car.speed * 0.35 * dt;
  }

  car.x += Math.cos(car.angle) * car.speed * dt;
  car.y += Math.sin(car.angle) * car.speed * dt;
};

/** Push a car back inside the track walls when it strays too far off. */
ECGP.keepCarOnTrack = function keepCarOnTrack(car, samples) {
  const idx = ECGP.nearestSampleIndex(samples, car.x, car.y, car.sampleIndex);
  const off = ECGP.lateralOffset(samples, idx, car.x, car.y);
  const limit = ECGP.TRACK_WIDTH / 2 + 90;
  if (Math.abs(off) > limit) {
    const s = samples[idx];
    const nx = Math.cos(s.angle + Math.PI / 2);
    const ny = Math.sin(s.angle + Math.PI / 2);
    const sign = off > 0 ? 1 : -1;
    car.x = s.x + nx * limit * sign;
    car.y = s.y + ny * limit * sign;
    // Scrub speed against the wall, keep the car pointing along the track.
    car.speed *= 0.55;
    const angleDiff = ECGP.angleDifference(s.angle, car.angle);
    car.angle += angleDiff * 0.3;
  }
  return idx;
};

/** Smallest signed difference between two angles, in (-PI, PI]. */
ECGP.angleDifference = function angleDifference(target, current) {
  let d = target - current;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d <= -Math.PI) d += Math.PI * 2;
  return d;
};

/** Draw one car top-down: body, stripe, roof, wing, wheels, number. */
ECGP.drawCar = function drawCar(ctx, car, isPlayer) {
  ctx.save();
  ctx.translate(car.x, car.y);
  ctx.rotate(car.angle);
  const L = ECGP.CAR_LENGTH;
  const W = ECGP.CAR_WIDTH;
  const body = car.livery.body;

  // Wheels (four black blocks, front pair steered).
  ctx.fillStyle = '#141414';
  const wheelAngle = car.steer * 0.35;
  const wheels = [
    { x: L * 0.32, y: -W / 2 - 2, steer: wheelAngle },
    { x: L * 0.32, y: W / 2 + 2, steer: wheelAngle },
    { x: -L * 0.32, y: -W / 2 - 2, steer: 0 },
    { x: -L * 0.32, y: W / 2 + 2, steer: 0 },
  ];
  for (const w of wheels) {
    ctx.save();
    ctx.translate(w.x, w.y);
    ctx.rotate(w.steer);
    ctx.fillRect(-7, -3.5, 14, 7);
    ctx.restore();
  }

  // Body: rounded nose, flat tail, with a rear wing for the player silhouette.
  ctx.fillStyle = body;
  ctx.beginPath();
  ctx.moveTo(L / 2, 0);
  ctx.quadraticCurveTo(L / 2, -W / 2, L * 0.28, -W / 2);
  ctx.lineTo(-L * 0.32, -W / 2);
  ctx.lineTo(-L / 2, -W * 0.32);
  ctx.lineTo(-L / 2, W * 0.32);
  ctx.lineTo(-L * 0.32, W / 2);
  ctx.lineTo(L * 0.28, W / 2);
  ctx.quadraticCurveTo(L / 2, W / 2, L / 2, 0);
  ctx.closePath();
  ctx.fill();

  // Racing stripe down the middle.
  ctx.fillStyle = car.livery.stripe;
  ctx.fillRect(-L * 0.28, -3, L * 0.62, 6);

  // Roof and windshield.
  ctx.fillStyle = car.livery.roof;
  ctx.beginPath();
  ctx.roundRect(-L * 0.08, -W * 0.32, L * 0.3, W * 0.64, 4);
  ctx.fill();
  ctx.fillStyle = 'rgba(20,30,40,0.85)';
  ctx.fillRect(L * 0.2, -W * 0.3, 5, W * 0.6);

  // Rear wing — taller on the player's car so it reads at a glance.
  ctx.fillStyle = isPlayer ? '#222222' : body;
  const wingH = isPlayer ? 6 : 4;
  ctx.fillRect(-L / 2 - 2, -W / 2 - 1, wingH, W + 2);

  // Number roundel on the roof.
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(0, 0, 7, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = '#111111';
  ctx.font = 'bold 9px sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(car.livery.number, 0, 0.5);

  ctx.restore();
};
