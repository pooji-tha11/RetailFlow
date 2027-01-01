/* =====================================================================
   RETAILFLOW ENGINE
   Generates datasets and runs MapReduce in the browser. This is the same
   job as mapper.py, combiner.py and reducer.py, rewritten in JavaScript.
   It runs in a Web Worker so the page stays responsive.
===================================================================== */
(function (root) {
"use strict";

/* ---------- Python's random module (Mersenne Twister) ----------
   Matching it means the page creates exactly the same CSV files as
   generate_dataset.py when the same settings and seed are used. */
class PyRandom {
    constructor(seed) {
        const mt = this.mt = new Uint32Array(624);
        mt[0] = 19650218;
        for (let i = 1; i < 624; i++) mt[i] = Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1812433253) + i;
        let i = 1;
        for (let k = 0; k < 624; k++) {
            mt[i] = (mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1664525)) + seed;
            if (++i >= 624) { mt[0] = mt[623]; i = 1; }
        }
        for (let k = 0; k < 623; k++) {
            mt[i] = (mt[i] ^ Math.imul(mt[i - 1] ^ (mt[i - 1] >>> 30), 1566083941)) - i;
            if (++i >= 624) { mt[0] = mt[623]; i = 1; }
        }
        mt[0] = 0x80000000;
        this.at = 624;
    }
    next() {
        const mt = this.mt;
        if (this.at >= 624) {
            for (let k = 0; k < 624; k++) {
                const y = (mt[k] & 0x80000000) | (mt[(k + 1) % 624] & 0x7fffffff);
                mt[k] = mt[(k + 397) % 624] ^ (y >>> 1) ^ (y & 1 ? 0x9908b0df : 0);
            }
            this.at = 0;
        }
        let y = mt[this.at++];
        y ^= y >>> 11;
        y ^= (y << 7) & 0x9d2c5680;
        y ^= (y << 15) & 0xefc60000;
        return (y ^ (y >>> 18)) >>> 0;
    }
    random() {
        const a = this.next() >>> 5, b = this.next() >>> 6;
        return (a * 67108864 + b) / 9007199254740992;
    }
    below(n) {
        const bits = 32 - Math.clz32(n);
        let r = this.next() >>> (32 - bits);
        while (r >= n) r = this.next() >>> (32 - bits);
        return r;
    }
    randint(low, high) { return low + this.below(high - low + 1); }
    uniform(low, high) { return low + (high - low) * this.random(); }
    /* Returns a function that picks an index by weight, like random.choices. */
    picker(weights) {
        const sums = [];
        weights.reduce((sum, weight) => (sums.push(sum + weight), sum + weight), 0);
        const total = sums[sums.length - 1];
        return () => {
            const x = this.random() * total;
            let low = 0, high = sums.length - 1;
            while (low < high) {
                const middle = (low + high) >> 1;
                if (x < sums[middle]) high = middle; else low = middle + 1;
            }
            return low;
        };
    }
    sample(n, k) {
        const chosen = new Set();
        const limit = 21 + (k > 5 ? 4 ** Math.ceil(Math.log(k * 3) / Math.log(4)) : 0);
        if (n <= limit) {
            const pool = Array.from({ length: n }, (_, i) => i);
            for (let i = 0; i < k; i++) {
                const j = this.below(n - i);
                chosen.add(pool[j]);
                pool[j] = pool[n - i - 1];
            }
        } else {
            while (chosen.size < k) {
                let j = this.below(n);
                while (chosen.has(j)) j = this.below(n);
                chosen.add(j);
            }
        }
        return chosen;
    }
}

/* ---------- Dataset recipes (same as generate_dataset.py) ---------- */

const PAYMENTS = ["UPI", "Card", "Cash", "Wallet"];

