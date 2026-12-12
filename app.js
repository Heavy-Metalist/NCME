
"use strict";

// =========================================
// NCME - NEW CONSTANCE MARKET EXCHANGE
// Frontend Application
// =========================================

const CONFIG = {
    apiUrl: "./data/market.json",
    refreshInterval: 300000,
    currency: "GN",
    defaultStackSize: 64
};


const state = {
    marketData: null,
    itemsById: new Map(),
    searchIndex: [],
    rows: new Map(),
    panels: [],
    lastUpdated: null,
    marketPeriod: "30",
    sortColumn: "name",
    sortAscending: true
};

// =========================================
// TAB NAVIGATION
// =========================================

function initializeTabs() {

    const tabs = document.querySelectorAll(".tab");
    const sections = document.querySelectorAll(".tab-content");

    tabs.forEach(tab => {

        tab.addEventListener("click", () => {

            tabs.forEach(t => t.classList.remove("active"));

            sections.forEach(section =>
                section.classList.remove("active")
            );

            tab.classList.add("active");

            const target = document.getElementById(
                tab.dataset.tab
            );

            if (target) {
                target.classList.add("active");
            }
        });
    });
}

// =========================================
// FORMATTING
// =========================================

function formatNumber(value, decimals = 2) {

    if (value === null || value === undefined) {
        return "N/A";
    }

    return Number(value).toLocaleString("en-US", {
        maximumFractionDigits: decimals
    });
}

// =========================================
// LOAD MARKET DATABASE
// =========================================

let pendingRefresh;
let lastResponse;

function validListingAverages(listings) {
    return listings && typeof listings === "object" && !Array.isArray(listings)
        && Object.values(listings).every(entry => entry && typeof entry === "object"
            && !Array.isArray(entry) && Object.keys(entry).length > 0
            && Object.entries(entry).every(([key, value]) => (key === "ask" || key === "bid")
                && Number.isFinite(value) && value > 0 && value * 64 * 9 <= Number.MAX_SAFE_INTEGER));
}

// The selected side is the customer's. Never fall through to the opposite side.
function checkerQuote(market, id, period, side) {
    const sale = market.period_valuations?.[period]?.[id];
    if (Number.isFinite(sale?.stack_price) && sale.stack_price > 0) {
        return { ...sale, source: "Completed sales" };
    }
    const buy = side === "buy";
    const unit = market.listing_averages?.[id]?.[buy ? "ask" : "bid"];
    if (sale?.stack_price === null && Number.isFinite(unit) && unit > 0) {
        return { unit_price: unit, stack_price: unit * 64, price_change: null,
            source: buy ? "Asking price" : "Purchase offer" };
    }
    const opposite = market.listing_averages?.[id]?.[buy ? "bid" : "ask"];
    const source = Number.isFinite(opposite) && opposite > 0
        ? (buy ? "Sell only" : "Buy only") : "No eligible price";
    return { unit_price: null, stack_price: null, price_change: null, source };
}

function paymentCoins(value) {
    return Math.max(1, Math.ceil(value * 9));
}

function denominations(value, full = false) {
    if (!Number.isFinite(value) || value <= 0) return "N/A";
    const coins = paymentCoins(value);
    if (!Number.isSafeInteger(coins)) return "N/A";
    const amounts = [Math.floor(coins / 729), Math.floor(coins % 729 / 81), Math.floor(coins % 81 / 9), coins % 9];
    const labels = full ? ["Gold Block", "Gold Ingot", "Gold Nugget", "Gold Coin"] : ["GB", "GI", "GN", "GC"];
    return amounts.map((n, i) => n ? n.toLocaleString("en-US") + " " + labels[i]
        + (full && n !== 1 ? "s" : "") : "").filter(Boolean).join(full ? " + " : " ");
}

let nextCheck = 0;
let refreshTimer;

function showFreshness() {
    const now = Date.now();
    if (state.lastUpdated) {
        const minutes = Math.max(0, Math.floor((now - state.lastUpdated) / 60000));
        const age = minutes < 1 ? "under a minute" : minutes < 60 ? minutes + " min"
            : Math.floor(minutes / 60) + " h " + minutes % 60 + " min";
        document.getElementById("last-updated").textContent =
            "Source snapshot · " + state.lastUpdated.toISOString().slice(0, 19).replace("T", " ")
            + " UTC · " + age + " ago";
    }
    document.getElementById("next-check").textContent = nextCheck > now
        ? "Next website check · " + new Date(nextCheck).toLocaleTimeString() + " local"
        : "Checking for updates…";
}

function resumeChecks() {
    if (document.hidden) return;
    if (Date.now() >= nextCheck) loadMarketData();
    else showFreshness();
}

