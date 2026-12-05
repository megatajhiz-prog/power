"""Water and steam properties from IAPWS-IF97 (regions 1, 2 and the saturation line).

Implemented from the standard's basic equations and verified in tests against the
verification values published in the standard (IAPWS-IF97 tables 5, 15, 35).

Scope (anything else raises `SteamRangeError`, never a silent wrong number):
  * region 1  compressed liquid      273.15-623.15 K, p up to 100 MPa (and p >= psat)
  * region 2  superheated vapour     up to 1073.15 K for p <= 100 MPa, above the B23 line
  * region 4  saturation             273.15-647.096 K
  * NOT implemented: region 3 (near-critical, T < B23 line and p > 16.53 MPa) and region 5.

Units at the public interface: p in kPa (absolute), T in degC, h in kJ/kg, s in kJ/kg.K, v in m3/kg.
"""
from __future__ import annotations

import math
from typing import Tuple

from scipy.optimize import brentq

R = 0.461526            # kJ/kg.K
T_CRIT_K = 647.096
P_CRIT_MPA = 22.064
K0 = 273.15


class SteamRangeError(ValueError):
    pass


# ---------------------------------------------------------------- region 1
_R1 = [  # I, J, n
    (0, -2, 0.14632971213167), (0, -1, -0.84548187169114), (0, 0, -0.37563603672040e1),
    (0, 1, 0.33855169168385e1), (0, 2, -0.95791963387872), (0, 3, 0.15772038513228),
    (0, 4, -0.16616417199501e-1), (0, 5, 0.81214629983568e-3), (1, -9, 0.28319080123804e-3),
    (1, -7, -0.60706301565874e-3), (1, -1, -0.18990068218419e-1), (1, 0, -0.32529748770505e-1),
    (1, 1, -0.21841717175414e-1), (1, 3, -0.52838357969930e-4), (2, -3, -0.47184321073267e-3),
    (2, 0, -0.30001780793026e-3), (2, 1, 0.47661393906987e-4), (2, 3, -0.44141845330846e-5),
    (2, 17, -0.72694996297594e-15), (3, -4, -0.31679644845054e-4), (3, 0, -0.28270797985312e-5),
    (3, 6, -0.85205128120103e-9), (4, -5, -0.22425281908000e-5), (4, -2, -0.65171222895601e-6),
    (4, 10, -0.14341729937924e-12), (5, -8, -0.40516996860117e-6), (8, -11, -0.12734301741641e-8),
    (8, -6, -0.17424871230634e-9), (21, -29, -0.68762131295531e-18), (23, -31, 0.14478307828521e-19),
    (29, -38, 0.26335781662795e-22), (30, -39, -0.11947622640071e-22), (31, -40, 0.18228094581404e-23),
    (32, -41, -0.93537087292458e-25),
]


def _r1(T: float, p_mpa: float):
    pi, tau = p_mpa / 16.53, 1386.0 / T
    g = gp = gt = 0.0
    for i, j, n in _R1:
        a, b = 7.1 - pi, tau - 1.222
        g += n * a ** i * b ** j
        gp += -n * i * a ** (i - 1) * b ** j if i else 0.0
        gt += n * j * a ** i * b ** (j - 1)
    v = R * T / (p_mpa * 1000.0) * pi * gp          # m3/kg  (p in kPa)
    h = R * T * tau * gt
    s = R * (tau * gt - g)
    return v, h, s


# ---------------------------------------------------------------- region 2
_R2_IDEAL = [(0, -0.96927686500217e1), (1, 0.10086655968018e2), (-5, -0.56087911283020e-2),
             (-4, 0.71452738081455e-1), (-3, -0.40710498223928), (-2, 0.14240819171444e1),
             (-1, -0.43839511319450e1), (2, -0.28408632460772), (3, 0.21268463753307e-1)]
