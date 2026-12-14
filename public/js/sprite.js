let characterState = "idle";
let spriteAnimId = null;
let loadedSpriteImage = null;
let loadedSpriteSrc = "";

const SPRITE_CANDIDATES = {
  koi: ["./koiai.png", "./public/koiai.png", "./koi.png"],
  robo: ["./robo.png", "./koiai.png"],
  ideal: ["./ideal.png", "./koiai.png"],
};

function ensureSpriteImageLoaded(charId) {
  const list = SPRITE_CANDIDATES[charId] || SPRITE_CANDIDATES.koi;
  const targetSrc = list[0];

  if (loadedSpriteSrc === targetSrc && loadedSpriteImage) {
    return;
  }

  loadedSpriteSrc = targetSrc;
  loadedSpriteImage = null;

  const img = new Image();
  img.onload = () => {
    if (loadedSpriteSrc === targetSrc) {
      loadedSpriteImage = img;
    }
  };
  img.onerror = () => {
    const nextIdx = list.indexOf(targetSrc) + 1;
    if (nextIdx < list.length) {
      const fallbackImg = new Image();
      const nextSrc = list[nextIdx];
      loadedSpriteSrc = nextSrc;
      fallbackImg.onload = () => {
        if (loadedSpriteSrc === nextSrc) {
          loadedSpriteImage = fallbackImg;
        }
      };
      fallbackImg.src = nextSrc;
    }
  };
  img.src = targetSrc;
}

function drawFallbackCharacter(ctx, w, h, t, stateName, charId) {
  ctx.save();
  ctx.translate(w / 2, h / 2);

  const bob = Math.sin(t * 3) * 6;
  ctx.translate(0, bob);

  const bodyColor =
    charId === "robo" ? "#0284c7" : charId === "ideal" ? "#6366f1" : "#e11d48";
  const accentColor =
    stateName === "listening"
      ? "#10b981"
      : stateName === "thinking"
        ? "#f59e0b"
        : stateName === "speaking"
          ? "#38bdf8"
          : "#fef08a";

  // 尾びれ・本体
  ctx.fillStyle = bodyColor;
  ctx.beginPath();
  ctx.ellipse(0, 6, 56, 36, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.beginPath();
  ctx.moveTo(48, 6);
  ctx.lineTo(84, -18);
  ctx.lineTo(76, 6);
  ctx.lineTo(84, 30);
  ctx.closePath();
  ctx.fill();

  // 目
  ctx.fillStyle = "#ffffff";
  ctx.beginPath();
  ctx.arc(-22, -6, 9, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = "#0f172a";
  ctx.beginPath();
  ctx.arc(-24, -6, 4.5, 0, Math.PI * 2);
  ctx.fill();

  // 状態インジケーター（ひげ／光輪）
  ctx.strokeStyle = accentColor;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.arc(0, 0, 74 + Math.sin(t * 5) * 3, 0, Math.PI * 2);
  ctx.stroke();

  ctx.restore();
}

function renderCharacterFrame(nowMs) {
  const canvas = $("charCanvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;

  const w = canvas.width;
  const h = canvas.height;
  const t = nowMs / 1000;
  const profile = typeof getCharProfile === "function" ? getCharProfile() : null;
  const motion = profile?.motion || { bobAmp: 4, bobSpeed: 2.5, tiltAmp: 0.04, scaleAmp: 0.03 };

  ensureSpriteImageLoaded(currentCharId);

  ctx.clearRect(0, 0, w, h);

  let speedMult = 1;
  let ampMult = 1;
  if (characterState === "listening") {
    speedMult = 1.6;
    ampMult = 1.2;
  } else if (characterState === "thinking") {
    speedMult = 0.8;
    ampMult = 0.7;
  } else if (characterState === "speaking") {
    speedMult = 2.2;
    ampMult = 1.35;
  } else if (characterState === "happy") {
    speedMult = 1.8;
    ampMult = 1.4;
  }

  if (loadedSpriteImage && loadedSpriteImage.complete && loadedSpriteImage.naturalWidth > 0) {
    const img = loadedSpriteImage;
    // 横並びスプライトシート（例: 2〜4コマ）の場合は最初の1コマを切り出す
    const frameCount = img.naturalWidth > img.naturalHeight * 1.4 ? 2 : 1;
    const sw = img.naturalWidth / frameCount;
    const sh = img.naturalHeight;
    const frameIndex =
      characterState === "speaking" ? Math.floor(t * 8) % frameCount : 0;
    const sx = frameIndex * sw;

    const bobY = Math.sin(t * motion.bobSpeed * speedMult) * motion.bobAmp * ampMult;
    const angle = Math.sin(t * motion.bobSpeed * 0.8) * motion.tiltAmp;
    const scale = 1 + Math.sin(t * motion.bobSpeed * 1.2) * motion.scaleAmp;

    const maxDrawW = w * 0.78;
    const maxDrawH = h * 0.78;
    const ratio = Math.min(maxDrawW / sw, maxDrawH / sh);
    const dw = sw * ratio;
    const dh = sh * ratio;

    ctx.save();
    ctx.translate(w / 2, h / 2 + bobY);
    ctx.rotate(angle);
    ctx.scale(scale, scale);
    ctx.drawImage(img, sx, 0, sw, sh, -dw / 2, -dh / 2, dw, dh);
    ctx.restore();
  } else {
    drawFallbackCharacter(ctx, w, h, t, characterState, currentCharId);
  }

  spriteAnimId = requestAnimationFrame(renderCharacterFrame);
}

function setCharacterState(nextState, statusText = "") {
  characterState = nextState || "idle";

  if (typeof statusText === "string" && statusText.trim()) {
    if ($("replyText")) {
      $("replyText").textContent = statusText.trim();
    }
  }

  if (!spriteAnimId) {
    spriteAnimId = requestAnimationFrame(renderCharacterFrame);
  }
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", () => {
    setCharacterState("idle");
  });
} else {
  setCharacterState("idle");
}