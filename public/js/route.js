let originCoords = null;
let routeHistory = [];

function getStateSetter() {
  if (typeof window.setCharacterState === "function") {
    return window.setCharacterState;
  }
  return (state, message = "") => {
    const replyEl = document.getElementById("replyText");
    const bubbleEl = document.getElementById("charBubble");
    if (message) {
      if (replyEl) replyEl.textContent = message;
      if (bubbleEl) bubbleEl.textContent = message;
    }
    console.debug("[route.js] state:", state, message);
  };
}

async function ensureOriginCoords() {
  if (originCoords) return originCoords;
  if (!navigator.geolocation) return null;

  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        originCoords = {
          lat: pos.coords.latitude,
          lon: pos.coords.longitude,
        };
        resolve(originCoords);
      },
      () => resolve(null),
      { enableHighAccuracy: true, timeout: 6000, maximumAge: 60000 }
    );
  });
}

function appendChatLog(role, text) {
  const container = document.getElementById("messages") || document.getElementById("chatLog");
  if (!container || !text) return;
  const div = document.createElement("div");
  div.className = `msg msg-${role}`;
  div.textContent = text;
  container.appendChild(div);
  container.scrollTop = container.scrollHeight;
}

function renderRouteResult(data) {
  const box = document.getElementById("routeResult");
  if (!box) return;
  const summary = data?.summary || data?.reply || data?.text || "";
  box.textContent = summary;
}

async function searchRoute({ origin = "", destination = "" } = {}) {
  const setState = getStateSetter();
  const trimmedOrigin = String(origin).trim();
  const trimmedDest = String(destination).trim();

  if (!trimmedDest && !trimmedOrigin) {
    setState("error", "行き先を入力するのじゃ。");
    return null;
  }

  const queryText = trimmedOrigin
    ? `${trimmedOrigin} から ${trimmedDest} までの経路と周辺案内`
    : `${trimmedDest} までの経路と周辺案内`;

  setState("thinking", "経路を調べておるぞ…");

  try {
    const res = await fetch("/api/search", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        query: queryText,
        origin: trimmedOrigin,
        destination: trimmedDest,
        coords: originCoords,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || data?.message || `HTTP ${res.status}`);
    }

    const summary = String(data?.summary || data?.reply || data?.text || "経路情報が見つからなかったぞ。");
    renderRouteResult(data);
    appendChatLog("assistant", summary);
    setState("speaking", summary);

    if (typeof speakText === "function") {
      speakText(summary, false);
    }

    return data;
  } catch (err) {
    const msg = `経路検索で問題が起きたぞ: ${err instanceof Error ? err.message : String(err)}`;
    console.error("[route.js] searchRoute error:", err);
    setState("error", msg);
    appendChatLog("system", msg);
    return null;
  }
}

async function handleUserUtterance(text) {
  const setState = getStateSetter();
  const trimmed = String(text || "").trim();
  if (!trimmed) return null;

  appendChatLog("user", trimmed);
  setState("thinking", "うむ、考えておるぞ…");

  const routeMatch = trimmed.match(/(.+?)(?:から|→|〜)\s*(.+?)(?:まで|へ|の経路|ルート)/);
  if (routeMatch) {
    return await searchRoute({
      origin: routeMatch[1].trim(),
      destination: routeMatch[2].trim(),
    });
  }

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        message: trimmed,
        history: routeHistory,
        coords: originCoords,
      }),
    });

    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data?.error || data?.message || `HTTP ${res.status}`);
    }

    const reply = String(data?.reply || data?.text || "");
    routeHistory.push(
      { role: "user", text: trimmed },
      { role: "model", text: reply }
    );
    if (routeHistory.length > 20) {
      routeHistory = routeHistory.slice(-20);
    }

    appendChatLog("assistant", reply);
    setState("speaking", reply);

    if (typeof speakText === "function") {
      speakText(reply, false);
    }

    window.setTimeout(() => {
      if (typeof isSpeaking === "undefined" || !isSpeaking) {
        setState("idle");
      }
    }, Math.min(Math.max(reply.length * 45, 1500), 6000));

    return reply;
  } catch (err) {
    const msg = `応答に失敗したぞ: ${err instanceof Error ? err.message : String(err)}`;
    console.error("[route.js] handleUserUtterance error:", err);
    setState("error", msg);
    appendChatLog("system", msg);
    return null;
  }
}

window.ensureOriginCoords = ensureOriginCoords;
window.searchRoute = searchRoute;
window.handleUserUtterance = handleUserUtterance;