_R2_RES = [
    (1, 0, -0.17731742473213e-2), (1, 1, -0.17834862292358e-1), (1, 2, -0.45996013696365e-1),
    (1, 3, -0.57581259083432e-1), (1, 6, -0.50325278727930e-1), (2, 1, -0.33032641670203e-4),
    (2, 2, -0.18948987516315e-3), (2, 4, -0.39392777243355e-2), (2, 7, -0.43797295650573e-1),
    (2, 36, -0.26674547914087e-4), (3, 0, 0.20481737692309e-7), (3, 1, 0.43870667284435e-6),
    (3, 3, -0.32277677238570e-4), (3, 6, -0.15033924542148e-2), (3, 35, -0.40668253562649e-1),
    (4, 1, -0.78847309559367e-9), (4, 2, 0.12790717852285e-7), (4, 3, 0.48225372718507e-6),
    (5, 7, 0.22922076337661e-5), (6, 3, -0.16714766451061e-10), (6, 16, -0.21171472321355e-2),
    (6, 35, -0.23895741934104e2), (7, 0, -0.59059564324270e-17), (7, 11, -0.12621808899101e-5),
    (7, 25, -0.38946842435739e-1), (8, 8, 0.11256211360459e-10), (8, 36, -0.82311340897998e1),
    (9, 13, 0.19809712802088e-7), (10, 4, 0.10406965210174e-18), (10, 10, -0.10234747095929e-12),
    (10, 14, -0.10018179379511e-8), (16, 29, -0.80882908646985e-10), (16, 50, 0.10693031879409),
    (18, 57, -0.33662250574171), (20, 20, 0.89185845355421e-24), (20, 35, 0.30629316876232e-12),
    (20, 48, -0.42002467698208e-5), (21, 21, -0.59056029685639e-25), (22, 53, 0.37826947613457e-5),
    (23, 39, -0.12768608934681e-14), (24, 26, 0.73087610595061e-28), (24, 40, 0.55414715350778e-16),
    (24, 58, -0.94369707241210e-6),
]


def _r2(T: float, p_mpa: float):
    pi, tau = p_mpa, 540.0 / T
    g0 = math.log(pi) + sum(n * tau ** j for j, n in _R2_IDEAL)
    g0t = sum(n * j * tau ** (j - 1) for j, n in _R2_IDEAL)
    gr = grp = grt = 0.0
    for i, j, n in _R2_RES:
        b = tau - 0.5
        gr += n * pi ** i * b ** j
        grp += n * i * pi ** (i - 1) * b ** j
        grt += n * j * pi ** i * b ** (j - 1)
    v = R * T / (p_mpa * 1000.0) * pi * (1.0 / pi + grp)
    h = R * T * tau * (g0t + grt)
    s = R * (tau * (g0t + grt) - (g0 + gr))
    return v, h, s


# ---------------------------------------------------------------- saturation (region 4)
_N4 = [0.11670521452767e4, -0.72421316703206e6, -0.17073846940092e2, 0.12020824702470e5,
       -0.32325550322333e7, 0.14915108613530e2, -0.48232657361591e4, 0.40511340542057e6,
       -0.23855557567849, 0.65017534844798e3]


def psat_mpa(T: float) -> float:
    if not (273.15 <= T <= T_CRIT_K):
        raise SteamRangeError(f"saturation pressure only defined for 273.15-647.096 K, got {T:.2f} K")
    n = _N4
    th = T + n[8] / (T - n[9])
    A = th * th + n[0] * th + n[1]
    B = n[2] * th * th + n[3] * th + n[4]
    C = n[5] * th * th + n[6] * th + n[7]
    return (2 * C / (-B + math.sqrt(B * B - 4 * A * C))) ** 4


def tsat_k(p_mpa: float) -> float:
    if not (611.213e-6 <= p_mpa <= P_CRIT_MPA):
        raise SteamRangeError(f"saturation temperature only defined for 0.000611-22.064 MPa, got {p_mpa} MPa")
    n = _N4
    b = p_mpa ** 0.25
    E = b * b + n[2] * b + n[5]
    F = n[0] * b * b + n[3] * b + n[6]
    G = n[1] * b * b + n[4] * b + n[7]
    D = 2 * G / (-F - math.sqrt(F * F - 4 * E * G))
    return 0.5 * (n[9] + D - math.sqrt((n[9] + D) ** 2 - 4 * (n[8] + n[9] * D)))


def _p_b23_mpa(T: float) -> float:
    return 0.34805185628969e3 - 0.11671859879975e1 * T + 0.10192970039326e-2 * T * T