function loadMarketData() {
    // Timer ticks and manual refreshes share the entire request, including body reads.
    if (pendingRefresh) return pendingRefresh;
    clearTimeout(refreshTimer);
    nextCheck = Date.now() + CONFIG.refreshInterval;
    pendingRefresh = refreshMarket().finally(() => {
        pendingRefresh = null;
        refreshTimer = setTimeout(resumeChecks, Math.max(0, nextCheck - Date.now()));
        showFreshness();
    });
    return pendingRefresh;
}

// Shared v2 contract. Kept inline for standalone Worker deployment, checked in CI.
function validateV2(data) {
    const count = n => Number.isSafeInteger(n) && n >= 0;
    const value = n => Number.isFinite(n) && n >= 0 && n * 9 <= Number.MAX_SAFE_INTEGER;
    const change = n => n === null || (Number.isFinite(n) && Math.abs(n) <= Number.MAX_SAFE_INTEGER);
    const near = (a, b) => Math.abs(a - b) <= 1e-10 * Math.max(Math.abs(a), Math.abs(b));
    const validQuote = q => q && (q.unit_price === null ? q.stack_price === null
        : value(q.stack_price) && q.unit_price > 0 && Number.isFinite(q.unit_price)
            && q.stack_price === q.unit_price * 64);
    const validTotals = (quantity, transactions, turnover, unit) =>
        count(quantity) && count(transactions) && quantity >= transactions && value(turnover)
        && (transactions === 0 ? quantity === 0 && turnover === 0 && unit === null
            : turnover > 0 && near(turnover / quantity, unit));
    const fail = () => { throw new Error("Invalid market snapshot"); };
    const s = data?.summary;
    if (data?.version !== 2 || data.currency !== "GN" || data.reference_quantity !== 64
        || data.valuation_days !== 30 || !count(data.generated) || data.generated < Date.UTC(2009, 0)
        || data.generated > Date.now() + 300000 || !Array.isArray(data.items)
        || !data.items.length || data.items.length > 10000 || s?.registered_items !== data.items.length
        || !count(s.total_transactions) || !count(s.historical_points) || !count(s.volume_7d)
        || !count(s.transactions_7d) || !value(s.turnover_7d)) fail();

    const catalog = new Map();
    const periods = data.period_valuations;
    const listings = data.listing_averages;
    const windows = listings === undefined ? ["1", "7", "30"] : ["1", "7", "30", "90", "all"];
    const today = new Date(data.generated).toISOString().slice(0, 10);
    let active = 0, points = 0, trades = 0, volume = 0, transactions = 0, turnover = 0;
    for (const item of data.items) {
        const id = item?.id;
        if (typeof id !== "string" || !id.length || id.length > 512 || catalog.has(id)
            || typeof item.name !== "string" || !item.name.trim() || item.name.length > 100
            || !change(item.volume_change_7d) || !change(item.transaction_change_7d ?? null)
            || (item.reference_quantity !== undefined && item.reference_quantity !== 64)
            || !validQuote(item) || !change(item.price_change_7d)) fail();
        catalog.set(id, item);
        for (const period of windows) {
            const q = periods?.[period]?.[id];
            if (!validQuote(q) || !change(q.price_change)
                || !validTotals(q.volume, q.transactions, q.turnover, q.unit_price)) fail();
        }
        const week = periods["7"][id];
        if (item.unit_price !== periods["30"][id].unit_price
            || week.transactions !== item.transactions_7d || week.volume !== item.volume_7d
            || week.turnover !== item.turnover_7d || week.price_change !== item.price_change_7d) fail();
        if (week.transactions) active++;
        volume += week.volume;
        transactions += week.transactions;
        turnover += week.turnover;
        const records = data.history?.[id];
        if (!Array.isArray(records)) fail();
        let previous = "";
        for (const r of records) {
            if (typeof r?.date !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(r.date)
                || r.date <= previous || r.date > today || r.date < "2009-01-01"
                || !Number.isFinite(Date.parse(r.date)) || new Date(r.date).toISOString().slice(0, 10) !== r.date
                || !value(r.price) || r.price <= 0 || !r.transactions
                || !validTotals(r.volume, r.transactions, r.turnover, r.price / 64)) fail();
            // The upstream IEEE-754 weighted sum can differ by a few ulps from an extremum.
            for (const n of [r.low, r.high]) if (n != null && (!value(n) || !n)) fail();
            if ((r.low != null && r.low > r.price && !near(r.low, r.price))
                || (r.high != null && r.high < r.price && !near(r.high, r.price))
                || (r.low != null && r.high != null && r.low > r.high)) fail();
            previous = r.date;
            points++;
            trades += r.transactions;
        }
    }
    if (active !== s.active_items_7d || points !== s.historical_points || trades !== s.total_transactions
        || volume !== s.volume_7d || transactions !== s.transactions_7d || !near(turnover, s.turnover_7d)) fail();
    for (const map of [data.history, ...windows.map(key => periods[key])]) {
        if (Array.isArray(map) || Object.keys(map).length !== catalog.size) fail();
    }
    if (listings !== undefined && (!validListingAverages(listings)
        || Object.keys(listings).some(id => !catalog.has(id)))) fail();
    for (const key of ["most_traded", "rising_demand", "top_gainers", "top_losers"]) {
        const list = data.trends?.[key];
        if (!Array.isArray(list) || list.length > 10) fail();
        const seen = new Set();
        for (const entry of list) {
            const canonical = catalog.get(entry?.id);
            if (!canonical || seen.has(entry.id) || entry.name !== canonical.name
                || !validQuote(entry) || entry.unit_price !== periods["7"][entry.id].unit_price
                || entry.transactions_7d !== canonical.transactions_7d
                || entry.volume_7d !== canonical.volume_7d || entry.turnover_7d !== canonical.turnover_7d
                || entry.transaction_change_7d !== canonical.transaction_change_7d
                || entry.price_change_7d !== canonical.price_change_7d
                || !change(entry.volume_change_7d) || entry.volume_change_7d !== canonical.volume_change_7d) fail();
            seen.add(entry.id);
        }
    }
}
// End shared v2 contract.

