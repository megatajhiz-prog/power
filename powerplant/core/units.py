"""Unit conversion to the canonical units used inside the platform.

Linear units use a factor to the canonical unit; temperature and gauge
pressure also need an offset. Gauge pressures assume standard atmosphere
(101.325 kPa); pass `p_atm_kpa` when the site pressure is known.
"""
from __future__ import annotations

from typing import Dict, Tuple

STD_ATM_KPA = 101.325

# unit -> (dimension, factor to canonical, offset added after scaling)
# canonical: kW, kJ, kg/s, degC, kPa, m3/h, W/m2, kJ/kg ...
_LINEAR: Dict[str, Tuple[str, float, float]] = {
    # power
    "kW": ("power", 1.0, 0.0), "MW": ("power", 1000.0, 0.0), "W": ("power", 1e-3, 0.0),
    "hp": ("power", 0.745699872, 0.0), "kWp": ("power", 1.0, 0.0),
    # temperature (to degC)
    "degC": ("temp", 1.0, 0.0), "C": ("temp", 1.0, 0.0),
    "K": ("temp", 1.0, -273.15), "degF": ("temp", 5.0 / 9.0, -32.0 * 5.0 / 9.0),
    # absolute pressure (to kPa)
    "kPa": ("pres", 1.0, 0.0), "Pa": ("pres", 1e-3, 0.0), "MPa": ("pres", 1000.0, 0.0),
    "bar": ("pres", 100.0, 0.0), "mbar": ("pres", 0.1, 0.0), "atm": ("pres", 101.325, 0.0),
    "psi": ("pres", 6.894757, 0.0), "mmHg": ("pres", 0.133322, 0.0), "inHg": ("pres", 3.386389, 0.0),
    # pressure drop (to Pa)
    "Pa_dp": ("dp", 1.0, 0.0), "mbar_dp": ("dp", 100.0, 0.0), "mmH2O": ("dp", 9.80665, 0.0),
    "inH2O": ("dp", 249.0889, 0.0), "kPa_dp": ("dp", 1000.0, 0.0),
    # mass flow (to kg/s)
    "kg/s": ("mflow", 1.0, 0.0), "kg/h": ("mflow", 1 / 3600, 0.0), "t/h": ("mflow", 1000 / 3600, 0.0),
    "lb/h": ("mflow", 0.45359237 / 3600, 0.0), "klb/h": ("mflow", 453.59237 / 3600, 0.0),
    "kg/min": ("mflow", 1 / 60, 0.0),
    # volume flow (to m3/h)
    "m3/h": ("vflow", 1.0, 0.0), "m3/s": ("vflow", 3600.0, 0.0), "L/s": ("vflow", 3.6, 0.0),
    "gpm": ("vflow", 0.2271247, 0.0), "L/h": ("vflow", 1e-3, 0.0),
    # energy per mass (to kJ/kg)
    "kJ/kg": ("lhv", 1.0, 0.0), "MJ/kg": ("lhv", 1000.0, 0.0), "Btu/lb": ("lhv", 2.326, 0.0),
    "kcal/kg": ("lhv", 4.1868, 0.0),
    # irradiance
    "W/m2": ("irr", 1.0, 0.0), "kW/m2": ("irr", 1000.0, 0.0),
    # percentage / ratio
    "%": ("frac", 1.0, 0.0), "-": ("none", 1.0, 0.0),
}

# gauge pressure units: value (in kPa-equivalent) + atmosphere
_GAUGE = {"kPag": 1.0, "barg": 100.0, "psig": 6.894757, "MPag": 1000.0, "mbarg": 0.1}

_DIM_CANON = {"power": "kW", "temp": "degC", "pres": "kPa", "dp": "Pa", "mflow": "kg/s",
              "vflow": "m3/h", "lhv": "kJ/kg", "irr": "W/m2", "frac": "%", "none": "-"}


class UnitError(ValueError):
    pass


def convert(value: float, from_unit: str, p_atm_kpa: float = STD_ATM_KPA) -> float:
    """Convert `value` expressed in `from_unit` to the canonical unit of its dimension."""
    if from_unit in _GAUGE:
        return value * _GAUGE[from_unit] + p_atm_kpa
    try:
        _, k, off = _LINEAR[from_unit]
    except KeyError as e:
        raise UnitError(f"unknown unit '{from_unit}'") from e
    if from_unit == "K":
        return value - 273.15
    if from_unit == "degF":
        return (value - 32.0) * 5.0 / 9.0
    return value * k + off


def canonical_unit(from_unit: str) -> str:
    if from_unit in _GAUGE:
        return "kPa"
    try:
        return _DIM_CANON[_LINEAR[from_unit][0]]
    except KeyError as e:
        raise UnitError(f"unknown unit '{from_unit}'") from e


def known_units():
    return sorted(set(_LINEAR) | set(_GAUGE))
