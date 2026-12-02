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

const stripe = stripeSecretKey
  ? new Stripe(stripeSecretKey)
  : null;

type SubscriptionPlan = "free" | "plus";

interface UserSubscriptionRecord {
  plan: SubscriptionPlan;
  stripeCustomerId?: string;
  stripeSubscriptionId?: string;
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
      const userId = session.client_reference_id || session.metadata?.userId || "guest_user";
      const customerId =
        typeof session.customer === "string" ? session.customer : session.customer?.id;
      const subscriptionId =
        typeof session.subscription === "string"
          ? session.subscription
          : session.subscription?.id;

      setUserPlanById(userId, "plus", customerId, subscriptionId);
    } else if (
      event.type === "customer.subscription.deleted" ||
      event.type === "invoice.payment_failed"
    ) {
      const obj = event.data.object as { customer?: string | Stripe.Customer | null };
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

app.get("/", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

// 現在のサブスク状態と残り利用回数を返す（クライアント申告の plan は信用しない）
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

// Stripe Checkout セッション作成（未設定時はローカルテスト用に即時有効化も可）
app.post("/api/subscription/checkout", async (req, res) => {
  const { userId = "guest_user" } = (req.body || {}) as { userId?: string };
  const sub = getUserSub(userId);

  if (!stripe || !stripePriceIdPlus) {
    // テスト環境で Stripe キー未設定の場合のみフォールバック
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

// Stripe Customer Portal（解約・支払い方法変更）
app.post("/api/subscription/portal", async (req, res) => {
  const { userId = "guest_user" } = (req.body || {}) as { userId?: string };
  const sub = getUserSub(userId);

  if (!stripe || !sub.stripeCustomerId) {
    res.status(400).json({ error: "管理ポータルを利用できる契約情報がありません。" });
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

// 決済完了リダイレクト後の検証（Webhook遅延対策）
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
        typeof session.customer === "string" ? session.customer : session.customer?.id;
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

// チャットAPI（サーバー側の契約プラン＆回数制限を適用）
app.post("/api/chat", async (req, res) => {
  const {
    userId = "guest_user",
    message,
    history = [],
    activeRouteSummary = "",
  } = req.body as {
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
    res.json({ reply: fallbackReply, usage: { searchCount: sub.searchCount, chatCount: sub.chatCount } });
    return;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: effectiveApiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        ...(Array.isArray(history) ? history.slice(-8) : []).map((turn) => ({
          role: turn.role === "assistant" ? ("model" as const) : ("user" as const),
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
    res.json({ reply, usage: { searchCount: sub.searchCount, chatCount: sub.chatCount } });
  } catch (err) {
    console.warn("チャットフォールバック:", err);
    res.json({ reply: fallbackReply, usage: { searchCount: sub.searchCount, chatCount: sub.chatCount } });
  }
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`サーバー起動完了: http://0.0.0.0:${PORT}`);
});