const MAX_MARKET = 4 * 1024 * 1024;

async function readSnapshot(response) {
    if (!response.ok || response.redirected || !response.body
        || Number(response.headers.get("content-length")) > MAX_MARKET) throw new Error("Market request failed");
    const reader = response.body.getReader();
    const decoder = new TextDecoder("utf-8", {fatal: true});
    let size = 0, text = "";
    try {
        while (true) {
            const {done, value} = await reader.read();
            if (done) return text + decoder.decode();
            size += value.byteLength;
            if (size > MAX_MARKET) throw new Error("Market response too large");
            text += decoder.decode(value, {stream: true});
        }
    } catch (error) {
        reader.cancel().catch(() => {});
        throw error;
    } finally {
        reader.releaseLock();
    }
}

async function refreshMarket() {
    const status = document.getElementById("market-status");
    status.textContent = "Checking for updates…";
    status.style.color = "";
    showFreshness();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 20000);
    try {
        const response = await fetch(CONFIG.apiUrl, {
            cache: "no-store", redirect: "error", mode: "same-origin",
            signal: controller.signal
        });

        // Compare the body, not just generated, so corrections are never missed.
        const body = await readSnapshot(response);
        let outcome = "Checked · no change";
        if (body !== lastResponse) {
            const data = JSON.parse(body);
            validateV2(data);
            if (data.generated < state.marketData?.generated) throw new Error("Older snapshot");
            outcome = !state.marketData ? "Market data connected"
                : data.generated > state.marketData.generated ? "New snapshot received" : "Snapshot corrected";
            applySnapshot(data);
            lastResponse = body;
        }
        status.textContent = outcome;
        status.style.color = "#4ade80";
    } catch {
        status.textContent = state.marketData
            ? "Refresh failed — showing last snapshot"
            : "Market connection failed";
        status.style.color = "#f87171";
    } finally {
        clearTimeout(timeout);
    }
}

function applySnapshot(data) {
    const previous = state.marketData;
    const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
    const itemsChanged = !same(previous?.items, data.items);
    const catalogChanged = !previous || previous.items.length !== data.items.length
        || data.items.some(({id, name}, i) => previous.items[i].id !== id || previous.items[i].name !== name);
    state.marketData = data;
    state.lastUpdated = new Date(data.generated);
    updateOverview();
    for (const key of ["90", "all"]) {
        const available = !!data.period_valuations[key];
        document.querySelector(`[data-period="${key}"]`).disabled = !available;
        document.querySelector(`#calculator-period option[value="${key}"]`).disabled = !available;
    }

    if (!data.period_valuations[document.getElementById("calculator-period").value]) {
        document.getElementById("calculator-period").value = "30";
    }
    if (itemsChanged) {
        state.itemsById = new Map(data.items.map(item => [item.id, item]));
        state.searchIndex = data.items.map(item => ({
            item, name: item.name.toLowerCase(), id: item.id.toLowerCase()
        }));
    }
    if (catalogChanged) {
        populateCalculatorSelector(!previous);
    } else {
        updateTradeCalculator();
    }
    if (!data.period_valuations[state.marketPeriod]) {
        document.querySelector('[data-period="30"]').click();
    }
    const period = state.marketPeriod;
    if (catalogChanged || !same(previous.listing_averages, data.listing_averages)
        || !same(previous.period_valuations[period], data.period_valuations[period])) {
        state.rows.clear();
        renderMarketTable();
    }
    if (!same(previous?.trends, data.trends)) renderMarketTrends();
    refreshHistory(catalogChanged);
}

