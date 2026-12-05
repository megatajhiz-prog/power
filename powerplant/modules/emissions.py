"""Atmospheric emissions module - SRS section 8-A.

Methods (in order of preference, chosen per species automatically):
  cems            concentration x measured dry stack flow
  fuel_based      CO2 from carbon content, SO2 from sulfur content (mass balance)
  emission_factor user supplied factor per GJ of fuel

No regulatory limit and no GWP value is built in: both are user data
(`EmissionLimit`, `gwp` argument), because they depend on the permit and
on the reporting basis chosen by the site.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, List, Optional

import numpy as np
import pandas as pd

MOLAR_MASS = {"NOx": 46.006, "CO": 28.010, "SO2": 64.066, "NH3": 17.031}   # g/mol (NOx as NO2)
V_MOLAR_NORMAL = 22.414            # Nm3/kmol at 0 degC, 101.325 kPa
O2_AIR = 20.9
M_C, M_CO2, M_S, M_SO2 = 12.011, 44.0095, 32.06, 64.066

# F-factor: dry flue gas at stoichiometric conditions per energy of fuel [Nm3/GJ on HHV basis].
# Natural gas: 8710 dscf/MMBtu (US EPA Method 19) converted to 0 degC. Approximate; replace for other fuels.
FD_NM3_PER_GJ_HHV = {"natural_gas": 8710 * 0.0283168 / 1.055056 * (273.15 / 293.15)}
HHV_OVER_LHV = {"natural_gas": 1.108}


# ----------------------------------------------------------------- helpers
def ppm_to_mg_nm3(ppm, species: str):
    return ppm * MOLAR_MASS[species] / V_MOLAR_NORMAL


def wet_to_dry(c_wet, h2o_frac):
    """Convert a wet-basis concentration to dry basis; h2o_frac = volume fraction of water in the gas."""
    return c_wet / (1.0 - h2o_frac)


def o2_correct(c, o2_meas_pct, o2_ref_pct):
    """Correct a dry concentration to the reference O2: C_ref = C * (20.9 - O2ref) / (20.9 - O2meas)."""
    o2m = np.asarray(o2_meas_pct, dtype=float)
    if np.any(o2m >= O2_AIR):
        raise ValueError("measured O2 must be below 20.9 %")
    return c * (O2_AIR - o2_ref_pct) / (O2_AIR - o2m)


def stack_flow_from_fuel(m_fuel_kg_s, lhv_kj_kg, o2_pct, fuel: str = "natural_gas"):
    """Estimate dry stack flow (Nm3/h) by the F-factor method (use only if no CEMS flow meter)."""
    if fuel not in FD_NM3_PER_GJ_HHV:
        raise KeyError(f"no F-factor for fuel '{fuel}': supply stack_flow_nm3_h instead")
    q_gj_h_lhv = m_fuel_kg_s * lhv_kj_kg * 3600.0 / 1e6
    q_gj_h_hhv = q_gj_h_lhv * HHV_OVER_LHV[fuel]
    v_stoich = FD_NM3_PER_GJ_HHV[fuel] * q_gj_h_hhv
    return v_stoich * O2_AIR / (O2_AIR - np.asarray(o2_pct, dtype=float))


# ------------------------------------------------------------------- limits
@dataclass
class EmissionLimit:
    species: str
    value: float
    unit: str                      # 'mg/Nm3' | 'g/kWh' | 't/yr'
    ref_o2_pct: Optional[float] = None
    averaging: str = "hourly"
    standard_name: str = "user-defined"


@dataclass
class EmissionResult:
    table: pd.DataFrame            # one row per species
    co2_intensity_kg_mwh: float
    co2eq_intensity_kg_mwh: Optional[float]
    notes: List[str]
    diagnoses: List[Dict]


def _species_cols(df):
    m = {}
    for sp, col in (("NOx", "nox_ppm"), ("CO", "co_ppm"), ("SO2", "so2_ppm"), ("NH3", "nh3_slip_ppm")):
        if col in df and df[col].notna().any():
            m[sp] = col
    return m


def analyze(df: pd.DataFrame, limits: Optional[List[EmissionLimit]] = None, *, o2_col: str = "o2_stack_pct",
            ref_o2_pct: Optional[float] = None, fuel: str = "natural_gas", power_col: str = "p_el_kw",
            annual_hours: float = 8000.0, gwp: Optional[Dict[str, float]] = None,
            gas_is_wet: bool = False, h2o_frac: float = 0.0, flow_rel_u: float = 0.05,
            emission_factors_kg_gj: Optional[Dict[str, float]] = None) -> EmissionResult:
    """Analyse steady-state stack data of one combustion unit.

    `ref_o2_pct` is the reference O2 used to report concentrations and compare with limits that carry no own
    reference (or to override). `flow_rel_u` is the assumed relative 1-sigma uncertainty of the stack flow.
    """
    limits = limits or []
    notes: List[str] = []
    d = df.copy()
    p_kw = float(d[power_col].mean())
    n = len(d)
    e_kwh_h = p_kw                                         # kWh per hour
    cols = _species_cols(d)
    has_o2 = o2_col in d and d[o2_col].notna().any()
    if not has_o2 and cols:
        notes.append("no O2 measurement: concentrations cannot be corrected to the reference oxygen")

    # stack flow
    if "stack_flow_nm3_h" in d and d["stack_flow_nm3_h"].notna().any():
        flow = d["stack_flow_nm3_h"].astype(float)
        flow_method = "cems"
    elif has_o2 and {"fuel_flow_kg_s", "fuel_lhv_kj_kg"} <= set(d.columns):
        flow = pd.Series(stack_flow_from_fuel(d["fuel_flow_kg_s"], d["fuel_lhv_kj_kg"], d[o2_col], fuel), index=d.index)
        flow_method = "fuel_based"
        flow_rel_u = max(flow_rel_u, 0.10)
        notes.append("stack flow estimated by the F-factor method (approximate); install a flow meter for compliance reporting")
    else:
        flow, flow_method = None, None

    rows = []
    for sp, col in cols.items():
        c = d[col].astype(float)
        if gas_is_wet:
            c = wet_to_dry(c, h2o_frac)
        mgn = ppm_to_mg_nm3(c, sp)
        row = {"species": sp, "method": "cems" if flow_method else "n/a", "conc_meas_ppm": float(d[col].mean()),
               "conc_meas_mg_nm3": float(mgn.mean())}
        if has_o2 and ref_o2_pct is not None:
            row["conc_ref_mg_nm3"] = float(o2_correct(mgn, d[o2_col], ref_o2_pct).mean())
            row["ref_o2_pct"] = ref_o2_pct
        if flow is not None:
            kg_h = (mgn * flow / 1e6)
            row["mass_kg_h"] = float(kg_h.mean())
            row["specific_g_kwh"] = row["mass_kg_h"] * 1000.0 / e_kwh_h if e_kwh_h > 0 else np.nan
            row["annual_t"] = row["mass_kg_h"] * annual_hours / 1000.0
            rel_c = 0.0
            row["uncertainty_rel"] = math.sqrt(flow_rel_u ** 2 + rel_c ** 2)
        rows.append(row)

    # CO2 and SO2 from fuel (mass balance, independent of CEMS)
    if {"fuel_flow_kg_s"} <= set(d.columns):
        mf_h = float(d["fuel_flow_kg_s"].mean()) * 3600.0
        if "fuel_carbon_mass_frac" in d and d["fuel_carbon_mass_frac"].notna().any():
            kg_h = mf_h * float(d["fuel_carbon_mass_frac"].mean()) * M_CO2 / M_C
            rows.append({"species": "CO2", "method": "fuel_based", "mass_kg_h": kg_h,
                         "specific_g_kwh": kg_h * 1000.0 / e_kwh_h if e_kwh_h > 0 else np.nan,
                         "annual_t": kg_h * annual_hours / 1000.0, "uncertainty_rel": 0.02})
        elif emission_factors_kg_gj and "CO2" in emission_factors_kg_gj and "fuel_lhv_kj_kg" in d:
            gj_h = mf_h * float(d["fuel_lhv_kj_kg"].mean()) / 1e6
            kg_h = gj_h * emission_factors_kg_gj["CO2"]
            rows.append({"species": "CO2", "method": "emission_factor", "mass_kg_h": kg_h,
                         "specific_g_kwh": kg_h * 1000.0 / e_kwh_h if e_kwh_h > 0 else np.nan,
                         "annual_t": kg_h * annual_hours / 1000.0, "uncertainty_rel": 0.05})
        else:
            notes.append("CO2 not computed: provide fuel_carbon_mass_frac or an emission factor")
        if "fuel_sulfur_mass_frac" in d and d["fuel_sulfur_mass_frac"].notna().any() \
                and not any(r["species"] == "SO2" for r in rows):
            kg_h = mf_h * float(d["fuel_sulfur_mass_frac"].mean()) * M_SO2 / M_S
            rows.append({"species": "SO2", "method": "fuel_based", "mass_kg_h": kg_h,
                         "specific_g_kwh": kg_h * 1000.0 / e_kwh_h if e_kwh_h > 0 else np.nan,
                         "annual_t": kg_h * annual_hours / 1000.0, "uncertainty_rel": 0.10})
    if "fugitive_ch4_kg_h" in d and d["fugitive_ch4_kg_h"].notna().any():
        kg_h = float(d["fugitive_ch4_kg_h"].mean())
        rows.append({"species": "CH4", "method": "emission_factor", "mass_kg_h": kg_h,
                     "specific_g_kwh": kg_h * 1000.0 / e_kwh_h if e_kwh_h > 0 else np.nan,
                     "annual_t": kg_h * annual_hours / 1000.0, "uncertainty_rel": 0.5})

    tab = pd.DataFrame(rows)
    if tab.empty:
        raise ValueError("no emission data found (need stack concentrations and/or fuel data)")

    # compliance
    tab["limit"] = np.nan
    tab["limit_unit"] = None
    tab["compliance_ratio"] = np.nan
    tab["standard"] = None
    for lim in limits:
        idx = tab.index[tab["species"] == lim.species]
        if len(idx) == 0:
            continue
        i = idx[0]
        if lim.unit == "mg/Nm3":
            ref = lim.ref_o2_pct if lim.ref_o2_pct is not None else ref_o2_pct
            if has_o2 and ref is not None and lim.species in cols:
                c = ppm_to_mg_nm3(d[cols[lim.species]].astype(float), lim.species)
                val = float(o2_correct(c, d[o2_col], ref).mean())
            elif "conc_meas_mg_nm3" in tab and not np.isnan(tab.at[i, "conc_meas_mg_nm3"]):
                val = float(tab.at[i, "conc_meas_mg_nm3"])
                notes.append(f"{lim.species}: compared without O2 correction")
            else:
                continue
        elif lim.unit == "g/kWh":
            val = tab.at[i, "specific_g_kwh"]
        elif lim.unit == "t/yr":
            val = tab.at[i, "annual_t"]
        else:
            continue
        tab.at[i, "limit"] = lim.value
        tab.at[i, "limit_unit"] = lim.unit
        tab.at[i, "compliance_ratio"] = val / lim.value if lim.value else np.nan
        tab.at[i, "standard"] = lim.standard_name

    co2_row = tab[tab["species"] == "CO2"]
    co2_int = float(co2_row["specific_g_kwh"].iloc[0]) if len(co2_row) else float("nan")
    co2eq = None
    if gwp and len(co2_row):
        eq = float(co2_row["mass_kg_h"].iloc[0])
        for sp, g in gwp.items():
            r = tab[tab["species"] == sp]
            if len(r):
                eq += g * float(r["mass_kg_h"].iloc[0])
        co2eq = eq * 1000.0 / e_kwh_h if e_kwh_h > 0 else float("nan")
    elif not gwp:
        notes.append("CO2-equivalent not computed: pass the GWP values of the chosen assessment report")

    diag = diagnose(tab, d, cols, o2_col, has_o2)
    return EmissionResult(tab, co2_int, co2eq, notes, diag)


def pv_avoided_co2_t(e_ac_kwh: float, grid_ef_kg_kwh: float) -> float:
    return e_ac_kwh * grid_ef_kg_kwh / 1000.0


# ---------------------------------------------------------------- diagnosis
def diagnose(tab: pd.DataFrame, d: pd.DataFrame, cols: Dict[str, str], o2_col: str, has_o2: bool) -> List[Dict]:
    out: List[Dict] = []

    def row(sp):
        r = tab[tab["species"] == sp]
        return r.iloc[0] if len(r) else None

    def add(code, cause, evidence, actions, tradeoff=None):
        out.append({"code": code, "cause": cause, "evidence": evidence, "actions": actions, "tradeoff": tradeoff})

    r = row("NOx")
    if r is not None and r["compliance_ratio"] == r["compliance_ratio"] and r["compliance_ratio"] > 0.9:
        wi = float(d["nox_water_inj_kg_s"].mean()) if "nox_water_inj_kg_s" in d and d["nox_water_inj_kg_s"].notna().any() else 0.0
        add("EM-N01", "NOx at or above the limit" if r["compliance_ratio"] > 1 else "NOx close to the limit",
            f"NOx = {r['compliance_ratio']*100:.0f} % of limit",
            ["tune combustion / DLN fuel split", "lower flame temperature", "water or steam injection", "SCR"],
            "water/steam injection raises water use and heat rate; SCR adds pressure loss and ammonia" +
            (f" (water injection already {wi:.2f} kg/s)" if wi > 0 else ""))
    r = row("CO")
    if r is not None and has_o2:
        o2 = float(d[o2_col].mean())
        if r["compliance_ratio"] == r["compliance_ratio"] and r["compliance_ratio"] > 0.9:
            add("EM-C01", "CO at or above the limit (incomplete combustion)",
                f"CO = {r['compliance_ratio']*100:.0f} % of limit, O2 = {o2:.1f} %",
                ["check burner/air distribution", "adjust excess air", "inspect fuel nozzles"])
        elif o2 < 1.5 and r.get("conc_meas_ppm", 0) > 100:
            add("EM-C02", "Low O2 with elevated CO", f"O2 = {o2:.1f} %, CO = {r['conc_meas_ppm']:.0f} ppm",
                ["increase excess air", "check air register / FD fan"], "extra air increases stack loss (heat rate)")
    r = row("SO2")
    if r is not None and r["compliance_ratio"] == r["compliance_ratio"] and r["compliance_ratio"] > 0.9:
        add("EM-S01", "SO2 near/above limit (fuel sulfur)", f"SO2 = {r['compliance_ratio']*100:.0f} % of limit",
            ["change or blend fuel", "check fuel analysis", "flue-gas desulfurisation (long term)"])
    r = row("NH3")
    if r is not None and r.get("conc_meas_ppm", 0) > 5:
        add("EM-A01", "Ammonia slip from SCR", f"NH3 = {r['conc_meas_ppm']:.1f} ppm",
            ["tune ammonia injection grid", "check catalyst activity"])
    r = row("CH4")
    if r is not None and r["mass_kg_h"] > 0:
        add("EM-M01", "Methane fugitive / slip emission", f"{r['mass_kg_h']:.1f} kg/h (~{r['annual_t']:.0f} t/yr)",
            ["leak detection and repair programme", "check unburned fuel (DG, flare)"])
    return out
