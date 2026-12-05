"""Pieces shared by several unit modules."""
from __future__ import annotations

from dataclasses import dataclass

import numpy as np


@dataclass
class Prices:
    fuel_per_gj: float = 1.0
    electricity_per_kwh: float = 1.0
    water_per_m3: float = 1.0
    co2_kg_per_gj: float = 56.1          # natural gas default
    annual_hours: float = 8000.0         # operating hours used to annualise


@dataclass
class PartLoadCurve:
    """Heat-rate multiplier versus load fraction (1.0 at full load). Linear interpolation."""
    load: np.ndarray
    factor: np.ndarray
    source: str = "generic"

    def __call__(self, load):
        return np.interp(load, self.load, self.factor)
