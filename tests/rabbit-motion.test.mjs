// Run with Node 22+: node --test tests/rabbit-motion.test.mjs
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { GLTFLoader } from '../assets/GLTFLoader.js';
import { Vector3 } from '../assets/three.module.js';
import { fitRig } from '../assets/rabbit-rig.js';
import { createGait } from '../assets/rabbit-gait.js';
import { advanceStride, flightDuration, landingRecovery } from '../assets/rabbit-rhythm.js';

const running = {
  state: 'run', time: 0, stride: 0, run: 1, drive: 1, drums: 1, accent: 0,
  steer: 0, charge: 0, rest: 0, flight: 0, warp: 0, impact: 0, reduced: false
};
const error = beats => Math.abs(beats - Math.round(beats));
const music = time => ({ beat: (time % 144) * 2, rate: 2, drums: 1 });

test('one step per pulse for two full loops, independent of zoom and refresh rate', () => {
  for (const fps of [20, 30, 60, 90, 120, 144]) {
    const m = { ...running, stride: 0.3 };
    let time = 0.15, steps = 0;
    const audio = { getPulse: () => music(time), rabbitFootfall: () => steps++ };
    for (let i = 1; i <= 288 * fps; i++) {
      time = 0.15 + i / fps;
      const speed = i % 600 < 300 ? 0.21 : -0.56;
      advanceStride(m, 1 / fps, speed / fps, audio);
      assert.ok(error(m.stride - music(time).beat) < 0.001);
    }
    assert.equal(steps, 576, `${fps} Hz`);
  }
});

test('unlock, mute, seek and frame drops re-lock without reversing or replaying audio', () => {
  const m = { ...running };
  let pulse = null, steps = 0;
  const audio = { getPulse: () => pulse, rabbitFootfall: () => steps++ };
  for (const start of [null, 16.23, 143.78, null, 79.48, 5.33]) {
    const before = steps;
    for (let i = 1; i <= 60; i++) {
      const dt = i % 12 === 0 ? 0.08 : 1 / 60;
      m.time += dt;
      pulse = start === null ? null : music(start + m.time);
      const old = m.stride;
      advanceStride(m, dt, dt * 0.34, audio);
      assert.ok(m.stride > old && m.stride - old < dt * 3);
    }
    if (pulse) assert.ok(error(m.stride - pulse.beat) < 0.002);
    else assert.equal(steps, before);
  }
});

test('no footsteps during a flight, landing, charge, pause, blocked tile or reduced motion', () => {
  const audio = { getPulse: () => music(12.5), rabbitFootfall: () => assert.fail('extra step') };
  for (const state of ['charge', 'jump', 'warp', 'land', 'sleep', 'blocked', 'reduced']) {
    const m = { ...running, stride: 0.98, state: ['blocked', 'reduced'].includes(state) ? 'run' : state,
      reduced: state === 'reduced' };
    advanceStride(m, 0.02, state === 'blocked' ? 0 : 0.007, audio);
    assert.ok(m.stride >= 1 && !m.step);
  }
});

test('short and long leaps remain responsive and land on the half-beat grid', () => {
  for (const warp of [false, true]) {
    const nominal = flightDuration(warp, null);
    for (let i = 0; i < 100; i++) {
      const pulse = music(24 + i / 100);
      const length = flightDuration(warp, pulse);
      assert.ok(Math.abs(length - nominal) <= 0.125001);
      assert.ok(error((pulse.beat + length * pulse.rate) * 2) < 1e-6);
    }
  }
});

test('a landing on beat 5½ leaves a full frame for beat 6, without shortening on-beat landings', () => {
  assert.equal(landingRecovery(null), 0.32);
  for (const fps of [20, 30, 60, 120]) {
    const dt = 1 / fps;
    for (const offset of [-0.005, 0, 0.005, dt]) {
      assert.equal(landingRecovery(music(2.5 + offset)), 0.32);
      const start = 2.75 + offset;
      const recovery = landingRecovery(music(start));
      const m = { ...running, state: 'land', stride: 2 * start };
      const contacts = [];
      let time = start;
      const audio = { getPulse: () => music(time), rabbitFootfall: () => contacts.push(time) };
      for (let i = 1; i <= Math.ceil(0.4 * fps); i++) {
        time = start + i * dt;
        if (i * dt >= recovery) m.state = 'run';
        advanceStride(m, dt, 0.34 * dt, audio);
      }
      assert.equal(contacts.length, 1);
      assert.ok(Math.abs(contacts[0] - 3) <= dt + 1e-6);
    }
  }
});

test('the original skinned paws plant on the beat, fold and clear the ground', async () => {
  // Skip only browser texture decoding. Exercise the actual GLB, weights,
  // hierarchy, skin transforms and floor compensation, not a joint proxy.
  const bytes = await readFile(new URL('../assets/rabbit.glb', import.meta.url));
  const loader = new GLTFLoader().register(parser => ({
    name: 'geometryOnly', beforeRoot() { parser.json.materials = parser.json.materials.map(() => ({})); }
  }));
  const { scene } = await loader.parseAsync(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length), '');
  const { bones, mesh } = fitRig(scene);
  const gait = createGait(bones);
  const { position, skinWeight } = mesh.geometry.attributes;
  const soles = [];
  for (let i = 0; i < position.count; i++) {
    const weight = skinWeight.getX(i) + skinWeight.getY(i) + skinWeight.getZ(i) + skinWeight.getW(i);
    assert.ok(Math.abs(weight - 1) < 1e-5);
    if (position.getY(i) < -0.85) soles.push([i, position.getX(i) < 0 ? 'front' : 'back']);
  }
  const point = new Vector3();
  scene.scale.z = 1.06;
  function sample(stride, changes = {}) {
    const frame = gait({ ...running, stride, time: stride / 2, ...changes });
    scene.position.y = frame.ground + frame.height;
    scene.rotation.x = frame.bank;
    scene.updateMatrixWorld(true);
    const height = { front: Infinity, back: Infinity };
    for (const [i, pair] of soles) {
      mesh.getVertexPosition(i, point).applyMatrix4(mesh.matrixWorld);
      height[pair] = Math.min(height[pair], point.y);
    }
    return height;
  }
  for (const steer of [-1, 0, 1]) {
    const opts = { steer, drive: steer ? 1.6 : 1 };
    assert.ok(Math.abs(sample(0, opts).back) < 0.015, 'hind contact');
    assert.ok(Math.abs(sample(0.8, opts).front) < 0.015, 'fore contact');
    assert.ok(sample(0.92, opts).back > 0.03, 'hind recovery');
    const apex = sample(0.5, opts);
    assert.ok(Math.min(apex.front, apex.back) > 0.15, 'clear suspension');
    for (let i = 0; i <= 60; i++) {
      const { front, back } = sample(i / 60, opts);
      assert.ok(Math.min(front, back) > -0.012, 'no floor penetration');
    }
  }
  assert.ok(sample(0.5, { reduced: true }).back < 0.08);
  assert.ok(Math.abs(sample(0.5, { run: 0, rest: 1 }).back) < 0.012);
  assert.ok(Math.abs(sample(0.5, { run: 0, charge: 1 }).front) < 0.012);
});
