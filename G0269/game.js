(() => {
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");

  const startBtn = document.getElementById("startBtn");
  const overlay = document.getElementById("overlay");
  const overlayTitle = document.getElementById("overlayTitle");
  const overlayDesc = document.getElementById("overlayDesc");

  const scoreEl = document.getElementById("scoreValue");
  const containerEl = document.getElementById("containerValue");
  const speedEl = document.getElementById("speedValue");
  const stabilityMarker = document.getElementById("stabilityMarker");

  const keys = Object.create(null);
  let rafId = null;
  let lastTime = 0;

  const state = {
    running: false,
    score: 0,
    containersMoved: 0,
    waterOffset: 0,
    ship: {
      x: canvas.width / 2,
      y: canvas.height - 110,
      width: 78,
      height: 136,
      vx: 0,
      speed: 220,
      tilt: 0, // -1 (left capsize) to +1 (right capsize)
      cargoOffset: 0 // -1 (left) to +1 (right)
    },
    items: [],
    spawnTimer: 0
  };

  function resetGame() {
    state.running = true;
    state.score = 0;
    state.containersMoved = 0;
    state.waterOffset = 0;
    state.ship.x = canvas.width / 2;
    state.ship.vx = 0;
    state.ship.speed = 220;
    state.ship.tilt = 0;
    state.ship.cargoOffset = 0;
    state.items = [];
    state.spawnTimer = 0.6;
    overlay.classList.add("hidden");
    updateHud();
  }

  function endGame(reason) {
    state.running = false;
    overlayTitle.textContent = "CAPSIZED!";
    overlayDesc.textContent = `${reason} Final Score: ${Math.floor(state.score)} | Containers: ${state.containersMoved}`;
    startBtn.textContent = "RACE AGAIN";
    overlay.classList.remove("hidden");
  }

  function spawnItem() {
    const isContainer = Math.random() < 0.65;
    const lanePadding = 90;
    const x = lanePadding + Math.random() * (canvas.width - lanePadding * 2);
    state.items.push({
      type: isContainer ? "container" : "buoy",
      x,
      y: -40,
      width: isContainer ? 34 : 26,
      height: isContainer ? 24 : 26,
      color: isContainer ? (Math.random() < 0.5 ? "#e67e22" : "#3498db") : "#e74c3c",
      sideBias: Math.random() < 0.5 ? -0.22 : 0.22
    });
  }

  function updateHud() {
    scoreEl.textContent = Math.floor(state.score);
    containerEl.textContent = state.containersMoved;
    speedEl.textContent = `${Math.round(state.ship.speed / 10)} kt`;
    const pct = Math.max(0, Math.min(100, 50 + state.ship.tilt * 50));
    stabilityMarker.style.left = `${pct}%`;
  }

  function update(dt) {
    const ship = state.ship;

    // Speed control
    if (keys["ArrowUp"] || keys["KeyW"]) {
      ship.speed = Math.min(420, ship.speed + 180 * dt);
    }
    if (keys["ArrowDown"] || keys["KeyS"]) {
      ship.speed = Math.max(120, ship.speed - 180 * dt);
    }

    // Steering
    let steer = 0;
    if (keys["ArrowLeft"] || keys["KeyA"]) steer -= 1;
    if (keys["ArrowRight"] || keys["KeyD"]) steer += 1;

    ship.vx = steer * 260;
    ship.x += ship.vx * dt;
    ship.x = Math.max(ship.width / 2 + 24, Math.min(canvas.width - ship.width / 2 - 24, ship.x));

    // Shift containers left/right to balance ship
    if (keys["KeyQ"]) {
      ship.cargoOffset = Math.max(-1, ship.cargoOffset - 1.4 * dt);
    }
    if (keys["KeyE"]) {
      ship.cargoOffset = Math.min(1, ship.cargoOffset + 1.4 * dt);
    }

    // Stability physics: steering + cargo offset + gentle wave sway
    const waveForce = Math.sin(state.waterOffset * 0.025) * 0.12;
    const steerForce = steer * 0.35;
    ship.tilt += (ship.cargoOffset * 0.9 + steerForce + waveForce) * dt;
    ship.tilt *= 1 - 0.35 * dt;

    if (Math.abs(ship.tilt) >= 1) {
      ship.tilt = Math.sign(ship.tilt);
      endGame("The cargo ship lost stability!");
      return;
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

      const hitX = Math.abs(item.x - ship.x) < (ship.width + item.width) * 0.45;
      const hitY = Math.abs(item.y - ship.y) < (ship.height + item.height) * 0.45;

      if (hitX && hitY) {
        if (item.type === "container") {
          state.containersMoved += 1;
          state.score += 50;
          ship.cargoOffset = Math.max(-1, Math.min(1, ship.cargoOffset + item.sideBias));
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

    // Shipping lane markers
    ctx.fillStyle = "#16466d";
    ctx.fillRect(14, 0, 10, canvas.height);
    ctx.fillRect(canvas.width - 24, 0, 10, canvas.height);
  }

  function drawShip() {
    const ship = state.ship;
    ctx.save();
    ctx.translate(ship.x, ship.y);
    ctx.rotate(ship.tilt * 0.18);

    // Hull
    ctx.fillStyle = "#c0392b";
    ctx.beginPath();
    ctx.moveTo(0, -ship.height / 2);
    ctx.lineTo(ship.width / 2, -ship.height / 4);
    ctx.lineTo(ship.width / 2 - 6, ship.height / 2);
    ctx.lineTo(-ship.width / 2 + 6, ship.height / 2);
    ctx.lineTo(-ship.width / 2, -ship.height / 4);
    ctx.closePath();
    ctx.fill();

    // Deck
    ctx.fillStyle = "#2c3e50";
    ctx.fillRect(-ship.width / 2 + 8, -ship.height / 4 + 8, ship.width - 16, ship.height * 0.62);

    // Bridge
    ctx.fillStyle = "#ecf0f1";
    ctx.fillRect(-20, ship.height / 2 - 28, 40, 20);

    // Movable cargo container on deck
    const cargoX = ship.cargoOffset * 16;
    ctx.fillStyle = "#f39c12";
    ctx.fillRect(cargoX - 18, -14, 36, 26);
    ctx.strokeStyle = "#d35400";
    ctx.lineWidth = 2;
    ctx.strokeRect(cargoX - 18, -14, 36, 26);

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

  function render() {
    drawWater();
    drawItems();
    drawShip();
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
    keys[e.code] = true;
  });

  window.addEventListener("keyup", (e) => {
    keys[e.code] = false;
  });

  startBtn.addEventListener("click", () => {
    resetGame();
  });

  // Single requestAnimationFrame loop
  rafId = requestAnimationFrame(gameLoop);
})();
