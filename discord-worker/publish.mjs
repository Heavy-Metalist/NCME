// Operator-only CLI. Never deploy this file to Workers.
import { pathToFileURL } from "node:url";
import { dashboard, validId } from "./worker.mjs";

export async function publish(env, messageId) {
    const { DISCORD_APPLICATION_ID: app, DISCORD_GUILD_ID: guild,
            DISCORD_CHANNEL_ID: channel, DISCORD_BOT_TOKEN: token } = env;
    if (![app, guild, channel].every(validId) || !token || (messageId !== undefined && !validId(messageId))) {
        throw new Error("Invalid configuration");
    }

    async function discord(path, method = "GET") {
        const response = await fetch("https://discord.com/api/v10" + path, {
            method, redirect: "error",
            signal: AbortSignal.timeout(10000),
            headers: { Authorization: "Bot " + token, "Content-Type": "application/json" },
            body: method === "GET" ? undefined : JSON.stringify(dashboard())
        });
        if (!response.ok) throw new Error("Discord request failed");
        return response.json();
    }

    const bot = await discord("/users/@me");
    if (bot.id !== app || !bot.bot) throw new Error("Unexpected bot");
    const target = await discord("/channels/" + channel);
    if (target.guild_id !== guild || target.id !== channel || target.type !== 0) {
        throw new Error("Unexpected channel");
    }

    const messages = `/channels/${channel}/messages`;
    if (messageId) {
        const path = messages + "/" + messageId;
        const existing = await discord(path);
        const expected = dashboard();
        const controls = existing.components?.[0]?.components;
        if (existing.id !== messageId || existing.author?.id !== app || !existing.author.bot
            || existing.channel_id !== channel || existing.type !== 0 || existing.webhook_id
            || existing.content !== expected.content || existing.components?.length !== 1
            || existing.components[0].type !== 1 || !Array.isArray(controls)
            || controls.length !== expected.components[0].components.length
            || !expected.components[0].components.every((button, i) =>
                controls[i]?.type === button.type && controls[i].custom_id === button.custom_id
                && controls[i].label === button.label && controls[i].style === button.style)) {
            throw new Error("Unexpected dashboard");
        }
        await discord(path, "PATCH");
    } else {
        await discord(messages, "POST");
    }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const [, , mode, id] = process.argv;
    if (!((mode === "create" && process.argv.length === 3)
        || (mode === "update" && process.argv.length === 4 && validId(id)))) {
        console.error("Usage: node publish.mjs create | update MESSAGE_ID");
        process.exitCode = 1;
    } else {
        try {
            await publish(process.env, id);
            console.log("Dashboard published.");
        } catch {
            console.error("Publication failed. Check configuration, permissions and channel before retrying.");
            process.exitCode = 1;
        }
    }
}