function matchingItems(query) {
    if (!query) return state.marketData?.items ?? [];
    return state.searchIndex
        .filter(entry => entry.name.includes(query) || entry.id.includes(query))
        .map(entry => entry.item);
}

// =========================================
// MARKET OVERVIEW
// =========================================

function updateOverview() {

    const summary = state.marketData.summary;

    document.getElementById("total-items").textContent =
        formatNumber(summary.registered_items, 0);

    document.getElementById("total-trades").textContent =
        formatNumber(summary.transactions_7d, 0);

    document.getElementById("total-volume").textContent =
        formatNumber(summary.volume_7d, 0);

    const turnover = document.getElementById("total-turnover");
    turnover.textContent = denominations(summary.turnover_7d);
    turnover.title = formatNumber(summary.turnover_7d, 6) + " GN";

    showFreshness();
}

// =========================================
// APPLICATION INITIALIZATION
// =========================================

// =========================================
// COMMODITY DIRECTORY
// =========================================

function formatPriceChange(value) {

    if (value === null || value === undefined) {
        return "N/A";
    }

    return `${value > 0 ? "+" : ""}${value.toFixed(2)}%`;
}



// =========================================
// COMMODITY SORTING ENGINE
// =========================================

function sortMarketItems(items, periodData) {

    const column = state.sortColumn;

    const direction = state.sortAscending ? 1 : -1;

    return [...items].sort((a, b) => {

        if (column === "name") {

            return a.name.localeCompare(b.name) * direction;
        }

        const valueA = periodData[a.id]?.[column] ?? null;

        const valueB = periodData[b.id]?.[column] ?? null;

        // Missing market data always appears last

        if (valueA === null && valueB === null) {

            return a.name.localeCompare(b.name);
        }

        if (valueA === null) return 1;

        if (valueB === null) return -1;

        // Sort numerical values

        return (valueA - valueB) * direction ||
            a.name.localeCompare(b.name);
    });
}


function renderMarketTable() {


    if (!state.marketData) return;

    const tableBody = document.getElementById("market-table-body");

    const search = document.getElementById("item-search")
        .value.toLowerCase().trim();

    const side = document.getElementById("market-side").value;
    const matches = matchingItems(search);
    const periodData = Object.fromEntries(matches.map(({id}) =>
        [id, checkerQuote(state.marketData, id, state.marketPeriod, side)]));
    const items = sortMarketItems(matches, periodData);
    const rows = items.map(item => {
        if (state.rows.has(item.id)) return state.rows.get(item.id);
        const valuation = periodData[item.id];

        const stackPrice = valuation
            ? valuation.stack_price
            : null;

        const priceChange = valuation
            ? valuation.price_change
            : null;

        const row = document.createElement("tr");

        const name = document.createElement("td");

        makeCommodityClickable(name, item);

        const quantity = document.createElement("td");

        quantity.textContent = item.reference_quantity;

        const price = document.createElement("td");

        price.className = "market-price";

        price.textContent = denominations(stackPrice);
        const source = document.createElement("small");
        source.className = "price-source";
        source.textContent = valuation.source;
        price.append(source);
        if (stackPrice != null) price.title = formatNumber(stackPrice, 6) + " GN / 64";

        const change = document.createElement("td");

        change.textContent = formatPriceChange(priceChange);

        change.className = priceChange > 0
            ? "positive"
            : priceChange < 0
                ? "negative"
                : "neutral";

        row.append(name, quantity, price, change);

        state.rows.set(item.id, row);
        return row;
    });
    tableBody.replaceChildren(...rows);

    if (items.length === 0) {

        const row = document.createElement("tr");
        const cell = document.createElement("td");

        cell.colSpan = 4;
        cell.textContent = "No matching commodities found.";

        row.appendChild(cell);
        tableBody.appendChild(row);
    }
}



function initializeMarketSearch() {

    document.getElementById("item-search")
        .addEventListener("input", renderMarketTable);
}

// =========================================
// HISTORICAL PRICE CHARTS
// =========================================

function refreshHistory(itemsChanged) {
    const ranked = state.panels.some(panel => panel.itemId == null)
        ? [...state.marketData.items].sort((a, b) => b.transactions_7d - a.transactions_7d)
        : [];

    state.panels.forEach((panel, index) => {
        // Keep the selected ID even if a snapshot temporarily omits it.
        panel.itemId ??= ranked[index]?.id;
        renderPriceChart(panel);
        if (itemsChanged && panel.picker.open) showMatches(panel);
    });
}

