const express = require('express');
const http = require('http');
const { Server } = require('socket.io');
const crypto = require('crypto');
const path = require('path');
const fs = require('fs');

const app = express();
const server = http.createServer(app);
const io = new Server(server, {
  cors: { origin: '*' }
});

const PORT = process.env.PORT || 3000;
const SERVER_SECRET = process.env.SERVER_SECRET || crypto.randomBytes(32).toString('hex');

// Serve obfuscated dist/ if built, otherwise src/
const publicDir = fs.existsSync(path.join(__dirname, 'dist', 'public'))
  ? path.join(__dirname, 'dist', 'public')
  : path.join(__dirname, 'src');

app.use(express.static(publicDir));

// Weapon configs for server-side validation (anti-cheat)
const WEAPONS = {
  pulse: { damage: 20, cooldownMs: 220, heatPerShot: 10 },
  scatter: { damage: 32, cooldownMs: 520, heatPerShot: 22 },
  rail: { damage: 55, cooldownMs: 850, heatPerShot: 35 }
};

const rooms = new Map();

function generateRoomCode() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let code = '';
  for (let i = 0; i < 4; i++) {
    code += chars[Math.floor(Math.random() * chars.length)];
  }
  return rooms.has(code) ? generateRoomCode() : code;
}

function signToken(payload) {
  const data = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const sig = crypto.createHmac('sha256', SERVER_SECRET).update(data).digest('base64url');
  return `${data}.${sig}`;
}

