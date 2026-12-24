"""Join the panels and drape them on the mannequin. Millimetres, Y up."""

import numpy as np
import warp as wp
from matplotlib.path import Path as Polygon
from scipy.sparse import coo_matrix
from scipy.spatial import Delaunay

from formcut.body import avatar, diagnostics, forms, morph
from formcut.geometry import edges
from formcut.outline import place

@wp.kernel
def project(p: wp.array(dtype=wp.vec3), edges: wp.array(dtype=wp.vec2i), params: wp.array(dtype=wp.vec2), pinned: wp.array(dtype=int)):
    for k in range(edges.shape[0]):
        i = edges[k][0]
        j = edges[k][1]
        d = p[j] - p[i]
        w = float(1 - pinned[i])
        v = float(1 - pinned[j])
        correction = d * (params[k][1] * (1.0 - params[k][0] / wp.max(wp.length(d), 0.001)) / wp.max(1.0, v + w))
        p[i] = p[i] + correction * w
        p[j] = p[j] - correction * v

def measure(path):
    return np.linalg.norm(np.diff(path, axis=0), axis=1).sum()

def resample(path, n):
    d = np.r_[0, np.cumsum(np.linalg.norm(np.diff(path, axis=0), axis=1))]
    return np.stack([np.interp(np.linspace(0, d[-1], n + 1), d, v) for v in path.T], axis=1)

def read(d):
    panels = d['pattern']['panels']
    units = float(d.get('properties', {}).get('units_in_meter', 100))
    if not 0 < units <= 10000 or not 1 <= len(panels) <= 160:
        raise ValueError('Invalid units or panel count')
    if d.get('properties', {}).get('curvature_coords', 'relative') != 'relative':
        raise ValueError('Expected relative curve controls')
    scale = 1000 / units
    paths = {k: edges(p, scale) for k, p in panels.items()}
    if sum(map(len, paths.values())) > 2200:
        raise ValueError('Too many edges')
    for k, e in paths.items():
        if not e or any((not np.isfinite(a).all() or measure(a) > 50000 for a in e)):
            raise ValueError('Invalid edge')
        if any((np.linalg.norm(a[0] - e[i - 1][-1]) > 0.05 for i, a in enumerate(e))):
            raise ValueError('Panel boundary must be ordered and closed')
    return (paths, scale)

def parse(d, paths):
    used = set()
    links = []
    for s in d['pattern'].get('stitches', []):
        pair = []
        for end in s[:2]:
            k, i = (end['panel'], end['edge'])
            if k not in paths or not 0 <= i < len(paths[k]) or (k, i) in used:
                raise ValueError('Repeated or invalid stitch endpoint')
            used.add((k, i))
            pair.append((k, i))
        links.append((*pair, len(s) < 3 or s[2] != 'right_wrong'))
    return (links, used)

def graph(d):
    paths, scale = read(d)
    if 'stitches' not in d['pattern']:
        raise ValueError('No reliable joins. Supply stitches.')
    explicit, used = parse(d, paths)
    openings = {(k, i) for k, p in d['pattern']['panels'].items() for i, e in enumerate(p['edges']) if e.get('open') or e.get('opening')}
    if openings & used:
        raise ValueError('An edge is marked both open and sewn.')
    return (paths, scale, explicit)

@wp.kernel
def fall(x: wp.array(dtype=wp.vec3), prev: wp.array(dtype=wp.vec3), pins: wp.array(dtype=int)):
    i = wp.tid()
    p = x[i]
    if pins[i] == 0:
        x[i] = p + (p - prev[i]) * 0.92 + wp.vec3(0.0, -0.22, 0.0)
    prev[i] = p

@wp.kernel
def collide(x: wp.array(dtype=wp.vec3), prev: wp.array(dtype=wp.vec3), body: wp.uint64, gap: float, inside: wp.array(dtype=int)):
    i = wp.tid()
    p = x[i]
    q = wp.mesh_query_point_sign_normal(body, p, 200.0)
    inside[i] = 0
    if q.result:
        b = wp.mesh_eval_position(body, q.face, q.u, q.v)
        v = p - b
        d = wp.length(v) * q.sign
        if d < 0.0:
            inside[i] = 1
        if d < gap:
            norm = wp.normalize(v) * q.sign
            if wp.abs(d) < 0.0001:
                norm = wp.mesh_eval_face_normal(body, q.face)
            x[i] = b + gap * norm
            prev[i] = x[i] - 0.35 * (p - prev[i])

