import express from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(process.cwd(), "public")));

const apiKey = process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
const ai = apiKey ? new GoogleGenAI({ apiKey }) : null;
const MODEL_NAME = process.env.GEMINI_MODEL || "gemini-2.5-flash";

const FREE_PLAN_LIMIT = 5;
const usageStore = new Map<string, number>();

export interface RouteStep {
  stepNumber: number;
  title: string;
  mode: "subway" | "train" | "bus" | "walk" | "ferry" | "other";
  durationText: string;
  detail: string;
  speech: string;
}

export interface RoutePlan {
  origin: string;
  destination: string;
  summary: string;
  totalDurationText: string;
  fareText: string;
  steps: RouteStep[];
}

function getClientId(req: express.Request): string {
  const headerId = String(req.header("x-client-id") || "").trim();
  if (headerId) return headerId;
  const ip = req.ip || req.socket.remoteAddress || "anonymous";
  return `ip_${ip}`;
}

function isProRequest(req: express.Request): boolean {
  const sessionId = String(req.header("x-checkout-session-id") || "").trim();
  return Boolean(sessionId && sessionId.startsWith("cs_"));
}

function checkAndIncrementFreeUsage(clientId: string): {
  allowed: boolean;
  remaining: number;
} {
  const used = usageStore.get(clientId) || 0;
  if (used >= FREE_PLAN_LIMIT) {
    return { allowed: false, remaining: 0 };
  }
  const nextUsed = used + 1;
  usageStore.set(clientId, nextUsed);
  return { allowed: true, remaining: Math.max(0, FREE_PLAN_LIMIT - nextUsed) };
}

function looksLikeTransitQuery(text: string): boolean {
  const t = String(text || "").trim();
  if (!t) return false;
  return (
    /(行き方|ルート|経路|乗り換え|乗換|何分|どれくらい|時間|運賃|料金|電車|地下鉄|バス|徒歩|駅|港|向かい|行きたい|行きた)/i.test(
      t
    ) && /(から|まで|へ|→|⇒|〜|～|行きたい|行きた)/i.test(t)
  );
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = String(raw || "").trim();
  if (!text) return null;

  const fencedMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : text;

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }

  try {
    return JSON.parse(candidate.slice(firstBrace, lastBrace + 1)) as Record<
      string,
      unknown
    >;
  } catch {
    return null;
  }
}

function normalizeMode(rawMode: unknown): RouteStep["mode"] {
  const m = String(rawMode || "").toLowerCase();
  if (m.includes("subway") || m.includes("地下鉄")) return "subway";
  if (m.includes("train") || m.includes("jr") || m.includes("電車") || m.includes("鉄道"))
    return "train";
  if (m.includes("bus") || m.includes("バス")) return "bus";
  if (m.includes("walk") || m.includes("徒歩")) return "walk";
  if (m.includes("ferry") || m.includes("船")) return "ferry";
  return "other";
}

function sanitizeRoutePlan(parsed: Record<string, unknown>, fallbackQuery: string): RoutePlan | null {
  const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
  const steps: RouteStep[] = rawSteps
    .map((item, idx) => {
      if (!item || typeof item !== "object") return null;
      const obj = item as Record<string, unknown>;
      const title = String(obj.title || `ステップ${idx + 1}`).trim();
      const detail = String(obj.detail || "").trim();
      if (!detail) return null;
      const durationText = String(obj.durationText || "").trim();
      const speech = String(
        obj.speech || `${title}。${detail}${durationText ? `。目安は${durationText}じゃ。` : "。"}`
      ).trim();

      return {
        stepNumber: idx + 1,
        title,
        mode: normalizeMode(obj.mode),
        durationText,
        detail,
        speech,
      };
    })
    .filter((s): s is RouteStep => Boolean(s));

  if (!steps.length) return null;

  const origin = String(parsed.origin || "出発地").trim() || "出発地";
  const destination = String(parsed.destination || fallbackQuery).trim() || fallbackQuery;
  const totalDurationText = String(parsed.totalDurationText || "").trim();
  const fareText = String(parsed.fareText || "").trim();
  const summary =
    String(parsed.summary || "").trim() ||
    `${origin}から${destination}までは${steps.length}ステップの案内じゃ。`;

  return {
    origin,
    destination,
    summary,
    totalDurationText,
    fareText,
    steps,
  };
}

