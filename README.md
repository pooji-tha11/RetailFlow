# RetailFlow: Retail Big Data Analytics with Hadoop

**Live site:** https://retailflow-sand.vercel.app

Use Case 1. RetailFlow stores 100,000 retail transactions in HDFS, totals them with a
Hadoop Streaming MapReduce job written in Python. The website runs the same job in the browser,
written in HTML, CSS and JavaScript, so anyone can change the data and run it without installing Hadoop.

## The website

Open the live site, or double-click `frontend/index.html`. Nothing needs to be installed.

- **Run a job:** pick a dataset, change the number of transactions, stores, products, cities, days,
  prices, quantities, broken rows or the random seed, and run MapReduce on it. You can also set the
  block size, the number of reducers and whether to use a combiner.
- **Your own CSV:** open a sales file of up to 100 MB. If its columns have other names, match them on the page.
  The file stays in the browser.
- **Filters:** choose dates, hours, categories, products, stores, cities or payment methods. The job runs
  again on the sales that match.
- **Pages:** overview, sales over time, products, categories, stores, cities and payments, insights,
  price simulator, how the job ran, and downloads.

| File | What it does |
|---|---|
| `frontend/engine.js` | Creates the datasets and runs the mapper, combiner, partitioner and reducer |
| `frontend/app.js` | Controls, filters, charts and pages |
| `frontend/index.html`, `frontend/style.css` | Layout and colours |

The browser version is a rewrite of the Python job, not Hadoop itself. It splits the file into blocks
and runs one map task per block, one after another. With default settings it creates the same CSV files as
`generate_dataset.py` and gives the same results as Hadoop.

## Run it on Hadoop

You need Hadoop 3.x (with `fs.defaultFS` set to `hdfs://localhost:9000`), Java 17 and Python 3.9 or later.

```bash
python3 -m pip install pandas matplotlib
python3 generate_dataset.py
./run_hadoop.sh
./hdfs_demo.sh
python3 server.py
```

Then open http://localhost:8000. On your computer, the **How the job ran** page has a button that sends the
same file to Hadoop and compares every result. This replaces `results.txt` and `reports/`. The HDFS dashboard is at http://localhost:9870.
`run_hadoop.sh` starts the NameNode and DataNode if they are not running. It never formats the NameNode.

To stop HDFS:

```bash
hdfs --daemon stop datanode; hdfs --daemon stop namenode
```

## How the data moves

CSV file → HDFS → mapper → combiner → shuffle and sort → reducer → HDFS → `results.txt` → reports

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
| `server.py` | Serves the website and runs Hadoop on the file you send |
| `dataset_check.py` | Checks the columns of an uploaded file |

## Datasets

| File | Contents | Total revenue | Best seller | Sales-drop alert |
|---|---|---|---|---|
| [`retail_sales.csv`](retail_sales.csv) | 1,00,000 sales, 200 stores, 14 to 20 December 2026 | ₹20,99,53,167 | Milk 1L | 16 December |
| [`festival_sales.csv`](festival_sales.csv) | 40,000 sales, 80 stores, 2 to 8 November 2026 (Diwali week) | ₹6,56,67,529 | Clay Diya Pack | 8 November |

The website can also create the lab manual's original dataset, which gives its reference total of
₹2,49,77,08,920. To run a file on Hadoop, its columns must be `transaction_id, store_id, product_id,
product_name, category, quantity, unit_price, timestamp`, with `city, payment_method` optional at the end.

## Deploy

Import the GitHub repository in Vercel and keep the default settings. `vercel.json` tells Vercel to serve
the `frontend` folder.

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
| Business decisions | Insights page |

## What is different from the lab manual

- **Dataset:** 24 products in 6 categories, 14 to 20 December 2026, with `city` and `payment_method`
  columns. Shopping hours, weekends and city sizes vary, and Wednesday has a simulated sales drop.
- **Data quality:** 500 broken rows are included. The mapper rejects them and MapReduce counts the reasons.
- **Combiner:** it cuts the records sent to the reducer from 11,00,500 to 1,603.
- **Analytics:** revenue by city, payment methods, ABC product classes and a day-by-hour heatmap.
- **Website:** adjustable datasets and job settings, filters that rerun the job, store comparison, price simulator, and your own CSV files.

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