def mesh_for(body):
    return wp.Mesh(points=wp.array(body['points'], dtype=wp.vec3, device='cpu'), indices=wp.array(np.array(body['faces'], dtype=np.int32).ravel(), dtype=int, device='cpu'))

def penetration(points, mesh):
    x = wp.array(points, dtype=wp.vec3, device='cpu')
    flags = wp.zeros(len(points), dtype=int, device='cpu')
    wp.launch(collide, len(points), inputs=[x, x, mesh.id, 0.0, flags], device='cpu')
    return int(flags.numpy().sum())

def cloth(points, links, pins, mesh):
    arr = lambda a, t: wp.array(np.asarray(a), dtype=t, device='cpu')
    x = arr(points, wp.vec3)
    prev = arr(points, wp.vec3)
    flags = arr(pins, wp.int32)
    inside = wp.zeros(len(points), dtype=int, device='cpu')
    e = np.array(links)
    np.random.default_rng(93).shuffle(e)
    ij = arr(e[:, :2].astype('i'), wp.vec2i)
    params = arr(e[:, 2:].astype('f'), wp.vec2)

    def contact(gap):
        wp.launch(collide, len(points), inputs=[x, prev, mesh.id, gap, inside], device='cpu')
    for _ in range(3):
        contact(7.0)
    for step in range(115):
        wp.launch(fall, len(points), inputs=[x, prev, flags], device='cpu')
        for j in range(7):
            wp.launch(project, 1, inputs=[x, ij, params, flags], device='cpu')
            if j in (2, 6):
                contact(6.0)
    for _ in range(4):
        contact(6.0)
    contact(0.0)
    p = x.numpy().copy()
    if not np.isfinite(p).all():
        raise ValueError('Unstable simulation')
    main = e[e[:, 3] > 0.7]
    err = np.linalg.norm(p[main[:, 0].astype(int)] - p[main[:, 1].astype(int)], axis=1) / main[:, 2] - 1
    return (p, int(inside.numpy().sum()), round(float(np.percentile(abs(err), 95) * 100), 2))

@wp.kernel
def drift(x: wp.array(dtype=wp.vec3), prev: wp.array(dtype=wp.vec3), pins: wp.array(dtype=int), g: float):
    i = wp.tid()
    p = x[i]
    if pins[i] == 0:
        x[i] = p + (p - prev[i]) * 0.86 + wp.vec3(0.0, -g, 0.0)
    prev[i] = p

def shoulders(p, lines, body):
    """Seat shoulder seams on the body before draping. Returns the raised points and held seam nodes."""
    top = p[:, 1].max()
    held = []
    for line in lines:
        q = p[line]
        span = np.ptp(q, axis=0)
        if q[:, 1].mean() > top - 130 and span[0] > 25 and (span[1] < 1.2 * span[0]) and (50 < abs(q[:, 0].mean()) < 200) and (abs(q[:, 2].mean()) < 90):
            held.append(np.array(line))
    sides = {np.sign(p[l][:, 0].mean()) for l in held}
    if sides != {-1.0, 1.0}:
        return (p, None)
    v = np.array(body['points'])
    v = v[(abs(v[:, 0]) > 60) & (abs(v[:, 0]) < 240) & (v[:, 1] < 0.86 * v[:, 1].max())]
    nodes = np.unique(np.concatenate(held))
    lift = []
    for i in nodes:
        near = v[abs(v[:, 0] - p[i, 0]) < 14]
        if abs(p[i, 0]) > 70 and len(near):
            lift.append(near[:, 1].max() + 10 - p[i, 1])
    p = p.copy()
    p[:, 1] += float(np.clip(max(lift, default=0.0), -220, 220))
    for i in nodes:
        near = v[abs(v[:, 0] - p[i, 0]) < 14]
        if len(near):
            p[i, 2] = near[near[:, 1].argmax(), 2]
    return (p, nodes)

