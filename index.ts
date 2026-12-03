import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import Stripe from "stripe";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

const stripeSecretKey = (process.env.STRIPE_SECRET_KEY || "").trim();
const stripePriceIdPlus = (process.env.STRIPE_PRICE_ID_PLUS || "").trim();
const stripeWebhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || "").trim();
const appUrl = (process.env.APP_URL || "http://localhost:3000").replace(/\/+$/, "");

const stripe = stripeSecretKey ? new Stripe(stripeSecretKey) : null;

type SubscriptionPlan = "free" | "plus";

interface UserSubscriptionRecord {
  plan: SubscriptionPlan;
  stripeCustomerId?: string | undefined;
  stripeSubscriptionId?: string | undefined;
  date: string;
  searchCount: number;
  chatCount: number;
}

const userSubscriptions = new Map<string, UserSubscriptionRecord>();
const FREE_SEARCH_LIMIT = 10;
const FREE_CHAT_LIMIT = 30;

function todayKey(): string {
  const d = new Date();
  return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`;
}

function getUserSub(userId = "guest_user"): UserSubscriptionRecord {
  const today = todayKey();
  const existing = userSubscriptions.get(userId);
  if (!existing) {
    const initial: UserSubscriptionRecord = {
      plan: "free",
      stripeCustomerId: undefined,
      stripeSubscriptionId: undefined,
      date: today,
      searchCount: 0,
      chatCount: 0,
    };
    userSubscriptions.set(userId, initial);
    return initial;
  }
  if (existing.date !== today) {
    existing.date = today;
    existing.searchCount = 0;
    existing.chatCount = 0;
  }
  return existing;
}

function setUserPlanById(
  userId: string,
  plan: SubscriptionPlan,
  customerId?: string,
  subscriptionId?: string
) {
  const sub = getUserSub(userId);
  sub.plan = plan;
  if (customerId) sub.stripeCustomerId = customerId;
  if (subscriptionId) sub.stripeSubscriptionId = subscriptionId;
}

function setUserPlanByCustomerId(customerId: string, plan: SubscriptionPlan) {
  for (const sub of userSubscriptions.values()) {
    if (sub.stripeCustomerId === customerId) {
      sub.plan = plan;
    }
  }
}

// Webhook は署名検証のため raw body を先に受ける
app.post(
  "/api/webhook",
  express.raw({ type: "application/json" }),
  (req, res) => {
    if (!stripe || !stripeWebhookSecret) {
      res.status(400).send("Stripe Webhook is not configured");
      return;
    }

    const sig = req.headers["stripe-signature"];
    if (!sig || typeof sig !== "string") {
      res.status(400).send("Missing Stripe-Signature header");
      return;
    }

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(req.body, sig, stripeWebhookSecret);
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Webhook signature error";
      console.error("Webhook verification failed:", msg);
      res.status(400).send(`Webhook Error: ${msg}`);
      return;
    }

    if (event.type === "checkout.session.completed") {
      const session = event.data.object as Stripe.Checkout.Session;
      const userId =
        session.client_reference_id || session.metadata?.userId || "guest_user";
      const customerId =
        typeof session.customer === "string"
          ? session.customer
          : session.customer?.id;
      const subscriptionId =
        typeof session.subscription === "string"
          ? session.subscription
          : session.subscription?.id;

      setUserPlanById(userId, "plus", customerId, subscriptionId);
    } else if (
      event.type === "customer.subscription.deleted" ||
      event.type === "invoice.payment_failed"
    ) {
      const obj = event.data.object as {
        customer?: string | Stripe.Customer | null;
      };
      const customerId =
        typeof obj.customer === "string" ? obj.customer : obj.customer?.id;
      if (customerId) {
        setUserPlanByCustomerId(customerId, "free");
      }
    }

    res.json({ received: true });
  }
);

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

// 現在のサブスク状態と残り利用回数を返す
app.get("/api/subscription/status", (req, res) => {
  const userId = String(req.query.userId || "guest_user");
  const sub = getUserSub(userId);
  res.json({
    plan: sub.plan,
    searchCount: sub.searchCount,
    chatCount: sub.chatCount,
    searchLimit: FREE_SEARCH_LIMIT,
    chatLimit: FREE_CHAT_LIMIT,
    stripeEnabled: Boolean(stripe && stripePriceIdPlus),
  });
});

// Stripe Checkout セッション作成（未設定時はテストモードで即時有効化）
app.post("/api/subscription/checkout", async (req, res) => {
  const { userId = "guest_user" } = (req.body || {}) as { userId?: string };
  const sub = getUserSub(userId);

  if (!stripe || !stripePriceIdPlus) {
    sub.plan = "plus";
    res.json({ plan: "plus", mockActivated: true });
    return;
  }

  try {
    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [{ price: stripePriceIdPlus, quantity: 1 }],
      client_reference_id: userId,
      metadata: { userId },
      ...(sub.stripeCustomerId ? { customer: sub.stripeCustomerId } : {}),
      success_url: `${appUrl}/?checkout=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/?checkout=cancel`,
    });

    res.json({ checkoutUrl: session.url });
  } catch (err) {
    console.error("Checkout session error:", err);
    res.status(500).json({ error: "決済セッションの作成に失敗しました。" });
  }
});

// テストモード用フォールバック（Stripe未設定時の無料プラン切替など）
app.post("/api/subscription/activate", (req, res) => {
  const { userId = "guest_user", plan } = (req.body || {}) as {
    userId?: string;
    plan?: string;
  };

  if (stripe && stripePriceIdPlus) {
    res
      .status(400)
      .json({ error: "Stripe有効時はポータルから変更してください。" });
    return;
  }

  const nextPlan: SubscriptionPlan = plan === "plus" ? "plus" : "free";
  setUserPlanById(userId, nextPlan);
  res.json({ plan: nextPlan });
});

// Stripe Customer Portal（解約・支払い方法変更）
app.post("/api/subscription/portal", async (req, res) => {
  const { userId = "guest_user" } = (req.body || {}) as { userId?: string };
  const sub = getUserSub(userId);

  if (!stripe || !sub.stripeCustomerId) {
    res
      .status(400)
      .json({ error: "管理ポータルを利用できる契約情報がありません。" });
    return;
  }

  try {
    const portalSession = await stripe.billingPortal.sessions.create({
      customer: sub.stripeCustomerId,
      return_url: appUrl,
    });
    res.json({ url: portalSession.url });
  } catch (err) {
    console.error("Portal session error:", err);
    res.status(500).json({ error: "契約管理画面を開けませんでした。" });
  }
});

// 決済完了リダイレクト後の検証
app.post("/api/subscription/verify-session", async (req, res) => {
  const { sessionId, userId = "guest_user" } = (req.body || {}) as {
    sessionId?: string;
    userId?: string;
  };
  const sub = getUserSub(userId);

  if (!stripe || !sessionId) {
    res.json({ plan: sub.plan });
    return;
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId);
    if (session.payment_status === "paid" || session.status === "complete") {
      const customerId =
        typeof session.customer === "string"
          ? session.customer
          : session.customer?.id;
      const subscriptionId =
        typeof session.subscription === "string"
          ? session.subscription
          : session.subscription?.id;
      setUserPlanById(userId, "plus", customerId, subscriptionId);
    }
    res.json({ plan: getUserSub(userId).plan });
  } catch (err) {
    console.warn("Session verify warning:", err);
    res.json({ plan: sub.plan });
  }
});

// チャットAPI
app.post("/api/chat", async (req, res) => {
  const {
    userId = "guest_user",
    message,
    history = [],
    activeRouteSummary = "",
  } = (req.body || {}) as {
    userId?: string;
    message?: string;
    history?: Array<{ role: "user" | "assistant"; text: string }>;
    activeRouteSummary?: string;
  };

  const cleanMessage = (message || "").trim();
  if (!cleanMessage) {
    res.status(400).json({ error: "メッセージが空です" });
    return;
  }

  const sub = getUserSub(userId);
  if (sub.plan !== "plus" && sub.chatCount >= FREE_CHAT_LIMIT) {
    res.status(402).json({
      error: `本日の無料会話上限（${FREE_CHAT_LIMIT}回）に達しました。Plusプランへアップグレードすると無制限でお話しできます。`,
      upgradeRequired: true,
    });
    return;
  }
  sub.chatCount += 1;

  const fallbackReply = /おはよう/.test(cleanMessage)
    ? "ピピッ♪ おはようロボ！今日も元気いっぱいお出かけサポートするよ♪ どこに行きたいかな？"
    : `ピピッ♪ 「${cleanMessage}」だね！お話しできて嬉しいロボ。お出かけのルートを調べたくなったら、いつでも教えてね♪`;

  const effectiveApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!effectiveApiKey) {
    res.json({
      reply: fallbackReply,
      usage: { searchCount: sub.searchCount, chatCount: sub.chatCount },
    });
    return;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: effectiveApiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        ...(Array.isArray(history) ? history.slice(-8) : []).map((turn) => ({
          role:
            turn.role === "assistant" ? ("model" as const) : ("user" as const),
          parts: [{ text: turn.text }],
        })),
        { role: "user" as const, parts: [{ text: cleanMessage }] },
      ],
      config: {
        systemInstruction: [
          "あなたは明るく親しみやすい案内ロボット『ナビロボ』です。",
          "語尾は『〜だロボ』『〜だよ』『〜ね♪』などを自然に使い、音声読み上げでも聞き取りやすい短めの日本語（1〜3文・60〜110文字目安）で返答してください。",
          activeRouteSummary ? `現在の案内状況：${activeRouteSummary}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        maxOutputTokens: 250,
        temperature: 0.7,
      },
    });

    const reply = (response.text || "").trim() || fallbackReply;
    res.json({
      reply,
      usage: { searchCount: sub.searchCount, chatCount: sub.chatCount },
    });
  } catch (err) {
    console.warn("チャットフォールバック:", err);
    res.json({
      reply: fallbackReply,
      usage: { searchCount: sub.searchCount, chatCount: sub.chatCount },
    });
  }
});

