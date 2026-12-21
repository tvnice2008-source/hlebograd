import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
const stylesheet = readFileSync(new URL('../public/styles.css', import.meta.url), 'utf8');
const clientCode = readFileSync(new URL('../public/game.js', import.meta.url), 'utf8');
const worker = readFileSync(new URL('../src/index.js', import.meta.url), 'utf8');
const wrangler = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');

test('client JavaScript parses as a classic browser script', () => {
  assert.doesNotThrow(() => new Function(clientCode));
});

test('Cloudflare Worker JavaScript parses after removing platform-only syntax', () => {
  const portableWorker = worker
    .replace(/^import\s+\{\s*DurableObject\s*\}\s+from\s+['"]cloudflare:workers['"];?\s*/m, '')
    .replace(/^export class /gm, 'class ')
    .replace(/^export default /m, 'const __default = ');
  assert.doesNotThrow(() => new Function(portableWorker));
});

test('static HTML ids are unique', () => {
  const main = html.slice(html.indexOf('<main'), html.indexOf('<script'));
  const ids = [...main.matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]);
  assert.equal(new Set(ids).size, ids.length, 'duplicate static id attributes found');
});

test('room controls do not intercept typing in fields', () => {
  assert.match(clientCode, /const target=e\.target;if\(target&&\(\/INPUT\|TEXTAREA\|SELECT\/\.test\(target\.tagName\)\|\|target\.isContentEditable\)\)return/);
});

test('one-second clock uses the lightweight render path', () => {
  assert.match(clientCode, /render\(true\)\},1000\)/);
  assert.doesNotMatch(clientCode, /renderExplorerIfRoom\(\);render\(\)/);
});

test('client does not queue or submit unverifiable sale events to the leaderboard', () => {
  assert.doesNotMatch(clientCode, /enqueueLeaderboardSale|flushLeaderboardSales|bread_sale/);
  assert.equal(clientCode.includes("api('/score'"), false);
});

test('fortune wheel price and reward are persisted transactionally', () => {
  assert.match(clientCode, /s\.collection\.currentPrice/);
  const wheelStart = clientCode.indexOf('function openBreadWheel');
  const wheelEnd = clientCode.indexOf('function showBreadCollection', wheelStart);
  const wheel = clientCode.slice(wheelStart, wheelEnd);
  assert.ok(wheel.indexOf('s.collection.counts[item.name]=') < wheel.indexOf('setTimeout('), 'reward must be saved before the wheel animation completes');
});

test('collection can be removed from the public profile', () => {
  assert.match(clientCode, /clearBreadSelection/);
  assert.match(clientCode, /s\.collection\.selected=null/);
});

test('farm achievement uses cumulative milk production', () => {
  assert.match(clientCode, /s\.enterprises\?\.farm\?\.produced\|\|0/);
});

test('leaderboard profile includes earned achievement details', () => {
  assert.match(worker, /achievementIds:\s*Array\.isArray\(save\.achievements\)/);
  assert.match(clientCode, /function publicPlayerProfileHtml\(p\)/);
});

test('achievement list has search and status filters while masking secret names', () => {
  assert.match(clientCode, /achievementSearch/);
  assert.match(clientCode, /achievementFilter/);
  assert.match(clientCode, /hidden=secret&&!earned/);
});

test('bread collection can be searched and filtered by rarity', () => {
  assert.match(clientCode, /collectionSearch/);
  assert.match(clientCode, /collectionRank/);
});

