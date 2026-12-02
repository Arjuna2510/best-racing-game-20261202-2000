// render.js — everything drawn on the canvas: the static track layer, cars,
// skid marks, tyre-smoke particles, speed lines, and the track minimap.
//
// The camera follows the player car (or frames the whole circuit on the
// title screen). Skid marks and smoke are capped lists so a long race stays
// cheap; both fade out instead of piling up forever.

window.ECGP = window.ECGP || {};

ECGP.MAX_SKIDS = 500;
ECGP.MAX_SMOKE = 140;

/** Fresh renderer state: particle lists and the static world painting. */
ECGP.makeRenderer = function makeRenderer(samples) {
  return {
    staticLayer: ECGP.paintStaticTrack(samples),
    skids: [],
    smoke: [],
    camera: { x: samples[0].x, y: samples[0].y, zoom: 0.5 },
    shake: 0,
  };
};

/** Add a skid-mark segment behind a drifting car's rear wheels. */
ECGP.addSkidMark = function addSkidMark(renderer, car) {
  const rearX = car.x - Math.cos(car.angle) * 16;
  const rearY = car.y - Math.sin(car.angle) * 16;
  const px = Math.cos(car.angle + Math.PI / 2);
  const py = Math.sin(car.angle + Math.PI / 2);
  renderer.skids.push({
    x1: rearX + px * 10, y1: rearY + py * 10,
    x2: rearX - px * 10, y2: rearY - py * 10,
    life: 1,
  });
  if (renderer.skids.length > ECGP.MAX_SKIDS) renderer.skids.splice(0, renderer.skids.length - ECGP.MAX_SKIDS);
};

/** Puff tyre smoke behind a drifting car. */
ECGP.addSmokePuff = function addSmokePuff(renderer, car) {
  const rearX = car.x - Math.cos(car.angle) * 20;
  const rearY = car.y - Math.sin(car.angle) * 20;
  renderer.smoke.push({
    x: rearX, y: rearY,
    vx: (Math.random() - 0.5) * 20, vy: (Math.random() - 0.5) * 20 - 12,
    r: 6 + Math.random() * 6, life: 1,
  });
  if (renderer.smoke.length > ECGP.MAX_SMOKE) renderer.smoke.shift();
};

/** Ease the camera toward the player; frame the whole track on the title screen. */
ECGP.updateCamera = function updateCamera(renderer, race, canvasW, canvasH, dt) {
  const cam = renderer.camera;
  let targetX;
  let targetY;
  let targetZoom;
  if (race.state === 'title' || race.state === 'countdown' || race.state === 'finished') {
    targetX = ECGP.WORLD_W / 2;
    targetY = ECGP.WORLD_H / 2;
    targetZoom = Math.min(canvasW / (ECGP.WORLD_W + 120), (canvasH - 70) / (ECGP.WORLD_H + 120));
  } else {
    const player = race.player;
    targetX = player.x + Math.cos(player.angle) * player.speed * 0.22;
    targetY = player.y + Math.sin(player.angle) * player.speed * 0.22;
    targetZoom = 0.92;
  }
  const k = Math.min(1, dt * 2.2);
  cam.x += (targetX - cam.x) * k;
  cam.y += (targetY - cam.y) * k;
  cam.zoom += (targetZoom - cam.zoom) * Math.min(1, dt * 1.6);
};

