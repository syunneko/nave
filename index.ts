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

const SUBSCRIPTION_ENABLED =
  String(process.env.SUBSCRIPTION_ENABLED ?? "false").trim().toLowerCase() ===
  "true";

const stripeSecretKey = (process.env.STRIPE_SECRET_KEY || "").trim();
const stripe =
  SUBSCRIPTION_ENABLED && stripeSecretKey ? new Stripe(stripeSecretKey) : null;

const FREE_PLAN_LIMIT = 5;
const usageStore = new Map<string, number>();

function getClientId(req: Request): string {
  const headerId = String(req.header("x-client-id") || "").trim();
  if (headerId) return headerId;
  const ip = req.ip || req.socket.remoteAddress || "anonymous";
  return `ip_${ip}`;
}

function getSessionId(req: Request): string {
  return String(
    req.header("x-checkout-session-id") || req.query.session_id || ""
  ).trim();
}

async function isActiveSubscription(sessionId: string): Promise<boolean> {
  if (!SUBSCRIPTION_ENABLED) return true;
  if (!sessionId || !stripe) return false;
  try {
    const session = await stripe.checkout.sessions.retrieve(sessionId, {
      expand: ["subscription"],
    });
    const paid =
      session.status === "complete" || session.payment_status === "paid";
    if (!paid) return false;
    if (session.mode === "subscription" && session.subscription) {
      const sub =
        typeof session.subscription === "string"
          ? await stripe.subscriptions.retrieve(session.subscription)
          : session.subscription;
      return sub.status === "active" || sub.status === "trialing";
    }
    return true;
  } catch (err) {
    console.error("Stripe verify error:", err);
    return false;
  }
}

function consumeFreeQuota(clientId: string): {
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
  const next = used + 1;
  usageStore.set(clientId, next);
  return { allowed: true, remaining: Math.max(0, FREE_PLAN_LIMIT - next) };
}

async function askAssistant(message: string, characterId: string): Promise<string> {
  if (!ai) {
    return `（テスト応答）${message} について確認したぞ。GEMINI_API_KEY を設定するとAI案内が有効になるのじゃ。`;
  }

  const persona =
    characterId === "robo"
      ? "あなたは明るい案内ロボット「ナビロボ」です。経路・乗り換え・運賃・一般質問に簡潔に答えてください。"
      : "あなたは落ち着いた魚の案内役「コイロボ（長老キャラ）」です。「〜のじゃ」「〜であるぞ」の口調で経路・乗り換え・運賃・一般質問に簡潔に答えてください。";

  const response = await ai.models.generateContent({
    model: MODEL_NAME,
    contents: `${persona}\n質問: ${message}`,
    config: {
      tools: [{ googleSearch: {} }],
      temperature: 0.2,
    },
  });

  return String(response.text ?? "").trim() || "うまく答えられなかったのじゃ。";
}

app.get("/api/config", (_req: Request, res: Response) => {
  res.json({
    subscriptionEnabled: SUBSCRIPTION_ENABLED,
    freePlanLimit: FREE_PLAN_LIMIT,
    stripeConfigured: Boolean(stripe),
  });
});

app.post("/api/create-checkout-session", async (req: Request, res: Response) => {
  try {
    if (!SUBSCRIPTION_ENABLED) {
      return res.status(400).json({
        error: "SUBSCRIPTION_DISABLED",
        message: "テストモード中は決済不要です。",
      });
    }
    if (!stripe) {
      return res.status(500).json({
        error: "STRIPE_NOT_CONFIGURED",
        message: "STRIPE_SECRET_KEY が未設定です。",
      });
    }

    const clientId = getClientId(req);
    const origin =
      String(req.header("origin") || "").trim() ||
      (process.env.APP_URL || "").trim() ||
      `http://localhost:${PORT}`;
    const baseUrl = origin.replace(/\/+$/, "");

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      line_items: [
        {
          price_data: {
            currency: "jpy",
            product_data: {
              name: "経路・音声案内 月額無制限プラン",
              description: "利用回数制限を解除する月額500円プラン",
            },
            unit_amount: 500,
            recurring: { interval: "month" },
          },
          quantity: 1,
        },
      ],
      client_reference_id: clientId,
      success_url: `${baseUrl}/?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${baseUrl}/?canceled=1`,
    });

    return res.json({ url: session.url, sessionId: session.id });
  } catch (err) {
    console.error("Checkout error:", err);
    return res.status(500).json({
      error: "CHECKOUT_ERROR",
      message: "決済セッションの作成に失敗しました。",
    });
  }
});

app.get("/api/verify-checkout-session", async (req: Request, res: Response) => {
  const sessionId = getSessionId(req);
  const active = await isActiveSubscription(sessionId);
  res.json({ active, subscriptionEnabled: SUBSCRIPTION_ENABLED });
});

app.post("/api/chat", async (req: Request, res: Response) => {
  try {
    const message = String(req.body?.message ?? "").trim();
    if (!message) {
      return res.status(400).json({
        error: "EMPTY_MESSAGE",
        message: "メッセージを入力してください。",
      });
    }

    const clientId = getClientId(req);
    const sessionId = getSessionId(req);
    const pro = await isActiveSubscription(sessionId);

    let remaining = 9999;
    if (SUBSCRIPTION_ENABLED && !pro) {
      const quota = consumeFreeQuota(clientId);
      if (!quota.allowed) {
        return res.status(402).json({
          error: "LIMIT_REACHED",
          paywallRequired: true,
          remaining: 0,
          message: "無料枠（5回）の上限に達しました。月額500円プランをご検討ください。",
        });
      }
      remaining = quota.remaining;
    }

    const characterId = req.body?.characterId === "robo" ? "robo" : "koi";
    const reply = await askAssistant(message, characterId);

    return res.json({
      reply,
      remaining,
      isPro: pro,
      subscriptionEnabled: SUBSCRIPTION_ENABLED,
    });
  } catch (err) {
    console.error("/api/chat error:", err);
    return res.status(500).json({
      error: "CHAT_ERROR",
      message: "サーバー側でエラーが発生しました。",
    });
  }
});

app.get("*", (_req: Request, res: Response) => {
  res.sendFile(path.join(process.cwd(), "public", "index.html"));
});

app.listen(PORT, () => {
  console.log(
    `Server listening on http://localhost:${PORT} (SUBSCRIPTION_ENABLED=${SUBSCRIPTION_ENABLED})`
  );
});