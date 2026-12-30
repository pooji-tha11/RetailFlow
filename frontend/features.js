/* =========================================================
   RETAILFLOW - INTERACTIVE TOOLS
   Date filter, store comparison, simulator, CSV explorer,
   Hadoop jobs and reports. Uses the helpers in script.js.
========================================================= */

const byId = id => document.getElementById(id);
const percent = value => `${value > 0 ? "+" : ""}${hadoopNumber(value)}%`;

function fillSelect(select, values, selected) {
    select.replaceChildren(...values.map(value => new Option(value, value)));
    if (values.includes(selected)) select.value = selected;
}

/* ---------- RENDER EVERYTHING FOR A DATASET ---------- */

function renderFeatures(data) {
    const job = data.job;
    setText("datasetName", `Dataset: ${job.dataset}`);
    setText("qualityNote",
        `${hadoopNumber(job.valid_rows)} valid rows, ${hadoopNumber(job.invalid_rows)} rejected`);

    renderSource(data);
    setUpDates(data);
    renderSegments(data.segments);
    setUpComparison(data);
    renderFindings(data.insights);
    setUpSimulator(data);
    renderReports(data.files);
    renderPipeline(data);
}

/* ---------- WHICH FILE IS SHOWN ---------- */

const datasetButtons = () => [...document.querySelectorAll("[data-dataset]")];

// Uploads are stored in a different HDFS folder from the built-in datasets.
function builtInName(job) {
    const match = /^\/retail\/input\/(retail_sales|festival_sales)\.csv$/.exec(job.hdfs_input || "");
    return match ? match[1] : "";
}

function renderSource(data) {
    const job = data.job;
    const builtIn = builtInName(job);
    const date = day => new Date(`${day}T00:00`).toLocaleDateString("en-IN",
        { day: "numeric", month: "long", year: "numeric" });
    const first = data.daily[0].name, last = data.daily[data.daily.length - 1].name;

    setText("sourceLabel", builtIn ? "Now showing: built-in dataset" : "Now showing: your uploaded file");
    setText("sourceName", job.dataset);
    setText("sourceText",
        `Everything below comes from this one file: ${hadoopNumber(job.valid_rows)} sales, ` +
        `${hadoopNumber(data.stores.all.length)} stores and ${hadoopNumber(data.products.all.length)} products, ` +
        `from ${date(first)} to ${date(last)}.` +
        (builtIn ? " It is simulated data made by generate_dataset.py." : ""));
    setText("engineNote", job.engine === "python"
        ? "Totals calculated by the mapper and reducer in Python" : "Totals calculated by Hadoop MapReduce");
    byId("pipelineNote").hidden = job.engine !== "python";
    datasetButtons().forEach(button =>
        button.setAttribute("aria-pressed", String(button.dataset.dataset === builtIn)));

    document.querySelectorAll("main .section:not(#upload) > .section-heading").forEach(heading => {
        let tag = heading.querySelector(".source-tag");
        if (!tag) {
            tag = document.createElement("span");
            tag.className = "date-label source-tag";
            heading.append(tag);
        }
        tag.textContent = `Data: ${job.dataset}`;
    });
}

/* ---------- DATE FILTER ---------- */

function setUpDates(data) {
    const days = data.daily.map(day => day.name);
    for (const id of ["startDate", "endDate"]) {
        byId(id).min = days[0];
        byId(id).max = days[days.length - 1];
        byId(id).onchange = applyDates;
    }
    const showAll = () => {
        byId("startDate").value = days[0];
        byId("endDate").value = days[days.length - 1];
        applyDates();
    };
    byId("resetDates").onclick = showAll;
    showAll();
}

function addUp(rows, field) {
    const groups = new Map();
    for (const row of rows) {
        const group = groups.get(row[field]) ||
            { name: row[field], revenue: 0, quantity: 0, transactions: 0 };
        group.revenue += row.revenue;
        group.quantity += row.quantity;
        group.transactions += row.transactions;
        groups.set(row[field], group);
    }
    return [...groups.values()];
}

