// Daily TikTok (docs/tiktok-daily.md): one topic, «text card → the feature in the game», then the call to play.
// Usage: node ttd.mjs → video/ttd/<clip>/ ; python3 ttd_build.py <out.mp4> <clip,clip,...>
import {launch} from './browser.mjs'; import fs from 'node:fs';
const OUT = 'video/ttd', ME = '437290420', KEY = 'aethelgard_save_v1_data_' + ME, PROMO = 'TT-DEKABR';
fs.mkdirSync(OUT, {recursive: true});
const VIEW = {viewport: {width: 432, height: 768}, deviceScaleFactor: 2.5};
const CSS = `.ae-pop,.ae-apk-hint,.ae-toast,.ae-path-pill{display:none!important}
.tt-card{position:fixed;inset:0;z-index:2147483600;display:flex;flex-direction:column;justify-content:center;padding:0 22px;background:linear-gradient(#0b080699,#0b0806d9 55%,#0b0806f2),url(/assets/story/courtyard.webp) center/cover;font-family:Georgia,serif}

.tt-card small{font:800 15px system-ui,sans-serif;letter-spacing:3px;color:#f0cf7a;margin-bottom:10px;animation:ttin .4s both}
.tt-card h1{font:900 44px/1.05 Georgia,serif;color:#ffe6a8;margin:0 0 26px;text-shadow:0 3px 0 #000,0 0 26px #000;animation:ttin .45s .1s both}
.tt-card .row{display:flex;gap:12px;align-items:flex-start;margin:11px 0;padding:15px 16px;border-radius:16px;background:#000b;border:2px solid #f0cf7a77;font:800 21px/1.25 system-ui,sans-serif;color:#fff3d6;animation:ttin .45s both}
.tt-card .row b{font-size:27px;line-height:1}.tt-card .row:nth-of-type(1){animation-delay:.45s}.tt-card .row:nth-of-type(2){animation-delay:.9s}.tt-card .row:nth-of-type(3){animation-delay:1.35s}
.tt-card .promo{margin-top:18px;padding:14px;border-radius:14px;background:linear-gradient(#f0cf7a,#c99a3c);color:#1d1408;text-align:center;font:900 30px system-ui,sans-serif;animation:ttin .45s 1.6s both}.tt-card .promo span{display:block;font-size:12px;font-weight:700;opacity:.8}
.tt-cap{position:fixed;left:0;right:0;top:0;z-index:2147483500;padding:12px 10px 16px;text-align:center;background:linear-gradient(#000d,#0000);font:900 21px/1.15 Georgia,serif;color:#fff3d0;text-shadow:0 2px 0 #000,0 0 14px #000;pointer-events:none}
.tt-cap span{display:block;font:800 12.5px system-ui,sans-serif;color:#ffd36a;margin-top:4px}
@keyframes ttin{from{opacity:0;transform:translateY(14px) scale(.96)}}`;

// fast screenshots while `work` runs (and `tail` ms more)
async function capture(p, name, work, tail = 0) {
  const dir = `${OUT}/${name}`; fs.rmSync(dir, {recursive: true, force: true}); fs.mkdirSync(dir, {recursive: true});
  const frames = []; let on = true; const t0 = Date.now();
  const loop = (async () => { while (on) { const f = `f${String(frames.length).padStart(4, '0')}.jpg`; await p.screenshot({path: `${dir}/${f}`, type: 'jpeg', quality: 86}); frames.push([f, Date.now() - t0]); } })();
  await work(); if (tail) await p.waitForTimeout(tail); on = false; await loop;
  let list = ''; for (let i = 0; i < frames.length; i++) list += `file '${frames[i][0]}'\nduration ${(((frames[i + 1]?.[1] ?? frames[i][1] + 60) - frames[i][1]) / 1000).toFixed(3)}\n`;
  fs.writeFileSync(`${dir}/list.txt`, list + `file '${frames.at(-1)[0]}'\n`);
  console.log(name, frames.length, 'frames,', (frames.at(-1)[1] / 1000).toFixed(1), 's');
}
const click = (p, re) => p.evaluate(src => { const re = new RegExp(src, 'i'); const b = [...document.querySelectorAll('button')].find(x => x.offsetParent && re.test((x.textContent || '').trim())); if (b) { b.click(); return true; } return false; }, re.source);
const cap = (p, t, sub) => p.evaluate(([t, sub]) => { document.querySelector('.tt-cap')?.remove(); const d = document.createElement('div'); d.className = 'tt-cap'; d.innerHTML = t + (sub ? `<span>${sub}</span>` : ''); document.body.append(d); }, [t, sub]);

