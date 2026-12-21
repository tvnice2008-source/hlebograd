import { DurableObject } from 'cloudflare:workers';

const JSON_HEADERS = { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' };
const COOKIE = 'hlebograd_session';
const encoder = new TextEncoder();

function json(data, status = 200, headers = {}) {
  return new Response(JSON.stringify(data), { status, headers: { ...JSON_HEADERS, ...headers } });
}
function readCookie(request, name) {
  const raw = request.headers.get('Cookie') || '';
  for (const part of raw.split(';')) {
    const i = part.indexOf('=');
    if (i > -1 && part.slice(0, i).trim() === name) {
      try {
        return decodeURIComponent(part.slice(i + 1).trim());
      } catch {
        return '';
      }
    }
  }
  return '';
}
function b64url(bytes) {
  let s = '';
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function randomToken(bytes = 32) {
  const a = new Uint8Array(bytes); crypto.getRandomValues(a); return b64url(a);
}
async function sha256(value) {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return [...new Uint8Array(digest)].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function passwordHash(password, salt) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: encoder.encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256);
  return [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2, '0')).join('');
}
async function currentUser(request, env) {
  const token = readCookie(request, COOKIE);
  if (!token) return null;
  const tokenHash = await sha256(token);
  return await env.DB.prepare(`SELECT u.id, u.username FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>?`).bind(tokenHash, Date.now()).first();
}
function cookie(token, maxAge = 60 * 60 * 24 * 30) {
  return `${COOKIE}=${encodeURIComponent(token)}; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=${maxAge}`;
}
async function createSession(userId, env) {
  const token = randomToken();
  await env.DB.prepare('INSERT INTO sessions (token_hash,user_id,expires_at,created_at) VALUES (?,?,?,?)')
    .bind(await sha256(token), userId, Date.now() + 30 * 86400000, Date.now()).run();
  return token;
}

async function rateLimited(request, env, scope, limit, windowMs) {
  const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
  const key = await sha256(scope + ':' + ip);
  const now = Date.now();
  await env.DB.prepare(`INSERT INTO rate_limits (key,window_start,count) VALUES (?,?,1) ON CONFLICT(key) DO UPDATE SET count=CASE WHEN window_start+? < ? THEN 1 ELSE count+1 END, window_start=CASE WHEN window_start+? < ? THEN ? ELSE window_start END`)
    .bind(key, now, windowMs, now, windowMs, now, now).run();
  const row = await env.DB.prepare('SELECT count FROM rate_limits WHERE key=?').bind(key).first();
  return Number(row?.count || 0) > limit;
}

async function bodyJson(request, max = 120000) {
  const text = await request.text();
  if (text.length > max) throw new Error('Слишком большой запрос.');
  try { return JSON.parse(text || '{}'); } catch { throw new Error('Некорректный JSON.'); }
}
const FORBIDDEN_NICK_WORDS=['хуй','хуи','пизд','еба','ебл','бля','сука','сучк','мудак','залуп','гандон','шлюх','пидор','пидар','чмо','уеб','наеб','выеб','дерьм','говн','жопа','fuck','shit','bitch','asshole','bastard','cunt','nigger','faggot','whore','slut','dick','porn','hentai'];
const RESERVED_NICK_WORDS=['admin','administrator','moderator','staff','support','system','root','админ','администратор','модератор','поддержка','разработчик','система'];
function nicknameVariants(value) {
  const source = String(value ?? '').normalize('NFKC').toLocaleLowerCase('ru-RU').replace(/ё/g, 'е');
  const confusable = source.replace(/[aceopxykmth]/g, ch => ({a:'а',c:'с',e:'е',o:'о',p:'р',x:'х',y:'у',k:'к',m:'м',t:'т',h:'н'}[ch] || ch))
    .replace(/0/g,'о').replace(/1/g,'и').replace(/3/g,'з').replace(/4/g,'ч').replace(/5/g,'с').replace(/7/g,'т').replace(/8/g,'в');
  const latinMixed = confusable.replace(/[а-я]/g, ch => ({а:'a',б:'b',в:'v',г:'g',д:'d',е:'e',ё:'e',ж:'zh',з:'z',и:'i',й:'i',к:'k',л:'l',м:'m',н:'n',о:'o',п:'p',р:'r',с:'s',т:'t',у:'u',ф:'f',х:'h',ц:'c',ч:'ch',ш:'sh',щ:'sch',ъ:'',ы:'y',ь:'',э:'e',ю:'yu',я:'ya'}[ch] || ch));
  return [source, confusable, latinMixed].map(v => v.replace(/[_-]/g, ''));
}
const validName = name => typeof name === 'string'
  && /^[\p{L}\p{N}_-]{3,18}$/u.test(name)
  && !FORBIDDEN_NICK_WORDS.some(word => nicknameVariants(name).some(v => v.includes(word)))
  && !RESERVED_NICK_WORDS.some(word => nicknameVariants(name).some(v => v === word || v.startsWith(word)));