function applyDates() {
    const data = window.retailReports;
    let start = byId("startDate").value || data.daily[0].name;
    let end = byId("endDate").value || data.daily[data.daily.length - 1].name;
    if (start > end) [start, end] = [end, start];
    const inRange = day => day >= start && day <= end;

    const daily = data.daily.filter(day => inRange(day.name));
    const hours = data.breakdowns.day_hour.filter(row => inRange(row.day));
    const categories = addUp(
        data.breakdowns.day_category.filter(row => inRange(row.day)), "category");
    const total = categories.reduce((sum, row) => sum + row.revenue, 0);
    categories.forEach(row => {
        row.revenue_share_percent = total ? row.revenue / total * 100 : 0;
    });

    renderDailySales(daily);
    renderCategories(categories);
    renderHourlySales(addUp(hours, "hour"));
    if (!hours.length) byId("peakHour").textContent = "No sales in this period.";
    renderHeatmap(hours);
}

/* ---------- HEATMAP ---------- */

function renderHeatmap(rows) {
    const table = byId("heatmap");
    const days = [...new Set(rows.map(row => row.day))].sort();
    const hours = [...new Set(rows.map(row => row.hour))].sort();
    const values = new Map(rows.map(row => [`${row.day} ${row.hour}`, row.revenue]));
    const highest = Math.max(1, ...values.values());

    const head = document.createElement("tr");
    for (const text of ["Day", ...hours.map(hour => `${hour}:00`)]) {
        const cell = document.createElement("th");
        cell.scope = "col";
        cell.textContent = text;
        head.append(cell);
    }
    table.replaceChildren(head, ...days.map(day => {
        const line = document.createElement("tr");
        const label = document.createElement("th");
        label.scope = "row";
        label.textContent = new Date(`${day}T00:00`).toLocaleDateString("en-IN",
            { weekday: "short", day: "numeric", month: "short" });
        line.append(label);
        for (const hour of hours) {
            const value = values.get(`${day} ${hour}`) || 0;
            const strength = value / highest;
            const cell = document.createElement("td");
            cell.style.background = `rgba(128, 86, 56, ${(strength * 0.95).toFixed(2)})`;
            cell.style.color = strength > 0.55 ? "#FFFFFF" : "#493629";
            cell.textContent = `${(value / 1e5).toFixed(1)}L`;
            cell.title = `${label.textContent}, ${hour}:00: ${hadoopCurrency(value)}`;
            line.append(cell);
        }
        return line;
    }));
}

/* ---------- CITIES AND PAYMENTS ---------- */

function renderSegments({ cities, payments }) {
    const available = cities.length > 0 || payments.length > 0;
    byId("segmentsNote").hidden = available;
    byId("segmentsCharts").hidden = !available;
    if (!available) return;

    const options = commonHadoopOptions();
    createHadoopChart("cityChart", {
        type: "bar",
        data: {
            labels: cities.map(city => city.name),
            datasets: [{ label: "Revenue", data: cities.map(hadoopRevenue),
                         backgroundColor: "#805638", borderRadius: 5 }]
        },
        options: {
            ...options,
            plugins: {
                ...options.plugins,
                legend: { display: false },
                tooltip: { callbacks: { label: context =>
                    ` ${hadoopCurrency(context.raw)} (${cities[context.dataIndex].revenue_share_percent}%)` } }
            }
        }
    });
    createHadoopChart("paymentChart", {
        type: "doughnut",
        data: {
            labels: payments.map(payment => payment.name),
            datasets: [{ data: payments.map(hadoopTransactions), backgroundColor: hadoopPalette,
                         borderColor: "#FFFCF5", borderWidth: 3 }]
        },
        options: { plugins: options.plugins, cutout: "60%" }
    });
}

/* ---------- STORE COMPARISON ---------- */

function setUpComparison(data) {
    const ranked = data.stores.all.map(store => store.name);
    const names = [...ranked].sort();
    fillSelect(byId("storeA"), names, ranked[0]);
    fillSelect(byId("storeB"), names, ranked[ranked.length - 1]);
    byId("storeA").onchange = byId("storeB").onchange = compareStores;
    compareStores();
}