function renderPriceChart(panel) {
    const { root, itemId, range } = panel;
    const item = state.itemsById.get(itemId);
    const summary = root.querySelector("summary");
    const price = root.querySelector(".quote strong");
    const change = root.querySelector(".change");
    const message = root.querySelector(".chart-container p");
    const canvas = root.querySelector("canvas");

    const name = item?.name ?? itemId ?? "Select commodity";
    if (summary.title !== name || summary.dataset.id !== itemId) {
        summary.replaceChildren();
        if (itemId) summary.append(createCommodityIcon(itemId));
        const label = document.createElement("span");
        label.textContent = name;
        summary.append(label);
        summary.title = name;
        summary.dataset.id = itemId;
        canvas.setAttribute("aria-label", name + " daily VWAP in GN per 64 items");
    }
    const period = range === "all" ? "30" : range;
    const quote = state.marketData.period_valuations[period][itemId];
    const stack = quote?.stack_price;
    price.textContent = stack == null ? "N/A" : denominations(stack, true);
    price.title = stack == null ? "" : formatNumber(stack, 6) + " GN / 64";
    const delta = quote?.price_change;
    root.querySelector(".quote-detail").textContent = (stack == null ? "" : formatNumber(stack, 4) + " GN / 64 · ")
        + period + "D sales";
    change.textContent = formatPriceChange(delta);
    change.className = "change " + (delta > 0 ? "positive" : delta < 0 ? "negative" : "neutral");

    let records = state.marketData.history?.[itemId] ?? [];

    if (records.length && range !== "all") {

        const cutoff = new Date(
            state.marketData.generated
        );

        cutoff.setUTCHours(0, 0, 0, 0);

        cutoff.setUTCDate(
            cutoff.getUTCDate() -
            Number(range) + 1
        );

        const cutoffDate = cutoff
            .toISOString()
            .slice(0, 10);

        records = records.filter(
            record => record.date >= cutoffDate
        );
    }

    message.hidden = records.length > 0 && typeof Chart === "function";
    canvas.hidden = !message.hidden;
    try {
        if (!message.hidden) {
            message.textContent = records.length ? "Chart unavailable" : "No trades in this range";
            releaseChart(panel, canvas);
            return;
        }

        const signature = JSON.stringify(records);
        if (panel.chart && panel.signature === signature) return;
        const labels = records.map(record => record.date);
        const prices = records.map(record => record.price);
        const radius = records.length > 15 ? 0 : 3;
        panel.records = records;
        if (panel.chart) {
            panel.chart.data.labels = labels;
            const dataset = panel.chart.data.datasets[0];
            dataset.data = prices;
            dataset.pointRadius = radius;
            panel.chart.update("none");
        } else {
            panel.chart = new Chart(canvas, chartOptions(panel, labels, prices, radius));
        }
        panel.signature = signature;
    } catch {
        releaseChart(panel, canvas);
        canvas.hidden = true;
        message.hidden = false;
        message.textContent = "Chart unavailable";
    }
}

function releaseChart(panel, canvas) {
    try {
        // Chart.js can register the canvas before its constructor throws.
        const chart = panel.chart || window.Chart?.getChart?.(canvas);
        chart?.destroy();
    } catch {
        console.warn("Chart cleanup failed");
    }
    panel.chart = null;
    panel.records = null;
    panel.signature = null;
}

const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");

function chartOptions(panel, labels, prices, radius) {
    return {
        type: "line",

        data: {

            labels,

            datasets: [{

                label: "Daily VWAP (GN / 64)",

                data: prices,

                borderColor: "#d9b76e",

                backgroundColor: "rgba(217,183,110,0.08)",

                borderWidth: 2.25,

                pointRadius: radius,

                pointHoverRadius: 5,

                pointBackgroundColor: "#d9b76e",

                fill: true,

                tension: 0

            }]
        },

        options: {

            animation: false,
            responsive: true,

            maintainAspectRatio: false,

            interaction: {
                mode: "index",
                intersect: false
            },

            plugins: {

                legend: {
                    display: false
                },

                tooltip: {
                    padding: 12,
                    displayColors: false,
                    bodySpacing: 4,
                    titleMarginBottom: 8,

                    backgroundColor: "#19222e",

                    titleColor: "#d9b76e",

                    bodyColor: "#e5e7eb",

                    borderColor: "#344151",

                    borderWidth: 1,

                    callbacks: {

                        label: context => formatNumber(context.parsed.y, 6) + " GN / 64",
                        afterBody: function(context) {

                            const record =
                                panel.records[context[0].dataIndex];

                            return [
                                denominations(record.price, true),
                                `Low: ${formatNumber(record.low, 4)} GN`,
                                `High: ${formatNumber(record.high, 4)} GN`,
                                `Volume: ${formatNumber(record.volume, 0)}`,
                                `Transactions: ${record.transactions}`
                            ];
                        }
                    }
                }
            },

            scales: {

                x: {

                    ticks: {
                        color: "#afbed0",
                        padding: 6,
                        maxTicksLimit: 5,
                        maxRotation: 0,
                        callback(value) {
                            const date = this.getLabelForValue(value);
                            return date.slice(8) + " " + MONTHS[Number(date.slice(5, 7)) - 1];
                        }
                    },

                    grid: {
                        color: "#304052"
                    }
                },

                y: {

                    ticks: {
                        color: "#afbed0",
                        padding: 6,
                        maxTicksLimit: 5
                    },
                    grid: {
                        color: "#304052"
                    }
                }
            }
        }
    };
}