const validNameFormat = name => typeof name === 'string' && /^[\p{L}\p{N}_-]{3,18}$/u.test(name);

async function handleApi(request, env) {
  const url = new URL(request.url);
  const path = url.pathname;
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: { 'access-control-allow-methods': 'GET,POST,DELETE,OPTIONS', 'access-control-allow-headers': 'content-type' } });

  if (path === '/api/register' && request.method === 'POST') {
    if (await rateLimited(request, env, 'register', 5, 60 * 60 * 1000)) return json({ error: 'Слишком много регистраций с этого подключения. Попробуй позже.' }, 429);
    const { username, password } = await bodyJson(request, 2048);
    if (!validNameFormat(username)) return json({ error: 'Ник должен содержать 3–18 символов: буквы, цифры, дефис или подчёркивание.' }, 400);
    if (!validName(username)) return json({ error: 'Этот ник содержит запрещённое слово или похож на имя администрации.' }, 400);
    if (typeof password !== 'string' || password.length < 10 || password.length > 72) return json({ error: 'Пароль должен содержать от 10 до 72 символов.' }, 400);
    const norm = username.toLocaleLowerCase('ru-RU');
    const exists = await env.DB.prepare('SELECT id FROM users WHERE username_norm=?').bind(norm).first();
    if (exists) return json({ error: 'Это имя уже занято.' }, 409);
    const salt = randomToken(16), hash = await passwordHash(password, salt), id = randomToken(16), now = Date.now();
    await env.DB.prepare('INSERT INTO users (id,username,username_norm,password_salt,password_hash,created_at) VALUES (?,?,?,?,?,?)')
      .bind(id, username, norm, salt, hash, now).run();
    const token = await createSession(id, env);
    return json({ user: { id, username } }, 201, { 'set-cookie': cookie(token) });
  }

  if (path === '/api/login' && request.method === 'POST') {
    if (await rateLimited(request, env, 'login', 12, 15 * 60 * 1000)) return json({ error: 'Слишком много попыток входа. Подожди 15 минут.' }, 429);
    const { username, password } = await bodyJson(request, 2048);
    if (typeof username !== 'string' || typeof password !== 'string') return json({ error: 'Введи имя и пароль.' }, 400);
    const user = await env.DB.prepare('SELECT id,username,password_salt,password_hash FROM users WHERE username_norm=?').bind(username.toLocaleLowerCase('ru-RU')).first();
    if (!user || await passwordHash(password, user.password_salt) !== user.password_hash) return json({ error: 'Неверное имя или пароль.' }, 401);
    const token = await createSession(user.id, env);
    return json({ user: { id: user.id, username: user.username } }, 200, { 'set-cookie': cookie(token) });
  }

  if (path === '/api/username' && request.method === 'POST') {
    const user = await currentUser(request, env);
    if (!user) return json({ error: 'Сначала войди в аккаунт.' }, 401);
    if (await rateLimited(request, env, 'rename', 5, 60 * 60 * 1000)) return json({ error: 'Слишком много смен ника. Попробуй позже.' }, 429);
    const { username } = await bodyJson(request, 2048);
    if (!validNameFormat(username)) return json({ error: 'Ник должен содержать 3–18 символов: буквы, цифры, дефис или подчёркивание.' }, 400);
    if (!validName(username)) return json({ error: 'Этот ник содержит запрещённое слово или похож на имя администрации.' }, 400);
    const norm = username.toLocaleLowerCase('ru-RU');
    const exists = await env.DB.prepare('SELECT id FROM users WHERE username_norm=? AND id<>?').bind(norm, user.id).first();
    if (exists) return json({ error: 'Это имя уже занято.' }, 409);
    try {
      await env.DB.prepare('UPDATE users SET username=?, username_norm=? WHERE id=?').bind(username, norm, user.id).run();
    } catch (error) {
      if (String(error?.message || error).includes('UNIQUE constraint failed')) return json({ error: 'Это имя уже занято.' }, 409);
      throw error;
    }
    return json({ user: { id: user.id, username } });
  }

  if (path === '/api/account' && request.method === 'DELETE') {
    const user = await currentUser(request, env);
    if (!user) return json({ error: 'Сначала войди в аккаунт.' }, 401);
    if (await rateLimited(request, env, 'delete-account', 3, 60 * 60 * 1000)) return json({ error: 'Слишком много попыток удаления. Попробуй позже.' }, 429);
    const { password } = await bodyJson(request, 2048);
    if (typeof password !== 'string' || password.length < 1 || password.length > 72) return json({ error: 'Введи текущий пароль.' }, 400);
    const credentials = await env.DB.prepare('SELECT password_salt,password_hash FROM users WHERE id=?').bind(user.id).first();
    if (!credentials || await passwordHash(password, credentials.password_salt) !== credentials.password_hash) return json({ error: 'Неверный пароль. Аккаунт не удалён.' }, 401);
    await env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE user_id=?').bind(user.id),
      env.DB.prepare('DELETE FROM scores WHERE user_id=?').bind(user.id),
      env.DB.prepare('DELETE FROM cloud_saves WHERE user_id=?').bind(user.id),
      env.DB.prepare('DELETE FROM users WHERE id=?').bind(user.id)
    ]);
    return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  }

  if (path === '/api/logout' && request.method === 'POST') {
    const token = readCookie(request, COOKIE);
    if (token) await env.DB.prepare('DELETE FROM sessions WHERE token_hash=?').bind(await sha256(token)).run();
    return json({ ok: true }, 200, { 'set-cookie': cookie('', 0) });
  }

  if (path === '/api/time' && request.method === 'GET') {
    return json({ serverNow: Date.now() });
  }

  if (path === '/api/me' && request.method === 'GET') {
    const user = await currentUser(request, env);
    return json({ user: user ? { id: user.id, username: user.username } : null, serverNow: Date.now() });
  }

  if (path === '/api/leaderboard' && request.method === 'GET') {
    const rows = await env.DB.prepare(`SELECT u.username, s.score, c.save_json FROM scores s JOIN users u ON u.id=s.user_id LEFT JOIN cloud_saves c ON c.user_id=u.id ORDER BY length(s.score) DESC, s.score DESC, s.updated_at ASC LIMIT 20`).all();
    const items = (rows.results || []).map(row => { let save = {}; try { save = JSON.parse(row.save_json || '{}') || {}; } catch {} let earned = 0n; try { earned = BigInt(String(save.earned || '0')); } catch {} let level = 1, threshold = 1000n; while (earned >= threshold && level < 100) { level++; threshold *= 100n; } return { username: row.username, score: row.score, level, baked: Number(save.baked) || 0, earned: earned.toString(), achievements: Array.isArray(save.achievements) ? save.achievements.length : 0, achievementIds: Array.isArray(save.achievements) ? save.achievements.filter(i => Number.isInteger(i) && i >= 0 && i < 200).slice(0, 200) : [], districts: Array.isArray(save.unlocked) ? save.unlocked.length : 0, selectedBread: typeof save.collection?.selected === 'string' ? save.collection.selected : null }; });
    return json({ items });
  }

  if (path === '/api/score' && request.method === 'POST') {
    // Client-reported sale events are forgeable. Keep historical scores read-only
    // until sales are recorded through a server-authoritative transaction ledger.
    return json({ error: 'Начисление очков рейтинга временно приостановлено: серверная проверка продаж ещё не реализована.' }, 410);
  }

  if (path === '/api/save' && request.method === 'GET') {
    const user = await currentUser(request, env);
    if (!user) return json({ error: 'Сначала войди в аккаунт.' }, 401);
    const row = await env.DB.prepare('SELECT save_json,updated_at FROM cloud_saves WHERE user_id=?').bind(user.id).first();
    return json({ save: row?.save_json || null, updatedAt: row?.updated_at || null });
  }

  if (path === '/api/save' && request.method === 'POST') {
    const user = await currentUser(request, env);
    if (!user) return json({ error: 'Сначала войди в аккаунт.' }, 401);
    const { save, expectedUpdatedAt: expectedRaw } = await bodyJson(request, 120000);
    if (typeof save !== 'string' || save.length > 100000) return json({ error: 'Сохранение пустое или слишком большое.' }, 400);
    let parsed;
    try { parsed = JSON.parse(save); } catch { return json({ error: 'Сохранение повреждено.' }, 400); }
    if (!parsed || typeof parsed !== 'object' || !parsed.version || typeof parsed.crumbs !== 'string' || !/^\d{1,60}$/.test(parsed.crumbs)) return json({ error: 'Формат сохранения не поддерживается.' }, 400);
    const expectedUpdatedAt = expectedRaw === undefined || expectedRaw === null ? 0 : Number(expectedRaw);
    if (!Number.isSafeInteger(expectedUpdatedAt) || expectedUpdatedAt < 0) return json({ error: 'Некорректная ревизия облачного сохранения.' }, 400);
    const now = Date.now();
    let row;
    if (expectedUpdatedAt === 0) {
      row = await env.DB.prepare('INSERT OR IGNORE INTO cloud_saves (user_id,save_json,updated_at) VALUES (?,?,?) RETURNING updated_at')
        .bind(user.id, save, now).first();
    } else {
      row = await env.DB.prepare('UPDATE cloud_saves SET save_json=?,updated_at=MAX(?,updated_at+1) WHERE user_id=? AND updated_at=? RETURNING updated_at')
        .bind(save, now, user.id, expectedUpdatedAt).first();
    }
    if (!row) {
      const current = await env.DB.prepare('SELECT updated_at FROM cloud_saves WHERE user_id=?').bind(user.id).first();
      return json({ error: 'Облачное сохранение уже изменилось на другом устройстве. Текущую копию не перезаписывали.', currentUpdatedAt: current?.updated_at || null }, 409);
    }
    return json({ ok: true, updatedAt: Number(row.updated_at) });
  }

  if (path === '/api/room' && request.headers.get('Upgrade')?.toLowerCase() === 'websocket') {
    const user = await currentUser(request, env);
    if (!user) return json({ error: 'Сначала войди в аккаунт.' }, 401);
    const place = url.searchParams.get('place') || 'town';
    const allowed = new Set(['bakery','market','library','mill','station','farm','cheese','cellar']);
    if (!allowed.has(place)) return json({ error: 'Неизвестная комната.' }, 400);
    const x = Number(url.searchParams.get('x') ?? 4), y = Number(url.searchParams.get('y') ?? 5);
    if (!Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 8 || y < 0 || y > 6 || (ROOM_WALLS[place] || []).some(([wx, wy]) => wx === x && wy === y)) return json({ error: 'Недопустимая стартовая позиция.' }, 400);
    const id = env.TOWN_ROOMS.idFromName('room:' + place);
    const stub = env.TOWN_ROOMS.get(id);
    const headers = new Headers(request.headers);
    headers.set('x-player-id', user.id);
    headers.set('x-player-name', user.username);
    headers.set('x-player-start-x', String(x));
    headers.set('x-player-start-y', String(y));
    return stub.fetch(new Request(request, { headers }));
  }

  return json({ error: 'Маршрут не найден.' }, 404);
}

