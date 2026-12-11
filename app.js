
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

function initializeApp() {

    console.log("NCME application initialized.");

    initializeTabs();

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
