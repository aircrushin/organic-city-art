import * as T from './three.module.js';
import { GLTFLoader } from './GLTFLoader.js';
import { crystal, makeEffects } from './rabbit-light.js';

// The exported skeleton faces +Z, but the scan faces -X with its ears split along Z.
// Place joints in the scan's bind space before applying any world transforms.
function fitRig(model) {
  let mesh;
  model.traverse(node => { if (node.isSkinnedMesh) mesh = node; });
  const bones = mesh.skeleton.bones;
  const joint = Object.fromEntries(bones.map((bone, i) => [bone.name, i]));
  const pivots = {
    Root: [0, -0.9, 0], Spine: [0.23, -0.15, 0], Chest: [-0.23, -0.1, 0],
    Head: [-0.42, 0.08, 0], Tail: [0.58, -0.12, 0]
  };
  for (const [s, sign] of [['L', 1], ['R', -1]]) {
    pivots['Ear_' + s] = [-0.46, 0.34, sign * 0.09];
    pivots['FrontLeg_' + s] = [-0.25, -0.18, sign * 0.12];
    pivots['FrontFoot_' + s] = [-0.28, -0.73, sign * 0.13];
    pivots['BackLeg_' + s] = [0.39, -0.16, sign * 0.16];
    pivots['BackFoot_' + s] = [0.64, -0.62, sign * 0.19];
  }
  for (const bone of bones) {
    bone.position.fromArray(pivots[bone.name]);
    if (bone.parent.isBone) bone.position.sub(new T.Vector3(...pivots[bone.parent.name]));
  }
  model.updateMatrixWorld(true);
  mesh.skeleton.calculateInverses();
  mesh.bind(mesh.skeleton, mesh.matrixWorld);
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const blend = T.MathUtils.smoothstep;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const side = z > 0 ? 'L' : 'R';
    const front = x < 0.1;
    let a, b, weight, distal;
    if (x < 0 && y > -0.19) {
      a = joint.Head; b = joint['Ear_' + side];
      weight = blend(y, -0.19, -0.06) * blend(y - (x + 0.43) * 0.45, -0.11, 0.13);
      distal = blend(y, 0.32, 0.48);
    } else if (x > 0.51 && y > -0.2) {
      a = b = joint.Tail;
      weight = blend(x + 0.35 * y, 0.51, 0.68);
      distal = 0;
    } else {
      const pair = front ? 'Front' : 'Back';
      a = joint[pair + 'Leg_' + side]; b = joint[pair + 'Foot_' + side];
      weight = blend(-y, 0.2, 0.49) * blend(Math.abs(x - 0.1), 0.06, 0.22);
      distal = blend(-y, front ? 0.65 : 0.54, front ? 0.8 : 0.7);
    }
    const chest = blend(-x, -0.15, 0.25);
    skinIndex.setXYZW(i, joint.Spine, joint.Chest, a, b);
    skinWeight.setXYZW(i, (1 - weight) * (1 - chest), (1 - weight) * chest, weight * (1 - distal), weight * distal);
  }
  skinIndex.needsUpdate = skinWeight.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  mesh.frustumCulled = false;
  mesh.material = crystal();
  return { bones: Object.fromEntries(bones.map(b => [b.name, b])), uniforms: mesh.material.uniforms };
}