// Products: id, name, category, price, relative demand, largest quantity per sale
const PRESETS = {
    retail: {
        title: "Retail week", file: "retail_sales.csv", prefix: "S",
        note: "An ordinary week in December with a simulated dip on Wednesday",
        hadoopRevenue: 209953167,
        settings: { transactions: 100000, stores: 200, products: 24, cities: 10, days: 7,
                    start: "2026-12-14", broken: 500, price: 100, quantity: 1, seed: 2026 },
        products: [
            ["P101", "Smartphone", "Electronics", 16999, 3, 2], ["P102", "Laptop", "Electronics", 48999, 1, 1],
            ["P103", "Smart Watch", "Electronics", 3499, 3, 2], ["P104", "Bluetooth Speaker", "Electronics", 1899, 4, 2],
            ["P105", "Basmati Rice 5kg", "Grocery", 599, 12, 3], ["P106", "Toor Dal 1kg", "Grocery", 165, 12, 4],
            ["P107", "Sunflower Oil 1L", "Grocery", 145, 13, 4], ["P108", "Filter Coffee 500g", "Grocery", 320, 9, 3],
            ["P109", "Milk 1L", "Grocery", 62, 16, 6], ["P110", "Cotton Kurta", "Fashion", 899, 6, 3],
            ["P111", "Silk Saree", "Fashion", 4599, 2, 2], ["P112", "Denim Jeans", "Fashion", 1499, 5, 2],
            ["P113", "Running Shoes", "Fashion", 2799, 4, 2], ["P114", "Pressure Cooker", "Home & Kitchen", 1999, 4, 1],
            ["P115", "Mixer Grinder", "Home & Kitchen", 3299, 3, 1], ["P116", "Bedsheet Set", "Home & Kitchen", 1199, 5, 3],
            ["P117", "Water Bottle", "Home & Kitchen", 399, 8, 4], ["P118", "Shampoo 340ml", "Personal Care", 285, 10, 3],
            ["P119", "Face Wash", "Personal Care", 199, 10, 3], ["P120", "Sunscreen SPF50", "Personal Care", 449, 6, 2],
            ["P121", "Cricket Bat", "Sports", 2499, 2, 2], ["P122", "Yoga Mat", "Sports", 799, 4, 2],
            ["P123", "Badminton Racket", "Sports", 1299, 3, 2], ["P124", "Football", "Sports", 699, 3, 2]],
        cities: [["Chennai", 1.30], ["Bengaluru", 1.25], ["Mumbai", 1.35], ["Delhi", 1.20], ["Hyderabad", 1.10],
                 ["Kolkata", 0.95], ["Pune", 0.95], ["Kochi", 0.80], ["Coimbatore", 0.75], ["Jaipur", 0.70]],
        weekdays: [1.00, 0.98, 0.70, 0.96, 1.12, 1.48, 1.55],
        hours: { 9: 2, 10: 4, 11: 6, 12: 8, 13: 8, 14: 5, 15: 5, 16: 6, 17: 9, 18: 13, 19: 15, 20: 12, 21: 7 }
    },
    festival: {
        title: "Festival week", file: "festival_sales.csv", prefix: "F",
        note: "The week before Diwali, with sales climbing until Saturday",
        hadoopRevenue: 65667529,
        settings: { transactions: 40000, stores: 80, products: 18, cities: 8, days: 7,
                    start: "2026-11-02", broken: 200, price: 100, quantity: 1, seed: 1108 },
        products: [
            ["P201", "Kaju Katli 500g", "Sweets & Snacks", 620, 14, 4], ["P202", "Gulab Jamun Tin 1kg", "Sweets & Snacks", 260, 12, 4],
            ["P203", "Mixture 400g", "Sweets & Snacks", 140, 11, 5], ["P204", "Dry Fruit Box", "Sweets & Snacks", 899, 9, 3],
            ["P205", "Clay Diya Pack", "Lights & Decor", 120, 18, 6], ["P206", "LED String Lights", "Lights & Decor", 349, 13, 5],
            ["P207", "Paper Lantern", "Lights & Decor", 199, 9, 4], ["P208", "Rangoli Colour Kit", "Lights & Decor", 150, 10, 3],
            ["P209", "Kanjivaram Saree", "Festive Wear", 7499, 2, 2], ["P210", "Sherwani Set", "Festive Wear", 5299, 2, 1],
            ["P211", "Kids Ethnic Set", "Festive Wear", 1299, 6, 3], ["P212", "Embroidered Kurti", "Festive Wear", 1099, 7, 3],
            ["P213", "Silver Coin 10g", "Jewellery", 1450, 5, 4], ["P214", "Gold-Plated Necklace", "Jewellery", 2499, 3, 2],
            ["P215", "Bangle Set", "Jewellery", 449, 7, 3], ["P216", "Gift Hamper", "Gifts", 1499, 8, 5],
            ["P217", "Air Fryer", "Gifts", 4999, 1, 1], ["P218", "Soundbar", "Gifts", 6999, 1, 1]],
        cities: [["Ahmedabad", 1.40], ["Lucknow", 1.20], ["Surat", 1.15], ["Madurai", 1.05],
                 ["Nagpur", 0.95], ["Indore", 0.90], ["Visakhapatnam", 0.80], ["Chandigarh", 0.70]],
        weekdays: [0.70, 0.85, 1.00, 1.20, 1.60, 1.95, 0.80],
        hours: { 10: 5, 11: 8, 12: 10, 13: 8, 14: 6, 15: 7, 16: 9, 17: 11, 18: 12, 19: 10, 20: 8, 21: 5, 22: 2 }
    },
    lab: {
        title: "Lab manual", file: "lab_sales.csv", prefix: "S", plain: true,
        note: "The exact dataset from the laboratory manual, for checking its reference results",
        hadoopRevenue: 2497708920,
        settings: { transactions: 100000, stores: 200, products: 20, days: 7,
                    start: "2026-12-01", broken: 0, price: 100, quantity: 1, seed: 42 },
        products: [
            ["P001", "Laptop", "Electronics", 45000], ["P002", "Mobile", "Electronics", 18000],
            ["P003", "Headphones", "Electronics", 1500], ["P004", "Television", "Electronics", 32000],
            ["P005", "Keyboard", "Electronics", 1200], ["P006", "Rice", "Grocery", 650],
            ["P007", "Milk", "Grocery", 60], ["P008", "Bread", "Grocery", 45], ["P009", "Sugar", "Grocery", 55],
            ["P010", "Cooking Oil", "Grocery", 150], ["P011", "Shirt", "Clothing", 900], ["P012", "Jeans", "Clothing", 1500],
            ["P013", "Shoes", "Clothing", 2200], ["P014", "T-Shirt", "Clothing", 600], ["P015", "Chair", "Furniture", 2500],
            ["P016", "Table", "Furniture", 5000], ["P017", "Sofa", "Furniture", 22000], ["P018", "Mixer", "Appliances", 3500],
            ["P019", "Fan", "Appliances", 2000], ["P020", "Refrigerator", "Appliances", 28000]]
    }
};

