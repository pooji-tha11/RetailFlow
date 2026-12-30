"""RetailFlow - turn MapReduce output into dashboard JSON and CSV reports.

Every total here comes from the Hadoop job. This script only sorts, ranks,
and applies the anomaly and recommendation rules to those totals.
"""
import argparse
import csv
import json
import os
import re
import statistics
import sys
from datetime import datetime

ROOT = os.path.dirname(os.path.abspath(__file__))
GROUPS = ("TOTAL", "STORE", "PRODUCT", "CATEGORY", "DAY", "HOUR",
          "DAYHOUR", "DAYCATEGORY", "STORECATEGORY", "CITY", "PAYMENT", "INVALID")
FIELDS = ("revenue", "quantity", "transactions", "average_unit_price",
          "average_transaction_value", "minimum_transaction", "maximum_transaction")
DROP_ALERT_PERCENT = 10


def read_results(path):
    data = {group: [] for group in GROUPS}
    with open(path, encoding="utf-8") as file:
        for line in file:
            if not line.strip():
                continue
            key, raw = line.rstrip("\n").split("\t", 1)
            group, name = key.split("|", 1)
            record = {"name": name}
            for field, value in zip(FIELDS, raw.split(",")):
                record[field] = int(value) if field in ("quantity", "transactions") else float(value)
            if group in data:
                data[group].append(record)
    return data


def by(records, field):
    return sorted(records, key=lambda r: (-r[field], r["name"]))


def split_names(records, first, second):
    """Turn 'A~B' names into two separate columns."""
    out = []
    for r in records:
        a, b = r["name"].split("~", 1)
        out.append({first: a, second: b, "revenue": r["revenue"],
                    "quantity": r["quantity"], "transactions": r["transactions"]})
    return out


def rupees(value):
    """Format with Indian digit grouping: 12345678 -> Rs 1,23,45,678."""
    digits = str(int(round(value)))
    head, tail = digits[:-3], digits[-3:]
    head = re.sub(r"(?<=\d)(?=(\d\d)+$)", ",", head)
    return "₹" + (head + "," if head else "") + tail


def add_daily_change(days):
    previous = None
    for day in days:
        day["change_percent"] = (
            round((day["revenue"] - previous) / previous * 100, 2) if previous else None)
        previous = day["revenue"]


def add_share(records, total):
    for r in records:
        r["revenue_share_percent"] = round(r["revenue"] / total * 100, 2)


def add_abc_class(products, total):
    """ABC analysis: A = first 70% of revenue, B = next 20%, C = the rest."""
    running = 0.0
    for r in products:
        before = running / total * 100
        r["abc_class"] = "A" if before < 70 else "B" if before < 90 else "C"
        running += r["revenue"]
        r["cumulative_percent"] = round(running / total * 100, 2)


def find_anomalies(data):
    """Flag values outside Q1 - 1.5*IQR and Q3 + 1.5*IQR."""
    checks = (("Store revenue", data["STORE"], "revenue"),
              ("Product units sold", data["PRODUCT"], "quantity"),
              ("Daily revenue", data["DAY"], "revenue"))
    found, ranges = [], []
    for metric, records, field in checks:
        if len(records) < 4:
            continue
        q1, _, q3 = statistics.quantiles([r[field] for r in records], n=4, method="inclusive")
        # Sales cannot be negative, so the lower limit stops at zero.
        low, high = max(0, q1 - 1.5 * (q3 - q1)), q3 + 1.5 * (q3 - q1)
        ranges.append({"metric": metric, "checked": len(records),
                       "lower_limit": round(low, 2), "upper_limit": round(high, 2)})
        for r in by(records, field):
            if low <= r[field] <= high:
                continue
            found.append({"entity": r["name"], "metric": metric, "value": r[field],
                          "classification": "High" if r[field] > high else "Low",
                          "lower_limit": round(low, 2), "upper_limit": round(high, 2)})
    return {"anomalies": found, "ranges": ranges}


