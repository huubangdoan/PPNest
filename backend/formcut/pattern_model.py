"""Garment outline to sewing pattern scores."""

from functools import lru_cache
from pathlib import Path

import numpy as np
import torch
from PIL import Image, ImageOps
from torch import nn

from formcut.geometry import edges

assets = Path(__file__).parent / "assets"

views = ['front', 'back', 'left', 'right']

def encode(im):
    a = np.array(ImageOps.exif_transpose(im).convert('L'))
    bg = np.median(np.r_[a[0], a[-1], a[:, 0], a[:, -1]])
    mask = np.abs(a.astype(float) - bg) > 65
    y, x = np.where(mask)
    if len(x) < 40:
        raise ValueError('Use one garment on a plain contrasting background')
    m = Image.fromarray(mask[y.min():y.max() + 1, x.min():x.max() + 1].astype('uint8') * 255)
    w = round(56 * m.width / m.height)
    h = max(1, round(56 * min(1, 80 / max(w, 1))))
    w = max(1, min(80, w))
    frame = Image.new('L', (80, 56))
    frame.paste(m.resize((w, h), Image.Resampling.BOX), ((80 - w) // 2, (56 - h) // 2))
    return np.asarray(frame, dtype='f') / 255

def pack(ims):
    return np.stack([encode(im) if im else np.zeros((56, 80), 'f') for im in ims])

def net(n):
    layers = []
    c = 4
    for w in [16, 32, 48]:
        layers.extend([nn.Conv2d(c, w, 3, padding=1, bias=False), nn.BatchNorm2d(w), nn.SiLU(), nn.MaxPool2d(2)])
        c = w
    return nn.Sequential(*layers, nn.Flatten(), nn.Linear(48 * 7 * 10, 256), nn.BatchNorm1d(256), nn.SiLU(), nn.Dropout(0.18), nn.Linear(256, n))

def link(row):
    return (*sorted(((x['panel'], x['edge']) for x in row[:2])), len(row) > 2)

def shape(name, p):
    return (name, tuple((e.get('curvature', {}).get('type', 'line') for e in p['edges'])))

def features(p):
    curves = edges(p, 1)
    cloud = np.vstack(curves)
    size = np.ptp(cloud, axis=0)
    coords = []
    for a in curves:
        t = np.linspace(0, 1, len(a))[:, None]
        u = 1 - t
        if len(a) == 2:
            b, c = ((a[0] * 2 + a[1]) / 3, (a[0] + 2 * a[1]) / 3)
        else:
            b, c = np.linalg.lstsq(np.hstack([3 * t * u * u, 3 * t * t * u]), a - a[0] * u ** 3 - a[-1] * t ** 3, rcond=None)[0]
        coords.extend([a[0], b, c])
    return (np.log(size), np.r_[p['translation'], p['rotation'], (np.array(coords) / size).ravel()])

@lru_cache
def params():
    ck = torch.load(assets / 'pattern.pt', map_location='cpu', weights_only=False)
    names, schemas, pairs = ck['groups']
    net11 = net(len(names) * 3 + len(schemas) + len(pairs))
    net11.load_state_dict(ck['model'])
    net11.eval()
    return (ck, net11)

@torch.no_grad()
def forward(batch):
    ck, model = params()
    z = model[:-2](torch.tensor(batch))
    out = model[-1](z).numpy()
    z = nn.functional.normalize(z).numpy()
    return list(zip(out, z))

def flat(d):
    return [(k, np.vstack([a[:-1] for a in edges(p, 1000 / d['properties']['units_in_meter'])])) for k, p in d['pattern']['panels'].items()]
