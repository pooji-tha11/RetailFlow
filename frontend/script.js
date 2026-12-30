/* =========================================================
   RETAILFLOW - HADOOP MAPREDUCE DASHBOARD INTEGRATION
   Loads the MapReduce reports. features.js adds the interactive tools.
========================================================= */

const hadoopCharts = {};

const reportFiles = {
    overview: "dashboard_data/overview.json",
    products: "dashboard_data/products.json",
    stores: "dashboard_data/stores.json",
    categories: "dashboard_data/categories.json",
    daily: "dashboard_data/daily_sales.json",
    hourly: "dashboard_data/hourly_sales.json",
    breakdowns: "dashboard_data/breakdowns.json",
    segments: "dashboard_data/segments.json",
    insights: "dashboard_data/insights.json",
    job: "dashboard_data/job.json"
};

// Folder the reports are loaded from. features.js changes it on the hosted site.
let reportBase = "";

const hadoopPalette = [
    "#805638", "#B58B68", "#C9A98B", "#9B795E",
    "#D8C2A8", "#6F503A", "#A98A6C", "#E0CDB6"
];

/* ---------- LOAD HADOOP REPORTS ---------- */

async function loadHadoopReports() {
    const status = document.getElementById("datasetStatus");

    try {
        if (status) status.textContent = "Loading Hadoop results...";

        const responses = await Promise.all(
            Object.values(reportFiles).map(path => fetch(reportBase + path))
        );

        const failed = responses.find(response => !response.ok);

        if (failed) {
            throw new Error(
                `Could not load a report (${failed.status}). Check dashboard_data/.`
            );
        }

        const [
            overview,
            products,
            stores,
            categories,
            daily,
            hourly,
            breakdowns,
            segments,
            insights,
            job
        ] = await Promise.all(responses.map(response => response.json()));

        window.retailReports = {
            overview,
            products,
            stores,
            categories,
            daily,
            hourly,
            breakdowns,
            segments,
            insights,
            job
        };

        renderHadoopDashboard(window.retailReports);


    } catch (error) {
        console.error("Hadoop report loading failed:", error);

        if (status) status.textContent = "Hadoop reports unavailable";

        const insights = document.getElementById("insightsContainer");

        if (insights) {
            insights.textContent =
                "Could not load Hadoop reports. Run ./run_hadoop.sh, then start python3 server.py and open http://localhost:8000.";
        }
    }
}

/* ---------- MAIN DASHBOARD RENDERER ---------- */

function renderHadoopDashboard(data) {
    setText("datasetStatus", data.job.engine === "python"
        ? "Python results loaded" : "Hadoop results loaded");
    renderOverview(data.overview);
    renderDailySales(data.daily);
    renderProducts(data.products);
    renderStores(data.stores);
    renderCategories(data.categories);
    renderHourlySales(data.hourly);
    renderHadoopInsights(data);
    renderFeatures(data);
}

/* ---------- FORMAT HELPERS ---------- */

function hadoopNumber(value) {
    return Number(value || 0).toLocaleString("en-IN", {
        maximumFractionDigits: 2
    });
}

function hadoopCurrency(value) {
    return "₹" + Number(value || 0).toLocaleString("en-IN", {
        maximumFractionDigits: 2
    });
}

function hadoopValue(object, keys, fallback = 0) {
    for (const key of keys) {
        if (object && object[key] !== undefined && object[key] !== null) {
            return object[key];
        }
    }

    return fallback;
}

function hadoopLabel(item, keys) {
    return String(hadoopValue(item, keys, "Unknown"));
}

function hadoopRevenue(item) {
    return Number(hadoopValue(item, ["revenue", "total_revenue", "sales"]));
}

function hadoopQuantity(item) {
    return Number(hadoopValue(item, ["quantity", "total_quantity", "units"]));
}

function hadoopTransactions(item) {
    return Number(hadoopValue(item, ["transactions", "total_transactions", "count"]));
}

/* ---------- KPI CARDS ---------- */

