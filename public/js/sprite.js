function createPreparedSpriteCanvas(img) {
  const canvas = document.createElement("canvas");
  canvas.width = img.naturalWidth;
  canvas.height = img.naturalHeight;
  const ctx = canvas.getContext("2d");
  ctx.drawImage(img, 0, 0);
  return canvas;
}

function normalizeFrameSpec(frameItem) {
  if (Array.isArray(frameItem)) {
    return {
      col: Number(frameItem[0] || 0),
      row: Number(frameItem[1] || 0),
    };
  }
  if (frameItem && typeof frameItem === "object") {
    return {
      col: Number(frameItem.col || 0),
      row: Number(frameItem.row || 0),
    };
  }
  return { col: 0, row: 0 };
}

function getFrameSourceInfo(frameItem) {
  const profile = getCharProfile();
  if (!activeMainCanvas) return null;

  const spec = normalizeFrameSpec(frameItem);
  const cols = Math.max(1, profile.cols || 8);
  const rows = Math.max(1, profile.rows || 3);

  const safeCol = Math.max(0, Math.min(cols - 1, spec.col));
  const safeRow = Math.max(0, Math.min(rows - 1, spec.row));

  const sheetW = activeMainCanvas.width;
  const sheetH = activeMainCanvas.height;

  const slotW = sheetW / cols;
  const slotH = sheetH / rows;

  // 各コマの中心座標
  const centerX = (safeCol + 0.5) * slotW;
  const centerY = (safeRow + 0.5) * slotH;

  // 隣コマ・上下段の映り込みを防ぐ切り出し幅・高さ（必要に応じて 0.55〜0.75 で調整）
  const cropRatioX = profile.cropRatioX ?? 0.62;
  const cropRatioY = profile.cropRatioY ?? 0.78;

  const sw = Math.max(1, Math.round(slotW * cropRatioX));
  const sh = Math.max(1, Math.round(slotH * cropRatioY));
  const sx = Math.max(0, Math.min(sheetW - sw, Math.round(centerX - sw * 0.5)));
  const sy = Math.max(0, Math.min(sheetH - sh, Math.round(centerY - sh * 0.5)));

  return {
    canvas: activeMainCanvas,
    sx,
    sy,
    sw,
    sh,
  };
}

function getOrCreateSingleCanvas(containerEl) {
  let canvas = containerEl.querySelector("canvas.sprite-single-canvas");
  if (!canvas) {
    containerEl.innerHTML = "";
    canvas = document.createElement("canvas");
    canvas.className = "sprite-single-canvas";
    canvas.width = 240;
    canvas.height = 240;
    canvas.style.width = "100%";
    canvas.style.height = "100%";
    canvas.style.objectFit = "contain";
    containerEl.appendChild(canvas);
  }
  return canvas;
}

function drawSingleFrame(containerEl, frameItem, offsetY = 0) {
  if (!containerEl) return;
  const info = getFrameSourceInfo(frameItem);
  if (!info) return;

  const canvas = getOrCreateSingleCanvas(containerEl);
  const ctx = canvas.getContext("2d");

  ctx.clearRect(0, 0, canvas.width, canvas.height);

  const scale = Math.min(canvas.width / info.sw, canvas.height / info.sh);
  const dw = info.sw * scale;
  const dh = info.sh * scale;
  const dx = (canvas.width - dw) * 0.5;
  const dy = (canvas.height - dh) * 0.5 + offsetY;

  ctx.drawImage(info.canvas, info.sx, info.sy, info.sw, info.sh, dx, dy, dw, dh);
}

function renderSmoothSpriteFrame(containerEl, currFrameItem, nowMs, stateKey) {
  const bobY =
    stateKey === "thinking"
      ? Math.sin(nowMs * 0.006) * 2.5
      : Math.sin(nowMs * 0.004) * 2.0;
  drawSingleFrame(containerEl, currFrameItem, bobY);
}

