"""Cut a simple pattern directly from the garment outline."""

import numpy as np
from contourpy import contour_generator
from scipy import ndimage as ndi
from scipy.spatial import ConvexHull
from scipy.spatial.transform import Rotation

def half(mask):
    """Right half outline from the centre top to the centre hem, y up, plus the pixel height."""
    y, x = np.where(mask)
    m = mask[y.min():y.max() + 1, x.min():x.max() + 1].astype(float)
    b = m[:, ::-1]
    both = (m * b).sum() / np.maximum(m, b).sum()
    m = (m + b) / 2 if both > 0.88 else m * b
    m = np.pad(ndi.gaussian_filter(m, max(1, 0.0035 * max(m.shape))), 4)
    lab, _ = ndi.label(m > 0.5)
    size = np.bincount(lab.ravel())
    size[0] = 0
    m = np.where(lab == size.argmax(), m, np.minimum(m, 0.49))
    c = max(contour_generator(z=m).lines(0.5), key=len)
    mid = (m.shape[1] - 1) / 2
    c = np.c_[c[:, 0] - mid, m.shape[0] - c[:, 1]]
    c = c[:-1]
    cross = [i for i in range(len(c)) if (c[i, 0] < 0) != (c[(i + 1) % len(c), 0] < 0)]
    if len(cross) < 2:
        raise ValueError('outline')
    top = max(cross, key=lambda i: c[i, 1])
    low = min(cross, key=lambda i: c[i, 1])
    walk = lambda s, t, d: c[[(s + d * k) % len(c) for k in range((t - s) * d % len(c) + 1)]]
    p = max((walk(top, low, 1), walk(top, low, -1)), key=lambda q: q[:, 0].mean())
    p = p[p[:, 0] >= -1].copy()
    p[:, 0] = p[:, 0].clip(0)
    p[0, 0] = p[-1, 0] = 0
    return (p - [0, p[:, 1].min()], float(np.ptp(p[:, 1])))

def simplify(p, tol):
    a, b = (p[0], p[-1])
    d = b - a
    r = abs(d[0] * (p[:, 1] - a[1]) - d[1] * (p[:, 0] - a[0])) / max(np.linalg.norm(d), 1e-09)
    i = int(r.argmax())
    if len(p) < 3 or r[i] <= tol:
        return np.array([a, b])
    return np.vstack([simplify(p[:i + 1], tol)[:-1], simplify(p[i:], tol)])

def armpit(p, height):
    """Deepest notch between the sleeve and the side of the body. Long sleeves may hang to the hem."""
    hull = np.sort(ConvexHull(p).vertices)
    best = (0, None)
    for i, j in zip(hull, hull[1:]):
        if j - i < 5 or p[i, 0] <= p[j, 0] * 0.95:
            continue
        a, d = (p[i], p[j] - p[i])
        q = p[i:j + 1]
        r = abs(d[0] * (q[:, 1] - a[1]) - d[1] * (q[:, 0] - a[0])) / np.linalg.norm(d)
        k = int(r.argmax())
        if r[k] > best[0] and q[k, 1] > 0.4 * height:
            best = (float(r[k]), int(i + k))
    return best[1] if best[0] > 0.05 * height else None

def landmarks(mask, upper=True):
    p, H = half(mask)
    a = armpit(p, H) if upper else None
    start = a or 0
    hem = start + int(np.argmax(p[start:, 0] - 1.2 * p[start:, 1]))
    out = dict(points=p, height=H, hem=p[hem], tip=None)
    if not upper:
        k = int(np.argmax(p[:hem, 1] + 0.35 * p[:hem, 0]))
        side = p[k:hem + 1]
        side = side[(side[:, 1] < side[0, 1] - 0.03 * H) | (np.arange(len(side)) == 0)].copy()
        if len(side) > 1:
            side[0, 0] = side[1, 0]
        out.update(waist=side[0], side=side)
        return out
    if a is None:
        s = int(np.argmax(p[:hem, 1] + p[:hem, 0]))
        S = p[s]
        a = s + int(np.argmin(abs(p[s:hem + 1, 1] - (S[1] - 0.95 * S[0]))))
        high = p[(p[:, 1] > 0.35 * H) & (p[:, 1] < p[a, 1])]
        if S[1] < 0.72 * H or (len(high) and high[:, 0].max() > 1.3 * p[a, 0]):
            raise ValueError('Unclear armhole')
    else:
        upper_part = p[:int(np.argmax(p[:a, 0])) + 1]
        s = int(np.argmin(abs(upper_part[:, 0] - 0.9 * p[a, 0])))
        S = p[s]
        arm = p[s:a + 1]
        root = (S + p[a]) / 2
        d = arm[np.argmax(np.linalg.norm(arm - root, axis=1))] - root
        for _ in range(3):
            d = d / np.linalg.norm(d)
            n = np.array([-d[1], d[0]])
            n *= np.sign(n[1]) or 1
            c = s + int(np.argmax(arm @ (d + 0.8 * n)))
            i = s + int(np.argmax(arm @ (d - 0.8 * n)))
            d = (p[c] + p[i]) / 2 - root
        out.update(tip=p[c], cuff=p[i])
    near = p[:s + 1][p[:s + 1, 0] < 0.62 * S[0]]
    N = near[int(near[:, 1].argmax())].copy()
    N[0] = np.clip(N[0], 0.24 * S[0], 0.6 * S[0])
    out.update(neck=N, dip=max(0.0, N[1] - p[0, 1]), shoulder=S, pit=p[a], side=p[a:hem + 1])
    return out

