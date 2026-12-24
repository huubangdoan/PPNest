"""Mannequin mesh fitted to body measurements."""

import gzip
import json
from functools import lru_cache

import numpy as np
from scipy.interpolate import PchipInterpolator
from scipy.sparse import coo_matrix
from scipy.spatial import ConvexHull

from formcut.pattern_model import assets

profiles = {'Petite': [160, 84, 66, 90, 57], 'Regular': [168, 88, 70, 94, 60], 'Tall': [176, 96, 78, 102, 62], 'Mismatch': [168, 122, 104, 128, 62]}

forms = {'female': profiles, 'male': {'Compact': [168, 88, 78, 90, 61], 'Regular': [176, 96, 86, 98, 63], 'Tall': [184, 104, 94, 106, 65]}}

@lru_cache
def groups():
    return json.loads(gzip.decompress((assets / 'body_segments.json.gz').read_bytes()))

def ring(v, faces, y):
    tri = v[faces]
    tri = tri[(tri[:, :, 1].min(1) <= y) & (tri[:, :, 1].max(1) > y)]
    a = tri.reshape(-1, 3)
    b = np.roll(tri, -1, axis=1).reshape(-1, 3)
    use = (a[:, 1] > y) != (b[:, 1] > y)
    a = a[use]
    b = b[use]
    if len(a) < 3:
        return None
    pts = a + (b - a) * ((y - a[:, 1]) / (b[:, 1] - a[:, 1]))[:, None]
    return ConvexHull(pts[:, [0, 2]]).area

def morph(body, target):
    h, b, w, hip, arm = np.asarray(target[:5], float) * 10
    form = body.get('mannequin', 'female')
    if not (1350 <= h <= 2050 and 600 <= b <= 1500 and (480 <= w <= 1450) and (650 <= hip <= 1650) and (390 <= arm <= 850)):
        raise ValueError('Body dimensions outside this rig range')
    v = np.array(body['points'])
    f = np.array(body['faces'])
    seg = groups()
    g = np.zeros(len(v))
    sides = {}
    for side in ['left', 'right']:
        ix = np.unique(sum([seg[side + t] for t in ['Arm', 'ForeArm', 'Hand', 'HandIndex1']], []))
        g[ix] = 1
        sides[side] = ix
    core = f[(g[f] == 0).all(1)]
    levels = np.array([1240.0, 1045.0, 865.0])
    y = v[:, 1].copy()
    nominal = 1658.395
    if form == 'male':
        y *= nominal / y.max()
    axis = [0, 1045, y.max()]
    waist = target[5] * 10 if len(target) == 6 else h * 1045 / y.max()
    if not 0.56 * h <= waist <= 0.69 * h:
        raise ValueError('Waist height must be 56–69% of height for this rig.')
    v[:, 1] = np.interp(y, axis, [0, waist, h])
    levels = np.interp(levels, axis, [0, waist, h])
    for _ in range(3):
        measures = np.array([ring(v, core, l) for l in levels])
        ratio = np.array([b, w, hip]) / measures
        gain = PchipInterpolator([0, 650, *[865, 1045, 1240], 1370, 1660], [1, 1, *ratio[::-1], 1, 1])(y)
        v[:, [0, 2]] *= np.where(g > 0, 1, gain)[:, None]
    reference = np.array(avatar()['points'])
    lengths = []
    for side, ix in sides.items():
        x = abs(reference[ix, 0])
        near = ix[np.abs(x - 182) < 14]
        far = ix[np.abs(x - 528) < 11]
        a = v[near].mean(0)
        z = v[far].mean(0)
        shift = (z - a) * (arm / np.linalg.norm(z - a) - 1)
        v[ix] += np.clip((x - 199) / 310, 0, 1)[:, None] * shift
        lengths.append(np.linalg.norm(v[far].mean(0) - v[near].mean(0)))
    joints = []
    for bone in body['bones']:
        idx = seg[bone['name']]
        center = bone['pos'] + np.mean(v[idx] - np.array(body['points'])[idx], 0)
        joints.append(dict(bone, pos=center.tolist()))
    measured = np.array([np.ptp(v[:, 1]), *[ring(v, core, l) for l in levels], np.mean(lengths)]) / 10
    if len(target) == 6:
        torso = np.unique(core)
        order = torso[np.argsort(y[torso])]
        measured = np.append(measured, np.interp(1045, y[order], v[order, 1]) / 10)
    return (dict(body, points=v.round(3).tolist(), bones=joints), dict(mannequin=form, target=target, measured=measured.round(2).tolist(), levels=levels.tolist()))

