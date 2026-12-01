import {launch} from './browser.mjs';
const s = await launch({localState: {aethelgard_interface_style: 'fantasy'}}); const p = s.page; await p.setViewportSize({width: 390, height: 844});
const click = async re => p.evaluate(src => { const re = new RegExp(src, 'i'); const b = [...document.querySelectorAll('button')].find(x => x.offsetParent && re.test((x.textContent || '').trim())); if (b) { b.click(); return true; } return false; }, re.source);
await p.waitForTimeout(5000); await click(/^Пропустить$/); await p.waitForTimeout(1500);
console.log('hook:', await p.evaluate(() => document.querySelector('.ae-reg-hook')?.textContent));
await p.screenshot({path: 'sub-reg.png'});
await p.fill('input', 'Тест'); await click(/Начать путешествие/); await p.waitForTimeout(5000);
for (let i = 0; i < 6; i++) { await click(/^(Пропустить|Позже|Понятно|Далее|Закрыть)$/); await p.waitForTimeout(300); }
const g0 = await p.evaluate(() => window.__aethBridge.player.gold);
await p.evaluate(() => window.__aethOpen.sub()); await p.waitForTimeout(1500); await p.screenshot({path: 'sub-panel.png'});
await click(/Проверить и забрать|Забрать подарок/); await p.waitForTimeout(2000);
console.log('claim:', await p.evaluate(() => document.querySelector('.ae-panel')?.innerText.replace(/\s+/g, ' ').slice(0, 200)), '| gold', g0, '→', await p.evaluate(() => window.__aethBridge.player.gold), '| premium', s.world.tables.players[0]?.premium_until);
console.log('errors:', s.log.filter(l => /pageerror|\[error\]/.test(l)).slice(0, 3).join(' || ') || 'none');
await s.close(); process.exit(0);
