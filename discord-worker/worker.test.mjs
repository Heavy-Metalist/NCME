import test from "node:test";
import assert from "node:assert/strict";
import worker, { dashboard } from "./worker.mjs";
import { publish } from "./publish.mjs";

const keys = await crypto.subtle.generateKey("Ed25519", true, ["sign", "verify"]);
const hex = bytes => Buffer.from(bytes).toString("hex");
const env = {
    DISCORD_APPLICATION_ID: "100000000000000001",
    DISCORD_GUILD_ID: "100000000000000002",
    DISCORD_CHANNEL_ID: "100000000000000003",
    DISCORD_PUBLIC_KEY: hex(await crypto.subtle.exportKey("raw", keys.publicKey))
};
const { DISCORD_APPLICATION_ID: app, DISCORD_GUILD_ID: guild, DISCORD_CHANNEL_ID: channel } = env;
const interaction = {
    type: 3, application_id: app, channel_id: channel, guild_id: guild,
    message: { author: { id: app } },
    data: { component_type: 2, custom_id: "ncme:history" }
};
const market = {
    version: 1, currency: "GN", reference_quantity: 64,
    items: [{ name: "@everyone https://example.invalid" }],
    summary: { registered_items: 1, active_items_7d: 1, historical_points: 9 }
};

async function signed(payload, seconds = 0) {
    const timestamp = String(Math.floor(Date.now() / 1000) + seconds);
    const body = typeof payload === "string" ? payload : JSON.stringify(payload);
    const signature = await crypto.subtle.sign("Ed25519", keys.privateKey, Buffer.from(timestamp + body));
    return new Request("https://worker.invalid/interactions", {
        method: "POST", body,
        headers: { "X-Signature-Ed25519": hex(signature), "X-Signature-Timestamp": timestamp }
    });
}

const originalFetch = globalThis.fetch;
let calls;
test.beforeEach(() => {
    calls = [];
    globalThis.fetch = async (url, options) => {
        calls.push(url);
        return Response.json(market);
    };
});
test.afterEach(() => { globalThis.fetch = originalFetch; });

test("PING verifies exact bytes, whitespace and Unicode without a guild or market", async () => {
    const request = await signed(' { "type" : 1, "note": "☀" }\n');
    assert.deepEqual(await (await worker.fetch(request, env)).json(), { type: 1 });
    assert.equal((await worker.fetch(await signed({ type: 1, application_id: guild }), env)).status, 403);
    assert.deepEqual(calls, []);
});

test("reject missing, malformed, tampered, expired and future signatures", async () => {
    const ping = await signed({ type: 1 });
    const tampered = new Request(ping.url, { method: "POST", headers: ping.headers, body: '{"type":1} ' });
    const malformed = await signed(interaction);
    malformed.headers.set("X-Signature-Ed25519", "zz".repeat(64));
    const wrong = await signed(interaction);
    wrong.headers.set("X-Signature-Ed25519", "00".repeat(64));
    for (const request of [new Request(ping.url, {method: "POST"}), malformed, wrong, tampered,
                           await signed(interaction, -310), await signed(interaction, 60)]) {
        assert.equal((await worker.fetch(request, env)).status, 401);
    }
    assert.equal((await worker.fetch(await signed("{"), env)).status, 400);
    assert.deepEqual(calls, []);
});

test("only the configured app, channel, server and bot-authored message can use market buttons", async () => {
    for (const overrides of [{ guild_id: channel }, { guild_id: undefined }, { channel_id: app },
                             { application_id: guild }, { message: {author: {id: guild}} }]) {
        assert.equal((await worker.fetch(await signed({...interaction, ...overrides}), env)).status, 403);
    }
    for (const field of Object.keys(env)) {
        const response = await worker.fetch(await signed(interaction), {...env, [field]: "placeholder"});
        assert.equal(response.status, 503);
        assert.equal(await response.text(), "");
    }
    assert.deepEqual(calls, []);
});

test("no URL proxy, publication route, slash commands, unknown components or select menus", async () => {
    for (const path of ["/publish", "/interactions?url=https://example.invalid"]) {
        assert.equal((await worker.fetch(new Request("https://worker.invalid" + path), env)).status, 404);
    }
    assert.equal((await worker.fetch(new Request("https://worker.invalid/interactions"), env)).status, 405);
    for (const value of [{type: 2}, {type: 5}, null, {...interaction, data: {component_type: 3}},
                         {...interaction, data: {component_type: 2, custom_id: "https://example.invalid"}}]) {
        assert.equal((await worker.fetch(await signed(value), env)).status, 400);
    }
    assert.deepEqual(calls, []);
});

test("all permanent dashboard buttons return ephemeral, mention-free, URL-free summaries", async () => {
    const message = dashboard();
    assert.deepEqual(message.allowed_mentions, {parse: []});
    assert.equal(message.flags, undefined);
    const buttons = message.components[0].components;
    assert.deepEqual(buttons.map(b => b.label), ["Price History", "All Commodities", "Trending", "Trade Calculator"]);
    assert.equal(new Set(buttons.map(b => b.custom_id)).size, 4);
    for (const button of buttons) {
        assert.equal(button.type, 2);
        const request = await signed({...interaction, data: {component_type: 2, custom_id: button.custom_id}});
        const reply = await (await worker.fetch(request, env)).json();
        assert.equal(reply.type, 4);
        assert.equal(reply.data.flags, 64);
        assert.deepEqual(reply.data.allowed_mentions, {parse: []});
        assert.ok(reply.data.content.includes(button.label));
        assert.doesNotMatch(JSON.stringify([reply, message]), /https?:|@|github\.io/i);
        for (const value of Object.values(env)) assert.ok(!JSON.stringify(reply).includes(value));
    }
    assert.deepEqual(calls, Array(4).fill("https://heavy-metalist.github.io/NCME/data/market.json"));
});

