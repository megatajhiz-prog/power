"""Variable catalogue: the single source of truth for every input of every unit type.

Each variable has a canonical unit (SI-based), a physical range used by the
validator, a flag telling whether the module cannot run without it, and a
default 1-sigma sensor uncertainty used for uncertainty propagation.

Canonical units: kW, kg/s, degC, kPa (absolute unless marked _g), kJ/kg, %, m3/h ...
"""
from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional

UNIT_TYPES = ("GT", "ST", "CC", "DG", "HR", "GE", "SE", "PV")


@dataclass(frozen=True)
class Var:
    name: str
    description: str
    unit: str
    lo: Optional[float] = None
    hi: Optional[float] = None
    required: bool = False
    sigma: Optional[float] = None
    category: str = "process"  # process | ambient | water | fuel | static


def _v(name, desc, unit, lo=None, hi=None, req=False, sigma=None, cat="process"):
    return Var(name, desc, unit, lo, hi, req, sigma, cat)


# --- variables shared by several unit types ---------------------------------
_FUEL = [
    _v("fuel_flow_kg_s", "Fuel mass flow", "kg/s", 0, 200, True, 0.01, "fuel"),
    _v("fuel_lhv_kj_kg", "Fuel lower heating value", "kJ/kg", 5_000, 60_000, True, 150, "fuel"),
    _v("fuel_co2_factor_kg_gj", "Fuel CO2 emission factor", "kg/GJ", 0, 120, False, None, "static"),
]
_AMBIENT = [
    _v("t_amb_c", "Ambient dry-bulb temperature", "degC", -40, 60, True, 0.3, "ambient"),
    _v("p_amb_kpa", "Ambient absolute pressure", "kPa", 50, 110, True, 0.1, "ambient"),
    _v("rh_pct", "Ambient relative humidity", "%", 0, 100, False, 2.0, "ambient"),
]
_WATER_COMMON = [
    _v("water_makeup_m3_h", "Make-up water flow", "m3/h", 0, 5_000, False, 0.5, "water"),
    _v("water_blowdown_m3_h", "Blowdown flow", "m3/h", 0, 1_000, False, 0.3, "water"),
]

