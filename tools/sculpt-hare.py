"""Sculpt and bind the moon hare, facing -X with Y up. No source mesh required.

Offline: python3 -m pip install numpy scipy pygltflib
         python3 tools/sculpt-hare.py
"""
from pathlib import Path

import numpy as np
from scipy.interpolate import CubicSpline, LinearNDInterpolator
import pygltflib as gl


def smooth(lo, hi, v):
    t = np.clip((v - lo) / (hi - lo), 0, 1)
    return t * t * (3 - 2 * t)


def mix(a, b, t):
    return a + (b - a) * np.asarray(t)[..., None]


def pigment(l, c, h):
    """OKLCH to the linear sRGB expected by glTF vertex colours."""
    a, b = c * np.cos(np.radians(h)), c * np.sin(np.radians(h))
    lms = np.array([l + .396338*a + .215804*b, l - .105561*a - .063854*b,
                    l - .089484*a - 1.291486*b]) ** 3
    return np.clip(np.array([[4.076742, -3.307712, .230970], [-1.268438, 2.609757, -.341319],
                             [-.004196, -.703419, 1.707615]]) @ lms, 0, 1)


night = pigment(.29, .13, 273)
indigo = pigment(.42, .21, 267)
blue = pigment(.59, .21, 256)
azure = pigment(.73, .16, 233)
frost = pigment(.91, .07, 207)
lilac = pigment(.67, .17, 292)
ink = pigment(.135, .038, 272)

# All pivots are authored in model space. Joint-local offsets and inverse bind
# matrices come from the same landmarks, including the pads used for foot IK.
joints = {}
parents = {}
parts = []


def joint(name, parent, x, y, z=0):
    joints[name] = np.array([x, y, z], float)
    parents[name] = parent


joint('Root', None, 0, 0)
joint('Pelvis', 'Root', .345, .675)
joint('Chest', 'Pelvis', -.055, .684)
joint('Neck', 'Chest', -.348, .798)
joint('Head', 'Neck', -.512, .998)
joint('Tail', 'Pelvis', .585, .676)
for side, s in (('_L', 1), ('_R', -1)):
    joint('Ear' + side, 'Head', -.553, 1.207, s*.088)
    joint('Tip' + side, 'Ear' + side, -.472, 1.587, s*.148)
    joint('Hip' + side, 'Pelvis', .345, .675, s*.189)
    joint('Knee' + side, 'Hip' + side, .035, .383, s*.189)
    joint('Hock' + side, 'Knee' + side, .49, .118, s*.189)
    joint('HindPad' + side, 'Hock' + side, .177, .061, s*.189)
    joint('Shoulder' + side, 'Chest', -.368, .71, s*.132)
    joint('Elbow' + side, 'Shoulder' + side, -.191, .413, s*.132)
    joint('Wrist' + side, 'Elbow' + side, -.439, .103, s*.132)
    joint('ForePad' + side, 'Wrist' + side, -.55, .055, s*.132)


def loft(rows, paint, skin, sides=20, steps=3, shape=None):
    """Sweep sections (centre xyz, in-plane radius xy, half width) between poles.
    The artist controls the two silhouettes independently, not a stack of spheres.
    """
    count = (len(rows)-1)*steps
    u = np.arange(count+1) / count
    profile = CubicSpline(np.linspace(0, 1, len(rows)), rows)(u)
    rings = np.repeat(np.arange(1, count), sides)
    index = np.r_[0, rings, count]
    t = u[index]
    phase = np.r_[0, np.tile(np.arange(sides) * (2*np.pi/sides), count-1), 0]
    c, s = np.cos(phase), np.sin(phase)
    x, y, z, dx, dy, w = profile[index].T
    p = np.column_stack((x+c*dx, y+c*dy, z+s*w))
    if shape:
        shape(p, t, c, s)
    colour = paint(*p.T, t, c, s) if callable(paint) else paint
    colours = np.broadcast_to(colour, p.shape)
    weights = skin(*p.T, t, c, s) if callable(skin) else {skin: 1.}
    assert len(weights) <= 4
    ids = np.zeros((len(p), 4), np.uint8)
    amounts = np.zeros((len(p), 4))
    for i, (name, amount) in enumerate(weights.items()):
        ids[:, i] = list(joints).index(name)
        amounts[:, i] = amount
    assert np.allclose(amounts.sum(axis=1), 1) and amounts.min() >= -1e-8

    # Single poles and a shared seam keep normals continuous under rim lighting.
    a = np.arange(1, len(p)-1).reshape(-1, sides)
    b = np.roll(a, -1, axis=1)
    faces = np.vstack((np.stack((a[:-1], b[:-1], a[1:]), -1).reshape(-1, 3),
                       np.stack((a[1:], b[:-1], b[1:]), -1).reshape(-1, 3),
                       np.column_stack((np.zeros(sides, int), b[0], a[0])),
                       np.column_stack((np.full(sides, len(p)-1), a[-1], b[-1]))))
    v0, v1, v2 = p[faces].transpose(1, 0, 2)
    normals = np.cross(v1-v0, v2-v0)
    if (normals * (v0-p.mean(axis=0))).sum() < 0:
        faces = faces[:, ::-1]
        normals *= -1
    n = np.zeros_like(p)
    for column in faces.T:
        np.add.at(n, column, normals)
    n /= np.linalg.norm(n, axis=1, keepdims=True)
    parts.append((p, n, colours, ids, amounts, faces))
    return p


