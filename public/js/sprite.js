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

    if (!hasExistingTransparency(data)) {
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
    }

    canvas._detectedGrid = detectSpriteGridBoxes(ctx, w, h);
  } catch {
    canvas._detectedGrid = null;
  }

  return canvas;
}

function findNonEmptySegments(counts, minGap = 4) {
  const segments = [];
  let inSeg = false;
  let start = 0;

  for (let i = 0; i < counts.length; i++) {
    if (counts[i] > 0) {
      if (!inSeg) {
        inSeg = true;
        start = i;
      }
    } else if (inSeg) {
      segments.push([start, i - 1]);
      inSeg = false;
    }
  }
  if (inSeg) {
    segments.push([start, counts.length - 1]);
  }

  const merged = [];
  for (const seg of segments) {
    const prev = merged[merged.length - 1];
    if (prev && seg[0] - prev[1] <= minGap) {
      prev[1] = seg[1];
    } else {
      merged.push([...seg]);
    }
  }
  return merged;
}

function detectSpriteGridBoxes(ctx, w, h) {
  const imageData = ctx.getImageData(0, 0, w, h);
  const data = imageData.data;

  const rowCounts = new Uint32Array(h);
  for (let y = 0; y < h; y++) {
    let count = 0;
    for (let x = 0; x < w; x++) {
      const p = (y * w + x) * 4;
      if (data[p + 3] > 20 && (data[p] > 26 || data[p + 1] > 26 || data[p + 2] > 30)) {
        count++;
      }
    }
    rowCounts[y] = count;
  }

  const rowSegs = findNonEmptySegments(rowCounts, 4).filter(
    ([y0, y1]) => y1 - y0 >= 20
  );
  if (!rowSegs.length) return null;

  const grid = rowSegs.map(([y0, y1]) => {
    const colCounts = new Uint32Array(w);
    for (let x = 0; x < w; x++) {
      let count = 0;
      for (let y = y0; y <= y1; y++) {
        const p = (y * w + x) * 4;
        if (data[p + 3] > 20 && (data[p] > 26 || data[p + 1] > 26 || data[p + 2] > 30)) {
          count++;
        }
      }
      colCounts[x] = count;
    }

    const colSegs = findNonEmptySegments(colCounts, 4).filter(
      ([x0, x1]) => x1 - x0 >= 16
    );

    return colSegs.map(([x0, x1]) => ({
      sx: Math.max(0, x0 - 2),
      sy: Math.max(0, y0 - 2),
      sw: Math.min(w, x1 + 3) - Math.max(0, x0 - 2),
      sh: Math.min(h, y1 + 3) - Math.max(0, y0 - 2),
    }));
  });

  return grid;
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
  const detectedGrid = activeMainCanvas._detectedGrid;

  if (Array.isArray(detectedGrid) && detectedGrid.length > 0) {
    const safeRow = Math.max(0, Math.min(detectedGrid.length - 1, spec.row));
    const rowBoxes = detectedGrid[safeRow];
    if (Array.isArray(rowBoxes) && rowBoxes.length > 0) {
      const safeCol = Math.max(0, Math.min(rowBoxes.length - 1, spec.col));
      const box = rowBoxes[safeCol];
      return {
        canvas: activeMainCanvas,
        sx: box.sx,
        sy: box.sy,
        sw: box.sw,
        sh: box.sh,
      };
    }
  }

  const cols = Math.max(1, profile.cols || 8);
  const rows = Math.max(1, profile.rows || 3);
  const safeCol = Math.max(0, Math.min(cols - 1, spec.col));
  const safeRow = Math.max(0, Math.min(rows - 1, spec.row));

  const slotW = activeMainCanvas.width / cols;
  const slotH = activeMainCanvas.height / rows;

  return {
    canvas: activeMainCanvas,
    sx: Math.round(safeCol * slotW),
    sy: Math.round(safeRow * slotH),
    sw: Math.max(1, Math.round(slotW)),
    sh: Math.max(1, Math.round(slotH)),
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

  const padding = 10;
  const availW = canvas.width - padding * 2;
  const availH = canvas.height - padding * 2;
  const scale = Math.min(availW / info.sw, availH / info.sh);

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