function pose(b, m, phase, lift, run, squash) {
  const stretch = Math.cos(phase - 2.35) * run;
  const breath = Math.sin(m.time * 2.35) * (1 - 0.8 * run);
  const crouch = m.charge + squash;
  b.Spine.rotation.z = 0.09 * run - 0.08 * stretch + 0.12 * crouch - 0.24 * m.rest;
  b.Chest.rotation.z = 0.1 * stretch + 0.025 * breath - 0.12 * lift;
  const gaze = (1 - m.rest) * (m.reduced ? 0.5 : 1);
  b.Head.rotation.y = -0.32 * m.steer + m.rest * (1.1 + 0.25 * Math.sin(m.time)) - 0.85 * m.gazeX * gaze;
  b.Head.rotation.z = 0.08 * run - 0.02 * stretch - 0.24 * crouch + 0.04 * breath + 0.24 * m.gazeY * gaze;
  b.Tail.rotation.z = -0.27 * run + 0.08 * stretch - 0.4 * lift + 0.12 * breath;
  for (const [side, sign] of [['L', 1], ['R', -1]]) {
    // Hind paws plant at the stride boundary. Forepaws reach later, then
    // fold under the chest as the haunches gather for the next push.
    const p = phase + 0.14 * sign;
    const drive = Math.cos(p - 2.05);
    const reach = Math.cos(p - 2.75);
    b['BackLeg_' + side].rotation.z = run * (0.71 * drive - 0.17) + 0.47 * lift - 0.4 * crouch;
    b['BackFoot_' + side].rotation.z = run * (0.42 + 0.44 * Math.cos(p - 2.62)) + 0.5 * lift;
    b['FrontLeg_' + side].rotation.z = -run * (0.64 * reach + 0.23) - 0.74 * lift + 0.22 * crouch;
    b['FrontFoot_' + side].rotation.z = run * (0.28 + 0.55 * Math.cos(p - 0.72)) - 0.26 * lift;
    const flick = Math.pow(Math.max(0, Math.sin(2.1 * m.time + sign * 1.7)), 22);
    const ear = b['Ear_' + side];
    ear.rotation.z = 0.16 - run * (0.86 + 0.07 * Math.min(2, m.pace) + 0.06 * Math.cos(p - 3)) - 0.39 * crouch - 0.54 * lift;
    ear.rotation.x = sign * (0.045 * breath + 0.14 * flick * (1 - run) - 0.22 * crouch - 0.12 * run) - 0.17 * m.steer;
  }
}

export async function createView() {
  const { scene: rabbit } = await new GLTFLoader().loadAsync(new URL('./rabbit.glb', import.meta.url).href);
  const { bones, uniforms } = fitRig(rabbit);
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
  let run = 0;
  return (m, dt, sample) => {
    const amount = m.reduced ? 0.24 : 1;
    const lift = Math.sin(m.flight * Math.PI);
    const squash = 0.7 * Math.sin(m.impact * Math.PI);
    const desired = Math.min(1, Math.abs(m.distance) / Math.max(0.001, dt) * 4);
    run += (desired * (1 - m.charge) * (1 - m.rest) * (1 - lift) * amount - run) * (1 - Math.exp(-dt * 12));
    const phase = 2 * Math.PI * m.stride;
    pose(bones, m, phase, lift, run, squash);
    const lateral = Math.min(2.3, camera.aspect * 1.45);
    const x = lateral * m.steer;
    const extension = 0.5 + 0.5 * Math.cos(phase - 2.35);
    const height = run * 0.065 * extension + amount * (0.67 * lift + 0.57 * m.warp);
    const scaleY = 1 - 0.1 * run - 0.18 * (m.charge + squash) - 0.14 * m.rest;
    rabbit.position.set(x, height + 0.9 * scaleY, -amount * (0.3 * lift + 2.3 * m.warp));
    rabbit.scale.set(1 + run * (0.06 + 0.08 * extension) + 0.14 * lift, scaleY, 1.06);
    const profile = 0.32 * amount * (1 - m.rest) * (1 - Math.abs(m.steer));
    const yaw = 0.25 + profile + 0.64 * m.rest - 0.48 * m.steer;
    rabbit.rotation.set(-0.18 * m.steer, -Math.PI / 2 + yaw, 0, 'YXZ');
    const followX = lateral * 0.44 * m.follow;
    camera.fov = 40 + amount * (6 * m.warp - 3 * m.charge + 2 * (m.pace - 1));
    camera.position.set(followX, 2.5, 7.8 + amount * (0.6 * m.warp - 0.58 * m.charge));
    camera.lookAt(followX, 1.83 + height * 0.15, 0);
    camera.updateProjectionMatrix();
    uniforms.time.value = m.time * (m.reduced ? 0.25 : 1);
    uniforms.charge.value = m.charge;
    uniforms.warp.value = m.warp;
    uniforms.rest.value = m.rest;
    if (sample) {
      environment.setRGB(sample.r / 255, sample.g / 255, sample.b / 255, T.SRGBColorSpace);
      uniforms.env.value.lerp(environment, 1 - Math.exp(-dt * 2.2));
    }
    effects(m, dt, rabbit, height, run);
    canvas.style.opacity = Math.min(1, m.time * 1.6);
    renderer.render(scene, camera);
  };
}
