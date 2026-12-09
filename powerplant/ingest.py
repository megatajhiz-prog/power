"""Time-series data entry (SRS section 3.1): manual, Excel and online (live) sources.

Offline modes (manual, Excel) take a TimeRange: first year .. last year, and inside each year an
optional window given as months, days or hours. Online mode has no range: it always serves the
latest data (rolling buffer).

Everything returns a pandas DataFrame with a sorted, de-duplicated DatetimeIndex, ready for
powerplant.core.validation, plus an IngestReport describing what was dropped or repaired.
"""
from __future__ import annotations

import calendar
from dataclasses import dataclass, field
from typing import Callable, Dict, Iterable, List, Mapping, Optional, Sequence, Tuple, Union

import numpy as np
import pandas as pd

KINDS = ("month", "day", "hour")


@dataclass(frozen=True)
class Window:
    """A sub-range inside one year.

    kind='month': start=(m,),       end=(m,)        -> whole months, both included
    kind='day'  : start=(m, d),     end=(m, d)      -> whole days, both included
    kind='hour' : start=(m, d, h),  end=(m, d, h)   -> whole hours, both included
    """
    kind: str
    start: Tuple[int, ...]
    end: Tuple[int, ...]

    def bounds(self, year: int) -> Tuple[pd.Timestamp, pd.Timestamp]:
        if self.kind not in KINDS:
            raise ValueError(f"kind must be one of {KINDS}")
        n = {"month": 1, "day": 2, "hour": 3}[self.kind]
        if len(self.start) != n or len(self.end) != n:
            raise ValueError(f"{self.kind} window needs {n}-tuples")
        t0 = _floor(year, self.start, self.kind)
        t1 = _floor(year, self.end, self.kind) + _unit(self.kind) - pd.Timedelta(nanoseconds=1)
        if t1 < t0:
            raise ValueError(f"window end before start in {year}")
        return t0, t1


def _unit(kind: str):
    return {"month": pd.offsets.MonthBegin(1), "day": pd.Timedelta(days=1), "hour": pd.Timedelta(hours=1)}[kind]


def _floor(year: int, parts: Sequence[int], kind: str) -> pd.Timestamp:
    m = parts[0]
    if not 1 <= m <= 12:
        raise ValueError("month must be 1..12")
    d = parts[1] if len(parts) > 1 else 1
    if not 1 <= d <= calendar.monthrange(year, m)[1]:
        raise ValueError(f"day {d} invalid for {year}-{m:02d}")
    h = parts[2] if len(parts) > 2 else 0
    if not 0 <= h <= 23:
        raise ValueError("hour must be 0..23")
    return pd.Timestamp(year=year, month=m, day=d, hour=h)


@dataclass
class TimeRange:
    """First year .. last year (both included) with optional per-year windows.

    `default` applies to every year without an entry in `per_year`; if both are missing the whole
    year is used. Windows of different years may differ (e.g. 2022 whole, 2023 only June..August,
    2024 only one day).
    """
    first_year: int
    last_year: int
    default: Optional[Window] = None
    per_year: Dict[int, Window] = field(default_factory=dict)

    def __post_init__(self):
        if self.last_year < self.first_year:
            raise ValueError("last_year before first_year")
        bad = [y for y in self.per_year if not self.first_year <= y <= self.last_year]
        if bad:
            raise ValueError(f"per_year windows outside the year range: {bad}")

    def intervals(self) -> List[Tuple[pd.Timestamp, pd.Timestamp]]:
        out = []
        for y in range(self.first_year, self.last_year + 1):
            w = self.per_year.get(y, self.default)
            if w is None:
                out.append((pd.Timestamp(year=y, month=1, day=1), pd.Timestamp(year=y + 1, month=1, day=1) - pd.Timedelta(nanoseconds=1)))
            else:
                out.append(w.bounds(y))
        return out

    def mask(self, index: pd.DatetimeIndex) -> np.ndarray:
        m = np.zeros(len(index), dtype=bool)
        for t0, t1 in self.intervals():
            m |= (index >= t0) & (index <= t1)
        return m

    def apply(self, df: pd.DataFrame) -> pd.DataFrame:
        return df.loc[self.mask(df.index)]


