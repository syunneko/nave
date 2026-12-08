import express, { Request, Response } from "express";
import cors from "cors";
import dotenv from "dotenv";
import path from "path";
import Stripe from "stripe";
import { GoogleGenAI } from "@google/genai";

dotenv.config();

const app = express();
const PORT = Number(process.env.PORT || 3000);

app.use(cors());
app.use(express.json({ limit: "2mb" }));
app.use(express.static(path.join(process.cwd(), "public")));

const geminiApiKey =
  process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || "";
const ai = geminiApiKey ? new GoogleGenAI({ apiKey: geminiApiKey }) : null;
const MODEL_NAME = process.env.GEMINI_MODEL || "gemini-2.5-flash";

// .env の SUBSCRIPTION_ENABLED=false でサブスクなしテストモード（無制限）になる
const SUBSCRIPTION_ENABLED =
  String(process.env.SUBSCRIPTION_ENABLED ?? "true").trim().toLowerCase() !==
  "false";

const stripeSecretKey = (process.env.STRIPE_SECRET_KEY || "").trim();
const stripe =
  SUBSCRIPTION_ENABLED && stripeSecretKey ? new Stripe(stripeSecretKey) : null;

const FREE_PLAN_LIMIT = 5;
const usageStore = new Map<string, number>();

export interface RouteStep {
  stepNumber: number;
  title: string;
  mode:
    | "subway"
    | "train"
    | "shinkansen"
    | "bus"
    | "walk"
    | "ferry"
    | "other";
  lineName: string;
  boarding: string;
  alighting: string;
  durationMinutes: number | null;
  durationText: string;
  fareText: string;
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

interface ChatHistoryItem {
  role?: string;
  content?: string;
}

interface GeoLocationInput {
  lat?: number;
  lng?: number;
}

function getClientId(req: Request): string {
  const headerId = String(req.header("x-client-id") || "").trim();
  if (headerId) return headerId;
  const ip = req.ip || req.socket.remoteAddress || "anonymous";
  return `ip_${ip}`;
}

function getCheckoutSessionId(req: Request): string {
  const headerSession = String(
    req.header("x-checkout-session-id") || ""
  ).trim();
  if (headerSession) return headerSession;
  const querySession = String(req.query.session_id || "").trim();
  return querySession;
}

async function verifyStripeSessionActive(sessionId: string): Promise<boolean> {
  if (!SUBSCRIPTION_ENABLED) return true;

  const trimmed = sessionId.trim();
  if (!trimmed) return false;

  if (!stripe) {
    return false;
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(trimmed, {
      expand: ["subscription"],
    });

    const isCompleted =
      session.status === "complete" || session.payment_status === "paid";
    if (!isCompleted) return false;

    if (session.mode === "subscription" && session.subscription) {
      const sub =
        typeof session.subscription === "string"
          ? await stripe.subscriptions.retrieve(session.subscription)
          : session.subscription;
      return sub.status === "active" || sub.status === "trialing";
    }

    return true;
  } catch (err) {
    console.error("Stripe session verification failed:", err);
    return false;
  }
}

function checkAndIncrementFreeUsage(clientId: string): {
  allowed: boolean;
  remaining: number;
} {
  if (!SUBSCRIPTION_ENABLED) {
    return { allowed: true, remaining: 9999 };
  }
  const used = usageStore.get(clientId) ?? 0;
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
    /(行き方|ルート|経路|乗り換え|乗換|何分|どれくらい|時間|運賃|料金|電車|地下鉄|新幹線|バス|徒歩|駅|港|空港|向かい|行きたい|行きた)/i.test(
      t
    ) && /(から|まで|へ|→|⇒|〜|～|行きたい|行きた)/i.test(t)
  );
}