const HEADER = ["transaction_id", "store_id", "product_id", "product_name", "category",
                "quantity", "unit_price", "timestamp", "city", "payment_method"];

/* Keep a spread of categories when fewer products are asked for. */
function chooseProducts(products, count) {
    if (count >= products.length) return products;
    const groups = new Map();
    for (const product of products) groups.set(product[2], [...(groups.get(product[2]) || []), product]);
    const keep = new Set();
    for (let round = 0; keep.size < count; round++) {
        for (const group of groups.values()) {
            if (group[round] && keep.size < count) keep.add(group[round]);
        }
    }
    return products.filter(product => keep.has(product));
}

function generate(presetName, settings) {
    const preset = PRESETS[presetName];
    const rng = new PyRandom(settings.seed);
    const products = chooseProducts(preset.products, settings.products);
    const price = product => Math.max(1, Math.round(product[3] * settings.price / 100));
    const startTime = Date.parse(settings.start + "T00:00:00Z");
    const stamp = seconds => new Date(startTime + seconds * 1000).toISOString().slice(0, 19).replace("T", " ");
    const pad = (value, width) => String(value).padStart(width, "0");
    const total = settings.transactions + settings.broken;
    const lines = [(preset.plain ? HEADER.slice(0, 8) : HEADER).join(",")];

    const breakRow = (row, kind) => {
        if (kind === 0) row[1] = "";
        else if (kind === 1) row[5] = -row[5];
        else if (kind === 2) row[6] = "N/A";
        else if (kind === 3) row[7] = "2026-13-45 99:00:00";
        else row.length = 6;
        return row;
    };

    if (preset.plain) {
        // Same order of random calls as Program 1 in the lab manual.
        const rows = [];
        for (let i = 0; i < total; i++) {
            const store = preset.prefix + pad(rng.randint(1, settings.stores), 3);
            const product = products[rng.below(products.length)];
            const quantity = rng.randint(1, 5 * settings.quantity);
            const when = stamp(rng.randint(0, settings.days * 86400 - 1));
            rows.push([`TXN${pad(i + 1, 6)}`, store, ...product.slice(0, 3), quantity, price(product), when]);
        }
        const broken = rng.sample(total, settings.broken);
        rows.forEach((row, i) => lines.push((broken.has(i) ? breakRow(row, i % 5) : row).join(",")));
        return lines.join("\r\n") + "\r\n";
    }

    const stores = [];
    for (let i = 0; i < settings.stores; i++) {
        const [city, factor] = preset.cities[Math.floor(i * settings.cities / settings.stores)];
        stores.push([preset.prefix + pad(i + 1, 3), city, factor * rng.uniform(0.75, 1.25)]);
    }
    const draw = (pick, count) => Uint16Array.from({ length: count }, pick);
    const firstWeekday = (new Date(startTime).getUTCDay() + 6) % 7;
    const dayWeights = Array.from({ length: settings.days }, (_, d) => preset.weekdays[(firstWeekday + d) % 7]);
    const hourNames = Object.keys(preset.hours).map(Number);

    const storePicks = draw(rng.picker(stores.map(store => store[2])), total);
    const productPicks = draw(rng.picker(products.map(product => product[4])), total);
    const dayPicks = draw(rng.picker(dayWeights), total);
    const hourPicks = draw(rng.picker(hourNames.map(hour => preset.hours[hour])), total);
    const broken = rng.sample(total, settings.broken);
    const smallSale = rng.picker([52, 14, 26, 8]), largeSale = rng.picker([38, 48, 5, 9]);

    for (let i = 0; i < total; i++) {
        const [store, city] = stores[storePicks[i]];
        const product = products[productPicks[i]];
        const quantity = rng.randint(1, product[5] * settings.quantity);
        const when = stamp(dayPicks[i] * 86400 + hourNames[hourPicks[i]] * 3600 + rng.below(3600));
        const payment = PAYMENTS[quantity * price(product) >= 2000 ? largeSale() : smallSale()];
        const row = [`TXN${pad(i + 1, 6)}`, store, ...product.slice(0, 3), quantity, price(product), when, city, payment];
        lines.push((broken.has(i) ? breakRow(row, i % 5) : row).join(","));
    }
    return lines.join("\n") + "\n";
}

