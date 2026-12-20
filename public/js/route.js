(function () {
  async function getCurrentCoords() {
    if (!navigator.geolocation) return null;
    return await new Promise((resolve) => {
      navigator.geolocation.getCurrentPosition(
        (pos) => resolve({ lat: pos.coords.latitude, lon: pos.coords.longitude }),
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 7000 }
      );
    });
  }

  async function fetchNearbySpots(coords) {
    const url = `/api/places?lat=${encodeURIComponent(coords.lat)}&lon=${encodeURIComponent(coords.lon)}&radius=900`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Places HTTP ${res.status}`);
    const data = await res.json();
    return Array.isArray(data.spots) ? data.spots : [];
  }

  async function sendKoiChat(message) {
    const state = window.KoiState;
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message,
        history: state.history,
        coords: state.coords,
        spots: state.spots,
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || `Chat HTTP ${res.status}`);
    return data;
  }

  window.KoiApi = { getCurrentCoords, fetchNearbySpots, sendKoiChat };
})();