function hasExistingTransparency(data) {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250) {
      return true;
    }
  }
  return false;
}

function createPreparedSpriteCanvas(img) {
  const w = img.naturalWidth;
  const h = img.naturalHeight;
  const canvas = document.createElement("canvas");
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  ctx.drawImage(img, 0, 0);

  try {
    const imageData = ctx.getImageData(0, 0, w, h);
    const data = imageData.data;

    if (hasExistingTransparency(data)) {
      return canvas;
    }

    const visited = new Uint8Array(w * h);
    const stack = [];

    const isOuterBlackBg = (idx) => {
      const p = idx * 4;
      return data[p] < 24 && data[p + 1] < 24 && data[p + 2] < 28;
    };

    const pushIfBg = (x, y) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return;
      const idx = y * w + x;
      if (visited[idx]) return;
      visited[idx] = 1;
      if (isOuterBlackBg(idx)) stack.push(idx);
    };

    for (let x = 0; x < w; x++) {
      pushIfBg(x, 0);
      pushIfBg(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      pushIfBg(0, y);
      pushIfBg(w - 1, y);
    }

    while (stack.length > 0) {
      const idx = stack.pop();
      data[idx * 4 + 3] = 0;
      const x = idx % w;
      const y = (idx - x) / w;
      pushIfBg(x + 1, y);
      pushIfBg(x - 1, y);
      pushIfBg(x, y + 1);
      pushIfBg(x, y - 1);
    }

    ctx.putImageData(imageData, 0, 0);
  } catch {
    // 透過処理に失敗した場合も元画像Canvasをそのまま使用
  }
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
  const insetRatio = Math.max(0.03, Math.min(0.25, Number(profile.insetRatio || 0.04)));

  const safeCol = Math.max(0, Math.min(cols - 1, spec.col));
  const safeRow = Math.max(0, Math.min(rows - 1, spec.row));

  const x0 = Math.round((safeCol * activeMainCanvas.width) / cols);
  const x1 = Math.round(((safeCol + 1) * activeMainCanvas.width) / cols);
  const y0 = Math.round((safeRow * activeMainCanvas.height) / rows);
  const y1 = Math.round(((safeRow + 1) * activeMainCanvas.height) / rows);

  const cellW = Math.max(1, x1 - x0);
  const cellH = Math.max(1, y1 - y0);
  const padX = Math.floor(cellW * insetRatio);
  const padY = Math.floor(cellH * insetRatio);

  return {
    canvas: activeMainCanvas,
    sx: x0 + padX,
    sy: y0 + padY,
    sw: Math.max(1, cellW - padX * 2),
    sh: Math.max(1, cellH - padY * 2),
  };
}

function ensureFixedFrameCanvas(containerEl) {
  let frameCanvas = containerEl.querySelector("canvas.sprite-frame-canvas");
  if (!frameCanvas) {
    frameCanvas = document.createElement("canvas");
    frameCanvas.className = "sprite-frame-canvas";
    frameCanvas.width = 240;
    frameCanvas.height = 240;
    containerEl.innerHTML = "";
    containerEl.appendChild(frameCanvas);
  }
  return frameCanvas;
}

function drawAspectFitFrame(ctx, canvasSize, info) {
  const scale = Math.min(canvasSize / info.sw, canvasSize / info.sh);
  const dw = info.sw * scale;
  const dh = info.sh * scale;
  const dx = (canvasSize - dw) * 0.5;
  const dy = (canvasSize - dh) * 0.5;
  ctx.drawImage(info.canvas, info.sx, info.sy, info.sw, info.sh, dx, dy, dw, dh);
}

function renderSmoothSpriteFrame(containerEl, currFrameItem, nowMs, stateKey) {
  if (!containerEl) return;
  const info = getFrameSourceInfo(currFrameItem);
  if (!info) return;

  const frameCanvas = ensureFixedFrameCanvas(containerEl);
  const size = frameCanvas.width;
  const ctx = frameCanvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);

  const phase = nowMs * 0.004;
  const breathScale =
    stateKey === "speaking"
      ? 1 + Math.sin(nowMs * 0.014) * 0.016
      : 1 + Math.sin(phase) * 0.01;

  const listeningOffsetY =
    currentCharId === "koi" && stateKey === "listening" ? -4 : 0;

  const bobY =
    stateKey === "thinking"
      ? Math.sin(nowMs * 0.006) * 2.5
      : Math.sin(phase) * 2.0 + listeningOffsetY;

  const tiltRad =
    stateKey === "thinking"
      ? Math.sin(nowMs * 0.005) * 0.03
      : Math.sin(phase * 0.8) * 0.01;

  ctx.save();
  ctx.translate(size * 0.5, size * 0.5 + bobY);
  ctx.rotate(tiltRad);
  ctx.scale(breathScale, breathScale);
  ctx.translate(-size * 0.5, -size * 0.5);

  drawAspectFitFrame(ctx, size, info);
  ctx.restore();
}

function drawStaticFrameToContainer(containerEl, frameItem) {
  if (!containerEl) return;
  const info = getFrameSourceInfo(frameItem);
  if (!info) return;

  const frameCanvas = ensureFixedFrameCanvas(containerEl);
  const size = frameCanvas.width;
  const ctx = frameCanvas.getContext("2d");
  ctx.clearRect(0, 0, size, size);
  drawAspectFitFrame(ctx, size, info);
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