import importlib.util
import socket
import sys
from pathlib import Path

import pytest

spec = importlib.util.spec_from_file_location("launcher", Path(__file__).resolve().parent.parent / "packaging" / "launcher.py")
launcher = importlib.util.module_from_spec(spec)
spec.loader.exec_module(launcher)


def test_arguments():
    a = launcher.parse_args(["--no-browser", "--port", "9100"])
    assert a.no_browser and a.port == 9100
    assert launcher.parse_args([]).port is None and not launcher.parse_args([]).no_browser
    for bad in (["--port", "80"], ["--port", "70000"], ["--port", "x"]):
        with pytest.raises(SystemExit):
            launcher.parse_args(bad)


def test_requested_port_must_be_free_and_is_never_replaced():
    s = socket.socket()
    s.bind(("127.0.0.1", 0))
    busy = s.getsockname()[1]
    try:
        with pytest.raises(SystemExit):
            launcher.pick_port(busy)
        assert launcher.pick_port(None, preferred=busy) != busy   # no request: moves to the next free one
    finally:
        s.close()
    assert launcher.pick_port(busy) == busy                        # free again
