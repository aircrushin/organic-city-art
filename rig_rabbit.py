#!/usr/bin/env python3
"""Inject skeleton + 3 animations into rabbit.glb (vectorized, fast)."""
import struct, json, math
import numpy as np
from pygltflib import (GLTF2, BufferView, Accessor, Node, Skin,
                       Animation, AnimationChannel, AnimationChannelTarget,
                       AnimationSampler)

GLB_IN  = "assets/rabbit.glb"
GLB_OUT = "assets/rabbit.glb"

BONES = [
    ("Root",       -1, [ 0.00,-0.90, 0.00], [ 0.00,-0.60, 0.00]),
    ("Spine",       0, [ 0.00,-0.60, 0.00], [ 0.00, 0.10, 0.00]),
    ("Chest",       1, [ 0.00, 0.10, 0.00], [ 0.00, 0.50, 0.00]),
    ("Head",        2, [ 0.00, 0.50, 0.00], [ 0.00, 0.90, 0.00]),
    ("Ear_L",       3, [ 0.12, 0.80, 0.00], [ 0.18, 0.90, 0.00]),
    ("Ear_R",       3, [-0.12, 0.80, 0.00], [-0.18, 0.90, 0.00]),
    ("FrontLeg_L",  2, [ 0.28, 0.05, 0.15], [ 0.32,-0.35, 0.18]),
    ("FrontFoot_L", 6, [ 0.32,-0.35, 0.18], [ 0.34,-0.55, 0.20]),
    ("FrontLeg_R",  2, [-0.28, 0.05, 0.15], [-0.32,-0.35, 0.18]),
    ("FrontFoot_R", 8, [-0.32,-0.35, 0.18], [-0.34,-0.55, 0.20]),
    ("BackLeg_L",   1, [ 0.32,-0.20,-0.20], [ 0.38,-0.65,-0.10]),
    ("BackFoot_L", 10, [ 0.38,-0.65,-0.10], [ 0.42,-0.88, 0.05]),
    ("BackLeg_R",   1, [-0.32,-0.20,-0.20], [-0.38,-0.65,-0.10]),
    ("BackFoot_R", 12, [-0.38,-0.65,-0.10], [-0.42,-0.88, 0.05]),
    ("Tail",        1, [ 0.00,-0.30,-0.38], [ 0.00,-0.20,-0.42]),
]
N = len(BONES)

# ── Load GLB ──────────────────────────────────────────────────────────────
gltf = GLTF2().load(GLB_IN)
blob = bytearray(gltf.binary_blob())

# ── Read vertex positions (vectorized) ────────────────────────────────────
prim      = gltf.meshes[0].primitives[0]
pos_acc   = gltf.accessors[prim.attributes.POSITION]
bv        = gltf.bufferViews[pos_acc.bufferView]
n_verts   = pos_acc.count
off       = (bv.byteOffset or 0) + (pos_acc.byteOffset or 0)
stride    = bv.byteStride or 12

if stride == 12:
    verts = np.frombuffer(blob, dtype=np.float32, count=n_verts*3, offset=off).reshape(n_verts, 3).copy()
else:
    # Non-packed: read with stride
    verts = np.zeros((n_verts, 3), dtype=np.float32)
    for i in range(n_verts):
        verts[i] = struct.unpack_from('<fff', blob, off + i * stride)

print(f"Vertices read: {n_verts}")

# ── Skin weights (fully vectorized) ───────────────────────────────────────
centers = np.array([[(b[2][i]+b[3][i])*0.5 for i in range(3)] for b in BONES], dtype=np.float32)
dists   = np.linalg.norm(verts[:,None,:] - centers[None,:,:], axis=2)   # (V, N)
print("Distances computed.")

inv_w   = 1.0 / (dists**2 + 1e-6)
top4    = np.argpartition(dists, 4, axis=1)[:, :4]                       # (V, 4)
mask    = np.zeros_like(inv_w)
rows    = np.arange(n_verts)[:,None]
mask[rows, top4] = inv_w[rows, top4]
mask   /= (mask.sum(axis=1, keepdims=True) + 1e-9)

j_arr   = top4.astype(np.uint8)                                           # (V, 4)
w_arr   = mask[rows, top4].astype(np.float32)
w_arr  /= (w_arr.sum(axis=1, keepdims=True) + 1e-9)
print("Weights computed.")