/* ---------- Reading CSV ---------- */

function parseLine(line) {
    if (!line.includes('"')) return line.split(",");
    const row = [];
    let field = "", quoted = false;
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quoted) {
            if (c !== '"') field += c;
            else if (line[i + 1] === '"') { field += '"'; i++; }
            else quoted = false;
        } else if (c === '"' && field === "") quoted = true;
        else if (c === ",") { row.push(field); field = ""; }
        else field += c;
    }
    row.push(field);
    return row;
}

const FIELDS = {
    store: { label: "Store", required: true, names: ["storeid", "store", "storename", "shopid", "shop", "branch", "outlet"] },
    product: { label: "Product", required: true, names: ["productname", "product", "itemname", "item", "description", "productid"] },
    quantity: { label: "Quantity", required: true, names: ["quantity", "qty", "units", "unitssold"] },
    price: { label: "Price per unit", required: true, names: ["unitprice", "price", "rate", "priceperunit"] },
    time: { label: "Date and time", required: true, names: ["timestamp", "datetime", "date", "invoicedate", "orderdate", "saledate", "time"] },
    category: { label: "Category", names: ["category", "productcategory", "department", "producttype"] },
    city: { label: "City", names: ["city", "location", "region", "state", "country"] },
    payment: { label: "Payment method", names: ["paymentmethod", "payment", "paymenttype", "paymentmode"] }
};

function readHeader(bytes) {
    let end = bytes.indexOf(10);
    if (end < 0) end = bytes.length;
    const header = parseLine(new TextDecoder().decode(bytes.subarray(0, end)).replace(/\r$/, "")).map(h => h.trim());
    const lower = header.map(h => h.toLowerCase());
    const standard = lower.join() === HEADER.join() || lower.join() === HEADER.slice(0, 8).join();
    const columns = {};
    const plain = lower.map(h => h.replace(/[^a-z0-9]/g, ""));
    for (const [field, { names }] of Object.entries(FIELDS)) {
        columns[field] = -1;
        for (const name of names) {
            const at = plain.indexOf(name);
            if (at >= 0) { columns[field] = at; break; }
        }
    }
    return { header, standard, columns };
}