async function generateTransitPlanWithSearch(params: {
  message: string;
  history?: Array<{ role?: string; content?: string }>;
  location?: { lat?: number; lng?: number } | null;
  characterId?: string;
}): Promise<{ reply: string; routePlan: RoutePlan | null }> {
  if (!ai) {
    return {
      reply: "APIキーが設定されていないのじゃ。サーバーの環境変数を確認するがよい。",
      routePlan: null,
    };
  }

  const locText =
    params.location &&
    typeof params.location.lat === "number" &&
    typeof params.location.lng === "number"
      ? `現在地GPS: 緯度 ${params.location.lat.toFixed(5)}, 経度 ${params.location.lng.toFixed(5)}`
      : "現在地GPS: 指定なし";

  const historyLines = Array.isArray(params.history)
    ? params.history
        .slice(-6)
        .map((h) => `${h.role === "assistant" ? "案内役" : "利用者"}: ${String(h.content || "")}`)
        .join("\n")
    : "";

  const prompt = `
あなたは日本の公共交通機関（地下鉄・JR・私鉄・路線バス・徒歩）を案内するナビゲーションAIです。
必ずGoogle検索を使って実際の路線名・乗換駅・所要時間の目安・運賃目安を確認してください。
距離や乗換を推測で短縮して「数十分で着く」のような誤った案内をするのは厳禁です。
（例：福岡市の六本松駅から北九州市の門司港駅へ行く場合、地下鉄七隈線で博多駅へ向かい、そこからJR鹿児島本線などを乗り継ぐため、合計で約1時間半〜2時間前後かかります）

${locText}
${historyLines ? `直近の会話:\n${historyLines}\n` : ""}
利用者のリクエスト: ${params.message}

以下のJSON形式のみで出力してください（Markdownのコードブロックや前置き・後書きは一切つけないこと）：
{
  "origin": "出発地名",
  "destination": "目的地名",
  "totalDurationText": "全体の所要時間の目安（例：約1時間40分〜1時間50分）",
  "fareText": "運賃の目安（例：約1,600円〜1,800円前後）",
  "summary": "全体概要（1〜2文で簡潔に）",
  "steps": [
    {
      "title": "短いステップ見出し（例：1. 地下鉄七隈線で博多駅へ）",
      "mode": "subway | train | bus | walk | ferry | other",
      "durationText": "この区間の目安時間（例：約13分）",
      "detail": "乗る路線・行先・降車駅・乗り換えの具体的な手順",
      "speech": "キャラクターが読み上げる60文字以内の自然な案内文"
    }
  ]
}
`;

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: prompt,
    config: {
      tools: [{ googleSearch: {} }],
      temperature: 0.2,
    },
  });

  const rawText = response.text || "";
  const parsed = extractJsonObject(rawText);
  const routePlan = parsed ? sanitizeRoutePlan(parsed, params.message) : null;

  if (routePlan) {
    const first = routePlan.steps[0];
    const metaParts = [
      routePlan.totalDurationText ? `所要目安: ${routePlan.totalDurationText}` : "",
      routePlan.fareText ? `運賃目安: ${routePlan.fareText}` : "",
    ]
      .filter(Boolean)
      .join(" / ");

    const reply = [
      routePlan.summary,
      metaParts ? `（${metaParts}）` : "",
      `まずはステップ1：${first.title} — ${first.detail}`,
    ]
      .filter(Boolean)
      .join("\n");

    return { reply, routePlan };
  }

  return {
    reply: rawText.trim() || "経路を調べたが、うまくまとめられなかったのじゃ。もう一度試すがよい。",
    routePlan: null,
  };
}

