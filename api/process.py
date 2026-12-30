"""RetailFlow - processes uploaded files on the Vercel version of the site.

Vercel cannot run Hadoop, so this runs the same mapper, combiner, reducer and
report scripts one after another in Python, with a sort in between.
"""
import gzip
import io
import json
import os
import re
import runpy
import sys
import tempfile
import threading
import time
from http.server import BaseHTTPRequestHandler
from urllib.parse import unquote

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, ROOT)
from dataset_check import check_header  # noqa: E402

MAX_UPLOAD = 4_400_000  # Vercel rejects request bodies over 4.5 MB
# The dashboard uses shorter names for these two reports (see reportFiles in script.js).
SHORT_NAMES = {"daily_sales": "daily", "hourly_sales": "hourly"}
lock = threading.Lock()  # the scripts share stdin and stdout, so run one job at a time


def run_script(name, data=b"", args=()):
    """Run a pipeline script with the given stdin and return its stdout."""
    saved = sys.stdin, sys.stdout, sys.argv
    output = io.BytesIO()
    sys.stdin = io.TextIOWrapper(io.BytesIO(data), encoding="utf-8")
    sys.stdout = io.TextIOWrapper(output, encoding="utf-8")
    sys.argv = [name, *args]
    try:
        runpy.run_path(os.path.join(ROOT, name), run_name="__main__")
        sys.stdout.flush()
        return output.getvalue()
    finally:
        sys.stdin, sys.stdout, sys.argv = saved


def shuffle(data):
    return b"".join(sorted(data.splitlines(keepends=True)))


def process(body, name):
    """Return (result, None) or (None, error message)."""
    with tempfile.TemporaryDirectory() as folder:
        source, results = os.path.join(folder, "in.csv"), os.path.join(folder, "results.txt")
        with open(source, "wb") as file:
            file.write(body)
        error = check_header(source)
        if error:
            return None, error

        started = time.time()
        mapped = run_script("mapper.py", body)
        combined = run_script("combiner.py", shuffle(mapped))
        reduced = run_script("reducer.py", combined)
        with open(results, "wb") as file:
            file.write(reduced)
        try:
            run_script("generate_reports.py", args=[
                "--input", results, "--json-dir", folder, "--csv-dir", folder, "--dataset", name])
        except SystemExit as problem:
            return None, str(problem).replace("ERROR: ", "")

        data, files = {}, {}
        for item in os.listdir(folder):
            with open(os.path.join(folder, item), encoding="utf-8") as file:
                if item.endswith(".json"):
                    data[SHORT_NAMES.get(item[:-5], item[:-5])] = json.load(file)
                elif item.endswith(".csv") and item != "in.csv":
                    files[item] = file.read()
        data["job"].update(
            engine="python", seconds=round(time.time() - started, 1),
            map_input_records=len(body.splitlines()), map_output_records=mapped.count(b"\n"),
            combine_output_records=combined.count(b"\n"), reduce_output_records=reduced.count(b"\n"))
        return {**data, "files": files}, None


class handler(BaseHTTPRequestHandler):
    def reply(self, status, body):
        data = gzip.compress(json.dumps(body).encode())
        self.send_response(status)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Encoding", "gzip")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    def do_POST(self):
        try:
            size = int(self.headers.get("Content-Length", ""))
        except ValueError:
            size = 0
        if size <= 0:
            return self.reply(400, {"error": "The file is empty."})
        if size > MAX_UPLOAD:
            return self.reply(413, {"error": "This website accepts files up to 4.4 MB."})
        name = os.path.basename(unquote(self.headers.get("X-Filename", "upload.csv")))
        name = re.sub(r"[^\w. ()-]", "_", name)[:80] or "upload.csv"
        try:
            with lock:
                result, error = process(self.rfile.read(size), name)
        except Exception as problem:
            print(f"Processing failed: {problem!r}", file=sys.stderr)
            return self.reply(500, {"error": "The file could not be processed."})
        return self.reply(400, {"error": error}) if error else self.reply(200, result)
