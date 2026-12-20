import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../public/index.html', import.meta.url), 'utf8');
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

test('all online sale events use the persistent queue', () => {
  assert.match(clientCode, /function enqueueLeaderboardSale\(\)/);
  assert.equal((clientCode.match(/api\(['"]\/score['"]/g) || []).length, 1, 'only the queue sender should call the score endpoint');
  assert.ok((clientCode.match(/enqueueLeaderboardSale\(\)/g) || []).length >= 5, 'manual and automatic sale paths should use the queue');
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
  assert.ok(html.includes('/game.js?v=0.35.0'));
  assert.ok(html.includes('/styles.css?v=0.35.0'));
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

test('cloud restore preserves the larger pending leaderboard queue', () => {
  assert.match(clientCode, /const cloudPending=Math\.max\(0,Number\(cloud\.pendingScoreSales\)\|\|0\)/);
  assert.match(clientCode, /const pending=Math\.max\(localPending,cloudPending\)/);
});

test('leaderboard retry timer is cleared before a manual queue flush', () => {
  assert.match(clientCode, /if\(scoreQueueTimer\)\{clearTimeout\(scoreQueueTimer\);scoreQueueTimer=null\}/);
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

test('leaderboard increments are atomic and protected by a per-IP rate limit', () => {
  const scoreStart=worker.indexOf("if (path === '/api/score'");
  const scoreEnd=worker.indexOf("if (path === '/api/save' && request.method === 'GET')",scoreStart);
  const scoreRoute=worker.slice(scoreStart,scoreEnd);
  assert.match(scoreRoute, /rateLimited\(request, env, 'score-ip', 80, 60 \* 1000\)/);
  assert.match(scoreRoute, /ON CONFLICT\(user_id\) DO UPDATE SET/);
  assert.match(scoreRoute, /WHERE excluded\.updated_at - scores\.updated_at >= 2500/);
  assert.match(scoreRoute, /RETURNING CAST\(score AS TEXT\) AS score/);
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


test('bread leaderboard counts every sale transaction consistently', () => {
  const orderStart=clientCode.indexOf("case'order':if(");
  const orderEnd=clientCode.indexOf("break;",orderStart);
  assert.ok(orderStart>=0 && clientCode.slice(orderStart,orderEnd).includes('enqueueLeaderboardSale()'));
  const wholesaleStart=clientCode.indexOf('function fulfillWholesale(');
  const wholesaleEnd=clientCode.indexOf('const freightRoutes=',wholesaleStart);
  assert.match(clientCode.slice(wholesaleStart,wholesaleEnd), /if\(id==='bread'\)\{[^}]*enqueueLeaderboardSale\(\)/);
  assert.match(clientCode, /Учтено сделок:/);
  assert.match(clientCode, /Сделок в рейтинге:/);
});


test('room movement is adjacent, rate-limited and blocked by server-side walls', () => {
  assert.match(worker, /ROOM_WALLS/);
  assert.match(worker, /Math\.abs\(x - p\.x\) \+ Math\.abs\(y - p\.y\) !== 1/);
  assert.match(worker, /now - Number\(p\.lastMoveAt \|\| 0\) < 85/);
  assert.match(worker, /sameAccountRecentlySent/);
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
