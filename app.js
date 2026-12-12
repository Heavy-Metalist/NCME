
"use strict";

// =========================================
// NCME - NEW CONSTANCE MARKET EXCHANGE
// Frontend Application
// =========================================

const CONFIG = {
    apiUrl: "./data/market.json",
    refreshInterval: 60000,
    currency: "GN",
    defaultStackSize: 64
};


const state = {
    marketData: null,
    panels: [],
    lastUpdated: null,
    marketPeriod: "7",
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

async function loadMarketData() {

    const status = document.getElementById("market-status");

    try {

        const response = await fetch(CONFIG.apiUrl, {
            cache: "no-cache"
        });

        if (!response.ok) {
            throw new Error(`HTTP ${response.status}`);
        }

        const data = await response.json();

        if (!data.summary || !Array.isArray(data.items)) {
            throw new Error("Invalid market database");
        }

        state.marketData = data;
        state.lastUpdated = new Date(data.generated);

        status.textContent = "Market data connected";
        status.style.color = "#4ade80";

        updateOverview();
        renderMarketTable();
        refreshHistory();
        renderMarketTrends();
        populateCalculatorSelector();

        console.log("NCME MARKET DATA LOADED", data);

    } catch (error) {

        status.textContent = state.marketData
            ? "Refresh failed — showing last snapshot"
            : "Market connection failed";

        status.style.color = "#f87171";

        console.error("NCME ERROR:", error);
    }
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

    document.getElementById("total-turnover").textContent =
        `${formatNumber(summary.turnover_7d)} GN`;

    document.getElementById("last-updated").textContent =
        `Last updated: ${state.lastUpdated.toLocaleString()}`;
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

    const periodData =
        state.marketData.period_valuations?.[state.marketPeriod] || {};

    const items = state.marketData.items.filter(item =>

        item.name.toLowerCase().includes(search) ||
        item.id.toLowerCase().includes(search)

    );

    
    tableBody.replaceChildren();

    const sortedItems = sortMarketItems(items, periodData);

    sortedItems.forEach(item => {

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

        price.textContent = stackPrice === null
            ? "No recent trades"
            : `${formatNumber(stackPrice, 4)} GN`;

        const change = document.createElement("td");

        change.textContent = formatPriceChange(priceChange);

        change.className = priceChange > 0
            ? "positive"
            : priceChange < 0
                ? "negative"
                : "neutral";

        row.append(name, quantity, price, change);

        tableBody.appendChild(row);
    });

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

function refreshHistory() {
    const ranked = [...state.marketData.items].sort(
        (a, b) => b.transactions_7d - a.transactions_7d
    );

    state.panels.forEach((panel, index) => {
        // Keep the selected ID even if a snapshot temporarily omits it.
        panel.itemId ??= ranked[index]?.id;
        renderPriceChart(panel);
        if (panel.picker.open) showMatches(panel);
    });
}

function renderPriceChart(panel) {
    const { root, itemId, range } = panel;
    const item = state.marketData.items.find(entry => entry.id === itemId);
    const summary = root.querySelector("summary");
    const price = root.querySelector(".quote strong");
    const change = root.querySelector(".change");
    const message = root.querySelector(".chart-container p");
    const canvas = root.querySelector("canvas");

    panel.chart?.destroy();
    panel.chart = null;
    summary.replaceChildren();
    if (itemId) summary.append(createCommodityIcon(itemId));
    const name = document.createElement("span");
    name.textContent = item?.name ?? itemId ?? "Select commodity";
    summary.append(name);
    summary.title = name.textContent;
    canvas.setAttribute("aria-label", name.textContent + " daily median price in GN per 64 items");

    price.textContent = item?.stack_price == null
        ? (item ? "No recent trades" : "Unavailable")
        : `${formatNumber(item.stack_price, 4)} GN / 64`;
    const delta = item?.price_change_7d;
    change.textContent = `${formatPriceChange(delta)} · 7D`;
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

    message.hidden = records.length > 0 && typeof Chart !== "undefined";
    canvas.hidden = !message.hidden;
    if (!message.hidden) {
        message.textContent = records.length ? "Chart unavailable" : "No trades in this range";
        return;
    }

    panel.chart = new Chart(canvas, {
        type: "line",

        data: {

            labels: records.map(record => record.date),

            datasets: [{

                label: "Median price (GN / 64)",

                data: records.map(record => record.price),

                borderColor: "#d9b76e",

                backgroundColor: "rgba(217,183,110,0.08)",

                borderWidth: 2,

                pointRadius: records.length > 15 ? 0 : 3,

                pointHoverRadius: 6,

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

                    backgroundColor: "#19222e",

                    titleColor: "#d9b76e",

                    bodyColor: "#e5e7eb",

                    borderColor: "#344151",

                    borderWidth: 1,

                    callbacks: {

                        afterBody: function(context) {

                            const record =
                                records[context[0].dataIndex];

                            return [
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
                        color: "#94a3b8",
                        maxTicksLimit: 6,
                        maxRotation: 0,
                        callback(value) {
                            return this.getLabelForValue(value).slice(5);
                        }
                    },

                    grid: {
                        color: "#25303d"
                    }
                },

                y: {

                    ticks: {
                        color: "#94a3b8",
                        maxTicksLimit: 5
                    },
                    grid: {
                        color: "#25303d"
                    }
                }
            }
        }
    });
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
    results.replaceChildren();
    for (const item of state.marketData?.items ?? []) {
        if (!item.name.toLowerCase().includes(query) && !item.id.toLowerCase().includes(query)) continue;
        const button = document.createElement("button");
        button.textContent = item.name;
        button.title = item.id;
        button.addEventListener("click", () => selectCommodity(panel, item.id));
        results.append(button);
    }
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
        const panel = { root, picker, search, range: "7" };
        state.panels.push(panel);

        picker.querySelector("summary").addEventListener("click", () => {
            if (picker.open) return;
            search.value = "";
            showMatches(panel);
        });
        picker.addEventListener("toggle", () => {
            if (picker.open) search.focus();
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

function populateCalculatorSelector() {

    const selector = document.getElementById(
        "calculator-item"
    );

    const previousSelection = selector.value;

    selector.replaceChildren();

    const placeholder = document.createElement("option");

    placeholder.value = "";
    placeholder.textContent = "Select a commodity";

    selector.appendChild(placeholder);

    state.marketData.items.forEach(item => {

        const option = document.createElement("option");

        option.value = item.id;

        option.textContent = item.stack_price === null
            ? `${item.name} (No recent trades)`
            : item.name;

        option.disabled = item.stack_price === null;

        selector.appendChild(option);
    });

    selector.value =
        previousSelection || "minecraft:iron_ingot";

    updateTradeCalculator();
}

function resetCalculatorResults() {

    document.getElementById(
        "calculator-stack-price"
    ).textContent = "-- GN";

    document.getElementById(
        "calculator-total"
    ).textContent = "-- GN";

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

    const item = state.marketData.items.find(
        item => item.id === itemId
    );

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
        `${formatNumber(stacks, 0)} stacks of 64` +
        (remainder > 0 ? ` + ${remainder} items` : "");

    if (!item || item.unit_price === null) {

        resetCalculatorResults();

        return;
    }

    // Estimated market value in gold nuggets

    const totalNuggets = item.unit_price * quantity;

    // Convert to the nearest gold coin

    const totalCoins = Math.round(totalNuggets * 9);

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
        `${formatNumber(item.stack_price, 4)} GN`;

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

    // Whole-nugget payment estimate

    const payableNuggets = Math.max(
        1,
        Math.round(totalNuggets)
    );

    document.getElementById(
        "calculator-payment"
    ).textContent =
        `Estimated whole-nugget payment: ` +
        `${formatNumber(payableNuggets, 0)} GN`;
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

    const item = state.marketData.items.find(
        item => item.id === itemId
    );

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
    if (rank) label.append(`${rank}. `);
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
        price_change: state.marketPeriod === "30"
            ? "1M Change"
            : `${state.marketPeriod}D Change`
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
        ".market-period-filters button"
    );

    const description = document.getElementById(
        "market-period-description"
    );

    const labels = {
        "1": "Last 24 hours",
        "7": "Last 7 days",
        "30": "Last 30 days"
    };

    buttons.forEach(button => {

        button.addEventListener("click", () => {

            state.marketPeriod = button.dataset.period;

            buttons.forEach(btn => {

                btn.classList.toggle(
                    "active",
                    btn.dataset.period === state.marketPeriod
                );
            });

            description.textContent =
                `Market valuation: ${labels[state.marketPeriod]}`;

            
            updateSortHeaders();

            renderMarketTable();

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
    initializeTradeCalculator();

    loadMarketData();

    setInterval(loadMarketData, CONFIG.refreshInterval);
}


document.addEventListener(
    "DOMContentLoaded",
    initializeApp
);
