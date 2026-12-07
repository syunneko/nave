import "dotenv/config";
import express from "express";
import path from "path";
import { fileURLToPath } from "url";
import { GoogleGenAI } from "@google/genai";
import Stripe from "stripe";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();

const FREE_PLAN_MAX_USES = 5;
const MONTHLY_PLAN_PRICE_YEN = 500;

const stripeSecretKey = (process.env.STRIPE_SECRET_KEY || "").trim();
const stripeWebhookSecret = (process.env.STRIPE_WEBHOOK_SECRET || "").trim();
const stripePriceId = (process.env.STRIPE_PRICE_ID || "").trim();

const stripe = stripeSecretKey ? new Stripe(stripeSecretKey) : null;

interface UserSubscriptionRecord {
  active: boolean;
  status: string;
  customerId?: string | undefined;
  subscriptionId?: string | undefined;
  currentPeriodEnd?: number | undefined;
}

const clientUsageMap = new Map<string, number>();
const clientSubscriptionMap = new Map<string, UserSubscriptionRecord>();
let globalActiveSubscription: UserSubscriptionRecord | null = null;

function getClientIdFromRequest(req: express.Request): string {
  const headerId = req.headers["x-client-id"];
  if (typeof headerId === "string" && headerId.trim()) {
    return headerId.trim().slice(0, 120);
  }
  const bodyId =
    req.body && typeof (req.body as { clientId?: unknown }).clientId === "string"
      ? (req.body as { clientId: string }).clientId.trim()
      : "";
  if (bodyId) return bodyId.slice(0, 120);

  const queryId =
    typeof req.query.clientId === "string" ? req.query.clientId.trim() : "";
  if (queryId) return queryId.slice(0, 120);

  return req.ip || "anonymous";
}

function getSubscriptionForClient(clientId: string): UserSubscriptionRecord {
  const rec = clientSubscriptionMap.get(clientId);
  if (rec && rec.active) return rec;
  if (globalActiveSubscription && globalActiveSubscription.active) {
    return globalActiveSubscription;
  }
  return rec || { active: false, status: "inactive" };
}

async function checkAndConsumeUsage(
  req: express.Request
): Promise<{
  allowed: boolean;
  active: boolean;
  usedCount: number;
  remainingFreeUses: number;
}> {
  const clientId = getClientIdFromRequest(req);
  let sub = getSubscriptionForClient(clientId);

  const sessionIdHeader = req.headers["x-checkout-session-id"];
  const sessionId =
    typeof sessionIdHeader === "string" ? sessionIdHeader.trim() : "";

  if (!sub.active && stripe && sessionId) {
    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (
        session.mode === "subscription" &&
        (session.payment_status === "paid" || session.status === "complete")
      ) {
        sub = {
          active: true,
          status: "active",
          customerId:
            typeof session.customer === "string" ? session.customer : undefined,
          subscriptionId:
            typeof session.subscription === "string"
              ? session.subscription
              : undefined,
        };
        clientSubscriptionMap.set(clientId, sub);
      }
    } catch {
      // セッション取得失敗時は通常判定を継続
    }
  }

  const usedCount = clientUsageMap.get(clientId) ?? 0;

  if (sub.active) {
    return {
      allowed: true,
      active: true,
      usedCount,
      remainingFreeUses: -1,
    };
  }

  if (usedCount >= FREE_PLAN_MAX_USES) {
    return {
      allowed: false,
      active: false,
      usedCount,
      remainingFreeUses: 0,
    };
  }

  const nextUsed = usedCount + 1;
  clientUsageMap.set(clientId, nextUsed);

  return {
    allowed: true,
    active: false,
    usedCount: nextUsed,
    remainingFreeUses: Math.max(0, FREE_PLAN_MAX_USES - nextUsed),
  };
}

app.post(
  "/api/webhook",
  express.raw({ type: "application/json" }),
  (req, res) => {
    if (!stripe || !stripeWebhookSecret) {
      res.status(400).send("Stripe webhook is not configured.");
      return;
    }

    const sig = req.headers["stripe-signature"];
    if (!sig || typeof sig !== "string") {
      res.status(400).send("Missing stripe-signature");
      return;
    }

    let event: Stripe.Event;
    try {
      event = stripe.webhooks.constructEvent(
        req.body,
        sig,
        stripeWebhookSecret
      );
    } catch (err) {
      console.warn("Webhook署名検証エラー:", err);
      res.status(400).send("Webhook signature verification failed");
      return;
    }

    switch (event.type) {
      case "checkout.session.completed": {
        const session = event.data.object as Stripe.Checkout.Session;
        const clientId = (session.client_reference_id || "").trim();
        const record: UserSubscriptionRecord = {
          active: true,
          status: "active",
          customerId:
            typeof session.customer === "string" ? session.customer : undefined,
          subscriptionId:
            typeof session.subscription === "string"
              ? session.subscription
              : undefined,
        };
        if (clientId) {
          clientSubscriptionMap.set(clientId, record);
        } else {
          globalActiveSubscription = record;
        }
        break;
      }
      case "customer.subscription.updated": {
        const sub = event.data.object as Stripe.Subscription;
        const isActive = sub.status === "active" || sub.status === "trialing";
        const periodEnd =
          (sub as unknown as { current_period_end?: number }).current_period_end ??
          sub.items?.data?.[0]?.current_period_end;
        const updatedRecord: UserSubscriptionRecord = {
          active: isActive,
          status: sub.status,
          customerId:
            typeof sub.customer === "string" ? sub.customer : undefined,
          subscriptionId: sub.id,
          currentPeriodEnd: periodEnd,
        };
        for (const [cid, existing] of clientSubscriptionMap.entries()) {
          if (
            existing.subscriptionId === sub.id ||
            (updatedRecord.customerId &&
              existing.customerId === updatedRecord.customerId)
          ) {
            clientSubscriptionMap.set(cid, updatedRecord);
          }
        }
        if (
          globalActiveSubscription &&
          (globalActiveSubscription.subscriptionId === sub.id ||
            (updatedRecord.customerId &&
              globalActiveSubscription.customerId === updatedRecord.customerId))
        ) {
          globalActiveSubscription = updatedRecord;
        }
        break;
      }
      case "customer.subscription.deleted": {
        const sub = event.data.object as Stripe.Subscription;
        const canceledRecord: UserSubscriptionRecord = {
          active: false,
          status: sub.status,
          customerId:
            typeof sub.customer === "string" ? sub.customer : undefined,
          subscriptionId: sub.id,
        };
        for (const [cid, existing] of clientSubscriptionMap.entries()) {
          if (
            existing.subscriptionId === sub.id ||
            (canceledRecord.customerId &&
              existing.customerId === canceledRecord.customerId)
          ) {
            clientSubscriptionMap.set(cid, canceledRecord);
          }
        }
        if (
          globalActiveSubscription &&
          globalActiveSubscription.subscriptionId === sub.id
        ) {
          globalActiveSubscription = canceledRecord;
        }
        break;
      }
      default:
        break;
    }

    res.json({ received: true });
  }
);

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

