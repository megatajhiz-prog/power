import types
from datetime import datetime

import numpy as np
import pandas as pd
import pytest

from powerplant.ingest import LiveBuffer
from powerplant.online import MqttSource, OpcUaSource, parse_payload


# ------------------------------------------------------------------ fakes
class FakeNode:
    def __init__(self, vals):
        self.vals, self.i = vals, 0

    def read_data_value(self):
        v = self.vals[min(self.i, len(self.vals) - 1)]
        self.i += 1
        if isinstance(v, Exception):
            raise v
        val = v[0] if isinstance(v, tuple) else v
        ts = v[1] if isinstance(v, tuple) else None
        return types.SimpleNamespace(Value=types.SimpleNamespace(Value=val), SourceTimestamp=ts, ServerTimestamp=None)


class FakeOpc:
    def __init__(self, nodes, fail_connect=False):
        self.nodes, self.connected, self.fail = nodes, False, fail_connect

    def connect(self):
        if self.fail:
            raise OSError("refused")
        self.connected = True

    def disconnect(self):
        self.connected = False

    def get_node(self, nid):
        return self.nodes[nid]


class FakeMqtt:
    def __init__(self):
        self.subs, self.started = [], False

    def username_pw_set(self, u, p): self.user = (u, p)
    def connect(self, h, p): self.addr = (h, p)
    def loop_start(self): self.started = True
    def loop_stop(self): self.started = False
    def disconnect(self): pass
    def subscribe(self, t, q): self.subs.append((t, q))

    def deliver(self, topic, payload):
        self.on_message(self, None, types.SimpleNamespace(topic=topic, payload=payload))


# ------------------------------------------------------------------ OPC UA
def test_opcua_reads_row_with_source_time():
    t0 = datetime(2024, 5, 1, 12, 0, 0)
    nodes = {"n1": FakeNode([(100.0, t0)]), "n2": FakeNode([(25.5, t0)])}
    src = OpcUaSource("opc.tcp://x", {"p_el_kw": "n1", "t_amb_c": "n2"}, client_factory=lambda e: FakeOpc(nodes))
    df = src.read()
    assert list(df.columns) == ["p_el_kw", "t_amb_c"]
    assert df.index[0] == pd.Timestamp(t0) and df.iloc[0].tolist() == [100.0, 25.5]


def test_opcua_bad_node_gives_nan_and_non_numeric_nan():
    nodes = {"n1": FakeNode([50.0]), "n2": FakeNode([RuntimeError("BadNodeIdUnknown")]), "n3": FakeNode(["text"])}
    src = OpcUaSource("e", {"a": "n1", "b": "n2", "c": "n3"}, client_factory=lambda e: FakeOpc(nodes))
    df = src.read()
    assert df["a"].iloc[0] == 50.0 and np.isnan(df["b"].iloc[0]) and np.isnan(df["c"].iloc[0])
    assert "b:" in src.last_error


def test_opcua_connection_failure_returns_empty_then_recovers():
    state = {"fail": True}
    nodes = {"n1": FakeNode([1.0, 2.0])}

    def factory(e):
        return FakeOpc(nodes, fail_connect=state["fail"])
    src = OpcUaSource("e", {"a": "n1"}, client_factory=factory)
    assert src.read().empty and "connect" in src.last_error
    state["fail"] = False
    assert src.read()["a"].iloc[0] == 1.0


def test_opcua_all_nodes_failing_drops_session():
    nodes = {"n1": FakeNode([OSError("lost")])}
    src = OpcUaSource("e", {"a": "n1"}, client_factory=lambda e: FakeOpc(nodes))
    assert src.read().empty and src.reconnects == 1 and src._client is None


def test_opcua_needs_nodes():
    with pytest.raises(ValueError):
        OpcUaSource("e", {})


# ------------------------------------------------------------------ MQTT payloads
def test_parse_bare_number_and_json_forms():
    assert parse_payload(b"101.5", "p")[0][1] == {"p": 101.5}
    assert parse_payload("7", "p")[0][1] == {"p": 7.0}
    t, d = parse_payload(b'{"value": 3.5, "ts": "2024-05-01T12:00:00Z"}', "p")[0]
    assert t == datetime(2024, 5, 1, 12) and d == {"p": 3.5}
    t, d = parse_payload(b'{"p_el_kw": 1, "t_amb_c": 2, "ts": 1714564800}', "x")[0]
    assert t == datetime(2024, 5, 1, 12) and d == {"p_el_kw": 1.0, "t_amb_c": 2.0}
    assert len(parse_payload(b'[{"value":1,"ts":1714564800},{"value":2,"ts":1714564801000}]', "p")) == 2
    assert parse_payload(b"", "p") == [] and parse_payload(b"abc", "p") == [] and parse_payload(b"\xff\xfe", "p") == []


def test_parse_timezone_converted_to_utc():
    t, _ = parse_payload(b'{"value": 1, "ts": "2024-05-01T15:30:00+03:30"}', "p")[0]
    assert t == datetime(2024, 5, 1, 12, 0)


# ------------------------------------------------------------------ MQTT source
def make_mqtt(**kw):
    fake = FakeMqtt()
    src = MqttSource("broker", {"plant/gt1/power": "p_el_kw", "plant/+/amb": "t_amb_c", "all/#": "misc"},
                     client_factory=lambda: fake, **kw)
    return src, fake


def test_mqtt_subscribes_on_connect_and_drains():
    src, fake = make_mqtt(username="u", password="p")
    assert src.read().empty and fake.started and fake.user == ("u", "p") and fake.addr == ("broker", 1883)
    fake.on_connect(fake, None, {}, 0)
    assert {t for t, _ in fake.subs} == {"plant/gt1/power", "plant/+/amb", "all/#"} and src.connected
    fake.deliver("plant/gt1/power", b'{"value": 100, "ts": 1714564800}')
    fake.deliver("plant/gt1/amb", b'{"value": 20, "ts": 1714564800}')       # wildcard + same timestamp merges
    fake.deliver("plant/gt1/power", b'{"value": 101, "ts": 1714564801}')
    fake.deliver("other/topic", b"5")                                       # not subscribed column -> ignored
    df = src.read()
    assert len(df) == 2 and df["p_el_kw"].tolist() == [100.0, 101.0] and df["t_amb_c"].iloc[0] == 20.0
    assert src.read().empty                                                  # drained


def test_mqtt_bounded_buffer_counts_dropped():
    src, fake = make_mqtt(max_pending=3)
    src.start()
    for i in range(5):
        fake.deliver("plant/gt1/power", f'{{"value": {i}, "ts": {1714564800 + i}}}'.encode())
    df = src.read()
    assert df["p_el_kw"].tolist() == [2.0, 3.0, 4.0] and src.dropped == 2 and src.received == 5


def test_topic_matching():
    m = MqttSource._match
    assert m("a/+/c", "a/b/c") and not m("a/+/c", "a/b/d") and m("a/#", "a/b/c/d") and not m("a/b", "a/b/c")


def test_close_stops_client():
    src, fake = make_mqtt()
    src.start(); src.close()
    assert not fake.started and src._client is None


# ------------------------------------------------------------------ plugs into LiveBuffer
def test_livebuffer_with_mqtt_source():
    src, fake = make_mqtt()
    buf = LiveBuffer(src, max_rows=10)
    buf.poll()
    for i in range(15):
        fake.deliver("plant/gt1/power", f'{{"value": {i}, "ts": {1714564800 + i}}}'.encode())
    df = buf.poll()
    assert len(df) == 10 and df["p_el_kw"].iloc[-1] == 14.0
