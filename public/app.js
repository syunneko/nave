const app$ = (id) => document.getElementById(id);

const chatHistory = [];
let currentLocation = null;

function appendChatMessage(role, text) {
  const logEl =
    app$("chatLog") ||
    app$("messages") ||
    app$("conversationLog") ||
    document.querySelector("[data-chat-log]");

  if (!logEl) return;

  const bubble = document.createElement("div");
  const isUser = role === "user";
  bubble.className = isUser
    ? "ml-auto max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm bg-indigo-600 text-white whitespace-pre-line"
    : "mr-auto max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm bg-slate-100 text-slate-800 border border-slate-200 whitespace-pre-line";
  bubble.textContent = text;
  logEl.appendChild(bubble);
  logEl.scrollTop = logEl.scrollHeight;
}

function requestCurrentLocation() {
  if (!("geolocation" in navigator)) return;
  navigator.geolocation.getCurrentPosition(
    (pos) => {
      currentLocation = {
        lat: pos.coords.latitude,
        lng: pos.coords.longitude,
      };
    },
    () => {
      // 位置情報拒否時はそのまま続行
    },
    { enableHighAccuracy: false, timeout: 6000 }
  );
}

window.sendChatMessage = async function sendChatMessage(rawMessage) {
  const message = String(rawMessage ?? "").trim();
  if (!message) return;

  if (typeof canUseService === "function" && !canUseService()) {
    if (typeof showSubscriptionPaywall === "function") {
      showSubscriptionPaywall(true);
    }
    return;
  }

  appendChatMessage("user", message);
  chatHistory.push({ role: "user", content: message });

  if (typeof setCharacterState === "function") {
    setCharacterState("thinking", "経路や案内を調べているのじゃ...");
  }

  const headers =
    typeof window.getApiHeaders === "function"
      ? window.getApiHeaders()
      : { "Content-Type": "application/json" };

  const charId = localStorage.getItem("navirobo_char_id") || "koi";

  try {
    const res = await fetch("/api/chat", {
      method: "POST",
      headers,
      body: JSON.stringify({
        message,
        history: chatHistory.slice(-8),
        location: currentLocation,
        characterId: charId,
      }),
    });

    if (res.status === 402) {
      if (typeof showSubscriptionPaywall === "function") {
        showSubscriptionPaywall(true);
      }
      return;
    }

    const data = await res.json();
    if (!res.ok) {
      const errMsg =
        data?.reply ||
        data?.message ||
        "案内を取得できなかったのじゃ。もう一度試すがよい。";
      appendChatMessage("assistant", errMsg);
      if (typeof setCharacterState === "function") {
        setCharacterState("error", errMsg);
      }
      return;
    }

    if (typeof data.isPro === "boolean") {
      isProSubscriber = data.isPro;
      localStorage.setItem(
        STORAGE_KEY_SUB_ACTIVE,
        isProSubscriber ? "true" : "false"
      );
    }
    if (typeof recordServiceUsage === "function") {
      recordServiceUsage(data.remaining);
    }

    const replyText = String(data.reply || "").trim();
    if (replyText) {
      appendChatMessage("assistant", replyText);
      chatHistory.push({ role: "assistant", content: replyText });
    }

    const handledByRoutePlan =
      typeof window.handleServerRoutePlan === "function" &&
      window.handleServerRoutePlan(data);

    if (!handledByRoutePlan && replyText) {
      if (typeof setCharacterState === "function") {
        setCharacterState("speaking", replyText);
      }
      if (typeof sayShortPhrase === "function" && currentMode === "voice") {
        sayShortPhrase(replyText, false);
      }
    }
  } catch (err) {
    console.error("Chat send failed:", err);
    const fallbackMsg =
      "通信エラーが起きたのじゃ。電波やサーバーの状態を確認するがよい。";
    appendChatMessage("assistant", fallbackMsg);
    if (typeof setCharacterState === "function") {
      setCharacterState("error", fallbackMsg);
    }
  }
};

window.addEventListener("DOMContentLoaded", () => {
  requestCurrentLocation();

  const formEl = app$("chatForm");
  const inputEl = app$("chatInput") || app$("messageInput") || app$("textInput");
  const sendBtnEl = app$("sendBtn") || app$("chatSendBtn");

  if (formEl) {
    formEl.addEventListener("submit", (e) => {
      e.preventDefault();
      if (!inputEl) return;
      const val = inputEl.value;
      inputEl.value = "";
      window.sendChatMessage(val);
    });
  } else if (sendBtnEl && inputEl) {
    sendBtnEl.addEventListener("click", () => {
      const val = inputEl.value;
      inputEl.value = "";
      window.sendChatMessage(val);
    });
  }
});