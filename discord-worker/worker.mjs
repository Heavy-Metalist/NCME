// Stateless Discord interaction endpoint. Only the local publisher writes public messages.
const MARKET = "https://heavy-metalist.github.io/NCME/data/market.json";
const MAX_INTERACTION = 256 * 1024;
const MAX_MARKET = 4 * 1024 * 1024;
const encoder = new TextEncoder();
const buttons = [
    ["ncme:history", "Price History", s => `${s.historical_points} daily price records available.`],
    ["ncme:items", "All Commodities"],
    ["ncme:trending", "Trending", s => `${s.active_items_7d} commodities traded in the last seven days.`],
    ["ncme:calculator", "Trade Calculator", () => "Prices use GN per 64 items. Quantity entry is coming in the next phase."]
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

function sessionReply(content, selected, update, rows = []) {
    const navigation = buttons.map(([id, label]) => control(privateId(id), label, id === selected));
    if (selected) navigation.push(control(MENU, "Main Menu"));
    const data = { content, components: [...rows, row(navigation)], allowed_mentions: { parse: [] } };
    if (!update) data.flags = EPHEMERAL;
    return Response.json({ type: update ? 7 : 4, data });
}

const PAGE_SIZE = 10;
const periods = { "1": "1D", "7": "7D", "30": "1M" };
const sorts = { az: "A–Z", za: "Z–A", low: "Price ↑", high: "Price ↓" };
const defaults = { period: "7", sort: "az", page: 1, query: "" };
const unavailable = "Market data is temporarily unavailable. Please try again later.";

// Each button carries the current view, bounded well below Discord's 100-character limit.
function browserRows({ period, sort, page, query }, pages) {
    const id = action => `ncme:list:${action}:${period}:${sort}:${page}:${query}`;
    const choices = (options, prefix, selected) => row(Object.entries(options).map(
        ([key, label]) => control(id(prefix + key), label, key === selected)
    ));
    const paging = [
        control(id("prev"), "Previous", false, page === 1),
        control(id("next"), "Next", false, page >= pages),
        control(id("search"), "Search")
    ];
    if (query) paging.push(control(id("clear"), "Clear Search"));
    return [choices(periods, "period", period), choices(sorts, "sort", sort), row(paging)];
}

function searchModal(view) {
    return Response.json({
        type: 9,
        data: {
            custom_id: `ncme:find:${view.period}:${view.sort}`,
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
    const match = /^ncme:find:(1|7|30):(az|za|low|high)$/.exec(data.custom_id);
    const fields = data.components;
    if (!match || !Array.isArray(fields) || fields.length !== 1 || fields[0]?.type !== 18) return reject(400);
    const input = fields[0].component;
    if (input?.type !== 4 || input.custom_id !== "query" || typeof input.value !== "string"
        || input.value.length > 48) return reject(400);
    const [, period, sort] = match;
    const query = input.value.trim().toLowerCase();
    if (!/^[a-z0-9 '(),_-]*$/.test(query)) {
        return sessionReply("Search by commodity name without links or special formatting.",
            ITEMS, true, browserRows({ ...defaults, period, sort }, 1));
    }
    return browse({ period, sort, page: 1, query }, true);
}

function changeView(id) {
    const match = /^ncme:list:([a-z0-9]+):(1|7|30):(az|za|low|high):([1-9]\d{0,5}):([a-z0-9 '(),_-]{0,48})$/.exec(id);
    if (!match || id.length > 100) return reject(400);
    const [, action, period, sort, page, query] = match;
    const view = { period, sort, page: Number(page), query };
    if (action === "search") return searchModal(view);
    if (action === "prev" || action === "next") {
        view.page += action === "prev" ? -1 : 1;
        if (view.page < 1 || view.page > 999999) return reject(400);
    } else {
        view.page = 1;
        if (action === "clear") view.query = "";
        else if (action.startsWith("period") && Object.hasOwn(periods, action.slice(6))) view.period = action.slice(6);
        else if (action.startsWith("sort") && Object.hasOwn(sorts, action.slice(4))) view.sort = action.slice(4);
        else return reject(400);
    }
    return browse(view, true);
}

function commodityList(market, view) {
    const values = market.period_valuations?.[view.period];
    if (!values || typeof values !== "object" || Array.isArray(values)) throw new Error();
    const entries = market.items.map(item => {
        // Only public commodity labels are displayed. Never render IDs, metadata or links.
        const name = typeof item?.name === "string" && /^[A-Za-z0-9 '(),-]{1,100}$/.test(item.name)
            ? item.name : "Unknown commodity";
        const value = typeof item?.id === "string" ? values[item.id] : null;
        const price = Number.isFinite(value?.stack_price) && value.stack_price > 0 ? value.stack_price : null;
        const change = price !== null && Number.isFinite(value?.price_change) ? value.price_change : null;
        return { name, price, change };
    }).filter(item => item.name.toLowerCase().includes(view.query));

    entries.sort((a, b) => {
        if (view.sort === "low" || view.sort === "high") {
            if ((a.price === null) !== (b.price === null)) return a.price === null ? 1 : -1;
            if (a.price !== b.price) return (a.price - b.price) * (view.sort === "low" ? 1 : -1);
        }
        return a.name.localeCompare(b.name, "en") * (view.sort === "za" ? -1 : 1);
    });

    const pages = Math.max(1, Math.ceil(entries.length / PAGE_SIZE));
    const page = Math.max(1, Math.min(view.page, pages));
    const start = (page - 1) * PAGE_SIZE;
    const lines = [
        `**All Commodities · ${periods[view.period]}** · Page ${page}/${pages} · ${entries.length} results`,
        "Commodity · GN per 64 items · Change"
    ];
    for (const { name, price, change } of entries.slice(start, start + PAGE_SIZE)) {
        const amount = price === null ? "N/A" : String(Number(price.toPrecision(8)));
        const delta = change === null ? "N/A" : `${change > 0 ? "+" : ""}${change.toFixed(2)}%`;
        lines.push(`**${name}** · ${amount} · ${delta}`);
    }
    if (!entries.length) lines.push("No matching commodities.");
    return { content: lines.join("\n"), rows: browserRows({ ...view, page }, pages) };
}

async function browse(view, update) {
    try {
        const { content, rows } = commodityList(await fetchMarket(), view);
        return sessionReply(content, ITEMS, update, rows);
    } catch {
        return sessionReply(unavailable, ITEMS, update, browserRows(view, view.page));
    }
}

async function handleInteraction(interaction) {
    const { message, data, member } = interaction;
    const flags = message.flags ?? 0;
    if (!Number.isSafeInteger(flags) || flags < 0 || typeof data?.custom_id !== "string") return reject(400);
    const update = (flags & EPHEMERAL) !== 0;

    // Only signed ephemeral source messages can reach a type 7 response or a modal.
    if (update) {
        const owner = message.interaction_metadata?.user?.id ?? message.interaction?.user?.id;
        if (owner !== undefined && owner !== member?.user?.id) return reject(403);
        if (interaction.type === 5) return submitSearch(data);
        if (data.custom_id === MENU) {
            return sessionReply("**Welcome to NCME**\nChoose a market tool to get started.", null, true);
        }
        if (data.custom_id.startsWith("ncme:list:")) return changeView(data.custom_id);
    } else if (interaction.type === 5) {
        return reject(400);
    }

    const button = buttons.find(([id]) => (update ? privateId(id) : id) === data.custom_id);
    if (!button) return reject(400);
    const [id, label, describe] = button;
    if (id === ITEMS) return browse(defaults, update);
    try {
        const market = await fetchMarket();
        return sessionReply(`**${label}**\n${describe(market.summary)}`, id, update);
    } catch {
        return sessionReply(unavailable, id, update);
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

async function fetchMarket() {
    // Leave time for Discord's three-second acknowledgement deadline.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 1500);
    try {
        // Workers can reject "error" before fetching. "manual" never follows
        // Location, and the success check below rejects every 3xx response.
        const response = await fetch(MARKET, { redirect: "manual", signal: controller.signal });
        if (!response.ok || response.redirected) throw new Error();
        const data = parseJSON(await readBytes(response, MAX_MARKET));
        const s = data?.summary;
        const counts = [s?.registered_items, s?.active_items_7d, s?.historical_points];
        if (data?.version !== 1 || data.currency !== "GN" || data.reference_quantity !== 64
            || !counts.every(value => Number.isSafeInteger(value) && value >= 0)
            || !Array.isArray(data.items) || !data.items.length || s.registered_items !== data.items.length
            || s.active_items_7d > s.registered_items) throw new Error();
        return data;
    } finally {
        clearTimeout(timer);
    }
}

export default {
    async fetch(request, env) {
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
        const isButton = interaction?.type === 3 && interaction.data?.component_type === 2;
        const isModal = interaction?.type === 5 && typeof interaction.data?.custom_id === "string";
        if (!isButton && !isModal) return reject(400);
        if (interaction.application_id !== app || interaction.guild_id !== guild
            || interaction.channel_id !== channel || interaction.message?.author?.id !== app) {
            return reject(403);
        }
        return handleInteraction(interaction);
    }
};