@dataclass
class IngestReport:
    source: str
    rows_in: int = 0
    rows_out: int = 0
    unparsed_time: int = 0
    duplicates_dropped: int = 0
    outside_range: int = 0
    nonnumeric_cells: Dict[str, int] = field(default_factory=dict)
    unmapped_columns: List[str] = field(default_factory=list)
    step_seconds: Optional[float] = None
    missing_samples: int = 0
    notes: List[str] = field(default_factory=list)


def detect_step(index: pd.DatetimeIndex) -> Optional[float]:
    if len(index) < 2:
        return None
    return float(pd.Series(index).diff().dropna().dt.total_seconds().median())


def _finish(df: pd.DataFrame, rep: IngestReport, tr: Optional[TimeRange]) -> Tuple[pd.DataFrame, IngestReport]:
    df = df.sort_index()
    dup = df.index.duplicated(keep="last")
    rep.duplicates_dropped = int(dup.sum())
    df = df[~dup]
    if tr is not None:
        n = len(df)
        df = tr.apply(df)
        rep.outside_range = n - len(df)
    rep.rows_out = len(df)
    rep.step_seconds = detect_step(df.index)
    if rep.step_seconds and len(df) > 1:
        expected = int(round((df.index[-1] - df.index[0]).total_seconds() / rep.step_seconds)) + 1
        rep.missing_samples = max(0, expected - len(df))
    return df, rep


def _clean_frame(raw: pd.DataFrame, time_col: str, mapping: Optional[Mapping[str, str]], rep: IngestReport,
                 tz: Optional[str], dayfirst: bool = False) -> pd.DataFrame:
    if time_col not in raw.columns:
        raise KeyError(f"time column '{time_col}' not found; columns: {list(raw.columns)}")
    rep.rows_in = len(raw)
    t = pd.to_datetime(raw[time_col], errors="coerce", dayfirst=dayfirst)
    rep.unparsed_time = int(t.isna().sum())
    df = raw.drop(columns=[time_col])[~t.isna()].copy()
    idx = pd.DatetimeIndex(t[~t.isna()])
    if tz:
        idx = idx.tz_localize(tz, ambiguous="NaT", nonexistent="shift_forward").tz_convert("UTC").tz_localize(None)
        keep = ~idx.isna()
        df, idx = df[keep], idx[keep]
    df.index = idx
    df.index.name = "timestamp"
    if mapping is not None:
        rep.unmapped_columns = [c for c in df.columns if c not in mapping]
        df = df[[c for c in df.columns if c in mapping]].rename(columns=dict(mapping))
    for c in df.columns:
        num = pd.to_numeric(df[c], errors="coerce")
        bad = int((num.isna() & df[c].notna()).sum())
        if bad:
            rep.nonnumeric_cells[c] = bad
        df[c] = num
    return df


# ---------------------------------------------------------------- manual
def from_records(records: Iterable[Mapping], time_key: str = "timestamp", time_range: Optional[TimeRange] = None,
                 mapping: Optional[Mapping[str, str]] = None, tz: Optional[str] = None) -> Tuple[pd.DataFrame, IngestReport]:
    """Manual entry: list of dicts, one per time stamp ({'timestamp': ..., 'p_gen_mw': ..., ...})."""
    raw = pd.DataFrame(list(records))
    rep = IngestReport("manual")
    if raw.empty:
        return pd.DataFrame(index=pd.DatetimeIndex([], name="timestamp")), rep
    df = _clean_frame(raw, time_key, mapping, rep, tz)
    return _finish(df, rep, time_range)


def from_text(text: str, time_range: Optional[TimeRange] = None, mapping: Optional[Mapping[str, str]] = None,
              sep: Optional[str] = None, tz: Optional[str] = None) -> Tuple[pd.DataFrame, IngestReport]:
    """Manual entry by pasting a table (tab/semicolon/comma separated; first column = time, first row = tags)."""
    import io
    raw = pd.read_csv(io.StringIO(text.strip()), sep=sep, engine="python")
    rep = IngestReport("manual-paste")
    df = _clean_frame(raw, raw.columns[0], mapping, rep, tz)
    return _finish(df, rep, time_range)