def body_shape(p, t, c, s):
    x, y, z = p.T
    # Cheek pads taper into the nose. Recess the sockets and raise the brow.
    z *= 1 + .105*np.exp(-((x+.852)/.124)**2 - ((y-.977)/.067)**2)
    socket = ((x+.792)/.078)**2 + ((y-1.12)/.062)**2
    z *= 1 - .092*np.exp(-socket) + .027*np.exp(-((socket-1.5)/.8)**2)
    y += .016 * np.exp(-((x+.973)/.071)**2) * np.maximum(0, -c)**10


def coat(x, y, z, t, c, s):
    underside = smooth(.27, .86, -c)
    dorsal = smooth(.42, 1., c)
    base = mix(indigo, blue, .56 + .38*dorsal)
    base = mix(base, azure, .55*dorsal**3)
    base = mix(base, frost, underside*(.42 + .35*smooth(-.2, -.75, x)))
    # Broken pale arc above the eye, lighter chin and deep lash line.
    brow = np.exp(-((x+.768)/.106)**2 - ((y-1.186-.245*(x+.79))/.023)**2)
    chin = smooth(-.823, -.979, x)*smooth(1.056, .974, y)
    mask = np.exp(-((x+.792)/.088)**2 - ((y-1.12)/.055)**2)
    return mix(mix(base, frost, .52*brow + .52*chin), night, .96*mask)


def backbone(x, y, z, t, c, s):
    chest = smooth(.155, .402, t)
    neck = smooth(.349, .564, t)
    head = smooth(.465, .685, t)
    return {'Pelvis': 1-chest, 'Chest': chest*(1-neck),
            'Neck': chest*neck*(1-head), 'Head': chest*neck*head}


# Unbroken line from the croup over the shoulder and through the skull.
# Dorsal point / ventral point / transverse radius for each rib.
ribs = [(.68,.675, .68,.675,0), (.65,.838, .63,.502,.145),
        (.55,.972, .513,.395,.235), (.36,1.032, .346,.348,.277),
        (.161,1.011, .138,.369,.252), (-.03,.957, -.065,.399,.218),
        (-.15,.938, -.226,.37,.216), (-.243,.946, -.366,.382,.216),
        (-.308,.98, -.502,.493,.187), (-.355,1.051, -.558,.667,.161),
        (-.398,1.145, -.604,.793,.163), (-.458,1.226, -.65,.841,.191),
        (-.566,1.28, -.712,.85,.214), (-.69,1.268, -.795,.87,.203),
        (-.79,1.219, -.887,.889,.165), (-.86,1.155, -.933,.91,.145),
        (-.925,1.102, -.962,.932,.122), (-.97,1.064, -.985,.968,.086),
        (-.994,1.011, -.994,1.011,0)]
body = loft([((a+c)/2, (b+d)/2, 0, (a-c)/2, (b-d)/2, w) for a,b,c,d,w in ribs],
            coat, backbone, sides=44, steps=5, shape=body_shape)


# Give each polished facet its own normal. All three stones share one rigid
# mesh, in Head space, so the sharp edges survive skinning and head turns.
facets = []
facet_colours = []


