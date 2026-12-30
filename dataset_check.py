"""RetailFlow - checks an uploaded CSV before it is processed."""
import csv

REQUIRED = ["transaction_id", "store_id", "product_id", "product_name",
            "category", "quantity", "unit_price", "timestamp"]
OPTIONAL = ["city", "payment_method"]


def check_header(path):
    """Return an error message, or None when the columns are usable."""
    with open(path, encoding="utf-8-sig", errors="replace", newline="") as file:
        try:
            header = [h.strip().lower() for h in next(csv.reader(file), [])]
            first = next(csv.reader(file), None)
        except csv.Error:
            return "This file could not be read as CSV."
    if header not in (REQUIRED, REQUIRED + OPTIONAL):
        return ("The columns must be, in this order: " + ", ".join(REQUIRED)
                + ". You can also add city and payment_method at the end.")
    return None if first else "The file has a header but no rows."