const ROOM_WALLS = {
  bakery: [[2,2],[3,2],[5,2],[6,2]],
  market: [[1,2],[2,2],[6,2],[7,2]],
  library: [[1,1],[2,1],[6,1],[7,1],[1,2],[7,2]],
  mill: [[1,1],[7,1],[1,2],[7,2]],
  station: [[1,2],[2,2],[6,2],[7,2]],
  farm: [[1,1],[7,1],[1,2],[7,2]],
  cheese: [[1,1],[7,1],[1,2],[7,2]],
  cellar: [[1,1],[7,1],[1,2],[7,2]]
};

const MAX_ROOM_CONNECTIONS = 40;
const MAX_ACCOUNT_CONNECTIONS = 3;

export class TownRoom extends DurableObject {
  constructor(ctx, env) { super(ctx, env); this.ctx = ctx; }
  async fetch(request) {
    if (request.headers.get('Upgrade')?.toLowerCase() !== 'websocket') return new Response('WebSocket required', { status: 426 });
    const player = { id: request.headers.get('x-player-id') || '', username: request.headers.get('x-player-name') || 'Игрок', place: 'bakery', x: Number(request.headers.get('x-player-start-x') || 4), y: Number(request.headers.get('x-player-start-y') || 5) };
    const url = new URL(request.url); player.place = url.searchParams.get('place') || 'bakery';
    const activeSockets = this.ctx.getWebSockets();
    if (activeSockets.length >= MAX_ROOM_CONNECTIONS) return new Response('Комната заполнена. Попробуй подключиться позже.', { status: 503, headers: { 'retry-after': '10' } });
    const accountConnections = activeSockets.filter(socket => socket.deserializeAttachment()?.id === player.id).length;
    if (accountConnections >= MAX_ACCOUNT_CONNECTIONS) return new Response('Слишком много подключений к комнате с этого аккаунта.', { status: 429, headers: { 'retry-after': '5' } });
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair);
    this.ctx.acceptWebSocket(server);
    server.serializeAttachment(player);
    this.broadcast();
    return new Response(null, { status: 101, webSocket: client });
  }
  webSocketMessage(ws, message) {
    if (typeof message !== 'string' || message.length > 512) return;
    let data; try { data = JSON.parse(message); } catch { return; }
    const p = ws.deserializeAttachment(); if (!p) return;
    if (data.type === 'chat') {
      const now = Date.now();
      const sameAccountRecentlySent = this.ctx.getWebSockets().some(peer => {
        if (peer === ws) return false;
        const other = peer.deserializeAttachment();
        return other?.id === p.id && now - Number(other.lastChatAt || 0) < 1500;
      });
      if (now - Number(p.lastChatAt || 0) < 1500 || sameAccountRecentlySent) return;
      const text = String(data.text || '').replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 160);
      if (!text) return;
      p.lastChatAt = now; ws.serializeAttachment(p);
      const payload = JSON.stringify({ type: 'chat', username: p.username, text, at: now });
      for (const peer of this.ctx.getWebSockets()) { try { peer.send(payload); } catch {} }
      return;
    }
    if (data.type !== 'move') return;
    const x = Number(data.x), y = Number(data.y);
    const allowed = new Set(['bakery','market','library','mill','station','farm','cheese','cellar']);
    if (!allowed.has(data.place) || data.place !== p.place || !Number.isInteger(x) || !Number.isInteger(y) || x < 0 || x > 8 || y < 0 || y > 6) return;
    const now = Date.now();
    if (now - Number(p.lastMoveAt || 0) < 85) return;
    if (Math.abs(x - p.x) + Math.abs(y - p.y) !== 1) return;
    if ((ROOM_WALLS[data.place] || []).some(([wx, wy]) => wx === x && wy === y)) return;
    p.place = data.place; p.x = x; p.y = y; p.lastMoveAt = now; ws.serializeAttachment(p);
    this.broadcast();
  }
  webSocketClose(ws) { try { ws.close(); } catch {} this.broadcast(); }
  webSocketError(ws) { try { ws.close(); } catch {} this.broadcast(); }
  broadcast() {
    const players = this.ctx.getWebSockets().map(ws => ws.deserializeAttachment()).filter(Boolean).map(p => ({ username: p.username, place: p.place, x: p.x, y: p.y }));
    const payload = JSON.stringify({ type: 'presence', players });
    for (const ws of this.ctx.getWebSockets()) { try { ws.send(payload); } catch {} }
  }
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try { return await handleApi(request, env); }
      catch (error) { console.error('Hlebograd API failure', { path: url.pathname, message: String(error?.message || error), stack: String(error?.stack || '') }); return json({ error: 'Внутренняя ошибка сервера. Проверь D1 и журналы Worker.', detail: env.ENVIRONMENT === 'development' ? String(error?.stack || error) : undefined }, 500); }
    }
    const isEntry = url.pathname === '/' || url.pathname === '/index.html';
    const assetRequest = isEntry ? new Request(new URL('/index.html', url), request) : request;
    const assetResponse = await env.ASSETS.fetch(assetRequest);
    const headers = new Headers(assetResponse.headers);
    headers.set('X-Content-Type-Options', 'nosniff');
    headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
    headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
    const isHtml = (headers.get('content-type') || '').toLowerCase().includes('text/html');
    if (isEntry || isHtml) {
      headers.set('Content-Security-Policy', "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self' ws: wss:; object-src 'none'; base-uri 'self'; frame-ancestors 'none'; form-action 'self'");
    }
    if (isEntry) {
      headers.set('Cache-Control', 'no-store, no-cache, must-revalidate, max-age=0');
      headers.set('Pragma', 'no-cache');
      headers.set('Expires', '0');
    }
    return new Response(assetResponse.body, { status: assetResponse.status, statusText: assetResponse.statusText, headers });
  }
,
  async scheduled(controller, env, ctx) {
    const now = Date.now();
    ctx.waitUntil(env.DB.batch([
      env.DB.prepare('DELETE FROM sessions WHERE expires_at <= ?').bind(now),
      env.DB.prepare('DELETE FROM rate_limits WHERE window_start < ?').bind(now - 24 * 60 * 60 * 1000)
    ]));
  }
};