/* ---------- Mapper ---------- */

function clean(text) {
    return /[|\t~]|^\s|\s$|\s\s/.test(text) ? text.replace(/[|~]/g, " ").trim().split(/\s+/).join(" ") : text;
}

const WHOLE = /^[+-]?\d+(_\d+)*$/, DECIMAL = /^[+-]?(\d+(_\d+)*\.?\d*|\.\d+)(e[+-]?\d+)?$/i;
const NOT_FINITE = /^[+-]?(nan|inf|infinity)$/i;
const two = n => (n < 10 ? "0" : "") + n;

/* Returns [date, hour], or null when the date does not exist. */
function readTime(text, order) {
    const match = order === "standard"
        ? /^(\d{4})-(\d{1,2})-(\d{1,2})\s+(\d{1,2}):(\d{1,2}):(\d{1,2})$/.exec(text)
        : order === "ymd"
            ? /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2})(?:\.\d+)?)?)?Z?$/.exec(text)
            : /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})(?:[T\s]+(\d{1,2}):(\d{1,2})(?::(\d{1,2}))?)?$/.exec(text);
    if (!match) return null;
    let [, a, b, c, hour = 0, minute = 0, second = 0] = match.map(Number).map(n => n || 0);
    const [year, month, day] = order === "dmy" ? [c, b, a] : order === "mdy" ? [c, a, b] : [a, b, c];
    if (year < 1 || month < 1 || month > 12 || day < 1 || hour > 23 || minute > 59 || second > 61) return null;
    if (day > new Date(Date.UTC(2000, month, 0)).getUTCDate()) return null;
    if (month === 2 && day === 29 && !(year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0))) return null;
    return [`${String(year).padStart(4, "0")}-${two(month)}-${two(day)}`, two(hour)];
}

/* Checks one row. Returns a record, or the reason it was rejected. */
function readRecord(row, layout) {
    if (layout.standard ? row.length !== 8 && row.length !== 10 : row.length !== layout.header.length) return "Wrong number of columns";
    row = row.map(clean);
    const at = field => (layout.columns[field] >= 0 ? row[layout.columns[field]] : "");
    const store = at("store"), product = at("product");
    const category = layout.columns.category >= 0 ? at("category") : "All products";
    if (!store || !product || !category || (layout.standard && (!row[0] || !row[2]))) return "Missing value";
    const quantityText = at("quantity"), priceText = at("price");
    if (!WHOLE.test(quantityText) || !(DECIMAL.test(priceText) || NOT_FINITE.test(priceText))) return "Quantity or price is not a number";
    const quantity = Number(quantityText.replace(/_/g, "")), price = Number(priceText.replace(/_/g, ""));
    if (!(quantity > 0) || !(price > 0) || !Number.isFinite(price)) return "Quantity or price is not positive";
    const when = readTime(at("time"), layout.standard ? "standard" : layout.dateOrder);
    if (!when) return "Invalid timestamp";
    return { store, product, category, quantity, price, date: when[0], hour: when[1],
             city: row[layout.columns.city] || "", payment: row[layout.columns.payment] || "" };
}

/* The keys one sale is counted under. */
function mapRecord(r) {
    const keys = [
        "TOTAL|Overall", `STORE|${r.store}`, `PRODUCT|${r.product}`, `CATEGORY|${r.category}`,
        `DAY|${r.date}`, `HOUR|${r.hour}`, `DAYHOUR|${r.date}~${r.hour}`,
        `DAYCATEGORY|${r.date}~${r.category}`, `STORECATEGORY|${r.store}~${r.category}`
    ];
    if (r.city) keys.push(`CITY|${r.city}`);
    if (r.payment) keys.push(`PAYMENT|${r.payment}`);
    return keys;
}

/* ---------- Combiner and reducer ----------
   Totals are [revenue, quantity, transactions, price sum, smallest, largest]. */