function renderOverview(data) {
    if (!data) return;

    setText("totalRevenue", hadoopCurrency(
        hadoopValue(data, ["total_revenue", "revenue"])
    ));

    setText("totalTransactions", hadoopNumber(
        hadoopValue(data, ["total_transactions", "transactions"])
    ));

    setText("totalUnits", hadoopNumber(
        hadoopValue(data, ["total_units_sold", "total_units", "units"])
    ));

    setText("averageTransaction", hadoopCurrency(
        hadoopValue(data, [
            "average_transaction_value",
            "avg_transaction_value"
        ])
    ));
}

function setText(id, value) {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
}

function fillSummary(id, rows) {
    const target = document.getElementById(id);
    if (!target) return;

    target.replaceChildren(...rows.map(([label, value]) => {
        const row = document.createElement("p");
        const name = document.createElement("span");
        const number = document.createElement("strong");
        name.textContent = label;
        number.textContent = value;
        row.append(name, number);
        return row;
    }));
}

/* ---------- CHART HELPERS ---------- */

function destroyHadoopChart(id) {
    if (hadoopCharts[id]) {
        hadoopCharts[id].destroy();
        delete hadoopCharts[id];
    }
}

function createHadoopChart(canvasId, config) {
    const canvas = document.getElementById(canvasId);

    if (!canvas) {
        console.warn(`Chart canvas not found: ${canvasId}`);
        return;
    }

    destroyHadoopChart(canvasId);

    hadoopCharts[canvasId] = new Chart(canvas, {
        ...config,
        options: {
            responsive: true,
            maintainAspectRatio: false,
            ...config.options
        }
    });
}

function commonHadoopOptions(horizontal = false) {
    const compact = new Intl.NumberFormat("en-IN", {
        notation: "compact",
        maximumFractionDigits: 1
    });
    const grid = { color: "rgba(128, 86, 56, 0.10)" };
    const labels = { ticks: { color: "#6F5A48" }, grid };
    const amounts = {
        beginAtZero: true,
        ticks: { color: "#6F5A48", callback: value => compact.format(value) },
        grid
    };

    return {
        plugins: {
            legend: {
                labels: {
                    color: "#6F5A48",
                    usePointStyle: true,
                    boxHeight: 7,
                    padding: 16
                }
            },
            tooltip: {
                backgroundColor: "#493629",
                titleColor: "#FFFCF5",
                bodyColor: "#FFFCF5",
                padding: 12
            }
        },
        scales: horizontal
            ? { x: amounts, y: labels }
            : { x: labels, y: amounts }
    };
}

/* ---------- DAILY REVENUE ---------- */

function renderDailySales(data) {
    if (!Array.isArray(data)) return;

    const labels = data.map(item =>
        hadoopLabel(item, ["date", "day", "name"])
    );

    const values = data.map(item => hadoopRevenue(item));

    createHadoopChart("dailyRevenueChart", {
        type: "line",
        data: {
            labels,
            datasets: [{
                label: "Daily Revenue",
                data: values,
                borderColor: "#805638",
                backgroundColor: "rgba(128, 86, 56, 0.13)",
                borderWidth: 3,
                fill: true,
                tension: 0.3,
                pointRadius: 4,
                pointBackgroundColor: "#805638"
            }]
        },
        options: {
            ...commonHadoopOptions(),
            plugins: {
                ...commonHadoopOptions().plugins,
                tooltip: {
                    callbacks: {
                        label: context =>
                            " Revenue: " + hadoopCurrency(context.raw)
                    }
                }
            }
        }
    });

    const totalRevenue = values.reduce((sum, value) => sum + value, 0);
    const averageRevenue = values.length ? totalRevenue / values.length : 0;

    const best = values.indexOf(Math.max(...values));
    const worst = values.indexOf(Math.min(...values));

    fillSummary("salesSummary", values.length ? [
        ["Revenue in this period", hadoopCurrency(totalRevenue)],
        ["Daily average", hadoopCurrency(Math.round(averageRevenue))],
        ["Best day", `${labels[best]} (${hadoopCurrency(values[best])})`],
        ["Weakest day", `${labels[worst]} (${hadoopCurrency(values[worst])})`]
    ] : [["No sales in this period", ""]]);
}

/* ---------- PRODUCT ANALYSIS ---------- */

