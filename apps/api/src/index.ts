import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { cors } from "hono/cors";
import { createTelegramBot } from "./bot/telegramBot.js";
import { env, isGoogleConfigured } from "./config/env.js";
import { apiRouter } from "./routes/api.js";

const app = new Hono();

app.use("*", cors());

app.get("/health", (c) => {
  return c.json({
    status: "ok",
    service: "budget-hub-api",
    googleConfigured: isGoogleConfigured(),
    telegramConfigured: Boolean(env.TELEGRAM_BOT_TOKEN),
    geminiConfigured: Boolean(env.GEMINI_API_KEY),
    timestamp: new Date().toISOString(),
  });
});

// Middleware proteksi endpoint API untuk Mobile App
app.use("/api/*", async (c, next) => {
  const token = c.req.header("x-api-secret");
  if (token !== env.APP_API_SECRET) {
    return c.json({ error: "Unauthorized" }, 401);
  }
  await next();
});

app.route("/api", apiRouter);

// Start Telegram Bot
const bot = createTelegramBot();
if (bot) {
  if (env.TELEGRAM_BOT_MODE === "polling") {
    bot.start({
      onStart: (botInfo) => {
        console.log(`[Telegram] Bot @${botInfo.username} berjalan dalam mode polling.`);
      },
    });
  } else {
    app.post("/webhook/telegram", async (c) => {
      const secret = c.req.header("x-telegram-bot-api-secret-token");
      if (env.TELEGRAM_WEBHOOK_SECRET && secret !== env.TELEGRAM_WEBHOOK_SECRET) {
        return c.json({ error: "Forbidden" }, 403);
      }
      const update = await c.req.json();
      await bot.handleUpdate(update);
      return c.json({ ok: true });
    });
  }
}

serve({ fetch: app.fetch, port: env.PORT }, (info) => {
  console.log(`[API] Budget-Hub backend berjalan di http://localhost:${info.port}`);
});
