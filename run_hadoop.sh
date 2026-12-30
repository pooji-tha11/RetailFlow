#!/bin/bash
# RetailFlow: CSV -> HDFS -> Hadoop Streaming MapReduce -> dashboard reports
# Usage: ./run_hadoop.sh [path/to/data.csv] [name to show on the dashboard]
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
INPUT="${1:-$ROOT/retail_sales.csv}"
LABEL="${2:-$(basename "$INPUT")}"
PYTHON="${PYTHON:-$(command -v python3)}"
RUN_ID="$(date +%Y%m%d-%H%M%S)-$$"
# The built-in datasets have fixed HDFS paths; uploaded files get their own.
case "$INPUT" in
    "$ROOT/retail_sales.csv"|"$ROOT/festival_sales.csv") HDFS_IN="/retail/input/$(basename "$INPUT")";;
    *) HDFS_IN="/retail/input/uploads/$RUN_ID.csv";;
esac
HDFS_OUT="/retail/output-$RUN_ID"
mkdir -p "$ROOT/logs"
LOG="$ROOT/logs/job-$RUN_ID.log"
RESULT="$ROOT/logs/results-$RUN_ID.txt"

step() { echo "STEP: $1"; }
fail() { echo "ERROR: $1" >&2; exit 1; }

[ -f "$INPUT" ] || fail "Input file not found: $INPUT"
case "$ROOT" in *" "*) fail "Move the project to a folder without spaces in its path.";; esac
command -v hadoop >/dev/null || fail "hadoop is not on PATH."
HADOOP_HOME="${HADOOP_HOME:-$(cd "$(dirname "$(command -v hadoop)")/.." && pwd)}"
JAR="$(ls "$HADOOP_HOME"/share/hadoop/tools/lib/hadoop-streaming-*.jar | head -1)"

step "Testing mapper and reducer on 10 rows"
head -11 "$INPUT" | "$PYTHON" "$ROOT/mapper.py" | LC_ALL=C sort | "$PYTHON" "$ROOT/combiner.py" \
    | "$PYTHON" "$ROOT/reducer.py" >"$RESULT"
grep -Eq '^(TOTAL|INVALID)[|]' "$RESULT" || fail "Local test produced no output."

step "Checking HDFS"
port_open() { nc -z localhost "$1" >/dev/null 2>&1; }
if ! port_open 9000 || ! port_open 9866; then
    port_open 9000 || hdfs --daemon start namenode
    port_open 9866 || hdfs --daemon start datanode
    for _ in $(seq 1 30); do
        if port_open 9000 && port_open 9866; then break; fi
        sleep 1
    done
    port_open 9000 && port_open 9866 || fail "HDFS did not start. See $HADOOP_HOME/logs."
    hdfs dfsadmin -safemode wait >>"$LOG" 2>&1
fi

step "Copying dataset to HDFS"
hdfs dfs -mkdir -p "$(dirname "$HDFS_IN")" 2>>"$LOG"
hdfs dfs -put -f "$INPUT" "$HDFS_IN" 2>>"$LOG" || fail "Could not write to HDFS. See $LOG"

step "Running MapReduce job"
START=$(date +%s)
hadoop jar "$JAR" \
    -D mapreduce.job.name="RetailFlow $RUN_ID" \
    -D mapreduce.framework.name=local \
    -D mapreduce.job.reduces=1 \
    -input "$HDFS_IN" \
    -output "$HDFS_OUT" \
    -mapper "$PYTHON $ROOT/mapper.py" \
    -combiner "$PYTHON $ROOT/combiner.py" \
    -reducer "$PYTHON $ROOT/reducer.py" >>"$LOG" 2>&1 || fail "MapReduce job failed. See $LOG"
SECONDS_TAKEN=$(( $(date +%s) - START ))

step "Reading results from HDFS"
hdfs dfs -test -e "$HDFS_OUT/_SUCCESS" 2>>"$LOG" || fail "The job left no _SUCCESS marker. See $LOG"
hdfs dfs -cat "$HDFS_OUT/part-*" >"$RESULT" 2>>"$LOG"

step "Building dashboard reports"
"$PYTHON" "$ROOT/generate_reports.py" --input "$RESULT" --dataset "$LABEL" \
    --log "$LOG" --seconds "$SECONDS_TAKEN" --hdfs-input "$HDFS_IN" --hdfs-output "$HDFS_OUT"
mv "$RESULT" "$ROOT/results.txt"

step "Drawing charts"
"$PYTHON" "$ROOT/dashboard.py" >>"$LOG" 2>&1 || fail "dashboard.py failed. See $LOG"
step "Done"