def curve(a, b, c1, c2):
    """GarmentCode cubic with controls relative to the edge."""
    z = lambda v: complex(*v)
    d = z(b) - z(a)
    return dict(type='cubic', params=[[((z(c) - z(a)) / d).real, ((z(c) - z(a)) / d).imag] for c in (c1, c2)])

def armhole(S, A):
    """Shallow control points, shared by body and sleeve so the seam always closes."""
    t = S[1] - A[1]
    x = min(S[0], A[0]) - 0.06 * t
    return (np.array([x, S[1] - 0.4 * t]), np.array([x - 0.01 * t, A[1] + 0.2 * t]))

def side_of(k):
    return k.replace('R', 'L', 1) if 'R' in k else k.replace('L', 'R', 1)

def cut(mask, category, sleeves=None, neck=None, width=None, length=None):
    """mask is a boolean front view. width is the flat chest (or waist) width in cm, length the full height."""
    upper = category != 'Skirt'
    L = landmarks(mask, upper)
    H = L['height']
    across = 2 * (L['pit'] if upper else L['waist'])[0]
    cm = (width or (39 if not upper else np.clip(72 * across / H, 52, 64) if category == 'Top' else 50)) / across
    tall = length / H if length else cm if width else min(cm, (78 if category == 'Top' else 125) / H)
    g = lambda v: np.asarray(v, float) * [cm, tall]
    if L['hem'][1] > 0.15 * H:
        raise ValueError('Unclear hem')
    if sleeves and L['tip'] is None:
        raise ValueError('No sleeve outline')
    arms = upper and L['tip'] is not None and (sleeves is not False)
    side = L['side']
    keep = side[:, 1] > L['hem'][1] + 0.03 * H
    keep[0] = True
    side = side[keep]
    full = np.vstack([side, [side[-1, 0], L['hem'][1]]])
    full[:, 1] = np.minimum.accumulate(full[:, 1])
    tol = 0.008 * H
    side = simplify(full, tol)
    while len(side) > 6:
        tol *= 1.4
        side = simplify(full, tol)
    side = g(side)
    hem = side[-1]
    mid = g(L['points'][-1])[1]
    if upper:
        N, S, A = (g(L['neck']), g(L['shoulder']), g(L['pit']))
        ah = armhole(S, A)
        N[0] = max(N[0], min(8.0, 0.6 * S[0]))
        N[1] = min(N[1], S[1] + 0.5 * (S[0] - N[0]))
    panels = {}
    stitches = []

    def sew(a, b):
        stitches.append([dict(panel=k, edge=i) for k, i in (a, b)])

    def body(name, front):
        V = []
        E = []
        names = {}

        def line(to, key=None, bend=None):
            V.append(list(map(float, to)))
            E.append(dict(endpoints=[len(V) - 2, len(V) - 1], **dict(curvature=bend) if bend else {}))
            if key:
                names[key] = len(E) - 1
        if upper:
            hw = N[0]
            dip = min(L['dip'] * tall, 0.8 * hw)
            depth = max(1.05 * hw, dip + 3) if front else max(dip, 1.5)
            if front and neck == 'v':
                depth = max(depth, 1.8 * hw)
            B = np.array([0, N[1] - depth])
            V.append(list(map(float, B)))
            if front and neck == 'v':
                line(N)
            elif front and neck == 'square':
                line([0.86 * hw, B[1]])
                line(N)
            else:
                line(N, bend=curve(B, N, [0.58 * hw, B[1]], [0.98 * hw, N[1] - 0.5 * depth]))
            line(S, 'shoulderR')
            line(A, 'armR', curve(S, A, *ah))
        else:
            V.append([0.0, float(side[0, 1])])
            line(side[0])
        for j, q in enumerate(side[1:]):
            line(q, f'sideR{j}')
        if abs(mid - hem[1]) > 0.02 * H * tall:
            low = np.array([0.0, mid])
            line(low, bend=curve(hem, low, [0.6 * hem[0], (hem[1] + 2 * mid) / 3], [0.3 * hem[0], mid]))
        else:
            line([0.0, hem[1]])
        n = len(E)
        last = len(V) - 1
        for i in range(last - 1, 0, -1):
            V.append([-V[i][0], V[i][1]])
        for i in range(n):
            old = E[n - 1 - i]
            new = dict(endpoints=[last + i, (last + i + 1) % len(V)])
            if 'curvature' in old:
                (a, b), (c, d) = old['curvature']['params']
                new['curvature'] = dict(type='cubic', params=[[1 - c, d], [1 - a, b]])
            E.append(new)
        names.update({side_of(k): 2 * n - 1 - i for k, i in list(names.items())})
        panels[name] = dict(vertices=V, edges=E, translation=[0.0, 0.0, 17.0 if front else -17.0], rotation=[0.0, 0.0 if front else 180.0, 0.0])
        return names
    f = body('front', True)
    b = body('back', False)
    for k in f:
        if k.startswith(('shoulder', 'side')):
            sew(('front', f[k]), ('back', b[side_of(k)]))
    if arms:
        C, I = (g(L['tip']), g(L['cuff']))
        u = (C - S) / np.linalg.norm(C - S)
        v = np.array([u[1], -u[0]])
        if (I - A) @ u < 3:
            I = A + 3 * u
        loc = lambda p: np.array([(p - S) @ u, (p - S) @ v])
        F = lambda p: np.array([p[0], -p[1]])
        a, i, c1, c2 = map(loc, (A, I, *ah))
        tip = np.array([np.linalg.norm(C - S), 0.0])
        i[1] = max(i[1], 13.0)
        R = np.linalg.norm(a)
        t = np.arcsin(min(0.94, max(a[1], i[1], 17.0) / R)) - np.arctan2(a[1], a[0])
        if t > 0:
            turn = np.array([[np.cos(t), -np.sin(t)], [np.sin(t), np.cos(t)]])
            a, c1, c2 = (turn @ a, turn @ c1, turn @ c2)
        i[0] = max(i[0], a[0] + 3)
        for name, s in (('sleeve_right', 1), ('sleeve_left', -1)):
            T = lambda q: np.array([s * q[1], -q[0]])
            V = [T(q) for q in (np.zeros(2), a, i, tip, F(i), F(a))]
            E = [dict(endpoints=[j, (j + 1) % 6]) for j in range(6)]
            E[0]['curvature'] = curve(V[0], V[1], T(c1), T(c2))
            E[5]['curvature'] = curve(V[5], V[0], T(F(c2)), T(F(c1)))
            panels[name] = dict(vertices=[q.tolist() for q in V], edges=E, fold=s, translation=[s * float(S[0]), float(S[1]), -3.0], rotation=[0.0, 0.0, s * max(-38.0, float(np.degrees(np.arctan2(u[1], u[0]))))])
            k = 'arm' + ('R' if s == 1 else 'L')
            sew((name, 5), ('front', f[k]))
            sew((name, 0), ('back', b[side_of(k)]))
            sew((name, 1), (name, 4))
    rise = 140 - N[1] if upper else 104 - side[0, 1]
    for q in panels.values():
        q['translation'][1] += float(rise)
    orient(panels, stitches)
    sewn = {(x['panel'], x['edge']) for r in stitches for x in r[:2]}
    for k, q in panels.items():
        for i, e in enumerate(q['edges']):
            if (k, i) not in sewn:
                e['opening'] = True
    return dict(pattern=dict(panels=panels, stitches=stitches), properties=dict(units_in_meter=100, curvature_coords='relative', normalized_edge_loops=True, normalize_panel_translation=False), evidence=dict(outline=dict(width_cm=round(float(across * cm), 1), length_cm=round(float(H * tall), 1), sleeves=bool(arms))))

