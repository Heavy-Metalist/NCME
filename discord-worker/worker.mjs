// Stateless Discord interaction endpoint. Only the local publisher writes public messages.
const MARKET = "https://heavy-metalist.github.io/NCME/data/market.json";
const MAX_INTERACTION = 256 * 1024;
const MAX_MARKET = 4 * 1024 * 1024;
const encoder = new TextEncoder();
const buttons = [
    ["ncme:history", "Price History"],
    ["ncme:items", "All Commodities"],
    ["ncme:trending", "Trending"],
    ["ncme:calculator", "Trade Calculator"]
];

export function dashboard() {
    return {
        content: "**NCME · New Constance Market Exchange**\nChoose a market tool. Only you can see your result.",
        allowed_mentions: { parse: [] },
        components: [{
            type: 1,
            components: buttons.map(([custom_id, label]) => ({ type: 2, style: 1, custom_id, label }))
        }]
    };
}

const EPHEMERAL = 64;
const MENU = "ncme:session:menu";
const ITEMS = "ncme:items";
const privateId = id => `ncme:session:${id.slice("ncme:".length)}`;
const row = components => ({ type: 1, components });
const control = (custom_id, label, active = false, disabled = false) => ({
    type: 2, custom_id, label, style: active ? 1 : 2, disabled
});

function messageData(embed, selected, rows) {
    const navigation = buttons.map(([id, label]) => control(privateId(id), label, id === selected));
    if (selected) navigation.push(control(MENU, "Main Menu"));
    return {
        content: "", embeds: [embed], attachments: [], allowed_mentions: { parse: [] },
        components: [...rows, row(navigation)]
    };
}

function sessionReply(view, selected, update, rows = []) {
    const title = buttons.find(([id]) => id === selected)?.[1] ?? "NCME";
    const data = messageData(typeof view === "string" ? card(title, view) : view, selected, rows);
    if (!update) data.flags = EPHEMERAL;
    return Response.json({ type: update ? 7 : 4, data });
}

const PAGE_SIZE = 10;
const periods = { "1": "1D", "7": "7D", "30": "30D" };
const checkerPeriods = { ...periods, "90": "90D", all: "ALL" };
const sides = { buy: "Buy", sell: "Sell" };
const sorts = { az: "A–Z", za: "Z–A", low: "Price ↑", high: "Price ↓" };
const defaults = { side: "buy", period: "30", sort: "az", page: 1, query: "" };
const unavailable = "Market data is temporarily unavailable. Please try again later.";

// Each button carries the current view, bounded well below Discord's 100-character limit.
function browserRows({ period, sort, page, query, side }, pages, options = checkerPeriods) {
    const id = action => `ncme:list:${action}:${period}:${side}:${sort}:${page}:${query}`;
    const choices = (options, prefix, selected) => row(Object.entries(options).map(
        ([key, label]) => control(id(prefix + key), label, key === selected)
    ));
    const paging = [
        control(id("first"), "First", false, page === 1),
        control(id("prev"), "Previous", false, page === 1),
        control(id("next"), "Next", false, page >= pages),
        control(id("last"), "Last", false, page >= pages)
    ];
    const direction = choices(sides, "side", side);
    direction.components.push(control(id("search"), "Search"));
    if (query) direction.components.push(control(id("clear"), "Clear Search"));
    return [choices(options, "period", period), choices(sorts, "sort", sort), row(paging), direction];
}

function searchModal(view) {
    return Response.json({
        type: 9,
        data: {
            custom_id: `ncme:find:${view.period}:${view.side}:${view.sort}`,
            title: "Search commodities",
            components: [{
                type: 18, label: "Commodity name (blank clears search)",
                component: {
                    type: 4, custom_id: "query", style: 1, required: false, max_length: 48,
                    ...(view.query && { value: view.query })
                }
            }]
        }
    });
}