test('enterprise storage expands with worker throughput', () => {
  assert.match(clientCode, /function enterpriseWorkerCapacity\(id,batches\)/);
  assert.match(clientCode, /enterpriseWorkerOutputUnits\(id\)/);
  assert.match(clientCode, /enterpriseWorkerCapacity\(id,power\)/);
  assert.match(clientCode, /склад '\+compact\(currentCap\)/);
});

test('advanced warehouse panels are collapsible without removing their controls', () => {
  assert.ok(html.includes('<details class="warehouse-details"><summary>🗺️ Подробная карта складской сети</summary><section class="warehouse-network"'));
  assert.ok(html.includes('<details class="warehouse-details"><summary>🏬 Центральный склад и автопополнение</summary><section class="city-warehouse"'));
});

test('HTML loads the extracted versioned client and stylesheet', () => {
  assert.ok(html.includes('/game.js?v=0.37.8'));
  assert.ok(html.includes('/styles.css?v=0.37.8'));
});

test('idle rooms redraw only after state changes or an in-game hour boundary', () => {
  assert.match(clientCode, /roomRenderHour/);
  assert.match(clientCode, /hourKey!==roomRenderHour/);
  assert.match(clientCode, /\|\|dirty/);
});

test('cloud saves serialize concurrent requests and retain newer state', () => {
  assert.match(clientCode, /cloudSaveBusy=false,cloudSaveAgain=false/);
  assert.match(clientCode, /while\(cloudSaveAgain&&onlineUser\)/);
});

test('legacy pending leaderboard queues are discarded during save normalization', () => {
  assert.match(clientCode, /delete n\.pendingScoreSales/);
  assert.equal((clientCode.match(/pendingScoreSales/g) || []).length, 1);
});

test('cloud sync no longer waits for obsolete leaderboard queues', () => {
  const start=clientCode.indexOf('function scheduleCloudSync()');
  const end=clientCode.indexOf('async function api(',start);
  assert.ok(start>=0 && end>start);
  assert.doesNotMatch(clientCode.slice(start,end), /pendingScoreSales|scoreQueueTimer/);
});

test('city clock and weather still update on lightweight ticks', () => {
  assert.match(clientCode, /if\(activeTab==='city'\)safe\('погода',updateWorldUI\)/);
});

test('leaderboard refresh follows successful profile cloud saves', () => {
  const saveStart=clientCode.indexOf('async function cloudSave(');
  const saveEnd=clientCode.indexOf('async function cloudLoad(',saveStart);
  const saveFunction=clientCode.slice(saveStart,saveEnd);
  assert.ok(saveFunction.indexOf("await api('/save'") < saveFunction.indexOf('refreshLeaderboard()'));
  assert.match(saveFunction, /cloudSaveRefresh/);
});

test('collection distinguishes unique variants from repeated drops', () => {
  assert.match(clientCode, /function collectionUniqueCount\(\)/);
  assert.match(clientCode, /function collectionTotalTypes\(\)/);
  assert.match(clientCode, /всего выпадений:/);
});

test('both modal dialogs expose accessible names and close labels', () => {
  assert.ok(html.includes('id="infoModal" role="dialog" aria-modal="true" aria-labelledby="infoTitle"'));
  assert.ok(html.includes('id="infoClose" aria-label="Закрыть"'));
  assert.ok(html.includes('id="modal" role="dialog" aria-modal="true" aria-labelledby="roomTitle"'));
});

test('modal focus is restored and keyboard focus is trapped in the topmost dialog', () => {
  assert.match(clientCode, /function showAccessibleModal\(modal,kind\)/);
  assert.match(clientCode, /function hideAccessibleModal\(modal,kind\)/);
  assert.match(clientCode, /const shown=\[\.\.\.document\.querySelectorAll\('\.modal\.show'\)\]/);
  assert.match(clientCode, /if\(e\.key!=='Tab'\)return/);
  assert.match(clientCode, /if\(e\.key==='Escape'\)\{if\(\$\('infoModal'\)\.classList\.contains\('show'\)\)closeInfo\(\)/);
});

test('world clock is marked dirty at each in-game hour so it survives reloads', () => {
  assert.match(clientCode, /s\.worldMinutes%60===0\)mark\(\)/);
});

test('unverified client-reported leaderboard sales are rejected without changing scores', () => {
  const start=worker.indexOf("if (path === '/api/score'");
  const end=worker.indexOf("if (path === '/api/save' && request.method === 'GET')",start);
  const route=worker.slice(start,end);
  assert.match(route, /return json\(\{ error:/);
  assert.match(route, /}, 410\)/);
  assert.doesNotMatch(route, /INSERT INTO scores|UPDATE scores|ON CONFLICT/);
});

test('achievement scans are skipped on unchanged lightweight ticks', () => {
  assert.match(clientCode, /if\(!tickOnly\|\|progressionChanged\)safe\('достижения',checkAchievements\)/);
});

test('task journal includes first-bread instructions and direct navigation', () => {
  assert.match(clientCode, /Памятка новичка: как испечь первую буханку/);
  assert.match(clientCode, /Подойди к мешкам с зерном/);
  assert.match(clientCode, /Подойди к столу и замеси тесто из 2 муки/);
  assert.match(clientCode, /if\(current\.place\)\{closeInfo\(\);open\(current\.place\)\}/);
});

test('source-list secret bread uses escalating pity and a guaranteed final attempt', () => {
  assert.match(clientCode, /breadCollectionItems\.push\(\{name:'Ты особенный',rank:'Секретная'\}\)/);
  assert.match(clientCode, /function breadSecretChance\(\)/);
  assert.match(clientCode, /misses>=999\?100:0\.01\+misses\*0\.1/);
  assert.match(clientCode, /secureRandom\(1000000\)<secretThreshold/);
  assert.match(clientCode, /s\.collection\.secretPity=Math\.min\(999,/);
  assert.match(clientCode, /function collectionTotalTypes\(\)\{return breadCollectionItems\.length\+1\}/);
});


test('public build does not expose developer currency cheats', () => {
  assert.doesNotMatch(clientCode, /devGiveBillion|devGiftSequence|Подарок разработчика: 1 000 000 000/);
});


test('cloud save writes use a compare-and-swap revision to prevent stale device overwrites', () => {
  assert.match(worker, /expectedUpdatedAt/);
  assert.match(worker, /INSERT OR IGNORE INTO cloud_saves .*RETURNING updated_at/);
  assert.match(worker, /UPDATE cloud_saves SET save_json=\?,updated_at=MAX\(\?,updated_at\+1\) WHERE user_id=\? AND updated_at=\? RETURNING updated_at/);
  assert.match(worker, /currentUpdatedAt: current\?\.updated_at/);
  assert.match(clientCode, /expectedUpdatedAt:cloudUpdatedAt/);
  assert.match(clientCode, /cloudConflict/);
});


test('cloud conflicts persist locally and prevent silent overwrite after reload', () => {
  assert.match(clientCode, /cloudConflict=!!s\.cloudConflict/);
  assert.match(clientCode, /s\.cloudConflict=true;persist\(\)/);
  assert.match(clientCode, /if\(cloudConflict\)\{hint\.textContent=/);
  assert.match(clientCode, /delete s\.cloudConflict/);
});


test('bread sales no longer create unverified leaderboard score events', () => {
  assert.doesNotMatch(clientCode, /enqueueLeaderboardSale|bread_sale/);
  assert.match(html, /новые начисления временно приостановлены/);
});


test('room movement is adjacent, rate-limited and blocked by server-side walls', () => {
  assert.match(worker, /ROOM_WALLS/);
  assert.match(worker, /Math\.abs\(x - p\.x\) \+ Math\.abs\(y - p\.y\) !== 1/);
  assert.match(worker, /now - Number\(p\.lastMoveAt \|\| 0\) < 85/);
  assert.match(worker, /sameAccountRecentlySent/);
});

test('online rooms cap total sockets and per-account connections before accepting WebSockets', () => {
  assert.match(worker, /const MAX_ROOM_CONNECTIONS = 40/);
  assert.match(worker, /const MAX_ACCOUNT_CONNECTIONS = 3/);
  const roomFetch = worker.slice(worker.indexOf('async fetch(request)', worker.indexOf('export class TownRoom')), worker.indexOf('webSocketMessage', worker.indexOf('export class TownRoom')));
  assert.match(roomFetch, /activeSockets\.length >= MAX_ROOM_CONNECTIONS/);
  assert.match(roomFetch, /accountConnections >= MAX_ACCOUNT_CONNECTIONS/);
  assert.ok(roomFetch.indexOf('MAX_ROOM_CONNECTIONS') < roomFetch.indexOf('acceptWebSocket'));
  assert.ok(roomFetch.indexOf('MAX_ACCOUNT_CONNECTIONS') < roomFetch.indexOf('acceptWebSocket'));
});


test('static assets and HTML documents receive baseline security headers', () => {
  assert.match(worker, /headers\.set\('X-Content-Type-Options', 'nosniff'\)/);
  assert.match(worker, /headers\.set\('Referrer-Policy', 'strict-origin-when-cross-origin'\)/);
  assert.match(worker, /headers\.set\('Permissions-Policy', 'camera=\(\), microphone=\(\), geolocation=\(\)'\)/);
  assert.match(worker, /headers\.set\('Content-Security-Policy'/);
  assert.match(worker, /script-src 'self'/);
  assert.match(worker, /frame-ancestors 'none'/);
  assert.ok(worker.includes("const isHtml = (headers.get('content-type') || '').toLowerCase().includes('text/html')"));
});

test('Worker sends security headers on actual HTML responses, including SPA fallback', async () => {
  const portableWorker = worker
    .replace("import { DurableObject } from 'cloudflare:workers';", '')
    .replace(/^export class /gm, 'class ')
    .replace(/^export default /m, 'const __default = ');
  const app = new Function('DurableObject', portableWorker + '\nreturn __default;')(class {});
  const env = { ASSETS: { fetch: async () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html; charset=utf-8' } }) } };
  const entry = await app.fetch(new Request('https://hlebograd.test/'), env);
  assert.match(entry.headers.get('content-security-policy') || '', /script-src 'self'/);
  assert.equal(entry.headers.get('x-content-type-options'), 'nosniff');
  assert.equal(entry.headers.get('referrer-policy'), 'strict-origin-when-cross-origin');
  assert.match(entry.headers.get('cache-control') || '', /no-store/);
  const fallback = await app.fetch(new Request('https://hlebograd.test/not-a-real-page'), env);
  assert.match(fallback.headers.get('content-security-policy') || '', /frame-ancestors 'none'/);
});

test('account deletion verifies the password and removes cloud data in one D1 batch', async () => {
  const portableWorker = worker
    .replace("import { DurableObject } from 'cloudflare:workers';", '')
    .replace(/^export class /gm, 'class ')
    .replace(/^export default /m, 'const __default = ');
  const app = new Function('DurableObject', portableWorker + '\nreturn __default;')(class {});
  const password = 'correct-password';
  const salt = 'test-salt';
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt: new TextEncoder().encode(salt), iterations: 100000, hash: 'SHA-256' }, key, 256);
  const hash = [...new Uint8Array(bits)].map(x => x.toString(16).padStart(2, '0')).join('');
  const deleted = [];
  const DB = {
    prepare(sql) {
      return {
        bind(...params) {
          return {
            sql, params,
            run: async () => ({ success: true }),
            first: async () => {
              if (sql.includes('SELECT u.id, u.username FROM sessions')) return { id: 'user-1', username: 'Tester' };
              if (sql.includes('SELECT count FROM rate_limits')) return { count: 1 };
              if (sql.includes('SELECT password_salt,password_hash FROM users')) return { password_salt: salt, password_hash: hash };
              return null;
            }
          };
        }
      };
    },
    batch: async statements => { deleted.push(...statements); return []; }
  };
  const request = new Request('https://hlebograd.test/api/account', {
    method: 'DELETE',
    headers: { cookie: 'hlebograd_session=test-token', 'CF-Connecting-IP': '127.0.0.1', 'content-type': 'application/json' },
    body: JSON.stringify({ password })
  });
  const response = await app.fetch(request, { DB });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { ok: true });
  assert.match(response.headers.get('set-cookie') || '', /Max-Age=0/);
  const sql = deleted.map(statement => statement.sql).join('\n');
  for (const table of ['sessions', 'scores', 'cloud_saves', 'users']) assert.match(sql, new RegExp('DELETE FROM ' + table));
  const wrongRequest = new Request('https://hlebograd.test/api/account', { method: 'DELETE', headers: { cookie: 'hlebograd_session=test-token', 'CF-Connecting-IP': '127.0.0.1', 'content-type': 'application/json' }, body: JSON.stringify({ password: 'wrong-password' }) });
  const wrongResponse = await app.fetch(wrongRequest, { DB });
  assert.equal(wrongResponse.status, 401);
  assert.equal(deleted.length, 4, 'wrong password must not delete any data');
});

test('account deletion control is visible only in the signed-in account card and warns about cloud data', () => {
  assert.ok(html.includes('id="deleteAccountBtn"'));
  assert.ok(clientCode.includes("$('deleteAccountBtn').onclick=deleteAccount"));
  assert.match(clientCode, /безвозвратно удалит аккаунт/);
  assert.match(clientCode, /Локальная копия игры на этом устройстве останется/);
});

test('scheduled D1 maintenance removes expired sessions and old rate limits', () => {
  assert.match(worker, /async scheduled\(controller, env, ctx\)/);
  assert.match(worker, /DELETE FROM sessions WHERE expires_at <= \?/);
  assert.match(worker, /DELETE FROM rate_limits WHERE window_start < \?/);
  assert.ok(wrangler.includes('crons = ["0 4 * * *"]'));
});


test('save export retains its object URL long enough for the browser download', () => {
  assert.match(clientCode, /setTimeout\(\(\)=>URL\.revokeObjectURL\(url\),1000\)/);
});


test('case-insensitive bread names are deduplicated without losing legacy collection progress', () => {
  const catalogMatch=clientCode.match(/const breadCollectionItems=(\[[\s\S]*?\]);/);
  assert.ok(catalogMatch, 'bread catalogue literal found');
  const catalog=JSON.parse(catalogMatch[1]);
  const seen=new Set(catalog.map(item=>item.name.normalize('NFC').toLocaleLowerCase('ru-RU')));
  assert.equal(catalog.length-seen.size,2,'two case-only duplicates should be migrated');
  assert.match(clientCode, /breadCollectionAliases=Object\.create\(null\),breadCollectionSeen=new Map\(\)/);
  assert.match(clientCode, /breadCollectionItems\.splice\(i,1\)/);
  assert.match(clientCode, /n\.collection\.counts\[canonical\].*delete n\.collection\.counts\[alias\]/);
  assert.match(clientCode, /n\.collection\.selected===alias\)n\.collection\.selected=canonical/);
});


test('online room reconnect starts at the validated local player position', () => {
  assert.match(clientCode, /\/room\?place='\+encodeURIComponent\(place\)\+'&x='\+encodeURIComponent\(roomPos\.x\)\+'&y='\+encodeURIComponent\(roomPos\.y\)/);
  assert.match(worker, /Number\(url\.searchParams\.get\('x'\) \?\? 4\)/);
  assert.match(worker, /Number\(url\.searchParams\.get\('y'\) \?\? 5\)/);
  assert.match(worker, /x-player-start-x/);
  assert.match(worker, /x-player-start-y/);
});


test('daily online resets use server UTC time and a monotonic clock, with explicit offline fallback', () => {
  assert.match(worker, /path === '\/api\/time'[\s\S]*serverNow: Date\.now\(\)/);
  assert.match(clientCode, /trustedServerTime=serverNow;trustedServerPerf=performance\.now\(\)/);
  assert.match(clientCode, /trustedServerTime\+Math\.max\(0,performance\.now\(\)-trustedServerPerf\)/);
  assert.match(clientCode, /getUTCFullYear\(\)/);
  assert.match(clientCode, /if\(!dailyClockReady\)return/);
  assert.match(clientCode, /catch\{\}dailyClockReady=true;applyDailyReset\(\)/);
  assert.match(clientCode, /syncServerClock\(\);/);
});


test('enterprise daily analytics tracks production, purchases, sales, revenue and expenses separately from lifetime totals', () => {
  assert.match(clientCode, /function enterpriseDailyState\(e\)/);
  assert.match(clientCode, /daily\.produced=Math\.min/);
  assert.match(clientCode, /daily\.purchased=Math\.min/);
  assert.match(clientCode, /daily\.sold=Math\.min/);
  assert.match(clientCode, /daily\.revenue=\(B\(daily\.revenue\)\+total\)\.toString\(\)/);
  assert.match(clientCode, /daily\.spent=\(B\(daily\.spent\)\+value\)\.toString\(\)/);
  assert.match(clientCode, /Результат сегодня/);
});

test('enterprise daily analytics rolls over by the trusted UTC day and preserves legacy lifetime totals', () => {
  assert.match(clientCode, /e\.daily\.date!==today/);
  assert.match(clientCode, /date:String\(daily\.date/);
  assert.match(clientCode, /revenue:safeMoney\(daily\.revenue\)/);
  assert.match(clientCode, /spent:safeMoney\(daily\.spent\)/);
  assert.match(clientCode, /Выручка за всё время/);
});

test('public client contains no developer billion-credit command or H-L-E-B trigger', () => {
  assert.doesNotMatch(clientCode, /devGiveBillion|devGiftSequence|H-L-E-B|breadPromoBuffer.*(?:million|billion)/i);
  assert.doesNotMatch(clientCode, /Подарок разработчика|developerGift|devGift/);
});

test('remaining bread promo shortcut only unlocks the intended collection secret', () => {
  const promoStart = clientCode.indexOf("let breadPromoBuffer='';");
  const promoEnd = clientCode.indexOf('const roomConfigs=', promoStart);
  assert.ok(promoStart >= 0 && promoEnd > promoStart, 'promo handler exists');
  const promo = clientCode.slice(promoStart, promoEnd);
  assert.match(promo, /unlockBreadSecret\(\)/);
  assert.doesNotMatch(promo, /gain\(|s\.crumbs|s\.earned|devGive|billion|1000000000/);
});



test('0.36.0 keeps the player identity and save status visible in the global header', () => {
  const header = html.slice(html.indexOf('<header class="top">'), html.indexOf('</header>'));
  assert.ok(header.includes('id="player"'));
  assert.ok(header.includes('id="saveStatus"'));
  assert.equal((html.match(/id="player"/g) || []).length, 1);
  assert.equal((html.match(/id="saveStatus"/g) || []).length, 1);
});

test('main navigation has icon labels and an announced current section', () => {
  const nav = html.slice(html.indexOf('<nav class="bottom-nav"'), html.indexOf('</nav>'));
  assert.ok(nav.includes('class="nav-icon"'));
  assert.ok(nav.includes('class="nav-label"'));
  assert.ok(nav.includes('data-tab="city" type="button" aria-current="page"'));
  assert.ok(clientCode.includes('function setTab(tab)'));
  assert.ok(clientCode.includes("setAttribute('aria-current','page')"));
});

test('the design stylesheet owns component styles and desktop/mobile navigation layouts', () => {
  assert.ok(stylesheet.includes('Hlebograd 0.37.8'));
  assert.ok(stylesheet.includes('@media(min-width:961px)'));
  assert.ok(stylesheet.includes('@media(max-width:960px)'));
  assert.ok(stylesheet.includes('focus-visible'));
  assert.equal(html.includes('<style'), false);
});


test('room action shortcuts are grouped by building and retain the original game actions', () => {
  assert.match(clientCode, /const roomActionCategories=/);
  assert.match(clientCode, /const roomActionGroupMaps=/);
  assert.match(clientCode, /function roomActionGroup\(place,act\)/);
  assert.match(clientCode, /function renderRoomActionPanel\(\)/);
  for (const action of ['grind','knead','bakeBatch','sellBread','buyWheat','study','platform','collectMilk','makeCheese']) {
    assert.ok(clientCode.includes("'" + action + "'"), 'missing action ' + action);
  }
  assert.match(clientCode, /aria-pressed/);
});

test('room actions explain locked recipes, missing materials and storage limits', () => {
  assert.match(clientCode, /function roomActionBlockReason\(act\)/);
  assert.match(clientCode, /Сначала изучи первую книгу в библиотеке/);
  assert.match(clientCode, /Нужно ещё .* пшеницы/);
  assert.match(clientCode, /Склад пекарни заполнен/);
  assert.match(clientCode, /Не хватает .* крошек/);
  assert.match(clientCode, /button\.disabled=true/);
});

test('each building displays contextual metrics instead of a shared generic list', () => {
  assert.match(clientCode, /function roomMetricRows\(place\)/);
  assert.match(clientCode, /function roomMetricsFor\(place\)/);
  for (const place of ['bakery','market','library','mill','station','farm','cheese','cellar']) {
    assert.ok(clientCode.includes("case'" + place + "'"), 'missing contextual metrics for ' + place);
  }
  assert.match(clientCode, /roomMetricsFor\(activePlace\)/);
});

test('nearby room objects tell the player what interaction will do', () => {
  assert.match(clientCode, /const near=nearRoomObject\(\),interact=\$\('interactBtn'\),hint=\$\('interactHint'\)/);
  assert.match(clientCode, /interact\.textContent='E · Поговорить'/);
  assert.match(clientCode, /interact\.textContent='E · Исследовать'/);
  assert.match(clientCode, /const preview=actionPreview\(near\.act\)/);
});

test('room modal exposes operation categories and a live action summary', () => {
  assert.ok(html.includes('id="roomActionTabs"'));
  assert.ok(html.includes('id="roomActionSummary"'));
  assert.ok(html.includes('id="roomQuickActions"'));
  assert.ok(html.includes('Категории операций'));
  assert.match(stylesheet, /Hlebograd 0\.37\.8/);
  assert.match(stylesheet, /\.room-action-tabs/);
  assert.match(stylesheet, /\.room-action-grid/);
});


test('cloud conflict state is initialized only after the local save has loaded', () => {
  const loadIndex = clientCode.indexOf('s=load();');
  const conflictReadIndex = clientCode.indexOf('cloudConflict=!!s.cloudConflict');
  assert.ok(loadIndex >= 0, 'local save initialization exists');
  assert.ok(conflictReadIndex > loadIndex, 'saved cloud conflict is read after s is initialized');
  assert.match(clientCode, /cloudUpdatedAt=0,cloudConflict=false,trustedServerTime=0/);
});


test('bakery and cheese room action guards read stock values in their own function scope', () => {
  const start = clientCode.indexOf('function roomActionBlockReason(act){');
  const end = clientCode.indexOf('function renderRoomActionPanel()', start);
  assert.ok(start >= 0 && end > start, 'room action guard function exists');
  const guard = clientCode.slice(start, end);
  assert.match(guard, /const bakeryFlour=warehouseStock\('bakery','flour'\),cheeseMilk=warehouseStock\('cheese','milk'\)/);
  assert.match(guard, /if\(act==='knead'&&bakeryFlour<2\)/);
  assert.match(guard, /if\(act==='makeButter'&&cheeseMilk<2\)/);
  assert.match(guard, /if\(act==='makeCheese'&&cheeseMilk<2\)/);
});


test('cloud-save currency validation accepts ordinary decimal strings', () => {
  const patternStart = worker.indexOf('!/^');
  const patternEnd = worker.indexOf('/.test(parsed.crumbs)', patternStart);
  assert.ok(patternStart >= 0 && patternEnd > patternStart, 'server validates crumbs with a regular expression');
  const currencyPattern = new RegExp(worker.slice(patternStart + 2, patternEnd));
  for (const value of ['0', '1', '250', '999999999999999999999999999999']) assert.equal(currencyPattern.test(value), true, value);
  for (const value of ['', '-1', '1.5', 'abc', '1a']) assert.equal(currencyPattern.test(value), false, value);
});


test('automatic enterprise purchases and output update the daily ledger', () => {
  assert.ok(clientCode.includes('function enterpriseBuy(id,amount,price,label)'));
  assert.ok(clientCode.includes('enterpriseRecordPurchase(id,amount,total)'));
  const start = clientCode.indexOf('function applyAutomationHours(hours)');
  const end = clientCode.indexOf('function catchUpAutomation()', start);
  assert.ok(start >= 0 && end > start, 'automation cycle exists');
  const automation = clientCode.slice(start, end);
  for (const id of ['mill','bakery','farm','cheese']) assert.ok(automation.includes("enterpriseRecordProduction('" + id + "'"), 'daily production missing for ' + id);
});


test('resetting an authenticated game explicitly confirms cloud progress replacement', () => {
  const start = clientCode.indexOf('function resetSave()');
  const end = clientCode.indexOf('// Easter egg:', start);
  assert.ok(start >= 0 && end > start, 'reset function exists');
  const reset = clientCode.slice(start, end);
  assert.match(reset, /const resetCloud=!!onlineUser/);
  assert.match(reset, /if\(resetCloud&&!confirm\(/);
  assert.match(reset, /cloudSave\(true\)/);
  assert.match(reset, /if\(cloudConflict\).*?В облаке осталась прежняя копия/s);
});


test('capacity checks allow recipes that reduce or preserve warehouse occupancy', () => {
  const guardStart = clientCode.indexOf('function roomActionBlockReason(act){');
  const guardEnd = clientCode.indexOf('function renderRoomActionPanel()', guardStart);
  const guard = clientCode.slice(guardStart, guardEnd);
  assert.match(guard, /if\(\['bakeBatch','bakeRye'\]\.includes\(act\)&&enterpriseRoom\('bakery'\)<1\)/);
  assert.doesNotMatch(guard, /enterpriseRoom\('cheese'\)<1/);
  assert.doesNotMatch(guard, /bakeSweet.*enterpriseRoom\('bakery'\)/);
  assert.match(guard, /if\(act==='trade'&&enterpriseRoom\('mill'\)<1\)/);
  const actionStart = clientCode.indexOf('function action(a){');
  const actionEnd = clientCode.indexOf('function info(title,html)', actionStart);
  const action = clientCode.slice(actionStart, actionEnd);
  const cheeseStart = action.indexOf("case'makeCheese':");
  const cheeseEnd = action.indexOf("case'sellCheese':", cheeseStart);
  assert.ok(cheeseStart >= 0 && cheeseEnd > cheeseStart, 'cheese recipe branch exists');
  assert.equal(action.slice(cheeseStart, cheeseEnd).includes("enterpriseRoom('cheese')<1"), false);
  const tradeStart = action.indexOf("case'trade':");
  const tradeEnd = action.indexOf("case'study':", tradeStart);
  assert.ok(tradeStart >= 0 && tradeEnd > tradeStart, 'trade branch exists');
  assert.ok(action.slice(tradeStart, tradeEnd).includes("enterpriseRoom('mill')<1"), 'mill trade must respect warehouse capacity');
});
 
test('malformed session cookies are treated as unauthenticated instead of crashing requests', () => {
  const start = worker.indexOf('function readCookie(request, name) {');
  const end = worker.indexOf('\nfunction b64url', start);
  assert.ok(start >= 0 && end > start, 'session cookie parser exists');
  const readCookie = new Function(worker.slice(start, end) + '; return readCookie;')();
  const request = value => ({ headers: { get: () => value } });
  assert.equal(readCookie(request('hlebograd_session=%E0%A4%A'), 'hlebograd_session'), '');
  assert.equal(readCookie(request('other=ok; hlebograd_session=token%2Fvalue'), 'hlebograd_session'), 'token/value');
  assert.equal(readCookie(request('other=ok'), 'hlebograd_session'), '');
});
 
test('supply-chain readiness uses stock physically available at each recipient', () => {
  const start = clientCode.indexOf('function renderSupplyChains(){');
  const end = clientCode.indexOf('function ensureWholesaleDay()', start);
  assert.ok(start >= 0 && end > start, 'supply-chain renderer exists');
  const renderer = clientCode.slice(start, end);
  assert.match(renderer, /resource:'Мука',stock:warehouseStock\('bakery','flour'\)/);
  assert.match(renderer, /resource:'Молоко',stock:warehouseStock\('cheese','milk'\)/);
  assert.doesNotMatch(renderer, /resource:'Мука',stock:Math\.max\(0,Number\(s\.flour\)/);
  assert.doesNotMatch(renderer, /resource:'Молоко',stock:Math\.max\(0,Number\(s\.milk\)/);
});