function selectCommodity(panel, id) {
    panel.itemId = id;
    panel.picker.open = false;
    renderPriceChart(panel);
    panel.root.querySelector("summary").focus({ preventScroll: true });
}

function showMatches(panel) {
    const query = panel.search.value.trim().toLowerCase();
    const results = panel.root.querySelector(".results");
    const buttons = matchingItems(query).map(item => {
        const button = document.createElement("button");
        button.append(createCommodityIcon(item.id), item.name);
        button.title = item.id;
        button.dataset.itemId = item.id;
        return button;
    });
    results.replaceChildren(...buttons);
    if (!results.childElementCount) results.textContent = "No matching commodities";
    results.scrollTop = 0;
}

function initializePriceHistory() {
    const template = document.getElementById("history-template");
    const grid = document.querySelector(".history-grid");
    for (let index = 0; index < 4; index++) {
        const root = template.content.firstElementChild.cloneNode(true);
        root.setAttribute("aria-label", `Price chart ${index + 1}`);
        grid.append(root);
        const picker = root.querySelector(".picker");
        const search = picker.querySelector("input");
        const panel = { root, picker, search, range: "30" };
        state.panels.push(panel);

        picker.querySelector("summary").addEventListener("click", () => {
            if (picker.open) return;
            search.value = "";
            showMatches(panel);
        });
        picker.addEventListener("toggle", () => {
            if (picker.open) search.focus();
        });
        picker.querySelector(".results").addEventListener("click", event => {
            const choice = event.target.closest("button");
            if (choice) selectCommodity(panel, choice.dataset.itemId);
        });
        search.addEventListener("input", () => showMatches(panel));
        picker.addEventListener("keydown", event => {
            if (event.key === "Escape") {
                picker.open = false;
                picker.querySelector("summary").focus();
            } else if (event.target === search && event.key === "Enter") {
                event.preventDefault();
                picker.querySelector(".results button")?.click();
            }
        });
        picker.addEventListener("focusout", event => {
            if (event.relatedTarget && !picker.contains(event.relatedTarget)) picker.open = false;
        });

        const buttons = root.querySelectorAll("[data-range]");
        buttons.forEach(button => {
            button.addEventListener("click", () => {
                panel.range = button.dataset.range;
                buttons.forEach(btn => btn.setAttribute("aria-pressed", btn === button));
                if (state.marketData) renderPriceChart(panel);
            });
        });
    }

    document.addEventListener("click", event => {
        for (const { picker } of state.panels) {
            if (!picker.contains(event.target)) picker.open = false;
        }
    });
}

// =========================================
// MARKET TRENDS
// =========================================

function renderTrendList(containerId, items, metric) {

    const container = document.getElementById(containerId);

    container.replaceChildren();

    if (!items || items.length === 0) {

        const message = document.createElement("p");

        message.textContent = "Insufficient trading data.";
        message.className = "neutral";

        container.appendChild(message);

        return;
    }

    items.forEach((item, index) => {

        const row = document.createElement("div");

        row.className = "trend-row";

        const name = document.createElement("span");

        makeCommodityClickable(name, item, index + 1);

        const value = document.createElement("span");

        if (metric === "transactions_7d") {

            value.textContent =
                `${formatNumber(item[metric], 0)} trades`;

            value.className = "market-price";

        } else {

            value.textContent = formatPriceChange(
                item[metric]
            );

            value.className =
                item[metric] > 0 ? "positive" :
                item[metric] < 0 ? "negative" :
                "neutral";
        }

        row.append(name, value);

        container.appendChild(row);
    });
}

function renderMarketTrends() {

    if (!state.marketData) return;

    const trends = state.marketData.trends;

    renderTrendList(
        "most-traded",
        trends.most_traded,
        "transactions_7d"
    );

    renderTrendList(
        "rising-demand",
        trends.rising_demand,
        "volume_change_7d"
    );

    renderTrendList(
        "top-gainers",
        trends.top_gainers,
        "price_change_7d"
    );

    renderTrendList(
        "top-losers",
        trends.top_losers,
        "price_change_7d"
    );
}

// =========================================
// NCME TRADE CALCULATOR
// =========================================