# ── Inverse bind matrices ─────────────────────────────────────────────────
ibm = np.zeros((N, 16), dtype=np.float32)
for i, b in enumerate(BONES):
    hx, hy, hz = b[2]
    m = np.eye(4, dtype=np.float32)
    m[0,3], m[1,3], m[2,3] = -hx, -hy, -hz
    ibm[i] = m.T.flatten()   # column-major for glTF

# ── Append to binary blob ─────────────────────────────────────────────────
def pad4(ba):
    while len(ba) % 4: ba.append(0)

pad4(blob)
j_off = len(blob);  blob += bytearray(j_arr.tobytes());  pad4(blob)
w_off = len(blob);  blob += bytearray(w_arr.tobytes());  pad4(blob)
ibm_off= len(blob); blob += bytearray(ibm.tobytes());    pad4(blob)

# ── BufferViews ───────────────────────────────────────────────────────────
bv_j = len(gltf.bufferViews)
gltf.bufferViews.append(BufferView(buffer=0, byteOffset=j_off,   byteLength=j_arr.nbytes,  byteStride=4))
bv_w = len(gltf.bufferViews)
gltf.bufferViews.append(BufferView(buffer=0, byteOffset=w_off,   byteLength=w_arr.nbytes,  byteStride=16))
bv_ibm = len(gltf.bufferViews)
gltf.bufferViews.append(BufferView(buffer=0, byteOffset=ibm_off, byteLength=ibm.nbytes))

# ── Accessors ─────────────────────────────────────────────────────────────
ac_j = len(gltf.accessors)
gltf.accessors.append(Accessor(bufferView=bv_j,   componentType=5121, count=n_verts, type="VEC4"))
ac_w = len(gltf.accessors)
gltf.accessors.append(Accessor(bufferView=bv_w,   componentType=5126, count=n_verts, type="VEC4"))
ac_ibm = len(gltf.accessors)
gltf.accessors.append(Accessor(bufferView=bv_ibm, componentType=5126, count=N,       type="MAT4"))

prim.attributes.JOINTS_0  = ac_j
prim.attributes.WEIGHTS_0 = ac_w

# ── Skeleton nodes ────────────────────────────────────────────────────────
first_bone = len(gltf.nodes)
bone_nodes = []
for bi, b in enumerate(BONES):
    hx,hy,hz = b[2]
    ph = BONES[b[1]][2] if b[1] >= 0 else [0,0,0]
    n = Node(name=b[0], translation=[hx-ph[0], hy-ph[1], hz-ph[2]])
    bone_nodes.append(len(gltf.nodes))
    gltf.nodes.append(n)

for bi, b in enumerate(BONES):
    if b[1] >= 0:
        pn = gltf.nodes[bone_nodes[b[1]]]
        if pn.children is None: pn.children = []
        pn.children.append(bone_nodes[bi])

skin = Skin(name="RabbitSkin", joints=bone_nodes,
            skeleton=bone_nodes[0], inverseBindMatrices=ac_ibm)
skin_idx = len(gltf.skins)
gltf.skins.append(skin)
gltf.nodes[0].skin = skin_idx
sc = gltf.scenes[gltf.scene or 0]
if sc.nodes is None: sc.nodes = []
sc.nodes.append(bone_nodes[0])
print("Skeleton attached.")

# ── Animation helpers ─────────────────────────────────────────────────────
anim_buf = bytearray()

def add_acc(vals_flat, type_str):
    global anim_buf, blob
    while (len(blob) + len(anim_buf)) % 4: anim_buf.append(0)
    off2 = len(blob) + len(anim_buf)
    data = np.array(vals_flat, dtype=np.float32).tobytes()
    anim_buf += bytearray(data)
    n_elems = len(data) // 4
    n_items = n_elems if type_str == "SCALAR" else n_elems // {"VEC3":3,"VEC4":4,"MAT4":16}[type_str]
    bvi = len(gltf.bufferViews)
    gltf.bufferViews.append(BufferView(buffer=0, byteOffset=off2, byteLength=len(data)))
    aci = len(gltf.accessors)
    gltf.accessors.append(Accessor(bufferView=bvi, componentType=5126,
                                   count=n_items, type=type_str))
    return aci

def q(rx=0, ry=0, rz=0):
    rx,ry,rz = math.radians(rx),math.radians(ry),math.radians(rz)
    cx,sx = math.cos(rx/2),math.sin(rx/2)
    cy,sy = math.cos(ry/2),math.sin(ry/2)
    cz,sz = math.cos(rz/2),math.sin(rz/2)
    return [sx*cy*cz-cx*sy*sz, cx*sy*cz+sx*cy*sz, cx*cy*sz-sx*sy*cz, cx*cy*cz+sx*sy*sz]

