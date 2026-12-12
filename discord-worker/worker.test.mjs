import "../tests/snapshot.js";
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
    member: {user: {id: "200000000000000001"}},
    type: 3, application_id: app, channel_id: channel, guild_id: guild,
    message: { author: { id: app } },
    data: { component_type: 2, custom_id: "ncme:history" }
};
function display(reply) {
    const embed = reply.data.embeds[0];
    return [embed.title, embed.description, ...embed.fields.map(f => f.name + " · " + f.value)].join(" ");
}

const market = {
    generated: Date.UTC(2026, 11, 12),
    trends: {most_traded: [], rising_demand: [], top_gainers: [], top_losers: []},
    version: 1, currency: "GN", reference_quantity: 64,
    items: [{ id: "a", name: "@everyone https://example.invalid" }],
    period_valuations: { "7": {}, "30": {} },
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
        assert.ok(display(reply).includes(button.label));
        assert.doesNotMatch(JSON.stringify([reply, message]), /https?:|@|github\.io/i);
        for (const value of Object.values(env)) assert.ok(!JSON.stringify(reply).includes(value));
    }
    assert.deepEqual(calls, Array(4).fill("https://heavy-metalist.github.io/NCME/data/market.json"));
});

test("Workers without fetch_redirect_error accept the published NCME v1 shape", async () => {
    const snapshot = {
        ...market,
        version: 1, currency: "GN", reference_quantity: 64,
        summary: { registered_items: 218, active_items_7d: 81, historical_points: 1023 },
        items: Array.from({ length: 218 }, (_, i) => ({ id: String(i), name: "Item " + i })),
        period_valuations: { "7": {}, "30": {} }
    };
    globalThis.fetch = async (url, init) => {
        // Node accepts redirect: "error" even when the Workers runtime does not.
        if (init.redirect !== "manual") throw new TypeError("Unsupported or unsafe redirect mode");
        calls.push(url);
        return Response.json(snapshot);
    };
    const expected = ["Price History", "218 results", "Most Traded", "Trade Calculator"];
    for (const [index, button] of dashboard().components[0].components.entries()) {
        const request = await signed({...interaction, data: {component_type: 2, custom_id: button.custom_id}});
        const reply = await (await worker.fetch(request, env)).json();
        assert.ok(display(reply).includes(expected[index]));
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
        assert.equal(reply.data.embeds[0].description, "Market data is temporarily unavailable. Please try again later.");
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
        assert.equal(reply.data.embeds[0].description, "Market data is temporarily unavailable. Please try again later.");
    }
});

test("local publisher verifies target and creates or edits one permanent message", async () => {
    const id = "100000000000000004";
    const local = {...env, DISCORD_BOT_TOKEN: crypto.randomUUID()};
    let targetGuild = guild;
    let author = app;
    let override = {};
    const writes = [];
    globalThis.fetch = async (url, init) => {
        assert.equal(init.redirect, "error");
        assert.ok(url.startsWith("https://discord.com/api/v10/"));
        if (url.endsWith("/users/@me")) return Response.json({id: app, bot: true});
        if (url.endsWith("/channels/" + channel)) return Response.json({id: channel, guild_id: targetGuild, type: 0});
        if (init.method === "GET") return Response.json({...dashboard(), id, type: 0,
            author: {id: author, bot: true}, channel_id: channel, ...override});
        assert.deepEqual(JSON.parse(init.body), dashboard());
        writes.push([init.method, url]);
        return Response.json({});
    };
    await publish(local);
    await publish(local, id);
    for (override of [{content: "Other message"}, {components: []}, {id: channel},
        {webhook_id: app}, {components: [{type: 1, components: dashboard().components[0].components.reverse()}]}]) {
        await assert.rejects(publish(local, id));
    }
    override = {};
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
    assert.match(display(reply), /temporarily unavailable/);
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
    assert.ok(reply.data.components.length >= 1 && reply.data.components.length <= 5);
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
        assert.ok(display(reply).includes(publicButtons[index].label));
        ids = controls(reply, index);
    }
    const beforeMenu = calls.length;
    const menu = await (await click(ids[4], alice, privateMessage(alice))).json();
    assert.equal(menu.type, 7);
    assert.match(display(menu), /Welcome/);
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
    assert.match(display(outage), /temporarily unavailable/);
    assert.doesNotMatch(JSON.stringify(outage), /private diagnostic|https?:|@/);
    controls(outage, 2);
    globalThis.fetch = healthy;
    const retry = await (await click(ids[2], alice, message)).json();
    assert.equal(retry.type, 7);
    assert.match(display(retry), /Most Traded/);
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
    assert.ok(display(reply).length < 5900);
    assert.ok(reply.data.embeds[0].fields.length <= 25);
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
    assert.match(display(reply), /30D.*Page 1\/3/);
    reply = await press(reply, "7D");
    assert.match(display(reply), /Item 00 · \*\*N\/A\*\*  ·  N\/A/);
    assert.match(display(reply), /Item 01 · \*\*8 GB 5 GI 6 GN\*\*  ·  -1.00%/);
    assert.match(display(reply), /Item 03 · \*\*8 GB 5 GI 4 GN\*\*  ·  \+1.00%/);
    assert.equal(reply.data.components[2].components[0].disabled, true);
    for (const [page, count] of [[1,10],[2,10],[3,3]]) {
        if (page > 1) reply = await press(reply, "Next");
        assert.ok(display(reply).includes("Page " + page + "/3"));
        assert.equal(display(reply).match(/Item \d+/g).length, count);
    }
    assert.equal(reply.data.components[2].components[2].disabled, true);
    reply = await press(reply, "Previous");
    assert.equal(reply.type, 7);
    assert.match(display(reply), /Page 2\/3/);
    reply = await press(reply, "1D");
    assert.match(display(reply), /Item 01 · \*\*1 GB 2 GI\*\*  ·  -1.00%/);
    reply = await press(reply, "30D");
    assert.match(display(reply), /Item 01 · \*\*37 GB 2 GN\*\*  ·  N\/A/);
    reply = await press(reply, "7D");
    assert.match(display(reply), /Item 01 · \*\*8 GB 5 GI 6 GN/);
});