def brilliant(outline, mount, palette, mirror=False):
    core, shade, mid, fire, ice = palette
    back = mount(outline, -.023)
    rim = mount(outline, .005)
    edge = mount(.90*outline, .012)
    # Stagger the crown by half a facet to form alternating kite-shaped cuts.
    crown = mount(.36*(outline + np.roll(outline, -1, axis=0)), .034)
    table = mount(.43*outline, .047)
    center = table.mean(axis=0)
    base = back.mean(axis=0)

    def cut(a, b, c, colour):
        facets.append((a, c, b) if mirror else (a, b, c))
        facet_colours.append(colour)

    for i in range(len(outline)):
        j = (i+1) % len(outline)
        cut(back[j], back[i], base, ink)
        cut(back[i], back[j], rim[j], shade)
        cut(back[i], rim[j], rim[i], mid)
        cut(rim[i], rim[j], edge[i], ink)
        cut(edge[i], rim[j], edge[j], ice if i % 3 else mid)
        cut(edge[i], edge[j], crown[i], (mid, fire, shade)[i % 3])
        cut(crown[i-1], edge[i], crown[i], shade if i % 2 else mid)
        cut(crown[i-1], crown[i], table[i], fire if i % 2 else ice)
        cut(crown[i], table[j], table[i], mid if i % 2 else shade)
        cut(table[i], table[j], center, core)


cheek = body[(body[:, 0] < -.62) & (body[:, 2] > 0)]
cheek_depth = LinearNDInterpolator(cheek[:, :2], cheek[:, 2])


def eye(sign):
    def mount(points, rise):
        u, v = points.T
        x = -.792 + .063*u
        y = 1.119 + .011*u + .051*v*(1-.22*u*u)
        # Seat the girdle on the actual cheek but keep the table planar.
        z = cheek_depth(x, y) if rise < .02 else .154 + .019*u - .016*v
        return np.column_stack((x, y, sign*(z+rise)))

    angle = np.arange(12)*np.pi/6
    outline = np.column_stack((np.cos(angle), np.sin(angle)))
    brilliant(outline, mount, (ink, night, pigment(.56,.22,261),
                               pigment(.79,.15,215), frost), mirror=sign < 0)


def nose():
    def mount(points, rise):
        u, v = points.T
        # Wrap the shoulder facets around both sides of the muzzle, so the
        # stone catches light even from the default rear three-quarter view.
        return np.column_stack((-.998 + .005*u*u + .004*v - 1.22*rise,
                                1.014 + .040*v, .071*u))

    # Trilliant cut with clipped corners and a single downward point.
    outline = np.array([(1,.43), (.71,.87), (-.71,.87), (-1,.43), (-.29,-.83), (.29,-.83)])
    brilliant(outline, mount, (pigment(.61,.21,335), pigment(.36,.18,297),
                               pigment(.62,.23,316), pigment(.79,.16,351), pigment(.95,.04,337)))


def ear(side, sign):
    # Tapered pinna. Roll each lip towards the front, hollow the bowl and
    # open it slightly to the side so the pair can swivel independently.
    def cup(p, t, c, s):
        x, y, z = p.T
        bowl = smooth(.07, .39, t)*smooth(.98, .78, t)
        x += .064*bowl*np.maximum(0, -c)**3
        dx, dz = x - np.interp(t, u, np.array(rows)[:,0]), z-sign*(.087 + .148*t)
        twist = sign*(.39 + .34*t)
        x += (np.cos(twist)-1)*dx + np.sin(twist)*dz
        z += (np.cos(twist)-1)*dz - np.sin(twist)*dx

    def velvet(x, y, z, t, c, s):
        tip = smooth(.79, 1, t)
        bowl = smooth(.08,.23,t)*smooth(.96,.83,t)*smooth(-.34,-.69,c)
        lip = np.exp(-((c+.37)/.19)**2)*smooth(.14,.3,t)
        vein = np.exp(-(s/.16)**2)*smooth(.2,.6,t)*smooth(.94,.74,t)
        outer = mix(indigo, azure, .17+.68*t + .13*s)
        inner = mix(lilac, frost, .43*t + .42*vein)
        return mix(mix(outer, inner, bowl), frost, np.maximum(.89*lip, tip))

    def pinna(x, y, z, t, c, s):
        root = smooth(.01, .19, t)
        tip = smooth(.34,.77,t)
        return {'Head': 1-root, 'Ear'+side: root-tip, 'Tip'+side: tip}

    rows = [(x, y, sign*(.087+.148*i/9), w, 0, r) for i,(x,y,w,r) in enumerate([
        (-.553,1.159,0,0), (-.548,1.237,.053,.043), (-.533,1.326,.055,.055),
        (-.514,1.42,.058,.079), (-.49,1.526,.06,.099), (-.457,1.628,.055,.105),
        (-.417,1.729,.045,.092), (-.378,1.815,.032,.068),
        (-.344,1.879,.021,.041), (-.318,1.917,0,0)])]
    u = np.linspace(0, 1, len(rows))
    loft(rows, velvet, pinna, sides=28, steps=3, shape=cup)