def place(panel, uv, factor):
    """Flat pattern coordinates (mm) to the starting 3D pose. Folded sleeves wrap over the arm."""
    p = np.c_[np.asarray(uv, float), np.zeros(len(uv))]
    s = panel.get('fold')
    if s in (1, -1):
        p = np.c_[-s * p[:, 1], -abs(p[:, 0]), -120 * np.tanh(s * p[:, 0] / 40)]
    return Rotation.from_euler('xyz', panel.get('rotation', [0, 0, 0]), degrees=True).apply(p) + np.asarray(panel['translation'], float) * factor

def orient(panels, stitches):
    """Set each seam's direction from the starting pose: matching ends must meet."""
    from formcut.geometry import edges
    path = {k: edges(p, 10) for k, p in panels.items()}
    for r in stitches:
        a, b = [place(panels[x['panel']], path[x['panel']][x['edge']][[0, -1]], 10.0) for x in r[:2]]
        if np.linalg.norm(a - b, axis=1).sum() < np.linalg.norm(a - b[::-1], axis=1).sum():
            r.append('right_wrong')

def draft(mask, category, choice=None):
    """Outline pattern in the same format as the library drafts, or None when it does not apply."""
    from formcut.sewing import audit
    choice = choice or {}
    parts = choice.get('parts') or {}
    if category not in ('Top', 'Skirt', 'Top + skirt') or any((v for k, v in parts.items() if k not in ('Sleeves', 'Bodice', 'Skirt'))):
        return None
    try:
        d = cut(mask, category, parts.get('Sleeves'), choice.get('neck'), choice.get('width'), choice.get('length'))
        bad, gap = audit(d, [1] * len(d['pattern']['stitches']))
    except (ValueError, IndexError):
        return None
    if bad:
        return None
    e = d['evidence']
    e['structure'] = dict(category=category, parts=['Sleeves'] if e['outline']['sleeves'] else [], neck=choice.get('neck') or 'round' if category != 'Skirt' else None)
    e['sewing'] = dict(checked=True, max_gap_mm=round(gap, 3), gathered=0)
    return d