const cardHtml = ([tag, title, rows]) => `<small>${tag}</small><h1>${title}</h1>${rows.map(([i, t]) => `<div class="row"><b>${i}</b><span>${t}</span></div>`).join('')}`;
const CARDS = {
  card1: ['ТЫ ПАЛ В БОЮ…', '⚔️ Боги вернули твою душу', [['🧙', 'Выбери один из 10 классов'], ['✍️', 'Дай герою имя'], ['⚡', 'Пройди путь от ранга D до SSS']]],
  card2: ['КАКОЙ КЛАСС ВЫБЕРЕШЬ?', '🟢🟡🔴 Подскажем сразу', [['🟢', 'Воин, рыцарь, паладин — легко начать'], ['🟡', 'Маг, некромант, друид — сила в навыках'], ['🔴', 'Ассасин — огромные криты, мало здоровья']]],
};
async function cards() {
  const s = await launch({localState: {aethelgard_interface_style: 'fantasy'}, pageOptions: VIEW}); const p = s.page;
  await p.waitForTimeout(4000); await p.addStyleTag({content: CSS});
  for (const [name, c] of Object.entries(CARDS)) await capture(p, name, async () => { await p.evaluate(html => { document.querySelector('.tt-card')?.remove(); const d = document.createElement('div'); d.className = 'tt-card'; d.innerHTML = html; document.body.append(d); }, cardHtml(c)); }, 3600);
  await capture(p, 'cta', async () => { await p.evaluate(PROMO => { document.querySelector('.tt-card')?.remove(); const d = document.createElement('div'); d.className = 'tt-card';
    d.innerHTML = `<small>ИГРАЙ ПРЯМО В TELEGRAM</small><h1>Aethelgard RPG</h1><div class="row"><b>🎮</b><span>@Aethelgardr_RPG_Bot</span></div><div class="promo"><span>Промокод на старт</span>🎁 ${PROMO}</div>`; document.body.append(d); }, PROMO); }, 4200);
  await s.close();
}
async function create() {
  const s = await launch({localState: {aethelgard_interface_style: 'fantasy'}, pageOptions: VIEW}); const p = s.page;
  await p.waitForTimeout(5000); await click(p, /^Пропустить$/); await p.waitForTimeout(2000); await p.addStyleTag({content: CSS});
  const pickCls = cls => p.evaluate(cls => [...document.querySelectorAll('.registration-screen button')].find(x => x.textContent.trim().startsWith(cls))?.click(), cls);
  const scroll = y => p.evaluate(y => document.querySelector('.registration-screen')?.scrollTo({top: y, behavior: 'smooth'}), y);
  await capture(p, 'create', async () => {
    await cap(p, '✍️ Имя и класс', 'герой готов за минуту'); await p.waitForTimeout(500);
    await p.click('.registration-screen input'); await p.keyboard.press('Control+A'); await p.keyboard.type('Арина', {delay: 110}); await p.evaluate(() => document.activeElement?.blur());
    for (const c of ['Некромант', 'Паладин', 'Маг']) { await pickCls(c); await p.waitForTimeout(1000); }
  });
  await capture(p, 'classes', async () => {
    await cap(p, '🟢🟡🔴 Сложность каждого класса', 'видно сразу'); await scroll(330); await p.waitForTimeout(1400);
    for (const c of ['Воин', 'Ассасин', 'Друид', 'Некромант']) { await pickCls(c); await p.waitForTimeout(900); }
    await scroll(560); await p.waitForTimeout(1300);
  });
  await s.close();
}
const which = process.argv[2] || 'all';
for (const [k, fn] of Object.entries({cards, create})) if (which === 'all' || which.split(',').includes(k)) { try { await fn(); } catch (e) { console.log(k, 'failed', e.stack); } }
process.exit(0);
