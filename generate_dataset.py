"""RetailFlow - generate the two synthetic seven-day datasets.

retail_sales.csv    100,000 sales, 200 stores, an ordinary week in December
festival_sales.csv   40,000 sales, 80 stores, the week leading up to Diwali

Each file also has some deliberately broken rows, so the mapper's validation
can be demonstrated. All data is simulated. Fixed seeds make every run produce
the same files.
"""
import csv
import random
from datetime import datetime, timedelta

# products: id, name, category, price (INR), relative demand, largest quantity per sale
# cities:   name and how busy its stores are relative to average
# days:     relative sales from Monday to Sunday
RETAIL_WEEK = {
    "file": "retail_sales.csv",
    "seed": 2026,
    "valid_rows": 100_000,
    "broken_rows": 500,
    "start": datetime(2026, 12, 14),
    "store_prefix": "S",
    "stores_per_city": 20,
    "products": [
        ("P101", "Smartphone", "Electronics", 16999, 3, 2),
        ("P102", "Laptop", "Electronics", 48999, 1, 1),
        ("P103", "Smart Watch", "Electronics", 3499, 3, 2),
        ("P104", "Bluetooth Speaker", "Electronics", 1899, 4, 2),
        ("P105", "Basmati Rice 5kg", "Grocery", 599, 12, 3),
        ("P106", "Toor Dal 1kg", "Grocery", 165, 12, 4),
        ("P107", "Sunflower Oil 1L", "Grocery", 145, 13, 4),
        ("P108", "Filter Coffee 500g", "Grocery", 320, 9, 3),
        ("P109", "Milk 1L", "Grocery", 62, 16, 6),
        ("P110", "Cotton Kurta", "Fashion", 899, 6, 3),
        ("P111", "Silk Saree", "Fashion", 4599, 2, 2),
        ("P112", "Denim Jeans", "Fashion", 1499, 5, 2),
        ("P113", "Running Shoes", "Fashion", 2799, 4, 2),
        ("P114", "Pressure Cooker", "Home & Kitchen", 1999, 4, 1),
        ("P115", "Mixer Grinder", "Home & Kitchen", 3299, 3, 1),
        ("P116", "Bedsheet Set", "Home & Kitchen", 1199, 5, 3),
        ("P117", "Water Bottle", "Home & Kitchen", 399, 8, 4),
        ("P118", "Shampoo 340ml", "Personal Care", 285, 10, 3),
        ("P119", "Face Wash", "Personal Care", 199, 10, 3),
        ("P120", "Sunscreen SPF50", "Personal Care", 449, 6, 2),
        ("P121", "Cricket Bat", "Sports", 2499, 2, 2),
        ("P122", "Yoga Mat", "Sports", 799, 4, 2),
        ("P123", "Badminton Racket", "Sports", 1299, 3, 2),
        ("P124", "Football", "Sports", 699, 3, 2),
    ],
    "cities": [("Chennai", 1.30), ("Bengaluru", 1.25), ("Mumbai", 1.35), ("Delhi", 1.20),
               ("Hyderabad", 1.10), ("Kolkata", 0.95), ("Pune", 0.95), ("Kochi", 0.80),
               ("Coimbatore", 0.75), ("Jaipur", 0.70)],
    # Wednesday simulates a disruption; the weekend is busiest.
    "days": [1.00, 0.98, 0.70, 0.96, 1.12, 1.48, 1.55],
    # Stores trade from 09:00 to 22:00 with lunch and evening peaks.
    "hours": {9: 2, 10: 4, 11: 6, 12: 8, 13: 8, 14: 5, 15: 5,
              16: 6, 17: 9, 18: 13, 19: 15, 20: 12, 21: 7},
}