CATALOG: Dict[str, List[Var]] = {
    # ------------------------------------------------------------------ GT
    "GT": _FUEL + _AMBIENT + _WATER_COMMON + [
        _v("p_el_kw", "Generator terminal power", "kW", 0, 600_000, True, 100, "process"),
        _v("p_aux_kw", "Auxiliary consumption", "kW", 0, 20_000, False, 20, "process"),
        _v("air_flow_kg_s", "Compressor inlet air flow (measured or calculated)", "kg/s", 0, 1500, False, 5.0),
        _v("dp_inlet_pa", "Inlet filter + duct pressure loss", "Pa", 0, 5_000, False, 20, "process"),
        _v("dp_exhaust_pa", "Exhaust duct pressure loss", "Pa", 0, 8_000, False, 30, "process"),
        _v("p_comp_out_kpa", "Compressor discharge pressure (abs)", "kPa", 100, 5_000, True, 5.0),
        _v("t_comp_out_c", "Compressor discharge temperature", "degC", 50, 600, True, 1.0),
        _v("t_exhaust_c", "Exhaust gas temperature (mean)", "degC", 200, 800, True, 2.0),
        _v("t_turb_in_c", "Turbine inlet temperature (calculated, optional)", "degC", 800, 1700, False, 10),
        _v("igv_pct", "IGV position", "%", 0, 100, False, 0.5),
        _v("rated_power_iso_kw", "ISO-rated power (design)", "kW", 1, 600_000, True, None, "static"),
        _v("water_fogging_m3_h", "Fogging / evaporative cooler water", "m3/h", 0, 100, False, 0.1, "water"),
        _v("water_wash_m3", "Compressor wash water per wash", "m3", 0, 50, False, None, "water"),
        _v("equivalent_op_hours", "Equivalent operating hours since last overhaul", "h", 0, 300_000, False, None, "static"),
    ],
    # ------------------------------------------------------------------ ST
    "ST": _FUEL + _AMBIENT + _WATER_COMMON + [
        _v("p_el_kw", "Generator terminal power", "kW", 0, 1_500_000, True, 200),
        _v("p_aux_kw", "Auxiliary consumption", "kW", 0, 100_000, True, 50),
        _v("steam_flow_kg_s", "Main steam flow", "kg/s", 0, 1500, True, 1.5),
        _v("p_ms_kpa", "Main steam pressure (abs)", "kPa", 500, 35_000, True, 30),
        _v("t_ms_c", "Main steam temperature", "degC", 150, 620, True, 1.0),
        _v("p_rh_in_kpa", "Cold reheat pressure (abs)", "kPa", 100, 12_000, False, 15),
        _v("t_rh_in_c", "Cold reheat temperature", "degC", 100, 450, False, 1.0),
        _v("p_rh_out_kpa", "Hot reheat pressure (abs)", "kPa", 100, 10_000, False, 15),
        _v("t_rh_out_c", "Hot reheat temperature", "degC", 150, 620, False, 1.0),
        _v("t_fw_c", "Feedwater temperature at economizer inlet", "degC", 40, 340, True, 0.8),
        _v("p_cond_kpa", "Condenser pressure (abs)", "kPa", 2, 50, True, 0.15),
        _v("t_cw_in_c", "Cooling water inlet temperature", "degC", 0, 50, True, 0.3, "water"),
        _v("t_cw_out_c", "Cooling water outlet temperature", "degC", 5, 60, True, 0.3, "water"),
        _v("cw_flow_m3_h", "Cooling water flow", "m3/h", 0, 200_000, False, 200, "water"),
        _v("t_flue_c", "Boiler stack temperature", "degC", 80, 400, True, 2.0),
        _v("o2_flue_pct", "Boiler flue-gas O2 (dry)", "%", 0.5, 12, True, 0.15),
        _v("co_flue_ppm", "Boiler flue-gas CO", "ppm", 0, 5_000, False, 10),
        _v("t_air_in_c", "Combustion air temperature", "degC", -20, 400, False, 1.0),
        _v("cond_conductivity_us_cm", "Condensate conductivity", "uS/cm", 0, 50, False, 0.05, "water"),
        _v("coc", "Cooling tower cycles of concentration", "-", 1, 12, False, 0.1, "water"),
        _v("rated_power_kw", "Design (rated) net power", "kW", 1, 1_500_000, True, None, "static"),
    ],
    # ------------------------------------------------------------------ CC
    "CC": _FUEL + _AMBIENT + _WATER_COMMON + [
        _v("p_gt_kw", "GT generator power", "kW", 0, 600_000, True, 100),
        _v("p_st_kw", "ST generator power", "kW", 0, 400_000, True, 100),
        _v("p_aux_kw", "Plant auxiliary consumption", "kW", 0, 40_000, True, 50),
        _v("t_exhaust_c", "GT exhaust temperature", "degC", 300, 700, True, 2.0),
        _v("t_stack_c", "HRSG stack temperature", "degC", 60, 250, True, 1.5),
        _v("p_cond_kpa", "ST condenser pressure (abs)", "kPa", 2, 50, True, 0.15),
        _v("duct_burner_fuel_kg_s", "Duct-burner fuel flow", "kg/s", 0, 20, False, 0.005, "fuel"),
        _v("rated_power_iso_kw", "ISO-rated plant power", "kW", 1, 1_000_000, True, None, "static"),
    ],
    # ------------------------------------------------------------------ DG
    "DG": _FUEL + _AMBIENT + _WATER_COMMON + [
        _v("p_el_kw", "Generator terminal power", "kW", 0, 30_000, True, 5),
        _v("lube_oil_flow_kg_h", "Lube oil consumption", "kg/h", 0, 200, False, 0.05),
        _v("p_charge_kpa", "Charge-air pressure (abs)", "kPa", 100, 800, False, 2.0),
        _v("t_charge_c", "Charge-air temperature", "degC", 20, 200, False, 1.0),
        _v("t_exh_mean_c", "Mean exhaust temperature", "degC", 200, 650, True, 2.0),
        _v("t_exh_spread_c", "Max-min exhaust temperature across cylinders", "degC", 0, 200, False, 3.0),
        _v("t_jacket_in_c", "Jacket water inlet temperature", "degC", 30, 100, False, 0.5, "water"),
        _v("t_jacket_out_c", "Jacket water outlet temperature", "degC", 40, 110, False, 0.5, "water"),
        _v("jacket_flow_m3_h", "Jacket water flow", "m3/h", 0, 500, False, 1.0, "water"),
        _v("rated_power_kw", "Rated power", "kW", 1, 30_000, True, None, "static"),
        _v("sfc_ref_g_kwh", "Reference (OEM) SFC at rated load", "g/kWh", 120, 400, False, None, "static"),
    ],
    # ------------------------------------------------------------------ HR
    "HR": _AMBIENT + _WATER_COMMON + [
        _v("gas_flow_kg_s", "Hot gas flow into HRSG", "kg/s", 0, 1500, True, 5.0),
        _v("t_gas_in_c", "Gas inlet temperature", "degC", 100, 700, True, 2.0),
        _v("t_stack_c", "Gas outlet (stack) temperature", "degC", 50, 300, True, 1.5),
        _v("dp_gas_pa", "Gas-side pressure drop", "Pa", 0, 6_000, False, 25),
        _v("steam_flow_kg_s", "Steam flow (main level)", "kg/s", 0, 400, True, 0.5),
        _v("p_steam_kpa", "Steam pressure (abs)", "kPa", 100, 20_000, True, 20),
        _v("t_steam_c", "Steam temperature", "degC", 100, 600, True, 1.0),
        _v("t_fw_c", "Feedwater temperature", "degC", 20, 250, True, 0.8),
        _v("t_evap_gas_out_c", "Gas temperature leaving evaporator (pinch point)", "degC", 80, 500, False, 2.0),
        _v("t_eco_water_out_c", "Economizer water outlet temperature", "degC", 50, 350, False, 1.0),
        _v("p_el_kw", "Net electrical output of the recovery train", "kW", 0, 200_000, False, 50),
        _v("dewpoint_acid_c", "Acid dew point of the gas", "degC", 40, 160, False, None, "static"),
    ],
    # ------------------------------------------------------------------ GE
    "GE": _AMBIENT + [
        _v("flow_kg_s", "Gas/air mass flow through expander", "kg/s", 0, 500, True, 0.3),
        _v("p_in_kpa", "Inlet pressure (abs)", "kPa", 100, 20_000, True, 5.0),
        _v("t_in_c", "Inlet temperature", "degC", -50, 600, True, 0.5),
        _v("p_out_kpa", "Outlet pressure (abs)", "kPa", 50, 5_000, True, 3.0),
        _v("t_out_c", "Outlet temperature", "degC", -120, 500, True, 0.5),
        _v("p_shaft_kw", "Shaft or generator power", "kW", 0, 100_000, True, 10),
        _v("gas_cp_kj_kg_k", "Mean cp of the gas (if not natural gas or air)", "kJ/kg.K", 0.5, 6, False, None, "static"),
        _v("gas_gamma", "Specific-heat ratio of the gas", "-", 1.05, 1.7, False, None, "static"),
        _v("hydrate_temp_c", "Hydrate/freezing temperature of the gas", "degC", -60, 30, False, None, "static"),
    ],
    # ------------------------------------------------------------------ SE
    "SE": _WATER_COMMON + [
        _v("steam_flow_kg_s", "Steam mass flow", "kg/s", 0, 300, True, 0.3),
        _v("p_in_kpa", "Inlet pressure (abs)", "kPa", 200, 20_000, True, 5.0),
        _v("t_in_c", "Inlet temperature", "degC", 100, 600, True, 0.8),
        _v("p_out_kpa", "Outlet pressure (abs)", "kPa", 20, 5_000, True, 3.0),
        _v("t_out_c", "Outlet temperature", "degC", 60, 500, False, 0.8),
        _v("p_shaft_kw", "Shaft or generator power", "kW", 0, 100_000, True, 10),
        _v("prv_flow_kg_s", "Flow through the parallel PRV (if any)", "kg/s", 0, 300, False, 0.3),
    ],
    # ------------------------------------------------------------------ PV
    "PV": [
        _v("g_poa_w_m2", "Plane-of-array irradiance", "W/m2", 0, 1_500, True, 15, "ambient"),
        _v("t_amb_c", "Ambient temperature", "degC", -40, 60, True, 0.3, "ambient"),
        _v("t_mod_c", "Module back-surface temperature", "degC", -40, 100, False, 1.0, "ambient"),
        _v("wind_m_s", "Wind speed", "m/s", 0, 60, False, 0.3, "ambient"),
        _v("p_dc_kw", "DC power at inverter input", "kW", 0, 500_000, False, 10),
        _v("p_ac_kw", "AC power at inverter output (or plant meter)", "kW", 0, 500_000, True, 10),
        _v("p_stc_kwp", "Installed DC capacity at STC", "kWp", 0.1, 1_000_000, True, None, "static"),
        _v("p_ac_rated_kw", "Rated AC capacity", "kW", 0.1, 1_000_000, True, None, "static"),
        _v("gamma_pmax_pct_c", "Power temperature coefficient (negative)", "%/degC", -1.0, 0.0, False, None, "static"),
        _v("soiling_ratio", "Measured soiling ratio (0-1), if a soiling sensor exists", "-", 0.5, 1.0, False, 0.01),
        _v("availability_pct", "Plant availability", "%", 0, 100, False, 0.5),
        _v("water_wash_m3", "Cleaning water used in the period", "m3", 0, 10_000, False, None, "water"),
        _v("panel_area_m2", "Total module area", "m2", 1, 5_000_000, False, None, "static"),
    ],
}


