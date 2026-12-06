"""Site water balance module - SRS section 12.

Closes the water balance of a power station over a period from metered volumes and reports:
  * every outflow grouped as consumptive use, discharge, known leakage and storage change
  * unaccounted water (= intake - everything accounted) with its measurement uncertainty; a closure error is only
    flagged when it is larger than the uncertainty of the meters (RSS, k = 2)
  * specific intake, consumption and discharge per MWh, internal recycling ratio
  * cooling-tower cycles of concentration from the flows (COC = make-up/(blowdown + drift)), salt-balance check with TDS,
    and the thermodynamic evaporation check from the rejected heat (latent share is a generic assumption)
  * savings from a higher COC target (reuses `effluent.coc_upgrade_effect`; scaling/corrosion limits are NOT checked)
  * gap to a user benchmark for the specific intake, costed with the water price
  * a row that fits the `water_balance` table of db/schema.sql (`to_db_row`)

No benchmark and no COC target is built in: they depend on the site and are supplied by the user.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Dict, List, Optional

import pandas as pd

from .common import Prices
from .effluent import coc_consistency, coc_upgrade_effect

WB_ASSUMPTIONS = [
    "all volumes are in m3 for the same period and come from meters; a missing flow is treated as zero (list it in 'unmetered')",
    "meter uncertainty: ref.u_rel per flow, default 2 % (k = 2 on the relative value), errors independent (RSS)",
    "COC from flows: COC = (E + D + B)/(B + D) for a cooling tower with evaporation E, drift D, blowdown B",
    "evaporation check: E_expected = latent share x rejected heat / latent heat of water (2430 kJ/kg)",
    "a COC increase is not checked against scaling, corrosion or biological limits of the cooling circuit",
]
CONSUMPTIVE = ["evap_m3", "drift_m3", "steam_loss_m3", "process_consumed_m3", "fogging_m3", "nox_injection_m3"]
DISCHARGE = ["ct_blowdown_m3", "boiler_blowdown_m3", "demin_reject_m3", "wash_m3", "pv_wash_m3", "domestic_m3", "discharge_other_m3"]
OTHER_OUT = ["leak_m3", "storage_delta_m3"]
LABELS = {
    "evap_m3": "Cooling-tower evaporation", "drift_m3": "Cooling-tower drift", "steam_loss_m3": "Steam/condensate losses (vent, leaks to atmosphere)",
    "process_consumed_m3": "Process consumption", "fogging_m3": "Inlet fogging / evaporative cooling", "nox_injection_m3": "NOx water/steam injection",
    "ct_blowdown_m3": "Cooling-tower blowdown", "boiler_blowdown_m3": "Boiler blowdown", "demin_reject_m3": "Demin regeneration / RO reject",
    "wash_m3": "Equipment wash water", "pv_wash_m3": "PV panel washing", "domestic_m3": "Domestic / sanitary", "discharge_other_m3": "Other discharge",
    "leak_m3": "Known leakage", "storage_delta_m3": "Storage change (+ = stored)",
}


@dataclass
class SiteWater:
    intake_m3: float                              # metered total intake (all sources)
    p_el_mwh: float                               # net electricity of the period (for specific values)
    period_h: float
    evap_m3: float = 0.0
    drift_m3: float = 0.0
    steam_loss_m3: float = 0.0
    process_consumed_m3: float = 0.0
    fogging_m3: float = 0.0
    nox_injection_m3: float = 0.0
    ct_blowdown_m3: float = 0.0
    boiler_blowdown_m3: float = 0.0
    demin_reject_m3: float = 0.0
    wash_m3: float = 0.0
    pv_wash_m3: float = 0.0
    domestic_m3: float = 0.0
    discharge_other_m3: float = 0.0
    leak_m3: float = 0.0
    storage_delta_m3: float = 0.0
    reuse_m3: float = 0.0                         # treated water recycled inside the site (informational, not part of the balance)
    tds_blowdown: Optional[float] = None
    tds_makeup: Optional[float] = None
    heat_rejected_mwh: Optional[float] = None     # heat rejected to the wet cooling tower
    reuse_potential_m3: Optional[float] = None    # e.g. effluent.site_summary()["reuse_potential_m3"]
    unmetered: List[str] = field(default_factory=list)


@dataclass
class WaterBalanceReference:
    u_rel_default: float = 0.02
    u_rel: Dict[str, float] = field(default_factory=dict)
    benchmark_m3_mwh: Optional[float] = None      # target specific intake (USER)
    coc_target: Optional[float] = None            # target cycles of concentration (USER)
    latent_frac: float = 0.80                     # generic share of the rejected heat leaving as evaporation
    evap_tol: float = 0.25
    leak_alarm_frac: float = 0.02                 # generic: known leakage as share of intake
    coc_tol: float = 0.25


@dataclass
class WaterBalanceResult:
    table: pd.DataFrame
    indices: Dict[str, float]
    uncertainty: Dict[str, float]
    gap: Dict[str, float]
    diagnoses: List[Dict]
    assumptions: List[str]

    def to_db_row(self) -> Dict[str, float]:
        i = self.indices
        return {"w_intake_m3": i["intake_m3"], "w_evap_m3": i["evap_m3"], "w_drift_m3": i["drift_m3"],
                "w_blowdown_m3": i["ct_blowdown_m3"] + i["boiler_blowdown_m3"],
                "w_process_m3": i["consumptive_m3"] + i["discharge_m3"] - i["evap_m3"] - i["drift_m3"] - i["ct_blowdown_m3"] - i["boiler_blowdown_m3"],
                "w_leak_m3": i["leak_m3"], "w_storage_delta_m3": i["storage_delta_m3"],
                "closure_error_pct": i["closure_error_pct"], "coc": i.get("coc_from_flows"),
                "specific_water_m3_mwh": i["specific_intake_m3_mwh"]}


def analyze(w: SiteWater, ref: Optional[WaterBalanceReference] = None, prices: Optional[Prices] = None) -> WaterBalanceResult:
    ref = ref or WaterBalanceReference()
    prices = prices or Prices()
    if w.intake_m3 <= 0 or w.p_el_mwh <= 0 or w.period_h <= 0:
        raise ValueError("intake, electricity and period length must be positive")
    vol = {k: float(getattr(w, k)) for k in CONSUMPTIVE + DISCHARGE + OTHER_OUT}
    if any(v < 0 for k, v in vol.items() if k != "storage_delta_m3"):
        raise ValueError("volumes cannot be negative")
    cons = sum(vol[k] for k in CONSUMPTIVE)
    disch = sum(vol[k] for k in DISCHARGE)
    accounted = cons + disch + vol["leak_m3"] + vol["storage_delta_m3"]
    unacc = w.intake_m3 - accounted

    # ---- uncertainty (RSS of the meter uncertainties, k = 2) ----------------------------
    def u_of(k, v):
        return abs(v) * ref.u_rel.get(k, ref.u_rel_default)
    u_unacc = 2.0 * math.sqrt(u_of("intake_m3", w.intake_m3) ** 2 + sum(u_of(k, v) ** 2 for k, v in vol.items()))
    closure_pct = unacc / w.intake_m3 * 100.0
    significant = abs(unacc) > u_unacc
    idx: Dict[str, float] = dict(vol)
    idx.update({"intake_m3": w.intake_m3, "consumptive_m3": cons, "discharge_m3": disch, "accounted_m3": accounted,
                "unaccounted_m3": unacc, "closure_error_pct": closure_pct,
                "specific_intake_m3_mwh": w.intake_m3 / w.p_el_mwh, "specific_consumption_m3_mwh": cons / w.p_el_mwh,
                "specific_discharge_m3_mwh": disch / w.p_el_mwh,
                "recycle_ratio": w.reuse_m3 / (w.intake_m3 + w.reuse_m3), "discharge_frac_of_intake": disch / w.intake_m3})
    unc = {"unaccounted_u95_m3": u_unacc, "closure_significant": float(significant)}

    # ---- cooling tower -----------------------------------------------------------------------
    bd_d = vol["ct_blowdown_m3"] + vol["drift_m3"]
    if vol["evap_m3"] > 0 and bd_d > 0:
        idx["ct_makeup_m3"] = vol["evap_m3"] + bd_d
        idx["coc_from_flows"] = idx["ct_makeup_m3"] / bd_d
    if w.tds_blowdown and w.tds_makeup and "coc_from_flows" in idx:
        chk = coc_consistency(w.tds_blowdown, w.tds_makeup, idx["coc_from_flows"], ref.coc_tol)
        idx["coc_from_tds"], idx["coc_tds_gap"] = chk["coc_from_tds"], chk["relative_gap"]
    if w.heat_rejected_mwh:
        e_exp = ref.latent_frac * w.heat_rejected_mwh * 3.6e6 / 2430.0 / 1000.0
        idx["evap_expected_m3"] = e_exp
        idx["evap_ratio"] = vol["evap_m3"] / e_exp

    gap: Dict[str, float] = {}
    yearly = prices.annual_hours / w.period_h
    if ref.benchmark_m3_mwh is not None:
        g = idx["specific_intake_m3_mwh"] - ref.benchmark_m3_mwh
        gap.update({"benchmark_m3_mwh": ref.benchmark_m3_mwh, "specific_gap_m3_mwh": g,
                    "excess_m3_period": max(g, 0.0) * w.p_el_mwh,
                    "excess_m3_yr": max(g, 0.0) * w.p_el_mwh * yearly,
                    "excess_cost_yr": max(g, 0.0) * w.p_el_mwh * yearly * prices.water_per_m3})
    if ref.coc_target and "coc_from_flows" in idx and ref.coc_target > idx["coc_from_flows"] + 0.2:
        eff = coc_upgrade_effect(vol["evap_m3"] / w.period_h, idx["coc_from_flows"], ref.coc_target,
                                 vol["drift_m3"] / w.period_h, prices.annual_hours)
        gap.update({"coc_makeup_saved_m3_yr": eff["makeup_saved_m3_yr"],
                    "coc_effluent_saved_m3_yr": eff["effluent_saved_m3_yr"],
                    "coc_saving_cost_yr": eff["makeup_saved_m3_yr"] * prices.water_per_m3,
                    "coc_blowdown_tds_factor": eff["blowdown_tds_factor"]})
    if w.reuse_potential_m3:
        gap["reuse_potential_m3_yr"] = w.reuse_potential_m3 * yearly
        gap["reuse_value_yr"] = w.reuse_potential_m3 * yearly * prices.water_per_m3

    rows = [{"stream": LABELS[k], "key": k, "group": ("consumptive" if k in CONSUMPTIVE else "discharge" if k in DISCHARGE
                                                         else "storage" if k == "storage_delta_m3" else "leakage"),
             "m3": v, "share_of_intake_pct": v / w.intake_m3 * 100.0} for k, v in vol.items()]
    rows.append({"stream": "Unaccounted", "key": "unaccounted_m3", "group": "unaccounted", "m3": unacc,
                 "share_of_intake_pct": closure_pct})
    table = pd.DataFrame(rows).sort_values("m3", ascending=False).reset_index(drop=True)
    diag = _diagnose(w, idx, unc, gap, ref, vol, significant, table)
    return WaterBalanceResult(table, idx, unc, gap, diag, WB_ASSUMPTIONS)


def _diagnose(w, idx, unc, gap, ref: WaterBalanceReference, vol, significant, table) -> List[Dict]:
    out: List[Dict] = []

    def add(code, cause, evidence, actions, controllable=True):
        out.append({"code": code, "cause": cause, "evidence": evidence, "actions": actions, "controllable": controllable})

    if significant:
        sign = "water missing (unmetered use, hidden leakage)" if idx["unaccounted_m3"] > 0 else "outflows exceed intake (meter error)"
        add("WB-C01", "Water balance does not close",
            f"unaccounted {idx['unaccounted_m3']:.0f} m3 = {idx['closure_error_pct']:.1f} % of intake (u95 +-{unc['unaccounted_u95_m3']:.0f} m3): {sign}",
            ["calibrate the largest meters first (intake, evaporation, blowdown)", "add meters on unmetered streams",
             "walk the system for leaks, overflows and unmetered hoses"], False)
    if "evap_ratio" in idx and abs(idx["evap_ratio"] - 1.0) > ref.evap_tol:
        add("WB-E01", "Reported evaporation disagrees with the rejected heat",
            f"reported {vol['evap_m3']:.0f} m3 vs {idx['evap_expected_m3']:.0f} m3 expected from the heat (ratio {idx['evap_ratio']:.2f})",
            ["check the make-up, blowdown and heat-rejection measurements", "check cooling-tower bypass and dry-cooling share"], False)
    if "coc_tds_gap" in idx and idx["coc_tds_gap"] > ref.coc_tol:
        add("WB-K02", "Cycles of concentration from TDS and from flows disagree",
            f"COC from flows {idx['coc_from_flows']:.2f} vs from TDS {idx['coc_from_tds']:.2f}",
            ["check blowdown and make-up meters", "check conductivity/TDS sensor calibration", "look for uncontrolled blowdown or leaks in the circuit"])
    if "coc_makeup_saved_m3_yr" in gap:
        add("WB-K01", "Cooling-tower cycles of concentration below the target",
            f"COC {idx['coc_from_flows']:.1f} vs target {ref.coc_target:.1f}: saves {gap['coc_makeup_saved_m3_yr']:.0f} m3/yr make-up",
            ["improve make-up treatment (softening, antiscalant) so a higher COC is safe", "automatic conductivity-controlled blowdown",
             "check scaling and corrosion limits before raising the target"])
    if gap.get("excess_m3_yr", 0.0) > 0:
        add("WB-S01", "Specific water intake above the benchmark",
            f"{idx['specific_intake_m3_mwh']:.3f} vs {gap['benchmark_m3_mwh']:.3f} m3/MWh: ~{gap['excess_m3_yr']:.0f} m3/yr",
            ["see the largest streams in the table", "raise COC, recover blowdown, reuse treated effluent", "reduce steam and condensate losses"])
    if idx["leak_m3"] / w.intake_m3 > ref.leak_alarm_frac:
        add("WB-L01", "Known leakage is a significant share of the intake",
            f"{idx['leak_m3']:.0f} m3 = {idx['leak_m3']/w.intake_m3*100:.1f} % of intake",
            ["repair the leaks in the order of volume", "check closed-cooling and fire-water systems"])
    if gap.get("reuse_potential_m3_yr", 0.0) > 0:
        add("WB-R01", "Treated effluent could replace fresh water",
            f"~{gap['reuse_potential_m3_yr']:.0f} m3/yr reusable (current recycle ratio {idx['recycle_ratio']*100:.1f} %)",
            ["route treated blowdown or RO reject to cooling-tower make-up, ash/dust control or irrigation"])
    return out
