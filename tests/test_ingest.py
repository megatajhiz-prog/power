import numpy as np
import pandas as pd
import pytest

from powerplant.ingest import (CallableSource, LiveBuffer, TimeRange, Window, aggregate, from_records,
                               from_text, read_excel)


def hourly(y0=2022, y1=2024):
    idx = pd.date_range(f"{y0}-01-01", f"{y1}-12-31 23:00", freq="h")
    return pd.DataFrame({"timestamp": idx, "p": np.arange(len(idx), dtype=float), "t": 20.0})


def test_whole_years():
    df, rep = from_records(hourly().to_dict("records"), time_range=TimeRange(2023, 2023))
    assert df.index.min() == pd.Timestamp("2023-01-01") and df.index.max() == pd.Timestamp("2023-12-31 23:00")
    assert rep.rows_out == 8760 and rep.outside_range == rep.rows_in - 8760


def test_month_window_inclusive():
    tr = TimeRange(2022, 2024, default=Window("month", (6,), (8,)))
    df, _ = from_records(hourly().to_dict("records"), time_range=tr)
    assert set(df.index.month) == {6, 7, 8} and set(df.index.year) == {2022, 2023, 2024}
    assert df.index.max() == pd.Timestamp("2024-08-31 23:00")


def test_day_window_and_per_year_override():
    tr = TimeRange(2022, 2023, default=Window("day", (3, 10), (3, 12)),
                   per_year={2023: Window("hour", (7, 1, 6), (7, 1, 17))})
    df, _ = from_records(hourly(2022, 2023).to_dict("records"), time_range=tr)
    y22, y23 = df[df.index.year == 2022], df[df.index.year == 2023]
    assert len(y22) == 72 and y22.index.min() == pd.Timestamp("2022-03-10")
    assert len(y23) == 12 and y23.index.max() == pd.Timestamp("2023-07-01 17:00")


def test_invalid_windows():
    with pytest.raises(ValueError):
        Window("day", (2, 30), (2, 30)).bounds(2023)
    with pytest.raises(ValueError):
        Window("hour", (1, 1, 24), (1, 1, 24)).bounds(2023)
    with pytest.raises(ValueError):
        Window("month", (5,), (3,)).bounds(2023)
    with pytest.raises(ValueError):
        TimeRange(2024, 2023)
    with pytest.raises(ValueError):
        TimeRange(2022, 2023, per_year={2025: Window("month", (1,), (1,))})
    with pytest.raises(ValueError):
        Window("day", (1,), (1,)).bounds(2023)


def test_leap_day():
    df, _ = from_records(hourly(2024, 2024).to_dict("records"), time_range=TimeRange(2024, 2024, Window("day", (2, 29), (2, 29))))
    assert len(df) == 24


def test_paste_with_report():
    txt = "time;p;t\n2023-01-01 00:00;10;20\n2023-01-01 01:00;abc;21\nbad;5;5\n2023-01-01 01:00;11;22\n2023-01-01 02:00;12;23\n2023-01-01 04:00;13;24\n2023-01-01 05:00;14;25"
    df, rep = from_text(txt, sep=";")
    assert rep.unparsed_time == 1 and rep.duplicates_dropped == 1 and rep.nonnumeric_cells == {"p": 1}
    assert df.loc["2023-01-01 01:00", "p"] == 11 and rep.missing_samples == 1 and rep.step_seconds == 3600 and len(df) == 5


def test_excel_mapping_units_row_and_range(tmp_path):
    raw = pd.DataFrame({"Time": pd.date_range("2022-12-31 22:00", periods=6, freq="h"),
                        "Gen MW": [100, 101, 102, 103, 104, 105], "Extra": 1})
    units = pd.DataFrame([{"Time": "", "Gen MW": "MW", "Extra": "-"}])
    p = tmp_path / "d.xlsx"
    pd.concat([raw.iloc[:0], units, raw]).to_excel(p, index=False)
    df, rep = read_excel(str(p), time_col="Time", mapping={"Gen MW": "p_gen_mw"}, skip_rows_after_header=1,
                         time_range=TimeRange(2023, 2023))
    assert list(df.columns) == ["p_gen_mw"] and rep.unmapped_columns == ["Extra"]
    assert len(df) == 4 and rep.outside_range == 2 and df["p_gen_mw"].iloc[0] == 102


def test_timezone_to_utc():
    df, _ = from_records([{"timestamp": "2023-06-01 12:00", "x": 1}], tz="Asia/Tehran")
    assert df.index[0] == pd.Timestamp("2023-06-01 08:30")


def test_live_buffer_rolls_and_dedups():
    state = {"i": 0}

    def src():
        i = state["i"]
        state["i"] += 3
        idx = pd.date_range("2024-01-01", periods=5, freq="min") + pd.Timedelta(minutes=i)
        return pd.DataFrame({"p": np.arange(5.0) + i}, index=idx)  # overlaps by 2 samples each poll

    buf = LiveBuffer(CallableSource(src), max_rows=6)
    for _ in range(4):
        out = buf.poll()
    assert len(out) == 6 and out.index[-1] == pd.Timestamp("2024-01-01 00:13") and buf.report.duplicates_dropped == 6
    assert len(buf.latest(2)) == 2
    buf2 = LiveBuffer(CallableSource(src), max_age=pd.Timedelta(minutes=3))
    for _ in range(3):
        out = buf2.poll()
    assert out.index[-1] - out.index[0] <= pd.Timedelta(minutes=3)


def test_aggregate():
    df = hourly(2023, 2023).set_index("timestamp")[["p", "t"]]
    d = aggregate(df, "day")
    assert len(d) == 365 and d["t"].iloc[0] == 20
    m = aggregate(df, "month", "sum")
    assert len(m) == 12 and m["t"].iloc[0] == 20 * 744
    part = df.iloc[:10]
    assert aggregate(part, "day", min_fraction=0.9).isna().all().all()
