"""End-to-end demo on SYNTHETIC data: validate -> steady-state -> GT -> emissions -> effluent.

Run from the project root:  python examples/demo_pipeline.py
All numbers (limits, prices, curves) are placeholders for illustration only.
"""
import sys
from pathlib import Path

import numpy as np
import pandas as pd

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from powerplant.core import validation as V
from powerplant.modules import effluent as EF, emissions as EM, gas_turbine as GT

rng = np.random.default_rng(42)
n = 24 * 60                                                   # one day, 1-minute samples
idx = pd.date_range("2026-07-15", periods=n, freq="1min")
hour = idx.hour + idx.minute / 60
t_amb = 30 + 8 * np.sin((hour - 9) / 24 * 2 * np.pi) + rng.normal(0, 0.1, n)

curves = GT.CorrectionCurves.generic()
load = np.where(hour < 6, 0.0, np.where(hour < 8, np.linspace(0.3, 0.95, 120).repeat(1)[:0].sum() + 0.95, 0.95))
load = np.where((hour >= 6) & (hour < 8), 0.95 * (hour - 6) / 2, load)           # ramp 06-08
load = np.where(hour >= 20, 0.7, load)                                           # evening part load
p = 120_000 * load * curves.f_power_t(t_amb) * (1 + rng.normal(0, 0.001, n))
hr = 10_300 * curves.f_hr_load(np.clip(load, .3, 1)) * curves.f_hr_t(t_amb)       # 3 % degraded unit
lhv = 47_500.0
df = pd.DataFrame({
    "p_el_kw": p, "t_amb_c": t_amb, "p_amb_kpa": 101.0 + rng.normal(0, 0.05, n), "rh_pct": 25.0 + rng.normal(0, 0.8, n), "air_flow_kg_s": 380.0 + rng.normal(0, 1.5, n),
    "fuel_lhv_kj_kg": lhv, "fuel_flow_kg_s": np.where(p > 0, p * hr / 3600 / lhv, 0.0),
    "dp_inlet_pa": 1500.0 + rng.normal(0, 5, n), "dp_exhaust_pa": 1600.0 + rng.normal(0, 5, n),
    "nox_ppm": 30 + rng.normal(0, 0.5, n), "co_ppm": 8 + rng.normal(0, 0.3, n), "o2_stack_pct": 14.5 + rng.normal(0, 0.05, n),
    "fuel_carbon_mass_frac": 0.75,
}, index=idx)
df.iloc[300:304, 0] = np.nan                                                     # sensor dropout
df.iloc[700, 1] = 120.0                                                          # spike

# 1. validation + steady state
q = V.validate(df, "GT", flatline_n=100)
clean, q = V.fill_short_gaps(df, q, max_gap=5)
steady = V.steady_state(clean["p_el_kw"].fillna(0), window=30, cv_max=0.01, min_load=10_000)
ok = steady & V.usable(q, ["p_el_kw", "fuel_flow_kg_s", "t_amb_c", "p_amb_kpa"])
print(f"samples {n}, steady+good {int(ok.sum())} ({ok.mean()*100:.0f} %), flagged: "
      f"{int((q != V.GOOD).sum().sum())} values")
s = clean[ok]

# 2. gas turbine
ref = GT.GTReference(rated_power_iso_kw=120_000, design_hr_iso_kj_kwh=10_000, dp_inlet_ref_pa=800, dp_exhaust_ref_pa=1500)
prices = GT.Prices(fuel_per_gj=2.0, electricity_per_kwh=0.05, water_per_m3=0.5)
r = GT.analyze(s, ref, prices)
print(f"\nGT  load {r.summary['load_frac']*100:.0f} %  HR_meas {r.summary['hr_kj_kwh']:.0f}  HR_corr_ISO {r.summary['hr_corr_iso_kj_kwh']:.0f} kJ/kWh "
      f"(design {ref.design_hr_iso_kj_kwh:.0f}, u95 +-{r.uncertainty['hr_u95_kj_kwh']:.0f})  [{r.correction_source} curves]")
print(f"    controllable fuel {r.gap['fuel_controllable_gj_yr']:,.0f} GJ/yr = {r.gap['fuel_controllable_cost_yr']:,.0f} cost, "
      f"{r.gap['co2_controllable_t_yr']:,.0f} t CO2/yr; inlet-loss power {r.gap['p_gap_dp_kw']:.0f} kW")
for d in r.diagnoses:
    print(f"    [{d['code']}] {d['cause']}: {d['evidence']}")

# 3. emissions
lim = [EM.EmissionLimit("NOx", 50.0, "mg/Nm3", 15.0, standard_name="DEMO-ONLY"), EM.EmissionLimit("CO", 100.0, "mg/Nm3", 15.0, standard_name="DEMO-ONLY")]
e = EM.analyze(s.assign(stack_flow_nm3_h=np.nan), lim, ref_o2_pct=15.0)
print("\nEMISSIONS")
print(e.table[["species", "method", "conc_ref_mg_nm3", "mass_kg_h", "specific_g_kwh", "compliance_ratio"]].round(2).to_string(index=False))
print(f"    CO2 intensity {e.co2_intensity_kg_mwh:.0f} kg/MWh;", "; ".join(e.notes))

# 4. effluent
ti = pd.date_range("2026-07-01", periods=14, freq="1D")
blow = pd.DataFrame({"flow_m3_h": 40.0, "ph": 8.1, "tds_mg_l": 2300 + rng.normal(0, 60, 14), "temp_c": 36.0,
                     "chloride_mg_l": 600.0}, index=ti)
L = [EF.EffluentLimit("ph", "range", limit_min=6.5, limit_max=8.5, standard_name="DEMO-ONLY"),
     EF.EffluentLimit("tds_mg_l", "max", limit_max=2500.0, standard_name="DEMO-ONLY"),
     EF.EffluentLimit("temp_c", "delta_t", limit_max=5.0, standard_name="DEMO-ONLY")]
res = EF.analyze_stream(blow, EF.StreamSpec("CTB1", "cooling_tower_blowdown", receiving_temp_c=30.0, recoverable_frac=0.5), L)
print(f"\nEFFLUENT CTB1: {res.status}, volume {res.volume_m3:,.0f} m3, worst ratio {res.worst_ratio:.2f}, thermal load {res.thermal_load_kw:.0f} kW")
for d in res.diagnoses:
    print(f"    [{d['code']}] {d['cause']}: {d['evidence']}")
up = EF.coc_upgrade_effect(evap_m3_h=120.0, coc_from=4.0, coc_to=6.0)
print(f"    raising COC 4 -> 6 saves {up['effluent_saved_m3_yr']:,.0f} m3/yr of effluent; blowdown TDS x{up['blowdown_tds_factor']:.2f} (check limit!)")