function addTo(totals, key, v) {
    const t = totals.get(key);
    if (!t) { totals.set(key, v.slice()); return; }
    t[0] += v[0]; t[1] += v[1]; t[2] += v[2]; t[3] += v[3];
    if (v[4] < t[4]) t[4] = v[4];
    if (v[5] > t[5]) t[5] = v[5];
}

/* Two decimals, with exact halves rounded to even as Python does. */
function fixed(x) {
    const eighths = x * 8;
    if (Number.isInteger(eighths) && eighths % 2 !== 0) {
        const low = Math.floor(x * 100);
        return ((low % 2 === 0 ? low : low + 1) / 100).toFixed(2);
    }
    return x.toFixed(2);
}

function reduceLine(key, t) {
    return `${key}\t${fixed(t[0])},${t[1]},${t[2]},${fixed(t[3] / t[2])},${fixed(t[0] / t[2])},${fixed(t[4])},${fixed(t[5])}`;
}

/* Hadoop's default partitioner: hash of the key, modulo the reducer count. */
function partitionOf(key, reducers) {
    if (reducers === 1) return 0;
    let hash = 1;
    for (const byte of new TextEncoder().encode(key)) hash = (Math.imul(31, hash) + ((byte << 24) >> 24)) | 0;
    return (hash & 0x7fffffff) % reducers;
}

/* ---------- The job ---------- */

function runJob(bytes, layout, options, progress = () => {}) {
    const { blockSize, reducers, combiner, filter } = options;
    const clock = () => root.performance.now();
    const began = clock();
    const sets = {};
    for (const dim of ["store", "product", "category", "city", "payment"]) {
        sets[dim] = filter && filter[dim] && filter[dim].length ? new Set(filter[dim]) : null;
    }
    const passes = r => !filter || (
        (!filter.from || r.date >= filter.from) && (!filter.to || r.date <= filter.to) &&
        (!filter.fromHour || r.hour >= filter.fromHour) && (!filter.toHour || r.hour <= filter.toHour) &&
        Object.entries(sets).every(([dim, set]) => !set || set.has(r[dim])));

    const counters = { mapInput: 0, mapOutput: 0, valid: 0, rejected: 0, filteredOut: 0, shuffled: 0, reduceOutput: 0 };
    const splits = Math.max(1, Math.ceil(bytes.length / blockSize));
    const tasks = [];
    const partitions = new Map();
    const partition = key => {
        let p = partitions.get(key);
        if (p === undefined) partitions.set(key, p = partitionOf(key, reducers));
        return p;
    };
    // One list of [key, value] pairs per reducer: this is what gets shuffled.
    const shuffle = Array.from({ length: reducers }, () => ({ keys: [], values: [] }));
    const send = (key, value) => {
        const box = shuffle[partition(key)];
        box.keys.push(key);
        box.values.push(value);
        counters.shuffled++;
    };
    const decoder = new TextDecoder();
    let trace = null;

    // MAP: one task per block
    for (let s = 0; s < splits; s++) {
        const start = s * blockSize, end = Math.min(bytes.length, start + blockSize);
        const task = { start, size: end - start, lines: 0, pairs: 0, sent: 0, ms: clock() };
        // A block can cut a line in half. As in Hadoop, a task skips the part line
        // at its start and reads past its end to finish its last line.
        let from = 0;
        if (s > 0) {
            const newline = bytes.indexOf(10, start);
            from = newline < 0 ? bytes.length : newline + 1;
        }
        let to = bytes.length;
        if (s < splits - 1) {
            const newline = bytes.indexOf(10, end);
            to = newline < 0 ? bytes.length : newline + 1;
        }
        const totals = new Map();
        const emit = (key, value) => {
            task.pairs++;
            if (combiner) addTo(totals, key, value); else send(key, value);
        };
        if (from < to) {
            const lines = decoder.decode(bytes.subarray(from, to)).split("\n");
            if (lines[lines.length - 1] === "") lines.pop();
            for (let n = 0; n < lines.length; n++) {
                const line = lines[n].endsWith("\r") ? lines[n].slice(0, -1) : lines[n];
                task.lines++;
                if (line === "" || (s === 0 && n === 0)) continue;
                const record = readRecord(parseLine(line), layout);
                if (typeof record === "string") {
                    counters.rejected++;
                    emit(`INVALID|${record}`, [0, 0, 1, 0, 0, 0]);
                    continue;
                }
                counters.valid++;
                if (!passes(record)) { counters.filteredOut++; continue; }
                const revenue = record.quantity * record.price;
                const value = [revenue, record.quantity, 1, record.price, revenue, revenue];
                const keys = mapRecord(record);
                for (const key of keys) emit(key, value);
                if (!trace) trace = { line, pairs: keys.map(key => [key, value.join()]), key: keys[1], parts: [] };
            }
        }
        // COMBINE: add up this task's pairs before sending them
        if (combiner) for (const [key, value] of totals) send(key, value);
        task.sent = combiner ? totals.size : task.pairs;
        if (trace && combiner && totals.has(trace.key)) trace.parts.push([s + 1, totals.get(trace.key).join()]);
        task.ms = clock() - task.ms;
        counters.mapInput += task.lines;
        counters.mapOutput += task.pairs;
        tasks.push(task);
        progress("map", s + 1, splits);
    }
    const mapped = clock();

    // SHUFFLE AND SORT, then REDUCE: one task per partition
    const parts = shuffle.map((box, p) => {
        const totals = new Map();
        for (let i = 0; i < box.keys.length; i++) addTo(totals, box.keys[i], box.values[i]);
        const lines = [...totals.keys()].sort().map(key => reduceLine(key, totals.get(key)));
        progress("reduce", p + 1, reducers);
        return { pairs: box.keys.length, lines };
    });
    counters.reduceOutput = parts.reduce((sum, part) => sum + part.lines.length, 0);
    if (trace) {
        trace.partition = partition(trace.key);
        trace.result = parts[trace.partition].lines.find(line => line.startsWith(trace.key + "\t"));
    }
    return { counters, tasks, trace, parts, bytes: bytes.length, blockSize, reducers, combiner,
             mapMs: mapped - began, reduceMs: clock() - mapped, totalMs: clock() - began };
}

