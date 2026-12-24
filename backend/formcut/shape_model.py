"""Garment category and parts from the outline alone."""

import numpy as np
import torch
from torch import nn

def network(n):
    return nn.Sequential(nn.Conv2d(4, 16, 5, 2, 2), nn.BatchNorm2d(16), nn.ReLU(), nn.Conv2d(16, 32, 3, 1, 1), nn.BatchNorm2d(32), nn.ReLU(), nn.MaxPool2d(2), nn.Conv2d(32, 48, 3, 1, 1), nn.BatchNorm2d(48), nn.ReLU(), nn.MaxPool2d(2), nn.Flatten(), nn.Linear(1200, 96), nn.ReLU(), nn.Dropout(0.25), nn.Linear(96, n))

def small(masks):
    """Outline masks from the pattern encoder, padded to the 40 x 40 classifier input."""
    x = torch.as_tensor(np.asarray(masks), dtype=torch.float32)
    return nn.functional.interpolate(nn.functional.pad(x, (0, 0, 12, 12)), (40, 40), mode='area')