test("numeric and alphabetical sorts in both directions, N/A last for either price order", async () => {
    fixture();
    let reply = await (await click("ncme:items", alice)).json();
    for (const [label, expected] of [["Z–A","22"], ["A–Z","00"], ["Price ↑","22"], ["Price ↓","01"]]) {
        reply = await press(reply, label);
        assert.equal(display(reply).match(/Item (\d+)/)[1], expected);
        if (label.startsWith("Price")) {
            const last = await press(await press(reply, "Next"), "Next");
            assert.match(display(last), /Item 00 · \*\*N\/A\*\*  ·  N\/A  ·  No eligible price$/);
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
    assert.match(display(reply), /1D.*10 results/);
    assert.match(display(reply), /Item 19 · \*\*1 GB/);
    reply = await (await submit(modal, "item")).json();
    reply = await press(reply, "Next");
    assert.match(display(reply), /Page 2\/3/);
    assert.equal((await press(reply, "Search")).data.components[0].component.value, "item");
    reply = await (await submit(modal, "absent")).json();
    assert.match(display(reply), /No matching/);
    reply = await press(reply, "Clear Search");
    assert.match(display(reply), /23 results/);
    const menu = await press(reply, "Main Menu");
    assert.match(display(await press(menu, "All Commodities")), /30D.*Page 1/);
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
    for (const value of Object.values(data.period_valuations["30"])) {
        value.stack_price = "https://example.invalid";
        value.price_change = "PrivateShop";
    }
    const reply = await (await click("ncme:items", alice)).json();
    limits(reply);
    assert.match(display(reply), /N\/A\*\*  ·  N\/A/);
    limits(await press(await press(reply, "Next"), "Next"));
    const modal = await press(reply, "Search");
    limits(await (await submit(modal, "a".repeat(48))).json());
    globalThis.fetch = async () => new Response(null, {status: 503});
    const outage = await press(reply, "Next");
    limits(outage);
    assert.match(display(outage), /temporarily unavailable/);
    assert.match(display(await press(outage, "Main Menu")), /Welcome/);
});

// Real signed calls, with separate mocks for the read-only market and Discord edits.
function toolsFixture() {
    const iron = { id: "minecraft:iron_ingot", name: "Iron Ingot", transactions_7d: 20,
        unit_price: 0.125, stack_price: 8, price_change_7d: 5.88, volume_change_7d: 25 };
    const coal = { ...iron, id: "minecraft:coal", name: "Coal", transactions_7d: 10,
        stack_price: 16, unit_price: 0.25, price_change_7d: -12 };
    const days = [
        ["2026-10-01", 4], ["2026-12-01", 6], ["2026-12-10", 8], ["2026-12-12", 10]
    ];
    const snapshot = {
        ...market, version: 2, valuation_days: 30, items: [iron, coal], summary: {...market.summary, registered_items: 2},
        history: { [iron.id]: days.map(([date, price]) => ({ date, price, high: price + 1, low: price - 1 })) },
        trends: { most_traded: [iron, coal], top_gainers: [iron], top_losers: [coal], rising_demand: [iron] },
        period_valuations: Object.fromEntries(["1","7","30"].map(d => [d, {
            [iron.id]: d === "30" ? iron : { ...iron, price_change: Number(d) }, [coal.id]: coal
        }]))
    };
    const edits = [];
    globalThis.fetch = async (url, init) => {
        if (url === "https://heavy-metalist.github.io/NCME/data/market.json") return Response.json(snapshotFixture(snapshot));
        edits.push({url, init});
        return Response.json({});
    };
    return {snapshot, edits, iron, coal};
}

async function action(id, {user = alice, owner = user, flags = 64, choice, input, token = "test-interaction-only",
                            messageId = "300000000000000001"} = {}) {
    const data = input !== undefined ? {custom_id: id, components: [{type: 18, component: {
        type: 4, custom_id: id.startsWith("ncme:custom:") ? "quantity" : "query", value: input
    }}]} : {custom_id: id, component_type: choice === undefined ? 2 : 3, values: choice};
    const request = await signed({
        ...interaction, id: messageId, token, type: input === undefined ? 3 : 5, data,
        member: {user: {id: user}}, message: {...interaction.message, ...privateMessage(owner), flags}
    });
    const pending = [];
    const response = await worker.fetch(request, env, {waitUntil(task) { pending.push(task); }});
    const reply = response.ok ? await response.json() : null;
    await Promise.all(pending);
    return {status: response.status, reply};
}

async function unpack(edit) {
    assert.equal(edit.url, `https://discord.com/api/v10/webhooks/${app}/test-interaction-only/messages/@original`);
    assert.equal(edit.init.method, "PATCH");
    assert.equal(edit.init.redirect, "manual");
    const form = await new Request(edit.url, edit.init).formData();
    const data = JSON.parse(form.get("payload_json"));
    const file = form.get("files[0]");
    assert.equal(file.type, "image/png");
    assert.equal(data.attachments.length, 1);
    assert.equal(data.attachments[0].id, 0);
    assert.equal(data.attachments[0].filename, file.name);
    assert.equal(data.embeds[0].image.url, "attachment://" + file.name);
    assert.deepEqual(data.allowed_mentions, {parse: []});
    assert.doesNotMatch(JSON.stringify(data), /test-interaction-only|https?:|@everyone/);
    const png = Buffer.from(await file.arrayBuffer());
    assert.equal(png.subarray(0, 8).toString("hex"), "89504e470d0a1a0a");
    assert.equal(png.readUInt32BE(16), 1280);
    assert.equal(png.readUInt32BE(20), 600);
    const idat = png.indexOf("IDAT");
    const {inflateSync} = await import("node:zlib");
    const pixels = inflateSync(png.subarray(idat + 4, idat + 4 + png.readUInt32BE(idat - 4)));
    assert.equal(pixels.length, 1281 * 600);
    assert.ok(pixels.includes(3));
    return {data, pixels, filename: file.name};
}

test("defer private chart, replace attachment across ranges, never bridge missing trading days", async () => {
    const {edits} = toolsFixture();
    const initial = await action("ncme:history", {flags: 0});
    assert.deepEqual(initial.reply, {type: 5, data: {flags: 64}});
    let view = await unpack(edits[0]);
    assert.match(display(view), /30D.*3 daily observations.*Current 30D/s);
    await action(buttonId(view, "7D"));
    view = await unpack(edits[1]);
    assert.match(display(view), /2 daily observations.*Current 7D.*8 GN.*7D change.*7.00%.*Range high.*11 GN.*Range low.*7 GN/s);
    // Dec 11 lies between observed points. Only grid/background may occupy this column.
    for (let y = 86; y < 504; y++) assert.notEqual(view.pixels[y * 1281 + 994 + 1], 3);
    for (const [i, label, count] of [[1,"1D",1],[2,"30D",3],[3,"ALL",4]]) {
        const {reply} = await action(buttonId(view, label), {messageId: String(300000000000000001n + BigInt(i))});
        assert.deepEqual(reply, {type: 6});
        const next = await unpack(edits[i + 1]);
        assert.notEqual(next.filename, view.filename);
        assert.ok(display(next).includes(count + " daily observation"));
        assert.notDeepEqual(next.pixels, view.pixels);
        view = next;
    }
    for (const section of ["All Commodities","Trending","Trade Calculator","Main Menu"]) {
        const result = await press(view, section);
        assert.equal(result.type, 7);
        assert.deepEqual(result.data.attachments, []);
        assert.equal(result.data.embeds[0].image, undefined);
        assert.equal(result.data.embeds[0].color, 0xd9b76e);
    }
});

test("chart errors and missing data clear images while retaining private navigation", async () => {
    const {snapshot, iron, edits} = toolsFixture();
    const mocked = globalThis.fetch;
    globalThis.fetch = (url, init) => {
        const result = mocked(url, init);
        return init.body instanceof FormData ? new Response("", {status: 400}) : result;
    };
    await action("ncme:session:history");
    assert.equal(edits.length, 2);
    const data = JSON.parse(edits[1].init.body);
    assert.deepEqual(data.attachments, []);
    assert.match(data.embeds[0].description, /Chart unavailable/);
    assert.ok(buttonId({data}, "Main Menu"));
    snapshot.history[iron.id] = [];
    const empty = await press({data}, "1D");
    assert.match(display(empty), /No trades/);
    assert.deepEqual(empty.data.attachments, []);
    assert.equal(edits.length, 2);
    snapshot.history[iron.id] = [{date: "2026-02-31", price: 99}];
    assert.match(display(await press(empty, "Price History")), /temporarily unavailable/);
});

test("search, select and preserve chart range or calculator quantity in independent sessions", async () => {
    const {edits} = toolsFixture();
    const {reply: calculator} = await action("ncme:calculator", {flags: 0});
    const large = await press(calculator, "512");
    const modal = await press(large, "Search commodity");
    const {reply: matches} = await action(modal.data.custom_id, {input: "coAL"});
    const picker = matches.data.components[0].components[0];
    assert.equal(picker.type, 3);
    assert.equal(picker.options[0].label, "Coal");
    const choice = [picker.options[0].value];
    const {reply: selected} = await action(picker.custom_id, {choice});
    assert.match(display(selected), /Coal.*Quantity · 512.*128 GN/s);
    const {reply: history} = await action("ncme:lookup:h:30", {input: "Coal", user: bob});
    const select = history.data.components[0].components[0];
    const {reply: empty} = await action(select.custom_id, {choice, user: bob});
    assert.match(display(empty), /30D.*Coal.*No trades/s);
    assert.equal((await action(select.custom_id, {choice, owner: bob})).status, 403);
    assert.equal((await action(select.custom_id, {choice, flags: 0})).status, 400);
    assert.equal(edits.length, 0);
    const {reply: iron} = await action("ncme:lookup:h:30", {input: "iron"});
    const option = iron.data.components[0].components[0];
    await action(option.custom_id, {choice: [option.options[0].value]});
    assert.match(display(await unpack(edits[0])), /30D.*Iron Ingot.*3 daily/s);
});

test("all four published rankings, correct metrics and empty category", async () => {
    const {snapshot} = toolsFixture();
    snapshot.period_valuations["7"]["minecraft:iron_ingot"].price_change = 5.88;
    const {reply} = await action("ncme:trending", {flags: 0});
    assert.match(display(reply), /1.  Iron Ingot.*20 trades.*2.  Coal.*10 trades/);
    for (const [label, expected] of [["Rising Trading Volume", /25.00% volume/],
        ["Top Gainers", /5.88% price/], ["Top Losers", /Coal.*-12.00% price/]]) {
        const changed = await press(reply, label);
        assert.match(display(changed), expected);
        assert.equal(changed.type, 7);
    }
    snapshot.trends.top_losers = [];
    assert.match(display(await press(reply, "Top Losers")), /No qualifying/);
});

test("calculator matches website presets, ceiling coin, denominations, limits and no valuation", async () => {
    const {iron} = toolsFixture();
    const {reply} = await action("ncme:calculator", {flags: 0});
    for (const n of [64,128,256,512,1728]) {
        const quote = await press(reply, n.toLocaleString("en-US"));
        assert.equal(quote.data.embeds[0].fields[2].value, n / 8 + " GN");
    }
    const modal = await press(reply, "Custom quantity");
    const quantity = async input => (await action(modal.data.custom_id, {input})).reply;
    const custom = await quantity("777");
    assert.match(display(custom), /97.125 GN.*1 Gold Block.*1 Gold Ingot.*7 Gold Nuggets.*2 Gold Coins/);
    for (const bad of ["0","-1","1.2","1000000001","1e4",""]) {
        assert.match(display(await quantity(bad)), /whole quantity/);
    }
    iron.unit_price = 0.5;
    iron.stack_price = 32;
    assert.match(display(await quantity("1")), /5 Gold Coins/);
    iron.unit_price = 1e12;
    iron.stack_price = 64e12;
    assert.match(display(await quantity("1000000000")), /exceeds/);
    iron.unit_price = iron.stack_price = null;
    assert.match(display(await quantity("10")), /No recent trades.*N\/A/s);
});

test("reject malformed private inputs, external destinations and unknown or missing selectors", async () => {
    const {edits} = toolsFixture();
    for (const id of ["ncme:range:aaaaaaaa:90", "ncme:qty:aaaaaaaa:0", "ncme:lookup:h:constructor",
                      "ncme:lookup:c:1000000001", "ncme:trend:__proto__", "ncme:pick:h:7"]) {
        assert.equal((await action(id)).status, 400);
    }
    for (const choice of [[], [123], ["deadbeef","deadbeef"], ["https://example.invalid"]]) {
        assert.equal((await action("ncme:pick:h:7", {choice})).status, 400);
    }
    const missing = await action("ncme:pick:h:7", {choice: ["deadbeef"]});
    assert.match(display(missing.reply), /Commodity unavailable/);
    assert.equal((await action("ncme:session:history", {token:"../../example.invalid"})).status, 400);
    assert.equal((await action("ncme:custom:aaaaaaaa", {input:"42", flags:0})).status, 400);
    assert.equal(edits.length, 0);
});

test("selection paging respects 25 options, retains settings and isolates two users", async () => {
    const {snapshot, iron} = toolsFixture();
    snapshot.items.push(...Array.from({ length: 28 }, (_, i) =>
        ({...iron, id: "ore" + i, name: "Ore " + i, unit_price: i + 1, stack_price: (i + 1) * 64})));
    snapshot.summary.registered_items = snapshot.items.length;
    for (const item of snapshot.items) snapshot.period_valuations["7"][item.id] = item;
    const {reply: first} = await action("ncme:lookup:c:128", {input: "Ore"});
    const {reply: other} = await action("ncme:lookup:c:256", {input: "Ore", user: bob});
    assert.equal(first.data.components[0].components[0].options.length, 25);
    const second = await press(first, "Next");
    const picker = second.data.components[0].components[0];
    assert.equal(picker.options.length, 3);
    const {reply: quote} = await action(picker.custom_id, {choice: [picker.options[0].value]});
    assert.match(display(quote), /Ore 25.*7D per 64.*Quantity · 128.*3,328 GN/s);
    const bobPicker = other.data.components[0].components[0];
    const {reply: quote2} = await action(bobPicker.custom_id, {choice: [bobPicker.options[0].value], user: bob});
    assert.match(display(quote2), /Ore 0.*Quantity · 256.*256 GN/s);
    const {reply: none} = await action("ncme:lookup:c:128", {input: "absent"});
    assert.match(display(none), /No matching commodities/);
    assert.ok(buttonId(none, "Search commodity"));
});

test("period changes and extrema are not inferred when values are missing", async () => {
    const {snapshot, iron, edits} = toolsFixture();
    delete snapshot.history[iron.id][3].high;
    snapshot.period_valuations["30"][iron.id].price_change = null;
    const {reply} = await action("ncme:lookup:h:30", {input: "Iron"});
    const picker = reply.data.components[0].components[0];
    await action(picker.custom_id, {choice: [picker.options[0].value]});
    const result = await unpack(edits[0]);
    assert.match(display(result), /30D change · N\/A.*Range high · N\/A.*Range low · 5 Gold Nuggets · 5 GN/);
});

test("v2 periods preserve quantity, use fresh prices and round the final total only", async () => {
    const {snapshot, iron} = toolsFixture();
    const set = (days, stack) => {
        snapshot.period_valuations[days][iron.id] = {
            unit_price: stack === null ? null : stack / 64, stack_price: stack, price_change: null
        };
    };
    set("30", 8.010549002873237);
    set("7", 7.837343402864156);
    set("1", null);
    const {reply} = await action("ncme:calculator", {flags: 0});
    assert.match(display(reply), /30D per 64 · 8 Gold Nuggets \+ 1 Gold Coin/);
    assert.match(display(reply), /Updated <t:1797033600:R>/);
    const weekly = await press(await press(reply, "128"), "7D");
    assert.match(display(weekly), /7D per 64 · 7 Gold Nuggets \+ 8 Gold Coins.*Quantity · 128.*15.6747 GN/);
    const modal = await press(weekly, "Custom quantity");
    const custom = (await action(modal.data.custom_id, {input: "65"})).reply;
    assert.match(display(custom), /7D per 64.*Quantity · 65/);
    const missing = await press(custom, "1D");
    assert.match(display(missing), /1D per 64 · N\/A.*Quantity · 65.*Estimated total · N\/A/);
    set("7", 1/9);
    const exact = await press(await press(missing, "7D"), "64");
    assert.match(display(exact), /rounded up to a coin · 1 Gold Coin If paying/);
    set("7", 1/9 + Number.EPSILON);
    assert.match(display(await press(exact, "64")), /rounded up to a coin · 2 Gold Coins If paying/);
    for (const id of ["ncme:amount:aaaaaaaa:0p30", "ncme:amount:aaaaaaaa:64p3",
        "ncme:custom:aaaaaaaa:91", "ncme:qty:aaaaaaaa:64p90ss"]) {
        assert.equal((await action(id)).status, 400);
    }
});

test("rollout labels legacy data and rejects unknown snapshot contracts", async () => {
    const {snapshot} = toolsFixture();
    const view = async () => (await action("ncme:items", {flags: 0})).reply;
    assert.match((await view()).data.embeds[0].footer.text, /VWAP/);
    snapshot.valuation_days = 7;
    assert.match(display(await view()), /temporarily unavailable/);
    snapshot.version = 1;
    assert.match((await view()).data.embeds[0].footer.text, /Legacy median/);
    snapshot.version = 3;
    assert.match(display(await view()), /temporarily unavailable/);
});

test("checker uses only the requested side, retains search, and keeps changes sales-only", async () => {
    const {snapshot, iron} = toolsFixture();
    snapshot.listing_averages = {[iron.id]: {ask: 0.125, bid: 0.0625}};
    snapshot.period_valuations.all = snapshot.period_valuations["90"] = snapshot.period_valuations["7"];
    snapshot.period_valuations["30"][iron.id] = {unit_price: null, stack_price: null, price_change: 98};
    const initial = (await action("ncme:items", {flags: 0})).reply;
    limits(initial);
    assert.match(display(initial), /Iron Ingot · \*\*8 GN\*\*  ·  N\/A  ·  Asking price/);
    const sell = await press(initial, "Sell");
    limits(sell);
    const filtered = await (await submit(await press(sell, "Search"), "iron")).json();
    assert.match(display(filtered), /30D  ·  Sell.*4 GN.*Purchase offer/s);
    assert.match(display(await press(filtered, "ALL")), /Completed sales/);
    delete snapshot.listing_averages[iron.id].bid;
    assert.match(display(await press(sell, "Price ↑")), /N\/A.*Buy only/);
    assert.equal((await action("ncme:list:sideboth:30:sell:az:1:")).status, 400);
});

test("checker calculator keeps direction through presets, modal, search and period switches", async () => {
    const {snapshot, iron, edits} = toolsFixture();
    snapshot.listing_averages = {[iron.id]: {ask: 0.125, bid: 1/18}};
    snapshot.period_valuations.all = snapshot.period_valuations["90"] = snapshot.period_valuations["7"];
    snapshot.period_valuations["30"][iron.id] = {unit_price: null, stack_price: null};
    const initial = (await action("ncme:calculator", {flags: 0})).reply;
    assert.match(display(initial), /Buy.*Asking price.*8 Gold Nuggets/s);
    const sell = await press(await press(initial, "Sell"), "512");
    const modal = await press(sell, "Custom quantity");
    const quote = (await action(modal.data.custom_id, {input: "65"})).reply;
    assert.match(display(quote), /Sell.*Purchase offer.*Quantity · 65.*3 Gold Nuggets \+ 6 Gold Coins/s);
    const search = await press(quote, "Search commodity");
    const matches = (await action(search.data.custom_id, {input: "iron"})).reply;
    const picker = matches.data.components[0].components[0];
    const chosen = (await action(picker.custom_id, {choice: [picker.options[0].value]})).reply;
    assert.match(display(chosen), /Sell.*Purchase offer.*Quantity · 65/s);
    assert.match(display(await press(chosen, "90D")), /Sell.*Completed sales.*90D/s);
    snapshot.history[iron.id] = [];
    assert.match(display(await press(chosen, "Price History")), /No trades.*Current 30D.*N\/A/s);
    assert.equal(edits.length, 0);
});

test("malformed listing aggregates fail privately and never display upstream text", async () => {
    const {snapshot, iron} = toolsFixture();
    for (const entry of [{ask: "PrivateShop"}, {bid: -5}, {offers: [[1, 2]]}, {}]) {
        snapshot.listing_averages = {[iron.id]: entry};
        const {reply} = await action("ncme:items", {flags: 0});
        assert.match(display(reply), /temporarily unavailable/);
        limits(reply);
    }
});

test("valid guild member is mandatory and all supplied owners must agree", async () => {
    for (const member of [undefined, {}, {user: {id: 123}}, {user: {id: "bad"}}]) {
        assert.equal((await worker.fetch(await signed({...interaction, member}), env)).status, 403);
    }
    for (const message of [
        {...privateMessage(alice), interaction: {user: {id: bob}}},
        {flags: 64, interaction_metadata: {}}, {flags: 64, interaction: {user: {id: ""}}}
    ]) assert.equal((await click("ncme:session:items", alice, message)).status, 403);
    assert.deepEqual(calls, []);
    assert.equal((await click("ncme:session:items", alice, {flags: 64})).status, 200);
});

test("inconsistent published v2 values fail before any private market rendering", async () => {
    const {snapshot, iron} = toolsFixture();
    for (const mutate of [
        d => d.items.push(d.items[0]),
        d => d.period_valuations["30"][iron.id].stack_price++,
        d => d.summary.transactions_7d++,
        d => d.history[iron.id][0].low = 20,
        d => d.history[iron.id].reverse(),
        d => d.trends.most_traded[0].id = "foreign",
        d => d.trends.most_traded[0].volume_7d++,
        d => d.generated = Date.now() + 600000,
        d => d.period_valuations["7"][iron.id].volume = Number.MAX_SAFE_INTEGER + 1
    ]) {
        const data = snapshotFixture(snapshot);
        mutate(data);
        globalThis.fetch = async () => Response.json(data);
        const {reply} = await action("ncme:calculator", {flags: 0});
        assert.match(display(reply), /temporarily unavailable/);
        assert.equal(reply.data.flags, 64);
    }
});

test("first and last keep independent filters and fit the five legacy action rows", async () => {
    fixture();
    const start = await (await click("ncme:items", alice)).json();
    const last = await press(await press(start, "7D"), "Last");
    limits(last);
    assert.match(display(last), /7D.*Page 3\/3.*Showing 21–23/s);
    assert.ok(last.data.components[2].components.at(-1).disabled);
    const first = await press(last, "First");
    assert.match(display(first), /7D.*Page 1\/3.*Showing 1–10/s);
    assert.ok(first.data.components[2].components[1].disabled);
    const filtered = await (await submit(await press(first, "Search"), "item 0")).json();
    limits(filtered);
    assert.match(display(filtered), /Page 1\/1/);
    const menu = await press(filtered, "Main Menu");
    assert.match(display(menu), /Market intelligence, not market decisions/);
    assert.equal(menu.data.embeds[0].fields.length, 4);
    assert.deepEqual(menu.data.attachments, []);
});

test("simultaneous private directory updates keep distinct page and period", async () => {
    fixture();
    const [a, b] = await Promise.all([alice, bob].map(async user =>
        (await click("ncme:items", user)).json()));
    const [end, day] = await Promise.all([
        click(buttonId(a, "Last"), alice, privateMessage(alice)),
        click(buttonId(b, "1D"), bob, privateMessage(bob))
    ]);
    const results = await Promise.all([end.json(), day.json()]);
    assert.match(display(results[0]), /30D.*Page 3\/3/);
    assert.match(display(results[1]), /1D.*Page 1\/3/);
    for (const result of results) {
        assert.equal(result.type, 7);
        limits(result);
    }
});
