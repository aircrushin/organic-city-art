import { MathUtils, Matrix4, Vector3 } from './three.module.js';

const { clamp, lerp, smoothstep } = MathUtils;
const { sin, cos, atan2, hypot, PI } = Math;

// One bound, in the ground plane of the model (-X forward, Y up).
// Phase zero is hind contact. Row format: phase, pelvis rise, pelvis pitch,
// chest pitch, then (pad x, clearance, ankle angle) for hind and fore paws.
const bound = [
  [0,    -.045,  .06,  .04,  -.065, 0,    .00,   -.235, .034,  .74],
  [.105, -.128, -.03, -.08,   .108, 0,    .04,   -.292, .175, 1.34],
  [.215, -.038, -.14, -.12,   .297, 0,    .39,   -.437, .292, 1.47],
  [.30,   .078, -.13, -.09,   .756, .072, 1.31,  -.617, .353,  .93],
  [.45,   .198,  .00,  .02,  1.471, .317, 2.53,  -.986, .251, -.12],
  [.55,   .164,  .11,  .11,  1.268, .348, 2.48,  -.982, .141, -.14],
  [.68,   .054,  .19,  .15,   .566, .169, 1.42,  -.826, 0,    -.06],
  [.76,   .002,  .17,  .12,   .262, .096, .50,   -.681, 0,     .00],
  [.87,   .006,  .11,  .07,  -.039, .056, .09,   -.486, 0,     .11],
  [.94,  -.007,  .08,  .05,  -.121, .009, .02,   -.363, .004,  .26]
];

// Periodic cubic interpolation. Zero the tangent at reversals and on flat
// sections: unlike a free spline this keeps planted paws on the ground.
function slope(a, b, c, column) {
  const left = (b[column] - a[column]) / ((b[0] - a[0] + 1) % 1);
  const right = (c[column] - b[column]) / ((c[0] - b[0] + 1) % 1);
  return left * right > 0 ? 2 * left * right / (left + right) : 0;
}

const tangents = bound.map((row, i) => row.map((_, k) =>
  slope(bound.at(i - 1), row, bound[(i + 1) % bound.length], k)));

function sample(out, phase) {
  const t = phase - Math.floor(phase);
  let i = 0;
  while (i + 1 < bound.length && t >= bound[i + 1][0]) i++;
  const j = (i + 1) % bound.length, a = bound[i], b = bound[j];
  const span = (b[0] || 1) - a[0];
  const f = (t - a[0]) / span;
  for (let k = 1; k < a.length; k++) {
    const curve = (1 - f) * tangents[i][k] - f * tangents[j][k];
    out[k] = lerp(a[k], b[k], f*f*(3-2*f)) + span*f*(1-f)*curve;
  }
}

// Solve each two-link chain to the ankle, then rotate the toes independently.
// Read lengths, joint offsets and the two opposite bend directions from the rig.
function makeLeg(bones, side, hind) {
  const chain = hind ? ['Hip','Knee','Hock','HindPad'] : ['Shoulder','Elbow','Wrist','ForePad'];
  const [upper, lower, ankle, pad] = chain.map(name => bones[name + side]);
  const a = lower.position, b = ankle.position, toe = pad.position;
  const l1 = hypot(a.x,a.y), l2 = hypot(b.x,b.y);
  const angle1 = atan2(a.y,a.x), angle2 = atan2(b.y,b.x);
  const bend = Math.sign(angle2 - angle1);
  const pivot = new Vector3();
  const home = pad.getWorldPosition(new Vector3());
  const index = hind ? 4 : 7;
  return (trunk, pitch, frame, weight, rest) => {
    pivot.copy(upper.position).applyMatrix4(trunk);
    const flex = frame[index+2] * weight;
    const x = lerp(home.x, frame[index], weight) + (hind ? -.047 : .053)*rest;
    const lift = frame[index+1] * weight;
    const y = home.y + lift;
    const dx = x - pivot.x - toe.x*cos(flex) + toe.y*sin(flex);
    const dy = y - pivot.y - toe.x*sin(flex) - toe.y*cos(flex);
    const cosine = (dx*dx + dy*dy - l1*l1 - l2*l2) / (2*l1*l2);
    const q = bend * Math.acos(clamp(cosine, -.995, .997));
    const p = atan2(dy,dx) - atan2(l2*sin(q), l1+l2*cos(q));
    upper.rotation.z = p - angle1 - pitch;
    lower.rotation.z = q - (angle2 - angle1);
    ankle.rotation.z = flex - (p + q - angle2);
    pad.rotation.z = flex * (.92*smoothstep(lift, 0, .148) - 1);
  };
}