function compareStores() {
    const data = window.retailReports;
    const pick = id => data.stores.all.find(store => store.name === byId(id).value);
    const a = pick("storeA"), b = pick("storeB");
    const gap = b.revenue ? (a.revenue - b.revenue) / b.revenue * 100 : 0;

    fillSummary("compareSummary", [
        ["Stores", `${a.name}  vs  ${b.name}`],
        ["Revenue", `${hadoopCurrency(a.revenue)}  vs  ${hadoopCurrency(b.revenue)}`],
        ["Transactions", `${hadoopNumber(a.transactions)}  vs  ${hadoopNumber(b.transactions)}`],
        ["Units sold", `${hadoopNumber(a.quantity)}  vs  ${hadoopNumber(b.quantity)}`],
        ["Average transaction", `${hadoopCurrency(a.average_transaction_value)}  vs  ${hadoopCurrency(b.average_transaction_value)}`],
        ["Revenue difference", a === b ? "Same store"
            : `${a.name} earned ${hadoopNumber(Math.abs(gap))}% ${gap < 0 ? "less" : "more"} than ${b.name}`]
    ]);

    const categories = data.categories.map(category => category.name);
    const mix = store => categories.map(category =>
        (data.breakdowns.store_category.find(row =>
            row.store === store.name && row.category === category) || {}).revenue || 0);
    createHadoopChart("compareChart", {
        type: "bar",
        data: {
            labels: categories,
            datasets: [
                { label: a.name, data: mix(a), backgroundColor: "#805638", borderRadius: 5 },
                { label: b.name, data: mix(b), backgroundColor: "#C9A98B", borderRadius: 5 }
            ]
        },
        options: commonHadoopOptions()
    });
}

/* ---------- RECOMMENDATIONS AND ANOMALIES ---------- */

function renderFindings(insights) {
    fillHadoopTable("recommendationTable", insights.recommendations, [
        ["Priority", item => item.priority],
        ["Recommendation", item => item.title],
        ["Why", item => item.finding],
        ["What to do", item => item.action]
    ]);
    const show = (metric, value) =>
        metric.includes("revenue") ? hadoopCurrency(value) : hadoopNumber(value);
    fillHadoopTable("anomalyTable", insights.anomalies, [
        ["Name", item => item.entity],
        ["Measure", item => item.metric],
        ["Value", item => show(item.metric, item.value)],
        ["Result", item => item.classification === "High" ? "▲ High" : "▼ Low"],
        ["Expected range", item =>
            `${show(item.metric, item.lower_limit)} to ${show(item.metric, item.upper_limit)}`]
    ]);
}

/* ---------- PRICE SIMULATOR ---------- */

function setUpSimulator(data) {
    fillSelect(byId("simCategory"),
        ["All categories", ...data.categories.map(category => category.name)], "All categories");
    for (const id of ["simCategory", "simPrice", "simDemand"]) byId(id).oninput = simulate;
    simulate();
}

function simulate() {
    const data = window.retailReports;
    const choice = byId("simCategory").value;
    const inputs = [byId("simPrice"), byId("simDemand")];
    if (inputs.some(input => input.value === "" || !input.checkValidity())) {
        fillSummary("simResult", [["Enter a price change from -90 to 200 and a units change from -100 to 200.", ""]]);
        return;
    }
    const [price, demand] = inputs.map(input => Number(input.value));
    const total = data.overview.total_revenue;
    const category = data.categories.find(item => item.name === choice);
    const current = category ? category.revenue : total;
    const estimate = current * (1 + price / 100) * (1 + demand / 100);
    const change = estimate - current;
    fillSummary("simResult", [
        [`Current revenue (${choice})`, hadoopCurrency(Math.round(current))],
        ["Estimated revenue", hadoopCurrency(Math.round(estimate))],
        ["Change", `${change < 0 ? "-" : "+"}${hadoopCurrency(Math.abs(Math.round(change)))} (${percent(change / current * 100)})`],
        ["Total revenue after the change", hadoopCurrency(Math.round(total + change))]
    ]);
}

/* ---------- REPORT CENTRE ---------- */

let reportUrls = [];