test("Workers without fetch_redirect_error accept the published NCME v1 shape", async () => {
    const snapshot = {
        version: 1, currency: "GN", reference_quantity: 64,
        summary: { registered_items: 218, active_items_7d: 81, historical_points: 1023 },
        items: Array.from({ length: 218 }, () => ({}))
    };
    globalThis.fetch = async (url, init) => {
        // Node accepts redirect: "error" even when the Workers runtime does not.
        if (init.redirect !== "manual") throw new TypeError("Unsupported or unsafe redirect mode");
        calls.push(url);
        return Response.json(snapshot);
    };
    const expected = ["1023 daily", "218 registered", "81 commodities", "GN per 64"];
    for (const [index, button] of dashboard().components[0].components.entries()) {
        const request = await signed({...interaction, data: {component_type: 2, custom_id: button.custom_id}});
        const reply = await (await worker.fetch(request, env)).json();
        assert.ok(reply.data.content.includes(expected[index]));
        assert.equal(reply.data.flags, 64);
    }
    assert.deepEqual(calls, Array(4).fill("https://heavy-metalist.github.io/NCME/data/market.json"));
});

test("reject redirects even with a valid market body and never request Location", async () => {
    for (const status of [301, 302, 303, 307, 308]) {
        calls = [];
        globalThis.fetch = async (url, init) => {
            calls.push([url, init.redirect]);
            return Response.json(market, {status, headers: {Location: "https://example.invalid"}});
        };
        const reply = await (await worker.fetch(await signed(interaction), env)).json();
        assert.deepEqual(calls, [["https://heavy-metalist.github.io/NCME/data/market.json", "manual"]]);
        assert.equal(reply.data.flags, 64);
        assert.equal(reply.data.content, "Market data is temporarily unavailable. Please try again later.");
    }
});

test("unsafe or unavailable data only produces a private generic error", async () => {
    for (const respond of [
        () => { throw new Error("sensitive diagnostic"); },
        () => new Response(null, {status: 302, headers: {Location: "https://example.invalid"}}),
        () => new Response("sensitive diagnostic", {status: 503}),
        () => new Response("{"),
        () => Response.json(null),
        () => Response.json({...market, summary: {...market.summary, historical_points: "@everyone"}})
    ]) {
        let options;
        globalThis.fetch = async (_, init) => { options = init; return respond(); };
        const reply = await (await worker.fetch(await signed(interaction), env)).json();
        assert.equal(options.redirect, "manual");
        assert.ok(options.signal instanceof AbortSignal);
        assert.equal(reply.data.flags, 64);
        assert.deepEqual(reply.data.allowed_mentions, {parse: []});
        assert.equal(reply.data.content, "Market data is temporarily unavailable. Please try again later.");
    }
});

test("local publisher verifies target and creates or edits one permanent message", async () => {
    const id = "100000000000000004";
    const local = {...env, DISCORD_BOT_TOKEN: crypto.randomUUID()};
    let targetGuild = guild;
    let author = app;
    const writes = [];
    globalThis.fetch = async (url, init) => {
        assert.equal(init.redirect, "error");
        assert.ok(url.startsWith("https://discord.com/api/v10/"));
        if (url.endsWith("/users/@me")) return Response.json({id: app, bot: true});
        if (url.endsWith("/channels/" + channel)) return Response.json({id: channel, guild_id: targetGuild, type: 0});
        if (init.method === "GET") return Response.json({author: {id: author}, channel_id: channel});
        assert.deepEqual(JSON.parse(init.body), dashboard());
        writes.push([init.method, url]);
        return Response.json({});
    };
    await publish(local);
    await publish(local, id);
    author = guild;
    await assert.rejects(publish(local, id));
    targetGuild = channel;
    await assert.rejects(publish(local));
    await assert.rejects(publish(local, "https://example.invalid"));
    const base = "https://discord.com/api/v10/channels/" + channel + "/messages";
    assert.deepEqual(writes, [["POST", base], ["PATCH", base + "/" + id]]);
});

test("oversized signed requests are rejected without market access", async () => {
    const request = await signed({...interaction, padding: "x".repeat(256 * 1024)});
    assert.equal((await worker.fetch(request, env)).status, 401);
    assert.deepEqual(calls, []);
});

test("slow market download is aborted before Discord's acknowledgement deadline", async () => {
    let aborted = false;
    globalThis.fetch = (_, {signal}) => new Promise((resolve, reject) => {
        signal.addEventListener("abort", () => { aborted = true; reject(new Error()); });
    });
    const reply = await (await worker.fetch(await signed(interaction), env)).json();
    assert.ok(aborted);
    assert.equal(reply.data.flags, 64);
    assert.match(reply.data.content, /temporarily unavailable/);
});
