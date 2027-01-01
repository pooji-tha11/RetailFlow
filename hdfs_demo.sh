#!/bin/bash
# RetailFlow: show HDFS block splitting and replication (lab sections 9.13-9.14)
set -euo pipefail
ROOT="$(cd "$(dirname "$0")" && pwd)"
OUT="$ROOT/reports/hdfs_block_demo.txt"
FILE=/retail/blockdemo/retail_sales.csv
mkdir -p "$ROOT/reports"

hdfs dfs -mkdir -p /retail/blockdemo 2>/dev/null
hdfs dfs -D dfs.blocksize=1048576 -put -f "$ROOT/retail_sales.csv" /retail/blockdemo/ 2>/dev/null
# One DataNode can hold only one copy of each block, so replication stays at 1.
hdfs dfs -setrep -w 1 "$FILE" 2>/dev/null
hdfs fsck "$FILE" -files -blocks -locations 2>/dev/null \
    | sed "s/ by $(whoami) / /" | tee "$OUT"  # keep the username out of the report
