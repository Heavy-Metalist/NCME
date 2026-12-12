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
    items: [{ id: "a", name: "@everyone https://example.invalid" }],
    period_valuations: { "7": {} },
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
        items: Array.from({ length: 218 }, (_, i) => ({ id: String(i), name: "Item " + i })),
        period_valuations: { "7": {} }
    };
    globalThis.fetch = async (url, init) => {
        // Node accepts redirect: "error" even when the Workers runtime does not.
        if (init.redirect !== "manual") throw new TypeError("Unsupported or unsafe redirect mode");
        calls.push(url);
        return Response.json(snapshot);
    };
    const expected = ["1023 daily", "218 results", "81 commodities", "GN per 64"];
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

const alice = "200000000000000001";
const bob = "200000000000000002";

async function click(custom_id, user, message = {}) {
    const request = await signed({
        ...interaction,
        member: { user: { id: user } },
        message: { ...interaction.message, ...message },
        data: { component_type: 2, custom_id }
    });
    return worker.fetch(request, env);
}

function privateMessage(owner) {
    return { flags: 64, interaction_metadata: { user: { id: owner } } };
}

function controls(reply, selected) {
    assert.deepEqual(reply.data.allowed_mentions, { parse: [] });
    assert.equal(reply.data.components.length, selected === 1 ? 4 : 1);
    const row = reply.data.components.at(-1);
    assert.equal(row.type, 1);
    assert.deepEqual(row.components.map(button => button.label), [
        "Price History", "All Commodities", "Trending", "Trade Calculator", "Main Menu"
    ]);
    assert.deepEqual(row.components.map(button => button.style),
        [0, 1, 2, 3].map(i => i === selected ? 1 : 2).concat(2));
    assert.equal(new Set(row.components.map(button => button.custom_id)).size, 5);
    assert.ok(row.components.every(button => button.type === 2 && !button.disabled));
    return row.components.map(button => button.custom_id);
}

test("permanent controls create private sessions, then all five controls edit only that session", async () => {
    const publicButtons = dashboard().components[0].components;
    assert.deepEqual(publicButtons.map(b => b.custom_id),
        ["ncme:history", "ncme:items", "ncme:trending", "ncme:calculator"]);
    for (const [index, button] of publicButtons.entries()) {
        const reply = await (await click(button.custom_id, alice, {flags: 0})).json();
        assert.equal(reply.type, 4);
        assert.equal(reply.data.flags, 64);
        const ids = controls(reply, index);
        assert.ok(publicButtons.every(b => !ids.includes(b.custom_id)));
    }

    let reply = await (await click("ncme:history", alice)).json();
    let ids = controls(reply, 0);
    for (const index of [1, 2, 3, 0]) {
        reply = await (await click(ids[index], alice, privateMessage(alice))).json();
        assert.equal(reply.type, 7);
        assert.equal(reply.data.flags, undefined);
        assert.ok(reply.data.content.includes(publicButtons[index].label));
        ids = controls(reply, index);
    }
    const beforeMenu = calls.length;
    const menu = await (await click(ids[4], alice, privateMessage(alice))).json();
    assert.equal(menu.type, 7);
    assert.match(menu.data.content, /Welcome/);
    const choices = menu.data.components[0].components;
    assert.deepEqual(choices.map(b => b.custom_id), ids.slice(0, 4));
    assert.ok(choices.every(b => b.style === 2));
    assert.equal(calls.length, beforeMenu);
    controls(await (await click(choices[1].custom_id, alice, privateMessage(alice))).json(), 1);
});

test("private IDs cannot update the dashboard, even if a menu button is copied", async () => {
    const ids = controls(await (await click("ncme:items", alice)).json(), 1);
    calls = [];
    for (const id of ids) {
        for (const message of [{}, {flags: 0}, {flags: 4}, {flags: "64"}, {flags: -1}]) {
            assert.equal((await click(id, alice, message)).status, 400);
        }
    }
    assert.equal((await click("ncme:items", alice, privateMessage(alice))).status, 400);
    assert.equal((await click("ncme:session:other", alice, privateMessage(alice))).status, 400);
    assert.deepEqual(calls, []);
});