interface RouteLeg {
  mode: "flight" | "train" | "bus" | "walk";
  lineName: string;
  durationMinutes: number;
  boardAt: string;
  alightAt: string;
  note?: string | undefined;
}

interface RouteCandidate {
  routeId: string;
  summary: string;
  durationMinutes: number;
  fareYen: number;
  transfers: number;
  legs: RouteLeg[];
}

function normalizeMode(raw: unknown): RouteLeg["mode"] {
  if (raw === "flight" || raw === "train" || raw === "bus" || raw === "walk") {
    return raw;
  }
  return "train";
}

function normalizeCandidate(raw: unknown, fallbackId: string): RouteCandidate | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const rawLegs = Array.isArray(obj.legs) ? obj.legs : [];
  const legs: RouteLeg[] = rawLegs.map((item) => {
    const leg = (item && typeof item === "object"
      ? item
      : {}) as Record<string, unknown>;
    return {
      mode: normalizeMode(leg.mode),
      lineName: typeof leg.lineName === "string" && leg.lineName ? leg.lineName : "移動",
      durationMinutes:
        typeof leg.durationMinutes === "number" && Number.isFinite(leg.durationMinutes)
          ? leg.durationMinutes
          : 15,
      boardAt: typeof leg.boardAt === "string" ? leg.boardAt : "出発地点",
      alightAt: typeof leg.alightAt === "string" ? leg.alightAt : "到着地点",
      note: typeof leg.note === "string" ? leg.note : undefined,
    };
  });

  return {
    routeId: typeof obj.routeId === "string" && obj.routeId ? obj.routeId : fallbackId,
    summary: typeof obj.summary === "string" && obj.summary ? obj.summary : "おすすめ経路",
    durationMinutes:
      typeof obj.durationMinutes === "number" && Number.isFinite(obj.durationMinutes)
        ? obj.durationMinutes
        : 30,
    fareYen:
      typeof obj.fareYen === "number" && Number.isFinite(obj.fareYen) ? obj.fareYen : 500,
    transfers:
      typeof obj.transfers === "number" && Number.isFinite(obj.transfers)
        ? obj.transfers
        : 1,
    legs,
  };
}

