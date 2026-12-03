import {launch} from './browser.mjs'; import fs from 'node:fs';
const style = process.argv[2] || 'fantasy', ME = '437290420', KEY = 'aethelgard_save_v1_data_' + ME; const ls = JSON.parse(fs.readFileSync('ls.json')); const save = JSON.parse(ls[KEY]);
const gear = (id, name, type, rarity, lvl, up) => ({id, templateId: 'tpl_' + id, name, type, rarity, level: lvl, upgradeLevel: up, stats: {attack: 40}, icon: '⚔️', sellPrice: 60, disassembleYield: {}, stackCount: 1});
Object.assign(save.player, {level: 20, worldPlace: 'settlement', royalBriefingStep: 99}); delete save.player.firstJourney;
save.player.inventory = [...(save.player.inventory || []), gear('sw1', 'Клинок Зари', 'weapon', 'epic', 18, 5), gear('hm1', 'Шлем Стража', 'helmet', 'rare', 15, 0)];
ls[KEY] = JSON.stringify(save); ls.aethelgard_interface_style = style; ls['aeth_daily_seen_' + ME] = new Date().toISOString().slice(0, 10);
const s = await launch({localState: ls, setupWorld: w => { Object.assign(w, JSON.parse(fs.readFileSync('world-after-reg.json'))); Object.assign(w.tables.players.find(p => String(p.telegram_id) === ME), {level: 20, character_name: 'Артур'});
  (w.tables.market_listings ||= []).push({id: 'l1', seller_telegram_id: '555', item_json: {templateId: 'tpl_sw1', upgradeLevel: 5, name: 'Клинок Зари'}, quantity: 1, price_gold: 4200, status: 'active'}, {id: 'l2', seller_telegram_id: '556', item_json: {templateId: 'tpl_sw1', upgradeLevel: 5}, quantity: 1, price_gold: 3800, status: 'active'}); }});
const p = s.page; await p.setViewportSize({width: 390, height: 844}); p.on('dialog', d => d.accept()); await p.waitForTimeout(7000);
for (let k = 0; k < 3; k++) { await p.evaluate(() => { document.querySelectorAll('.ae-story button').forEach(b => b.click()); document.querySelector('.ae-x')?.click(); for (const t of ['Позже', 'В бой, герой!', 'Понятно', 'Закрыть']) [...document.querySelectorAll('button')].find(b => b.textContent.trim() === t)?.click(); }); await p.waitForTimeout(400); }
await p.evaluate(() => [...document.querySelectorAll('nav button, nav a')].find(b => /Поселение/.test(b.textContent))?.click()); await p.waitForTimeout(1200);
console.log('places:', await p.evaluate(() => [...document.querySelectorAll('[data-settlement-place]')].map(e => e.dataset.settlementPlace).join(',')));
await p.evaluate(() => (document.querySelector('[data-settlement-place="market"]') || [...document.querySelectorAll('[data-settlement-place]')].find(e => /Рынок|Торгов/.test(e.textContent)))?.click()); await p.waitForTimeout(2500);
await p.evaluate(() => [...document.querySelectorAll('.ae-story button')].forEach(b => b.click()));
for (const name of ['Клинок Зари', 'Шлем Стража']) {
  await p.evaluate(() => [...document.querySelectorAll('button')].find(b => /Выставить вещь из сумки/.test(b.textContent))?.click()); await p.waitForTimeout(1200);
  console.log('list:', await p.evaluate(() => document.querySelector('.ae-panel')?.innerText.replace(/\s+/g, ' ').slice(0, 300)));
  await p.evaluate(() => document.querySelector('.ae-equip-row')?.click()); await p.waitForTimeout(3500);
  console.log('dbg', await p.evaluate(() => ({toast: document.querySelector('.ae-toast')?.textContent, btns: [...document.querySelectorAll('main button')].map(b => b.textContent.trim().slice(0, 25)).filter(t => /Продать|Выстав/.test(t)), panel: document.querySelector('.ae-panel h2')?.textContent})), s.calls.filter(c => /deposit/.test(c.path)).map(c => c.status + c.body).slice(-1));
  console.log(name, '→', JSON.stringify(await p.evaluate(() => { const d = document.querySelector('[role=dialog][aria-label="Выставить на рынок"]'); if (!d) return 'no dialog'; const sel = d.querySelector('select'); const nums = [...d.querySelectorAll('input[type=number]')];
    return {item: sel?.selectedOptions[0]?.textContent, qty: nums[0]?.value, price: nums[1]?.value, hint: d.querySelector('[data-ae-price-hint]')?.innerText}; })));
  await p.screenshot({path: `sell-${style}-${name[0]}.png`});
  await p.evaluate(() => document.querySelector('[aria-label="Закрыть продажу"]')?.click()); await p.waitForTimeout(800);
}
console.log('errors:', s.log.filter(l => /pageerror|\[error\]/.test(l)).slice(0, 3).join(' || ') || 'none');
await s.close(); process.exit(0);
