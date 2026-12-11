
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
    lastUpdated: null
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

function renderMarketTable() {

    if (!state.marketData) return;

    const tableBody = document.getElementById(
        "market-table-body"
    );

    const search = document.getElementById(
        "item-search"
    ).value.toLowerCase().trim();

    const items = state.marketData.items.filter(item =>

        item.name.toLowerCase().includes(search) ||
        item.id.toLowerCase().includes(search)

    );

    tableBody.replaceChildren();

    items.forEach(item => {

        const row = document.createElement("tr");

        const name = document.createElement("td");
        name.textContent = item.name;

        const quantity = document.createElement("td");
        quantity.textContent = item.reference_quantity;

        const price = document.createElement("td");
        price.className = "market-price";

        price.textContent = item.stack_price === null
            ? "No recent trades"
            : `${formatNumber(item.stack_price, 4)} GN`;

        const change = document.createElement("td");

        change.textContent = formatPriceChange(
            item.price_change_7d
        );

        change.className =
            item.price_change_7d > 0 ? "positive" :
            item.price_change_7d < 0 ? "negative" :
            "neutral";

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

        name.textContent = `${index + 1}. ${item.name}`;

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

function initializeApp() {

    console.log("NCME application initialized.");

    initializeTabs();
initializeMarketSearch();
initializePriceHistory();

    loadMarketData();

    setInterval(
        loadMarketData,
        CONFIG.refreshInterval
    );
}

document.addEventListener(
    "DOMContentLoaded",
    initializeApp
);
