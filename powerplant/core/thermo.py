"""Thermodynamic property core (ideal-gas model).

This is a self-contained fallback so the platform runs without external
property libraries. Molar cp polynomials are the common
cp = a + b*T + c*T^2 + d*T^3 form (T in K, kJ/kmol.K), valid roughly
250-1500 K. Accuracy vs. real-gas tables: < 0.5 % for cp of air and lean
combustion gas, which is adequate for field performance monitoring but NOT
for acceptance testing. Steam/water properties are NOT provided here:
use CoolProp or IAPWS-IF97 (see `props_water` hook) for the ST/HRSG modules.

The `Gas` interface is deliberately small so that a CoolProp-backed class
can be dropped in later without touching the performance modules.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict

from scipy.optimize import brentq

R_UNIV = 8.314462618  # kJ/kmol.K
T_REF = 298.15

# species: (molar mass kg/kmol, a, b, c, d)
_SPECIES = {
    "N2": (28.013, 28.90, -0.1571e-2, 0.8081e-5, -2.873e-9),
    "O2": (31.999, 25.48, 1.520e-2, -0.7155e-5, 1.312e-9),
    "CO2": (44.010, 22.26, 5.981e-2, -3.501e-5, 7.469e-9),
    "H2O": (18.015, 32.24, 0.1923e-2, 1.055e-5, -3.595e-9),
    "Ar": (39.948, 20.786, 0.0, 0.0, 0.0),
}

AIR_DRY = {"N2": 0.7808 / 0.9998 * 0.99, "O2": 0.2095 / 0.9998 * 0.99, "Ar": 0.0093 / 0.9998 * 0.99, "CO2": 0.0003 / 0.9998 * 0.99}
# normalise to exactly 1
_s = sum(AIR_DRY.values())
AIR_DRY = {k: v / _s for k, v in AIR_DRY.items()}

# typical lean natural-gas GT exhaust (mole fractions)
GT_EXHAUST = {"N2": 0.752, "O2": 0.130, "CO2": 0.034, "H2O": 0.080, "Ar": 0.004}


@dataclass(frozen=True)
class Gas:
    """Ideal-gas mixture defined by mole fractions."""
    x: Dict[str, float]

    def __post_init__(self):
        s = sum(self.x.values())
        if abs(s - 1.0) > 1e-3:
            raise ValueError(f"mole fractions sum to {s:.4f}, expected 1")

    @property
    def molar_mass(self) -> float:
        return sum(f * _SPECIES[k][0] for k, f in self.x.items())

    @property
    def R(self) -> float:  # kJ/kg.K
        return R_UNIV / self.molar_mass

    def _coef(self):
        a = sum(f * _SPECIES[k][1] for k, f in self.x.items())
        b = sum(f * _SPECIES[k][2] for k, f in self.x.items())
        c = sum(f * _SPECIES[k][3] for k, f in self.x.items())
        d = sum(f * _SPECIES[k][4] for k, f in self.x.items())
        return a, b, c, d

    def cp(self, t_c: float) -> float:
        """Specific heat at constant pressure, kJ/kg.K, T in degC."""
        T = t_c + 273.15
        a, b, c, d = self._coef()
        return (a + b * T + c * T * T + d * T ** 3) / self.molar_mass

    def h(self, t_c: float) -> float:
        """Specific enthalpy relative to 25 degC, kJ/kg."""
        T = t_c + 273.15
        a, b, c, d = self._coef()
        def F(t):
            return a * t + b * t ** 2 / 2 + c * t ** 3 / 3 + d * t ** 4 / 4
        return (F(T) - F(T_REF)) / self.molar_mass

    def s0(self, t_c: float) -> float:
        """Temperature part of entropy (reference 25 degC), kJ/kg.K."""
        T = t_c + 273.15
        a, b, c, d = self._coef()
        def G(t):
            return a * math.log(t) + b * t + c * t ** 2 / 2 + d * t ** 3 / 3
        return (G(T) - G(T_REF)) / self.molar_mass

    def t_isentropic(self, t1_c: float, pressure_ratio: float) -> float:
        """Outlet temperature (degC) after an isentropic change from t1 by pressure ratio p2/p1."""
        target = self.s0(t1_c) + self.R * math.log(pressure_ratio)
        lo, hi = -100.0, 2500.0
        return brentq(lambda t: self.s0(t) - target, lo, hi, xtol=1e-9)

    def gamma(self, t_c: float) -> float:
        cp = self.cp(t_c)
        return cp / (cp - self.R)


AIR = Gas(AIR_DRY)
EXHAUST = Gas(GT_EXHAUST)


def wet_bulb_c(t_c: float, rh_pct: float) -> float:
    """Stull (2011) wet-bulb approximation, valid for RH 5-99 %, T -20..50 degC (error < 1 K)."""
    rh = max(5.0, min(99.0, rh_pct))
    return (t_c * math.atan(0.151977 * math.sqrt(rh + 8.313659))
            + math.atan(t_c + rh) - math.atan(rh - 1.676331)
            + 0.00391838 * rh ** 1.5 * math.atan(0.023101 * rh) - 4.686035)


def compressor_efficiency(t_in_c: float, t_out_c: float, p_in_kpa: float, p_out_kpa: float, gas: Gas = AIR) -> float:
    """Isentropic efficiency (0-1) of a compressor."""
    if p_out_kpa <= p_in_kpa:
        raise ValueError("compressor discharge pressure must exceed inlet pressure")
    t2s = gas.t_isentropic(t_in_c, p_out_kpa / p_in_kpa)
    return (gas.h(t2s) - gas.h(t_in_c)) / (gas.h(t_out_c) - gas.h(t_in_c))


def expander_efficiency(t_in_c: float, t_out_c: float, p_in_kpa: float, p_out_kpa: float, gas: Gas) -> float:
    """Isentropic efficiency (0-1) of an expander/turbine."""
    if p_in_kpa <= p_out_kpa:
        raise ValueError("expander inlet pressure must exceed outlet pressure")
    t2s = gas.t_isentropic(t_in_c, p_out_kpa / p_in_kpa)
    return (gas.h(t_in_c) - gas.h(t_out_c)) / (gas.h(t_in_c) - gas.h(t2s))


# ---- steam / water hook -----------------------------------------------------
def props_water():  # pragma: no cover - optional dependency
    """Return a CoolProp-like module for water/steam, or raise a clear error."""
    try:
        import CoolProp.CoolProp as CP  # type: ignore
        return CP
    except Exception as e:  # noqa: BLE001
        raise RuntimeError(
            "Steam/water properties need CoolProp (pip install CoolProp) or an IAPWS-IF97 "
            "implementation; the built-in ideal-gas core covers gases only.") from e
