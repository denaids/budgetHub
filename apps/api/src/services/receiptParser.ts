import { GoogleGenAI } from "@google/genai";
import { ParsedReceiptSchema, type Category, type ParsedReceipt } from "@budget-hub/shared";
import { env } from "../config/env.js";

export async function parseReceiptImage(params: {
  imageBuffer: Buffer;
  mimeType: string;
  categories: Category[];
  userCaption?: string;
}): Promise<ParsedReceipt> {
  if (!env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY belum diisi di file .env");
  }

  const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });
  const todayIso = new Date().toISOString().slice(0, 10);
  const categoryList = params.categories
    .filter((c) => c.is_active)
    .map((c) => `- ${c.category_id}: ${c.name} (${c.group})`)
    .join("\n");

  const prompt = [
    "Anda adalah asisten pencatatan keuangan keluarga Indonesia.",
    "Ekstrak informasi dari foto struk belanja / bukti transfer berikut menjadi JSON valid.",
    `Tanggal hari ini (gunakan jika tanggal di struk tidak terbaca): ${todayIso}`,
    params.userCaption ? `Catatan tambahan dari pengguna: "${params.userCaption}"` : "",
    "Pilih `suggested_category_id` yang paling cocok dari daftar kategori berikut:",
    categoryList,
    "Kembalikan HANYA objek JSON dengan struktur:",
    '{"tx_date":"YYYY-MM-DD","merchant":"Nama Toko","amount":125000,"suggested_category_id":"CAT-POKOK-01","payment_method":"QRIS/CASH/DEBIT/TRANSFER","description":"Ringkasan singkat belanja","confidence":0.95}',
  ]
    .filter(Boolean)
    .join("\n");

  const response = await ai.models.generateContent({
    model: env.GEMINI_MODEL,
    contents: [
      {
        role: "user",
        parts: [
          { text: prompt },
          {
            inlineData: {
              mimeType: params.mimeType,
              data: params.imageBuffer.toString("base64"),
            },
          },
        ],
      },
    ],
    config: {
      responseMimeType: "application/json",
    },
  });

  const rawText = response.text?.trim() ?? "{}";
  const parsedJson = JSON.parse(rawText);
  return ParsedReceiptSchema.parse(parsedJson);
}