function drawStaticFrameToContainer(containerEl, frameItem) {
  drawSingleFrame(containerEl, frameItem, 0);
}

function renderAllStaticPreviews() {
  const firstFrame = getCharProfile().frames.idle?.[0] || [0, 0];
  document.querySelectorAll(".stand-loading, .stand-mini").forEach((el) => {
    drawStaticFrameToContainer(el, firstFrame);
  });
}

function loadFirstAvailableCanvas(sourcesList, cacheKey, onDone) {
  if (!Array.isArray(sourcesList) || !sourcesList.length) {
    if (onDone) onDone(null);
    return;
  }
  if (spriteSheetCache[cacheKey]) {
    if (onDone) onDone(spriteSheetCache[cacheKey]);
    return;
  }

  const tryNext = (index) => {
    if (index >= sourcesList.length) {
      if (onDone) onDone(null);
      return;
    }
    const src = sourcesList[index];
    const probe = new Image();
    probe.onload = () => {
      const prepared = createPreparedSpriteCanvas(probe);
      spriteSheetCache[cacheKey] = prepared;
      if (onDone) onDone(prepared);
    };
    probe.onerror = () => tryNext(index + 1);
    probe.src = src;
  };

  tryNext(0);
}

function resolveCharSpriteImage(charId = currentCharId, onLoaded) {
  const profile = CHARACTER_PROFILES[charId] || CHARACTER_PROFILES.koi;
  const targetId = profile.id;

  loadFirstAvailableCanvas(
    profile.sources,
    `${targetId}_main`,
    (mainCanvas) => {
      if (currentCharId !== targetId) return;
      activeMainCanvas = mainCanvas;
      renderAllStaticPreviews();
      setCharacterState("idle");
      if (onLoaded) onLoaded();
    }
  );
}

window.switchCharacter = (charId, announce = true) => {
  if (!CHARACTER_PROFILES[charId]) return;
  currentCharId = charId;
  cachedCuteVoice = null;
  localStorage.setItem("navirobo_char_id", charId);
  const profile = getCharProfile();
  updateSettingsSummary();

  resolveCharSpriteImage(charId, () => {
    if (announce) {
      setCharacterState("happy", profile.switchMsg);
      if (typeof sayShortPhrase === "function") {
        sayShortPhrase(profile.switchMsg, false);
      }
    }
  });
};

function stopExprLoops() {
  if (animRafId !== null) {
    cancelAnimationFrame(animRafId);
    animRafId = null;
  }
}

function startSmoothFrameLoop(framesList, stepMs, stateKey) {
  stopExprLoops();
  const list = Array.isArray(framesList) ? framesList : [framesList];
  if (!list.length) return;

  animStateKey = stateKey;
  animFrameIndex = 0;
  animStepDurationMs = stepMs;
  animLastStepTime = performance.now();

  const tick = (nowMs) => {
    if (!activeMainCanvas) {
      animRafId = requestAnimationFrame(tick);
      return;
    }

    const elapsed = nowMs - animLastStepTime;
    if (list.length > 1 && elapsed >= animStepDurationMs) {
      animFrameIndex = (animFrameIndex + 1) % list.length;
      animLastStepTime = nowMs;
    }

    const currFrame = list[animFrameIndex % list.length];
    const standSprite = $("standSprite");
    const replySprite = $("replyStandSprite");

    if (standSprite) {
      renderSmoothSpriteFrame(standSprite, currFrame, nowMs, animStateKey);
    }
    if (
      replySprite &&
      (animStateKey === "idle" || animStateKey === "speaking" || animStateKey === "happy")
    ) {
      renderSmoothSpriteFrame(replySprite, currFrame, nowMs, animStateKey);
    }

    animRafId = requestAnimationFrame(tick);
  };

  animRafId = requestAnimationFrame(tick);
}

function startIdleAnimation() {
  startSmoothFrameLoop(getCharProfile().frames.idle, 460, "idle");
}