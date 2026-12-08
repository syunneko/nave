function hasExistingTransparency(data) {
  for (let i = 3; i < data.length; i += 4) {
    if (data[i] < 250) {
      return true;
    }
  }
  return false;
}

function createPreparedSpriteCanvas(img, gridCols = 4, gridRows = 5) {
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

    const isBlackBg = (idx) => {
      const p = idx * 4;
      return data[p] < 42 && data[p + 1] < 42 && data[p + 2] < 46;
    };

    const pushIfBg = (x, y) => {
      if (x < 0 || x >= w || y < 0 || y >= h) return;
      const idx = y * w + x;
      if (visited[idx]) return;
      visited[idx] = 1;
      if (isBlackBg(idx)) stack.push(idx);
    };

    for (let x = 0; x < w; x++) {
      pushIfBg(x, 0);
      pushIfBg(x, h - 1);
    }
    for (let y = 0; y < h; y++) {
      pushIfBg(0, y);
      pushIfBg(w - 1, y);
    }

    for (let c = 1; c < gridCols; c++) {
      const gx = Math.floor((w * c) / gridCols);
      for (let y = 0; y < h; y++) {
        pushIfBg(gx - 2, y);
        pushIfBg(gx + 2, y);
      }
    }
    for (let r = 1; r < gridRows; r++) {
      const gy = Math.floor((h * r) / gridRows);
      for (let x = 0; x < w; x++) {
        pushIfBg(x, gy - 2);
        pushIfBg(x, gy + 2);
      }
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

    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        const p = idx * 4;
        if (data[p + 3] === 0) continue;

        const hasTransparentNeighbor =
          data[(idx - 1) * 4 + 3] === 0 ||
          data[(idx + 1) * 4 + 3] === 0 ||
          data[(idx - w) * 4 + 3] === 0 ||
          data[(idx + w) * 4 + 3] === 0;

        if (hasTransparentNeighbor) {
          const maxCh = Math.max(data[p], data[p + 1], data[p + 2]);
          if (maxCh < 75) {
            data[p + 3] = Math.round((maxCh / 75) * 180);
          }
        }
      }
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
      sheet: "main",
      col: Number(frameItem[0] || 0),
      row: Number(frameItem[1] || 0),
    };
  }
  if (frameItem && typeof frameItem === "object") {
    return {
      sheet: frameItem.sheet === "inbetween" ? "inbetween" : "main",
      col: Number(frameItem.col || 0),
      row: Number(frameItem.row || 0),
    };
  }
  return { sheet: "main", col: 0, row: 0 };
}

function getFrameSourceInfo(frameItem) {
  const profile = getCharProfile();
  const spec = normalizeFrameSpec(frameItem);
  const useInbetween = spec.sheet === "inbetween" && activeInbetweenCanvas;
  const sheetCanvas = useInbetween ? activeInbetweenCanvas : activeMainCanvas;
  if (!sheetCanvas) return null;

  const cols = useInbetween ? profile.inbetweenCols || 4 : profile.cols;
  const rows = useInbetween ? profile.inbetweenRows || 2 : profile.rows;
  const insetRatio = useInbetween
    ? profile.inbetweenInsetRatio ?? 0.015
    : profile.insetRatio || 0;

  const safeCol = Math.max(0, Math.min(cols - 1, spec.col));
  const safeRow = Math.max(0, Math.min(rows - 1, spec.row));

  const cellW = Math.floor(sheetCanvas.width / cols);
  const cellH = Math.floor(sheetCanvas.height / rows);
  const padX = Math.floor(cellW * insetRatio);
  const padY = Math.floor(cellH * insetRatio);

  return {
    canvas: sheetCanvas,
    sx: safeCol * cellW + padX,
    sy: safeRow * cellH + padY,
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
    currentCharId === "koi" && stateKey === "listening" ? -6 : 0;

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
  const firstFrame = getCharProfile().frames.idle?.[0] || { sheet: "main", col: 0, row: 0 };
  document.querySelectorAll(".stand-loading, .stand-mini").forEach((el) => {
    drawStaticFrameToContainer(el, firstFrame);
  });
}

function loadFirstAvailableCanvas(sourcesList, gridCols, gridRows, cacheKey, onDone) {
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
      const prepared = createPreparedSpriteCanvas(probe, gridCols, gridRows);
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
    profile.cols,
    profile.rows,
    `${targetId}_main`,
    (mainCanvas) => {
      if (currentCharId !== targetId) return;
      activeMainCanvas = mainCanvas;

      if (profile.inbetweenSources) {
        loadFirstAvailableCanvas(
          profile.inbetweenSources,
          profile.inbetweenCols || 4,
          profile.inbetweenRows || 2,
          `${targetId}_inbetween`,
          (inbetweenCanvas) => {
            if (currentCharId !== targetId) return;
            activeInbetweenCanvas = inbetweenCanvas;
            renderAllStaticPreviews();
            setCharacterState("idle");
            if (onLoaded) onLoaded();
          }
        );
      } else {
        activeInbetweenCanvas = null;
        renderAllStaticPreviews();
        setCharacterState("idle");
        if (onLoaded) onLoaded();
      }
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
      sayShortPhrase(profile.switchMsg, false);
    }
  });
};

function stopExprLoops() {
  clearInterval(idleExprTimer);
  clearInterval(talkExprTimer);
  idleExprTimer = null;
  talkExprTimer = null;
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
    if (!activeMainCanvas && !activeInbetweenCanvas) {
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