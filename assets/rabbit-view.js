import * as T from './three.module.js';
import { GLTFLoader } from './GLTFLoader.js';
import { crystal, cutCrystal, makeEffects } from './rabbit-light.js';
import { makeGait } from './rabbit-gait.js';

// The painting and the hare have separate WebGL contexts. Sample only the
// neighbourhood of the hare, after the painting pass and before presentation.
function makeGlassCapture(source, uniforms) {
  if (!source || location.protocol === 'file:') return null;
  const crop = document.createElement('canvas');
  crop.width = crop.height = 320;
  const ctx = crop.getContext('2d', { alpha: false });
  if (!ctx) return null;
  const texture = new T.CanvasTexture(crop);
  texture.colorSpace = T.SRGBColorSpace;
  uniforms.painting.value = texture;
  const center = new T.Vector3();

  return (camera, position, viewport) => {
    const { width, height } = source;
    if (!width || !height) return;
    camera.updateMatrixWorld();
    center.copy(position);
    center.y += .95;
    center.project(camera);
    const side = Math.min(width, Math.round(height * .7));
    const left = T.MathUtils.clamp(Math.round((width * (1 + center.x) - side) / 2), 0, width - side);
    const bottom = T.MathUtils.clamp(Math.round((height * (1 + center.y) - side) / 2), 0, height - side);
    ctx.drawImage(source, left, height - bottom - side, side, side, 0, 0, crop.width, crop.height);
    texture.needsUpdate = true;
    // CanvasTexture flips Y on upload. Map fragment pixels back into that crop,
    // accounting for the two layers' independent drawing-buffer resolutions.
    uniforms.cropUV.value.set(width / viewport.width, height / viewport.height, -left, -bottom).divideScalar(side);
    uniforms.focalLength.value = .5 * camera.projectionMatrix.elements[5] * height / side;
  };
}

export async function createView() {
  const { scene: rabbit } = await new GLTFLoader().loadAsync(new URL('./moon-hare.glb', import.meta.url).href);
  const mesh = rabbit.getObjectByName('MoonHare');
  const bones = Object.fromEntries(mesh.skeleton.bones.map(b => [b.name, b]));
  mesh.material = crystal();
  mesh.frustumCulled = false;
  const { uniforms } = mesh.material;
  const stones = rabbit.getObjectByName('FaceCrystals');
  if (stones) stones.material = cutCrystal(uniforms);
  const pose = makeGait(bones);
  const renderer = new T.WebGLRenderer({ alpha: true, antialias: true });
  const canvas = renderer.domElement;
  canvas.id = 'rabbit-view';
  canvas.setAttribute('aria-hidden', 'true');
  canvas.style.cssText = 'position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:7';
  document.body.append(canvas);
  const scene = new T.Scene();
  const camera = new T.PerspectiveCamera(42, 1, 0.1, 50);
  const environment = new T.Color();
  const capture = makeGlassCapture(document.getElementById('zc'), uniforms);
  scene.add(rabbit);
  const effects = makeEffects(scene, bones);
  function resize() {
    const w = Math.max(1, canvas.clientWidth), h = Math.max(1, canvas.clientHeight);
    // The transparent layer has MSAA, including the empty space around the rabbit.
    const ratio = Math.min(devicePixelRatio, 1.65, Math.sqrt(2400000 / (w * h)));
    renderer.setDrawingBufferSize(w, h, ratio);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  }
  resize();
  window.addEventListener('resize', resize);
  return (m, dt, sample) => {
    const amount = m.reduced ? 0.24 : 1;
    const { height, lift, clearance, run } = pose(m, dt);
    const lateral = Math.min(2.3, camera.aspect * 1.35);
    const x = lateral * m.steer;
    rabbit.position.set(x, height, -amount * (0.3 * lift + 2.3 * m.warp));
    // A rear three-quarter view keeps both the eye and the push-off readable.
    const yaw = .86 + .28*m.rest - .57*m.steer;
    rabbit.rotation.y = -Math.PI / 2 + yaw;
    const followX = lateral * 0.44 * m.follow;
    camera.fov = 40 + amount * (6 * m.warp - 3 * m.charge + 2 * (m.pace - 1));
    // Leave room for a fully extended back leg on narrow portrait screens.
    const portrait = Math.max(0, .59 / camera.aspect - 1);
    camera.position.set(followX, 2.5, 7.8 + 6 * portrait + amount * (0.6 * m.warp - 0.58 * m.charge));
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
    capture?.(camera, rabbit.position, canvas);
    effects(m, dt, rabbit, clearance, run);
    canvas.style.opacity = Math.min(1, m.time * 1.6);
    renderer.render(scene, camera);
  };
}