def recommend(data):
    stores, products = by(data["STORE"], "revenue"), by(data["PRODUCT"], "quantity")
    categories, days = by(data["CATEGORY"], "revenue"), data["DAY"]
    total = data["TOTAL"][0]
    out = []

    def add(priority, title, finding, action):
        out.append({"priority": priority, "title": title, "finding": finding, "action": action})

    for day in days:
        if day["change_percent"] is not None and day["change_percent"] <= -DROP_ALERT_PERCENT:
            add("High", f"Look into the sales drop on {day['name']}",
                f"Revenue fell {abs(day['change_percent'])}% from the previous trading day.",
                "Check for stock-outs, store closures or missing data on that date.")

    if len(stores) > 1:
        average = total["revenue"] / len(stores)
        worst, best = stores[-1], stores[0]
        gap = (average - worst["revenue"]) / average * 100
        if gap >= 10:
            add("High" if gap >= 20 else "Medium", f"Support store {worst['name']}",
                f"It earned {rupees(worst['revenue'])}, which is {gap:.1f}% below the store average.",
                "Compare its product mix and stock levels with a store near the average.")
        lead = (best["revenue"] - average) / average * 100
        if lead >= 10:
            add("Low", f"Learn from store {best['name']}",
                f"It earned {rupees(best['revenue'])}, which is {lead:.1f}% above the store average.",
                "Review what it stocks and how it sells, then trial that in weaker stores.")

    if len(categories) > 1:
        share = categories[0]["revenue"] / total["revenue"] * 100
        if share >= 40:
            add("Medium", f"Reduce dependence on {categories[0]['name']}",
                f"This one category brings in {share:.1f}% of all revenue.",
                "Protect its stock first, and promote other categories to spread the risk.")

    if products and days:
        top = products[0]
        daily = top["quantity"] / len(days)
        add("Medium", f"Keep {top['name']} in stock",
            f"It is the best seller by volume, at about {daily:,.0f} units a day across all stores.",
            f"Plan for roughly {daily * 7:,.0f} units a week if demand stays the same.")

    hours = by(data["HOUR"], "revenue")
    if len(hours) > 3:
        busiest = sorted(int(h["name"]) for h in hours[:3])
        share = sum(h["revenue"] for h in hours[:3]) / total["revenue"] * 100
        add("Medium", "Match staffing to the busiest hours",
            f"The hours starting {', '.join(f'{h:02d}:00' for h in busiest)} bring in {share:.1f}% of revenue.",
            "Put more staff on billing in those hours, and restock shelves before they begin.")

    low_value = [r["name"] for r in data["PRODUCT"] if r.get("abc_class") == "C"]
    if low_value:
        share = sum(r["revenue"] for r in data["PRODUCT"] if r["abc_class"] == "C") / total["revenue"] * 100
        add("Low", f"Simplify stock control for {len(low_value)} Class C products",
            f"Together they bring in only {share:.1f}% of revenue.",
            "Use simple reorder rules for these, and keep close tracking for Class A products.")

    order = {"High": 0, "Medium": 1, "Low": 2}
    return sorted(out, key=lambda r: order[r["priority"]])


def job_details(path):
    """Pull the job id and record counters out of the Hadoop log."""
    if not path or not os.path.exists(path):
        return {}
    with open(path, encoding="utf-8", errors="replace") as file:
        text = file.read()
    details = {}
    match = re.search(r"Running job: (\S+)", text)
    if match:
        details["job_id"] = match.group(1)
    for field, label in (("map_input_records", "Map input records"),
                         ("map_output_records", "Map output records"),
                         ("combine_output_records", "Combine output records"),
                         ("reduce_input_records", "Reduce input records"),
                         ("reduce_output_records", "Reduce output records")):
        match = re.search(re.escape(label) + r"=(\d+)", text)
        if match:
            details[field] = int(match.group(1))
    return details


def save_json(folder, name, content):
    path = os.path.join(folder, name)
    with open(path + ".tmp", "w", encoding="utf-8") as file:
        json.dump(content, file, indent=2, ensure_ascii=False)
    os.replace(path + ".tmp", path)


