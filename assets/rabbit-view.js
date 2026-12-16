import * as T from './three.module.js';
import { GLTFLoader } from './GLTFLoader.js';
import { crystal, makeEffects } from './rabbit-light.js';
import { fitRig } from './rabbit-rig.js';
import { createGait } from './rabbit-gait.js';

// Head stabilisation, independent listening and a soft second joint in each
// ear. Filter the secondary motion only: never delay the feet or the hips.
function createExpression(b) {
  const ears = [1, -1].map(sign => {
    const side = sign > 0 ? 'L' : 'R';
    return { sign, base: b['Ear_' + side], tip: b['EarTip_' + side] };
  });
  return (m, dt, frame) => {
    const { time, steer, rest, gazeX, gazeY } = m;
    const { bound, arc, curl, breath } = frame;
    const amount = m.reduced ? 0.22 : 1;
    const phase = 2 * Math.PI * m.stride;
    const turn = amount * (steer - m.follow);
    const gaze = (1 - rest) * (m.reduced ? 0.5 : 1);
    const listen = Math.sin(1.24 * time + 0.6 * Math.sin(time * 0.61));
    const nod = bound * Math.cos(phase - 0.91);
    const spine = b.Spine.rotation.z + b.Chest.rotation.z;
    b.Head.rotation.y = -0.32 * steer - 0.31 * turn + rest * (1.03 + 0.12 * amount * listen)
      - 0.85 * gazeX * gaze + 0.065 * listen * gaze * (1 - Math.abs(gazeX));
    b.Head.rotation.z = -0.64 * spine + 0.054 * nod - 0.17 * curl - 0.084 * arc
      + 0.047 * breath + 0.24 * gazeY * gaze + 0.20 * rest;
    b.Head.rotation.x = -0.48 * frame.bank + 0.035 * listen * gaze;
    b.Tail.rotation.y += (0.42 * turn - 0.14 * amount * steer - b.Tail.rotation.y) * (1 - Math.exp(-dt * 11));
    const tail = -0.19 * bound + 0.12 * bound * Math.cos(phase - 1.92) - 0.37 * arc + 0.10 * breath - 0.23 * curl;
    b.Tail.rotation.z += (tail - b.Tail.rotation.z) * (1 - Math.exp(-dt * 21));

    for (const { sign, base, tip } of ears) {
      const wave = Math.cos(phase - 1.15 + sign * 0.18);
      const twitch = Math.pow(Math.max(0, Math.sin(time * (1.36 + 0.17 * sign) + sign * 1.6 + listen * 0.53)), 24);
      const flick = twitch * amount * (1 - 0.66 * bound);
      const sweep = 0.13 - 0.80 * bound - 0.47 * curl - 0.82 * arc - 0.24 * rest
        + 0.16 * bound * wave + 0.14 * flick + 0.06 * breath;
      base.rotation.z += (sweep - base.rotation.z) * (1 - Math.exp(-dt * (22 + 2 * sign)));
      base.rotation.x = sign * (-0.095 * bound - 0.10 * curl + 0.20 * flick + 0.04 * breath)
        - 0.15 * amount * steer + 0.08 * turn;
      const lag = (base.rotation.z - sweep) * 0.78 - 0.12 * bound + 0.20 * flick - 0.12 * arc;
      tip.rotation.z += (lag - tip.rotation.z) * (1 - Math.exp(-dt * 15));
      tip.rotation.x += (sign * (0.11 * flick - 0.055 * nod) + 0.23 * turn - tip.rotation.x) * (1 - Math.exp(-dt * 13));
    }
  };
}

export async function createView() {
  // Keep this URL in sync with the fetch preload in index.html.
  const { scene: rabbit } = await new GLTFLoader().loadAsync(new URL('./rabbit.glb?v=2', import.meta.url).href);
  const { bones, mesh } = fitRig(rabbit);
  mesh.material = crystal();
  const { uniforms } = mesh.material;
  const gait = createGait(bones);
  const express = createExpression(bones);
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  const canvas = renderer.domElement;
  canvas.id = 'rabbit-view';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:7';
  document.body.append(canvas);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(42, 1, 0.1, 50);
  const environment = new T.Color();
  scene.add(rabbit);
  const effects = makeEffects(scene, bones);
  function resize() {
    const w = canvas.clientWidth, h = Math.max(1, canvas.clientHeight);
    renderer.setPixelRatio(Math.min(devicePixelRatio, 1.65));
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);
  rabbit.scale.z = 1.06;
  return (m, dt, sample) => {
    const amount = m.reduced ? 0.22 : 1;
    const frame = gait(m);
    express(m, dt, frame);
    const lateral = Math.min(2.3, camera.aspect * 1.45);
    const x = lateral * m.steer;
    rabbit.position.set(x, frame.ground + frame.height, -0.3 * frame.arc - 2.3 * amount * m.warp);
    const profile = 0.32 * amount * (1 - m.rest) * (1 - Math.abs(m.steer));
    const yaw = 0.25 + profile + 0.64 * m.rest - 0.48 * m.steer;
    rabbit.rotation.set(frame.bank, -Math.PI / 2 + yaw, 0, 'YXZ');
    const followX = lateral * 0.44 * m.follow;
    camera.fov = 40 + amount * (6 * m.warp - 3 * m.charge + 2 * (m.pace - 1));
    camera.position.set(followX, 2.5, 7.8 + amount * (0.6 * m.warp - 0.58 * m.charge));
    camera.lookAt(followX, 1.83 + frame.height * 0.15, 0);
    camera.updateProjectionMatrix();
    uniforms.time.value = m.time * (m.reduced ? 0.25 : 1);
    uniforms.charge.value = m.charge;
    uniforms.warp.value = m.warp;
    uniforms.rest.value = m.rest;
    if (sample) {
      environment.setRGB(sample.r / 255, sample.g / 255, sample.b / 255, T.SRGBColorSpace);
      uniforms.env.value.lerp(environment, 1 - Math.exp(-dt * 2.2));
    }
    effects(m, dt, rabbit, frame.airborne);
    canvas.style.opacity = Math.min(1, m.time * 1.6);
    renderer.render(scene, camera);
  };
}