function populateCalculatorSelector(initial) {

    const selector = document.getElementById(
        "calculator-item"
    );

    const previousSelection = initial ? (state.itemsById.has("minecraft:iron_ingot") ? "minecraft:iron_ingot" : "") : selector.value;

    selector.replaceChildren();

    const placeholder = document.createElement("option");

    placeholder.value = "";
    placeholder.textContent = "Select a commodity";

    selector.appendChild(placeholder);

    state.marketData.items.forEach(item => {

        const option = document.createElement("option");

        option.value = item.id;

        option.textContent = item.name;

        selector.appendChild(option);
    });

    if (previousSelection && !state.itemsById.has(previousSelection)) {
        selector.appendChild(new Option("Unavailable", previousSelection));
    }
    selector.value = previousSelection;

    updateTradeCalculator();
}

function resetCalculatorResults() {

    document.getElementById(
        "calculator-stack-price"
    ).textContent = "N/A";

    document.getElementById(
        "calculator-total"
    ).textContent = "N/A";

    ["blocks", "ingots", "nuggets", "coins"]
        .forEach(currency => {

            document.getElementById(
                `calculator-${currency}`
            ).textContent = "--";
        });

    document.getElementById(
        "calculator-payment"
    ).textContent = "";
}

function updateTradeCalculator() {

    if (!state.marketData) return;

    const itemId = document.getElementById(
        "calculator-item"
    ).value;

    const quantity = Number(
        document.getElementById(
            "calculator-quantity"
        ).value
    );

    const period = document.getElementById("calculator-period").value;
    const side = document.getElementById("calculator-side").value;
    const item = checkerQuote(state.marketData, itemId, period, side);
    document.getElementById("calculator-source").textContent = item.source + " / 64";

    const stacksDisplay = document.getElementById(
        "calculator-stacks"
    );

    if (
        !Number.isSafeInteger(quantity) ||
        quantity < 1 ||
        quantity > 1000000000
    ) {

        resetCalculatorResults();

        stacksDisplay.textContent =
            "Enter a valid whole-item quantity.";

        return;
    }

    const stacks = Math.floor(quantity / 64);
    const remainder = quantity % 64;

    stacksDisplay.textContent =
        `${formatNumber(stacks, 0)} ${stacks === 1 ? "stack" : "stacks"} of 64` +
        (remainder > 0 ? ` + ${remainder} items` : "");

    if (!item || item.unit_price === null) {
        resetCalculatorResults();
        if (itemId) document.getElementById("calculator-payment").textContent =
            side === "buy" ? "No sales or current asking prices." : "No sales or current purchase offers.";

        return;
    }

    // Estimated market value in gold nuggets

    const totalNuggets = item.unit_price * quantity;

    // Round only the final payment

    const totalCoins = paymentCoins(totalNuggets);

    if (!Number.isSafeInteger(totalCoins)) {

        resetCalculatorResults();

        stacksDisplay.textContent =
            "Trade value exceeds calculation limits.";

        return;
    }

    // Currency decomposition

    const blocks = Math.floor(totalCoins / 729);

    const ingots = Math.floor(
        (totalCoins % 729) / 81
    );

    const nuggets = Math.floor(
        (totalCoins % 81) / 9
    );

    const coins = totalCoins % 9;

    // Update estimated prices

    document.getElementById(
        "calculator-stack-price"
    ).textContent =
        `${denominations(item.stack_price, true)} · ${formatNumber(item.stack_price, 4)} GN`;

    document.getElementById(
        "calculator-total"
    ).textContent =
        `${formatNumber(totalNuggets, 4)} GN`;

    // Update currency breakdown

    document.getElementById(
        "calculator-blocks"
    ).textContent = formatNumber(blocks, 0);

    document.getElementById(
        "calculator-ingots"
    ).textContent = ingots;

    document.getElementById(
        "calculator-nuggets"
    ).textContent = nuggets;

    document.getElementById(
        "calculator-coins"
    ).textContent = coins;

    document.getElementById("calculator-payment").textContent =
        "Payable · " + denominations(totalNuggets, true)
        + " · Nuggets only: " + formatNumber(Math.ceil(totalCoins / 9), 0) + " GN";
}

function initializeTradeCalculator() {

    const toggle = document.getElementById(
        "calculator-toggle"
    );

    const content = document.getElementById(
        "calculator-content"
    );

    const arrow = document.getElementById(
        "calculator-arrow"
    );

    // Expand and collapse calculator

    toggle.addEventListener("click", () => {

        content.hidden = !content.hidden;

        toggle.setAttribute(
            "aria-expanded",
            String(!content.hidden)
        );

        arrow.textContent =
            content.hidden ? "▲" : "▼";
    });

    document.getElementById("calculator-side").addEventListener("change", updateTradeCalculator);
    document.getElementById("calculator-period").addEventListener("change", updateTradeCalculator);

    // Commodity selection

    document.getElementById("calculator-item")
        .addEventListener(
            "change",
            updateTradeCalculator
        );

    // Quantity input

    document.getElementById("calculator-quantity")
        .addEventListener(
            "input",
            updateTradeCalculator
        );

    // Quantity shortcuts

    document.querySelectorAll(
        ".calculator-presets button"
    ).forEach(button => {

        button.addEventListener("click", () => {

            document.getElementById(
                "calculator-quantity"
            ).value = button.dataset.quantity;

            updateTradeCalculator();
        });
    });
}

