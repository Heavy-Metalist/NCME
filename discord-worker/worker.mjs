// Stateless Discord interaction endpoint. Only the local publisher writes public messages.
const MARKET = "https://heavy-metalist.github.io/NCME/data/market.json";
const MAX_INTERACTION = 256 * 1024;
const MAX_MARKET = 4 * 1024 * 1024;
const encoder = new TextEncoder();
const buttons = [
    ["ncme:history", "Price History", s => `${s.historical_points} daily price records available.`],
    ["ncme:items", "All Commodities", s => `${s.registered_items} registered commodities.`],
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
const CLOSE = "ncme:session:close";
const privateId = id => `ncme:session:${id.slice("ncme:".length)}`;

function sessionReply(content, selected, update) {
    const controls = buttons.map(([id, label]) => ({
        type: 2, style: id === selected ? 1 : 2, custom_id: privateId(id), label
    }));
    controls.push({ type: 2, style: 4, custom_id: CLOSE, label: "Close Session" });

    const data = { content, components: [{ type: 1, components: controls }], allowed_mentions: { parse: [] } };
    // UPDATE_MESSAGE inherits the source message's visibility.
    if (!update) data.flags = EPHEMERAL;
    return Response.json({ type: update ? 7 : 4, data });
}

async function handleButton(interaction) {
    const { message, data, member } = interaction;
    const flags = message.flags ?? 0;
    if (!Number.isSafeInteger(flags) || flags < 0) return reject(400);
    const update = (flags & EPHEMERAL) !== 0;

    // Only signed ephemeral source messages can reach either type 7 response.
    // Discord scopes them to one viewer. Check origin metadata when supplied.
    if (update) {
        const owner = message.interaction_metadata?.user?.id ?? message.interaction?.user?.id;
        if (owner !== undefined && owner !== member?.user?.id) return reject(403);
        if (data.custom_id === CLOSE) {
            return Response.json({
                type: 7,
                data: { content: "Session closed.", components: [], allowed_mentions: { parse: [] } }
            });
        }
    }

    const button = buttons.find(([id]) => (update ? privateId(id) : id) === data.custom_id);
    if (!button) return reject(400);
    const [id, label, describe] = button;
    let content;
    try {
        content = `**${label}**\n${describe(await marketSummary())}`;
    } catch {
        content = "Market data is temporarily unavailable. Please try again later.";
    }
    return sessionReply(content, id, update);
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

async function marketSummary() {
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
        return s;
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
        if (interaction?.type !== 3 || interaction.data?.component_type !== 2) return reject(400);
        if (interaction.application_id !== app || interaction.guild_id !== guild
            || interaction.channel_id !== channel || interaction.message?.author?.id !== app) {
            return reject(403);
        }
        return handleButton(interaction);
    }
};