function buildFallbackRoutes(
  origin: string,
  destination: string,
  includeFlight: boolean,
  preference: "shortest" | "cheapest"
): { candidates: RouteCandidate[]; bestRouteId: string } {
  const fromLabel = origin || "現在地";
  const toLabel = destination || "目的地";

  const mainRoute: RouteCandidate = {
    routeId: "A",
    summary: `${fromLabel}から${toLabel}への電車・徒歩ルート`,
    durationMinutes: 42,
    fareYen: 580,
    transfers: 1,
    legs: [
      {
        mode: "walk",
        lineName: "徒歩移動",
        durationMinutes: 8,
        boardAt: fromLabel,
        alightAt: `${fromLabel}の最寄り駅`,
        note: "案内表示を確認しながら駅へ向かいます。",
      },
      {
        mode: "train",
        lineName: "主要路線（直通・乗換案内）",
        durationMinutes: 34,
        boardAt: `${fromLabel}の最寄り駅`,
        alightAt: toLabel,
        note: "到着ホームと出口番号を確認して進みます。",
      },
    ],
  };

  const busAlt: RouteCandidate = {
    routeId: "B",
    summary: `${fromLabel}から${toLabel}への路線バス活用ルート`,
    durationMinutes: 50,
    fareYen: 440,
    transfers: 1,
    legs: [
      {
        mode: "bus",
        lineName: "路線バス",
        durationMinutes: 38,
        boardAt: `${fromLabel}近くのバス停`,
        alightAt: `${toLabel}周辺バス停`,
        note: "道路混雑により所要時間が前後する場合があります。",
      },
      {
        mode: "walk",
        lineName: "徒歩移動",
        durationMinutes: 12,
        boardAt: `${toLabel}周辺バス停`,
        alightAt: toLabel,
        note: undefined,
      },
    ],
  };

  const flightAlt: RouteCandidate = {
    routeId: "B",
    summary: `${fromLabel}から${toLabel}への空路・空港連絡ルート`,
    durationMinutes: 75,
    fareYen: 14800,
    transfers: 2,
    legs: [
      {
        mode: "train",
        lineName: "空港アクセス線",
        durationMinutes: 25,
        boardAt: fromLabel,
        alightAt: "最寄り空港",
        note: undefined,
      },
      {
        mode: "flight",
        lineName: "国内線フライト",
        durationMinutes: 50,
        boardAt: "最寄り空港",
        alightAt: `${toLabel}の最寄り空港・駅`,
        note: "搭乗手続きの余裕時間をご確認ください。",
      },
    ],
  };

  const list: RouteCandidate[] = includeFlight
    ? [mainRoute, flightAlt]
    : [mainRoute, busAlt];

  const sorted = [...list].sort((a, b) =>
    preference === "cheapest"
      ? a.fareYen - b.fareYen
      : a.durationMinutes - b.durationMinutes
  );

  return {
    candidates: list,
    bestRouteId: sorted[0]?.routeId ?? "A",
  };
}

