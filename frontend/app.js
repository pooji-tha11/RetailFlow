/* RetailFlow page: controls, filters and charts. The MapReduce code is in engine.js. */
"use strict";

const { PRESETS, FIELDS, findUnusual } = window.RetailFlow;
const $ = id => document.getElementById(id);
const esc = value => String(value).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const whole = value => Math.round(value).toLocaleString("en-IN");
const money = value => "₹" + whole(value);
const short = value => value >= 1e7 ? `₹${(value / 1e7).toFixed(2)} Cr` : value >= 1e5 ? `₹${(value / 1e5).toFixed(2)} L`
    : value >= 1e3 ? `₹${(value / 1e3).toFixed(1)}K` : `₹${Math.round(value)}`;
const percent = (value, digits = 1) => `${value.toFixed(digits)}%`;
const size = bytes => bytes >= 1048576 ? `${(bytes / 1048576).toFixed(2)} MB` : `${Math.round(bytes / 1024)} KB`;
const count = (n, one, many = one + "s") => `${whole(n)} ${n === 1 ? one : many}`;
const sum = (list, field) => list.reduce((total, item) => total + item[field], 0);
const day = (date, options = { day: "numeric", month: "short" }) =>
    new Date(date + "T00:00:00Z").toLocaleDateString("en-GB", { timeZone: "UTC", ...options });
const weekday = date => day(date, { weekday: "short", day: "numeric", month: "short" });
const hourRange = hour => `${hour}:00 to ${hour}:59`;

/* ---------- Talking to the engine ---------- */

const waiting = new Map();
let lastId = 0;
function receive({ id, progress, result, error }) {
    const call = waiting.get(id);
    if (!call) return;
    if (progress) { call.progress?.(progress); return; }
    waiting.delete(id);
    if (error) call.reject(new Error(error)); else call.resolve(result);
}
let worker = null;
try { worker = location.protocol === "file:" ? null : new Worker("engine.js"); } catch { /* run without one */ }
if (worker) {
    worker.onmessage = event => receive(event.data);
    worker.onerror = () => {
        waiting.forEach(call => call.reject(new Error("The job stopped. The file may be too large for this browser.")));
        waiting.clear();
    };
}
function ask(message, progress) {
    return new Promise((resolve, reject) => {
        const id = ++lastId;
        waiting.set(id, { resolve, reject, progress });
        // Browsers block workers when the page is opened as a file, so run it here instead.
        if (worker) worker.postMessage({ id, ...message }, message.buffer ? [message.buffer] : []);
        else setTimeout(() => window.RetailFlow.handle({ id, ...message }, receive), 20);
    });
}

/* ---------- State ---------- */

const SETTINGS = [
    { key: "transactions", label: "Transactions", min: 1000, max: 250000, step: 1000 },
    { key: "stores", label: "Stores", min: 5, max: 500, step: 1 },
    { key: "products", label: "Products", min: 3, max: p => p.products.length, step: 1 },
    { key: "cities", label: "Cities", min: 1, max: p => p.cities?.length, step: 1 },
    { key: "days", label: "Days", min: 1, max: 31, step: 1 },
    { key: "quantity", label: "Largest quantity per sale", min: 1, max: 5, step: 1, show: v => `${v}× normal` },
    { key: "price", label: "Prices", min: 50, max: 200, step: 5, show: v => `${v}% of normal` },
    { key: "broken", label: "Broken rows to reject", min: 0, max: 2000, step: 50 }
];
const DIMENSIONS = [["category", "Category", "categories"], ["product", "Product", "products"], ["store", "Store", "stores"],
                    ["city", "City", "cities"], ["payment", "Payment", "payments"]];
let source = "retail";
let settings = { ...PRESETS.retail.settings };
let upload = null;         // { name, header, columns, standard, dateOrder }
let shown = null;          // { name, preset, standard, options } for the file on the dashboard
let full = null;           // results for every sale in the file
let view = null;           // results for the current filters
let filter = {};
let busy = false, newest = 0;
let alertLimit = 10, unusualLimit = 1.5, compared = [], simulation = { category: "", price: 10, demand: -5 };
let hasHadoop = false, hadoop = null;

/* ---------- Charts ---------- */

/* Horizontal bars. With a dimension, clicking a bar filters by it. */
function bars(items, { value = "revenue", show = short, dim = "", tip } = {}) {
    if (!items.length) return `<p class="empty">This file has no data for this chart.</p>`;
    const top = Math.max(...items.map(item => item[value]));
    return `<div class="bars">${items.map(item => {
        const picked = dim && filter[dim]?.includes(item.name);
        const inside = `<span>${esc(item.name)}</span><span><i style="width:${item[value] / top * 100}%"></i></span><span>${show(item[value])}</span>`;
        const hint = esc(tip ? tip(item) : `${item.name}\n${money(item.revenue)}\n${count(item.transactions, "sale")}, ${count(item.quantity, "unit")}`);
        return dim ? `<button type="button" class="bar${picked ? " picked" : ""}" data-dim="${dim}" data-name="${esc(item.name)}" aria-pressed="${!!picked}" data-tip="${hint}">${inside}</button>`
            : `<div class="bar" data-tip="${hint}">${inside}</div>`;
    }).join("")}</div>`;
}