def variables_for(unit_type: str) -> List[Var]:
    return CATALOG[unit_type]


def variable_map(unit_type: str) -> Dict[str, Var]:
    return {v.name: v for v in CATALOG[unit_type]}


def required_names(unit_type: str) -> List[str]:
    return [v.name for v in CATALOG[unit_type] if v.required]


def check_catalog() -> None:
    """Sanity checks used by the test-suite."""
    for ut, vs in CATALOG.items():
        names = [v.name for v in vs]
        assert len(names) == len(set(names)), f"duplicate variable in {ut}"
        for v in vs:
            if v.lo is not None and v.hi is not None:
                assert v.lo < v.hi, f"{ut}.{v.name}: lo >= hi"
    assert set(CATALOG) == set(UNIT_TYPES)


# =====================================================================
# Atmospheric emission inputs (stack / CEMS) - added to combustion units
# =====================================================================
_EMIS = [
    _v("nox_ppm", "Stack NOx (as measured, wet or dry as per CEMS)", "ppm", 0, 5_000, False, 2.0, "emission"),
    _v("co_ppm", "Stack CO (as measured)", "ppm", 0, 20_000, False, 2.0, "emission"),
    _v("so2_ppm", "Stack SO2 (as measured)", "ppm", 0, 5_000, False, 2.0, "emission"),
    _v("pm_mg_nm3", "Stack particulate matter", "mg/Nm3", 0, 5_000, False, 2.0, "emission"),
    _v("o2_stack_pct", "Stack O2 (dry) at the CEMS point", "%", 0.5, 20.9, False, 0.15, "emission"),
    _v("stack_flow_nm3_h", "Dry stack gas flow at normal conditions (CEMS flow meter)", "Nm3/h", 0, 10_000_000, False, None, "emission"),
    _v("nh3_slip_ppm", "Ammonia slip downstream of SCR", "ppm", 0, 200, False, 0.5, "emission"),
    _v("nox_water_inj_kg_s", "Water/steam injection for NOx control", "kg/s", 0, 100, False, 0.05, "emission"),
    _v("fuel_carbon_mass_frac", "Carbon mass fraction of fuel", "-", 0.3, 0.95, False, None, "fuel"),
    _v("fuel_sulfur_mass_frac", "Sulfur mass fraction of fuel", "-", 0, 0.06, False, None, "fuel"),
    _v("fugitive_ch4_kg_h", "Estimated CH4 fugitive/slip emission", "kg/h", 0, 500, False, None, "emission"),
]
_EMIS_TYPES = ("GT", "ST", "CC", "DG", "HR")
for _ut in _EMIS_TYPES:
    _have = {v.name for v in CATALOG[_ut]}
    CATALOG[_ut] = CATALOG[_ut] + [v for v in _EMIS if v.name not in _have]