// 経路検索API
app.post("/api/search", async (req, res) => {
  const {
    userId = "guest_user",
    origin = "",
    destination = "",
    includeFlight = true,
    preference = "shortest",
    userNote = "",
  } = (req.body || {}) as {
    userId?: string;
    origin?: string;
    destination?: string;
    includeFlight?: boolean;
    preference?: "shortest" | "cheapest";
    userNote?: string;
    originCoords?: [number, number] | null;
  };

  const cleanDest = destination.trim();
  if (!cleanDest) {
    res.status(400).json({ error: "目的地を入力してください。" });
    return;
  }

  const sub = getUserSub(userId);
  if (sub.plan !== "plus" && sub.searchCount >= FREE_SEARCH_LIMIT) {
    res.status(402).json({
      error: `本日の無料検索上限（${FREE_SEARCH_LIMIT}回）に達しました。Plusプランへアップグレードすると無制限で検索できます。`,
      upgradeRequired: true,
    });
    return;
  }
  sub.searchCount += 1;

  const cleanOrigin = origin.trim() || "現在地";
  const prefNormalized: "shortest" | "cheapest" =
    preference === "cheapest" ? "cheapest" : "shortest";
  const fallback = buildFallbackRoutes(
    cleanOrigin,
    cleanDest,
    Boolean(includeFlight),
    prefNormalized
  );

  const effectiveApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!effectiveApiKey) {
    res.json({
      ...fallback,
      usage: { searchCount: sub.searchCount, chatCount: sub.chatCount },
    });
    return;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: effectiveApiKey });
    const prompt = [
      `出発地: ${cleanOrigin}`,
      `目的地: ${cleanDest}`,
      `飛行機利用: ${includeFlight ? "許可" : "不可"}`,
      `優先条件: ${prefNormalized === "cheapest" ? "最安優先" : "最短時間優先"}`,
      userNote ? `要望・メモ: ${userNote}` : "",
      "日本の公共交通機関（電車・バス・徒歩・必要なら飛行機）を使った現実的な経路候補を1〜2件作成してください。",
      "必ず以下のJSON形式のみを出力してください（Markdownのコードブロックは不要）：",
      '{"bestRouteId":"A","candidates":[{"routeId":"A","summary":"概要","durationMinutes":30,"fareYen":500,"transfers":1,"legs":[{"mode":"train","lineName":"路線名","durationMinutes":30,"boardAt":"乗車地","alightAt":"降車地","note":"補足"}]}]}',
      'mode は "flight" | "train" | "bus" | "walk" のいずれかにしてください。',
    ]
      .filter(Boolean)
      .join("\n");

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0.3,
        maxOutputTokens: 1200,
      },
    });

    const rawText = (response.text || "").trim();
    const jsonMatch = rawText.match(/\{[\s\S]*\}/);
    const parsed = jsonMatch
      ? (JSON.parse(jsonMatch[0]) as Record<string, unknown>)
      : null;

    if (parsed && Array.isArray(parsed.candidates) && parsed.candidates.length > 0) {
      const normalized = parsed.candidates
        .map((c, idx) => normalizeCandidate(c, idx === 0 ? "A" : "B"))
        .filter((c): c is RouteCandidate => c !== null);

      const firstCandidate = normalized[0];
      if (firstCandidate) {
        const bestRouteId =
          typeof parsed.bestRouteId === "string" && parsed.bestRouteId
            ? parsed.bestRouteId
            : firstCandidate.routeId;

        res.json({
          candidates: normalized,
          bestRouteId,
          usage: { searchCount: sub.searchCount, chatCount: sub.chatCount },
        });
        return;
      }
    }

    res.json({
      ...fallback,
      usage: { searchCount: sub.searchCount, chatCount: sub.chatCount },
    });
  } catch (err) {
    console.warn("経路検索フォールバック:", err);
    res.json({
      ...fallback,
      usage: { searchCount: sub.searchCount, chatCount: sub.chatCount },
    });
  }
});

// SPAフォールバックはすべての /api/* ルートの後ろに配置
app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`サーバー起動完了: http://0.0.0.0:${PORT}`);
});