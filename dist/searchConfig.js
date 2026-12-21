"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SEARCH_RULES = exports.FOOD_KEYWORDS = exports.BURGER_KEYWORDS = exports.RAMEN_KEYWORDS = exports.SOBA_KEYWORDS = exports.UDON_KEYWORDS = exports.CLOTHING_KEYWORDS = exports.PHARMACY_KEYWORDS = exports.SUPERMARKET_KEYWORDS = exports.CONVENIENCE_KEYWORDS = exports.CAFE_KEYWORDS = exports.VALID_CATEGORIES = exports.MAX_SPOKEN_SPOTS = void 0;
exports.isCafeTagsOrName = isCafeTagsOrName;
exports.isConvenienceTagsOrName = isConvenienceTagsOrName;
exports.isSupermarketTagsOrName = isSupermarketTagsOrName;
exports.isPharmacyTagsOrName = isPharmacyTagsOrName;
exports.isClothingTagsOrName = isClothingTagsOrName;
exports.classifyElement = classifyElement;
exports.parseCategories = parseCategories;
exports.detectSpecialKind = detectSpecialKind;
exports.isCafeQuery = isCafeQuery;
exports.matchSearchRule = matchSearchRule;
exports.prioritizeSpots = prioritizeSpots;
exports.selectSpokenSpots = selectSpokenSpots;
exports.MAX_SPOKEN_SPOTS = 2;
exports.VALID_CATEGORIES = new Set([
    "station",
    "bus",
    "food",
    "shop",
    "facility",
]);
exports.CAFE_KEYWORDS = [
    "コーヒー",
    "珈琲",
    "coffee",
    "cafe",
    "カフェ",
    "喫茶",
    "エスプレッソ",
    "焙煎",
    "ロースター",
    "roaster",
    "starbucks",
    "スターバックス",
    "タリーズ",
    "ドトール",
    "コメダ",
    "上島珈琲",
    "猿田彦",
    "ブルーボトル",
];
exports.CONVENIENCE_KEYWORDS = [
    "コンビニ",
    "convenience",
    "セブン",
    "セブンイレブン",
    "7-eleven",
    "ファミマ",
    "ファミリーマート",
    "lawson",
    "ローソン",
    "ミニストップ",
    "セイコーマート",
    "デイリーヤマザキ",
];
exports.SUPERMARKET_KEYWORDS = [
    "スーパー",
    "スーパーマーケット",
    "supermarket",
    "grocery",
    "食品館",
    "生鮮",
    "イオン",
    "マックスバリュ",
    "西友",
    "ライフ",
    "イトーヨーカドー",
    "業務スーパー",
    "成城石井",
    "マルエツ",
    "サミット",
    "ヤオコー",
    "ベルク",
    "ハローデイ",
    "サニー",
    "マックス",
];
exports.PHARMACY_KEYWORDS = [
    "薬局",
    "ドラッグストア",
    "薬屋",
    "pharmacy",
    "drugstore",
    "chemist",
    "マツキヨ",
    "マツモトキヨシ",
    "ウエルシア",
    "ツルハ",
    "スギ薬局",
    "サンドラッグ",
    "ココカラファイン",
    "コスモス",
];
exports.CLOTHING_KEYWORDS = [
    "服屋",
    "洋服",
    "アパレル",
    "ファッション",
    "衣料",
    "clothes",
    "clothing",
    "apparel",
    "fashion",
    "ユニクロ",
    "uniqlo",
    "gu",
    "ジーユー",
    "しまむら",
    "無印",
    "zara",
    "h&m",
    "beams",
    "ships",
    "united arrows",
];
exports.UDON_KEYWORDS = [
    "うどん",
    "udon",
    "讃岐",
    "資さん",
    "丸亀",
    "ウエスト",
    "牧のうどん",
];
exports.SOBA_KEYWORDS = ["そば", "蕎麦", "soba"];
exports.RAMEN_KEYWORDS = ["ラーメン", "らーめん", "ramen"];
exports.BURGER_KEYWORDS = ["ハンバーガー", "バーガー", "burger"];
exports.FOOD_KEYWORDS = [
    ...exports.CAFE_KEYWORDS,
    ...exports.UDON_KEYWORDS,
    ...exports.SOBA_KEYWORDS,
    ...exports.RAMEN_KEYWORDS,
    ...exports.BURGER_KEYWORDS,
    "寿司",
    "すし",
    "sushi",
    "焼肉",
    "やきにく",
    "yakiniku",
    "カレー",
    "curry",
    "パン",
    "ベーカリー",
    "bakery",
    "スイーツ",
    "ケーキ",
    "デザート",
    "甘味",
    "居酒屋",
    "飲み屋",
    "酒場",
    "弁当",
    "テイクアウト",
];
exports.SEARCH_RULES = [
    {
        id: "cafe",
        category: "food",
        label: "カフェ・コーヒー",
        messageTerms: exports.CAFE_KEYWORDS,
        specialKind: "cafe",
    },
    {
        id: "udon",
        category: "food",
        label: "うどん",
        messageTerms: exports.UDON_KEYWORDS,
        specialKind: "udon",
    },
    {
        id: "soba",
        category: "food",
        label: "そば",
        messageTerms: exports.SOBA_KEYWORDS,
        specialKind: "soba",
    },
    {
        id: "ramen",
        category: "food",
        label: "ラーメン",
        messageTerms: exports.RAMEN_KEYWORDS,
        specialKind: "ramen",
    },
    {
        id: "burger",
        category: "food",
        label: "ハンバーガー",
        messageTerms: exports.BURGER_KEYWORDS,
        specialKind: "burger",
    },
    {
        id: "convenience",
        category: "facility",
        label: "コンビニ",
        messageTerms: exports.CONVENIENCE_KEYWORDS,
        specialKind: "convenience",
    },
    {
        id: "pharmacy",
        category: "facility",
        label: "薬局・ドラッグストア",
        messageTerms: exports.PHARMACY_KEYWORDS,
        specialKind: "pharmacy",
    },
    {
        id: "supermarket",
        category: "shop",
        label: "スーパー",
        messageTerms: exports.SUPERMARKET_KEYWORDS,
        specialKind: "supermarket",
    },
    {
        id: "clothing",
        category: "shop",
        label: "服屋・アパレル",
        messageTerms: exports.CLOTHING_KEYWORDS,
        specialKind: "clothing",
    },
    {
        id: "station",
        category: "station",
        label: "駅",
        messageTerms: ["駅", "電車", "地下鉄", "station"],
    },
    {
        id: "bus",
        category: "bus",
        label: "バス停",
        messageTerms: ["バス", "bus"],
    },
    {
        id: "food",
        category: "food",
        label: "飲食",
        messageTerms: [
            ...exports.FOOD_KEYWORDS,
            "焼肉",
            "飯",
            "食べ",
            "飲食",
            "ランチ",
            "モーニング",
            "ごはん",
            "飲",
        ],
    },
    {
        id: "shop",
        category: "shop",
        label: "買い物",
        messageTerms: ["服", "買", "店", "ショップ", "shop", "衣類"],
    },
    {
        id: "facility",
        category: "facility",
        label: "施設",
        messageTerms: ["コンビニ", "薬局", "銀行", "施設"],
    },
];
function includesAnyTerm(text, terms) {
    const lower = String(text || "").toLowerCase();
    return terms.some((t) => lower.includes(t.toLowerCase()));
}
function isCafeTagsOrName(name, tags) {
    const amenity = String(tags?.amenity || "").toLowerCase();
    const cuisine = String(tags?.cuisine || "").toLowerCase();
    if (amenity === "cafe" || cuisine.includes("coffee"))
        return true;
    return includesAnyTerm(name, exports.CAFE_KEYWORDS);
}
function isConvenienceTagsOrName(name, tags) {
    const amenity = String(tags?.amenity || "").toLowerCase();
    const shop = String(tags?.shop || "").toLowerCase();
    if (amenity === "convenience" || shop === "convenience")
        return true;
    return includesAnyTerm(name, exports.CONVENIENCE_KEYWORDS);
}
function isSupermarketTagsOrName(name, tags) {
    const shop = String(tags?.shop || "").toLowerCase();
    if (shop === "supermarket" || shop === "grocery")
        return true;
    return includesAnyTerm(name, exports.SUPERMARKET_KEYWORDS);
}
function isPharmacyTagsOrName(name, tags) {
    const amenity = String(tags?.amenity || "").toLowerCase();
    const shop = String(tags?.shop || "").toLowerCase();
    if (amenity === "pharmacy" || shop === "chemist" || shop === "pharmacy")
        return true;
    return includesAnyTerm(name, exports.PHARMACY_KEYWORDS);
}
function isClothingTagsOrName(name, tags) {
    const shop = String(tags?.shop || "").toLowerCase();
    if (["clothes", "fashion", "apparel", "shoes"].includes(shop))
        return true;
    return includesAnyTerm(name, exports.CLOTHING_KEYWORDS);
}
function classifyElement(tags) {
    const name = (tags["name:ja"] || tags.name || "").trim();
    if (!name)
        return null;
    const isCafe = isCafeTagsOrName(name, tags);
    const isConvenience = isConvenienceTagsOrName(name, tags);
    const isSupermarket = isSupermarketTagsOrName(name, tags);
    const isPharmacy = isPharmacyTagsOrName(name, tags);
    const isClothing = isClothingTagsOrName(name, tags);
    const flags = {
        isCafe,
        isConvenience,
        isSupermarket,
        isPharmacy,
        isClothing,
    };
    if (tags.railway === "station" || tags.station === "subway") {
        return { category: "station", label: "駅", ...flags };
    }
    if (tags.highway === "bus_stop" || tags.public_transport === "stop_position") {
        return { category: "bus", label: "バス停", ...flags };
    }
    if (isConvenience) {
        return { category: "facility", label: "コンビニ", ...flags };
    }
    if (isPharmacy) {
        return { category: "facility", label: "薬局", ...flags };
    }
    if (isSupermarket) {
        return { category: "shop", label: "スーパー", ...flags };
    }
    if (isClothing) {
        return { category: "shop", label: "服屋", ...flags };
    }
    if (tags.amenity === "cafe" || isCafe) {
        return { category: "food", label: "カフェ", ...flags };
    }
    if (tags.amenity === "restaurant" || tags.amenity === "fast_food") {
        return { category: "food", label: "飲食", ...flags };
    }
    if (tags.shop) {
        return { category: "shop", label: "買い物", ...flags };
    }
    if (tags.amenity === "convenience" || tags.amenity === "pharmacy" || tags.amenity === "bank") {
        return { category: "facility", label: "施設", ...flags };
    }
    return null;
}
function parseCategories(input) {
    const rawList = Array.isArray(input)
        ? input
        : typeof input === "string"
            ? input.split(",")
            : [];
    const result = [];
    for (const item of rawList) {
        const cat = String(item || "").trim();
        if (exports.VALID_CATEGORIES.has(cat) && !result.includes(cat)) {
            result.push(cat);
        }
    }
    return result;
}
function detectSpecialKind(message) {
    const rule = matchSearchRule(message);
    return rule?.specialKind || null;
}
function isCafeQuery(message) {
    return detectSpecialKind(message) === "cafe";
}
function matchSearchRule(message) {
    const lower = String(message || "").toLowerCase();
    for (const rule of exports.SEARCH_RULES) {
        if (includesAnyTerm(lower, rule.messageTerms)) {
            return rule;
        }
    }
    return null;
}
function matchesSpecialKind(spot, kind) {
    switch (kind) {
        case "cafe":
            return Boolean(spot.isCafe) || isCafeTagsOrName(spot.name);
        case "convenience":
            return Boolean(spot.isConvenience) || isConvenienceTagsOrName(spot.name);
        case "supermarket":
            return Boolean(spot.isSupermarket) || isSupermarketTagsOrName(spot.name);
        case "pharmacy":
            return Boolean(spot.isPharmacy) || isPharmacyTagsOrName(spot.name);
        case "clothing":
            return Boolean(spot.isClothing) || isClothingTagsOrName(spot.name);
        case "udon":
            return includesAnyTerm(spot.name, exports.UDON_KEYWORDS);
        case "soba":
            return includesAnyTerm(spot.name, exports.SOBA_KEYWORDS);
        case "ramen":
            return includesAnyTerm(spot.name, exports.RAMEN_KEYWORDS);
        case "burger":
            return includesAnyTerm(spot.name, exports.BURGER_KEYWORDS);
    }
}
function prioritizeSpots(message, spots) {
    const lower = String(message || "").toLowerCase();
    if (spots.length === 0)
        return spots;
    const specialKind = detectSpecialKind(lower);
    if (specialKind) {
        const matched = spots.filter((s) => matchesSpecialKind(s, specialKind));
        const others = spots.filter((s) => !matchesSpecialKind(s, specialKind));
        return [...matched, ...others];
    }
    const terms = exports.FOOD_KEYWORDS.filter((k) => lower.includes(k.toLowerCase())).map((k) => k.toLowerCase());
    if (terms.length === 0)
        return spots;
    const matched = [];
    const rest = [];
    for (const spot of spots) {
        const nameLower = spot.name.toLowerCase();
        if (terms.some((t) => nameLower.includes(t))) {
            matched.push(spot);
        }
        else {
            rest.push(spot);
        }
    }
    return matched.length > 0 ? [...matched, ...rest] : spots;
}
function selectSpokenSpots(message, spots) {
    const specialKind = detectSpecialKind(message);
    if (specialKind) {
        return spots.filter((s) => matchesSpecialKind(s, specialKind)).slice(0, exports.MAX_SPOKEN_SPOTS);
    }
    const rule = matchSearchRule(message);
    const filtered = rule ? spots.filter((s) => s.category === rule.category) : spots;
    const baseList = filtered.length > 0 ? filtered : spots;
    return prioritizeSpots(message, baseList).slice(0, exports.MAX_SPOKEN_SPOTS);
}
