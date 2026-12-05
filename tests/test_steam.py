import pytest

from powerplant.core import steam as S
from powerplant.core.uncertainty import propagate

# IAPWS-IF97 verification values (T [K], p [MPa], v [m3/kg], h [kJ/kg], s [kJ/kg.K])
R1 = [(300, 3, 0.100215168e-2, 0.115331273e3, 0.392294792), (300, 80, 0.971180894e-3, 0.184142828e3, 0.368563852),
      (500, 3, 0.120241800e-2, 0.975542239e3, 0.258041912e1)]
R2 = [(300, 0.0035, 0.394913866e2, 0.254991145e4, 0.852238967e1), (700, 0.0035, 0.923015898e2, 0.333568375e4, 0.101749996e2),
      (700, 30, 0.542946619e-2, 0.263149474e4, 0.517540298e1)]


@pytest.mark.parametrize("T,p,v,h,s", R1)
def test_region1_matches_standard(T, p, v, h, s):
    rv, rh, rs = S._r1(T, p)
    assert rv == pytest.approx(v, rel=1e-8) and rh == pytest.approx(h, rel=1e-8) and rs == pytest.approx(s, rel=1e-8)


@pytest.mark.parametrize("T,p,v,h,s", R2)
def test_region2_matches_standard(T, p, v, h, s):
    rv, rh, rs = S._r2(T, p)
    assert rv == pytest.approx(v, rel=1e-8) and rh == pytest.approx(h, rel=1e-8) and rs == pytest.approx(s, rel=1e-8)


def test_saturation_matches_standard():
    assert S.psat_mpa(300) == pytest.approx(0.353658941e-2, rel=1e-8)
    assert S.psat_mpa(500) == pytest.approx(0.263889776e1, rel=1e-8)
    assert S.psat_mpa(600) == pytest.approx(0.123443146e2, rel=1e-8)
    assert S.tsat_k(0.1) == pytest.approx(372.755919, rel=1e-8)
    assert S.tsat_k(1.0) == pytest.approx(453.035632, rel=1e-8)
    assert S.tsat_k(10.0) == pytest.approx(584.149488, rel=1e-8)
    assert S.tsat_c(101.325) == pytest.approx(99.974, abs=0.01)
    # inverse consistency
    for t in (20.0, 80.0, 200.0, 300.0):
        assert S.tsat_c(S.psat_kpa(t)) == pytest.approx(t, abs=1e-6)


def test_boiling_point_continuity_and_latent_heat():
    sp = S.sat_props(101.325)
    assert sp["hfg"] == pytest.approx(2256.5, abs=1.0)            # textbook value at 1 atm
    assert sp["hf"] == pytest.approx(419.1, abs=0.5)
    assert sp["sg"] - sp["sf"] == pytest.approx(sp["hfg"] / (sp["t_c"] + 273.15), rel=1e-4)   # Clapeyron s_fg = h_fg/T (IF97 regions agree to ~1e-5)


def test_main_steam_and_feedwater_values():
    assert S.h_pt(16_700, 538.0) == pytest.approx(3398.0, abs=8.0)   # typical subcritical main steam
    assert S.h_pt(10_000, 40.0) == pytest.approx(S.h_pt(101.325, 40.0), abs=12)  # liquid: weak pressure effect (~10 kJ/kg at 10 MPa)
    assert S.h_pt(101.325, 25.0) == pytest.approx(104.9, abs=0.3)    # cp*dT


def test_isentropic_expansion_to_condenser():
    h_s, x = S.isentropic_h(3_400, 538.0, 7.0)                      # hot reheat -> 7 kPa
    assert x == pytest.approx(0.8714, abs=0.002)                   # hand check: (7.282-0.559)/(8.27-0.559)
    assert 2200 < h_s < 2400
    # entropy conserved
    s_in = S.s_pt(3_400, 538.0)
    sp = S.sat_props(7.0)
    assert sp["sf"] + x * (sp["sg"] - sp["sf"]) == pytest.approx(s_in, rel=1e-9)
    # superheated outlet: stays vapour, x reported as 1
    h2, x2 = S.isentropic_h(3_400, 538.0, 1_000)
    assert x2 == 1.0 and h2 > S.sat_props(1_000)["hg"]


def test_ranges_fail_loudly():
    with pytest.raises(S.SteamRangeError):
        S.h_pt(30_000, 400.0)                  # region 3 (near critical): not implemented
    with pytest.raises(S.SteamRangeError):
        S.tsat_k(30.0)                         # above critical pressure
    with pytest.raises(S.SteamRangeError):
        S.h_pt(100, -300.0)


def test_b23_boundary_value():
    assert S._p_b23_mpa(623.15) == pytest.approx(16.5291643, rel=1e-6)


def test_uncertainty_propagation_matches_analytic():
    f = lambda a, b: a * b            # u^2 = (b ua)^2 + (a ub)^2
    u, c = propagate(f, {"a": 10.0, "b": 4.0}, {"a": 0.1, "b": 0.2})
    assert u == pytest.approx(((4 * 0.1) ** 2 + (10 * 0.2) ** 2) ** 0.5, rel=1e-6)
    assert list(c)[0] == "b"          # largest contributor first
    g = lambda x: x / 2
    assert propagate(g, {"x": 3.0}, {"x": None})[0] == 0.0