/* ---------- Reading the results ---------- */

function collect(parts) {
    const groups = { TOTAL: [], STORE: [], PRODUCT: [], CATEGORY: [], DAY: [], HOUR: [], DAYHOUR: [],
                     DAYCATEGORY: [], STORECATEGORY: [], CITY: [], PAYMENT: [], INVALID: [] };
    for (const part of parts) {
        for (const line of part.lines) {
            const [key, raw] = line.split("\t");
            const at = key.indexOf("|"), v = raw.split(",").map(Number);
            const name = key.slice(at + 1);
            const record = { name, revenue: v[0], quantity: v[1], transactions: v[2], price: v[3],
                             average: v[4], smallest: v[5], largest: v[6] };
            if (name.includes("~")) [record.a, record.b] = name.split("~");
            groups[key.slice(0, at)].push(record);
        }
    }
    const byName = (a, b) => (a.name < b.name ? -1 : 1);
    const byRevenue = (a, b) => b.revenue - a.revenue || byName(a, b);
    for (const group of ["DAY", "HOUR", "DAYHOUR"]) groups[group].sort(byName);
    for (const group of ["STORE", "PRODUCT", "CATEGORY", "CITY", "PAYMENT"]) groups[group].sort(byRevenue);
    groups.INVALID.sort((a, b) => b.transactions - a.transactions);

    const total = groups.TOTAL[0] || null;
    if (total) {
        for (const group of ["STORE", "PRODUCT", "CATEGORY", "CITY", "PAYMENT"]) {
            groups[group].forEach(r => { r.share = r.revenue / total.revenue * 100; });
        }
        // ABC classes: A is the first 70% of revenue, B the next 20%, C the rest.
        let running = 0;
        for (const r of groups.PRODUCT) {
            const before = running / total.revenue * 100;
            r.abc = before < 70 ? "A" : before < 90 ? "B" : "C";
            running += r.revenue;
            r.cumulative = running / total.revenue * 100;
        }
        groups.DAY.forEach((day, i) => {
            const previous = groups.DAY[i - 1];
            day.change = previous ? Math.round((day.revenue - previous.revenue) / previous.revenue * 10000) / 100 : null;
        });
    }
    return { total, stores: groups.STORE, products: groups.PRODUCT, categories: groups.CATEGORY,
             cities: groups.CITY, payments: groups.PAYMENT, days: groups.DAY, hours: groups.HOUR,
             dayHours: groups.DAYHOUR, dayCategories: groups.DAYCATEGORY,
             storeCategories: groups.STORECATEGORY, invalid: groups.INVALID };
}

