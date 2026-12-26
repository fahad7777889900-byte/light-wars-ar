(() => {
  'use strict';

  // Register Service Worker for PWA installability across all devices
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  }

  // PWA Install Prompt
  let deferredPrompt = null;
  const btnInstallApp = document.getElementById('btnInstallApp');
  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    deferredPrompt = e;
    btnInstallApp.style.display = 'block';
  });
  btnInstallApp.addEventListener('click', async () => {
    if (!deferredPrompt) return;
    deferredPrompt.prompt();
    await deferredPrompt.userChoice;
    deferredPrompt = null;
    btnInstallApp.style.display = 'none';
  });

  // Audio Synthesizer (zero external files needed)
  const AudioCtx = window.AudioContext || window.webkitAudioContext;
  let audioCtx = null;
  function playSound(type) {
    try {
      if (!audioCtx) audioCtx = new AudioCtx();
      if (audioCtx.state === 'suspended') audioCtx.resume();
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      const now = audioCtx.currentTime;

      if (type === 'laser') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(920, now);
        osc.frequency.exponentialRampToValueAtTime(160, now + 0.14);
        gain.gain.setValueAtTime(0.18, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.14);
        osc.start(now);
        osc.stop(now + 0.15);
      } else if (type === 'hit') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(520, now);
        osc.frequency.exponentialRampToValueAtTime(980, now + 0.08);
        gain.gain.setValueAtTime(0.22, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.09);
        osc.start(now);
        osc.stop(now + 0.1);
      } else if (type === 'boom') {
        osc.type = 'square';
        osc.frequency.setValueAtTime(180, now);
        osc.frequency.exponentialRampToValueAtTime(35, now + 0.35);
        gain.gain.setValueAtTime(0.28, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
        osc.start(now);
        osc.stop(now + 0.36);
      }
    } catch {}
  }

  // State
  const socket = typeof io !== 'undefined' ? io() : {
    on: () => {},
    emit: (ev, data, cb) => { if (typeof cb === 'function') cb({ ok: false, error: 'اللعب الجماعي يتطلب الاتصال بسيرفر أونلاين' }); }
  };
  let sessionToken = null;
  let myId = null;
  let selectedWeapon = 'pulse';
  let selectedMode = 'solo';
  let currentRoom = null;
  let gameActive = false;
  let isMultiplayer = false;

  const WEAPONS = {
    pulse: { damage: 20, cooldownMs: 220, heat: 10, color: 0x00f0ff },
    scatter: { damage: 32, cooldownMs: 520, heat: 22, color: 0xffd000 },
    rail: { damage: 55, cooldownMs: 850, heat: 35, color: 0xff0055 }
  };

  let hp = 100;
  let heat = 0;
  let overheated = false;
  let shieldActive = false;
  let lastShotAt = 0;
  let score = 0;
  let wave = 1;

  // UI Elements
  const lobbyScreen = document.getElementById('lobbyScreen');
  const roomScreen = document.getElementById('roomScreen');
  const hud = document.getElementById('hud');
  const cameraFeed = document.getElementById('cameraFeed');
  const gameCanvas = document.getElementById('gameCanvas');
  const crosshair = document.getElementById('crosshair');
  const hpText = document.getElementById('hpText');
  const hpFill = document.getElementById('hpFill');
  const heatText = document.getElementById('heatText');
  const heatFill = document.getElementById('heatFill');
  const hudStats = document.getElementById('hudStats');
  const killFeed = document.getElementById('killFeed');
  const flashOverlay = document.getElementById('flashOverlay');
  const radarCanvas = document.getElementById('radar');
  const radarCtx = radarCanvas.getContext('2d');

  // Weapon & Mode Pickers
  document.querySelectorAll('#weaponPicker .chip').forEach((el) => {
    el.addEventListener('click', () => {
      document.querySelectorAll('#weaponPicker .chip').forEach((c) => c.classList.remove('selected'));
      el.classList.add('selected');
      selectedWeapon = el.dataset.weapon;
    });
  });

  const btnStartSolo = document.getElementById('btnStartSolo');
  const btnCreateRoom = document.getElementById('btnCreateRoom');
  document.querySelectorAll('#modePicker .chip').forEach((el) => {
    el.addEventListener('click', () => {
      document.querySelectorAll('#modePicker .chip').forEach((c) => c.classList.remove('selected'));
      el.classList.add('selected');
      selectedMode = el.dataset.mode;
      if (selectedMode === 'solo') {
        btnStartSolo.style.display = 'block';
        btnCreateRoom.style.display = 'none';
      } else {
        btnStartSolo.style.display = 'none';
        btnCreateRoom.style.display = 'block';
      }
    });
  });

  // Socket Session
  socket.on('session:init', ({ token, id }) => {
    sessionToken = token;
    myId = id;
  });

  function renderRoom(room) {
    currentRoom = room;
    document.getElementById('displayRoomCode').textContent = room.code;
    const list = document.getElementById('playerList');
    list.innerHTML = '';
    room.players.forEach((p) => {
      const li = document.createElement('li');
      if (p.team === 'bravo') li.classList.add('team-bravo');
      const teamLabel = room.mode === 'teams' ? (p.team === 'alpha' ? ' [ألفا]' : ' [برافو]') : '';
      const hostLabel = p.id === room.hostId ? ' 👑' : '';
      li.innerHTML = `<span>${p.name}${teamLabel}${hostLabel}</span><span>${p.kills} 🔫</span>`;
      list.appendChild(li);
    });
    document.getElementById('btnSwitchTeam').style.display = room.mode === 'teams' ? 'block' : 'none';
    document.getElementById('btnStartMatch').style.display = room.hostId === myId ? 'block' : 'none';
  }

  btnCreateRoom.addEventListener('click', () => {
    const name = document.getElementById('playerName').value;
    socket.emit('room:create', { name, mode: selectedMode, weapon: selectedWeapon }, (res) => {
      if (res && res.ok) {
        lobbyScreen.classList.remove('active');
        roomScreen.classList.add('active');
        renderRoom(res.room);
      }
    });
  });

  document.getElementById('btnJoinRoom').addEventListener('click', () => {
    const code = document.getElementById('roomCodeInput').value;
    const name = document.getElementById('playerName').value;
    socket.emit('room:join', { code, name, weapon: selectedWeapon }, (res) => {
      if (!res || !res.ok) {
        alert((res && res.error) || 'تعذر الانضمام للغرفة');
        return;
      }
      lobbyScreen.classList.remove('active');
      roomScreen.classList.add('active');
      renderRoom(res.room);
    });
  });

  document.getElementById('btnSwitchTeam').addEventListener('click', () => socket.emit('room:switchTeam'));
  document.getElementById('btnStartMatch').addEventListener('click', () => socket.emit('match:start'));
  document.getElementById('btnLeaveRoom').addEventListener('click', () => location.reload());

  socket.on('room:update', (room) => {
    currentRoom = room;
    if (!room.started) renderRoom(room);
    if (gameActive && isMultiplayer) syncMultiplayerMeshes();
  });

  socket.on('match:started', (room) => {
    currentRoom = room;
    isMultiplayer = true;
    startArena();
  });

  socket.on('player:damaged', ({ targetId, hp: newHp }) => {
    if (targetId === myId) {
      hp = newHp;
      updateBars();
      playSound('hit');
    }
  });

  socket.on('match:kill', ({ killerName, victimName, killerId }) => {
    addFeed(`${killerName} ⚡ ${victimName}`);
    if (killerId === myId) {
      score += 100;
      playSound('boom');
    }
  });

  socket.on('effect:flash', () => {
    flashOverlay.style.opacity = '0.92';
    setTimeout(() => { flashOverlay.style.opacity = '0'; }, 900);
  });

  socket.on('player:moved', ({ id, yaw, pitch }) => {
    const mesh = remoteMeshes.get(id);
    if (mesh) {
      mesh.userData.targetYaw = yaw;
      mesh.userData.targetPitch = pitch;
    }
  });

  function addFeed(msg) {
    const div = document.createElement('div');
    div.className = 'feed-item';
    div.textContent = msg;
    killFeed.prepend(div);
    setTimeout(() => div.remove(), 4000);
  }

  // Three.js Scene Setup
  const renderer = new THREE.WebGLRenderer({ canvas: gameCanvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 150);

  const ambient = new THREE.AmbientLight(0xffffff, 0.9);
  scene.add(ambient);
  const dirLight = new THREE.DirectionalLight(0x00f0ff, 1.4);
  dirLight.position.set(5, 10, 7);
  scene.add(dirLight);

  // Fallback cyber grid (visible if camera is off)
  const gridHelper = new THREE.GridHelper(60, 30, 0x00f0ff, 0x112244);
  gridHelper.position.y = -3;
  scene.add(gridHelper);

  // 3D First-person Blaster attached to camera
  const blasterGroup = new THREE.Group();
  const bodyGeo = new THREE.BoxGeometry(0.18, 0.22, 0.75);
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0x162238, metalness: 0.7, roughness: 0.3 });
  const blasterBody = new THREE.Mesh(bodyGeo, bodyMat);
  const coreGeo = new THREE.BoxGeometry(0.08, 0.08, 0.65);
  const coreMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
  const blasterCore = new THREE.Mesh(coreGeo, coreMat);
  blasterCore.position.y = 0.11;
  blasterGroup.add(blasterBody, blasterCore);
  blasterGroup.position.set(0.32, -0.32, -0.65);
  camera.add(blasterGroup);
  scene.add(camera);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  // Aiming: Gyroscope + Touch/Mouse fallback
  let aimYaw = 0;
  let aimPitch = 0;
  let useGyro = false;
  let gyroBaseAlpha = null;

  async function enableCameraAndSensors() {
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
        audio: false
      });
      cameraFeed.srcObject = stream;
      cameraFeed.style.display = 'block';
      gridHelper.visible = false;
    } catch {
      cameraFeed.style.display = 'none';
      gridHelper.visible = true;
    }

    if (typeof DeviceOrientationEvent !== 'undefined' && typeof DeviceOrientationEvent.requestPermission === 'function') {
      try {
        const perm = await DeviceOrientationEvent.requestPermission();
        if (perm === 'granted') useGyro = true;
      } catch {}
    } else if ('DeviceOrientationEvent' in window) {
      useGyro = true;
    }
  }

  window.addEventListener('deviceorientation', (e) => {
    if (!gameActive || !useGyro || e.alpha === null) return;
    if (gyroBaseAlpha === null) gyroBaseAlpha = e.alpha;
    const radAlpha = THREE.MathUtils.degToRad(e.alpha - gyroBaseAlpha);
    const radBeta = THREE.MathUtils.degToRad((e.beta || 90) - 90);
    aimYaw = radAlpha;
    aimPitch = THREE.MathUtils.clamp(radBeta, -1.1, 1.1);
  });

  // Touch & Mouse drag fallback for PC / devices without gyro
  let dragging = false;
  let lastX = 0;
  let lastY = 0;
  gameCanvas.addEventListener('pointerdown', (e) => {
    dragging = true;
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('pointermove', (e) => {
    if (!dragging || !gameActive) return;
    const dx = e.clientX - lastX;
    const dy = e.clientY - lastY;
    lastX = e.clientX;
    lastY = e.clientY;
    useGyro = false;
    aimYaw -= dx * 0.005;
    aimPitch = THREE.MathUtils.clamp(aimPitch - dy * 0.005, -1.1, 1.1);
  });
  window.addEventListener('pointerup', () => { dragging = false; });

  // Entities: Solo Drones & Multiplayer Holograms
  const drones = [];
  const beams = [];
  const remoteMeshes = new Map();

  function spawnDroneWave(num) {
    const count = 3 + num * 2;
    const isBossWave = num % 3 === 0;
    for (let i = 0; i < count; i++) {
      const isBoss = isBossWave && i === 0;
      const geo = new THREE.OctahedronGeometry(isBoss ? 1.2 : 0.65, 1);
      const mat = new THREE.MeshStandardMaterial({
        color: isBoss ? 0xff0055 : 0x00f0ff,
        emissive: isBoss ? 0x660022 : 0x004466,
        wireframe: false
      });
      const mesh = new THREE.Mesh(geo, mat);
      const angle = (Math.PI * 2 * i) / count;
      const dist = 8 + Math.random() * 8;
      mesh.position.set(Math.cos(angle) * dist, (Math.random() - 0.3) * 3, Math.sin(angle) * dist);
      mesh.userData = {
        hp: isBoss ? 160 : 40 + num * 10,
        maxHp: isBoss ? 160 : 40 + num * 10,
        speed: isBoss ? 0.6 : 1.0 + num * 0.12,
        angle,
        dist,
        isBoss
      };
      scene.add(mesh);
      drones.push(mesh);
    }
    addFeed(`الموجة ${num} بدأت!`);
  }

  function syncMultiplayerMeshes() {
    if (!currentRoom) return;
    const activeIds = new Set();
    currentRoom.players.forEach((p, idx) => {
      if (p.id === myId) return;
      activeIds.add(p.id);
      if (!remoteMeshes.has(p.id)) {
        const geo = new THREE.CapsuleGeometry(0.45, 1.0, 4, 8);
        const color = p.team === 'bravo' ? 0xff0055 : 0x00f0ff;
        const mat = new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.4 });
        const mesh = new THREE.Mesh(geo, mat);
        const angle = (idx * Math.PI * 2) / Math.max(2, currentRoom.players.length);
        mesh.position.set(Math.cos(angle) * 9, 0, Math.sin(angle) * 9);
        mesh.userData = { playerId: p.id, targetYaw: 0, targetPitch: 0 };
        scene.add(mesh);
        remoteMeshes.set(p.id, mesh);
      }
      const m = remoteMeshes.get(p.id);
      m.visible = p.alive;
    });
    for (const [id, mesh] of remoteMeshes.entries()) {
      if (!activeIds.has(id)) {
        scene.remove(mesh);
        remoteMeshes.delete(id);
      }
    }
  }

  function createBeam(color) {
    const geo = new THREE.CylinderGeometry(0.03, 0.03, 18, 8);
    geo.rotateX(Math.PI / 2);
    const mat = new THREE.MeshBasicMaterial({ color });
    const beam = new THREE.Mesh(geo, mat);
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    beam.position.copy(camera.position).addScaledVector(dir, 9);
    beam.quaternion.copy(camera.quaternion);
    beam.userData = { life: 8 };
    scene.add(beam);
    beams.push(beam);
  }

  const raycaster = new THREE.Raycaster();
  function fireWeapon() {
    if (!gameActive || overheated) return;
    const cfg = WEAPONS[selectedWeapon];
    const now = performance.now();
    if (now - lastShotAt < cfg.cooldownMs) return;
    lastShotAt = now;

    heat = Math.min(100, heat + cfg.heat);
    if (heat >= 100) {
      overheated = true;
      addFeed('⚠️ السلاح سخن! استخدم التبريد');
    }
    updateBars();
    playSound('laser');
    blasterGroup.position.z = -0.5;
    createBeam(cfg.color);

    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);

    if (isMultiplayer) {
      const targets = Array.from(remoteMeshes.values()).filter((m) => m.visible);
      const hits = raycaster.intersectObjects(targets, false);
      const targetId = hits.length > 0 ? hits[0].object.userData.playerId : null;
      if (targetId) {
        crosshair.classList.add('hit');
        setTimeout(() => crosshair.classList.remove('hit'), 120);
        playSound('hit');
      }
      socket.emit('player:fire', { token: sessionToken, targetId });
    } else {
      const hits = raycaster.intersectObjects(drones, false);
      if (hits.length > 0) {
        const drone = hits[0].object;
        drone.userData.hp -= cfg.damage;
        crosshair.classList.add('hit');
        setTimeout(() => crosshair.classList.remove('hit'), 120);
        playSound('hit');
        if (drone.userData.hp <= 0) {
          playSound('boom');
          scene.remove(drone);
          const idx = drones.indexOf(drone);
          if (idx > -1) drones.splice(idx, 1);
          score += drone.userData.isBoss ? 300 : 50;
          if (drones.length === 0) {
            wave += 1;
            spawnDroneWave(wave);
          }
          updateStats();
        }
      }
    }
  }

  document.getElementById('btnFire').addEventListener('click', fireWeapon);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space') fireWeapon();
  });

  // Powerups
  document.getElementById('btnCool').addEventListener('click', () => {
    heat = 0;
    overheated = false;
    updateBars();
  });
  document.getElementById('btnShield').addEventListener('click', () => {
    shieldActive = true;
    addFeed('🛡️ الدرع مفعل');
    if (isMultiplayer) socket.emit('player:powerup', { type: 'shield' });
    setTimeout(() => { shieldActive = false; }, 4500);
  });
  document.getElementById('btnFlash').addEventListener('click', () => {
    if (isMultiplayer) socket.emit('player:powerup', { type: 'flash' });
    addFeed('⚡ تم إطلاق قنبلة فلاش');
  });

  function updateBars() {
    hpText.textContent = hp;
    hpFill.style.width = `${hp}%`;
    heatText.textContent = `${Math.round(heat)}%`;
    heatFill.style.width = `${heat}%`;
  }

  function updateStats() {
    if (isMultiplayer) {
      const me = currentRoom?.players.find((p) => p.id === myId);
      hudStats.innerHTML = `غرفة: <b>${currentRoom?.code || ''}</b> | قتلات: <b>${me?.kills || 0}</b>`;
    } else {
      hudStats.innerHTML = `الموجة: <b>${wave}</b> | النقاط: <b>${score}</b>`;
    }
  }

  async function startArena() {
    await enableCameraAndSensors();
    lobbyScreen.classList.remove('active');
    roomScreen.classList.remove('active');
    hud.classList.add('active');
    coreMat.color.setHex(WEAPONS[selectedWeapon].color);

    hp = 100;
    heat = 0;
    overheated = false;
    score = 0;
    wave = 1;
    gyroBaseAlpha = null;
    gameActive = true;
    updateBars();

    if (isMultiplayer) {
      syncMultiplayerMeshes();
    } else {
      drones.forEach((d) => scene.remove(d));
      drones.length = 0;
      spawnDroneWave(1);
    }
    updateStats();
  }

  btnStartSolo.addEventListener('click', () => {
    isMultiplayer = false;
    startArena();
  });

  document.getElementById('btnExitGame').addEventListener('click', () => {
    location.reload();
  });

  function drawRadar() {
    radarCtx.clearRect(0, 0, 104, 104);
    radarCtx.strokeStyle = 'rgba(0, 240, 255, 0.3)';
    radarCtx.beginPath();
    radarCtx.arc(52, 52, 26, 0, Math.PI * 2);
    radarCtx.stroke();

    // Player dot
    radarCtx.fillStyle = '#00ff88';
    radarCtx.beginPath();
    radarCtx.arc(52, 52, 4, 0, Math.PI * 2);
    radarCtx.fill();

    const list = isMultiplayer ? Array.from(remoteMeshes.values()).filter((m) => m.visible) : drones;
    radarCtx.fillStyle = '#ff0055';
    list.forEach((obj) => {
      const dx = obj.position.x - camera.position.x;
      const dz = obj.position.z - camera.position.z;
      const rx = 52 + THREE.MathUtils.clamp(dx * 2.4, -44, 44);
      const ry = 52 + THREE.MathUtils.clamp(dz * 2.4, -44, 44);
      radarCtx.beginPath();
      radarCtx.arc(rx, ry, 3.5, 0, Math.PI * 2);
      radarCtx.fill();
    });
  }

  let lastAimEmit = 0;
  function animate(t) {
    requestAnimationFrame(animate);
    if (gameActive) {
      camera.rotation.order = 'YXZ';
      camera.rotation.y = aimYaw;
      camera.rotation.x = aimPitch;

      blasterGroup.position.z += (-0.65 - blasterGroup.position.z) * 0.2;

      if (heat > 0) {
        heat = Math.max(0, heat - 0.18);
        if (overheated && heat < 25) overheated = false;
        updateBars();
      }

      if (isMultiplayer && t - lastAimEmit > 120) {
        lastAimEmit = t;
        socket.emit('player:aim', { yaw: aimYaw, pitch: aimPitch });
      }

      // Move solo drones
      if (!isMultiplayer) {
        drones.forEach((d) => {
          d.userData.angle += 0.008 * d.userData.speed;
          d.position.x = Math.cos(d.userData.angle) * d.userData.dist;
          d.position.z = Math.sin(d.userData.angle) * d.userData.dist;
          d.rotation.y += 0.03;
          d.rotation.x += 0.02;
        });
      }

      // Update laser beams
      for (let i = beams.length - 1; i >= 0; i--) {
        beams[i].userData.life -= 1;
        if (beams[i].userData.life <= 0) {
          scene.remove(beams[i]);
          beams.splice(i, 1);
        }
      }

      drawRadar();
    }
    renderer.render(scene, camera);
  }
  requestAnimationFrame(animate);
})();
