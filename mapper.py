"""RetailFlow - Hadoop Streaming mapper.

Reads retail CSV rows from stdin and emits one key/value pair per grouping.
Value format: revenue,quantity,transactions,unit_price,min_txn,max_txn
Rows that fail validation are emitted under INVALID|<reason> so the number of
rejected records is also counted by MapReduce.

The first eight columns follow the lab schema. city and payment_method are
optional extras, so a plain eight-column file also works.
"""
import csv
import math
import sys
from datetime import datetime


def clean(text):
    # '|' and tab separate parts of the key; '~' separates two-part names.
    for symbol in "|\t~":
        text = text.replace(symbol, " ")
    return " ".join(text.split())


def parse(row):
    """Return (record, None) for a valid row or (None, reason)."""
    if len(row) not in (8, 10):
        return None, "Wrong number of columns"
    row = [clean(field) for field in row]
    transaction, store, product_id, product, category = row[:5]
    if not all((transaction, store, product_id, product, category)):
        return None, "Missing value"
    try:
        quantity = int(row[5])
        unit_price = float(row[6])
    except ValueError:
        return None, "Quantity or price is not a number"
    if quantity <= 0 or not math.isfinite(unit_price) or unit_price <= 0:
        return None, "Quantity or price is not positive"
    try:
        when = datetime.strptime(row[7], "%Y-%m-%d %H:%M:%S")
    except ValueError:
        return None, "Invalid timestamp"
    city, payment = row[8:] if len(row) == 10 else ("", "")
    return (store, product, category, quantity, unit_price, when, city, payment), None


def main():
    sys.stdin.reconfigure(encoding="utf-8", errors="replace")
    sys.stdout.reconfigure(encoding="utf-8")
    for line in sys.stdin:
        # One line is one record, so a stray quote cannot swallow later rows.
        try:
            row = next(csv.reader([line.replace("\0", "")]), [])
        except csv.Error:
            row = ["unreadable"]
        if not row or row[0].strip().lstrip("\ufeff").lower() == "transaction_id":
            continue

        record, reason = parse(row)
        if reason:
            print(f"INVALID|{reason}\t0,0,1,0,0,0")
            continue

        store, product, category, quantity, unit_price, when, city, payment = record
        revenue = quantity * unit_price
        date, hour = when.strftime("%Y-%m-%d"), when.strftime("%H")
        value = f"{revenue},{quantity},1,{unit_price},{revenue},{revenue}"

        keys = [
            "TOTAL|Overall",
            f"STORE|{store}",
            f"PRODUCT|{product}",
            f"CATEGORY|{category}",
            f"DAY|{date}",
            f"HOUR|{hour}",
            # Two-part keys drive the date filter and store comparison.
            f"DAYHOUR|{date}~{hour}",
            f"DAYCATEGORY|{date}~{category}",
            f"STORECATEGORY|{store}~{category}",
        ]
        if city:
            keys.append(f"CITY|{city}")
        if payment:
            keys.append(f"PAYMENT|{payment}")
        for key in keys:
            print(f"{key}\t{value}")


if __name__ == "__main__":
    main()