test("interleaved users navigate independently and cannot act on each other's message", async () => {
    const ids = controls(await (await click("ncme:history", alice)).json(), 0);
    controls(await (await click("ncme:trending", bob)).json(), 2);
    assert.equal((await click(ids[1], bob, privateMessage(alice))).status, 403);
    assert.equal((await click(ids[4], alice, privateMessage(bob))).status, 403);
    const legacy = {flags: 64, interaction: {user: {id: bob}}};
    assert.equal((await click(ids[4], alice, legacy)).status, 403);
    controls(await (await click(ids[3], bob, legacy)).json(), 3);
    await click(ids[4], bob, legacy);
    controls(await (await click(ids[1], alice, {...privateMessage(alice), flags: 68})).json(), 1);
});

test("an outage keeps private controls usable for retry and reset", async () => {
    const healthy = globalThis.fetch;
    globalThis.fetch = async () => { throw new Error("private diagnostic"); };
    const initial = await (await click("ncme:calculator", alice)).json();
    assert.equal(initial.type, 4);
    assert.equal(initial.data.flags, 64);
    const ids = controls(initial, 3);
    const message = privateMessage(alice);
    const outage = await (await click(ids[2], alice, message)).json();
    assert.equal(outage.type, 7);
    assert.match(outage.data.content, /temporarily unavailable/);
    assert.doesNotMatch(JSON.stringify(outage), /private diagnostic|https?:|@/);
    controls(outage, 2);
    globalThis.fetch = healthy;
    const retry = await (await click(ids[2], alice, message)).json();
    assert.equal(retry.type, 7);
    assert.match(retry.data.content, /commodities traded/);
    controls(retry, 2);
});

function fixture() {
    const items = Array.from({ length: 23 }, (_, i) => ({
        id: "id" + i, name: "Item " + String(i).padStart(2, "0"), stack_price: 9999,
        shop: "PrivateShop", link: "https://example.invalid"
    }));
    const periods = {};
    for (const days of ["1", "7", "30"]) {
        periods[days] = Object.fromEntries(items.map(({id}, i) => [id, {
            stack_price: i === 0 ? null : Number(days) * 100 - i,
            price_change: days === "30" ? null : i - 2
        }]));
    }
    const data = {...market, items: items.reverse(), period_valuations: periods,
        summary: {...market.summary, registered_items: items.length}};
    globalThis.fetch = async () => Response.json(data);
    return data;
}

function buttonId(reply, label) {
    const buttons = reply.data.components.flatMap(r => r.components);
    return buttons.find(button => button.label === label).custom_id;
}

function limits(reply) {
    assert.ok(reply.data.content.length <= 2000);
    assert.ok(reply.data.components.length <= 5);
    const ids = new Set();
    for (const row of reply.data.components) {
        assert.ok(row.components.length <= 5);
        for (const button of row.components) {
            assert.ok(button.custom_id.length <= 100 && button.label.length <= 80);
            assert.ok(!ids.has(button.custom_id));
            ids.add(button.custom_id);
        }
    }
    assert.doesNotMatch(JSON.stringify(reply), /PrivateShop|https?:|@everyone|9999 GN/);
    controls(reply, 1);
}

async function press(reply, label) {
    return (await click(buttonId(reply, label), alice, privateMessage(alice))).json();
}

async function submit(modal, value, overrides = {}) {
    return worker.fetch(await signed({
        ...interaction, type: 5, member: {user: {id: alice}},
        message: {...interaction.message, ...privateMessage(alice)},
        data: {custom_id: modal.data.custom_id, components: [
            {type: 18, component: {type: 4, custom_id: "query", value}}
        ]}, ...overrides
    }), env);
}

test("10 per page, boundaries, exact period values, changes and missing prices", async () => {
    fixture();
    let reply = await (await click("ncme:items", alice)).json();
    assert.equal(reply.type, 4);
    assert.equal(reply.data.flags, 64);
    limits(reply);
    assert.match(reply.data.content, /7D.*Page 1\/3/);
    assert.match(reply.data.content, /Item 00\*\* · N\/A · N\/A/);
    assert.match(reply.data.content, /Item 01\*\* · 699 · -1.00%/);
    assert.match(reply.data.content, /Item 03\*\* · 697 · \+1.00%/);
    assert.equal(reply.data.components[2].components[0].disabled, true);
    for (const [page, count] of [[1,10],[2,10],[3,3]]) {
        if (page > 1) reply = await press(reply, "Next");
        assert.ok(reply.data.content.includes("Page " + page + "/3"));
        assert.equal(reply.data.content.match(/Item \d+/g).length, count);
    }
    assert.equal(reply.data.components[2].components[1].disabled, true);
    reply = await press(reply, "Previous");
    assert.equal(reply.type, 7);
    assert.match(reply.data.content, /Page 2\/3/);
    reply = await press(reply, "1D");
    assert.match(reply.data.content, /Item 01\*\* · 99 · -1.00%/);
    reply = await press(reply, "1M");
    assert.match(reply.data.content, /Item 01\*\* · 2999 · N\/A/);
    reply = await press(reply, "7D");
    assert.match(reply.data.content, /Item 01\*\* · 699/);
});

