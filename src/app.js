(() => {
  'use strict';

  // 5-second black splash screen
  const splash = document.getElementById('splashScreen');
  setTimeout(() => {
    splash.classList.add('hide');
    setTimeout(() => { splash.style.display = 'none'; }, 500);
  }, 5000);

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }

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

  // Web Audio Synthesizer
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

  // State & 4 Weapons
  let ws = null;
  let myId = null;
  let selectedWeapon = 'pulse';
  let selectedColor = 0x00f0ff;
  let selectedLanMode = 'ffa';
  let currentRoom = null;
  let gameActive = false;
  let isMultiplayer = false;
  let hostedUrl = null;
  let lanScanTimer = null;

  const WEAPONS = {
    pulse:   { damage: 22, cooldownMs: 220, heat: 10 },
    scatter: { damage: 35, cooldownMs: 500, heat: 22 },
    rail:    { damage: 60, cooldownMs: 850, heat: 35 },
    plasma:  { damage: 14, cooldownMs: 110, heat: 7 }
  };

  let hp = 100;
  let heat = 0;
  let overheated = false;
  let shieldActive = false;
  let isAlive = true;
  let lastShotAt = 0;
  let score = 0;
  let wave = 1;

  const mainMenuScreen = document.getElementById('mainMenuScreen');
  const soloSetupScreen = document.getElementById('soloSetupScreen');
  const hotspotScreen = document.getElementById('hotspotScreen');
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
  const damageVignette = document.getElementById('damageVignette');
  const deathOverlay = document.getElementById('deathOverlay');
  const deathTitle = document.getElementById('deathTitle');
  const deathSub = document.getElementById('deathSub');
  const btnRespawn = document.getElementById('btnRespawn');
  const radarCanvas = document.getElementById('radar');
  const radarCtx = radarCanvas.getContext('2d');
  const manualUrlInput = document.getElementById('manualUrlInput');
  const lanRoomsList = document.getElementById('lanRoomsList');

  let dmgTimer = null;
  function triggerDamageVignette() {
    damageVignette.classList.add('active');
    if (dmgTimer) clearTimeout(dmgTimer);
    dmgTimer = setTimeout(() => {
      damageVignette.classList.remove('active');
    }, 650);
  }

  btnRespawn.addEventListener('click', () => {
    deathOverlay.classList.remove('active');
    hp = 100;
    heat = 0;
    overheated = false;
    isAlive = true;
    score = 0;
    wave = 1;
    drones.forEach((d) => scene.remove(d));
    drones.length = 0;
    spawnDroneWave(1);
    updateBars();
    updateStats();
  });

  if (location.protocol.startsWith('http')) {
    manualUrlInput.value = location.origin;
  }

  function showScreen(el) {
    [mainMenuScreen, soloSetupScreen, hotspotScreen, roomScreen].forEach((s) => s.classList.remove('active'));
    if (el) el.classList.add('active');
  }

  // Two-box navigation
  document.getElementById('boxSolo').addEventListener('click', () => showScreen(soloSetupScreen));
  document.getElementById('boxHotspot').addEventListener('click', () => {
    showScreen(hotspotScreen);
    startLanScanner();
  });
  document.getElementById('btnBackFromSolo').addEventListener('click', () => showScreen(mainMenuScreen));
  document.getElementById('btnBackFromHotspot').addEventListener('click', () => {
    stopLanScanner();
    showScreen(mainMenuScreen);
  });

  // Sync 4 weapon pickers across Solo & Hotspot screens
  document.querySelectorAll('.weaponPicker .chip').forEach((el) => {
    el.addEventListener('click', () => {
      selectedWeapon = el.dataset.weapon;
      document.querySelectorAll('.weaponPicker .chip').forEach((c) => {
        c.classList.toggle('selected', c.dataset.weapon === selectedWeapon);
      });
    });
  });

  document.querySelectorAll('.colorPicker .chip').forEach((el) => {
    el.addEventListener('click', () => {
      document.querySelectorAll('.colorPicker .chip').forEach((c) => c.classList.remove('selected'));
      el.classList.add('selected');
      selectedColor = parseInt(el.dataset.color, 16);
    });
  });

  document.querySelectorAll('#lanModePicker .chip').forEach((el) => {
    el.addEventListener('click', () => {
      document.querySelectorAll('#lanModePicker .chip').forEach((c) => c.classList.remove('selected'));
      el.classList.add('selected');
      selectedLanMode = el.dataset.mode;
    });
  });

  // Mini Militia style LAN Room Scanner
  function startLanScanner() {
    stopLanScanner();
    const scan = () => {
      if (!window.AndroidBridge || !window.AndroidBridge.getDiscoveredRooms) return;
      try {
        const rooms = JSON.parse(window.AndroidBridge.getDiscoveredRooms() || '[]');
        if (rooms.length === 0) {
          lanRoomsList.innerHTML = '<li class="lan-empty">جاري البحث عن غرف أصدقائك على نقطة الاتصال...</li>';
          return;
        }
        lanRoomsList.innerHTML = '';
        rooms.forEach((r) => {
          const li = document.createElement('li');
          li.className = 'lan-item';
          const modeTxt = r.mode === 'teams' ? 'فرق' : 'فردي/كل';
          li.innerHTML = `<span><b>${r.hostName}</b> (${modeTxt} ${r.players}/${r.max})</span>`;
          const btn = document.createElement('button');
          btn.textContent = 'انضمام';
          btn.addEventListener('click', () => {
            const name = document.getElementById('playerName').value;
            hostedUrl = null;
            stopLanScanner();
            connectWs(`http://${r.ip}:${r.port}`, () => {
              sendWs({ ev: 'room:join', code: r.code, name, weapon: selectedWeapon });
            });
          });
          li.appendChild(btn);
          lanRoomsList.appendChild(li);
        });
      } catch {}
    };
    scan();
    lanScanTimer = setInterval(scan, 1000);
  }

  function stopLanScanner() {
    if (lanScanTimer) {
      clearInterval(lanScanTimer);
      lanScanTimer = null;
    }
  }

  function connectWs(baseUrl, onOpenAction) {
    let wsUrl = '';
    if (baseUrl) {
      wsUrl = baseUrl.replace(/^http/i, 'ws').replace(/\/$/, '') + '/ws';
    } else if (location.protocol.startsWith('http')) {
      wsUrl = (location.protocol === 'https:' ? 'wss://' : 'ws://') + location.host + '/ws';
    } else {
      alert('تأكد من الاتصال بنقطة اتصال صديقك أو اكتب الرابط');
      return;
    }

    if (ws) try { ws.close(); } catch {}
    ws = new WebSocket(wsUrl);
    ws.onopen = () => { if (onOpenAction) onOpenAction(); };
    ws.onerror = () => { alert('تعذر الاتصال بالمضيف! تأكد أنكم على نفس نقطة الاتصال.'); };
    ws.onmessage = (event) => {
      let msg;
      try { msg = JSON.parse(event.data); } catch { return; }

      if (msg.ev === 'session:init') {
        myId = msg.id;
      } else if (msg.ev === 'room:created' || msg.ev === 'room:joined') {
        if (!msg.ok) {
          alert(msg.error || 'تعذر الدخول للغرفة');
          return;
        }
        stopLanScanner();
        showScreen(roomScreen);
        renderRoom(msg.room);
      } else if (msg.ev === 'room:update') {
        currentRoom = msg.room;
        if (!msg.room.started) renderRoom(msg.room);
        if (gameActive && isMultiplayer) {
          syncMultiplayerMeshes();
          const me = msg.room.players.find((p) => p.id === myId);
          if (me) {
            hp = me.hp;
            isAlive = me.alive;
            updateBars();
            updateStats();
            if (me.alive) {
              deathOverlay.classList.remove('active');
            }
          }
        }
      } else if (msg.ev === 'match:started') {
        currentRoom = msg.room;
        isMultiplayer = true;
        startArena();
      } else if (msg.ev === 'player:damaged') {
        if (msg.targetId === myId) {
          hp = msg.hp;
          updateBars();
          triggerDamageVignette();
          playSound('hit');
          addFeed('⚠️ تتعرض لإطلاق نار!');
          if (hp <= 0) {
            isAlive = false;
            deathTitle.textContent = '💀 تم قتلك!';
            deathSub.textContent = 'إعادة الظهور خلال 3 ثوانٍ...';
            btnRespawn.style.display = 'none';
            deathOverlay.classList.add('active');
            playSound('boom');
          }
        } else {
          const hitMesh = remoteMeshes.get(msg.targetId);
          if (hitMesh && hitMesh.material) {
            const oldHex = hitMesh.material.emissive.getHex();
            hitMesh.material.emissive.setHex(0xff0000);
            setTimeout(() => {
              if (hitMesh && hitMesh.material) hitMesh.material.emissive.setHex(oldHex);
            }, 180);
          }
        }
      } else if (msg.ev === 'match:kill') {
        addFeed(`${msg.killerName} 💀 ${msg.victimName}`);
        if (msg.killerId === myId) {
          score += 100;
          updateStats();
          playSound('boom');
        }
      } else if (msg.ev === 'effect:flash') {
        flashOverlay.style.opacity = '0.92';
        setTimeout(() => { flashOverlay.style.opacity = '0'; }, 900);
      } else if (msg.ev === 'player:moved') {
        const mesh = remoteMeshes.get(msg.id);
        if (mesh) {
          mesh.userData.targetYaw = msg.yaw;
          mesh.userData.targetPitch = msg.pitch;
        }
      }
    };
  }

  function sendWs(obj) {
    if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(obj));
    }
  }

  function renderRoom(room) {
    currentRoom = room;
    document.getElementById('displayRoomCode').textContent = room.code;
    const shareBox = document.getElementById('hotspotShareBox');
    if (hostedUrl) {
      shareBox.style.display = 'block';
      document.getElementById('hotspotShareUrl').textContent = hostedUrl;
    } else {
      shareBox.style.display = 'none';
    }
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

  document.getElementById('btnHostHotspot').addEventListener('click', () => {
    const name = document.getElementById('playerName').value;
    if (window.AndroidBridge) {
      hostedUrl = window.AndroidBridge.startHotspotServer();
      connectWs('http://127.0.0.1:8080', () => {
        sendWs({ ev: 'room:create', name, mode: selectedLanMode, weapon: selectedWeapon });
      });
    } else {
      hostedUrl = location.origin;
      connectWs(location.origin, () => {
        sendWs({ ev: 'room:create', name, mode: selectedLanMode, weapon: selectedWeapon });
      });
    }
  });

  document.getElementById('btnManualJoin').addEventListener('click', () => {
    const name = document.getElementById('playerName').value;
    const url = manualUrlInput.value.trim() || (location.protocol.startsWith('http') ? location.origin : '');
    hostedUrl = null;
    connectWs(url, () => {
      sendWs({ ev: 'room:join', code: '', name, weapon: selectedWeapon });
    });
  });

  document.getElementById('btnSwitchTeam').addEventListener('click', () => sendWs({ ev: 'room:switchTeam' }));
  document.getElementById('btnStartMatch').addEventListener('click', () => sendWs({ ev: 'match:start' }));
  document.getElementById('btnLeaveRoom').addEventListener('click', () => location.reload());

  function addFeed(msg) {
    const div = document.createElement('div');
    div.className = 'feed-item';
    div.textContent = msg;
    killFeed.prepend(div);
    setTimeout(() => div.remove(), 4000);
  }

  // Three.js Scene
  const renderer = new THREE.WebGLRenderer({ canvas: gameCanvas, alpha: true, antialias: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);

  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(70, window.innerWidth / window.innerHeight, 0.1, 150);
  scene.add(new THREE.AmbientLight(0xffffff, 0.95));
  const dirLight = new THREE.DirectionalLight(0x00f0ff, 1.4);
  dirLight.position.set(5, 10, 7);
  scene.add(dirLight);

  const gridHelper = new THREE.GridHelper(60, 30, 0x00f0ff, 0x112244);
  gridHelper.position.y = -3;
  scene.add(gridHelper);

  const blasterGroup = new THREE.Group();
  const blasterBody = new THREE.Mesh(
    new THREE.BoxGeometry(0.16, 0.2, 0.72),
    new THREE.MeshStandardMaterial({ color: 0x162238, metalness: 0.75, roughness: 0.25 })
  );
  const coreMat = new THREE.MeshBasicMaterial({ color: 0x00f0ff });
  const blasterCore = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.62), coreMat);
  blasterCore.position.y = 0.1;
  blasterGroup.add(blasterBody, blasterCore);
  blasterGroup.position.set(0.32, -0.32, -0.62);
  camera.add(blasterGroup);
  scene.add(camera);

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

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
    aimYaw = THREE.MathUtils.degToRad(e.alpha - gyroBaseAlpha);
    aimPitch = THREE.MathUtils.clamp(THREE.MathUtils.degToRad((e.beta || 90) - 90), -1.1, 1.1);
  });

  let dragging = false, lastX = 0, lastY = 0;
  gameCanvas.addEventListener('pointerdown', (e) => { dragging = true; lastX = e.clientX; lastY = e.clientY; });
  window.addEventListener('pointermove', (e) => {
    if (!dragging || !gameActive) return;
    useGyro = false;
    aimYaw -= (e.clientX - lastX) * 0.005;
    aimPitch = THREE.MathUtils.clamp(aimPitch - (e.clientY - lastY) * 0.005, -1.1, 1.1);
    lastX = e.clientX;
    lastY = e.clientY;
  });
  window.addEventListener('pointerup', () => { dragging = false; });

  const drones = [];
  const beams = [];
  const remoteMeshes = new Map();

  function spawnDroneWave(num) {
    const count = 3 + num * 2;
    const isBossWave = num % 3 === 0;
    for (let i = 0; i < count; i++) {
      const isBoss = isBossWave && i === 0;
      const mesh = new THREE.Mesh(
        new THREE.OctahedronGeometry(isBoss ? 1.2 : 0.65, 1),
        new THREE.MeshStandardMaterial({
          color: isBoss ? 0xff0055 : 0x00f0ff,
          emissive: isBoss ? 0x660022 : 0x004466
        })
      );
      const angle = (Math.PI * 2 * i) / count;
      const dist = 8 + Math.random() * 7;
      mesh.position.set(Math.cos(angle) * dist, (Math.random() - 0.3) * 3, Math.sin(angle) * dist);
      mesh.userData = { hp: isBoss ? 160 : 40 + num * 10, speed: isBoss ? 0.6 : 1.0 + num * 0.12, angle, dist, isBoss };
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
        const color = p.team === 'bravo' ? 0xff0055 : 0x00f0ff;
        const mesh = new THREE.Mesh(
          new THREE.CapsuleGeometry(0.85, 1.6, 6, 10),
          new THREE.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: 0.55 })
        );
        const angle = (idx * Math.PI * 2) / Math.max(2, currentRoom.players.length);
        mesh.position.set(Math.cos(angle) * 8, 0, Math.sin(angle) * 8);
        mesh.userData = { playerId: p.id };
        scene.add(mesh);
        remoteMeshes.set(p.id, mesh);
      }
      remoteMeshes.get(p.id).visible = p.alive;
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
    const beam = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color }));
    const dir = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
    beam.position.copy(camera.position).addScaledVector(dir, 9);
    beam.quaternion.copy(camera.quaternion);
    beam.userData = { life: 8 };
    scene.add(beam);
    beams.push(beam);
  }

  const raycaster = new THREE.Raycaster();
  function fireWeapon() {
    if (!gameActive || !isAlive || overheated) return;
    const cfg = WEAPONS[selectedWeapon];
    const now = performance.now();
    if (now - lastShotAt < cfg.cooldownMs) return;
    lastShotAt = now;

    heat = Math.min(100, heat + cfg.heat);
    if (heat >= 100) {
      overheated = true;
      addFeed('⚠️ السلاح سخن! اضغط تبريد');
    }
    updateBars();
    playSound('laser');
    blasterGroup.position.z = -0.46;
    createBeam(selectedColor);

    raycaster.setFromCamera(new THREE.Vector2(0, 0), camera);
    if (isMultiplayer) {
      const targets = Array.from(remoteMeshes.values()).filter((m) => m.visible);
      const hits = raycaster.intersectObjects(targets, false);
      let targetId = hits.length > 0 ? hits[0].object.userData.playerId : '';
      if (!targetId) {
        // Generous crosshair cone check so aiming at a friend reliably registers hits
        let bestDist = 0.22;
        const proj = new THREE.Vector3();
        targets.forEach((m) => {
          proj.copy(m.position).project(camera);
          if (proj.z < 1) {
            const d = Math.hypot(proj.x, proj.y);
            if (d < bestDist) {
              bestDist = d;
              targetId = m.userData.playerId;
            }
          }
        });
      }
      if (targetId) {
        crosshair.classList.add('hit');
        setTimeout(() => crosshair.classList.remove('hit'), 140);
        playSound('hit');
        addFeed('🎯 إصابة -18 HP');
      }
      sendWs({ ev: 'player:fire', targetId });
    } else {
      const hits = raycaster.intersectObjects(drones, false);
      if (hits.length > 0) {
        const drone = hits[0].object;
        drone.userData.hp -= cfg.damage;
        crosshair.classList.add('hit');
        setTimeout(() => crosshair.classList.remove('hit'), 120);
        playSound('hit');
        const oldEmissive = drone.material.emissive.getHex();
        drone.material.emissive.setHex(0xff0000);
        setTimeout(() => {
          if (drone && drone.material) drone.material.emissive.setHex(oldEmissive);
        }, 140);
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
  document.getElementById('btnCool').addEventListener('click', () => { heat = 0; overheated = false; updateBars(); });
  document.getElementById('btnShield').addEventListener('click', () => {
    shieldActive = true;
    addFeed('🛡️ الدرع مفعل');
    if (isMultiplayer) sendWs({ ev: 'player:powerup', type: 'shield' });
    setTimeout(() => { shieldActive = false; }, 4500);
  });
  document.getElementById('btnFlash').addEventListener('click', () => {
    if (isMultiplayer) sendWs({ ev: 'player:powerup', type: 'flash' });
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
    showScreen(null);
    hud.classList.add('active');
    coreMat.color.setHex(selectedColor);

    hp = 100; heat = 0; overheated = false; isAlive = true; score = 0; wave = 1; gyroBaseAlpha = null;
    deathOverlay.classList.remove('active');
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

  document.getElementById('btnStartSolo').addEventListener('click', () => { isMultiplayer = false; startArena(); });
  document.getElementById('btnExitGame').addEventListener('click', () => location.reload());

  function drawRadar() {
    radarCtx.clearRect(0, 0, 90, 90);
    radarCtx.strokeStyle = 'rgba(0, 240, 255, 0.3)';
    radarCtx.beginPath();
    radarCtx.arc(45, 45, 22, 0, Math.PI * 2);
    radarCtx.stroke();
    radarCtx.fillStyle = '#00ff88';
    radarCtx.beginPath();
    radarCtx.arc(45, 45, 3.5, 0, Math.PI * 2);
    radarCtx.fill();

    const list = isMultiplayer ? Array.from(remoteMeshes.values()).filter((m) => m.visible) : drones;
    radarCtx.fillStyle = '#ff0055';
    list.forEach((obj) => {
      const rx = 45 + THREE.MathUtils.clamp((obj.position.x - camera.position.x) * 2.1, -37, 37);
      const ry = 45 + THREE.MathUtils.clamp((obj.position.z - camera.position.z) * 2.1, -37, 37);
      radarCtx.beginPath();
      radarCtx.arc(rx, ry, 3, 0, Math.PI * 2);
      radarCtx.fill();
    });
  }

  let lastAimEmit = 0;
  let lastDroneAttack = 0;
  function animate(t) {
    requestAnimationFrame(animate);
    if (gameActive) {
      camera.rotation.order = 'YXZ';
      camera.rotation.y = aimYaw;
      camera.rotation.x = aimPitch;
      blasterGroup.position.z += (-0.62 - blasterGroup.position.z) * 0.2;

      if (heat > 0) {
        heat = Math.max(0, heat - 0.18);
        if (overheated && heat < 25) overheated = false;
        updateBars();
      }
      if (isMultiplayer && t - lastAimEmit > 120) {
        lastAimEmit = t;
        sendWs({ ev: 'player:aim', yaw: aimYaw, pitch: aimPitch });
      }
      if (!isMultiplayer && isAlive) {
        drones.forEach((d) => {
          d.userData.angle += 0.008 * d.userData.speed;
          d.position.x = Math.cos(d.userData.angle) * d.userData.dist;
          d.position.z = Math.sin(d.userData.angle) * d.userData.dist;
          d.rotation.y += 0.03;
          d.rotation.x += 0.02;
        });

        if (drones.length > 0 && t - lastDroneAttack > 2200) {
          lastDroneAttack = t;
          const attacker = drones[Math.floor(Math.random() * drones.length)];
          const baseDmg = attacker.userData.isBoss ? 24 : 12;
          const dmg = shieldActive ? Math.floor(baseDmg * 0.35) : baseDmg;
          hp = Math.max(0, hp - dmg);
          updateBars();
          triggerDamageVignette();
          playSound('hit');
          if (hp === 0) {
            isAlive = false;
            deathTitle.textContent = '💀 تم قتلك!';
            deathSub.textContent = `وصلت الموجة ${wave} — نقاطك: ${score}`;
            btnRespawn.style.display = 'inline-block';
            deathOverlay.classList.add('active');
            playSound('boom');
          }
        }
      }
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