interface NearbyStop {
  kind: "station" | "bus_stop";
  name: string;
  distanceMeters: number;
  walkMinutes: number;
  boardBufferMinutes: number;
  estimatedReachMinutes: number;
  estimatedArrivalTimeJst: string;
  upcomingDeparturesJst: string[];
  operator?: string | undefined;
}

const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

function getNowJstMinutesOfDay(date = new Date()): {
  timeText: string;
  minutesOfDay: number;
} {
  const parts = new Intl.DateTimeFormat("ja-JP", {
    timeZone: "Asia/Tokyo",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).formatToParts(date);

  const hour = Number(parts.find((p) => p.type === "hour")?.value ?? "0");
  const minute = Number(parts.find((p) => p.type === "minute")?.value ?? "0");
  const minutesOfDay = hour * 60 + minute;

  return {
    timeText: `${String(hour).padStart(2, "0")}:${String(minute).padStart(2, "0")}`,
    minutesOfDay,
  };
}

function formatMinutesOfDayToTime(totalMinutes: number): string {
  const wrapped = ((totalMinutes % 1440) + 1440) % 1440;
  const h = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

function estimateUpcomingDepartures(
  kind: "station" | "bus_stop",
  nowMinutesOfDay: number,
  reachMinutes: number
): string[] {
  const earliestBoardMinutes = nowMinutesOfDay + reachMinutes;
  const headway = kind === "station" ? 8 : 12;
  const firstDeparture = Math.ceil(earliestBoardMinutes / headway) * headway;

  return [
    formatMinutesOfDayToTime(firstDeparture),
    formatMinutesOfDayToTime(firstDeparture + headway),
    formatMinutesOfDayToTime(firstDeparture + headway * 2),
  ];
}

function enrichNearbyStop(
  base: {
    kind: "station" | "bus_stop";
    name: string;
    distanceMeters: number;
    operator?: string | undefined;
  },
  nowMinutesOfDay: number
): NearbyStop {
  const walkMinutes = Math.max(1, Math.ceil(base.distanceMeters / 75));
  const boardBufferMinutes = base.kind === "station" ? 3 : 2;
  const estimatedReachMinutes = walkMinutes + boardBufferMinutes;
  const estimatedArrivalTimeJst = formatMinutesOfDayToTime(
    nowMinutesOfDay + estimatedReachMinutes
  );
  const upcomingDeparturesJst = estimateUpcomingDepartures(
    base.kind,
    nowMinutesOfDay,
    estimatedReachMinutes
  );

  return {
    ...base,
    walkMinutes,
    boardBufferMinutes,
    estimatedReachMinutes,
    estimatedArrivalTimeJst,
    upcomingDeparturesJst,
  };
}

function normalizeMode(raw: unknown): RouteLeg["mode"] {
  if (raw === "flight" || raw === "train" || raw === "bus" || raw === "walk") {
    return raw;
  }
  return "train";
}

function sanitizeVaguePlaceName(
  rawName: string,
  nearestStationName?: string,
  nearestBusStopName?: string
): string {
  const cleaned = rawName.trim();
  if (/(?:都|道|府|県|市|区|町|村|丁目)駅$/.test(cleaned) && nearestStationName) {
    return nearestStationName;
  }
  if (/最寄り駅|最寄駅|近くの駅/.test(cleaned) && nearestStationName) {
    return nearestStationName;
  }
  if (/最寄りバス停|近くのバス停|周辺バス停/.test(cleaned) && nearestBusStopName) {
    return nearestBusStopName;
  }
  return cleaned;
}

function normalizeCandidate(
  raw: unknown,
  fallbackId: string,
  nearestStationName?: string,
  nearestBusStopName?: string
): RouteCandidate | null {
  if (!raw || typeof raw !== "object") return null;
  const obj = raw as Record<string, unknown>;
  const rawLegs = Array.isArray(obj.legs) ? obj.legs : [];
  const legs: RouteLeg[] = rawLegs.map((item) => {
    const leg = (item && typeof item === "object"
      ? item
      : {}) as Record<string, unknown>;
    const rawBoard =
      typeof leg.boardAt === "string" && leg.boardAt ? leg.boardAt : "出発地点";
    const rawAlight =
      typeof leg.alightAt === "string" && leg.alightAt ? leg.alightAt : "到着地点";

    return {
      mode: normalizeMode(leg.mode),
      lineName:
        typeof leg.lineName === "string" && leg.lineName ? leg.lineName : "移動",
      durationMinutes:
        typeof leg.durationMinutes === "number" && Number.isFinite(leg.durationMinutes)
          ? leg.durationMinutes
          : 15,
      boardAt: sanitizeVaguePlaceName(
        rawBoard,
        nearestStationName,
        nearestBusStopName
      ),
      alightAt: sanitizeVaguePlaceName(
        rawAlight,
        nearestStationName,
        nearestBusStopName
      ),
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

function calcDistanceMeters(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLon = toRad(lon2 - lon1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c);
}

async function fetchStationsFromHeartRails(
  lat: number,
  lng: number,
  nowMinutesOfDay: number
): Promise<NearbyStop[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);

  try {
    const url = `https://express.heartrails.com/api/json?method=getStations&x=${encodeURIComponent(
      String(lng)
    )}&y=${encodeURIComponent(String(lat))}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return [];

    const data = (await res.json()) as {
      response?: {
        station?: Array<{
          name?: string;
          line?: string;
          distance?: string;
          x?: number;
          y?: number;
        }>;
      };
    };

    const rawStations = Array.isArray(data?.response?.station)
      ? data.response.station
      : [];

    const stationMap = new Map<
      string,
      {
        kind: "station";
        name: string;
        distanceMeters: number;
        operator?: string | undefined;
      }
    >();

    for (const st of rawStations) {
      const baseName = (st.name || "").trim();
      if (!baseName) continue;
      const stationName = baseName.endsWith("駅") ? baseName : `${baseName}駅`;

      let distanceMeters = 0;
      if (typeof st.distance === "string") {
        const num = parseFloat(st.distance.replace(/[^\d.]/g, ""));
        if (Number.isFinite(num)) {
          distanceMeters = st.distance.includes("km")
            ? Math.round(num * 1000)
            : Math.round(num);
        }
      }
      if (
        distanceMeters <= 0 &&
        typeof st.y === "number" &&
        typeof st.x === "number"
      ) {
        distanceMeters = calcDistanceMeters(lat, lng, st.y, st.x);
      }
      if (distanceMeters <= 0) distanceMeters = 300;

      const lineName = (st.line || "").trim() || undefined;
      const prev = stationMap.get(stationName);
      if (!prev) {
        stationMap.set(stationName, {
          kind: "station",
          name: stationName,
          distanceMeters,
          operator: lineName,
        });
      } else {
        const mergedOperator =
          lineName && prev.operator && !prev.operator.includes(lineName)
            ? `${prev.operator}・${lineName}`
            : prev.operator || lineName;
        stationMap.set(stationName, {
          kind: "station",
          name: stationName,
          distanceMeters: Math.min(prev.distanceMeters, distanceMeters),
          operator: mergedOperator,
        });
      }
    }

    return [...stationMap.values()]
      .sort((a, b) => a.distanceMeters - b.distanceMeters)
      .slice(0, 1)
      .map((s) => enrichNearbyStop(s, nowMinutesOfDay));
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

async function forwardGeocodeJapan(
  addressText: string
): Promise<[number, number] | null> {
  const clean = addressText.trim();
  if (!clean || clean === "現在地") return null;

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4000);

  try {
    const url = `https://msearch.gsi.go.jp/address-search/AddressSearch?q=${encodeURIComponent(
      clean
    )}`;
    const res = await fetch(url, { signal: controller.signal });
    if (!res.ok) return null;

    const list = (await res.json()) as Array<{
      geometry?: { coordinates?: [number, number] };
    }>;
    const coords = list?.[0]?.geometry?.coordinates;
    if (
      Array.isArray(coords) &&
      coords.length === 2 &&
      typeof coords[0] === "number" &&
      typeof coords[1] === "number"
    ) {
      return [coords[1], coords[0]];
    }
    return null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function queryOverpassEndpoint(
  endpoint: string,
  query: string
): Promise<unknown | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 6000);

  try {
    const res = await fetch(endpoint, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded;charset=UTF-8",
      },
      body: `data=${encodeURIComponent(query)}`,
      signal: controller.signal,
    });

    if (!res.ok) return null;
    return (await res.json()) as unknown;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function fetchNearbyStopsFromOverpass(
  lat: number,
  lng: number,
  radiusMeters = 1200
): Promise<{
  currentTimeJst: string;
  stations: NearbyStop[];
  busStops: NearbyStop[];
}> {
  const { timeText, minutesOfDay } = getNowJstMinutesOfDay();

  const heartRailsPromise = fetchStationsFromHeartRails(
    lat,
    lng,
    minutesOfDay
  );

  const query = `
[out:json][timeout:7];
(
  nwr(around:${radiusMeters},${lat},${lng})["railway"~"station|halt|subway_entrance|tram_stop"];
  nwr(around:${radiusMeters},${lat},${lng})["highway"="bus_stop"];
  nwr(around:${radiusMeters},${lat},${lng})["public_transport"="platform"]["bus"="yes"];
);
out center tags;
`.trim();

  let rawData: {
    elements?: Array<{
      lat?: number;
      lon?: number;
      center?: { lat?: number; lon?: number };
      tags?: Record<string, string>;
    }>;
  } | null = null;

  for (const endpoint of OVERPASS_ENDPOINTS) {
    const attempt = await queryOverpassEndpoint(endpoint, query);
    if (
      attempt &&
      typeof attempt === "object" &&
      Array.isArray((attempt as { elements?: unknown }).elements)
    ) {
      rawData = attempt as {
        elements?: Array<{
          lat?: number;
          lon?: number;
          center?: { lat?: number; lon?: number };
          tags?: Record<string, string>;
        }>;
      };
      break;
    }
  }

  const heartRailsStations = await heartRailsPromise;
  const stationMap = new Map<
    string,
    {
      kind: "station";
      name: string;
      distanceMeters: number;
      operator?: string | undefined;
    }
  >();
  const busMap = new Map<
    string,
    {
      kind: "bus_stop";
      name: string;
      distanceMeters: number;
      operator?: string | undefined;
    }
  >();

  for (const hs of heartRailsStations) {
    stationMap.set(hs.name, {
      kind: "station",
      name: hs.name,
      distanceMeters: hs.distanceMeters,
      operator: hs.operator,
    });
  }

  const elements = Array.isArray(rawData?.elements) ? rawData.elements : [];
  for (const el of elements) {
    const tags = el.tags || {};
    const rawName = (tags["name:ja"] || tags.name || "").trim();
    if (!rawName) continue;

    const elLat = typeof el.lat === "number" ? el.lat : el.center?.lat;
    const elLon = typeof el.lon === "number" ? el.lon : el.center?.lon;
    if (typeof elLat !== "number" || typeof elLon !== "number") continue;

    const distanceMeters = calcDistanceMeters(lat, lng, elLat, elLon);
    const operator = (tags.operator || tags.network || "").trim() || undefined;
    const isStation = Boolean(
      tags.railway &&
        /station|halt|subway_entrance|tram_stop/.test(tags.railway)
    );

    if (isStation) {
      const stationName = rawName.endsWith("駅") ? rawName : `${rawName}駅`;
      const prev = stationMap.get(stationName);
      if (!prev || distanceMeters < prev.distanceMeters) {
        stationMap.set(stationName, {
          kind: "station",
          name: stationName,
          distanceMeters,
          operator: operator || prev?.operator,
        });
      }
    } else {
      const prev = busMap.get(rawName);
      if (!prev || distanceMeters < prev.distanceMeters) {
        busMap.set(rawName, {
          kind: "bus_stop",
          name: rawName,
          distanceMeters,
          operator,
        });
      }
    }
  }

  const stations = [...stationMap.values()]
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, 1)
    .map((s) => enrichNearbyStop(s, minutesOfDay));

  const busStops = [...busMap.values()]
    .sort((a, b) => a.distanceMeters - b.distanceMeters)
    .slice(0, 1)
    .map((b) => enrichNearbyStop(b, minutesOfDay));

  return { currentTimeJst: timeText, stations, busStops };
}

function guessConcreteStationFromOriginText(origin: string): {
  stationName: string;
  lineName: string;
  busStopName: string;
} {
  if (/六本松/.test(origin)) {
    return {
      stationName: "六本松駅",
      lineName: "福岡市地下鉄七隈線",
      busStopName: "六本松バス停",
    };
  }
  if (/別府/.test(origin)) {
    return {
      stationName: "別府駅",
      lineName: "福岡市地下鉄七隈線",
      busStopName: "別府駅前バス停",
    };
  }
  if (/桜坂/.test(origin)) {
    return {
      stationName: "桜坂駅",
      lineName: "福岡市地下鉄七隈線",
      busStopName: "桜坂バス停",
    };
  }
  if (/薬院/.test(origin)) {
    return {
      stationName: "薬院駅",
      lineName: "福岡市地下鉄七隈線・西鉄天神大牟田線",
      busStopName: "薬院駅前バス停",
    };
  }
  if (/赤坂/.test(origin)) {
    return {
      stationName: "赤坂駅",
      lineName: "福岡市地下鉄空港線",
      busStopName: "赤坂門バス停",
    };
  }
  if (/大濠/.test(origin)) {
    return {
      stationName: "大濠公園駅",
      lineName: "福岡市地下鉄空港線",
      busStopName: "大濠公園バス停",
    };
  }
  if (/天神|中央区/.test(origin)) {
    return {
      stationName: "天神駅",
      lineName: "福岡市地下鉄空港線",
      busStopName: "天神バスセンター前",
    };
  }
  if (/博多/.test(origin)) {
    return {
      stationName: "博多駅",
      lineName: "JR鹿児島本線・福岡市地下鉄空港線",
      busStopName: "博多駅前バス停",
    };
  }
  if (/駅$/.test(origin)) {
    return {
      stationName: origin,
      lineName: "対象エリアの鉄道路線",
      busStopName: `${origin}前バス停`,
    };
  }
  return {
    stationName: "天神駅",
    lineName: "福岡市地下鉄線",
    busStopName: "一番近くの路線バス停",
  };
}

function isFarDestination(destination: string): boolean {
  return /(大阪|京都|神戸|奈良|兵庫|滋賀|和歌山|東京|新宿|渋谷|品川|横浜|千葉|埼玉|名古屋|愛知|静岡|広島|岡山|高松|松山|高知|熊本|鹿児島|長崎|大分|宮崎|佐賀|札幌|北海道|仙台|宮城|沖縄|那覇)/.test(
    destination
  );
}

function estimateFarFareYen(destination: string, isFlight: boolean): number {
  if (/東京|新宿|渋谷|品川|横浜|千葉|埼玉/.test(destination)) {
    return isFlight ? 16500 : 23000;
  }
  if (/札幌|北海道|沖縄|那覇|仙台|宮城/.test(destination)) {
    return isFlight ? 18000 : 32000;
  }
  if (/名古屋|愛知/.test(destination)) {
    return isFlight ? 14500 : 19000;
  }
  return isFlight ? 13800 : 15500;
}

function buildFallbackRoutes(
  origin: string,
  destination: string,
  includeFlight: boolean,
  preference: "shortest" | "cheapest",
  nearbyStops?: {
    currentTimeJst?: string;
    stations?: NearbyStop[];
    busStops?: NearbyStop[];
  } | null
): { candidates: RouteCandidate[]; bestRouteId: string } {
  const fromLabel = origin || "現在地";
  const toLabel = destination || "目的地";

  const topStation = nearbyStops?.stations?.[0];
  const topBus = nearbyStops?.busStops?.[0];
  const guessed = guessConcreteStationFromOriginText(fromLabel);

  const concreteStation = topStation?.name || guessed.stationName;
  const concreteWalkMin = topStation?.walkMinutes ?? 6;
  const concreteLine = topStation?.operator
    ? `${topStation.operator}`
    : guessed.lineName;
  const nextDepText =
    topStation?.upcomingDeparturesJst?.[0]
      ? `次は${topStation.upcomingDeparturesJst[0]}発に間に合います`
      : `${concreteStation}へ向かいます`;

  const concreteBusStop = topBus?.name || guessed.busStopName;
  const concreteBusWalkMin = topBus?.walkMinutes ?? 4;

  if (isFarDestination(toLabel)) {
    const startStation = concreteStation === "博多駅" ? "博多駅" : concreteStation;
    const trainTotalFare = estimateFarFareYen(toLabel, false);
    const flightTotalFare = estimateFarFareYen(toLabel, true);

    const toHakataLegs: RouteLeg[] = [
      {
        mode: "walk",
        lineName: "徒歩移動",
        durationMinutes: concreteWalkMin,
        boardAt: fromLabel,
        alightAt: startStation,
        note: nextDepText,
      },
    ];

    if (startStation !== "博多駅") {
      toHakataLegs.push({
        mode: "train",
        lineName: concreteLine,
        durationMinutes: 15,
        boardAt: startStation,
        alightAt: "博多駅",
        note: `目安約300円・博多駅へ`,
      });
    }

    const shinkansenRoute: RouteCandidate = {
      routeId: "A",
      summary: `${startStation}から博多駅経由で${toLabel}へ（合計目安¥${trainTotalFare.toLocaleString()}）`,
      durationMinutes: concreteWalkMin + (startStation === "博多駅" ? 150 : 165),
      fareYen: trainTotalFare,
      transfers: startStation === "博多駅" ? 0 : 1,
      legs: [
        ...toHakataLegs,
        {
          mode: "train",
          lineName: "山陽新幹線",
          durationMinutes: 150,
          boardAt: "博多駅",
          alightAt: `${toLabel}エリア（新大阪駅など）`,
          note: `目安約¥${trainTotalFare.toLocaleString()}`,
        },
      ],
    };

    const altRoute: RouteCandidate = includeFlight
      ? {
          routeId: "B",
          summary: `${startStation}から福岡空港経由で${toLabel}へ（合計目安¥${flightTotalFare.toLocaleString()}）`,
          durationMinutes: concreteWalkMin + 120,
          fareYen: flightTotalFare,
          transfers: 1,
          legs: [
            {
              mode: "walk",
              lineName: "徒歩移動",
              durationMinutes: concreteWalkMin,
              boardAt: fromLabel,
              alightAt: startStation,
              note: `${startStation}へ向かいます`,
            },
            {
              mode: "train",
              lineName: "福岡市地下鉄線",
              durationMinutes: 20,
              boardAt: startStation,
              alightAt: "福岡空港駅",
              note: "目安約300円・福岡空港駅へ",
            },
            {
              mode: "flight",
              lineName: "国内線フライト",
              durationMinutes: 75,
              boardAt: "福岡空港",
              alightAt: `${toLabel}エリア空港`,
              note: `合計目安¥${flightTotalFare.toLocaleString()}`,
            },
          ],
        }
      : {
          routeId: "B",
          summary: `${concreteBusStop}から博多駅経由で${toLabel}へ（合計目安¥${trainTotalFare.toLocaleString()}）`,
          durationMinutes: concreteBusWalkMin + 170,
          fareYen: trainTotalFare,
          transfers: 1,
          legs: [
            {
              mode: "walk",
              lineName: "徒歩移動",
              durationMinutes: concreteBusWalkMin,
              boardAt: fromLabel,
              alightAt: concreteBusStop,
              note: `${concreteBusStop}へ向かいます`,
            },
            {
              mode: "bus",
              lineName: "路線バス",
              durationMinutes: 20,
              boardAt: concreteBusStop,
              alightAt: "博多駅",
              note: "目安約260円・博多駅へ",
            },
            {
              mode: "train",
              lineName: "山陽新幹線",
              durationMinutes: 150,
              boardAt: "博多駅",
              alightAt: `${toLabel}エリア（新大阪駅など）`,
              note: `合計目安¥${trainTotalFare.toLocaleString()}`,
            },
          ],
        };

    const farList = [shinkansenRoute, altRoute];
    const sortedFar = [...farList].sort((a, b) =>
      preference === "cheapest"
        ? a.fareYen - b.fareYen
        : a.durationMinutes - b.durationMinutes
    );

    return {
      candidates: farList,
      bestRouteId: sortedFar[0]?.routeId ?? "A",
    };
  }

  const mainRoute: RouteCandidate = {
    routeId: "A",
    summary: `一番近い${concreteStation}から${toLabel}へ（目安¥260）`,
    durationMinutes: concreteWalkMin + 15,
    fareYen: 260,
    transfers: 0,
    legs: [
      {
        mode: "walk",
        lineName: "徒歩移動",
        durationMinutes: concreteWalkMin,
        boardAt: fromLabel,
        alightAt: concreteStation,
        note: nextDepText,
      },
      {
        mode: "train",
        lineName: concreteLine,
        durationMinutes: 15,
        boardAt: concreteStation,
        alightAt: toLabel,
        note: "運賃目安 約260円",
      },
    ],
  };

  const busAlt: RouteCandidate = {
    routeId: "B",
    summary: `一番近い${concreteBusStop}から${toLabel}へ（目安¥260）`,
    durationMinutes: concreteBusWalkMin + 24,
    fareYen: 260,
    transfers: 0,
    legs: [
      {
        mode: "walk",
        lineName: "徒歩移動",
        durationMinutes: concreteBusWalkMin,
        boardAt: fromLabel,
        alightAt: concreteBusStop,
        note: `${concreteBusStop}へ向かいます`,
      },
      {
        mode: "bus",
        lineName: "路線バス",
        durationMinutes: 24,
        boardAt: concreteBusStop,
        alightAt: toLabel,
        note: "運賃目安 約260円",
      },
    ],
  };

  const flightAlt: RouteCandidate = {
    routeId: "B",
    summary: `一番近い${concreteStation}経由の空路ルート（目安¥14,800）`,
    durationMinutes: 75,
    fareYen: 14800,
    transfers: 2,
    legs: [
      {
        mode: "train",
        lineName: concreteLine,
        durationMinutes: 25,
        boardAt: concreteStation,
        alightAt: "福岡空港駅",
        note: "目安 約300円",
      },
      {
        mode: "flight",
        lineName: "国内線フライト",
        durationMinutes: 50,
        boardAt: "福岡空港",
        alightAt: toLabel,
        note: "合計目安 約14,800円",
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

app.post("/api/create-checkout-session", async (req, res) => {
  if (!stripe) {
    res.status(500).json({
      error: "STRIPE_SECRET_KEY が設定されていません。",
    });
    return;
  }

  try {
    const clientId = getClientIdFromRequest(req);
    const originUrl =
      req.headers.origin || `${req.protocol}://${req.get("host")}`;

    const lineItems: Stripe.Checkout.SessionCreateParams.LineItem[] =
      stripePriceId
        ? [{ price: stripePriceId, quantity: 1 }]
        : [
            {
              price_data: {
                currency: "jpy",
                product_data: {
                  name: "ナビロボ・コイロボ 月額無制限プラン",
                  description: "音声会話・経路・運賃検索が回数無制限",
                },
                unit_amount: MONTHLY_PLAN_PRICE_YEN,
                recurring: { interval: "month" },
              },
              quantity: 1,
            },
          ];

    const session = await stripe.checkout.sessions.create({
      mode: "subscription",
      client_reference_id: clientId,
      line_items: lineItems,
      success_url: `${originUrl}/?sub=success&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${originUrl}/?sub=cancel`,
    });

    res.json({ url: session.url });
  } catch (err) {
    console.warn("Checkout作成エラー:", err);
    res.status(500).json({ error: "決済ページの作成に失敗しました。" });
  }
});

app.post("/api/verify-checkout-session", async (req, res) => {
  if (!stripe) {
    res.status(500).json({ error: "Stripeが設定されていません。" });
    return;
  }

  const { sessionId = "" } = (req.body || {}) as { sessionId?: string };
  const cleanSessionId = sessionId.trim();
  if (!cleanSessionId) {
    res.status(400).json({ error: "sessionId が指定されていません。" });
    return;
  }

  try {
    const session = await stripe.checkout.sessions.retrieve(cleanSessionId);
    const isPaid =
      session.mode === "subscription" &&
      (session.payment_status === "paid" || session.status === "complete");

    if (isPaid) {
      const clientId =
        (session.client_reference_id || "").trim() ||
        getClientIdFromRequest(req);
      const record: UserSubscriptionRecord = {
        active: true,
        status: "active",
        customerId:
          typeof session.customer === "string" ? session.customer : undefined,
        subscriptionId:
          typeof session.subscription === "string"
            ? session.subscription
            : undefined,
      };
      clientSubscriptionMap.set(clientId, record);
      res.json(record);
      return;
    }

    res.json({ active: false, status: session.status || "unpaid" });
  } catch (err) {
    console.warn("Checkout検証エラー:", err);
    res.status(400).json({ error: "決済セッションの確認に失敗しました。" });
  }
});

app.get("/api/subscription-status", async (req, res) => {
  const clientId = getClientIdFromRequest(req);
  let sub = getSubscriptionForClient(clientId);

  const sessionId =
    typeof req.query.sessionId === "string" ? req.query.sessionId.trim() : "";

  if (!sub.active && stripe && sessionId) {
    try {
      const session = await stripe.checkout.sessions.retrieve(sessionId);
      if (
        session.mode === "subscription" &&
        (session.payment_status === "paid" || session.status === "complete")
      ) {
        sub = {
          active: true,
          status: "active",
          customerId:
            typeof session.customer === "string" ? session.customer : undefined,
          subscriptionId:
            typeof session.subscription === "string"
              ? session.subscription
              : undefined,
        };
        clientSubscriptionMap.set(clientId, sub);
      }
    } catch {
      // セッション取得失敗時は現在の状態を返す
    }
  }

  const usedCount = clientUsageMap.get(clientId) ?? 0;
  res.json({
    ...sub,
    freeLimit: FREE_PLAN_MAX_USES,
    usedCount,
    remainingFreeUses: sub.active
      ? -1
      : Math.max(0, FREE_PLAN_MAX_USES - usedCount),
    monthlyPriceYen: MONTHLY_PLAN_PRICE_YEN,
  });
});

app.post("/api/nearby", async (req, res) => {
  const { lat, lng, radiusMeters = 1200 } = (req.body || {}) as {
    lat?: number;
    lng?: number;
    radiusMeters?: number;
  };

  if (
    typeof lat !== "number" ||
    typeof lng !== "number" ||
    !Number.isFinite(lat) ||
    !Number.isFinite(lng)
  ) {
    res.status(400).json({ error: "有効な緯度・経度を指定してください。" });
    return;
  }

  const safeRadius =
    typeof radiusMeters === "number" && Number.isFinite(radiusMeters)
      ? Math.max(300, Math.min(3000, Math.round(radiusMeters)))
      : 1200;

  const result = await fetchNearbyStopsFromOverpass(lat, lng, safeRadius);
  res.json({
    ...result,
    stations: result.stations.slice(0, 1),
    busStops: result.busStops.slice(0, 1),
  });
});

app.post("/api/chat", async (req, res) => {
  const usage = await checkAndConsumeUsage(req);
  if (!usage.allowed) {
    res.status(402).json({
      code: "LIMIT_REACHED",
      error: `無料プランの上限（${FREE_PLAN_MAX_USES}回）に達しました。月額${MONTHLY_PLAN_PRICE_YEN}円プランで無制限にご利用いただけます。`,
      remainingFreeUses: 0,
    });
    return;
  }

  const {
    message,
    history = [],
    activeRouteSummary = "",
    originCoords = null,
    destinationHint = "",
    nearbyStops = null,
  } = (req.body || {}) as {
    message?: string;
    history?: Array<{ role: "user" | "assistant"; text: string }>;
    activeRouteSummary?: string;
    originCoords?: [number, number] | null;
    destinationHint?: string;
    nearbyStops?: {
      currentTimeJst?: string;
      stations?: NearbyStop[];
      busStops?: NearbyStop[];
    } | null;
  };

  const cleanMessage = (message || "").trim();
  if (!cleanMessage) {
    res.status(400).json({ error: "メッセージが空です" });
    return;
  }

  const asksTransitOrFare =
    /(駅|バス|バス停|電車|地下鉄|新幹線|飛行機|料金|運賃|いくら|何時|ルート|経路|行き方|近く|最寄り|現在地)/.test(
      cleanMessage
    );

  let resolvedNearby = nearbyStops;
  if (
    asksTransitOrFare &&
    (!resolvedNearby ||
      (!resolvedNearby.stations?.length && !resolvedNearby.busStops?.length)) &&
    Array.isArray(originCoords) &&
    originCoords.length === 2 &&
    typeof originCoords[0] === "number" &&
    typeof originCoords[1] === "number"
  ) {
    resolvedNearby = await fetchNearbyStopsFromOverpass(
      originCoords[0],
      originCoords[1],
      1200
    );
  }

  const nearestStation = resolvedNearby?.stations?.[0] || null;
  const nearestBus = resolvedNearby?.busStops?.[0] || null;

  const { timeText: nowJst } = getNowJstMinutesOfDay();
  const currentTimeLabel = resolvedNearby?.currentTimeJst || nowJst;
  const destText = destinationHint.trim();
  const coordsText =
    Array.isArray(originCoords) && originCoords.length === 2
      ? `緯度 ${originCoords[0]}, 経度 ${originCoords[1]}`
      : "";

  const stationSummary = nearestStation
    ? `${nearestStation.name}（徒歩約${nearestStation.walkMinutes}分・次の発車目安${
        nearestStation.upcomingDeparturesJst?.[0] || ""
      }）`
    : "";

  const busSummary = nearestBus
    ? `${nearestBus.name}（徒歩約${nearestBus.walkMinutes}分）`
    : "";

  const priceHintText =
    destText && isFarDestination(destText)
      ? `料金目安は新幹線で約${estimateFarFareYen(
          destText,
          false
        ).toLocaleString()}円、飛行機で約${estimateFarFareYen(
          destText,
          true
        ).toLocaleString()}円前後です。`
      : "近距離の電車やバスなら数百円前後が目安です。";

  const fallbackReply = asksTransitOrFare
    ? nearestStation
      ? `一番近い駅は${nearestStation.name}で徒歩約${nearestStation.walkMinutes}分です。${priceHintText}`
      : `${priceHintText}目的地と出発地を教えてください。`
    : `「${cleanMessage}」についてじゃな。うむ、他にも聞きたいことがあれば申すがよい。`;

  const effectiveApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!effectiveApiKey) {
    res.json({
      reply: fallbackReply,
      remainingFreeUses: usage.remainingFreeUses,
    });
    return;
  }

  try {
    const ai = new GoogleGenAI({ apiKey: effectiveApiKey });
    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: [
        ...(Array.isArray(history) ? history.slice(-6) : []).map((turn) => ({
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
                asksTransitOrFare ? `（現在時刻: ${currentTimeLabel}）` : "",
                asksTransitOrFare && coordsText ? `（測位座標: ${coordsText}）` : "",
                asksTransitOrFare && stationSummary
                  ? `（一番近い駅: ${stationSummary}）`
                  : "",
                asksTransitOrFare && busSummary
                  ? `（一番近いバス停: ${busSummary}）`
                  : "",
                asksTransitOrFare && destText ? `（目的地: ${destText}）` : "",
              ]
                .filter(Boolean)
                .join(" "),
            },
          ],
        },
      ],
      config: {
        systemInstruction: [
          "あなたは案内キャラクター『コイロボ』の長老です。",
          "【重要：短文・要点主義】音声で読み上げるため、必ず『1〜2文・合計75文字以内』の短い要点だけで答えてください。",
          "ユーザーの直近の発言にまっすぐ答えてください。最初の話題や前の話題を無理に繰り返さないでください。",
          asksTransitOrFare
            ? "移動や料金に関わる質問なので、必要な要点と料金の目安（約〇〇円）を簡潔に含めてください。"
            : "雑談や別の話題なので、駅や路線や運賃の話は出さず、ユーザーの質問や話題そのものに直接答えてください。",
          "長い前置き・カッコ書き・記号（♪・〜）は使わず、要点を句点「。」で区切って伝えてください。",
          asksTransitOrFare && activeRouteSummary
            ? `現在の案内状況：${activeRouteSummary}`
            : "",
        ]
          .filter(Boolean)
          .join("\n"),
        maxOutputTokens: 180,
        temperature: 0.4,
      },
    });

    const reply = (response.text || "").trim() || fallbackReply;
    res.json({
      reply,
      remainingFreeUses: usage.remainingFreeUses,
    });
  } catch (err) {
    console.warn("チャットフォールバック:", err);
    res.json({
      reply: fallbackReply,
      remainingFreeUses: usage.remainingFreeUses,
    });
  }
});