function renderReports(files) {
    reportUrls.forEach(url => URL.revokeObjectURL(url));
    reportUrls = [];
    const reports = [
        ["store_performance", "Store performance", "Every store ranked by revenue"],
        ["product_performance", "Product performance", "Sales and ABC class for each product"],
        ["category_analysis", "Category analysis", "Revenue share of each category"],
        ["city_performance", "City performance", "Revenue share of each city"],
        ["daily_performance", "Daily sales", "Revenue and change from the previous day"],
        ["anomalies", "Unusual results", "Values outside the expected range"],
        ["recommendations", "Recommendations", "Suggested actions and the reasons for them"]
    ];
    byId("reportLinks").replaceChildren(...reports.map(([file, title, text]) => {
        const link = document.createElement("a");
        link.className = "insight-card report-link";
        if (files) {
            link.href = URL.createObjectURL(new Blob([files[`${file}.csv`]], { type: "text/csv" }));
            reportUrls.push(link.href);
        } else {
            link.href = `${reportBase}reports/${file}.csv`;
        }
        link.download = `${file}.csv`;
        const heading = document.createElement("h3");
        const body = document.createElement("p");
        heading.textContent = `Download CSV: ${title}`;
        body.textContent = text;
        link.append(heading, body);
        return link;
    }));
}

/* ---------- PIPELINE ---------- */

async function renderPipeline({ job }) {
    const count = value => value === undefined ? "--" : hadoopNumber(value);
    const steps = [
        ["1. CSV file", job.dataset],
        ["2. HDFS input", job.hdfs_input],
        ["3. Mapper", `${count(job.map_input_records)} lines read, ${count(job.map_output_records)} pairs sent out`],
        ["4. Combiner", `Reduced to ${count(job.combine_output_records)} pairs`],
        ["5. Shuffle and sort", "Pairs with the same key are grouped"],
        ["6. Reducer", `${count(job.reduce_output_records)} totals written`],
        ["7. HDFS output", job.hdfs_output]
    ];
    byId("pipeline").replaceChildren(...steps.map(([title, text]) => {
        const item = document.createElement("li");
        const heading = document.createElement("strong");
        heading.textContent = title;
        item.append(heading, text || "--");
        return item;
    }));
    fillSummary("jobSummary", [
        ["Job ID", job.job_id || "--"],
        ["Finished", job.finished_at],
        ["MapReduce time", `${job.seconds} seconds`],
        ["Valid rows", count(job.valid_rows)],
        ["Rejected rows", count(job.invalid_rows)],
        ...job.invalid_reasons.map(item => [`Rejected: ${item.reason}`, count(item.rows)])
    ]);

    try {
        const response = await fetch(`${reportBase}dashboard_data/storage.json`);
        if (!response.ok) return;
        const storage = await response.json();
        setText("blockText", `retail_sales.csv stored with a 1 MiB block size: ${storage.block_lengths.length} blocks, ${storage.replication} copy of each, on ${storage.datanodes} DataNode.`);
        byId("blocks").replaceChildren(...storage.block_lengths.map((length, index) => {
            const block = document.createElement("span");
            block.textContent = `Block ${index + 1}: ${(length / 1048576).toFixed(2)} MiB`;
            return block;
        }));
    } catch (error) {
        console.warn("Block demo data is not available:", error);
    }
}

/* ---------- CSV EXPLORER ---------- */

const explorer = { file: null, rows: [], columns: [], chart: null };

function chooseFile(file) {
    if (!file) return;
    if (running) {
        showJob("A Hadoop job is still running. Wait for it to finish, then upload again.", true);
        return;
    }
    explorer.file = null;
    byId("fileDetails").hidden = true;
    showJob("");
    if (!file.name.toLowerCase().endsWith(".csv")) {
        byId("fileInfo").textContent = "Choose a file that ends in .csv.";
        return;
    }
    byId("fileInfo").textContent = `Reading ${file.name}...`;
    Papa.parse(file, {
        header: true,
        skipEmptyLines: true,
        complete: result => {
            if (!result.data.length) {
                byId("fileInfo").textContent = `${file.name} has no rows.`;
                return;
            }
            explorer.file = file;
            explorer.rows = result.data;
            byId("fileInfo").textContent = `${file.name} (${hadoopNumber(file.size / 1024)} KB)`;
            byId("fileDetails").hidden = false;
            profileFile(result.meta.fields);
            processFile(file);
        },
        error: () => { byId("fileInfo").textContent = `${file.name} could not be read.`; }
    });
}