/* A line or column chart. items: { label, value, tip, alert } */
function series(items, kind) {
    const width = Math.max(300, Math.min(1200, ($("content").clientWidth || 900) - 46)), height = 260;
    const left = 64, right = 12, top = 12, bottom = 30;
    const highest = Math.max(...items.map(item => item.value), 1);
    const unit = 10 ** Math.floor(Math.log10(highest / 4));
    const step = [1, 2, 2.5, 5, 10].map(n => n * unit).find(n => n * 4 >= highest);
    const ticks = [0, 1, 2, 3, 4].map(n => n * step).filter((tick, i, all) => i === 0 || all[i - 1] < highest);
    const y = value => height - bottom - value / ticks[ticks.length - 1] * (height - top - bottom);
    const slot = (width - left - right) / items.length;
    const x = i => left + slot * (i + .5);
    const every = Math.ceil(items.length * 74 / (width - left - right));
    const wide = Math.min(40, slot - 2);
    return `<div class="chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="Chart. The same figures are in the table on this page.">
        ${ticks.map(tick => `<line class="grid" x1="${left}" x2="${width - right}" y1="${y(tick)}" y2="${y(tick)}"/><text x="${left - 8}" y="${y(tick) + 4}" text-anchor="end">${short(tick)}</text>`).join("")}
        ${kind === "line" ? `<polyline class="line" points="${items.map((item, i) => `${x(i)},${y(item.value)}`).join(" ")}"/>` : ""}
        ${items.map((item, i) => `<g data-tip="${esc(item.tip)}">
            ${kind === "line" ? `<line class="cross" x1="${x(i)}" x2="${x(i)}" y1="${top}" y2="${height - bottom}"/><circle class="dot${item.alert ? " alert" : ""}" cx="${x(i)}" cy="${y(item.value)}" r="${item.alert ? 7 : 5}"/>`
                : `<path class="mark" d="M${x(i) - wide / 2},${y(0)}V${y(item.value) + 4}q0,-4 4,-4h${Math.max(0, wide - 8)}q4,0 4,4V${y(0)}z"/>`}
            <rect class="hit" x="${left + slot * i}" y="${top}" width="${slot}" height="${height - top - bottom}"/></g>
            ${i % every === 0 ? `<text x="${x(i)}" y="${height - 8}" text-anchor="middle">${esc(item.label)}</text>` : ""}`).join("")}
    </svg></div>`;
}

/* A grid of cells, darker for more revenue. */
function heatmap(rows, columns, cells, { rowName = String, columnName = String, corner, print = false }) {
    const values = new Map(cells.map(cell => [cell.name, cell]));
    const top = Math.max(...cells.map(cell => cell.revenue), 1);
    return `<div class="scroll"><table class="heat"><thead><tr><th scope="col">${corner}</th>${columns.map(c => `<th scope="col">${esc(columnName(c))}</th>`).join("")}</tr></thead><tbody>
        ${rows.map(row => `<tr><th scope="row">${esc(rowName(row))}</th>${columns.map(column => {
            const cell = values.get(`${row}~${column}`);
            const strength = cell ? Math.round(6 + cell.revenue / top * 94) : 0;
            const tip = `${rowName(row)}, ${columnName(column)}\n${cell ? `${money(cell.revenue)}\n${count(cell.transactions, "sale")}` : "No sales"}`;
            return `<td data-tip="${esc(tip)}" style="background:color-mix(in srgb, #702a5b ${strength}%, #f4eef3);color:${strength > 50 ? "#fff" : "inherit"}">${print && cell ? short(cell.revenue) : ""}</td>`;
        }).join("")}</tr>`).join("")}</tbody></table></div>`;
}

