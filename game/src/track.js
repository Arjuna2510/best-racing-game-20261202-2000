// track.js — the Ember Coast circuit: centreline spline, lap/progress math,
// and the static painting of grass, asphalt, curbs and the start/finish line.
//
// The circuit is a closed loop hugging a coastline: a long start straight, a
// sweeping right-hander, a tight hairpin, and an S-curve back to the straight.
// Everything is deterministic: one seeded shuffle, no wall-clock input.

window.ECGP = window.ECGP || {};

/** Seeded PRNG (mulberry32) — the only randomness in the whole game. */
ECGP.makeSeededRandom = function makeSeededRandom(seed) {
  let a = seed >>> 0;
  return function nextRandom() {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

/** Control points of the circuit centreline, world coordinates (y down). */
ECGP.TRACK_POINTS = [
  [1050, 1290], [1680, 1270], [2100, 1080],
  [2280, 720], [2060, 420], [1620, 300], [1150, 330],
  [880, 500], [980, 820], [760, 1010], [480, 980], [520, 1240],
];

ECGP.TRACK_WIDTH = 116;
ECGP.WORLD_W = 2600;
ECGP.WORLD_H = 1700;
ECGP.SAMPLE_COUNT = 720;

/** Catmull-Rom interpolation between four points. */
function catmullRom(p0, p1, p2, p3, t) {
  const t2 = t * t;
  const t3 = t2 * t;
  return [
    0.5 * (2 * p1[0] + (-p0[0] + p2[0]) * t + (2 * p0[0] - 5 * p1[0] + 4 * p2[0] - p3[0]) * t2 + (-p0[0] + 3 * p1[0] - 3 * p2[0] + p3[0]) * t3),
    0.5 * (2 * p1[1] + (-p0[1] + p2[1]) * t + (2 * p0[1] - 5 * p1[1] + 4 * p2[1] - p3[1]) * t2 + (-p0[1] + 3 * p1[1] - 3 * p2[1] + p3[1]) * t3),
  ];
}

/** Sample the closed spline into evenly spaced points with headings. */
ECGP.buildTrackSamples = function buildTrackSamples() {
  const pts = ECGP.TRACK_POINTS;
  const n = pts.length;
  const raw = [];
  const per = ECGP.SAMPLE_COUNT / n;
  for (let i = 0; i < n; i++) {
    for (let k = 0; k < per; k++) {
      raw.push(catmullRom(pts[(i - 1 + n) % n], pts[i], pts[(i + 1) % n], pts[(i + 2) % n], k / per));
    }
  }
  const samples = raw.map((p, i) => {
    const next = raw[(i + 1) % raw.length];
    const prev = raw[(i - 1 + raw.length) % raw.length];
    return { x: p[0], y: p[1], angle: Math.atan2(next[1] - prev[1], next[0] - prev[0]) };
  });
  let length = 0;
  for (let i = 0; i < samples.length; i++) {
    const a = samples[i];
    const b = samples[(i + 1) % samples.length];
    length += Math.hypot(b.x - a.x, b.y - a.y);
    a.dist = length;
  }
  samples.totalLength = length;
  return samples;
};

/** Index of the sample nearest to (x, y), searching a window around a hint. */
ECGP.nearestSampleIndex = function nearestSampleIndex(samples, x, y, hint) {
  const n = samples.length;
  let best = hint || 0;
  let bestD = Infinity;
  const span = 40;
  for (let k = -span; k <= span; k++) {
    const i = (((hint || 0) + k) % n + n) % n;
    const s = samples[i];
    const d = (s.x - x) * (s.x - x) + (s.y - y) * (s.y - y);
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
};

/** Signed lateral offset of (x, y) from sample i: + is left of the driving direction. */
ECGP.lateralOffset = function lateralOffset(samples, i, x, y) {
  const s = samples[i];
  const dx = x - s.x;
  const dy = y - s.y;
  return -dx * Math.sin(s.angle) + dy * Math.cos(s.angle);
};

/** Distance along the track of sample i (0 at the start line). */
ECGP.distanceOfIndex = function distanceOfIndex(samples, i) {
  return samples[i].dist;
};

/** Sample point at a distance along the track (wraps). */
ECGP.pointAtDistance = function pointAtDistance(samples, d) {
  const total = samples.totalLength;
  let dist = ((d % total) + total) % total;
  let lo = 0;
  let hi = samples.length - 1;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (samples[mid].dist < dist) lo = mid + 1;
    else hi = mid;
  }
  const i = lo % samples.length;
  const prev = samples[(i - 1 + samples.length) % samples.length];
  const span = samples[i].dist - prev.dist || 1;
  const t = (dist - prev.dist) / span;
  return {
    x: prev.x + (samples[i].x - prev.x) * t,
    y: prev.y + (samples[i].y - prev.y) * t,
    angle: samples[i].angle,
  };
};

/** Curvature ahead of a distance: signed heading change over a lookahead. */
ECGP.curvatureAhead = function curvatureAhead(samples, dist, lookahead) {
  const a = ECGP.pointAtDistance(samples, dist).angle;
  const b = ECGP.pointAtDistance(samples, dist + lookahead).angle;
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return d;
};

// ---------------------------------------------------------------- painting

/** Paint the whole static world once: grass, coast, asphalt, curbs, start line. */
ECGP.paintStaticTrack = function paintStaticTrack(samples) {
  const canvas = document.createElement('canvas');
  canvas.width = ECGP.WORLD_W;
  canvas.height = ECGP.WORLD_H;
  const ctx = canvas.getContext('2d');
  const rand = ECGP.makeSeededRandom(20261202);

  // Grass base.
  ctx.fillStyle = '#3f8f3a';
  ctx.fillRect(0, 0, ECGP.WORLD_W, ECGP.WORLD_H);

  // Mown grass patches (seeded, deterministic).
  for (let i = 0; i < 260; i++) {
    const x = rand() * ECGP.WORLD_W;
    const y = rand() * ECGP.WORLD_H;
    const r = 30 + rand() * 130;
    ctx.fillStyle = rand() > 0.5 ? 'rgba(46,125,44,0.35)' : 'rgba(96,168,72,0.30)';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }

  // The coast: sand then sea along the east edge.
  ctx.fillStyle = '#e8d28a';
  ctx.fillRect(ECGP.WORLD_W - 150, 0, 150, ECGP.WORLD_H);
  ctx.fillStyle = '#2f7fb8';
  ctx.fillRect(ECGP.WORLD_W - 70, 0, 70, ECGP.WORLD_H);
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  for (let y = 20; y < ECGP.WORLD_H; y += 90) {
    ctx.fillRect(ECGP.WORLD_W - 78, y, 10, 34);
  }

  // Asphalt: one thick stroke along the centreline.
  const tracePath = () => {
    ctx.beginPath();
    ctx.moveTo(samples[0].x, samples[0].y);
    for (let i = 1; i < samples.length; i++) ctx.lineTo(samples[i].x, samples[i].y);
    ctx.closePath();
  };
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  tracePath();
  ctx.strokeStyle = '#33363b';
  ctx.lineWidth = ECGP.TRACK_WIDTH;
  ctx.stroke();

  // Red/white curbs on both edges: two dashed strokes, offset by half a dash.
  const edgePath = (side) => {
    const off = (ECGP.TRACK_WIDTH / 2 + 5) * side;
    ctx.beginPath();
    for (let i = 0; i <= samples.length; i++) {
      const s = samples[i % samples.length];
      const x = s.x + Math.cos(s.angle + Math.PI / 2) * off;
      const y = s.y + Math.sin(s.angle + Math.PI / 2) * off;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
  };
  for (const side of [1, -1]) {
    ctx.setLineDash([26, 26]);
    ctx.lineDashOffset = 0;
    edgePath(side);
    ctx.strokeStyle = '#e8e8e8';
    ctx.lineWidth = 10;
    ctx.stroke();
    ctx.lineDashOffset = 26;
    edgePath(side);
    ctx.strokeStyle = '#d23b2e';
    ctx.lineWidth = 10;
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Centre dashed line.
  tracePath();
  ctx.strokeStyle = 'rgba(232,232,232,0.55)';
  ctx.lineWidth = 4;
  ctx.setLineDash([30, 34]);
  ctx.stroke();
  ctx.setLineDash([]);

  // Start/finish: checkered band across the track at sample 0.
  const s0 = samples[0];
  const nx = Math.cos(s0.angle + Math.PI / 2);
  const ny = Math.sin(s0.angle + Math.PI / 2);
  const cols = 8;
  const rows = 2;
  const cell = ECGP.TRACK_WIDTH / cols;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const across = -ECGP.TRACK_WIDTH / 2 + c * cell;
      const cx = s0.x + Math.cos(s0.angle) * (r * 11 - 11) + nx * (across + cell / 2);
      const cy = s0.y + Math.sin(s0.angle) * (r * 11 - 11) + ny * (across + cell / 2);
      ctx.fillStyle = (r + c) % 2 === 0 ? '#111111' : '#f5f5f5';
      ctx.save();
      ctx.translate(cx, cy);
      ctx.rotate(s0.angle);
      ctx.fillRect(-6, -cell / 2, 12, cell);
      ctx.restore();
    }
  }

  // Trackside detail: trees, tyre stacks, a grandstand — all off the asphalt.
  const detailRand = ECGP.makeSeededRandom(77031);
  const drawTree = (x, y, r) => {
    ctx.fillStyle = '#1f5c26';
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#2e7d32';
    ctx.beginPath();
    ctx.arc(x - r * 0.2, y - r * 0.2, r * 0.7, 0, Math.PI * 2);
    ctx.fill();
  };
  for (let i = 0; i < 90; i++) {
    const x = 60 + detailRand() * (ECGP.WORLD_W - 260);
    const y = 60 + detailRand() * (ECGP.WORLD_H - 120);
    const idx = ECGP.nearestSampleIndex(samples, x, y, 0);
    const off = Math.abs(ECGP.lateralOffset(samples, idx, x, y));
    if (off < ECGP.TRACK_WIDTH / 2 + 46) continue;
    if (detailRand() < 0.75) drawTree(x, y, 14 + detailRand() * 14);
    else {
      ctx.fillStyle = '#1c1c1c';
      ctx.beginPath();
      ctx.arc(x, y, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#e8e8e8';
      ctx.beginPath();
      ctx.arc(x, y, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  // Grandstand beside the start straight.
  ctx.fillStyle = '#5b4a8a';
  ctx.fillRect(950, 1380, 320, 60);
  ctx.fillStyle = '#e8e8e8';
  for (let i = 0; i < 8; i++) ctx.fillRect(965 + i * 38, 1392, 24, 36);

  return canvas;
};