function profileFile(fields) {
    const isEmpty = value => value === undefined || value === null || String(value).trim() === "";
    explorer.columns = fields.map(name => {
        const unique = new Set();
        let missing = 0, numeric = 0;
        for (const row of explorer.rows) {
            const value = row[name];
            if (isEmpty(value)) { missing += 1; continue; }
            unique.add(value);
            if (Number.isFinite(Number(value))) numeric += 1;
        }
        const filled = explorer.rows.length - missing;
        // A few bad cells should not turn a number column into text.
        return { name, missing, unique: unique.size, numeric: filled > 0 && numeric / filled >= 0.95 };
    });

    const numbers = explorer.columns.filter(column => column.numeric);
    setText("totalRows", hadoopNumber(explorer.rows.length));
    setText("totalColumns", explorer.columns.length);
    setText("numericColumns", numbers.length);
    setText("missingValues", hadoopNumber(
        explorer.columns.reduce((sum, column) => sum + column.missing, 0)));
    fillHadoopTable("columnTable", explorer.columns, [
        ["Name", column => column.name],
        ["Type", column => column.numeric ? "Number" : "Text"],
        ["Unique", column => hadoopNumber(column.unique)],
        ["Missing", column => hadoopNumber(column.missing)]
    ]);

    const names = explorer.columns.map(column => column.name);
    fillSelect(byId("xAxis"), names, "category");
    fillSelect(byId("yAxis"), numbers.map(column => column.name), "quantity");
    setText("chartDescription", "Choose your columns, then select Generate Chart.");
}

function drawCustomChart() {
    if (!explorer.rows.length) {
        setText("chartDescription", "Choose a CSV file first.");
        return;
    }
    const type = byId("chartType").value;
    const x = byId("xAxis").value, y = byId("yAxis").value;
    if (!y) {
        setText("chartDescription", "This file has no number columns to chart.");
        return;
    }
    const options = commonHadoopOptions();
    let data;
    if (type === "scatter") {
        if (!explorer.columns.find(column => column.name === x).numeric) {
            setText("chartDescription", "A scatter plot needs a number column on the X-axis.");
            return;
        }
        const points = explorer.rows
            .filter(row => String(row[x]).trim() && String(row[y]).trim())
            .map(row => ({ x: Number(row[x]), y: Number(row[y]) }))
            .filter(point => Number.isFinite(point.x) && Number.isFinite(point.y));
        data = { datasets: [{ label: `${y} by ${x}`, data: points.slice(0, 2000), backgroundColor: "#805638" }] };
        setText("chartDescription", points.length > 2000
            ? `First 2,000 of ${hadoopNumber(points.length)} points.` : `${y} by ${x}`);
    } else {
        const totals = new Map();
        for (const row of explorer.rows) {
            const value = Number(row[y]);
            if (!Number.isFinite(value)) continue;
            const key = String(row[x] ?? "").trim() || "(blank)";
            totals.set(key, (totals.get(key) || 0) + value);
        }
        const sorted = [...totals].sort((a, b) => b[1] - a[1]);
        const shown = sorted.slice(0, 20);
        if (type === "line") shown.sort((a, b) => a[0].localeCompare(b[0], undefined, { numeric: true }));
        const round = type === "pie" || type === "doughnut";
        data = {
            labels: shown.map(entry => entry[0]),
            datasets: [{ label: `Total ${y}`, data: shown.map(entry => entry[1]),
                         backgroundColor: round ? hadoopPalette : "#805638", borderColor: round ? "#FFFCF5" : "#805638" }]
        };
        if (round) delete options.scales;
        setText("chartDescription", `Total ${y} for each ${x}` +
            (sorted.length > 20 ? `, showing the top 20 of ${hadoopNumber(sorted.length)}` : ""));
    }
    if (explorer.chart) explorer.chart.destroy();
    explorer.chart = new Chart(byId("customChart"), {
        type, data, options: { ...options, responsive: true, maintainAspectRatio: false }
    });
}

/* ---------- HADOOP JOBS ---------- */

// On Vercel there is no Hadoop, so built-in datasets use results saved from
// real Hadoop jobs and uploads go to a Python function.
let hosted = false;

