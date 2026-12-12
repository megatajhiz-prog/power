"""Windows entry point: start the local service and open PFD Studio in the default browser."""
import socket
import sys
import threading
import webbrowser


def free_port(preferred=8080):
    for p in [preferred] + list(range(8081, 8100)):
        s = socket.socket()
        try:
            s.bind(("127.0.0.1", p))
            s.close()
            return p
        except OSError:
            s.close()
    raise SystemExit("no free port in 8080-8099")


def main():
    from powerplant import api
    port = free_port()
    url = f"http://127.0.0.1:{port}/studio"
    print(f"Power Plant Efficiency running at {url}\nClose this window to stop.")
    threading.Timer(1.5, lambda: webbrowser.open(url)).start()
    api.serve(port)


if __name__ == "__main__":
    sys.exit(main())