export function makeGait(bones) {
  const { Pelvis, Chest, Neck, Head, Tail } = bones;
  const homeY = Pelvis.position.y;
  const torso = new Matrix4();
  const frame = new Float32Array(bound[0].length);
  const jumpFrame = new Float32Array(frame.length);
  const legs = ['_L', '_R'].map((side, i) => ({
    sign: i ? -1 : 1, ear: bones['Ear'+side], tip: bones['Tip'+side],
    hind: makeLeg(bones, side, true), fore: makeLeg(bones, side, false)
  }));
  let run = 0;

  return (m, dt) => {
    const amount = m.reduced ? .22 : 1;
    const airborne = m.state === 'jump' || m.state === 'warp';
    const speed = Math.abs(m.distance) / Math.max(.001, dt);
    const drive = smoothstep(speed, .009, .32) * .51 + smoothstep(speed, .004, .09) * .49;
    const target = m.state === 'run' || m.state === 'land' ? drive : 0;
    run = lerp(run, target, 1 - Math.exp(-dt * (airborne ? 5 : 12)));
    // Blend the current stride into a push-off, never snap to a takeoff pose.
    // The controller resumes the normal stride at .68 on forepaw contact.
    const jump = airborne ? smoothstep(m.flight, 0, .18) : 0;
    const phase = .1 + .58*m.flight;
    const weight = lerp(run, 1, Math.max(jump, m.impact)) * amount;
    const charge = m.charge * (1-jump) * amount;
    const rest = m.rest;
    const breath = sin(m.time*2.65) * (1-.75*weight) * amount;
    const arc = clamp((m.flight-.14)/.86, 0, 1);
    const lift = 4*arc*(1-arc);
    const height = amount * lift * (.62 + .49*m.warp);
    const land = sin(PI*m.impact) * amount;

    function readPose(offset) {
      sample(frame, m.stride + offset);
      if (jump > 0) {
        sample(jumpFrame, phase + offset);
        for (let k = 1; k < frame.length; k++) frame[k] = lerp(frame[k], jumpFrame[k], jump);
      }
    }
    readPose(0);
    const bounce = frame[1]*weight;
    Pelvis.position.y = homeY + bounce - .133*charge - .17*rest - .042*land;
    const rump = frame[2]*weight - .075*charge + .046*rest;
    const chest = frame[3]*weight + .087*charge + .09*rest - .018*breath;
    Pelvis.rotation.z = rump;
    Chest.rotation.z = chest - rump;
    Pelvis.updateMatrix();
    Chest.updateMatrix();
    torso.multiplyMatrices(Pelvis.matrix, Chest.matrix);

    const gaze = (1-rest) * (m.reduced ? .44 : 1);
    Neck.rotation.z = .14*weight + .24*charge - .08*rest - .35*chest;
    Head.rotation.z = -.09*weight - .45*chest + .025*breath + .24*m.gazeY*gaze + .22*rest;
    Head.rotation.y = .14 + .4*rest - .22*m.steer - .61*m.gazeX*gaze;
    Tail.rotation.z = -.16*weight - .62*bounce + .06*breath - .19*rest;
    for (const {sign, ear, tip, hind, fore} of legs) {
      readPose(sign * .013);
      hind(Pelvis.matrix, rump, frame, weight, rest);
      readPose(sign * .035);
      fore(torso, chest, frame, weight, rest);
      // Follow-through is local to each ear. A rare listening turn replaces a
      // continuous metronomic flick, and the tip trails the root through a turn.
      const listen = Math.max(0, sin(m.time*1.24 + sign*1.67)) ** 24 * (1-weight) * (1-rest) * amount;
      const sweep = -.39*weight - .29*charge - .19*lift*amount - .37*rest;
      const angle = sweep - .83*bounce + (.155 + .085*rest)*sign + .21*listen;
      ear.rotation.z = lerp(ear.rotation.z, angle, 1-Math.exp(-dt*19));
      ear.rotation.x = sign*(.048 + .14*listen - .097*weight) - .105*m.steer;
      ear.rotation.y = sign*(.41+.33*listen) - .18*m.gazeX*gaze;
      tip.rotation.z = lerp(tip.rotation.z, .33*ear.rotation.z - .052*sign - .12*land, 1-Math.exp(-dt*12));
    }
    return { height, lift, run: weight, clearance: height + Math.max(0, bounce) };
  };
}
