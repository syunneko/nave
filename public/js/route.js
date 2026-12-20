(function () {
  const COORDS_STORAGE_KEY = "koinavi_last_coords_v1";
  let memoryCoords = null;
  let memoryCoordsAt = 0;

  function loadStoredCoords() {
    try {
      const raw = sessionStorage.getItem(COORDS_STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (
        typeof parsed?.lat === "number" &&
        typeof parsed?.lon === "number" &&
        Number.isFinite(parsed.lat) &&
        Number.isFinite(parsed.lon) &&
        typeof parsed?.savedAt === "number" &&
        Date.now() - parsed.savedAt < 30 * 60 * 1000
      ) {
        return { lat: parsed.lat, lon: parsed.lon };
      }
    } catch {
      // ignore
    }
    return null;
  }

  function saveStoredCoords(coords) {
    memoryCoords = coords;
    memoryCoordsAt = Date.now();
    if (window.KoiState) {
      window.KoiState.coords = coords;
    }
    try {
      sessionStorage.setItem(
        COORDS_STORAGE_KEY,
        JSON.stringify({ lat: coords.lat, lon: coords.lon, savedAt: Date.now() })
      );
    } catch {
      // ignore
    }
  }

  function formatGeoError(err) {
    if (!err) return "位置情報を取得できません";
    if (err.code === 1) return "位置情報が拒否されています（ブラウザ設定を確認）";
    if (err.code === 2) return "位置情報を特定できません（電波・GPS確認）";
    if (err.code === 3) return "位置情報の取得がタイムアウトしました";
    return err.message || "位置情報エラー";
  }

  function readPositionOnce(options) {
    return new Promise((resolve, reject) => {
      navigator.geolocation.getCurrentPosition(
        (pos) =>
          resolve({
            lat: pos.coords.latitude,
            lon: pos.coords.longitude,
          }),
        (err) => reject(err),
        options
      );
    });
  }

  async function getCurrentCoords(options = {}) {
    const forceHighAccuracy = Boolean(options.forceHighAccuracy);
    const onError = typeof options.onError === "function" ? options.onError : null;

    if (!("geolocation" in navigator)) {
      const fallback = memoryCoords || loadStoredCoords() || window.KoiState?.coords || null;
      if (!fallback && onError) onError("この端末はGPS非対応");
      return fallback;
    }

    if (!forceHighAccuracy) {
      if (memoryCoords && Date.now() - memoryCoordsAt < 180000) {
        return memoryCoords;
      }
      const stored = loadStoredCoords();
      if (stored) {
        memoryCoords = stored;
        memoryCoordsAt = Date.now();
        if (window.KoiState) window.KoiState.coords = stored;
        return stored;
      }
    }

    try {
      const low = await readPositionOnce({
        enableHighAccuracy: false,
        timeout: 5000,
        maximumAge: forceHighAccuracy ? 0 : 300000,
      });
      saveStoredCoords(low);
      return low;
    } catch (firstErr) {
      if (firstErr && firstErr.code === 1) {
        if (onError) onError(formatGeoError(firstErr));
        return memoryCoords || loadStoredCoords() || window.KoiState?.coords || null;
      }

      try {
        const high = await readPositionOnce({
          enableHighAccuracy: true,
          timeout: 12000,
          maximumAge: 0,
        });
        saveStoredCoords(high);
        return high;
      } catch (secondErr) {
        if (onError) onError(formatGeoError(secondErr || firstErr));
        return memoryCoords || loadStoredCoords() || window.KoiState?.coords || null;
      }
    }
  }

  async function fetchNearbySpots(coords, categories = [], radius = 900) {
    if (!coords || typeof coords.lat !== "number" || typeof coords.lon !== "number") {
      return [];
    }

    const params = new URLSearchParams({
      lat: String(coords.lat),
      lon: String(coords.lon),
      radius: String(radius),
    });

    if (Array.isArray(categories) && categories.length > 0) {
      params.set("categories", categories.join(","));
    }

    const res = await fetch(`/api/places?${params.toString()}`);
    if (!res.ok) {
      throw new Error(`places HTTP ${res.status}`);
    }
    const data = await res.json();
    return Array.isArray(data.spots) ? data.spots : [];
  }

  async function fetchRoute(fromCoords, toCoords) {
    const params = new URLSearchParams({
      fromLat: String(fromCoords.lat),
      fromLon: String(fromCoords.lon),
      toLat: String(toCoords.lat),
      toLon: String(toCoords.lon),
    });
    const res = await fetch(`/api/route?${params.toString()}`);
    if (!res.ok) {
      throw new Error(`route HTTP ${res.status}`);
    }
    return res.json();
  }

  async function sendKoiChat(message, extra = {}) {
    const state = window.KoiState;
    const payload = {
      message,
      history: Array.isArray(state?.history) ? state.history.slice(-8) : [],
      coords: extra.coords !== undefined ? extra.coords : state?.coords || null,
      categories: Array.isArray(extra.categories) ? extra.categories : [],
      spots: Array.isArray(extra.spots) ? extra.spots : [],
    };

    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      const text = await res.text().catch(() => "");
      throw new Error(`chat HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    return res.json();
  }

  window.KoiApi = {
    getCurrentCoords,
    fetchNearbySpots,
    fetchRoute,
    sendKoiChat,
  };
})();