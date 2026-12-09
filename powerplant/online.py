"""Protocol adapters for the online (live) mode: OPC UA (polling) and MQTT (push).

Both are `ingest.OnlineSource` subclasses, so they plug into `LiveBuffer` unchanged:

    src = OpcUaSource("opc.tcp://host:4840", {"p_el_kw": "ns=2;s=GT1.Power", "t_amb_c": "ns=2;s=Amb.T"})
    buf = LiveBuffer(src, max_rows=20000)
    df = buf.poll()            # call periodically (e.g. every 1 s, or as often as the user chose)

The protocol libraries are imported lazily (`pip install asyncua`, `pip install paho-mqtt`), so the rest of the package
works without them. Both adapters accept an injected client/factory for tests and for site-specific wrappers.
Timestamps are naive UTC, like everywhere else in the package. Values that are not numeric become NaN.
"""
from __future__ import annotations

import json
import threading
from collections import deque
from datetime import datetime, timezone
from typing import Any, Callable, Deque, Dict, Mapping, Optional

import numpy as np
import pandas as pd

from .ingest import OnlineSource


def _utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _to_float(v: Any) -> float:
    if isinstance(v, bool):
        return float(v)
    try:
        return float(v)
    except (TypeError, ValueError):
        return float("nan")


def _naive_utc(ts: Any) -> datetime:
    """datetime / epoch seconds / ISO string -> naive UTC datetime."""
    if ts is None:
        return _utc_now()
    if isinstance(ts, (int, float)):
        # epoch seconds, or milliseconds when clearly too large
        t = float(ts) / (1000.0 if abs(ts) > 1e11 else 1.0)
        return datetime.fromtimestamp(t, tz=timezone.utc).replace(tzinfo=None)
    t = pd.Timestamp(ts)
    if t.tzinfo is not None:
        t = t.tz_convert("UTC").tz_localize(None)
    return t.to_pydatetime()


# --------------------------------------------------------------------------- OPC UA
class OpcUaSource(OnlineSource):
    """Poll a set of OPC UA nodes. `nodes` maps column name -> NodeId string.

    Each `read()` returns one row (timestamp = server/source time of the newest value, or now when the server gives
    none). Set `use_source_time=False` to always stamp with the local clock. A failed read of one node gives NaN for
    that column; a lost connection is retried once on the next call (`reconnects` counts them).
    `client_factory(endpoint)` must return an object with connect(), disconnect(), get_node(id) whose node has
    read_data_value(); the default builds `asyncua.sync.Client`.
    """

    def __init__(self, endpoint: str, nodes: Mapping[str, str], *, use_source_time: bool = True, timeout_s: float = 4.0,
                 client_factory: Optional[Callable[[str], Any]] = None):
        if not nodes:
            raise ValueError("nodes must map at least one column to a NodeId")
        self.endpoint, self.nodes, self.use_source_time = endpoint, dict(nodes), use_source_time
        self.timeout_s = timeout_s
        self._factory = client_factory or self._default_factory
        self._client: Any = None
        self._handles: Dict[str, Any] = {}
        self.reconnects = 0
        self.last_error: Optional[str] = None

    def _default_factory(self, endpoint: str):
        try:
            from asyncua.sync import Client
        except ImportError as e:  # pragma: no cover - depends on the environment
            raise ImportError("OPC UA needs the 'asyncua' package: pip install asyncua") from e
        return Client(endpoint, timeout=self.timeout_s)

    def connect(self):
        self._client = self._factory(self.endpoint)
        self._client.connect()
        self._handles = {col: self._client.get_node(nid) for col, nid in self.nodes.items()}

    def close(self):
        if self._client is not None:
            try:
                self._client.disconnect()
            except Exception:  # noqa: BLE001
                pass
        self._client, self._handles = None, {}

    def read(self) -> pd.DataFrame:
        if self._client is None:
            try:
                self.connect()
            except Exception as e:  # noqa: BLE001
                self.last_error = f"connect: {type(e).__name__}: {e}"
                self.close()
                return pd.DataFrame()
        vals: Dict[str, float] = {}
        stamps = []
        failures = 0
        for col, node in self._handles.items():
            try:
                dv = node.read_data_value()
                vals[col] = _to_float(dv.Value.Value if hasattr(dv.Value, "Value") else dv.Value)
                st = getattr(dv, "SourceTimestamp", None) or getattr(dv, "ServerTimestamp", None)
                if st is not None:
                    stamps.append(_naive_utc(st))
            except Exception as e:  # noqa: BLE001
                vals[col] = float("nan")
                failures += 1
                self.last_error = f"{col}: {type(e).__name__}: {e}"
        if failures == len(self._handles):          # nothing answered: drop the session, reconnect next time
            self.close()
            self.reconnects += 1
            return pd.DataFrame()
        ts = max(stamps) if (stamps and self.use_source_time) else _utc_now()
        return pd.DataFrame([vals], index=pd.DatetimeIndex([ts]))