# ---------------------------------------------------------------- region selection and public API
def _region(T: float, p_mpa: float) -> int:
    if not (273.15 <= T <= 1073.15) or not (0 < p_mpa <= 100.0):
        raise SteamRangeError(f"outside IF97 range: T={T - K0:.1f} degC, p={p_mpa * 1000:.1f} kPa")
    if T <= 623.15:
        ps = psat_mpa(T)
        if p_mpa > ps * (1 + 1e-9):
            return 1
        return 2
    if T <= 863.15:
        if p_mpa > _p_b23_mpa(T):
            raise SteamRangeError("state lies in region 3 (near-critical), which is not implemented")
        return 2
    if p_mpa > 100.0:
        raise SteamRangeError("outside IF97 range")
    return 2


def _props(t_c: float, p_kpa: float) -> Tuple[float, float, float]:
    T, p = t_c + K0, p_kpa / 1000.0
    reg = _region(T, p)
    return _r1(T, p) if reg == 1 else _r2(T, p)


def v_pt(p_kpa: float, t_c: float) -> float:
    return _props(t_c, p_kpa)[0]


def h_pt(p_kpa: float, t_c: float) -> float:
    return _props(t_c, p_kpa)[1]


def s_pt(p_kpa: float, t_c: float) -> float:
    return _props(t_c, p_kpa)[2]


def tsat_c(p_kpa: float) -> float:
    return tsat_k(p_kpa / 1000.0) - K0


def psat_kpa(t_c: float) -> float:
    return psat_mpa(t_c + K0) * 1000.0


def sat_props(p_kpa: float) -> dict:
    """Saturated liquid (f) and vapour (g) properties at pressure p."""
    t = tsat_k(p_kpa / 1000.0)
    p = p_kpa / 1000.0
    vf, hf, sf = _r1(t, p)
    vg, hg, sg = _r2(t, p)
    return {"t_c": t - K0, "vf": vf, "hf": hf, "sf": sf, "vg": vg, "hg": hg, "sg": sg, "hfg": hg - hf}


def quality_from_hp(p_kpa: float, h: float) -> float:
    sp = sat_props(p_kpa)
    return (h - sp["hf"]) / sp["hfg"]


def quality_from_sp(p_kpa: float, s: float) -> float:
    sp = sat_props(p_kpa)
    return (s - sp["sf"]) / (sp["sg"] - sp["sf"])


def h_sat_liquid(p_kpa: float) -> float:
    return sat_props(p_kpa)["hf"]


def h_ps(p_kpa: float, s: float) -> Tuple[float, float, float]:
    """Specific enthalpy at pressure p and entropy s.

    Returns (h, t_c, quality) where quality is 1.0 for superheated vapour, 0.0 for compressed liquid,
    and between 0 and 1 inside the wet region.
    """
    if p_kpa < 0.611213:
        raise SteamRangeError("pressure below the triple point")
    if p_kpa < P_CRIT_MPA * 1000.0:
        sp = sat_props(p_kpa)
        if sp["sf"] <= s <= sp["sg"]:
            x = (s - sp["sf"]) / (sp["sg"] - sp["sf"])
            return sp["hf"] + x * sp["hfg"], sp["t_c"], x
        if s > sp["sg"]:
            lo, hi = sp["t_c"], 800.0
            t = brentq(lambda tc: s_pt(p_kpa, tc) - s, lo + 1e-9, hi, xtol=1e-10)
            return h_pt(p_kpa, t), t, 1.0
        lo, hi = 0.01, sp["t_c"]
        t = brentq(lambda tc: s_pt(p_kpa, tc) - s, lo, hi - 1e-9, xtol=1e-10)
        return h_pt(p_kpa, t), t, 0.0
    t = brentq(lambda tc: s_pt(p_kpa, tc) - s, 0.01, 800.0, xtol=1e-10)
    return h_pt(p_kpa, t), t, 1.0


def isentropic_h(p_in_kpa: float, t_in_c: float, p_out_kpa: float) -> Tuple[float, float]:
    """Isentropic expansion from (p_in, t_in) to p_out. Returns (h_out_s, quality_out_s)."""
    h, _, x = h_ps(p_out_kpa, s_pt(p_in_kpa, t_in_c))
    return h, x


def h_liquid_approx(t_c: float, p_kpa: float) -> float:
    """Compressed-liquid enthalpy (uses region 1 directly)."""
    return h_pt(p_kpa, t_c)