app.post("/api/search", async (req, res) => {
  const usage = await checkAndConsumeUsage(req);
  if (!usage.allowed) {
    res.status(402).json({
      code: "LIMIT_REACHED",
      error: `無料プランの上限（${FREE_PLAN_MAX_USES}回）に達しました。月額${MONTHLY_PLAN_PRICE_YEN}円プランで無制限にご利用いただけます。`,
      remainingFreeUses: 0,
    });
    return;
  }

  const {
    origin = "",
    destination = "",
    includeFlight = true,
    preference = "shortest",
    userNote = "",
    originCoords = null,
    nearbyStops = null,
  } = (req.body || {}) as {
    origin?: string;
    destination?: string;
    includeFlight?: boolean;
    preference?: "shortest" | "cheapest";
    userNote?: string;
    originCoords?: [number, number] | null;
    nearbyStops?: {
      currentTimeJst?: string;
      stations?: NearbyStop[];
      busStops?: NearbyStop[];
    } | null;
  };

  const cleanDest = destination.trim();
  if (!cleanDest) {
    res.status(400).json({ error: "目的地を入力してください。" });
    return;
  }

  const cleanOrigin = origin.trim() || "現在地";
  const prefNormalized: "shortest" | "cheapest" =
    preference === "cheapest" ? "cheapest" : "shortest";

  let effectiveCoords: [number, number] | null =
    Array.isArray(originCoords) &&
    originCoords.length === 2 &&
    typeof originCoords[0] === "number" &&
    typeof originCoords[1] === "number"
      ? [originCoords[0], originCoords[1]]
      : null;

  if (!effectiveCoords && cleanOrigin !== "現在地") {
    effectiveCoords = await forwardGeocodeJapan(cleanOrigin);
  }

  let resolvedNearby = nearbyStops;
  if (
    (!resolvedNearby ||
      (!resolvedNearby.stations?.length && !resolvedNearby.busStops?.length)) &&
    effectiveCoords
  ) {
    resolvedNearby = await fetchNearbyStopsFromOverpass(
      effectiveCoords[0],
      effectiveCoords[1],
      1200
    );
  }

  const singleStationList = resolvedNearby?.stations?.slice(0, 1) || [];
  const singleBusList = resolvedNearby?.busStops?.slice(0, 1) || [];
  const filteredNearby = {
    currentTimeJst: resolvedNearby?.currentTimeJst || getNowJstMinutesOfDay().timeText,
    stations: singleStationList,
    busStops: singleBusList,
  };

  const { timeText: nowJst } = getNowJstMinutesOfDay();
  const currentTimeLabel = filteredNearby.currentTimeJst || nowJst;

  const nearestStationName =
    singleStationList[0]?.name ||
    guessConcreteStationFromOriginText(cleanOrigin).stationName;
  const nearestBusStopName =
    singleBusList[0]?.name ||
    guessConcreteStationFromOriginText(cleanOrigin).busStopName;

  const fallback = buildFallbackRoutes(
    cleanOrigin,
    cleanDest,
    Boolean(includeFlight),
    prefNormalized,
    filteredNearby
  );

  const effectiveApiKey = (process.env.GEMINI_API_KEY || "").trim();
  if (!effectiveApiKey) {
    res.json({
      ...fallback,
      remainingFreeUses: usage.remainingFreeUses,
    });
    return;
  }

  const stationContext = singleStationList[0]
    ? `${singleStationList[0].name}（路線:${
        singleStationList[0].operator || "不明"
      }・徒歩約${singleStationList[0].walkMinutes}分・距離${
        singleStationList[0].distanceMeters
      }m・発車目安${singleStationList[0].upcomingDeparturesJst.join("/")}）`
    : "";

  const busContext = singleBusList[0]
    ? `${singleBusList[0].name}（徒歩約${singleBusList[0].walkMinutes}分・距離${
        singleBusList[0].distanceMeters
      }m・発車目安${singleBusList[0].upcomingDeparturesJst.join("/")}）`
    : "";

  try {
    const ai = new GoogleGenAI({ apiKey: effectiveApiKey });
    const prompt = [
      `現在時刻（JST）: ${currentTimeLabel}`,
      `出発地: ${cleanOrigin}`,
      effectiveCoords
        ? `出発地GPS座標: 緯度${effectiveCoords[0]}, 経度${effectiveCoords[1]}`
        : "",
      stationContext ? `一番近い駅: ${stationContext}` : "",
      busContext ? `一番近いバス停: ${busContext}` : "",
      `目的地: ${cleanDest}`,
      `飛行機利用: ${includeFlight ? "許可" : "不可"}`,
      `優先条件: ${prefNormalized === "cheapest" ? "最安優先" : "最短時間優先"}`,
      userNote ? `要望・メモ: ${userNote}` : "",
      "一番近い駅（またはバス停）を1つだけ使って、現実的な経路候補と料金目安（fareYen）を作成してください。",
      "【絶対厳守ルール】",
      `1. 出発側の駅は必ず一番近い駅「${nearestStationName}」1つだけを使うこと。`,
      "2. boardAt と alightAt には実在する駅名・バス停名のみを書くこと。",
      "3. 地下鉄七隈線や路線バスなどのローカル路線で遠方へ直接行けると書かないこと。大阪など遠方へ行く場合は、まず最寄り駅や博多駅・福岡空港へ移動し、そこから新幹線・飛行機・高速バスに乗り継ぐステップにすること。",
      "4. fareYen には合計料金の現実的な目安（円）を入れること。",
      "5. 各区間の note は音声案内でも聞き取りやすいよう『20文字以内の短い要点』にすること。",
      "6. 必ず以下のJSON形式のみを出力してください（Markdownのコードブロックは不要）：",
      '{"bestRouteId":"A","candidates":[{"routeId":"A","summary":"概要（目安¥15,500）","durationMinutes":171,"fareYen":15500,"transfers":1,"legs":[{"mode":"walk","lineName":"徒歩移動","durationMinutes":6,"boardAt":"出発地","alightAt":"六本松駅","note":"18:08発に間に合います"},{"mode":"train","lineName":"山陽新幹線","durationMinutes":150,"boardAt":"博多駅","alightAt":"新大阪駅","note":"目安約15,500円"}]}]}',
      'mode は "flight" | "train" | "bus" | "walk" のいずれかにしてください。',
    ]
      .filter(Boolean)
      .join("\n");

    const response = await ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: {
        responseMimeType: "application/json",
        temperature: 0.2,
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
        .map((c, idx) =>
          normalizeCandidate(
            c,
            idx === 0 ? "A" : "B",
            nearestStationName,
            nearestBusStopName
          )
        )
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
          remainingFreeUses: usage.remainingFreeUses,
        });
        return;
      }
    }

    res.json({
      ...fallback,
      remainingFreeUses: usage.remainingFreeUses,
    });
  } catch (err) {
    console.warn("経路検索フォールバック:", err);
    res.json({
      ...fallback,
      remainingFreeUses: usage.remainingFreeUses,
    });
  }
});

app.get("*", (_req, res) => {
  res.sendFile(path.join(__dirname, "public", "index.html"));
});

const PORT = Number(process.env.PORT) || 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`サーバー起動完了: http://0.0.0.0:${PORT}`);
});