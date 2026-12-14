import * as T from './three.module.js';

// The scan faces -X. All coordinates here are in its original bind space.
// Rebuild the runtime skeleton only; keep the GLB and its silhouette intact.
export function fitRig(model) {
  let mesh;
  model.traverse(node => { if (node.isSkinnedMesh) mesh = node; });
  const bones = [...mesh.skeleton.bones];
  const byName = Object.fromEntries(bones.map(bone => [bone.name, bone]));
  const pivots = {
    Root: [0, -0.9, 0], Spine: [0.23, -0.15, 0], Chest: [-0.23, -0.1, 0],
    Head: [-0.42, 0.08, 0], Tail: [0.58, -0.12, 0]
  };
  function insert(name, parent, child) {
    const bone = new T.Bone();
    bone.name = name;
    bones.push(bone);
    byName[name] = bone;
    byName[parent].add(bone);
    if (child) bone.add(byName[child]);
  }
  for (const [s, sign] of [['L', 1], ['R', -1]]) {
    insert('Elbow_' + s, 'FrontLeg_' + s, 'FrontFoot_' + s);
    insert('Knee_' + s, 'BackLeg_' + s, 'BackFoot_' + s);
    insert('EarTip_' + s, 'Ear_' + s);
    pivots['Ear_' + s] = [-0.46, 0.34, sign * 0.09];
    pivots['EarTip_' + s] = [-0.335, 0.62, sign * 0.245];
    pivots['FrontLeg_' + s] = [-0.278, -0.20, sign * 0.12];
    pivots['Elbow_' + s] = [-0.17, -0.435, sign * 0.14];
    pivots['FrontFoot_' + s] = [-0.282, -0.733, sign * 0.14];
    pivots['BackLeg_' + s] = [0.422, -0.145, sign * 0.16];
    pivots['Knee_' + s] = [0.32, -0.362, sign * 0.19];
    pivots['BackFoot_' + s] = [0.65, -0.565, sign * 0.21];
  }
  for (const bone of bones) {
    bone.position.fromArray(pivots[bone.name]);
    if (bone.parent.isBone) bone.position.sub(new T.Vector3(...pivots[bone.parent.name]));
  }
  model.updateMatrixWorld(true);
  mesh.bind(new T.Skeleton(bones), mesh.matrixWorld);

  // Crossfade each hinge over a band of skin. Only the two neighbouring
  // segments need weights, leaving the other two channels for the torso.
  const joint = Object.fromEntries(bones.map((bone, i) => [bone.name, i]));
  const { position, skinIndex, skinWeight } = mesh.geometry.attributes;
  const blend = T.MathUtils.smoothstep;
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i);
    const side = z > 0 ? 'L' : 'R';
    let a, b, weight, distal;
    if (x < 0 && y > -0.19) {
      weight = blend(y, -0.19, -0.06) * blend(y - (x + 0.43) * 0.45, -0.11, 0.13);
      if (y < 0.5) {
        a = joint.Head; b = joint['Ear_' + side];
        distal = blend(y, 0.32, 0.47);
      } else {
        a = joint['Ear_' + side]; b = joint['EarTip_' + side];
        distal = blend(y, 0.51, 0.74);
      }
    } else if (x > 0.51 && y > -0.2) {
      a = b = joint.Tail;
      weight = blend(x + 0.35 * y, 0.51, 0.68);
      distal = 0;
    } else if (x < 0.1) {
      weight = blend(-y, 0.19, 0.42) * blend(-x, 0.03, 0.13) * blend(Math.abs(z), 0.02, 0.09);
      if (y > -0.59) {
        a = joint['FrontLeg_' + side]; b = joint['Elbow_' + side];
        distal = blend(-y, 0.36, 0.515);
      } else {
        a = joint['Elbow_' + side]; b = joint['FrontFoot_' + side];
        distal = blend(-y, 0.66, 0.79);
      }
    } else {
      weight = blend(-y, 0.2, 0.375) * blend(x, 0.16, 0.28) * blend(Math.abs(z), 0.03, 0.11);
      if (y > -0.48) {
        a = joint['BackLeg_' + side]; b = joint['Knee_' + side];
        distal = blend(-y, 0.29, 0.455);
      } else {
        a = joint['Knee_' + side]; b = joint['BackFoot_' + side];
        distal = blend(-y, 0.495, 0.645);
      }
    }
    const chest = blend(-x, -0.15, 0.25);
    skinIndex.setXYZW(i, joint.Spine, joint.Chest, a, b);
    skinWeight.setXYZW(i, (1 - weight) * (1 - chest), (1 - weight) * chest, weight * (1 - distal), weight * distal);
  }
  skinIndex.needsUpdate = skinWeight.needsUpdate = true;
  mesh.geometry.computeVertexNormals();
  mesh.frustumCulled = false;
  return { bones: byName, mesh };
}

// Two-link IK in the sagittal plane. Subtract the rotated paw first so the
// toes stay on the floor while the heel peels up. Elbows and knees fold in
// opposite directions. Use the scan's own link lengths and rest angles.
export function makeLeg(bones, side, front) {
  const leg = bones[(front ? 'FrontLeg_' : 'BackLeg_') + side];
  const hinge = bones[(front ? 'Elbow_' : 'Knee_') + side];
  const foot = bones[(front ? 'FrontFoot_' : 'BackFoot_') + side];
  const a = hinge.position, b = foot.position;
  const upper = Math.hypot(a.x, a.y), lower = Math.hypot(b.x, b.y);
  const upperRest = Math.atan2(a.y, a.x), lowerRest = Math.atan2(b.y, b.x);
  const toeX = front ? -0.104 : -0.095, toeY = front ? -0.163 : -0.335;
  const toeZ = (front ? 0.146 : 0.231) * (side === 'L' ? 1 : -1);
  const mount = new T.Vector3();
  return (x, clearance, pitch, ground, roll) => {
    // Work in bind space, independent of last frame's camera and world pose.
    mount.copy(leg.position);
    if (front) mount.applyMatrix4(bones.Chest.matrix);
    mount.applyMatrix4(bones.Spine.matrix).add(bones.Root.position);
    const parentAngle = bones.Spine.rotation.z + (front ? bones.Chest.rotation.z : 0);
    const pad = 0.066 * Math.abs(Math.sin(pitch));
    const y = (clearance + pad - ground + Math.sin(roll) * toeZ * 1.06) / Math.cos(roll);
    const dx = x - mount.x - toeX * Math.cos(pitch) + toeY * Math.sin(pitch);
    const dy = y - mount.y - toeY * Math.cos(pitch) - toeX * Math.sin(pitch);
    const cosine = (dx * dx + dy * dy - upper * upper - lower * lower) / (2 * upper * lower);
    // Soften the last few degrees of extension. A hard acos clamp makes
    // the joint snap straight for one frame on the outside of a turn.
    const reach = cosine > 0.80 ? 0.80 + 0.19 * Math.tanh((cosine - 0.80) / 0.19) : cosine;
    const bend = (front ? -1 : 1) * Math.acos(Math.max(-0.96, reach));
    const swing = Math.atan2(dy, dx) - Math.atan2(lower * Math.sin(bend), upper + lower * Math.cos(bend));
    leg.rotation.z = swing - upperRest - parentAngle;
    hinge.rotation.z = bend - (lowerRest - upperRest);
    foot.rotation.z = pitch - (swing + bend - lowerRest);
  };
}