def save_csv(folder, name, columns, rows):
    path = os.path.join(folder, name)

    def safe(value):
        # Stop spreadsheet apps from running text cells as formulas.
        return "'" + value if isinstance(value, str) and value[:1] in "=+-@" else value

    with open(path + ".tmp", "w", newline="", encoding="utf-8-sig") as file:
        writer = csv.writer(file)
        writer.writerow([title for title, _ in columns])
        for row in rows:
            writer.writerow([safe(row.get(field)) for _, field in columns])
    os.replace(path + ".tmp", path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", default=os.path.join(ROOT, "results.txt"))
    parser.add_argument("--json-dir", default=os.path.join(ROOT, "dashboard_data"))
    parser.add_argument("--csv-dir", default=os.path.join(ROOT, "reports"))
    parser.add_argument("--dataset", default="retail_sales.csv")
    parser.add_argument("--log")
    parser.add_argument("--seconds", type=int)
    parser.add_argument("--hdfs-input")
    parser.add_argument("--hdfs-output")
    args = parser.parse_args()

    data = read_results(args.input)
    if not data["TOTAL"]:
        sys.exit("ERROR: The dataset has no valid rows, so there is nothing to report.")
    total = data["TOTAL"][0]

    stores, products = by(data["STORE"], "revenue"), by(data["PRODUCT"], "revenue")
    categories = by(data["CATEGORY"], "revenue")
    data["DAY"].sort(key=lambda r: r["name"])
    add_daily_change(data["DAY"])
    hours = sorted(data["HOUR"], key=lambda r: r["name"])
    cities, payments = by(data["CITY"], "revenue"), by(data["PAYMENT"], "transactions")
    for group in (categories, cities, payments):
        add_share(group, total["revenue"])
    add_abc_class(products, total["revenue"])

    anomalies = find_anomalies(data)
    recommendations = recommend(data)
    invalid = by(data["INVALID"], "transactions")

    os.makedirs(args.json_dir, exist_ok=True)
    os.makedirs(args.csv_dir, exist_ok=True)

    save_json(args.json_dir, "overview.json", {
        "total_revenue": total["revenue"],
        "total_transactions": total["transactions"],
        "total_units_sold": total["quantity"],
        "average_transaction_value": total["average_transaction_value"],
        "minimum_transaction": total["minimum_transaction"],
        "maximum_transaction": total["maximum_transaction"]})
    save_json(args.json_dir, "products.json", {
        "all": products, "top_by_revenue": products[:5],
        "bottom_by_revenue": products[::-1][:5],
        "top_by_quantity": by(products, "quantity")[:5]})
    save_json(args.json_dir, "stores.json", {
        "all": stores, "top_10": stores[:10], "bottom_10": stores[::-1][:10]})
    save_json(args.json_dir, "categories.json", categories)
    save_json(args.json_dir, "segments.json", {"cities": cities, "payments": payments})
    save_json(args.json_dir, "daily_sales.json", data["DAY"])
    save_json(args.json_dir, "hourly_sales.json", hours)
    save_json(args.json_dir, "breakdowns.json", {
        "day_hour": split_names(data["DAYHOUR"], "day", "hour"),
        "day_category": split_names(data["DAYCATEGORY"], "day", "category"),
        "store_category": split_names(data["STORECATEGORY"], "store", "category")})
    save_json(args.json_dir, "insights.json", {**anomalies, "recommendations": recommendations})
    save_json(args.json_dir, "job.json", {
        "dataset": args.dataset,
        "finished_at": datetime.now().strftime("%Y-%m-%d %H:%M:%S"),
        "valid_rows": total["transactions"],
        "invalid_rows": sum(r["transactions"] for r in invalid),
        "invalid_reasons": [{"reason": r["name"], "rows": r["transactions"]} for r in invalid],
        "seconds": args.seconds, "hdfs_input": args.hdfs_input, "hdfs_output": args.hdfs_output,
        **job_details(args.log)})

    basic = [("Revenue (INR)", "revenue"), ("Units sold", "quantity"),
             ("Transactions", "transactions"),
             ("Average transaction value (INR)", "average_transaction_value")]
    save_csv(args.csv_dir, "store_performance.csv", [("Store", "name")] + basic, stores)
    save_csv(args.csv_dir, "product_performance.csv", [("Product", "name")] + basic +
             [("ABC class", "abc_class"), ("Cumulative revenue (%)", "cumulative_percent")], products)
    save_csv(args.csv_dir, "category_analysis.csv",
             [("Category", "name")] + basic + [("Revenue share (%)", "revenue_share_percent")], categories)
    save_csv(args.csv_dir, "city_performance.csv",
             [("City", "name")] + basic + [("Revenue share (%)", "revenue_share_percent")], cities)
    save_csv(args.csv_dir, "daily_performance.csv",
             [("Date", "name")] + basic + [("Change from previous day (%)", "change_percent")], data["DAY"])
    save_csv(args.csv_dir, "anomalies.csv",
             [("Entity", "entity"), ("Metric", "metric"), ("Value", "value"),
              ("Classification", "classification"), ("Lower limit", "lower_limit"),
              ("Upper limit", "upper_limit")], anomalies["anomalies"])
    save_csv(args.csv_dir, "recommendations.csv",
             [("Priority", "priority"), ("Title", "title"), ("Finding", "finding"),
              ("Action", "action")], recommendations)

    print(f"Reports ready: {total['transactions']:,} valid rows, {len(stores)} stores, "
          f"{len(anomalies['anomalies'])} anomalies, {len(recommendations)} recommendations.")


if __name__ == "__main__":
    main()