function extractJsonObject(raw: string): Record<string, unknown> | null {
  const text = String(raw || "").trim();
  if (!text) return null;

  const fencedMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch?.[1] ? fencedMatch[1].trim() : text;

  const firstBrace = candidate.indexOf("{");
  const lastBrace = candidate.lastIndexOf("}");
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    return null;
  }

  try {
    const parsed: unknown = JSON.parse(
      candidate.slice(firstBrace, lastBrace + 1)
    );
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

function normalizeMode(rawMode: unknown): RouteStep["mode"] {
  const m = String(rawMode || "").toLowerCase();
  if (m.includes("shinkansen") || m.includes("新幹線")) return "shinkansen";
  if (m.includes("subway") || m.includes("地下鉄") || m.includes("メトロ")) {
    return "subway";
  }
  if (
    m.includes("train") ||
    m.includes("jr") ||
    m.includes("電車") ||
    m.includes("鉄道") ||
    m.includes("私鉄")
  ) {
    return "train";
  }
  if (m.includes("bus") || m.includes("バス")) return "bus";
  if (m.includes("walk") || m.includes("徒歩")) return "walk";
  if (m.includes("ferry") || m.includes("船") || m.includes("フェリー")) {
    return "ferry";
  }
  return "other";
}

function sanitizeRoutePlan(
  parsed: Record<string, unknown>,
  fallbackQuery: string
): RoutePlan | null {
  const rawSteps = Array.isArray(parsed.steps) ? parsed.steps : [];
  const steps: RouteStep[] = [];

  for (let idx = 0; idx < rawSteps.length; idx += 1) {
    const item: unknown = rawSteps[idx];
    if (!item || typeof item !== "object" || Array.isArray(item)) continue;
    const obj = item as Record<string, unknown>;

    const lineName = String(obj.lineName ?? obj.line ?? "").trim();
    const boarding = String(obj.boarding ?? obj.from ?? "").trim();
    const alighting = String(obj.alighting ?? obj.to ?? "").trim();

    const rawMinutes = Number(obj.durationMinutes);
    const durationMinutes =
      Number.isFinite(rawMinutes) && rawMinutes > 0
        ? Math.round(rawMinutes)
        : null;

    const durationText =
      String(obj.durationText ?? "").trim() ||
      (durationMinutes !== null ? `約${durationMinutes}分` : "");

    const fareText = String(obj.fareText ?? "").trim();

    const title =
      String(obj.title ?? "").trim() ||
      (lineName
        ? `${lineName}${durationText ? `（${durationText}）` : ""}`
        : `ステップ${steps.length + 1}`);

    const builtDetail = [
      boarding && alighting ? `${boarding}から乗車し、${alighting}で下車` : "",
      fareText ? `運賃目安 ${fareText}` : "",
    ]
      .filter(Boolean)
      .join("。");

    const detail = String(obj.detail ?? "").trim() || builtDetail;
    if (!detail && !lineName) continue;

    const speech = String(
      obj.speech ??
        `${title}。${detail}${durationText ? `。目安は${durationText}じゃ。` : "。"}`
    ).trim();

    steps.push({
      stepNumber: steps.length + 1,
      title,
      mode: normalizeMode(obj.mode),
      lineName,
      boarding,
      alighting,
      durationMinutes,
      durationText,
      fareText,
      detail,
      speech,
    });
  }

  if (steps.length === 0) return null;

  const origin = String(parsed.origin ?? "出発地").trim() || "出発地";
  const destination =
    String(parsed.destination ?? fallbackQuery).trim() || fallbackQuery;
  const totalDurationText = String(parsed.totalDurationText ?? "").trim();
  const fareText = String(parsed.fareText ?? "").trim();
  const summary =
    String(parsed.summary ?? "").trim() ||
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

function formatHistoryLines(history: unknown): string {
  if (!Array.isArray(history)) return "";
  const lines: string[] = [];
  const startIdx = Math.max(0, history.length - 6);
  for (let i = startIdx; i < history.length; i += 1) {
    const entry: unknown = history[i];
    if (!entry || typeof entry !== "object") continue;
    const item = entry as ChatHistoryItem;
    const roleLabel = item.role === "assistant" ? "案内役" : "利用者";
    const contentText = String(item.content ?? "").trim();
    if (contentText) {
      lines.push(`${roleLabel}: ${contentText}`);
    }
  }
  return lines.join("\n");
}

function formatLocationText(location: unknown): string {
  if (!location || typeof location !== "object") {
    return "現在地GPS: 指定なし";
  }
  const loc = location as GeoLocationInput;
  if (
    typeof loc.lat === "number" &&
    Number.isFinite(loc.lat) &&
    typeof loc.lng === "number" &&
    Number.isFinite(loc.lng)
  ) {
    return `現在地GPS: 緯度 ${loc.lat.toFixed(5)}, 経度 ${loc.lng.toFixed(5)}`;
  }
  return "現在地GPS: 指定なし";
}

async function generateTransitPlanWithSearch(params: {
  message: string;
  history?: unknown;
  location?: unknown;
  characterId?: string;
}): Promise<{ reply: string; routePlan: RoutePlan | null }> {
  if (!ai) {
    return {
      reply:
        "APIキーが設定されていないのじゃ。サーバーの環境変数を確認するがよい。",
      routePlan: null,
    };
  }

  const locText = formatLocationText(params.location);
  const historyLines = formatHistoryLines(params.history);

  const prompt = `
あなたは日本全国の公共交通機関（JR在来線・新幹線・地下鉄・私鉄・路線バス・高速バス・フェリー・徒歩）を正確に案内するナビゲーションAIです。

【厳守ルール】
1. 必ずGoogle検索ツールを使って、出発地から目的地までの「実際の路線名」「実際の停車駅・停留所」「現実的な所要時間」「運賃目安」を確認してから回答してください。
2. 特定の路線に無理やり直通させないでください。その路線が通っていない駅を「下車（alighting）」に指定するのは厳禁です。
3. 乗り換えが必要な場合は、必ず乗換駅・乗換バス停ごとにステップを分割してください（ステップ1の「alighting」とステップ2の「boarding」が自然につながるようにすること）。
4. 距離や乗換を推測で短縮して「数十分で着く」など誤った時間案内をしないでください。
5. 徒歩移動（出発地→最寄り駅、乗換移動、降車駅→目的地）がある場合も分かりやすくステップに含めてください。

${locText}
${historyLines ? `直近の会話:\n${historyLines}\n` : ""}
利用者のリクエスト: ${params.message}

以下のJSON形式のみで出力してください（Markdownのコードブロックや前置き・後書きは一切つけないこと）：
{
  "origin": "出発地名",
  "destination": "目的地名",
  "totalDurationText": "全体の所要時間の目安（例：約1時間45分）",
  "fareText": "合計運賃の目安（例：約1,780円）",
  "summary": "全体概要（1〜2文で簡潔に）",
  "steps": [
    {
      "title": "路線名や移動手段の見出し（例：JR鹿児島本線 快速 小倉行）",
      "mode": "subway | train | shinkansen | bus | walk | ferry | other",
      "lineName": "正確な路線名・バス系統名（徒歩の場合は「徒歩」）",
      "boarding": "乗車駅・乗車バス停・出発地点",
      "alighting": "降車駅・降車バス停・到着地点",
      "durationMinutes": 15,
      "durationText": "約15分",
      "fareText": "約260円",
      "detail": "乗る路線・行先方面・降車駅・乗り換えの具体的な手順",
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
      temperature: 0.1,
    },
  });

  const rawText = String(response.text ?? "");
  const parsed = extractJsonObject(rawText);
  const routePlan = parsed ? sanitizeRoutePlan(parsed, params.message) : null;

  if (routePlan && routePlan.steps.length > 0) {
    const firstStep = routePlan.steps[0];
    const metaParts = [
      routePlan.totalDurationText
        ? `所要目安: ${routePlan.totalDurationText}`
        : "",
      routePlan.fareText ? `運賃目安: ${routePlan.fareText}` : "",
    ]
      .filter(Boolean)
      .join(" / ");

    const firstStepText = firstStep
      ? `まずはステップ1：${firstStep.title} — ${firstStep.detail}`
      : "";

    const reply = [
      routePlan.summary,
      metaParts ? `（${metaParts}）` : "",
      firstStepText,
    ]
      .filter(Boolean)
      .join("\n");

    return { reply, routePlan };
  }

  return {
    reply:
      rawText.trim() ||
      "経路を調べたが、うまくまとめられなかったのじゃ。もう一度試すがよい。",
    routePlan: null,
  };
}

async function generateGeneralChat(params: {
  message: string;
  history?: unknown;
  characterId?: string;
}): Promise<string> {
  if (!ai) {
    return "APIキーが設定されていないのじゃ。サーバーの環境変数を確認するがよい。";
  }

  const charStyle =
    params.characterId === "robo"
      ? "あなたは元気な案内ロボット「ナビロボ」です。明るく親しみやすく短めに答えてください。"
      : "あなたは落ち着いた魚の案内役「コイロボ（長老キャラ）」です。「〜のじゃ」「〜であるぞ」などの威厳ある優しい口調で簡潔に答えてください。";

  const historyLines = formatHistoryLines(params.history);

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: `${charStyle}\n${historyLines ? `${historyLines}\n` : ""}ユーザー: ${params.message}`,
    config: {
      tools: [{ googleSearch: {} }],
      temperature: 0.4,
    },
  });

  return (
    String(response.text ?? "").trim() ||
    "うむ、うまく聞き取れなかったのじゃ。もう一度話すのじゃ。"
  );
}

app.get("/api/config", (_req: Request, res: Response) => {
  res.json({
    subscriptionEnabled: SUBSCRIPTION_ENABLED,
    freePlanLimit: FREE_PLAN_LIMIT,
    stripeConfigured: Boolean(stripe),
  });
});

app.post(
  "/api/create-checkout-session",
  async (req: Request, res: Response) => {
    try {
      if (!SUBSCRIPTION_ENABLED) {
        return res.status(400).json({
          error: "SUBSCRIPTION_DISABLED",
          message:
            "現在サブスクなしのテストモード（SUBSCRIPTION_ENABLED=false）で動作中です。",
        });
      }

      if (!stripe) {
        return res.status(500).json({
          error: "STRIPE_NOT_CONFIGURED",
          message:
            "STRIPE_SECRET_KEY が設定されていません。.env を確認してください。",
        });
      }

      const clientId = getClientId(req);
      const originHeader = String(req.header("origin") || "").trim();
      const hostHeader = String(req.get("host") || "").trim();
      const protocol = String(
        req.header("x-forwarded-proto") || req.protocol || "http"
      ).trim();

      const rawBaseUrl =
        (process.env.APP_URL || "").trim() ||
        originHeader ||
        (hostHeader
          ? `${protocol}://${hostHeader}`
          : `http://localhost:${PORT}`);
      const baseUrl = rawBaseUrl.replace(/\/+$/, "");

      const session = await stripe.checkout.sessions.create({
        mode: "subscription",
        line_items: [
          {
            price_data: {
              currency: "jpy",
              product_data: {
                name: "ナビロボ・コイロボ 月額無制限プラン",
                description:
                  "音声対話・公共交通機関の経路＆運賃案内が無制限になります。",
              },
              unit_amount: 500,
              recurring: {
                interval: "month",
              },
            },
            quantity: 1,
          },
        ],
        client_reference_id: clientId,
        metadata: { clientId },
        success_url: `${baseUrl}/?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${baseUrl}/?checkout_canceled=1`,
      });

      if (!session.url) {
        return res.status(500).json({
          error: "NO_CHECKOUT_URL",
          message: "StripeのCheckout URLが取得できませんでした。",
        });
      }

      return res.json({
        url: session.url,
        sessionId: session.id,
      });
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : String(err);
      console.error("/api/create-checkout-session error:", errMsg);
      return res.status(500).json({
        error: "CHECKOUT_SESSION_ERROR",
        message: `決済ページの作成に失敗しました: ${errMsg}`,
      });
    }
  }
);