async function generateGeneralChat(params: {
  message: string;
  history?: Array<{ role?: string; content?: string }>;
  characterId?: string;
}): Promise<string> {
  if (!ai) {
    return "APIキーが設定されていないのじゃ。サーバーの環境変数を確認するがよい。";
  }

  const charStyle =
    params.characterId === "robo"
      ? "あなたは元気な案内ロボット「ナビロボ」です。明るく親しみやすく短めに答えてください。"
      : "あなたは落ち着いた魚の案内役「コイロボ（長老キャラ）」です。「〜のじゃ」「〜であるぞ」などの威厳ある優しい口調で簡潔に答えてください。";

  const historyLines = Array.isArray(params.history)
    ? params.history
        .slice(-6)
        .map((h) => `${h.role === "assistant" ? "AI" : "User"}: ${String(h.content || "")}`)
        .join("\n")
    : "";

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: `${charStyle}\n${historyLines ? `${historyLines}\n` : ""}ユーザー: ${params.message}`,
    config: {
      tools: [{ googleSearch: {} }],
      temperature: 0.5,
    },
  });

  return (response.text || "").trim() || "うむ、うまく聞き取れなかったのじゃ。もう一度話すのじゃ。";
}

app.post("/api/chat", async (req, res) => {
  try {
    const clientId = getClientId(req);
    const pro = isProRequest(req);

    let remaining = FREE_PLAN_LIMIT;
    if (!pro) {
      const usage = checkAndIncrementFreeUsage(clientId);
      if (!usage.allowed) {
        return res.status(402).json({
          error: "FREE_LIMIT_REACHED",
          message: "無料プランの上限（5回）に達しました。",
          remaining: 0,
        });
      }
      remaining = usage.remaining;
    }

    const message = String(req.body?.message || "").trim();
    if (!message) {
      return res.status(400).json({ error: "EMPTY_MESSAGE", message: "メッセージが空です。" });
    }

    const history = Array.isArray(req.body?.history) ? req.body.history : [];
    const location = req.body?.location || null;
    const characterId = String(req.body?.characterId || "koi");

    if (looksLikeTransitQuery(message)) {
      const { reply, routePlan } = await generateTransitPlanWithSearch({
        message,
        history,
        location,
        characterId,
      });
      return res.json({
        reply,
        routePlan,
        remaining,
        isPro: pro,
      });
    }

    const reply = await generateGeneralChat({
      message,
      history,
      characterId,
    });

    return res.json({
      reply,
      routePlan: null,
      remaining,
      isPro: pro,
    });
  } catch (err) {
    console.error("/api/chat error:", err);
    return res.status(500).json({
      reply: "通信や検索でエラーが起きたのじゃ。少し待ってからもう一度試すがよい。",
      routePlan: null,
    });
  }
});

app.post("/api/route", async (req, res) => {
  try {
    const message = String(req.body?.message || req.body?.query || "").trim();
    if (!message) {
      return res.status(400).json({ error: "EMPTY_QUERY", message: "目的地や経路を指定してください。" });
    }
    const { reply, routePlan } = await generateTransitPlanWithSearch({
      message,
      history: Array.isArray(req.body?.history) ? req.body.history : [],
      location: req.body?.location || null,
      characterId: String(req.body?.characterId || "koi"),
    });
    return res.json({ reply, routePlan });
  } catch (err) {
    console.error("/api/route error:", err);
    return res.status(500).json({
      reply: "経路検索中にエラーが起きたのじゃ。",
      routePlan: null,
    });
  }
});

app.get("/api/health", (_req, res) => {
  res.json({ ok: true, model: MODEL_NAME });
});

app.listen(PORT, () => {
  console.log(`Server listening on http://localhost:${PORT}`);
});