async function startDashboard() {
    try {
        const response = await fetch("api/job");
        hosted = !response.ok || !(response.headers.get("Content-Type") || "").includes("application/json");
    } catch (error) {
        hosted = true;
    }
    if (hosted) reportBase = "published/retail_sales/";
    await loadHadoopReports();
}

async function chooseDataset(name) {
    if (hosted) {
        setRunning(true);
        reportBase = `published/${name}/`;
        await loadHadoopReports();
        setRunning(false);
        const job = window.retailReports.job;
        showJob(`Showing ${job.dataset}. Hadoop processed this file on ${job.finished_at} and the results were saved.`);
    } else {
        await startHadoop(`api/run/${name}`);
    }
    if (builtInName(window.retailReports.job) === name) {
        byId("fileDetails").hidden = true;
        byId("fileInfo").textContent = "No file chosen yet.";
    }
}

let running = false;

function showJob(text, isError = false) {
    byId("jobStatus").textContent = text;
    byId("jobStatus").classList.toggle("error", isError);
}

function setRunning(value) {
    running = value;
    datasetButtons().forEach(button => { button.disabled = value; });
}

// The server checks the columns and explains the problem if they do not match.
function processFile(file) {
    return startHadoop(hosted ? "api/process" : "api/upload", {
        body: file,
        headers: { "X-Filename": encodeURIComponent(file.name) }
    });
}

async function startHadoop(path, options) {
    setRunning(true);
    showJob("Sending the file...");
    try {
        const response = await fetch(path, { method: "POST", ...options }).catch(() => {
            throw new Error(`Could not reach the server.${hosted ? " Check your connection and try again." : " Check that python3 server.py is still running."}`);
        });
        const type = response.headers.get("Content-Type") || "";
        if (!type.includes("application/json")) {
            throw new Error(response.status === 413
                ? "This website accepts files up to 4.4 MB." : "The server could not process this file.");
        }
        const result = await response.json();
        if (!response.ok) throw new Error(result.error);
        if (hosted) {
            window.retailReports = result;
            renderHadoopDashboard(result);
            showJob(`Done in ${result.job.seconds} seconds. The dashboard now shows ${result.job.dataset}.`);
        } else {
            await followJob();
        }
    } catch (error) {
        console.error(error);
        showJob(error instanceof TypeError
            ? "The results arrived but could not be shown. Refresh the page and try again." : error.message, true);
    } finally {
        setRunning(false);
    }
}

async function followJob() {
    for (;;) {
        const job = await (await fetch("api/job")).json();
        if (job.state === "failed") throw new Error(job.error);
        if (job.state !== "running") {
            await loadHadoopReports();
            showJob(`Done in ${job.seconds} seconds. The dashboard now shows ${job.dataset}.`);
            return;
        }
        showJob(`${job.step}... (${job.seconds} seconds)`);
        await new Promise(resolve => setTimeout(resolve, 700));
    }
}

/* ---------- PAGE EVENTS ---------- */

document.addEventListener("DOMContentLoaded", () => {
    const box = byId("uploadBox"), input = byId("csvFile");
    input.addEventListener("change", () => { chooseFile(input.files[0]); input.value = ""; });
    for (const name of ["dragenter", "dragover", "dragleave", "drop"]) {
        box.addEventListener(name, event => {
            event.preventDefault();
            box.classList.toggle("drag-over", name === "dragenter" || name === "dragover");
        });
    }
    box.addEventListener("drop", event => chooseFile(event.dataTransfer.files[0]));
    byId("generateChart").addEventListener("click", drawCustomChart);
    datasetButtons().forEach(button =>
        button.addEventListener("click", () => chooseDataset(button.dataset.dataset)));

    const links = [...document.querySelectorAll(".nav-link")];
    const observer = new IntersectionObserver(entries => {
        for (const entry of entries) {
            if (entry.isIntersecting) links.forEach(link =>
                link.classList.toggle("active", link.hash === `#${entry.target.id}`));
        }
    }, { rootMargin: "-15% 0px -75% 0px" });
    document.querySelectorAll("main .section").forEach(section => observer.observe(section));
});
