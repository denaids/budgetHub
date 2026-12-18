import { ParsedReceiptSchema, type Category, type ParsedReceipt } from "@budget-hub/shared";
import { File } from "expo-file-system";
import { getIntegrationConfig } from "./integrationConfig";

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

  const model = cfg.geminiModel || "gemini-2.5-flash";
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(cfg.geminiApiKey)}`;

  const res = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      contents: [
        {
          role: "user",
          parts: [
            { text: prompt },
            {
              inlineData: {
                mimeType,
                data: base64Data,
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

  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Gemini API (${res.status}): ${errText}`);
  }

  const json = (await res.json()) as {
    candidates?: { content?: { parts?: { text?: string }[] } }[];
  };

  const rawText = json.candidates?.[0]?.content?.parts?.[0]?.text?.trim() ?? "{}";
  const parsedJson = JSON.parse(rawText);
  return ParsedReceiptSchema.parse(parsedJson);
}
