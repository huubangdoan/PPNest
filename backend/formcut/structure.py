"""Choose one coherent garment structure from known designs."""

import gzip
import json
from functools import lru_cache

import numpy as np
from scipy.special import expit

from formcut.geometry import edges
from formcut.pattern_model import assets, features, link, params, shape

necklines = ('round', 'v', 'square')

def neckline(panels, stitches):
    """Measured front neck shape: how much of its bounding box the cut-out fills."""
    sewn = {e for a, b, _ in stitches for e in (a, b)}
    found = set()
    for k in ('right_ftorso', 'left_ftorso'):
        if k not in panels:
            return None
        curves = edges(panels[k], 1)
        free = [c for i, c in enumerate(curves) if (k, i) not in sewn]
        top = max((c[:, 1].max() for c in free), default=0)
        cloud = np.vstack(curves)
        height = np.ptp(cloud[:, 1])
        if top < cloud[:, 1].max() - 0.12 * height:
            return None
        chain = [c for c in free if c[:, 1].max() > top - 0.01 * height]
        joined = True
        while joined:
            ends = np.vstack([c[[0, -1]] for c in chain])
            joined = [c for c in free if not any((c is x for x in chain)) and np.min(np.linalg.norm(ends[:, None] - c[[0, -1]], axis=2)) < 1e-06 and (c[:, 1].min() > cloud[:, 1].min() + 0.3 * height)]
            chain += joined
        pts = np.vstack(chain)
        w, h = np.ptp(pts, axis=0)
        if min(w, h) < 1:
            return None
        pts = pts[np.argsort(-pts[:, 1], kind='stable')]
        inner = cloud[:, 0].min() if abs(pts[-1, 0] - cloud[:, 0].min()) < abs(pts[-1, 0] - cloud[:, 0].max()) else cloud[:, 0].max()
        y = pts[:, 1]
        d = np.abs(pts[:, 0] - inner)
        fill = np.trapezoid(d[::-1], y[::-1]) / (d.max() * h)
        curved = any((len(c) > 2 for c in chain))
        found.add('v' if fill < 0.63 else 'round' if curved else 'square')
    return found.pop() if len(found) == 1 else None

def paired(panels):
    """Left and right pieces come in the same kinds with the same number of edges."""
    side = lambda a, b: sorted(((k.replace(a, ''), len(p['edges'])) for k, p in panels.items() if a in k and b not in k))
    return side('left', 'right') == side('right', 'left')

def flipped(x):
    """The same garment seen in a mirror. The two side views swap places."""
    return x[..., [0, 1, 3, 2], :, ::-1].copy()

def read(batch):
    """Pattern scores averaged over the outline and its mirror image, so one sleeve cannot vanish."""
    from formcut.pattern_model import forward
    names = params()[0]['groups'][0]
    n = len(names)
    swap = lambda k: k.replace('left', '#').replace('right', 'left').replace('#', 'right')
    order = [names.index(swap(k)) if swap(k) in names else i for i, k in enumerate(names)]
    out = []
    for (a, z), (b, _) in zip(forward(batch), forward(flipped(batch))):
        a = a.copy()
        a[:n] = (a[:n] + b[:n][order]) / 2
        out.append((a, z))
    return out

def mirror(mask):
    """Overlap of the front outline with its own mirror image."""
    m = mask > 0.5
    x = np.where(m.any(0))[0]
    if not len(x):
        return None
    m = m[:, x[0]:x[-1] + 1]
    return float((m & m[:, ::-1]).sum() / (m | m[:, ::-1]).sum())

@lru_cache(maxsize=1)
def designs():
    return json.loads(gzip.decompress((assets / 'designs.json.gz').read_bytes()))

@lru_cache(maxsize=1)
def library():
    ck, _ = params()
    names, schemas, pairs = ck['groups']
    at = [{v: i for i, v in enumerate(g)} for g in (names, schemas, pairs)]
    rows = []
    for gid in ck['ids']:
        r = designs()[gid]
        pat = r['pattern']
        panels = pat['panels']
        rows.append(dict(id=gid, category=r['category'], parts=set(r['parts']), layouts={k: shape(k, p) for k, p in panels.items()}, geometry={k: features(p) for k, p in panels.items()}, paired=paired(panels), neck=neckline(panels, [link(s) for s in pat['stitches']]), stitches=[link(s) for s in pat['stitches']]))
    P = np.zeros((len(rows), len(names)), 'f')
    S = np.zeros((len(rows), len(schemas)), 'f')
    L = np.zeros((len(rows), len(pairs)), 'f')
    for i, r in enumerate(rows):
        P[i, [at[0][k] for k in r['layouts']]] = 1
        S[i, [at[1][a] for a in r['layouts'].values()]] = 1
        L[i, [at[2][s] for s in r['stitches']]] = 1
    return (rows, P, S, L)

def rank(code, category=None, parts=None, prior=None, neck=None, seen=None, symmetry=None, ws=0.1, wl=0.05, wc=4.0, wp=1.0, wm=20.0):
    """Joint score of each complete layout. category/parts are explicit user corrections."""
    ck, _ = params()
    rows, P, S, L = library()
    logits = np.clip(code[0][:P.shape[1] + S.shape[1] + L.shape[1]], -9, 9)
    a, b = (P.shape[1], P.shape[1] + S.shape[1])
    score = P @ logits[:a] + ws * (S @ logits[a:b]) + wl * (L @ logits[b:])
    if prior:
        score = score + wc * np.array([np.log(max(prior.get(r['category'], 0), 0.001)) for r in rows])
    if seen:
        odds = {k: np.log(np.clip(v, 0.01, 0.99) / (1 - np.clip(v, 0.01, 0.99))) for k, v in seen.items()}
        score = score + wp * np.array([sum((v for k, v in odds.items() if k in r['parts'])) for r in rows])
    if symmetry is not None and symmetry >= 0.9:
        score = score - wm * np.array([not r['paired'] for r in rows])
    miss = np.array([sum(((k in r['parts']) != v for k, v in (parts or {}).items())) if not category or r['category'] == category else 99 for r in rows])
    if neck:
        miss = miss + np.array([r['neck'] != neck for r in rows])
    keep = miss == miss.min()
    return np.where(keep, score, -np.inf)

