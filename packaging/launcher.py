"""Windows entry point: start the local service and open PFD Studio in the default browser.

Options (used when Integra starts the service for you):
  --port N       listen on exactly this port (fail instead of choosing another one)
  --no-browser   do not open a browser window
"""
import argparse
import socket
import sys
import threading
import webbrowser


def port_is_free(port):
    s = socket.socket()
    try:
        s.bind(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        s.close()


def pick_port(requested=None, preferred=8080):
    """The requested port if given (error when busy), otherwise the first free port from `preferred`."""
    if requested is not None:
        if not port_is_free(requested):
            raise SystemExit(f"port {requested} is already in use")
        return requested
    for p in [preferred] + list(range(preferred + 1, preferred + 20)):
        if port_is_free(p):
            return p
    raise SystemExit(f"no free port in {preferred}-{preferred + 19}")


def parse_args(argv=None):
    ap = argparse.ArgumentParser(prog="PowerPlantEE", description="Power Plant Efficiency local service")
    ap.add_argument("--port", type=int, default=None, help="port to listen on (1024-65535)")
    ap.add_argument("--no-browser", action="store_true", help="do not open a browser window")
    args = ap.parse_args(argv)
    if args.port is not None and not 1024 <= args.port <= 65535:
        ap.error("--port must be between 1024 and 65535")
    return args


def main(argv=None):
    args = parse_args(argv)
    from powerplant import api
    port = pick_port(args.port)
    url = f"http://127.0.0.1:{port}/studio"
    print(f"Power Plant Efficiency running at {url}\nClose this window to stop.", flush=True)
    if not args.no_browser:
        threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    api.serve(port)


if __name__ == "__main__":
    sys.exit(main())