def diagnostics(p, f, info, rest):
    actual = np.array(info['measured'])
    info['ease'] = []
    for y, t in zip(info['levels'], actual[1:4]):
        ids = np.array(f)
        q = p[ids][:, :, 1]
        keep = (q.min(1) <= y) & (q.max(1) > y)
        q = q[keep]
        r = rest[keep]
        if len(q) == 0:
            info['ease'].append(None)
            continue
        a = np.roll(q, -1, axis=1)
        take = (a > y) != (q > y)
        pct = (y - q[take]) / (a[take] - q[take])
        pts = (r[take] + (np.roll(r, -1, axis=1)[take] - r[take]) * pct[:, None]).reshape(-1, 2, 2)
        info['ease'].append(round(float(np.linalg.norm(pts[:, 1] - pts[:, 0], axis=1).sum() / 10 - t), 1))
    return info

@lru_cache
def avatar(mannequin='female'):
    if mannequin not in ('male', 'female'):
        raise ValueError('Choose a male or female mannequin.')
    lines = gzip.decompress((assets / f'{mannequin}.obj.gz').read_bytes()).decode().splitlines()
    points = np.array([s.split()[1:4] for s in lines if s.startswith('v ')], float) * 1000
    faces = []
    for s in lines:
        if s.startswith('f '):
            ids = [int(x.split('/')[0]) - 1 for x in s.split()[1:]]
            for j in range(1, len(ids) - 1):
                faces.append([ids[0], ids[j], ids[j + 1]])
    segments = groups()
    parents = {'hips': None, 'spine': 'hips', 'spine1': 'spine', 'spine2': 'spine1', 'neck': 'spine2', 'head': 'neck'}
    for side in ('left', 'right'):
        for start, chain in [('hips', ['UpLeg', 'Leg', 'Foot', 'ToeBase']), ('spine2', ['Shoulder', 'Arm', 'ForeArm', 'Hand', 'HandIndex1'])]:
            for suffix in chain:
                parents[side + suffix] = start
                start = side + suffix
    bones = list(parents)
    w = np.zeros((len(points), len(bones)))
    joints = []
    for i, name in enumerate(bones):
        rows = segments[name]
        w[rows, i] = 1.0
        center = points[rows].mean(0)
        par = parents[name]
        if par:
            other = points[segments[par]].mean(0)
            center = points[rows][np.argsort(np.linalg.norm(points[rows] - other, axis=1))[:12]].mean(0)
        joints.append(dict(name=name, parent=bones.index(par) if par else -1, pos=center.tolist()))
    tri = np.array(faces)
    src = tri.ravel()
    dst = np.roll(tri, 1, axis=1).ravel()
    A = coo_matrix((np.ones(len(src)), (src, dst)), shape=(len(points), len(points))).tocsr()
    for _ in range(4):
        w = (A @ w + 2 * w) / (A.sum(1).A + 2)
    ids = w.argsort(1)[:, -4:]
    weights = np.take_along_axis(w, ids, axis=1)
    weights /= np.maximum(weights.sum(1, keepdims=True), 1e-10)
    return dict(mannequin=mannequin, points=points.round(3).tolist(), faces=faces, bones=joints, ids=ids.tolist(), weights=weights.round(6).tolist())
