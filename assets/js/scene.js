/**
 * Agi Takagi — Interactive 3D Wireframe Room, Turntable Pedestal, Extruded "AGI TAKAGI" Type,
 * 32,026-Particle Z-Buffered Point-Cloud Portrait Bust, and Audio-Reactive Voice Note Player.
 * Zero external libraries — pure vanilla JS + typed-array rasterizer (<1.2ms/frame).
 */
(() => {
  "use strict";

  const canvas = document.getElementById("stage-canvas");
  if (!canvas) return;
  const ctx = canvas.getContext("2d", { alpha: false });

  const audioEl = document.getElementById("hiatus-audio");
  const voiceBtns = document.querySelectorAll("[data-voice-toggle]");
  const voiceLabelEl = document.getElementById("voice-btn-label");
  const voiceQuoteEl = document.getElementById("voice-quote");
  const motionBtn = document.getElementById("motion-toggle");

  // Respect OS reduced-motion preference & provide explicit pause/resume toggle (WCAG 2.2.2)
  const reducedMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
  let motionEnabled = !reducedMotionQuery.matches;

  const updateMotionLabel = () => {
    if (!motionBtn) return;
    motionBtn.textContent = motionEnabled ? "Gerak: Aktif" : "Gerak: Diam";
  };
  updateMotionLabel();

  if (motionBtn) {
    motionBtn.addEventListener("click", () => {
      motionEnabled = !motionEnabled;
      updateMotionLabel();
    });
  }
  reducedMotionQuery.addEventListener("change", (e) => {
    motionEnabled = !e.matches;
    updateMotionLabel();
  });

  // Web Audio API Analyser for subtle audio-reactive point-cloud shimmer
  let audioCtx = null;
  let analyser = null;
  let freqData = null;
  let isPlaying = false;

  const syncVoiceUI = (playing) => {
    isPlaying = playing;
    voiceBtns.forEach((b) => b.setAttribute("data-playing", playing ? "true" : "false"));
    if (voiceLabelEl) {
      voiceLabelEl.textContent = playing ? "Jeda suara" : "Putar pesan suara";
    }
    if (voiceQuoteEl) {
      voiceQuoteEl.setAttribute("data-active", playing ? "true" : "false");
    }
  };

  const ensureAudioAnalyser = () => {
    if (audioCtx || !audioEl) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      audioCtx = new AC();
      const src = audioCtx.createMediaElementSource(audioEl);
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64;
      analyser.smoothingTimeConstant = 0.78;
      src.connect(analyser);
      analyser.connect(audioCtx.destination);
      freqData = new Uint8Array(analyser.frequencyBinCount);
    } catch {
      // Fallback to plain HTMLAudioElement playback if MediaElementSource unavailable
    }
  };

  const toggleVoice = async () => {
    if (!audioEl) return;
    ensureAudioAnalyser();
    if (audioCtx && audioCtx.state === "suspended") {
      await audioCtx.resume().catch(() => {});
    }
    if (!audioEl.paused) {
      audioEl.pause();
      syncVoiceUI(false);
    } else {
      try {
        await audioEl.play();
        syncVoiceUI(true);
      } catch {
        syncVoiceUI(false);
      }
    }
  };

  voiceBtns.forEach((btn) => {
    btn.addEventListener("click", (e) => {
      e.preventDefault();
      toggleVoice();
    });
  });

  if (audioEl) {
    audioEl.addEventListener("ended", () => syncVoiceUI(false));
    audioEl.addEventListener("pause", () => {
      if (audioEl.ended || audioEl.paused) syncVoiceUI(false);
    });
    audioEl.addEventListener("play", () => syncVoiceUI(true));
  }

  // Offscreen typed-array buffer for fast Z-buffered 32K point-cloud bust rendering
  const BUST_BUF_W = 620;
  const BUST_BUF_H = 620;
  const bustCanvas = document.createElement("canvas");
  bustCanvas.width = BUST_BUF_W;
  bustCanvas.height = BUST_BUF_H;
  const bustCtx = bustCanvas.getContext("2d");
  const bustImgData = bustCtx.createImageData(BUST_BUF_W, BUST_BUF_H);
  const bustPixels32 = new Uint32Array(bustImgData.data.buffer);
  const bustZBuf = new Float32Array(BUST_BUF_W * BUST_BUF_H);

  // Detect endianness once for ABGR Uint32 packing
  const isLittleEndian = (() => {
    const b = new ArrayBuffer(4);
    new Uint32Array(b)[0] = 0x0a0b0c0d;
    return new Uint8Array(b)[0] === 0x0d;
  })();

  const packRGBA = isLittleEndian
    ? (r, g, b, a) => ((a << 24) | (b << 16) | (g << 8) | r) >>> 0
    : (r, g, b, a) => ((r << 24) | (g << 16) | (b << 8) | a) >>> 0;

  // Precompute 256 bone-white LUT entries for ultra-fast inner loop
  const COLOR_LUT_MAIN = new Uint32Array(256);
  const COLOR_LUT_SOFT = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    // Boost tonal curve so highlights shine crisp #f4f4f1 like andreysol.in
    const norm = i / 255;
    const boosted = Math.min(1, Math.pow(norm, 0.76) * 1.12);
    const aMain = Math.min(255, Math.round(boosted * 252));
    const aSoft = Math.min(255, Math.round(boosted * 128));
    COLOR_LUT_MAIN[i] = packRGBA(244, 244, 241, aMain);
    COLOR_LUT_SOFT[i] = packRGBA(238, 238, 234, aSoft);
  }

  // Point cloud arrays
  let ptCount = 0;
  let ptX = null;
  let ptY = null;
  let ptZ = null;
  let ptL = null;
  let ptReg = null;
  let bustLoaded = false;

  fetch("/assets/data/agi-bust.bin")
    .then((r) => r.arrayBuffer())
    .then((buf) => {
      const dv = new DataView(buf);
      const magic =
        String.fromCharCode(dv.getUint8(0)) +
        String.fromCharCode(dv.getUint8(1)) +
        String.fromCharCode(dv.getUint8(2)) +
        String.fromCharCode(dv.getUint8(3));
      if (magic !== "AGIB") return;
      const count = dv.getUint32(4, true);
      ptCount = count;
      ptX = new Float32Array(count);
      ptY = new Float32Array(count);
      ptZ = new Float32Array(count);
      ptL = new Uint8Array(count);
      ptReg = new Uint8Array(count);

      let off = 8;
      for (let i = 0; i < count; i++) {
        ptX[i] = dv.getInt16(off, true);
        ptY[i] = dv.getInt16(off + 2, true);
        ptZ[i] = dv.getInt16(off + 4, true);
        ptL[i] = dv.getUint8(off + 6);
        ptReg[i] = dv.getUint8(off + 7);
        off += 8;
      }
      bustLoaded = true;
    })
    .catch(() => {});

  // Viewport & interaction state
  let vw = window.innerWidth;
  let vh = window.innerHeight;
  let dpr = Math.min(window.devicePixelRatio || 1, 2);

  const resize = () => {
    vw = window.innerWidth;
    vh = window.innerHeight;
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = Math.round(vw * dpr);
    canvas.height = Math.round(vh * dpr);
  };
  resize();
  window.addEventListener("resize", resize);

  let targetYaw = 0;
  let targetPitch = 0;
  let curYaw = 0;
  let curPitch = 0;
  let isDragging = false;
  let dragStartX = 0;
  let dragStartYaw = 0;
  let pointerDownPos = { x: 0, y: 0 };

  window.addEventListener("pointermove", (e) => {
    if (!motionEnabled && !isDragging) return;
    if (isDragging) {
      const dx = (e.clientX - dragStartX) / Math.max(280, vw * 0.4);
      targetYaw = Math.max(-0.52, Math.min(0.52, dragStartYaw + dx * 0.55));
      return;
    }
    const nx = (e.clientX / vw) * 2 - 1;
    const ny = (e.clientY / vh) * 2 - 1;
    targetYaw = nx * 0.3;
    targetPitch = -ny * 0.1;
  });

  canvas.addEventListener("pointerdown", (e) => {
    isDragging = true;
    dragStartX = e.clientX;
    dragStartYaw = targetYaw;
    pointerDownPos = { x: e.clientX, y: e.clientY };
  });

  window.addEventListener("pointerup", (e) => {
    if (!isDragging) return;
    isDragging = false;
    const moved = Math.hypot(e.clientX - pointerDownPos.x, e.clientY - pointerDownPos.y);
    // Clicking gently near the central sculpture toggles voice message!
    const stageCenterX = vw > 860 ? vw * 0.54 : vw * 0.5;
    const stageCenterY = vw > 860 ? vh * 0.5 : vh * 0.3;
    if (moved < 6 && Math.hypot(e.clientX - stageCenterX, e.clientY - stageCenterY) < Math.min(vw, vh) * 0.28) {
      toggleVoice();
    }
  });

  // 1. Draw Architectural 3D Perspective Wireframe Room (matching andreysol.in)
  const drawWireframeRoom = (centerX, centerY, yaw, pitch) => {
    const shiftX = yaw * 38;
    const shiftY = pitch * 26;

    // Outer front frame extends slightly outside viewport so diagonals hit exact screen edges
    const ox0 = -2;
    const oy0 = -2;
    const ox1 = vw + 2;
    const oy1 = vh + 2;

    // Inner back wall rectangle
    const bwW = Math.min(vw * 0.48, 690);
    const bwH = Math.min(vh * 0.5, 430);
    const ix0 = centerX - bwW * 0.5 + shiftX;
    const ix1 = centerX + bwW * 0.5 + shiftX;
    const iy0 = centerY - bwH * 0.52 + shiftY;
    const iy1 = centerY + bwH * 0.48 + shiftY;

    ctx.save();
    ctx.lineWidth = 1;
    ctx.strokeStyle = "rgba(255, 255, 255, 0.085)";

    const cols = 6;
    const rows = 4;
    const depthSteps = [0.0, 0.34, 0.62, 0.83, 1.0];

    // Depth ring rectangles receding into back wall
    for (let d = 1; d < depthSteps.length; d++) {
      const t = depthSteps[d];
      const rx0 = ox0 + (ix0 - ox0) * t;
      const ry0 = oy0 + (iy0 - oy0) * t;
      const rx1 = ox1 + (ix1 - ox1) * t;
      const ry1 = oy1 + (iy1 - oy1) * t;
      ctx.beginPath();
      ctx.rect(rx0, ry0, rx1 - rx0, ry1 - ry0);
      ctx.stroke();
    }

    // Perspective lines along ceiling & floor + vertical lines on back wall
    ctx.beginPath();
    for (let c = 0; c <= cols; c++) {
      const u = c / cols;
      const fx = ox0 + (ox1 - ox0) * u;
      const bx = ix0 + (ix1 - ix0) * u;
      // Ceiling ray
      ctx.moveTo(fx, oy0);
      ctx.lineTo(bx, iy0);
      // Back wall vertical
      ctx.moveTo(bx, iy0);
      ctx.lineTo(bx, iy1);
      // Floor ray
      ctx.moveTo(bx, iy1);
      ctx.lineTo(fx, oy1);
    }

    // Perspective lines along left & right walls + horizontal lines on back wall
    for (let r = 1; r < rows; r++) {
      const v = r / rows;
      const fy = oy0 + (oy1 - oy0) * v;
      const by = iy0 + (iy1 - iy0) * v;
      // Left wall ray
      ctx.moveTo(ox0, fy);
      ctx.lineTo(ix0, by);
      // Back wall horizontal
      ctx.moveTo(ix0, by);
      ctx.lineTo(ix1, by);
      // Right wall ray
      ctx.moveTo(ix1, by);
      ctx.lineTo(ox1, fy);
    }
    ctx.stroke();
    ctx.restore();
  };

  // 2. Draw 3D Circular Turntable Disc / Pedestal
  const drawTurntableDisc = (cx, cy, rx, ry, thickness, audioLevel) => {
    ctx.save();

    // Soft ambient floor shadow beneath pedestal
    const shadowGrad = ctx.createRadialGradient(cx, cy + thickness + ry * 0.25, rx * 0.2, cx, cy + thickness + ry * 0.25, rx * 1.15);
    shadowGrad.addColorStop(0, "rgba(0, 0, 0, 0.78)");
    shadowGrad.addColorStop(1, "rgba(0, 0, 0, 0)");
    ctx.fillStyle = shadowGrad;
    ctx.beginPath();
    ctx.ellipse(cx, cy + thickness + ry * 0.25, rx * 1.12, ry * 1.25, 0, 0, Math.PI * 2);
    ctx.fill();

    // Extruded cylinder side wall (front arc 0..PI)
    const sideGrad = ctx.createLinearGradient(cx - rx, cy, cx + rx, cy);
    sideGrad.addColorStop(0, "#151618");
    sideGrad.addColorStop(0.28, "#292b2f");
    sideGrad.addColorStop(0.55, "#32343a");
    sideGrad.addColorStop(0.82, "#222428");
    sideGrad.addColorStop(1, "#131416");

    ctx.fillStyle = sideGrad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI, false);
    ctx.lineTo(cx - rx, cy + thickness);
    ctx.ellipse(cx, cy + thickness, rx, ry, 0, Math.PI, 0, true);
    ctx.closePath();
    ctx.fill();

    // Bottom edge subtle bevel line
    ctx.strokeStyle = "rgba(255, 255, 255, 0.08)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.ellipse(cx, cy + thickness, rx, ry, 0, 0, Math.PI, false);
    ctx.stroke();

    // Top turntable platter surface
    const topGrad = ctx.createRadialGradient(cx, cy - ry * 0.18, rx * 0.08, cx, cy, rx);
    topGrad.addColorStop(0, "#24262b");
    topGrad.addColorStop(0.62, "#1a1b1f");
    topGrad.addColorStop(1, "#131417");

    ctx.fillStyle = topGrad;
    ctx.beginPath();
    ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();

    // Outer top rim highlight
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 1.1;
    ctx.stroke();

    // Concentric dotted/fine turntable tracks (pulses subtly with voice audio!)
    for (const ringFrac of [0.56, 0.74, 0.89]) {
      ctx.beginPath();
      ctx.setLineDash([2, 6]);
      const ringAlpha = 0.09 + audioLevel * 0.22;
      ctx.strokeStyle = `rgba(243, 243, 240, ${ringAlpha.toFixed(3)})`;
      ctx.ellipse(cx, cy, rx * ringFrac, ry * ringFrac, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    ctx.restore();
  };

  // 3. Render 32K Z-Buffered Point-Cloud Bust onto Offscreen Buffer and Composite
  const drawPointCloudBust = (stageX, bustBaseY, bustHeightPx, yaw, pitch, audioLevel, timeSec) => {
    if (!bustLoaded || ptCount === 0) return;

    bustPixels32.fill(0);
    bustZBuf.fill(-1e9);

    const cosY = Math.cos(yaw);
    const sinY = Math.sin(yaw);
    const cosP = Math.cos(pitch);
    const sinP = Math.sin(pitch);

    const scale = (BUST_BUF_H * 0.87) / 10000;
    const ox = BUST_BUF_W * 0.5;
    const oy = BUST_BUF_H * 0.94;
    const camDist = 23000;

    // Subtle vocal shimmer when audio plays
    const voicePulse = audioLevel * 130;

    for (let i = 0; i < ptCount; i++) {
      let x = ptX[i];
      let y = ptY[i];
      let z = ptZ[i];
      const lum = ptL[i];

      if (voicePulse > 1) {
        const reg = ptReg[i];
        if (reg === 2) {
          z += Math.sin(y * 0.0022 + timeSec * 14) * voicePulse;
        }
      }

      // Rotate Y (yaw)
      const x1 = x * cosY + z * sinY;
      const z1 = -x * sinY + z * cosY;
      // Rotate X (pitch) around bust mid-height (y=5000)
      const yc = y - 5000;
      const y2 = yc * cosP - z1 * sinP + 5000;
      const z2 = yc * sinP + z1 * cosP;

      const fov = camDist / (camDist - z2);
      const sx = (ox + x1 * scale * fov) | 0;
      const sy = (oy - y2 * scale * fov) | 0;

      if (sx > 1 && sx < BUST_BUF_W - 2 && sy > 1 && sy < BUST_BUF_H - 2) {
        const idx = sy * BUST_BUF_W + sx;
        if (z2 >= bustZBuf[idx]) {
          bustZBuf[idx] = z2;
          const colMain = COLOR_LUT_MAIN[lum];
          bustPixels32[idx] = colMain;

          // Crisp 1.4px gallery dot kernel for bright highlights
          if (lum > 118) {
            const colSoft = COLOR_LUT_SOFT[lum];
            if (z2 >= bustZBuf[idx + 1]) {
              bustZBuf[idx + 1] = z2 - 20;
              bustPixels32[idx + 1] = colSoft;
            }
            if (z2 >= bustZBuf[idx + BUST_BUF_W]) {
              bustZBuf[idx + BUST_BUF_W] = z2 - 20;
              bustPixels32[idx + BUST_BUF_W] = colSoft;
            }
          }
        }
      }
    }

    bustCtx.putImageData(bustImgData, 0, 0);

    const drawW = bustHeightPx;
    const drawH = bustHeightPx;
    const destX = stageX - drawW * 0.5;
    const destY = bustBaseY - drawH * 0.94;
    ctx.drawImage(bustCanvas, destX, destY, drawW, drawH);
  };

  // 4. Draw Curved 3D Extruded "AGI TAKAGI" Block Letters Along Front Rim of Turntable
  const NAME_CHARS = ["A", "G", "I", " ", "T", "A", "K", "A", "G", "I"];
  // Relative kerning weights so 'I' and ' ' sit with tight architectural balance
  const CHAR_WEIGHTS = [1.0, 1.04, 0.62, 0.52, 0.96, 1.0, 1.02, 1.0, 1.04, 0.62];
  const TOTAL_WEIGHT = CHAR_WEIGHTS.reduce((a, b) => a + b, 0);

  const drawExtrudedPedestalName = (cx, cy, rx, ry, yaw) => {
    const fontSize = Math.max(30, Math.min(82, rx * 0.235));
    const arcSpan = 1.24; // ~71 deg total front arc
    const baseAngleOffset = yaw * 0.28; // subtle rotational response to cursor!

    // Collect characters and sort from outer edges toward front center (painter's order!)
    const glyphs = [];
    let acc = 0;
    for (let i = 0; i < NAME_CHARS.length; i++) {
      const w = CHAR_WEIGHTS[i];
      const centerFrac = (acc + w * 0.5) / TOTAL_WEIGHT - 0.5;
      acc += w;
      const ch = NAME_CHARS[i];
      if (ch === " ") continue;
      // theta = 0 is dead-center front of ellipse (x = cx, y = cy + ry)
      const theta = centerFrac * arcSpan - baseAngleOffset;
      glyphs.push({ ch, theta });
    }

    // Sort back-to-front by cos(theta) so center-front letters overlap outer-side extrusions cleanly
    glyphs.sort((a, b) => Math.cos(a.theta) - Math.cos(b.theta));

    const rimRx = rx * 0.84;
    const rimRy = ry * 0.84;
    const extrudeDepth = Math.max(6, Math.round(fontSize * 0.16));

    ctx.save();
    ctx.font = `900 ${fontSize}px "Archivo", sans-serif`;
    ctx.textAlign = "center";
    ctx.textBaseline = "alphabetic";

    for (const g of glyphs) {
      const sinT = Math.sin(g.theta);
      const cosT = Math.cos(g.theta);
      const gx = cx + rimRx * sinT;
      const gy = cy + rimRy * cosT + fontSize * 0.16;

      // Foreshortening width as letter curves around cylinder + tangent tilt
      const scaleX = Math.max(0.55, cosT * 0.96);
      const skewY = -sinT * (rimRy / rimRx) * 0.82;
      // Extrusion vector points radially inward toward turntable center
      const extDx = -sinT * 1.05;
      const extDy = -0.34 * cosT;

      // Cast contact shadow onto turntable disc
      ctx.save();
      ctx.translate(gx, gy + 3);
      ctx.transform(scaleX, skewY, 0, 0.28, 0, 0);
      ctx.fillStyle = "rgba(0, 0, 0, 0.48)";
      ctx.fillText(g.ch, 0, 0);
      ctx.restore();

      // 3D Extruded block depth slices (back-to-front)
      for (let s = extrudeDepth; s >= 1; s--) {
        const shade = Math.round(118 + (1 - s / extrudeDepth) * 44 - Math.abs(sinT) * 24);
        ctx.save();
        ctx.translate(gx + extDx * s, gy + extDy * s);
        ctx.transform(scaleX, skewY, 0, 1, 0, 0);
        ctx.fillStyle = `rgb(${shade}, ${shade}, ${shade + 3})`;
        ctx.fillText(g.ch, 0, 0);
        ctx.restore();
      }

      // Crisp illuminated front face (#f3f3f0)
      ctx.save();
      ctx.translate(gx, gy);
      ctx.transform(scaleX, skewY, 0, 1, 0, 0);
      ctx.fillStyle = "#f4f4f1";
      ctx.fillText(g.ch, 0, 0);
      ctx.restore();
    }

    ctx.restore();
  };

  // Main Animation Loop
  let startTime = performance.now();

  const renderFrame = (now) => {
    const timeSec = (now - startTime) * 0.001;

    // Sample live voice audio energy [0..1]
    let audioLevel = 0;
    if (isPlaying && analyser && freqData) {
      analyser.getByteFrequencyData(freqData);
      let sum = 0;
      for (let i = 1; i < 14; i++) sum += freqData[i];
      audioLevel = Math.min(1, sum / (13 * 195));
    } else if (isPlaying) {
      audioLevel = 0.22 + 0.16 * Math.sin(timeSec * 11);
    }

    // Idle gentle sculptural sway when motion is enabled
    const idleYaw = motionEnabled ? Math.sin(timeSec * 0.55) * 0.065 : 0;
    const idlePitch = motionEnabled ? Math.cos(timeSec * 0.42) * 0.018 : 0;

    const goalYaw = (motionEnabled || isDragging ? targetYaw : 0) + idleYaw;
    const goalPitch = (motionEnabled ? targetPitch : 0) + idlePitch;

    curYaw += (goalYaw - curYaw) * 0.085;
    curPitch += (goalPitch - curPitch) * 0.085;

    ctx.save();
    ctx.scale(dpr, dpr);

    // Clear room background
    ctx.fillStyle = "#0c0c0d";
    ctx.fillRect(0, 0, vw, vh);

    const isMobile = vw <= 860;
    // Stage placement: shifted slightly right on desktop to give left editorial column generous room
    const stageX = isMobile ? vw * 0.5 : vw * 0.545;
    const turntableY = isMobile
      ? Math.min(vh * 0.44, 355)
      : Math.min(vh * 0.785, vh - 95);

    const rx = isMobile
      ? Math.min(vw * 0.44, 195)
      : Math.min(vw * 0.31, vh * 0.47, 390);
    const ry = rx * 0.225;
    const discThickness = Math.max(12, rx * 0.055);
    const bustHeight = rx * 1.24;

    // 1. 3D Wireframe Room
    drawWireframeRoom(stageX, isMobile ? vh * 0.34 : vh * 0.48, curYaw, curPitch);

    // 2. 3D Circular Turntable Disc
    drawTurntableDisc(stageX, turntableY, rx, ry, discThickness, audioLevel);

    // 3. Agi Takagi 32K 3D Point-Cloud Bust resting on center of turntable
    drawPointCloudBust(stageX, turntableY + ry * 0.14, bustHeight, curYaw, curPitch, audioLevel, timeSec);

    // 4. Curved 3D Extruded "AGI TAKAGI" Block Letters along front rim
    drawExtrudedPedestalName(stageX, turntableY, rx, ry, curYaw);

    ctx.restore();
    requestAnimationFrame(renderFrame);
  };

  requestAnimationFrame(renderFrame);
})();