function submitSearch(data) {
    const match = /^ncme:find:(1|7|30|90|all):(?:(buy|sell):)?(az|za|low|high)$/.exec(data.custom_id);
    const fields = data.components;
    if (!match || !Array.isArray(fields) || fields.length !== 1 || fields[0]?.type !== 18) return reject(400);
    const input = fields[0].component;
    if (input?.type !== 4 || input.custom_id !== "query" || typeof input.value !== "string"
        || input.value.length > 48) return reject(400);
    const [, period, side = "buy", sort] = match;
    const query = input.value.trim().toLowerCase();
    if (!/^[a-z0-9 '(),_-]*$/.test(query)) {
        return sessionReply("Search by commodity name without links or special formatting.",
            ITEMS, true, browserRows({ ...defaults, period, side, sort }, 1));
    }
    return browse({ period, side, sort, page: 1, query }, true);
}

function changeView(id) {
    const match = /^ncme:list:([a-z0-9]+):(1|7|30|90|all):(?:(buy|sell):)?(az|za|low|high):([1-9]\d{0,5}):([a-z0-9 '(),_-]{0,48})$/.exec(id);
    if (!match || id.length > 100) return reject(400);
    const [, action, period, side = "buy", sort, page, query] = match;
    const view = { period, side, sort, page: Number(page), query };
    if (action === "search") return searchModal(view);
    // Resolve the end against the freshly fetched, filtered catalogue.
    if (action === "last") view.last = true;
    else if (action === "prev" || action === "next") {
        view.page += action === "prev" ? -1 : 1;
        if (view.page < 1 || view.page > 999999) return reject(400);
    } else {
        view.page = 1;
        if (action === "first") return browse(view, true);
        if (action === "clear") view.query = "";
        else if (action === "sidebuy" || action === "sidesell") view.side = action.slice(4);
        else if (action.startsWith("period") && Object.hasOwn(checkerPeriods, action.slice(6))) view.period = action.slice(6);
        else if (action.startsWith("sort") && Object.hasOwn(sorts, action.slice(4))) view.sort = action.slice(4);
        else return reject(400);
    }
    return browse(view, true);
}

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

// Unicode hints for exact catalogue matches, never external image requests.
const symbols = new Map([
    ["apple", "🍎"], ["bread", "🍞"], ["carrot", "🥕"], ["potato", "🥔"],
    ["wheat", "🌾"], ["diamond", "💎"], ["oak_log", "🪵"], ["egg", "🥚"],
    ["book", "📕"], ["pumpkin", "🎃"], ["bone", "🦴"], ["honey_bottle", "🍯"]
].map(([key, symbol]) => ["minecraft:" + key, symbol + " "]));

function commodityList(market, view) {
    const values = market.period_valuations?.[view.period];
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error();
    const entries = market.items.map(item => {
        const name = safeName(item);
        const value = checkerQuote(market, item?.id, view.period, view.side);
        const price = positive(value?.stack_price) ? value.stack_price : null;
        const change = price !== null && Number.isFinite(value?.price_change) ? value.price_change : null;
        return { name, price, change, source: value.source, symbol: symbols.get(item.id) ?? "" };
    }).filter(item => item.name.toLowerCase().includes(view.query));

    entries.sort((a, b) => {
        if (view.sort === "low" || view.sort === "high") {
            if ((a.price === null) !== (b.price === null)) return a.price === null ? 1 : -1;
            if (a.price !== b.price) return (a.price - b.price) * (view.sort === "low" ? 1 : -1);
        }
        return a.name.localeCompare(b.name, "en") * (view.sort === "za" ? -1 : 1);
    });

    const pages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
    const page = view.last ? pages : Math.max(1, Math.min(view.page, pages));
    const start = (page - 1) * PAGE_SIZE;
    const fields = entries.slice(start, start + PAGE_SIZE).map(({ name, price, change, source, symbol }, i) =>
        field(`\`${String(start + i + 1).padStart(2, "0")}\`  ${symbol}${name}`,
            `**${denominations(price)}**  ·  ${percent(change)}  ·  ${source}`, false));
    const embed = card("All Commodities  /  " + checkerPeriods[view.period] + "  ·  " + sides[view.side],
        `**Page ${page}/${pages}**  ·  ${entries.length} results  ·  ${sorts[view.sort]}\n` +
        (fields.length ? `Showing ${start + 1}–${start + fields.length}  ·  Per 64 items  ·  Price change` : "No matching commodities."), fields, market);
    return { embed, rows: browserRows({ ...view, page }, pages, market.listing_averages ? checkerPeriods : periods) };
}

async function browse(view, update) {
    try {
        const { embed, rows } = commodityList(await fetchMarket(), view);
        return sessionReply(embed, ITEMS, update, rows);
    } catch {
        return sessionReply(unavailable, ITEMS, update, browserRows(view, view.page));
    }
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

const DAY = 86400000;
const HISTORY = "ncme:history";
const CALC = "ncme:calculator";
const TREND = "ncme:trending";
const categories = {
    most_traded: "Most Traded", rising_demand: "Rising Trading Volume",
    top_gainers: "Top Gainers", top_losers: "Top Losers"
};
const ranges = { ...periods, all: "ALL" };
const prices = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const positive = value => Number.isFinite(value) && value > 0;
const gn = value => positive(value)
    ? (value < 0.0001 ? value.toExponential(3) : prices.format(value)) + " GN" : "N/A";
const percent = value => Number.isFinite(value) ? `${value > 0 ? "+" : ""}${value.toFixed(2)}%` : "N/A";
const field = (name, value, inline = true) => ({ name, value, inline });
const safeName = item => typeof item?.name === "string" && /^[A-Za-z0-9 '(),-]{1,100}$/.test(item.name)
    ? item.name : "Unknown commodity";

function card(title, description, fields = [], market) {
    const embed = { color: 0xd9b76e, title, description, fields,
        author: { name: "NCME   •   New Constance Market Exchange" } };
    if (Number.isSafeInteger(market?.generated) && market.generated > 0 && market.generated < 1e13) {
        embed.timestamp = new Date(market.generated).toISOString();
        embed.footer = { text: market.version === 2
            ? (market.listing_averages ? "Source snapshot" : "VWAP · Source snapshot")
            : "Legacy median · Source snapshot" };
        embed.description += "\n-# Updated <t:" + Math.floor(market.generated / 1000) + ":R>";
    }
    return embed;
}

async function trending(category, update) {
    const tabs = Object.entries(categories).map(([key, label]) =>
        control("ncme:trend:" + key, label, key === category));
    const rows = [row(tabs.slice(0, 2)), row(tabs.slice(2))];
    try {
        const market = await fetchMarket();
        const entries = market.trends?.[category];
        if (!Array.isArray(entries)) throw new Error();
        const fields = entries.slice(0, 10).map((item, index) => {
            const metric = category === "most_traded"
                ? (Number.isSafeInteger(item.transactions_7d) ? prices.format(item.transactions_7d) + " trades" : "N/A")
                : category === "rising_demand" ? percent(item.volume_change_7d) + " volume"
                    : percent(item.price_change_7d) + " price";
            return field(`${index < 3 ? ["🥇", "🥈", "🥉"][index] + " " : ""}${index + 1}.  ${safeName(item)}`, `**${metric}**  ·  ${denominations(item.stack_price)} / 64`, false);
        });
        return sessionReply(card("Trending  /  " + categories[category],
            fields.length ? "**7D**  ·  Completed sales compared with the previous seven days." : "No qualifying commodities this week.",
            fields, market), TREND, update, rows);
    } catch {
        return sessionReply(unavailable, TREND, update, rows);
    }
}

// Stable short references keep long custom IDs out of components. Reject ambiguous matches.
function itemKey(item) {
    let hash = 2166136261;
    for (const char of item.id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
    return (hash >>> 0).toString(16).padStart(8, "0");
}

function toolModal(id, quantity) {
    return Response.json({ type: 9, data: {
        title: quantity ? "Trade quantity" : "Find a commodity",
        custom_id: id,
        components: [{ type: 18, label: quantity ? "Whole items (1 to 1,000,000,000)" : "Name or part of a name",
            component: { type: 4, style: 1, custom_id: quantity ? "quantity" : "query",
                required: true, max_length: quantity ? 10 : 48 } }]
    } });
}

const toolId = tool => tool === "h" ? HISTORY : CALC;
const toolName = tool => tool === "h" ? "Price History" : "Trade Calculator";
const searchButton = (tool, setting) => control(`ncme:lookup:${tool}:${setting}`, "Search commodity");

async function matches(tool, setting, query, page) {
    const rows = [row([searchButton(tool, setting)])];
    try {
        const market = await fetchMarket();
        const results = market.items.filter(item => safeName(item).toLowerCase().includes(query));
        const pages = Math.max(1, Math.ceil(results.length / 25));
        page = Math.min(page, pages);
        if (results.length) {
            rows.unshift(row([{
                type: 3, custom_id: `ncme:pick:${tool}:${setting}`, placeholder: "Choose a commodity",
                options: results.slice((page - 1) * 25, page * 25).map(item =>
                    ({ label: safeName(item), value: itemKey(item) }))
            }]));
        }
        if (pages > 1) {
            const id = n => `ncme:matches:${tool}:${setting}:${n}:${query}`;
            rows.at(-1).components.push(control(id(page - 1), "Previous", false, page === 1),
                control(id(page + 1), "Next", false, page === pages));
        }
        return sessionReply(card(toolName(tool), results.length
            ? `${results.length} matches  ·  Page ${page}/${pages}` : "No matching commodities. Try another name.", [], market),
            toolId(tool), true, rows);
    } catch {
        return sessionReply(unavailable, toolId(tool), true, rows);
    }
}

function detail(value) {
    return positive(value) ? denominations(value, true) + " · " + gn(value) : "N/A";
}

function calculate(item, setting, market, update) {
    // Pre-v2 private controls carried only the quantity and showed a seven-day quote.
    const [amount, selection = "7"] = setting.split("p");
    const side = selection.endsWith("s") ? "sell" : "buy";
    const period = selection.replace(/s$/, "");
    const suffix = side === "sell" ? "s" : "";
    const quantity = Number(amount);
    const key = itemKey(item);
    const rows = [
        row(Object.entries(market.listing_averages ? checkerPeriods : periods).map(([days, label]) =>
            control(`ncme:amount:${key}:${quantity}p${days}${suffix}`, label, days === period))),
        row([64, 128, 256, 512, 1728].map(n =>
            control(`ncme:qty:${key}:${n}p${selection}`, prices.format(n), n === quantity))),
        row([searchButton("c", setting), control(`ncme:custom:${key}:${selection}`, "Custom quantity"),
            control(`ncme:buy:${key}:${quantity}p${period}`, "Buy", side === "buy"),
            control(`ncme:sell:${key}:${quantity}p${period}`, "Sell", side === "sell")])
    ];
    const quote = checkerQuote(market, item.id, period, side);
    const total = quote?.unit_price * quantity;
    const valid = positive(quote?.unit_price);
    const safe = Number.isSafeInteger(paymentCoins(total));
    const fields = [
        field(checkerPeriods[period] + " per 64", detail(quote?.stack_price)),
        field("Quantity", prices.format(quantity)),
        field("Estimated total", valid && safe ? gn(total) : "N/A")
    ];
    let note = `${symbols.get(item.id) ?? ""}**${safeName(item)}**\n${sides[side]}  ·  ${checkerPeriods[period]}  ·  ${quote.source}`;
    if (!valid) note += "  ·  No recent trades";
    else if (!safe) note += "  ·  Trade exceeds calculation limits";
    else {
        fields.push(field("🪙  Gold payment  ·  rounded up to a coin", denominations(total, true), false));
        fields.push(field("If paying only in nuggets", gn(Math.ceil(paymentCoins(total) / 9)), false));
    }
    return sessionReply(card("Trade Calculator", note, fields, market), CALC, update, rows);
}

function historyView(item, range, market) {
    const last = Math.floor(market.generated / DAY);
    if (!Number.isSafeInteger(last) || last < 1 || last > 100000) throw new Error();
    const records = market.history?.[item.id] ?? [];
    const points = [];
    for (const record of records) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(record?.date)) throw new Error();
        const day = Date.parse(record.date) / DAY;
        if (!Number.isInteger(day) || new Date(day * DAY).toISOString().slice(0, 10) !== record.date
            || day > last || day < 1 || !positive(record.price) || record.price < 1e-30 || record.price > 1e20) throw new Error();
        if (range === "all" || day > last - Number(range)) points.push({ ...record, day });
    }
    points.sort((a, b) => a.day - b.day);
    if (points.some((p, i) => i && p.day === points[i - 1].day)) throw new Error();
    const first = range === "all" ? points[0]?.day : last - Number(range) + 1;
    const key = itemKey(item);
    const rows = [row(Object.entries(ranges).map(([r, label]) =>
        control(`ncme:range:${key}:${r}`, label, r === range))), row([searchButton("h", range)])];
    const period = range === "all" ? "30" : range;
    const quote = market.period_valuations?.[period]?.[item.id];
    const fields = [field("Current " + periods[period] + " / 64", detail(quote?.stack_price), false)];
    if (range !== "all") {
        const change = market.period_valuations?.[range]?.[item.id]?.price_change;
        fields.push(field(ranges[range] + " change", percent(change)));
    }
    if (points.length) {
        const highs = points.map(p => p.high).filter(positive);
        const lows = points.map(p => p.low).filter(positive);
        fields.push(field("Range high", highs.length === points.length ? detail(Math.max(...highs)) : "N/A"),
            field("Range low", lows.length === points.length ? detail(Math.min(...lows)) : "N/A"));
    }
    const note = points.length
        ? `${points.length} daily observation${points.length === 1 ? "" : "s"}  ·  Completed sales  ·  GN per 64  ·  UTC`
        : "No trades in this range.";
    const embed = card("Price History  /  " + ranges[range], `${symbols.get(item.id) ?? ""}**${safeName(item)}**\n${note}`, fields, market);
    return { embed, rows, points, first, last };
}

// Discord's interaction webhook accepts multipart edits of the original deferred
// reply. Never forward the token to the market host, follow redirects or log URLs.
async function editOriginal(url, body, json) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5000);
    try {
        const response = await fetch(url, {
            method: "PATCH", redirect: "manual", signal: controller.signal,
            headers: json ? { "Content-Type": "application/json" } : {}, body
        });
        if (!response.ok || response.redirected) throw new Error();
    } finally {
        clearTimeout(timeout);
    }
}

async function sendChart(interaction, view) {
    const { embed, rows, points, first, last } = view;
    const url = `https://discord.com/api/v10/webhooks/${interaction.application_id}/${interaction.token}/messages/@original`;
    const data = messageData(embed, HISTORY, rows);
    // Allow the inline defer acknowledgement to reach Discord before editing.
    const ready = new Promise(resolve => setTimeout(resolve, 250));
    try {
        const image = await chartPNG(points, first, last);
        await ready;
        const filename = `ncme-${interaction.id}.png`;
        const form = new FormData();
        form.set("payload_json", JSON.stringify({
            ...data, embeds: [{ ...embed, image: { url: "attachment://" + filename } }],
            attachments: [{ id: 0, filename, description: "Daily market price in GN per 64 items (UTC)" }]
        }));
        form.set("files[0]", image, filename);
        await editOriginal(url, form, false);
    } catch {
        await ready;
        embed.description += "\nChart unavailable. Select a range to retry.";
        await editOriginal(url, JSON.stringify(data), true).catch(() => {});
    }
}

async function showTool(interaction, ctx, update, tool, setting, key) {
    try {
        const market = await fetchMarket();
        let item;
        if (key) {
            const found = market.items.filter(entry => itemKey(entry) === key);
            if (found.length === 1) item = found[0];
        } else if (tool === "h") {
            item = market.items.reduce((a, b) => b.transactions_7d > a.transactions_7d ? b : a);
        } else {
            item = market.items.find(entry => entry.id === "minecraft:iron_ingot") ?? market.items[0];
        }
        if (!item) return sessionReply("Commodity unavailable. Search again.", toolId(tool), update,
            [row([searchButton(tool, setting)])]);
        if (tool === "c") return calculate(item, setting, market, update);
        const view = historyView(item, setting, market);
        if (!view.points.length) return sessionReply(view.embed, HISTORY, update, view.rows);
        if (!validId(interaction.id) || typeof interaction.token !== "string"
            || !/^[A-Za-z0-9._-]{10,512}$/.test(interaction.token) || !ctx?.waitUntil) return reject(400);
        ctx.waitUntil(sendChart(interaction, view));
        return Response.json(update ? {type: 6} : {type: 5, data: {flags: EPHEMERAL}});
    } catch {
        return sessionReply(unavailable, toolId(tool), update, [row([searchButton(tool, setting)])]);
    }
}

function validSetting(tool, value) {
    return tool === "h" ? Object.hasOwn(ranges, value)
        : /^[1-9]\d{0,9}(?:p(?:1|7|30|90|all)s?)?$/.test(value) && Number(value.split("p")[0]) <= 1_000_000_000;
}

function toolAction(interaction, ctx) {
    const data = interaction.data;
    const id = data.custom_id;
    const select = /^ncme:pick:([hc]):([a-z0-9]+)$/.exec(id);
    if (data.component_type === 3 && interaction.type === 3) {
        if (!select || !validSetting(select[1], select[2]) || !Array.isArray(data.values)
            || data.values.length !== 1 || typeof data.values[0] !== "string"
            || !/^[0-9a-f]{8}$/.test(data.values[0])) return reject(400);
        return showTool(interaction, ctx, true, select[1], select[2], data.values[0]);
    }

    const lookup = /^ncme:lookup:([hc]):([a-z0-9]+)$/.exec(id);
    const custom = /^ncme:custom:([0-9a-f]{8})(?::((?:1|7|30|90|all)s?))?$/.exec(id);
    if (lookup && !validSetting(lookup[1], lookup[2])) return reject(400);
    if (interaction.type === 5) {
        if (id.startsWith("ncme:find:")) return submitSearch(data);
        if (!lookup && !custom) return reject(400);
        const fields = data.components;
        if (!Array.isArray(fields) || fields.length !== 1 || fields[0]?.type !== 18) return reject(400);
        const input = fields[0].component;
        if (input?.type !== 4 || input.custom_id !== (custom ? "quantity" : "query")
            || typeof input.value !== "string" || input.value.length > (custom ? 10 : 48)) return reject(400);
        const value = input.value.trim().toLowerCase();
        if (custom) {
            if (value.includes("p") || !validSetting("c", value)) return sessionReply("Enter a whole quantity from 1 to 1,000,000,000.",
                CALC, true, [row([control(id, "Custom quantity")])]);
            return showTool(interaction, ctx, true, "c", value + "p" + (custom[2] ?? "7"), custom[1]);
        }
        if (!/^[a-z0-9 '(),_-]+$/.test(value)) return sessionReply("Enter a commodity name.",
            toolId(lookup[1]), true, [row([searchButton(lookup[1], lookup[2])])]);
        return matches(lookup[1], lookup[2], value, 1);
    }
    if (lookup || custom) return toolModal(id, Boolean(custom));
    const page = /^ncme:matches:([hc]):([a-z0-9]+):([1-9]\d{0,4}):([a-z0-9 '(),_-]{1,48})$/.exec(id);
    if (page && validSetting(page[1], page[2])) return matches(page[1], page[2], page[4], Number(page[3]));
    const range = /^ncme:range:([0-9a-f]{8}):(1|7|30|all)$/.exec(id);
    if (range) return showTool(interaction, ctx, true, "h", range[2], range[1]);
    const direction = /^ncme:(buy|sell):([0-9a-f]{8}):([0-9]+p(?:1|7|30|90|all))$/.exec(id);
    if (direction && validSetting("c", direction[3])) {
        const setting = direction[3] + (direction[1] === "sell" ? "s" : "");
        return showTool(interaction, ctx, true, "c", setting, direction[2]);
    }
    const amount = /^ncme:amount:([0-9a-f]{8}):([0-9]+p[a-z0-9]+)$/.exec(id);
    if (amount && validSetting("c", amount[2])) return showTool(interaction, ctx, true, "c", amount[2], amount[1]);
    const qty = /^ncme:qty:([0-9a-f]{8}):((?:64|128|256|512|1728)(?:p(?:1|7|30|90|all)s?)?)$/.exec(id);
    if (qty) return showTool(interaction, ctx, true, "c", qty[2], qty[1]);
    const category = /^ncme:trend:([a-z_]+)$/.exec(id);
    if (category && Object.hasOwn(categories, category[1])) return trending(category[1], true);
    return reject(400);
}

function handleInteraction(interaction, ctx) {
    const { message, data, member } = interaction;
    const flags = message.flags ?? 0;
    if (!Number.isSafeInteger(flags) || flags < 0 || flags > 0xffffffff || typeof data?.custom_id !== "string"
        || data.custom_id.length > 100) return reject(400);
    const update = (flags & EPHEMERAL) !== 0;
    if (update) {
        // Discord may omit owner metadata. Check every supplied representation.
        for (const meta of [message.interaction_metadata, message.interaction]) {
            if (meta !== undefined && meta?.user?.id !== member.user.id) return reject(403);
        }
        if (interaction.type === 5 || data.component_type === 3) return toolAction(interaction, ctx);
        if (data.custom_id === MENU) return sessionReply(card("Welcome to NCME",
            "*Market intelligence, not market decisions.*\nChoose a tool for your private session.", [
                field("Price History", "Explore daily prices and trading ranges."),
                field("All Commodities", "Search and compare Buy and Sell quotes."),
                field("Trending", "Review weekly activity and price changes.", false),
                field("Trade Calculator", "Estimate payment for a custom quantity.", false)
            ]), null, true);
        if (data.custom_id.startsWith("ncme:list:")) return changeView(data.custom_id);
        if (!data.custom_id.startsWith("ncme:session:")) return toolAction(interaction, ctx);
    } else if (interaction.type !== 3 || data.component_type !== 2) {
        return reject(400);
    }

    const button = buttons.find(([id]) => (update ? privateId(id) : id) === data.custom_id);
    if (!button) return reject(400);
    switch (button[0]) {
        case ITEMS: return browse(defaults, update);
        case TREND: return trending("most_traded", update);
        case CALC: return showTool(interaction, ctx, update, "c", "64p30");
        case HISTORY: return showTool(interaction, ctx, update, "h", "30");
    }
}

function reject(status) {
    return new Response(null, { status });
}

export function validId(value) {
    return typeof value === "string" && /^[1-9]\d{16,19}$/.test(value);
}

function hexBytes(hex) {
    return Uint8Array.from(hex.match(/../g), pair => parseInt(pair, 16));
}

// Limit streamed bodies too, including responses without Content-Length.
async function readBytes(message, limit) {
    const reader = message.body.getReader();
    const chunks = [];
    let length = 0;
    while (true) {
        const { value, done } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > limit) {
            await reader.cancel();
            throw new RangeError();
        }
        chunks.push(value);
    }
    const result = new Uint8Array(length);
    let offset = 0;
    for (const chunk of chunks) {
        result.set(chunk, offset);
        offset += chunk.length;
    }
    return result;
}

function parseJSON(bytes) {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(bytes));
}

async function verifiedBody(request, keyHex) {
    const timestamp = request.headers.get("X-Signature-Timestamp");
    const signature = request.headers.get("X-Signature-Ed25519");
    if (!/^\d{10}$/.test(timestamp) || !/^[\da-f]{128}$/i.test(signature)) return null;

    // Discord signs the ASCII timestamp immediately followed by the unmodified bytes.
    const raw = await readBytes(request, MAX_INTERACTION);
    const age = Math.floor(Date.now() / 1000) - Number(timestamp);
    if (age > 300 || age < -30) return null;
    const prefix = encoder.encode(timestamp);
    const signed = new Uint8Array(prefix.length + raw.length);
    signed.set(prefix);
    signed.set(raw, prefix.length);
    const key = await crypto.subtle.importKey("raw", hexBytes(keyHex), "Ed25519", false, ["verify"]);
    return await crypto.subtle.verify("Ed25519", key, hexBytes(signature), signed) ? raw : null;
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

async function fetchMarket() {
    // Leave time for Discord's three-second acknowledgement deadline.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
        // Workers can reject "error" before fetching. "manual" never follows
        // Location, and the success check below rejects every 3xx response.
        const response = await fetch(MARKET, { cache: "no-store", redirect: "manual", signal: controller.signal });
        if (!response.ok || response.redirected) throw new Error();
        const data = parseJSON(await readBytes(response, MAX_MARKET));
        if (data?.version === 2) {
            validateV2(data);
            return data;
        }
        const s = data?.summary;
        const counts = [s?.registered_items, s?.active_items_7d, s?.historical_points];
        // Sales-only legacy v1 has no listing quotes or period turnover.
        const supported = data?.version === 1 && data.listing_averages === undefined
            && Number.isSafeInteger(data.generated) && data.generated > 0 && data.generated <= Date.now() + 300000;
        if (!supported || data.currency !== "GN" || data.reference_quantity !== 64
            || !counts.every(value => Number.isSafeInteger(value) && value >= 0)
            || !Array.isArray(data.items) || !data.items.length || s.registered_items !== data.items.length
            || s.active_items_7d > s.registered_items
            || data.items.some(item => typeof item?.id !== "string" || !item.id || item.id.length > 512)
            || new Set(data.items.map(item => item.id)).size !== data.items.length) throw new Error();
        return data;
    } finally {
        clearTimeout(timer);
    }
}

export default {
    async fetch(request, env, ctx) {
        const url = new URL(request.url);
        if (url.pathname !== "/interactions" || url.search) return reject(404);
        if (request.method !== "POST") return reject(405);
        const { DISCORD_APPLICATION_ID: app, DISCORD_PUBLIC_KEY: key,
                DISCORD_GUILD_ID: guild, DISCORD_CHANNEL_ID: channel } = env;
        if (![app, guild, channel].every(validId) || typeof key !== "string"
            || !/^[\da-f]{64}$/i.test(key)) return reject(503);
        if (Number(request.headers.get("content-length")) > MAX_INTERACTION) return reject(413);

        let body;
        try {
            body = await verifiedBody(request, key);
        } catch {
            return reject(401);
        }
        if (!body) return reject(401);

        let interaction;
        try {
            interaction = parseJSON(body);
        } catch {
            return reject(400);
        }

        // Verification PINGs can omit guild, channel and application fields.
        if (interaction?.type === 1) {
            if (interaction.application_id !== undefined && interaction.application_id !== app) return reject(403);
            return Response.json({ type: 1 });
        }
        const isComponent = interaction?.type === 3 && [2, 3].includes(interaction.data?.component_type);
        const isModal = interaction?.type === 5 && typeof interaction.data?.custom_id === "string";
        if (!isComponent && !isModal) return reject(400);
        if (!validId(interaction.member?.user?.id) || interaction.application_id !== app || interaction.guild_id !== guild
            || interaction.channel_id !== channel || interaction.message?.author?.id !== app) {
            return reject(403);
        }
        return handleInteraction(interaction, ctx);
    }
};

// Indexed PNG rasterizer. Byte 0 of each scanline selects the PNG "None" filter.
// Five columns per glyph, with the low bit at the top.
const glyphs = {
    "0":[62,65,65,65,62], "1":[0,66,127,64,0], "2":[98,81,73,73,70],
    "3":[34,65,73,73,54], "4":[24,20,18,127,16], "5":[39,69,69,69,57],
    "6":[62,73,73,73,50], "7":[1,113,9,5,3], "8":[54,73,73,73,54], "9":[38,73,73,73,62],
    ".":[0,96,96,0,0], "-":[8,8,8,8,8], "/":[32,16,8,4,2], "+":[8,8,62,8,8], " ":[0,0,0,0,0],
    G:[62,65,73,73,58], N:[127,4,8,16,127], D:[127,65,65,34,28], A:[126,9,9,9,126],
    T:[1,1,127,1,1], E:[127,73,73,73,65], U:[63,64,64,64,63], C:[62,65,65,65,34],
    e:[56,84,84,84,24]
};

function uint32(value) {
    return Uint8Array.of(value >>> 24, value >>> 16, value >>> 8, value);
}

function pngChunk(type, bytes) {
    const body = new Uint8Array(4 + bytes.length);
    body.set(encoder.encode(type));
    body.set(bytes, 4);
    let crc = -1;
    for (const byte of body) {
        crc ^= byte;
        for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ ((crc & 1) ? 0xedb88320 : 0);
    }
    return [uint32(bytes.length), body, uint32(~crc)];
}

async function chartPNG(points, first, last) {
    const width = 1280, height = 600;
    const left = 214, right = 1150, top = 86, bottom = 504;
    const pixels = new Uint8Array((width + 1) * height);
    function rect(x, y, w, h, color) {
        x = Math.round(x);
        y = Math.round(y);
        for (let i = 0; i < h; i++) {
            const offset = (y + i) * (width + 1) + x + 1;
            pixels.fill(color, offset, offset + w);
        }
    }
    function text(label, x, y, align = 0, color = 2, scale = 2) {
        x -= label.length * 6 * scale * align;
        for (const char of label) {
            for (const column of glyphs[char]) {
                for (let bit = 0; bit < 7; bit++) {
                    if (column & (1 << bit)) rect(x, y + bit * scale, scale, scale, color);
                }
                x += scale;
            }
            x += scale;
        }
    }

    let low = Infinity, high = 0;
    for (const point of points) {
        low = Math.min(low, point.price);
        high = Math.max(high, point.price);
    }
    const pad = (high - low || high) * 0.1;
    low = Math.max(0, low - pad);
    high += pad;
    const x = day => last === first ? (left + right) / 2 : left + (day - first) / (last - first) * (right - left);
    const y = price => bottom - (price - low) / (high - low) * (bottom - top);
    text("GN / 64", left, 22, 0, 3, 4);
    text("DATE UTC", right, 22, 1, 2, 4);
    // Display precision follows tick spacing. Keep the plot coordinates unrounded.
    const spacing = (high - low) / 4;
    const decimals = Math.max(0, 1 - Math.floor(Math.log10(spacing)));
    for (let i = 0; i <= 4; i++) {
        const value = low + spacing * i;
        const compact = decimals <= 6 ? value.toFixed(decimals) : String(Number(value.toPrecision(6)));
        const label = compact.length > 10 ? value.toExponential(3) : compact;
        const size = label.length > 8 ? 3 : 4;
        text(label, left - 18, y(value) - 3 * size, 1, 2, size);
        rect(left, y(value), right - left, 2, 1);
    }
    const sameYear = new Date(first * DAY).getUTCFullYear() === new Date(last * DAY).getUTCFullYear();
    // Round ticks to real dates, keeping at least one full label between centers.
    let intervals = Math.min(4, last - first);
    while (intervals > 1 && x(first + Math.floor((last - first) / intervals)) - left < (sameYear ? 165 : 210)) intervals--;
    for (let i = 0; i <= intervals; i++) {
        const day = first + Math.round((last - first) * i / (intervals || 1));
        for (let line = top; line < bottom; line += 14) rect(x(day), line, 2, 7, 1);
        const date = new Date(day * DAY).toISOString().slice(0, 10);
        text(sameYear ? date.slice(5) : date, x(day), bottom + 32, 0.5, 2, sameYear ? 4 : 3);
    }
    // A missing UTC day breaks the line. A single observed day is a single point.
    let prev;
    for (const point of points) {
        const px = x(point.day), py = y(point.price);
        if (prev && point.day === prev.day + 1) {
            const dx = px - prev.x, dy = py - prev.y;
            const steps = Math.ceil(Math.max(dx, Math.abs(dy)));
            for (let k = 0; k < steps; k++) {
                rect(prev.x + dx * k / steps - 3, prev.y + dy * k / steps - 3, 6, 6, 3);
            }
        }
        const radius = points.length > 40 ? 3 : 7;
        for (let offset = -radius; offset <= radius; offset++) {
            const half = Math.round(Math.sqrt(radius ** 2 - offset ** 2));
            rect(px - half, py + offset, 2 * half + 1, 1, 3);
        }
        prev = { x: px, y: py, day: point.day };
    }

    // Highlight the last observed trade day, even when the range ends with gaps.
    for (const [radius, color] of [[11, 3], [6, 0]]) {
        for (let dy = -radius; dy <= radius; dy++) {
            const dx = Math.round(Math.sqrt(radius ** 2 - dy ** 2));
            rect(prev.x - dx, prev.y + dy, 2 * dx + 1, 1, color);
        }
    }

    const compressed = new Blob([pixels]).stream().pipeThrough(new CompressionStream("deflate"));
    const bytes = new Uint8Array(await new Response(compressed).arrayBuffer());
    const palette = Uint8Array.of(17,23,32, 48,63,81, 229,231,235, 217,183,110);
    return new Blob([
        Uint8Array.of(137,80,78,71,13,10,26,10),
        ...pngChunk("IHDR", Uint8Array.of(...uint32(width), ...uint32(height), 8,3,0,0,0)),
        ...pngChunk("PLTE", palette), ...pngChunk("IDAT", bytes), ...pngChunk("IEND", new Uint8Array())
    ], { type: "image/png" });
}
