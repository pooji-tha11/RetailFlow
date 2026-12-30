# RetailFlow: Retail Big Data Analytics with Hadoop

**Live site:** https://retailflow-sand.vercel.app

Use Case 1. RetailFlow stores 100,000 retail transactions in HDFS, totals them with a
Hadoop Streaming MapReduce job written in Python, and shows the results on a dashboard.

## Run it

You need Hadoop 3.x (with `fs.defaultFS` set to `hdfs://localhost:9000`), Java 17 and Python 3.9 or later.

```bash
python3 -m pip install pandas matplotlib
python3 generate_dataset.py
./run_hadoop.sh
./hdfs_demo.sh
python3 server.py
```

Then open http://localhost:8000. The HDFS dashboard is at http://localhost:9870.
`run_hadoop.sh` starts the NameNode and DataNode if they are not running. It never formats the NameNode.
The charts on the web page need an internet connection to load Chart.js.

To stop HDFS:

```bash
hdfs --daemon stop datanode; hdfs --daemon stop namenode
```

## How the data moves

CSV file → HDFS → mapper → combiner → shuffle and sort → reducer → HDFS → `results.txt` → reports and dashboard

| File | What it does |
|---|---|
| `generate_dataset.py` | Creates the dataset with a fixed seed |
| `mapper.py` | Checks each row and sends out key-value pairs |
| `combiner.py` | Adds up pairs on the map side, so fewer are shuffled |
| `reducer.py` | Produces the final total for each key |
| `run_hadoop.sh` | Tests on 10 rows, uploads to HDFS, runs the job, checks `_SUCCESS` |
| `dashboard.py` | Draws the charts and writes the lab's CSV reports |
| `generate_reports.py` | Applies the anomaly, ABC and recommendation rules |
| `hdfs_demo.sh` | Shows block splitting and replication |
| `server.py` | Serves the dashboard and runs Hadoop on uploaded files |
| `publish.sh` | Runs Hadoop on both datasets and saves the results for the website |
| `api/process.py` | Processes uploads on Vercel with the same mapper and reducer |
| `dataset_check.py` | Checks the columns of an uploaded file |

## Datasets

| File | Contents | Total revenue | Best seller | Sales-drop alert |
|---|---|---|---|---|
| [`retail_sales.csv`](retail_sales.csv) | 1,00,000 sales, 200 stores, 14 to 20 December 2026 | ₹20,99,53,167 | Milk 1L | 16 December |
| [`festival_sales.csv`](festival_sales.csv) | 40,000 sales, 80 stores, 2 to 8 November 2026 (Diwali week) | ₹6,56,67,529 | Clay Diya Pack | 8 November |

Switch between them with the buttons at the top of the dashboard, or upload your own CSV.
The columns must be `transaction_id, store_id, product_id, product_name, category, quantity,
unit_price, timestamp`. You can add `city, payment_method` at the end.

## Local and Vercel versions

| | On your computer | On Vercel |
|---|---|---|
| Built-in datasets | Runs a new Hadoop job | Shows saved results from a real Hadoop job |
| Uploaded CSV | Runs a Hadoop job, up to 100 MB | Runs the same mapper, combiner and reducer in Python, up to 4.4 MB |

Vercel cannot run Hadoop or HDFS, so only the local version uses them live.

To deploy, import the GitHub repository in Vercel and keep the default settings. `vercel.json` sets
everything up. After changing a dataset or the pipeline, run `./publish.sh`, then commit and push.

## Lab checklist

| Requirement | Where |
|---|---|
| 1,00,000 transactions, 200 stores, seven days | `retail_sales.csv` |
| Dataset in HDFS | `/retail/input/retail_sales.csv` |
| Local mapper and reducer test | First step of `run_hadoop.sh` |
| Hadoop Streaming job and `_SUCCESS` | `/retail/output-<time>/` |
| Result file | `results.txt` |
| Five charts and five CSV reports | `reports/` |
| Sales-drop alert at 10% | `reports/sales_alerts.csv` |
| Block splitting and replication | `reports/hdfs_block_demo.txt` |
| Business decisions | Recommended Actions on the dashboard |

## What is different from the lab manual

- **Dataset:** 24 products in 6 categories, 14 to 20 December 2026, with `city` and `payment_method`
  columns. Shopping hours, weekends and city sizes vary, and Wednesday has a simulated sales drop.
- **Data quality:** 500 broken rows are included. The mapper rejects them and MapReduce counts the reasons.
- **Combiner:** it cuts the records sent to the reducer from 11,00,500 to 1,603.
- **Analytics:** revenue by city, payment methods, ABC product classes and a day-by-hour heatmap.
- **Dashboard:** date filter, store comparison, price simulator, and Hadoop runs on uploaded files. The page always names the CSV it is showing.

The lab's original eight-column dataset also works, and gives the manual's reference totals.

## Results for retail_sales.csv

| Measure | Value |
|---|---|
| Valid transactions | 1,00,000 (500 rejected) |
| Total revenue | ₹20,99,53,167 |
| Highest revenue store | S004, ₹20,13,535 |
| Lowest revenue store | S196, ₹4,21,486 |
| Best seller | Milk 1L, 37,107 units |
| Peak hour | 19:00 to 19:59, ₹3,18,70,555 |
| Sales-drop alert | 16 December, down 28.64% |

## Limits

The data is simulated. HDFS runs on one machine and MapReduce runs in local mode, so this shows how
Hadoop works but not the speed of a multi-node cluster.
