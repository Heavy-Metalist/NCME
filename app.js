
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
    selectedItem: null,
    selectedRange: 7,
    chart: null,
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
populateItemSelector();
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

function populateItemSelector() {

    const selector = document.getElementById("item-selector");

    const previousSelection = state.selectedItem;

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

    state.selectedItem =
        previousSelection ||
        "minecraft:iron_ingot";

    selector.value = state.selectedItem;

    renderPriceChart();
}

function renderPriceChart() {

    if (!state.marketData) return;

    const item = state.marketData.items.find(
        item => item.id === state.selectedItem
    );

    if (state.chart) {
        state.chart.destroy();
        state.chart = null;
    }

    const selectedName = document.getElementById(
        "selected-item"
    );

    const currentPrice = document.getElementById(
        "current-price"
    );

    const change = document.getElementById(
        "price-change"
    );

    if (!item) {

        selectedName.textContent = "Select a commodity";
        currentPrice.textContent = "-- GN";
        change.textContent = "N/A";
        change.className = "neutral";

        return;
    }

    selectedName.textContent = item.name;

    currentPrice.textContent =
        item.stack_price === null
            ? "No recent trades"
            : `${formatNumber(item.stack_price, 4)} GN / 64`;

    change.textContent = formatPriceChange(
        item.price_change_7d
    );

    change.className =
        item.price_change_7d > 0 ? "positive" :
        item.price_change_7d < 0 ? "negative" :
        "neutral";

    let records = [
        ...(state.marketData.history[item.id] || [])
    ];

    if (state.selectedRange !== "all") {

        const cutoff = new Date(
            state.marketData.generated
        );

        cutoff.setUTCHours(0, 0, 0, 0);

        cutoff.setUTCDate(
            cutoff.getUTCDate() -
            Number(state.selectedRange) + 1
        );

        const cutoffDate = cutoff
            .toISOString()
            .slice(0, 10);

        records = records.filter(
            record => record.date >= cutoffDate
        );
    }

    const canvas = document.getElementById(
        "price-chart"
    );

    state.chart = new Chart(canvas, {

        type: "line",

        data: {

            labels: records.map(record => record.date),

            datasets: [{

                label: "Median price (GN / 64)",

                data: records.map(record => record.price),

                borderColor: "#d9b76e",

                backgroundColor: "rgba(217,183,110,0.08)",

                borderWidth: 2,

                pointRadius: 3,

                pointHoverRadius: 6,

                pointBackgroundColor: "#d9b76e",

                fill: true,

                tension: 0

            }]
        },

        options: {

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
                        maxTicksLimit: 12
                    },

                    grid: {
                        color: "#25303d"
                    }
                },

                y: {

                    ticks: {
                        color: "#94a3b8"
                    },

                    grid: {
                        color: "#25303d"
                    },

                    title: {
                        display: true,
                        text: "Gold Nuggets / 64 items",
                        color: "#94a3b8"
                    }
                }
            }
        }
    });
}

function initializePriceHistory() {

    document.getElementById("item-selector")
        .addEventListener("change", event => {

            state.selectedItem = event.target.value;

            renderPriceChart();
        });

    document.querySelectorAll(".time-filters button")
        .forEach(button => {

            if (button.dataset.range === "1") {
                button.textContent = "TODAY";
            }

            button.classList.toggle(
                "active",
                button.dataset.range === String(state.selectedRange)
            );

            button.addEventListener("click", () => {

                state.selectedRange = button.dataset.range;

                document.querySelectorAll(".time-filters button")
                    .forEach(btn =>
                        btn.classList.remove("active")
                    );

                button.classList.add("active");

                renderPriceChart();
            });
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

    // Select the commodity

    state.selectedItem = itemId;

    document.getElementById("item-selector").value =
        itemId;

    // Switch to the Price History tab

    const historyTab = document.querySelector(
        '.tab[data-tab="history"]'
    );

    historyTab.click();

    // Render the selected commodity chart

    renderPriceChart();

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
