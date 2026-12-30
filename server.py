"""RetailFlow - local web server.

Serves the dashboard and runs the Hadoop pipeline on uploaded CSV files.
Uses only the Python standard library. Run: python3 server.py
"""
import json
import os
import re
import subprocess
import threading
import time
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import unquote, urlparse

from dataset_check import check_header

ROOT = os.path.dirname(os.path.abspath(__file__))
PORT = int(os.environ.get("PORT", "8000"))
MAX_UPLOAD = 100 * 1024 * 1024
BUILT_IN = ("retail_sales", "festival_sales")
# Only these folders are reachable from the browser.
PUBLIC = {"dashboard_data": os.path.join(ROOT, "dashboard_data"),
          "reports": os.path.join(ROOT, "reports")}

lock = threading.Lock()
job = {"state": "idle", "step": "", "dataset": "", "error": "", "started": 0, "seconds": 0}


def run_job(path, name):
    error = ""
    try:
        process = subprocess.Popen(
            [os.path.join(ROOT, "run_hadoop.sh"), path, name], cwd=ROOT, text=True,
            stdout=subprocess.PIPE, stderr=subprocess.STDOUT)
        for line in process.stdout:
            line = line.strip()
            if line.startswith("STEP: "):
                with lock:
                    job["step"] = line[6:]
            elif line.startswith("ERROR: "):
                error = line[7:]
        if process.wait() != 0 and not error:
            error = "The Hadoop job stopped unexpectedly. Check the logs folder."
    except OSError as problem:
        error = f"Could not start the Hadoop job: {problem}"
    with lock:
        job.update(state="failed" if error else "done", error=error,
                   seconds=round(time.time() - job["started"]))


def start_job(path, name):
    """Start a job, or return False when one is already running."""
    with lock:
        if job["state"] == "running":
            return False
        job.update(state="running", step="Starting", dataset=name, error="",
                   started=time.time(), seconds=0)
    threading.Thread(target=run_job, args=(path, name), daemon=True).start()
    return True


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=os.path.join(ROOT, "frontend"), **kwargs)

    def log_message(self, *args):
        pass

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        self.send_header("X-Content-Type-Options", "nosniff")
        super().end_headers()

    def local_request(self):
        """Reject requests that other websites make to this server."""
        allowed = {f"localhost:{PORT}", f"127.0.0.1:{PORT}"}
        origin = self.headers.get("Origin")
        return (self.headers.get("Host") in allowed
                and (origin is None or urlparse(origin).netloc in allowed))

    def reply(self, status, body):
        data = json.dumps(body).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def translate_path(self, path):
        parts = unquote(urlparse(path).path).strip("/").split("/")
        if len(parts) == 2 and parts[0] in PUBLIC:
            return os.path.join(PUBLIC[parts[0]], os.path.basename(parts[1]))
        if parts in [["data", f"{name}.csv"] for name in BUILT_IN]:
            return os.path.join(ROOT, parts[1])
        return super().translate_path(path)

    def list_directory(self, path):
        self.send_error(404)

    def do_GET(self):
        if not self.local_request():
            return self.reply(403, {"error": "Local requests only."})
        if urlparse(self.path).path == "/api/job":
            with lock:
                status = dict(job)
            if status["state"] == "running":
                status["seconds"] = round(time.time() - status["started"])
            return self.reply(200, status)
        return super().do_GET()

    def do_POST(self):
        self.close_connection = True
        if not self.local_request():
            return self.reply(403, {"error": "Local requests only."})
        path = urlparse(self.path).path
        if path in [f"/api/run/{name}" for name in BUILT_IN]:
            file = path.rsplit("/", 1)[1] + ".csv"
            started = start_job(os.path.join(ROOT, file), file)
        elif path == "/api/upload":
            saved = self.save_upload()
            if not saved:
                return None
            started = start_job(*saved)
            if not started:
                os.remove(saved[0])
        else:
            return self.reply(404, {"error": "Not found."})
        if not started:
            return self.reply(409, {"error": "A Hadoop job is already running. Wait for it to finish."})
        return self.reply(202, {"ok": True})

    def save_upload(self):
        try:
            size = int(self.headers.get("Content-Length", ""))
        except ValueError:
            size = 0
        if size <= 0:
            self.reply(400, {"error": "The file is empty."})
            return None
        if size > MAX_UPLOAD:
            self.reply(413, {"error": "The file is larger than 100 MB."})
            return None
        name = os.path.basename(unquote(self.headers.get("X-Filename", "upload.csv")))
        name = re.sub(r"[^\w. ()-]", "_", name).lstrip("-")[:80] or "upload.csv"
        folder = os.path.join(ROOT, "uploads")
        os.makedirs(folder, exist_ok=True)
        path = os.path.join(folder, f"{time.time_ns()}.csv")
        left = size
        with open(path, "wb") as file:
            while left:
                chunk = self.rfile.read(min(left, 1 << 20))
                if not chunk:
                    break
                file.write(chunk)
                left -= len(chunk)
        error = "The upload was cut off. Try again." if left else check_header(path)
        if error:
            os.remove(path)
            self.reply(400, {"error": error})
            return None
        return path, name


if __name__ == "__main__":
    print(f"RetailFlow is running at http://localhost:{PORT} (Ctrl+C to stop)")
    try:
        ThreadingHTTPServer(("127.0.0.1", PORT), Handler).serve_forever()
    except KeyboardInterrupt:
        print("\nStopped.")