function verifyToken(token) {
  if (!token || typeof token !== 'string') return null;
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [data, sig] = parts;
  const expected = crypto.createHmac('sha256', SERVER_SECRET).update(data).digest('base64url');
  if (!crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  try {
    return JSON.parse(Buffer.from(data, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function sanitizeName(name) {
  return String(name || 'لاعب').trim().slice(0, 18) || 'لاعب';
}

function getRoomState(room) {
  return {
    code: room.code,
    mode: room.mode,
    started: room.started,
    hostId: room.hostId,
    players: Array.from(room.players.values()).map(p => ({
      id: p.id,
      name: p.name,
      team: p.team,
      weapon: p.weapon,
      hp: p.hp,
      maxHp: p.maxHp,
      kills: p.kills,
      deaths: p.deaths,
      yaw: p.yaw,
      pitch: p.pitch,
      alive: p.alive,
      shieldActive: p.shieldActive
    }))
  };
}

io.on('connection', (socket) => {
  let currentRoomCode = null;
  const sessionToken = signToken({ sid: socket.id, iat: Date.now() });
  socket.emit('session:init', { token: sessionToken, id: socket.id });

  socket.on('room:create', ({ name, mode, weapon }, cb) => {
    const cleanMode = mode === 'teams' ? 'teams' : 'ffa';
    const cleanWeapon = WEAPONS[weapon] ? weapon : 'pulse';
    const code = generateRoomCode();
    const player = {
      id: socket.id,
      name: sanitizeName(name),
      team: cleanMode === 'teams' ? 'alpha' : 'none',
      weapon: cleanWeapon,
      hp: 100,
      maxHp: 100,
      kills: 0,
      deaths: 0,
      yaw: 0,
      pitch: 0,
      alive: true,
      shieldActive: false,
      lastShotAt: 0
    };

    const room = {
      code,
      mode: cleanMode,
      hostId: socket.id,
      started: false,
      players: new Map([[socket.id, player]])
    };
    rooms.set(code, room);
    currentRoomCode = code;
    socket.join(code);
    if (cb) cb({ ok: true, room: getRoomState(room) });
  });

  socket.on('room:join', ({ code, name, weapon }, cb) => {
    const upperCode = String(code || '').trim().toUpperCase();
    const room = rooms.get(upperCode);
    if (!room) return cb && cb({ ok: false, error: 'كود الغرفة غير صحيح' });

    const maxPlayers = room.mode === 'teams' ? 6 : 4;
    if (room.players.size >= maxPlayers) {
      return cb && cb({ ok: false, error: 'الغرفة ممتلئة' });
    }

    let team = 'none';
    if (room.mode === 'teams') {
      const alphaCount = Array.from(room.players.values()).filter(p => p.team === 'alpha').length;
      const bravoCount = Array.from(room.players.values()).filter(p => p.team === 'bravo').length;
      team = alphaCount <= bravoCount ? 'alpha' : 'bravo';
    }

    const player = {
      id: socket.id,
      name: sanitizeName(name),
      team,
      weapon: WEAPONS[weapon] ? weapon : 'pulse',
      hp: 100,
      maxHp: 100,
      kills: 0,
      deaths: 0,
      yaw: 0,
      pitch: 0,
      alive: true,
      shieldActive: false,
      lastShotAt: 0
    };

    room.players.set(socket.id, player);
    currentRoomCode = upperCode;
    socket.join(upperCode);

    const state = getRoomState(room);
    io.to(upperCode).emit('room:update', state);
    if (cb) cb({ ok: true, room: state });
  });

  socket.on('room:switchTeam', () => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.mode !== 'teams' || room.started) return;
    const p = room.players.get(socket.id);
    if (!p) return;
    p.team = p.team === 'alpha' ? 'bravo' : 'alpha';
    io.to(room.code).emit('room:update', getRoomState(room));
  });

  socket.on('match:start', () => {
    const room = rooms.get(currentRoomCode);
    if (!room || room.hostId !== socket.id) return;
    room.started = true;
    for (const p of room.players.values()) {
      p.hp = 100;
      p.alive = true;
      p.kills = 0;
      p.deaths = 0;
      p.shieldActive = false;
    }
    io.to(room.code).emit('match:started', getRoomState(room));
  });

  socket.on('player:aim', ({ yaw, pitch }) => {
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    const p = room.players.get(socket.id);
    if (!p) return;
    p.yaw = Number(yaw) || 0;
    p.pitch = Number(pitch) || 0;
    socket.to(room.code).emit('player:moved', { id: socket.id, yaw: p.yaw, pitch: p.pitch });
  });

  socket.on('player:powerup', ({ type }) => {
    const room = rooms.get(currentRoomCode);
    if (!room || !room.started) return;
    const p = room.players.get(socket.id);
    if (!p || !p.alive) return;
    if (type === 'shield') {
      p.shieldActive = true;
      io.to(room.code).emit('room:update', getRoomState(room));
      setTimeout(() => {
        if (p) {
          p.shieldActive = false;
          if (rooms.has(room.code)) io.to(room.code).emit('room:update', getRoomState(room));
        }
      }, 4500);
    } else if (type === 'flash') {
      socket.to(room.code).emit('effect:flash', { fromId: socket.id });
    }
  });

  socket.on('player:fire', ({ token, targetId }) => {
    const verified = verifyToken(token);
    if (!verified || verified.sid !== socket.id) return;

    const room = rooms.get(currentRoomCode);
    if (!room || !room.started) return;
    const shooter = room.players.get(socket.id);
    if (!shooter || !shooter.alive) return;

    const weaponCfg = WEAPONS[shooter.weapon] || WEAPONS.pulse;
    const now = Date.now();
    if (now - shooter.lastShotAt < weaponCfg.cooldownMs * 0.8) return; // Anti-spam rate limit
    shooter.lastShotAt = now;

    io.to(room.code).emit('player:fired', { id: socket.id, weapon: shooter.weapon });

    if (targetId && room.players.has(targetId) && targetId !== socket.id) {
      const target = room.players.get(targetId);
      if (!target.alive) return;
      if (room.mode === 'teams' && target.team === shooter.team) return;

      const dmg = target.shieldActive ? Math.floor(weaponCfg.damage * 0.35) : weaponCfg.damage;
      target.hp = Math.max(0, target.hp - dmg);

      io.to(room.code).emit('player:damaged', {
        targetId: target.id,
        shooterId: shooter.id,
        hp: target.hp,
        dmg
      });

      if (target.hp === 0) {
        target.alive = false;
        target.deaths += 1;
        shooter.kills += 1;
        io.to(room.code).emit('match:kill', {
          killerId: shooter.id,
          killerName: shooter.name,
          victimId: target.id,
          victimName: target.name
        });
        io.to(room.code).emit('room:update', getRoomState(room));

        setTimeout(() => {
          if (!rooms.has(room.code)) return;
          if (room.players.has(target.id)) {
            target.hp = 100;
            target.alive = true;
            io.to(room.code).emit('room:update', getRoomState(room));
          }
        }, 3000);
      }
    }
  });

  socket.on('disconnect', () => {
    if (!currentRoomCode) return;
    const room = rooms.get(currentRoomCode);
    if (!room) return;
    room.players.delete(socket.id);
    if (room.players.size === 0) {
      rooms.delete(currentRoomCode);
    } else {
      if (room.hostId === socket.id) {
        room.hostId = room.players.keys().next().value;
      }
      io.to(currentRoomCode).emit('room:update', getRoomState(room));
    }
  });
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Light Wars AR server running on http://0.0.0.0:${PORT}`);
});
