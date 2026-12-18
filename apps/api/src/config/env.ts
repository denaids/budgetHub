import { config as loadDotenv } from "dotenv";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { z } from "zod";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
loadDotenv({ path: path.resolve(__dirname, "../../../../.env") });

const EnvSchema = z.object({
  PORT: z.coerce.number().default(4000),
  NODE_ENV: z.enum(["development", "production", "test"]).default("development"),
  APP_API_SECRET: z.string().default("dev-secret-change-me"),

  GOOGLE_SHEET_ID: z.string().default(""),
  GOOGLE_DRIVE_FOLDER_ID: z.string().default(""),
  GOOGLE_SERVICE_ACCOUNT_EMAIL: z.string().default(""),
  GOOGLE_PRIVATE_KEY: z.string().default(""),

  TELEGRAM_BOT_TOKEN: z.string().default(""),
  TELEGRAM_ALLOWED_USER_IDS: z.string().default(""),
  TELEGRAM_BOT_MODE: z.enum(["polling", "webhook"]).default("polling"),
  TELEGRAM_WEBHOOK_SECRET: z.string().default(""),

  GEMINI_API_KEY: z.string().default(""),
  GEMINI_MODEL: z.string().default("gemini-3.5-flash-lite"),
});

export const env = EnvSchema.parse(process.env);

export function getAllowedTelegramUserIds(): Set<string> {
  return new Set(
    env.TELEGRAM_ALLOWED_USER_IDS.split(",")
      .map((id) => id.trim())
      .filter(Boolean)
  );
}

export function isGoogleConfigured(): boolean {
  return Boolean(
    env.GOOGLE_SHEET_ID &&
      env.GOOGLE_SERVICE_ACCOUNT_EMAIL &&
      env.GOOGLE_PRIVATE_KEY
  );
}