# ---------------------------------------------------------------- Excel / CSV
def read_excel(path: str, sheet: Union[str, int, None] = 0, time_col: str = "timestamp",
               time_range: Optional[TimeRange] = None, mapping: Optional[Mapping[str, str]] = None,
               tz: Optional[str] = None, header_row: int = 0, skip_rows_after_header: int = 0,
               dayfirst: bool = False) -> Tuple[pd.DataFrame, IngestReport]:
    """Excel (.xlsx/.xls) or CSV file. `skip_rows_after_header` skips a units row under the tag names."""
    if str(path).lower().endswith((".csv", ".txt")):
        raw = pd.read_csv(path, header=header_row)
    else:
        raw = pd.read_excel(path, sheet_name=sheet, header=header_row)
    if skip_rows_after_header:
        raw = raw.iloc[skip_rows_after_header:].reset_index(drop=True)
    rep = IngestReport("excel")
    df = _clean_frame(raw, time_col, mapping, rep, tz, dayfirst)
    return _finish(df, rep, time_range)


# ---------------------------------------------------------------- online
class OnlineSource:
    """Adapter interface. Subclass for OPC UA / MQTT / historian REST / Modbus.

    `read()` returns a DataFrame (DatetimeIndex) of the samples that arrived since the last call.
    Concrete protocol adapters are NOT part of this module; they plug in here.
    """
    def read(self) -> pd.DataFrame:
        raise NotImplementedError


class CallableSource(OnlineSource):
    def __init__(self, fn: Callable[[], pd.DataFrame]):
        self.fn = fn

    def read(self) -> pd.DataFrame:
        return self.fn()


class LiveBuffer:
    """Rolling window of the newest data. No time range: the analysis always sees 'now'.

    `max_rows` bounds memory; `max_age` (pd.Timedelta) drops older samples as well.
    Duplicate time stamps (re-sent samples) keep the newest value.
    """
    def __init__(self, source: OnlineSource, max_rows: int = 100_000, max_age: Optional[pd.Timedelta] = None,
                 mapping: Optional[Mapping[str, str]] = None):
        self.source, self.max_rows, self.max_age, self.mapping = source, max_rows, max_age, mapping
        self.df = pd.DataFrame()
        self.report = IngestReport("online")

    def poll(self) -> pd.DataFrame:
        new = self.source.read()
        if new is None or new.empty:
            return self.df
        if not isinstance(new.index, pd.DatetimeIndex):
            raise TypeError("online source must return a DatetimeIndex")
        if self.mapping is not None:
            self.report.unmapped_columns = [c for c in new.columns if c not in self.mapping]
            new = new[[c for c in new.columns if c in self.mapping]].rename(columns=dict(self.mapping))
        self.report.rows_in += len(new)
        df = pd.concat([self.df, new]) if not self.df.empty else new
        df = df.sort_index()
        dup = df.index.duplicated(keep="last")
        self.report.duplicates_dropped += int(dup.sum())
        df = df[~dup]
        if self.max_age is not None:
            df = df[df.index >= df.index[-1] - self.max_age]
        self.df = df.iloc[-self.max_rows:]
        self.report.rows_out = len(self.df)
        self.report.step_seconds = detect_step(self.df.index)
        return self.df

    def latest(self, n: int = 1) -> pd.DataFrame:
        return self.df.iloc[-n:]


# ---------------------------------------------------------------- helpers
_RULE = {"hour": "h", "day": "D", "month": "MS"}


def aggregate(df: pd.DataFrame, level: str, how: str = "mean", min_fraction: float = 0.0) -> pd.DataFrame:
    """Aggregate to hour/day/month. `how` = mean | sum | min | max. Rows with too few samples -> NaN."""
    if level not in KINDS:
        raise ValueError(f"level must be one of {KINDS}")
    g = df.resample(_RULE[level])
    out = getattr(g, how)()
    if min_fraction > 0:
        step = detect_step(df.index)
        if step:
            cnt = g.count()
            full = {"hour": 3600, "day": 86400}.get(level)
            for ts in out.index:
                span = full if full else calendar.monthrange(ts.year, ts.month)[1] * 86400
                exp = span / step
                out.loc[ts, cnt.loc[ts] < min_fraction * exp] = np.nan
    return out
