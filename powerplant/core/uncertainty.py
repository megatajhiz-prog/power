"""First-order (Taylor) propagation of measurement uncertainty through any scalar function (SRS 9.4).

    u_Y = sqrt( sum_i ( dY/dx_i * u_i )^2 )

Derivatives are central finite differences, so the performance function can be used as-is.
Inputs are treated as independent. Return value is the combined 1-sigma uncertainty; multiply by k=2 for ~95 %.
"""
from __future__ import annotations

from typing import Callable, Dict, Mapping, Tuple


def propagate(fn: Callable[..., float], values: Mapping[str, float], sigmas: Mapping[str, float],
              rel_step: float = 1e-4) -> Tuple[float, Dict[str, float]]:
    """Return (u_Y, contributions) where contributions[name] = |dY/dx| * u_x (same unit as Y).

    `fn(**values)` must accept every key of `values`. Names missing from `sigmas` (or with sigma None) contribute 0.
    """
    contrib: Dict[str, float] = {}
    for k, u in sigmas.items():
        if u is None or k not in values or u == 0:
            continue
        x = float(values[k])
        h = max(abs(x) * rel_step, 1e-9)
        hi = dict(values); hi[k] = x + h
        lo = dict(values); lo[k] = x - h
        d = (fn(**hi) - fn(**lo)) / (2 * h)
        contrib[k] = abs(d) * float(u)
    total = sum(c * c for c in contrib.values()) ** 0.5
    return total, dict(sorted(contrib.items(), key=lambda kv: -kv[1]))