test("numeric and alphabetical sorts in both directions, N/A last for either price order", async () => {
    fixture();
    let reply = await (await click("ncme:items", alice)).json();
    for (const [label, expected] of [["Z–A","22"], ["A–Z","00"], ["Price ↑","22"], ["Price ↓","01"]]) {
        reply = await press(reply, label);
        assert.equal(reply.data.content.match(/Item (\d+)/)[1], expected);
        if (label.startsWith("Price")) {
            const last = await press(await press(reply, "Next"), "Next");
            assert.match(last.data.content, /Item 00\*\* · N\/A · N\/A$/);
        }
    }
});

test("modal keeps sort and period across private search, paging, empty results and reset", async () => {
    fixture();
    let reply = await (await click("ncme:items", alice)).json();
    reply = await press(await press(reply, "1D"), "Price ↑");
    const modal = await press(reply, "Search");
    assert.equal(modal.type, 9);
    assert.equal(modal.data.components[0].component.custom_id, "query");
    reply = await (await submit(modal, "iTeM 1")).json();
    assert.equal(reply.type, 7);
    assert.match(reply.data.content, /1D.*10 results/);
    assert.match(reply.data.content, /Item 19\*\* · 81/);
    reply = await (await submit(modal, "item")).json();
    reply = await press(reply, "Next");
    assert.match(reply.data.content, /Page 2\/3/);
    assert.equal((await press(reply, "Search")).data.components[0].component.value, "item");
    reply = await (await submit(modal, "absent")).json();
    assert.match(reply.data.content, /No matching/);
    reply = await press(reply, "Clear Search");
    assert.match(reply.data.content, /23 results/);
    const menu = await press(reply, "Main Menu");
    assert.match((await press(menu, "All Commodities")).data.content, /7D.*Page 1/);
});

test("reject forged view state and unauthorized or malformed modal submissions", async () => {
    const reply = await (await click("ncme:items", alice)).json();
    const modal = await press(reply, "Search");
    calls = [];
    for (const id of ["ncme:list:next:2:az:1:", "ncme:list:next:7:az:0:",
        "ncme:list:next:7:az:1:https://example.invalid", "ncme:list:sortbad:7:az:1:", null]) {
        assert.equal((await click(id, alice, privateMessage(alice))).status, 400);
    }
    assert.equal((await click(buttonId(reply, "Search"), alice)).status, 400);
    for (const bad of [false, null, "x".repeat(49)]) assert.equal((await submit(modal, bad)).status, 400);
    for (const overrides of [{guild_id: channel}, {channel_id: guild}, {member: {user: {id: bob}}},
                             {message: {author: {id: bob}, flags: 64}}]) {
        assert.equal((await submit(modal, "test", overrides)).status, 403);
    }
    assert.equal((await submit(modal, "test", {message: interaction.message})).status, 400);
    assert.equal((await submit(modal, "", {data: {custom_id: modal.data.custom_id, components: []}})).status, 400);
    const invalid = await (await submit(modal, "https://example.invalid")).json();
    limits(invalid);
    assert.equal(invalid.type, 7);
    assert.deepEqual(calls, []);
});

test("long labels, invalid values and market failures retain safe private controls", async () => {
    const data = fixture();
    for (const item of data.items) item.name = "a".repeat(100);
    data.items[0].name = "@everyone https://example.invalid";
    for (const value of Object.values(data.period_valuations["7"])) {
        value.stack_price = "https://example.invalid";
        value.price_change = "PrivateShop";
    }
    const reply = await (await click("ncme:items", alice)).json();
    limits(reply);
    assert.match(reply.data.content, /N\/A · N\/A/);
    limits(await press(await press(reply, "Next"), "Next"));
    const modal = await press(reply, "Search");
    limits(await (await submit(modal, "a".repeat(48))).json());
    globalThis.fetch = async () => new Response(null, {status: 503});
    const outage = await press(reply, "Next");
    limits(outage);
    assert.match(outage.data.content, /temporarily unavailable/);
    assert.match((await press(outage, "Main Menu")).data.content, /Welcome/);
});