function renderProducts(data) {
    if (!data) return;

    const allProducts = Array.isArray(data) ? data : (data.all || []);
    const topRevenue = data.top_by_revenue || [...allProducts]
        .sort((a, b) => hadoopRevenue(b) - hadoopRevenue(a));

    const topQuantity = data.top_by_quantity || [...allProducts]
        .sort((a, b) => hadoopQuantity(b) - hadoopQuantity(a));

    const bestRevenue = topRevenue[0];
    const bestQuantity = topQuantity[0];

    if (bestRevenue) {
        setText(
            "topRevenueProduct",
            hadoopLabel(bestRevenue, ["name", "product_name", "product"])
        );

        setText("topRevenueValue", hadoopCurrency(hadoopRevenue(bestRevenue)));
    }

    if (bestQuantity) {
        setText(
            "topSellingProduct",
            hadoopLabel(bestQuantity, ["name", "product_name", "product"])
        );

        setText(
            "topSellingValue",
            `${hadoopNumber(hadoopQuantity(bestQuantity))} units sold`
        );
    }

    const topFive = topRevenue.slice(0, 5);

    createHadoopChart("topProductsChart", {
        type: "bar",
        data: {
            labels: topFive.map(item =>
                hadoopLabel(item, ["name", "product_name", "product"])
            ),
            datasets: [{
                label: "Revenue",
                data: topFive.map(hadoopRevenue),
                backgroundColor: hadoopPalette,
                borderRadius: 6
            }]
        },
        options: {
            ...commonHadoopOptions(true),
            indexAxis: "y",
            plugins: {
                ...commonHadoopOptions().plugins,
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: context =>
                            " Revenue: " + hadoopCurrency(context.raw)
                    }
                }
            }
        }
    });

    const productShare = topRevenue.slice(0, 5);
    const otherRevenue = allProducts
        .slice(0)
        .reduce((sum, item) => sum + hadoopRevenue(item), 0) -
        productShare.reduce((sum, item) => sum + hadoopRevenue(item), 0);

    const shareLabels = productShare.map(item =>
        hadoopLabel(item, ["name", "product_name", "product"])
    );

    const shareValues = productShare.map(hadoopRevenue);

    if (otherRevenue > 0) {
        shareLabels.push("Other products");
        shareValues.push(otherRevenue);
    }

    createHadoopChart("productShareChart", {
        type: "doughnut",
        data: {
            labels: shareLabels,
            datasets: [{
                data: shareValues,
                backgroundColor: hadoopPalette,
                borderColor: "#FFFCF5",
                borderWidth: 3
            }]
        },
        options: {
            plugins: commonHadoopOptions().plugins,
            cutout: "62%"
        }
    });

    fillHadoopTable("productTable", allProducts, [
        ["Product", item =>
            hadoopLabel(item, ["name", "product_name", "product"])],
        ["Revenue", item => hadoopCurrency(hadoopRevenue(item))],
        ["Units Sold", item => hadoopNumber(hadoopQuantity(item))],
        ["Transactions", item => hadoopNumber(hadoopTransactions(item))],
        ["Avg", item => hadoopCurrency(hadoopValue(item, ["average_transaction_value"]))],
        ["ABC Class", item => hadoopValue(item, ["abc_class"], "--")]
    ]);
}

/* ---------- STORE ANALYSIS ---------- */

