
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

function initializeApp() {

    console.log("NCME application initialized.");

    initializeTabs();
initializeMarketSearch();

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