// =========================================
// COMMODITY QUICK NAVIGATION
// =========================================

function openCommodityHistory(itemId) {

    if (!state.marketData) return;

    const item = state.itemsById.get(itemId);

    if (!item) return;

    document.querySelector('.tab[data-tab="history"]').click();
    selectCommodity(state.panels[0], itemId);

    // Scroll to the top of the page

    window.scrollTo({
        top: 0,
        behavior: "smooth"
    });
}

function makeCommodityClickable(element, item, rank) {

    const label = document.createElement("span");
    label.className = "commodity-label";
    if (rank) {
        const number = document.createElement("span");
        number.className = "rank";
        number.textContent = String(rank).padStart(2, "0");
        label.append(number);
    }
    label.append(createCommodityIcon(item.id), item.name);
    element.append(label);

    element.classList.add("clickable-commodity");

    element.tabIndex = 0;

    element.setAttribute("role", "button");

    element.setAttribute(
        "aria-label",
        `View ${item.name} price history`
    );

    element.title = `View ${item.name} price history`;

    element.addEventListener("click", () => {

        openCommodityHistory(item.id);
    });

    element.addEventListener("keydown", event => {

        if (event.key === "Enter" || event.key === " ") {

            event.preventDefault();

            openCommodityHistory(item.id);
        }
    });
}



function updateSortHeaders() {

    const headers = document.querySelectorAll(".sort-header");

    const labels = {
        name: "Commodity",
        stack_price: "Market Price",
        price_change: state.marketPeriod === "all" ? "Change" : `${state.marketPeriod}D Change`
    };

    headers.forEach(button => {

        const column = button.dataset.sort;

        const active = column === state.sortColumn;

        const arrow = active
            ? (state.sortAscending ? "▲" : "▼")
            : "↕";

        button.textContent = `${labels[column]} ${arrow}`;

        button.classList.toggle("active", active);

        button.closest("th").setAttribute(
            "aria-sort",
            active
                ? (state.sortAscending
                    ? "ascending"
                    : "descending")
                : "none"
        );
    });
}


function initializeMarketSorting() {

    const headers = document.querySelectorAll(".sort-header");

    headers.forEach(button => {

        button.addEventListener("click", () => {

            const column = button.dataset.sort;

            if (state.sortColumn === column) {

                state.sortAscending = !state.sortAscending;

            } else {

                state.sortColumn = column;

                state.sortAscending = column === "name";
            }

            updateSortHeaders();

            renderMarketTable();
        });
    });

    updateSortHeaders();
}


function initializeMarketPeriods() {


    const buttons = document.querySelectorAll(
        ".market-period-filters [data-period]"
    );

    const description = document.getElementById(
        "market-period-description"
    );

    const labels = {
        "1": "Today UTC",
        "7": "Last 7 UTC days",
        "30": "Last 30 UTC days",
        "90": "Last 90 UTC days",
        all: "All available history"
    };
    const side = document.getElementById("market-side");
    function refreshDirectory() {
        state.rows.clear();
        const basis = side.value === "buy" ? "asking prices" : "purchase offers";
        description.textContent = labels[state.marketPeriod] + " · Completed sales first, then current " + basis;
        updateSortHeaders();
        renderMarketTable();
    }
    side.addEventListener("change", refreshDirectory);

    buttons.forEach(button => {

        button.addEventListener("click", () => {

            state.marketPeriod = button.dataset.period;

            buttons.forEach(btn => {

                btn.classList.toggle(
                    "active",
                    btn.dataset.period === state.marketPeriod
                );
            });

            refreshDirectory();
        });
    });
}



function initializeApp() {

    console.log("NCME application initialized.");

    initializeTabs();
    initializeMarketSearch();
    initializeMarketPeriods();
    initializeMarketSorting();
    initializePriceHistory();
    document.getElementById("chart-library").addEventListener("load", () => {
        if (state.marketData) refreshHistory(false);
    }, { once: true });
    initializeTradeCalculator();

    loadMarketData();

    setInterval(() => { if (!document.hidden) showFreshness(); }, 30000);
    document.addEventListener("visibilitychange", resumeChecks);
    window.addEventListener("pageshow", resumeChecks);
}


document.addEventListener(
    "DOMContentLoaded",
    initializeApp
);