def limb(start, end, sections, colour, skin=None):
    a, b = joints[start], joints[end]
    dx, dy, _ = (b-a) / np.linalg.norm(b-a)
    rows = []
    for length, depth, width, bulge in sections:
        point = a + length*(b-a) + np.array([-dy, dx, 0])*bulge
        rows.append((*point, -dy*depth, dx*depth, width))
    loft(rows, colour, skin or start, sides=20, steps=3)


def leg(side, hind):
    names = ('Hip','Knee','Hock','HindPad') if hind else ('Shoulder','Elbow','Wrist','ForePad')
    top, bend, heel, pad = [name + side for name in names]
    trunk = 'Pelvis' if hind else 'Chest'

    def muscle(x,y,z,t,c,s):
        return mix(mix(indigo, blue, .66 + .31*c), azure, .38*smooth(.7, .15, t))

    def socket(x,y,z,t,c,s):
        f = smooth(.066, .6, t)
        return {trunk: 1-f, top: f}

    # A full, high haunch and a fine forearm. Round ends sit inside the next
    # volume, so even a fully flexed elbow doesn't pinch a shared mesh seam.
    thigh = [(-.585,0,0,0), (-.49,.14,.098,0), (-.26,.224,.148,.008),
             (.06,.261,.164,.018), (.38,.25,.156,.022), (.72,.191,.131,.027),
             (1,.14,.104,.012), (1.19,.091,.08,0), (1.27,0,0,0)]
    arm = [(-.43,0,0,0), (-.28,.106,.075,0), (.02,.129,.093,0),
           (.39,.123,.083,-.017), (.78,.101,.076,-.015), (1,.082,.064,0),
           (1.17,.049,.042,0), (1.235,0,0,0)]
    limb(top, bend, thigh if hind else arm, muscle, socket)
    calf = [(-.2,0,0,0), (-.1,.086,.079,0), (.06,.114,.093,0),
            (.34,.102,.08,.012), (.64,.068,.059,.01), (.87,.054,.049,.003),
            (1,.057,.052,0), (1.09,.04,.041,0), (1.13,0,0,0)]
    forearm = [(-.19,0,0,0), (-.08,.06,.053,0), (.14,.071,.059,0),
               (.42,.061,.05,.008), (.73,.046,.042,.006), (1,.048,.045,0),
               (1.09,.029,.035,0), (1.135,0,0,0)]
    limb(bend, heel, calf if hind else forearm,
         lambda x,y,z,t,c,s: mix(indigo, azure, .16 + .57*t**2))

    def foot(x,y,z,t,c,s):
        f = smooth(.42, .78, t)
        return {heel: 1-f, pad: f}

    def sock(x,y,z,t,c,s):
        return mix(blue, frost, .12 + .68*smooth(.49,.98,t) + .15*np.maximum(0,-c))

    back = [(.552,.126,0,0), (.535,.123,.045,.047), (.49,.115,.063,.059),
            (.405,.095,.06,.052), (.302,.075,.056,.054), (.212,.063,.061,.072),
            (.149,.056,.056,.077), (.092,.049,.045,.059), (.061,.045,0,0)]
    front = [(-.392,.108,0,0), (-.407,.101,.035,.037), (-.448,.086,.054,.049),
             (-.486,.071,.054,.052), (-.527,.058,.055,.062), (-.562,.053,.053,.066),
             (-.602,.045,.041,.053), (-.629,.04,0,0)]
    loft([(x,y,joints[pad][2],0,d,w) for x,y,d,w in (back if hind else front)], sock, foot)


for side, sign in (('_L', 1), ('_R', -1)):
    eye(sign)
    ear(side, sign)
    leg(side, True)
    leg(side, False)

nose()

# A swept, light-bottomed scut.
loft([(.545,.651,0,0,0,0), (.604,.679,0,-.042,.067,.076),
      (.684,.716,0,-.066,.105,.108), (.743,.76,0,-.065,.097,.105),
      (.791,.816,0,-.042,.073,.071), (.824,.874,0,-.021,.035,.034),
      (.837,.913,0,0,0,0)], lambda x,y,z,t,c,s: mix(azure, frost, .57-.41*c), 'Tail')