function renderStores(data) {
    if (!data) return;

    const allStores = Array.isArray(data) ? data : (data.all || []);

    const topStores = data.top_10 || [...allStores]
        .sort((a, b) => hadoopRevenue(b) - hadoopRevenue(a))
        .slice(0, 10);

    const bottomStores = data.bottom_10 || [...allStores]
        .sort((a, b) => hadoopRevenue(a) - hadoopRevenue(b))
        .slice(0, 10);

    createHadoopChart("topStoresChart", {
        type: "bar",
        data: {
            labels: topStores.map(item =>
                hadoopLabel(item, ["name", "store_id", "store"])
            ),
            datasets: [{
                label: "Store Revenue",
                data: topStores.map(hadoopRevenue),
                backgroundColor: "#B58B68",
                borderRadius: 5
            }]
        },
        options: {
            ...commonHadoopOptions(true),
            indexAxis: "y",
            plugins: {
                ...commonHadoopOptions().plugins,
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: context =>
                            " Revenue: " + hadoopCurrency(context.raw)
                    }
                }
            }
        }
    });

    const best = topStores[0];
    const lowest = bottomStores[0];

    if (best && lowest) {
        const average = allStores.reduce((sum, item) => sum + hadoopRevenue(item), 0) / allStores.length;

        fillSummary("storeSummary", [
            [`Highest: ${best.name}`, hadoopCurrency(hadoopRevenue(best))],
            [`Lowest: ${lowest.name}`, hadoopCurrency(hadoopRevenue(lowest))],
            ["Average per store", hadoopCurrency(Math.round(average))],
            ["Stores", hadoopNumber(allStores.length)]
        ]);
        setText("storeCount", `${allStores.length} STORES`);
    }

    fillHadoopTable("storeTable", allStores, [
        ["Store", item =>
            hadoopLabel(item, ["name", "store_id", "store"])],
        ["Revenue", item => hadoopCurrency(hadoopRevenue(item))],
        ["Units Sold", item => hadoopNumber(hadoopQuantity(item))],
        ["Transactions", item => hadoopNumber(hadoopTransactions(item))],
        ["Avg", item => hadoopCurrency(hadoopValue(item, ["average_transaction_value"]))]
    ]);
}

/* ---------- CATEGORY ANALYSIS ---------- */

function renderCategories(data) {
    if (!Array.isArray(data)) return;

    const sorted = [...data].sort(
        (a, b) => hadoopRevenue(b) - hadoopRevenue(a)
    );

    createHadoopChart("categoryShareChart", {
        type: "doughnut",
        data: {
            labels: sorted.map(item =>
                hadoopLabel(item, ["name", "category"])
            ),
            datasets: [{
                data: sorted.map(hadoopRevenue),
                backgroundColor: hadoopPalette,
                borderColor: "#FFFCF5",
                borderWidth: 3
            }]
        },
        options: {
            plugins: commonHadoopOptions().plugins,
            cutout: "60%"
        }
    });

    createHadoopChart("categoryRevenueChart", {
        type: "bar",
        data: {
            labels: sorted.map(item =>
                hadoopLabel(item, ["name", "category"])
            ),
            datasets: [{
                label: "Category Revenue",
                data: sorted.map(hadoopRevenue),
                backgroundColor: hadoopPalette,
                borderRadius: 6
            }]
        },
        options: {
            ...commonHadoopOptions(),
            plugins: {
                ...commonHadoopOptions().plugins,
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: context =>
                            " Revenue: " + hadoopCurrency(context.raw)
                    }
                }
            }
        }
    });

    setText("categoryCount", `${sorted.length} CATEGORIES`);

    fillHadoopTable("categoryTable", sorted, [
        ["Category", item =>
            hadoopLabel(item, ["name", "category"])],
        ["Revenue", item => hadoopCurrency(hadoopRevenue(item))],
        ["Revenue Share", item =>
            `${hadoopNumber(hadoopValue(item, ["revenue_share_percent", "revenue_share"]))}%`],
        ["Units Sold", item => hadoopNumber(hadoopQuantity(item))],
        ["Transactions", item => hadoopNumber(hadoopTransactions(item))]
    ]);
}

/* ---------- HOURLY ANALYSIS ---------- */

function renderHourlySales(data) {
    if (!Array.isArray(data)) return;

    const sorted = [...data].sort((a, b) =>
        Number(hadoopValue(a, ["hour", "name", "time"])) -
        Number(hadoopValue(b, ["hour", "name", "time"]))
    );

    const labels = sorted.map(item => {
        const hour = Number(hadoopValue(item, ["hour", "name", "time"]));
        return Number.isFinite(hour)
            ? `${String(hour).padStart(2, "0")}:00`
            : String(hadoopValue(item, ["hour", "name", "time"]));
    });

    const values = sorted.map(hadoopRevenue);

    createHadoopChart("hourlyRevenueChart", {
        type: "bar",
        data: {
            labels,
            datasets: [{
                label: "Hourly Revenue",
                data: values,
                backgroundColor: "#B58B68",
                borderRadius: 5
            }]
        },
        options: {
            ...commonHadoopOptions(),
            plugins: {
                ...commonHadoopOptions().plugins,
                legend: { display: false },
                tooltip: {
                    callbacks: {
                        label: context =>
                            " Revenue: " + hadoopCurrency(context.raw)
                    }
                }
            }
        }
    });

    if (sorted.length) {
        const peakIndex = values.indexOf(Math.max(...values));

        fillSummary("peakHour", [
            [labels[peakIndex], hadoopCurrency(values[peakIndex])]
        ]);
    }
}

