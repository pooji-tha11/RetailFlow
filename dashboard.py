"""RetailFlow - charts and lab reports from the MapReduce output (results.txt)."""
from pathlib import Path

import matplotlib
matplotlib.use("Agg")
import matplotlib.pyplot as plt
import pandas as pd
from matplotlib.ticker import FuncFormatter

ROOT = Path(__file__).resolve().parent
REPORTS = ROOT / "reports"
REPORTS.mkdir(exist_ok=True)
BROWN, LIGHT, RED = "#805638", "#C9A98B", "#B4472F"

rows = []
with open(ROOT / "results.txt", encoding="utf-8") as file:
    for line in file:
        if line.strip():
            key, value = line.rstrip("\n").split("\t", 1)
            group, name = key.split("|", 1)
            fields = value.split(",")
            rows.append([group, name, float(fields[0]), int(fields[1]), int(fields[2])])
df = pd.DataFrame(rows, columns=["Metric", "Name", "Revenue", "Units", "Transactions"])


def metric(group):
    return df[df["Metric"] == group].drop(columns="Metric").sort_values("Name").copy()


def money_text(value):
    if value >= 1e7:
        return f"INR {value / 1e7:,.2f} crore"
    return f"INR {value / 1e5:,.2f} lakh"


stores, products, categories = metric("STORE"), metric("PRODUCT"), metric("CATEGORY")
hourly, daily, cities = metric("HOUR"), metric("DAY"), metric("CITY")
total = metric("TOTAL").iloc[0]
rejected = int(metric("INVALID")["Transactions"].sum())

top_stores = stores.nlargest(10, "Revenue")
bottom_stores = stores.nsmallest(10, "Revenue")
top_products = products.nlargest(10, "Units")
daily["Change_Percent"] = daily["Revenue"].pct_change().mul(100).round(2)
alerts = daily[daily["Change_Percent"] <= -10]
peak = hourly.nlargest(1, "Revenue").iloc[0]

print("===== RETAILFLOW BUSINESS SUMMARY =====")
print(f"Transactions:    {total['Transactions']:,} valid, {rejected:,} rejected")
print(f"Revenue:         {money_text(total['Revenue'])}")
print(f"Highest store:   {top_stores.iloc[0]['Name']} ({money_text(top_stores.iloc[0]['Revenue'])})")
print(f"Lowest store:    {bottom_stores.iloc[0]['Name']} ({money_text(bottom_stores.iloc[0]['Revenue'])})")
print(f"Best seller:     {top_products.iloc[0]['Name']} ({top_products.iloc[0]['Units']:,} units)")
print(f"Peak hour:       {peak['Name']}:00 ({money_text(peak['Revenue'])})")
print("\n===== SALES DROP ALERTS (10% or more) =====")
if alerts.empty:
    print("None")
for _, row in alerts.iterrows():
    print(f"ALERT: {row['Name']} revenue fell {abs(row['Change_Percent']):.2f}%")

for name, data in (("top_stores", top_stores), ("bottom_stores", bottom_stores),
                   ("top_products", top_products), ("daily_sales", daily),
                   ("sales_alerts", alerts)):
    data.to_csv(REPORTS / f"{name}.csv", index=False)


def chart(data, column, title, label, filename, kind="bar", highlight=(), scale=1e7):
    fig, ax = plt.subplots(figsize=(10, 5))
    if kind == "line":
        ax.plot(data["Name"], data[column], marker="o", color=BROWN)
        for _, row in data[data["Name"].isin(highlight)].iterrows():
            ax.plot(row["Name"], row[column], "o", color=RED, markersize=11)
            ax.annotate(f"{row['Change_Percent']:.1f}%", (row["Name"], row[column]),
                        xytext=(0, -20), textcoords="offset points", ha="center", color=RED)
        ax.margins(y=0.2)
    else:
        ax.barh(data["Name"][::-1], data[column][::-1], color=BROWN)
    money = column == "Revenue"
    fmt = FuncFormatter(lambda v, _: f"{v / scale:g}" if money else f"{v:,.0f}")
    (ax.yaxis if kind == "line" else ax.xaxis).set_major_formatter(fmt)
    (ax.set_ylabel if kind == "line" else ax.set_xlabel)(label)
    ax.set_title(title, loc="left", fontweight="bold")
    ax.grid(axis="y" if kind == "line" else "x", color=LIGHT, alpha=0.4)
    ax.set_axisbelow(True)
    ax.spines[["top", "right"]].set_visible(False)
    fig.tight_layout()
    fig.savefig(REPORTS / filename, dpi=130)
    plt.close(fig)


CRORE = "Revenue (INR crore)"
chart(top_stores, "Revenue", "Top 10 stores by revenue",
      "Revenue (INR lakh)", "store_revenue.png", scale=1e5)
chart(top_products, "Units", "Top 10 products by units sold", "Units sold", "top_products.png")
chart(categories.sort_values("Revenue", ascending=False), "Revenue",
      "Revenue by category", CRORE, "category_revenue.png")
chart(hourly, "Revenue", "Revenue by hour of day", CRORE, "hourly_sales.png", "line")
chart(daily, "Revenue", "Daily revenue (red marks a drop of 10% or more)", CRORE,
      "daily_sales.png", "line", tuple(alerts["Name"]))
if not cities.empty:
    chart(cities.sort_values("Revenue", ascending=False), "Revenue",
          "Revenue by city", CRORE, "city_revenue.png")
print("\nCharts and CSV reports are in the reports folder.")
