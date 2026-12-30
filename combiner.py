"""RetailFlow - Hadoop Streaming combiner.

Pre-aggregates mapper output on the map side so far fewer records are
shuffled. Input and output use the same six-field value format, which keeps
the final reducer result identical whether Hadoop runs it zero or many times.
"""
import sys

sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")

current, totals = None, None


def emit():
    if current is not None:
        print(current + "\t" + ",".join(str(v) for v in totals))


for line in sys.stdin:
    key, raw = line.rstrip("\n").split("\t", 1)
    f = raw.split(",")
    values = [float(f[0]), int(f[1]), int(f[2]), float(f[3]), float(f[4]), float(f[5])]
    if key != current:
        emit()
        current, totals = key, values
    else:
        for i in range(4):
            totals[i] += values[i]
        totals[4] = min(totals[4], values[4])
        totals[5] = max(totals[5], values[5])

emit()
