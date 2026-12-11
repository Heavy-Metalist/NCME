
// =========================================
// NCME - NEW CONSTANCE MARKET EXCHANGE
// Application Engine
// =========================================

"use strict";

// =========================================
// 1. CONFIGURATION
// =========================================

const CONFIG = {
    apiUrl: "https://wiki.settlers-mc.org/data/market.json",
    refreshInterval: 60000,
    valuationDays: 7,
    defaultStackSize: 64,
    currency: "GN"
};

// =========================================
// 2. APPLICATION STATE
// =========================================

const state = {
    marketData: null,
    selectedItem: null,
    selectedRange: 7,
    chart: null,
    lastUpdated: null
};

// =========================================
// 3. TAB NAVIGATION
// =========================================

function initializeTabs() {
    const tabs = document.querySelectorAll(".tab");
    const sections = document.querySelectorAll(".tab-content");

    tabs.forEach(tab => {
        tab.addEventListener("click", () => {

            tabs.forEach(t => t.classList.remove("active"));

            sections.forEach(section => {
                section.classList.remove("active");
            });

            tab.classList.add("active");

            const target = document.getElementById(tab.dataset.tab);

            if (target) {
                target.classList.add("active");
            }
        });
    });
}

// =========================================
// 4. APPLICATION INITIALIZATION
// =========================================

function initializeApp() {
    console.log("NCME application initialized.");

    initializeTabs();

    document.getElementById("market-status").textContent =
        "Awaiting market connection";
}

document.addEventListener("DOMContentLoaded", initializeApp);