/* Flags values outside Q1 - k x IQR and Q3 + k x IQR. */
function findUnusual(data, k = 1.5) {
    const quartile = (sorted, i) => {
        const spot = i * (sorted.length - 1), j = Math.floor(spot / 4), rest = spot % 4;
        return (sorted[j] * (4 - rest) + (sorted[j + 1] ?? sorted[j]) * rest) / 4;
    };
    const found = [];
    for (const [metric, records, field] of [["Store revenue", data.stores, "revenue"],
            ["Product units sold", data.products, "quantity"], ["Daily revenue", data.days, "revenue"]]) {
        if (records.length < 4) continue;
        const sorted = records.map(r => r[field]).sort((a, b) => a - b);
        const q1 = quartile(sorted, 1), q3 = quartile(sorted, 3);
        const low = Math.max(0, q1 - k * (q3 - q1)), high = q3 + k * (q3 - q1);
        for (const r of records.slice().sort((a, b) => b[field] - a[field])) {
            if (r[field] < low || r[field] > high) {
                found.push({ name: r.name, metric, field, value: r[field], high: r[field] > high, low, limit: high });
            }
        }
    }
    return found;
}

const engine = { PRESETS, HEADER, FIELDS, generate, readHeader, readRecord, mapRecord, addTo, reduceLine, runJob, collect, findUnusual };

/* ---------- Worker messages ---------- */

// "draft" is the file being set up. It becomes "current" when a job runs on it,
// so filters always apply to the file the dashboard is showing.
let draft = null, current = null;

function openFile(bytes) {
    if (!bytes.length) throw new Error("The file is empty. Choose a CSV file with a header row and sales.");
    const layout = { ...readHeader(bytes), dateOrder: "ymd" };
    if (layout.header.length < 5) {
        throw new Error("This doesn't look like a sales CSV. It needs a header row and at least five columns separated by commas.");
    }
    const rows = new TextDecoder().decode(bytes.subarray(0, 20000)).split(/\r?\n/).slice(1, 6).filter(Boolean).map(parseLine);
    return { bytes, layout, rows };
}

/* Type, different values and empty cells for every column. */
function profile({ bytes, layout }) {
    const columns = layout.header.map(name => ({ name, values: new Set(), missing: 0, numeric: true }));
    const lines = new TextDecoder().decode(bytes).split(/\r?\n/);
    let rows = 0;
    for (let i = 1; i < lines.length; i++) {
        if (!lines[i]) continue;
        rows++;
        const row = parseLine(lines[i]);
        columns.forEach((column, c) => {
            const value = (row[c] || "").trim();
            if (!value) { column.missing++; return; }
            column.values.add(value);
            if (column.numeric && !DECIMAL.test(value) && value !== "N/A") column.numeric = false;
        });
    }
    return { rows, columns: columns.map(c => ({ name: c.name, type: c.numeric && c.values.size ? "Number" : "Text",
                                                different: c.values.size, missing: c.missing })) };
}

engine.handle = function (message, post) {
    const { id, command } = message;
    try {
        if (command === "generate" || command === "open") {
            draft = openFile(command === "open" ? new Uint8Array(message.buffer)
                : new TextEncoder().encode(generate(message.preset, message.settings)));
            post({ id, result: { ...draft.layout, rows: draft.rows, size: draft.bytes.length } });
        } else if (command === "run") {
            if (message.fresh) current = { ...draft, layout: { ...draft.layout, ...message.layout } };
            const job = runJob(current.bytes, current.layout, message.options,
                (stage, done, total) => post({ id, progress: { stage, done, total } }));
            post({ id, result: { job, data: collect(job.parts) } });
        } else if (command === "profile") {
            post({ id, result: profile(current) });
        } else if (command === "file") {
            post({ id, result: current.bytes });
        }
    } catch (error) {
        post({ id, error: error.message });
    }
};

root.RetailFlow = engine;
if (typeof root.document === "undefined" && typeof root.postMessage === "function") {
    root.onmessage = event => engine.handle(event.data, reply => root.postMessage(reply));
}
})(typeof self !== "undefined" ? self : globalThis);