function table(headings, rows) {
    return `<div class="scroll"><table><thead><tr>${headings.map(h => `<th scope="col" class="${h[0] === "#" ? "num" : ""}">${h.replace("#", "")}</th>`).join("")}</tr></thead>
        <tbody>${rows.map(row => `<tr>${row.map((cell, i) => `<td class="${headings[i][0] === "#" ? "num" : ""}">${cell}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`;
}
const panel = (title, body, note = "") => `<div class="panel"><h2>${title}</h2>${note ? `<p>${note}</p>` : ""}${body}</div>`;
const figures = list => `<dl class="figures">${list.map(([label, value, note = ""]) => `<div><dt><span>${label}</span></dt><dd><strong>${value}</strong><span>${note}</span></dd></div>`).join("")}</dl>`;

/* ---------- Facts used on several pages ---------- */

const best = (list, field = "revenue") => list.reduce((a, b) => (b[field] > a[field] ? b : a));
const filtered = () => Object.values(filter).some(value => value && value.length);
const drops = () => view.days.filter(d => d.change !== null && d.change <= -alertLimit);
const dailySeries = () => view.days.map(d => ({ label: day(d.name), value: d.revenue, alert: d.change !== null && d.change <= -alertLimit,
    tip: `${weekday(d.name)}\n${money(d.revenue)}\n${d.change === null ? "First day" : `${d.change > 0 ? "+" : ""}${d.change}% on the day before`}` }));
const hourlySeries = () => view.hours.map(h => ({ label: h.name + ":00", value: h.revenue, tip: `${hourRange(h.name)}\n${money(h.revenue)}\n${count(h.transactions, "sale")}` }));

/* Plain rules that turn the totals into suggestions. */
function suggestions() {
    const list = [], { products, stores, hours, days, categories, cities } = view;
    const seller = best(products, "quantity"), peak = best(hours);
    list.push([`Keep ${seller.name} in stock`, `It sold ${count(seller.quantity, "unit")}, more than any other product.`]);
    const top = products.filter(p => p.abc === "A");
    if (products.length > 3) list.push([`Protect ${count(top.length, "class A product")}`, `${top.slice(0, 4).map(p => p.name).join(", ")}${top.length > 4 ? " and others" : ""} bring in ${percent(top[top.length - 1].cumulative, 0)} of revenue.`]);
    if (hours.length > 1) list.push([`Add staff around ${peak.name}:00`, `${hourRange(peak.name)} is the busiest hour, with ${percent(peak.revenue / view.total.revenue * 100)} of revenue.`]);
    if (stores.length > 3) {
        const low = stores[stores.length - 1], average = view.total.revenue / stores.length;
        list.push([`Review store ${low.name}`, `It made ${short(low.revenue)}, which is ${percent(100 - low.revenue / average * 100, 0)} below the average store.`]);
    }
    for (const d of drops()) list.push([`Find out what happened on ${weekday(d.name)}`, `Revenue fell ${Math.abs(d.change)}% from the day before.`]);
    if (days.length > 2) { const d = best(days); list.push([`Plan deliveries before ${weekday(d.name)}`, `It was the strongest day, at ${short(d.revenue)}.`]); }
    if (categories.length > 1) { const c = categories[categories.length - 1]; list.push([`Promote ${c.name}`, `It is the smallest category, with ${percent(c.share)} of revenue.`]); }
    if (cities.length > 1) list.push([`Learn from ${cities[0].name}`, `It is the top city, with ${percent(cities[0].share)} of revenue.`]);
    return list;
}

/* ---------- Pages ---------- */

const PAGES = {
    run: { title: "Run a job", note: "Create a dataset or open your own CSV, then run a MapReduce job on it. Everything runs in this page." },
    overview: {
        title: "Overview", filters: true,
        html() {
            const { total, stores, products, hours } = view, peak = best(hours), seller = best(products, "quantity");
            return figures([
                ["Revenue", short(total.revenue), filtered() ? `${money(total.revenue)}, ${percent(total.revenue / full.data.total.revenue * 100)} of the whole file` : money(total.revenue)],
                ["Sales", whole(total.transactions), `${money(total.average)} on average`],
                ["Best-selling product", esc(seller.name), count(seller.quantity, "unit")],
                ["Top store", esc(stores[0].name), `${short(stores[0].revenue)}. Lowest: ${esc(stores[stores.length - 1].name)}`],
                ["Busiest hour", peak.name + ":00", short(peak.revenue)]])
                + dropNotice()
                + panel("Revenue by day", series(dailySeries(), "line"))
                + `<div class="two">${panel("Top products by revenue", bars(view.products.slice(0, 8), { dim: "product" }), "Click any bar to filter the whole dashboard by it.")}
                   ${panel("Revenue by category", bars(view.categories, { dim: "category" }), "Each category's total for the sales shown.")}</div>`;
        }
    },
    trends: {
        title: "Sales over time", filters: true,
        html() {
            const days = view.days.map(d => d.name), hours = view.hours.map(h => h.name);
            return dropNotice() + panel("Revenue by day", series(dailySeries(), "line"))
                + panel("Revenue by hour", series(hourlySeries(), "column"))
                + panel("Day and hour together", heatmap(days, hours, view.dayHours, { rowName: weekday, corner: "Day" }), "Darker cells mean more revenue.")
                + panel("Daily figures", table(["Day", "#Revenue", "#Change", "#Sales", "#Units", "#Average sale", "#Largest sale"],
                    view.days.map(d => [weekday(d.name), money(d.revenue), d.change === null ? "" : `${d.change > 0 ? "+" : ""}${d.change}%`, whole(d.transactions), whole(d.quantity), money(d.average), money(d.largest)])))
                + panel("Hourly figures", table(["Hour", "#Revenue", "#Sales", "#Units", "#Average sale"],
                    view.hours.map(h => [hourRange(h.name), money(h.revenue), whole(h.transactions), whole(h.quantity), money(h.average)])));
        }
    },
    products: {
        title: "Products", filters: true,
        html: () => `<div class="two">${panel("Most units sold", bars(view.products.slice().sort((a, b) => b.quantity - a.quantity).slice(0, 10), { value: "quantity", show: whole, dim: "product" }))}
            ${panel("Most revenue", bars(view.products.slice(0, 10), { dim: "product" }))}</div>`
            + panel("All products", table(["Product", "Class", "#Revenue", "#Share", "#Running share", "#Units", "#Sales", "#Average price"],
                view.products.map(p => [esc(p.name), `<span class="class ${p.abc}">${p.abc}</span>`, money(p.revenue), percent(p.share), percent(p.cumulative), whole(p.quantity), whole(p.transactions), money(p.price)])),
                "Class A products make up the first 70% of revenue, B the next 20%, and C the rest.")
    },
    categories: {
        title: "Categories", filters: true,
        html() {
            const names = view.categories.map(c => c.name);
            return panel("Revenue by category", bars(view.categories, { dim: "category" }))
                + panel("Category by day", heatmap(view.days.map(d => d.name), names, view.dayCategories, { rowName: weekday, corner: "Day", print: true }), "Darker cells mean more revenue.")
                + panel("Category figures", table(["Category", "#Revenue", "#Share", "#Units", "#Sales", "#Average sale", "#Smallest sale", "#Largest sale"],
                    view.categories.map(c => [esc(c.name), money(c.revenue), percent(c.share), whole(c.quantity), whole(c.transactions), money(c.average), money(c.smallest), money(c.largest)])));
        }
    },
    stores: {
        title: "Stores", filters: true,
        html() {
            const { stores } = view, names = stores.map(s => s.name).sort();
            compared = [0, 1].map(i => (names.includes(compared[i]) ? compared[i] : stores[i ? stores.length - 1 : 0].name));
            const choice = i => `<select data-compare="${i}" aria-label="Store ${i + 1}">${names.map(n => `<option${n === compared[i] ? " selected" : ""}>${esc(n)}</option>`).join("")}</select>`;
            const revenue = (store, category) => view.storeCategories.find(s => s.name === `${store}~${category}`)?.revenue || 0;
            const rows = view.categories.map(c => ({ name: c.name, a: revenue(compared[0], c.name), b: revenue(compared[1], c.name) }));
            const top = Math.max(...rows.flatMap(r => [r.a, r.b]), 1);
            return `<div class="two">${panel("Highest revenue", bars(stores.slice(0, 10), { dim: "store" }))}
                ${panel("Lowest revenue", bars(stores.slice(-10).reverse(), { dim: "store" }))}</div>`
                + panel("Compare two stores", `<div class="filter-row" style="margin-bottom:14px">${choice(0)} and ${choice(1)}</div>
                    <div class="legend"><span>${esc(compared[0])}</span><span>${esc(compared[1])}</span></div>
                    <div class="bars">${rows.map(r => `<div class="bar pair" data-tip="${esc(`${r.name}\n${compared[0]}: ${money(r.a)}\n${compared[1]}: ${money(r.b)}`)}"><span>${esc(r.name)}</span><span><i style="width:${r.a / top * 100}%"></i><i style="width:${r.b / top * 100}%"></i></span><span>${short(r.a)}<br>${short(r.b)}</span></div>`).join("")}</div>`)
                + panel("What the top stores sell", heatmap(stores.slice(0, 12).map(s => s.name), view.categories.map(c => c.name), view.storeCategories, { corner: "Store", print: true }), "The 12 stores with the most revenue.")
                + panel(`All ${whole(stores.length)} stores`, table(["#Rank", "Store", "#Revenue", "#Share", "#Against average", "#Units", "#Sales", "#Average sale"],
                    stores.map((s, i) => { const gap = (s.revenue / (view.total.revenue / stores.length) - 1) * 100;
                        return [i + 1, esc(s.name), money(s.revenue), percent(s.share, 2), `${gap > 0 ? "+" : ""}${percent(gap, 0)}`, whole(s.quantity), whole(s.transactions), money(s.average)]; })));
        }
    },
    cities: {
        title: "Cities and payments", filters: true,
        html() {
            const figuresFor = (title, list, head) => list.length ? panel(title, table([head, "#Revenue", "#Share", "#Sales", "#Units", "#Average sale"],
                list.map(r => [esc(r.name), money(r.revenue), percent(r.share), whole(r.transactions), whole(r.quantity), money(r.average)]))) : "";
            if (!view.cities.length && !view.payments.length) return `<div class="notice">This file has no city or payment columns. The Retail week and Festival week datasets have both.</div>`;
            return `<div class="two">${panel("Revenue by city", bars(view.cities, { dim: "city" }))}${panel("Sales by payment method", bars(view.payments, { value: "transactions", show: whole, dim: "payment" }))}</div>`
                + figuresFor("City figures", view.cities, "City") + figuresFor("Payment figures", view.payments, "Payment method");
        }
    },
    insights: {
        title: "Insights", filters: true,
        html() {
            const unusual = findUnusual(view, unusualLimit);
            return `<div class="panel"><div class="settings" style="margin:0">
                    <label class="setting"><span>Sales-drop alert</span><output>${alertLimit}%</output><input type="range" data-limit="alert" min="1" max="50" value="${alertLimit}"><small>Warn when a day falls this far below the day before.</small></label>
                    <label class="setting"><span>Unusual value limit</span><output>${unusualLimit} × IQR</output><input type="range" data-limit="unusual" min="0.5" max="3" step="0.25" value="${unusualLimit}"><small>Lower finds more. 1.5 is the usual choice.</small></label></div></div>`
                + dropNotice()
                + panel("What to do next", `<ul class="actions">${suggestions().map(([title, why]) => `<li><strong>${esc(title)}</strong>${esc(why)}</li>`).join("")}</ul>`, "Suggestions from simple rules applied to the results.")
                + panel("Unusual values", unusual.length ? table(["Name", "Measure", "#Value", "Why"], unusual.map(u => {
                    const show = u.field === "quantity" ? whole : money;
                    return [esc(u.metric === "Daily revenue" ? weekday(u.name) : u.name), u.metric, show(u.value), u.high ? `Above the usual limit of ${show(u.limit)}` : `Below the usual limit of ${show(u.low)}`]; }))
                    : `<p class="empty">Nothing is outside the limit.</p>`, "Stores, products and days far from the middle half of the data.");
        }
    },
    simulator: {
        title: "Price simulator", filters: true,
        note: "Estimate what a price change would do to revenue. This is a calculation on the results, not a forecast.",
        html() {
            const { category, price, demand } = simulation;
            const chosen = view.categories.find(c => c.name === category);
            const now = chosen ? chosen.revenue : view.total.revenue;
            const after = now * (1 + price / 100) * (1 + demand / 100), change = after - now;
            const signed = v => `${v > 0 ? "+" : ""}${v}%`;
            const even = (1 / (1 + price / 100) - 1) * 100;
            return `<div class="panel"><div class="settings" style="margin:0">
                    <label class="setting"><span>Category</span><select data-sim="category"><option value="">All categories</option>${view.categories.map(c => `<option${c.name === category ? " selected" : ""}>${esc(c.name)}</option>`).join("")}</select></label>
                    <label class="setting"><span>Price change</span><output>${signed(price)}</output><input type="range" data-sim="price" min="-50" max="50" value="${price}"></label>
                    <label class="setting"><span>Expected change in units sold</span><output>${signed(demand)}</output><input type="range" data-sim="demand" min="-50" max="50" value="${demand}"></label></div></div>`
                + figures([["Revenue after the change", short(after), money(after)], ["Revenue now", short(now), chosen ? esc(chosen.name) : "All categories"],
                    ["Difference", `${change < 0 ? "−" : "+"}${short(Math.abs(change))}`, `${signed(Number((change / now * 100).toFixed(1)))}`],
                    ["Total for the sales shown", short(view.total.revenue + change), money(view.total.revenue + change)],
                    ["Break-even", signed(Number(even.toFixed(1))), "change in units that would keep revenue the same"]]);
        }
    },
    mapreduce: { title: "How the job ran", filters: true, html: () => jobPage(view.job) },
    data: {
        title: "Data and downloads", filters: true,
        html: () => panel("Download the results", `<div class="downloads">${Object.entries(REPORTS).map(([key, [label]]) => `<button type="button" class="quiet" data-report="${key}">${label}</button>`).join("")}</div>`,
                "CSV files for the sales shown, using the current filters.")
            + panel("Download the source", `<div class="downloads"><button type="button" class="quiet" data-report="results">MapReduce output (results.txt)</button><button type="button" class="quiet" data-report="dataset">Dataset (${esc(shown.name)})</button></div>`,
                "The dataset download is the whole file, without filters.")
            + panel("Rejected rows", full.data.invalid.length ? table(["Reason", "#Rows"], full.data.invalid.map(r => [esc(r.name), whole(r.transactions)])) : `<p class="empty">No rows were rejected.</p>`,
                "The mapper checks every row and leaves out the ones it cannot use.")
            + panel("Columns in this file", `<div id="profile"><p class="empty">Reading the columns…</p></div>`),
        after: async () => {
            const facts = shown.profile || (shown.profile = await ask({ command: "profile" }));
            if ($("profile")) $("profile").innerHTML = table(["Column", "Type", "#Different values", "#Empty cells"],
                facts.columns.map(c => [esc(c.name), c.type, whole(c.different), whole(c.missing)]));
        }
    }
};

function dropNotice() {
    const list = drops();
    if (view.days.length < 2) return "";
    return list.length
        ? `<div class="notice bad"><strong>Sales-drop alert: ${list.map(d => `${weekday(d.name)}, down ${Math.abs(d.change)}%`).join("; ")}</strong>The alert is set to ${alertLimit}%. You can change it on the Insights page.</div>`
        : `<div class="notice good">No day fell ${alertLimit}% or more below the day before.</div>`;
}

const flow = job => `<ol class="flow">
    <li><strong>${whole(job.counters.mapInput)}</strong><span>lines read from ${count(job.tasks.length, "block")}</span></li>
    <li><strong>${whole(job.counters.mapOutput)}</strong><span>pairs from the mapper</span></li>
    <li><strong>${whole(job.counters.shuffled)}</strong><span>${job.combiner ? "pairs left after combining" : "pairs shuffled, no combiner"}</span></li>
    <li><strong>${job.reducers}</strong><span>${job.reducers === 1 ? "reducer" : "reducers"}</span></li>
    <li><strong>${whole(job.counters.reduceOutput)}</strong><span>results</span></li></ol>`;

function jobPage(job) {
    const { trace } = job, last = job.tasks[job.tasks.length - 1];
    const saved = shown.preset && !filtered() && PRESETS[shown.preset].hadoopRevenue === view.total.revenue && shown.original;
    const code = (name, ...functions) => `<details class="code"><summary>${name}</summary><pre>${esc(functions.map(String).join("\n\n"))}</pre></details>`;
    return flow(job)
        + (saved ? `<div class="notice good"><strong>Same total as Hadoop</strong>Hadoop 3.5.0 gave ${money(view.total.revenue)} for this dataset, and so did this page.</div>` : "")
        + (hasHadoop ? panel("Check it on real Hadoop", `<button type="button" class="quiet" id="hadoopButton"${hadoop?.running || !shown.standard ? " disabled" : ""}>Run this file on Hadoop</button>
            <p id="hadoopStatus" role="status" class="${hadoop?.error ? "error" : ""}" style="margin-top:10px">${esc(shown.standard ? hadoop?.text || "" : "Hadoop needs the standard column names, so this file can only run in the page.")}</p>`,
            "You are running RetailFlow on your computer, so you can send the same file to Hadoop and compare every result.") : "")
        + panel("Blocks and map tasks", `<div class="blocks">${job.tasks.length > 64 ? "" : job.tasks.map((t, i) => `<i class="done" data-tip="${`Block ${i + 1}\n${size(t.size)}\n${whole(t.lines)} lines`}">${i + 1}</i>`).join("")}</div>`
            + table(["#Task", "#Block size", "#Lines read", "#Pairs from mapper", "#Pairs sent on", "#Time"], job.tasks.map((t, i) => [i + 1, size(t.size), whole(t.lines), whole(t.pairs), whole(t.sent), `${t.ms.toFixed(1)} ms`])),
            `The file is ${size(job.bytes)}. With ${size(job.blockSize)} blocks it splits into ${count(job.tasks.length, "block")}${job.tasks.length > 1 ? `, and the last one holds ${size(last.size)}` : ""}.`)
        + panel("Reducers", table(["#Reducer", "#Pairs received", "#Results written"], job.parts.map((p, i) => [i + 1, whole(p.pairs), whole(p.lines.length)])))
        + (trace ? panel("Follow one sale through the job", `<h3>1. The mapper reads a line</h3><pre>${esc(trace.line)}</pre>
            <h3>2. It sends out ${trace.pairs.length} pairs</h3><pre>${trace.pairs.map(([key, value]) => `${esc(key)}    ${esc(value)}`).join("\n")}</pre>
            ${job.combiner ? `<h3>3. The combiner adds up ${esc(trace.key)} inside each block</h3><pre>${trace.parts.slice(0, 8).map(([task, value]) => `Block ${task}: ${esc(value)}`).join("\n")}${trace.parts.length > 8 ? `\nand ${trace.parts.length - 8} more` : ""}</pre>` : ""}
            <h3>${job.combiner ? 4 : 3}. Reducer ${trace.partition + 1} writes the final result</h3><pre>${esc(trace.result.replace("\t", "    "))}</pre>`,
            "Pairs hold revenue, units, sales, price, smallest sale and largest sale. The final result replaces price with the average price and adds the average sale.") : "")
        + panel("The code that ran", code("Mapper", window.RetailFlow.readRecord, window.RetailFlow.mapRecord) + code("Combiner and reducer", window.RetailFlow.addTo, window.RetailFlow.reduceLine),
            "The same steps as mapper.py, combiner.py and reducer.py, written in JavaScript. Blocks, map tasks and reducers run one after another here. On a Hadoop cluster they run on many machines at once.");
}

/* ---------- Downloads ---------- */

const REPORTS = {
    stores: ["Stores", ["store", "revenue", "units", "sales", "average_sale"], () => view.stores.map(r => [r.name, r.revenue, r.quantity, r.transactions, r.average])],
    products: ["Products", ["product", "abc_class", "revenue", "units", "sales", "average_price"], () => view.products.map(r => [r.name, r.abc, r.revenue, r.quantity, r.transactions, r.price])],
    categories: ["Categories", ["category", "revenue", "share_percent", "units", "sales"], () => view.categories.map(r => [r.name, r.revenue, r.share.toFixed(2), r.quantity, r.transactions])],
    cities: ["Cities", ["city", "revenue", "share_percent", "units", "sales"], () => view.cities.map(r => [r.name, r.revenue, r.share.toFixed(2), r.quantity, r.transactions])],
    payments: ["Payments", ["payment_method", "revenue", "share_percent", "units", "sales"], () => view.payments.map(r => [r.name, r.revenue, r.share.toFixed(2), r.quantity, r.transactions])],
    days: ["Days", ["date", "revenue", "change_percent", "units", "sales"], () => view.days.map(r => [r.name, r.revenue, r.change ?? "", r.quantity, r.transactions])],
    hours: ["Hours", ["hour", "revenue", "units", "sales"], () => view.hours.map(r => [r.name, r.revenue, r.quantity, r.transactions])],
    alerts: ["Sales-drop alerts", ["date", "revenue", "drop_percent"], () => drops().map(r => [r.name, r.revenue, Math.abs(r.change)])],
    suggestions: ["Suggestions", ["action", "reason"], () => suggestions()]
};

function save(name, content, type = "text/csv") {
    const link = document.createElement("a");
    link.href = URL.createObjectURL(new Blob([content], { type }));
    link.download = name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}
async function download(key) {
    if (key === "dataset") return save(shown.name, await ask({ command: "file" }));
    if (key === "results") return save("results.txt", view.job.parts.flatMap(p => p.lines).sort().join("\n") + "\n", "text/plain");
    // A leading = + - or @ would run as a formula in a spreadsheet, so text cells get an apostrophe.
    const cell = value => { const text = typeof value === "string" && /^[=+\-@]/.test(value) ? "'" + value : String(value); return /[",\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text; };
    const [, headings, rows] = REPORTS[key];
    return save(`${key}.csv`, [headings, ...rows()].map(row => row.map(cell).join(",")).join("\n") + "\n");
}

/* ---------- Showing pages ---------- */

const currentPage = () => (PAGES[location.hash.slice(1)] ? location.hash.slice(1) : "run");

function show(moved = false) {
    const name = currentPage(), page = PAGES[name];
    document.querySelectorAll("#nav a").forEach(link => {
        if (link.hash === "#" + name) link.setAttribute("aria-current", "page"); else link.removeAttribute("aria-current");
    });
    document.title = `${page.title} | RetailFlow`;
    $("pageTitle").textContent = page.title;
    $("pageNote").textContent = page.note || "";
    $("runPage").hidden = name !== "run";
    $("content").hidden = name === "run";
    $("filters").hidden = !page.filters || !full;
    if (moved) {
        document.querySelector(".sidebar").classList.remove("open");
        $("menuButton").setAttribute("aria-expanded", "false");
        window.scrollTo(0, 0);
        $("main").focus({ preventScroll: true });
    }
    if (name === "run") return;
    hideTip();
    if (!view) $("content").innerHTML = `<div class="notice">${busy || !shown ? "Loading the results…" : `<strong>${esc(shown.name)} has no usable sales</strong>Choose another dataset or file on the Run a job page.`}</div>`;
    else if (!view.total) $("content").innerHTML = `<div class="notice"><strong>No sales match these filters</strong>Clear a filter or widen the dates to see results.</div>`;
    else { $("content").innerHTML = page.html(); page.after?.(); }
}

/* Redraw without losing the slider or menu being used. */
function redrawKeeping(selector) {
    show();
    document.querySelector(selector)?.focus();
}

/* ---------- Filters ---------- */

function buildFilters() {
    const { data } = full, days = data.days.map(d => d.name), hours = data.hours.map(h => h.name);
    filter = {};
    for (const [id, value] of [["fromDate", days[0]], ["toDate", days[days.length - 1]]]) {
        $(id).min = days[0]; $(id).max = days[days.length - 1]; $(id).value = value;
    }
    for (const [id, value] of [["fromHour", hours[0]], ["toHour", hours[hours.length - 1]]]) {
        $(id).innerHTML = hours.map(h => `<option value="${h}">${h}:00</option>`).join("");
        $(id).value = value;
    }
    $("pickers").innerHTML = DIMENSIONS.filter(([, , list]) => data[list].length > 1).map(([dim, label, list]) => `<details class="pick" data-dim="${dim}" data-label="${label}">
        <summary>${label}</summary><div>${data[list].length > 12 ? `<input type="search" placeholder="Search" aria-label="Search ${label.toLowerCase()}">` : ""}
        <div class="options">${data[list].map(r => r.name).sort().map(n => `<label><input type="checkbox" value="${esc(n)}">${esc(n)}</label>`).join("")}</div></div></details>`).join("");
    showFilters();
}

function showFilters() {
    document.querySelectorAll(".pick").forEach(pick => {
        const chosen = filter[pick.dataset.dim] || [];
        pick.classList.toggle("on", chosen.length > 0);
        pick.querySelector("summary").textContent = chosen.length === 0 ? pick.dataset.label : chosen.length === 1 ? chosen[0] : `${pick.dataset.label}: ${chosen.length}`;
        pick.querySelectorAll("[type=checkbox]").forEach(box => { box.checked = chosen.includes(box.value); });
    });
    $("clearFilters").hidden = !filtered();
}

async function applyFilters() {
    showFilters();
    const mine = ++newest;
    try {
        if (!filtered()) view = { ...full.data, job: full.job };
        else {
            $("filterNote").textContent = "Running the job on the filtered sales…";
            const { job, data } = await ask({ command: "run", options: { ...shown.options, filter } });
            if (mine !== newest) return;
            view = { ...data, job };
        }
        const { counters, totalMs } = view.job;
        $("filterNote").textContent = filtered() ? `MapReduce ran again on ${whole(counters.valid - counters.filteredOut)} of ${whole(counters.valid)} sales in ${Math.round(totalMs)} ms.`
            : `Showing all ${count(counters.valid, "sale")} in ${shown.name}.`;
        show();
    } catch (error) {
        $("filterNote").textContent = error.message;
    }
}

function toggle(dim, name) {
    const chosen = filter[dim] || [];
    filter[dim] = chosen.includes(name) ? chosen.filter(n => n !== name) : [...chosen, name];
    return applyFilters();
}

/* ---------- Setting up and running a job ---------- */

function showSources() {
    const choices = [...Object.entries(PRESETS).map(([key, p]) => [key, p.title, p.note]), ["upload", "Your own CSV", "Open any sales file from your computer"]];
    $("sources").innerHTML = choices.map(([key, title, note]) => `<label class="source"><input type="radio" name="source" value="${key}"${key === source ? " checked" : ""}><strong>${title}</strong><span>${note}</span></label>`).join("");
}

function showSettings() {
    $("settingsBox").hidden = source === "upload";
    $("uploadBox").hidden = source !== "upload";
    if (source === "upload") return;
    const preset = PRESETS[source];
    $("settings").innerHTML = SETTINGS.filter(s => s.key in preset.settings).map(s => {
        const max = typeof s.max === "function" ? s.max(preset) : s.max;
        return `<label class="setting"><span>${s.label}</span><output>${s.show ? s.show(settings[s.key]) : whole(settings[s.key])}</output>
            <input type="range" data-setting="${s.key}" min="${s.min}" max="${max}" step="${s.step}" value="${settings[s.key]}"></label>`;
    }).join("") + `<label class="setting"><span>First day</span><input type="date" data-setting="start" value="${settings.start}" min="2000-01-01" max="2099-12-31"></label>
        <label class="setting"><span>Random seed</span><input type="number" data-setting="seed" min="1" max="99999" value="${settings.seed}"><small>The same seed always creates the same file.</small></label>`;
}

function showMapping() {
    $("mapping").hidden = !upload || upload.standard;
    if ($("mapping").hidden) return;
    const choices = chosen => `<option value="-1">${chosen < 0 ? "Choose a column" : "None"}</option>` + upload.header.map((h, i) => `<option value="${i}"${i === chosen ? " selected" : ""}>${esc(h || `Column ${i + 1}`)}</option>`).join("");
    $("mapping").innerHTML = `<h3>Match the columns in ${esc(upload.name)}</h3><div class="settings">
        ${Object.entries(FIELDS).map(([key, f]) => `<label class="setting"><span>${f.label}${f.required ? "" : " (optional)"}</span><select data-column="${key}">${choices(upload.columns[key])}</select></label>`).join("")}
        <label class="setting"><span>Date format</span><select id="dateOrder">${[["ymd", "Year, month, day"], ["dmy", "Day, month, year"], ["mdy", "Month, day, year"]].map(([v, t]) => `<option value="${v}"${v === upload.dateOrder ? " selected" : ""}>${t}</option>`).join("")}</select></label></div>
        <h3>First rows</h3>${table(upload.header.map(esc), upload.rows.map(row => row.map(esc)))}`;
}

function status(text, error = false) {
    $("runStatus").textContent = text;
    $("runStatus").classList.toggle("error", error);
}

async function openUpload(file) {
    if (!file) return;
    if (busy) return status("Wait for the current job to finish, then choose the file again.", true);
    if (file.size > 100 * 1048576) return status("That file is larger than 100 MB. Choose a smaller one.", true);
    try {
        const facts = await ask({ command: "open", buffer: await file.arrayBuffer() });
        upload = { name: file.name, ...facts };
        const dates = upload.rows.map(row => row[upload.columns.time] || "");
        if (!dates.some(d => /^\d{4}/.test(d.trim()))) upload.dateOrder = dates.some(d => Number(d.split(/[-/.]/)[1]) > 12) ? "mdy" : "dmy";
        showMapping();
        if (upload.standard) return run();
        return status("Check the column matches, then run the job.");
    } catch (error) {
        upload = null;
        showMapping();
        return status(error.message, true);
    }
}

async function run() {
    if (busy) return;
    // Keep copies, so changing a control during the job cannot mislabel its results.
    const chosen = source, chosenSettings = { ...settings }, file = upload && { ...upload, columns: { ...upload.columns } };
    const isUpload = chosen === "upload";
    if (isUpload && !upload) return status("Choose a CSV file first.", true);
    if (isUpload && !upload.standard) {
        const missing = Object.entries(FIELDS).filter(([key, f]) => f.required && upload.columns[key] < 0).map(([, f]) => f.label.toLowerCase());
        if (missing.length) return status(`Choose the column for ${missing.join(", ")}.`, true);
    }
    busy = true;
    $("runButton").disabled = true;
    const began = performance.now();
    try {
        if (!isUpload) {
            status("Creating the dataset…");
            await ask({ command: "generate", preset: chosen, settings: chosenSettings });
        }
        const options = { blockSize: Number($("blockSize").value) * 1048576, reducers: Number($("reducers").value), combiner: $("combiner").checked };
        const layout = isUpload && !file.standard ? { columns: file.columns, dateOrder: file.dateOrder } : {};
        const { job, data } = await ask({ command: "run", fresh: true, options, layout }, ({ stage, done, total }) =>
            status(stage === "map" ? `Map task ${done} of ${total}` : `Reducer ${done} of ${total}`));
        const preset = isUpload ? null : chosen;
        shown = { name: isUpload ? file.name : PRESETS[chosen].file, preset, options, standard: !isUpload || file.standard,
                  original: preset && Object.entries(PRESETS[chosen].settings).every(([key, value]) => chosenSettings[key] === value) };
        if (preset && !shown.original) shown.name = shown.name.replace(".csv", "_custom.csv");
        if (!data.total) {
            full = view = null;
            $("fileName").textContent = shown.name; $("fileFacts").textContent = "No usable sales";
            $("runResult").innerHTML = `<div class="notice bad"><strong>None of the rows could be used</strong>${data.invalid.map(r => `${esc(r.name)}: ${count(r.transactions, "row")}`).join("<br>") || "The file has a header but no sales."}</div>`;
            throw new Error(file?.standard ? "No sales could be used. The reasons are below." : "Check the column matches and the date format, then run the job again.");
        }
        full = { data, job };
        hadoop = null;
        buildFilters();
        await applyFilters();
        $("fileName").textContent = shown.name;
        $("fileFacts").textContent = `${count(data.total.transactions, "sale")}, ${count(data.stores.length, "store")}`;
        status(`Done in ${((performance.now() - began) / 1000).toFixed(1)} seconds.`);
        $("runResult").innerHTML = flow(job) + `<div class="panel"><h2>${money(data.total.revenue)} from ${count(data.total.transactions, "sale")}</h2>
            <p>${count(data.stores.length, "store")} and ${count(data.products.length, "product")} from ${day(data.days[0].name)} to ${weekday(data.days[data.days.length - 1].name)}. ${count(job.counters.rejected, "row was", "rows were")} rejected.</p>
            <a class="quiet" style="text-decoration:none;display:inline-block" href="#overview">See the overview</a> <a class="quiet" style="text-decoration:none;display:inline-block" href="#mapreduce">See how the job ran</a></div>`;
    } catch (error) {
        status(error.message, true);
    } finally {
        busy = false;
        $("runButton").disabled = false;
    }
}

/* ---------- Real Hadoop, only when server.py is running ---------- */

async function runHadoop() {
    const report = (text, more = {}) => { hadoop = { text, ...more }; if (currentPage() === "mapreduce") show(); };
    const mine = full;
    try {
        report("Sending the file to Hadoop…", { running: true });
        const response = await fetch("api/upload", { method: "POST", headers: { "X-Filename": encodeURIComponent(shown.name) }, body: await ask({ command: "file" }) });
        if (!response.ok) throw new Error((await response.json()).error);
        let job;
        do {
            await new Promise(resolve => setTimeout(resolve, 1000));
            job = await (await fetch("api/job")).json();
            if (mine !== full) return;
            if (job.state === "running") report(`${job.step} (${job.seconds} s)`, { running: true });
        } while (job.state === "running");
        if (job.state !== "done") throw new Error(job.error || "The Hadoop job failed.");
        const theirs = (await (await fetch("results.txt")).text()).trim().split("\n").sort();
        const ours = full.job.parts.flatMap(p => p.lines).sort();
        const different = ours.filter((line, i) => line !== theirs[i]).length + Math.max(0, theirs.length - ours.length);
        report(different ? `Hadoop finished in ${job.seconds} seconds, but ${count(different, "result")} differ.` : `Hadoop finished in ${job.seconds} seconds. All ${whole(ours.length)} results match this page exactly.`, { error: different > 0 });
    } catch (error) {
        report(error.message, { error: true });
    }
}

/* ---------- Events ---------- */

const hideTip = () => { $("tip").hidden = true; };
document.addEventListener("pointermove", event => {
    const target = event.target.closest?.("[data-tip]");
    if (!target) return hideTip();
    const tip = $("tip");
    tip.textContent = target.dataset.tip;
    tip.hidden = false;
    tip.style.left = Math.min(event.clientX + 14, innerWidth - tip.offsetWidth - 8) + "px";
    tip.style.top = (event.clientY + tip.offsetHeight + 24 > innerHeight ? event.clientY - tip.offsetHeight - 12 : event.clientY + 16) + "px";
});
document.addEventListener("click", event => {
    document.querySelectorAll(".pick[open]").forEach(pick => { if (!pick.contains(event.target)) pick.open = false; });
    const bar = event.target.closest("button.bar"), report = event.target.closest("[data-report]");
    if (bar) toggle(bar.dataset.dim, bar.dataset.name);
    if (report) download(report.dataset.report);
    if (event.target.id === "hadoopButton") runHadoop();
});
document.addEventListener("keydown", event => {
    const open = event.key === "Escape" && document.querySelector(".pick[open]");
    if (open) { open.open = false; open.querySelector("summary").focus(); }
});
$("content").addEventListener("input", event => {
    const { limit, sim, compare } = event.target.dataset;
    if (limit === "alert") alertLimit = Number(event.target.value);
    else if (limit === "unusual") unusualLimit = Number(event.target.value);
    else if (sim) simulation[sim] = sim === "category" ? event.target.value : Number(event.target.value);
    else if (compare) compared[compare] = event.target.value;
    else return;
    // Update the figures in place, so the slider being dragged is not replaced.
    const fresh = document.createElement("div");
    fresh.innerHTML = PAGES[currentPage()].html();
    const output = event.target.parentElement.querySelector("output");
    const selector = limit ? `[data-limit=${limit}]` : sim ? `[data-sim=${sim}]` : null;
    if (output && selector) {
        output.textContent = fresh.querySelector(selector).parentElement.querySelector("output").textContent;
        const controls = event.target.closest(".panel");
        while (controls.nextSibling) controls.nextSibling.remove();
        const freshControls = fresh.firstElementChild;
        while (freshControls.nextSibling) controls.parentElement.append(freshControls.nextSibling);
    } else redrawKeeping(compare ? `[data-compare="${compare}"]` : selector);
});
$("pickers").addEventListener("input", event => {
    const pick = event.target.closest(".pick");
    if (event.target.type === "search") {
        const wanted = event.target.value.trim().toLowerCase();
        pick.querySelectorAll(".options label").forEach(label => { label.hidden = !label.textContent.toLowerCase().includes(wanted); });
    } else toggle(pick.dataset.dim, event.target.value);
});
$("filters").addEventListener("change", event => {
    const key = { fromDate: "from", toDate: "to", fromHour: "fromHour", toHour: "toHour" }[event.target.id];
    if (!key) return;
    const edge = event.target.id.startsWith("from") ? 0 : -1;
    const all = key.endsWith("Hour") ? full.data.hours : full.data.days;
    // The first or last value means no limit.
    filter[key] = event.target.value === all.at(edge).name ? "" : event.target.value;
    applyFilters();
});
$("clearFilters").addEventListener("click", () => { buildFilters(); applyFilters(); });
$("sources").addEventListener("change", event => {
    source = event.target.value;
    if (PRESETS[source]) settings = { ...PRESETS[source].settings };
    showSettings();
    showMapping();
    status(source === "upload" ? "" : "Run the job to see this dataset.");
});
$("settings").addEventListener("input", event => {
    const key = event.target.dataset.setting, { value, min, max } = event.target;
    if (key === "start") { if (/^20\d\d-\d\d-\d\d$/.test(value)) settings.start = value; }
    else if (value !== "") settings[key] = Math.round(Math.min(Number(max), Math.max(Number(min), Number(value))));
    const output = event.target.parentElement.querySelector("output"), rule = SETTINGS.find(s => s.key === key);
    if (output) output.textContent = rule.show ? rule.show(settings[key]) : whole(settings[key]);
    status("Settings changed. Run the job to update the results.");
});
$("settings").addEventListener("change", event => { if (event.target.dataset.setting) event.target.value = settings[event.target.dataset.setting]; });
$("jobSettings").addEventListener("change", () => status("Settings changed. Run the job to update the results."));
$("resetSettings").addEventListener("click", () => { settings = { ...PRESETS[source].settings }; showSettings(); status("Run the job to see this dataset."); });
$("mapping").addEventListener("change", event => {
    if (event.target.dataset.column) upload.columns[event.target.dataset.column] = Number(event.target.value);
    else if (event.target.id === "dateOrder") upload.dateOrder = event.target.value;
});
$("fileInput").addEventListener("change", event => { openUpload(event.target.files[0]); event.target.value = ""; });
for (const type of ["dragover", "dragleave", "drop"]) $("drop").addEventListener(type, event => {
    event.preventDefault();
    $("drop").classList.toggle("over", type === "dragover");
    if (type === "drop") openUpload(event.dataTransfer.files[0]);
});
$("runButton").addEventListener("click", run);
$("menuButton").addEventListener("click", () => {
    const open = document.querySelector(".sidebar").classList.toggle("open");
    $("menuButton").setAttribute("aria-expanded", String(open));
});
window.addEventListener("hashchange", () => { if (location.hash !== "#main") show(true); });
let resizing;
window.addEventListener("resize", () => { clearTimeout(resizing); resizing = setTimeout(() => show(), 150); });

showSources();
showSettings();
show();
run();
if (location.protocol !== "file:") {
    fetch("api/job").then(r => (r.ok ? r.json() : null)).then(job => { hasHadoop = !!job && "state" in job; if (hasHadoop) show(); }).catch(() => {});
}
