import { makeLeg } from './rabbit-rig.js';

const mix = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, t) => {
  const u = Math.max(0, Math.min(1, (t - a) / (b - a)));
  return u * u * (3 - 2 * u);
};

// Periodic cubic Hermite tracks. Limit tangents at extrema: a flat stretch of
// zero clearance must stay on the floor, including across the loop seam.
function cycle(keys) {
  const last = keys.length - 1;
  const tangents = keys.map((key, i) => {
    const left = keys[i ? i - 1 : last], right = keys[i === last ? 0 : i + 1];
    return key.map((v, c) => {
      const a = (v - left[c]) / (key[0] - left[0] + (i ? 0 : 1));
      const b = (right[c] - v) / (right[0] - key[0] + (i === last ? 1 : 0));
      return a * b > 0 ? 2 * a * b / (a + b) : 0;
    });
  });
  return (t, out) => {
    t -= Math.floor(t);
    let i = last;
    while (keys[i][0] > t) i--;
    const j = i === last ? 0 : i + 1;
    const span = (j ? keys[j][0] : 1) - keys[i][0];
    const u = (t - keys[i][0]) / span;
    for (let c = 1; c < keys[i].length; c++) {
      out[c - 1] = mix(keys[i][c], keys[j][c], u * u * (3 - 2 * u)) +
        span * u * (1 - u) * ((1 - u) * tangents[i][c] - u * tangents[j][c]);
    }
  };
}

// Phase, paw centre along -X, clearance, paw angle. On the beat the hind
// paws have swept under the hips. They bear weight for the first 28%, then
// extend behind as the forepaws unfold. Fore contact breaks the fall first.
const hind = cycle([
  [0,    0.19, 0,    -0.43],
  [0.12, 0.43, 0,    -0.14],
  [0.28, 0.75, 0,     0.33],
  [0.37, 1.01, 0.11,  0.76],
  [0.52, 1.16, 0.26,  1.12],
  [0.65, 1.01, 0.235, 1.09],
  [0.79, 0.62, 0.105, 0.8],
  [0.89, 0.23, 0.085, 0.01],
  [0.95, 0.13, 0.054,-0.43]
]);
const fore = cycle([
  [0,    -0.18, 0.04,  0.72],
  [0.1,  -0.12, 0.10,  1.10],
  [0.21, -0.23, 0.185, 1.23],
  [0.33, -0.52, 0.29,  0.73],
  [0.45, -0.76, 0.34, -0.13],
  [0.55, -0.86, 0.29, -0.66],
  [0.63, -0.79, 0.16, -0.69],
  [0.73, -0.64, 0,    -0.4],
  [0.86, -0.38, 0,     0.04],
  [0.95, -0.2,  0,     0.48]
]);
// Phase, body height, pelvis angle, thoracic bend. The hips sink *after*
// contact; the shoulders lead takeoff, then pitch down to catch the weight.
const trunk = cycle([
  [0,    0.777,  0.067, -0.05],
  [0.10, 0.692,  0.004, -0.09],
  [0.22, 0.778, -0.107, -0.03],
  [0.34, 0.95,  -0.137,  0.08],
  [0.49, 1.025, -0.025,  0.07],
  [0.61, 0.985,  0.115,  0.04],
  [0.73, 0.875,  0.173,  0.016],
  [0.84, 0.802,  0.183, -0.03],
  [0.92, 0.808,  0.153, -0.05]
]);

export function createGait(bones) {
  const legs = [1, -1].map(sign => {
    const side = sign > 0 ? 'L' : 'R';
    return { sign, front: makeLeg(bones, side, true), back: makeLeg(bones, side, false) };
  });
  const body = [], paw = [];
  return m => {
    const { stride, charge, rest, flight, impact, steer } = m;
    const amount = m.reduced ? 0.22 : 1;
    const air = Math.max(0, (flight - 0.08) / 0.92);
    const lift = 4 * air * (1 - air);
    const reach = smooth(0.28, 0.88, air);
    const landing = 1 - impact;
    const compress = smooth(0, 0.25, landing) * (1 - smooth(0.25, 0.9, landing));
    const leap = flight ? smooth(0, 0.2, flight) : 1 - smooth(0.18, 1, landing);
    const gather = charge * (1 - leap) + 0.42 * smooth(0, 0.08, flight) * (1 - smooth(0.08, 0.21, flight));
    const run = amount * m.run * (1 - leap) * (1 - rest);
    const effort = Math.min(1.06, 0.56 + 0.31 * m.drive + 0.11 * m.drums + 0.08 * m.accent);
    const bound = run * effort;
    const curl = amount * (gather + 0.86 * compress);
    const arc = amount * leap * lift;
    const breath = Math.sin(m.time * 2.35) * (1 - 0.8 * run) * amount;
    trunk(stride, body);
    const ground = 0.9 + (body[0] - 0.9) * bound - 0.16 * curl - 0.17 * rest
      + amount * leap * (-0.092 + 0.112 * lift) + 0.009 * breath;
    const bank = amount * (-0.135 * steer + 0.024 * bound * Math.sin(2 * Math.PI * stride));
    const height = amount * (0.68 * lift + 0.57 * m.warp);
    const airborne = Math.max(0, ground - 0.9) + height;

    bones.Spine.rotation.z = bound * body[1] + amount * leap * (0.1 - 0.3 * lift * (1 - reach)) - 0.13 * rest;
    bones.Chest.rotation.z = bound * body[2] - 0.07 * curl + 0.024 * breath;
    bones.Spine.updateMatrix();
    bones.Chest.updateMatrix();
    for (const { sign, front, back } of legs) {
      const lead = sign * (0.034 + 0.014 * steer);
      fore(stride + lead, paw);
      front(-0.386 + bound * (paw[0] + 0.386 + sign * 0.035) - 0.035 * curl
          + amount * leap * (-0.135 + lift * (0.29 - 0.58 * reach)),
        bound * paw[1] + arc * (0.29 - 0.15 * reach),
        bound * paw[2] + amount * leap * (-0.23 + lift * (1.15 - 1.6 * reach)), ground, bank);
      hind(stride - (sign > 0 ? 0 : 0.019), paw);
      back(0.555 + bound * (paw[0] - 0.555 + sign * 0.018) - 0.17 * curl - 0.18 * rest
          + amount * leap * (-0.24 + lift * (0.73 - 0.42 * reach)),
        bound * paw[1] + arc * 0.20,
        bound * paw[2] - 0.23 * curl - 0.22 * rest + amount * leap * (-0.25 + 1.15 * lift), ground, bank);
    }
    return { run, bound, ground, height, airborne, bank, arc, curl, breath };
  };
}