def pose(points, links, pins, mesh, faces, seat=None):
    """Display drape: settle on the body first, then hang from the shoulders or waist.

 The top band is held, so this shows the garment and does not test its fit.
 """
    arr = lambda a, t: wp.array(np.asarray(a), dtype=t, device='cpu')
    x = arr(points, wp.vec3)
    prev = arr(points, wp.vec3)
    inside = wp.zeros(len(points), dtype=int, device='cpu')
    e = np.array(links)
    np.random.default_rng(93).shuffle(e)
    ij = arr(e[:, :2].astype('i'), wp.vec2i)
    params = arr(e[:, 2:].astype('f'), wp.vec2)
    pins = np.array(pins).copy()
    if seat is not None:
        pins[seat] = 1
    flags = arr(pins, wp.int32)

    def contact(gap):
        wp.launch(collide, len(points), inputs=[x, prev, mesh.id, gap, inside], device='cpu')

    def run(steps, g):
        for _ in range(steps):
            wp.launch(drift, len(points), inputs=[x, prev, flags, g], device='cpu')
            for j in range(8):
                wp.launch(project, 1, inputs=[x, ij, params, flags], device='cpu')
                if j in (3, 7):
                    contact(9.0)
    for _ in range(3):
        contact(9.0)
    run(55, 0.0)
    p = x.numpy()
    held = pins.copy()
    if seat is None:
        held[p[:, 1] > p[:, 1].max() - 45] = 1
    flags = arr(held, wp.int32)
    prev = arr(p.copy(), wp.vec3)
    run(90, 0.16)
    p = x.numpy().copy()
    f = np.asarray(faces)
    bary = np.array([[1, 1, 1], [1, 1, 0], [0, 1, 1], [1, 0, 1], [4, 1, 1], [1, 4, 1], [1, 1, 4]], float)
    bary /= bary.sum(1)[:, None]
    for _ in range(14):
        q = np.einsum('kc,fcd->kfd', bary, p[f]).reshape(-1, 3)
        s = arr(q, wp.vec3)
        flag = wp.zeros(len(q), dtype=int, device='cpu')
        wp.launch(collide, len(q), inputs=[s, arr(q, wp.vec3), mesh.id, 2.0, flag], device='cpu')
        move = (s.numpy() - q).reshape(len(bary), len(f), 3)
        if not np.linalg.norm(move, axis=2).max() > 0.05:
            break
        total = np.zeros_like(p)
        weight = np.zeros(len(p))
        for b, m in zip(bary, move):
            hit = np.linalg.norm(m, axis=1) > 0.01
            for c in range(3):
                np.add.at(total, f[hit, c], m[hit] * b[c])
                np.add.at(weight, f[hit, c], b[c] ** 2)
        p += total / np.maximum(weight, 1e-09)[:, None]
    if not np.isfinite(p).all():
        raise ValueError('Unstable simulation')
    main = e[e[:, 3] > 0.7]
    err = np.linalg.norm(p[main[:, 0].astype(int)] - p[main[:, 1].astype(int)], axis=1) / main[:, 2] - 1
    return (p, penetration(p, mesh), round(float(np.percentile(abs(err), 95) * 100), 2))

def arrange(paths, links):
    ext = {k: np.vstack(v) for k, v in paths.items()}
    loc = {}
    for start in paths:
        if start in loc:
            continue
        loc[start] = (1, 0.0)
        for _ in range(len(paths)):
            count = len(loc)
            for a, b, _ in links:
                if b[0] in loc:
                    a, b = (b, a)
                if a[0] not in loc or b[0] in loc:
                    continue
                s, y = loc[a[0]]
                v = paths[a[0]][a[1]]
                u = paths[b[0]][b[1]]
                above = abs(v[:, 0].ptp() if hasattr(v[:, 0], 'ptp') else np.ptp(v[:, 0])) > 0.65 * np.ptp(ext[a[0]][:, 0])
                loc[b[0]] = (s if above else -s, y + (np.mean(v[:, 1]) - np.mean(u[:, 1])) if above else y + ext[a[0]][:, 1].max() - ext[b[0]][:, 1].max())
            if len(loc) == count:
                break
    top = max((loc[k][1] + v[:, 1].max() for k, v in ext.items()))
    return {k: (s, y + 1415 - top, (ext[k][:, 0].min() + ext[k][:, 0].max()) / 2) for k, (s, y) in loc.items()}

def constrain_outline(uv, n, tri):

    def area(a, b, c):
        u, v = (uv[b] - uv[a], uv[c] - uv[a])
        return u[0] * v[1] - u[1] * v[0]

    def crosses(a, b, c, d):
        return area(a, b, c) * area(a, b, d) < -1e-09 and area(c, d, a) * area(c, d, b) < -1e-09
    edges = {}

    def update(i, add):
        a, b, c = tri[i]
        for u, v, w in ((a, b, c), (b, c, a), (c, a, b)):
            key = (min(u, v), max(u, v))
            if add:
                edges.setdefault(key, {})[i] = w
            else:
                del edges[key][i]
                if not edges[key]:
                    del edges[key]
    for i in range(len(tri)):
        update(i, True)
    locked = set()
    for a in range(n):
        b = (a + 1) % n
        key = (min(a, b), max(a, b))
        if key not in edges:
            for _ in range(64):
                if key in edges:
                    break
                for (u, v), adj in edges.items():
                    if len(adj) != 2 or (u, v) in locked or (not crosses(a, b, u, v)):
                        continue
                    (i, c), (j, d) = adj.items()
                    if not crosses(u, v, c, d) or crosses(a, b, c, d):
                        continue
                    update(i, False)
                    update(j, False)
                    for k, w in [(i, u), (j, v)]:
                        tri[k] = (c, d, w) if area(c, d, w) > 0 else (d, c, w)
                        update(k, True)
                    break
                else:
                    break
            if key not in edges:
                raise ValueError('Cannot trace a panel boundary. Check crossing edges and dart tips.')
        locked.add(key)
    return tri