def export(path):
    positions, normals, colours, indices, weights, faces = zip(*parts)
    offsets = np.cumsum([0] + [len(p) for p in positions[:-1]])
    triangles = np.concatenate([f+o for f, o in zip(faces, offsets)])
    assert triangles.max() < 65535
    model = gl.GLTF2(asset=gl.Asset(generator='Organic City / Moon Hare'))
    data = bytearray()

    def accessor(array, kind, component=gl.FLOAT, target=None):
        a = np.ascontiguousarray(array, {gl.FLOAT:'<f4', gl.UNSIGNED_SHORT:'<u2', gl.UNSIGNED_BYTE:'u1'}[component])
        assert np.isfinite(a).all()
        data.extend(bytes(-len(data) % 4))
        model.bufferViews.append(gl.BufferView(buffer=0, byteOffset=len(data), byteLength=a.nbytes, target=target))
        data.extend(a.tobytes())
        acc = gl.Accessor(bufferView=len(model.bufferViews)-1, componentType=component, count=len(a), type=kind)
        if kind == gl.VEC3:
            acc.min, acc.max = a.min(0).tolist(), a.max(0).tolist()
        model.accessors.append(acc)
        return len(model.accessors)-1

    names = list(joints)
    bind = []
    for name, point in joints.items():
        offset = point - joints.get(parents[name], 0)
        children = [names.index(k) for k in names if parents[k] == name]
        model.nodes.append(gl.Node(name=name, translation=offset.tolist(), children=children))
        inv = np.eye(4)
        inv[:3, 3] = -point
        bind.append(inv.T.flatten())
    model.skins.append(gl.Skin(joints=list(range(len(names))), skeleton=0,
                               inverseBindMatrices=accessor(bind, gl.MAT4)))
    attrs = gl.Attributes()
    for key, values, kind, component in [('POSITION',positions,gl.VEC3,gl.FLOAT),
                                         ('NORMAL',normals,gl.VEC3,gl.FLOAT),
                                         ('COLOR_0',colours,gl.VEC3,gl.FLOAT),
                                         ('JOINTS_0',indices,gl.VEC4,gl.UNSIGNED_BYTE),
                                         ('WEIGHTS_0',weights,gl.VEC4,gl.FLOAT)]:
        setattr(attrs, key, accessor(np.concatenate(values), kind, component, gl.ARRAY_BUFFER))
    faces_id = accessor(triangles.ravel(), gl.SCALAR, gl.UNSIGNED_SHORT, gl.ELEMENT_ARRAY_BUFFER)
    model.materials.append(gl.Material(name='Lapis', pbrMetallicRoughness=gl.PbrMetallicRoughness(
        metallicFactor=.16, roughnessFactor=.43)))
    model.meshes.append(gl.Mesh(primitives=[gl.Primitive(attributes=attrs, indices=faces_id, material=0)]))
    model.nodes.append(gl.Node(mesh=0, skin=0, name='MoonHare'))

    # A single non-indexed draw for the two sapphires and the rose crystal.
    points = np.asarray(facets) - joints['Head']
    normals = np.cross(points[:, 1]-points[:, 0], points[:, 2]-points[:, 0])
    normals /= np.linalg.norm(normals, axis=1, keepdims=True)
    stones = gl.Attributes(
        POSITION=accessor(points.reshape(-1, 3), gl.VEC3, gl.FLOAT, gl.ARRAY_BUFFER),
        NORMAL=accessor(normals.repeat(3, axis=0), gl.VEC3, gl.FLOAT, gl.ARRAY_BUFFER),
        COLOR_0=accessor(np.repeat(facet_colours, 3, axis=0), gl.VEC3, gl.FLOAT, gl.ARRAY_BUFFER))
    model.materials.append(gl.Material(name='CutCrystal', pbrMetallicRoughness=gl.PbrMetallicRoughness(
        metallicFactor=.28, roughnessFactor=.09)))
    model.meshes.append(gl.Mesh(primitives=[gl.Primitive(attributes=stones, material=1)]))
    model.nodes[names.index('Head')].children.append(len(model.nodes))
    model.nodes.append(gl.Node(mesh=1, name='FaceCrystals'))
    model.scenes.append(gl.Scene(nodes=[0,len(names)]))
    model.scene = 0
    model.buffers = [gl.Buffer(byteLength=len(data))]
    model.set_binary_blob(bytes(data))
    model.save_binary(str(path))
    print(f'{path.name}: {sum(map(len, positions))+3*len(facets)} vertices, '
          f'{len(triangles)+len(facets)} faces, {len(joints)} joints, {path.stat().st_size:,} bytes')


if __name__ == '__main__':
    export(Path(__file__).resolve().parents[1] / 'assets' / 'moon-hare.glb')