# --------------------------------------------------------------------------- MQTT
def parse_payload(payload: bytes | str, column: str) -> list[tuple[datetime, Dict[str, float]]]:
    """Decode one MQTT payload into [(timestamp, {column: value})].

    Accepted: a bare number ("101.3"); JSON number; JSON object {"value": v, "ts": t} (also "time"/"timestamp");
    JSON object of several tags {"p_el_kw": 1, "t_amb_c": 2, "ts": t} (keys other than the time key become columns);
    JSON list of such objects (batch). Anything else is ignored (empty list).
    """
    if isinstance(payload, (bytes, bytearray)):
        try:
            payload = payload.decode("utf-8")
        except UnicodeDecodeError:
            return []
    text = payload.strip()
    if not text:
        return []
    try:
        obj = json.loads(text)
    except ValueError:
        v = _to_float(text)
        return [(_utc_now(), {column: v})] if np.isfinite(v) else []

    def one(o) -> Optional[tuple[datetime, Dict[str, float]]]:
        if isinstance(o, (int, float)) and not isinstance(o, bool):
            return _utc_now(), {column: float(o)}
        if not isinstance(o, dict):
            return None
        ts = None
        for k in ("ts", "time", "timestamp"):
            if k in o:
                ts = o[k]
                break
        try:
            t = _naive_utc(ts)
        except Exception:  # noqa: BLE001
            return None
        if "value" in o:
            return t, {column: _to_float(o["value"])}
        d = {k: _to_float(v) for k, v in o.items() if k not in ("ts", "time", "timestamp")}
        return (t, d) if d else None

    items = obj if isinstance(obj, list) else [obj]
    out = [r for r in (one(i) for i in items) if r is not None]
    return out


class MqttSource(OnlineSource):
    """Subscribe to MQTT topics and buffer what arrives; `read()` drains the buffer into a DataFrame.

    `topics` maps topic -> column name (wildcards allowed; with a JSON multi-tag payload the column name is only the
    fallback). Messages are held in a bounded deque (`max_pending`; the oldest are dropped and counted in `dropped`).
    `client_factory()` must return a paho-style client (connect, subscribe, loop_start, loop_stop, disconnect and
    on_connect / on_message attributes); the default builds `paho.mqtt.client.Client` (v1 or v2 API).
    """

    def __init__(self, host: str, topics: Mapping[str, str], *, port: int = 1883, username: Optional[str] = None,
                 password: Optional[str] = None, qos: int = 0, max_pending: int = 100_000,
                 client_factory: Optional[Callable[[], Any]] = None, tls: bool = False):
        if not topics:
            raise ValueError("topics must map at least one topic to a column")
        self.host, self.port, self.topics, self.qos = host, port, dict(topics), qos
        self.username, self.password, self.tls = username, password, tls
        self._buf: Deque[tuple[datetime, Dict[str, float]]] = deque(maxlen=max_pending)
        self._lock = threading.Lock()
        self.dropped = 0
        self.received = 0
        self.connected = False
        self._factory = client_factory or self._default_factory
        self._client: Any = None

    def _default_factory(self):
        try:
            import paho.mqtt.client as mqtt
        except ImportError as e:  # pragma: no cover
            raise ImportError("MQTT needs the 'paho-mqtt' package: pip install paho-mqtt") from e
        ver = getattr(mqtt, "CallbackAPIVersion", None)
        return mqtt.Client(ver.VERSION2) if ver is not None else mqtt.Client()

    # topic matching with + and # wildcards
    @staticmethod
    def _match(pattern: str, topic: str) -> bool:
        p, t = pattern.split("/"), topic.split("/")
        for i, seg in enumerate(p):
            if seg == "#":
                return True
            if i >= len(t) or (seg != "+" and seg != t[i]):
                return False
        return len(p) == len(t)

    def _column_for(self, topic: str) -> Optional[str]:
        if topic in self.topics:
            return self.topics[topic]
        for pat, col in self.topics.items():
            if self._match(pat, topic):
                return col
        return None

    def _on_message(self, client, userdata, msg):
        col = self._column_for(msg.topic)
        if col is None:
            return
        rows = parse_payload(msg.payload, col)
        with self._lock:
            for r in rows:
                if len(self._buf) == self._buf.maxlen:
                    self.dropped += 1
                self._buf.append(r)
            self.received += len(rows)

    def _on_connect(self, client, userdata, *args):
        self.connected = True
        for t in self.topics:                     # (re)subscribe after every reconnect
            client.subscribe(t, self.qos)

    def _on_disconnect(self, client, userdata, *args):
        self.connected = False

    def start(self):
        if self._client is not None:
            return
        c = self._factory()
        if self.username is not None:
            c.username_pw_set(self.username, self.password)
        if self.tls and hasattr(c, "tls_set"):
            c.tls_set()
        c.on_connect, c.on_message, c.on_disconnect = self._on_connect, self._on_message, self._on_disconnect
        c.connect(self.host, self.port)
        c.loop_start()
        self._client = c

    def close(self):
        if self._client is not None:
            try:
                self._client.loop_stop()
                self._client.disconnect()
            except Exception:  # noqa: BLE001
                pass
        self._client, self.connected = None, False

    def read(self) -> pd.DataFrame:
        if self._client is None:
            self.start()
        with self._lock:
            items, self._buf = list(self._buf), deque(maxlen=self._buf.maxlen)
        if not items:
            return pd.DataFrame()
        # merge samples with the same timestamp into one row; later values win
        merged: Dict[datetime, Dict[str, float]] = {}
        for t, d in items:
            merged.setdefault(t, {}).update(d)
        df = pd.DataFrame.from_dict(merged, orient="index").sort_index()
        df.index = pd.DatetimeIndex(df.index)
        return df