def bn(name):
    for i,b in enumerate(BONES):
        if b[0]==name: return bone_nodes[i]
    raise KeyError(name)

fps = 24.0
def ft(f): return f/fps

def make_anim(name, tracks):
    anim = Animation(name=name, channels=[], samplers=[])
    path_type = {"translation":"VEC3","rotation":"VEC4","scale":"VEC3"}
    for bone, path, times, vals in tracks:
        ti = add_acc(times, "SCALAR")
        vi = add_acc(vals, path_type[path])
        si = len(anim.samplers)
        anim.samplers.append(AnimationSampler(input=ti, output=vi, interpolation="LINEAR"))
        anim.channels.append(AnimationChannel(
            sampler=si,
            target=AnimationChannelTarget(node=bn(bone), path=path)))
    gltf.animations.append(anim)

# ── Idle (loop 24f) ───────────────────────────────────────────────────────
make_anim("Idle", [
    ("Root",  "translation", [ft(0),ft(12),ft(24)], [0,0,0, 0,0.015,0, 0,0,0]),
    ("Spine", "rotation",    [ft(0),ft(12),ft(24)], q()+q(1.5)+q()),
    ("Head",  "rotation",    [ft(0),ft(8),ft(16),ft(24)], q()+q(-3)+q(1)+q()),
    ("Ear_L", "rotation",    [ft(0),ft(6),ft(12),ft(24)], q()+q(0,0,4)+q(0,0,-2)+q()),
    ("Ear_R", "rotation",    [ft(0),ft(6),ft(12),ft(24)], q()+q(0,0,-4)+q(0,0,2)+q()),
    ("Tail",  "rotation",    [ft(0),ft(12),ft(24)], q()+q(0,0,8)+q()),
])

# ── Jump (18f) ────────────────────────────────────────────────────────────
make_anim("Jump", [
    ("Root",       "translation", [ft(0),ft(4),ft(10),ft(18)], [0,0,0, 0,0.22,0, 0,0.18,0, 0,0,0]),
    ("Spine",      "rotation",    [ft(0),ft(4),ft(12),ft(18)], q()+q(-18)+q(12)+q()),
    ("BackLeg_L",  "rotation",    [ft(0),ft(3),ft(10),ft(18)], q()+q(45)+q(-20)+q()),
    ("BackLeg_R",  "rotation",    [ft(0),ft(3),ft(10),ft(18)], q()+q(45)+q(-20)+q()),
    ("FrontLeg_L", "rotation",    [ft(0),ft(3),ft(10),ft(18)], q()+q(-30)+q(25)+q()),
    ("FrontLeg_R", "rotation",    [ft(0),ft(3),ft(10),ft(18)], q()+q(-30)+q(25)+q()),
    ("Ear_L",      "rotation",    [ft(0),ft(8),ft(18)],        q()+q(30)+q()),
    ("Ear_R",      "rotation",    [ft(0),ft(8),ft(18)],        q()+q(30)+q()),
    ("Chest",      "scale",       [ft(0),ft(4),ft(18)],        [1,1,1, 0.88,1.18,1, 1,1,1]),
])

# ── Land (12f) ────────────────────────────────────────────────────────────
make_anim("Land", [
    ("Root",  "translation", [ft(0),ft(3),ft(12)], [0,0.08,0, 0,-0.02,0, 0,0,0]),
    ("Spine", "scale",       [ft(0),ft(3),ft(12)], [1,1,1, 1.2,0.82,1.2, 1,1,1]),
    ("Ear_L", "rotation",    [ft(0),ft(4),ft(12)], q(20)+q(-8)+q()),
    ("Ear_R", "rotation",    [ft(0),ft(4),ft(12)], q(20)+q(-8)+q()),
    ("Tail",  "rotation",    [ft(0),ft(6),ft(12)], q(-15)+q(10)+q()),
])

# ── Merge and save ────────────────────────────────────────────────────────
blob += anim_buf
while len(blob) % 4: blob.append(0)
gltf.buffers[0].byteLength = len(blob)
gltf.set_binary_blob(bytes(blob))
gltf.save(GLB_OUT)
print(f"Saved {GLB_OUT}  ({len(blob)//1024} KB)  bones={N}  anims=3")
