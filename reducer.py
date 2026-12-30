
import sys

sys.stdin.reconfigure(encoding="utf-8")
sys.stdout.reconfigure(encoding="utf-8")

current_key = None

total_revenue = 0.0
total_quantity = 0
total_transactions = 0
total_unit_price = 0.0
minimum_transaction = None
maximum_transaction = None


def print_result(key):
    if key is None:
        return

    avg_unit_price = (
        total_unit_price / total_transactions
        if total_transactions else 0
    )

    avg_transaction_value = (
        total_revenue / total_transactions
        if total_transactions else 0
    )

    print(
        f"{key}\t"
        f"{total_revenue:.2f},"
        f"{total_quantity},"
        f"{total_transactions},"
        f"{avg_unit_price:.2f},"
        f"{avg_transaction_value:.2f},"
        f"{minimum_transaction:.2f},"
        f"{maximum_transaction:.2f}"
    )


for line in sys.stdin:
    try:
        key, raw_values = line.rstrip("\n").split("\t", 1)

        values = raw_values.split(",")

        revenue = float(values[0])
        quantity = int(values[1])
        transactions = int(values[2])
        unit_price = float(values[3])
        min_value = float(values[4])
        max_value = float(values[5])

    except (ValueError, IndexError):
        continue

    if current_key != key:
        print_result(current_key)

        current_key = key

        total_revenue = 0.0
        total_quantity = 0
        total_transactions = 0
        total_unit_price = 0.0
        minimum_transaction = None
        maximum_transaction = None

    total_revenue += revenue
    total_quantity += quantity
    total_transactions += transactions
    total_unit_price += unit_price

    if minimum_transaction is None:
        minimum_transaction = min_value
    else:
        minimum_transaction = min(
            minimum_transaction,
            min_value
        )

    if maximum_transaction is None:
        maximum_transaction = max_value
    else:
        maximum_transaction = max(
            maximum_transaction,
            max_value
        )


print_result(current_key)
