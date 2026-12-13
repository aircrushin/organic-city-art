// Offline only: @gltf-transform/core and /functions 4.2.1, meshoptimizer 0.25.0.
// Run from the project root after re-exporting the high resolution rig.
const { NodeIO } = require('@gltf-transform/core');
const { prune, weld, simplify } = require('@gltf-transform/functions');
const { MeshoptSimplifier } = require('meshoptimizer');

async function build() {
  await MeshoptSimplifier.ready;
  const io = new NodeIO();
  const doc = await io.read('assets/rabbit.glb');
  const root = doc.getRoot();
  const mesh = root.listMeshes()[0].listPrimitives()[0];
  // rabbit-view replaces the material and animates the bones procedurally.
  for (const clip of root.listAnimations()) clip.dispose();
  mesh.setMaterial(null).setAttribute('TEXCOORD_0', null);
  await doc.transform(prune(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.08, error: 0.0015 }));
  const triangles = mesh.getIndices().getCount() / 3;
  const joints = root.listSkins()[0].listJoints().length;
  console.log({ triangles, joints, vertices: mesh.getAttribute('POSITION').getCount() });
  if (!triangles || joints !== 15 || !mesh.getAttribute('WEIGHTS_0') || !mesh.getAttribute('JOINTS_0')) {
    throw new Error('Unexpected rabbit rig');
  }
  await io.write('assets/rabbit-web.glb', doc);
}
build().catch(error => { console.error(error); process.exitCode = 1; });
