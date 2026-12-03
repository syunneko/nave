import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

app.use(express.json());
app.use(express.static(path.join(__dirname, "public")));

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
      lineName:
        typeof leg.lineName === "string" && leg.lineName ? leg.lineName : "移動",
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
    routeId:
      typeof obj.routeId === "string" && obj.routeId ? obj.routeId : fallbackId,
    summary:
      typeof obj.summary === "string" && obj.summary ? obj.summary : "おすすめ経路",
    durationMinutes:
      typeof obj.durationMinutes === "number" && Number.isFinite(obj.durationMinutes)
        ? obj.durationMinutes
        : 30,
    fareYen:
      typeof obj.fareYen === "number" && Number.isFinite(obj.fareYen)
        ? obj.fareYen
        : 500,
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

app.post("/api/chat", async (req, res) => {
  const {
    message,
    history = [],
    activeRouteSummary = "",
    originCoords = null,
    destinationHint = "",
  } = (req.body || {}) as {
    message?: string;
    history?: Array<{ role: "user" | "assistant"; text: string }>;
    activeRouteSummary?: string;
    originCoords?: [number, number] | null;
    destinationHint?: string;
  };

  const cleanMessage = (message || "").trim();
  if (!cleanMessage) {
    res.status(400).json({ error: "メッセージが空です" });
    return;
  }

  const destText = destinationHint.trim();
  const coordsText =
    Array.isArray(originCoords) && originCoords.length === 2
      ? `緯度 ${originCoords[0]}, 経度 ${originCoords[1]}`
      : "";

  const fallbackReply = destText
    ? `ピピッ♪ 近くの駅やバス停を確認して、${destText}へ向かう電車やバスの候補を調べたよロボ。出発地の最寄り駅・バス停から路線を確認して、案内画面で詳しく検索するのもおすすめだよ♪`
    : `ピピッ♪ 近くの駅やバス停を探すときは、現在地や周辺エリアから最寄りの駅・バス停を確認して、行きたい場所への電車やバスを案内するよロボ。行きたい場所があれば教えてね♪`;

  const effectiveApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!effectiveApiKey) {
    res.json({ reply: fallbackReply });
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
        {
          role: "user" as const,
          parts: [
            {
              text: [
                cleanMessage,
                coordsText ? `（測位座標: ${coordsText}）` : "",
                destText ? `（行きたい場所・目的地候補: ${destText}）` : "",
              ]
                .filter(Boolean)
                .join(" "),
            },
          ],
        },
      ],
      config: {
        systemInstruction: [
          "あなたは明るく親しみやすい案内ロボット『ナビロボ』です。",
          "語尾は『〜だロボ』『〜だよ』『〜ね♪』などを自然に使い、音声読み上げでも聞き取りやすい日本語で返答してください。",
          "ユーザーから『近くの駅』『近くのバス（バス停）』『乗れるバス・電車』について聞かれた場合は、以下をわかりやすく案内してください：",
          "1. 近くの駅やバス停の探し方・候補の目安（出発地や座標情報がある場合）",
          "2. 行きたい場所（目的地）が指定されている場合は、その最寄り駅・バス停から乗れる電車・バス路線や乗り継ぎの考え方・目安時間",
          "3. 目的地がまだ決まっていない場合は『どこに行きたいか教えてね♪』と促す",
          activeRouteSummary ? `現在の案内状況：${activeRouteSummary}` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        maxOutputTokens: 380,
        temperature: 0.5,
      },
    });

    const reply = (response.text || "").trim() || fallbackReply;
    res.json({ reply });
  } catch (err) {
    console.warn("チャットフォールバック:", err);
    res.json({ reply: fallbackReply });
  }
});

app.post("/api/search", async (req, res) => {
  const {
    origin = "",
    destination = "",
    includeFlight = true,
    preference = "shortest",
    userNote = "",
  } = (req.body || {}) as {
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
    res.json(fallback);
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
        });
        return;
      }
    }

    res.json(fallback);
  } catch (err) {
    console.warn("経路検索フォールバック:", err);
    res.json(fallback);
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`サーバー起動完了: http://0.0.0.0:${PORT}`);
});