def seam_bends(tris, rest, lines):
    sides = {tuple(sorted((a, b))): [] for line in lines for a, b in zip(line, line[1:])}
    for tri, uv in zip(tris, rest):
        for i in range(3):
            a, b, c = (tri[i], tri[i - 2], tri[i - 1])
            key = (min(a, b), max(a, b))
            if key not in sides or c in key:
                continue
            x, y, z = (uv[i], uv[i - 2], uv[i - 1])
            if a > b:
                x, y = (y, x)
            edge = y - x
            L = np.linalg.norm(edge)
            if L < 1e-06:
                continue
            u = np.dot(z - (x + y) * 0.5, edge) / L
            h = abs((z - x) @ [-edge[1], edge[0]]) / L
            sides[key].append((c, u, h, L))
    for pair in sides.values():
        if len(pair) != 2:
            continue
        (a, u, h, L), (b, v, g, M) = pair
        if a != b and min(L, M) > 0.9 * max(L, M):
            yield [a, b, np.hypot(u - v, h + g), 0.095]

def assemble(d, *, solver=None, studio_mode=False, spread=False, hold=False):
    if d.get('allowance_mm', 0) and (not d.get('seam_lines')):
        raise ValueError('Provide stitch-line coordinates. Cut edges with allowances cannot be sewn as seam lines.')
    form = d.get('mannequin', 'female')
    body, info = morph(avatar(form), d.get('profile', forms[form]['Regular']))
    collision = mesh_for(body)
    display = {}
    if studio_mode:
        actual = collision.points.numpy()
        info['collisionDeltaMm'] = float(np.abs(actual - body['points']).max())
        display['body'] = dict(points=actual.tolist(), faces=body['faces'])
    paths, factor, seams = graph(d)
    if not seams:
        raise ValueError('No reliable seams. Supply stitches or mark matching edges before draping.')
    step = 21.0
    counts = {(k, i): max(1, int(np.ceil(measure(path) / step))) for k, outline in paths.items() for i, path in enumerate(outline)}
    for a, b, _ in seams:
        counts[a] = counts[b] = max(counts[a], counts[b])
    if sum(counts.values()) > 8000:
        raise ValueError('Too many boundary nodes')
    loc = arrange(paths, seams)
    xyz = []
    cuts = {}
    faces = []
    constraints = []
    rest = []
    pin = set()
    discarded = 0
    placements = all(('translation' in p for p in d['pattern']['panels'].values()))
    for k, outline in paths.items():
        panel = d['pattern']['panels'][k]
        start = len(xyz)
        pieces = [resample(curve, counts[k, i])[:-1] for i, curve in enumerate(outline)]
        boundary = np.vstack(pieces)
        n = len(boundary)
        off = 0
        for i, p in enumerate(pieces):
            cuts[k, i] = start + np.arange(off, off + len(p) + 1) % n
            off += len(p)
            if panel['edges'][i].get('pinned'):
                pin.update(cuts[k, i])
        lo = boundary.min(0)
        hi = boundary.max(0)
        if np.prod(hi - lo) > 8000000.0:
            raise ValueError('Panel too large')
        poly = Polygon(boundary)
        xy = np.mgrid[lo[0] + step * 0.45:hi[0]:step, lo[1] + step * 0.45:hi[1]:step].reshape(2, -1).T
        from scipy.spatial import cKDTree
        xy = xy[poly.contains_points(xy) & (cKDTree(boundary).query(xy)[0] > step * 0.38)]
        uv = np.vstack([boundary, xy])
        if len(uv) + start > 24000:
            raise ValueError('Mesh budget exceeded')
        triangles = Delaunay(uv).simplices
        if studio_mode:
            triangles = constrain_outline(uv, n, triangles)
        triangles = triangles[poly.contains_points(uv[triangles].mean(1))]
        a, b, c = uv[triangles].transpose(1, 0, 2)
        ab, ac = (b - a, c - a)
        valid = np.abs(ab[:, 0] * ac[:, 1] - ab[:, 1] * ac[:, 0]) > 1e-07
        discarded += int((~valid).sum())
        triangles = triangles[valid]
        if placements:
            world = place(panel, uv, factor)
        else:
            side, y, x = loc[k]
            w = (uv[:, 0] - x) * side
            world = np.c_[w, uv[:, 1] + y, np.full(len(uv), side * 195.0)]
        world[:, 1] += (max((v[1] for v in body['points'])) - 1658) * 0.85
        xyz.extend(world)
        rest.extend(uv[triangles])
        faces.extend(triangles + start)
        neighbors = {}
        for tri in triangles:
            for u, v, w in [tri, tri[[1, 2, 0]], tri[[2, 0, 1]]]:
                key = tuple(sorted((u, v)))
                if key in neighbors:
                    o = neighbors[key]
                    constraints.append((o + start, w + start, np.linalg.norm(uv[o] - uv[w]), 0.095))
                else:
                    neighbors[key] = w
                    constraints.append((u + start, v + start, np.linalg.norm(uv[u] - uv[v]), 0.92))
    parent = list(range(len(xyz)))

    def find(i):
        while parent[i] != i:
            parent[i] = parent[parent[i]]
            i = parent[i]
        return i
    for a, b, reverse in seams:
        for u, v in zip(cuts[a], cuts[b][::-1 if reverse else 1]):
            parent[find(u)] = find(v)
    _, ids = np.unique([find(i) for i in range(len(xyz))], return_inverse=True)
    p = np.zeros((ids.max() + 1, 3))
    np.add.at(p, ids, xyz)
    p /= np.bincount(ids)[:, None]
    if spread:
        from scipy.sparse import diags
        from scipy.sparse.linalg import spsolve
        a, b = np.array([(a, b) for a, b, L, s in constraints if s > 0.7]).T
        W = coo_matrix((np.ones(len(a)), (a, b)), shape=(len(ids), len(ids))).tocsr()
        W = W + W.T
        moving = np.bincount(ids)[ids] > 1
        weights = np.where(moving, 0.0, 1.0)
        A = diags(weights) @ (diags(W.sum(1).A1) - W) + diags(np.where(moving, 1.0, 0.1))
        offset = spsolve(A.tocsc(), np.where(moving[:, None], p[ids] - xyz, 0.0))
        free = ~moving
        if pin:
            free[list(pin)] = False
        p[ids[free]] += offset[free]
    fixed = np.zeros(len(p), dtype=int)
    for i in pin:
        fixed[ids[i]] = 1
    links = [[ids[a], ids[b], L, s] for a, b, L, s in constraints if ids[a] != ids[b] and L > 0.001]
    if solver is not None:
        return solver(p, links, fixed, ids[np.array(faces)], [ids[cuts[a]].tolist() for a, b, _ in seams])
    lines = [ids[cuts[a]].tolist() for a, b, _ in seams]
    f = ids[np.array(faces)]
    if studio_mode:
        links.extend(seam_bends(f, rest, lines))
    seat = None
    if hold:
        p, seat = shoulders(p, lines, body)
    output, inside, strain = pose(p, links, fixed, collision, f, seat) if hold else cloth(p, links, fixed, collision)
    if studio_mode:
        residuals = []
        for a, b, reverse in seams:
            left = output[ids[cuts[a]]]
            right = output[ids[cuts[b][::-1 if reverse else 1]]]
            residuals.extend(np.linalg.norm(left - right, axis=1))
        display['continuity'] = dict(paired_samples=len(residuals), max_gap_mm=float(max(residuals, default=0)), discarded_flat_faces=discarded)
    samples = output[f]
    hits = penetration(np.vstack([samples.mean(1), ((samples + np.roll(samples, 1, axis=1)) * 0.5).reshape(-1, 3)]), collision)
    diagnostics(output, f, info, np.array(rest))
    info['sampleHits'] = hits
    info['pass'] = bool(not hits and (not inside) and (strain <= 15) and all((a is None or a >= 0 for a in info['ease'])) and (max(abs(np.array(info['target']) - info['measured'])) <= 1))
    return dict(**display, fit=info, vertices=output.round(2).tolist(), faces=f.tolist(), seams=lines, stats=dict(panels=len(paths), seams=len(seams), inside=inside, strain=strain, placement='supplied' if placements else 'estimated', nodes=len(output)))
