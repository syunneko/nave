(function () {
  const FOOD_KEYWORD_GROUPS = [
    { terms: ["うどん", "udon"], label: "うどん" },
    { terms: ["そば", "蕎麦", "soba"], label: "そば" },
    { terms: ["コーヒー", "珈琲", "coffee", "エスプレッソ", "焙煎", "カフェ", "喫茶"], label: "コーヒー" },
    { terms: ["ハンバーガー", "バーガー", "burger"], label: "ハンバーガー" },
    { terms: ["ラーメン", "らーめん", "ramen"], label: "ラーメン" },
    { terms: ["寿司", "すし", "sushi"], label: "寿司" },
    { terms: ["焼肉", "やきにく", "yakiniku"], label: "焼肉" },
    { terms: ["カレー", "curry"], label: "カレー" },
    { terms: ["パン", "ベーカリー", "bakery"], label: "パン" },
    { terms: ["スイーツ", "ケーキ", "デザート", "甘味"], label: "スイーツ" },
    { terms: ["居酒屋", "飲み屋", "酒場"], label: "居酒屋" },
    { terms: ["弁当", "テイクアウト"], label: "弁当" },
  ];

  const SPECIAL_GROUPS = [
    {
      kind: "cafe",
      terms: ["コーヒー", "珈琲", "coffee", "cafe", "カフェ", "喫茶", "焙煎", "エスプレッソ"],
    },
    {
      kind: "convenience",
      terms: ["コンビニ", "セブン", "ファミマ", "ファミリーマート", "ローソン", "lawson"],
    },
    {
      kind: "supermarket",
      terms: ["スーパー", "イオン", "マックスバリュ", "西友", "ライフ", "業務スーパー"],
    },
    {
      kind: "pharmacy",
      terms: ["薬局", "ドラッグストア", "マツキヨ", "ウエルシア", "スギ薬局", "ツルハ"],
    },
    {
      kind: "clothing",
      terms: ["服屋", "洋服", "アパレル", "ファッション", "ユニクロ", "uniqlo", "gu", "しまむら"],
    },
  ];

  function detectFoodKeywords(message) {
    const m = String(message || "").toLowerCase();
    const matched = [];
    for (const group of FOOD_KEYWORD_GROUPS) {
      if (group.terms.some((t) => m.includes(t.toLowerCase()))) {
        matched.push(...group.terms.map((t) => t.toLowerCase()));
      }
    }
    return matched;
  }

  function detectRequestedCategories(message) {
    const m = String(message || "").toLowerCase();
    const cats = new Set();

    if (m.includes("駅") || m.includes("電車") || m.includes("地下鉄") || m.includes("station")) {
      cats.add("station");
    }
    if (m.includes("バス") || m.includes("bus")) {
      cats.add("bus");
    }

    const hasFoodKeyword = detectFoodKeywords(m).length > 0;
    if (
      hasFoodKeyword ||
      m.includes("焼肉") ||
      m.includes("飯") ||
      m.includes("食べ") ||
      m.includes("カフェ") ||
      m.includes("喫茶") ||
      m.includes("飲食") ||
      m.includes("ランチ") ||
      m.includes("モーニング") ||
      m.includes("ごはん") ||
      m.includes("飲")
    ) {
      cats.add("food");
    }

    if (
      m.includes("服") ||
      m.includes("アパレル") ||
      m.includes("ファッション") ||
      m.includes("スーパー") ||
      m.includes("イオン") ||
      m.includes("買") ||
      m.includes("ショップ") ||
      m.includes("shop") ||
      m.includes("衣類")
    ) {
      cats.add("shop");
    }

    if (
      m.includes("コンビニ") ||
      m.includes("ファミマ") ||
      m.includes("セブン") ||
      m.includes("ローソン") ||
      m.includes("薬局") ||
      m.includes("ドラッグ") ||
      m.includes("銀行") ||
      m.includes("施設")
    ) {
      cats.add("facility");
    }

    return Array.from(cats);
  }

  function matchesSpotByKind(spot, kind) {
    if (!spot || !kind) return false;
    if (kind === "cafe" && spot.isCafe) return true;
    if (kind === "convenience" && spot.isConvenience) return true;
    if (kind === "supermarket" && spot.isSupermarket) return true;
    if (kind === "pharmacy" && spot.isPharmacy) return true;
    if (kind === "clothing" && spot.isClothing) return true;

    const group = SPECIAL_GROUPS.find((g) => g.kind === kind);
    if (!group) return false;
    const nameLower = String(spot.name || "").toLowerCase();
    return group.terms.some((t) => nameLower.includes(t.toLowerCase()));
  }

  function prioritizeSpotsByMessage(spots, message) {
    if (!Array.isArray(spots) || spots.length === 0) return [];
    const m = String(message || "").toLowerCase();

    for (const group of SPECIAL_GROUPS) {
      if (group.terms.some((t) => m.includes(t.toLowerCase()))) {
        const matched = spots.filter((s) => matchesSpotByKind(s, group.kind));
        const others = spots.filter((s) => !matchesSpotByKind(s, group.kind));
        return matched.length > 0 ? [...matched, ...others] : spots;
      }
    }

    const keywords = detectFoodKeywords(m);
    if (keywords.length === 0) return spots;

    const matched = [];
    const others = [];
    for (const spot of spots) {
      const nameLower = String(spot.name || "").toLowerCase();
      if (keywords.some((k) => nameLower.includes(k))) {
        matched.push(spot);
      } else {
        others.push(spot);
      }
    }
    return matched.length > 0 ? [...matched, ...others] : spots;
  }

  function pickDestinationSpot(message, state) {
    const candidates =
      Array.isArray(state?.lastSpokenSpots) && state.lastSpokenSpots.length > 0
        ? state.lastSpokenSpots
        : state?.spots || [];
    if (candidates.length === 0) return null;

    const m = String(message || "").toLowerCase();
    if (m.includes("2つ目") || m.includes("ふたつめ") || m.includes("もう一方")) {
      return candidates[1] || candidates[0];
    }
    const matched = candidates.find((s) => m.includes(String(s.name || "").toLowerCase()));
    return matched || candidates[0];
  }

  window.KoiSearch = {
    detectFoodKeywords,
    detectRequestedCategories,
    prioritizeSpotsByMessage,
    pickDestinationSpot,
  };
})();