/* ---------- TABLE RENDERING ---------- */

function fillHadoopTable(tableId, rows, columns) {
    const target = document.getElementById(tableId);
    if (!target) return;

    let tbody = target;

    if (target.tagName === "TABLE") {
        tbody = target.querySelector("tbody");

        if (!tbody) {
            tbody = document.createElement("tbody");
            target.appendChild(tbody);
        }
    }

    tbody.replaceChildren();

    if (!rows.length) {
        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = columns.length;
        cell.className = "empty-state";
        cell.textContent = "No data available.";

        row.appendChild(cell);
        tbody.appendChild(row);
        return;
    }

    rows.forEach(item => {
        const row = document.createElement("tr");

        columns.forEach(([, formatter]) => {
            const cell = document.createElement("td");
            cell.textContent = formatter(item);
            row.appendChild(cell);
        });

        tbody.appendChild(row);
    });
}

/* ---------- HADOOP BUSINESS INSIGHTS ---------- */

function renderHadoopInsights(data) {
    const container = document.getElementById("insightsContainer");
    if (!container) return;

    container.replaceChildren();

    function addInsight(title, description) {
        const card = document.createElement("div");
        card.className = "insight-card";

        const heading = document.createElement("h3");
        heading.textContent = title;

        const paragraph = document.createElement("p");
        paragraph.textContent = description;

        card.append(heading, paragraph);
        container.appendChild(card);
    }

    const products = data.products.all || [];
    const stores = data.stores.all || [];
    const categories = data.categories || [];
    const daily = data.daily || [];
    const hourly = data.hourly || [];

    const bestProduct = [...products].sort(
        (a, b) => hadoopRevenue(b) - hadoopRevenue(a)
    )[0];

    const bestStore = [...stores].sort(
        (a, b) => hadoopRevenue(b) - hadoopRevenue(a)
    )[0];

    const bestCategory = [...categories].sort(
        (a, b) => hadoopRevenue(b) - hadoopRevenue(a)
    )[0];

    const bestDay = [...daily].sort(
        (a, b) => hadoopRevenue(b) - hadoopRevenue(a)
    )[0];

    const peakHour = [...hourly].sort(
        (a, b) => hadoopRevenue(b) - hadoopRevenue(a)
    )[0];

    if (bestProduct) {
        addInsight(
            "Top Product by Revenue",
            `${hadoopLabel(bestProduct, ["name", "product_name"])} generated ${hadoopCurrency(hadoopRevenue(bestProduct))}.`
        );
    }

    if (bestCategory) {
        addInsight(
            "Leading Category",
            `${hadoopLabel(bestCategory, ["name", "category"])} generated ${hadoopCurrency(hadoopRevenue(bestCategory))}.`
        );
    }

    if (bestStore) {
        addInsight(
            "Top Performing Store",
            `${hadoopLabel(bestStore, ["name", "store_id", "store"])} generated ${hadoopCurrency(hadoopRevenue(bestStore))}.`
        );
    }

    if (bestDay) {
        addInsight(
            "Highest Revenue Day",
            `${hadoopLabel(bestDay, ["date", "day", "name"])} generated ${hadoopCurrency(hadoopRevenue(bestDay))}.`
        );
    }

    if (peakHour) {
        const hour = Number(hadoopValue(peakHour, ["hour", "name", "time"]));

        addInsight(
            "Peak Revenue Hour",
            `${Number.isFinite(hour) ? `${String(hour).padStart(2, "0")}:00` : hadoopValue(peakHour, ["hour", "name", "time"])} recorded ${hadoopCurrency(hadoopRevenue(peakHour))}.`
        );
    }
}

/* ---------- STARTUP ---------- */

// Wait until the page is ready, then load the MapReduce reports.
document.addEventListener("DOMContentLoaded", startDashboard);