def check_choice(choice):
    if choice is None:
        return None
    rows, *_ = library()
    if not isinstance(choice, dict) or choice.get('category') not in {None, *(r['category'] for r in rows)}:
        raise ValueError('Invalid garment selection')
    parts = choice.get('parts') or {}
    if not isinstance(parts, dict) or any((k not in params_parts() or not isinstance(v, bool) for k, v in parts.items())):
        raise ValueError('Invalid garment selection')
    if choice.get('neck') not in (None, *necklines):
        raise ValueError('Invalid garment selection')
    size = {k: choice.get(k) for k in ('width', 'length')}
    for k, v in size.items():
        if v is not None and (isinstance(v, bool) or not isinstance(v, (int, float)) or (not 20 <= v <= (120 if k == 'width' else 180))):
            raise ValueError('Invalid garment selection')
    return dict(category=choice.get('category'), parts=parts, neck=choice.get('neck'), **size)

def params_parts():
    return {k for r in library()[0] for k in r['parts']}

@lru_cache(maxsize=None)
def ratios(index):
    """Intended length ratio per seam. Small drafting differences become exact matches, gathers stay."""
    r = library()[0][index]
    pat = designs()[r['id']]['pattern']
    L = {(k, i): float(np.linalg.norm(np.diff(c, axis=0), axis=1).sum()) for k, p in pat['panels'].items() for i, c in enumerate(edges(p, 1))}
    out = [L[a] / max(L[b], 1e-09) for a, b, _ in r['stitches']]
    return tuple((1.0 if abs(np.log(max(v, 1e-09))) < 0.05 else v for v in out))

def sewable(code, score, limit=40):
    """Best scoring layout whose every seam closes. Never returns a known bad draft while a sound one exists."""
    from formcut.sewing import audit
    first = None
    for index in np.argsort(-score, kind='stable')[:limit]:
        if not np.isfinite(score[index]):
            break
        for blend in (0.8, 0.4, 0.0):
            d = build(code, int(index), blend)
            try:
                bad, gap = audit(d, ratios(int(index)))
            except ValueError:
                continue
            first = first or (int(index), d)
            if not bad:
                d['evidence']['sewing'] = dict(checked=True, max_gap_mm=round(gap, 3), gathered=sum((v != 1 for v in ratios(int(index)))))
                return (int(index), d)
    return first

def build(code, index, blend=0.8):
    """blend=0 keeps the design's matching seam lengths. blend=1 uses independent panel estimates."""
    ck, _ = params()
    rows, *_ = library()
    r = rows[index]
    names, schemas, pairs = ck['groups']
    n = len(names)
    logits, z = code
    prob = expit(logits[:-2 * n])
    sizes = np.exp(logits[-2 * n:].reshape(n, 2).clip(-2.6, 2.6) * ck['sd'] + ck['mu'])
    panels = {}
    confidence = {}
    for k, a in r['layouts'].items():
        ix = names.index(k)
        size, geom = r['geometry'][k]
        size = np.exp(size)
        if blend:
            X, mean, W, lo, hi = ck['heads'][a]
            geom = (1 - blend) * geom + blend * np.clip(mean + np.exp(4 * (X @ z - 1)) @ W, lo, hi)
            size = size ** (1 - blend) * sizes[ix] ** blend
        ctrl = geom[6:].reshape(-1, 3, 2) * size
        v = ctrl[:, 0]
        E = []
        for i, (_, b, c) in enumerate(ctrl):
            j = (i + 1) % len(v)
            delta = complex(*v[j] - v[i])
            e = dict(endpoints=[i, j])
            if a[1][i] != 'line' and abs(delta) > 1e-06:
                rel = [complex(*pt - v[i]) / delta for pt in (b, c)]
                e['curvature'] = dict(type='cubic', params=[[u.real, u.imag] for u in rel])
            E.append(e)
        panels[k] = dict(vertices=v.tolist(), edges=E, translation=geom[:3].tolist(), rotation=geom[3:6].tolist())
        confidence[k] = [round(float(prob[ix]), 4), round(float(prob[n + schemas.index(a)]), 4)]
    sewn = {e for a, b, _ in r['stitches'] for e in (a, b)}
    for k, p in panels.items():
        for i, e in enumerate(p['edges']):
            if (k, i) not in sewn:
                e['opening'] = True
    at = {v: i for i, v in enumerate(pairs)}
    stitches = [[dict(panel=k, edge=i) for k, i in (a, b)] + (['right_wrong'] if flip else []) for a, b, flip in r['stitches']]
    seams = [round(float(prob[n + len(schemas) + at[s]]), 5) for s in r['stitches']]
    from formcut.sewing import match
    match(panels, stitches, ratios(index))
    return dict(pattern=dict(panels=panels, stitches=stitches), properties=dict(units_in_meter=100, curvature_coords='relative', normalized_edge_loops=True, normalize_panel_translation=False), evidence=dict(panel_and_schema=confidence, seams=seams, structure=dict(category=r['category'], parts=sorted(r['parts']), neck=r['neck'])))