app.get(
  "/api/verify-checkout-session",
  async (req: Request, res: Response) => {
    try {
      if (!SUBSCRIPTION_ENABLED) {
        return res.json({
          active: true,
          subscriptionEnabled: false,
        });
      }

      const sessionId = getCheckoutSessionId(req);
      if (!sessionId) {
        return res.status(400).json({
          active: false,
          error: "MISSING_SESSION_ID",
          message: "セッションIDが指定されていません。",
        });
      }

      const active = await verifyStripeSessionActive(sessionId);
      return res.json({
        active,
        sessionId,
        subscriptionEnabled: true,
      });
    } catch (err) {
      console.error("/api/verify-checkout-session error:", err);
      return res.status(500).json({
        active: false,
        error: "VERIFY_ERROR",
        message: "サブスクリプション状態の確認に失敗しました。",
      });
    }
  }
);

app.post("/api/chat", async (req: Request, res: Response) => {
  try {
    const clientId = getClientId(req);
    const sessionId = getCheckoutSessionId(req);
    const pro = !SUBSCRIPTION_ENABLED
      ? true
      : sessionId
        ? await verifyStripeSessionActive(sessionId)
        : false;

    let remaining = FREE_PLAN_LIMIT;
    if (SUBSCRIPTION_ENABLED && !pro) {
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

    const body =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};

    const message = String(body.message ?? "").trim();
    if (!message) {
      return res
        .status(400)
        .json({ error: "EMPTY_MESSAGE", message: "メッセージが空です。" });
    }

    const history = body.history;
    const location = body.location ?? null;
    const characterId = String(body.characterId ?? "koi");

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
        remaining: SUBSCRIPTION_ENABLED ? remaining : 9999,
        isPro: pro,
        subscriptionEnabled: SUBSCRIPTION_ENABLED,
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
      remaining: SUBSCRIPTION_ENABLED ? remaining : 9999,
      isPro: pro,
      subscriptionEnabled: SUBSCRIPTION_ENABLED,
    });
  } catch (err) {
    console.error("/api/chat error:", err);
    return res.status(500).json({
      reply:
        "通信や検索でエラーが起きたのじゃ。少し待ってからもう一度試すがよい。",
      routePlan: null,
    });
  }
});

app.post("/api/route", async (req: Request, res: Response) => {
  try {
    const body =
      req.body && typeof req.body === "object"
        ? (req.body as Record<string, unknown>)
        : {};

    const message = String(body.message ?? body.query ?? "").trim();
    if (!message) {
      return res.status(400).json({
        error: "EMPTY_QUERY",
        message: "目的地や経路を指定してください。",
      });
    }

    const { reply, routePlan } = await generateTransitPlanWithSearch({
      message,
      history: body.history,
      location: body.location ?? null,
      characterId: String(body.characterId ?? "koi"),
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

app.get("/api/health", (_req: Request, res: Response) => {
  res.json({
    ok: true,
    model: MODEL_NAME,
    subscriptionEnabled: SUBSCRIPTION_ENABLED,
    stripeConfigured: Boolean(stripe),
  });
});

app.listen(PORT, () => {
  console.log(
    `Server listening on http://localhost:${PORT} (SUBSCRIPTION_ENABLED=${SUBSCRIPTION_ENABLED})`
  );
});