FESTIVAL_WEEK = {
    "file": "festival_sales.csv",
    "seed": 1108,
    "valid_rows": 40_000,
    "broken_rows": 200,
    "start": datetime(2026, 11, 2),
    "store_prefix": "F",
    "stores_per_city": 10,
    "products": [
        ("P201", "Kaju Katli 500g", "Sweets & Snacks", 620, 14, 4),
        ("P202", "Gulab Jamun Tin 1kg", "Sweets & Snacks", 260, 12, 4),
        ("P203", "Mixture 400g", "Sweets & Snacks", 140, 11, 5),
        ("P204", "Dry Fruit Box", "Sweets & Snacks", 899, 9, 3),
        ("P205", "Clay Diya Pack", "Lights & Decor", 120, 18, 6),
        ("P206", "LED String Lights", "Lights & Decor", 349, 13, 5),
        ("P207", "Paper Lantern", "Lights & Decor", 199, 9, 4),
        ("P208", "Rangoli Colour Kit", "Lights & Decor", 150, 10, 3),
        ("P209", "Kanjivaram Saree", "Festive Wear", 7499, 2, 2),
        ("P210", "Sherwani Set", "Festive Wear", 5299, 2, 1),
        ("P211", "Kids Ethnic Set", "Festive Wear", 1299, 6, 3),
        ("P212", "Embroidered Kurti", "Festive Wear", 1099, 7, 3),
        ("P213", "Silver Coin 10g", "Jewellery", 1450, 5, 4),
        ("P214", "Gold-Plated Necklace", "Jewellery", 2499, 3, 2),
        ("P215", "Bangle Set", "Jewellery", 449, 7, 3),
        ("P216", "Gift Hamper", "Gifts", 1499, 8, 5),
        ("P217", "Air Fryer", "Gifts", 4999, 1, 1),
        ("P218", "Soundbar", "Gifts", 6999, 1, 1),
    ],
    "cities": [("Ahmedabad", 1.40), ("Lucknow", 1.20), ("Surat", 1.15), ("Madurai", 1.05),
               ("Nagpur", 0.95), ("Indore", 0.90), ("Visakhapatnam", 0.80), ("Chandigarh", 0.70)],
    # Sales climb until Saturday. Shops close early on Diwali itself, a Sunday.
    "days": [0.70, 0.85, 1.00, 1.20, 1.60, 1.95, 0.80],
    "hours": {10: 5, 11: 8, 12: 10, 13: 8, 14: 6, 15: 7, 16: 9,
              17: 11, 18: 12, 19: 10, 20: 8, 21: 5, 22: 2},
}

PAYMENTS = ["UPI", "Card", "Cash", "Wallet"]
SMALL_SALE, LARGE_SALE = [52, 14, 26, 8], [38, 48, 5, 9]

HEADER = ["transaction_id", "store_id", "product_id", "product_name", "category",
          "quantity", "unit_price", "timestamp", "city", "payment_method"]


def build_stores(config):
    stores = []
    for i in range(len(config["cities"]) * config["stores_per_city"]):
        city, factor = config["cities"][i // config["stores_per_city"]]
        stores.append((f"{config['store_prefix']}{i + 1:03d}", city, factor * random.uniform(0.75, 1.25)))
    return stores


def break_row(row, kind):
    row = list(row)
    if kind == 0:
        row[1] = ""                    # missing store
    elif kind == 1:
        row[5] = -row[5]               # negative quantity
    elif kind == 2:
        row[6] = "N/A"                 # price is not a number
    elif kind == 3:
        row[7] = "2026-13-45 99:00:00"  # impossible date
    else:
        row = row[:6]                  # truncated line
    return row


def generate(config):
    random.seed(config["seed"])
    stores, products, hour_weights = build_stores(config), config["products"], config["hours"]
    total = config["valid_rows"] + config["broken_rows"]
    picked_stores = random.choices(stores, [s[2] for s in stores], k=total)
    picked_products = random.choices(products, [p[4] for p in products], k=total)
    days = random.choices(range(7), config["days"], k=total)
    hours = random.choices(list(hour_weights), list(hour_weights.values()), k=total)
    broken = set(random.sample(range(total), config["broken_rows"]))

    with open(config["file"], "w", newline="", encoding="utf-8") as file:
        writer = csv.writer(file, lineterminator="\n")
        writer.writerow(HEADER)
        for i in range(total):
            store, city, _ = picked_stores[i]
            pid, name, category, price, _, most = picked_products[i]
            quantity = random.randint(1, most)
            when = config["start"] + timedelta(days=days[i], hours=hours[i],
                                     seconds=random.randrange(3600))
            weights = LARGE_SALE if quantity * price >= 2000 else SMALL_SALE
            payment = random.choices(PAYMENTS, weights)[0]
            row = [f"TXN{i + 1:06d}", store, pid, name, category, quantity, price,
                   when.strftime("%Y-%m-%d %H:%M:%S"), city, payment]
            writer.writerow(break_row(row, i % 5) if i in broken else row)

    print(f"{config['file']}: {config['valid_rows']:,} valid rows and {config['broken_rows']} broken rows")


if __name__ == "__main__":
    generate(RETAIL_WEEK)
    generate(FESTIVAL_WEEK)
