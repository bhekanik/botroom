import ctypes
import http.server
import os
from pathlib import Path
import shutil
import struct
import threading
import time
import tomllib
import urllib.error
import urllib.request

HOST_HOME = Path.home()
NODE = Path(shutil.which("node")).resolve().parent.parent
CODEX = HOST_HOME / ".local/share/mise/installs/codex/latest/bin/codex"

def gateway_configuration():
    with (HOST_HOME / ".codex/config.toml").open("rb") as file:
        config = tomllib.load(file)["model_providers"]["ai-gateway"]
    token = Path(config["auth"]["args"][0]).expanduser().read_text().strip()
    return config["base_url"], token

def relay():
    url, key = gateway_configuration()

    class Handler(http.server.BaseHTTPRequestHandler):
        def do_POST(self):
            body = self.rfile.read(int(self.headers["Content-Length"]))
            request = urllib.request.Request(url + "/responses", body, {
                "Authorization": "Bearer " + key, "Content-Type": "application/json",
            })
            try:
                response = urllib.request.urlopen(request, timeout=330)
            except urllib.error.HTTPError as error:
                response = error
            except TimeoutError:
                self.send_error(504)
                return
            with response:
                self.send_response(response.status if hasattr(response, "status") else response.code)
                self.send_header("Content-Type", response.headers.get("Content-Type", "application/json"))
                self.end_headers()
                try:
                    while data := response.read1(65536):
                        self.wfile.write(data)
                        self.wfile.flush()
                except (BrokenPipeError, ConnectionResetError, TimeoutError):
                    pass

        def log_message(self, *_args):
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    return server

def command(root, session, deps, port, prompt):
    args = [
        "bwrap", "--die-with-parent", "--new-session", "--unshare-pid", "--clearenv",
        "--ro-bind", "/usr", "/usr", "--symlink", "usr/bin", "/bin",
        "--symlink", "usr/lib", "/lib", "--symlink", "usr/lib64", "/lib64",
        "--ro-bind", "/etc", "/etc", "--proc", "/proc", "--dev", "/dev",
        "--tmpfs", "/tmp", "--tmpfs", "/home", "--dir", str(HOST_HOME),
        "--bind", str(session), str(HOST_HOME / ".codex"),
        "--ro-bind", str(CODEX.parent), "/opt/codex",
        "--ro-bind", str(NODE), "/opt/node",
        "--bind", str(root), "/repo",
        "--setenv", "HOME", str(HOST_HOME),
        "--setenv", "PATH", "/opt/node/bin:/usr/bin:/bin",
        "--setenv", "SHELL", "/bin/bash", "--setenv", "LANG", "C.UTF-8",
        "--chdir", "/repo",
    ]
    for directory in ("node_modules", "web/node_modules"):
        (root / directory).mkdir(exist_ok=True)
        args.extend(["--ro-bind", str(deps / directory), "/repo/" + directory])
    for directory in (".vite", ".vite-temp", ".vitest-cache"):
        if (deps / "web/node_modules" / directory).exists():
            args.extend(["--tmpfs", "/repo/web/node_modules/" + directory])
    return args + [
        "/opt/codex/codex", "exec", "--json", "--color", "never",
        "--ignore-user-config", "--ignore-rules", "-s", "workspace-write",
        "-m", "gpt-6.2-sol", "-c", 'model_reasoning_effort="medium"',
        "-c", 'model_provider="eval"', "-c", 'model_providers.eval.name="Eval"',
        "-c", f'model_providers.eval.base_url="http://127.0.0.1:{port}/v1"',
        "-c", 'model_providers.eval.wire_api="responses"',
        "-c", "model_providers.eval.stream_idle_timeout_ms=280000",
        "-c", "features.memories=false", "-c", "features.shell_snapshot=false",
        "-c", 'approval_policy="never"', "-c", "features.multi_agent=false", prompt,
    ]

class AccessLog:
    def __init__(self, root, paths):
        self.root = root
        libc = ctypes.CDLL(None, use_errno=True)
        self.fd = libc.inotify_init1(os.O_NONBLOCK | os.O_CLOEXEC)
        if self.fd < 0:
            raise OSError(ctypes.get_errno(), "inotify_init1")
        self.paths = {}
        for file in paths:
            path = root / file
            if path.is_symlink() or not path.is_file():
                continue
            watch = libc.inotify_add_watch(self.fd, os.fsencode(path), 0x00000021)
            if watch < 0:
                raise OSError(ctypes.get_errno(), "inotify_add_watch", str(path))
            self.paths[watch] = file
        self.events = []
        self.done = threading.Event()

    def __enter__(self):
        def read():
            while True:
                try:
                    data = os.read(self.fd, 65536)
                except BlockingIOError:
                    if self.done.wait(0.025):
                        return
                    continue
                index = 0
                while index < len(data):
                    watch, mask, _, size = struct.unpack_from("iIII", data, index)
                    index += 16 + size
                    self.events.append({
                        "time_ns": time.time_ns(), "mask": mask,
                        "file": self.paths.get(watch, "<overflow>"),
                        "read": bool(mask & 1), "open": bool(mask & 32),
                    })
        self.thread = threading.Thread(target=read)
        self.thread.start()
        return self

    def __exit__(self, *_args):
        self.done.set()
        self.thread.join()
        os.close(self.fd)