# PV: avoided emissions use the grid emission factor
CATALOG["PV"] = CATALOG["PV"] + [
    _v("grid_ef_kg_kwh", "Grid emission factor used for avoided CO2", "kg/kWh", 0, 1.5, False, None, "static"),
]


# =====================================================================
# Effluent (wastewater) parameters and stream types
# =====================================================================
@dataclass(frozen=True)
class EffParam:
    code: str
    name: str
    unit: str
    kind: str                  # conc | ph | temp | flow | cond
    lo: float
    hi: float


EFFLUENT_PARAMS: List[EffParam] = [
    EffParam("flow_m3_h", "Flow", "m3/h", "flow", 0, 20_000),
    EffParam("ph", "pH", "-", "ph", 0, 14),
    EffParam("temp_c", "Temperature", "degC", "temp", 0, 100),
    EffParam("conductivity_us_cm", "Conductivity", "uS/cm", "cond", 0, 200_000),
    EffParam("tds_mg_l", "Total dissolved solids", "mg/L", "conc", 0, 200_000),
    EffParam("tss_mg_l", "Total suspended solids", "mg/L", "conc", 0, 50_000),
    EffParam("cod_mg_l", "Chemical oxygen demand", "mg/L", "conc", 0, 50_000),
    EffParam("bod_mg_l", "Biochemical oxygen demand", "mg/L", "conc", 0, 20_000),
    EffParam("oil_grease_mg_l", "Oil and grease", "mg/L", "conc", 0, 50_000),
    EffParam("chloride_mg_l", "Chloride", "mg/L", "conc", 0, 100_000),
    EffParam("sulfate_mg_l", "Sulfate", "mg/L", "conc", 0, 100_000),
    EffParam("phosphate_mg_l", "Phosphate (as PO4)", "mg/L", "conc", 0, 5_000),
    EffParam("ammonia_mg_l", "Ammonia (as N)", "mg/L", "conc", 0, 5_000),
    EffParam("residual_chlorine_mg_l", "Residual chlorine / oxidant", "mg/L", "conc", 0, 100),
    EffParam("hardness_mg_l", "Total hardness (as CaCO3)", "mg/L", "conc", 0, 50_000),
    EffParam("zn_mg_l", "Zinc", "mg/L", "conc", 0, 1_000),
    EffParam("cr_mg_l", "Chromium (total)", "mg/L", "conc", 0, 1_000),
    EffParam("cu_mg_l", "Copper", "mg/L", "conc", 0, 1_000),
    EffParam("fe_mg_l", "Iron", "mg/L", "conc", 0, 5_000),
    EffParam("ni_mg_l", "Nickel", "mg/L", "conc", 0, 1_000),
    EffParam("pb_mg_l", "Lead", "mg/L", "conc", 0, 1_000),
    EffParam("cd_mg_l", "Cadmium", "mg/L", "conc", 0, 100),
]

EFFLUENT_STREAM_TYPES = (
    "cooling_tower_blowdown", "boiler_blowdown", "demin_regeneration", "ro_reject",
    "compressor_wash", "chemical_cleaning", "oily_water", "closed_cooling_leak",
    "pv_wash", "sanitary", "stormwater", "other",
)
EFFLUENT_DESTINATIONS = ("surface_water", "sewer", "soil_absorption", "irrigation", "reuse", "evaporation_pond", "other")