/** Draw one frame of the world. */
ECGP.renderWorld = function renderWorld(ctx, renderer, race, canvasW, canvasH, dt) {
  const cam = renderer.camera;
  const shakeX = renderer.shake > 0 ? (Math.random() - 0.5) * renderer.shake : 0;
  const shakeY = renderer.shake > 0 ? (Math.random() - 0.5) * renderer.shake : 0;
  if (renderer.shake > 0) renderer.shake = Math.max(0, renderer.shake - dt * 30);

  ctx.fillStyle = '#2c6e2a';
  ctx.fillRect(0, 0, canvasW, canvasH);
  ctx.save();
  ctx.translate(canvasW / 2, canvasH / 2);
  ctx.scale(cam.zoom, cam.zoom);
  ctx.translate(-cam.x + shakeX, -cam.y + shakeY);

  // Static world: grass, coast, asphalt, curbs, start line, trees.
  ctx.drawImage(renderer.staticLayer, 0, 0);

  // Skid marks (fade slowly).
  ctx.strokeStyle = 'rgba(20,20,20,0.55)';
  ctx.lineWidth = 5;
  ctx.lineCap = 'round';
  for (const s of renderer.skids) {
    ctx.globalAlpha = Math.max(0, s.life) * 0.55;
    ctx.beginPath();
    ctx.moveTo(s.x1, s.y1);
    ctx.lineTo(s.x2, s.y2);
    ctx.stroke();
    s.life -= dt * 0.06;
  }
  ctx.globalAlpha = 1;
  renderer.skids = renderer.skids.filter((s) => s.life > 0);

  // Cars: AI first, player on top so it never hides behind the pack.
  const cars = race.cars;
  for (let i = 0; i < cars.length; i++) {
    if (i !== 4) ECGP.drawCar(ctx, cars[i], false);
  }
  ECGP.drawCar(ctx, race.player, true);

  // Tyre smoke.
  for (const p of renderer.smoke) {
    p.x += p.vx * dt;
    p.y += p.vy * dt;
    p.r += dt * 14;
    p.life -= dt * 1.1;
    if (p.life <= 0) continue;
    ctx.globalAlpha = p.life * 0.35;
    ctx.fillStyle = '#dddddd';
    ctx.beginPath();
    ctx.arc(p.x, p.y, p.r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.globalAlpha = 1;
  renderer.smoke = renderer.smoke.filter((p) => p.life > 0);

  // Speed lines when the player is flat out.
  const speed = Math.abs(race.player.speed);
  if (speed > 420) {
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 2;
    const n = Math.floor((speed - 420) / 20);
    for (let i = 0; i < n; i++) {
      const a = race.player.angle + (Math.random() - 0.5) * 2.4;
      const r0 = 90 + Math.random() * 160;
      const r1 = r0 + 40 + Math.random() * 60;
      ctx.beginPath();
      ctx.moveTo(race.player.x + Math.cos(a) * r0, race.player.y + Math.sin(a) * r0);
      ctx.lineTo(race.player.x + Math.cos(a) * r1, race.player.y + Math.sin(a) * r1);
      ctx.stroke();
    }
  }

  ctx.restore();
};

/** Draw the minimap: the whole circuit with a dot per car. */
ECGP.renderMinimap = function renderMinimap(ctx, samples, cars, x, y, w, h) {
  const pad = 8;
  const scale = Math.min((w - pad * 2) / ECGP.WORLD_W, (h - pad * 2) / ECGP.WORLD_H);
  const ox = x + pad + ((w - pad * 2) - ECGP.WORLD_W * scale) / 2;
  const oy = y + pad + ((h - pad * 2) - ECGP.WORLD_H * scale) / 2;
  ctx.save();
  ctx.fillStyle = 'rgba(10,20,12,0.72)';
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, 10);
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.beginPath();
  for (let i = 0; i < samples.length; i++) {
    const px = ox + samples[i].x * scale;
    const py = oy + samples[i].y * scale;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.strokeStyle = '#f5f5f5';
  ctx.lineWidth = 3;
  ctx.stroke();
  for (let i = 0; i < cars.length; i++) {
    const car = cars[i];
    ctx.fillStyle = car.livery.body;
    ctx.beginPath();
    ctx.arc(ox + car.x * scale, oy + car.y * scale, i === 4 ? 5 : 3.5, 0, Math.PI * 2);
    ctx.fill();
    if (i === 4) {
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 1.5;
      ctx.stroke();
    }
  }
  ctx.restore();
};
