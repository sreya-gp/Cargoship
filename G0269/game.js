(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const startBtn = document.getElementById("startBtn");
  const nextBtn = document.getElementById("nextBtn");
  const retryBtn = document.getElementById("retryBtn");
  const muteBtn = document.getElementById("muteBtn");
  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlayTitle");
  const overlayDesc = document.getElementById("overlayDesc");

  const levelEl = document.getElementById("levelValue");
  const scoreEl = document.getElementById("scoreValue");
  const containerEl = document.getElementById("containerValue");
  const timeEl = document.getElementById("timeValue");
  const speedEl = document.getElementById("speedValue");
  const stabilityMarker = document.getElementById("stabilityMarker");

  const LEVEL_CONFIGS = {
    1: {
      level: 1,
      goalContainers: 5,
      hazardsActive: false,
      timeLimit: null,
      laneMargin: 24,
      shiftingLane: false,
      waveMultiplier: 1
    },
    2: {
      level: 2,
      goalContainers: 8,
      hazardsActive: true,
      timeLimit: 45,
      laneMargin: 75,
      shiftingLane: true,
      shiftCycleSeconds: 6.0,
      shiftWarningSeconds: 1.5,
      shiftActiveEndSeconds: 4.5,
      shiftAmplitude: 55,
      waveMultiplier: 1.6
    }
  };

  const prefersReducedMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const keys = Object.create(null);
  let audioCtx = null;

  function ensureAudioContext() {
    if (!audioCtx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (Ctx) audioCtx = new Ctx();
    }
    if (audioCtx && audioCtx.state === "suspended") {
      audioCtx.resume();
    }
  }

  function playTone(freq, duration, type = "sine", delay = 0, gainVal = 0.08) {
    if (state.muted || !audioCtx) return;
    const now = audioCtx.currentTime + delay;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(gainVal, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(now);
    osc.stop(now + duration);
  }

  function playValidCue() {
    ensureAudioContext();
    playTone(520, 0.07, "triangle", 0, 0.07);
    playTone(680, 0.09, "triangle", 0.06, 0.07);
  }

  function playWarningCue() {
    ensureAudioContext();
    playTone(240, 0.16, "sawtooth", 0, 0.06);
  }

  function playCompleteCue() {
    ensureAudioContext();
    playTone(523.25, 0.12, "sine", 0, 0.08);
    playTone(659.25, 0.12, "sine", 0.1, 0.08);
    playTone(783.99, 0.2, "sine", 0.2, 0.09);
  }
  let rafId = null;
  let lastTime = 0;

  const pointer = {
    active: false,
    x: canvas.width / 2,
    y: canvas.height / 2
  };

  function mapPointerToCanvas(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    const x = ((clientX - rect.left) / rect.width) * canvas.width;
    const y = ((clientY - rect.top) / rect.height) * canvas.height;
    return {
      x: Math.max(0, Math.min(canvas.width, x)),
      y: Math.max(0, Math.min(canvas.height, y))
    };
  }

  function createInteractiveContainers() {
    return [
      {
        id: "c1",
        x: -22,
        renderX: -22,
        y: -26,
        width: 24,
        height: 18,
        shape: "rect",
        state: "idle",
        invalidTimer: 0,
        weight: -0.4,
        resetX: -22,
        resetY: -26,
        resetState: "idle"
      },
      {
        id: "c2",
        x: 22,
        renderX: 22,
        y: -26,
        width: 24,
        height: 18,
        shape: "rect",
        state: "idle",
        invalidTimer: 0,
        weight: 0.4,
        resetX: 22,
        resetY: -26,
        resetState: "idle"
      }
    ];
  }

  function resetInteractiveContainers(containers) {
    for (const c of containers) {
      c.x = c.resetX;
      c.renderX = c.resetX;
      c.y = c.resetY;
      c.state = c.resetState;
      c.invalidTimer = 0;
    }
  }

  function shiftSelectedContainer(dir) {
    if (state.running !== true) return;
    const active = state.deckContainers.find((c) => c.id === state.selectedContainerId) || state.deckContainers[0];
    if (!active) return;
    const prevX = active.x;
    active.x = Math.max(-28, Math.min(28, active.x + dir * 10));
    if (active.x !== prevX) {
      const wasCompleted = active.state === "completed";
      active.state = "completed";
      state.firstInteractionDone = true;
      if (!wasCompleted) {
        state.containersMoved += 1;
        if (Math.abs(state.ship.tilt) < 0.7) {
          state.score += 25;
        }
      }
      playValidCue();
      updateHud();
      if (state.containersMoved >= LEVEL_CONFIGS[state.level].goalContainers) {
        completeLevel();
      }
    } else {
      active.invalidTimer = 0.25;
      playWarningCue();
    }
  }

  function clearInputs() {
    for (const k in keys) {
      delete keys[k];
    }
    pointer.active = false;
  }

  const state = {
    level: 1,
    running: false,
    completed: false,
    muted: false,
    score: 0,
    elapsedTime: 0,
    timeLeft: 0,
    containersMoved: 0,
    waterOffset: 0,
    laneShift: 0,
    stagePhase: "idle",
    firstInteractionDone: false,
    hazardsActive: false,
    selectedContainerId: null,
    deckContainers: createInteractiveContainers(),
    ship: {
      x: canvas.width / 2,
      y: canvas.height - 110,
      width: 78,
      height: 136,
      vx: 0,
      speed: 200,
      tilt: 0,
      cargoOffset: 0
    },
    items: [],
    spawnTimer: 0
  };

  function startLevel(levelNum) {
    const cfg = LEVEL_CONFIGS[levelNum] || LEVEL_CONFIGS[1];
    clearInputs();
    state.level = cfg.level;
    state.running = true;
    state.completed = false;
    state.score = 0;
    state.elapsedTime = 0;
    state.timeLeft = cfg.timeLimit ?? 0;
    state.containersMoved = 0;
    state.waterOffset = 0;
    state.laneShift = 0;
    state.stagePhase = "idle";
    state.firstInteractionDone = cfg.level > 1;
    state.hazardsActive = cfg.hazardsActive;
    state.selectedContainerId = null;
    resetInteractiveContainers(state.deckContainers);
    state.ship.x = canvas.width / 2;
    state.ship.vx = 0;
    state.ship.speed = 200;
    state.ship.tilt = 0;
    state.ship.cargoOffset = 0;
    state.items = [];
    state.spawnTimer = 0.6;
    nextBtn.classList.add("hidden");
    overlay.classList.add("hidden");
    updateHud();
  }

  function resetGame() {
    startLevel(state.level);
  }

  function completeLevel() {
    if (!state.running || state.completed) return;
    const cfg = LEVEL_CONFIGS[state.level];
    if (state.containersMoved < cfg.goalContainers) return;
    if (Math.abs(state.ship.tilt) >= 1) return;
    if (cfg.timeLimit !== null && state.timeLeft <= 0) return;

    state.running = false;
    state.completed = true;
    playCompleteCue();
    updateHud();
    if (state.level === 1) {
      overlayTitle.textContent = "LEVEL 1 COMPLETE!";
      overlayDesc.textContent = `Goal reached (${state.containersMoved}/${cfg.goalContainers} containers)! Score: ${Math.floor(state.score)} | Time: ${state.elapsedTime.toFixed(1)}s`;
      startBtn.textContent = "REPLAY LEVEL 1";
      nextBtn.classList.remove("hidden");
    } else {
      overlayTitle.textContent = "LEVEL 2 COMPLETE!";
      overlayDesc.textContent = `Mastery achieved (${state.containersMoved}/${cfg.goalContainers} containers)! Score: ${Math.floor(state.score)}`;
      startBtn.textContent = "PLAY AGAIN";
      nextBtn.classList.add("hidden");
    }
    overlay.classList.remove("hidden");
  }

  function endGame(reason) {
    if (!state.running || state.completed) return;
    state.running = false;
    state.completed = true;
    nextBtn.classList.add("hidden");
    overlayTitle.textContent = "CAPSIZED!";
    overlayDesc.textContent = `${reason} Final Score: ${Math.floor(state.score)} | Time: ${state.elapsedTime.toFixed(1)}s`;
    startBtn.textContent = "RETRY LEVEL";
    overlay.classList.remove("hidden");
  }

  function spawnItem() {
    const isContainer = !state.hazardsActive || Math.random() < 0.65;
    const lanePadding = 90;
    const x = lanePadding + Math.random() * (canvas.width - lanePadding * 2);
    state.items.push({
      type: isContainer ? "container" : "buoy",
      x,
      y: -40,
      width: isContainer ? 36 : 26,
      height: isContainer ? 26 : 26,
      color: isContainer ? (Math.random() < 0.5 ? "#ff9f1a" : "#00d2d3") : "#ff4757",
      sideBias: Math.random() < 0.5 ? -0.22 : 0.22
    });
  }

  function updateHud() {
    const cfg = LEVEL_CONFIGS[state.level];
    levelEl.textContent = state.level;
    scoreEl.textContent = Math.floor(state.score);
    containerEl.textContent = `${Math.min(state.containersMoved, cfg.goalContainers)} / ${cfg.goalContainers}`;
    timeEl.textContent = cfg.timeLimit !== null ? `${Math.max(0, state.timeLeft).toFixed(1)}s` : `${state.elapsedTime.toFixed(1)}s`;
    speedEl.textContent = `${Math.round(state.ship.speed / 10)} kt`;
    const pct = Math.max(0, Math.min(100, 50 + state.ship.tilt * 50));
    stabilityMarker.style.left = `${pct}%`;
  }

  function update(dt) {
    const ship = state.ship;

    if (keys["ArrowUp"] || keys["KeyW"]) {
      ship.speed = Math.min(420, ship.speed + 180 * dt);
    }
    if (keys["ArrowDown"] || keys["KeyS"]) {
      ship.speed = Math.max(120, ship.speed - 180 * dt);
    }

    let steer = 0;
    if (keys["ArrowLeft"] || keys["KeyA"]) steer -= 1;
    if (keys["ArrowRight"] || keys["KeyD"]) steer += 1;

    if (pointer.active && steer === 0) {
      const dx = pointer.x - ship.x;
      if (Math.abs(dx) > 12) {
        steer = Math.max(-1, Math.min(1, dx / 120));
      }
    }

    const cfg = LEVEL_CONFIGS[state.level];
    if (cfg.shiftingLane) {
      const cycle = state.elapsedTime % cfg.shiftCycleSeconds;
      if (cycle < cfg.shiftWarningSeconds) {
        state.stagePhase = "warning";
        state.laneShift = 0;
      } else if (cycle < cfg.shiftActiveEndSeconds) {
        state.stagePhase = "active";
        const activeDuration = cfg.shiftActiveEndSeconds - cfg.shiftWarningSeconds;
        state.laneShift = Math.sin((cycle - cfg.shiftWarningSeconds) * (Math.PI / (activeDuration / 2))) * cfg.shiftAmplitude;
      } else {
        state.stagePhase = "recovery";
        state.laneShift = 0;
      }
    } else {
      state.stagePhase = "idle";
      state.laneShift = 0;
    }
    const minX = cfg.laneMargin + state.laneShift + ship.width / 2;
    const maxX = canvas.width - cfg.laneMargin + state.laneShift - ship.width / 2;

    ship.vx = steer * 260;
    ship.x += ship.vx * dt;
    ship.x = Math.max(minX, Math.min(maxX, ship.x));

    if (keys["KeyQ"]) {
      ship.cargoOffset = Math.max(-1, ship.cargoOffset - 1.4 * dt);
      state.firstInteractionDone = true;
    }
    if (keys["KeyE"]) {
      ship.cargoOffset = Math.min(1, ship.cargoOffset + 1.4 * dt);
      state.firstInteractionDone = true;
    }

    // Calculate torque from each container's weight and distance from the centreline
    let containerMoment = 0;
    for (const c of state.deckContainers) {
      containerMoment += Math.abs(c.weight) * (c.x / 28);
    }

    const waveForce = Math.sin(state.waterOffset * 0.025) * 0.12 * cfg.waveMultiplier;
    const steerForce = steer * 0.35;
    ship.tilt += (containerMoment * 0.85 + steerForce + waveForce) * dt;
    ship.tilt *= 1 - 0.35 * dt;

    if (Math.abs(ship.tilt) >= 1) {
      ship.tilt = Math.sign(ship.tilt);
      endGame("The cargo ship lost stability!");
      return;
    }

    for (const c of state.deckContainers) {
      if (c.invalidTimer > 0) c.invalidTimer = Math.max(0, c.invalidTimer - dt);
      if (prefersReducedMotion) {
        c.renderX = c.x;
      } else {
        c.renderX += (c.x - c.renderX) * Math.min(1, 14 * dt);
      }
    }

    state.elapsedTime += dt;
    if (cfg.timeLimit !== null) {
      state.timeLeft -= dt;
      if (state.timeLeft <= 0) {
        state.timeLeft = 0;
        updateHud();
        endGame("Time ran out!");
        return;
      }
    }
    state.waterOffset += ship.speed * dt;
    state.score += (ship.speed / 25) * dt;

    state.spawnTimer -= dt;
    if (state.spawnTimer <= 0) {
      spawnItem();
      state.spawnTimer = Math.max(0.45, 1.25 - ship.speed / 600);
    }

    for (let i = state.items.length - 1; i >= 0; i--) {
      const item = state.items[i];
      item.y += ship.speed * dt;

      const shipLeft = ship.x - ship.width / 2;
      const shipRight = ship.x + ship.width / 2;
      const shipTop = ship.y - ship.height / 2;
      const shipBottom = ship.y + ship.height / 2;
      const itemLeft = item.x - item.width / 2;
      const itemRight = item.x + item.width / 2;
      const itemTop = item.y - item.height / 2;
      const itemBottom = item.y + item.height / 2;

      const isContact = shipLeft < itemRight && shipRight > itemLeft && shipTop < itemBottom && shipBottom > itemTop;

      if (isContact) {
        if (item.type === "container") {
          state.containersMoved += 1;
          state.score += 50;
          state.firstInteractionDone = true;
          ship.cargoOffset = Math.max(-1, Math.min(1, ship.cargoOffset + item.sideBias));
          if (state.containersMoved >= LEVEL_CONFIGS[state.level].goalContainers) {
            state.items.splice(i, 1);
            completeLevel();
            return;
          }
        } else {
          endGame("You hit a warning buoy!");
          return;
        }
        state.items.splice(i, 1);
        continue;
      }

      if (item.y > canvas.height + 50) {
        state.items.splice(i, 1);
      }
    }

    updateHud();
  }

  function drawWater() {
    ctx.fillStyle = "#0a2a43";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.strokeStyle = "rgba(127, 179, 213, 0.16)";
    ctx.lineWidth = 2;
    const spacing = 60;
    const offset = state.waterOffset % spacing;

    for (let y = offset - spacing; y < canvas.height; y += spacing) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(canvas.width, y);
      ctx.stroke();
    }

    const cfg = LEVEL_CONFIGS[state.level];
    const leftWall = cfg.laneMargin + state.laneShift - 10;
    const rightWall = canvas.width - cfg.laneMargin + state.laneShift;
    let wallColor = "#16466d";
    if (cfg.shiftingLane) {
      if (state.stagePhase === "warning") wallColor = "#f1c40f";
      else if (state.stagePhase === "active") wallColor = "#e74c3c";
      else if (state.stagePhase === "recovery") wallColor = "#1abc9c";
    }
    ctx.fillStyle = wallColor;
    ctx.fillRect(leftWall, 0, 10, canvas.height);
    ctx.fillRect(rightWall, 0, 10, canvas.height);
  }

  function drawShip() {
    const ship = state.ship;
    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.rotate(ship.tilt * 0.18);

    ctx.fillStyle = "#c0392b";
    ctx.beginPath();
    ctx.moveTo(0, -ship.height / 2);
    ctx.lineTo(ship.width / 2, -ship.height / 4);
    ctx.lineTo(ship.width / 2 - 6, ship.height / 2);
    ctx.lineTo(-ship.width / 2 + 6, ship.height / 2);
    ctx.lineTo(-ship.width / 2, -ship.height / 4);
    ctx.closePath();
    ctx.fill();

    ctx.fillStyle = "#2c3e50";
    ctx.fillRect(-ship.width / 2 + 8, -ship.height / 4 + 8, ship.width - 16, ship.height * 0.62);

    ctx.fillStyle = "#ecf0f1";
    ctx.fillRect(-20, ship.height / 2 - 28, 40, 20);

    // Draw interactive deck containers with distinct idle, selected, completed, and invalid-cue states
    for (const c of state.deckContainers) {
      const shakeX = !prefersReducedMotion && c.invalidTimer > 0 ? Math.sin(c.invalidTimer * 60) * 3 : 0;
      const drawX = c.renderX + ship.cargoOffset * 12 + shakeX;
      const drawY = c.y;

      ctx.save();
      if (c.invalidTimer > 0) {
        ctx.fillStyle = "#ff6b6b";
        ctx.strokeStyle = "#ff4757";
        ctx.lineWidth = 3;
      } else if (c.state === "selected") {
        ctx.fillStyle = "#ffbe76";
        ctx.strokeStyle = "#00e5ff";
        ctx.lineWidth = 3;
      } else if (c.state === "completed") {
        ctx.fillStyle = "#2ecc71";
        ctx.strokeStyle = "#a3ffcb";
        ctx.lineWidth = 3;
      } else {
        ctx.fillStyle = "#f39c12";
        ctx.strokeStyle = "#d35400";
        ctx.lineWidth = 2;
      }

      ctx.fillRect(drawX - c.width / 2, drawY - c.height / 2, c.width, c.height);
      ctx.strokeRect(drawX - c.width / 2, drawY - c.height / 2, c.width, c.height);
      ctx.restore();
    }

    ctx.restore();
  }

  function drawItems() {
    for (const item of state.items) {
      ctx.save();
      ctx.translate(item.x, item.y);
      ctx.fillStyle = item.color;
      if (item.type === "container") {
        ctx.fillRect(-item.width / 2, -item.height / 2, item.width, item.height);
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 1.5;
        ctx.strokeRect(-item.width / 2, -item.height / 2, item.width, item.height);
      } else {
        ctx.beginPath();
        ctx.arc(0, 0, item.width / 2, 0, Math.PI * 2);
        ctx.fill();
        ctx.strokeStyle = "#ffffff";
        ctx.lineWidth = 2;
        ctx.stroke();
      }
      ctx.restore();
    }
  }

  function drawHint() {
    if (!state.running) return;
    if (LEVEL_CONFIGS[state.level].shiftingLane && state.stagePhase === "warning") {
      ctx.save();
      ctx.fillStyle = "rgba(241, 196, 15, 0.92)";
      ctx.fillRect((canvas.width - 340) / 2, 22, 340, 36);
      ctx.fillStyle = "#07131f";
      ctx.font = "bold 14px Segoe UI, sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("WARNING: LANE SHIFTING SOON!", canvas.width / 2, 40);
      ctx.restore();
      return;
    }
    if (state.firstInteractionDone) return;
    ctx.save();
    ctx.fillStyle = "rgba(7, 19, 31, 0.82)";
    ctx.strokeStyle = "#f39c12";
    ctx.lineWidth = 2;
    const boxW = 460;
    const boxH = 42;
    const boxX = (canvas.width - boxW) / 2;
    const boxY = 22;
    ctx.fillRect(boxX, boxY, boxW, boxH);
    ctx.strokeRect(boxX, boxY, boxW, boxH);

    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 14px Segoe UI, sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("Hint: Press Q / E to balance cargo, or steer into a container!", canvas.width / 2, boxY + boxH / 2);
    ctx.restore();
  }

  function render() {
    drawWater();
    drawItems();
    drawShip();
    drawHint();
  }

  function gameLoop(timestamp) {
    if (!lastTime) lastTime = timestamp;
    const dt = Math.min(0.05, (timestamp - lastTime) / 1000);
    lastTime = timestamp;

    if (state.running) {
      update(dt);
    }
    render();
    rafId = requestAnimationFrame(gameLoop);
  }

  window.addEventListener("keydown", (e) => {
    if (!keys[e.code]) {
      if (e.code === "KeyR") {
        resetGame();
        return;
      }
      if (e.code === "KeyQ") shiftSelectedContainer(-1);
      if (e.code === "KeyE") shiftSelectedContainer(1);
    }
    keys[e.code] = true;
  });

  window.addEventListener("keyup", (e) => {
    keys[e.code] = false;
  });

  window.addEventListener("blur", clearInputs);

  canvas.addEventListener("pointerdown", (e) => {
    pointer.active = true;
    const pt = mapPointerToCanvas(e.clientX, e.clientY);
    pointer.x = pt.x;
    pointer.y = pt.y;

    // Check if player clicked an interactive deck container
    const ship = state.ship;
    const relX = pt.x - ship.x;
    const relY = pt.y - ship.y;
    let hitContainer = false;
    for (const c of state.deckContainers) {
      const cx = c.x + ship.cargoOffset * 12;
      if (Math.abs(relX - cx) <= c.width / 2 + 6 && Math.abs(relY - c.y) <= c.height / 2 + 6) {
        c.state = "selected";
        state.selectedContainerId = c.id;
        state.firstInteractionDone = true;
        hitContainer = true;
      } else if (c.state === "selected") {
        c.state = "completed";
      }
    }

    // Map pointer click left/right of ship centreline to the same shift action as Q / E
    if (!hitContainer && state.running) {
      if (relX < -10) shiftSelectedContainer(-1);
      else if (relX > 10) shiftSelectedContainer(1);
    }
  });

  canvas.addEventListener("pointermove", (e) => {
    if (!pointer.active) return;
    const pt = mapPointerToCanvas(e.clientX, e.clientY);
    pointer.x = pt.x;
    pointer.y = pt.y;
  });

  window.addEventListener("pointerup", () => {
    pointer.active = false;
  });

  function toggleMute() {
    state.muted = !state.muted;
    muteBtn.textContent = state.muted ? "UNMUTE" : "MUTE";
  }

  muteBtn.addEventListener("click", toggleMute);
  nextBtn.addEventListener("click", () => { ensureAudioContext(); startLevel(2); });
  startBtn.addEventListener("click", () => {
    ensureAudioContext();
    if (state.level === 2 && state.completed) {
      startLevel(1);
    } else {
      resetGame();
    }
  });
  retryBtn.addEventListener("click", () => { ensureAudioContext(); resetGame(); });

  rafId = requestAnimationFrame(gameLoop);
})();
