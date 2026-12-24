"""Sampled boundary curves of a panel."""

import numpy as np
from svgpathtools import Arc, CubicBezier, QuadraticBezier

def edges(panel, factor):
    v = [complex(*x) for x in panel['vertices']]
    result = []
    for edge in panel['edges']:
        a, b = [v[i] for i in edge['endpoints']]
        c = edge.get('curvature')
        if not c:
            points = [a, b]
        else:
            if isinstance(c, list):
                c = dict(type='quadratic', params=[c])
            p = c['params']
            if c['type'] == 'circle':
                r, large, right = p
                curve = Arc(a, r * (1 + 1j), 0, large, right, b)
            else:
                ctrl = [a + complex(*z) * (b - a) for z in p]
                curve = {'quadratic': QuadraticBezier, 'cubic': CubicBezier}[c['type']](a, *ctrl, b)
            points = [curve.point(t) for t in np.linspace(0, 1, 49)]
        result.append(np.array([[z.real, z.imag] for z in points]) * factor)
    return result
