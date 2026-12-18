import { ParsedReceiptSchema, type Category, type ParsedReceipt } from "@budget-hub/shared";
import { File } from "expo-file-system";
import { getIntegrationConfig, saveIntegrationConfig } from "./integrationConfig";

const DEFAULT_GEMINI_MODEL = "gemini-3.5-flash-lite";

async function callGeminiGenerateContent(params: {
  apiKey: string;
  model: string;
  prompt: string;
  mimeType: string;
  base64Data: string;
}): Promise<Response> {
  const cleanModel = params.model.replace(/^models\//, "").trim() || DEFAULT_GEMINI_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(cleanModel)}:generateContent?key=${encodeURIComponent(params.apiKey)}`;

  return fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            { text: params.prompt },
            {
              inlineData: {
                mimeType: params.mimeType,
                data: params.base64Data,
              },
            },
          ],
        },
      ],
      generationConfig: {
        responseMimeType: "application/json",
      },
    }),
  });
}

function extractSuggestedFallbackModel(errText: string, attemptedModel: string): string | null {
  // Ekstrak rekomendasi model dari pesan 404 Google (mis. "use models/gemini-3.5-flash-lite")
  const match = errText.match(/use\s+models\/(gemini-[a-zA-Z0-9._-]+)/i);
  if (match?.[1] && match[1] !== attemptedModel) {
    return match[1];
  }
  if (attemptedModel !== DEFAULT_GEMINI_MODEL) {
    return DEFAULT_GEMINI_MODEL;
  }
  return null;
}

export async function parseReceiptImageMobile(params: {
  localUri: string;
  mimeType?: string;
  categories: Category[];
  userCaption?: string;
}): Promise<ParsedReceipt> {
  const cfg = await getIntegrationConfig();
  if (!cfg.geminiApiKey) {
    throw new Error(
      "Gemini API Key belum diisi. Atur di tab Panduan -> Pengaturan Integrasi."
    );
  }

  const mimeType =
    params.mimeType ||
    (params.localUri.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg");

  const base64Data = await new File(params.localUri).base64();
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

  const primaryModel = cfg.geminiModel || DEFAULT_GEMINI_MODEL;
  let res = await callGeminiGenerateContent({
    apiKey: cfg.geminiApiKey,
    model: primaryModel,
    prompt,
    mimeType,
    base64Data,
  });

  if (res.status === 404) {
    const errText = await res.text();
    const fallbackModel = extractSuggestedFallbackModel(errText, primaryModel);
    if (fallbackModel) {
      res = await callGeminiGenerateContent({
        apiKey: cfg.geminiApiKey,
        model: fallbackModel,
        prompt,
        mimeType,
        base64Data,
      });
      if (res.ok) {
        await saveIntegrationConfig({ geminiModel: fallbackModel });
      }
    } else {
      throw new Error(`Gemini API (404): ${errText}`);
    }
  }

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API (${res.status}): ${errText}`);
  }

  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };

  const rawText = (json.candidates?.[0]?.content?.parts?.[0]?.text ?? "{}")
    .trim()
    .replace(/^```(?:json)?\s*/i, "")
    .replace(/\s*```$/i, "")
    .trim();

  const parsedJson = JSON.parse(rawText);
  return ParsedReceiptSchema.parse(parsedJson);
}
