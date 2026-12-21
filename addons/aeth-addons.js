import {installJourney} from "./journey-v5.js";
// Aethelgard add-ons: item merging, friends & private messages, co-op dungeons, wiki,
// story scenes for first visits, extra UI/combat sounds. Plain DOM, no build step.
// Talks to the game through window.__aethBridge (set by the game provider on every render).
(() => {
  if (window.__aethAddons) return;
  window.__aethAddons = true;
  const B = () => window.__aethBridge || null;
  const me = () => B()?.player || null;
  const uid = () => String(me()?.userId || '');
  // ---------- interface size: the whole game scaled down (setting kept on the device) ----------
  const UI_SCALES = [['big', 'Как раньше', 1], ['x1', '×1 Обычный', 0.92], ['x2', '×2 Компактный', 0.84], ['x3', '×3 Мини', 0.76]];
  const uiScale = () => { const k = localStorage.getItem('aeth_ui_scale') || 'x1'; return (UI_SCALES.find(x => x[0] === k) || UI_SCALES[1])[2]; };
  // Phones: the viewport tag renders the page wider and scales it down — the browser shrinks everything at once
  // (fixed bars, full-height screens, dialogs), so the game still fills the screen. Where the tag is ignored
  // (Telegram Desktop, some WebViews) the page falls back to CSS zoom with fixes for full-height parts.
  const BASE_VIEWPORT = 'width=device-width, initial-scale=1.0, viewport-fit=cover';
  let scaleMode = null, scaleBase = 0;
  const pageZoom = () => scaleMode === 'zoom' ? uiScale() : 1; // CSS zoom factor between screen and page pixels
  const deviceWidth = () => Math.round((window.visualViewport?.width || innerWidth) * (window.visualViewport?.scale || 1));
  function useZoom(z) {
    const root = document.documentElement; scaleMode = z === 1 ? null : 'zoom';
    root.style.zoom = z === 1 ? '' : String(z); root.style.setProperty('--ae-zoom', String(z)); root.classList.toggle('ae-zoomed', z !== 1);
  }
  function applyUiScale(force) {
    const z = uiScale(), meta = document.querySelector('meta[name=viewport]'), root = document.documentElement;
    root.classList.toggle('ae-scaled', z !== 1); root.style.setProperty('--ae-scale', String(z));
    if (scaleMode === 'zoom' && !force) return useZoom(z); // the viewport tag was already found not to work here
    useZoom(1);
    const base = deviceWidth();
    if (z === 1 || !meta || !matchMedia('(pointer: coarse)').matches || base < 200) { meta?.setAttribute('content', BASE_VIEWPORT); scaleBase = 0; if (z !== 1) useZoom(z); return; }
    scaleBase = base; scaleMode = 'meta';
    meta.setAttribute('content', `width=${Math.round(base / z)}, initial-scale=${z}, minimum-scale=${z}, maximum-scale=${z}, user-scalable=no, viewport-fit=cover`);
    setTimeout(() => { // did the browser honour it? the page should now be base / z pixels wide
      if (scaleMode === 'meta' && Math.abs(document.documentElement.clientWidth - base / z) > 12) { meta.setAttribute('content', BASE_VIEWPORT); useZoom(z); }
    }, 400);
  }
  applyUiScale();
  addEventListener('orientationchange', () => setTimeout(() => { if (scaleMode === 'meta' && Math.abs(deviceWidth() - scaleBase) > 20) applyUiScale(); }, 500));

  // ---------- helpers ----------
  const h = (tag, attrs = {}, ...kids) => {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v == null || v === false) continue;
      if (k === 'class') el.className = v;
      else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'html') el.innerHTML = v;
      else el.setAttribute(k, v === true ? '' : v);
    }
    for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
    return el;
  };
  const cleanError = e => String(e?.message || e || 'Ошибка').replace(/ \(HTTP \d+\)$/, '');
  // The hero's real combat stats (gear, attributes, talents, pet) as the game computes them.
  const STATS_PATHS = /^\/api\/(horde\/start|duel\/start|coop\/create|coop\/join|ae-clanx\/raid\/start)$/;
  function heroStatsPayload() {
    const s = B()?.stats; if (!s || !(s.maxHp > 0)) return null;
    const pet = me()?.activePet;
    return {paragon: Number(me()?.paragon) || 0, mining: Number(me()?.miningLevel) || 1, alchemy: Number(me()?.alchemyLevel) || 1, pet: pet ? {id: pet.id, name: pet.name, level: pet.level || 1, rarity: pet.rarity, hungry: !!pet.aeHungry} : null, maxHp: s.maxHp, attack: s.attack, magicAttack: s.magicAttack, defense: s.defense, magicDefense: s.magicDefense, critChance: s.critChance, critDamage: s.critDamage, evasion: s.evasion, vampirism: s.vampirism, armorPenetration: s.armorPenetration, hpRegen: s.hpRegen, mpRegen: s.mpRegen, maxMp: s.maxMp, kit: heroKit()};
  }
  // The hero's skills with the same math as the main combat: skill rank (level + main attribute) and the talent tree.
  const MAIN_ATTR = {warrior: 'strength', berserker: 'strength', knight: 'vitality', rogue: 'agility', assassin: 'agility', archer: 'agility', hunter: 'agility', mage: 'intelligence', necromancer: 'intelligence', paladin: 'spirit', druid: 'spirit'};
  function talentBonuses(talents) {
    const t = {};
    for (const n of talents || []) if (n.currentRank) for (const e of [n.effect, ...(n.effects || [])]) { if (!e?.stat) continue;
      const v = n.branch === 'mastery' ? e.valuePerRank * (1 - Math.exp(-n.currentRank / 100)) : e.valuePerRank * n.currentRank; t[e.stat] = (t[e.stat] || 0) + v; }
    return t;
  }
  function skillRank(p) { const a = p.attributes?.[MAIN_ATTR[p.classId]] || 0; return p.level >= 70 && a >= 250 ? 4 : p.level >= 40 && a >= 150 ? 3 : p.level >= 20 && a >= 80 ? 2 : 1; }
  function heroKit(p = me()) {
    if (!p?.skills) return null;
    const t = talentBonuses(p.talents), rank = skillRank(p), RM = [1, 1.12, 1.25, 1.4];
    const skills = p.skills.filter(k => (k.levelReq || 1) <= (p.level || 1)).map(k => {
      const r = String(k.id).startsWith('asc_') ? 1 : rank, inf = k.inflicts;
      return {id: k.id, name: k.name, icon: k.icon, desc: k.description || '', levelReq: k.levelReq || 1, type: k.damageType,
        mana: Math.max(0, Math.ceil((k.manaCost || 0) * 2.5 * (1 - (t.manaCostReduction || 0) / 100))),  // skills cost ×2.5 mana everywhere (same as the main fight)
        mult: (k.damageMultiplier || 0) * RM[r - 1] * (1 + (t.skillDamage || 0) / 100), heal: (k.healMultiplier || 0),
        comboFrom: k.comboFrom || null, comboAlt: k.comboAlt || [], comboMult: k.comboMultiplier || 1.25, armorBreak: (k.armorBreak || 0) / 100, execT: k.executeThreshold || 0, execM: k.executeMultiplier || 1.5,
        inflicts: inf ? {type: inf.type, chance: Math.min(1, (inf.chance ?? 1) * (1 + (t.effectChance || 0) / 100)), duration: (inf.duration || 1) + (t.effectDuration || 0) + (['shield', 'fury', 'fortify', 'haste'].includes(inf.type) ? (t.buffDuration || 0) : 0),
          power: (inf.power || 0) * (inf.type === 'vulnerability' ? 1 + (t.vulnerabilityPower || 0) / 100 : 1)} : null};
    });
    const keep = ['alternatingDamage', 'executeDamage', 'afflictedDamage', 'offensiveStance', 'defensiveStance', 'skillManaReturn', 'critMana', 'shieldPower', 'defendHeal', 'blockMana', 'killRecovery', 'lowHpReduction', 'dotPower', 'healPower'];
    for (const it of Object.values(p.equipped || {})) if (it?.stats) for (const k of ['bleedChance', 'poisonChance', 'burnChance']) if (it.stats[k]) t[k] = (t[k] || 0) + Number(it.stats[k]);
    keep.push('bleedChance', 'poisonChance', 'burnChance');
    return {skills, talents: Object.fromEntries(keep.filter(k => t[k]).map(k => [k, Math.round(t[k] * 100) / 100]))};
  }
  // The game's own «Навыки» menu (same markup as the monster fight), shared by co-op, duels and the Horde.
  // Every skill costs mana only. combos: ids of skills that would trigger a combo right now.
  function skillMenu({mp, disabled, combos = [], onUse, onClose}) {
    const p = me(); if (!p?.skills?.length) return '';
    const kit = heroKit(p), cost = id => kit?.skills.find(k => k.id === id)?.mana ?? null, rank = ['I', 'II', 'III', 'IV'][skillRank(p) - 1];
    const tagRank = k => String(k.id).startsWith('asc_') ? `Ранг ${String(k.id).endsWith('_C') ? 'C' : p.ascension?.rank === 'SSS' ? 'SSS' : 'S'}` : rank;
    const rows = p.skills.map(k => {
      const locked = (p.level || 1) < (k.levelReq || 1), c = cost(k.id) ?? Math.ceil(k.manaCost || 0), enough = mp >= c, can = enough && !locked && !disabled, combo = combos.includes(k.id);
      return {k, locked, c, enough, can, combo};
    });
    if (isModern()) {
      return h('div', {class: 'bg-slate-900/95 border border-indigo-500/40 rounded-xl p-3 space-y-2 mt-2', 'data-ae-skill-menu': '1'},
        h('div', {class: 'flex items-center justify-between text-xs text-indigo-300 font-cinzel font-bold border-b border-slate-800 pb-1'}, h('span', {}, 'Выберите заклинание или навык'), h('button', {class: 'text-slate-400 hover:text-white', type: 'button', onclick: onClose}, '✕')),
        h('div', {class: 'grid grid-cols-1 gap-1.5'}, ...rows.map(({k, locked, c, enough, can, combo}) => h('button', {type: 'button', disabled: !can, 'data-combat-skill': k.id, onclick: () => can && onUse(k),
          class: 'p-2 rounded-lg border flex items-start gap-2 justify-between text-left transition-all ' + (can ? (combo ? 'bg-cyan-950/40 border-cyan-400 hover:border-cyan-200 active:scale-98 cursor-pointer' : 'bg-slate-950 border-indigo-900/60 hover:border-indigo-400 active:scale-98 cursor-pointer') : 'bg-slate-950/40 border-slate-800 text-slate-500 cursor-not-allowed')},
          h('div', {}, h('div', {class: 'text-xs font-bold text-slate-200 flex items-center gap-1.5'}, h('span', {}, k.icon || '✨'), h('span', {}, k.name), combo ? h('span', {class: 'text-[9px] text-cyan-300'}, '🔗 Связка') : '', h('span', {class: 'text-[9px] text-cyan-300'}, tagRank(k)),
              k.isUltimate ? h('span', {class: 'text-[9px] px-1 rounded bg-amber-950 text-amber-300 border border-amber-500 font-mono'}, 'УЛЬТ') : ''),
            h('div', {class: 'text-[10px] text-slate-400'}, k.description || ''), locked ? h('div', {class: 'text-[10px] text-rose-400 font-mono'}, `🔒 С уровня ${k.levelReq}`) : ''),
          h('div', {class: 'text-right shrink-0'}, h('span', {class: 'text-[10px] font-mono block ' + (enough ? 'text-indigo-300' : 'text-rose-400')}, `${c} MP`)))),
          h('div', {class: 'col-span-full text-[10px] text-slate-500 p-2'}, '🔒 Неизвестный классовый навык. Откроется при развитии героя.')));
    }
    return h('section', {id: 'combat-skills', 'aria-label': 'Выберите заклинание или навык', class: 'combat-ledger p-3 space-y-2 mt-2', 'data-ae-skill-menu': '1'},
      h('div', {class: 'combat-ledger-heading'}, h('span', {}, 'Выберите заклинание или навык'), h('button', {'aria-label': 'Закрыть список навыков', class: 'combat-ledger-close', type: 'button', onclick: onClose}, '×')),
      h('div', {class: 'combat-skill-ledger'}, ...rows.map(({k, locked, c, enough, can, combo}) => h('button', {type: 'button', 'data-combat-skill': k.id, disabled: !can, class: 'combat-skill-entry ' + (combo ? 'is-combo' : ''), onclick: () => can && onUse(k)},
        h('span', {class: 'combat-skill-copy'}, h('span', {class: 'combat-skill-heading'}, h('strong', {}, k.name), h('span', {class: 'combat-ink-tag'}, tagRank(k)), combo ? h('span', {class: 'combat-ink-tag'}, 'Связка') : '', k.isUltimate ? h('span', {class: 'combat-ink-tag'}, 'УЛЬТ') : ''),
          h('span', {class: 'combat-skill-description'}, k.description || ''), locked ? h('span', {class: 'combat-unavailable'}, `Доступно с уровня ${k.levelReq}`) : ''),
        h('span', {class: 'combat-mana-cost ' + (enough ? '' : 'combat-unavailable')}, `${c} MP`))),
        h('p', {class: 'combat-ledger-note'}, 'Неизвестный классовый навык откроется при развитии героя.')));
  }
  const extendedClaims=new Set(['/api/ae-clanx/goal/claim','/api/ae-clanx/chest','/api/ae-clanx/raid/claim','/api/ae-clanx/fort/hunt/claim','/api/ae-clanx/wild/claim','/api/ae-clanx/wild/collect','/api/quests/special/claim','/api/ae-season/claim','/api/ae-mentor/claim']);
  async function api(path, method = 'GET', body) {
    if(method==='POST'&&extendedClaims.has(path))body={...(body||{}),receiptHero:receiptHero()};
    const b = B(); if (!b) throw new Error('Игра ещё загружается.');
    if (body?.receiptHero && path!=="/api/ae-receipts") checkedHero = "";
    if (method !== "GET" && STATS_PATHS.test(path)) { const st = heroStatsPayload(); if (st) body = {...(body || {}), stats: st}; }
    return b.api(path, method === 'GET' ? {} : {method, body: JSON.stringify(body || {})});
  }
  // Keep the server copy fresh so duel opponents fight against your current gear too.
  let statsSent = '', statsSentAt = 0;
  setInterval(() => {
    try {
      const st = heroStatsPayload(), j = st && JSON.stringify(st);
      if (!j || j === statsSent || Date.now() - statsSentAt < 30e3 || document.documentElement.hasAttribute('data-in-combat')) return;
      statsSentAt = Date.now(); api('/api/ae-stats', 'POST', {stats: st}).then(() => { statsSent = j; }, () => {});
    } catch {}
  }, 10e3);
  const uuid4 = () => crypto.randomUUID();
  const fmt = n => Number(n || 0).toLocaleString('ru-RU');
  let toastTimer;
  function toast(text) {
    let t = document.querySelector('.ae-toast');
    if (!t) { t = h('div', {class: 'ae-toast', role: 'status'}); document.body.append(t); }
    t.textContent = text; t.classList.add('is-on'); clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('is-on'), 2600);
  }


  // ---------- icons instead of emoji in the add-ons' own UI: one atlas: the game's own icons and painted ones in the same style ----------
  // Emoji look different on every phone; these match the game. Only our own panels and buttons are touched,
  // never the game's React-managed DOM.
  const AE_ATLAS = {url: '/assets/ae-icons-v2.webp', cols: 6, rows: 9, icons: {"gold":[0,0],"silver":[1,0],"energy":[2,0],"attack":[3,0],"defend":[4,0],"hp":[5,0],"clan":[0,1],"crown":[1,1],"forge":[2,1],"arena":[3,1],"quest":[4,1],"map":[5,1],"hunt":[0,2],"potion":[1,2],"skill":[2,2],"monster":[3,2],"mine":[4,2],"inventory":[5,2],"settings":[0,3],"refresh":[1,3],"character":[2,3],"bestiary":[3,3],"compass":[4,3],"alchemy":[5,3],"market":[0,4],"stamina":[1,4],"crystal":[2,4],"coin":[3,4],"spark":[4,4],"key":[5,4],"badge":[0,5],"ore":[1,5],"herb":[2,5],"fang":[3,5],"bell":[4,5],"mail":[5,5],"gift":[0,6],"hammer":[1,6],"blade":[2,6],"zoom":[3,6],"paw":[4,6],"ticket":[5,6],"megaphone":[0,7],"news":[1,7],"coop":[2,7],"friends":[3,7],"book":[4,7],"chat":[5,7],"trophy":[0,8],"moon":[1,8],"calendar":[2,8]}};
  const AE_LINE = { // 24×24 line icons for what the atlas has no picture of, painted in the text colour through a CSS mask
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
  };
  const AE_EMOJI = {'🪙': 'gold', '🥈': 'silver', '⚡': 'energy', '⚔': 'attack', '🛡': 'defend', '❤': 'hp', '👑': 'crown', '💎': 'crystal', '💰': 'market', '⚒': 'forge',
    '🏟': 'arena', '📜': 'quest', '🗺': 'map', '🎯': 'hunt', '🧪': 'potion', '✨': 'skill', '👹': 'monster', '⛏': 'mine', '🎒': 'inventory', '⚙': 'settings', '🔄': 'refresh',
    '👤': 'character', '📖': 'bestiary', '🧭': 'compass', '⚗': 'alchemy', '✦': 'spark', '🔑': 'key',
    '🔔': 'bell', '✉': 'mail', '📨': 'mail', '🎁': 'gift', '🔨': 'hammer', '🗡': 'blade', '🔍': 'zoom', '🐾': 'paw', '🎟': 'ticket', '📢': 'megaphone', '📣': 'megaphone',
    '📰': 'news', '🤝': 'coop', '👥': 'friends', '📚': 'book', '💬': 'chat', '🏆': 'trophy', '📦': 'inventory', '➕': 'plus', '🌕': 'moon', '🗓': 'calendar', '📅': 'calendar'};
  const AE_EMOJI_RE = new RegExp('(' + Object.keys(AE_EMOJI).map(e => e.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|') + ')️?', 'g');
  const aeIcon = name => { const el = document.createElement('i'); el.className = 'ae-ic'; el.dataset.i = name; el.setAttribute('aria-hidden', 'true'); return el; };
  (() => { // the CSS for every icon, generated once
    const a = AE_ATLAS, rules = [`.ae-ic{display:inline-block;width:1.25em;height:1.25em;vertical-align:-.28em;flex:none;background:url(${a.url}) no-repeat;background-size:${a.cols * 100}% ${a.rows * 100}%}`];
    for (const [n, [c, r]] of Object.entries(a.icons)) rules.push(`.ae-ic[data-i="${n}"]{background-position:${a.cols > 1 ? c / (a.cols - 1) * 100 : 0}% ${a.rows > 1 ? r / (a.rows - 1) * 100 : 0}%}`);
    for (const [n, svg] of Object.entries(AE_LINE)) { const url = `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="#000" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${svg}</svg>`)}")`;
      rules.push(`.ae-ic[data-i="${n}"]{background:currentColor;-webkit-mask:${url} center/88% no-repeat;mask:${url} center/88% no-repeat}`); }
    rules.push('.ae-fx-canvas{position:fixed;inset:0;width:100vw;height:100vh;pointer-events:none;z-index:2147482000}.ae-fx-flash{position:fixed;inset:0;pointer-events:none;z-index:2147481999;transition:opacity .38s ease-out}@keyframes aeShake{0%,100%{transform:translate(0,0)}20%{transform:translate(-5px,2px)}40%{transform:translate(4px,-3px)}60%{transform:translate(-3px,1px)}80%{transform:translate(2px,-1px)}}@keyframes aeShakeBig{0%,100%{transform:translate(0,0)}15%{transform:translate(-11px,4px)}30%{transform:translate(9px,-6px)}45%{transform:translate(-7px,3px)}60%{transform:translate(5px,-2px)}80%{transform:translate(-2px,1px)}}.ae-fx-shake{animation:aeShake .32s ease-out}.ae-fx-shake-big{animation:aeShakeBig .42s ease-out}@keyframes aeFlinch{0%{transform:translateX(0);filter:none}30%{transform:translateX(9px) scale(.985);filter:brightness(1.8) sepia(1) hue-rotate(-40deg) saturate(4)}100%{transform:translateX(0);filter:none}}.ae-fx-flinch{animation:aeFlinch .24s ease-out}@keyframes aeRage{0%,100%{filter:drop-shadow(0 0 6px rgba(255,40,20,.7)) saturate(1.2)}50%{filter:drop-shadow(0 0 18px rgba(255,70,20,.95)) saturate(1.5) brightness(1.08)}}.ae-fx-rage{animation:aeRage 1.1s ease-in-out infinite}@keyframes aeDissolve{0%{opacity:1;filter:none}60%{opacity:.4;filter:brightness(2) sepia(1) saturate(3) blur(1px)}100%{opacity:0;filter:brightness(3) blur(3px);transform:translateY(-8px) scale(.96)}}.ae-fx-dissolve{animation:aeDissolve 1.4s ease-in forwards}.ae-relink{position:fixed;inset:0;z-index:2147483000;background:rgba(5,7,6,.86);display:flex;align-items:center;justify-content:center;padding:20px}.ae-relink-card{max-width:380px;width:100%;background:#141a17;border:1px solid #a58a4f;border-radius:16px;padding:18px;color:#f1ead8;display:flex;flex-direction:column;gap:8px;text-align:center}.ae-relink-card h2{margin:0;color:#ffe6a8;font:800 20px Georgia,serif}.ae-relink-card p{margin:0 0 6px;font-size:13.5px;line-height:1.45}.ae-apk-list{margin:6px 0 0;padding-left:18px;font-size:13px;line-height:1.45}.ae-apk-list li{margin:3px 0}.ae-gem-img{width:40px;height:40px;object-fit:contain;flex:none}.ae-gem-chip-img{width:1.4em;height:1.4em;object-fit:contain;vertical-align:-.35em}.ae-entry-icon .ae-ic,.ae-pop-i .ae-ic,.ae-inbox-i .ae-ic,.ae-gem-i .ae-ic{width:1.15em;height:1.15em;vertical-align:-.2em}.ae-head h2 .ae-ic{margin-right:.15em}');
    document.head.append(h('style', {}, rules.join('\n')));
  })();
  const AE_IC_SCOPE = '.ae-backdrop, .ae-toast, .ae-pop, .ae-bv, .ae-bag-merge, .ae-coop-card, .ae-market-one, .ae-entry, .ae-2h-note, .ae-2h-btn, .ae-story, .ae-chat-item, .ae-float, .ae-premium, .ae-weekend, .ae-quick-btn, .ae-exp-ready, .ae-forge-up, .ae-pill-btn, .ae-place-badge';
  function iconize(root) {
    if (!root || root.nodeType !== 1 || !AE_EMOJI_RE.test(root.textContent || '')) return; AE_EMOJI_RE.lastIndex = 0;
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {acceptNode: t => { const p = t.parentElement; if (!p || p.closest('input, textarea, select, option, [contenteditable], .ae-ic, [data-ae-noic]')) return NodeFilter.FILTER_REJECT;
      AE_EMOJI_RE.lastIndex = 0; return AE_EMOJI_RE.test(t.data) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP; }});
    const hits = []; for (let t; (t = walker.nextNode());) hits.push(t);
    for (const t of hits) { const frag = document.createDocumentFragment(); let last = 0; AE_EMOJI_RE.lastIndex = 0;
      for (let m; (m = AE_EMOJI_RE.exec(t.data));) { if (m.index > last) frag.append(t.data.slice(last, m.index)); frag.append(aeIcon(AE_EMOJI[m[1]])); last = m.index + m[0].length; }
      if (last < t.data.length) frag.append(t.data.slice(last)); t.replaceWith(frag); }
  }
  let icQueue = new Set(), icRaf = 0;
  new MutationObserver(list => {
    for (const m of list) { const el = m.target.nodeType === 1 ? m.target : m.target.parentElement; if (!el) continue;
      const scope = el.closest(AE_IC_SCOPE) || [...m.addedNodes].find(n => n.nodeType === 1 && n.matches?.(AE_IC_SCOPE)); if (scope) icQueue.add(scope); }
    if (icQueue.size && !icRaf) icRaf = requestAnimationFrame(() => { icRaf = 0; const q = icQueue; icQueue = new Set(); for (const r of q) try { iconize(r); } catch {} });
  }).observe(document.documentElement, {childList: true, subtree: true});
  // ---------- panel ----------
  let openPanelState = null;
  function openPanel(title, render, {onClose, cls} = {}) {
    closePanel(); try { logVisit('Окно: ' + title); } catch {}
    const body = h('div', {class: 'ae-body'});
    const close = h('button', {class: 'ae-x', 'aria-label': 'Закрыть', onclick: () => closePanel()}, '×');
    const root = h('div', {class: 'ae-backdrop', onclick: e => { if (e.target === root) closePanel(); }},
      h('section', {class: 'ae-panel' + (cls ? ' ' + cls : ''), role: 'dialog', 'aria-label': title}, h('header', {class: 'ae-head'}, h('h2', {}, title), close), body));
    document.body.append(root);
    const state = {root, body, timers: [], onClose, rerender: () => { const y = body.scrollTop; body.replaceChildren(); render(body, state); body.scrollTop = y; }};
    openPanelState = state; state.rerender(); sfx.play('whoosh');
    return state;
  }
  function closePanel() {
    const s = openPanelState; if (!s) return;
    s.timers.forEach(clearInterval); s.onClose?.(); s.root.remove(); openPanelState = null;
    if (document.querySelector('[data-ae-clan-today]')) loadClanX(true).then(() => { try { paintClanToday(); } catch {} });
  }
  addEventListener('keydown', e => { if (e.key === 'Escape') closePanel(); });
  document.addEventListener('click', e => { if (openPanelState && document.querySelector('.ae-battle-backdrop') && e.target.closest?.('nav.game-nav')) closePanel(); }, true);

  // ---------- 1. item merging ----------
  const NON_GEAR = new Set(['material', 'ore', 'potion', 'consumable', 'fish', 'food', 'gem', 'scroll', 'resource', 'bait', 'tool', 'pickaxe', 'key', 'quest']);
  const RARITY_RU = {common: 'обычный', uncommon: 'необычный', rare: 'редкий', epic: 'эпический', legendary: 'легендарный', mythic: 'мифический'};
  const RARITY = {common: 1, uncommon: 1.5, rare: 2, epic: 3, legendary: 4, mythic: 5};
  const MAX_ASC = 5, ASC_STEP = 0.1;
  const isGear = i => i && !NON_GEAR.has(i.type) && i.stats && Object.keys(i.stats).length > 0;
  const ascOf = i => Math.max(0, Math.min(MAX_ASC, Number(i.ascension) || 0));
  const baseName = i => String(i.name || '').replace(/\s★\d$/, '');
  const mergeCost = i => Math.round(150 * (ascOf(i) + 1) * (RARITY[i.rarity] || 1) * Math.max(1, Number(i.level) || 1) ** 0.5);
  const free = i => !i.isEquipped && !i.isLocked && !i.boundToClan;
  const mergeKey = i => [baseName(i).toLocaleLowerCase(), i.rarity, i.type, ascOf(i), i.twoHanded ? '2h' : ''].join('|');
  const rank = i => (Number(i.level) || 0) * 1000 + (Number(i.upgradeLevel) || 0);
  // Worn items never merge — including server-held ones, which carry no isEquipped flag (the slot lives on the hero).
  const wornIds = p => new Set(Object.values(p?.equipped || {}).filter(Boolean).map(e => e.id));
  function mergeGroups(p) {
    const groups = new Map(), worn = wornIds(p);
    for (const i of p.inventory || []) {
      if (!isGear(i) || !free(i) || worn.has(i.id) || i.equippedSlot || i.equipped_slot || ascOf(i) >= MAX_ASC) continue;
      const key = mergeKey(i);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(i);
    }
    return [...groups.values()].map(g => g.sort((x, y) => rank(y) - rank(x))).filter(g => g.reduce((n, i) => n + (i.stackCount || 1), 0) >= 2)
      .sort((a, b) => (RARITY[b[0].rarity] || 0) - (RARITY[a[0].rarity] || 0) || (b[0].level || 0) - (a[0].level || 0));
  }
  const mergeCount = p => p ? mergeGroups(p).length : 0;
  function mergedItem(base, donor) {
    const asc = ascOf(base) + 1, baseStats = base.baseStats || {...base.stats};
    const stats = Object.fromEntries(Object.entries(baseStats).map(([k, v]) => [k, typeof v !== 'number' ? v : Number.isInteger(v) && Math.abs(v) >= 10 ? Math.round(v * (1 + ASC_STEP * asc)) : Math.round(v * (1 + ASC_STEP * asc) * 10) / 10]));
    return {...base, stackCount: 1, ascension: asc, baseStats, stats, name: baseName(base) + ' ★' + asc,
      level: Math.max(Number(base.level) || 1, Number(donor.level) || 1),
      upgradeLevel: Math.max(Number(base.upgradeLevel) || 0, Number(donor.upgradeLevel) || 0), sellPrice: Math.round((Number(base.sellPrice) || 10) * 1.5)};
  }
  // Server-registered items are first released from the server registry, then handled as bag items.
  async function claimFromServer(item) {
    await api('/api/items/' + encodeURIComponent(item.id) + '/dispose', 'POST', {action: 'disassemble'});
    return {...item, id: 'srv_' + item.id, serverOwned: false, marketTradable: undefined, isEquipped: false, slot: undefined};
  }
  // Ids consumed by merges; any stale copy that a late inventory sync brings back is removed.
  const goneKey = () => 'aeth_merge_gone_' + uid();
  const goneIds = () => { try { return new Set(JSON.parse(localStorage.getItem(goneKey()) || '[]')); } catch { return new Set(); } };
  function rememberGone(ids) { const g = goneIds(); ids.forEach(x => g.add(x)); localStorage.setItem(goneKey(), JSON.stringify([...g].slice(-300))); }
  function purgeGone() {
    const b = B(), p = me(); if (!b || !p?.inventory) return;
    const g = goneIds(); if (!g.size || !p.inventory.some(i => g.has(i.id))) return;
    b.setPlayer(cur => cur && {...cur, inventory: cur.inventory.filter(i => !g.has(i.id))});
  }
  setInterval(() => { if (document.hidden) return; try { purgeGone(); } catch {} }, 700);
  let merging = false;
  async function doMerge(groupKeyItemId) {
    const b = B(), p = me(); if (!b || !p) return toast('Игра ещё загружается.');
    if (merging) return;
    if (p.worldJourney || document.documentElement.hasAttribute('data-in-combat')) return toast('Сначала завершите бой или путь.');
    const g = mergeGroups(p).find(x => x.some(i => i.id === groupKeyItemId));
    if (!g) return toast('Нужны два одинаковых предмета в сумке.');
    const base0 = g[0], donor0 = g[1] || g[0], sameStack = donor0.id === base0.id;
    const cost = mergeCost(base0);
    if ((p.silver || 0) < cost) return toast(`Нужно ${fmt(cost)} серебра.`);
    merging = true;
    const release = b.busy ? b.busy() : () => {};
    try {
      const claimed = new Map();
      for (const it of sameStack ? [base0] : [base0, donor0]) if (it.serverOwned) {
        try { claimed.set(it.id, await claimFromServer(it)); }
        catch (e) {
          if (claimed.size) b.setPlayer(cur => cur && {...cur, inventory: [...cur.inventory.filter(i => !claimed.has(i.id)), ...claimed.values()]}); // keep what was already released
          if (/недоступ/i.test(cleanError(e))) throw new Error(`«${baseName(it)}» с сервера сейчас надета или выставлена на рынок — снимите её или верните с рынка.`); throw e; }
      }
      const base = claimed.get(base0.id) || base0, donor = sameStack ? base : (claimed.get(donor0.id) || donor0);
      const result = {...mergedItem(base, donor), id: 'merge_' + uuid4()};
      const consumed = sameStack ? [base0.id, base.id] : [base0.id, base.id, donor0.id, donor.id];
      let applied = false;
      b.setPlayer(cur => {
        if (!cur || String(cur.userId) !== String(p.userId) || (cur.silver || 0) < cost) return cur;
        let inv;
        if (sameStack) {
          if (claimed.has(base0.id)) {
            const n = (base0.stackCount || 1) - 2; inv = cur.inventory.filter(i => i.id !== base0.id);
            if (n > 0) inv.push({...base, id: base.id, stackCount: n});
          } else {
            const src = cur.inventory.find(i => i.id === base0.id); if (!src || (src.stackCount || 1) < 2) return cur;
            inv = cur.inventory.map(i => i.id === base0.id ? {...i, stackCount: (i.stackCount || 1) - 2} : i).filter(i => (i.stackCount || 1) > 0);
          }
        } else {
          const has = id => cur.inventory.some(i => i.id === id);
          for (const it of [base0, donor0]) if (!claimed.has(it.id) && !has(it.id)) return cur;
          inv = cur.inventory.filter(i => i.id !== base0.id && i.id !== donor0.id);
        }
        applied = true;
        return {...cur, silver: cur.silver - cost, inventory: [...inv, result]};
      });
      await new Promise(r => setTimeout(r, 300));
      const now = me();
      if (now?.inventory?.some(i => i.id === result.id)) {
        rememberGone(sameStack ? [...claimed.keys()] : consumed);
        b.sound?.playUpgradeSuccess?.(); toast(`Готово: ${result.name}`);
      } else {
        // Never lose items released from the server: put them back into the bag as regular items.
        if (claimed.size) b.setPlayer(cur => cur && {...cur, inventory: [...cur.inventory.filter(i => !claimed.has(i.id) && ![...claimed.values()].some(c => c.id === i.id)), ...claimed.values()]});
        toast('Не удалось объединить: сумка изменилась. Попробуйте ещё раз.'); sfx.play('fail');
      }
    } catch (e) { toast(cleanError(e)); sfx.play('fail'); }
    finally { release(); merging = false; setTimeout(() => openPanelState?.rerender(), 200); }
  }
  // «💎 🩸 Вампиризм +3% · ⚡ Шанс крита +4%» — what crystals sit in an item (shown wherever an item is sold or shown)
  function gemNote(gems) { const list = (gems || []).map(id => GEMS.find(g => g.id === id)).filter(Boolean); return list.length ? '💎 ' + list.map(g => `${g.icon} ${g.label} +${g.value}${g.unit}`).join(' · ') : ''; }
  const gemRow = gems => { const t = gemNote(gems); return t ? h('small', {class: 'ae-gem-note'}, t) : ''; };
  function statLine(stats) {
    const names = {attack: 'Атака', magicAttack: 'Маг. атака', defense: 'Защита', magicDefense: 'Маг. защита', maxHp: 'HP', maxMp: 'MP', critChance: 'Крит %', speed: 'Скорость', dodge: 'Уклонение', armorPenetration: 'Пробитие'};
    return Object.entries(stats || {}).filter(([, v]) => typeof v === 'number' && v).slice(0, 4).map(([k, v]) => `${names[k] || k} ${Math.round(v * 10) / 10}`).join(' · ');
  }
  function openMerge() {
    openPanel('⚒️ Объединение предметов', body => {
      const p = me();
      body.append(h('p', {class: 'ae-note'}, 'Два одинаковых предмета (одно название, редкость и ранг ★) сливаются в один с рангом вознесения на 1 выше. Каждая ★ даёт +10% к характеристикам, остаются лучший уровень и лучшая заточка из двух. Максимум ★5. Надетые, запертые и клановые вещи не участвуют. Серверные вещи (с рынка и наград) переносятся в сумку и после объединения не выставляются на рынок игрокам.'));
      if (!p) return body.append(h('p', {}, 'Загрузка…'));
      body.append(h('p', {class: 'ae-pill'}, `Серебро: ${fmt(p.silver)}`));
      const groups = mergeGroups(p);
      if (!groups.length) return body.append(h('p', {class: 'ae-empty'}, 'Пока нет пар одинаковых предметов. Добывайте одинаковую экипировку в боях и подземельях.'));
      for (const g of groups) {
        const top = g[0], next = mergedItem(top, g[1] || top), cost = mergeCost(top);
        const count = g.reduce((n, i) => n + (i.stackCount || 1), 0);
        body.append(h('div', {class: 'ae-card'},
          h('div', {class: 'ae-row'}, h('span', {class: 'ae-icon'}, top.icon || '⚔️'), h('div', {class: 'ae-grow'},
            h('b', {}, top.name), h('div', {class: 'ae-sub'}, `${RARITY_RU[top.rarity] || top.rarity || ''} · ур. ${top.level || 1} · +${top.upgradeLevel || 0} · в сумке: ${count}${g.some(i => i.serverOwned) ? ' · есть серверные' : ''}`),
            h('div', {class: 'ae-sub'}, 'Сейчас: ' + statLine(top.stats)), h('div', {class: 'ae-sub ae-good'}, `После ★${next.ascension}: ` + statLine(next.stats)))),
          h('button', {class: 'ae-btn ae-primary', disabled: (p.silver || 0) < cost, onclick: () => doMerge(top.id)}, `Объединить · ${fmt(cost)} 🥈`)));
      }
    });
  }

  // ---------- 6. friends & private messages ----------
  function openFriends(tab = 'friends') {
    let data = {friends: [], incoming: [], outgoing: []}, results = [], contacts = [], query = '', loading = true;
    const load = async () => {
      try { [data, contacts] = await Promise.all([api('/api/friends'), api('/api/chat/private/contacts').then(r => r.players || [])]); } catch (e) { toast(cleanError(e)); }
      loading = false; panel.rerender();
    };
    const act = async (path, targetId, msg) => { try { await api(path, 'POST', {targetId}); toast(msg); sfx.play('bell'); await load(); } catch (e) { toast(cleanError(e)); } };
    const row = (f, ...buttons) => h('div', {class: 'ae-row ae-card'}, h('span', {class: 'ae-dot' + (f.online ? ' is-on' : '')}),
      h('div', {class: 'ae-grow'}, h('b', {}, f.name), h('div', {class: 'ae-sub'}, `ур. ${f.level}${f.online ? ' · в сети' : ''}`)), ...buttons);
    const panel = openPanel('👥 Друзья и личные сообщения', body => {
      const tabs = [['friends', `Друзья (${data.friends.length})`], ['requests', `Заявки${data.incoming.length ? ' · ' + data.incoming.length : ''}`], ['messages', 'Сообщения'], ['trades', 'Сделки'], ['search', 'Найти']];
      body.append(h('div', {class: 'ae-tabs'}, tabs.map(([id, label]) => h('button', {class: 'ae-tab' + (tab === id ? ' is-on' : ''), onclick: () => { tab = id; panel.rerender(); }}, label))));
      if (loading) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      if (tab === 'trades') { const box = h('div', {class: 'ae-body-inner'}); body.append(box); tradesTab(box); return; }
      if (tab === 'friends') {
        if (!data.friends.length) body.append(h('p', {class: 'ae-empty'}, 'Друзей пока нет. Найдите игрока во вкладке «Найти».'));
        for (const f of data.friends) body.append(row(f, h('button', {class: 'ae-btn ae-primary', onclick: () => openChat(f)}, '💬'),
          h('button', {class: 'ae-btn', 'aria-label': 'Удалить из друзей', onclick: () => confirm(`Удалить ${f.name} из друзей?`) && act('/api/friends/remove', f.id, 'Удалён из друзей')}, '✕')));
      }
      if (tab === 'requests') {
        if (!data.incoming.length && !data.outgoing.length) body.append(h('p', {class: 'ae-empty'}, 'Заявок нет.'));
        for (const f of data.incoming) body.append(row(f, h('button', {class: 'ae-btn ae-primary', onclick: () => act('/api/friends/accept', f.id, 'Теперь вы друзья!')}, 'Принять'),
          h('button', {class: 'ae-btn', onclick: () => act('/api/friends/decline', f.id, 'Заявка отклонена')}, 'Нет')));
        if (data.outgoing.length) body.append(h('h3', {class: 'ae-h3'}, 'Отправленные'));
        for (const f of data.outgoing) body.append(row(f, h('button', {class: 'ae-btn', onclick: () => act('/api/friends/remove', f.id, 'Заявка отменена')}, 'Отменить')));
      }
      if (tab === 'messages') {
        const list = contacts.filter(c => c.lastAt);
        if (!list.length) body.append(h('p', {class: 'ae-empty'}, 'Переписок пока нет. Напишите другу из вкладки «Друзья».'));
        for (const c of list) body.append(h('button', {class: 'ae-row ae-card ae-click', onclick: () => openChat(c)},
          h('div', {class: 'ae-grow'}, h('b', {}, c.name), h('div', {class: 'ae-sub'}, (c.lastText || '').slice(0, 60))), c.unread ? h('span', {class: 'ae-badge'}, c.unread) : null));
      }
      if (tab === 'search') {
        const input = h('input', {class: 'ae-input', placeholder: 'Имя героя, @username или ID', value: query, maxlength: 40});
        const run = async () => { query = input.value.trim(); if (query.length < 2) return toast('Минимум 2 символа.'); try { results = (await api('/api/friends/search?q=' + encodeURIComponent(query))).players || []; } catch (e) { toast(cleanError(e)); } panel.rerender(); };
        input.addEventListener('keydown', e => e.key === 'Enter' && run());
        body.append(h('div', {class: 'ae-row'}, input, h('button', {class: 'ae-btn ae-primary', onclick: run}, 'Найти')));
        if (query && !results.length) body.append(h('p', {class: 'ae-empty'}, 'Никого не нашли.'));
        for (const f of results) body.append(row(f,
          f.relation === 'accepted' ? h('button', {class: 'ae-btn', onclick: () => openChat(f)}, '💬') :
          f.relation === 'pending' ? h('span', {class: 'ae-sub'}, 'заявка отправлена') :
          h('button', {class: 'ae-btn ae-primary', onclick: () => act('/api/friends/request', f.id, 'Заявка отправлена')}, '+ В друзья')));
        setTimeout(() => input.focus(), 50);
      }
    });
    load();
  }
  function openChat(peer) {
    let messages = [], text = '';
    const load = async () => { try { messages = (await api('/api/chat/private/' + encodeURIComponent(peer.id))).messages || []; } catch (e) { toast(cleanError(e)); } paint(); };
    let list, input;
    const paint = () => {
      if (!list) return;
      list.replaceChildren(...(messages.length ? messages.map(m => h('div', {class: 'ae-msg' + (String(m.sender_id) === uid() ? ' is-mine' : '')}, m.text,
        h('time', {}, new Date(m.created_at).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})))) : [h('p', {class: 'ae-empty'}, 'Напишите первое сообщение.')]));
      list.scrollTop = list.scrollHeight;
    };
    const send = async () => {
      text = input.value.trim(); if (!text) return;
      input.value = ''; try { await api('/api/chat/private/' + encodeURIComponent(peer.id), 'POST', {text, clientMessageId: uuid4()}); sfx.play('page'); await load(); } catch (e) { input.value = text; toast(cleanError(e)); }
    };
    const st = openPanel('💬 ' + peer.name, body => {
      list = h('div', {class: 'ae-chat'});
      input = h('input', {class: 'ae-input', placeholder: 'Сообщение…', maxlength: 500});
      input.addEventListener('keydown', e => e.key === 'Enter' && send());
      body.append(h('button', {class: 'ae-link', onclick: () => openFriends('friends')}, '← К друзьям'), list, h('div', {class: 'ae-row ae-compose'}, input, h('button', {class: 'ae-btn ae-primary', onclick: send}, '➤')));
      paint();
    });
    st.timers.push(setInterval(load, 4000)); load();
  }

  // ---------- 7. co-op dungeons ----------
  const CLASS_RU = {warrior: 'Воин', knight: 'Рыцарь', paladin: 'Паладин', berserker: 'Берсерк', rogue: 'Разбойник', assassin: 'Ассасин', hunter: 'Лучник', mage: 'Маг', necromancer: 'Некромант', druid: 'Друид'};
  const COOP_CD = {attack: 900, power: 4500, heal: 4000, guard: 6000};
  const COOP_SCENES = {goblin_cave: '/assets/cave-bat-BMyMeMjZ.webp', spider_den: '/assets/spider-DP3tZJJe.webp', crypt_depths: '/assets/catacombs-DeUOVUij.webp', rift_gate: '/assets/cave-rift-87tvC-MB.webp'};
  const COOP_FOE_SPRITE = {'Гоблин-разведчик': 'm_goblin', 'Гоблин-лучник': 'v_ww_raider', 'Гоблин-шаман': 'v_ww_shaman', 'Гоблин-громила': 'g4_orc', 'Вожак гоблинов': 'm_goblin', 'Король гоблинов Гракх': 'v_ww_shaman',
    'Паук-ткач': 'v_ww_spider', 'Ядовитый паук': 'm_spider', 'Кокон-ловушка': 'v_cr_spider', 'Паук-страж': 'm_spider', 'Матка-ткачиха': 'v_sw_queen', 'Паучья королева Ирхаса': 'm_spider_queen',
    'Скелет-воин': 'm_cursed_soldier', 'Костяной маг': 'bm_cultist', 'Упырь': 'bm_ghoul', 'Рыцарь праха': 'g4_dark_knight', 'Страж гробниц': 'g4_rune_golem', 'Лич Морвен': 'g4_lich',
    'Бес пламени': 'm_ash_imp', 'Адская гончая': 'bm_hound', 'Демон-палач': 'g4_demon', 'Страж разлома': 'm_sand_guard', 'Пожиратель душ': 'bm_bat_swarm', 'Владыка разлома Азгор': 'm_demon_lord'};
  const coopFoeImg = name => `/assets/sprites/generated/monsters/${COOP_FOE_SPRITE[name] || 'm_bandit'}.webp`;
  function bigBanner(text, triple) {
    const el = h('div', {class: 'ae-combo-banner' + (triple ? ' is-triple' : '')}, text.replace(/\s*\(.*?\)/, ''));
    document.body.append(el); setTimeout(() => el.classList.add('is-on'), 10); setTimeout(() => el.remove(), 2200);
  }
  const COOP_ACTS = [['attack', '⚔️ Атака', 'быстрый удар'], ['power', '💥 Мощный удар', '×2.2 урона'], ['heal', '💚 Лечение', 'самому раненому'], ['guard', '🛡️ Прикрыть', '−60% урона, враг бьёт вас']];
  // ---------- companion assist in ordinary fights (tag-team style): one hero fights, the companion steps in at the right moment ----------
  // Two assists per fight with a 3-round cooldown; when the hero drops below 25% HP the companion steps in by itself once.
  let asComps = null, asAt = 0, asFight = null;
  const asPick = () => { const ok = (asComps || []).filter(c => c.paid !== false); if (!ok.length) return null; const id = localStorage.getItem('aeth_assist_comp'); return ok.find(c => c.id === id) || [...ok].sort((a, b) => b.lvl - a.lvl)[0]; };
  async function asLoad() { if (Date.now() - asAt < 300e3 && asComps) return; asAt = Date.now(); try { asComps = (await api('/api/ae-comp')).companions || []; } catch { asComps = asComps || []; } }
  // Three ways to help (shared 2 charges per fight, 3-round cooldown): 🛡 guard (takes the monster's prepared special
  // on itself — full block — or +40% defence for 2 turns), ⚔ strike (as before), 🔗 combo (a light hit that opens a
  // combo: your next skill within 3 turns is stronger, an ultimate ×1.45).
  function asStrike(mode = 'strike', auto = false) {
    const c = B()?.combat, comp = asPick(), f = asFight; if (!c || !comp || !f || !c.monster) return;
    if (f.left <= 0 || c.phase !== 'player' || (c.turn || 0) < f.readyAt) return;
    const m = c.monster, st = comp.stats, lvlF = Math.max(0.4, Math.min(1.1, comp.lvl / Math.max(1, m.level || 1))), armor = 100 / (100 + (m.defense || 0) * 0.5);
    const maxHp = B()?.stats?.maxHp || 1, low = c.hp / maxHp < 0.35;
    let dmg = 0, heal = 0, text = '';
    if (mode === 'guard') {
      heal = comp.role === 'heal' ? Math.round(maxHp * 0.15 * lvlF) : comp.role === 'tank' ? Math.round(maxHp * 0.06 * lvlF) : 0;
      text = c.intent ? `🛡️ ${comp.name} принимает «${c.intent.name || 'особый приём'}» на себя — удар не пройдёт` : `🛡️ ${comp.name} встаёт рядом: +40% защиты на 2 хода`;
      text += heal ? `, +${fmt(heal)} HP` : '';
    } else if (mode === 'combo') {
      dmg = Math.round(Math.max(st.atk * 0.9 * armor, m.maxHp * 0.035) * lvlF);
      text = `🔗 ${comp.name} открывает связку (−${fmt(dmg)}): ваш следующий навык сильнее, ульта ×1.45`;
    } else if (comp.role === 'heal') { heal = Math.round(maxHp * (auto || low ? 0.32 : 0.22) * lvlF); dmg = Math.round(Math.max(st.atk * 0.8 * armor, m.maxHp * 0.04) * lvlF); text = `💚 ${comp.name} страхует: +${fmt(heal)} HP и −${fmt(dmg)} врагу`; }
    else if (comp.role === 'tank') { heal = Math.round(maxHp * (auto || low ? 0.2 : 0.1) * lvlF); dmg = Math.round(Math.max(st.atk * 1.4 * armor, m.maxHp * 0.07) * lvlF); text = `🛡️ ${comp.name}: сокрушающий выпад −${fmt(dmg)} и +${fmt(heal)} HP`; }
    else { dmg = Math.round(Math.max(st.atk * 2.2 * armor, m.maxHp * 0.12) * lvlF); heal = auto ? Math.round(maxHp * 0.1) : 0; text = `🔥 ${comp.name}: «Огненный шар» −${fmt(dmg)}${heal ? ` и +${fmt(heal)} HP` : ''}`; }
    if (!c.assist(dmg, heal, (auto ? '⚡ СТРАХОВКА! ' : '🤝 ') + text)) return;
    if (mode === 'guard') c.addEffect?.(c.intent ? {type: 'invulnerable', name: comp.name, duration: 1, value: 1} : {type: 'fortify', name: comp.name, duration: 2, value: 40});
    if (mode === 'combo') c.setLast?.('comp_assist');
    f.left--; f.used++; f.readyAt = (c.turn || 0) + 3;
    sfx.play(mode === 'guard' ? 'shield' : comp.role === 'heal' ? 'magic' : 'heavy', 0.5); try { Telegram.WebApp.HapticFeedback.impactOccurred('heavy'); } catch {}
    fxFlash(mode === 'guard' ? '#93c5fd' : mode === 'combo' ? '#c084fc' : comp.role === 'heal' ? '#4ade80' : '#fb923c', 0.3);
    if (auto) bigBanner(`⚡ ${comp.name} страхует вас!`, false); else if (mode === 'combo') toast('🔗 Связка открыта: примените навык в течение 3 ходов');
    paintAssist(true);
  }
  // The companion on the battle screen: a slim row right above the battle actions — portrait, name, charges and three
  // buttons (guard / strike / combo), one tap each.
  function asAnchor() {
    const grid = document.querySelector('.combat-action-grid') || [...document.querySelectorAll('main button')].find(b => /^Атака$/.test((b.textContent || '').trim()) && b.closest('.grid'))?.closest('.grid');
    return grid ? {el: grid} : null;
  }
  function paintAssist(force) {
    const c = B()?.combat, comp = asPick(), an = asAnchor();
    const old = document.querySelector('[data-ae-assist]');
    if ((me()?.level || 1) < 10 || !c?.inCombat || c.ended || !an || !comp || c.monster?.regionId === 'arena' || c.monster?.regionId === 'ascension') { old?.remove(); return; }
    const key = (c.monster?.id || '') + ':' + (c.monster?.maxHp || 0);
    if (!asFight || asFight.key !== key) asFight = {key, left: 2, used: 0, readyAt: 0, auto: false, won: false};
    const f = asFight, wait = Math.max(0, f.readyAt - (c.turn || 0)), ready = f.left > 0 && !wait && c.phase === 'player', threat = !!c.intent;
    const sig = [comp.id, f.left, wait, c.phase, threat].join('|');
    if (old && old.dataset.sig === sig && !force && old.nextElementSibling === an.el) return;
    const act = (mode, icon, label, hot) => h('button', {type: 'button', class: 'ae-as-b' + (hot && ready ? ' is-hot' : ''), disabled: !ready, onclick: () => asStrike(mode)}, h('i', {}, icon), h('span', {}, label));
    const row = h('div', {class: 'ae-assist-row' + (ready ? ' is-ready' : '') + (threat && ready ? ' is-threat' : ''), 'data-ae-assist': '1', 'data-sig': sig},
      h('img', {src: comp.img || heroPortrait(comp.stats.classId), alt: ''}),
      h('div', {class: 'ae-as-who'}, h('b', {}, comp.name), h('small', {}, f.left <= 0 ? 'помощь закончилась' : wait ? `готов через ${wait} ход.` : threat ? '⚠️ враг готовит приём!' : `помощь ${f.left}/2`)),
      act('guard', '🛡️', 'Защита', threat), act('strike', comp.role === 'heal' ? '💚' : '⚔️', comp.role === 'heal' ? 'Лечение' : 'Удар'), act('combo', '🔗', 'Связка'));
    if (old) old.replaceWith(row); else an.el.before(row);
  }
  setInterval(() => {
    if (document.hidden || !document.documentElement.hasAttribute('data-in-combat')) { if (asFight && !asFight.done) { const c = B()?.combat; if (asFight.used && c && !c.inCombat) asFight.done = true; } return; }
    const c = B()?.combat; if (!c) return;
    if (!asComps) { asLoad(); return; }
    try { paintAssist(); } catch (e) { console.warn('ae assist', e); }
    const f = asFight, comp = asPick(), maxHp = B()?.stats?.maxHp || 0;
    if (f && comp && (me()?.level || 1) >= 16 && !f.auto && f.left > 0 && c.phase === 'player' && !c.ended && maxHp && c.hp > 0 && c.hp / maxHp < 0.25) { f.auto = true; f.readyAt = 0; asStrike(c.intent ? 'guard' : 'strike', true); }
    if (f && comp && c.ended && f.used && !f.done) { f.done = true;
      if (/victory/.test(String(document.querySelector('.combat-command-center')?.dataset?.outcome || '')) || (c.monster && c.monster.hp <= 0))
        api('/api/ae-comp/fightxp', 'POST', {id: comp.id}).then(r => { if (r.gained) toast(`${comp.icon} ${comp.name}: +${fmt(r.gained)} опыта${r.up ? ` — ${r.lvl} уровень!` : ''}`); if (r.up) asAt = 0; }).catch(() => {}); }
  }, 400);
  // ---------- companions: your own bot allies — hire, level up, dress in your gear, take into co-op ----------
  // Go to a crafting place (settlement tile, or the bottom-nav entry when the hero is elsewhere).
  function goCraft(id) {
    closePanel();
    setTimeout(() => { const t = document.querySelector(`[data-settlement-place="${id}"]`); if (t) return t.click();
      const nav = [...document.querySelectorAll('nav button, nav a')].find(n => /Создание|Мастерская/.test(n.textContent || '')); if (id === 'crafting' && nav) return nav.click();
      toast('Мастерская и кузница — в поселении.'); }, 250);
  }
  // ---------- bag potions in the server-run fights (Horde, co-op, duels, clan raid / hunt): pick one, it does not spend the turn ----------
  const potLabel = i => { const t = i.stats || {}, p = [];
    if (t.fireDamage || t.poisonDamage || t.iceDamage) return `Бросок: ${t.fireDamage || t.poisonDamage || t.iceDamage} урона${t.poisonDamage ? ' + отравление' : ''}`;
    if (t.healFull) p.push('всё HP'); else if (t.heal) p.push(`+${t.heal} HP`); if (t.manaRestore) p.push(`+${t.manaRestore} MP`);
    if (t.attackPercent) p.push(`+${t.attackPercent}% атаки`); if (t.defensePercent) p.push(`+${t.defensePercent}% защиты`); if (t.critChance) p.push(`+${t.critChance}% крита`); if (t.invulnerable) p.push('неуязвимость');
    if (t.buffDuration && (t.attackPercent || t.defensePercent || t.critChance)) p.push(`${t.buffDuration} хода`);
    return p.join(' · ') || (/ман/i.test(i.name) ? 'восстанавливает ману' : 'восстанавливает здоровье'); };
  const bagPotions = () => (me()?.inventory || []).filter(i => i && i.type === 'potion' && !i.isLocked && !i.serverOwned && (i.stackCount || 1) > 0);
  function pickPotion({free = 0, freeText = '+40% HP', onFree, use}) {
    document.querySelector('.ae-pot-pick')?.remove();
    const list = bagPotions(), close = () => box.remove();
    const pick = async i => { close(); sfx.play('potion');
      const done = await use({templateId: i.templateId || '', name: i.name || 'Зелье'});
      if (done) B()?.setPlayer(x => x && {...x, inventory: x.inventory.map(e => e.id === i.id ? {...e, stackCount: (e.stackCount || 1) - 1} : e).filter(e => e.id !== i.id || (e.stackCount || 0) > 0)}); };
    const box = h('div', {class: 'ae-pot-pick', onclick: e => { if (e.target === box) close(); }}, h('div', {class: 'ae-pot-card'},
      h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, '🧪 Выберите зелье'), h('button', {type: 'button', class: 'ae-x', onclick: close}, '×')),
      h('p', {class: 'ae-sub'}, 'Зелья из сумки не тратят ход — одно за ход. Склянки с ядом и огнём бросаются во врага.'),
      free > 0 ? h('button', {type: 'button', class: 'ae-pot-row is-free', onclick: () => { close(); onFree(); }}, h('span', {class: 'ae-pot-ic'}, '🧪'), h('span', {class: 'ae-grow'}, h('b', {}, `Боевое зелье ×${free}`), h('small', {}, `${freeText} · тратит ход`))) : '',
      ...list.map(i => h('button', {type: 'button', class: 'ae-pot-row', onclick: () => pick(i)}, h('img', {src: iconFor(i) || '/assets/items/sprites/potion.webp', alt: '', style: iconStyle(i)}),
        h('span', {class: 'ae-grow'}, h('b', {}, i.name), h('small', {}, `${potLabel(i)} · не тратит ход`)), h('span', {class: 'ae-pot-n'}, `×${i.stackCount || 1}`))),
      !list.length ? h('p', {class: 'ae-empty'}, 'В сумке нет зелий. Сварите их в Алхимии или купите в лавке.') : ''));
    document.body.append(box);
  }
  const potCount = (free = 0) => free + bagPotions().reduce((n, i) => n + (i.stackCount || 1), 0);
  function openCompanions() {
    let d = null, pick = null, backTo = null, shownPick = null;
    const load = async () => { try { d = await api('/api/ae-comp'); } catch (e) { toast(cleanError(e)); } if (openPanelState === st) st.rerender(); };
    const pay = (n, then) => { const p = me() || {}; if ((p.gold || 0) < n) return toast(`Нужно ${fmt(n)} 🪙.`); const err = canAct?.(); if (err) return toast(err); return then(); };
    const spend = n => B()?.setPlayer(x => x && {...x, gold: Math.max(0, (x.gold || 0) - n)});
    const giveBack = items => { const add = (items || []).filter(Boolean); if (add.length) B()?.setPlayer(x => x && {...x, inventory: [...x.inventory, ...add]}); };
    const call = async (path, body, msg) => { try { const r = await api(path, 'POST', body); d = r; compSync(r); asComps = r.companions || asComps; if (r.paid) spend(r.paid); giveBack(r.back ? [r.back] : r.backs); if (msg) toast(typeof msg === 'function' ? msg(r) : msg); sfx.play('coins', 0.4); } catch (e) { toast(cleanError(e)); } if (openPanelState === st) st.rerender(); };
    const equip = async (c, it) => {
      try { const err = canAct?.(); if (err) return toast(err);
        const srv = it.serverOwned ? it : await depositItem(it, 1);
        const r = await api('/api/ae-comp/equip', 'POST', {id: c.id, itemId: srv.id}); d = r;  // stay in this companion's picker: put on the next item right away
        B()?.setPlayer(x => x && {...x, inventory: [...x.inventory.filter(i => i.id !== srv.id), ...(r.back ? [r.back] : [])]}); rememberGone([srv.id]);
        sfx.play('equip'); toast(`${c.name} надевает «${baseName(it)}»`);
      } catch (e) { toast(cleanError(e)); }
      if (openPanelState === st) st.rerender();
    };
    // «Надеть лучшее»: for every open slot, the strongest bag item the companion can wear (≤ its level + 3), if it beats what is on
    const bestFor = c => { const p = me() || {}, worn = new Set(Object.values(p.equipped || {}).filter(Boolean).map(e => e.id)), out = [], used = new Set();
      for (const sl of d.slots) { if (d.heroLevel < (d.slotLvl?.[sl] || 0)) continue;
        const cand = (p.inventory || []).filter(i => i && i.type === sl && !used.has(i.id) && !i.isEquipped && !worn.has(i.id) && !i.isLocked && !i.boundToClan && (i.serverOwned || transferable(i)) && (i.level || 1) <= c.lvl + 3)
          .sort((a, b) => quickScore(b) - quickScore(a))[0];
        if (cand && (!c.gear[sl] || quickScore(cand) > quickScore(c.gear[sl]) * 1.02)) { out.push(cand); used.add(cand.id); } }
      return out; };
    const equipBest = async c => {
      const list = bestFor(c); if (!list.length) return toast('Лучше надетого в сумке ничего нет.');
      if (!confirm(`${c.name} наденет:\n${list.map(i => '• ' + baseName(i) + (i.upgradeLevel ? ' +' + i.upgradeLevel : '') + ' (ур. ' + (i.level || 1) + ')').join('\n')}\n\nЗаменённые вещи вернутся в сумку.`)) return;
      const err = canAct?.(); if (err) return toast(err);
      let n = 0;
      for (const it of list) {
        try { const srv = it.serverOwned ? it : await depositItem(it, 1);
          const r = await api('/api/ae-comp/equip', 'POST', {id: c.id, itemId: srv.id}); d = r; n++;
          B()?.setPlayer(x => x && {...x, inventory: [...x.inventory.filter(i => i.id !== srv.id), ...(r.back ? [r.back] : [])]}); rememberGone([srv.id]);
        } catch (e) { toast(cleanError(e)); break; }
      }
      if (n) { sfx.play('equip'); toast(`⚡ ${c.name}: надето вещей — ${n}`); }
      if (openPanelState === st) st.rerender();
    };
    const sk = 'aeth_barracks_story_' + uid();
    if (!localStorage.getItem(sk)) { localStorage.setItem(sk, '1'); setTimeout(() => showStory('/assets/story/companions.webp', 'Казарма', 'Плечом к плечу',
      'Старый сержант распахивает ворота казармы: «Одному в эти земли больше не пройти — твари с каждым днём злее. Здесь собираются те, кто готов идти с тобой: щитоносцы, лекари и боевые маги. Нанимай, учи, одевай в своё снаряжение — и они прикроют тебя в самый тяжёлый момент». Казарма будет открываться постепенно: чем опытнее вы, тем больше она даёт.', 'Войти в казарму'), 200); }
    const st = openPanel('🛡 Казарма · Соратники', body => {
      if (!d) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      const HL = d.heroLevel, U = d.unlock || {};
      if (!pick) body.append(h('div', {class: 'ae-barracks-hero'}, h('img', {src: '/assets/story/barracks.webp', alt: ''})));
      const road = [[U.barracks, '🛡 Казарма и первый соратник · слоты оружия и доспеха'], [U.train, '🏋️ Тренировки соратников'], [U.assist, '⚔️ Соратник помогает в обычных боях · шлем, сапоги, перчатки'],
        [U.coop, '🤝 Соратники в кооп-подземельях'], [U.second, '👥 Второй соратник · поножи, пояс, плащ'], [U.autoAssist, '⚡ Страховка: соратник сам спасает при низком здоровье'], [18, '💍 Щит, амулет, кольцо и артефакт'], [U.third, '🏆 Третий соратник — казарма открыта полностью']];
      const next = road.find(([l]) => HL < l);
      if (!pick) body.append(h('details', {class: 'ae-combos', open: HL < U.barracks}, h('summary', {}, next ? `🔓 Открытие казармы · дальше: ${next[0]} ур.` : '🔓 Казарма открыта полностью'),
        ...road.map(([l, t]) => h('div', {class: 'ae-combo-row' + (HL >= l ? ' ae-good' : '')}, h('span', {}, HL >= l ? '✅' : '🔒'), h('b', {}, `${l} ур.`), h('span', {class: 'ae-sub'}, t)))));
      if (HL < U.barracks) return body.append(h('p', {class: 'ae-empty'}, `Казарма откроется на ${U.barracks} уровне героя.`));
      if (!pick) body.append(h('p', {class: 'ae-note'}, 'Соратники — ваши личные боты-союзники. В отличие от наёмников они растут в уровнях, носят вашу экипировку и не берут долю награды. Берите их в кооп-подземелья: в комнате нажмите имя соратника.'));
      if (!pick) shownPick = null;
      if (pick) {
        const c = d.companions.find(x => x.id === pick.id); if (!c) { pick = null; return st.rerender(); }
        if (shownPick !== pick.id) { shownPick = pick.id; requestAnimationFrame(() => { st.body.scrollTop = 0; st.body.closest('.ae-panel')?.scrollTo?.(0, 0); }); }
        const SL = pick.slot, ru = sl => d.slotRu[sl] || sl, maxLvl = c.lvl + 3;
        const p = me() || {}, worn = new Set(Object.values(p.equipped || {}).filter(Boolean).map(e => e.id));
        const bag = (p.inventory || []).filter(i => i && d.slots.includes(i.type) && (!SL || i.type === SL));
        const usable = i => !i.isEquipped && !worn.has(i.id) && !i.isLocked && !i.boundToClan && (i.serverOwned || transferable(i));
        const open = sl => d.heroLevel >= (d.slotLvl?.[sl] || 0);
        const list = bag.filter(i => usable(i) && open(i.type));
        const fit = list.filter(i => (i.level || 1) <= maxLvl).sort((a, b) => (b.level || 0) - (a.level || 0) || (b.upgradeLevel || 0) - (a.upgradeLevel || 0));
        const heavy = list.filter(i => (i.level || 1) > maxLvl).sort((a, b) => (a.level || 0) - (b.level || 0));
        body.append(h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, `👕 ${SL ? ru(SL) : 'Вещь'} для: ${c.name}`), h('button', {class: 'ae-btn', type: 'button', onclick: () => { backTo = pick.id; pick = null; st.rerender(); requestAnimationFrame(() => st.body.querySelector(`[data-comp-id="${backTo}"]`)?.scrollIntoView({block: 'start'})); }}, '← Назад')));
        body.append(h('p', {class: 'ae-sub'}, `${c.name} — ${c.lvl} ур.: подходят вещи до ${maxLvl} ур. Сначала показаны самые сильные из подходящих.`));
        // slot filter
        body.append(h('div', {class: 'ae-comp-filter'}, h('button', {type: 'button', class: 'ae-pill-btn' + (!SL ? ' is-on' : ''), onclick: () => { pick = {id: c.id, slot: null}; st.rerender(); }}, 'Все'),
          ...d.slots.map(sl => h('button', {type: 'button', class: 'ae-pill-btn' + (SL === sl ? ' is-on' : '') + (open(sl) ? '' : ' is-locked'), onclick: () => { pick = {id: c.id, slot: sl}; st.rerender(); }}, (open(sl) ? '' : '🔒') + ru(sl)))));
        const cur = SL && c.gear[SL];
        if (cur) body.append(h('div', {class: 'ae-card ae-row', 'data-ae-rarity': cur.rarity || 'common'}, h('img', {class: 'ae-comp-cur', src: iconFor(cur) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(cur)}),
          h('span', {class: 'ae-grow'}, h('small', {class: 'ae-sub'}, 'Сейчас надето'), h('b', {}, `${cur.name}${cur.upgradeLevel ? ' +' + cur.upgradeLevel : ''}`), h('small', {}, `ур. ${cur.level || 1}`)),
          h('button', {class: 'ae-btn', type: 'button', onclick: () => confirm(`Снять «${cur.name}» и вернуть в сумку?`) && call('/api/ae-comp/unequip', {id: c.id, slot: SL}, 'Вещь вернулась в сумку')}, 'Снять')));
        // why nothing fits
        if (!fit.length) {
          const what = SL ? ru(SL).toLowerCase() : 'экипировки';
          let why;
          if (SL && !open(SL)) why = `🔒 Слот «${ru(SL)}» у соратников откроется на ${d.slotLvl[SL]} уровне героя (сейчас ${d.heroLevel}).`;
          else if (!bag.length) why = SL ? `В сумке нет ни одной вещи для слота «${ru(SL)}». Найдите её в походах, купите на рынке или создайте в мастерской.` : 'В сумке нет экипировки. Найдите её в походах, купите на рынке или создайте в мастерской.';
          else if (bag.every(i => i.isEquipped || worn.has(i.id))) why = `Все вещи для «${SL ? ru(SL) : 'этих слотов'}» надеты на героя. Сначала снимите вещь с героя — тогда её можно отдать соратнику.`;
          else if (!list.length) why = 'Подходящие вещи в сумке заблокированы, привязаны к клану или их нельзя передать. Снимите блокировку с вещи в сумке.';
          else why = `Все вещи (${what}) слишком высокого уровня: ${c.name} может надеть вещь до ${maxLvl} ур. Самая лёгкая — ${heavy[0].level} ур.: нужен соратник ${heavy[0].level - 3} ур. Тренируйте его или берите в кооп.`;
          body.append(h('div', {class: 'ae-card ae-comp-why'}, h('b', {}, SL ? `Нет подходящих: ${ru(SL)}` : 'Нет подходящих вещей'), h('p', {class: 'ae-sub'}, why)));
        }
        body.append(h('div', {class: 'ae-row'}, h('button', {class: 'ae-btn ae-grow', type: 'button', onclick: () => goCraft('crafting')}, '🔨 Создать в мастерской'), h('button', {class: 'ae-btn ae-grow', type: 'button', onclick: () => goCraft('blacksmith')}, '⚒️ Заточить в кузнице')));
        const row = (it, tooHeavy) => { const was = c.gear[it.type];
          return h('button', {type: 'button', class: 'ae-chat-item ae-equip-row' + (tooHeavy ? ' is-heavy' : ''), 'data-ae-rarity': it.rarity || 'common', disabled: tooHeavy, onclick: () => equip(c, it)},
            h('img', {src: iconFor(it) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(it)}),
            h('span', {class: 'ae-grow'}, h('b', {}, `${baseName(it)}${it.upgradeLevel ? ' +' + it.upgradeLevel : ''}`), h('small', {}, `${ru(it.type)} · ур. ${it.level || 1}${tooHeavy ? ` · нужен соратник ${(it.level || 1) - 3} ур.` : was ? ` · заменит «${was.name}»` : ''}`), h('small', {class: 'ae-chat-item-stats'}, statLine(it.stats) || ''), gemRow(it.gems)),
            h('span', {class: 'ae-equip-go'}, tooHeavy ? '🔒' : 'Надеть')); };
        if (fit.length) { body.append(h('h3', {class: 'ae-h3'}, `✅ Подходят · ${fit.length}`)); for (const it of fit) body.append(row(it, false)); }
        if (heavy.length) { body.append(h('h3', {class: 'ae-h3'}, `⛔ Слишком высокий уровень · ${heavy.length}`)); for (const it of heavy) body.append(row(it, true)); }
        if (!SL) body.append(h('p', {class: 'ae-sub'}, 'Надетые на героя вещи сначала снимите.'));
        return;
      }
      if (!d.companions.length) body.append(h('p', {class: 'ae-empty'}, 'Пока ни одного соратника.'));
      for (const c of d.companions) {
        const s = c.stats, gear = Object.entries(c.gear);
        body.append(h('div', {class: 'ae-card ae-comp', 'data-comp-id': c.id},
          h('div', {class: 'ae-row'}, h('img', {class: 'ae-avatar ae-comp-ava', src: c.img || heroPortrait(s.classId), alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, `${c.icon} ${c.name}`, h('span', {class: 'ae-fort-lvl'}, `${c.lvl} ур.`)), h('div', {class: 'ae-sub'}, `${c.roleLabel} · ${c.roleText}`))),
          pbar(c.xp, c.need, c.lvl >= d.heroLevel ? `Не выше вашего уровня (${d.heroLevel})` : `Опыт: ${fmt(c.xp)} / ${fmt(c.need)}`, 'is-mp'),
          h('div', {class: 'ae-hq-pills'}, h('span', {}, `❤️ ${fmt(s.maxHp)}`), h('span', {}, `⚔️ ${fmt(s.atk)}`), h('span', {}, `🛡️ ${fmt(s.def)}`), h('span', {}, `💥 ${Math.round(s.crit * 100)}%`), h('span', {}, `🔷 ${fmt(s.maxMp)}`)),
          h('div', {class: 'ae-comp-gear'}, d.slots.map(sl => { const it = c.gear[sl];
            return it ? h('button', {type: 'button', class: 'ae-comp-slot is-on', 'data-ae-rarity': it.rarity || 'common', title: `${it.name} — заменить или снять`, onclick: () => { pick = {id: c.id, slot: sl}; st.rerender(); }},
              h('img', {src: iconFor(it) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(it)}))
              : HL < (d.slotLvl?.[sl] || 0) ? h('button', {type: 'button', class: 'ae-comp-slot is-locked', title: `${d.slotRu[sl]} — с ${d.slotLvl[sl]} ур.`, onclick: () => toast(`🔒 Слот «${d.slotRu[sl]}» у соратников откроется на ${d.slotLvl[sl]} уровне героя.`)}, h('small', {}, `🔒${d.slotLvl[sl]}`))
              : h('button', {type: 'button', class: 'ae-comp-slot', title: `${d.slotRu[sl]}: выбрать вещь`, onclick: () => { pick = {id: c.id, slot: sl}; st.rerender(); }}, h('i', {}, {weapon: '⚔️', offhand: '🛡️', helmet: '⛑️', armor: '🥋', pants: '👖', gloves: '🧤', boots: '🥾', belt: '🎗️', cloak: '🧥', amulet: '📿', ring: '💍', artifact: '🔮'}[sl] || '')); })),
          h('div', {class: 'ae-sub'}, gear.length ? `Надето: ${gear.map(([, it]) => it.name).join(', ')}. Нажмите на ячейку, чтобы надеть, заменить или снять вещь.` : 'Снаряжения нет — нажмите на ячейку, чтобы надеть вещь из сумки.', ` · походов ${c.runs}, побед ${c.wins}`),
          h('div', {class: 'ae-comp-wage' + (c.paid ? '' : ' is-due')}, h('span', {class: 'ae-grow'}, c.paid ? `💰 Жалование оплачено до ${new Date(c.paidUntil).toLocaleString('ru-RU', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'})}` : '😴 Отдыхает — ждёт жалования', h('small', {}, `${fmt(c.wage)} 🪙 в день. Без оплаты соратник не помогает в боях и не ходит в кооп.`)),
            ...[[1, 'День'], [7, 'Неделя']].map(([n, l]) => h('button', {class: 'ae-btn' + (c.paid ? '' : ' ae-primary'), type: 'button', onclick: () => pay(c.wage * n, () => call('/api/ae-comp/pay', {id: c.id, days: n, pay: c.wage * n}, `💰 ${c.name}: жалование оплачено`))}, `${l} · ${fmt(c.wage * n)} 🪙`))),
          (() => { const n = bestFor(c).length; return n ? h('button', {class: 'ae-btn ae-primary ae-wide ae-comp-best', type: 'button', onclick: () => equipBest(c)}, `⚡ Надеть лучшее · ${n} ${plural(n, 'вещь', 'вещи', 'вещей')}`) : ''; })(),
          h('div', {class: 'ae-row ae-wrap'},
            h('button', {class: 'ae-btn ae-grow', type: 'button', onclick: () => { pick = {id: c.id, slot: null}; st.rerender(); }}, '👕 Выбрать вещь'),
            (() => { const xp = Math.round(c.need * 0.35), cost = Math.round(xp * 0.5);
              return HL < U.train ? h('button', {class: 'ae-btn ae-grow', type: 'button', disabled: true}, `🔒 Тренировки с ${U.train} ур.`) : h('button', {class: 'ae-btn ae-grow', type: 'button', disabled: !d.train.left || c.lvl >= d.heroLevel, onclick: () => pay(cost, () => { firstStory('training'); call('/api/ae-comp/train', {id: c.id, pay: cost}, r => `🏋️ ${c.name}: +${fmt(r.gained)} опыта`); })}, `🏋️ +${fmt(xp)} опыта · ${fmt(cost)} 🪙`); })()),
          h('details', {class: 'ae-comp-more'}, h('summary', {}, '⚙️ Ещё: имя, облик, отпустить'), h('div', {class: 'ae-row'},
            h('button', {class: 'ae-btn ae-grow', type: 'button', onclick: () => { const n = prompt('Новое имя соратника:', c.name); if (n) call('/api/ae-comp/rename', {id: c.id, name: n}); }}, '✏️ Имя'),
            h('button', {class: 'ae-btn ae-grow', type: 'button', title: 'Сменить облик', onclick: () => call('/api/ae-comp/sex', {id: c.id, sex: c.sex === 'f' ? 'm' : 'f'}, 'Облик изменён')}, c.sex === 'f' ? '👤 Облик ♀ → ♂' : '👤 Облик ♂ → ♀'),
            h('button', {class: 'ae-btn ae-grow', type: 'button', onclick: () => confirm(`Отпустить ${c.name}? Вся его экипировка вернётся в сумку, уровень пропадёт.`) && call('/api/ae-comp/dismiss', {id: c.id}, 'Соратник ушёл, вещи в сумке')}, 'Отпустить')))));
      }
      body.append(h('p', {class: 'ae-sub'}, `🏋️ Тренировок сегодня: ${d.train.left} из ${d.train.per}. Ещё опыт соратники получают в кооп-подземельях — за победу полный, за поражение часть.`));
      if (d.hire == null && d.nextHireAt) body.append(h('p', {class: 'ae-pill'}, `👥 Следующий соратник — с ${d.nextHireAt} уровня.`));
      if (d.hire != null) {
        body.append(h('h3', {class: 'ae-h3'}, `Нанять соратника · ${fmt(d.hire)} 🪙`));
        if (d.heroLevel < 5) body.append(h('p', {class: 'ae-sub'}, 'Соратники доступны с 5 уровня героя.'));
        else for (const [k, r] of Object.entries(d.roles)) body.append(h('div', {class: 'ae-card ae-row'}, h('img', {class: 'ae-guard-img', src: `/assets/companions/comp-${k}-m.webp`, alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, `${r.icon} ${r.label}`), h('div', {class: 'ae-sub'}, r.text)),
          h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: () => pay(d.hire, () => call('/api/ae-comp/hire', {role: k, pay: d.hire}, '🛡 Новый соратник в отряде!'))}, 'Нанять')));
        body.append(h('p', {class: 'ae-sub'}, `Новый соратник приходит на ${Math.max(1, d.heroLevel - 5)} уровне. Всего — до ${d.max}.`));
      }
    });
    load();
  }
  function openCoop() {
    let comps = null;
    api('/api/ae-comp').then(r => { comps = r.companions || []; if (openPanelState === st) st.rerender(); }, () => { comps = []; });
    let state = null, friends = [], busy = false, cdEnd = {}, foeAt = 0, guardEnd = 0, chainEnd = 0, spellCd = 12000, skillsOpen = false;
    let prevFoe = null, prevHp = {}, seenLog = null, shakeUntil = 0; const hitUntil = {}, floats = [];
    // Turn server state changes into feedback: damage numbers, shakes, flashes, combo banners, party signals.
    const feel = room => {
      if (!room) { prevFoe = null; return; }
      const t = Date.now(), f = room.foe;
      if (f && prevFoe && prevFoe.name === f.name && f.hp < prevFoe.hp) { floats.push({sel: '[data-bv-foe], .ae-foe', text: '−' + fmt(prevFoe.hp - f.hp), cls: 'is-dmg'}); shakeUntil = t + 380; }
      prevFoe = f ? {name: f.name, hp: f.hp} : null;
      for (const m of room.members || []) {
        const was = prevHp[m.id];
        if (was != null && m.hp < was) { hitUntil[m.id] = t + 600; floats.push({sel: String(m.id) === uid() ? '[data-bv-hero], [data-ae-member="' + m.id + '"]' : `[data-ae-member="${m.id}"]`, text: '−' + fmt(was - m.hp), cls: 'is-hurt'}); if (String(m.id) === uid()) { sfx.play('hit', 0.45); try { Telegram.WebApp.HapticFeedback.impactOccurred('medium'); } catch {} } }
        if (was != null && m.hp > was) floats.push({sel: String(m.id) === uid() ? '[data-bv-hero], [data-ae-member="' + m.id + '"]' : `[data-ae-member="${m.id}"]`, text: '+' + fmt(m.hp - was), cls: 'is-heal'});
        prevHp[m.id] = m.hp;
      }
      const keys = (room.log || []).map(l => l.at + l.text);
      if (!seenLog) { seenLog = new Set(keys); return; }
      const myName = room.members?.find(m => String(m.id) === uid())?.name;
      for (const l of room.log || []) {
        const k = l.at + l.text; if (seenLog.has(k)) continue; seenLog.add(k);
        if (/СВЯЗКА/.test(l.text)) { bigBanner(l.text, /ТРОЙНАЯ/.test(l.text)); sfx.play('magic', 0.5); try { Telegram.WebApp.HapticFeedback.notificationOccurred('success'); } catch {} }
        else if (/^📣/.test(l.text) && !(myName && l.text.startsWith('📣 ' + myName + ':'))) { popup({icon: '📣', text: l.text.replace(/^📣\s*/, '')}); }
        else if (/^(🌀|💢)/.test(l.text)) sfx.play('heavy', 0.4);
      }
    };
    const showFloats = () => {
      while (floats.length) {
        const f = floats.shift(), el = st.body.querySelector(f.sel); if (!el) continue;
        const r = zrect(el), n = h('div', {class: 'ae-float ' + f.cls, style: `left:${r.left + r.width * (0.35 + Math.random() * 0.3)}px;top:${r.top + 18}px`}, f.text);
        document.body.append(n); setTimeout(() => n.remove(), 1100);
      }
    };
    let lastKey = '';
    const volatile = new Set([]);
    const refresh = () => {
      const key = JSON.stringify(state, (k, v) => volatile.has(k) ? (typeof v === 'number' ? v > 0 : v ? 1 : 0) : v);
      if (key === lastKey && !floats.length) return paintCd();
      lastKey = key; st.rerender();
    };
    const absorb = room => {
      feel(room);
      const t = Date.now(), mine = room?.members?.find(m => String(m.id) === uid());
      cdEnd = {}; foeAt = 0; chainEnd = 0; guardEnd = 0; void t; void mine;
    };
    const load = async () => {
      try { state = await api('/api/coop/rooms'); absorb(state?.mine); } catch (e) { toast(cleanError(e)); }
      if (!openPanelState || openPanelState !== st) return; refresh();
    };
    const post = async (path, body, okMsg) => {
      const fast = path === '/api/coop/act' || path === '/api/coop/ping';
      if (busy && !fast) return; if (!fast) busy = true;
      try { const r = await api(path, 'POST', body); if (okMsg) toast(okMsg); if (r?.room !== undefined) { state = {...state, mine: r.room}; absorb(r.room); } return r; }
      catch (e) { if (!/восстанавливается|часто/.test(cleanError(e))) toast(cleanError(e)); if (!fast) sfx.play('fail'); } finally { if (!fast) busy = false; refresh(); }
    };
    const claim = async () => {
      const r = await post('/api/coop/claim', {receiptHero:receiptHero()}); const rw = r?.reward; if (!rw) return;
      if (r.alreadyClaimed) return toast('Награда уже получена.');
      const b = B();
      creditClaim(r);
      b.sound?.playVictory?.();
      toast(`Награда: +${fmt(rw.gold)} 🪙 +${fmt(rw.silver)} 🥈 +${fmt(rw.exp)} опыта${rw.fragment ? ' + Осколок вознесения' : ''}`);
      state.mine = null; load();
      const sk = 'aeth_coop_story_' + uid();
      if (!localStorage.getItem(sk)) { localStorage.setItem(sk, '1'); setTimeout(() => { closePanel(); showStory('/assets/story/coop-first-victory.webp', 'Первая победа отряда', 'Плечом к плечу',
        'Последний враг пал, и в глубине подземелья вспыхнули древние руны. Вы вошли сюда чужими людьми, а выходите — отрядом. Король уже слышал о вашем подвиге: впереди подземелья опаснее, а их сокровища — богаче. Зовите друзей и возвращайтесь.', 'Вперёд, к новым походам'); }, 900); }
      refreshQuestBadge();
    };
    const bar = (cur, max, cls) => h('div', {class: 'ae-bar ' + (cls || '')}, h('i', {style: `width:${Math.max(0, Math.min(100, 100 * cur / Math.max(1, max)))}%`}), h('span', {}, `${fmt(cur)} / ${fmt(max)}`));
    const st = openPanel('🤝 Кооп-подземелья', body => {
      if (!state) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      const room = state.mine, lvl = me()?.level || 1;
      if (!room) {
        body.append(h('p', {class: 'ae-note'}, 'Соберите отряд до 3 героев. Лидер ведёт отряд через 7 залов: на развилках он выбирает путь — можно нарваться на элиту, сорваться с карниза или найти сокровище и святилище. В конце — босс. Сила героев считается по уровню и классу. Лекари (друид, паладин) лечат сильнее. Награда — золото, серебро, опыт и шанс на Осколок вознесения.'));
        body.append(h('div', {class: 'ae-pill'}, '🤖 Нет компании? Откройте комнату и возьмите до двух союзников-ботов: танка, лекаря или бойца.'));
        body.append(h('h3', {class: 'ae-h3'}, 'Открыть комнату'));
        for (const d of state.dungeons) body.append(h('div', {class: 'ae-row ae-card'}, h('img', {class: 'ae-dthumb', src: dIcon(COOP_ICONS[d.id] || 'goblin_cave'), alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, d.name), h('div', {class: 'ae-sub'}, `ур. ${d.minLevel}–${d.maxLevel}`)),
          h('button', {class: 'ae-btn ae-primary', disabled: lvl < d.minLevel, onclick: () => post('/api/coop/create', {dungeonId: d.id}, 'Комната открыта. Позовите друзей!')}, lvl < d.minLevel ? `с ${d.minLevel} ур.` : 'Открыть')));
        body.append(h('h3', {class: 'ae-h3'}, 'Открытые комнаты'));
        if (!state.open.length) body.append(h('p', {class: 'ae-empty'}, 'Сейчас никто не ищет союзников.'));
        for (const r of state.open) body.append(h('div', {class: 'ae-row ae-card'}, h('img', {class: 'ae-dthumb', src: dIcon(COOP_ICONS[r.dungeon.id] || 'goblin_cave'), alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, r.dungeon.name),
          h('div', {class: 'ae-sub'}, r.members.map(m => `${m.name} (${m.level})`).join(', ') + ` · ${r.members.length}/3`)),
          h('button', {class: 'ae-btn ae-primary', disabled: !r.fits, onclick: () => post('/api/coop/join', {roomId: r.id}, 'Вы в отряде!')}, r.fits ? 'Войти' : `с ${r.dungeon.minLevel} ур.`)));
        return;
      }
      const meFight = room.members.find(m => String(m.id) === uid());
      battleMode(body, room.status === 'active' && room.phase === 'fight' && room.foe && meFight);
      if (room.status === 'active' && room.phase === 'fight' && room.foe && meFight) {
        // Same screen as the cave fight: every hero acts once per round, then the enemy. Skills for mana, cross-hero combos.
        const f = room.foe, dead = !meFight.hp, mp = meFight.mp ?? 0, acted = !!meFight.acted, waiting = room.waiting || [];
        const onMe = f.intent !== 'aoe' && f.intentText?.includes(meFight.name), kit = heroKit(), comboIds = room.combos || [];
        const chips = [];
        if (f.stunned) chips.push('💫 враг оглушён'); if (f.vuln) chips.push('🎯 враг уязвим'); for (const d0 of f.dots || []) chips.push(`${d0.icon} ${d0.name} · ${d0.left}`);
        if (meFight.barrier) chips.push(`🛡️ ваш щит ${fmt(meFight.barrier)}`); if (meFight.fury) chips.push('📯 ярость +30%');
        const turnText = dead ? 'Вы без сил — союзник может поднять вас зельем' : !acted ? 'Ваш ход — выберите действие' : waiting.length ? `Ждём хода: ${waiting.map(w => w.name).join(', ')}` : 'Ход врага…';
        const act = (action, extra) => () => { if (dead || acted) return; sfx.play(action === 'guard' ? 'shield' : action === 'potion' ? 'potion' : action === 'skill' ? 'magic' : 'hit'); post('/api/coop/act', {action, ...(extra || {})}); };
        const party = h('div', {class: 'ae-bv-party'},
          room.setup && String(room.setup.byId) !== uid() && room.setup.combo ? h('div', {class: 'ae-chain' + (comboIds.length ? ' is-ready' : '')}, h('b', {}, `⚡ ${room.setup.by}: ${room.setup.icon} «${room.setup.skill}»`),
            h('div', {}, comboIds.length ? `Ваш атакующий навык сейчас даст связку «${room.setup.combo}»!` : `Готова связка «${room.setup.combo}» — нужен атакующий навык.`)) : '',
          room.setup && String(room.setup.byId) === uid() && room.setup.combo ? h('div', {class: 'ae-chain'}, h('b', {}, `⚡ Вы подготовили связку «${room.setup.combo}»`), h('div', {}, 'Союзник может завершить её своим атакующим навыком.')) : '',
          chips.length ? h('div', {class: 'ae-chips'}, chips.map(c => h('span', {class: 'ae-chip'}, c))) : '',
          h('div', {class: 'ae-bv-members'}, room.members.filter(m => String(m.id) !== uid()).map(m => h('div', {class: 'ae-bv-member' + ((hitUntil[m.id] || 0) > Date.now() ? ' ae-hit' : ''), 'data-ae-member': String(m.id)},
            h('img', {class: 'ae-avatar', src: m.img || heroPortrait(m.classId), alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, `${m.name}${String(m.id) === String(room.hostId) ? ' ⭐' : ''}`), bar(m.hp, m.maxHp, m.hp ? '' : 'is-down'),
              h('small', {}, `${m.hp ? (m.bot ? '🤖 ходит после вас' : m.acted ? '✅ походил(а)' : '⏳ выбирает ход') : '💀 без сил'} · мана ${fmt(m.mp)}/${fmt(m.maxMp)}`)),
            !m.hp && (meFight.potions || 0) > 0 && !acted ? h('button', {class: 'ae-btn', type: 'button', onclick: act('potion', {targetId: m.id})}, '🧪 Поднять') : ''))),
          acted && waiting.length ? h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => confirm(`Не ждать ${waiting.map(w => w.name).join(', ')}? Их ход будет пропущен.`) && post('/api/coop/act', {action: 'hurry'})}, `⏩ Не ждать (${waiting.map(w => w.name).join(', ')})`) : '',
          h('div', {class: 'ae-pings'}, [['help', '🆘 Помощь'], ['guard', '🛡️ Прикрой'], ['combo', '⚡ Связка'], ['focus', '🎯 В атаку'], ['ok', '👍 Ок']].map(([k, t]) => h('button', {type: 'button', class: 'ae-ping', onclick: () => { sfx.play('bell', 0.25); post('/api/coop/ping', {kind: k}); }}, t))));
        const menu = skillsOpen ? skillMenu({mp, disabled: dead || acted, combos: comboIds.map(c => c.id), onClose: () => { skillsOpen = false; st.rerender(); }, onUse: k => { skillsOpen = false; act('skill', {skillId: k.id})(); }}) : null;
        body.append(battleView({
          location: room.dungeon.name, mode: `Зал ${room.stage}/${room.rooms}`, round: `Раунд ${room.round || 1}`,
          scene: room.foe?.boss ? '/assets/battle/arena-boss.webp' : COOP_SCENES[room.dungeon.id] || '/assets/battle/arena-coop.webp', turn: turnText, turnShort: acted ? 'Ожидание' : 'Ваш ход',
          hero: {name: meFight.name, cls: CLASS_RU2[meFight.classId] || meFight.classId, level: meFight.level, hp: meFight.hp, maxHp: meFight.maxHp, mp, maxMp: meFight.maxMp || 100, mpLabel: 'MANA', portrait: heroPortrait(meFight.classId), body: heroBody(meFight.classId)},
          foe: {name: f.name, level: f.boss ? 'Босс' : f.elite ? 'Элита' : 'Враг', hp: f.hp, maxHp: f.maxHp, atk: f.atk, def: f.def, img: coopFoeImg(f.name)},
          note: (room.log || []).at(-1)?.text || room.scene || f.desc,
          intent: f.intentText ? {label: 'Враг после хода отряда:', name: `${f.intentText}${onMe ? ' — это вы!' : ''}`, text: f.intent === 'aoe' ? '💡 Удар по всем: подлечитесь заранее.' : onMe || f.intent === 'heavy' ? '💡 «Защита» снизит урон вдвое и вернёт ману.' : (f.desc || '')} : null,
          series: {label: 'Отряд', value: `Зал ${room.stage} / ${room.rooms}`, sub: room.bonus ? `💰 Бонус награды +${Math.round(room.bonus * 100)}%` : ''},
          actions: [{kind: 'attack', label: 'Атака', disabled: dead || acted, onClick: act('attack')},
            {kind: 'skill', label: 'Навыки', disabled: dead || acted, attr: {'aria-expanded': String(skillsOpen), 'aria-controls': 'combat-skills'}, onClick: () => { skillsOpen = !skillsOpen; st.rerender(); }},
            {kind: 'defend', label: 'Защита (+25% MP)', disabled: dead || acted, onClick: act('guard')},
            {kind: 'potion', label: `Зелье (${potCount(acted ? 0 : meFight.potions || 0)})`, disabled: dead, onClick: () => pickPotion({free: acted ? 0 : meFight.potions || 0, freeText: '+40% HP', onFree: act('potion'), use: async it => !!(await post('/api/coop/act', {action: 'item', item: it}))})}],
          secondary: [{label: 'Покинуть поход', kind: 'leave', onClick: () => confirm('Покинуть отряд?') && post('/api/coop/leave', {}, 'Вы покинули отряд').then(load)}],
          log: room.log.map(l => l.text), menu, extra: party}));
        if (shakeUntil > Date.now()) body.querySelector('[data-bv-foe]')?.classList.add('ae-shake');
        if ((hitUntil[meFight.id] || 0) > Date.now()) body.querySelector('[data-bv-hero]')?.classList.add('ae-shake');
        return;
      }
      body.append(h('div', {class: 'ae-card ae-row'}, h('img', {class: 'ae-dthumb', src: dIcon(COOP_ICONS[room.dungeon.id] || 'goblin_cave'), alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, room.dungeon.name), h('div', {class: 'ae-sub'},
        room.status === 'lobby' ? 'Сбор отряда' : room.status === 'active' ? `Зал ${room.stage} из ${room.rooms}${room.phase === 'choose' ? ' · развилка' : ''}` : room.status === 'won' ? 'Подземелье пройдено!' : 'Отряд пал'))));
      if (room.status === 'active') body.append(h('div', {class: 'ae-stages'}, Array.from({length: room.rooms}, (_, i) => h('i', {class: (i + 1 < room.stage || (room.phase === 'choose' && i + 1 === room.stage)) ? 'is-done' : i + 1 === room.stage ? 'is-now' : '', title: 'Зал ' + (i + 1)}, i + 1 === room.rooms ? '👑' : String(i + 1)))), room.bonus ? h('div', {class: 'ae-pill'}, `💰 Бонус награды +${Math.round(room.bonus * 100)}%`) : '');
      if (room.status === 'active' && room.scene) body.append(h('div', {class: 'ae-scene'}, h('small', {}, `📍 Зал ${room.stage} из ${room.rooms}`), room.scene));
      if (room.foe && room.status === 'active' && room.phase === 'fight') {
        const f = room.foe, me0 = room.members.find(m => String(m.id) === uid());
        const onMe = f.intent !== 'aoe' && me0 && f.intentText && f.intentText.includes(me0.name);
        body.append(h('div', {class: 'ae-card ae-foe' + (f.boss ? ' is-boss' : f.elite ? ' is-elite' : '') + (shakeUntil > Date.now() ? ' ae-shake' : '')},
          h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, (f.boss ? '👑 ' : f.elite ? '⚠️ ' : '👹 ') + f.name), h('span', {class: 'ae-foe-tag'}, f.boss ? 'Босс' : f.elite ? 'Элита' : 'Враг')),
          f.desc ? h('div', {class: 'ae-foe-desc'}, f.desc) : '',
          bar(f.hp, f.maxHp, 'is-foe'),
          h('div', {class: 'ae-sub'}, `⚔️ Атака ${fmt(f.atk)} · 🛡️ Защита ${fmt(f.def)}`),
          f.intentText ? h('div', {class: 'ae-intent is-' + (f.intent || 'strike') + (onMe ? ' is-me' : '')},
            h('span', {class: 'ae-intent-i'}, f.intent === 'aoe' ? '🌀' : f.intent === 'heavy' ? '💢' : '🗡️'),
            h('span', {class: 'ae-grow'}, h('small', {'data-ae-foe-timer': '1'}, 'Следующий ход'), `${f.name} ${f.intentText}${onMe ? ' — это вы!' : ''}`)) : '',
          f.intent === 'aoe' || f.intent === 'heavy' || onMe ? h('div', {class: 'ae-tip'}, f.intent === 'aoe' ? '💡 Удар по всем: подлечите раненых заранее или поставьте «Стену щитов».' : '💡 Нажмите «Прикрыть» — щит примет удар на себя и снизит урон на 60%.') : ''));
        const fx = room.fx || {}, chips = [];
        if (fx.warcry) chips.push('📯 Боевой клич: +25% урона');
        if (fx.wall) chips.push('🧱 Стена щитов: −40% урона по отряду');
        if (fx.mark) chips.push('🎯 Метка: враг получает +30% урона');
        for (const d0 of fx.dots || []) chips.push(`${d0.icon} ${d0.name} · ${d0.left} хода`);
        if (chips.length) body.append(h('div', {class: 'ae-chips'}, chips.map(c => h('span', {class: 'ae-chip'}, c))));
        if (room.chain) body.append(room.chain.preview
          ? h('div', {class: 'ae-chain is-ready'}, h('b', {}, `⚡ ${room.chain.by} открыл(а) связку!`), h('div', {}, `Ваша способность сейчас даст ${room.chain.next === 'triple' ? 'ТРОЙНУЮ связку' : 'связку'} ${room.chain.preview.icon} «${room.chain.preview.name}»`), h('small', {'data-ae-chain-timer': '1'}, ''))
          : h('div', {class: 'ae-chain'}, h('b', {}, '⚡ Связка открыта'), h('div', {}, 'Союзник должен применить свою способность, пока не истекло время.'), h('small', {'data-ae-chain-timer': '1'}, '')));
      }
      if (room.status === 'active' && room.phase === 'choose') {
        body.append(h('h3', {class: 'ae-h3'}, 'Куда ведём отряд? Выбрать может любой'));
        for (const o of room.options) body.append(h('div', {class: 'ae-card ae-path' + (room.myVote === o.id ? ' is-voted' : '')}, h('div', {class: 'ae-row'}, h('span', {class: 'ae-entry-icon'}, o.icon), h('div', {class: 'ae-grow'}, h('b', {}, o.name), h('div', {class: 'ae-sub'}, o.hint)), o.votes ? h('span', {class: 'ae-badge'}, '🗳 ' + o.votes) : ''),
          true ? h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: () => { sfx.play('page'); post('/api/coop/choose', {optionId: o.id}); }}, 'Вести отряд сюда') : h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => post('/api/coop/vote', {optionId: o.id}, 'Голос отдан')}, room.myVote === o.id ? 'Ваш голос ✓' : 'Предложить этот путь')));
      }
      for (const m of room.members) body.append(h('div', {class: 'ae-card ae-member' + ((hitUntil[m.id] || 0) > Date.now() ? ' ae-hit' : ''), 'data-ae-member': String(m.id)}, h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, `${m.name}${String(m.id) === uid() ? ' (вы)' : ''}${String(m.id) === String(room.hostId) ? ' ⭐' : ''}`),
        h('span', {class: 'ae-sub'}, `${CLASS_RU[m.classId] || m.classId} · ${m.level} ур.${m.guardUntil > 0 ? ' · 🛡️ щит' : ''}`)), bar(m.hp, m.maxHp, m.hp ? '' : 'is-down'),
        m.atk ? h('div', {class: 'ae-sub'}, `⚔️ ${fmt(m.atk)} · 🛡️ ${fmt(m.def)}${m.healer ? ' · 💚 лекарь' : ''}${m.spell ? ` · ${m.spell.icon} ${m.spell.name}` : ''}${m.hp ? '' : ' · без сил'}`) : '',
        m.bot && (room.isHost || String(m.owner) === uid()) && room.status === 'lobby' ? h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => post('/api/coop/unbot', {id: m.id}, 'Наёмник отпущен')}, 'Отпустить') : ''));
      const mine = room.members.find(m => String(m.id) === uid());
      if (room.status === 'lobby') {
        const freeComps = (comps || []).filter(c => !room.members.some(m => m.comp && String(m.id) === 'comp:' + c.id));
        if (room.members.length < 3) body.append(h('div', {class: 'ae-card ae-coop-bots'}, h('b', {}, '🛡 Ваши соратники'),
          (me()?.level || 1) < 12 ? h('div', {class: 'ae-sub'}, '🔒 Соратники в коопе — с 12 уровня. Пока можно взять наёмников ниже.') : freeComps.length ? h('div', {class: 'ae-row ae-wrap'}, freeComps.map(c => h('button', {class: 'ae-btn ae-grow' + (c.paid !== false ? ' ae-primary' : ''), type: 'button', disabled: c.paid === false, onclick: () => post('/api/coop/bot', {compId: c.id}, `${c.name} в отряде`)}, `${c.icon} ${c.name} · ${c.lvl} ур.${c.paid === false ? ' · 😴 ждёт жалования' : ''}`)))
            : h('div', {class: 'ae-sub'}, (comps || []).length ? 'Все соратники уже в отряде.' : 'Наймите своих соратников: они растут в уровнях, носят вашу экипировку и не берут долю награды.'),
          h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => { closePanel(); openCompanions(); }}, '🛡 Соратники: прокачка и снаряжение')));
        if (room.isHost && room.members.length < 3) body.append(h('div', {class: 'ae-card ae-coop-bots'}, h('b', {}, '🤖 Наёмники (обычные боты)'),
          h('div', {class: 'ae-sub'}, 'Нет друзей онлайн? Возьмите наёмника — он сам ходит после вас. Наёмники забирают 15% награды.'),
          h('div', {class: 'ae-row'}, [['tank', '🛡️ Танк'], ['heal', '💚 Лекарь'], ['dps', '🔥 Боец']].map(([r, l]) => h('button', {class: 'ae-btn ae-grow', type: 'button', onclick: () => post('/api/coop/bot', {role: r}, 'Наёмник в отряде')}, l)))));
        if (room.isHost) body.append(h('button', {class: 'ae-btn ae-primary ae-wide', disabled: room.members.length < 2, onclick: () => post('/api/coop/start', {}, 'В бой!')}, room.members.length < 2 ? 'Ждём союзника — или возьмите бота' : '⚔️ Начать поход'));
        else body.append(h('p', {class: 'ae-note'}, 'Ждём, когда лидер начнёт поход.'));
        body.append(h('button', {class: 'ae-btn ae-wide ae-coop-share', type: 'button', onclick: () => shareCoop(room)}, '📢 Позвать в общий чат'));
        body.append(h('h3', {class: 'ae-h3'}, 'Позвать друзей'));
        if (!friends.length) body.append(h('p', {class: 'ae-sub'}, 'Добавьте друзей в разделе «Друзья», чтобы звать их одним нажатием.'));
        for (const f of friends) body.append(h('div', {class: 'ae-row ae-card'}, h('span', {class: 'ae-dot' + (f.online ? ' is-on' : '')}), h('b', {class: 'ae-grow'}, `${f.name} (${f.level})`),
          h('button', {class: 'ae-btn', onclick: () => post('/api/coop/invite', {friendId: f.id}, 'Приглашение отправлено в Telegram')}, 'Позвать')));
      }
      if (room.status === 'active' && room.phase === 'fight' && mine) {
        const dead = !mine.hp;
        const actBtn = ([action, label, sub]) => h('button', {class: 'ae-btn ae-act', type: 'button', 'data-ae-act': action, disabled: dead, onpointerdown: e => { e.preventDefault(); e.currentTarget.click(); }, onclick: () => {
          if (dead || (cdEnd[action] || 0) > Date.now()) return;
          sfx.play(action === 'heal' ? 'magic' : action === 'guard' ? 'shield' : action === 'power' ? 'heavy' : 'hit');
          cdEnd[action] = Date.now() + COOP_CD[action]; paintCd(); post('/api/coop/act', {action}); }},
          h('b', {}, label), h('small', {}, `${sub} · ${COOP_CD[action] / 1000} с`), h('i', {class: 'ae-act-cd'}));
        const sp = mine.spell, comboReady = !!room.chain?.preview;
        if (sp) body.append(h('button', {class: 'ae-btn ae-act ae-spell' + (comboReady ? ' is-combo' : ''), type: 'button', 'data-ae-act': 'spell', disabled: dead, onpointerdown: e => { e.preventDefault(); e.currentTarget.click(); }, onclick: () => {
          if (dead || (cdEnd.spell || 0) > Date.now()) return;
          sfx.play('magic'); cdEnd.spell = Date.now() + spellCd; paintCd(); post('/api/coop/act', {action: 'spell'}); }},
          h('b', {}, `${sp.icon} ${sp.name}${comboReady ? ' — СВЯЗКА!' : ''}`), h('small', {}, `${sp.elRu} · ${sp.text} · ${Math.round(sp.cd / 1000)} с`), h('i', {class: 'ae-act-cd'})));
        body.append(h('div', {class: 'ae-grid2 ae-acts'}, COOP_ACTS.map(actBtn)));
        body.append(h('div', {class: 'ae-pings'}, [['help', '🆘'], ['guard', '🛡️'], ['combo', '⚡'], ['focus', '🎯'], ['ok', '👍']].map(([k, ic]) => h('button', {type: 'button', class: 'ae-ping', title: 'Сигнал отряду',
          onclick: () => { sfx.play('bell', 0.25); post('/api/coop/ping', {kind: k}); }}, ic + ' ' + {help: 'Помощь', guard: 'Прикрой', combo: 'Связка', focus: 'В атаку', ok: 'Ок'}[k]))));
        body.append(h('details', {class: 'ae-combos'}, h('summary', {}, '📜 Связки стихий — как работают'),
          h('p', {class: 'ae-sub'}, 'Примените способность сразу после союзника (в течение 4 действий отряда) — сработает связка двух стихий. Третий герой подряд — тройная связка с огромным уроном.'),
          ...[['🔥🌿', 'Огонь + Природа', 'Лесной пожар — горение 3 хода'], ['☯️', 'Свет + Тьма', 'Сумеречный разлом — мощный взрыв'], ['😈', 'Огонь + Тьма', 'Адское пламя — мощный взрыв'],
            ['☀️', 'Огонь + Свет', 'Священный огонь — урон и лечение отряда'], ['☠️', 'Природа + Тьма', 'Гнилая чума — яд 3 хода'], ['🌳', 'Свет + Природа', 'Благословение рощи — урон и лечение'],
            ['🌪️', 'Сила + Природа', 'Удар бури — враг оглушён'], ['🤜', 'Сила + Сила', 'Двойной натиск — враг оглушён'], ['⚔️', 'Сила + Свет', 'Клятва рыцарей — урон и лечение'], ['☄️', 'Сила + Огонь', 'Пылающий натиск — взрыв'], ['🌑', 'Сила + Тьма', 'Удар из тьмы — взрыв']]
            .map(([i, e, t]) => h('div', {class: 'ae-combo-row'}, h('span', {}, i), h('b', {}, e), h('span', {class: 'ae-sub'}, t)))));
        if (dead) body.append(h('p', {class: 'ae-note'}, 'Вы без сил. Союзник может поднять вас лечением.'));
      }
      if (room.status === 'won') body.append(room.reward && !room.reward.claimed ? h('button', {class: 'ae-btn ae-primary ae-wide', onclick: claim}, '🎁 Забрать награду') : h('p', {class: 'ae-note'}, 'Награда получена.'));
      body.append(h('div', {class: 'ae-log'}, room.log.slice().reverse().map(l => h('div', {}, l.text))));
      body.append(h('button', {class: 'ae-btn ae-wide', onclick: () => confirm('Покинуть отряд?') && post('/api/coop/leave', {}, 'Вы покинули отряд').then(load)}, room.status === 'active' ? 'Покинуть поход' : 'Выйти из комнаты'));
    });
    // Cooldowns and the enemy timer tick locally between server updates.
    function paintCd() {
      const t = Date.now();
      for (const btn of st.body.querySelectorAll('[data-ae-act]')) {
        const a = btn.getAttribute('data-ae-act'), left = Math.max(0, (cdEnd[a] || 0) - t), cdEl = btn.querySelector('.ae-act-cd'), full = a === 'spell' ? spellCd : COOP_CD[a];
        btn.classList.toggle('is-cd', left > 0);
        if (cdEl) { const pct = Math.min(100, 100 * left / full); cdEl.style.display = left ? 'flex' : 'none'; cdEl.style.background = `linear-gradient(90deg,#000c ${pct}%,#0006 ${pct}%)`; cdEl.textContent = left ? (left / 1000).toFixed(1) + ' с' : ''; }
      }
      const ft = st.body.querySelector('[data-ae-foe-timer]');
      const sl = state?.mine?.foe?.stepsLeft; if (ft) ft.textContent = state?.mine?.foe?.stunned ? '💫 Враг оглушён — пропустит ход' : sl ? (sl <= 1 ? '⚠️ Враг ударит после следующего действия!' : `Враг ударит через ${sl} действ. отряда`) : '';
      const ct = st.body.querySelector('[data-ae-chain-timer]');
      const cl = state?.mine?.chain?.left; if (ct) ct.textContent = cl ? `Успейте за ${cl} действ. отряда` : 'Время вышло';
    }
    const baseRender = st.rerender; st.rerender = () => { baseRender(); paintCd(); requestAnimationFrame(showFloats); };
    let pollAt = 0; st.timers.push(setInterval(() => { const fight = state?.mine?.status === 'active' && state.mine.phase === 'fight'; if (Date.now() - pollAt < (fight ? 600 : 1500)) return; pollAt = Date.now(); load(); }, 200));
    load(); api('/api/friends').then(r => { friends = r.friends || []; }).catch(() => {});
  }

  // ---------- 9. wiki ----------
  const WIKI = [
    ['🚀 С чего начать', `<p>Создайте героя и выберите класс. Первые бои проходят на <b>Зелёных равнинах</b> (ур. 1–8). Путешествия и бои тратят <b>энергию</b> ⚡: запас <b>100</b>, восстанавливается по 1 каждые 2 минуты. Энергию также дают пиво и самогон в Таверне.</p><p><b>Поселение</b> — сердце игры: рынок, доска поручений, мастерская, кузница, алхимик, арена, дом клана, приют спутников, таверна, причал и шахта. Значки на карточках подсказывают, куда стоит зайти: «🎟️ билеты», «⚗️ можно варить», «🍖 питомец голоден», «✨ загляните».</p>`],
    ['⚔️ Бои', `<p>Бой пошаговый: <b>Атака</b>, <b>Навыки</b> (меню всех навыков героя за ману), <b>Защита</b> (меньше урона и +мана), <b>Зелье</b> и <b>Скрыться</b>. Над врагом показан прогноз его следующего приёма — встаньте в защиту перед сильным ударом.</p><p>Урон уменьшается защитой цели; пробивание брони, крит и сила крита его увеличивают. Вампиризм возвращает часть урона здоровьем. <b>Автобой</b> (Premium) сам ведёт бой по вашим настройкам.</p>`],
    ['✨ Навыки и таланты', `<p>У каждого класса 3–4 навыка, один из них — <b>ульта</b>. <b>Ранг навыка</b> (I–IV) растёт с уровнем и главной характеристикой класса и усиливает урон до ×1.4. Некоторые навыки работают <b>в связке</b>: применённые подряд, они бьют сильнее (метка «Связка»).</p><p><b>Дерево талантов</b> даёт урон навыков, экономию маны, силу и длительность эффектов, добивание, стойки, возврат маны и многое другое. Новые навыки открываются с развитием героя.</p><p>Навыки и таланты работают <b>во всех боях</b>: с монстрами, в коопе, дуэлях и Орде. В коопе, дуэлях и Орде навыки ограничены только маной.</p>`],
    ['🧙 Классы и характеристики', `<p><b>Воин</b>, <b>Рыцарь</b> — танки. <b>Берсерк</b> — физический урон. <b>Разбойник</b>, <b>Ассасин</b> — скорость и взрывной урон. <b>Лучник</b> — дальний бой. <b>Маг</b>, <b>Некромант</b> — магия. <b>Паладин</b>, <b>Друид</b> — урон и лечение.</p><p>За каждый уровень — 5 очков характеристик. <b>🍀 Удача</b> повышает шанс, что найденная вещь станет на ступень реже, и чаще приносит легендарные находки (подробности — в Профиле).</p><p><b>♻️ Сброс характеристик</b>: экран героя или Профиль → «Сбросить». Возвращаются все вложенные очки, уровень, вещи, навыки и таланты не меняются. Первый сброс бесплатный, далее — 50 серебра за уровень героя.</p>`],
    ['🗺️ Локации', `<p>Равнины (1–8) → Шепчущий лес (5–12) → Забытый склеп (8–18) → Тёмный лес (12–25) → Гиблые болота (25–40) → Пылающая пустыня (40–55) → Проклятые земли (55–75) → Демонический разлом (75–90) → Драконий сандор (90–120).</p><p>В каждой земле свои режимы охоты и свои уникальные монстры. Победа над местным боссом открывает новые режимы и награду за освоение региона.</p>`],
    ['🛡️ Снаряжение', `<p>Редкости: обычные, необычные, редкие, эпические, легендарные и мифические. Носить можно вещи любого класса по уровню.</p><p><b>🎁 Находки</b>: после каждой победы есть шанс найти новую вещь под ваш уровень, с босса — всегда. Точные шансы — в разделе «🎲 Редкость и шансы».</p><p><b>👑 Автоодевание</b> (Premium): герой сам надевает вещи, которые делают его сильнее. Переключатель — в сумке.</p><p><b>⬆️ Вещи выше уровня</b>: снаряжение можно надеть, если оно не больше чем на 10 уровней выше героя. Пока герой не дорос, характеристики вещи ослаблены на 6% за каждый уровень разницы (до 40% силы) — когда уровень сравняется, вещь заработает в полную силу.</p><p><b>🗡️ Двуручное оружие</b>: атака ×1.6 по сравнению с обычным оружием того же уровня, но занимает обе руки — щит или второе оружие с ним не надеть (значок «2H» в сумке). 15% нового найденного или созданного оружия выпадает двуручным. Любое оружие, кроме кинжалов, можно перековать в двуручное за золото: откройте оружие в сумке → «⚒️ Перековать в двуручное». Вернуть одноручным нельзя.</p><p><b>⚠️ Угроза</b>: если снаряжение героя намного сильнее обычного для его уровня, монстры в походах становятся крепче и злее (до ×2.6 к здоровью, сильнее бьют и лучше пробивают броню). Зато опыт и золото за них выше — до +50%. Учитывается самая сильная экипировка за последние 15 минут. На арене гладиаторы подстраиваются под силу героя, а раненые монстры (от 15 уровня) впадают в ярость и бьют сильнее.</p>`],
    ['🎲 Редкость и шансы', `<p><b>Редкости</b> (от слабых к сильным): обычная → необычная (×1.15 к характеристикам) → редкая (×1.35) → эпическая (×1.65) → легендарная (×2.1) → мифическая.</p>
<table class="ae-wiki-table"><tr><th>Источник</th><th>Необ.</th><th>Ред.</th><th>Эпич.</th><th>Лег.</th></tr>
<tr><td>Монстр</td><td>7%</td><td>4%</td><td>2%</td><td>0,8%</td></tr>
<tr><td>Босс (всегда)</td><td>—</td><td>25%</td><td>50%</td><td>25%</td></tr>
<tr><td>Мастерская</td><td>27%</td><td>14%</td><td>8%</td><td>5%</td></tr></table>
<p>Плюс обычная добыча монстров и боссов по их собственному списку (например, легендарные клинки с боссов зон). Находки создаются под ваш уровень; у эпических одно особое свойство, у легендарных — два.</p>
<p><b>🍀 Удача</b>: шансы находок умножаются на 1 + (удача − 8) / 40 (до ×3), а у каждой новой вещи есть шанс <b>удача × 0,4%</b> (до 25%) стать на ступень реже. Ваши точные цифры — в Профиле.</p>
<p>Гнёзда для кристаллов: обычные и необычные — 1, редкие и эпические — 2, легендарные и выше — 3.</p>`],
    ['⚒️ Кузница и заточка', `<p>Заточка от +0 до +25, каждая ступень даёт +6% к характеристикам. До +5 — гарантированно, пороги +5/+10/+15/+20 сохраняются при провале. Нужны руда из шахты и трофеи монстров — список и где их добыть написаны прямо в кузнице.</p><p>Нажмите <b>«В кузницу»</b> в меню предмета — кузница откроется сразу с ним. Результат каждой попытки показывается крупно, номер заточки на картинке предмета обновляется сразу.</p>`],
    ['💎 Кристаллы', `<p>Кристалл вставляется в снаряжение и <b>навсегда</b> добавляет характеристику. <b>Создать</b> — в Мастерской (трофеи + 900 серебра), <b>купить</b> — на Рынке во вкладке «Базовый магазин» (1 800–2 700 золота), <b>вставить</b> — в Кузнице или в Сумке.</p><p>Вампиризм, регенерация HP и маны, шанс и сила крита, пробивание брони, уклонение, меткость. <b>Кристаллы крови, яда и пламени</b> дают шанс наложить кровотечение, отравление или поджог при ударе — во всех боях.</p><p>Гнёзда: обычные и необычные вещи — 1, редкие и эпические — 2, легендарные и выше — 3.</p>`],
    ['★ Объединение', `<p>Два <b>одинаковых</b> предмета (название, редкость и ★) объединяются в один со звездой вознесения: каждая ★ даёт <b>+10%</b> к характеристикам, максимум ★5. Остаются лучший уровень и лучшая заточка. Стоимость — серебро. Где: Сумка → «Объединить одинаковые». Надетые, запертые и клановые вещи не участвуют.</p>`],
    ['✦ Вознесение героя', `<p>Арена → «Вознесение». Ранги E → D → C → B → A → S → SS → SSS: победите хранителя и потратьте серебро и <b>Осколки вознесения</b> (с боссов, элит, Орды, коопа, рынка). Ваш ранг вознесения виден всем в профиле.</p>`],
    ['🤝 Кооп-подземелья', `<p>Меню → «Кооп». Лидер открывает комнату, союзники присоединяются (по ссылке в общем чате или приглашению другу). 7 залов, на развилках путь может выбрать любой участник: бой, элита, ловушка, сокровище или святилище. В конце — босс.</p><p>Бой <b>пошаговый, как в пещерах</b>: каждый герой делает ход, затем бьёт враг. Атака, Навыки, Защита (+25% маны) и Зелья (ими можно поднять павшего союзника). Если союзник отошёл — «⏩ Не ждать».</p><p><b>⚡ Связки героев</b>: союзник оглушил или заморозил врага — ваш атакующий навык даёт «Удар по беззащитному» ×1.5; уязвимость — «Сокрушение уязвимого» ×1.4; кровотечение, яд или поджог — «Детонация» ×1.35; ярость, щит или лечение — тоже усиливают. Подходящие навыки подсвечиваются.</p>`],
    ['🌕 Орда', `<p>Меню → «Орда»: бесконечные волны монстров, быстрые бои и автобой (сам выбирает сильнейший навык). Каждый 20-й враг — вожак, сундуки на 20, 40 и 60 убийствах. Стоит 10 энергии.</p><p><b>Кровавая луна</b> (с 10 уровня): лунные чудовища, враги сильнее, награда ×1.75. <b>Выходные Кровавой луны</b> — по субботам и воскресеньям каждый поход идёт в Кровавую луну с наградой ×2 для всех уровней.</p>`],
    ['🏟️ Арена и дуэли', `<p>Билеты арены: каждый день в 00:00 UTC их становится не меньше 5. <b>Дополнительные билеты</b> дают задания («Задания» в быстрой панели): 3 боя на арене (+2), 2 победы на арене (+1), кооп-подземелье, 3 дуэли и 40 монстров Орды (по +1), недельные задания (+3…+5). Лишние билеты сверх 5 не сгорают. <b>Дуэли</b>: вызовите любого героя по нику — с вами сражается его тень с его снаряжением, навыками и талантами. Есть рейтинг и награды, дуэли считаются в задания.</p>`],
    ['📜 Задания и титулы', `<p><b>Доска поручений</b> — задания жителей и короля. <b>«Задания»</b> (быстрая панель) — ежедневные и недельные задания за кооп, дуэли и Орду с наградами и осколками.</p><p><b>Профиль</b>: 23 титула за подвиги, круглые аватарки, ранг вознесения и статистика. Профиль других игроков открывается по нажатию на ник.</p>`],
    ['⛏️ Шахта, алхимия, рыбалка', `<p><b>Шахта</b> — руда для заточки и материалы. <b>Алхимия</b> — зелья и склянки: у ингредиентов видно «есть/нужно», а под рецептом написано, чего не хватает. Энергия алхимии восстанавливается по 1 каждые 20 секунд, новые рецепты открываются с уровнем алхимии. <b>Рыбалка</b> — улов для продажи и рецептов.</p>`],
    ['🐾 Спутники', `<p><b>⭐ Прокачка питомца</b>: питомец получает опыт за каждого монстра (+2), босса (+15, до 600 опыта в день за бои) и за кормление (рыба: обычная +8, необычная +15, редкая +30; миска +12, пир +25). Каждый уровень — +6% к характеристикам питомца, максимум 30 уровень. Уровень у каждого питомца свой и хранится на сервере.</p><p>Спутник помогает в бою и даёт бонус. Лютоволк доступен сразу, остальных создают в Приюте из материалов шахты: фея — горное дело 15, големчик — 25, дракончик — 35, пустотник — 45.</p><p><b>🍖 Кормите питомца</b>: сытость падает за сутки, голодный питомец даёт только половину характеристик. Корм — мясо или рыба из сумки, миска (10 золота) или пир (30 золота). Бот напомнит, когда питомец проголодается.</p>`],
    ['💰 Рынок и торговля', `<p><b>🪙 Одно золото</b>: покупки у игроков, ставки и предложения цены оплачиваются золотом героя, выручка от продаж и возвраты ставок приходят туда же автоматически.</p><p><b>🔨 Аукцион</b> (Рынок → «Аукцион»): выставьте вещь со стартовой ценой и сроком 1, 6, 24 или 48 ч, можно задать цену выкупа. Ставка списывается из кошелька и возвращается, если её перебьют; ставка в последние 2 минуты продлевает торги. Победитель получает вещь, без ставок она вернётся в сумку.</p><p><b>💬 Продажа через чат</b>: в окне вещи «📢 В чат» → укажите цену (или оставьте пустой). Игроки купят сразу или предложат свою цену — деньги предложения резервируются и вернутся, если вы откажете. Ответить на предложения — в «Аукцион → Мои лоты».</p><p><b>💰 Купить показанную вещь</b>: под любой вещью в чате есть кнопка «Купить» — назовите цену, золото зарезервируется. Владелец получит запрос (Рынок → «Аукцион и мои лоты» → «Запросы») и одной кнопкой продаст вещь из сумки. Нет ответа за 2 дня или отказ — золото вернётся.</p><p>Пока вещь продаётся, она хранится у рынка — покупка проходит, даже если продавец не в игре. Налог продавца 3% (с Premium 0%). Обычный рынок «Рыцари» и продажа жителям работают как раньше.</p>`],
    ['🛡️ Кланы', `<p>Создание клана — 100 000 золота (с Premium — 50 000). Каждую неделю клан бьёт <b>Стража клановых врат</b>: один удар в сутки, за победу — опыт клана и золото в казну. Казна тратится на клановые проекты (Арсенал, Исследовательский зал, Снабжение).</p><p><b>Приглашения</b>: в Доме клана — «👥 Позвать друзей» (друг получит приглашение в игре и сообщение от бота) и «📢 В общий чат» (по приглашению из чата сутки могут вступить до 15 героев, даже если набор закрыт).</p><p><b>🏰 Штаб клана</b> (кнопка в Доме клана): <b>ежедневный сундук</b>; <b>бонусы</b> всем участникам — +2% опыта и золота и +3% к шансу редкой добычи за каждый уровень клана (до +30% / +45%); <b>задание дня и недели</b> — общая цель на весь клан, награду получает каждый; <b>вклад</b> — очки за монстров, боссов, дуэли и арену, подземелья, руду, зелья и рейд; <b>рейтинг недели</b> — топ-3 кланов получают золото в казну, опыт и бонус чемпиона (медаль у тега); <b>война кланов</b> — раз в неделю клан сражается с соперником по очкам вклада.</p><p><b>💰 Казна и хранилище</b>: в Доме клана кнопки «Пополнить казну» (золото и серебро, 100 монет = 1 очко вклада) и «Внести вещь» — вещь из сумки переезжает в общее хранилище. Казна также растёт от победы над Стражем, заданий клана (+300 / +1500 🪙), войн и рейтинга. Забирать, выдавать, продавать и разбирать вещи из хранилища могут глава, офицеры и казначей.</p><p><b>⛏️ Руда в казне</b>: напрямую руду внести нельзя. Она приходит за победу над Стражем врат и при <b>разборе вещей из хранилища</b>: участник вносит экипировку («Внести вещь»), а глава, офицер или казначей нажимает «Разобрать» — серебро и руда от разбора идут в казну («Продать» даёт золото). Руда, положенная в хранилище как предмет, в казну не засчитывается. Казна тратится на клановые проекты и повышение уровня клана.</p><p><b>🐲 Рейд</b> — настоящий пошаговый бой со Стражем врат раз в сутки: 12 ходов, навыки, защита, зелья и три фазы босса. Навык с эффектом (оглушение, яд, щит…) оставляет <b>связку</b> следующему соклановцу — его атакующий навык станет сильнее.</p><p><b>Поиск и заявки</b>: «🔍 Найти клан» показывает все кланы; в открытые можно вступить сразу, в закрытые — подать заявку (глава и офицеры принимают её в Штабе). Глава может задать <b>эмблему</b> и <b>приветствие</b> новичкам, а неактивных 3+ дня исключать прямо из списка вклада. В кооп-подземельях с соклановцем награда <b>+20%</b>.</p><p><b>Смена главы</b>: если глава клана не заходит в игру 3 дня, лидерство автоматически переходит к участнику с самым высоким уровнем из тех, кто заходил за последние 3 дня. Бывший глава остаётся офицером. Тег клана <b>[ТЕГ]</b> виден перед ником в чатах и в профиле.</p>`],
    ['👥 Друзья и приглашения', `<p>Меню → «Друзья»: поиск по имени, @username или ID, личные сообщения, сделки, приглашения в кооп.</p><p><b>🎁 Пригласить друга</b>: отправьте свою ссылку. Когда герой друга достигнет 10 уровня, вы оба получите <b>Premium на 3 дня</b>.</p>`],
    ['👑 Premium', `<p>150 ⭐ на 30 дней: автобой и автопродолжение серии, <b>автоодевание</b> лучших вещей, массовая продажа и разбор, офлайн-добыча в шахте, +5 слотов сумки, VIP-метка, скидка 50% на клан и рынок без налога.</p>`],
    ['🔔 Уведомления и новости', `<p>Включите уведомления — бот напомнит о полной энергии, билетах арены, голодном питомце, выходных Кровавой луны, вызовах и друзьях. Все обновления — в меню «Что нового» и в канале <a href="https://t.me/Aethelgardo" target="_blank" rel="noopener">t.me/Aethelgardo</a>.</p>`],
  ];
  function openWiki() {
    openPanel('📖 Вики Аэтельгарда', body => {
      body.append(h('p', {class: 'ae-note'}, 'Короткий справочник: как играть, где что найти и как становиться сильнее.'));
      for (const [title, html] of WIKI) body.append(h('details', {class: 'ae-wiki'}, h('summary', {}, title), h('div', {html})));
    });
  }

  // ---------- 10. story scenes on the first visit of a location ----------
  const STORY = {
    reg_plains: ['/assets/plains-DfAnHj7l.webp', 'Зелёные равнины', 'Когда-то здесь паслись королевские стада. Теперь по лугам рыщут волки и разбойники, а гоблины жгут сторожевые костры у старой мельницы. Стража ждёт того, кто вернёт покой Пастбищам.'],
    reg_whisper_woods: ['/assets/woods-nWSh73gt.webp', 'Шепчущий лес', 'Ветви шепчут чужими голосами. Охотники говорят, что Волчья стая выбрала вожака — огромного зверя с глазами цвета луны. Следы ведут вглубь чащи.'],
    reg_forgotten_crypt: ['/assets/crypt-BTumbge1.webp', 'Забытый склеп', 'Под равнинами спят древние короли. Но кто-то сорвал печати: в катакомбах слышен стук костей и тихое пение некроманта.'],
    reg_forest: ['/assets/forest-B0c-87GO.webp', 'Тёмный лес', 'Солнце не пробивается сквозь вековые кроны. Паутина толщиной с канат, коконы на ветвях… Где-то в глубине Логова ждёт его хозяйка.'],
    reg_swamp: ['/assets/swamp-DLuFAhXR.webp', 'Гиблые болота', 'Трупный газ стелется над топью. Из ила поднимаются твари, о которых молчат даже бывалые наёмники. Каждый шаг может стать последним.'],
    reg_desert: ['/assets/desert-CWB6P9JN.webp', 'Пылающая пустыня', 'Пески хранят пирамиды забытой империи. Скорпионы величиной с боевого коня охраняют их сокровища, а ночью над барханами поёт мёртвый ветер.'],
    reg_cursed: ['/assets/cursed-Lvsw06at.webp', 'Проклятые земли', 'Земля почернела от некромантии. Здесь правит Рыцарь Смерти, и его армия скелетов растёт с каждой ночью.'],
    reg_rift: ['/assets/rift-DTdreQra.webp', 'Демонический разлом', 'Трещина в самой ткани мира извергает адское пламя. Из неё выходят демоны, и если разлом не закрыть — Аэтельгард сгорит.'],
    reg_dragon: ['/assets/cave-dragon-C5DdFomJ.webp', 'Драконий сандор', 'На вечных скалах восседает Древний Дракон Аэтельгор. Легенды говорят: лишь величайший герой королевства может бросить ему вызов.'],
  };
  const storyKey = () => 'aeth_story_seen_v2_' + uid();
  let lastRegion = null, storyInit = false;
  function storyTick() {
    const p = me(); if (!p || !p.userId) return;
    let seen; try { seen = new Set(JSON.parse(localStorage.getItem(storyKey()) || '[]')); } catch { seen = new Set(); }
    if (!storyInit) {
      storyInit = true;
      if (!localStorage.getItem(storyKey())) { if (p.firstJourney) seen.add('reg_plains'); localStorage.setItem(storyKey(), JSON.stringify([...seen])); }
    }
    // First time the hero's current land is a new one: show its scene as soon as no battle, journey or panel is in the way.
    const region = p.currentRegionId;
    if (!region || seen.has(region) || !STORY[region]) return;
    if (region === 'reg_plains' && p.firstJourney) return;
    if (openPanelState || p.worldJourney || document.documentElement.hasAttribute('data-in-combat') || document.querySelector('.ae-story, .ae-travel-card, .fantasy-travel-overlay, .world-travel-overlay')) return;
    seen.add(region); localStorage.setItem(storyKey(), JSON.stringify([...seen]));
    const [img, title, text] = STORY[region];
    showStory(img, 'Новий край', title, text, 'Продовжити шлях');
  }
  // A story window the first time a section is opened (once per hero).
  const STORIES = {
    fortress: ['/assets/story/fortress.webp', 'Крепость клана', 'Камень к камню', 'Клан выбирает холм и закладывает первый камень. Здесь вырастут стены, кузница и сокровищница, а над воротами поднимется ваше знамя. Стройка идёт часами — каждый соклановец может помочь, и стены поднимутся быстрее.', 'Строить крепость'],
    siege: ['/assets/story/siege.webp', 'Набеги', 'Ночь факелов', 'Соседние кланы богатеют, а их стены не так уж высоки. Соберите отряд, пока трубят рога, — у врага будет полчаса, чтобы встать на стены. Победители уносят часть казны, побеждённые получают щит и жажду мести.', 'Готовить набег'],
    hunt: ['/assets/story/hunt.webp', 'Охота клана', 'Карта с драконом', 'У костра охотники раскладывают старую карту: Гидра в болотах, Дракон в каньоне костей, Лич в забытом склепе. Офицеры выбирают цель, а каждый боец раз в сутки идёт в бой. Здоровье чудовища общее — добейте его всем кланом.', 'На охоту'],
    companions: ['/assets/story/companions.webp', 'Казарма', 'Плечом к плечу', 'Старый сержант распахивает ворота казармы: «Одному в эти земли больше не пройти — твари с каждым днём злее. Здесь те, кто готов идти с тобой: щитоносцы, лекари и боевые маги. Нанимай, учи, одевай в своё снаряжение — и они прикроют тебя в самый тяжёлый момент». Казарма открывается постепенно: чем опытнее вы, тем больше она даёт.', 'Войти в казарму'],
    training: ['/assets/story/training.webp', 'Тренировка', 'Пыль учебного двора', 'Деревянные мечи стучат до самого заката. Каждая тренировка приближает соратника к новому уровню — но он никогда не станет сильнее вас самих.', 'Продолжить'],
    crystals: ['/assets/story/crystals.webp', 'Кристаллы', 'Камень, что поёт в стали', 'Мастер вправляет в рукоять кристалл, и клинок отзывается тихим звоном. Каждый кристалл даёт вещи свою силу: вампиризм, крит, кровотечение. Сколько гнёзд — зависит от редкости вещи. Вставленный кристалл навсегда остаётся в ней.', 'К кристаллам'],
    auction: ['/assets/story/auction.webp', 'Аукцион', 'Удар молотка', 'Под сводами зала торгуются за клинки, доспехи и редкие трофеи. Выставьте вещь — пока идут торги, она хранится у рынка, и покупатель получит её, даже если вы не в игре.', 'К торгам'],
    mail: ['/assets/story/mail.webp', 'Колокольчик', 'Вести на чёрных крыльях', 'Королевский ворон приносит всё, что случилось, пока вас не было: продажи, ставки, дуэли, клановые вести и подарки от администрации. Нажмите на событие — и окажетесь там, где нужно.', 'Читать вести']};
  function firstStory(key) { const k = `aeth_story_${key}_${uid()}`, S = STORIES[key]; if (!S || !uid() || localStorage.getItem(k)) return false; localStorage.setItem(k, '1'); setTimeout(() => showStory(...S), 250); return true; }
  function showStory(img, kicker, title, text, button, after) {
    sfx.play('bell');
    const root = h('div', {class: 'ae-story', role: 'dialog', 'aria-label': title},
      h('div', {class: 'ae-story-card'}, h('img', {src: img, alt: ''}), h('div', {class: 'ae-story-text'}, h('small', {}, kicker), h('h2', {}, title), h('p', {}, text),
        h('button', {class: 'ae-btn ae-primary ae-wide', onclick: () => { root.classList.add('is-out'); setTimeout(() => { root.remove(); try { after?.(); } catch {} }, 300); sfx.play('page'); }}, button))));
    document.body.append(root);
  }

  // ---------- 11. sounds ----------
  const sfx = (() => {
    const files = {page: ['page-1', 'page-2'], whoosh: ['whoosh-1', 'whoosh-2'], hit: ['monster-hit-1', 'monster-hit-2', 'monster-hit-3', 'monster-hit-4'], heavy: ['heavy-1', 'heavy-2'],
      shield: ['shield-1', 'shield-2'], magic: ['magic-1', 'magic-2'], bell: ['bell-1'], coins: ['coins-1', 'coins-2'], fail: ['fail-1'], potion: ['potion-1', 'potion-2']};
    const cache = {}; let ctx = null, last = {};
    const muted = () => { try { return localStorage.getItem('aethelgard_sound_muted') === 'true'; } catch { return false; } };
    function play(kind, volume = 0.35) {
      if (muted() || !files[kind]) return;
      const now = performance.now(); if (now - (last[kind] || 0) < 90) return; last[kind] = now;
      const name = files[kind][Math.floor(Math.random() * files[kind].length)];
      try { const a = (cache[name] ||= new Audio('/assets/audio/' + name + '.mp3')).cloneNode(); a.volume = volume; a.play().catch(() => {}); } catch {}
    }
    function tick(freq = 1650, dur = 0.035, vol = 0.05) {
      if (muted()) return;
      try {
        ctx ||= new (window.AudioContext || window.webkitAudioContext)();
        const o = ctx.createOscillator(), g = ctx.createGain(), t = ctx.currentTime;
        o.type = 'triangle'; o.frequency.setValueAtTime(freq, t); o.frequency.exponentialRampToValueAtTime(freq * 0.55, t + dur);
        g.gain.setValueAtTime(vol, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
        o.connect(g).connect(ctx.destination); o.start(t); o.stop(t + dur + 0.01);
      } catch {}
    }
    return {play, tick};
  })();
  document.addEventListener('click', e => {
    const b = e.target.closest?.('button, [role=button], a');
    if (!b || b.disabled) return;
    if (b.closest('nav')) sfx.play('page', 0.25);
    else if (/Продать|Купить|Забрать/i.test(b.textContent || '')) sfx.play('coins', 0.3);
    else sfx.tick();
  }, true);
  const seenPops = new WeakSet();
  function soundScan(root) {
    for (const pop of root.querySelectorAll?.('.combat-damage-pop') || []) {
      if (seenPops.has(pop)) continue; seenPops.add(pop);
      const impact = pop.getAttribute('data-impact') || '', heroSide = !!pop.closest('[class*="combat-damage-hero"],[class*="combat-damage-player"]');
      if (impact === 'critical' || impact === 'super') sfx.play('heavy', 0.4);
      else if (impact.includes('shield')) sfx.play('shield', 0.35);
      else if (heroSide) sfx.play('hit', 0.3);
      else if (/heal|regen/i.test(impact)) sfx.play('magic', 0.3);
    }
  }


  // ---------- admin: grant Premium to a player ----------
  function adminPremiumBlock() {
    let picked = null, results = [];
    const list = h('div', {class: 'ae-admin-list'}), days = h('input', {class: 'ae-input', type: 'number', min: '1', max: '365', value: '30', 'aria-label': 'Дней'});
    const search = h('input', {class: 'ae-input', placeholder: 'Имя, @username или Telegram ID'});
    const status = h('div', {class: 'ae-sub'}, 'Игрок не выбран');
    const paint = () => list.replaceChildren(...results.map(pl => h('button', {type: 'button', class: 'ae-row ae-card ae-click' + (picked?.telegramId === pl.telegramId ? ' is-picked' : ''),
      onclick: () => { picked = pl; status.textContent = `Выбран: ${pl.characterName || pl.displayName} · ур. ${pl.level} · ID ${pl.telegramId}`; paint(); }},
      h('div', {class: 'ae-grow'}, h('b', {}, pl.characterName || pl.displayName || 'Игрок'), h('div', {class: 'ae-sub'}, `${pl.username ? '@' + pl.username + ' · ' : ''}ID ${pl.telegramId} · ур. ${pl.level}`)))));
    const find = async () => { try { results = ((await api('/api/admin/players?search=' + encodeURIComponent(search.value.trim()))).players || []).slice(0, 8); paint(); } catch (e) { toast(cleanError(e)); } };
    search.addEventListener('keydown', e => e.key === 'Enter' && find());
    const grant = async () => {
      if (!picked) return toast('Сначала выберите игрока.');
      const d = Number(days.value); if (!Number.isInteger(d) || d < 1 || d > 365) return toast('Укажите 1–365 дней.');
      if (!confirm(`Выдать Premium на ${d} дн. игроку ${picked.characterName || picked.displayName}?`)) return;
      try { const r = await api('/api/admin/premium/grant', 'POST', {targetId: picked.telegramId, days: d, operationId: uuid4()});
        toast(`Premium выдан до ${new Date(r.premiumUntil).toLocaleDateString('ru-RU')}`); sfx.play('bell'); } catch (e) { toast(cleanError(e)); }
    };
    return h('section', {class: 'ae-admin-premium', 'data-ae-admin': '1'}, h('div', {class: 'ae-h3'}, '👑 Выдать Premium игроку'),
      h('div', {class: 'ae-row'}, search, h('button', {class: 'ae-btn', type: 'button', onclick: find}, 'Найти')), list, status,
      h('div', {class: 'ae-row'}, h('span', {class: 'ae-sub'}, 'Дней'), days, h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: grant}, 'Выдать')));
  }
  function injectAdmin() {
    const title = [...document.querySelectorAll('h1,h2,h3,div,span')].find(e => e.childElementCount === 0 && /Admin Console/.test(e.textContent || ''));
    if (!title) return;
    let box = title; while (box && !(box.scrollHeight > box.clientHeight + 4 && /(auto|scroll)/.test(getComputedStyle(box).overflowY))) box = box.parentElement;
    const host = box || title.closest('[role=dialog]') || title.parentElement?.parentElement;
    if (host && !host.querySelector('[data-ae-admin]')) host.append(adminPremiumBlock());
    if (host && !host.querySelector('[data-ae-admin-promo]')) host.append(adminPromoBlock());
    if (host && !host.querySelector('[data-ae-admin-news]')) host.append(adminNewsBlock());
    if (host && !host.querySelector('[data-ae-admin-mail]')) host.append(adminMailBlock());
    if (host && !host.querySelector('[data-ae-admin-level]')) host.append(adminLevelBlock());
    if (host && !host.querySelector('[data-ae-admin-stats]')) {
      // under the console's own header (with its ✕), never above it
      let head = title; while (head && head.parentElement !== host) head = head.parentElement;
      if (head) { head.after(adminStatsBlock()); head.classList.add('ae-admin-head'); } else host.append(adminStatsBlock());
    }
    // a misplaced block from an older version: move it under the header
    const misplaced = host?.firstElementChild?.matches?.('[data-ae-admin-stats]') ? host.firstElementChild : null;
    if (misplaced) { let head = title; while (head && head.parentElement !== host) head = head.parentElement; if (head) head.after(misplaced); }
  }


  // ---------- premium welcome card ----------
  const welcomeKey = () => 'aeth_premium_welcomed_' + uid();
  function showPremiumWelcome(status) {
    if (document.querySelector('.ae-premium')) return;
    localStorage.setItem(welcomeKey(), status.premiumUntil || String(Date.now()));
    const until = status.premiumUntil ? new Date(status.premiumUntil).toLocaleDateString('ru-RU') : '';
    const perks = ['⚔️ Автобой и его настройки', '🔁 Автопродолжение серии', '🎒 Массовая продажа и разбор', '⛏️ Офлайн-добыча в шахте', '🧳 +5 слотов сумки', '👑 VIP-метка в чате', '🛡️ Клан за 50 000 и рынок без налога'];
    const root = h('div', {class: 'ae-story ae-premium', role: 'dialog', 'aria-label': 'Добро пожаловать в Premium'},
      h('div', {class: 'ae-story-card ae-premium-card'}, h('img', {src: '/assets/premium-welcome-v1.jpg', alt: 'Aethelgard Premium'}),
        h('div', {class: 'ae-story-text'}, h('small', {}, 'Ваш статус повышен'), h('h2', {}, '👑 Добро пожаловать в Premium!'),
          h('p', {}, 'Спасибо, что поддерживаете Аэтельгард! Королевство открывает вам свои лучшие возможности' + (until ? ` — до ${until}.` : '.')),
          h('ul', {class: 'ae-perks'}, perks.map(x => h('li', {}, x))),
          h('button', {class: 'ae-btn ae-primary ae-wide', onclick: () => { root.classList.add('is-out'); setTimeout(() => root.remove(), 300); }}, 'В бой, герой!'))));
    document.body.append(root); sfx.play('bell', 0.5); setTimeout(() => sfx.play('coins', 0.35), 350);
    for (let i = 0; i < 26; i++) root.append(h('i', {class: 'ae-confetti', style: `left:${Math.random() * 100}%;animation-delay:${Math.random() * 0.8}s;background:${['#e5c678', '#f6e2aa', '#a78bfa', '#67e8f9'][i % 4]}`}));
  }
  async function checkPremium() {
    if (!uid()) return false;
    try {
      const st = await api('/api/premium/status');
      if (!st?.active) return false;
      const seen = Date.parse(localStorage.getItem(welcomeKey()) || '') || Number(localStorage.getItem(welcomeKey())) || 0;
      if (seen && seen > Date.now()) return true;
      showPremiumWelcome(st); return true;
    } catch { return false; }
  }
  (function watchInvoice() {
    const wa = window.Telegram?.WebApp;
    if (!wa?.openInvoice || wa.openInvoice.__ae) return;
    const orig = wa.openInvoice.bind(wa);
    const wrapped = (url, cb) => orig(url, status => { try { cb?.(status); } finally { if (status === 'paid') { let n = 0; const t = setInterval(async () => { if (await checkPremium() || ++n > 8) clearInterval(t); }, 1500); } } });
    wrapped.__ae = true; wa.openInvoice = wrapped;
  })();
  const premiumBoot = setInterval(() => { if (uid()) { clearInterval(premiumBoot); setTimeout(checkPremium, 2500); } }, 1000);


  // ---------- dungeon icons + co-op card in the World dungeon list ----------
  const CAVE_ICONS = {'Пещера летучих мышей': 'bat_cave', 'Заброшенная шахта': 'old_mine', 'Паучье логово': 'spider_lair', 'Катакомбы древних королей': 'catacombs', 'Демонический разлом': 'demon_rift', 'Пещера Аэтельгора': 'dragon_cave'};
  const COOP_ICONS = {goblin_cave: 'goblin_cave', spider_den: 'spider_den', crypt_depths: 'crypt_depths', rift_gate: 'rift_gate'};
  const dIcon = key => '/assets/dungeons/dungeon-' + key + '.webp';
  function decorateDungeons() {
    const cards = [];
    for (const el of document.querySelectorAll('main *, .game-dialog-backdrop *, .bottom-sheet-backdrop *')) {
      if (el.childElementCount || !CAVE_ICONS[(el.textContent || '').trim()] || el.closest('.ae-panel')) continue;
      let card = el.parentElement;
      while (card && !(/комнат/.test(card.textContent) && (card.tagName === 'BUTTON' || card.querySelector('button')) && card.getBoundingClientRect().height < 220)) card = card.parentElement;
      if (!card || card.tagName === 'MAIN') continue;
      cards.push(card);
      if ([...card.querySelectorAll('img')].some(i => i.getBoundingClientRect().width > 60)) continue;
      if (card.getAttribute('data-ae-dungeon') !== CAVE_ICONS[el.textContent.trim()]) card.setAttribute('data-ae-dungeon', CAVE_ICONS[el.textContent.trim()]);
    }
    if (cards.length >= 2) {
      let parent = cards[0].parentElement;
      while (parent && !cards.every(c => parent.contains(c))) parent = parent.parentElement;
      let last = cards[cards.length - 1]; while (last && last.parentElement !== parent) last = last.parentElement;
      if (parent && last && parent.tagName !== 'MAIN' && !parent.querySelector(':scope > [data-ae-coop-card]')) {
        const card = h('button', {type: 'button', class: 'ae-coop-card', 'data-ae-coop-card': '1', onclick: () => openCoop()},
          h('span', {class: 'ae-coop-icons'}, ['goblin_cave', 'spider_den', 'rift_gate'].map(k => h('img', {src: dIcon(k), alt: ''}))),
          h('span', {class: 'ae-grow'}, h('b', {}, '🤝 Кооп-подземелья'), h('small', {}, 'До 3 героев · 5 залов · босс · награда каждому')), h('span', {class: 'ae-coop-go'}, '›'));
        parent.insertBefore(card, last.nextSibling);
      }
    }
  }


  // ---------- merge button right inside the bag ----------
  // ---------- Premium: auto-equip better gear ----------
  // Each candidate is tried on for real and kept only if the hero's combat power (the game's own stats) goes up.
  const AUTO_SLOTS = ['weapon', 'offhand', 'helmet', 'armor', 'pants', 'gloves', 'boots', 'amulet', 'ring', 'belt', 'cloak', 'artifact'];
  const CASTER = new Set(['mage', 'necromancer', 'druid', 'paladin']);
  const autoKey = () => 'aeth_autoequip_' + uid();
  const autoOn = () => localStorage.getItem(autoKey()) !== '0';
  let premiumActive = null, premiumAt = 0, autoBusy = false, autoSeen = '';
  async function isPremium() {
    if (premiumActive !== null && Date.now() - premiumAt < 10 * 60e3) return premiumActive;
    premiumAt = Date.now(); try { premiumActive = !!(await api('/api/premium/status'))?.active; } catch { premiumActive = premiumActive || false; }
    return premiumActive;
  }
  function heroPower(st, cls) {
    if (!st) return 0;
    const atk = CASTER.has(cls) ? Math.max(st.magicAttack || 0, st.attack || 0) : Math.max(st.attack || 0, (st.magicAttack || 0) * 0.5);
    return atk * 3 + (st.defense || 0) * 1.5 + (st.magicDefense || 0) + (st.maxHp || 0) * 0.25 + (st.maxMp || 0) * 0.05 + (st.critChance || 0) * 8 + (st.critDamage || 0) * 0.5 + (st.speed || 0) + (st.evasion || 0) * 3;
  }
  const quickScore = i => Object.values(i.stats || {}).reduce((a, v) => a + (Number(v) || 0), 0) * (1 + 0.1 * (i.upgradeLevel || 0)) * (1 + 0.1 * (ascOf(i) || 0));
  const frame = () => new Promise(r => setTimeout(r, 120));
  // Items already judged are remembered on the device, so a restart re-checks nothing; only new items are tried.
  const autoSeenKey = () => 'aeth_autoequip_seen_' + uid();
  const autoSeenIds = () => { try { return new Set(JSON.parse(localStorage.getItem(autoSeenKey()) || '[]')); } catch { return new Set(); } };
  const rememberJudged = ids => { const s = autoSeenIds(); ids.forEach(x => s.add(x)); localStorage.setItem(autoSeenKey(), JSON.stringify([...s].slice(-400))); };
  // Silent swap (the game's own local equip, without its click sound and vibration).
  const swapLocal = (slot, item) => { B().setPlayer(x => {
    if (!x || !x.inventory.some(i => i.id === item.id)) return x;
    const worn = x.equipped?.[slot], inv = x.inventory.filter(i => i.id !== item.id);
    if (worn) inv.push({...worn, isEquipped: false});
    return {...x, inventory: inv, equipped: {...x.equipped, [slot]: {...item, isEquipped: true}}};
  }); syncEquippedSoon(); };
  // Tell the server which of its items the hero really wears (otherwise it refuses to sell / disassemble the old ones).
  let eqSyncTimer = 0, eqSyncSent = '';
  function syncEquippedSoon(delay = 2500) { clearTimeout(eqSyncTimer); eqSyncTimer = setTimeout(syncEquippedNow, delay); }
  async function syncEquippedNow() {
    const p = me(); if (!p?.equipped) return;
    if (p.worldJourney || document.documentElement.hasAttribute('data-in-combat')) return syncEquippedSoon(15000);
    const equipped = Object.fromEntries(Object.entries(p.equipped).filter(([, i]) => i?.serverOwned).map(([slot, i]) => [slot, i.id]));
    const key = uid() + JSON.stringify(equipped); if (key === eqSyncSent) return;
    try { await api('/api/items/equipped-sync', 'POST', {equipped}); eqSyncSent = key; } catch {}
  }
  setTimeout(() => syncEquippedNow(), 9000);
  async function autoEquip(force) {
    const b = B(), p = me(); if (!b?.setPlayer || !p || autoBusy || !autoOn()) return;
    if (p.worldJourney || document.documentElement.hasAttribute('data-in-combat') || openPanelState) return;
    const sig = (p.inventory || []).map(i => i.id).join(',') + '|' + p.level; if (!force && sig === autoSeen) return; autoSeen = sig;
    const judged = force ? new Set() : autoSeenIds(), lvlKey = 'L' + p.level;
    const fresh = (p.inventory || []).filter(i => AUTO_SLOTS.includes(i.type) && !judged.has(i.id + '@' + lvlKey) && !judged.has(i.id));
    if (!fresh.length) return;
    if (!(await isPremium())) return;
    autoBusy = true; const done = [], checked = [];
    try {
      for (const slot of AUTO_SLOTS) {
        const cur = me(); if (!cur || cur.worldJourney || document.documentElement.hasAttribute('data-in-combat')) break;
        const worn = cur.equipped?.[slot];
        if (slot === 'offhand' && isTwoHand(cur.equipped?.weapon)) continue; // both hands are busy
        const cands = fresh.filter(i => i.type === slot && cur.inventory.some(x => x.id === i.id) && !i.serverOwned && !i.isLocked && !i.boundToClan && !i.isEquipped && (i.level || 1) <= (cur.level || 1))
          .filter(i => !worn || quickScore(i) > quickScore(worn) * 0.9).sort((a, c) => quickScore(c) - quickScore(a)).slice(0, 2);
        for (const c of cands) {
          const before = heroPower(B().stats, cur.classId), prev = me().equipped?.[slot], prevOff = slot === 'weapon' && isTwoHand(c) ? me().equipped?.offhand : null;
          swapLocal(slot, c); if (prevOff) unequipSlot('offhand'); await frame();
          const after = heroPower(B().stats, cur.classId);
          if (after > before * 1.002) done.push(c.name);
          else if (prevOff) { if (prev) swapLocal(slot, me().inventory.find(i => i.id === prev.id) || prev); else unequipSlot(slot); await frame(); const off = me().inventory.find(i => i.id === prevOff.id); if (off) swapLocal('offhand', off); }
          else if (prev) swapLocal(slot, me().inventory.find(i => i.id === prev.id) || prev);
          else B().setPlayer(x => { const ue = x?.equipped?.[slot]; if (!ue || ue.id !== c.id) return x; const eq = {...x.equipped}; delete eq[slot]; return {...x, equipped: eq, inventory: [...x.inventory, {...ue, isEquipped: false}]}; });
          if (after <= before * 1.002) await frame();
        }
      }
      checked.push(...fresh.map(i => i.id + '@' + lvlKey));
    } catch (e) { console.warn('ae autoequip', e); }
    finally { rememberJudged(checked); autoBusy = false; autoSeen = (me()?.inventory || []).map(i => i.id).join(',') + '|' + me()?.level; }
    if (done.length) { toast(`👑 Автоодевание: ${done.join(', ')}`); sfx.play('page'); }
  }
  setInterval(() => { autoEquip().catch(() => {}); }, 4000);
  function autoEquipToggle() {
    const on = autoOn();
    return h('button', {type: 'button', class: 'ae-bag-merge ae-autoequip' + (on ? ' has-pairs' : ''), 'data-ae-autoequip': '1', onclick: async () => {
      if (!(await isPremium())) { toast('👑 Автоодевание доступно с Aethelgard Premium.'); return; }
      localStorage.setItem(autoKey(), on ? '0' : '1'); toast(on ? 'Автоодевание выключено' : '👑 Автоодевание включено'); document.querySelector('[data-ae-autoequip]')?.replaceWith(autoEquipToggle()); if (!on) autoEquip(true);
    }}, h('span', {class: 'ae-entry-icon'}, '👑'), h('span', {class: 'ae-grow'}, h('b', {}, `Автоодевание: ${on ? 'вкл' : 'выкл'}`), h('small', {}, 'Premium: сам надевает вещи, которые делают героя сильнее')), h('span', {class: 'ae-coop-go'}, on ? '✓' : '›'));
  }
  // ---------- alchemy: show how many ingredients you have, and why a brew would fail ----------
  function decorateAlchemy() {
    const main = document.querySelector('main'); if (!main || !/Изученные рецепты/.test(main.textContent || '')) return;
    const p = me(); if (!p) return;
    const have = name => (p.inventory || []).reduce((n, i) => n + (i.name === name ? i.stackCount || 1 : 0), 0);
    for (const el of main.querySelectorAll('span, div, code')) {
      if (el.childElementCount) continue;
      const m = (el.dataset.aeIng || el.textContent || '').trim().match(/^(.+?) x(\d+)$/); if (!m) continue;
      if (!el.dataset.aeIng) el.dataset.aeIng = el.textContent.trim();
      const n = have(m[1]), need = Number(m[2]), txt = `${m[1]} ${n}/${need}`;
      if (el.textContent !== txt) el.textContent = txt;
      el.classList.toggle('ae-ing-low', n < need); el.classList.toggle('ae-ing-ok', n >= need);
    }
    for (const btn of main.querySelectorAll('button')) {
      const m = (btn.textContent || '').match(/Сварить\s*·\s*(\d+)\s*(?:энерги|⚗)/); if (!m) continue;
      let card = btn; for (let i = 0; i < 6 && card && !card.querySelector('[data-ae-ing]'); i++) card = card.parentElement;
      const missing = card ? [...card.querySelectorAll('.ae-ing-low')].map(e => e.dataset.aeIng.replace(/ x\d+$/, '')) : [];
      const cost = Number(m[1]), en = p.alchemyEnergy ?? 0, lowEn = en < cost;
      const note = missing.length ? `Не хватает: ${missing.join(', ')}` : lowEn ? `Мало энергии алхимии: ${en}/${cost} — восстановится примерно через ${Math.ceil((cost - en) * 20 / 60)} мин` : '';
      let tag = btn.parentElement.querySelector(':scope > .ae-alch-note');
      if (!note) { tag?.remove(); btn.classList.remove('ae-alch-blocked'); continue; }
      if (!tag) { tag = h('div', {class: 'ae-alch-note'}); btn.after(tag); }
      if (tag.textContent !== '⚠️ ' + note) tag.textContent = '⚠️ ' + note;
      btn.classList.add('ae-alch-blocked');
    }
  }
  setInterval(() => { if (document.hidden) return; try { decorateAlchemy(); } catch {} }, 1000);
  // ---------- forge: a clear result after every upgrade attempt ----------
  let forgeSnap = null;
  function watchForge() {
    const main = document.querySelector('main'), p = me();
    if (!p || !main || !/Заточить до \+|Ковка\.\.\./.test(main.textContent || '')) { forgeSnap = null; return; }
    const items = [...Object.values(p.equipped || {}).filter(Boolean), ...(p.inventory || [])];
    const snap = {lv: new Map(items.map(i => [i.id, {lv: i.upgradeLevel || 0, name: i.name}])), gold: p.gold || 0, silver: p.silver || 0};
    // the «+N» badge on the forge's item pictures, same as on bag tiles
    const byName = new Map(items.map(i => [i.name, i]));
    for (const img of main.querySelectorAll('img')) {
      let box = img.parentElement, it = null;
      for (let k = 0; k < 4 && box && !it; k++, box = box.parentElement) { const t = box.textContent || ''; for (const [nm, i] of byName) if (nm && t.includes(nm)) { it = i; break; } }
      const holder = img.parentElement; if (!it || !holder || !isGear(it) || holder.getBoundingClientRect().width > 120) continue;
      const lv = it.upgradeLevel || 0; let b = holder.querySelector(':scope > .ae-forge-up');
      if (!lv) { b?.remove(); continue; }
      if (!b) { b = h('b', {class: 'ae-forge-up'}); holder.append(b); if (getComputedStyle(holder).position === 'static') holder.style.position = 'relative'; }
      if (b.textContent !== '+' + lv) { b.textContent = '+' + lv; b.classList.remove('is-pop'); void b.offsetWidth; b.classList.add('is-pop'); }
    }
    const prev = forgeSnap; forgeSnap = snap; if (!prev) return;
    for (const [id, cur] of snap.lv) {
      const was = prev.lv.get(id); if (!was || was.lv === cur.lv) continue;
      if (cur.lv > was.lv) { bigBanner(`⚒️ ${cur.name}: +${was.lv} → +${cur.lv}!`, cur.lv >= 10); sfx.play('coins'); try { Telegram.WebApp.HapticFeedback.notificationOccurred('success'); } catch {} }
      else { bigBanner(`💥 Провал: ${cur.name} +${was.lv} → +${cur.lv}`, false); sfx.play('fail'); }
      return;
    }
    if (snap.gold < prev.gold || snap.silver < prev.silver) { bigBanner('💥 Заточка не удалась — уровень сохранён', false); sfx.play('fail'); }
  }
  setInterval(() => { if (document.hidden) return; try { watchForge(); } catch {} }, 300);
  // ---------- crystals: craft or buy, then socket into gear to add a stat (vampirism, crit, bleed…) ----------
  const GEMS = [
    {id: 'vamp', name: 'Кристалл вампиризма', icon: '🩸', stat: 'vampirism', value: 3, unit: '%', label: 'Вампиризм', recipe: [['Острый клык', 3], ['Магическая эссенция', 1]], gold: 2700},
    {id: 'life', name: 'Кристалл жизни', icon: '💚', stat: 'hpRegen', value: 5, unit: '', label: 'Регенерация HP', recipe: [['Лечебная трава', 5], ['Горный корень', 1]], gold: 1800},
    {id: 'mana', name: 'Кристалл маны', icon: '💧', stat: 'mpRegen', value: 3, unit: '', label: 'Регенерация маны', recipe: [['Лунная пыльца', 3]], gold: 1800},
    {id: 'fury', name: 'Кристалл ярости', icon: '⚡', stat: 'critChance', value: 4, unit: '%', label: 'Шанс крита', recipe: [['Острый клык', 2], ['Огненный цветок', 1]], gold: 2700},
    {id: 'ruin', name: 'Кристалл разрушения', icon: '💥', stat: 'critDamage', value: 15, unit: '%', label: 'Сила крита', recipe: [['Огненный цветок', 2], ['Магическая эссенция', 1]], gold: 2700},
    {id: 'pierce', name: 'Кристалл пробоя', icon: '🗡️', stat: 'armorPenetration', value: 5, unit: '', label: 'Пробивание брони', recipe: [['Медная монета гоблинов', 5], ['Горный корень', 1]], gold: 2100},
    {id: 'shadow', name: 'Кристалл тени', icon: '🌫️', stat: 'evasion', value: 3, unit: '', label: 'Уклонение', recipe: [['Волчья шкура', 4], ['Лунная пыльца', 1]], gold: 2100},
    {id: 'aim', name: 'Кристалл точности', icon: '🎯', stat: 'accuracy', value: 6, unit: '', label: 'Меткость', recipe: [['Медная монета гоблинов', 3], ['Волчья шкура', 2]], gold: 1800},
    {id: 'bleed', name: 'Кристалл крови', icon: '🔴', stat: 'bleedChance', value: 10, unit: '%', label: 'Шанс кровотечения при ударе', recipe: [['Острый клык', 3], ['Мясо вепря', 3]], gold: 2400},
    {id: 'venom', name: 'Кристалл яда', icon: '🧪', stat: 'poisonChance', value: 10, unit: '%', label: 'Шанс отравления при ударе', recipe: [['Ядовитая железа', 4]], gold: 2400},
    {id: 'flame', name: 'Кристалл пламени', icon: '🔥', stat: 'burnChance', value: 10, unit: '%', label: 'Шанс поджога при ударе', recipe: [['Огненный цветок', 3]], gold: 2400}];
  const GEM_SILVER = 900;
  const GEM_SLOTS = {common: 1, uncommon: 1, rare: 2, epic: 2, legendary: 3, mythic: 3, ancient: 3, divine: 3};
  const STAT_RU = Object.fromEntries(GEMS.map(g => [g.stat, g.label]));
  const gemItem = g => ({id: 'gem_' + g.id + '_' + uuid4().slice(0, 8), templateId: 'ae_gem_' + g.id, name: g.name, type: 'material', rarity: 'epic', level: 1, upgradeLevel: 0, icon: g.icon,
    description: `Вставьте в снаряжение: ${g.label} +${g.value}${g.unit}.`, stats: {}, sellPrice: 50, disassembleYield: {}, stackCount: 1});
  const gemCount = (p, g) => (p.inventory || []).reduce((n, i) => n + (i.templateId === 'ae_gem_' + g.id ? i.stackCount || 1 : 0), 0);
  const matCount = (p, name) => (p.inventory || []).reduce((n, i) => n + (i.name === name ? i.stackCount || 1 : 0), 0);
  function takeFromBag(inv, pred, count) {
    let left = count; const out = [];
    for (const i of inv) { if (left > 0 && pred(i)) { const n = i.stackCount || 1, use = Math.min(n, left); left -= use; if (n - use > 0) out.push({...i, stackCount: n - use}); } else out.push(i); }
    return left > 0 ? null : out;
  }
  function addGem(inv, g, n = 1) {
    const i = inv.findIndex(x => x.templateId === 'ae_gem_' + g.id);
    if (i >= 0) { const c = inv.slice(); c[i] = {...c[i], stackCount: (c[i].stackCount || 1) + n}; return c; }
    return [...inv, {...gemItem(g), stackCount: n}];
  }
  // ---------- crystals made visible: sockets on item tiles + a «💎 Кристаллы» block in the item sheet ----------
  const gemOf = id => GEMS.find(g => g.id === id);
  const gemFx = g => `${g.label} +${g.value}${g.unit}`;
  let gemLastItem = null;
  document.addEventListener('click', e => { const t = e.target.closest?.('[data-inventory-item], [data-equipment-slot], [data-modern-equipment-slot]'); if (t) gemLastItem = t.dataset.inventoryItem ? {id: t.dataset.inventoryItem} : {slot: t.dataset.equipmentSlot || t.dataset.modernEquipmentSlot}; }, true);
  const findGear = ref => { const p = me(); if (!p || !ref) return null; return ref.id ? (p.inventory || []).find(i => i.id === ref.id) || Object.values(p.equipped || {}).find(i => i?.id === ref.id) : p.equipped?.[ref.slot] || null; };
  const isSocketable = i => i && ['weapon', 'offhand', 'helmet', 'armor', 'pants', 'gloves', 'boots', 'amulet', 'ring', 'belt', 'cloak', 'artifact'].includes(i.type);
  function paintGemSockets() {
    const p = me(); if (!p) return;
    for (const t of document.querySelectorAll('[data-inventory-item], [data-equipment-slot], [data-modern-equipment-slot]')) {
      const it = t.dataset.inventoryItem ? (p.inventory || []).find(i => i.id === t.dataset.inventoryItem) : p.equipped?.[t.dataset.equipmentSlot || t.dataset.modernEquipmentSlot];
      const old = t.querySelector(':scope > .ae-gem-sockets');
      if (!isSocketable(it)) { old?.remove(); continue; }
      const gems = it.gems || [], max = GEM_SLOTS[it.rarity] || 1, sig = gems.join(',') + '/' + max;
      if (old && old.dataset.sig === sig) continue;
      const el = h('span', {class: 'ae-gem-sockets', 'data-sig': sig, title: gems.length ? 'Кристаллы: ' + gems.map(id => { const g = gemOf(id); return g ? `${g.name} (${gemFx(g)})` : id; }).join(', ') : `Пустых гнёзд: ${max}`},
        ...Array.from({length: max}, (_, k) => { const g = gemOf(gems[k]); return h('i', {class: g ? 'is-on' : ''}, g ? g.icon : ''); }));
      if (old) old.replaceWith(el); else t.append(el);
    }
  }
  function paintGemSheet() {
    const sheet = document.querySelector('.inventory-item-sheet'); if (!sheet) return;
    const it = findGear(gemLastItem); const old = sheet.querySelector('[data-ae-gem-sheet]');
    if (!isSocketable(it)) { old?.remove(); return; }
    const gems = it.gems || [], max = GEM_SLOTS[it.rarity] || 1, sig = it.id + ':' + gems.join(',') + '/' + max;
    if (old && old.dataset.sig === sig) return;
    const box = h('div', {class: 'ae-gem-sheet', 'data-ae-gem-sheet': '1', 'data-sig': sig},
      h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, `💎 Кристаллы · ${gems.length}/${max}`), h('small', {class: 'ae-sub'}, `${RARITY_RU[it.rarity] ? RARITY_RU[it.rarity][0].toUpperCase() + RARITY_RU[it.rarity].slice(1) + ' · ' : ''}гнёзд: ${max}`)),
      ...Array.from({length: max}, (_, k) => { const g = gemOf(gems[k]);
        return g ? h('div', {class: 'ae-gem-line'}, h('span', {class: 'ae-gem-ic'}, g.icon), h('span', {class: 'ae-grow'}, h('b', {}, g.name), h('small', {}, `Гнездо ${k + 1} · даёт: ${gemFx(g)}`)), h('span', {class: 'ae-gem-val'}, `+${g.value}${g.unit}`))
          : h('div', {class: 'ae-gem-line is-empty'}, h('span', {class: 'ae-gem-ic'}, '◯'), h('span', {class: 'ae-grow'}, h('b', {}, 'Пустое гнездо'), h('small', {}, `Гнездо ${k + 1} · сюда можно вставить кристалл`))); }),
      gems.length ? h('small', {class: 'ae-sub'}, 'Прибавки кристаллов уже входят в характеристики вещи — в сравнении ниже они отмечены 💎. Кристалл нельзя вынуть.') : '',
      gems.length < max ? h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', onclick: () => { document.querySelector('.inventory-item-sheet')?.closest('[role=dialog], .game-dialog-backdrop')?.querySelector('button[aria-label="Закрыть"]')?.click(); setTimeout(() => openGems('apply'), 200); }}, '💎 Вставить кристалл') : '');
    if (old) old.replaceWith(box); else { const anchor = [...sheet.querySelectorAll('*')].find(e => !e.childElementCount && /^СРАВНЕНИЕ С ТЕКУЩИМ$/i.test((e.textContent || '').trim()))?.parentElement; if (anchor) anchor.before(box); else sheet.append(box); }
    // mark the comparison rows that come from crystals
    const labels = new Map(gems.map(id => gemOf(id)).filter(Boolean).map(g => [g.label.toLowerCase(), g]));
    for (const e of sheet.querySelectorAll('span, div, td, dt')) { if (e.childElementCount || e.closest('[data-ae-gem-sheet]') || e.dataset.aeGemMark) continue;
      const g = labels.get((e.textContent || '').trim().toLowerCase()); if (g) { e.dataset.aeGemMark = '1'; e.append(h('span', {class: 'ae-gem-mark', title: `от кристалла: ${g.name}`}, ' 💎')); } }
  }
  setInterval(() => { if (document.hidden) return; try { paintGemSockets(); paintGemSheet(); } catch (e) { console.warn('ae gems view', e); } }, 700);
  // The server keeps the count of each player's crystals; the bag is trimmed to it (crystals never appear from nowhere).
  let gemBusy = false, gemSyncAt = 0;
  async function syncGems(lower) {
    const p = me(); if (!p || gemBusy || claimBusy || walletBusy) return;
    const local = Object.fromEntries(GEMS.map(g => [g.id, (p.inventory || []).reduce((n, i) => n + (i.templateId === 'ae_gem_' + g.id && !i.serverOwned ? i.stackCount || 1 : 0), 0)]));
    let r; try { r = await api('/api/items/gems/sync', 'POST', {gems: local, lower: !!lower}); } catch { return; }
    gemSyncAt = Date.now(); if (gemBusy) return;
    const allow = r.gems || {}; if (!GEMS.some(g => local[g.id] > (allow[g.id] || 0))) return;
    B()?.setPlayer(cur => { if (!cur) return cur; const left = {...allow};
      const inventory = cur.inventory.flatMap(i => { const m = /^ae_gem_([a-z]+)$/.exec(i.templateId || ''); if (!m || i.serverOwned) return [i];
        const keep = Math.min(i.stackCount || 1, Math.max(0, left[m[1]] || 0)); left[m[1]] = (left[m[1]] || 0) - keep; return keep > 0 ? [{...i, stackCount: keep}] : []; });
      return {...cur, inventory}; });
  }
  setTimeout(() => syncGems(false), 11000); setInterval(() => { if (!document.hidden && Date.now() - gemSyncAt > 120e3) syncGems(true); }, 30e3);
  const canAct = () => { const p = me(); if (!p) return 'Игра ещё загружается.'; if (p.worldJourney || document.documentElement.hasAttribute('data-in-combat')) return 'Сначала завершите бой или путь.'; return null; };
  // Each place shows its own part: the Forge sockets, the Workshop crafts, the market's basic shop sells.
  const GEM_TITLE = {apply: '💎 Вставить кристалл', craft: '⚒️ Создать кристалл', buy: '🪙 Кристаллы в продаже'};
  const GEM_WHERE = 'Создать кристалл можно в Мастерской, купить — на Рынке во вкладке «Базовый магазин», вставить — в Кузнице или в Сумке.';
  function openGems(tab = 'apply') {
    firstStory('crystals');
    let pick = null; syncGems(true).then(() => { if (openPanelState === st) st.rerender(); });
    const st = openPanel(GEM_TITLE[tab] || GEM_TITLE.apply, body => {
      const p = me(); if (!p) return;
      body.append(h('p', {class: 'ae-note'}, tab === 'apply' ? 'Кристалл вставляется в снаряжение и навсегда добавляет характеристику. Гнёзд: обычные и необычные вещи — 1, редкие и эпические — 2, легендарные и выше — 3.'
        : tab === 'craft' ? `Кристалл создаётся из трофеев с монстров и ${GEM_SILVER} серебра. Готовый кристалл вставьте в снаряжение в Кузнице или Сумке.` : 'Редкий товар заезжих торговцев. Готовый кристалл вставьте в снаряжение в Кузнице или Сумке.'));
      if (tab === 'craft' || tab === 'buy') {
        if (tab === 'craft') body.append(h('div', {class: 'ae-pill'}, `Серебро: ${fmt(p.silver)} · каждый кристалл ${GEM_SILVER} 🥈`));
        else body.append(h('div', {class: 'ae-pill'}, `Золото: ${fmt(p.gold)}`));
        for (const g of GEMS) {
          const have = gemCount(p, g), ok = tab === 'buy' ? (p.gold || 0) >= g.gold : (p.silver || 0) >= GEM_SILVER && g.recipe.every(([n, c]) => matCount(p, n) >= c);
          body.append(h('div', {class: 'ae-card ae-row ae-gem-row'}, h('img', {class: 'ae-gem-img', src: '/assets/items/gear/gem_' + g.id + '.webp', alt: ''}),
            h('div', {class: 'ae-grow'}, h('b', {}, g.name), h('div', {class: 'ae-sub'}, `${g.label} +${g.value}${g.unit}${have ? ` · у вас: ${have}` : ''}`),
              tab === 'craft' ? h('div', {class: 'ae-gem-recipe'}, g.recipe.map(([n, c]) => h('span', {class: matCount(p, n) >= c ? 'ae-ing-ok' : 'ae-ing-low'}, `${n} ${Math.min(matCount(p, n), 999)}/${c}`))) : ''),
            h('button', {type: 'button', class: 'ae-btn' + (ok ? ' ae-primary' : ''), disabled: !ok, onclick: async ev => {
              const err = canAct(); if (err) return toast(err);
              const btnEl = ev.currentTarget; btnEl.disabled = true; gemBusy = true;
              try { await api('/api/items/gems/add', 'POST', {gem: g.id, how: tab, operationId: uuid4()}); }
              catch (e) { gemBusy = false; btnEl.disabled = false; return toast(cleanError(e)); }
              if (tab === 'craft') { // server-held materials must be used up on the server, or the next bag refresh returns them
                const plan = []; for (const [n, c] of g.recipe) { let left = c;
                  for (const i of [...(me().inventory || [])].sort((a, b) => Number(!!a.serverOwned) - Number(!!b.serverOwned))) { if (left <= 0) break; if (i.name !== n || i.isLocked) continue; const use = Math.min(left, i.stackCount || 1); left -= use; if (i.serverOwned) plan.push({id: i.id, count: use}); } }
                if (plan.length) { try { await api('/api/items/consume', 'POST', {items: plan}); } catch (e) { gemBusy = false; btnEl.disabled = false; return toast(cleanError(e)); } }
              }
              B().setPlayer(cur => {
                if (!cur) return cur;
                if (tab === 'buy') { if ((cur.gold || 0) < g.gold) return cur; return {...cur, gold: cur.gold - g.gold, inventory: addGem(cur.inventory, g)}; }
                if ((cur.silver || 0) < GEM_SILVER) return cur;
                let inv = cur.inventory; for (const [n, c] of g.recipe) { inv = takeFromBag(inv, i => i.name === n, c); if (!inv) return cur; }
                return {...cur, silver: cur.silver - GEM_SILVER, inventory: addGem(inv, g)};
              });
              gemBusy = false; sfx.play(tab === 'buy' ? 'coins' : 'magic'); toast(`${g.icon} ${g.name} ${tab === 'buy' ? 'куплен' : 'создан'}`); setTimeout(() => st.rerender(), 120);
            }}, tab === 'buy' ? `${fmt(g.gold)} 🪙` : 'Создать')));
        }
        body.append(h('p', {class: 'ae-sub'}, GEM_WHERE));
        return;
      }
      // apply
      const owned = GEMS.filter(g => gemCount(p, g) > 0);
      if (!owned.length) { body.append(h('p', {class: 'ae-empty'}, 'У вас нет кристаллов. ' + GEM_WHERE)); return; }
      body.append(h('h3', {class: 'ae-h3'}, '1. Выберите кристалл'));
      body.append(h('div', {class: 'ae-gem-pick'}, owned.map(g => h('button', {type: 'button', class: 'ae-btn ae-gem-chip' + (pick === g.id ? ' is-on' : ''), onclick: () => { pick = g.id; st.rerender(); }}, h('img', {class: 'ae-gem-chip-img', src: '/assets/items/gear/gem_' + g.id + '.webp', alt: ''}), ` ${g.label} +${g.value}${g.unit} ×${gemCount(p, g)}`))));
      if (!pick) return;
      const g = GEMS.find(x => x.id === pick);
      body.append(h('h3', {class: 'ae-h3'}, '2. Выберите вещь'));
      const worn = Object.entries(p.equipped || {}).filter(([, i]) => i && MARKET_GEAR.has(i.type)).map(([slot, i]) => ({i, slot}));
      const bag = (p.inventory || []).filter(i => MARKET_GEAR.has(i.type)).map(i => ({i, slot: null}));
      const list = [...worn, ...bag].filter(({i}) => !i.boundToClan);
      if (!list.length) body.append(h('p', {class: 'ae-empty'}, 'Нет подходящего снаряжения.'));
      for (const {i, slot} of list) {
        const used = (i.gems || []).length, max = GEM_SLOTS[i.rarity] || 1, full = used >= max;
        body.append(h('button', {type: 'button', class: 'ae-chat-item ae-equip-row', 'data-ae-rarity': i.rarity || 'common', disabled: full, onclick: async ev => {
          const err = canAct(); if (err) return toast(err);
          if (!confirm(`Вставить «${g.name}» в «${i.name}»? Это навсегда.`)) return;
          const gemIt = (me().inventory || []).filter(x => x.templateId === 'ae_gem_' + g.id && !x.isLocked).sort((a, b) => Number(!!a.serverOwned) - Number(!!b.serverOwned))[0];
          if (!gemIt) return toast('Кристалла нет в сумке.');
          { const btnEl = ev.currentTarget; btnEl.disabled = true; gemBusy = true;
            try { await api('/api/items/socket-gem', 'POST', {gem: g.id, gemItemId: gemIt.serverOwned ? gemIt.id : null, gearId: i.serverOwned ? i.id : null}); }
            catch (e) { gemBusy = false; btnEl.disabled = false; toast(cleanError(e)); if (/нет в сумке/i.test(String(e?.message || ''))) syncGems(true).then(() => st.rerender()); return; } }
          B().setPlayer(cur => {
            if (!cur || gemCount(cur, g) < 1) return cur;
            const upd = it => ({...it, stats: {...(it.stats || {}), [g.stat]: (it.stats?.[g.stat] || 0) + g.value}, gems: [...(it.gems || []), g.id], ...(it.aeOver ? {aeOver: {...it.aeOver, diff: -1, base: {...it.aeOver.base, [g.stat]: (it.aeOver.base[g.stat] || 0) + g.value}}} : {})});
            const inv0 = takeFromBag(cur.inventory, x => x.id === gemIt.id, 1); if (!inv0) return cur;
            if (slot) { const e = cur.equipped?.[slot]; if (!e || e.id !== i.id || (e.gems || []).length >= max) return cur; return {...cur, inventory: inv0, equipped: {...cur.equipped, [slot]: upd(e)}}; }
            const idx = inv0.findIndex(x => x.id === i.id); if (idx < 0 || (inv0[idx].gems || []).length >= max) return cur;
            const inv = inv0.slice(); inv[idx] = upd(inv[idx]); return {...cur, inventory: inv};
          }); gemBusy = false;
          sfx.play('magic'); bigBanner(`💎 ${i.name}: ${g.label} +${g.value}${g.unit}`, false); pick = null; setTimeout(() => st.rerender(), 150);
        }}, h('img', {src: iconFor(i) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(i)}),
          h('span', {class: 'ae-grow'}, h('b', {}, `${i.name}${slot ? ' (надето)' : ''}`), h('small', {}, `${RARITY_RU[i.rarity] || ''} · ур. ${i.level || 1} · гнёзд ${used}/${max}`),
            (i.gems || []).length ? h('small', {class: 'ae-chat-item-stats'}, (i.gems || []).map(id => GEMS.find(x => x.id === id)?.icon || '💎').join(' ')) : ''),
          h('span', {class: 'ae-equip-go'}, full ? 'Нет гнёзд' : 'Вставить')));
      }
    });
  }
  // ---------- legendary finds: an extra chance after every victory (the base game has very few legendaries) ----------
  const LEG_NAMES = {
    weapon: {warrior: ['Меч', 'Секира', 'Копьё'], knight: ['Меч', 'Копьё'], paladin: ['Молот', 'Булава'], berserker: ['Секира', 'Молот'], rogue: ['Кинжал'], assassin: ['Кинжал'], archer: ['Лук'], hunter: ['Лук'], mage: ['Посох', 'Жезл'], necromancer: ['Посох', 'Коса'], druid: ['Посох', 'Жезл']},
    offhand: 'Щит', helmet: 'Шлем', armor: 'Доспех', pants: 'Поножи', gloves: 'Перчатки', boots: 'Сапоги', amulet: 'Амулет', ring: 'Кольцо', belt: 'Пояс', cloak: 'Плащ', artifact: 'Реликвия'};
  // Names by rarity; legendary epithets also change with the level tier.
  const GEAR_EPITHETS = {
    uncommon: ['путника', 'странника', 'лесника', 'дозорного', 'следопыта', 'ополченца', 'наёмника', 'охотника'],
    rare: ['ветерана', 'серебряной гвардии', 'северного ветра', 'каменного сердца', 'горного клана', 'ночного дозора', 'лунного света', 'королевской стражи'],
    epic: ['героя', 'бури', 'пламенной клятвы', 'тени', 'звёздного света', 'грома', 'древнего ордена', 'полуночи'],
    legendary: ['Рассвета', 'Падшей звезды', 'Громовержца', 'Лунной охотницы', 'Вечного пламени', 'Безмолвия', 'Древних королей', 'Небесного стража', 'Кровавой луны', 'Драконьего сердца', 'Бездны', 'Первородного света']};
  const GEAR_MULT = {uncommon: 1.15, rare: 1.35, epic: 1.65, legendary: 2.1};
  const GEAR_BONUS = {uncommon: 0, rare: 0, epic: 1, legendary: 2};
  const LEG_BONUS = ['vampirism', 'critChance', 'critDamage', 'hpRegen', 'evasion', 'armorPenetration', 'bleedChance', 'burnChance', 'poisonChance'];
  const LEG_ICON = {weapon: '⚔️', offhand: '🛡️', helmet: '🪖', armor: '🥋', pants: '👖', gloves: '🧤', boots: '👢', amulet: '📿', ring: '💍', belt: '🎗️', cloak: '🧥', artifact: '🔮'};
  function makeGear(p, rarity = 'legendary') {
    const L = Math.max(1, 1 + Math.floor(((p.level || 1) - 1) / 4) * 4), types = Object.keys(LEG_NAMES), type = types[Math.floor(Math.random() * types.length)];
    const pool = type === 'weapon' ? (LEG_NAMES.weapon[p.classId] || ['Меч']) : [LEG_NAMES[type]], base = pool[Math.floor(Math.random() * pool.length)];
    const eps = GEAR_EPITHETS[rarity], epithet = rarity === 'legendary' ? eps[Math.min(eps.length - 1, Math.floor(L / 9))] : eps[Math.floor(Math.random() * eps.length)];
    const m = GEAR_MULT[rarity] || 1, st = {}, caster = CASTER.has(p.classId);
    if (type === 'weapon') { st[caster ? 'magicAttack' : 'attack'] = Math.round((12 + L * 3) * m); st.critChance = Math.round((2 + L / 15) * (m > 1.5 ? 1.5 : 1)); }
    else if (type === 'armor') { st.defense = Math.round((6 + L * 2) * m); st.magicDefense = Math.round((4 + L) * m); st.maxHp = Math.round((25 + L * 9) * m); }
    else if (['helmet', 'offhand', 'pants', 'gloves', 'boots', 'belt', 'cloak'].includes(type)) { st.defense = Math.round((3 + L) * m); st.magicDefense = Math.round((2 + L * 0.6) * m); st.maxHp = Math.round((12 + L * 4) * m); }
    else { st[caster ? 'magicAttack' : 'attack'] = Math.round((4 + L) * m); st.maxHp = Math.round((10 + L * 3) * m); st.critChance = 1 + Math.floor(L / 20); }
    const bonuses = [], picks = LEG_BONUS.slice().sort(() => Math.random() - 0.5).slice(0, GEAR_BONUS[rarity] || 0);
    for (const bonus of picks) { const bg = GEMS.find(g => g.stat === bonus); st[bonus] = (st[bonus] || 0) + Math.round((bg?.value || 3) * (rarity === 'legendary' ? 1.5 : 1)); bonuses.push(STAT_RU[bonus] || bonus); }
    const word = {uncommon: 'Необычная', rare: 'Редкая', epic: 'Эпическая', legendary: 'Легендарная'}[rarity];
    const variant = Math.random() < 0.5 ? 1 : 2;
    return {id: 'loot_' + uuid4(), templateId: `ae_gear_${rarity}_${type}_${L}${variant === 2 ? '_v2' : ''}`, name: `${base} ${epithet}`, type, rarity, level: L, upgradeLevel: 0, icon: LEG_ICON[type] || '✨',
      description: `${word} находка.${bonuses.length ? ' Особые свойства: ' + bonuses.join(', ') + '.' : ''}`, stats: st, sellPrice: Math.round((20 + L * 10) * m), disassembleYield: {silver: Math.round((10 + L * 3) * m)}, stackCount: 1};
  }
  const makeLegendary = p => makeGear(p, 'legendary');
  // ---------- 100 unique named items (levels 3–120): rare finds near the hero's level, collected in «📚 Коллекция» ----------
  const UNIQ_RAW = [["melee","weapon","Тесак Старого Мельника","Им рубили не только хворост, когда у мельницы появились волки."],["any","ring","Перстень Пастушки Эльги","Говорят, с ним овцы сами возвращаются домой."],["any","boots","Сапоги Гонца Равнин","Подошвы стёрты тысячей вестей."],["caster","weapon","Ивовый Прут Знахарки","Пахнет полынью и дождём."],["any","helmet","Шапель Деревенского Старосты","Помята, но честна."],["rogue","weapon","Нож Конокрада Тибо","Тибо поймали. Нож — нет."],["any","belt","Пояс Кузнеца Брана","Широкий, как его ладонь."],["ranged","weapon","Лук Лесника Арвина","Тетива поёт тише ветра."],["any","cloak","Плащ из Шкуры Вожака","Снят с самого злого волка Пастбищ."],["any","gloves","Рукавицы Гоблина-Вора","Пальцы сами тянутся к чужим кошелькам."],["any","amulet","Оберег Сторожевого Костра","Тёплый даже зимой."],["melee","weapon","Секира Лесоруба Ольгерда","Ольгерд рубил деревья. Потом — пауков."],["any","armor","Кожанка Лесного Дозора","На рукаве — выжженная метка дозора."],["any","offhand","Щит Мостового Стражника","Видел больше путников, чем любой трактир."],["caster","weapon","Посох Шёпота Листвы","В тишине слышно, как он шепчет."],["any","pants","Поножи Болотного Ходока","Не промокают. Почти."],["any","ring","Кольцо Паучьей Нити","Тонкое, но не рвётся."],["rogue","weapon","Кинжал Ядовитой Росы","Капля на лезвии не высыхает."],["any","helmet","Капюшон Склепного Сторожа","Сторож всё ещё ищет его."],["ranged","weapon","Арбалет Охотника на Нежить","Болты из серебра и упрямства."],["any","artifact","Фонарь Забытого Склепа","Светит туда, где страшно."],["any","boots","Сапоги Топкой Тропы","Знают, куда ступать."],["melee","weapon","Меч Сержанта Корвина","Корвин держал склеп три ночи."],["any","gloves","Перчатки Травника Мирры","Пахнут мятой и порохом."],["any","cloak","Накидка Ночного Разведчика","Темнее самой ночи."],["caster","weapon","Жезл Болотного Огонька","Ведёт путников в трясину — и врагов тоже."],["any","belt","Кушак Контрабандиста","Семь потайных карманов."],["any","amulet","Клык Матери-Паучихи","Ещё помнит вкус яда."],["any","armor","Кольчуга Пограничной Заставы","Каждое кольцо — чья-то клятва."],["rogue","weapon","Стилет Шепчущего Клинка","Убивает тише, чем говорит."],["any","offhand","Эгида Каменного Тролля","Тролль не одолжил. Пришлось забрать."],["melee","weapon","Молот Горного Кузнеца","Звенит, как наковальня."],["any","ring","Перстень Песчаной Королевы","Королева правила миражами."],["ranged","weapon","Лук Пустынного Ветра","Стрелы летят по ветру, даже против него."],["any","helmet","Тюрбан Караванщика","Хранит прохладу и секреты."],["caster","weapon","Посох Миражей","Враг видит трёх магов вместо одного."],["any","pants","Шаровары Барханного Всадника","Песок не набивается. Это магия."],["any","boots","Сандалии Ловца Скорпионов","Ни одного укуса за сорок лет."],["any","artifact","Скарабей Золотой Гробницы","Шевелится, когда рядом золото."],["melee","weapon","Ятаган Султана Песков","Кривой, как улыбка султана."],["any","armor","Броня Стража Оазиса","Пила воду, а не кровь."],["any","gloves","Наручи Гладиатора Арены","Помнят рёв толпы."],["rogue","weapon","Парные Когти Ассасина Песков","Оставляют следы, похожие на звериные."],["any","cloak","Плащ Проклятого Барона","Барон проклял — плащ остался."],["any","amulet","Медальон Плачущей Вдовы","Иногда слышен плач."],["caster","weapon","Коса Некроманта Мортиса","Срезает не колосья."],["any","offhand","Щит Падшего Паладина","Свет на нём ещё не погас."],["any","belt","Пояс Чумного Лекаря","Склянки звенят, как колокольчики."],["melee","weapon","Меч Рыцаря-Призрака","Проходит сквозь доспехи, как он — сквозь стены."],["any","helmet","Шлем Безголового Всадника","Носить его… странно."],["ranged","weapon","Лук Костяного Егеря","Тетива из сухожилия дракона-нежити."],["any","ring","Кольцо Кровавого Договора","Договор ещё в силе."],["any","boots","Поступь Призрачного Волка","Шаги не оставляют следов."],["rogue","weapon","Кинжал Теневого Палача","Тень бьёт раньше хозяина."],["any","armor","Латы Чёрного Ордена","Орден пал. Латы — нет."],["any","artifact","Череп Пророка","Иногда отвечает на вопросы."],["caster","weapon","Гримуар Запретных Рун","Страницы переворачиваются сами."],["any","gloves","Длань Демонического Кузнеца","Горячая. Всегда."],["any","pants","Поножи Стража Разлома","Выкованы на краю мира."],["melee","weapon","Секира Демоноборца","Рукоять исписана именами павших демонов."],["any","cloak","Мантия Огненного Разлома","Тлеет, но не сгорает."],["any","amulet","Сердце Импа","Бьётся в такт битве."],["ranged","weapon","Лук Багровой Луны","Лучше всего стреляет в полнолуние."],["any","offhand","Щит Адских Врат","Снят с ворот самой Бездны."],["rogue","weapon","Клинки Разломного Странника","Режут даже пространство."],["any","helmet","Корона Падшего Короля","Тяжела не золотом — виной."],["any","belt","Пояс Повелителя Цепей","Цепи гремят при каждом шаге."],["caster","weapon","Жезл Пепельной Ведьмы","Оставляет за собой пепельный след."],["any","ring","Перстень Малгора","Владыка Бездны не любит, когда его носят."],["any","armor","Доспех Кровавого Обсидиана","Холодный, как камень, острый, как стекло."],["melee","weapon","Клинок Драконоборца Эрика","Эрик убил трёх драконов. Четвёртый убил Эрика."],["any","boots","Сапоги Огненной Чешуи","Не горят даже в лаве."],["any","artifact","Яйцо Последнего Дракона","Иногда в нём что-то шевелится."],["ranged","weapon","Лук Драконьего Крыла","Сделан из кости крыла."],["any","gloves","Когти Драконьего Стража","Сжимают меч крепче железа."],["rogue","weapon","Клык Аэтельгора","Яд дракона в каждом порезе."],["any","cloak","Крылья Пепельного Змея","Почти позволяют летать."],["caster","weapon","Посох Драконьего Пламени","Дышит огнём вместо хозяина."],["any","helmet","Шлем Повелителя Драконов","Драконы склоняют головы."],["any","amulet","Глаз Древнего Дракона","Видит сквозь ложь."],["any","pants","Поножи Драконьего Пика","Выкованы у вершины, где рождаются бури."],["melee","weapon","Молот Небесного Грома","Каждый удар — раскат грома."],["any","offhand","Эгида Звёздного Хранителя","На ней карта созвездий."],["any","ring","Кольцо Падающей Звезды","Загадай желание — и бей."],["ranged","weapon","Лук Лунной Охотницы","Стрелы светятся серебром."],["any","belt","Пояс Небесного Воителя","Держит крепче цепей Бездны."],["rogue","weapon","Кинжалы Затмения","В их тени гаснет солнце."],["any","armor","Доспех Эфирного Рыцаря","Почти невесом. Почти неуязвим."],["caster","weapon","Скипетр Звёздного Ядра","Внутри — крошечная звезда."],["any","boots","Сапоги Небесной Тропы","Шагают по облакам."],["any","artifact","Песочные Часы Вечности","Время в них течёт вспять."],["melee","weapon","Меч Первозданного Стража","Был выкован до начала мира."],["any","gloves","Длань Повелителя Вечности","Держит судьбу за горло."],["any","cloak","Плащ из Небесной Слезы","Переливается, как северное сияние."],["ranged","weapon","Лук Последнего Рассвета","Его стрела гасит тьму."],["any","helmet","Венец Прадракона","Носил тот, кто старше драконов."],["rogue","weapon","Клинок Безвременья","Ранит ещё до удара."],["any","amulet","Сердце Аэтельгарда","Бьётся вместе с королевством."],["caster","weapon","Посох Творения","Из него родились первые звёзды."],["melee","weapon","Клинок Короны Аэтельгарда","Меч первого короля. Теперь — твой."]];
  // Even drops on every level: 24 bands of 5 levels, each a themed set of 15 pieces (11 armour/jewellery slots + a weapon for each class group).
  // The hand-written items above take their places in the bands; the rest are named after the band's theme. Rarity does not follow the level.
  const UNIQ_THEMES = [['Пастбищного Дозора', 'Первые защитники равнин держали дозор у пастбищ.'], ['Шепчущего Леса', 'Лес шепчет тем, кто носит его дары.'], ['Паучьего Логова', 'Сплетено из нитей, что не рвутся.'],
    ['Забытого Склепа', 'Найдено среди костей тех, кого забыли.'], ['Топких Болот', 'Пахнет тиной и старой магией.'], ['Каменного Тролля', 'Тяжёлое, как кулак тролля.'], ['Песчаных Барханов', 'Горячее от солнца пустыни.'],
    ['Золотой Гробницы', 'Блестит золотом фараонов.'], ['Проклятого Баронства', 'Проклятие барона всё ещё в силе.'], ['Рыцаря Смерти', 'Холодное, как дыхание нежити.'], ['Чумного Мора', 'Пережило мор — переживёт и бой.'],
    ['Чёрного Ордена', 'Знак ордена, павшего в бездне.'], ['Огненного Разлома', 'Тлеет, но не сгорает.'], ['Пепельной Ведьмы', 'Оставляет пепельный след.'], ['Кровавого Обсидиана', 'Острое, как вулканическое стекло.'],
    ['Владыки Бездны', 'Сила, вырванная у самой Бездны.'], ['Драконьего Пика', 'Выковано у вершины, где рождаются бури.'], ['Огненной Чешуи', 'Не горит даже в лаве.'], ['Аэтельгора', 'Дар последнего великого дракона.'],
    ['Эфирного Рыцаря', 'Почти невесомое, почти неуязвимое.'], ['Звёздного Хранителя', 'На нём карта созвездий.'], ['Небесного Воителя', 'Сияет, как северное небо.'], ['Первозданного Стража', 'Создано до начала мира.'], ['Короны Вечности', 'Достойно первого короля Аэтельгарда.']];
  const UNIQ_SLOTS = [['helmet', 'any', 'Шлем'], ['armor', 'any', 'Доспех'], ['pants', 'any', 'Поножи'], ['gloves', 'any', 'Перчатки'], ['boots', 'any', 'Сапоги'], ['amulet', 'any', 'Амулет'], ['ring', 'any', 'Кольцо'],
    ['belt', 'any', 'Пояс'], ['cloak', 'any', 'Плащ'], ['offhand', 'any', 'Щит'], ['artifact', 'any', 'Реликвия'], ['weapon', 'melee', 'Меч'], ['weapon', 'rogue', 'Кинжал'], ['weapon', 'ranged', 'Лук'], ['weapon', 'caster', 'Посох']];
  const MELEE_NOUN = ['Меч', 'Секира', 'Молот'];
  const UNIQ_RARITY = ['uncommon', 'rare', 'uncommon', 'epic', 'rare', 'uncommon', 'legendary', 'rare', 'uncommon', 'epic', 'rare', 'uncommon', 'legendary', 'rare', 'epic'];  // 5 / 5 / 3 / 2 per set
  const UNIQ_WEIGHT = {uncommon: 6, rare: 4, epic: 2, legendary: 1};
  const UNIQUES = (() => {
    const cells = new Map();  // `${band}:${slot}` → a hand-written item
    UNIQ_RAW.forEach(([group, type, name, lore], i) => { const want = Math.max(1, Math.min(24, Math.ceil(Math.round(3 + i * 117 / 99) / 5))), slot = UNIQ_SLOTS.findIndex(([t, g]) => t === type && (type !== 'weapon' || g === group));
      for (const d of [0, 1, -1, 2, -2, 3, -3, 4, -4]) { const b = want + d; if (b < 1 || b > 24 || cells.has(`${b}:${slot}`)) continue; cells.set(`${b}:${slot}`, {name, lore}); break; } });
    const out = [];
    for (let b = 1; b <= 24; b++) { const [theme, setLore] = UNIQ_THEMES[b - 1];
      UNIQ_SLOTS.forEach(([type, group, noun], k) => { const own = cells.get(`${b}:${k}`), level = 5 * b - 4 + (k % 5);
        const word = type === 'weapon' && group === 'melee' ? MELEE_NOUN[b % 3] : noun;
        out.push({id: `b${String(b).padStart(2, '0')}${type === 'weapon' ? group : type}`, n: out.length + 1, band: b, set: theme, group, type, level,
          name: own?.name || `${word} ${theme}`, lore: own?.lore || setLore, named: !!own, rarity: UNIQ_RARITY[(k + b * 4) % 15],
          bonus: [LEG_BONUS[(b * 3 + k) % LEG_BONUS.length], LEG_BONUS[(b * 5 + k * 2 + 1) % LEG_BONUS.length]]}); }); }
    return out;
  })();
  const UNIQ_TOTAL = UNIQUES.length; window.__aeUniques = UNIQUES;
  const UNIQ_GROUP = {melee: ['warrior', 'knight', 'paladin', 'berserker'], rogue: ['rogue', 'assassin'], ranged: ['archer', 'hunter'], caster: ['mage', 'necromancer', 'druid']};
  const uniqFits = (u, cls) => u.type !== 'weapon' || u.group === 'any' || (UNIQ_GROUP[u.group] || []).includes(cls);
  const uniqFound = p => new Set([...(p?.aeUniques || []), ...[...(p?.inventory || []), ...Object.values(p?.equipped || {})].filter(Boolean).map(i => /^ae_uniq_(b\d{2}[a-z]+)$/.exec(i.templateId || '')?.[1]).filter(Boolean)]);
  function makeUnique(p, u) {
    const L = u.level, m = (GEAR_MULT[u.rarity] || 1) * 1.15, st = {}, caster = CASTER.has(p.classId), type = u.type;
    if (type === 'weapon') { st[caster ? 'magicAttack' : 'attack'] = Math.round((12 + L * 3) * m); st.critChance = Math.round((2 + L / 15) * 1.5); }
    else if (type === 'armor') { st.defense = Math.round((6 + L * 2) * m); st.magicDefense = Math.round((4 + L) * m); st.maxHp = Math.round((25 + L * 9) * m); }
    else if (['helmet', 'offhand', 'pants', 'gloves', 'boots', 'belt', 'cloak'].includes(type)) { st.defense = Math.round((3 + L) * m); st.magicDefense = Math.round((2 + L * 0.6) * m); st.maxHp = Math.round((12 + L * 4) * m); }
    else { st[caster ? 'magicAttack' : 'attack'] = Math.round((4 + L) * m); st.maxHp = Math.round((10 + L * 3) * m); st.critChance = 1 + Math.floor(L / 20); }
    const props = [];
    u.bonus.forEach((bonus, k) => { const bg = GEMS.find(g => g.stat === bonus); st[bonus] = (st[bonus] || 0) + Math.round((bg?.value || 3) * (k === 0 ? 2 : 1)); props.push(STAT_RU[bonus] || bonus); });
    return {id: 'loot_' + uuid4(), templateId: 'ae_uniq_' + u.id, name: u.name, type, rarity: u.rarity, level: L, upgradeLevel: 0, icon: LEG_ICON[type] || '✨',
      description: `📜 Уникальная вещь № ${u.n} из ${UNIQ_TOTAL} · комплект «${u.set}». «${u.lore}» Особые свойства: ${props.join(', ')}.`, stats: st, sellPrice: Math.round((40 + L * 14) * m), disassembleYield: {silver: Math.round((20 + L * 4) * m)}, stackCount: 1};
  }
  // a unique near the hero's level (−8…+2), new ones first
  function rollUnique(p) {
    const L = p.level || 1, have = uniqFound(p), fit = UNIQUES.filter(u => uniqFits(u, p.classId) && u.level <= L + 1);
    const near = fit.filter(u => u.level >= L - 4), pool = (near.length ? near : fit.slice(-6)), fresh = pool.filter(u => !have.has(u.id));
    const list = fresh.length ? fresh : pool; if (!list.length) return null;
    let r = Math.random() * list.reduce((a, u) => a + UNIQ_WEIGHT[u.rarity], 0); for (const u of list) { r -= UNIQ_WEIGHT[u.rarity]; if (r <= 0) return u; } return list[0];  // rarer ones drop less often
  }
  // Drop table after a victory (luck multiplies the chances).
  function rollLoot(boss, luckMul) {
    const r = Math.random();
    if (boss) return r < Math.min(0.6, 0.25 * luckMul) ? 'legendary' : r < 0.75 ? 'epic' : 'rare';
    const t = [['legendary', 0.008], ['epic', 0.02], ['rare', 0.04], ['uncommon', 0.07]]; let acc = 0;
    for (const [rar, c] of t) { acc += c * luckMul; if (r < acc) return rar; }
    return null;
  }
  let killSnap = null;
  function legendaryTick() {
    const p = me(), b = B(); if (!p?.statsSummary || !b?.setPlayer) return;
    const k = {kills: p.statsSummary.monstersKilled || 0, bosses: p.statsSummary.bossesDefeated || 0, uid: p.userId};
    const prev = killSnap; killSnap = k; if (!prev || prev.uid !== k.uid) return;
    const dk = Math.max(0, Math.min(5, k.kills - prev.kills)), db = Math.max(0, Math.min(3, k.bosses - prev.bosses)); if (!dk && !db) return;
    const lm = luckInfo(p).legMul * (1 + (clanX?.clan ? clanX.bonus?.loot || 0 : 0) / 100), found = [];
    for (let i = 0; i < Math.max(0, dk - db); i++) { const r = rollLoot(false, lm); if (r) found.push(r); }
    for (let i = 0; i < db; i++) found.push(rollLoot(true, lm));
    const uniq = []; for (let i = 0; i < Math.max(0, dk - db); i++) if (Math.random() < 0.012 * lm) uniq.push(1); for (let i = 0; i < db; i++) if (Math.random() < 0.08 * lm) uniq.push(1);
    const room = (p.maxInventorySlots || 40) - (p.inventory || []).length; if ((!found.length && !uniq.length) || room <= 0) return;
    const uitems = uniq.slice(0, 1).map(() => rollUnique(p)).filter(Boolean).map(u => makeUnique(p, u));
    const items = [...uitems, ...found.slice(0, Math.max(0, room - uitems.length)).map(r => makeGear(p, r))];
    b.setPlayer(cur => cur && cur.inventory.length + items.length <= (cur.maxInventorySlots || 40) ? {...cur, inventory: [...cur.inventory, ...items], aeUniques: [...new Set([...(cur.aeUniques || []), ...uitems.map(i => i.templateId.slice(8))])]} : cur);
    for (const it of uitems) setTimeout(() => { bigBanner(`📜 Уникальная находка: ${it.name}! (${uniqFound(me()).size} из ${UNIQ_TOTAL} в коллекции)`, true); sfx.play('coins'); }, 900);
    for (const it of items.filter(i => !uitems.includes(i))) {
      if (it.rarity === 'legendary' || it.rarity === 'epic') setTimeout(() => { bigBanner(`${it.rarity === 'legendary' ? '🌟 Легендарная' : '💜 Эпическая'} находка: ${it.name}!`, it.rarity === 'legendary'); sfx.play('coins'); try { Telegram.WebApp.HapticFeedback.notificationOccurred('success'); } catch {} }, 600);
      else setTimeout(() => toast(`🎁 Находка: ${it.name} (${RARITY_RU[it.rarity]})`), 600);
    }
  }
  // ---------- luck: better rarity on found gear and more legendary finds ----------
  const RARITY_UP = {common: 'uncommon', uncommon: 'rare', rare: 'epic', epic: 'legendary'};
  function luckInfo(p) {
    const luck = Number(p?.attributes?.luck) || 0;
    return {luck, bump: Math.min(0.25, luck * 0.004), legMul: Math.max(1, Math.min(3, 1 + (luck - 8) / 40))};
  }
  let knownGear = null;
  function luckTick() {
    const p = me(), b = B(); if (!p?.inventory || !b?.setPlayer) return;
    const ids = new Set(p.inventory.map(i => i.id));
    if (!knownGear || knownGear.uid !== p.userId) { knownGear = {uid: p.userId, ids}; return; }
    const fresh = p.inventory.filter(i => !knownGear.ids.has(i.id) && isGear(i) && !i.serverOwned && RARITY_UP[i.rarity] && !/^(leg_|loot_|merge_|trade_|srv_|coop_|gem_)/.test(i.id));
    knownGear.ids = ids;
    const {bump} = luckInfo(p);
    for (const it of fresh) {
      if (Math.random() >= bump) continue;
      const to = RARITY_UP[it.rarity], stats = Object.fromEntries(Object.entries(it.stats || {}).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * 1.15) : v]));
      b.setPlayer(cur => cur && {...cur, inventory: cur.inventory.map(x => x.id === it.id ? {...x, rarity: to, stats, sellPrice: Math.round((x.sellPrice || 10) * 1.3)} : x)});
      setTimeout(() => { bigBanner(`🍀 Удача! «${it.name}» стал(а) ${RARITY_RU[to]}`, to === 'legendary'); sfx.play('coins'); }, 400);
    }
  }
  // ---------- respec: return every invested attribute point and distribute them again ----------
  const BASE_ATTR = {warrior: {strength: 16, vitality: 15, willpower: 12, agility: 10, luck: 8, spirit: 7, intelligence: 6}, berserker: {strength: 18, agility: 12, intelligence: 5, vitality: 12, luck: 10, spirit: 6, willpower: 11},
    knight: {strength: 14, agility: 9, intelligence: 7, vitality: 18, luck: 6, spirit: 9, willpower: 13}, rogue: {strength: 11, agility: 18, intelligence: 7, vitality: 10, luck: 15, spirit: 6, willpower: 8},
    assassin: {strength: 12, agility: 19, intelligence: 8, vitality: 9, luck: 14, spirit: 5, willpower: 9}, archer: {strength: 11, agility: 17, intelligence: 8, vitality: 10, luck: 12, spirit: 8, willpower: 9},
    mage: {strength: 6, agility: 9, intelligence: 19, vitality: 9, luck: 10, spirit: 15, willpower: 12}, necromancer: {strength: 7, agility: 9, intelligence: 18, vitality: 10, luck: 11, spirit: 14, willpower: 14},
    paladin: {strength: 14, agility: 9, intelligence: 12, vitality: 15, luck: 8, spirit: 13, willpower: 14}, druid: {strength: 11, agility: 11, intelligence: 14, vitality: 13, luck: 10, spirit: 15, willpower: 12}};
  const respecKey = () => 'aeth_respec_used_' + uid();
  const respecInfo = p => {
    const base = BASE_ATTR[p.classId === 'hunter' ? 'archer' : p.classId] || BASE_ATTR.warrior;
    const spent = Object.entries(p.attributes || {}).reduce((n, [k, v]) => n + Math.max(0, (v || 0) - (base[k] ?? v)), 0);
    const free = !localStorage.getItem(respecKey()), cost = free ? 0 : 50 * (p.level || 1);
    return {base, spent, cost, free};
  };
  function doRespec() {
    const p = me(), b = B(); if (!p || !b) return;
    const err = canAct(); if (err) return toast(err);
    const r = respecInfo(p);
    if (!r.spent) return toast('Вложенных очков нет — сбрасывать нечего.');
    if ((p.silver || 0) < r.cost) return toast(`Нужно ${fmt(r.cost)} серебра.`);
    if (!confirm(`Сбросить характеристики? Вернётся ${r.spent} очков, их можно распределить заново.${r.cost ? ` Стоимость: ${fmt(r.cost)} серебра.` : ' Первый сброс — бесплатно.'}`)) return;
    b.setPlayer(cur => {
      if (!cur || (cur.silver || 0) < r.cost) return cur;
      const attrs = {...cur.attributes}; let back = 0;
      for (const [k, v] of Object.entries(attrs)) { const bv = r.base[k]; if (bv != null && v > bv) { back += v - bv; attrs[k] = bv; } }
      return {...cur, attributes: attrs, statPoints: (cur.statPoints || 0) + back, silver: (cur.silver || 0) - r.cost};
    });
    localStorage.setItem(respecKey(), '1'); sfx.play('magic'); bigBanner(`♻️ Возвращено ${r.spent} очков характеристик`, false);
  }
  const respecButton = () => h('button', {type: 'button', class: 'ae-btn ae-wide ae-respec', 'data-ae-respec': '1', onclick: doRespec}, '♻️ Сбросить характеристики');
  function injectRespec() {
    const anchor = [...document.querySelectorAll('main span, main div, main p')].find(e => !e.childElementCount && /^(Свободно очков|Очки характеристик|Свободных очков)/i.test((e.textContent || '').trim()));
    if (!anchor) return;
    const row = anchor.parentElement; if (!row || row.parentElement.querySelector(':scope > [data-ae-respec]')) return;
    row.after(respecButton());
  }
  // ---------- arena: report each finished arena fight (for the arena quests) ----------
  let arenaSnap = null;
  function arenaTick() {
    const p = me(); if (!p) return;
    const cur = {uid: p.userId, rating: Number(p.arenaRating) || 0, tickets: Number(p.arenaTickets) || 0};
    const prev = arenaSnap; arenaSnap = cur; if (!prev || prev.uid !== cur.uid || prev.rating === cur.rating) return;
    const won = cur.rating > prev.rating;
    api('/api/quests/arena', 'POST', {won}).then(() => refreshQuestBadge?.()).catch(() => {});
  }
  function injectBag() {
    const anchor = [...document.querySelectorAll('button')].find(b => /Массовая продажа и разбор/.test(b.textContent || '') && !b.closest('.ae-panel'));
    if (!anchor) return;
    // own block under the bulk-sale section (inside it they looked like part of the bulk sale)
    const sec = anchor.closest('section') || anchor.parentElement;
    for (const old of sec.querySelectorAll(':scope [data-ae-bag-merge], :scope [data-ae-gems], :scope [data-ae-autoequip]')) old.remove();
    let tools = sec.nextElementSibling?.matches?.('[data-ae-bag-tools]') ? sec.nextElementSibling : null;
    if (!tools) { tools = h('div', {class: 'ae-bag-tools', 'data-ae-bag-tools': '1'}, h('div', {class: 'ae-bag-tools-h'}, '🎒 Вещи в сумке')); sec.after(tools); }
    const n = mergeCount(me());
    let btn = tools.querySelector('[data-ae-bag-merge]');
    if (!btn) {
      btn = h('button', {type: 'button', class: 'ae-bag-merge', 'data-ae-bag-merge': '1', onclick: openMerge}, h('span', {class: 'ae-entry-icon'}, '⚒️'), h('span', {class: 'ae-grow'}, h('b', {}), h('small', {})), h('span', {class: 'ae-coop-go'}, '›'));
      tools.append(h('button', {type: 'button', class: 'ae-bag-merge ae-forge-entry', onclick: () => openForge()}, h('span', {class: 'ae-entry-icon'}, '⚒️'), h('span', {class: 'ae-grow'}, h('b', {}, 'Заточить снаряжение'), h('small', {}, 'До +5 — без материалов и всегда успешно')), h('span', {class: 'ae-coop-go'}, '›')));
      tools.append(btn, autoEquipToggle(), h('button', {type: 'button', class: 'ae-bag-merge', 'data-ae-gems': '1', onclick: () => openGems()}, h('span', {class: 'ae-entry-icon'}, '💎'), h('span', {class: 'ae-grow'}, h('b', {}, 'Вставить кристалл'), h('small', {}, 'Вампиризм, крит, кровотечение… в снаряжение')), h('span', {class: 'ae-coop-go'}, '›')));
    }
    const label = n ? `Объединить одинаковые · ${n}` : 'Объединить одинаковые', sub = n ? 'Есть пары для ★ — нажмите, чтобы выбрать' : 'Пар одинаковых вещей пока нет';
    if (btn.querySelector('b').textContent !== label) { btn.querySelector('b').textContent = label; btn.querySelector('small').textContent = sub; btn.classList.toggle('has-pairs', !!n); }
  }


  // ---------- leave a dungeon straight from a "go to settlement first" screen ----------
  function injectDungeonExit() {
    const note = [...document.querySelectorAll('main *, .game-dialog-backdrop *')].find(e => !e.childElementCount && /Сначала завершите поход или покиньте пещеру/.test(e.textContent || '') && e.offsetParent);
    if (!note) return;
    let host = note.parentElement; while (host && !host.querySelector('button')) host = host.parentElement;
    if (!host || host.closest('button') || host.querySelector('[data-ae-leave]')) return;
    host.append(h('button', {type: 'button', class: 'ae-bag-merge ae-leave', 'data-ae-leave': '1', onclick: () => {
      const b = B(); if (!b?.exitDungeon) return toast('Игра ещё загружается.');
      if (!confirm('Покинуть пещеру? Текущий поход закончится, полученные награды останутся.')) return;
      b.exitDungeon(); toast('Вы покинули пещеру. Путь в поселение…'); sfx.play('page');
      setTimeout(() => { const r = B()?.returnToSettlement?.(); if (r && r.success === false && r.message) toast(r.message); }, 400);
    }}, h('span', {class: 'ae-entry-icon'}, '🏃'), h('span', {class: 'ae-grow'}, h('b', {}, 'Покинуть пещеру и идти в поселение'), h('small', {}, 'Поход закончится, полученные награды сохранятся'))));
  }


  // ================= batch 5 =================
  // ---------- item tiles: own icon by name, rarity color, +N, ★, level ----------
  const ITEM_ICONS = [[/меч|клинок|сабл|шпаг|рапир/i, 'sword'], [/секир|топор/i, 'axe'], [/кинжал|нож|стилет/i, 'dagger'], [/\bлук\b|лук |арбалет/i, 'bow'], [/посох|жезл|скипетр|гримуар|том /i, 'staff'],
    [/молот|булав|кистен/i, 'hammer'], [/щит|баклер|тотем|эгида/i, 'shield'], [/шлем|капюшон|корона|маска|шапк|венец/i, 'helmet'], [/нагрудник|доспех|куртк|одеяни|мантия|роба|кольчуг|латы|броня/i, 'armor'],
    [/перчат|рукавиц|наруч/i, 'gloves'], [/сапог|ботин|обувь/i, 'boots'], [/плащ|накидк/i, 'cloak'], [/пояс|кушак/i, 'belt'], [/кольц|перстень/i, 'ring'], [/амулет|кулон|ожерель|медальон|реликви|талисман/i, 'amulet'],
    [/штан|поножи/i, 'pants'], [/кирк/i, 'pickaxe'], [/реторт/i, 'retort'], [/медн.*руд/i, 'copper-ore'], [/золот.*руд/i, 'gold-ore'], [/серебр.*руд/i, 'silver-ore'], [/уголь/i, 'coal-ore'], [/кобальт.*руд/i, 'cobalt-ore'], [/мифрил.*руд/i, 'mithril-ore'], [/адамантит(?!ов)/i, 'adamantite-ore'], [/обсидиан/i, 'obsidian-ore'], [/драконит(?!ов)/i, 'draconite-ore'], [/эфириум(?!н)/i, 'aetherium-ore'], [/руд|слиток/i, 'iron-ore'],
    [/зелье ман|маны/i, 'mana-potion'], [/зелье|склянк|эликсир|настой/i, 'health-potion'], [/трав|лист/i, 'herb'], [/шкур|кож/i, 'hide'], [/клык|зуб|коготь|рог/i, 'fang'], [/мяс|филе|туш/i, 'meat'], [/нить|ткан|шёлк|шелк/i, 'thread'],
    [/кристал|самоцвет|камень|алмаз|рубин/i, 'crystal'], [/печать|знак|жетон|эмблем/i, 'seal'], [/монет/i, 'coin']];
  const RES_ICONS = [[/осколок вознес/i, 'spark'], [/пыль|пыльц/i, 'dust'], [/цвет|лепест/i, 'flower'], [/корень|корн/i, 'root'], [/чешу/i, 'scale'], [/искр/i, 'spark'], [/крыл|перо/i, 'wing'], [/ядро/i, 'core'], [/механизм|шестер/i, 'gear'],
    [/ключ/i, 'key'], [/эссенц|вода|сок|\bяд|железа/i, 'vial'], [/паутин/i, 'web'], [/осколок|кристал/i, 'crystal']];
  // Two art sets (light/leather and dark/plate) plus a per-name tint, so different items look different
  // while copies of the same item always share one icon.
  const GEAR_B = new Set(['armor', 'helmet', 'boots', 'gloves', 'amulet', 'ring', 'belt', 'cloak', 'pants']);
  const HEAVY_RE = /латн|стал|желез|рыцар|кольчуж|тёмн|темн|тен[еия]|демон|драк|костян|орден|страж|воит|паладин|гвард|чёрн|черн|адамант|мифрил|бездн|проклят|король|королев/i;
  const LIGHT_RE = /кож|ткан|шёлк|шелк|охотн|следопыт|странник|рекрут|стартов|прост|льнян|ученик|новичк|лесн|пастух|крестьян/i;
  const HUES = [0, 0, 28, -28, 150, 205, 265];
  const hashStr = str => { let x = 2166136261; for (const c of str) { x ^= c.codePointAt(0); x = Math.imul(x, 16777619); } return x >>> 0; };
  // Our own finds and crystals have their own painted icons (by kind × rarity).
  const OWN_ART_LIST = ["gear_amulet_epic", "gear_amulet_legendary", "gear_amulet_rare", "gear_amulet_uncommon", "gear_armor_epic", "gear_armor_legendary", "gear_armor_rare", "gear_armor_uncommon", "gear_artifact_epic", "gear_artifact_legendary", "gear_artifact_rare", "gear_artifact_uncommon", "gear_axe_epic", "gear_axe_legendary", "gear_axe_rare", "gear_axe_uncommon", "gear_belt_epic", "gear_belt_legendary", "gear_belt_rare", "gear_belt_uncommon", "gear_boots_epic", "gear_boots_legendary", "gear_boots_rare", "gear_boots_uncommon", "gear_bow_epic", "gear_bow_legendary", "gear_bow_rare", "gear_bow_uncommon", "gear_cloak_epic", "gear_cloak_legendary", "gear_cloak_rare", "gear_cloak_uncommon", "gear_dagger_epic", "gear_dagger_legendary", "gear_dagger_rare", "gear_dagger_uncommon", "gear_gloves_epic", "gear_gloves_legendary", "gear_gloves_rare", "gear_gloves_uncommon", "gear_hammer_epic", "gear_hammer_legendary", "gear_hammer_rare", "gear_hammer_uncommon", "gear_helmet_epic", "gear_helmet_legendary", "gear_helmet_rare", "gear_helmet_uncommon", "gear_pants_epic", "gear_pants_legendary", "gear_pants_rare", "gear_pants_uncommon", "gear_ring_epic", "gear_ring_legendary", "gear_ring_rare", "gear_ring_uncommon", "gear_shield_epic", "gear_shield_legendary", "gear_shield_rare", "gear_shield_uncommon", "gear_staff_epic", "gear_staff_legendary", "gear_staff_rare", "gear_staff_uncommon"];
  const OWN_WEAPON = [[/^Секира/, 'axe'], [/^Молот/, 'hammer'], [/^Кинжал/, 'dagger'], [/^Лук/, 'bow'], [/^Посох/, 'staff'], [/^Копь/, 'spear'], [/^Булава/, 'mace'], [/^Коса/, 'scythe'], [/^Жезл/, 'wand'], [/^Меч/, 'sword']];
  // pictures that exist (filled in as art arrives); a missing v2 falls back to v1, a missing new kind to the nearest old one
  const OWN_ART = new Set(OWN_ART_LIST);
  const KIND_FALLBACK = {spear: 'sword', mace: 'hammer', scythe: 'staff', wand: 'staff'};
  function ownIcon(item) {
    const t = String(item?.templateId || '');
    let m = t.match(/^ae_gem_([a-z]+)$/); if (m) return '/assets/items/gear/gem_' + m[1] + '.webp';
    // unique items: one painted icon per kind and era (1–30, 31–60, 61–90, 91–120)
    m = t.match(/^ae_uniq_b(\d{2})([a-z]+)$/); if (m) { const era = Math.min(4, Math.ceil(Number(m[1]) / 6)), k = {melee: 'sword', rogue: 'dagger', ranged: 'bow', caster: 'staff'}[m[2]] || m[2]; return `/assets/items/uniq/uniq-${k}-${era}.webp`; }
    m = t.match(/^ae_gear_(uncommon|rare|epic|legendary)_([a-z]+)_\d+(?:_v(\d))?$/) || t.match(/^ae_leg_([a-z]+)_\d+$/);
    if (!m) return null;
    const isGear = t.startsWith('ae_gear_'), rarity = isGear ? m[1] : 'legendary', type = isGear ? m[2] : m[1], v = isGear && m[3] === '2' ? 2 : 1;
    let kind = type === 'offhand' ? 'shield' : type;
    if (type === 'weapon') kind = (OWN_WEAPON.find(([re]) => re.test(item.name || '')) || [0, 'sword'])[1];
    const pick = k => [v === 2 && `gear_${k}_${rarity}_2`, `gear_${k}_${rarity}`].filter(Boolean).find(f => OWN_ART.has(f));
    const f = pick(kind) || (KIND_FALLBACK[kind] && pick(KIND_FALLBACK[kind]));
    return f ? `/assets/items/gear/${f}.webp` : null; // no picture yet (e.g. swords): the game's own icon
  }
  function iconInfo(item) {
    const own = ownIcon(item); if (own) return {src: own, hue: 0};
    const n = baseName(item || {});
    for (const [re, f] of RES_ICONS) if (re.test(n)) return {src: '/assets/sprites/generated/ui/resources/' + f + '.webp', hue: 0};
    // Gear: the slot type decides the picture (a pants item named «…клинка» must not get a sword); the name only picks the weapon kind.
    const TYPE_ICON = {helmet: 'helmet', armor: 'armor', pants: 'pants', gloves: 'gloves', boots: 'boots', cloak: 'cloak', belt: 'belt', ring: 'ring', amulet: 'amulet', offhand: 'shield', pickaxe: 'pickaxe', alchemyTool: 'retort'};
    const WEAPONS = new Set(['sword', 'axe', 'dagger', 'bow', 'staff', 'hammer']);
    let byType = TYPE_ICON[item?.type];
    if (item?.type === 'weapon') byType = (ITEM_ICONS.find(([re, f]) => WEAPONS.has(f) && re.test(n)) || [0, 'sword'])[1];
    const pairs = byType ? [[/(?:)/, byType]] : ITEM_ICONS;
    for (const [re, f] of pairs) if (re.test(n)) {
      const x = hashStr(n.toLocaleLowerCase());
      const useB = GEAR_B.has(f) && (HEAVY_RE.test(n) || (!LIGHT_RE.test(n) && (x & 1)));
      const gearish = !/ore|potion|herb|hide|fang|meat|thread|crystal|seal|coin|pickaxe|retort/.test(f);
      return {src: useB ? '/assets/sprites/generated/ui/gear/' + f + '.webp' : '/assets/items/sprites/' + f + '.webp', hue: gearish ? HUES[(x >>> 3) % HUES.length] : 0};
    }
    return null;
  }
  const iconFor = item => iconInfo(item)?.src || null;
  const iconStyle = item => { const hue = iconInfo(item)?.hue || 0; return hue ? `filter:hue-rotate(${hue}deg)` : null; };
  function applyIcon(img, item) {
    const ic = iconInfo(item); if (!img || !ic || img.dataset.aeFailed) return;
    if (img.getAttribute('src') !== ic.src) { img.onerror = () => { img.dataset.aeFailed = '1'; img.style.filter = ''; }; img.setAttribute('src', ic.src); }
    const f = ic.hue ? `hue-rotate(${ic.hue}deg)` : ''; if (img.style.filter !== f) img.style.filter = f;
  }
  function findItem(id) {
    const p = me(); if (!p) return null;
    return (p.inventory || []).find(i => String(i.id) === String(id)) || Object.values(p.equipped || {}).find(i => i && String(i.id) === String(id)) || null;
  }
  function decorateTiles() {
    for (const tile of document.querySelectorAll('[data-inventory-item]')) {
      const item = findItem(tile.getAttribute('data-inventory-item')); if (!item) continue;
      const rarity = item.rarity || 'common'; if (tile.getAttribute('data-ae-rarity') !== rarity) tile.setAttribute('data-ae-rarity', rarity);
      applyIcon(tile.querySelector('img'), item);
      const key = [item.upgradeLevel || 0, ascOf(item), item.level || 1, item.stackCount || 1].join('|');
      let badges = tile.querySelector(':scope > .ae-badges');
      if (badges && badges.dataset.key === key) continue;
      if (!badges) { badges = h('span', {class: 'ae-badges', 'aria-hidden': 'true'}); tile.append(badges); tile.classList.add('ae-tile'); }
      badges.dataset.key = key;
      badges.replaceChildren(
        (item.upgradeLevel || 0) > 0 ? h('b', {class: 'ae-b-up'}, '+' + item.upgradeLevel) : '',
        ascOf(item) ? h('b', {class: 'ae-b-asc'}, '★' + ascOf(item)) : '',
        isGear(item) ? h('b', {class: 'ae-b-lvl'}, (item.level || 1) + '') : '');
    }
    try { decorateBagExtras(); } catch (e) { console.warn('ae bag', e); }
  }
  // ---------- bag: «better than worn» arrow, over-level warning, sorting, stat names ----------
  // The arrow uses the game's own comparison score (the «Сила +N» of the item sheet), exposed by the stage37 patch.
  window.__aeStatRu = {strength: 'Сила (атрибут)', vitality: 'Выносливость', willpower: 'Воля', agility: 'Ловкость', luck: 'Удача', spirit: 'Дух', intelligence: 'Интеллект',
    hp: 'HP', mp: 'MP', dodge: 'Уклонение', block: 'Блок', blockChance: 'Шанс блока', lifesteal: 'Вампиризм', critRate: 'Шанс крита', damage: 'Урон', power: 'Мощь', magicPower: 'Сила магии'};
  const RARITY_RANK = {common: 0, uncommon: 1, rare: 2, epic: 3, legendary: 4, mythic: 5};
  const BAG_SORTS = [['power', 'Сила'], ['level', 'Уровень'], ['rarity', 'Редкость'], ['slot', 'Слот']];
  const SLOT_ORDER = ['weapon', 'offhand', 'helmet', 'armor', 'pants', 'gloves', 'boots', 'cloak', 'belt', 'amulet', 'ring', 'artifact', 'pickaxe', 'alchemyTool'];
  const bagSortKey = () => 'aeth_bag_sort_' + uid();
  const bagSort = () => { const v = localStorage.getItem(bagSortKey()); return BAG_SORTS.some(([k]) => k === v) ? v : 'power'; };
  function itemGain(item, p) {
    const score = window.__aeItemScore; if (typeof score !== 'function' || !isGear(item)) return null;
    const worn = p.equipped?.[item.type]; if (worn && String(worn.id) === String(item.id)) return null;
    if (item.type === 'offhand' && isTwoHand(p.equipped?.weapon)) return null;   // both hands are busy
    // a two-handed weapon also takes the offhand off
    const off = item.type === 'weapon' && isTwoHand(item) ? p.equipped?.offhand : null;
    try { return score(item, p.classId) - (worn ? score(worn, p.classId) : 0) - (off ? score(off, p.classId) : 0); } catch { return null; }
  }
  function decorateBagExtras() {
    const p = me(); if (!p) return;
    const tiles = [...document.querySelectorAll('main [data-inventory-item]')]; if (!tiles.length) return;
    const sort = bagSort(), lvl = Number(p.level) || 1, grids = new Set();
    // only the strongest wearable candidate of each slot gets the arrow: «this one is worth putting on»
    const best = new Map();
    // auto-equip (Premium) already tried these on and kept the old ones: no arrow that contradicts it
    const rejected = autoOn() && premiumActive ? autoSeenIds() : null;
    for (const tile of tiles) {
      const item = findItem(tile.getAttribute('data-inventory-item')); if (!item || !isGear(item) || !SLOT_ORDER.includes(item.type) || (item.level || 1) > lvl) continue;
      if (rejected && (rejected.has(item.id + '@L' + lvl) || rejected.has(item.id))) continue;
      const gain = itemGain(item, p); if (gain == null || gain <= 0) continue;
      const cur = best.get(item.type); if (!cur || gain > cur.gain) best.set(item.type, {id: String(item.id), gain});
    }
    for (const tile of tiles) {
      const item = findItem(tile.getAttribute('data-inventory-item')); if (!item) continue;
      const gear = isGear(item) && SLOT_ORDER.includes(item.type), over = gear && (item.level || 1) > lvl;
      const top = gear ? best.get(item.type) : null, gain = top && top.id === String(item.id) ? top.gain : null;
      // marker kept outside the cached badge key: it depends on what is worn
      const want = gain ? (p.equipped?.[item.type] ? '▲ +' + gain : '▲ надеть') : '';
      let mk = tile.querySelector(':scope > .ae-b-better');
      if (!want) mk?.remove();
      else { if (!mk) { mk = h('b', {class: 'ae-b-better', 'aria-hidden': 'true'}); tile.append(mk); } if (mk.dataset.t !== want) { mk.dataset.t = want; mk.replaceChildren('▲', h('i', {}, want.slice(1))); } }
      tile.toggleAttribute('data-ae-over', over); { const tt = over ? `Нужен ${item.level} уровень — сейчас наденется со штрафом` : ''; if (tile.title !== tt) tile.title = tt; }
      tile.toggleAttribute('data-ae-asc', !!ascOf(item));
      // sorting (CSS order; «Сила» is the game's own order)
      const ord = !gear ? '' : sort === 'level' ? 1000 - (item.level || 1) : sort === 'rarity' ? (6 - (RARITY_RANK[item.rarity] ?? 0)) * 200 - Math.min(199, item.level || 1) : sort === 'slot' ? (SLOT_ORDER.indexOf(item.type) + 1) * 200 - Math.min(199, item.level || 1) : '';
      const o = String(ord); if (tile.style.order !== o) tile.style.order = o;
      if (tile.parentElement) grids.add(tile.parentElement);
    }
    for (const g of grids) {
      if (!tiles.some(t => t.parentElement === g && isGear(findItem(t.getAttribute('data-inventory-item'))))) continue;  // only the equipment grid
      for (const e of g.querySelectorAll(':scope > .is-empty')) if (e.style.order !== '99999') e.style.order = '99999';
      let bar = g.querySelector(':scope > .ae-bag-sort');
      if (!bar) {
        bar = h('div', {class: 'ae-bag-sort', role: 'group', 'aria-label': 'Сортировка'}, h('span', {}, 'Сортировка:'),
          ...BAG_SORTS.map(([k, t]) => h('button', {type: 'button', 'data-k': k, onclick: e => { e.stopPropagation(); localStorage.setItem(bagSortKey(), k); sfx.play('page'); decorateBagExtras(); }}, t)));
        g.prepend(bar);
      }
      for (const b of bar.querySelectorAll('button')) b.classList.toggle('is-on', b.dataset.k === sort);
      const n = tiles.filter(t => t.parentElement === g && t.querySelector(':scope > .ae-b-better')).length;
      const bt = n ? `▲ — лучшая вещь для слота, сильнее надетой (${n})` : ''; if ((bar.dataset.better || '') !== bt) bar.dataset.better = bt;
    }
    // modern: the long Premium note duplicates the «+5 слотов · Только Premium» button
    if (document.documentElement.dataset.interface === 'modern') for (const el of document.querySelectorAll('main div')) {
      if (el.childElementCount > 2 || el.classList.contains('ae-hide-note') || !/^👑?\s*Расширение сумки доступно только/.test((el.textContent || '').trim())) continue;
      el.classList.add('ae-hide-note');
    }
  }

  // ---------- land icons ----------
  const LANDS = [['Зеленые равнины', 'reg_plains'], ['Зелёные равнины', 'reg_plains'], ['Шепчущий лес', 'reg_whisper_woods'], ['Забытый склеп', 'reg_forgotten_crypt'], ['Тёмный лес', 'reg_forest'], ['Темный лес', 'reg_forest'],
    ['Гиблые болота', 'reg_swamp'], ['Пылающая пустыня', 'reg_desert'], ['Проклятые земли', 'reg_cursed'], ['Демонический разлом', 'reg_rift'], ['Драконий сандор', 'reg_dragon']];
  const landOf = t => (LANDS.find(([n]) => t.startsWith(n)) || [])[1];
  function decorateLands() {
    for (const img of document.querySelectorAll('main img[src$="/icons/map.webp"], main .atlas-node img[src$="/icons/bestiary.webp"], main .beta-world-tile img[src$="/icons/bestiary.webp"]')) {
      let card = img.parentElement; for (let i = 0; i < 7 && card && !(card.tagName === 'BUTTON' || card.getAttribute('role') === 'button' || card.classList.contains('region-dispatch')); i++) card = card.parentElement;
      if (!card || /комнат/.test(card.textContent)) continue;
      const leaf = [...card.querySelectorAll('*')].find(e => !e.childElementCount && landOf((e.textContent || '').trim()));
      const reg = leaf && landOf(leaf.textContent.trim()); if (!reg) continue;
      img.setAttribute('src', '/assets/regions/region-' + reg + '.webp'); img.classList.add('ae-land-icon'); img.removeAttribute('width'); img.removeAttribute('height');
      const box = img.closest('span.grid'); if (box) box.classList.add('ae-land-box');
    }
  }

  // ---------- toasts: new private messages / friend requests / duels ----------
  const pulseKey = () => 'aeth_pulse_seen_' + uid();
  async function socialPulse() {
    if (!uid() || document.hidden) return;
    let r; try { r = await api('/api/social/pulse'); } catch { return; }
    try { chatPulse(Number(r.chatLast) || 0); } catch {}
    let seen; try { seen = JSON.parse(localStorage.getItem(pulseKey()) || '{}'); } catch { seen = {}; }
    const notes = [];
    for (const f of r.friendRequests || []) if (!seen['f' + f.id]) { seen['f' + f.id] = 1; notes.push({icon: '👋', text: `${f.name} хочет добавить вас в друзья`, act: 'Открыть', fn: () => openFriends('requests')}); }
    if (r.lastMessage && seen.m !== r.lastMessage.id) { seen.m = r.lastMessage.id; notes.push({icon: '✉️', text: `${r.lastMessage.name}: ${r.lastMessage.text}`, act: 'Ответить', fn: () => openChat({id: r.lastMessage.from, name: r.lastMessage.name})}); }
    for (const d of r.duelsAgainstMe || []) if (!seen['d' + d.id]) { seen['d' + d.id] = 1; notes.push({icon: '⚔️', text: d.won ? `${d.by} победил(а) вашу тень в дуэли` : `Ваша тень отразила вызов ${d.by}`, act: 'Ответить', fn: () => openDuel(d.by)}); }
    localStorage.setItem(pulseKey(), JSON.stringify(seen));
    notes.slice(0, 3).forEach((n, i) => setTimeout(() => popup(n), i * 2200));
    const evs = r.events || [];
    evs.forEach((e, i) => setTimeout(() => applyEvent(e), (notes.length + i) * 2200));
    if (evs.length) api('/api/social/events/ack', 'POST', {ids: evs.map(e => e.id)}).catch(() => {});
    if (evs.length || (r.friendRequests || []).length) setTimeout(() => loadInbox(true), 1500);
  }
  function popup({icon, text, act, fn}) {
    if ((document.documentElement.hasAttribute('data-in-combat') || document.querySelector('.ae-bv')) && icon === '📱') return setTimeout(() => popup({icon, text, act, fn}), 60000);  // promos wait for the fight to end
    const el = h('div', {class: 'ae-pop', role: 'status'}, h('span', {class: 'ae-pop-i'}, icon), h('span', {class: 'ae-grow'}, text),
      act ? h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: () => { el.remove(); fn?.(); }}, act) : '', h('button', {class: 'ae-pop-x', type: 'button', 'aria-label': 'Закрыть', onclick: () => el.remove()}, '×'));
    document.body.append(el); sfx.play('bell', 0.4); setTimeout(() => el.classList.add('is-on'), 20); setTimeout(() => el.remove(), 9000);
  }
  setTimeout(socialPulse, 6000); setInterval(socialPulse, 30000);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) socialPulse(); });

  // ---------- duels (turn-based PvP vs the opponent's shadow) ----------
  function openDuel(prefill = '') {
    let info = null, duel = null, busy = false, name = prefill, skillsOpen = false;
    const rerender = () => st.rerender();
    const load = async () => { try { info = await api('/api/duel'); duel = info.active; } catch (e) { toast(cleanError(e)); } st.rerender(); };
    let prev = null, shake = {}; const floats = [];
    const feel = d => {
      if (!d) return;
      for (const [side, f] of [['foe', d.foe], ['me', d.me]]) {
        const was = prev?.[side];
        if (was != null && f.hp < was) { floats.push({side, text: '−' + fmt(was - f.hp), cls: side === 'me' ? 'is-hurt' : 'is-dmg'}); shake[side] = Date.now() + 380; if (side === 'me') try { Telegram.WebApp.HapticFeedback.impactOccurred('medium'); } catch {} }
        if (was != null && f.hp > was) floats.push({side, text: '+' + fmt(f.hp - was), cls: 'is-heal'});
      }
      prev = {foe: d.foe.hp, me: d.me.hp};
    };
    const act = async (path, body) => { if (busy) return; busy = true; try { const r = await api(path, 'POST', body); duel = r.duel; feel(duel); const last = duel?.log?.slice(-3) || [];
        if (last.some(l => l.crit)) sfx.play('heavy'); else if (last.some(l => l.heal)) sfx.play('magic'); else sfx.play('hit');
        if (duel && duel.status !== 'active') { sfx.play(duel.status === 'won' ? 'bell' : 'fail'); info = await api('/api/duel'); } }
      catch (e) { toast(cleanError(e)); } finally { busy = false; st.rerender(); } };
    const claim = async () => { try { const r = await api("/api/duel/claim", "POST", {receiptHero:receiptHero()}); const b = B(); creditClaim(r);
        toast(`Награда: +${fmt(r.reward.gold)} 🪙 +${fmt(r.reward.exp)} опыта`); b.sound?.playVictory?.(); duel = {...duel, reward: {...duel.reward, claimed: true}}; st.rerender(); } catch (e) { toast(cleanError(e)); } };
    const bar = (cur, max, cls) => h('div', {class: 'ae-bar ' + (cls || '')}, h('i', {style: `width:${Math.max(0, Math.min(100, 100 * cur / Math.max(1, max)))}%`}), h('span', {}, `${fmt(cur)} / ${fmt(max)}`));
    const fighterCard = (f, foe) => h('div', {class: 'ae-card' + (foe ? ' ae-foe' : '')}, h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, (foe ? '👤 ' : '🛡️ ') + f.name), h('span', {class: 'ae-sub'}, `${f.className} · ${f.level} ур.${f.guard ? ' · 🛡️' : ''}`)),
      bar(f.hp, f.maxHp, foe ? 'is-foe' : ''), h('div', {class: 'ae-bar is-mp'}, h('i', {style: `width:${100 * f.mp / f.maxMp}%`}), h('span', {}, `MP ${f.mp} / ${f.maxMp}`)));
    const st = openPanel('⚔️ Дуэли', body => {
      if (!info) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      if (!duel || (duel.status !== 'active' && !duel.log)) {
        body.append(h('div', {class: 'ae-horde-hero ae-duel-hero'}, h('b', {}, 'Арена дуэлей'), h('span', {}, 'Один на один, при ревущей толпе. Победы поднимают рейтинг дуэлей.')));
        body.append(h('p', {class: 'ae-note'}, 'Вызовите любого героя по нику. Он не обязан быть в сети — с вами сразится его тень с силой по уровню и классу. Победа: рейтинг дуэлей, золото и опыт (награда до 10 побед в день). Соперник получит сообщение о вашем вызове.'));
        body.append(h('div', {class: 'ae-pill'}, `Рейтинг дуэлей: ${info.rating} · Победы ${info.wins} · Поражения ${info.losses}`));
        const input = h('input', {class: 'ae-input', placeholder: 'Ник героя или @username', value: name, maxlength: 40});
        const go = () => { name = input.value.trim(); if (name.length < 2) return toast('Введите ник.'); act('/api/duel/start', {name}); };
        input.addEventListener('keydown', e => e.key === 'Enter' && go());
        body.append(h('div', {class: 'ae-row'}, input, h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: go}, 'Бросить вызов')));
        if (info.top?.length) { body.append(h('h3', {class: 'ae-h3'}, 'Лучшие дуэлянты')); info.top.forEach((t, i) => body.append(h('div', {class: 'ae-row ae-card'}, h('b', {}, `${i + 1}.`), h('span', {class: 'ae-grow'}, t.name), h('span', {class: 'ae-sub'}, `${t.rating} · ${t.wins} поб.`),
          String(t.id) !== uid() ? h('button', {class: 'ae-btn', type: 'button', onclick: () => act('/api/duel/start', {targetId: t.id})}, '⚔️') : ''))); }
        return;
      }
      if (prev == null) feel(duel);
      battleMode(body, duel.status === 'active');
      if (duel.status === 'active') {
        const D = duel, mm = D.me, ff = D.foe;
        const fxText = f => { const c = []; if (f.guard) c.push('🛡️ защита'); if (f.barrier) c.push(`🛡️ щит ${f.barrier}`); if (f.fury) c.push('📯 ярость'); if (f.vuln) c.push('🎯 уязвим'); if (f.stunned) c.push('💫 оглушён'); for (const d0 of f.dots || []) c.push(`${d0.icon} ${d0.name}`); return c.join(' · '); };
        const doAct = (a, extra) => () => act('/api/duel/act', {action: a, ...(extra || {})});
        body.append(battleView({
          location: 'Арена дуэлей', mode: 'PvP-дуэль', round: `Ход ${D.turn}`, scene: '/assets/battle/arena-duel.webp',
          turn: mm.stunned ? 'Вы оглушены — ход будет пропущен' : 'Ваш ход — выберите действие', turnShort: 'Ваш ход',
          hero: {name: mm.name, cls: mm.className, level: mm.level, hp: mm.hp, maxHp: mm.maxHp, mp: mm.mp, maxMp: mm.maxMp, mpLabel: 'MANA', portrait: heroPortrait(mm.classId), body: heroBody(mm.classId)},
          foe: {name: ff.name, level: `${ff.className} · Ур. ${ff.level}`, hp: ff.hp, maxHp: ff.maxHp, atk: ff.atk, def: ff.def, img: isModern() ? heroPortrait(ff.classId) : heroBody(ff.classId), mirror: true},
          note: [fxText(mm) && `Вы: ${fxText(mm)}`, fxText(ff) && `Соперник: ${fxText(ff)}`].filter(Boolean).join(' | ') || (D.log || []).at(-1)?.text,
          intent: D.intent ? {label: 'Тень соперника готовит:', name: D.intent, text: /мощный навык|навык/.test(D.intent) ? '💡 Встаньте в защиту — урон по вам снизится.' : ''} : null,
          series: {label: 'Дуэль', value: `Мана соперника ${ff.mp}/${ff.maxMp}`, sub: 'Навыки и таланты героев — как в обычном бою'},
          actions: [{kind: 'attack', label: 'Атака', disabled: busy, onClick: doAct('attack')},
            {kind: 'skill', label: 'Навыки', disabled: busy, attr: {'aria-expanded': String(skillsOpen), 'aria-controls': 'combat-skills'}, onClick: () => { skillsOpen = !skillsOpen; rerender(); }},
            {kind: 'defend', label: 'Защита (+25% MP)', disabled: busy, onClick: doAct('guard')},
            {kind: 'potion', label: `Зелье (${potCount(mm.potions || 0)})`, disabled: busy, onClick: () => pickPotion({free: mm.potions || 0, freeText: '+40% HP', onFree: doAct('potion'),
              use: async it => { try { const r = await api('/api/duel/act', 'POST', {action: 'item', item: it}); duel = r.duel; feel(duel); if (duel && duel.status !== 'active') { sfx.play(duel.status === 'won' ? 'bell' : 'fail'); info = await api('/api/duel'); } st.rerender(); return true; } catch (e) { toast(cleanError(e)); return false; } }})}],
          secondary: [{label: 'Сдаться', kind: 'leave', onClick: () => confirm('Сдаться?') && act('/api/duel/act', {action: 'flee'})}],
          log: (D.log || []).map(l => l.text),
          menu: skillsOpen ? skillMenu({mp: mm.mp, disabled: busy, onClose: () => { skillsOpen = false; rerender(); }, onUse: k => { skillsOpen = false; doAct('skill', {skillId: k.id})(); }}) : null}));
        if ((shake.foe || 0) > Date.now()) body.querySelector('[data-bv-foe]')?.classList.add('ae-shake');
        if ((shake.me || 0) > Date.now()) body.querySelector('[data-bv-hero]')?.classList.add('ae-shake');
        requestAnimationFrame(() => { while (floats.length) { const f = floats.shift(), el = body.querySelector(f.side === 'me' ? '[data-bv-hero]' : '[data-bv-foe]'); if (!el) continue;
          const r = zrect(el), n = h('div', {class: 'ae-float ' + f.cls, style: `left:${r.left + r.width * 0.4}px;top:${r.top + r.height * 0.3}px`}, f.text); document.body.append(n); setTimeout(() => n.remove(), 1100); } });
        return;
      }
      const chips = f => { const fx = f.fx || {}, c = [];
        if (f.guard) c.push('🛡️ защита'); if (fx.rage) c.push(`📯 +30% урона · ${fx.rage}`); if (fx.wall) c.push(`🧱 −50% урона · ${fx.wall}`); if (fx.mark) c.push(`🎯 метка · ${fx.mark}`); if (fx.stun) c.push('🌿 опутан');
        for (const d0 of fx.dots || []) c.push(`${d0.icon} ${d0.name} · ${d0.left}`);
        return c.length ? h('div', {class: 'ae-chips'}, c.map(x => h('span', {class: 'ae-chip'}, x))) : ''; };
      const side = (f, who) => h('div', {class: `ae-duelist is-${who}` + ((shake[who] || 0) > Date.now() ? ' ae-shake' : ''), 'data-ae-duelist': who},
        h('img', {class: 'ae-duelist-img', src: `/assets/sprites/generated/heroes/combat/${f.classId === 'hunter' ? 'archer' : f.classId}.webp`, alt: '', onerror: e => { e.target.src = '/assets/sprites/generated/heroes/combat/warrior.webp'; }}),
        h('div', {class: 'ae-duelist-info'}, h('b', {}, (who === 'foe' ? '👤 ' : '🛡️ ') + f.name), h('small', {}, `${f.className} · ${f.level} ур.`),
          bar(f.hp, f.maxHp, who === 'foe' ? 'is-foe' : ''), h('div', {class: 'ae-bar is-mp'}, h('i', {style: `width:${100 * f.mp / f.maxMp}%`}), h('span', {}, `MP ${f.mp} / ${f.maxMp}`)), chips(f)));
      body.append(h('div', {class: 'ae-arena'}, h('div', {class: 'ae-arena-turn'}, duel.status === 'active' ? `Ход ${duel.turn}` : 'Бой окончен'), side(duel.foe, 'foe'),
        duel.intent ? h('div', {class: 'ae-intent' + (/сильный|×|Огненный|Удар в спину|ярость/.test(duel.intent) ? ' is-heavy' : '')}, h('span', {class: 'ae-intent-i'}, duel.intentKind === 'skill' ? '✨' : duel.intentKind === 'heal' ? '💚' : duel.intentKind === 'guard' ? '🛡️' : '🗡️'),
          h('span', {class: 'ae-grow'}, h('small', {}, 'Тень соперника готовит'), duel.intent)) : '',
        h('div', {class: 'ae-vs'}, 'VS'), side(duel.me, 'me')));
      if (duel.status === 'active') {
        const m = duel.me.mp, sk = duel.me.skill, cd = duel.me.cd || 0;
        const b2 = (a, l, sub, dis, extra = '') => h('button', {class: 'ae-btn ae-act' + extra, type: 'button', disabled: busy || dis, onclick: () => act('/api/duel/act', {action: a})}, h('b', {}, l), h('small', {}, sub));
        body.append(h('div', {class: 'ae-grid2 ae-acts'}, b2('attack', '⚔️ Атака', 'обычный удар'), b2('power', '💥 Сильный удар', '×1.9 · 20 MP', m < 20),
          sk ? b2('skill', `${sk.icon} ${sk.name}`, cd ? `перезарядка ${cd} ход.` : sk.text, cd > 0, ' ae-spell' + (cd ? '' : ' is-ready')) : '', b2('heal', '💚 Лечение', '22% HP · 25 MP', m < 25),
          b2('guard', '🛡️ Защита', '−55% урона, +15 MP'), h('button', {class: 'ae-btn ae-act', type: 'button', onclick: () => confirm('Сдаться?') && act('/api/duel/act', {action: 'flee'})}, h('b', {}, '🏳️ Сдаться'), h('small', {}, 'поражение'))));
      } else {
        body.append(h('div', {class: 'ae-card ae-result ' + (duel.status === 'won' ? 'is-win' : 'is-loss')}, h('b', {}, duel.status === 'won' ? '🏆 Победа!' : '💀 Поражение'), h('div', {class: 'ae-sub'}, `Рейтинг: ${duel.ratingChange > 0 ? '+' : ''}${duel.ratingChange}`)));
        if (duel.reward && !duel.reward.claimed) body.append(h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: claim}, `🎁 Забрать: ${fmt(duel.reward.gold)} 🪙 и ${fmt(duel.reward.exp)} опыта`));
        body.append(h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => { duel = null; load(); }}, 'Новый вызов'));
      }
      body.append(h('div', {class: 'ae-log ae-duel-log'}, (duel.log || []).slice().reverse().map(l => h('div', {class: l.who ? (String(l.who) === String(duel.me.id) ? 'is-me' : 'is-foe') : ''}, l.text))));
      requestAnimationFrame(() => { while (floats.length) { const f = floats.shift(), el = body.querySelector(`[data-ae-duelist="${f.side}"] .ae-duelist-img`); if (!el) continue;
        const r = zrect(el), n = h('div', {class: 'ae-float ' + f.cls, style: `left:${r.left + r.width * 0.4}px;top:${r.top + 20}px`}, f.text); document.body.append(n); setTimeout(() => n.remove(), 1100); } });
    }, {cls: 'ae-duel-panel'});
    load();
  }

  // Currencies and fragments live on the device: one place that adds a reward to the hero (promo codes, mail gifts).
  function grantReward(w) {
    const b = B(); if (!b?.setPlayer) return [];
    b.setPlayer(p => { if (!p) return p; let inv = p.inventory;
      if (w.fragments) { inv = inv.slice(); const i = inv.findIndex(x => x.templateId === 'ascension_fragment' && !x.serverOwned && !x.isLocked); if (i >= 0) inv[i] = {...inv[i], stackCount: (inv[i].stackCount || 1) + w.fragments}; else inv.push({id: 'promo_' + uuid4(), templateId: 'ascension_fragment', name: 'Осколок вознесения', type: 'material', rarity: 'rare', level: 1, upgradeLevel: 0, icon: '✦', stats: {}, sellPrice: 0, disassembleYield: {}, stackCount: w.fragments}); }
      return {...p, inventory: inv, gold: (p.gold || 0) + (w.gold || 0), silver: (p.silver || 0) + (w.silver || 0), energy: w.energy ? Math.min(p.maxEnergy || ENERGY_CAP, (p.energy || 0) + w.energy) : p.energy, arenaTickets: (p.arenaTickets || 0) + (w.arenaTickets || 0)}; });
    return giftParts(w);
  }
  const giftParts = w => [w.premiumDays && `Premium на ${w.premiumDays} дн.`, w.gold && `${fmt(w.gold)} 🪙`, w.silver && `${fmt(w.silver)} 🥈`, w.fragments && `${w.fragments} ✦`, w.energy && `${w.energy} ⚡`, w.arenaTickets && `${w.arenaTickets} 🎟️`].filter(Boolean);

  // ---------- 🔔 bell in the header: notification history (also while offline) and mail from the administration ----------
  let inboxData = null, inboxAt = 0, inboxBusy = false;
  const BELL_SVG = '<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.7 21a2 2 0 0 1-3.4 0"/></svg>';
  async function loadInbox(force) {
    if (!uid() || inboxBusy || (!force && Date.now() - inboxAt < 55e3)) return inboxData;
    inboxBusy = true; try { inboxData = await api('/api/ae-inbox'); inboxAt = Date.now(); paintBell(); } catch {} finally { inboxBusy = false; }
    resumeMailClaim(); return inboxData;
  }
  setTimeout(() => loadInbox(true), 7000); setInterval(() => { if (!document.hidden) loadInbox(); }, 60e3);
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadInbox(true); });
  const bellCount = () => (inboxData?.unread || 0) + (inboxData?.friendReq || 0);
  function paintBell() {
    const n = bellCount();
    for (const b of document.querySelectorAll('[data-ae-bell]')) { const badge = b.querySelector('.ae-bell-n'); badge.textContent = n > 99 ? '99+' : String(n); badge.hidden = !n; b.classList.toggle('has-new', !!n); }
  }
  // ---------- cloud save: one hero in Telegram (any device) and in the Android app ----------
  // The game keeps the hero in this device's memory. We keep a copy on the server: pull it when it is newer
  // (or this device has no hero), push local progress every 30 s; two different heroes → the player chooses.
  const tgUid = () => uid() || String(window.Telegram?.WebApp?.initDataUnsafe?.user?.id || '');
  const SAVE_KEY = () => 'aethelgard_save_v1_data_' + tgUid();
  const cKey = k => `aeth_cloud_${k}_${tgUid()}`;
  const deviceId = (() => { let d = localStorage.getItem('aeth_device_id'); if (!d) { d = (window.AethApk ? 'apk-' : 'tg-') + Math.random().toString(36).slice(2, 10); localStorage.setItem('aeth_device_id', d); } return d; })();
  // what counts as progress (not energy ticks or timestamps)
  const progressSig = raw => { try { const s = JSON.parse(raw), pl = s.player || {}; let h = 0;
    const t = JSON.stringify([s.resetVersion, s.achievements, s.activeDungeonRun, pl.skills, pl.miningLevel, pl.miningExp, pl.alchemyLevel, pl.alchemyExp, pl.unlockedHiddenSkills, pl.unlockedRegionIds, pl.activePet, pl.craftedPetIds, pl.maxInventorySlots, pl.arenaRating, pl.arenaTickets, pl.id, pl.aeRecipePlan, pl.rewardReceipts, pl.paragonExp, pl.paragonLevel, pl.regionalRewardsClaimed, pl.name, pl.classId, pl.level, pl.exp, pl.gold, pl.silver, pl.inventory, pl.equipped, pl.statsSummary, pl.ascension, pl.attributes, pl.statPoints, pl.talents, pl.talentPoints, pl.regionProgress, pl.adventureJournal, pl.aeUniques, pl.paragon, pl.fishing, pl.miningExpedition, pl.worldPlace, pl.currentRegionId, s.quests]);
    for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0; return String(h); } catch { return ''; } };
  const heroOf = raw => { try { const pl = JSON.parse(raw).player || {}; return {name: pl.name || 'Герой', level: pl.level || 1, cls: CLASS_NAME?.[pl.classId] || pl.classId || ''}; } catch { return {name: 'Герой', level: 1}; } };
  let cloudReady = false, cloudBusy = false, cloudForce = false;  // cloudForce: the next push may lower the level (admin-set level)
  // never swap the hero here for a weaker one without asking
  const cloudWeaker = (m, raw) => !!raw && (Number(m.level) || 1) < (heroOf(raw).level || 1);
  // works before the game screen exists (hero creation on a new device), unlike api()
  const cloudApi = (path, method = 'GET', body) => new Promise((res, rej) => {
    const S = window.Telegram?.WebApp?.Serverless; if (!S) return rej(new Error('Нет связи с сервером.'));
    try { S.call('gameApi', {path, method, headers: {}, ...(body ? {body} : {})}, (err, r) => {
      if (err) { const e = new Error(err.message || err.description || 'Ошибка сервера'); e.status = err.status || err.parameters?.status; return rej(e); }
      if (!r || r.status >= 400) { const e = new Error(r?.body?.error || 'HTTP ' + r?.status); e.status = r?.status; e.body = r?.body; return rej(e); }
      res(r.body); }); } catch (e) { rej(e); } });
  window.__aethCombatMath=async(kind,context)=>{
    let timeout;
    try{
      const reply=await Promise.race([cloudApi('/api/ae-combat/math','POST',{kind,context}),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('Сервер бою не відповідає.')),6500)})]);
      if(!Object.hasOwn(reply||{},'result'))throw Error('Некоректна відповідь бою.');
      return reply.result;
    }finally{clearTimeout(timeout)}
  };
  const markSynced = (rev, raw) => { localStorage.setItem(cKey('rev'), String(rev)); localStorage.setItem(cKey('sig'), progressSig(raw)); void recoverClaims(raw); };
  function cloudOverlay(text) { document.querySelector('.ae-cloud')?.remove(); const o = h('div', {class: 'ae-cloud'}, h('div', {class: 'ae-cloud-card'}, h('div', {class: 'ae-cloud-spin'}), h('b', {}, text))); document.body.append(o); return o; }
  async function cloudRestore(m) {
    const full = await cloudApi('/api/ae-save?full=1'); if (!full?.data) return;
    cloudOverlay(`⬇️ Загружаем героя «${full.heroName || 'Герой'}» (${full.level} ур.) с другого устройства…`);
    localStorage.setItem(SAVE_KEY(), full.data); markSynced(full.rev, full.data); sessionStorage.setItem('aeth_cloud_expect', String(full.rev));
    setTimeout(() => location.reload(), 400);
  }
  function cloudChoose(m, raw) {
    cloudReady = false; document.querySelector('.ae-cloud')?.remove();
    const here = heroOf(raw), when = m.savedAt ? new Date(m.savedAt).toLocaleString('ru-RU', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : '';
    const keepHere = async () => { if (here.level < m.level && !confirm(`Здесь герой ниже уровнем (${here.level} ур.), чем в облаке (${m.level} ур.). Точно оставить его? Облачный сохранится как прошлая версия.`)) return; const snapshot = localStorage.getItem(SAVE_KEY()) || raw; try { const r = await cloudApi('/api/ae-save', 'POST', {baseRev: m.rev, device: deviceId, data: snapshot, force: true}); box.remove(); markSynced(r.rev, snapshot); cloudReady = true; toast('☁️ Этот герой сохранён — теперь он будет на всех устройствах.'); } catch (e) { toast(cleanError(e)); } };
    const box = h('div', {class: 'ae-cloud'}, h('div', {class: 'ae-cloud-card ae-cloud-pick'},
      h('h2', {}, '☁️ Найдено два героя'), h('p', {}, 'На этом устройстве и на сервере разные сохранения. Выберите, каким героем играть на всех устройствах. Второе сохранение будет заменено.'),
      h('button', {type: 'button', class: 'ae-btn ae-wide' + (here.level >= m.level ? ' ae-primary' : ''), onclick: keepHere}, h('b', {}, `📱 С этого устройства: ${here.name}, ${here.level} ур.`)),
      h('button', {type: 'button', class: 'ae-btn ae-wide' + (m.level > here.level ? ' ae-primary' : ''), onclick: () => { if (m.level < here.level && !confirm(`В облаке герой ниже уровнем (${m.level} ур.), чем здесь (${here.level} ур.). Точно загрузить его? Герой этого устройства сохранится как прошлая версия.`)) return; box.remove(); cloudRestore(m); }}, h('b', {}, `☁️ С другого устройства: ${m.heroName || 'Герой'}, ${m.level} ур.`), when ? h('small', {}, ` · сохранён ${when}`) : '')));
    document.body.append(box);
  }
  async function cloudInit() {
    if (!tgUid()) return setTimeout(cloudInit, 1500);
    const pending=readHeroCommand();if(pending){if(!me()?.id)return setTimeout(cloudInit,1000);return resumeHeroCommand(pending,true);}
    let m; try { m = await cloudApi('/api/ae-save'); } catch { return setTimeout(cloudInit, 20000); }
    const raw = localStorage.getItem(SAVE_KEY()), localRev = Number(localStorage.getItem(cKey('rev'))) || 0, expect = Number(sessionStorage.getItem('aeth_cloud_expect')) || 0;
    if (expect) { sessionStorage.removeItem('aeth_cloud_expect'); if (m.rev === expect && raw && progressSig(raw) !== localStorage.getItem(cKey('sig'))) { const full = await cloudApi('/api/ae-save?full=1'); if (full?.data) { localStorage.setItem(SAVE_KEY(), full.data); markSynced(full.rev, full.data); return location.reload(); } } }
    if (m.resetRequired) {
      localStorage.setItem('aethelgard_reset_version_' + tgUid(), String(m.resetVersion));
      if (raw && Number(JSON.parse(raw).resetVersion || 0) !== Number(m.resetVersion)) {
        localStorage.removeItem(SAVE_KEY()); sessionStorage.removeItem('aeth_cloud_expect');
        localStorage.setItem('aethelgard_reset_version_' + tgUid(), String(m.resetVersion));
        return location.reload();
      }
      localStorage.setItem(cKey('rev'),String(m.rev)); localStorage.removeItem(cKey('sig'));
      cloudReady = true; return cloudPush();
    }
    const hasHero = !!(raw && heroOf(raw) && JSON.parse(raw)?.player);
    if (!m.rev) { cloudReady = true; return cloudPush(); }                    // first device: upload
    const dirty = hasHero && progressSig(raw) !== localStorage.getItem(cKey('sig'));
    if (hasHero && m.rev > localRev && cloudWeaker(m, raw)) return cloudChoose(m, raw);  // the cloud hero is lower: ask
    if (!hasHero || (m.rev > localRev && !dirty)) return cloudRestore(m);   // newer hero on the server
    if (m.rev > localRev && dirty) return cloudChoose(m, raw);
    cloudReady = true; cloudPush();
  }
  async function cloudPush() {
    if (!cloudReady || cloudBusy || !tgUid()) return;
    const raw = localStorage.getItem(SAVE_KEY()); if (!raw) return;
    const sig = progressSig(raw); if (sig && sig === localStorage.getItem(cKey('sig'))) return;
    cloudBusy = true;
    try { const force = cloudForce; const r = await cloudApi('/api/ae-save', 'POST', {baseRev: Number(localStorage.getItem(cKey('rev'))) || 0, device: deviceId, data: raw, ...(force ? {force: true} : {})}); markSynced(r.rev, raw); if (force) cloudForce = false; }
    catch (e) { if (/409|другого|conflict/i.test(String(e?.message || e)) || e?.status === 409) { try { const m = await cloudApi('/api/ae-save'); if (m.resetRequired) { cloudReady = false; return cloudInit(); } cloudChoose(m, raw); } catch {} } }
    finally { cloudBusy = false; }
  }
  // Server command lane: synchronize the existing local save, then execute a named command on its accepted revision.
  // Pending intent is persisted before the request, so a lost response never creates a second craft.
  const heroCommandKey=()=>cKey('pending_command_v1');
  function readHeroCommand(){try{return JSON.parse(localStorage.getItem(heroCommandKey())||'null')}catch{return null}}
  function saveHeroCommand(p){localStorage.setItem(heroCommandKey(),JSON.stringify(p));if(!readHeroCommand())throw Error('Не вдалося зберегти команду.')}
  function forgetHeroCommand(){localStorage.removeItem(heroCommandKey())}
  const commandFail=message=>({success:false,message});
  function commandRetry(p,overlay){
    overlay.style.display='';
    const card=overlay.querySelector('.ae-cloud-card');card.replaceChildren(h('b',{},'З’єднання перервано. Результат ще невідомий.'),
      h('p',{},'Повтори ту саму команду — матеріали не спишуться двічі.'),
      h('button',{class:'ae-btn ae-wide ae-primary',onclick:()=>resumeHeroCommand(p,true)},'Повторити'));
  }
  // Apply only fields changed by this command. The busy gate prevents additional gameplay actions while it is pending.
  function applyHeroCommand(before,after){
    const old=before.player,next=after.player, bridge=B();
    bridge?.setPlayer(cur=>{
      if(!cur||cur.id!==next.id)return cur;
      const prior=new Map(old.inventory.map(x=>[x.id,x])),fresh=new Map(next.inventory.map(x=>[x.id,x]));
      let inventory=cur.inventory.flatMap(i=>{
        const a=prior.get(i.id),b=fresh.get(i.id);if(!a)return [i];if(!b)return [];
        if(JSON.stringify(a)===JSON.stringify(b))return [i];
        const delta=(b.stackCount??1)-(a.stackCount??1),count=(i.stackCount??1)+delta;
        return count>0?[{...i,...b,...(b.stackCount!==undefined||delta?{stackCount:count}:{})}]:[];
      });
      for(const i of next.inventory)if(!prior.has(i.id)&&!inventory.some(x=>x.id===i.id))inventory.push(i);
      const equipped={...cur.equipped};
      for(const k of new Set([...Object.keys(old.equipped||{}),...Object.keys(next.equipped||{})])){
        if(JSON.stringify(old.equipped?.[k])===JSON.stringify(next.equipped?.[k]))continue;
        if(next.equipped?.[k])equipped[k]=next.equipped[k];else delete equipped[k];
      }
      let out={...cur,inventory,equipped};
      for(const k of ['gold','silver','energy','stamina','smithingXp','miningExp','alchemyEnergy','alchemyExp']){
        if(next[k]!==old[k])out[k]=Math.max(0,(cur[k]||0)+(next[k]||0)-(old[k]||0));
      }
      for(const k of ['alchemyLevel','miningLevel'])if(next[k]!==old[k])out[k]=Math.max(cur[k]||1,next[k]);
      if(JSON.stringify(old.miningExpedition)!==JSON.stringify(next.miningExpedition))out.miningExpedition=next.miningExpedition||undefined;
      if(JSON.stringify(old.fishing)!==JSON.stringify(next.fishing))out.fishing=next.fishing;
      for(const k of ['potionsCrafted','oresMined','itemsUpgraded','maxUpgradeReached']){
        if(next.statsSummary?.[k]===old.statsSummary?.[k])continue;
        out.statsSummary={...out.statsSummary,[k]:k==='maxUpgradeReached'?Math.max(cur.statsSummary?.[k]||0,next.statsSummary?.[k]||0):(cur.statsSummary?.[k]||0)+(next.statsSummary?.[k]||0)-(old.statsSummary?.[k]||0)};
      }
      return out;
    });
    function mergeCounters(items,prev,fresh,key,max){
      const a=new Map((prev||[]).map(x=>[x.id,x])),b=new Map((fresh||[]).map(x=>[x.id,x]));
      return items.map(x=>{const old=a.get(x.id),next=b.get(x.id);if(!old||!next||next[key]===old[key])return x;const value=Math.min(x[max],(x[key]||0)+(next[key]||0)-(old[key]||0));return {...x,[key]:value,completed:value>=x[max]}});
    }
    if(JSON.stringify(before.quests)!==JSON.stringify(after.quests))bridge?.setQuests?.(q=>mergeCounters(q,before.quests,after.quests,'currentCount','targetCount'));
    if(JSON.stringify(before.achievements)!==JSON.stringify(after.achievements))bridge?.setAchievements?.(q=>mergeCounters(q,before.achievements,after.achievements,'progress','maxProgress'));
  }
  // Use the exact same operationId on retries. On a restart, install the accepted snapshot before releasing controls.
  async function resumeHeroCommand(p,recovering=false,existingLock=false){
    if(!p||(!existingLock&&cloudBusy))return commandFail('Дочекайся синхронізації.');
    const key=heroCommandKey(), hero=String(me()?.id||'');
    if(p.hero!==hero){forgetHeroCommand();cloudReady=true;return commandFail('Герой змінився.')}
    cloudBusy=true;cloudReady=false;
    const release=existingLock?()=>{}:B()?.busy?.()||(()=>{});
    const overlay=cloudOverlay('Зберігаємо результат дії…');
    if(p.command.kind==='mine'||p.command.kind.startsWith('fish-')){overlay.style.display='none';setTimeout(()=>{if(overlay.isConnected)overlay.style.display=''},p.command.kind==='mine'?1000:650)}
    try{
      const {before:_before,combined,...request}=p;if(combined)request.syncData=_before;let timeout;const r=await Promise.race([cloudApi('/api/ae-save/command','POST',request),new Promise((_,reject)=>{timeout=setTimeout(()=>reject(Error('timeout')),15000)})]).finally(()=>clearTimeout(timeout));
      if(key!==heroCommandKey()||String(me()?.id)!==hero)return commandFail('Герой змінився.');
      if(typeof r.data!=='string')throw Error('Відсутнє підтверджене збереження.');
      const after=JSON.parse(r.data), before=JSON.parse(p.before);
      if(p.command.kind.startsWith('fish-')&&Number.isFinite(r.details?.serverNow)&&!r.replayed){const offset=r.details.serverNow-Date.now();window.__aethServerNow=()=>Date.now()+offset;}
      if(String(after.player?.id)!==hero)throw Error('Герой змінився.');
      if(combined)cloudForce=false;
      if(recovering||r.replayed||r.rev!==r.commandRev){
        // The old page may have applied a result already. Restore once rather than applying a delta again.
        localStorage.setItem(SAVE_KEY(),r.data);
        localStorage.setItem(cKey('rev'),String(r.rev));localStorage.setItem(cKey('sig'),progressSig(r.data));
        forgetHeroCommand();sessionStorage.setItem('aeth_cloud_expect',String(r.rev));location.reload();
        return {success:r.details?.outcome!==false,message:r.message,...r.details};
      }
      applyHeroCommand(before,after);
      localStorage.setItem(SAVE_KEY(),r.data);forgetHeroCommand();
      cloudReady=true;markSynced(r.rev,r.data);overlay.remove();
      setTimeout(()=>{try{B()?.flushProgress?.()}catch{}},150);
      return {success:r.details?.outcome!==false,message:r.message,...r.details};
    }catch(e){
      if(e.status===422||e.status===400||e.status===403){forgetHeroCommand();cloudReady=true;overlay.remove();return commandFail(e.message)}
      if(e.status===409){forgetHeroCommand();overlay.remove();cloudReady=true;setTimeout(cloudInit,100);return commandFail(e.message)}
      commandRetry(p,overlay);return commandFail('Результат ще невідомий. Повтори команду.');
    }finally{release();cloudBusy=false;}
  }
  window.__aethHeroCommand=async(kind,recipeId,options={})=>{
    if(!cloudReady||cloudBusy||!B()?.canAct?.()||(!['equip','unequip','lock','sell','disassemble'].includes(kind)&&me()?.worldPlace!=='settlement'))return commandFail('Дочекайся синхронізації та повернися в поселення.');
    if(readHeroCommand())return resumeHeroCommand(readHeroCommand(),true);
    cloudBusy=true;cloudReady=false;const release=B()?.busy?.()||(()=>{});const overlay=cloudOverlay('Синхронізуємо героя…');
    if(kind==='mine'||kind.startsWith('fish-')){overlay.style.display='none';setTimeout(()=>{if(overlay.isConnected)overlay.style.display=''},kind==='mine'?1000:650)}
    try{
      B()?.flushProgress?.();const raw=localStorage.getItem(SAVE_KEY()),save=JSON.parse(raw);
      if(!save?.player||String(save.player.id)!==String(me()?.id))throw Error('Герой ще завантажується.');
      let rev=Number(localStorage.getItem(cKey('rev')))||0;
      const combined=kind==='mine'&&rev>0;
      if(!combined){
        const r=await cloudApi('/api/ae-save','POST',{baseRev:rev,device:deviceId,data:raw,...(cloudForce?{force:true}:{})});
        rev=r.rev;cloudForce=false;localStorage.setItem(cKey('rev'),String(rev));localStorage.setItem(cKey('sig'),progressSig(raw));
      }
      const p={operationId:crypto.randomUUID(),baseRev:rev,resetVersion:Number(save.resetVersion||0),hero:String(save.player.id),device:deviceId,command:{kind,recipeId,...(kind==='upgrade'?{protected:options.protected===true}:kind.startsWith('fish-')&&Number.isSafeInteger(options.step)?{step:options.step}:{})},before:raw,...(combined?{combined:true,...(cloudForce?{force:true}:{})}:{})};
      // Mining folds the existing snapshot synchronization into the same revision-checked write.
      saveHeroCommand(p);overlay.remove();
      return await resumeHeroCommand(p,false,true);
    }catch(e){
      overlay.remove();cloudReady=true;if(e.status===409)setTimeout(cloudInit,100);
      return commandFail(e.message||'Не вдалося синхронізувати матеріали.');
    }finally{release();cloudBusy=false}
  };
  // Menu → «Перенос героя»: see both heroes and move one by hand, in either direction
  function openCloudPanel() {
    openPanel('☁️ Перенос героя', async body => {
      const raw = localStorage.getItem(SAVE_KEY()), here = raw ? heroOf(raw) : null;
      const where = window.AethApk ? 'в приложении' : 'в Telegram';
      body.append(h('p', {class: 'ae-note'}, 'Один герой в Telegram и в приложении для Android. Откройте игру там, где ваш нужный герой, и нажмите «Сохранить в облако». Потом на другом устройстве нажмите «Загрузить из облака».'));
      const info = h('div', {class: 'ae-note'}, 'Проверяем облако…'); body.append(info);
      let m; try { m = await cloudApi('/api/ae-save'); } catch (e) { info.textContent = cleanError(e); return; }
      const when = m.savedAt ? new Date(m.savedAt).toLocaleString('ru-RU', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : '';
      const from = /^apk-/.test(m.device || '') ? 'из приложения' : m.device ? 'из Telegram' : '';
      info.replaceChildren(
        h('div', {}, h('b', {}, `📱 Здесь (${where}): `), here ? `${here.name}, ${here.level} ур.` : 'героя нет'),
        h('div', {}, h('b', {}, '☁️ В облаке: '), m.rev ? `${m.heroName || 'Герой'}, ${m.level} ур.${from ? ' · ' + from : ''}${when ? ' · ' + when : ''}` : 'пусто'));
      if (here) body.append(h('button', {type: 'button', class: 'ae-btn ae-wide ae-primary', onclick: async () => {
        if (m.rev && !confirm(`Заменить героя в облаке (${m.heroName || 'Герой'}, ${m.level} ур.) героем с этого устройства (${here.name}, ${here.level} ур.)?`)) return;
        try { const cur = localStorage.getItem(SAVE_KEY()) || raw; const r = await cloudApi('/api/ae-save', 'POST', {baseRev: m.rev, device: deviceId, data: cur, force: true}); markSynced(r.rev, cur); cloudReady = true; toast('☁️ Герой сохранён. На другом устройстве откройте «Перенос героя» → «Загрузить из облака».'); openCloudPanel(); } catch (e) { toast(cleanError(e)); } }},
        h('b', {}, `⬆️ Сохранить в облако: ${here.name}, ${here.level} ур.`)));
      if (m.backup) { const bw = m.backup.savedAt ? new Date(m.backup.savedAt).toLocaleString('ru-RU', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}) : '';
        body.append(h('button', {type: 'button', class: 'ae-btn ae-wide', onclick: async () => {
          if (!confirm(`Вернуть прошлую версию: ${m.backup.heroName || 'Герой'}, ${m.backup.level} ур. (${bw})? Она станет основной на всех устройствах.`)) return;
          try { const b = await cloudApi('/api/ae-save?bak=1'); if (!b?.data) return toast('Прошлой версии нет.');
            const cur = await cloudApi('/api/ae-save'); const r = await cloudApi('/api/ae-save', 'POST', {baseRev: cur.rev, device: deviceId, data: b.data, force: true});
            localStorage.setItem(SAVE_KEY(), b.data); markSynced(r.rev, b.data); cloudOverlay(`↩️ Возвращаем ${b.heroName || 'героя'} (${b.level} ур.)…`); setTimeout(() => location.reload(), 500);
          } catch (e) { toast(cleanError(e)); } }}, h('b', {}, `↩️ Вернуть прошлую версию: ${m.backup.heroName || 'Герой'}, ${m.backup.level} ур.`), bw ? h('small', {}, ` · ${bw}`) : '')); }
      if (m.rev) body.append(h('button', {type: 'button', class: 'ae-btn ae-wide', onclick: () => {
        if (here && !confirm(`Загрузить ${m.heroName || 'героя'} (${m.level} ур.) из облака? Герой на этом устройстве (${here.name}, ${here.level} ур.) будет заменён.`)) return;
        cloudRestore(m); }}, h('b', {}, `⬇️ Загрузить из облака: ${m.heroName || 'Герой'}, ${m.level} ур.`)));
    });
  }
  setTimeout(cloudInit, 3500);
  setInterval(() => { if (!document.hidden) cloudPush(); }, 30000);
  document.addEventListener('visibilitychange', () => { if (document.hidden) cloudPush(); });
  // another device saved while this one sits idle: pick it up when the game comes back to the screen
  document.addEventListener('visibilitychange', async () => { if (document.hidden || !cloudReady || !tgUid()) return; try { const m = await cloudApi('/api/ae-save'); const raw = localStorage.getItem(SAVE_KEY()), localRev = Number(localStorage.getItem(cKey('rev'))) || 0;
    if (m.resetRequired) return cloudInit();
    if (m.rev > localRev && m.device !== deviceId) { if (raw && (progressSig(raw) !== localStorage.getItem(cKey('sig')) || cloudWeaker(m, raw))) cloudChoose(m, raw); else cloudRestore(m); } } catch {} });
  // ---------- Premium: days left (header chip, profile line) ----------
  let premUntil = 0, premAt = 0;
  async function loadPremUntil(force) {
    if (!uid() || (!force && Date.now() - premAt < 5 * 60e3)) return; premAt = Date.now();
    try { const st = await api('/api/premium/status'); premUntil = st?.active ? Date.parse(st.premiumUntil || 0) || 0 : 0; } catch {}
  }
  const premLeft = () => { const ms = premUntil - Date.now(); if (ms <= 0) return null; const d = Math.floor(ms / 864e5); return d >= 1 ? {short: d + 'д', long: `${d} ${d % 10 === 1 && d % 100 !== 11 ? 'день' : [2, 3, 4].includes(d % 10) && ![12, 13, 14].includes(d % 100) ? 'дня' : 'дней'}`} : {short: Math.max(1, Math.ceil(ms / 3600e3)) + 'ч', long: `${Math.max(1, Math.ceil(ms / 3600e3))} ч`}; };
  const premiumLine = () => { const l = premLeft(); return l ? h('div', {class: 'ae-card ae-prem-line'}, h('b', {}, `👑 Premium: осталось ${l.long}`), h('small', {class: 'ae-sub'}, `до ${new Date(premUntil).toLocaleString('ru-RU', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'})}`)) : ''; };
  function paintPremChip() {
    const l = premLeft(), old = document.querySelectorAll('.ae-prem-chip');
    if (!l) { old.forEach(e => e.remove()); return; }
    // the free spot right of the level line: «Ур. 30 +5» (modern) / «Воин · Ур. 30» (fantasy)
    const ownText = e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
    let lvl = [...document.querySelectorAll('header span, header p, header div')].find(e => e.offsetParent && !e.classList.contains('ae-prem-chip') && /(^|\s)Ур\.\s*\d+$/.test(ownText(e)));
    // compact header (phone app, narrow screens): no level line — put it right after the hero's name
    const nm = String(me()?.name || '').trim();
    if (!lvl && nm) lvl = [...document.querySelectorAll('header span, header p, header div, header strong, header b, header h1, header h2')].find(e => e.offsetParent && !e.closest('.ae-prem-chip') && ownText(e) === nm);
    if (!lvl) return;
    const host = lvl; let chip = host.querySelector(':scope > .ae-prem-chip');
    if (!chip) { old.forEach(e => e.remove()); chip = h('span', {class: 'ae-prem-chip', title: 'Сколько осталось Premium', onclick: e => { e.stopPropagation(); toast(`👑 Premium: осталось ${premLeft()?.long || '—'} — до ${new Date(premUntil).toLocaleDateString('ru-RU')}`); }}); host.append(chip); }
    const txt = '👑' + l.short; if (chip.textContent !== txt) chip.textContent = txt; chip.classList.toggle('is-low', premUntil - Date.now() < 3 * 864e5);
  }
  window.__aeTestPrem = ms => { premUntil = Date.now() + ms; premAt = Date.now(); paintPremChip(); };  // harness only
  setTimeout(() => loadPremUntil(true), 4000); setInterval(() => { if (!document.hidden) { loadPremUntil(); try { paintPremChip(); } catch {} } }, 2000);
  // ---------- the tavern: drink as much beer as you like… but the head starts spinning (and a secret achievement) ----------
  let dizzyShown = 0;
  function paintTavernDizzy() {
    const mugs = Number(me()?.intoxication?.mugs) || 0, html = document.documentElement;
    html.classList.toggle('ae-dizzy', mugs >= 6 && !html.hasAttribute('data-in-combat'));
    if (mugs >= 6 && mugs > dizzyShown) { dizzyShown = mugs; toast(mugs >= 8 ? '🍺🍺 Мир качается… Трактирщик посмеивается: «Ещё по одной?»' : '🍺 Голова кружится… Может, хватит?'); try { Telegram.WebApp.HapticFeedback.impactOccurred('heavy'); } catch {} }
    if (mugs < 6) dizzyShown = 0;
    if (mugs >= 8 && uid() && !localStorage.getItem('aeth_secret_tavern_' + uid())) {
      localStorage.setItem('aeth_secret_tavern_' + uid(), '1');
      api('/api/ae-profile/secret', 'POST', {id: 'tavern', mugs}).then(r => { if (r?.gift) { applyReward(r.gift); bigBanner('🍺 Тайное достижение: «Завсегдатай таверны»!', true); toast('Трактирщик угощает: 1 500 🪙, 300 🥈 и 30 ⚡'); sfx.play('bell'); loadMyProfile();
        setTimeout(() => showStory('/assets/story/tavern-beer.webp', 'Тайное достижение', 'Завсегдатай таверны',
          'Трактирщик ловит вас у самой двери: «В бой в таком состоянии? Да ты меч от удочки не отличишь! Ступай-ка на причал, посиди с удочкой, проветрись». Трактирщик угощает за счёт заведения: 1 500 🪙, 300 🥈 и 30 ⚡.',
          '🎣 На рыбалку', () => openFishing()), 1800); } }, () => localStorage.removeItem('aeth_secret_tavern_' + uid()));
    }
  }
  setInterval(() => { if (!document.hidden) try { paintTavernDizzy(); } catch {} }, 1000);
  // the fishing pier (a settlement place): from the tavern back to the square, then the pier
  async function openFishing() {
    const place = () => document.querySelector('[data-settlement-place="fishing"]') || [...document.querySelectorAll('[data-settlement-place]')].find(e => /Рыбацкий|причал/i.test(e.textContent || ''));
    const wait = async (n = 14) => { for (let i = 0; i < n && !place(); i++) await new Promise(r => setTimeout(r, 150)); };
    if (!place()) { [...document.querySelectorAll('main button')].find(b => /^Назад$/.test((b.textContent || '').trim()))?.click(); await wait(); }
    if (!place()) { [...document.querySelectorAll('nav button, nav a')].find(b => /Поселение/.test(b.textContent || ''))?.click(); await wait(); }
    if (place()) place().click(); else toast('🎣 Рыбацкий причал — в поселении, у воды.');
  }
  // «Стиль интерфейса» is in the settings now: hide the switch from the header
  function hideHeaderStyle() {
    for (const el of document.querySelectorAll('header summary, header button, header a, header span')) {
      // re-checked every time: other screens clear «.ae-nat-hide» when they close, which used to bring the switch back
      if (!/^[►▸▶\s]*Стиль интерфейса$/.test((el.textContent || '').trim())) continue;
      const box = el.closest('details') || el; if (!box.classList.contains('ae-nat-hide')) box.classList.add('ae-nat-hide');
    }
  }
  setInterval(() => { if (!document.hidden) try { hideHeaderStyle(); } catch {} }, 1000);
  // ---------- quick access to the tavern chat: a round 💬 button on every screen (not in fights / open windows) ----------
  async function openTavernChat() {
    sfx.play('page');
    const place = () => document.querySelector('[data-settlement-place="chat"]');
    const wait = async (n = 14) => { for (let i = 0; i < n && !place(); i++) await new Promise(r => setTimeout(r, 150)); };
    if (!place()) { const nav = [...document.querySelectorAll('nav button, nav a')].find(b => /Поселение/.test(b.textContent || '')); if (nav) { nav.click(); await wait(); } }
    if (!place()) {  // in a hunting area: the same as «Мир → Поселение» (a short road), then the tavern
      try { B()?.returnToSettlement?.(); toast('🍺 Возвращаемся в таверну…'); } catch {}
      for (let i = 0; i < 50 && !place(); i++) { await new Promise(r => setTimeout(r, 300)); if (i % 5 === 4) [...document.querySelectorAll('nav button, nav a')].find(b => /Поселение/.test(b.textContent || ''))?.click(); }
    }
    if (place()) place().click(); else toast('Чат таверны — в поселении.');
  }
  function paintChatFab() {
    let fab = document.querySelector('.ae-chat-fab');
    const hide = !uid() || document.documentElement.hasAttribute('data-in-combat') || !!document.querySelector('.ae-panel, [role=dialog], .ae-story, .ae-relink, .ae-pot-pick, #startup-splash') || !document.querySelector('nav');
    if (!fab) { fab = h('button', {type: 'button', class: 'ae-chat-fab', title: 'Общий чат таверны', 'aria-label': 'Общий чат таверны', onclick: () => openTavernChat()}, h('span', {}, '💬')); document.body.append(fab); }
    fab.hidden = hide || fabInTheWay(fab);
  }
  // Not where you type (the chat itself, messages, search) and not over a pinned button such as «Отправить».
  const TYPING = 'textarea, input[type=text], input[type=search], input:not([type]), [contenteditable=true]';
  function fabInTheWay(fab) {
    const a = document.activeElement; if (a?.matches?.(TYPING)) return true;
    if ([...document.querySelectorAll('main textarea, main input[type=text], main input[type=search], main input:not([type])')].some(e => e.offsetParent && e.getBoundingClientRect().height > 0 && e.getBoundingClientRect().bottom > 0 && e.getBoundingClientRect().top < innerHeight)) return true;
    // where the button sits (works while it is hidden too): right 12px, above the bottom bar
    const size = 50, cs = getComputedStyle(fab), bottom = parseFloat(cs.bottom) || 84, x2 = innerWidth - (parseFloat(cs.right) || 12), y2 = innerHeight - bottom, x1 = x2 - size, y1 = y2 - size;
    for (const [x, y] of [[(x1 + x2) / 2, (y1 + y2) / 2], [x1 + 6, y1 + 6], [x2 - 6, y1 + 6], [x1 + 6, y2 - 6], [x2 - 6, y2 - 6]]) {
      for (const el of document.elementsFromPoint(x, y)) {
        if (el === fab || fab.contains(el) || el.closest('nav')) continue;
        const ctl = el.closest('button, a, input, textarea, select, [role=button]'); if (!ctl) continue;
        for (let n = ctl; n && n !== document.body; n = n.parentElement) { const pos = getComputedStyle(n).position; if (pos === 'fixed' || pos === 'sticky') return true; }
        break;
      }
    }
    return false;
  }
  // Ascension: the «Вознестись» button stays off until a passive is chosen — make that obvious.
  function paintAscensionHint() {
    const radios = document.querySelectorAll('main input[name="ascension-path"]');
    if (radios.length) { const none = ![...radios].some(r => r.checked), box = radios[0].closest('label')?.parentElement;
      box?.classList.toggle('ae-asc-pick', none);
      for (const st of document.querySelectorAll('main [role=status]')) st.classList.toggle('ae-asc-need', /Выберите пассивку/.test(st.textContent || '')); }
    // the recommended level: the guardian's real strength against this hero (it scales with the hero now)
    const H = window.__aeHero;
    for (const el of document.querySelectorAll('main p, main div, main span')) {
      if (el.childElementCount || el.dataset.aeAscLv) continue;
      const t = el.textContent || '';
      if (/Сила хранителя фиксирована для ранга\./.test(t)) { el.textContent = t.replace('Сила хранителя фиксирована для ранга.', 'Это минимум: в бою страж подстраивается под вашего героя.'); el.dataset.aeAscLv = '1'; continue; }
      if (!/Подготовка: герой примерно/.test(t)) continue;
      const card = el.parentElement?.textContent || '', bm = /HP\s*([\d\s]+)\s*·\s*атака\s*([\d\s]+)\s*·\s*защита\s*([\d\s]+)/.exec(card), n = x => Number(String(x || '0').replace(/\s/g, '')) || 0;
      const base = {hp: n(bm?.[1]), atk: n(bm?.[2]), def: n(bm?.[3])};
      const g = H && H.atk > 0 ? {maxHp: Math.max(base.hp, H.hp * 2, H.atk * 11), attack: Math.max(base.atk, H.atk * 1.1, H.hp * 0.16), defense: Math.max(base.def, (H.def || 0) * 0.35)} : {maxHp: base.hp, attack: base.atk, defense: base.def};
      const lv = realLevel(g, 'guardian'), rest = t.replace(/^.*?Подготовка: герой примерно.*?(комплект \+\d+\.|ур\.)\s*/, '');
      el.textContent = `Реальная сила стража для вашего героя ≈ ${lv} ур.: здоровья у него вдвое больше вашего, удар — около 16% вашего здоровья. Готовьтесь к долгому бою и берите зелья. ${rest}`.trim();
      el.dataset.aeAscLv = '1';
    }
  }
  setInterval(() => { if (!document.hidden) try { paintChatFab(); paintAscensionHint(); } catch {} }, 700);
  function injectBell() {
    const modernSound = document.querySelector('header .modern-header-inner button[aria-label="Переключить звук"]');
    const fantasyRow = document.querySelector('header .shell-brand-row');
    const make = cls => { const b = h('button', {type: 'button', class: cls + ' ae-bell', 'data-ae-bell': '1', 'aria-label': 'Уведомления и почта', onclick: () => openInbox()}, h('span', {class: 'ae-bell-n', hidden: true}, '0'));
      b.insertAdjacentHTML('afterbegin', BELL_SVG); return b; };
    if (modernSound && !modernSound.parentElement.querySelector(':scope > [data-ae-bell]')) { const wrap = modernSound.parentElement;
      let group = wrap.querySelector(':scope > .ae-head-tools'); if (!group) { group = h('div', {class: 'ae-head-tools'}); modernSound.before(group); group.append(modernSound); }
      group.prepend(make(modernSound.className)); paintBell(); }
    // fantasy: in the free space right after the hero's name block (both the full and the compact header)
    const hero = document.querySelector('header .shell-hud-content > .shell-hero-button');
    if (hero && !hero.parentElement.querySelector(':scope > [data-ae-bell]')) { document.querySelectorAll('header .shell-brand-row [data-ae-bell]').forEach(e => e.remove()); hero.after(make('ae-bell-f ae-bell-nick')); paintBell(); }
    if (hero) { // placed by hand next to the nickname (the hero block is a button, the bell cannot live inside it)
      const bell = hero.parentElement.querySelector(':scope > [data-ae-bell]'), vis = e => { const q = e?.getBoundingClientRect(); return q && q.width > 2 && q.height > 2 ? e : null; };
      const nm = String(me()?.name || '').trim(), nameEl = nm && [...hero.querySelectorAll('span, b, strong, div, p')].find(e => !e.childElementCount && (e.textContent || '').trim() === nm && vis(e));
      const nameRow = vis(hero.querySelector('.flex.min-w-0.items-center')) || nameEl || null;
      if (bell) { const box = hero.parentElement.getBoundingClientRect(), z = pageZoom(), last = nameRow ? (vis(nameRow.lastElementChild) || nameRow) : null;
        const r = last ? last.getBoundingClientRect() : (() => { const hr = hero.getBoundingClientRect(); return {right: hr.right, top: hr.top + hr.height / 2 - 15, bottom: hr.top + hr.height / 2 + 15}; })();
        const res = hero.parentElement.querySelector('.shell-hud-resources')?.getBoundingClientRect(), maxLeft = res && res.top < r.bottom && res.bottom > r.top ? (res.left - box.left) / z - 36 : 1e4;
        const left = Math.max(4, Math.round(Math.min((r.right - box.left) / z + 10, maxLeft))), top = Math.max(2, Math.min(Math.round(box.height / z) - 32, Math.round(((r.top + r.bottom) / 2 - box.top) / z - 15)));
        if (bell.style.left !== left + 'px') bell.style.left = left + 'px'; if (bell.style.top !== top + 'px') bell.style.top = top + 'px'; } }
    else if (!hero && fantasyRow && !document.querySelector('header [data-ae-bell]')) { const set = fantasyRow.querySelector('details.shell-settings'); const b = make('ae-bell-f ae-bell-row'); if (set) set.before(b); else fantasyRow.append(b); paintBell(); }
  }
  const agoText = at => { const m = Math.max(0, Math.round((Date.now() - Date.parse(at)) / 60e3)); return m < 1 ? 'только что' : m < 60 ? `${m} мин назад` : m < 1440 ? `${Math.floor(m / 60)} ч назад` : new Date(at).toLocaleDateString('ru-RU', {day: 'numeric', month: 'short'}); };
  // Where an event leads: [button label, action]. By kind first, then by what the text is about.
  function eventAction(e) {
    const k = e.kind || '', t = String(e.text || ''), d = e.data || {}, place = id => () => { if (document.querySelector(`[data-settlement-place="${id}"]`)) clickPlace(id); else toast('Загляните в поселение.'); };
    const byKind = {mentor: ['Открыть', () => openMentor()], trade_offer: ['Смотреть', () => openFriends('trades')], trade_paid: ['Сделки', () => openFriends('trades')], trade_return: ['Сумка', () => openFriends('trades')],
      coop: ['Открыть', openCoop], 'coop-invite': ['Открыть', openCoop], 'friend-accepted': ['Написать', () => openChat({id: d.id, name: ''})], friend: ['Друзья', () => openFriends('requests')],
      premium: ['Ура!', () => checkPremium()], market: ['Мои лоты', () => openAuction('mine')], 'market-item': ['Мои лоты', () => openAuction('mine')], 'lot-offer': ['Ответить', () => openAuction('mine')],
      'buy-request': ['Ответить', () => openAuction('req')], 'auction-outbid': ['Перебить', () => openAuction('all')], 'clan-hint': ['Найти клан', () => openClanSearch()],
      'clan-request': ['Заявки', () => openClanHQ('requests')], 'clan-welcome': ['Штаб', () => openClanHQ()], 'clan-leader': ['Штаб', () => openClanHQ()], achievement: ['Профиль', () => openProfile()]};
    if (k === 'clan-invite' && d.code) return ['Вступить', () => joinClanByCode(d.code)];
    if (k === 'clan' || k === 'clan-war') { if (/набег|стройк|достроен|защитник|жаловани|крепост|охот|Гидр|Дракон|Титан|Демон|Лич|повержен\(а\)/i.test(t)) return ['Крепость', () => openClanHQ('fort')]; if (/наград/i.test(t)) return ['Забрать', () => openClanHQ()]; return ['Штаб', () => openClanHQ()]; }
    if (byKind[k]) return byKind[k];
    if (/достижени|титул/i.test(t)) return ['Профиль', () => openProfile()];
    if (/соратник|казарм/i.test(t)) return ['Казарма', () => openCompanions()];
    if (/набег|крепост|стройк/i.test(t)) return ['Крепость', () => openClanHQ('fort')];
    if (/клан/i.test(t)) return ['Штаб', () => openClanHQ()];
    if (/кооп|отряд|подземель/i.test(t)) return ['Кооп', openCoop];
    if (/дуэл|вызов/i.test(t)) return ['Дуэли', () => openDuel()];
    if (/орд|кровав/i.test(t)) return ['Орда', () => openHorde()];
    if (/аукцион|ставк|лот|продан|рынок|покупк/i.test(t)) return ['Рынок', () => openAuction('mine')];
    if (/друз|сообщени/i.test(t)) return ['Друзья', () => openFriends()];
    if (/питом|голоден|проголодал/i.test(t)) return ['Питомец', place('pets')];
    if (/экспедиц|шахт|руд/i.test(t)) return ['Шахта', place('mine')];
    if (/рыб|клюёт|улов/i.test(t)) return ['Причал', place('fishing')];
    if (/premium|премиум/i.test(t)) return ['Ура!', () => checkPremium()];
    if (/приглаш|реферал/i.test(t)) return ['Друзья', () => openInvite()];
    if (/задани|наград/i.test(t)) return ['Задания', () => openSpecialQuests()];
    return null;
  }
  const mailDoneKey = () => 'aeth_mail_done_' + uid(), mailPendKey = () => 'aeth_mail_pending_' + uid();
  const mailDone = () => { try { return new Set(JSON.parse(localStorage.getItem(mailDoneKey()) || '[]')); } catch { return new Set(); } };
  async function claimMail(m, opIn) {
    const done = mailDone(); if (done.has(m.id)) return toast('Подарок уже получен.');
    let pend; try { pend = JSON.parse(localStorage.getItem(mailPendKey()) || 'null'); } catch { pend = null; }
    const op = opIn || (pend?.id === m.id ? pend.op : uuid4()); localStorage.setItem(mailPendKey(), JSON.stringify({id: m.id, op}));
    try {
      const r = await api('/api/ae-inbox/claim', 'POST', {id: m.id, operationId: op});
      const d = mailDone(); if (!d.has(m.id)) { const parts = grantReward(r.gifts || {}); d.add(m.id); localStorage.setItem(mailDoneKey(), JSON.stringify([...d].slice(-300))); toast(`🎁 Получено: ${parts.join(', ')}`); B()?.sound?.playVictory?.(); }
      localStorage.removeItem(mailPendKey()); if (r.gifts?.premiumDays) setTimeout(() => checkPremium(), 800);
      m.claimed = true; return true;
    } catch (e) { if (/уже получен|не найдено/i.test(String(e?.message || ''))) localStorage.removeItem(mailPendKey()); toast(cleanError(e)); return false; }
  }
  // a claim cut off mid-way (closed app, lost network) is finished on the next load
  function resumeMailClaim() {
    let pend; try { pend = JSON.parse(localStorage.getItem(mailPendKey()) || 'null'); } catch { pend = null; }
    if (pend?.id && !mailDone().has(pend.id)) claimMail({id: pend.id}, pend.op).then(() => loadInbox(true));
  }
  function openInbox(tab) {
    firstStory('mail');
    let d = inboxData; tab ||= (d?.mail || []).some(m => !m.read || (Object.keys(m.gifts || {}).length && !m.claimed)) ? 'mail' : 'events';
    const markSeen = () => { const ids = (d?.mail || []).filter(m => !m.read).map(m => m.id); if (!d) return;
      if (tab === 'events' || ids.length) api('/api/ae-inbox/seen', 'POST', {mail: tab === 'mail' ? ids : []}).then(() => { if (tab === 'mail') ids.forEach(id => { const m = d.mail.find(x => x.id === id); if (m) m.read = true; }); else d.events.forEach(e => { e.isNew = false; });
        d.unread = d.events.filter(e => e.isNew).length + d.mail.filter(m => !m.read || (Object.keys(m.gifts || {}).length && !m.claimed)).length; paintBell(); }, () => {}); };
    const st = openPanel('🔔 Уведомления', body => {
      const newEv = (d?.events || []).filter(e => e.isNew).length, newMail = (d?.mail || []).filter(m => !m.read || (Object.keys(m.gifts || {}).length && !m.claimed)).length;
      body.append(h('div', {class: 'ae-tabs'}, [['events', `🔔 События${newEv ? ' ' + newEv : ''}`], ['mail', `✉️ Почта${newMail ? ' ' + newMail : ''}`]].map(([k, l]) => h('button', {type: 'button', class: 'ae-tab' + (tab === k ? ' is-on' : ''), onclick: () => { tab = k; st.rerender(); markSeen(); }}, l))));
      if (!d) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      if (tab === 'events') {
        const extra = [];
        if (d.friendReq) extra.push(h('button', {type: 'button', class: 'ae-inbox-row is-new', onclick: () => { closePanel(); openFriends('requests'); }}, h('span', {class: 'ae-inbox-i'}, '👋'), h('span', {class: 'ae-grow'}, h('b', {}, `Заявки в друзья: ${d.friendReq}`), h('small', {}, 'Нажмите, чтобы ответить'))));
        if (d.pm) extra.push(h('button', {type: 'button', class: 'ae-inbox-row is-new', onclick: () => { closePanel(); openFriends(); }}, h('span', {class: 'ae-inbox-i'}, '💬'), h('span', {class: 'ae-grow'}, h('b', {}, `Непрочитанные сообщения: ${d.pm}`), h('small', {}, 'Друзья → личные сообщения'))));
        body.append(...extra);
        if (!d.events.length && !extra.length) body.append(h('p', {class: 'ae-empty'}, 'Пока тихо. Здесь появятся продажи, ставки, дуэли, клан, питомец и всё, что случилось, пока вас не было.'));
        for (const e of d.events) { const a = eventAction(e), go = a?.[1];
          body.append(h(go ? 'button' : 'div', {type: go ? 'button' : null, class: 'ae-inbox-row' + (e.isNew ? ' is-new' : '') + (go ? ' is-link' : ''), onclick: go ? () => { closePanel(); setTimeout(go, 150); } : null},
            h('span', {class: 'ae-inbox-i'}, e.icon || '🔔'), h('span', {class: 'ae-grow'}, h('span', {}, e.text), h('small', {}, agoText(e.at))), go ? h('span', {class: 'ae-inbox-go'}, a[0] + ' ›') : '')); }
        body.append(h('p', {class: 'ae-sub'}, 'История хранится 7 дней.'));
      } else {
        if (!d.mail.length) body.append(h('p', {class: 'ae-empty'}, 'Писем нет. Здесь появятся письма и подарки от администрации.'));
        const done = mailDone();
        for (const m of d.mail) { const g = giftParts(m.gifts || {}), got = m.claimed || done.has(m.id);
          body.append(h('div', {class: 'ae-card ae-mail' + (!m.read ? ' is-new' : '')}, h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, `✉️ ${m.title}`), h('small', {class: 'ae-sub'}, agoText(m.at))),
            h('small', {class: 'ae-sub'}, m.toAll ? 'Администрация · всем героям' : 'Администрация · лично вам'),
            m.text ? h('p', {class: 'ae-mail-text'}, m.text) : '',
            g.length ? h('div', {class: 'ae-mail-gifts'}, h('span', {class: 'ae-grow'}, '🎁 ' + g.join(' · ')),
              got ? h('span', {class: 'ae-pill'}, '✅ Получено') : h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: async ev => { ev.currentTarget.disabled = true; if (await claimMail(m)) { m.claimed = true; m.read = true; } await loadInbox(true); d = inboxData; st.rerender(); }}, 'Забрать')) : '')); }
      }
      body.append(botToggleRow());
    }, {cls: 'ae-hq-panel'});
    loadInbox(true).then(x => { d = x; if (openPanelState === st) { st.rerender(); markSeen(); } });
  }
  function adminMailBlock() {
    let list = [];
    const to = h('select', {class: 'ae-input'}, h('option', {value: 'all'}, '📣 Всем игрокам'), h('option', {value: 'one'}, '👤 Одному игроку'));
    const who = h('input', {class: 'ae-input', placeholder: 'Ник героя или Telegram ID', hidden: true});
    to.addEventListener('change', () => { who.hidden = to.value !== 'one'; });
    const title = h('input', {class: 'ae-input', placeholder: 'Тема письма', maxlength: 80}), text = h('textarea', {class: 'ae-input', rows: 4, placeholder: 'Текст письма (необязательно, если есть подарок)', maxlength: 2000});
    const G = [['gold', '🪙 Золото'], ['silver', '🥈 Серебро'], ['energy', '⚡ Энергия'], ['fragments', '✦ Осколки'], ['arenaTickets', '🎟️ Билеты арены'], ['premiumDays', '👑 Premium, дней']];
    const gi = Object.fromEntries(G.map(([k, l]) => [k, h('input', {class: 'ae-input', type: 'number', min: '0', placeholder: l})]));
    const box = h('div', {class: 'ae-admin-list'});
    const paint = () => box.replaceChildren(...list.map(m => h('div', {class: 'ae-row ae-card'}, h('span', {class: 'ae-grow'}, h('b', {}, m.title), h('small', {class: 'ae-sub'}, ` · ${m.to} · ${agoText(m.at)}${giftParts(m.gifts).length ? ' · 🎁 ' + giftParts(m.gifts).join(', ') : ''} · прочитали ${m.read}${giftParts(m.gifts).length ? `, забрали ${m.claimed}` : ''}`)),
      h('button', {type: 'button', class: 'ae-btn', onclick: async () => { if (!confirm(`Удалить письмо «${m.title}»? Кто не забрал подарок — уже не заберёт.`)) return; try { await api('/api/admin/mail', 'POST', {delete: true, id: m.id}); await load(); } catch (e) { toast(cleanError(e)); } }}, '🗑'))));
    const load = async () => { try { list = (await api('/api/admin/mail')).mail || []; paint(); } catch {} };
    let op = uuid4();
    const send = async ev => {
      const gifts = Object.fromEntries(G.map(([k]) => [k, Math.max(0, Math.floor(Number(gi[k].value) || 0))]).filter(([, v]) => v > 0));
      const target = to.value === 'all' ? 'all' : who.value.trim(); if (!target) return toast('Укажите ник или Telegram ID игрока.');
      const what = giftParts(gifts).join(', ');
      if (!confirm(`Отправить «${title.value.trim() || 'без темы'}» ${target === 'all' ? 'ВСЕМ игрокам' : 'игроку ' + target}${what ? ` с подарком: ${what}` : ''}?`)) return;
      const btn = ev.currentTarget; btn.disabled = true;
      try { const r = await api('/api/admin/mail', 'POST', {operationId: op, to: target, title: title.value, text: text.value, gifts}); toast(`✉️ Отправлено: ${r.to}`); op = uuid4();
        title.value = ''; text.value = ''; for (const [k] of G) gi[k].value = ''; await load(); }
      catch (e) { toast(cleanError(e)); } finally { btn.disabled = false; }
    };
    load();
    return h('section', {class: 'ae-admin-premium', 'data-ae-admin-mail': '1'}, h('div', {class: 'ae-h3'}, '✉️ Почта и подарки'),
      h('div', {class: 'ae-sub'}, 'Письмо появится у игроков в 🔔 → «Почта». Подарок каждый игрок забирает один раз. Письма хранятся 30 дней; «всем» получают герои, созданные до отправки.'),
      to, who, title, text, h('div', {class: 'ae-mail-grid'}, ...G.map(([k]) => gi[k])), h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', onclick: send}, '✉️ Отправить'), box);
  }

  // ---------- 📱 Android app (APK): connect it from Telegram; inside the app — reminders, vibration, screen, sharing, updates ----------
  const APK = window.AethApk || null, isApk = !!APK;
  // Opened from the bot's «Обновить вход в приложении» button (?apklink=1): hand a fresh Telegram login to the Android app.
  if (!isApk && /[?&]apklink=1/.test(location.search)) setTimeout(() => {
    const d = window.Telegram?.WebApp?.initData; if (!d) return;
    const url = location.origin + '/apk-login#d=' + encodeURIComponent(d);
    try { Telegram.WebApp.openLink(url); } catch { window.open(url); }
    try { toast('📱 Возвращаем вас в приложение с новым входом…'); } catch {}
    try { history.replaceState(null, '', location.pathname + location.hash); } catch {}
  }, 1200);
  const APK_URL = 'https://github.com/SHAULK21/Game/releases/latest/download/Aethelgard.apk';
  if (isApk) document.documentElement.classList.add('ae-apk');
  // Android app: a fresh Telegram login arrives as the same address with a new #tgWebAppData. The WebView treats that
  // as a jump inside the page and does not reload it, so the game kept the old, expired login and got 401 again.
  // Reload the page as soon as the login in the address differs from the one the game started with.
  if (isApk) {
    const loginInUrl = () => { try { return new URLSearchParams(location.hash.slice(1)).get('tgWebAppData') || ''; } catch { return ''; } };
    const started = loginInUrl();
    const reloadOnNewLogin = () => { const now = loginInUrl(); if (now && now !== started) location.reload(); };
    window.addEventListener('hashchange', reloadOnNewLogin);
    setInterval(reloadOnNewLogin, 1500);
  }
  // The game's dialogs lock page scrolling (body overflow:hidden) and restore the old value on close; when two of them
  // overlap and close out of order the lock stays forever and the page no longer scrolls. Unlock when no dialog is open.
  const gameDialogOpen = () => [...document.querySelectorAll('[role="dialog"], .game-dialog-backdrop, body > div .fixed.inset-0, .ae-story')].some(e => { const r = e.getBoundingClientRect(); return r.width > 50 && r.height > 50 && getComputedStyle(e).display !== 'none' && getComputedStyle(e).visibility !== 'hidden'; });
  let unlockedAt = 0;
  setInterval(() => { const b = document.body, d = document.documentElement; if (!b) return;
    if ((b.style.overflow === 'hidden' || d.style.overflow === 'hidden') && !gameDialogOpen()) { b.style.overflow = ''; d.style.overflow = ''; unlockedAt = Date.now(); console.warn('ae: page scroll was locked — unlocked'); } }, 1000);
  // Scroll diagnostics from the Android app: after a swipe that did not move the page, report what the page looked like.
  if (isApk) { let t0 = null, sent = 0;
    addEventListener('touchstart', e => { const t = e.touches[0]; t0 = t ? {y: t.clientY, sy: scrollY, at: Date.now(), tgt: e.target} : null; }, {passive: true, capture: true});
    addEventListener('touchend', e => { if (!t0 || sent >= 3) return; const t = e.changedTouches[0], dy = t ? t0.y - t.clientY : 0, moved = Math.abs(scrollY - t0.sy);
      if (Math.abs(dy) < 80 || moved > 5 || Date.now() - t0.at > 1500) return;
      let a = t0.tgt, chain = [], scroller = null; for (let i = 0; a && a.nodeType === 1 && i < 8; i++, a = a.parentElement) { const cs = getComputedStyle(a); chain.push(`${a.tagName}.${String(a.className || '').slice(0, 28)}|${cs.overflowY}|${cs.touchAction}`); if (!scroller && /auto|scroll/.test(cs.overflowY) && a.scrollHeight > a.clientHeight + 4) scroller = a; }
      const cs = n => getComputedStyle(n), b = document.body, d = document.documentElement; sent++;
      api('/api/ae-diag', 'POST', {kind: 'apk-scroll', d: {ua: navigator.userAgent.match(/Chrome\/[\d.]+/)?.[0] || navigator.userAgent.slice(-60), dy: Math.round(dy), sy: Math.round(scrollY), docH: d.scrollHeight, inner: innerHeight, vv: visualViewport ? [Math.round(visualViewport.height), visualViewport.scale] : null,
        html: [cs(d).overflowY, d.style.overflow, cs(d).height], body: [cs(b).overflowY, b.style.overflow, cs(b).height, cs(b).position], dialog: gameDialogOpen(), unlockedAt, scroller: scroller ? [scroller.tagName + '.' + String(scroller.className).slice(0, 30), scroller.scrollTop, scroller.scrollHeight, scroller.clientHeight] : null,
        chain, meta: document.querySelector('meta[name=viewport]')?.content, page: (document.querySelector('main')?.innerText || '').slice(0, 40), panel: !!document.querySelector('.ae-backdrop'), ver: APK.versionName?.()}}).catch(() => {}); }, {passive: true, capture: true}); }
  // Android app: a fight starting further down a scrolled page must not leave the header half off the screen.
  // (the runtime re-sets the attribute on every DOM change, so react only to the moment a fight starts)
  if (isApk) { let wasFight = false; new MutationObserver(() => { const on = document.documentElement.hasAttribute('data-in-combat'); if (on && !wasFight) requestAnimationFrame(() => window.scrollTo(0, 0)); wasFight = on; }).observe(document.documentElement, {attributes: true, attributeFilter: ['data-in-combat']}); }
  // The Android app gift: offered once on start inside the app (also to those who already use it).
  async function apkGiftCheck() {
    if (!isApk || localStorage.getItem('aeth_apk_gift_' + uid())) return;
    let st; try { st = await api('/api/ae-profile/apk'); } catch { return; }
    if (st.claimed) { localStorage.setItem('aeth_apk_gift_' + uid(), '1'); return; }
    const g = st.gift, root = h('div', {class: 'ae-story', role: 'dialog'}, h('div', {class: 'ae-story-card'}, h('img', {src: '/assets/story/royal-reward.webp', alt: ''}),
      h('div', {class: 'ae-story-text'}, h('small', {}, 'Мобильное приложение'), h('h2', {}, '🎁 Подарок за приложение'),
        h('p', {}, `Спасибо, что играете в приложении! Вас ждут: 👑 Premium на ${g.premiumDays} дней, ${fmt(g.gold)} 🪙, ${fmt(g.silver)} 🥈, ${g.energy} ⚡, ${g.fragments} ✦ осколка, ${g.arenaTickets} 🎟️ билета арены, титул «📱 Герой в кармане» и баннеры профиля.`),
        h('button', {class: 'ae-btn ae-primary ae-wide', onclick: async ev => { ev.currentTarget.disabled = true;
          try { const r = await api('/api/ae-profile/apk', 'POST', {apk: true, ver: Number(APK.version?.() || 1)}); const parts = grantReward(r.gifts || {}); localStorage.setItem('aeth_apk_gift_' + uid(), '1');
            sfx.play('coins'); B()?.sound?.playVictory?.(); toast(`🎁 Получено: ${parts.join(', ')}`); setTimeout(() => checkPremium(), 600); loadMyProfile(); }
          catch (e) { toast(cleanError(e)); if (/уже получен/.test(cleanError(e))) localStorage.setItem('aeth_apk_gift_' + uid(), '1'); }
          root.classList.add('is-out'); setTimeout(() => root.remove(), 300); }}, 'Забрать подарок'))));
    document.body.append(root);
  }
  if (isApk) setTimeout(() => { api('/api/ae-profile/apk?app=1').catch(() => {}); if (uid() && me()) apkGiftCheck(); else setTimeout(apkGiftCheck, 8000); }, 7000);
  // In Telegram: tell once that the app gift is waiting (only to those who have not claimed it).
  if (!isApk) setTimeout(async () => { const k = 'aeth_apk_gift_hint_' + uid(); if (!uid() || localStorage.getItem(k) || (me()?.level || 1) < 5) return;   // not in a new player's first minutes
    try { const st = await api('/api/ae-profile/apk'); localStorage.setItem(k, '1'); if (!st.claimed) popup({icon: '📱', text: 'Подарок в приложении Android: Premium на 7 дней, золото, осколки и баннеры профиля!', act: 'Подробнее', fn: () => openApkInfo()}); } catch {} }, 25000);
  // Telegram's «⋮» menu of the game gets a «Settings» item: the updates channel, news and the game settings in one place.
  function openTgSettings() {
    const go = fn => () => { closePanel(); setTimeout(fn, 200); };
    const item = (icon, title, sub, fn, hot) => h('button', {type: 'button', class: 'ae-bag-merge' + (hot ? ' ae-apk-gift' : ''), onclick: fn}, h('span', {class: 'ae-entry-icon'}, icon), h('span', {class: 'ae-grow'}, h('b', {}, title), h('small', {}, sub)), h('span', {class: 'ae-coop-go'}, '›'));
    openPanel('⚙️ Настройки', body => body.append(
      item('📣', 'Канал с обновлениями', 'Подпишитесь — Premium на сутки в подарок', go(() => openSub()), true),
      item('📰', 'Что нового', 'Все обновления игры', go(() => openNews())),
      item('🔔', 'Уведомления и почта', 'История событий и подарки', go(() => openInbox())),
      item('🔍', 'Интерфейс', 'Стиль, размер и эффекты боя', go(() => openUiScale())),
      item('☁️', 'Перенос героя', 'Один герой в Telegram и в приложении', go(() => openCloudPanel())),
      item('📱', 'Приложение Android', 'Подарок: Premium на 7 дней', go(() => openApkInfo())),
      item('🎟️', 'Промокод', 'Активировать код из канала', go(() => openPromo())),
      item('👤', 'Профиль', 'Титулы, аватарка и баннер', go(() => openProfile())),
      item('👥', 'Персонажи', 'До 3 героев на одном аккаунте', go(() => openChars())),
      item('🎁', 'Награда за вход', 'Заходите каждый день — на 7-й день Premium', go(() => openDaily())),
      item('🧭', 'Путь новичка', '9 шагов с наградами для нового героя', go(() => openPath())),
      item('🔔', 'Сообщения от бота', 'Включить или выключить напоминания', go(() => openInbox('events')))));
  }
  try { const sb = !isApk && window.Telegram?.WebApp?.SettingsButton; if (sb && Telegram.WebApp.isVersionAtLeast?.('7.0')) { sb.onClick(() => openTgSettings()); sb.show(); } } catch (e) { console.warn('ae settings button', e); }
  function openApkInfo() {
    const tgData = !isApk && window.Telegram?.WebApp?.initData || '';
    openPanel('📱 Приложение Android', body => {
      if (!isApk) {
        body.append(h('p', {class: 'ae-note'}, 'Играйте тем же героем без Telegram: отдельное приложение для Android. Прогресс общий — можно чередовать Telegram и приложение.'),
          h('div', {class: 'ae-card ae-apk-gift'}, h('b', {}, '🎁 Подарок за вход через приложение'), h('div', {class: 'ae-sub'}, 'Premium на 7 дней, 5 000 🪙, 1 000 🥈, 100 ⚡, 3 ✦ осколка и 3 🎟️ билета арены, титул «📱 Герой в кармане». Только в приложении: баннеры и оформление профиля (рамки, цвет ника, аура, фон, девиз). Подарок получат и новые, и те, кто уже пользуется приложением.')),
          h('div', {class: 'ae-card'}, h('b', {}, 'Что есть только в приложении'), h('ul', {class: 'ae-apk-list'},
            h('li', {}, '🔔 Напоминания на телефон: энергия восполнилась, питомец проголодался, начались выходные Кровавой луны'),
            h('li', {}, '📳 Вибрация на ударах и победах'), h('li', {}, '🖥️ Полный экран без панелей Telegram'),
            h('li', {}, '🔆 Экран не гаснет во время боя'), h('li', {}, '📤 «Поделиться героем» в любой мессенджер'), h('li', {}, '⬆️ Сообщает о новых версиях'))),
          h('b', {}, '1. Установите'), h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', onclick: () => { try { Telegram.WebApp.openLink(APK_URL); } catch { window.open(APK_URL); } }}, '⬇️ Скачать APK'),
          h('p', {class: 'ae-sub'}, 'Android спросит разрешение на установку из браузера — это нормально для приложений не из Play Маркета.'),
          h('b', {}, '2. Подключите своего героя'),
          h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', disabled: !tgData, onclick: () => { const url = location.origin + '/apk-login#d=' + encodeURIComponent(tgData);
            try { Telegram.WebApp.openLink(url); } catch { window.open(url); } }}, '🔗 Подключить приложение'),
          h('button', {type: 'button', class: 'ae-btn ae-wide', disabled: !tgData, onclick: async () => { try { await navigator.clipboard.writeText(tgData); toast('Код скопирован. Вставьте его в приложении: «У меня есть код входа».'); } catch { toast('Не удалось скопировать — используйте кнопку «Подключить приложение».'); } }}, '📋 Скопировать код входа'),
          h('p', {class: 'ae-sub'}, '⚠️ Ссылка и код — это ваш вход в игру. Никому их не пересылайте.'));
        return;
      }
      const tog = (key, def, label, hint, after) => { const on = APK.getPref(key, def);
        return h('button', {type: 'button', class: 'ae-inbox-row' + (on ? ' is-new' : ''), onclick: () => { APK.setPref(key, !on); after?.(!on); openApkInfo(); }},
          h('span', {class: 'ae-inbox-i'}, on ? '✅' : '⬜'), h('span', {class: 'ae-grow'}, h('b', {}, label), h('small', {}, hint))); };
      body.append(h('p', {class: 'ae-note'}, `Версия приложения ${APK.versionName()}. Герой тот же, что и в Telegram.`),
        tog('notify', true, 'Напоминания', 'Энергия, питомец, выходные Кровавой луны', on => { if (!on) [1, 2, 3].forEach(i => APK.cancel(i)); else apkRemindTick(true); }),
        tog('vibrate', true, 'Вибрация', 'На ударах, победах и заточке'),
        tog('fullscreen', true, 'Полный экран', 'Скрыть системные панели'),
        tog('awake', false, 'Не гасить экран всегда', 'Без этого экран не гаснет только в бою'),
        h('div', {class: 'ae-grid2'},
          h('button', {type: 'button', class: 'ae-btn', onclick: () => shareHero()}, '📤 Поделиться героем'),
          h('button', {type: 'button', class: 'ae-btn', onclick: () => checkApkUpdate(true)}, '⬆️ Проверить обновления')),
        h('button', {type: 'button', class: 'ae-btn ae-wide', onclick: () => { if (confirm('Выйти из героя в приложении? Подключить снова можно из игры в Telegram.')) APK.logout(); }}, '🚪 Выйти из аккаунта'));
    }, {cls: 'ae-hq-panel'});
  }
  function shareHero() {
    const p = me() || {}, st = B()?.stats || {};
    const text = `⚔️ Мой герой в Aethelgard RPG: ${p.name || 'Герой'}, ${p.level || 1} ур.\nАтака ${fmt(st.attack || st.magicAttack || 0)} · Защита ${fmt(st.defense || 0)} · HP ${fmt(st.maxHp || 0)}\nИграй в Telegram: https://t.me/Aethelgardr_RPG_Bot`;
    if (isApk) APK.share(text); else { try { Telegram.WebApp.openTelegramLink('https://t.me/share/url?url=' + encodeURIComponent('https://t.me/Aethelgardr_RPG_Bot') + '&text=' + encodeURIComponent(text)); } catch {} }
  }
  if (isApk) {
    // links: outside Telegram, openLink/openTelegramLink/window.open must go to the browser or the Telegram app
    const ext = u => { try { APK.openExternal(String(u)); } catch {} };
    const hookLinks = () => { const w = window.Telegram?.WebApp; if (!w || w.__aeLinks) return; w.__aeLinks = true; w.openLink = u => ext(u); w.openTelegramLink = u => ext(u); };
    hookLinks(); setTimeout(hookLinks, 3000);
    const origOpen = window.open; window.open = (u, ...rest) => { if (u && !String(u).startsWith(location.origin)) { ext(u); return null; } return origOpen.call(window, u, ...rest); };
    // an expired Telegram login: the server answers 401 — offer to reconnect instead of a dead screen
    let relinkShown = 0;
    const onUnauthorized = () => { if (Date.now() - relinkShown < 120e3) return; relinkShown = Date.now(); setTimeout(openRelink, 300); };
    const of = window.fetch; window.fetch = async (...a) => { const r = await of(...a); try { if (r.status === 401 && String(a[0]?.url || a[0]).includes('/api/')) onUnauthorized(); } catch {} return r; };
    const xo = XMLHttpRequest.prototype.open; XMLHttpRequest.prototype.open = function (m, u, ...rest) { this.__aeUrl = String(u); return xo.call(this, m, u, ...rest); };
    const xs = XMLHttpRequest.prototype.send; XMLHttpRequest.prototype.send = function (...a) { this.addEventListener('loadend', () => { if (this.status === 401 && (this.__aeUrl || '').includes('/api/')) onUnauthorized(); }); return xs.apply(this, a); };
    const RELINK_URL = 'https://t.me/Aethelgardr_RPG_Bot?start=apklink';
    function openRelink(soon) {
      const box = h('div', {class: 'ae-relink'}, h('div', {class: 'ae-relink-card'}, h('h2', {}, soon ? '🔑 Обновите вход' : '🔑 Нужно обновить вход'),
        h('p', {}, (soon ? 'Вход через Telegram скоро устареет (Telegram выдаёт его примерно на сутки). ' : 'Вход через Telegram устарел — Telegram выдаёт его примерно на сутки. ') + 'Нажмите «Обновить вход»: откроется бот, нажмите в нём кнопку «🔄 Обновить вход в приложении» — и вы вернётесь сюда уже с новым входом.'),
        h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', onclick: () => { box.remove(); ext(RELINK_URL); }}, '🔄 Обновить вход'),
        h('button', {type: 'button', class: 'ae-btn ae-wide', onclick: () => { const v = (APK.paste() || '').trim(); if (v.includes('hash=') && v.includes('user=')) APK.saveLogin(v); else toast('В буфере нет кода входа. Скопируйте его в игре в Telegram.'); }}, '📋 Вставить код входа'),
        h('button', {type: 'button', class: 'ae-btn ae-wide', onclick: () => box.remove()}, 'Позже')));
      document.querySelector('.ae-relink')?.remove(); document.body.append(box);
    }
    // The saved Telegram login lives about a day: offer a one-tap refresh a few hours before it expires.
    const loginAgeH = () => { const t = Number(window.Telegram?.WebApp?.initDataUnsafe?.auth_date) || Number(new URLSearchParams(decodeURIComponent((location.hash.match(/tgWebAppData=([^&]*)/) || [])[1] || '')).get('auth_date')) || 0; return t ? (Date.now() / 1000 - t) / 3600 : 0; };
    const checkLoginAge = () => { const age = loginAgeH(); if (age > 18 && Date.now() - relinkShown > 3 * 3600e3) { relinkShown = Date.now(); openRelink(age < 24); } };
    setTimeout(checkLoginAge, 6000); setInterval(() => { if (!document.hidden) checkLoginAge(); }, 15 * 60e3); window.addEventListener('aeth-apk-resume', () => setTimeout(checkLoginAge, 1500));
    // Telegram's haptics do nothing outside Telegram: the phone vibrates instead
    const hookHaptics = () => { const hf = window.Telegram?.WebApp?.HapticFeedback; if (!hf || hf.__ae) return; hf.__ae = true;
      const ms = {light: 12, medium: 25, heavy: 45, rigid: 20, soft: 10, success: 60, warning: 40, error: 90};
      hf.impactOccurred = s => { APK.vibrate(ms[s] || 20); return hf; }; hf.notificationOccurred = s => { APK.vibrate(ms[s] || 40); return hf; }; hf.selectionChanged = () => { APK.vibrate(8); return hf; }; };
    hookHaptics(); setTimeout(hookHaptics, 3000);
    // keep the screen on in battle (or always, if chosen)
    let awake = null;
    setInterval(() => { const want = APK.getPref('awake', false) || document.documentElement.hasAttribute('data-in-combat') || !!document.querySelector('.ae-battle-backdrop');
      if (want !== awake) { awake = want; APK.keepAwake(want); } }, 1500);
    window.addEventListener('aeth-apk-resume', () => { try { loadInbox(true); } catch {} });
  }
  // reminders on the phone: energy full (1), pet hungry (2), Blood Moon weekend (3)
  let remindSig = '';
  function apkRemindTick(force) {
    if (!isApk || !APK.getPref('notify', true)) return; const p = me(); if (!p) return;
    const energyAt = p.energy < p.maxEnergy ? (p.lastEnergyRegenTimestamp || Date.now()) + (p.maxEnergy - p.energy) * 12e4 : 0;
    let petAt = 0; try { if (p.activePet) { const sat = petSat(); petAt = sat > HUNGRY_AT ? Date.now() + (sat - HUNGRY_AT) * PET_DAY / 100 : 0; } } catch {}
    const bm = (() => { const d = new Date(Date.now() + 3 * 3600e3), day = d.getUTCDay(); if (day === 6 || day === 0) return 0; const t = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + (6 - day)) - 3 * 3600e3); return t.getTime() + 10 * 3600e3; })();
    const sig = [Math.round(energyAt / 6e4), Math.round(petAt / 6e4), bm].join('|'); if (!force && sig === remindSig) return; remindSig = sig;
    if (energyAt) APK.schedule(1, energyAt, '⚡ Энергия восполнилась', `${p.name || 'Герой'} готов к походу — энергия ${p.maxEnergy}/${p.maxEnergy}.`); else APK.cancel(1);
    if (petAt) APK.schedule(2, petAt, '🐾 Питомец проголодался', `${p.activePet?.name || 'Питомец'} ждёт корма — голодный питомец слабее в бою.`); else APK.cancel(2);
    if (bm) APK.schedule(3, bm, '🌕 Выходные Кровавой луны', 'В Орде двойные награды до конца воскресенья!'); else APK.cancel(3);
  }
  if (isApk) { setTimeout(() => apkRemindTick(true), 9000); setInterval(() => { if (!document.hidden) apkRemindTick(); }, 60e3); }
  // a new version on GitHub
  async function checkApkUpdate(manual) {
    if (!isApk) return;
    try {
      const r = await fetch('https://api.github.com/repos/SHAULK21/Game/releases/latest', {headers: {Accept: 'application/vnd.github+json'}}); if (!r.ok) throw new Error();
      const j = await r.json(), code = Number(String(j.tag_name || '').match(/(\d+)$/)?.[1] || 0);
      if (code > APK.version()) { if (confirm(`Вышла новая версия приложения (${j.name || j.tag_name}). Скачать?`)) APK.openExternal(APK_URL); }
      else if (manual) toast('У вас последняя версия приложения.');
    } catch { if (manual) toast('Не удалось проверить обновления.'); }
  }
  if (isApk) setTimeout(() => { const k = 'aeth_apk_upd_check', last = Number(localStorage.getItem(k) || 0); if (Date.now() - last > 12 * 3600e3) { localStorage.setItem(k, String(Date.now())); checkApkUpdate(false); } }, 15000);

  // ---------- ⚔️ combat VFX: slashes, sparks, spell bursts, crit flash and shake, monster flinch, rage aura, death dissolve ----------
  // One canvas over the screen, driven by the hits the game already shows (.combat-damage-pop / .ae-float); works in Telegram and the app.
  // Monster damage by monster level (read by the game when a monster is created): the early and middle game hit harder;
  // after 30 monsters are already tougher (more HP and attack), so the extra damage tapers off there.
  window.__aeBal = {...(window.__aeBal || {}), atkAt: L => L < 5 ? 1.1 : L <= 30 ? 1.6 : L <= 45 ? 1.6 - (L - 30) * 0.02 : Math.max(1.2, 1.3 - (L - 45) * 0.007)};
  const fxMode = () => localStorage.getItem('aeth_fx') || (matchMedia('(prefers-reduced-motion: reduce)').matches ? 'low' : 'high');
  const syncAnim = () => document.documentElement.classList.toggle('ae-anim-off', fxMode() === 'off'); syncAnim();
  const FX_STYLE = {warrior: ['slash', '#ffd38a'], knight: ['slash', '#e8eef7'], paladin: ['slash', '#ffe68a'], berserker: ['cleave', '#ff8a5a'], rogue: ['twin', '#c7f0ff'], assassin: ['twin', '#c58cff'],
    archer: ['arrow', '#d9ff9a'], hunter: ['arrow', '#ffe0a0'], mage: ['burst', '#7ec8ff'], necromancer: ['burst', '#9cff7a'], druid: ['burst', '#8dffb0']};
  const fx = {cv: null, ctx: null, parts: [], running: false, last: 0};
  function fxCanvas() {
    if (fx.cv && fx.cv.isConnected) return fx.cv;
    const cv = document.createElement('canvas'); cv.className = 'ae-fx-canvas ae-float'; document.body.append(cv); fx.cv = cv; fx.ctx = cv.getContext('2d'); fxResize(); return cv;
  }
  function fxResize() { if (!fx.cv) return; const r = fx.cv.getBoundingClientRect(), d = Math.min(2, devicePixelRatio || 1); fx.cv.width = Math.round(r.width * d); fx.cv.height = Math.round(r.height * d); fx.scale = fx.cv.width / Math.max(1, r.width); }
  addEventListener('resize', () => fxResize());
  // a point on screen (getBoundingClientRect space) → canvas pixels
  const fxPt = (x, y) => { const r = fx.cv.getBoundingClientRect(), k = fx.cv.width / Math.max(1, r.width); return [(x - r.left) * k, (y - r.top) * k]; };
  const rnd = (a, b) => a + Math.random() * (b - a);
  function fxAdd(p) { if (fx.parts.length > (fxMode() === 'low' ? 90 : 240)) fx.parts.shift(); fx.parts.push(p); if (!fx.running) { fx.running = true; fx.last = performance.now(); requestAnimationFrame(fxLoop); } }
  function fxLoop(t) {
    const dt = Math.min(0.05, (t - fx.last) / 1000); fx.last = t; const c = fx.ctx, cv = fx.cv; if (!c) { fx.running = false; return; }
    c.clearRect(0, 0, cv.width, cv.height); c.globalCompositeOperation = 'lighter';
    fx.parts = fx.parts.filter(p => (p.life -= dt) > 0);
    for (const p of fx.parts) {
      const a = Math.max(0, p.life / p.max); p.x += p.vx * dt; p.y += p.vy * dt; p.vy += (p.g || 0) * dt; p.vx *= p.drag || 1; p.vy *= p.drag || 1;
      c.globalAlpha = a * (p.alpha || 1);
      if (p.k === 'spark') { c.strokeStyle = p.col; c.lineWidth = p.w; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.vx * 0.04, p.y - p.vy * 0.04); c.stroke(); }
      else if (p.k === 'dot') { c.fillStyle = p.col; c.beginPath(); c.arc(p.x, p.y, p.r * (0.4 + a * 0.6), 0, 6.283); c.fill(); }
      else if (p.k === 'ring') { const rr = p.r0 + (p.r1 - p.r0) * (1 - a); c.strokeStyle = p.col; c.lineWidth = p.w * a + 0.5; c.beginPath(); c.arc(p.x, p.y, rr, 0, 6.283); c.stroke(); }
      else if (p.k === 'arc') { const prog = 1 - a, sweep = p.sweep * Math.min(1, prog * 2.2); c.strokeStyle = p.col; c.lineCap = 'round';
        for (let i = 0; i < 3; i++) { c.lineWidth = p.w * (1 - i * 0.3) * a; c.globalAlpha = a * (1 - i * 0.28); c.beginPath(); c.arc(p.x, p.y, p.r + i * 3, p.a0, p.a0 + sweep, p.sweep < 0); c.stroke(); } }
      else if (p.k === 'streak') { c.strokeStyle = p.col; c.lineWidth = p.w * a; c.lineCap = 'round'; c.beginPath(); c.moveTo(p.x, p.y); c.lineTo(p.x - p.dx * (0.3 + 0.7 * a), p.y - p.dy * (0.3 + 0.7 * a)); c.stroke(); }
      else if (p.k === 'glow') { const g = c.createRadialGradient(p.x, p.y, 0, p.x, p.y, p.r); g.addColorStop(0, p.col); g.addColorStop(1, 'rgba(0,0,0,0)'); c.fillStyle = g; c.beginPath(); c.arc(p.x, p.y, p.r, 0, 6.283); c.fill(); }
    }
    c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    if (fx.parts.length) requestAnimationFrame(fxLoop); else { fx.running = false; c.clearRect(0, 0, cv.width, cv.height); }
  }
  function sparks(x, y, n, col, speed = 420, w = 2) { const k = fx.scale || 1; for (let i = 0; i < n; i++) { const a = rnd(0, 6.283), v = rnd(0.35, 1) * speed * k; fxAdd({k: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 520 * k, drag: 0.94, w: w * k, col, life: rnd(0.25, 0.55), max: 0.55}); } }
  function fxShake(el, strong) { if (!el || fxMode() === 'off') return; el.classList.remove('ae-fx-shake', 'ae-fx-shake-big'); void el.offsetWidth; el.classList.add(strong ? 'ae-fx-shake-big' : 'ae-fx-shake'); setTimeout(() => el.classList.remove('ae-fx-shake', 'ae-fx-shake-big'), 420); }
  function fxFlinch(el) { if (!el) return; el.classList.remove('ae-fx-flinch'); void el.offsetWidth; el.classList.add('ae-fx-flinch'); setTimeout(() => el.classList.remove('ae-fx-flinch'), 260); }
  function fxFlash(col, strength = 0.35) { if (fxMode() === 'off') return; const d = h('div', {class: 'ae-fx-flash ae-float', style: `background:${col};opacity:${strength}`}); document.body.append(d); requestAnimationFrame(() => { d.style.opacity = '0'; }); setTimeout(() => d.remove(), 420); }
  // what hit, where: kind = normal | critical | super | shield | poison | fire | bleed | hurt | heal
  function fxHit(rect, kind, onHero) {
    if (fxMode() === 'off' || !rect || !rect.width) return; fxCanvas(); if (!fx.cv.width) fxResize();
    const k = fx.scale || 1, [x, y] = fxPt(rect.left + rect.width * rnd(0.35, 0.65), rect.top + rect.height * rnd(0.35, 0.55)), low = fxMode() === 'low';
    const [style, col] = FX_STYLE[me()?.classId] || FX_STYLE.warrior;
    if (onHero) { // the monster hits the hero
      const big = kind === 'critical' || kind === 'super';
      sparks(x, y, low ? 6 : big ? 18 : 10, '#ff6a4a', big ? 520 : 380); fxAdd({k: 'glow', x, y, r: (big ? 90 : 60) * k, col: 'rgba(255,60,40,.55)', vx: 0, vy: 0, life: 0.25, max: 0.25});
      if (big) { fxFlash('radial-gradient(circle,transparent 45%,rgba(200,20,20,.85))', 0.55); try { Telegram.WebApp.HapticFeedback.impactOccurred('heavy'); } catch {} }
      return;
    }
    if (kind === 'shield') { fxAdd({k: 'ring', x, y, r0: 20 * k, r1: 70 * k, w: 5 * k, col: '#7fd3ff', vx: 0, vy: 0, life: 0.45, max: 0.45}); sparks(x, y, 8, '#bfe9ff', 260); return; }
    if (kind === 'poison' || kind === 'fire' || kind === 'bleed') { const c2 = kind === 'poison' ? '#8dff5a' : kind === 'fire' ? '#ffae3a' : '#ff4a4a';
      for (let i = 0; i < (low ? 5 : 12); i++) fxAdd({k: 'dot', x: x + rnd(-30, 30) * k, y: y + rnd(-10, 25) * k, vx: rnd(-20, 20) * k, vy: rnd(-120, -50) * k * (kind === 'bleed' ? -0.6 : 1), r: rnd(3, 6) * k, col: c2, life: rnd(0.5, 0.9), max: 0.9}); return; }
    const crit = kind === 'critical', sup = kind === 'super', size = (crit ? 1.45 : sup ? 1.6 : 1) * k;
    if (style === 'slash' || style === 'cleave') { const a0 = rnd(-2.6, -2.1); fxAdd({k: 'arc', x, y, r: 48 * size, a0, sweep: (style === 'cleave' ? 2.6 : 2.1), w: (style === 'cleave' ? 9 : 6) * size, col, vx: 0, vy: 0, life: 0.32, max: 0.32}); }
    else if (style === 'twin') { for (const d of [-1, 1]) fxAdd({k: 'streak', x: x + d * 22 * k, y: y + 26 * k, dx: -d * 60 * size, dy: -70 * size, w: 4 * size, col, vx: 0, vy: 0, life: 0.25, max: 0.25}); }
    else if (style === 'arrow') fxAdd({k: 'streak', x, y, dx: 140 * size, dy: 18 * size, w: 3.5 * size, col, vx: 0, vy: 0, life: 0.22, max: 0.22});
    else { fxAdd({k: 'glow', x, y, r: 70 * size, col: col + 'cc', vx: 0, vy: 0, life: 0.35, max: 0.35}); fxAdd({k: 'ring', x, y, r0: 10 * k, r1: 60 * size, w: 5 * k, col, vx: 0, vy: 0, life: 0.4, max: 0.4}); }
    sparks(x, y, low ? 6 : crit || sup ? 26 : 12, crit ? '#fff3c4' : col, crit || sup ? 560 : 420, crit ? 2.6 : 2);
    if (crit) { fxAdd({k: 'ring', x, y, r0: 16 * k, r1: 110 * k, w: 7 * k, col: '#fff1b0', vx: 0, vy: 0, life: 0.4, max: 0.4}); fxFlash('rgba(255,245,210,.9)', 0.28); }
    if (sup) { fxAdd({k: 'ring', x, y, r0: 20 * k, r1: 150 * k, w: 9 * k, col, vx: 0, vy: 0, life: 0.55, max: 0.55}); fxAdd({k: 'glow', x, y, r: 120 * k, col: col + '99', vx: 0, vy: 0, life: 0.5, max: 0.5}); }
  }
  // death: the monster crumbles into embers, a few coins fly up
  function fxDeath(el) {
    if (fxMode() === 'off' || !el) return; fxCanvas(); const r = el.getBoundingClientRect(); if (!r.width) return; const k = fx.scale || 1, low = fxMode() === 'low';
    el.classList.add('ae-fx-dissolve'); setTimeout(() => el.classList.remove('ae-fx-dissolve'), 1600);
    for (let i = 0; i < (low ? 20 : 55); i++) { const [x, y] = fxPt(r.left + r.width * rnd(0.2, 0.8), r.top + r.height * rnd(0.15, 0.9)); fxAdd({k: 'dot', x, y, vx: rnd(-40, 40) * k, vy: rnd(-160, -40) * k, drag: 0.98, r: rnd(2, 4.5) * k, col: Math.random() < 0.5 ? '#ffb347' : '#ff6a2a', life: rnd(0.8, 1.6), max: 1.6}); }
    const [cx, cy] = fxPt(r.left + r.width / 2, r.top + r.height * 0.55);
    for (let i = 0; i < (low ? 6 : 14); i++) fxAdd({k: 'dot', x: cx, y: cy, vx: rnd(-220, 220) * k, vy: rnd(-520, -280) * k, g: 900 * k, r: 4.5 * k, col: '#ffd34a', life: 1.1, max: 1.1});
  }
  // native fights: hit pops, the reward card, the rage line
  const artOf = target => document.querySelector(target === 'player' ? '.combat-player-art' : '.combat-monster-art');
  new MutationObserver(list => {
    if (fxMode() === 'off') return;
    for (const m of list) for (const n of m.addedNodes) {
      if (n.nodeType !== 1) continue;
      if (n.classList?.contains('combat-damage-pop')) {
        const target = n.closest('.combat-damage-player') ? 'player' : 'monster', kind = n.dataset.impact || 'normal', art = artOf(target) || n;
        fxHit(art.getBoundingClientRect(), kind, target === 'player');
        if (target === 'monster') { fxFlinch(art); if (kind === 'critical' || kind === 'super') fxShake(document.querySelector('.combat-scene'), true); }
        else fxShake(document.querySelector('.combat-scene'), kind === 'critical' || kind === 'super');
      } else if (n.classList?.contains('ae-float')) {
        if (n.classList.contains('ae-fx-canvas') || n.classList.contains('ae-fx-flash')) continue;
        const r = n.getBoundingClientRect(), box = {left: r.left - 40, top: r.top - 10, width: 80, height: 80};
        if (n.classList.contains('is-dmg')) fxHit(box, n.classList.contains('is-big') ? 'critical' : 'normal', false);
        else if (n.classList.contains('is-hurt')) fxHit(box, 'normal', true);
      } else if (n.matches?.('.combat-reward') || n.querySelector?.('.combat-reward')) fxDeath(artOf('monster'));
      else if (/в ярости!/.test(n.textContent || '') && n.textContent.length < 160) { const a = artOf('monster'); if (a) a.classList.add('ae-fx-rage'); }
    }
  }).observe(document.body, {childList: true, subtree: true});
  // rage ends with the fight
  setInterval(() => { if (!document.documentElement.hasAttribute('data-in-combat')) document.querySelectorAll('.ae-fx-rage').forEach(e => e.classList.remove('ae-fx-rage')); }, 2000);
  // ---------- promo codes ----------
  function openPromo() {
    openPanel('🎁 Промокод', body => {
      body.append(h('p', {class: 'ae-note'}, 'Введите промокод из канала t.me/Aethelgardo или от администрации. Каждый код можно активировать один раз.'));
      const input = h('input', {class: 'ae-input', placeholder: 'Например: AE-7K2QX9', maxlength: 20, style: 'text-transform:uppercase'});
      const go = async () => {
        const code = input.value.trim(); if (!code) return toast('Введите промокод.');
        try {
          const r = await api('/api/promo/redeem', 'POST', {code, level: me()?.level || 1}), w = r.reward, b = B(), parts = grantReward(w);
          toast(`«${r.title}»: ${parts.join(', ')}`); b.sound?.playVictory?.(); input.value = '';
          if (w.premiumDays) setTimeout(() => checkPremium(), 800);
        } catch (e) { toast(cleanError(e)); sfx.play('fail'); }
      };
      input.addEventListener('keydown', e => e.key === 'Enter' && go());
      body.append(h('div', {class: 'ae-row'}, input, h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: go}, 'Активировать')));
      setTimeout(() => input.focus(), 50);
    });
  }
  function adminPromoBlock() {
    let packs = [], codes = [];
    const list = h('div', {class: 'ae-admin-list'}), sel = h('select', {class: 'ae-input'});
    const paint = () => list.replaceChildren(...codes.slice(0, 15).map(c => h('div', {class: 'ae-row ae-card'}, h('code', {class: 'ae-code'}, c.code), h('span', {class: 'ae-grow ae-sub'}, `${c.title} · осталось ${c.usesLeft}/3`),
      h('button', {class: 'ae-btn', type: 'button', onclick: () => navigator.clipboard?.writeText(c.code).then(() => toast('Скопировано: ' + c.code), () => toast(c.code))}, '📋'))));
    const srcList = h('div', {class: 'ae-admin-list'}), srcPack = h('select', {class: 'ae-input'}), srcLabel = h('input', {class: 'ae-input', placeholder: 'Где: например «TikTok · ролик №4»', maxlength: '60'}),
      srcCode = h('input', {class: 'ae-input', placeholder: 'Свой код (необязательно), напр. TT-ZEMLI', maxlength: '16'}), srcUses = h('input', {class: 'ae-input', type: 'number', min: '1', max: '5000', value: '500'});
    const paintSrc = list => srcList.replaceChildren(...(list.length ? list.map(c => h('div', {class: 'ae-card ae-src-card'},
      h('div', {class: 'ae-row'}, h('code', {class: 'ae-code'}, c.code), h('b', {class: 'ae-grow'}, c.label || (c.source === 'tiktok' ? 'TikTok' : c.source)),
        h('button', {class: 'ae-btn', type: 'button', onclick: () => navigator.clipboard?.writeText(c.code).then(() => toast('Скопировано: ' + c.code), () => toast(c.code))}, '📋')),
      h('div', {class: 'ae-src-stats'}, h('span', {}, h('b', {}, fmt(c.used)), ' активаций'), h('span', {class: 'ae-good'}, h('b', {}, fmt(c.newPlayers)), ' новых игроков'), h('span', {}, h('b', {}, fmt(c.active)), ' в игре за 3 дня'), h('span', {class: 'ae-sub'}, `осталось ${fmt(c.usesLeft)} · ${c.title}`)),
      c.recent.length ? h('div', {class: 'ae-src-who'}, c.recent.map(x => h('span', {class: x.isNew ? 'is-new' : ''}, `${x.isNew ? '🆕 ' : ''}${x.name} · ${x.level} ур.`))) : h('div', {class: 'ae-sub'}, 'Пока никто не активировал.')))
      : [h('p', {class: 'ae-sub'}, 'Кодов-источников пока нет.')]));
    const genSrc = async () => { try { const r = await api('/api/admin/promo', 'POST', {source: 'tiktok', pack: srcPack.value, label: srcLabel.value.trim(), code: srcCode.value.trim(), uses: Number(srcUses.value) || 500});
        toast('Код создан: ' + r.source.code); navigator.clipboard?.writeText(r.source.code).catch(() => {}); srcLabel.value = ''; srcCode.value = ''; load(); } catch (e) { toast(cleanError(e)); } };
    const load = async () => { try { const r = await api('/api/admin/promo'); packs = r.packs; codes = r.codes; paintSrc(r.sources || []); srcPack.replaceChildren(...packs.map(p => h('option', {value: p.id, selected: p.id === 'starter'}, p.title))); sel.replaceChildren(...packs.map(p => h('option', {value: p.id}, `${p.title}${p.minLevel > 1 ? ` (с ${p.minLevel} ур.)` : ''}`))); paint(); } catch {} };
    const gen = async () => { try { const r = await api('/api/admin/promo', 'POST', {pack: sel.value}); codes = [...r.codes, ...codes]; paint(); toast('Создано 5 промокодов по 3 активации'); navigator.clipboard?.writeText(r.codes.map(c => c.code).join('\n')).catch(() => {}); } catch (e) { toast(cleanError(e)); } };
    load();
    return h('section', {class: 'ae-admin-premium', 'data-ae-admin-promo': '1'}, h('div', {class: 'ae-h3'}, '🎟️ Промокоды'), h('div', {class: 'ae-sub'}, 'Генерируются по 5 кодов, у каждого 3 активации. Коды копируются в буфер.'),
      h('div', {class: 'ae-row'}, sel, h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: gen}, 'Создать 5')), list,
      h('div', {class: 'ae-h3'}, '📈 Коды для TikTok и других мест'), h('div', {class: 'ae-sub'}, 'Один код — одно место (ролик, канал, реклама). Много активаций и статистика: сколько ввели, сколько из них новых игроков (зарегистрировались не раньше 3 дней до ввода) и кто они. В посты канала эти коды не попадают.'),
      srcLabel, h('div', {class: 'ae-row'}, srcCode, srcUses), h('div', {class: 'ae-row'}, srcPack, h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: genSrc}, 'Создать код')), srcList);
  }

  // ---------- clickable nicknames ----------
  let nickMap = new Map(), nickLoaded = 0;
  async function loadNicks() {
    if (Date.now() - nickLoaded < 60000) return; nickLoaded = Date.now();
    try { const [lb, chat] = await Promise.all([api('/api/leaderboard').catch(() => ({players: []})), api('/api/chat/global').catch(() => ({messages: []}))]);
      // a name shared by several players (e.g. «Игрок») cannot be told apart: such names are not decorated at all
      const seen = new Map(), add = (n, id) => { n = String(n || '').trim(); if (!n) return; const was = seen.get(n); seen.set(n, was && was !== String(id) ? '' : String(id)); };
      for (const p of lb.players || []) add(p.character_name, p.telegram_id);
      for (const m of chat.messages || []) add(m.display_name, m.telegram_id);
      nickMap = new Map([...seen].filter(([, id]) => id)); } catch {}
  }
  function decorateNicks() {
    const scope = [...document.querySelectorAll('main, .game-dialog-backdrop, .bottom-sheet-backdrop')].filter(s => /Общий чат|Рейтинг|Таблица|Кланы|Чат/.test(s.textContent || ''));
    if (!scope.length) return; loadNicks();
    const myName = (me()?.name || '').trim();
    for (const root of scope) for (const el of root.querySelectorAll('strong, b, span, div, p')) {
      if (el.childElementCount || el.closest('button, input, textarea, .ae-panel, nav, header') || el.classList.contains('ae-nick')) continue;
      const t = (el.textContent || '').trim(); const id = t === myName && myName ? uid() : nickMap.get(t);
      if (id && !el.dataset.aeUid && t.length > 1) el.dataset.aeUid = id;
      if (!id || id === uid() || t === myName) continue;
      el.classList.add('ae-nick'); el.setAttribute('role', 'button'); el.tabIndex = 0;
      el.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); openPlayerCard(id, t); });
    }
  }
  // ---------- clan tag «[TAG]» before nicknames ----------
  const clanTags = new Map(), clanMeta = new Map(); let clanTagsAt = 0, clanTagsBusy = false;
  async function loadClanTags(ids) {
    if (clanTagsBusy) return; const want = ids.filter(id => !clanTags.has(id)).slice(0, 40);
    if (!want.length && Date.now() - clanTagsAt < 120000) return;
    clanTagsBusy = true; clanTagsAt = Date.now();
    try { const r = await api('/api/ae-profile/batch', 'POST', {ids: want.length ? want : ids.slice(0, 40)}); for (const p of r.profiles || []) { clanTags.set(String(p.id), p.clan || ''); clanMeta.set(String(p.id), {place: p.clanPlace || null, emblem: p.emblem || null, avatar: p.avatar || null, app: !!p.app, color: p.color || null, isNew: !!p.isNew}); } for (const id of want) if (!clanTags.has(id)) clanTags.set(id, ''); }
    catch {} finally { clanTagsBusy = false; }
  }
  function paintClanTags() {
    const els = [...document.querySelectorAll('[data-ae-uid]')]; if (!els.length) return;
    loadClanTags([...new Set(els.map(e => e.dataset.aeUid))]);
    const onRating = [...document.querySelectorAll('main h1, main h2, main h3, main .font-cinzel')].some(x => /^\s*(Рейтинг|Таблица лидеров|Лидеры)/i.test(x.textContent || ''));
    for (const el of els) {
      const tag = clanTags.get(el.dataset.aeUid), cm = clanMeta.get(el.dataset.aeUid) || {};
      { const want = cm.color ? 'ae-nc-' + cm.color : ''; if ((el.dataset.aeNc || '') !== want) { if (el.dataset.aeNc) el.classList.remove(el.dataset.aeNc); if (want) el.classList.add(want); el.dataset.aeNc = want; } }
      { const nx = el.nextElementSibling?.classList.contains('ae-app-ico') ? el.nextElementSibling : null; // 📱 the player uses the Android app
        if (cm.app && !nx) el.after(h('span', {class: 'ae-app-ico', title: 'Играет в мобильном приложении'}, '📱')); else if (!cm.app && nx) nx.remove(); }
      { const nb = el.nextElementSibling?.classList.contains('ae-new-badge') ? el.nextElementSibling : null; const want = onRating && cm.isNew;   // «NEW»: a hero created within the last 7 days, in the rating
        if (want && !nb) el.after(h('span', {class: 'ae-new-badge', title: 'Новичок: в игре меньше недели'}, 'NEW')); else if (!want && nb) nb.remove(); }
      // rating cards: the player's avatar instead of the rank helmet (places 2+; the 1st keeps its crown)
      if (cm.avatar) { const row = el.parentElement, card = row?.parentElement, icon = row?.previousElementSibling, rank = (card?.firstElementChild?.textContent || '').trim();
        if (icon && /^\d+$/.test(rank) && rank !== '1' && icon.tagName === 'SPAN' && icon.querySelector('img, svg') && !icon.classList.contains('ae-nick-flexrow')) {
          icon.classList.add('ae-rank-ava'); let im = icon.querySelector(':scope > .ae-rank-img'); if (!im) { im = h('img', {class: 'ae-rank-img', alt: ''}); icon.append(im); }
          if (im.getAttribute('src') !== cm.avatar) im.setAttribute('src', cm.avatar); } }
      // a column layout (rating cards) stacked avatar, tag, nickname and 📱 one under another: keep them in one row
      { const par = el.parentElement; if (par && !par.dataset.aeRow && !par.closest('.ae-panel')) { par.dataset.aeRow = '1'; const cs = getComputedStyle(par);
          if ((cs.display.includes('flex') && cs.flexDirection.startsWith('column')) || cs.display === 'block') { par.classList.add('ae-nick-flexrow');
            for (const ch of par.children) { const r = ch.getBoundingClientRect(); if (r.width && r.height <= 12) ch.classList.add('ae-nick-inline'); } } } }
      let prev = el.previousElementSibling?.classList.contains('ae-clan-tag') ? el.previousElementSibling : null;
      if (!tag) { prev?.remove(); prev = null; }
      else {
        const txt = `${cm.place ? MEDAL[cm.place] : ''}[${tag}]`, cls = 'ae-clan-tag' + (cm.place ? ' is-p' + cm.place : '');
        if (prev) { if (prev.textContent !== txt) prev.textContent = txt; if (prev.className !== cls) prev.className = cls; }
        else { prev = h('span', {class: cls, title: cm.place ? `Клан — ${cm.place}-е место недели` : 'Клан'}, txt); el.before(prev); }
      }
      // the player's avatar in front of the tag (or the nickname)
      const first = prev || el, ava = first.previousElementSibling?.classList.contains('ae-nick-ava') ? first.previousElementSibling : null;
      if (!cm.avatar) { ava?.remove(); continue; }
      if (ava) { if (ava.getAttribute('src') !== cm.avatar) ava.setAttribute('src', cm.avatar); continue; }
      const id = el.dataset.aeUid, name = (el.textContent || '').trim();
      first.before(h('img', {class: 'ae-nick-ava', src: cm.avatar, alt: '', loading: 'lazy', onerror: e => e.target.remove(), onclick: e => { e.stopPropagation(); if (id !== String(uid())) openPlayerCard(id, name); else openProfile(); }}));
    }
  }
  setInterval(() => { if (document.hidden) return; try { paintClanTags(); } catch {} }, 1500);
  // The hero as others see them: full-body art in the middle, the 12 worn slots around (no bag). Tap a slot for details.
  const DOLL_L = [['helmet', 'Шлем'], ['weapon', 'Оружие'], ['gloves', 'Перчатки'], ['pants', 'Штаны'], ['boots', 'Сапоги'], ['cloak', 'Плащ']];
  const DOLL_R = [['amulet', 'Амулет'], ['offhand', 'Левая рука'], ['armor', 'Доспех'], ['ring', 'Кольцо'], ['belt', 'Пояс'], ['artifact', 'Артефакт']];
  function gearDoll(prof, onPick, picked) {
    const g = prof.gear || {}, power = Object.values(g).reduce((n, it) => n + Object.values(it.stats || {}).reduce((a, v) => a + Math.max(0, v), 0), 0);
    const slot = ([k, ru]) => { const it = g[k];
      return it ? h('button', {type: 'button', class: 'ae-doll-slot' + (picked === k ? ' is-on' : ''), 'data-ae-rarity': it.rarity, title: it.name, onclick: () => onPick(k)},
          h('img', {src: iconFor(it) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(it)}), it.upgradeLevel ? h('i', {class: 'ae-doll-up'}, '+' + it.upgradeLevel) : '',
          it.ascension ? h('i', {class: 'ae-doll-asc'}, '★' + it.ascension) : '', h('i', {class: 'ae-doll-rar', 'data-ae-rarity': it.rarity}, (RARITY_RU[it.rarity] || '').slice(0, 3)),
          (it.gems || []).length ? h('span', {class: 'ae-doll-gems'}, (it.gems || []).map(id => h('b', {}, GEMS.find(x => x.id === id)?.icon || '💎'))) : '')
        : h('span', {class: 'ae-doll-slot is-empty', title: ru + ': пусто'}, h('small', {}, ru)); };
    const it = picked && g[picked], pet = prof.pet && prof.look?.showPet !== false ? prof.pet : null, comp = prof.look?.comp || null;
    const petSlot = pet ? h('button', {type: 'button', class: 'ae-doll-slot ae-doll-pet-slot' + (picked === 'pet' ? ' is-on' : ''), 'data-ae-rarity': pet.rarity, title: `${pet.name} · ур. ${pet.level}`, onclick: () => onPick('pet')},
        h('img', {src: `/assets/pets/icon-${pet.id}.webp`, alt: '', onerror: e => { e.target.replaceWith('🐾'); }}), h('i', {class: 'ae-doll-up'}, pet.level), h('small', {class: 'ae-doll-tag'}, 'Питомец'))
      : h('span', {class: 'ae-doll-slot is-empty', title: 'Питомец: нет'}, h('small', {}, 'Питомец'));
    const compSlot = comp ? h('button', {type: 'button', class: 'ae-doll-slot ae-doll-pet-slot is-comp' + (picked === 'comp' ? ' is-on' : ''), title: `Соратник: ${comp.name} · ${comp.lvl} ур.`, onclick: () => onPick('comp')},
        h('img', {src: comp.img || heroPortrait(comp.classId), alt: ''}), h('i', {class: 'ae-doll-up'}, comp.lvl), h('small', {class: 'ae-doll-tag'}, 'Соратник'))
      : h('span', {class: 'ae-doll-slot is-empty', title: 'Соратник: нет'}, h('small', {}, 'Соратник'));
    const COMP_RU = {tank: 'Танк', heal: 'Лекарь', dps: 'Боец'};
    const info = picked === 'pet' && pet ? h('div', {class: 'ae-card ae-doll-info', 'data-ae-rarity': pet.rarity}, h('b', {}, `🐾 ${pet.name}`), h('small', {class: 'ae-sub'}, `${RARITY_RU[pet.rarity] ? RARITY_RU[pet.rarity][0].toUpperCase() + RARITY_RU[pet.rarity].slice(1) + ' · ' : ''}ур. ${pet.level}${pet.hungry ? ' · голоден' : ' · сыт'}`))
      : picked === 'comp' && comp ? h('div', {class: 'ae-card ae-doll-info'}, h('b', {}, `🛡 ${comp.name}`), h('small', {class: 'ae-sub'}, `Соратник · ${COMP_RU[comp.role] || ''}${COMP_RU[comp.role] ? ' · ' : ''}${comp.lvl} ур.`)) : null;
    return h('div', {class: 'ae-doll-wrap'},
      h('div', {class: 'ae-doll'}, h('div', {class: 'ae-doll-col'}, DOLL_L.map(slot), petSlot),
        h('div', {class: `ae-doll-hero ae-aura-${prof.look?.aura || 'none'} ae-theme-${prof.look?.theme || 'night'}`, style: prof.banner ? `--ae-banner:url("${prof.banner.src}")` : ''}, h('img', {class: 'ae-doll-body', src: heroBody(prof.classId), alt: ''}), h('small', {}, `Сила снаряжения ${fmt(power)}`),
          ''),
        h('div', {class: 'ae-doll-col'}, DOLL_R.map(slot), compSlot)),
      info || (it ? h('div', {class: 'ae-card ae-doll-info', 'data-ae-rarity': it.rarity}, h('b', {}, `${it.name}${it.upgradeLevel ? ' +' + it.upgradeLevel : ''}${it.ascension ? ' ★' + it.ascension : ''}`),
          h('div', {class: 'ae-doll-tags'}, h('span', {class: 'ae-doll-tag-r', 'data-ae-rarity': it.rarity}, RARITY_RU[it.rarity] ? RARITY_RU[it.rarity][0].toUpperCase() + RARITY_RU[it.rarity].slice(1) : '—'),
            h('span', {}, `⚒️ Заточка +${it.upgradeLevel || 0}`), h('span', {class: it.ascension ? 'is-asc' : ''}, it.ascension ? `★ Вознесение ${it.ascension}` : '★ Без вознесения'), h('span', {}, `ур. ${it.level}`)),
          h('small', {class: 'ae-sub'}, `${it.twoHanded ? '🗡️ двуручное' : ''}`), h('small', {class: 'ae-chat-item-stats'}, statLine(it.stats) || 'Без характеристик'), gemRow(it.gems))
        : h('p', {class: 'ae-sub ae-doll-hint'}, Object.keys(g).length ? 'Нажмите на вещь, чтобы посмотреть её характеристики и кристаллы.' : 'Герой пока ничего не надел.')));
  }
  function openPlayerCard(id, name) {
    let prof = null, picked = null, err = null, tries = 0;
    const st = openPanel('👤 ' + name, body => {
      if (!prof) body.append(err ? h('div', {class: 'ae-card'}, h('p', {class: 'ae-bad'}, `Не удалось загрузить карточку: ${err}`), h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', onclick: () => load()}, '🔄 Повторить'))
        : h('p', {class: 'ae-empty'}, 'Загрузка…'));
      if (prof) body.append(profileHeader(prof), powerBlock(prof), h('div', {class: 'ae-prof-stats'},
        h('span', {}, `⚔️ Рейтинг дуэлей ${prof.stats.duelRating}`), h('span', {}, `🤝 Кооп-побед ${prof.stats.coopWins}`), h('span', {}, `🌕 Рекорд Орды ${prof.stats.hordeBest}`), h('span', {}, `🏅 Титулов ${prof.titlesEarned}`)));
      if (prof?.gear) body.append(h('h3', {class: 'ae-h3'}, '🛡️ Экипировка'), gearDoll(prof, k => { picked = picked === k ? null : k; st.rerender(); }, picked));
      if (String(id) === uid()) { body.append(h('p', {class: 'ae-sub'}, 'Так ваш профиль видят другие игроки.')); return; }
      body.append(h('div', {class: 'ae-grid2'},
        h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: async () => { try { await api('/api/friends/request', 'POST', {targetId: id}); toast('Заявка в друзья отправлена'); } catch (e) { toast(cleanError(e)); } }}, '👥 В друзья'),
        h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: () => openChat({id, name})}, '💬 Написать'),
        h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: async () => { closePanel(); openDuel(name); }}, '⚔️ Дуэль'),
        h('button', {class: 'ae-btn', type: 'button', onclick: () => closePanel()}, 'Закрыть')));
    });
    const rer = () => { if (openPanelState === st) try { st.rerender(); } catch (e) { console.error('ae card render', e?.stack || e); } };
    function load() {
      err = null; tries++; rer();
      return api('/api/ae-profile/card?id=' + encodeURIComponent(id)).then(r => { if (r?.profile) prof = r.profile; else err = 'пустой ответ сервера'; rer(); },
        e => { if (tries < 2) return new Promise(res => setTimeout(res, 800)).then(load); if (!prof) err = cleanError(e) || 'нет связи с сервером'; rer(); });
    }
    load();
    // your own card: send the current gear, then refresh once so the card shows it (the card never waits for this)
    if (String(id) === uid()) syncGear().then(() => api('/api/ae-profile/card?id=' + encodeURIComponent(id))).then(r => { if (r?.profile) { prof = r.profile; err = null; rer(); } }, () => {});
  }
  // ---------- profile: titles + avatar (game characters only, round) ----------
  const CLASS_NAME = {warrior: 'Воин', knight: 'Рыцарь', paladin: 'Паладин', berserker: 'Берсерк', rogue: 'Разбойник', assassin: 'Ассасин', hunter: 'Охотник', archer: 'Лучник', mage: 'Маг', necromancer: 'Некромант', druid: 'Друид'};
  const powerBlock = pr => { const w = pr.power; if (!w) return '';
    const row = (ic, name, val, hint) => h('div', {class: 'ae-power-row'}, h('span', {}, ic), h('span', {class: 'ae-grow'}, name, hint ? h('small', {}, hint) : ''), h('b', {}, val));
    return h('details', {class: 'ae-combos ae-power-box'}, h('summary', {}, `💪 Сила героя: ${fmt(w.total)} — из чего складывается`),
      row('🗡️', 'Урон', fmt(w.dmg), 'атака × криты × пробивание'),
      row('🛡️', 'Живучесть', fmt(w.ehp), 'здоровье × защита × уклонение × вампиризм'),
      row('⚔️', 'Боевая сила', fmt(w.battle), '√(урон × живучесть) × 5'),
      w.asc ? row('✨', 'Вознесение', '+' + fmt(w.asc), `+${w.ascPct}% к боевой силе`) : '',
      w.pet ? row('🐾', 'Питомец', '+' + fmt(w.pet), 'уровень × редкость') : '',
      w.comp ? row('🛡', 'Соратники', '+' + fmt(w.comp), 'по 60 за уровень каждого') : '',
      h('p', {class: 'ae-sub'}, 'Главное — снаряжение, характеристики и таланты: они дают урон и живучесть. Важен баланс: герой, который и бьёт, и держит удар, сильнее, чем «стеклянная пушка» или глухая стена. Вознесение усиливает всё сразу, питомец и соратники дают небольшую прибавку.'),
      w.real ? '' : h('p', {class: 'ae-sub'}, 'Пока посчитано по уровню: сыграйте бой, чтобы учлись снаряжение и таланты.')); };
  const profileHeader = pr => h('div', {class: 'ae-prof-head' + (pr.banner ? ' has-banner' : '') + ` ae-theme-${pr.look?.theme || 'night'} ae-frame-${pr.look?.frame || 'none'}`, style: pr.banner ? `--ae-banner:url("${pr.banner.src}")` : ''}, h('span', {class: 'ae-ava-ring'}, h('img', {class: 'ae-avatar is-big ae-ava-frame', src: pr.avatar.src, alt: ''})),
    h('div', {class: 'ae-grow'}, h('b', {class: `ae-prof-name ae-nc-${pr.look?.color || 'default'}`}, pr.clan ? h('span', {class: 'ae-clan-tag'}, `[${pr.clan.tag}]`) : '', pr.name, pr.app ? h('span', {class: 'ae-app-ico', title: 'Играет в мобильном приложении'}, '📱') : ''), pr.look?.motto ? h('div', {class: 'ae-motto'}, `«${pr.look.motto}»`) : '', h('div', {class: 'ae-sub'}, `${CLASS_NAME[pr.classId] || pr.classId} · ${pr.level} ур.`, pr.paragon ? h('span', {class: 'ae-par-chip', title: 'Уровень Парагона: опыт после 120 уровня'}, `✦${pr.paragon}`) : ''), pr.power ? h('div', {class: 'ae-power-badge', title: 'Общая сила героя'}, h('span', {}, '💪'), h('b', {}, fmt(pr.power.total)), h('small', {}, 'сила героя')) : '', pr.look?.showcase?.length ? h('div', {class: 'ae-showcase'}, pr.look.showcase.map(t => h('span', {title: t.name}, `${t.icon} ${t.name}`))) : '',
      pr.clan ? h('div', {class: 'ae-prof-clan'}, `${pr.clan.emblem || '🛡️'} Клан «${pr.clan.name}» · ур. ${pr.clan.level}${pr.clan.role === 'owner' ? ' · глава' : pr.clan.role === 'officer' ? ' · офицер' : ''}`) : h('div', {class: 'ae-sub'}, 'Без клана'),
      pr.pet ? h('div', {class: 'ae-prof-pet'}, h('img', {src: `/assets/pets/icon-${pr.pet.id}.webp`, alt: '', onerror: e => e.target.remove()}), h('span', {}, `${pr.pet.name} · ур. ${pr.pet.level}`), h('small', {}, `${RARITY_RU[pr.pet.rarity] || ''}${pr.pet.hungry ? ' · голоден' : ''}`)) : h('div', {class: 'ae-sub'}, '🐾 Без питомца'),
      pr.title ? h('div', {class: 'ae-title-badge'}, `${pr.title.icon} ${pr.title.name}`) : h('div', {class: 'ae-sub'}, 'Без титула'),
      pr.asc ? h('div', {class: 'ae-asc-badge', 'data-asc': pr.asc.rank, title: 'Ранг вознесения'}, h('b', {}, pr.asc.rank), h('span', {}, `Вознесение · ${pr.asc.name}`))
        : h('div', {class: 'ae-asc-badge is-none'}, h('b', {}, '—'), h('span', {}, 'Вознесение не пройдено'))));
  // The bag and gear live in the game's save: report a display-only snapshot so other players see it in the hero card.
  let gearSig = '';
  async function syncGear() {
    const p = me(); if (!p?.equipped) return; const eq = {};
    for (const [k, it] of Object.entries(p.equipped)) if (it && it.name) eq[k] = {name: it.name, templateId: it.templateId, type: it.type, rarity: it.rarity, level: it.level, upgradeLevel: it.upgradeLevel, ascension: it.ascension, twoHanded: it.twoHanded, icon: typeof it.icon === 'string' && it.icon.length <= 200 ? it.icon : null, stats: it.stats, gems: it.gems};
    const sig = JSON.stringify(eq); if (sig === gearSig) return;
    try { await api('/api/ae-profile/gear', 'POST', {equipped: eq}); gearSig = sig; } catch {}
  }
  setTimeout(() => syncGear(), 7000); setInterval(() => { if (!document.hidden) syncGear(); }, 45000);
  let myProfile = null;
  async function loadMyProfile() {
    try {
      let r = await api('/api/ae-profile');
      const rank = me()?.ascension?.rank || 'E', shown = r.profile?.asc?.rank || 'E';
      if (rank !== shown) { try { const u = await api('/api/ae-profile/asc', 'POST', {rank}); r = {...r, profile: u.profile}; } catch {} }
      myProfile = r; applyHeaderAvatar();
      // announce titles earned since the last check
      const key = 'aeth_titles_seen_' + uid(), earned = r.titles.filter(t => t.earned).map(t => t.id), seenRaw = localStorage.getItem(key);
      if (seenRaw) { const seen = new Set(JSON.parse(seenRaw)); for (const t of r.titles.filter(t => t.earned && !seen.has(t.id))) popup({icon: '🏅', text: `Новый титул: ${t.icon} ${t.name}`, act: 'Надеть', fn: () => openProfile()}); }
      localStorage.setItem(key, JSON.stringify(earned));
      return r;
    } catch { return null; }
  }
  setInterval(() => { if (uid() && !document.hidden) loadMyProfile(); }, 120000);
  function applyHeaderAvatar() {
    const src = myProfile?.profile?.avatar?.src; if (!src) return;
    for (const img of document.querySelectorAll('header img.modern-avatar, header .shell-hero-portrait img')) {
      if (img.getAttribute('src') !== src) img.setAttribute('src', src);
      if (!img.dataset.aeProfile) { img.dataset.aeProfile = '1'; img.classList.add('ae-header-avatar'); img.title = 'Профиль: титул и аватарка';
        img.addEventListener('click', e => { e.stopPropagation(); e.preventDefault(); openProfile(); }, true); }
    }
  }
  setTimeout(() => { if (uid()) loadMyProfile(); }, 5000);
  function openProfile(tab = 'look') {
    let data = myProfile;
    const st = openPanel('👤 Профиль', body => {
      if (!data) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      const pr = data.profile;
      body.append(profileHeader(pr), powerBlock(pr), premiumLine(), h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => { closePanel(); setTimeout(() => openPlayerCard(uid(), pr.name), 200); }}, '👁️ Как меня видят другие — персонаж и экипировка'));
      { const li = me() ? luckInfo(me()) : null; if (li) body.append(h('div', {class: 'ae-pill'}, `🍀 Удача ${li.luck}: шанс улучшить редкость найденной вещи ${Math.round(li.bump * 100)}% · легендарные находки ×${li.legMul.toFixed(2)}`)); }
      { const r = me() ? respecInfo(me()) : null; if (r) body.append(h('div', {class: 'ae-row ae-card'}, h('div', {class: 'ae-grow'}, h('b', {}, '♻️ Характеристики'), h('div', {class: 'ae-sub'}, r.spent ? `Вложено очков: ${r.spent}. Сброс ${r.cost ? `— ${fmt(r.cost)} серебра` : '— первый бесплатно'}.` : 'Вложенных очков нет.')), h('button', {class: 'ae-btn' + (r.spent ? ' ae-primary' : ''), type: 'button', disabled: !r.spent, onclick: () => { closePanel(); doRespec(); }}, 'Сбросить'))); }
      body.append(h('div', {class: 'ae-tabs'}, [['look', '🎨 Оформление'], ['titles', `🏅 Титулы ${data.titles.filter(t => t.earned).length}/${data.titles.length}`], ['avatars', '🖼️ Аватарка'], ['banners', '🏞️ Баннер']].map(([k, l]) =>
        h('button', {type: 'button', class: 'ae-pill-btn' + (tab === k ? ' is-on' : ''), onclick: () => { tab = k; st.rerender(); }}, l))));
      if (tab === 'look') {
        const L = pr.look || {}, O = data.look || {};
        const save = async patch => { if (!isApk) return toast('📱 Оформление профиля меняется только в приложении Android'); try { const r = await api('/api/ae-profile/look', 'POST', {...patch, apk: true}); data.profile = r.profile; data.look = r.options; myProfile = data; sfx.play('page'); st.rerender(); } catch (e) { toast(cleanError(e)); } };
        const chips = (key, title, cls) => [h('h3', {class: 'ae-h3'}, title), h('div', {class: 'ae-look-grid'}, (O[key] || []).map(o => h('button', {type: 'button', class: `ae-look-opt ${cls}-${o.id}` + (L[key] === o.id ? ' is-on' : '') + (o.open ? '' : ' is-locked'),
          onclick: () => o.open ? save({[key]: o.id}) : toast(`🔒 «${o.name}» откроется: ${o.need}`)}, h('i', {class: 'ae-look-sw'}), h('b', {}, (o.open ? '' : '🔒 ') + o.name), o.open ? '' : h('small', {}, o.need))))];
        if (!isApk) body.append(h('div', {class: 'ae-card ae-apk-gift'}, h('b', {}, '📱 Оформление профиля — только в мобильном приложении'), h('div', {class: 'ae-sub'}, 'Рамки, цвет ника, ауру, фон, девиз, витрину и спутников в карточке можно менять только в приложении Android. Видят ваше оформление все игроки — и в Telegram тоже. В приложении ждёт подарок: Premium на 7 дней.'),
          h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: () => { closePanel(); openApkInfo(); }}, '📱 Приложение Android')));
        body.append(h('p', {class: 'ae-note'}, 'Соберите свой профиль: так вас увидят все, кто откроет вашу карточку — в чате, рейтинге и клане. Часть вариантов открывается за уровень, вознесение и подвиги.'),
          h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: () => { closePanel(); setTimeout(() => openPlayerCard(uid(), pr.name), 200); }}, '👁️ Посмотреть, как видят другие'));
        const motto = h('input', {class: 'ae-input', maxlength: 48, placeholder: 'Девиз под ником, например: «Иду за драконом»', value: L.motto || '', disabled: !isApk});
        body.append(h('h3', {class: 'ae-h3'}, '✍️ Девиз'), h('div', {class: 'ae-row'}, motto, h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: () => save({motto: motto.value})}, 'Сохранить')));
        body.append(...chips('frame', '🖼️ Рамка', 'ae-frame'), ...chips('color', '🎨 Цвет ника', 'ae-nc'), ...chips('aura', '✨ Аура героя', 'ae-aura'), ...chips('theme', '🌌 Фон карточки', 'ae-theme'));
        const earned = data.titles.filter(t => t.earned), sc = (L.showcase || []).map(t => t.id);
        body.append(h('h3', {class: 'ae-h3'}, `🏆 Витрина достижений · ${sc.length}/3`), h('p', {class: 'ae-sub'}, 'Выберите до трёх достижений — они будут под вашим ником.'),
          h('div', {class: 'ae-look-grid'}, earned.map(t => h('button', {type: 'button', class: 'ae-look-opt' + (sc.includes(t.id) ? ' is-on' : ''), onclick: () => save({showcase: sc.includes(t.id) ? sc.filter(x => x !== t.id) : [...sc, t.id].slice(-3)})}, h('b', {}, `${t.icon} ${t.name}`)))));
        body.append(h('h3', {class: 'ae-h3'}, '🐾 Спутники в карточке'),
          h('label', {class: 'ae-row ae-card'}, h('input', {type: 'checkbox', checked: L.showPet !== false, onchange: e => save({showPet: e.target.checked})}), h('span', {class: 'ae-grow'}, 'Показывать питомца рядом с героем')));
        const compBox = h('div', {class: 'ae-look-grid'}, h('small', {class: 'ae-sub'}, 'Загрузка соратников…'));
        body.append(h('b', {}, '🛡 Соратник рядом с героем'), compBox);
        api('/api/ae-comp').then(r => { const list = r.companions || []; compBox.replaceChildren(h('button', {type: 'button', class: 'ae-look-opt' + (!L.comp ? ' is-on' : ''), onclick: () => save({comp: null})}, h('b', {}, 'Никого')),
          ...list.map(c => h('button', {type: 'button', class: 'ae-look-opt' + (L.comp?.name === c.name ? ' is-on' : ''), onclick: () => save({comp: c.id})}, h('b', {}, `${c.icon} ${c.name} · ${c.lvl} ур.`)))); if (!list.length) compBox.append(h('small', {class: 'ae-sub'}, 'Соратников пока нет — наймите их в Казарме.')); }, () => compBox.replaceChildren());
        return;
      }
      if (tab === 'banners') {
        if (!isApk) body.append(h('div', {class: 'ae-card ae-apk-gift'}, h('b', {}, '📱 Баннеры профиля — только в мобильном приложении'), h('div', {class: 'ae-sub'}, 'Выбранный баннер увидят все игроки в вашем профиле. Установите приложение и подключите героя — там же ждёт подарок: Premium на 7 дней.'),
          h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: () => { closePanel(); openApkInfo(); }}, '📱 Приложение Android')));
        else body.append(h('p', {class: 'ae-sub'}, 'Баннер — фон вашей карточки. Его увидят все игроки.'));
        body.append(h('div', {class: 'ae-banner-grid'}, [{id: null, name: 'Без баннера', src: ''}, ...(data.banners || [])].map(b => h('button', {type: 'button', class: 'ae-banner-pick' + ((pr.banner?.id || null) === b.id ? ' is-on' : '') + (isApk ? '' : ' is-locked'), style: b.src ? `background-image:url("${b.src}")` : '', onclick: async () => {
          if (!isApk) return toast('📱 Баннеры выбираются в мобильном приложении');
          try { const r = await api('/api/ae-profile/banner', 'POST', {id: b.id, apk: true}); data.profile = r.profile; myProfile = data; sfx.play('page'); st.rerender(); } catch (e) { toast(cleanError(e)); }
        }}, h('span', {}, (isApk ? '' : '🔒 ') + b.name)))));
        return;
      }
      if (tab === 'avatars') {
        body.append(h('p', {class: 'ae-sub'}, 'Выберите аватарку — её увидят другие игроки в вашем профиле.'));
        body.append(h('div', {class: 'ae-avatar-grid'}, data.avatars.map(a => h('button', {type: 'button', class: 'ae-avatar-pick' + (a.id === pr.avatar.id ? ' is-on' : ''), title: a.name, onclick: async () => {
          try { const r = await api('/api/ae-profile/avatar', 'POST', {id: a.id}); data.profile = r.profile; myProfile = data; applyHeaderAvatar(); sfx.play('page'); st.rerender(); } catch (e) { toast(cleanError(e)); }
        }}, h('img', {class: 'ae-avatar', src: a.src, alt: ''}), h('small', {}, a.name)))));
        return;
      }
      const list = data.titles.slice().sort((a, b) => (b.earned - a.earned) || (b.progress / b.need - a.progress / a.need));
      for (const t of list) {
        const on = pr.title?.id === t.id;
        body.append(h('div', {class: 'ae-card ae-title-row' + (t.earned ? '' : ' is-locked') + (on ? ' is-on' : '') + (t.hidden ? ' is-secret' : '')},
          h('span', {class: 'ae-title-icon'}, t.earned ? t.icon : '🔒'),
          h('div', {class: 'ae-grow'}, h('b', {}, t.name), h('div', {class: 'ae-sub'}, t.desc), !t.earned && t.need > 1 ? h('div', {class: 'ae-bar'}, h('i', {style: `width:${100 * t.progress / t.need}%`}), h('span', {}, `${fmt(t.progress)} / ${fmt(t.need)}`)) : ''),
          t.earned ? h('button', {type: 'button', class: 'ae-btn' + (on ? '' : ' ae-primary'), onclick: async () => {
            try { const r = await api('/api/ae-profile/title', 'POST', {id: on ? null : t.id}); data.profile = r.profile; myProfile = data; toast(on ? 'Титул снят' : `Титул «${t.name}» надет`); sfx.play('page'); st.rerender(); } catch (e) { toast(cleanError(e)); }
          }}, on ? 'Снять' : 'Надеть') : ''));
      }
    });
    loadMyProfile().then(r => { if (r) { data = r; if (openPanelState === st) st.rerender(); } });
  }

  // ---------- items in chat ----------
  const TOKEN_RE = /⟦ae:i:([A-Za-z0-9+/=]+)⟧/;
  const enc = o => btoa(unescape(encodeURIComponent(JSON.stringify(o))));
  const dec = s => { try { return JSON.parse(decodeURIComponent(escape(atob(s)))); } catch { return null; } };
  const RAR_RU = RARITY_RU;
  function shareItem(item) {
    const compact = {n: baseName(item), r: item.rarity, l: item.level || 1, u: item.upgradeLevel || 0, a: ascOf(item), t: item.type, ...(item.gems?.length ? {g: item.gems} : {}), ...(item.twoHanded ? {th: 1} : {}), s: Object.fromEntries(Object.entries(item.stats || {}).filter(([, v]) => typeof v === 'number').slice(0, 6)), w: uid(), i: item.id};
    const text = `Продаю: ${baseName(item)}${compact.u ? ' +' + compact.u : ''}${compact.a ? ' ★' + compact.a : ''} ⟦ae:i:${enc(compact)}⟧`;
    if (text.length > 500) return toast('Слишком много характеристик для чата.');
    api('/api/chat/global', 'POST', {text}).then(() => { toast('Предмет отправлен в общий чат'); sfx.play('page'); }, e => toast(cleanError(e)));
  }
  function itemCard(o) {
    const fake = {name: o.n, rarity: o.r, level: o.l, upgradeLevel: o.u, ascension: o.a, type: o.t, stats: o.s};
    const icon = iconFor(fake) || '/assets/items/sprites/sword.webp';
    const card = h('button', {type: 'button', class: 'ae-chat-item', 'data-ae-rarity': o.r || 'common', onclick: e => { e.stopPropagation(); card.classList.toggle('is-open'); }},
      h('img', {src: icon, alt: '', style: iconStyle(fake)}), h('span', {class: 'ae-grow'}, h('b', {}, `${o.n}${o.u ? ' +' + o.u : ''}${o.a ? ' ★' + o.a : ''}`), h('small', {}, `${RAR_RU[o.r] || o.r || ''} · ур. ${o.l}${o.th ? ' · 🗡️ двуручное' : ''}`),
        h('small', {class: 'ae-chat-item-stats'}, statLine(o.s) || 'Без характеристик'), gemRow(o.g)));
    if (String(o.w || '') !== String(uid())) { const asked = myAsk(o);
      card.dataset.aeShown = JSON.stringify(o);
      card.append(h('span', {class: 'ae-lot-btns'}, h('span', {role: 'button', tabindex: '0', class: 'ae-btn ae-buy-shown' + (asked ? '' : ' ae-primary'), onclick: e => { e.stopPropagation(); askToBuy(o, card); }}, asked ? `⏳ Ваша цена: ${fmt(asked)}` : '💰 Купить'))); }
    return card;
  }
  // ---------- co-op invites in the global chat ----------
  const COOP_RE = /⟦ae:c:([A-Za-z0-9+/=]+)⟧/;
  function shareCoop(room) {
    const k = 'aeth_coop_shared_' + room.id, last = Number(localStorage.getItem(k) || 0);
    if (Date.now() - last < 60000) return toast(`Приглашение уже в чате. Повторить можно через ${Math.ceil((60000 - (Date.now() - last)) / 1000)} с.`);
    const o = {r: room.id, d: room.dungeon.name, i: room.dungeon.id, mn: room.dungeon.minLevel, mx: room.dungeon.maxLevel, h: room.members.find(m => String(m.id) === String(room.hostId))?.name || ''};
    const text = `🛡️ Ищу отряд в «${o.d}» (ур. ${o.mn}–${o.mx}) ⟦ae:c:${enc(o)}⟧`;
    api('/api/chat/global', 'POST', {text}).then(() => { localStorage.setItem(k, String(Date.now())); toast('Приглашение отправлено в общий чат'); sfx.play('page'); }, e => toast(cleanError(e)));
  }
  function coopCard(o) {
    const lvl = me()?.level || 1, low = lvl < (o.mn || 1);
    return h('div', {class: 'ae-chat-item ae-chat-coop', onclick: e => e.stopPropagation()},
      h('img', {src: dIcon(COOP_ICONS[o.i] || 'goblin_cave'), alt: ''}),
      h('span', {class: 'ae-grow'}, h('b', {}, `🤝 Кооп: ${o.d}`), h('small', {}, `ур. ${o.mn}–${o.mx}${o.h ? ' · лидер ' + o.h : ''}`)),
      h('button', {type: 'button', class: 'ae-btn ae-primary', disabled: low, onclick: async e => {
        e.stopPropagation();
        try { await api('/api/coop/join', 'POST', {roomId: o.r}); toast('Вы в отряде!'); sfx.play('bell'); openCoop(); }
        catch (err) { toast(/уже в отряде|Сначала покиньте/i.test(cleanError(err)) ? 'Вы уже в другом отряде — сначала покиньте его.' : cleanError(err).replace('Комната уже недоступна.', 'Отряд уже ушёл в поход или распущен.')); }
      }}, low ? `с ${o.mn} ур.` : 'Вступить'));
  }
  // ---------- clans: invite friends, post an invitation to the global chat ----------
  const CLAN_RE = /⟦ae:k:([A-Za-z0-9+/=]+)⟧/;
  async function joinClanByCode(code) {
    try { const r = await api('/api/ae-clan/join', 'POST', {code}); sfx.play('bell'); bigBanner(`🛡️ Вы вступили в клан [${r.clan.tag}] «${r.clan.name}»!`, false); setTimeout(() => clickPlace('clan'), 700); }
    catch (e) { toast(cleanError(e)); }
  }
  async function shareClan() {
    try {
      const r = await api('/api/ae-clan/share', 'POST', {}), c = r.clan, k = 'aeth_clan_shared_' + c.id, last = Number(localStorage.getItem(k) || 0);
      if (Date.now() - last < 120000) return toast(`Приглашение уже в чате. Повторить можно через ${Math.ceil((120000 - (Date.now() - last)) / 1000)} с.`);
      const o = {c: r.code, n: c.name, t: c.tag, l: c.level, m: c.members, x: c.max, ml: c.minLevel};
      await api('/api/chat/global', 'POST', {text: `🛡️ Клан [${c.tag}] «${c.name}» набирает героев ⟦ae:k:${enc(o)}⟧`});
      localStorage.setItem(k, String(Date.now())); toast('Приглашение в клан отправлено в общий чат'); sfx.play('page');
    } catch (e) { toast(cleanError(e)); }
  }
  function clanChatCard(o) {
    const lvl = me()?.level || 1, low = lvl < (o.ml || 1), full = o.m >= o.x;
    return h('div', {class: 'ae-chat-item ae-chat-coop', onclick: e => e.stopPropagation()}, h('span', {class: 'ae-entry-icon'}, '🛡️'),
      h('span', {class: 'ae-grow'}, h('b', {}, `Клан [${o.t}] «${o.n}»`), h('small', {}, `ур. клана ${o.l} · ${o.m}/${o.x} участников${o.ml > 1 ? ` · с ${o.ml} ур.` : ''}`)),
      h('button', {type: 'button', class: 'ae-btn ae-primary', disabled: low || full, onclick: e => { e.stopPropagation(); if (confirm(`Вступить в клан «${o.n}»?`)) joinClanByCode(o.c); }}, full ? 'Мест нет' : low ? `с ${o.ml} ур.` : 'Вступить'));
  }
  function openClanInvite() {
    let friends = null, clan = null, q = '', found = null, searching = false;
    const invite = async (id, name, btn) => { try { await api('/api/ae-clan/invite', 'POST', {targetId: id}); btn.disabled = true; btn.textContent = 'Приглашён ✓'; toast(`Приглашение отправлено: ${name}`); sfx.play('bell', 0.4); } catch (e) { toast(cleanError(e)); } };
    const search = async () => { q = (st.root.querySelector('.ae-inv-q')?.value || '').trim(); if (q.length < 2) return toast('Введите хотя бы 2 буквы ника.');
      searching = true; st.rerender(); try { found = (await api('/api/friends/search?q=' + encodeURIComponent(q))).players || []; } catch (e) { found = []; toast(cleanError(e)); } searching = false; st.rerender(); };
    const st = openPanel('🛡️ Позвать в клан', body => {
      if (!friends) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      if (!clan) return body.append(h('p', {class: 'ae-empty'}, 'Вы не состоите в клане.'));
      body.append(h('div', {class: 'ae-pill'}, `[${clan.tag}] «${clan.name}» · ${clan.members}/${clan.max} участников`));
      // by nick: any hero, not only friends
      body.append(h('h3', {class: 'ae-h3'}, '🔎 Пригласить по нику'));
      const inp = h('input', {class: 'ae-input ae-inv-q', type: 'search', placeholder: 'Ник героя', value: q, maxlength: '32', onkeydown: e => { if (e.key === 'Enter') { e.preventDefault(); search(); } }});
      body.append(h('div', {class: 'ae-row ae-inv-search'}, inp, h('button', {class: 'ae-btn ae-primary', type: 'button', disabled: searching, onclick: search}, searching ? '…' : 'Найти')));
      if (found) {
        if (!found.length) body.append(h('p', {class: 'ae-empty'}, `Никого не нашли по «${q}».`));
        for (const f of found.slice(0, 10)) body.append(h('div', {class: 'ae-row ae-card'}, h('span', {class: 'ae-dot' + (f.online ? ' is-on' : '')}), h('img', {class: 'ae-avatar', src: heroPortrait(f.classId), alt: ''}),
          h('div', {class: 'ae-grow'}, h('b', {}, f.name), h('div', {class: 'ae-sub'}, `${f.level} ур.${f.online ? ' · в игре' : ''}`)),
          f.inClan ? h('span', {class: 'ae-sub'}, 'уже в клане') : h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: ev => invite(f.id, f.name, ev.currentTarget)}, 'Пригласить')));
      }
      body.append(h('p', {class: 'ae-sub'}, 'Игрок получит приглашение в колокольчик и в чат с ботом. Оно действует 7 дней.'));
      body.append(h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: () => { closePanel(); shareClan(); }}, '📢 Пригласить в общий чат'));
      body.append(h('p', {class: 'ae-sub'}, 'Приглашение в чате действует сутки, по нему могут вступить до 15 героев — даже если набор в клан закрыт. Друзья получают личное приглашение и сообщение от бота.'));
      body.append(h('h3', {class: 'ae-h3'}, 'Друзья'));
      if (!friends.length) body.append(h('p', {class: 'ae-empty'}, 'Друзей пока нет — добавьте их в разделе «Друзья».'));
      for (const f of friends) body.append(h('div', {class: 'ae-row ae-card'}, h('span', {class: 'ae-dot' + (f.online ? ' is-on' : '')}), h('b', {class: 'ae-grow'}, `${f.name} (${f.level})`),
        f.inClan ? h('span', {class: 'ae-sub'}, 'уже в клане') : h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: async ev => {
          try { await api('/api/ae-clan/invite', 'POST', {friendId: f.id}); ev.target.disabled = true; ev.target.textContent = 'Приглашён ✓'; toast(`Приглашение отправлено: ${f.name}`); sfx.play('bell'); } catch (e) { toast(cleanError(e)); } }}, 'Позвать')));
    });
    Promise.all([api('/api/friends').then(r => r.friends || []), api('/api/ae-clan').then(r => r.clan)]).then(([f, c]) => { friends = f; clan = c; }, e => { friends = []; toast(cleanError(e)); }).finally(() => { if (openPanelState === st) st.rerender(); });
  }
  function injectClanInvite() {
    const leave = [...document.querySelectorAll('main button')].find(b => /^Выйти из клана$/.test((b.textContent || '').trim()));
    if (!leave || leave.parentElement.querySelector(':scope > [data-ae-clan-invite]')) return;
    leave.before(h('div', {class: 'ae-row ae-clan-invite', 'data-ae-clan-invite': '1'},
      h('button', {type: 'button', class: 'ae-btn ae-primary ae-grow', onclick: openClanInvite}, '👥 Пригласить в клан'),
      h('button', {type: 'button', class: 'ae-btn ae-grow', onclick: shareClan}, '📢 В общий чат')));
  }
  // ---------- Clan HQ: bonuses, daily chest, clan quests, contribution, rating, wars, requests, settings ----------
  let clanX = null, clanXAt = 0;
  async function loadClanX(force) {
    if (!force && clanX && Date.now() - clanXAt < 600000) return clanX;
    try { clanX = await api('/api/ae-clanx'); clanXAt = Date.now(); } catch { }
    return clanX;
  }
  const ROLE_RU = {owner: 'Глава', officer: 'Офицер', quartermaster: 'Казначей', veteran: 'Ветеран', member: 'Участник', recruit: 'Новичок'};
  const MEDAL = {1: '🥇', 2: '🥈', 3: '🥉'};
  const pbar = (cur, max, label, cls = '') => h('div', {class: 'ae-bar ' + cls}, h('i', {style: `width:${Math.max(0, Math.min(100, 100 * cur / Math.max(1, max)))}%`}), h('span', {}, label || `${fmt(cur)} / ${fmt(max)}`));
  function openClanHQ(startTab = 'main', sub) {
    if (startTab === 'fort') firstStory('fortress');
    let d = null, tab = startTab, mem = null, topD = null, reqs = null, err = '', fort = null, fortTab = 'build', tgts = null, lands = null, landTab = 'mine', landSel = null, govPick = false, citadels = null, wildD = null, wildComp = null, wildPick = false;
    if (sub && startTab === 'fort') fortTab = sub; if (sub && startTab === 'lands') landTab = sub;
    if (landTab === 'cit') api('/api/ae-clanx/fort/targets').then(r => { citadels = r.targets; rer(); }, () => { citadels = []; });
    const fortCall = async (path, body) => { try { fort = await api('/api/ae-clanx/fort' + path, 'POST', body); sfx.play('coins', 0.4); } catch (e) { toast(cleanError(e)); } rer(); };
    const load = async () => { try { d = await api('/api/ae-clanx'); clanX = d; clanXAt = Date.now(); err = ''; } catch (e) { err = cleanError(e); } rer(); };
    const rer = () => { if (openPanelState === st) st.rerender(); };
    const loadTab = async t => {
      try { if (t === 'wild') wildD = await api('/api/ae-clanx/wild'); if (t === 'lands') { lands = await api('/api/ae-clanx/lands'); if (landTab === 'mine' && !lands.owned) landTab = 'take'; } if (t === 'fort') { fort = await api('/api/ae-clanx/fort'); if (fortTab === 'raid') tgts = (await api('/api/ae-clanx/fort/targets')).targets; } if (t === 'members') mem = await api('/api/ae-clanx/members'); if (t === 'top') topD = await api('/api/ae-clanx/top'); if (t === 'requests') reqs = (await api('/api/ae-clanx/requests')).requests; } catch (e) { toast(cleanError(e)); }
      rer();
    };
    const go = t => { tab = t; rer(); loadTab(t); if (t === 'fort') firstStory('fortress'); };
    const claimGoal = async g => { try { const r = await api('/api/ae-clanx/goal/claim', 'POST', {key: g.key}); creditClaim(r); sfx.play('coins'); bigBanner(`🎯 Награда клана: ${rewardText(r.reward)}`, false); await load(); } catch (e) { toast(cleanError(e)); } };
    const openChest = async () => { try { const r = await api('/api/ae-clanx/chest', 'POST', {}); creditClaim(r); sfx.play('coins'); try { Telegram.WebApp.HapticFeedback.notificationOccurred('success'); } catch {} bigBanner(`🎁 Клановый сундук: ${rewardText(r.reward)}`, !!r.reward.fragments); await load(); } catch (e) { toast(cleanError(e)); } };
    const res = (c, t) => { const lack = k => (t?.[k] ?? 0) < (c[k] || 0); return h('span', {class: 'ae-fort-cost'}, h('span', {class: lack('gold') ? 'ae-bad' : ''}, `${fmt(c.gold)} 🪙`), c.silver ? h('span', {class: lack('silver') ? 'ae-bad' : ''}, ` · ${fmt(c.silver)} 🥈`) : '', c.ore ? h('span', {class: lack('ore') ? 'ae-bad' : ''}, ` · ${fmt(c.ore)} руды`) : ''); };
    const hrs = ms => { const m = Math.round(ms / 60e3); return m >= 60 ? `${Math.floor(m / 60)} ч${m % 60 ? ' ' + (m % 60) + ' мин' : ''}` : `${m} мин`; };
    function fortBody(body) {
      if (!fort) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      const F = fort, T = F.treasury;
      body.append(h('div', {class: 'ae-fort-top'},
        h('div', {}, h('small', {}, 'Казна'), h('b', {}, `${fmt(T.gold)} 🪙`), h('small', {}, `${fmt(T.silver)} 🥈 · ${fmt(T.ore)} руды`)),
        h('div', {}, h('small', {}, 'Оборона'), h('b', {}, `🛡️ ${fmt(F.defense)}`), h('small', {}, F.shield ? `щит ${untilText(F.shield)}` : `${F.count}/${F.cap} защитников`)),
        h('div', {}, h('small', {}, 'Сутки'), h('b', {class: F.income - F.upkeep < 0 ? 'ae-bad' : 'ae-good'}, `${F.income - F.upkeep >= 0 ? '+' : ''}${fmt(F.income - F.upkeep)} 🪙`), h('small', {}, `доход ${fmt(F.income)} · жалование ${fmt(F.upkeep)}`))));
      const live = F.assaults.filter(a => !a.done);
      for (const a of live) body.append(h('div', {class: 'ae-card ae-fort-alarm' + (a.side === 'def' ? ' is-def' : '')},
        h('b', {}, a.side === 'att' ? `⚔️ Сбор на набег: [${a.foe?.tag}] «${a.foe?.name}»` : `🚨 На нас идёт [${a.foe?.tag}] «${a.foe?.name}»!`),
        h('div', {class: 'ae-sub'}, `Штурм через ${untilText(a.ends)} · в строю: ${a.side === 'att' ? a.att : a.def} (сила ${fmt(a.pw)})${a.names.length ? ' — ' + a.names.join(', ') : ''}`),
        a.joined ? h('div', {class: 'ae-sub ae-good'}, a.side === 'att' ? '✅ Вы в отряде' : '✅ Вы на стенах') : h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: () => fortCall('/join', {id: a.id})}, a.side === 'att' ? `⚔️ Вступить в отряд (+${fmt(F.myPw)})` : `🛡️ Встать на стены (+${fmt(F.myPw)})`)));
      const sub = [['build', '🏗️ Здания'], ['guard', '🛡️ Защита'], ['hunt', '🐾 Охота'], ['raid', '⚔️ Набеги'], ['log', '📜 Журнал']];
      body.append(h('div', {class: 'ae-tabs ae-fort-tabs'}, sub.map(([k, l]) => h('button', {type: 'button', class: 'ae-tab' + (fortTab === k ? ' is-on' : ''), onclick: () => { fortTab = k; rer(); if (k === 'raid') firstStory('siege'); if (k === 'hunt') firstStory('hunt'); if (k === 'raid') api('/api/ae-clanx/fort/targets').then(r => { tgts = r.targets; rer(); }, e => toast(cleanError(e))); }}, l))));
      if (fortTab === 'build') {
        body.append(h('p', {class: 'ae-sub'}, `Стройка идёт по часам (1–20 ч) и оплачивается из казны. Одновременно: ${F.slots} ${F.slots > 1 ? 'стройки' : 'стройка'} (сейчас ${F.busy}). Каждый соклановец может один раз помочь стройке — минус 3% времени.${F.spend ? '' : ' Начинать стройку могут глава, офицеры и казначей.'}`));
        for (const b of F.buildings) {
          const bl = b.building, pct = bl ? Math.min(100, 100 * (Date.now() - Date.parse(bl.since)) / Math.max(1, Date.parse(bl.until) - Date.parse(bl.since))) : 0;
          body.append(h('div', {class: 'ae-card ae-fort-b' + (bl ? ' is-busy' : '')},
            h('div', {class: 'ae-row'}, h('span', {class: 'ae-fort-bpic' + (b.lvl ? '' : ' is-none')}, h('img', {src: `/assets/fort/fort-${b.k}.webp`, alt: '', loading: 'lazy', onerror: e => e.target.replaceWith(b.icon)})), h('div', {class: 'ae-grow'}, h('b', {}, b.name, ' ', h('span', {class: 'ae-fort-lvl'}, `${b.lvl}/10`)), h('div', {class: 'ae-sub'}, b.desc))),
            h('div', {class: 'ae-fort-pips'}, Array.from({length: 10}, (_, i) => h('i', {class: i < b.lvl ? 'is-on' : bl && i === b.lvl ? 'is-next' : ''}))),
            bl ? [pbar(pct, 100, `🏗️ ${bl.to} ур. · готово через ${untilText(bl.until)} · помощь ${bl.helps}/15`, 'is-mp'),
              h('div', {class: 'ae-row'}, bl.helped ? h('span', {class: 'ae-sub ae-good ae-grow'}, '✅ Вы помогли') : h('button', {class: 'ae-btn ae-primary ae-grow', type: 'button', disabled: bl.helps >= 15, onclick: () => fortCall('/help', {key: b.k})}, '🔨 Помочь (−3%)'),
                F.lead ? h('button', {class: 'ae-btn', type: 'button', onclick: () => { if (confirm(`Отменить стройку «${b.name}»? Вернётся половина стоимости.`)) fortCall('/cancel', {key: b.k}); }}, 'Отменить') : '')]
            : b.next ? h('div', {class: 'ae-row ae-fort-next'}, h('div', {class: 'ae-grow ae-sub'}, `${b.lvl ? 'Улучшить до' : 'Построить'} ${b.next.lvl} ур.: `, res(b.next.cost, T), ` · ⏱ ${hrs(b.next.time)}`, b.block ? h('div', {class: 'ae-bad'}, b.block) : ''),
              F.spend ? h('button', {class: 'ae-btn ae-primary', type: 'button', disabled: !!b.block || F.busy >= F.slots, onclick: () => { if (confirm(`${b.lvl ? 'Улучшить' : 'Построить'} «${b.name}» до ${b.next.lvl} ур. за ${fmt(b.next.cost.gold)} 🪙? Займёт ${hrs(b.next.time)}.`)) fortCall('/build', {key: b.k}); }}, b.lvl ? '⬆️' : '🏗️') : '')
              : h('div', {class: 'ae-sub ae-good'}, '🏆 Максимальный уровень')));
        }
      }
      if (fortTab === 'guard') {
        body.append(h('p', {class: 'ae-sub'}, `Защитники стоят на стенах днём и ночью и получают жалование из казны каждый час (${fmt(F.upkeep)} 🪙 в сутки). Пустая казна — и они уходят. Мест: ${F.count}/${F.cap} (+3 за уровень Казарм).`));
        body.append(h('div', {class: 'ae-pill'}, `🛡️ Оборона ${fmt(F.defense)} = (200 + защитники + 300 × Стены) × (1 + 10% × Стены + 6% × Башня) + 15% силы активных участников. Во время штурма — плюс полная сила тех, кто встал на стены.`));
        for (const g of F.guards) body.append(h('div', {class: 'ae-card ae-row ae-guard-card' + (g.open ? '' : ' is-locked')}, h('img', {class: 'ae-guard-img', src: `/assets/fort/guard-${g.k}.webp`, alt: g.name, onerror: e => e.target.replaceWith(h('span', {class: 'ae-hq-ic'}, g.icon))}),
          h('div', {class: 'ae-grow'}, h('b', {}, `${g.name} ×${g.n}`), h('div', {class: 'ae-sub'}, `сила ${fmt(g.pw)} · найм ${fmt(g.hire)} 🪙 · жалование ${fmt(g.upkeep)} 🪙/сутки${g.open ? '' : ` · нужны Казармы ${g.need} ур.`}`)),
          F.spend && g.open ? h('div', {class: 'ae-fort-hire'}, h('button', {class: 'ae-btn ae-primary', type: 'button', disabled: F.count >= F.cap, onclick: () => { const n = Math.floor(Number(prompt(`Сколько нанять? Свободно мест: ${F.cap - F.count}. Один стоит ${fmt(g.hire)} 🪙 + ${fmt(g.upkeep)} 🪙 в сутки.`, '1')) || 0); if (n > 0) fortCall('/hire', {kind: g.k, n}); }}, 'Нанять'),
            g.n ? h('button', {class: 'ae-btn', type: 'button', onclick: () => { const n = Math.floor(Number(prompt(`Сколько распустить? (${g.n})`, '1')) || 0); if (n > 0) fortCall('/dismiss', {kind: g.k, n}); }}, 'Распустить') : '') : ''));
      }
      if (fortTab === 'hunt') {
        const H = F.hunt, cur = H.bosses.find(b => b.k === H.target), can = cur && cur.open && cur.hp > 0;
        body.append(h('p', {class: 'ae-sub'}, `Глава и офицеры ведут клан на одного из боссов. Каждый участник бьётся с ним раз в сутки (отдельно от Стража врат). Здоровье босса общее — добейте его всем кланом. Кузница +${(F.bonus.forge || 0) * 3}% к атаке, Святилище −${(F.bonus.shrine || 0) * 3}% к урону по вам.`));
        if (H.run || can) body.append(h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', disabled: !H.run && H.doneToday, onclick: () => { closePanel(); openClanRaid(true); }},
          H.run ? (H.run.status === 'active' ? '⚔️ Продолжить охоту' : '🎁 Итоги охоты') : H.doneToday ? 'Охота уже была сегодня' : `${cur.icon} В бой: ${cur.name}`));
        for (const b of H.bosses) body.append(h('div', {class: 'ae-card ae-fort-boss' + (b.k === H.target ? ' is-target' : '') + (b.open ? '' : ' is-locked'), style: `--ae-lair:url("/assets/fort/hunt-${b.k}.webp")`},
          h('div', {class: 'ae-row'}, h('img', {class: 'ae-fort-bimg', src: b.img, alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, `${b.icon} ${b.name}`, b.k === H.target ? ' 🎯' : ''), h('div', {class: 'ae-sub'}, b.text),
            h('div', {class: 'ae-sub'}, `Победа: +${fmt(b.reward.gold)} 🪙 · +${fmt(b.reward.silver)} 🥈 · +${b.reward.ore} руды · +${b.reward.xp} опыта клана${b.kills ? ` · повержен ${b.kills} раз` : ''}`))),
          b.open ? pbar(b.hp, b.max, b.respawn ? `Повержен · возродится через ${untilText(b.respawn)}` : `${fmt(b.hp)} / ${fmt(b.max)} HP`, 'is-foe') : h('div', {class: 'ae-sub ae-bad'}, `🔒 Нужно Логово охотников ${b.den} ур.`),
          F.lead && b.open && b.k !== H.target ? h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => fortCall('/target', {boss: b.k})}, `🎯 Вести клан на ${b.name}`) : ''));
      }
      if (fortTab === 'raid') {
        body.append(h('p', {class: 'ae-sub'}, `Набег: глава или офицер выбирает цель, 30 минут идёт сбор — соклановцы вступают в отряд, а враг может встать на стены. Сила отряда = сумма сил героев × ${F.attackMul}% (Кузница +3%, Казармы +5% за уровень). Победа — до 25% незащищённой казны врага (Сокровищница прячет 6% за уровень) и 25% его защитников. После набега у цели щит 2 ч, у вас — отдых 2 ч. Нападать и быть целью можно только с Цитаделью.`));
        body.append(h('div', {class: 'ae-pill'}, `Ваша сила: ${fmt(F.myPw)}${F.cooldown ? ` · отряд отдыхает ещё ${untilText(F.cooldown)}` : ''}`));
        if (!tgts) body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
        else if (!tgts.length) body.append(h('p', {class: 'ae-empty'}, 'Других кланов пока нет.'));
        else for (const c of tgts) body.append(h('div', {class: 'ae-card ae-row'}, h('span', {class: 'ae-hq-ic'}, c.emblem),
          h('div', {class: 'ae-grow'}, h('b', {}, `[${c.tag}] ${c.name}`), h('div', {class: 'ae-sub'}, `ур. ${c.level} · ${c.members} уч. · стены ${c.walls} · защитников ${c.guards}`),
            h('div', {class: 'ae-sub'}, c.hall < 1 ? '🏚️ Цитадель не построена' : c.def != null ? `🛡️ оборона ${fmt(c.def)} · казна ${fmt(c.treasury)} 🪙 (🗼 разведка башни)` : `🛡️ оборона ≈ ${fmt(c.defRange[0])}–${fmt(c.defRange[1])} (точнее — со Сторожевой башней)`)),
          c.hall < 1 ? h('span', {class: 'ae-sub ae-land-prot'}, '👑 Под защитой короны: нет Цитадели') : c.shield ? h('span', {class: 'ae-sub'}, `🛡️ щит ${untilText(c.shield)}`) : c.busy ? h('span', {class: 'ae-sub'}, 'уже атакуют') : F.lead ? h('button', {class: 'ae-btn ae-primary', type: 'button', disabled: !!F.cooldown || live.some(a => a.side === 'att'), onclick: () => { if (confirm(`Объявить набег на [${c.tag}] «${c.name}»? Через 30 минут — штурм, их клан будет предупреждён.`)) fortCall('/assault', {clanId: c.id}); }}, '⚔️ Набег') : ''));
        if (F.history.length) { body.append(h('h3', {class: 'ae-h3'}, 'Последние сражения'));
          for (const a of F.history) { const r = a.res || {}, won = a.side === 'att' ? r.win : !r.win;
            body.append(h('div', {class: 'ae-card ae-sub ' + (won ? 'ae-good' : 'ae-bad')}, `${won ? '🏆' : '🏳️'} ${a.side === 'att' ? 'Набег на' : 'Оборона от'} [${a.foe?.tag || '?'}]: ${fmt(r.att)} против ${fmt(r.def)}${r.gold ? ` · ${a.side === 'att' ? '+' : '−'}${fmt(r.gold)} 🪙` : ''}`)); } }
      }
      if (fortTab === 'log') {
        if (!F.log.length) body.append(h('p', {class: 'ae-empty'}, 'Пока тихо. Постройте Цитадель — с неё начинается крепость.'));
        for (const l of F.log) body.append(h('div', {class: 'ae-fort-log'}, h('span', {}, l.icon), h('div', {class: 'ae-grow'}, l.text, h('small', {}, new Date(l.at).toLocaleString('ru-RU', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'})))));
      }
    }
    // ---------- lands: capture fortresses, hold them with squads and a governor, build them for income ----------
    const landCall = async (path, body, okText) => { try { const r = await api('/api/ae-clanx/lands' + path, 'POST', body); lands = r;
        if (r.hit) { sfx.play(r.hit.captured ? 'coins' : 'hit', 0.5); if (r.hit.captured) bigBanner('🚩 Земля захвачена!', true); else toast(`⚔️ Штурм: −${fmt(r.hit.dmg)} обороны${r.hit.lost ? ` · пало защитников: ${r.hit.lost}` : ''}`); }
        else { sfx.play('coins', 0.4); if (okText) toast(okText); } } catch (e) { toast(cleanError(e)); } rer(); };
    const tierRom = ['', 'I', 'II', 'III', 'IV'];
    const incText = i => [i.gold && `+${fmt(i.gold)} 🪙`, i.silver && `+${fmt(i.silver)} 🥈`, i.ore && `+${fmt(i.ore)} руды`].filter(Boolean).join(' · ') || '—';
    const SPEC_IMG = {gold: '/assets/fort/fort-vault.webp', mine: '/assets/items/sprites/iron-ore.webp', bastion: '/assets/fort/fort-walls.webp'};
    const landPic = (x, cls = 'ae-land-pic') => h('span', {class: cls}, h('img', {src: x.img, alt: '', loading: 'lazy'}), h('em', {}, tierRom[x.tier]));
    const ownerChip = x => x.owner ? h('span', {class: 'ae-land-owner' + (x.mine ? ' is-mine' : ' is-foe')}, `${x.owner.emblem || '🛡️'} [${x.owner.tag}]`) : h('span', {class: 'ae-land-owner is-free'}, '🏳️ Ничья');
    function attackBtn(x, wide) {
      const L = lands, why = x.mine ? 'Наша' : !L.hasCitadel ? 'Нужна Цитадель' : x.shield ? `🛡️ ${untilText(x.shield)}` : L.owned >= L.limit ? `Лимит ${L.owned}/${L.limit}` : !L.hits.left ? 'Штурмы завтра' : '';
      return h('button', {type: 'button', class: 'ae-btn ' + (why ? '' : 'ae-primary') + (wide ? ' ae-wide' : ''), disabled: !!why, onclick: e => { e.stopPropagation(); landCall('/attack', {id: x.id}); }}, why || (wide ? `⚔️ Штурмовать (ваш удар ≈ ${fmt(L.myPw)})` : '⚔️ Штурм'));
    }
    function landCard(x) {
      return h('div', {class: 'ae-land' + (x.mine ? ' is-mine' : ''), onclick: () => { landSel = x.id; govPick = false; rer(); }},
        landPic(x),
        h('div', {class: 'ae-grow ae-land-mid'}, h('div', {class: 'ae-land-title'}, h('b', {}, x.name), ownerChip(x)),
          h('div', {class: 'ae-sub'}, `${x.tierName} · ${x.owner ? `${x.count}/${x.cap} воинов${x.gov ? ' · наместник' : ''}` : `доход ${fmt(x.baseIncome)}+ 🪙/ч после захвата`}`),
          pbar(x.def, x.max, `🛡️ ${fmt(x.def)} / ${fmt(x.max)}`, x.mine ? 'is-good' : 'is-foe'),
          x.mine ? h('div', {class: 'ae-land-inc'}, x.spec ? `${lands.specs[x.spec].icon} ${lands.specs[x.spec].name} ${x.specLvl} ур. · ` : '⚪ Без постройки · ', incText(x.income), ' в час') : ''),
        x.mine ? h('span', {class: 'ae-coop-go'}, '›') : attackBtn(x));
    }
    function landSheet(body, x) {
      const L = lands, T = L.treasury;
      body.append(h('button', {type: 'button', class: 'ae-btn ae-land-back', onclick: () => { landSel = null; govPick = false; rer(); }}, '‹ Все земли'));
      body.append(h('div', {class: 'ae-land-hero', style: `background-image:url("${x.img}")`}, h('div', {},
        h('small', {}, `${x.tierName} ${tierRom[x.tier]}`), h('b', {}, x.name), h('div', {}, ownerChip(x), x.shield ? h('span', {class: 'ae-land-owner'}, `🛡️ защита ${untilText(x.shield)}`) : ''))));
      body.append(pbar(x.def, x.max, `🛡️ Оборона ${fmt(x.def)} / ${fmt(x.max)} · восстанавливается 2% в час`, x.mine ? 'is-good' : 'is-foe'));
      if (!x.mine) {
        body.append(h('div', {class: 'ae-land-facts'}, h('div', {}, h('small', {}, 'Гарнизон'), h('b', {}, x.owner ? `${x.count}/${x.cap}` : 'стража короны')), h('div', {}, h('small', {}, 'Наместник'), h('b', {}, x.gov ? x.gov.name : '—')),
          h('div', {}, h('small', {}, 'Доход после захвата'), h('b', {}, `${fmt(x.baseIncome)}+ 🪙/ч`))));
        body.append(attackBtn(x, true));
        body.append(h('p', {class: 'ae-sub'}, `Штурмуют все участники клана: каждый удар снимает часть обороны${x.owner ? ' и убивает часть гарнизона' : ''}. Когда оборона падёт до нуля — земля ваша. У каждого ${L.hits.max} штурма в день (осталось ${L.hits.left}). Оборона восстанавливается 2% в час — бейте вместе.`));
        return;
      }
      // income & building
      body.append(h('h3', {class: 'ae-h3'}, `🏗️ Постройка · доход ${incText(x.income)} в час`));
      body.append(h('div', {class: 'ae-land-specs'}, Object.entries(L.specs).map(([k, sp]) => { const cur = x.spec === k, lvl = cur ? x.specLvl : 0, nextCost = cur ? x.next : null;
        return h('button', {type: 'button', class: 'ae-land-spec' + (cur ? ' is-on' : ''), disabled: !L.spend || (cur && !x.next), onclick: () => {
          const cost = cur ? x.next : null; const msg = cur ? `Улучшить «${sp.name}» до ${x.specLvl + 1} ур.?` : x.spec ? `Перестроить землю в «${sp.name}»? Текущая постройка (${L.specs[x.spec].name} ${x.specLvl} ур.) будет снесена.` : `Построить «${sp.name}»?`;
          if (confirm(msg + ' Оплата из казны.')) landCall('/spec', {id: x.id, spec: k}, `${sp.icon} ${sp.name}: готово!`); }},
          h('img', {src: SPEC_IMG[k], alt: ''}), h('b', {}, `${sp.icon} ${sp.name}`), h('small', {}, sp.desc),
          h('span', {class: 'ae-land-pips'}, Array.from({length: L.specMax}, (_, i) => h('i', {class: i < lvl ? 'is-on' : ''}))),
          h('em', {}, cur ? (x.next ? `⬆️ ${fmt(x.next)} 🪙` : 'Максимум') : x.spec ? 'Перестроить' : 'Построить')); })));
      if (!L.spend) body.append(h('p', {class: 'ae-sub'}, 'Строить и нанимать могут глава, офицеры и казначей.'));
      // garrison squads
      body.append(h('h3', {class: 'ae-h3'}, `⚔️ Гарнизон · ${x.count}/${x.cap} воинов`));
      for (const u of L.units) { const n = x.troops.find(t => t.k === u.k)?.n || 0, price = Math.round(u.hire * 0.6), free = x.cap - x.count;
        const btn = q => h('button', {type: 'button', class: 'ae-btn' + (q === 10 ? ' ae-primary' : ''), disabled: !L.spend || !u.open || free <= 0 || T.gold < price * Math.min(q, free), onclick: () => landCall('/hire', {id: x.id, kind: u.k, n: q}, `${u.icon} Отряд нанят`)}, `+${Math.min(q, Math.max(1, free))}`, h('small', {}, `${fmt(price * Math.min(q, Math.max(1, free)))} 🪙`));
        body.append(h('div', {class: 'ae-land-unit' + (u.open ? '' : ' is-locked')}, h('img', {src: `/assets/fort/guard-${u.k}.webp`, alt: ''}),
          h('div', {class: 'ae-grow'}, h('b', {}, `${u.name} `, h('span', {class: 'ae-land-n'}, `×${n}`)), h('small', {}, u.open ? `сила ${fmt(u.pw)} за воина` : `🔒 Казармы ${u.need} ур. в Крепости`)),
          u.open ? h('div', {class: 'ae-land-hire'}, btn(10), free > 10 ? btn(50) : '') : ''));
      }
      // governor
      body.append(h('h3', {class: 'ae-h3'}, '🧭 Наместник'));
      if (x.gov && !govPick) body.append(h('div', {class: 'ae-land-gov'}, h('img', {src: x.gov.img, alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, x.gov.name), h('small', {}, `соратник ${x.gov.ownerName} · ${x.gov.lvl} ур. · сила ${fmt(x.gov.pw)} · +10% обороны и дохода`)),
        h('button', {type: 'button', class: 'ae-btn', onclick: () => { govPick = true; rer(); }}, 'Сменить')));
      else if (!govPick) body.append(h('button', {type: 'button', class: 'ae-land-gov is-empty', onclick: () => { govPick = true; rer(); }}, h('span', {class: 'ae-entry-icon'}, '➕'), h('div', {class: 'ae-grow'}, h('b', {}, 'Назначить соратника наместником'), h('small', {}, 'Его сила встанет на стены, а земля даст +10% обороны и дохода'))));
      if (govPick) {
        if (!L.comps.length) body.append(h('p', {class: 'ae-empty'}, 'У вас нет соратников — наймите их в Казарме поселения.'));
        for (const c of L.comps) body.append(h('button', {type: 'button', class: 'ae-land-gov', disabled: c.busy, onclick: () => { govPick = false; landCall('/governor', {id: x.id, compId: c.id}, `🧭 ${c.name} — наместник!`); }},
          h('img', {src: c.img, alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, c.name), h('small', {}, `${c.lvl} ур. · сила ${fmt(c.pw)}${c.busy ? ' · уже управляет землёй' : ''}`)), h('span', {class: 'ae-coop-go'}, c.busy ? '' : '›')));
        body.append(h('div', {class: 'ae-row'}, x.gov ? h('button', {type: 'button', class: 'ae-btn ae-grow', onclick: () => { govPick = false; landCall('/governor', {id: x.id, compId: null}, 'Наместник снят'); }}, 'Снять наместника') : '',
          h('button', {type: 'button', class: 'ae-btn ae-grow', onclick: () => { govPick = false; rer(); }}, 'Отмена')));
      }
      if (x.log.length) { body.append(h('h3', {class: 'ae-h3'}, '📜 Хроника'));
        for (const l of x.log) body.append(h('div', {class: 'ae-fort-log'}, h('span', {}, l.icon), h('div', {class: 'ae-grow'}, l.text, h('small', {}, new Date(l.at).toLocaleString('ru-RU', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}))))); }
    }
    function landsBody(body) {
      if (!lands) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      const L = lands, sel = landSel && L.lands.find(x => x.id === landSel);
      if (sel) return landSheet(body, sel);
      body.append(h('div', {class: 'ae-land-sum'},
        h('div', {}, h('small', {}, 'Земли'), h('b', {}, `🏰 ${L.owned}/${L.limit}`)),
        h('div', {}, h('small', {}, 'Доход в час'), h('b', {class: 'ae-good'}, L.owned ? incText(L.income) : '—')),
        h('div', {}, h('small', {}, 'Ваши штурмы'), h('b', {}, `⚔️ ${L.hits.left}/${L.hits.max}`))));
      if (!L.hasCitadel) body.append(h('div', {class: 'ae-card ae-land-nocit'}, h('b', {}, '🏯 Сначала — Цитадель'), h('p', {class: 'ae-sub'}, 'Захватывать земли может только клан с Цитаделью. Её строят в Крепости клана глава, офицеры или казначей.'),
        h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', onclick: () => { fortTab = 'build'; go('fort'); }}, '🏗️ Построить Цитадель')));
      body.append(h('details', {class: 'ae-land-help'}, h('summary', {}, '❓ Как это работает'),
        h('p', {}, '0. Нужна Цитадель в Крепости клана — без неё земли не захватить.'),
        h('p', {}, '1. Захват: все участники штурмуют крепость (3 штурма в день у каждого). Оборона падает до нуля — земля ваша, и 6 часов её нельзя отбить.'),
        h('p', {}, '2. Защита: нанимайте отряды воинов (по 10 и 50) и назначьте наместника — соратника, который стоит на стенах.'),
        h('p', {}, '3. Доход: постройте Монетный двор (золото), Рудник (серебро и руда) или Бастион (оборона). Доход каждый час идёт в казну.'),
        h('p', {}, `4. Лимит земель растёт с уровнем клана: +1 каждые 3 уровня (сейчас ${L.limit}). Чужие цитадели можно грабить набегом.`)));
      const mine = L.lands.filter(x => x.mine), take = L.lands.filter(x => !x.mine);
      const sub = [['mine', `🏰 Наши · ${mine.length}`], ['take', '⚔️ Захват'], ['cit', '🏯 Цитадели']];
      body.append(h('div', {class: 'ae-tabs'}, sub.map(([k, l]) => h('button', {type: 'button', class: 'ae-tab' + (landTab === k ? ' is-on' : ''), onclick: () => { landTab = k; rer();
        if (k === 'cit') api('/api/ae-clanx/fort/targets').then(r => { citadels = r.targets; rer(); }, e => { citadels = []; toast(cleanError(e)); }); }}, l))));
      if (landTab === 'mine') {
        if (!mine.length) body.append(h('div', {class: 'ae-card ae-land-empty'}, h('b', {}, 'У клана пока нет земель'), h('p', {class: 'ae-sub'}, 'Начните с застав I уровня — их оборона самая низкая.'), h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', onclick: () => { landTab = 'take'; rer(); }}, '⚔️ Выбрать цель')));
        for (const x of mine) body.append(landCard(x));
      }
      if (landTab === 'take') for (const x of take.sort((a, b) => a.tier - b.tier || a.def - b.def)) body.append(landCard(x));
      if (landTab === 'cit') {
        body.append(h('p', {class: 'ae-sub'}, 'Цитадели других кланов можно грабить: глава или офицер объявляет набег, 30 минут собирается отряд, победа приносит до 25% их казны. Нужна своя Цитадель в Крепости клана. Кланы без Цитадели под защитой короны — их нельзя грабить, пока они её не построят.'));
        if (!citadels) body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
        else if (!citadels.length) body.append(h('p', {class: 'ae-empty'}, 'Других кланов пока нет.'));
        else for (const c of citadels) body.append(h('div', {class: 'ae-land'}, h('span', {class: 'ae-land-pic'}, h('img', {src: '/assets/fort/fort-hall.webp', alt: ''})),
          h('div', {class: 'ae-grow ae-land-mid'}, h('div', {class: 'ae-land-title'}, h('b', {}, `${c.emblem} [${c.tag}] ${c.name}`)), h('div', {class: 'ae-sub'}, `ур. ${c.level} · ${c.members} уч. · защитников ${c.guards}`),
            h('div', {class: 'ae-sub'}, c.hall < 1 ? '🏚️ Цитадель не построена' : c.def != null ? `🛡️ ${fmt(c.def)} · казна ${fmt(c.treasury)} 🪙` : `🛡️ ≈ ${fmt(c.defRange[0])}–${fmt(c.defRange[1])}`)),
          c.hall < 1 ? h('span', {class: 'ae-sub ae-land-prot'}, '👑 Под защитой короны: нет Цитадели') : c.shield ? h('span', {class: 'ae-sub'}, `🛡️ ${untilText(c.shield)}`) : c.busy ? h('span', {class: 'ae-sub'}, 'уже атакуют') : !L.lead ? h('span', {class: 'ae-sub'}, 'набег объявляет глава') : !L.hasCitadel ? h('span', {class: 'ae-sub'}, 'нужна Цитадель') :
            h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: async () => { if (!confirm(`Объявить набег на [${c.tag}] «${c.name}»? 30 минут на сбор отряда, их клан будет предупреждён.`)) return;
              try { await api('/api/ae-clanx/fort/assault', 'POST', {clanId: c.id}); toast('⚔️ Набег объявлен! Сбор отряда — в Крепости клана.'); go('fort'); } catch (e) { toast(cleanError(e)); } }}, '⚔️ Набег')));
      }
    }
    // ---------- wandering bosses: clan scouts find them, the clan is summoned for 6 hours ----------
    const wildCall = async (path, body, okText) => { try { wildD = await api('/api/ae-clanx/wild' + path, 'POST', body || {}); sfx.play('coins', 0.4); if (okText) toast(okText); } catch (e) { toast(cleanError(e)); } rer(); };
    const collectWild = async () => { try { const r = await api('/api/ae-clanx/wild/collect', 'POST', {}); creditClaim(r);
        bigBanner(`🏆 Награда за ${r.bosses.join(', ')}: ${rewardText(r.reward)}${r.unique ? ' · 📜 унікальні речі' : ''}`, true); sfx.play('coins');
        wildD = await api('/api/ae-clanx/wild'); } catch (e) { toast(cleanError(e)); } rer(); };
    function wildBody(body) {
      if (!wildD) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      const W = wildD, S = W.scout;
      if (W.rewards.length) body.append(h('button', {type: 'button', class: 'ae-land-entry ae-wild-reward', onclick: collectWild}, h('span', {class: 'ae-entry-icon'}, '🏆'),
        h('span', {class: 'ae-grow'}, h('b', {}, 'Награда за победу над боссом'), h('small', {}, W.rewards.map(r => `${r.name} — ваша доля ${r.share}%`).join(' · '))), h('span', {class: 'ae-coop-go'}, 'Забрать')));
      // scouting
      body.append(h('div', {class: 'ae-card ae-wild-scout'}, h('div', {class: 'ae-row'}, h('span', {class: 'ae-hq-ic'}, '🔭'),
          h('div', {class: 'ae-grow'}, h('b', {}, `Разведка ${S.lvl} ур.`), h('div', {class: 'ae-sub'}, `отряды ${S.busy}/${S.squads} · ${S.minutes} мин · шанс заметить босса ${Math.round(S.chance * 100)}%`)),
          S.next && W.spend ? h('button', {type: 'button', class: 'ae-btn', disabled: W.treasury < S.next.cost, onclick: () => { if (confirm(`Улучшить разведку до ${S.next.lvl} ур. за ${fmt(S.next.cost)} 🪙 из казны?`)) wildCall('/upgrade', {}, '🔭 Разведка улучшена'); }}, `⬆️ ${fmt(S.next.cost)} 🪙`) : ''),
        !W.hasCitadel ? h('p', {class: 'ae-sub ae-bad'}, '🏯 Нужна Цитадель в Крепости клана — без неё разведка не выходит.') : '',
        h('div', {class: 'ae-sub'}, 'Боссы бродят по землям и меняют место каждые 3 часа. Отправьте отряд — если босс в этой земле, разведка его заметит. Пустая разведка приносит следы: куда идёт босс.'),
        h('div', {class: 'ae-wild-regions'}, W.regions.map(r => { const going = S.trips.find(q => !q.done && q.regionId === r.id);
          return h('button', {type: 'button', class: 'ae-wild-reg' + (going ? ' is-going' : ''), disabled: !W.hasCitadel || !!going || S.busy >= S.squads, style: `--ae-reg:url("/assets/regions/region-${r.id}.webp")`,
            onclick: () => wildCall('/scout', {region: r.id}, `🔭 Разведка ушла: ${r.name}`)}, h('b', {}, r.name), h('small', {}, going ? `⏳ ${untilText(going.ends)}` : 'Разведать')); })),
        S.trips.filter(q => q.done && q.result).slice(0, 3).map(q => h('div', {class: 'ae-sub ae-wild-res'}, q.result.found ? `✅ ${q.region}: босс найден!` : `🔭 ${q.region}: пусто${q.result.hint ? ' — ' + q.result.hint : ''}`))));
      // bosses
      body.append(h('h3', {class: 'ae-h3'}, `🐉 Бродячие боссы · ваши бои сегодня: ${W.fights.left}/${W.fights.max}`));
      for (const b of W.bosses) { const I = b.inst;
        body.append(h('div', {class: 'ae-card ae-wild-boss' + (I ? ' is-found' : '') + (b.open ? '' : ' is-locked')},
          h('div', {class: 'ae-row'}, h('img', {class: 'ae-wild-img', src: b.img, alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, `${b.icon} ${b.name}`, h('small', {}, ` · ${b.lvl} ур.`)),
            h('div', {class: 'ae-sub'}, b.text), h('div', {class: 'ae-sub ' + (b.mul < 100 ? 'ae-bad' : b.mul > 100 ? 'ae-good' : '')}, b.mul === 100 ? 'Награда для вас: обычная' : `Награда для вас: ×${b.mul}% (разница уровней)`))),
          !b.open ? h('div', {class: 'ae-sub ae-bad'}, `🔒 Разведка ${b.scoutNeed} ур. — сейчас её не выследить`) :
          I ? [pbar(I.hp, I.max, `${fmt(I.hp)} / ${fmt(I.max)} HP`, 'is-foe'),
            h('div', {class: 'ae-sub'}, `📍 ${I.region} · созыв ещё ${untilText(I.until)} · нашёл ${I.finder} · бьются: ${I.fighters}`),
            h('div', {class: 'ae-wild-me'}, `Ваш урон: ${fmt(I.mine)}${I.place ? ` (#${I.place})` : ''} · доля ${I.expected.share}% → ≈ ${fmt(I.expected.gold)} 🪙, ${fmt(I.expected.exp)} опыта при победе`),
            I.top.length ? h('div', {class: 'ae-wild-top'}, I.top.map((t, k) => h('span', {class: t.me ? 'is-me' : ''}, `${k + 1}. ${t.name} ${fmt(t.dmg)}`))) : '',
            !b.canFight ? h('div', {class: 'ae-sub ae-bad'}, `Нужен ${b.lvl - 10} уровень`) : h('div', {class: 'ae-wild-go'},
              h('div', {class: 'ae-wild-comp'}, h('button', {type: 'button', class: 'ae-chip' + (!wildComp ? ' is-on' : ''), onclick: () => { wildComp = null; rer(); }}, '🧍 Один'),
                ...W.comps.map(c => h('button', {type: 'button', class: 'ae-chip' + (wildComp === c.id ? ' is-on' : ''), onclick: () => { wildComp = c.id; rer(); }}, `🛡️ ${c.name}`))),
              h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', disabled: !W.fights.left && !(W.run && W.run.boss === b.k), onclick: () => { closePanel(); openClanRaid('wild', {boss: b.k, comp: wildComp}); }},
                W.run && W.run.boss === b.k ? (W.run.status === 'active' ? '⚔️ Продолжить бой' : '🎁 Итоги боя') : W.fights.left ? `⚔️ В бой (${W.fights.left}/${W.fights.max})` : 'Бои на сегодня закончились'))]
          : b.cool ? h('div', {class: 'ae-sub ae-good'}, `🏆 Повержен вашим кланом · снова бродит через ${untilText(b.cool)}`)
          : h('div', {class: 'ae-sub'}, '🌫️ Бродит где-то в королевстве — отправьте разведку.')));
      }
      if (W.log.length) { body.append(h('h3', {class: 'ae-h3'}, '📜 Донесения'));
        for (const l of W.log) body.append(h('div', {class: 'ae-fort-log'}, h('span', {}, l.icon), h('div', {class: 'ae-grow'}, l.text, h('small', {}, new Date(l.at).toLocaleString('ru-RU', {day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit'}))))); }
    }
    const fortTimer = setInterval(() => { if (openPanelState !== st) return clearInterval(fortTimer); if (tab === 'fort' && fort && !document.hidden) rer(); }, 30000);
    const st = openPanel('🏰 Штаб клана', body => {
      if (err) return body.append(h('p', {class: 'ae-empty'}, err));
      if (!d) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      if (!d.clan) { body.append(h('p', {class: 'ae-empty'}, 'Вы не состоите в клане.'), h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: () => { closePanel(); openClanSearch(); }}, '🔍 Найти клан')); return; }
      const c = d.clan, officer = ['owner', 'officer'].includes(d.role), place = d.season.find(x => x.clan === c.id)?.place;
      body.append(h('div', {class: 'ae-hq-head'}, h('span', {class: 'ae-hq-emblem'}, c.emblem || '🛡️'),
        h('div', {class: 'ae-grow'}, h('b', {}, `[${c.tag}] ${c.name}`, place ? ' ' + MEDAL[place] : ''), h('div', {class: 'ae-sub'}, `Ур. ${c.level} · ${c.members}/${c.max} участников · вы: ${ROLE_RU[d.role] || d.role}`),
          pbar(c.xp % 1000, 1000, c.level >= 15 ? 'Максимальный уровень' : `До ур. ${c.level + 1}: ${fmt(c.xp % 1000)} / 1000 XP`, 'is-mp'))));
      const tabs = [['main', '🏰 Штаб'], ['wild', '🐉 Боссы'], ['lands', '🗺️ Земли'], ['fort', '🏯 Крепость'], ['members', '📊 Вклад'], ['top', '🏆 Рейтинг'], ...(officer ? [['requests', `📨 Заявки${d.requests ? ' ' + d.requests : ''}`], ['settings', '⚙️']] : [])];
      body.append(h('div', {class: 'ae-tabs'}, tabs.map(([k, l]) => h('button', {type: 'button', class: 'ae-tab' + (tab === k ? ' is-on' : ''), onclick: () => go(k)}, l))));
      if (tab === 'main') {
        const b = d.bonus;
        body.append(h('div', {class: 'ae-hq-bonus'}, h('b', {}, '✨ Бонусы клана для всех участников'),
          h('div', {class: 'ae-hq-pills'}, h('span', {}, `+${b.exp}% опыта`), h('span', {}, `+${b.gold}% золота`), h('span', {}, `+${b.loot}% к шансу редкой добычи`)),
          h('small', {}, b.champion ? `${MEDAL[b.champion]} Включая бонус чемпиона недели. ` : '', 'Растут с уровнем клана: +2% опыта и золота, +3% к добыче за каждый уровень.')));
        body.append(h('div', {class: 'ae-card ae-hq-chest' + (d.chest.ready ? ' is-ready' : '')}, h('span', {class: 'ae-hq-ic'}, '🎁'),
          h('div', {class: 'ae-grow'}, h('b', {}, 'Ежедневный сундук клана'), h('div', {class: 'ae-sub'}, `${fmt(d.chest.preview.gold)} 🪙 · ${fmt(d.chest.preview.silver)} 🥈 · ${fmt(d.chest.preview.exp)} опыта · ✦ ${d.chest.preview.fragChance}%${d.chest.preview.ticketChance ? ` · 🎟️ ${d.chest.preview.ticketChance}%` : ''}`)),
          d.chest.ready ? h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: openChest}, 'Открыть') : h('span', {class: 'ae-sub'}, `через ${untilText(d.chest.next)}`)));
        body.append(h('h3', {class: 'ae-h3'}, '🎯 Задания клана'));
        for (const g of d.goals) body.append(h('div', {class: 'ae-card ae-hq-goal' + (g.done ? ' is-done' : '')},
          h('div', {class: 'ae-row'}, h('span', {class: 'ae-hq-ic'}, g.icon), h('div', {class: 'ae-grow'}, h('b', {}, g.name), h('div', {class: 'ae-sub'}, `${g.kind === 'day' ? 'Задание дня' : 'Задание недели'}${g.past ? ' (прошлое)' : g.endsAt ? ' · осталось ' + untilText(g.endsAt) : ''} · награда каждому: ${rewardText(g.reward)}`))),
          pbar(g.prog, g.target, `${fmt(g.prog)} / ${fmt(g.target)}`),
          g.canClaim ? h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: () => claimGoal(g)}, '🎁 Забрать награду') : g.claimed ? h('div', {class: 'ae-sub ae-good'}, '✅ Награда получена') : g.done ? h('div', {class: 'ae-sub'}, 'Выполнено до вашего вступления') : ''));
        body.append(h('p', {class: 'ae-sub'}, 'Засчитывается всё, что делают участники: монстры, боссы, дуэли и арена, подземелья, добыча руды, зелья и рейд. Награду получает каждый участник клана.'));
        const r = d.raid;
        body.append(h('div', {class: 'ae-card ae-hq-raid'}, h('div', {class: 'ae-row'}, h('span', {class: 'ae-hq-ic'}, '🐲'), h('div', {class: 'ae-grow'}, h('b', {}, 'Страж клановых врат'), h('div', {class: 'ae-sub'}, r.hp > 0 ? `Пошаговый бой: 12 ходов, навыки и связки с соклановцами. Сброс через ${untilText(r.resetAt)}.` : 'Повержен на этой неделе!'))),
          pbar(r.hp, r.max, `${fmt(r.hp)} / ${fmt(r.max)} HP`, 'is-foe'),
          h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', disabled: (!r.run && (r.doneToday || r.hp <= 0)), onclick: () => { closePanel(); openClanRaid(); }},
            r.run ? (r.run.status === 'active' ? '⚔️ Продолжить бой' : '🎁 Итоги боя') : r.hp <= 0 ? 'Страж повержен' : r.doneToday ? 'Бой уже был сегодня' : '⚔️ В бой со Стражем')));
        body.append(h('button', {type: 'button', class: 'ae-land-entry', onclick: () => go('lands')}, h('img', {src: '/assets/regions/region-reg_dragon.webp', alt: ''}), h('span', {class: 'ae-grow'}, h('b', {}, '🗺️ Земли клана'), h('small', {}, 'Захватывайте крепости королевства — они приносят доход в казну каждый час')), h('span', {class: 'ae-coop-go'}, '›')));
        body.append(h('button', {type: 'button', class: 'ae-bag-merge ae-fort-entry', onclick: () => go('fort')}, h('span', {class: 'ae-entry-icon'}, '🏯'), h('span', {class: 'ae-grow'}, h('b', {}, 'Крепость клана'), h('small', {}, 'Здания до 10 ур., защитники, охота на боссов и набеги на другие кланы')), h('span', {class: 'ae-coop-go'}, '›')));
        const w = d.war;
        body.append(h('div', {class: 'ae-card ae-hq-war'}, h('b', {}, '⚔️ Война кланов'), w && w.foe ? [
          h('div', {class: 'ae-hq-vs'}, h('span', {}, `${c.emblem} [${c.tag}]`), h('b', {}, `${fmt(w.mine)} : ${fmt(w.theirs)}`), h('span', {}, `[${w.foe.tag}] ${w.foe.emblem}`)),
          h('div', {class: 'ae-sub'}, `Против «${w.foe.name}» (ур. ${w.foe.level}). Очки вклада всех участников до конца недели (${untilText(w.endsAt)}). Победа: +2000 🪙 в казну и +300 опыта клана, ничья: +1000, поражение: +500.`)]
          : h('div', {class: 'ae-sub'}, 'Соперник пока не найден — война начнётся, как только появится ещё один клан. Новые войны стартуют каждую неделю.')));
        body.append(h('div', {class: 'ae-card ae-row'}, h('span', {class: 'ae-hq-ic'}, '💰'), h('div', {class: 'ae-grow'}, h('b', {}, 'Казна клана'), h('div', {class: 'ae-sub'}, `${fmt(c.treasury)} 🪙 · ${fmt(c.treasurySilver)} 🥈 · ${fmt(c.treasuryOre)} руды`)),
          h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: () => openClanDonate(() => load())}, 'Пополнить')));
        body.append(h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => openClanDeposit()}, '🎒 Внести вещь в хранилище клана'));
        body.append(treasuryHelp());
        body.append(h('div', {class: 'ae-pill'}, `📊 Ваш вклад за неделю: ${fmt(d.myPts)} · клан: ${fmt(d.weekPts)}`));
        body.append(h('div', {class: 'ae-row'}, h('button', {class: 'ae-btn ae-grow', type: 'button', onclick: () => { closePanel(); openClanInvite(); }}, '👥 Пригласить в клан'), h('button', {class: 'ae-btn ae-grow', type: 'button', onclick: () => { closePanel(); openCoop(); }}, '🤝 Кооп с соклановцами')));
        body.append(h('p', {class: 'ae-sub'}, '🤝 Если в кооп-подземелье с вами соклановец — награда +20% и выше шанс осколка.'));
      }
      if (tab === 'fort') fortBody(body);
      if (tab === 'lands') landsBody(body);
      if (tab === 'wild') wildBody(body);
      if (tab === 'members') {
        if (!mem) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
        if (mem.mvp) body.append(h('div', {class: 'ae-pill'}, `👑 Лучший прошлой недели: ${mem.mvp.name} — ${fmt(mem.mvp.pts)} очков`));
        body.append(h('p', {class: 'ae-sub'}, 'Очки за неделю: монстр 1, босс 5, подземелье 8, победа в дуэли или на арене 4, зелье 1, 5 руды 1, бой со Стражем 10 + 1 за каждые 100 урона, 100 монет в казну 1.'));
        mem.members.forEach((m, i) => body.append(h('div', {class: 'ae-card ae-row ae-hq-mem' + (m.away >= 3 ? ' is-away' : '')},
          h('span', {class: 'ae-hq-rank'}, i < 3 && m.week ? MEDAL[i + 1] : `${i + 1}`), h('img', {class: 'ae-avatar', src: heroPortrait(m.classId), alt: ''}),
          h('div', {class: 'ae-grow'}, h('b', {}, m.name), h('div', {class: 'ae-sub'}, `${ROLE_RU[m.role] || m.role} · ур. ${m.level} · ${m.away <= 0 ? 'сегодня в игре' : m.away >= 3 ? `⚠️ не заходил ${m.away} дн.` : `был ${m.away} дн. назад`}`),
            h('div', {class: 'ae-sub'}, `⚔️ ${m.detail.kills} · 👹 ${m.detail.bosses} · 🤺 ${m.detail.duels} · 🏰 ${m.detail.dungeons} · 🐲 ${fmt(m.raid)}`)),
          h('div', {class: 'ae-hq-pts'}, h('b', {}, fmt(m.week)), h('small', {}, `всего ${fmt(m.total)}`)),
          d.role === 'owner' && m.role !== 'owner' && m.away >= 3 ? h('button', {class: 'ae-btn', type: 'button', onclick: async () => {
            if (!confirm(`Исключить ${m.name} из клана? Не заходил ${m.away} дн.`)) return;
            try { await api('/api/clan/manage', 'POST', {action: 'kick', targetId: m.id}); toast(`${m.name} исключён`); loadTab('members'); } catch (e) { toast(cleanError(e)); } }}, 'Исключить') : '')));
        if (d.role === 'owner') body.append(h('p', {class: 'ae-sub'}, 'Неактивных 3+ дня глава может исключить прямо здесь. Если сам глава не заходит 3 дня, лидерство переходит к самому сильному активному участнику.'));
      }
      if (tab === 'top') {
        if (!topD) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
        body.append(h('div', {class: 'ae-hq-bonus'}, h('b', {}, `🏆 Рейтинг недели · итоги через ${untilText(topD.endsAt)}`),
          h('small', {}, `Топ-3 по очкам вклада получают в казну ${topD.prizes.map(fmt).join(' / ')} 🪙, опыт клана и бонус чемпиона на неделю (+5/+3/+2% к опыту и золоту). У участников тег клана отмечается медалью.`)));
        topD.week.forEach((x, i) => body.append(h('div', {class: 'ae-card ae-row' + (x.id === c.id ? ' ae-hq-mine' : '')}, h('span', {class: 'ae-hq-rank'}, i < 3 && x.week ? MEDAL[i + 1] : `${i + 1}`), h('span', {class: 'ae-hq-ic'}, x.emblem),
          h('div', {class: 'ae-grow'}, h('b', {}, `[${x.tag}] ${x.name}`, x.place ? ' ' + MEDAL[x.place] : ''), h('div', {class: 'ae-sub'}, `ур. ${x.level} · ${x.members}/${x.max} · урон рейду ${fmt(x.raid)}`)), h('div', {class: 'ae-hq-pts'}, h('b', {}, fmt(x.week)), h('small', {}, 'очков')))));
        if (topD.season.length) body.append(h('p', {class: 'ae-sub'}, 'Прошлая неделя: ' + topD.season.map(x => `${MEDAL[x.place]} [${x.tag}] ${fmt(x.pts)}`).join(' · ')));
      }
      if (tab === 'requests') {
        if (!reqs) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
        if (!reqs.length) body.append(h('p', {class: 'ae-empty'}, 'Новых заявок нет. Закройте открытый набор в настройках клана — тогда игроки смогут вступать только по заявке или приглашению.'));
        for (const q of reqs) body.append(h('div', {class: 'ae-card'}, h('div', {class: 'ae-row'}, h('img', {class: 'ae-avatar', src: heroPortrait(q.classId), alt: ''}), h('div', {class: 'ae-grow'}, h('b', {}, q.name), h('div', {class: 'ae-sub'}, `ур. ${q.level} · ${CLASS_RU2[q.classId] || q.classId}`))),
          q.msg ? h('p', {class: 'ae-sub'}, `«${q.msg}»`) : '',
          h('div', {class: 'ae-row'}, h('button', {class: 'ae-btn ae-primary ae-grow', type: 'button', onclick: async () => { try { await api('/api/ae-clanx/request/decide', 'POST', {id: q.id, accept: true}); toast(`${q.name} принят(а) в клан`); sfx.play('bell'); await load(); loadTab('requests'); } catch (e) { toast(cleanError(e)); } }}, '✅ Принять'),
            h('button', {class: 'ae-btn ae-grow', type: 'button', onclick: async () => { try { await api('/api/ae-clanx/request/decide', 'POST', {id: q.id, accept: false}); await load(); loadTab('requests'); } catch (e) { toast(cleanError(e)); } }}, 'Отклонить'))));
      }
      if (tab === 'settings') {
        const welcome = h('textarea', {class: 'ae-input', rows: '3', maxlength: '200', placeholder: 'Например: Привет! Бей Стража каждый день и заходи в чат 🙂'}); welcome.value = c.welcome || '';
        let emblem = c.emblem || '🛡️';
        const grid = h('div', {class: 'ae-hq-emblems'}, d.emblems.map(e => h('button', {type: 'button', class: 'ae-hq-em' + (e === emblem ? ' is-on' : ''), onclick: ev => { emblem = e; grid.querySelectorAll('.ae-hq-em').forEach(b => b.classList.toggle('is-on', b === ev.currentTarget)); }}, e)));
        body.append(h('h3', {class: 'ae-h3'}, 'Эмблема клана'), grid, h('h3', {class: 'ae-h3'}, 'Приветствие новичкам'), welcome,
          h('p', {class: 'ae-sub'}, 'Каждый новый участник увидит это сообщение при входе в игру.'),
          h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: async () => { try { await api('/api/ae-clanx/settings', 'POST', {welcome: welcome.value, emblem}); toast('Сохранено'); await load(); } catch (e) { toast(cleanError(e)); } }}, '💾 Сохранить'),
          h('p', {class: 'ae-sub'}, 'Описание клана, открытый набор, минимальный уровень, роли, исключение и передача лидерства — в Доме клана (блок «Устройство клана»).'));
      }
    }, {cls: 'ae-hq-panel'});
    load().then(() => { if (tab !== 'main') loadTab(tab); });
  }
  // ---------- the Gate Guardian: a real turn-based fight ----------
  function openClanRaid(hunt = false, opts = {}) {
    let run = null, busy = false, skillsOpen = false, err = '';
    const wild = hunt === 'wild';
    const base = wild ? '/api/ae-clanx/wild' : hunt ? '/api/ae-clanx/fort/hunt' : '/api/ae-clanx/raid', bossName = () => hunt ? (run?.bossName || 'Клановый босс') : 'Страж клановых врат';
    const rer = () => { if (openPanelState === st) st.rerender(); };
    const act = async (action, skillId) => {
      if (busy || !run || run.status !== 'active') return; busy = true;
      const before = run.foe.hp, hp0 = run.hp;
      try { run = (await api(base + '/act', 'POST', {action, skillId})).run; sfx.play(run.foe.hp < before ? 'hit' : 'tick', 0.4);
        if (run.foe.hp < before) floatAt('[data-bv-foe]', '−' + fmt(before - run.foe.hp), 'is-dmg'); if (run.hp < hp0) floatAt('[data-bv-hero]', '−' + fmt(hp0 - run.hp), 'is-hurt');
        if (run.status === 'ended') { sfx.play(run.result?.defeated ? 'coins' : 'fail', 0.5); loadClanX(true); } }
      catch (e) { toast(cleanError(e)); } finally { busy = false; rer(); }
    };
    const floatAt = (sel, text, cls) => requestAnimationFrame(() => { const el = st.body.querySelector(sel); if (!el) return; const r = zrect(el), n = h('div', {class: 'ae-float ' + cls, style: `left:${r.left + r.width * 0.45}px;top:${r.top + r.height * 0.25}px`}, text); document.body.append(n); setTimeout(() => n.remove(), 900); });
    const claim = async () => { try { const r = await api(base + '/claim', 'POST', {}); if (!r.alreadyClaimed) { creditClaim(r); toast('Награда: ' + rewardText(r.reward)); } closePanel(); setTimeout(() => wild ? openClanHQ('wild') : hunt ? openClanHQ('fort') : reopenClan(), 300); } catch (e) { toast(cleanError(e)); } };
    const st = openPanel(wild ? '🐉 Бродячий босс' : hunt ? '🐾 Клановая охота' : '🐲 Страж клановых врат', body => {
      if (err) return body.append(h('p', {class: 'ae-empty'}, err), h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => { closePanel(); openClanHQ(wild ? 'wild' : hunt ? 'fort' : 'main'); }}, '← В штаб клана'));
      if (!run) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      battleMode(body, run.status === 'active');
      if (run.status === 'active') {
        const cls = me()?.classId || 'warrior', ph = run.phase;
        body.append(battleView({location: wild ? 'Бродячий босс' : hunt ? 'Клановая охота' : 'Клановые врата', mode: `Фаза ${ph.n}/3`, round: `Ход ${run.turn + 1}/${run.turns}`, scene: wild ? run.scene : hunt && run.boss ? `/assets/fort/hunt-${run.boss}.webp` : '/assets/battle/arena-guardian.webp',
          turn: 'Ваш ход — выберите действие', turnShort: 'Ваш ход',
          hero: {name: me()?.name || 'Герой', cls: CLASS_RU2[cls] || cls, level: me()?.level || 1, hp: run.hp, maxHp: run.maxHp, mp: run.mp, maxMp: run.maxMp, mpLabel: 'MANA', portrait: heroPortrait(cls), body: heroBody(cls)},
          foe: {name: wild ? (run.bossName || bossName()) : bossName(), level: wild ? 'Бродячий босс' : hunt ? 'Клановый босс' : 'Рейдовый босс', hp: run.foe.hp, maxHp: run.foe.maxHp, atk: run.foe.atk, img: hunt ? run.img : '/assets/sprites/generated/monsters/v_cr_colossus.webp'},
          note: run.log.at(-1),
          intent: run.heavyNext ? {label: hunt ? 'Босс готовит:' : 'Страж готовит:', name: hunt ? '💢 Мощную атаку' : '💢 Сокрушающий удар', text: 'Усиленный урон на следующем ходу — самое время встать в защиту.', value: '×2'} : {label: 'Фаза:', name: ph.name, text: ph.text},
          series: {label: 'Урон за бой', value: fmt(run.dealt), sub: hunt ? (run.text || '') : run.ally ? `🤝 Связка от ${run.ally.name} ждёт ваш атакующий навык` : 'Ваш навык с эффектом станет связкой для следующего соклановца'},
          actions: [{kind: 'attack', label: 'Атака', onClick: () => act('attack')},
            {kind: 'skill', label: 'Навыки', attr: {'aria-expanded': String(skillsOpen)}, onClick: () => { skillsOpen = !skillsOpen; rer(); }},
            {kind: 'defend', label: 'Захист (+25% MP)', onClick: () => act('defend')},
            {kind: 'potion', label: `Зелье (${potCount(run.potions || 0)})`, disabled: busy, onClick: () => pickPotion({free: run.potions || 0, freeText: '+40% HP', onFree: () => act('potion'),
              use: async it => { try { const before = run.foe.hp; run = (await api(base + '/act', 'POST', {action: 'item', item: it})).run; if (run.foe.hp < before) floatAt('[data-bv-foe]', '−' + fmt(before - run.foe.hp), 'is-dmg'); if (run.status === 'ended') loadClanX(true); rer(); return true; } catch (e) { toast(cleanError(e)); return false; } }})}],
          secondary: [{label: 'Отступить', onClick: async () => { if (!confirm('Отступить? Нанесённый урон засчитается, но новый бой — только завтра.')) return; try { run = (await api(base + '/leave', 'POST', {})).run; } catch (e) { toast(cleanError(e)); } rer(); }}],
          log: run.log, menu: skillsOpen ? skillMenu({mp: run.mp, onClose: () => { skillsOpen = false; rer(); }, onUse: k => { skillsOpen = false; act('skill', k.id); }}) : null}));
        return;
      }
      const r = run.result || {};
      body.append(h('div', {class: 'ae-card ae-result ' + (r.defeated ? 'is-win' : '')}, h('b', {}, r.defeated ? `🏆 ${bossName()} повержен!` : `⚔️ Урон: ${fmt(r.total || run.dealt)}`),
        h('div', {class: 'ae-sub'}, `Здоровье босса: ${fmt(r.raidHp ?? run.foe.hp)} / ${fmt(run.foe.maxHp)}${r.combos ? ` · связок с соклановцами: ${r.combos}` : ''}`),
        r.item?.item_json ? h('div', {class: 'ae-sub ae-good'}, `🎁 Недельный трофей рейда: ${r.item.item_json.name} — в «Моих серверных вещах» клана`) : '',
        r.reward ? h('div', {class: 'ae-sub'}, `Награда за бой: ${rewardText(r.reward)}`) : ''));
      body.append(h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: claim}, '🎁 Забрать и вернуться'));
      body.append(h('div', {class: 'ae-log'}, run.log.slice().reverse().slice(0, 8).map(l => h('div', {}, l))));
    }, {cls: 'ae-horde-panel'});
    (async () => {
      try { const o = await api(wild ? '/api/ae-clanx/wild' : hunt ? '/api/ae-clanx/fort' : '/api/ae-clanx'); const cur = wild ? o?.run : hunt ? o?.hunt?.run : o?.raid?.run;
        run = cur || (await api(base + '/start', 'POST', wild ? {boss: opts.boss, comp: opts.comp || null} : {})).run; } catch (e) { err = cleanError(e); }
      rer();
    })();
  }
  // ---------- clan search + join requests ----------
  function openClanSearch() {
    let d = null, onlyOpen = false;
    const load = async () => { try { d = await api('/api/ae-clanx/search'); } catch (e) { toast(cleanError(e)); } if (openPanelState === st) st.rerender(); };
    const st = openPanel('🔍 Поиск клана', body => {
      if (!d) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      if (d.inClan) body.append(h('p', {class: 'ae-note'}, 'Вы уже в клане. Чтобы перейти в другой, сначала выйдите из текущего в Доме клана.'));
      else body.append(h('div', {class: 'ae-hq-bonus'}, h('b', {}, 'Зачем клан?'), h('small', {}, 'Ежедневный сундук, до +30% опыта и золота, клановые задания с наградой каждому, рейд на Стража врат, войны кланов и +20% в кооп-подземельях с соклановцами.')));
      body.append(h('div', {class: 'ae-tabs'}, [[false, 'Все кланы'], [true, 'Открытый набор']].map(([v, l]) => h('button', {type: 'button', class: 'ae-tab' + (onlyOpen === v ? ' is-on' : ''), onclick: () => { onlyOpen = v; st.rerender(); }}, l))));
      const list = d.clans.filter(c => !onlyOpen || c.open);
      if (!list.length) body.append(h('p', {class: 'ae-empty'}, 'Кланов пока нет — создайте первый в Доме клана!'));
      for (const c of list) {
        const low = d.myLevel < c.minLevel, full = c.members >= c.max;
        body.append(h('div', {class: 'ae-card'}, h('div', {class: 'ae-row'}, h('span', {class: 'ae-hq-ic'}, c.emblem),
          h('div', {class: 'ae-grow'}, h('b', {}, `[${c.tag}] ${c.name}`, c.place ? ' ' + MEDAL[c.place] : ''), h('div', {class: 'ae-sub'}, `ур. ${c.level} · ${c.members}/${c.max} · активны ${c.active} · с ${c.minLevel} ур. · ${c.open ? '🟢 открытый набор' : '🔒 по заявке'}`))),
          c.desc ? h('p', {class: 'ae-sub'}, c.desc) : '',
          d.inClan ? '' : full ? h('div', {class: 'ae-sub'}, 'Мест нет') : low ? h('div', {class: 'ae-sub'}, `Нужен ${c.minLevel} уровень`)
            : c.open ? h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: async () => { try { await api(`/api/clan/${c.id}/join`, 'POST', {}); sfx.play('bell'); bigBanner(`🛡️ Вы вступили в клан [${c.tag}] «${c.name}»!`, false); closePanel(); setTimeout(() => clickPlace('clan'), 500); } catch (e) { toast(cleanError(e)); } }}, '🛡️ Вступить')
            : c.requested ? h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: async () => { try { await api('/api/ae-clanx/request/cancel', 'POST', {clanId: c.id}); toast('Заявка отозвана'); load(); } catch (e) { toast(cleanError(e)); } }}, '⏳ Заявка отправлена · отозвать')
            : h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: async () => { const msg = prompt('Пара слов главе клана (необязательно):', '') ?? null; if (msg === null) return;
              try { await api('/api/ae-clanx/request', 'POST', {clanId: c.id, msg}); toast('Заявка отправлена — глава получит уведомление'); sfx.play('bell'); load(); } catch (e) { toast(cleanError(e)); } }}, '📨 Подать заявку')));
      }
    });
    load();
  }
  // ---------- clan treasury donations + putting bag gear into the clan storage ----------
  function openClanDonate(onDone) {
    let gold = 0, silver = 0;
    const st = openPanel('💰 Пополнить казну', body => {
      const p = me() || {}, G = p.gold || 0, S = p.silver || 0;
      const gIn = h('input', {class: 'ae-input', type: 'number', min: '0', max: String(G), value: String(gold || ''), placeholder: 'Золото', oninput: e => { gold = Math.max(0, Math.floor(Number(e.target.value) || 0)); }});
      const sIn = h('input', {class: 'ae-input', type: 'number', min: '0', max: String(S), value: String(silver || ''), placeholder: 'Серебро', oninput: e => { silver = Math.max(0, Math.floor(Number(e.target.value) || 0)); }});
      const quick = (setter, total, inp) => h('div', {class: 'ae-row ae-quick'}, [100, 1000, 5000].map(v => h('button', {type: 'button', class: 'ae-btn', disabled: total < v, onclick: () => { setter(v); inp.value = v; }}, fmt(v))),
        h('button', {type: 'button', class: 'ae-btn', disabled: total < 10, onclick: () => { const v = Math.floor(total * 0.1); setter(v); inp.value = v; }}, '10%'));
      body.append(h('p', {class: 'ae-note'}, 'Золото и серебро из казны глава и офицеры тратят на клановые проекты (Арсенал, Исследовательский зал, Снабжение) и на повышение уровня клана. За каждые 100 внесённых монет — 1 очко вклада.'),
        h('div', {class: 'ae-pill'}, `У вас: ${fmt(G)} 🪙 · ${fmt(S)} 🥈`), treasuryHelp(),
        h('b', {}, '🪙 Золото'), gIn, quick(v => { gold = v; }, G, gIn), h('b', {}, '🥈 Серебро'), sIn, quick(v => { silver = v; }, S, sIn),
        h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', onclick: async () => {
          const cur = me() || {};
          if (gold + silver <= 0) return toast('Укажите сумму.');
          if (gold > (cur.gold || 0) || silver > (cur.silver || 0)) return toast('Не хватает монет.');
          const err = canAct?.(); if (err) return toast(err);
          try { const r = await api('/api/ae-clanx/donate', 'POST', {gold, silver});
            B()?.setPlayer(x => x && {...x, gold: Math.max(0, (x.gold || 0) - gold), silver: Math.max(0, (x.silver || 0) - silver)});
            sfx.play('coins'); bigBanner(`💰 В казну: ${[gold && fmt(gold) + ' 🪙', silver && fmt(silver) + ' 🥈'].filter(Boolean).join(' · ')}`, false);
            toast(`Казна: ${fmt(r.treasury.gold)} 🪙 · ${fmt(r.treasury.silver)} 🥈`); closePanel(); loadClanX(true); onDone ? onDone() : setTimeout(reopenClan, 300);
          } catch (e) { toast(cleanError(e)); } }}, '💰 Внести в казну'));
    });
    return st;
  }
  function openClanDeposit() {
    const st = openPanel('🎒 Внести вещь в хранилище', body => {
      const p = me() || {}, worn = new Set(Object.values(p.equipped || {}).filter(Boolean).map(e => e.id));
      const ok = i => i && !i.isEquipped && !i.isLocked && !worn.has(i.id) && (i.serverOwned ? !i.boundToClan : transferable(i));
      const list = (p.inventory || []).filter(ok).sort((a, b) => (b.level || 0) - (a.level || 0));
      body.append(h('p', {class: 'ae-note'}, 'Вещь переедет из вашей сумки в общее хранилище клана. Глава, офицеры и казначей смогут выдать её любому участнику, продать или разобрать в казну. Внесённая вещь привязывается к клану.'));
      body.append(h('p', {class: 'ae-sub'}, 'Забирать, выдавать, продавать и разбирать вещи из хранилища могут глава, офицеры и казначей. Назначить казначея может глава в списке участников клана.'));
      if (!list.length) return body.append(h('p', {class: 'ae-empty'}, 'В сумке нет вещей, которые можно внести (надетые вещи сначала снимите).'));
      for (const it of list) body.append(h('button', {type: 'button', class: 'ae-chat-item ae-equip-row', 'data-ae-rarity': it.rarity || 'common', onclick: async ev => {
        if (!confirm(`Внести «${baseName(it)}» в хранилище клана? Вернуть её себе сможет только руководство клана.`)) return;
        ev.currentTarget.disabled = true;
        try { const qty = STACKABLE.has(it.type) && (it.stackCount || 1) > 1 ? Math.max(1, Math.min(it.stackCount, Math.floor(Number(prompt(`Сколько внести? (у вас ${it.stackCount})`, String(it.stackCount))) || 0))) : 1;
          const srv = it.serverOwned ? it : await depositItem(it, qty);
          await api(`/api/clan/storage/${srv.id}/deposit`, 'POST', {quantity: srv.stackCount || 1});
          B()?.setPlayer(cur => cur && {...cur, inventory: cur.inventory.flatMap(i => i.id !== srv.id ? [i] : (i.stackCount || 1) > 1 ? [{...i, stackCount: i.stackCount - 1}] : [])});
          if ((srv.stackCount || 1) <= 1) rememberGone([srv.id]);
          toast(`«${baseName(it)}» в хранилище клана`); closePanel(); setTimeout(reopenClan, 300);
        } catch (e) { toast(cleanError(e)); ev.currentTarget.disabled = false; }
      }}, h('img', {src: iconFor(it) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(it)}),
        h('span', {class: 'ae-grow'}, h('b', {}, `${baseName(it)}${it.upgradeLevel ? ' +' + it.upgradeLevel : ''}`), h('small', {}, `${RARITY_RU[it.rarity] || ''} · ур. ${it.level || 1}${(it.stackCount || 1) > 1 ? ` · ×${it.stackCount}` : ''}`), h('small', {class: 'ae-chat-item-stats'}, statLine(it.stats) || ''), gemRow(it.gems)),
        h('span', {class: 'ae-equip-go'}, 'Внести')));
    });
    return st;
  }
  const TREASURY_HELP = '🪙🥈 <b>Золото и серебро</b> — «Пополнить казну».<br>⛏️ <b>Руда</b> — за победу над Стражем и за «Разобрать» вещи в хранилище.<br>🎯 Ещё: задания клана, войны, рейтинг.<br>🏗️ Тратится на проекты и уровень клана.';
  const treasuryHelp = () => h('details', {class: 'ae-combos ae-treasury-help'}, h('summary', {}, 'ℹ️ Как пополнить казну'), h('div', {class: 'ae-sub', html: TREASURY_HELP}));
  function injectClanTreasury() {
    const t = [...document.querySelectorAll('main p, main div, main span')].find(e => !e.childElementCount && /^Казна:/.test((e.textContent || '').trim()));
    if (!t || t.parentElement.querySelector(':scope > [data-ae-treasury]')) return;
    t.after(h('div', {class: 'ae-row ae-clan-invite', 'data-ae-treasury': '1'},
      h('button', {type: 'button', class: 'ae-btn ae-primary ae-grow', onclick: () => openClanDonate()}, '💰 Пополнить казну'),
      h('button', {type: 'button', class: 'ae-btn ae-grow', onclick: () => openClanDeposit()}, '🎒 Внести вещь')));
    t.parentElement.querySelector(':scope > [data-ae-treasury]').after(treasuryHelp());
  }
  // Mine: the offline expedition card sits at the very bottom, under a long list of veins. Show it right under
  // the mine's status card. Reordered with CSS only (the game keeps owning these nodes).
  function liftMineExpedition() {
    const main = document.querySelector('main'); if (!main) return;
    const exp = [...main.querySelectorAll('section, div')].find(e => /^Офлайн-экспедиция/.test((e.innerText || '').trim()) && e.parentElement && [...e.parentElement.children].some(c => /Королевские Рудники/.test(c.innerText || '')));
    if (!exp) return;
    const box = exp.parentElement; if (box.dataset.aeMine) return;
    const kids = [...box.children], gap = kids[1] ? getComputedStyle(kids[1]).marginTop : '12px';
    const status = kids.findIndex(c => /Королевские Рудники/.test(c.innerText || ''));
    box.dataset.aeMine = '1'; box.style.setProperty('--ae-mine-gap', gap);
    kids.forEach((c, i) => { c.dataset.aeMineOrder = i === status ? '0' : c === exp ? '1' : String(Math.min(8, i + 2)); });
    exp.dataset.aeMineLifted = '1';
  }
  // Expedition card: what each shift brings, progress and haul while away, a bot reminder, a glow when it is back.
  const MINE_LOOT = [['🪨', 'Уголь', 1], ['🟤', 'Медная руда', 1], ['🌿', 'Лечебная трава', 1], ['💧', 'Чистая вода', 1], ['⚪', 'Железная руда', 5], ['🌱', 'Горный корень', 5],
    ['✨', 'Серебряная руда', 15], ['🌙', 'Лунная пыльца', 15], ['💠', 'Мифриловая руда', 15], ['🔮', 'Магическая эссенция', 15], ['🪙', 'Золотая руда', 25], ['💎', 'Сырой самоцвет', 25], ['🟣', 'Адамантит', 25]];
  const SHIFTS = [[1, 'Короткая смена'], [3, 'Глубокая выработка'], [7, 'Дальняя экспедиция']];
  const shiftYield = h => { const picks = h >= 7 ? 4 : h >= 3 ? 3 : 2, a = Math.max(1, Math.round(h * 0.45)); return {lo: picks * Math.max(1, Math.round(a * 0.6)), hi: picks * (a + h + 2), kinds: picks, rare: h >= 7 ? '×1.8' : h >= 3 ? '×1.25' : '—', exp: h * 25}; };
  const clock = t => new Date(t).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'});
  const leftText = ms => { const m = Math.max(0, Math.ceil(ms / 60e3)), hh = Math.floor(m / 60); return hh ? `${hh} ч ${m % 60} мин` : `${m} мин`; };
  function expeditionExtra(p) {
    const P = p.miningExpedition, now = Date.now(), lvl = p.miningLevel || 1;
    if (!P) {
      const have = MINE_LOOT.filter(x => x[2] <= lvl), next = MINE_LOOT.find(x => x[2] > lvl);
      return h('div', {class: 'ae-exp-extra'},

        h('div', {class: 'ae-exp-loot'}, h('small', {}, 'Можно найти: '), have.map(x => h('span', {title: x[1]}, x[0])), next ? h('small', {class: 'ae-exp-next'}, ` · с ${next[2]} ур. шахты: ${MINE_LOOT.filter(x => x[2] === next[2]).map(x => x[0] + ' ' + x[1]).join(', ')}`) : ''),
        h('small', {class: 'ae-exp-tip'}, '💡 Запустите «Дальнюю экспедицию» перед сном — утром заберёте больше всего добычи. Бот напомнит, когда она вернётся.'));
    }
    const total = Math.max(1, P.endsAt - P.startedAt), done = now >= P.endsAt, pct = Math.min(100, Math.round(100 * (now - P.startedAt) / total));
    const haul = (P.rewards || []).map(r => h('span', {class: 'ae-exp-item is-' + (r.rarity || 'common'), title: r.name}, `${r.icon || '📦'} ${r.name} ×${r.count}`));
    return h('div', {class: 'ae-exp-extra' + (done ? ' is-done' : '')},
      done ? h('div', {class: 'ae-exp-ready'}, '✅ Экспедиция вернулась — заберите добычу!') : [
        h('div', {class: 'ae-bar is-mp'}, h('i', {style: `width:${pct}%`}), h('span', {}, `${pct}% · вернётся в ${clock(P.endsAt)} (через ${leftText(P.endsAt - now)})`)),
        h('small', {class: 'ae-exp-tip'}, '🔔 Бот напишет в Telegram, когда экспедиция вернётся (если уведомления включены).')],
      haul.length && !done ? h('div', {class: 'ae-exp-haul'}, h('small', {}, 'Везут:'), ...haul) : '');
  }
  let expSig = '';
  function decorateExpedition() {
    const card = document.querySelector('[data-ae-mine-lifted]'), p = me(); if (!card || !p) return;
    const P = p.miningExpedition, now = Date.now();
    const sig = JSON.stringify([P?.endsAt, P && Math.floor((now - P.startedAt) / 30e3), P && now >= P.endsAt, p.miningLevel]);
    let box = card.querySelector(':scope > [data-ae-exp]');
    card.classList.toggle('ae-exp-done', !!(P && now >= P.endsAt));
    if (box && sig === expSig) return;
    expSig = sig; const next = h('div', {'data-ae-exp': '1'}, expeditionExtra(p));
    if (box) box.replaceWith(next); else card.append(next);
  }
  // the shift cards themselves say what each shift brings (instead of a second table below them)
  function decorateShiftCards() {
    const card = document.querySelector('[data-ae-mine-lifted]'); if (!card || me()?.miningExpedition) return;
    for (const [hh, name] of SHIFTS) {
      const b = [...card.querySelectorAll('button')].find(x => (x.innerText || '').includes(name)); if (!b || b.querySelector('.ae-shift-yield')) continue;
      const y = shiftYield(hh), host = [...b.querySelectorAll('span, div')].find(e => (e.innerText || '').trim().startsWith(name))?.parentElement || b;
      host.append(h('small', {class: 'ae-shift-yield'}, `≈ ${y.lo}–${y.hi} шт. · ${y.kinds} вида · редкие ${y.rare} · +${y.exp} опыта`));
    }
  }
  // manual mining: open veins + the next one; the rest folded under one line
  let veinsOpen = false;
  function foldLockedVeins() {
    const main = document.querySelector('main'); if (!main) return;
    const lockBtns = [...main.querySelectorAll('button')].filter(b => /^С \d+ ур\.?$/.test((b.textContent || '').replace(/\s+/g, ' ').trim()));
    if (lockBtns.length < 3) return;
    const cardOf = b => { let n = b; while (n.parentElement && !(n.parentElement.children.length >= 3 && [...n.parentElement.children].filter(c => c.querySelector('button')).length >= 3)) n = n.parentElement; return n; };
    const cards = lockBtns.map(cardOf), list = cards[0].parentElement; if (!list || cards.some(c => c.parentElement !== list)) return;
    const lvlOf = b => Number((b.textContent || '').match(/\d+/)?.[0]) || 0;
    const hidden = cards.slice(1);
    for (const c of list.querySelectorAll(':scope > .ae-vein-hidden')) if (!hidden.includes(c)) c.classList.remove('ae-vein-hidden');
    for (const c of hidden) c.classList.toggle('ae-vein-hidden', !veinsOpen);
    let tg = list.querySelector(':scope > [data-ae-veins]');
    const t = veinsOpen ? '▲ Свернуть закрытые жилы' : `🔒 Ещё ${hidden.length} ${plural(hidden.length, 'жила', 'жилы', 'жил')} · с ${lockBtns.slice(1).map(lvlOf).join(', ')} ур.`;
    if (!tg) { tg = h('button', {type: 'button', class: 'ae-veins-toggle', 'data-ae-veins': '1', onclick: () => { veinsOpen = !veinsOpen; foldLockedVeins(); }}); list.append(tg); }
    if (tg.textContent !== t) tg.textContent = t;
  }
  setInterval(() => { if (!document.hidden && document.querySelector('[data-ae-mine-lifted]')) try { decorateExpedition(); decorateShiftCards(); foldLockedVeins(); } catch (e) { console.warn('ae exp', e); } }, 1000);
  // Crystal entry points inside the right places (Forge, Workshop, market's basic shop).
  function gemEntry(attr, title, sub, tab) {
    return h('button', {type: 'button', class: 'ae-bag-merge ae-gem-entry', [attr]: '1', onclick: () => openGems(tab)}, h('span', {class: 'ae-entry-icon'}, '💎'), h('span', {class: 'ae-grow'}, h('b', {}, title), h('small', {}, sub)), h('span', {class: 'ae-coop-go'}, '›'));
  }
  function injectGemPlaces() {
    const main = document.querySelector('main'); if (!main) return;
    const forge = [...main.querySelectorAll('p')].find(e => /^Заточка снаряжения/.test((e.textContent || '').trim()));
    if (forge && !main.querySelector('[data-ae-gem-forge]')) forge.after(gemEntry('data-ae-gem-forge', 'Вставить кристалл', 'Гнёзда в снаряжении: вампиризм, крит, кровотечение…', 'apply'));
    const craft = [...main.querySelectorAll('h1, h2')].find(e => /^Крафт снаряжения/.test((e.textContent || '').trim()));
    if (craft && !main.querySelector('[data-ae-gem-craft]')) { const box = craft.parentElement; box.after(gemEntry('data-ae-gem-craft', 'Создать кристалл', `Из трофеев с монстров и ${GEM_SILVER} 🥈`, 'craft')); }
    const tab = [...main.querySelectorAll('button')].find(b => /^Базовый магазин$/.test((b.textContent || '').trim()));
    const shopRow = tab?.parentElement, have = main.querySelector('[data-ae-gem-shop]');
    if (tab && (tab.getAttribute('aria-selected') === 'true' || (!tab.hasAttribute('aria-selected') && /amber|#302c24/.test(tab.className)))) { if (!have) shopRow.after(gemEntry('data-ae-gem-shop', 'Кристаллы', `Редкий товар: от ${fmt(Math.min(...GEMS.map(g => g.gold)))} 🪙`, 'buy')); }
    else have?.remove();
  }
  // The clan screen: sections first (tiles at the top), the old big blocks folded into one line each.
  function compactClanScreen() {
    const tiles = document.querySelector('[data-ae-clan-tiles]'); if (!tiles) return;
    const card = tiles.parentElement; card.classList.add('ae-clan-card');
    const hq = card.querySelector(':scope > [data-ae-clan-hq]'), invite = card.querySelector(':scope > .ae-clan-invite');
    if (hq && hq.parentElement !== tiles) { hq.classList.add('ae-clan-tile-hq'); tiles.prepend(hq); }
    if (invite && tiles.nextElementSibling !== invite) tiles.after(invite);
    const list = card.parentElement; if (!list) return;
    const FOLD = [[/^Клановые проекты$/, '⚙️', 'Проекты рейда', box => [...box.querySelectorAll(':scope > div > b')].map(b => b.textContent.replace('Исследовательский зал', 'Зал').trim()).join(' · ')],
      [/^(🏦 )?Хранилище клана$/, '', '', box => ([...box.children].find(c => /^Казна:/.test(c.textContent || ''))?.textContent || '').replace('Казна: ', 'казна ')],
      [/^Устройство клана$/, '👥', '', () => 'роли, правила набора, участники, журнал']];
    for (const box of list.children) {
      if (box.dataset.aeFold) continue;
      const head = [...box.querySelectorAll('h2, h3')].find(x => FOLD.some(([re]) => re.test((x.textContent || '').trim()))), title = (head?.textContent || '').trim(), rule = FOLD.find(([re]) => re.test(title)); if (!rule) continue;
      box.dataset.aeFold = '1'; box.classList.add('ae-fold');
      const top = [...box.children].find(c => c === head || c.contains(head));
      if (rule[2]) head.textContent = rule[2];
      const sum = h('small', {class: 'ae-fold-sum'}, ''), chev = h('span', {class: 'ae-fold-chev'}, '▸');
      top.classList.add('ae-fold-head'); (head.parentElement === top || head === top ? top : head.parentElement).append(sum, chev);
      top.addEventListener('click', e => { if (e.target.closest('button, a, input, textarea, select, label')) return; box.classList.toggle('is-open'); chev.textContent = box.classList.contains('is-open') ? '▾' : '▸'; });
      box._aeSum = () => { try { sum.textContent = rule[3](box); } catch {} };
    }
    for (const box of list.querySelectorAll(':scope > .ae-fold')) box._aeSum?.();
  }
  // ---------- «Сегодня в клане»: what can be done right now (from the same overview that feeds the HQ badge) ----------
  let todayOpen = false;
  function clanGo(go) {
    sfx.play('page');
    if (go === 'raid') return openClanRaid();
    if (go === 'hunt') return openClanHQ('fort', 'hunt');
    if (go === 'fort') return openClanHQ('fort', 'build');
    if (go === 'lands') return openClanHQ('lands', 'take');
    if (go === 'wild' || go === 'requests') return openClanHQ(go);
    return openClanHQ('main');
  }
  function paintClanToday() {
    const tiles = document.querySelector('[data-ae-clan-tiles]'); if (!tiles) return;
    if (clanX?.clan && Date.now() - clanXAt > 60000 && !document.hidden) { clanXAt = Date.now(); loadClanX(true).then(() => paintClanToday()); }
    const list = clanX?.clan ? clanX.today || [] : null; if (!list) return;
    let box = tiles.querySelector(':scope > [data-ae-clan-today]');
    const sig = JSON.stringify([list.map(x => [x.k, x.title, x.sub]), todayOpen]);
    if (box && box.dataset.sig === sig) return;
    const row = x => h('button', {type: 'button', class: 'ae-today-row' + (x.pri === 0 ? ' is-reward' : x.pri === 1 ? ' is-urgent' : ''), onclick: () => clanGo(x.go)},
      h('span', {class: 'ae-today-ic'}, x.icon), h('span', {class: 'ae-grow'}, h('b', {}, x.title), h('small', {}, x.sub + (x.until ? ` · ещё ${untilText(x.until)}` : ''))), h('span', {class: 'ae-today-go'}, '›'));
    const shown = todayOpen ? list : list.slice(0, 4);
    const fresh = h('div', {class: 'ae-clan-today', 'data-ae-clan-today': '1', 'data-sig': sig},
      h('div', {class: 'ae-today-h'}, h('b', {}, '📋 Сегодня в клане'), h('small', {}, list.length ? `дел: ${list.length}` : '')),
      list.length ? shown.map(row) : h('div', {class: 'ae-today-empty'}, `✅ На сегодня всё сделано. Новые бои — после ${new Date(Math.ceil((Date.now() + 1) / 864e5) * 864e5).toLocaleTimeString('ru-RU', {hour: '2-digit', minute: '2-digit'})}.`),
      list.length > 4 ? h('button', {type: 'button', class: 'ae-today-more', onclick: () => { todayOpen = !todayOpen; paintClanToday(); }}, todayOpen ? 'Свернуть' : `Ещё ${list.length - 4}`) : '');
    if (box) box.replaceWith(fresh); else { const hq = tiles.querySelector(':scope > [data-ae-clan-hq]'); if (hq) hq.after(fresh); else tiles.prepend(fresh); }
  }
  // the clan card shows only «0 XP»: a bar to the next level (1000 XP per level, up to 15)
  function paintClanXp() {
    const c = clanX?.clan, tiles = document.querySelector('[data-ae-clan-tiles]'); if (!c || !tiles) return;
    const card = tiles.parentElement, xpEl = [...card.querySelectorAll('div, span, p')].find(e => !e.childElementCount && /^[\d\s ]+XP$/.test((e.textContent || '').trim()) && !e.closest('[data-ae-clan-tiles]')); if (!xpEl) return;
    const max = c.level >= 15, cur = c.xp % 1000, t = max ? 'макс. уровень' : `${fmt(cur)} / 1000 XP до ${c.level + 1} ур.`;
    let bar = card.querySelector('[data-ae-clan-xp]');
    if (!bar) {
      const grid = [...card.children].find(c => c !== tiles && /участник/.test(c.textContent || '') && /казна/.test(c.textContent || ''));
      bar = h('div', {class: 'ae-clan-xp', 'data-ae-clan-xp': '1'}, h('i', {}), h('small', {})); if (grid) grid.before(bar); else xpEl.parentElement.after(bar); xpEl.classList.add('ae-hide-note'); }
    const w = (max ? 100 : Math.round(cur / 10)) + '%'; if (bar.firstChild.style.width !== w) bar.firstChild.style.width = w;
    if (bar.lastChild.textContent !== t) bar.lastChild.textContent = t;
  }
  // HQ / search buttons in the Clan House; the native «Удар» opens the real fight.
  function injectClanHQ() {
    const leave = [...document.querySelectorAll('main button')].find(b => /^Выйти из клана$/.test((b.textContent || '').trim()));
    if (leave && !leave.parentElement.querySelector('[data-ae-clan-hq], [data-ae-clan-tiles]')) {
      const n = clanX?.clan ? (clanX.chest?.ready ? 1 : 0) + (clanX.goals || []).filter(g => g.canClaim).length + (clanX.requests || 0) : 0;
      leave.before(h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide ae-hq-btn', 'data-ae-clan-hq': '1', onclick: () => openClanHQ()}, '🏰 Штаб клана', h('small', {}, 'сундук · задания · вклад · рейтинг · война'), n ? h('i', {class: 'ae-hq-badge'}, String(n)) : ''));
      // every clan section in sight, not hidden behind one button
      const tile = (ic, title, sub, fn, key) => h('button', {type: 'button', class: 'ae-clan-tile', 'data-k': key || '', onclick: fn}, h('span', {class: 'ae-clan-tile-ic'}, ic), h('b', {}, title), h('small', {}, sub));
      leave.before(h('div', {class: 'ae-clan-tiles', 'data-ae-clan-tiles': '1'},
        tile('✨', 'Бонусы клана', 'опыт, золото, добыча', () => openClanHQ('main'), 'bonus'),
        tile('🐉', 'Боссы', 'разведка и бродячие боссы', () => openClanHQ('wild')),
        tile('🏯', 'Крепость', 'здания, воины, охота на боссов', () => openClanHQ('fort', 'build')),
        tile('🗺️', 'Земли', 'захват крепостей и доход', () => openClanHQ('lands')),
        tile('⚔️', 'Набеги', 'грабёж цитаделей кланов', () => openClanHQ('lands', 'cit')),
        tile('🏆', 'Рейтинг', 'кланы недели и война', () => openClanHQ('top'))));
      loadClanX(true).then(() => { const bt = document.querySelector('[data-ae-clan-tiles] [data-k="bonus"] small'), bn = clanX?.bonus; if (bt && bn) bt.textContent = `+${bn.exp}% опыта и золота`; });
      loadClanX(true).then(() => { const b = document.querySelector('[data-ae-clan-hq]'); const k = clanX?.clan ? (clanX.chest?.ready ? 1 : 0) + (clanX.goals || []).filter(g => g.canClaim).length + (clanX.requests || 0) : 0; if (b && k && !b.querySelector('.ae-hq-badge')) b.append(h('i', {class: 'ae-hq-badge'}, String(k))); });
    }
    compactClanScreen();
    try { paintClanToday(); paintClanXp(); } catch (e) { console.warn('ae clan today', e); }
    const proj = [...document.querySelectorAll('main h2, main h3, main div, main p, main span')].find(e => !e.childElementCount && (e.textContent || '').trim() === 'Клановые проекты');
    if (proj && !proj.parentElement.querySelector('[data-ae-proj-note]')) proj.after(h('div', {class: 'ae-sub ae-proj-note', 'data-ae-proj-note': '1'}, 'Эти проекты усиливают только рейд со Стражем. Здания с бонусами для всего клана — в ', h('a', {href: '#', onclick: e => { e.preventDefault(); openClanHQ('fort', 'build'); }}, '🏯 Крепости'), ', а доход — в ', h('a', {href: '#', onclick: e => { e.preventDefault(); openClanHQ('lands'); }}, '🗺️ Землях'), '.'));
    const strike = [...document.querySelectorAll('main button')].find(b => /^Удар$/.test((b.textContent || '').trim()) && /Страж клановых врат/.test(b.closest('section, div')?.parentElement?.textContent || ''));
    if (strike && !strike.dataset.aeRaid) {
      strike.dataset.aeRaid = '1'; strike.textContent = '⚔️ В бой';
      strike.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); openClanRaid(); }, true);
      const note = [...strike.closest('section, div').parentElement.querySelectorAll('p')].find(p => /Один удар в сутки/.test(p.textContent || ''));
      if (note && !note.dataset.aeRaid) { note.dataset.aeRaid = '1'; note.textContent = 'Пошаговый бой раз в сутки: 12 ходов, навыки, защита и связки с соклановцами. ' + note.textContent.replace(/^Один удар в сутки\.\s*/, ''); }
    }
    if (!leave && !document.querySelector('[data-ae-clan-search]')) {
      const create = [...document.querySelectorAll('main button')].find(b => /Создать клан/.test(b.textContent || ''));
      if (create) create.parentElement.before(h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide ae-hq-btn', 'data-ae-clan-search': '1', onclick: () => openClanSearch()}, '🔍 Найти клан', h('small', {}, 'открытые кланы и заявки в закрытые')));
    }
  }
  // Report activity to the clan (kills, bosses, dungeons, ore, potions) and apply clan bonuses to battle rewards.
  let cxSnap = null, cxPend = {}, cxFlushAt = 0, bonusSnap = null;
  function clanTick() {
    const p = me(), b = B(); if (!p?.statsSummary) return;
    const s = p.statsSummary, cur = {uid: p.userId, kills: s.monstersKilled || 0, bosses: s.bossesDefeated || 0, dungeons: s.dungeonsCleared || 0, ores: s.oresMined || 0, potions: s.potionsCrafted || 0};
    if (cxSnap && cxSnap.uid === cur.uid) for (const k of ['kills', 'bosses', 'dungeons', 'ores', 'potions']) { const dlt = cur[k] - cxSnap[k]; if (dlt > 0 && dlt < 60) cxPend[k] = (cxPend[k] || 0) + dlt; }
    cxSnap = cur;
    if (clanX && !clanX.clan) cxPend = {};
    if (Object.keys(cxPend).length && Date.now() - cxFlushAt > 20000) { cxFlushAt = Date.now(); const send = cxPend; cxPend = {}; api('/api/ae-clanx/progress', 'POST', send).catch(() => {}); }
    const bn = clanX?.clan ? clanX.bonus : null, won = s.battlesWon || 0;
    const prev = bonusSnap; bonusSnap = {uid: p.userId, won, gold: p.gold || 0, exp: p.exp || 0, level: p.level || 1};
    if (!bn || !prev || prev.uid !== p.userId || won <= prev.won || won - prev.won > 3 || !b?.setPlayer) return;
    const dg = (p.gold || 0) - prev.gold, de = (p.level || 1) === prev.level ? (p.exp || 0) - prev.exp : 0;
    const addG = dg > 0 ? Math.round(dg * bn.gold / 100) : 0, addE = de > 0 ? Math.round(de * bn.exp / 100) : 0;
    if (!addG && !addE) return;
    b.setPlayer(x => { if (!x) return x; const n = {...x, gold: (x.gold || 0) + addG}; return addE && b.gainExp ? b.gainExp(n, addE).player : n; });
    bonusSnap.gold += addG;
    const el = h('div', {class: 'ae-clan-bonus-pop'}, `🛡️ Бонус клана: ${[addG && `+${fmt(addG)} 🪙`, addE && `+${fmt(addE)} опыта`].filter(Boolean).join(' · ')}`); document.body.append(el); setTimeout(() => el.remove(), 2200);
  }
  // Gear up to 10 levels above the hero can be worn early: its stats are weakened by 6% per level of difference
  // (down to 40%) until the hero catches up. The original stats are kept on the item and restored automatically.
  const overFactor = diff => Math.max(0.4, 1 - 0.06 * diff);
  const scaleStats = (st, f) => Object.fromEntries(Object.entries(st || {}).map(([k, v]) => [k, typeof v === 'number' ? Math.round(v * f * 10) / 10 : v]));
  function overLevelFix(it, level, worn) {
    if (!it || typeof it !== 'object') return it;
    const diff = worn ? (it.level || 1) - level : 0;
    if (diff > 0) { const base = it.aeOver?.base || it.stats || {}; if (it.aeOver?.diff === diff) return it; return {...it, stats: scaleStats(base, overFactor(diff)), aeOver: {base, diff}}; }
    if (it.aeOver) { const {aeOver, ...rest} = it; return {...rest, stats: aeOver.base}; }
    return it;
  }
  let overNotified = '';
  function overLevelTick() {
    const p = me(), b = B(); if (!p?.equipped || !b?.setPlayer) return;
    const lvl = p.level || 1, needs = Object.values(p.equipped).some(it => it && ((it.level || 1) > lvl ? it.aeOver?.diff !== (it.level || 1) - lvl : !!it.aeOver)) || (p.inventory || []).some(it => it?.aeOver);
    if (!needs) return;
    b.setPlayer(x => { if (!x) return x; const L = x.level || 1;
      return {...x, equipped: Object.fromEntries(Object.entries(x.equipped || {}).map(([k, it]) => [k, overLevelFix(it, L, true)])), inventory: (x.inventory || []).map(it => overLevelFix(it, L, false))}; });
    const worst = Object.values(p.equipped).filter(it => it && (it.level || 1) > lvl).sort((a, c) => c.level - a.level)[0];
    const key = worst ? worst.id + ':' + lvl : '';
    if (worst && key !== overNotified) { overNotified = key; const d = worst.level - lvl;
      toast(`⚠️ «${worst.name}» на ${d} ур. выше героя: характеристики −${Math.round((1 - overFactor(d)) * 100)}% до ${worst.level} уровня`); }
  }
  // One timer for everything that watches the hero's save; it does nothing until the hero object changes.
  let watchedHero = null, watchedEq = null, watchedSlots = null;
  setInterval(() => {
    const p = me(); if (!p) return;
    const changed = p !== watchedHero; watchedHero = p;
    if (changed) { const sig = Object.values(p.equipped || {}).map(i => i?.id || '').join(','); if (sig !== watchedEq) { if (watchedEq !== null) syncEquippedSoon(); watchedEq = sig;
      // The player changed gear by hand: Premium auto-equip must never put back what they took off.
      const now = Object.fromEntries(Object.entries(p.equipped || {}).map(([k, v]) => [k, v?.id || null]));
      if (watchedSlots && !autoBusy) { const off = Object.entries(watchedSlots).filter(([k, id]) => id && now[k] !== id).map(([, id]) => id); if (off.length) rememberJudged(off.flatMap(id => [id, id + '@L' + (p.level || 1)])); }
      watchedSlots = now; } }
    if (!changed && !Object.keys(cxPend).length) return;
    for (const fn of changed ? [twoHandTick, overLevelTick, legendaryTick, luckTick, arenaTick, clanTick, petXpTick] : [clanTick, petXpTick]) try { fn(); } catch (e) { console.warn('ae watch', e); }
  }, 1000);
  setTimeout(() => loadClanX(), 6000); setInterval(() => loadClanX(), 600000);

  // ---------- «Угроза»: a hero far stronger than usual for their level meets tougher monsters (HP and damage),
  // and gets more experience and gold for them. The game reads window.__aeThreat when it prepares a monster. ----------
  const powerNorm = L => ({atk: 117 + 10.8 * L, def: 100 + 16 * L, hp: 520 + 80 * L}); // typical on-level gear (balance runs)
  function threatOf(st, L) {
    if (!st || !(L >= 15)) return 1;
    const n = powerNorm(L), atk = Math.max(Number(st.attack) || 0, Number(st.magicAttack) || 0);
    const r = 0.5 * atk / n.atk + 0.25 * (Number(st.defense) || 0) / n.def + 0.25 * (Number(st.maxHp) || 0) / n.hp;
    return Math.max(1, Math.min(2.6, 1 + (r - 1.3) * 1.5));
  }
  // The highest threat of the last 15 minutes counts, so taking gear off right before a fight does not reset it.
  let lastThreat = 0;
  const threatPeakKey = () => 'aeth_threat_peak_' + uid();
  function heldThreat(m) {
    let pk; try { pk = JSON.parse(localStorage.getItem(threatPeakKey()) || 'null'); } catch { pk = null; }
    const now = Date.now(), live = pk && now - pk.at < 15 * 60e3 ? pk.m : 0;
    if (m >= live) { if (!pk || pk.m !== m || now - pk.at > 60e3) localStorage.setItem(threatPeakKey(), JSON.stringify({m, at: now})); return m; }
    return live;
  }
  function threatTick() {
    const b = B(), p = me(); if (!b || !p) return;
    const inCombat = document.documentElement.hasAttribute('data-in-combat');
    if (!inCombat) { // never changes mid-fight
      const st = b.stats || {}, m = heldThreat(Math.round(threatOf(st, p.level) * 10) / 10);
      const T = m >= 1.1 ? {m, d: Math.round((1 + (m - 1) * 1.3) * 100) / 100, r: Math.round((1 + Math.min(0.5, (m - 1) * 0.35)) * 100) / 100} : null;
      window.__aeThreat = T;
      window.__aeHero = {lvl: p.level || 1, hp: Number(st.maxHp) || 0, atk: Math.max(Number(st.attack) || 0, Number(st.magicAttack) || 0), def: Number(st.defense) || 0}; // arena opponents match the hero
      if (T && Math.abs(lastThreat - m) >= 0.3) toast(`⚠️ Угроза ×${m}: ваш герой силён — монстры крепче и злее, опыт и золото +${Math.round((T.r - 1) * 100)}%`);
      else if (!T && lastThreat) toast('Угроза снята: монстры снова обычные');
      lastThreat = T ? m : 0;
    }
    // a chip during the fight, so it is clear why the monster is tougher
    const T = window.__aeThreat, show = inCombat && T && window.__aeThreatOn && !document.querySelector('.ae-battle-backdrop');
    let chip = document.querySelector('.ae-threat-chip');
    if (show && !chip) { chip = h('div', {class: 'ae-threat-chip ae-float', title: 'Монстры сильнее из-за мощного снаряжения'}, `⚠️ Угроза ×${T.m} · награда +${Math.round((T.r - 1) * 100)}%`); document.body.append(chip); }
    else if (!show && chip) chip.remove();
  }
  setTimeout(threatTick, 8000); setInterval(() => { if (!document.hidden) threatTick(); }, 3000);
  // ---------- player market: wallet top-up / withdrawal, auctions, selling and price offers from the chat ----------
  const LOT_RE = /⟦ae:l:([A-Za-z0-9+/=]+)⟧/;
  const opsKey = () => 'aeth_market_ops_' + uid();
  const opApplied = op => { try { return JSON.parse(localStorage.getItem(opsKey()) || '[]').includes(op); } catch { return false; } };
  const markOp = op => { let l; try { l = JSON.parse(localStorage.getItem(opsKey()) || '[]'); } catch { l = []; } l.push(op); localStorage.setItem(opsKey(), JSON.stringify(l.slice(-100))); };
  const refreshServerBag = () => window.dispatchEvent(new Event('aethelgard-market-inventory-refresh'));
  async function walletMove(kind, amount) {
    const b = B(), p = me(); if (!b || !p) throw new Error('Игра ещё загружается.');
    if (kind === 'deposit' && (p.gold || 0) < amount) throw new Error('Не хватает золота у героя.');
    const op = uuid4(), r = await api('/api/ae-market/' + kind, 'POST', {gold: amount, operationId: op});
    if (!opApplied(op)) { markOp(op); b.setPlayer(x => x && {...x, gold: Math.max(0, (x.gold || 0) + (kind === 'deposit' ? -amount : amount))}); }
    sfx.play('coins'); return r.balance;
  }
  // need: how much is missing for a purchase (opens with that amount filled in)
  function openMarketWallet(need = 0, after) {
    let bal = null, amount = need || 1000, busy = false;
    const st = openPanel('👛 Кошелёк рынка', body => {
      const p = me() || {};
      body.append(h('p', {class: 'ae-note'}, 'Покупки у игроков, предложения цены и ставки на аукционе оплачиваются из кошелька рынка. Туда же приходит выручка от продаж. Переводите золото героя в кошелёк и обратно.'));
      body.append(h('div', {class: 'ae-hq-pills ae-wallet-sum'}, h('span', {}, `👛 В кошельке: ${bal == null ? '…' : fmt(bal)} 🪙`), h('span', {}, `🧙 У героя: ${fmt(p.gold || 0)} 🪙`)));
      if (need) body.append(h('div', {class: 'ae-pill'}, `Для покупки не хватает ${fmt(need)} 🪙 в кошельке рынка`));
      const inp = h('input', {class: 'ae-input', type: 'number', min: '1', value: String(amount), oninput: e => { amount = Math.max(0, Math.floor(Number(e.target.value) || 0)); }});
      body.append(inp, h('div', {class: 'ae-row ae-quick'}, [1000, 5000, 10000].map(v => h('button', {type: 'button', class: 'ae-btn', onclick: () => { amount = v; inp.value = v; }}, fmt(v))),
        h('button', {type: 'button', class: 'ae-btn', onclick: () => { amount = p.gold || 0; inp.value = amount; }}, 'Всё')));
      const go = kind => async () => { if (busy || !(amount > 0)) return; busy = true;
        try { bal = await walletMove(kind, amount); toast(kind === 'deposit' ? `👛 В кошелёк рынка: +${fmt(amount)} 🪙` : `🧙 Герою: +${fmt(amount)} 🪙`); if (after && kind === 'deposit') { closePanel(); after(); return; } }
        catch (e) { toast(cleanError(e)); } finally { busy = false; if (openPanelState === st) st.rerender(); } };
      body.append(h('div', {class: 'ae-grid2'}, h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: go('deposit')}, after ? '➕ Пополнить и купить' : '➕ Пополнить кошелёк'), h('button', {type: 'button', class: 'ae-btn', onclick: go('withdraw')}, '➖ Вывести герою')));
    });
    api('/api/ae-market/wallet').then(r => { bal = r.balance; if (openPanelState === st) st.rerender(); }, () => {});
  }
  // One gold for the player: the market wallet is only the server's till for deals. Gold moves in right before a deal
  // and income (sales, refunds of outbid bids or declined offers) moves straight back to the hero.
  let walletBusy = false, sweepAt = 0;
  async function ensureWallet(need) {
    const r = await api('/api/ae-market/wallet'), bal = r.balance || 0; if (bal >= need) return true;
    const diff = need - bal, have = me()?.gold || 0;
    if (have < diff) { toast(`Не хватает ${fmt(diff - have)} 🪙 золота.`); sfx.play('fail'); return false; }
    await walletMove('deposit', diff); return true;
  }
  async function sweepWallet(force) {
    if (walletBusy || !uid() || (!force && Date.now() - sweepAt < 45e3)) return; sweepAt = Date.now();
    try { const bal = (await api('/api/ae-market/wallet')).balance || 0; if (bal <= 0 || walletBusy) return;
      await walletMove('withdraw', bal); toast(`💰 С рынка: +${fmt(bal)} 🪙`); } catch {}
  }
  setTimeout(() => sweepWallet(true), 12000); setInterval(() => { if (!document.hidden) sweepWallet(); }, 60e3);
  const walletError = (e, retry) => { const m = String(e?.message || e || '').match(/Не хватает (\d+) золота в кошельке рынка/); if (!m) return false;
    (async () => { walletBusy = true; try { if (await ensureWallet(Number(m[1]) + 0) || false) await retry(); } finally { walletBusy = false; setTimeout(() => sweepWallet(true), 1500); } })().catch(err => toast(cleanError(err)));
    return true; };
  const leftShort = at => { const ms = Date.parse(at) - Date.now(); if (ms <= 0) return 'завершается'; const m = Math.ceil(ms / 60e3), hh = Math.floor(m / 60); return hh >= 24 ? `${Math.floor(hh / 24)} д ${hh % 24} ч` : hh ? `${hh} ч ${m % 60} мин` : `${m} мин`; };
  const lotItemRow = (it, extra) => { const fake = {...it}; return h('div', {class: 'ae-row ae-lot-item', 'data-ae-rarity': it.rarity || 'common'}, h('img', {src: iconFor(fake) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(fake)}),
    h('div', {class: 'ae-grow'}, h('b', {}, `${baseName(it)}${it.upgradeLevel ? ' +' + it.upgradeLevel : ''}`), h('small', {}, `${RARITY_RU[it.rarity] || ''} · ур. ${it.level || 1}${it.twoHanded ? ' · 🗡️ двуручное' : ''}`), h('small', {class: 'ae-chat-item-stats'}, statLine(it.stats) || ''), gemRow(it.gems)), extra || ''); };
  // Turn a bag item into a server-held one (needed to put it on sale), returns the server item id.
  async function serverIdOf(item) {
    if (item.serverOwned) return item.id;
    if (!transferable(item)) throw new Error('Эту вещь нельзя выставить (надетые и запертые вещи сначала снимите и отоприте).');
    return (await depositItem(item, 1)).id;
  }
  const dropFromBag = id => B()?.setPlayer(x => x && {...x, inventory: x.inventory.flatMap(i => i.id !== id ? [i] : (i.stackCount || 1) > 1 ? [{...i, stackCount: i.stackCount - 1}] : [])});
  const sellable = i => i && !i.isEquipped && !i.isLocked && !i.boundToClan && (i.serverOwned || transferable(i));
  async function lotAction(path, body, okText) {
    const run = () => api('/api/ae-market/lot/' + path, 'POST', body);
    walletBusy = true;
    try {
      try { await run(); }
      catch (e) { const m = String(e?.message || '').match(/Не хватает (\d+) золота в кошельке рынка/); if (!m) throw e;
        const bal = (await api('/api/ae-market/wallet')).balance || 0; if (!(await ensureWallet(bal + Number(m[1])))) return false; await run(); }
      toast(okText); sfx.play('coins'); if (path === 'buy' || path === 'cancel' || path === 'decide') setTimeout(refreshServerBag, 300); lotCache.clear(); return true;
    } catch (e) { toast(cleanError(e)); return false; }
    finally { walletBusy = false; setTimeout(() => sweepWallet(true), 1500); }
  }
  // ---------- buying an item that was only shown in the chat: a price request to its owner ----------
  function sellerOfCard(o, card) {
    if (o.w) return String(o.w);
    let el = card; for (let i = 0; i < 7 && el; i++) { const n = el.querySelector?.('[data-ae-uid]'); if (n) return n.dataset.aeUid; el = el.parentElement; }
    return null;
  }
  async function marketPost(path, body, okText) {
    const run = () => api('/api/ae-market/' + path, 'POST', body);
    walletBusy = true;
    try {
      try { await run(); }
      catch (e) { const m = String(e?.message || '').match(/Не хватает (\d+) золота в кошельке рынка/); if (!m) throw e;
        const bal = (await api('/api/ae-market/wallet')).balance || 0; if (!(await ensureWallet(bal + Number(m[1])))) return false; await run(); }
      if (okText) { toast(okText); sfx.play('coins'); } return true;
    } catch (e) { toast(cleanError(e)); return false; }
    finally { walletBusy = false; setTimeout(() => sweepWallet(true), 1500); }
  }
  // My pending price requests, so a chat card keeps showing «your price» after the chat redraws.
  let myReqs = new Map(), myReqsAt = 0;
  const reqKey = (seller, n, l) => `${seller}|${n}|${Number(l) || 1}`;
  function myAsk(o) { if (Date.now() - myReqsAt > 30e3) loadMyReqs(); return o.w ? myReqs.get(reqKey(o.w, o.n, o.l)) || null : null; }
  let reqsLoading = false;
  async function loadMyReqs() {
    if (reqsLoading || !uid()) return; reqsLoading = true; myReqsAt = Date.now();
    try { const r = await api('/api/ae-market/requests'); const next = new Map((r.requests || []).filter(x => !x.incoming && x.status === 'pending').map(x => [reqKey(x.sellerId, x.item.n, x.item.l), x.price]));
      const changed = next.size !== myReqs.size || [...next].some(([k, v]) => myReqs.get(k) !== v); myReqs = next; if (changed) redrawShown(); }
    catch {} finally { reqsLoading = false; }
  }
  function redrawShown() { for (const el of document.querySelectorAll('[data-ae-shown]')) { try { el.replaceWith(itemCard(JSON.parse(el.dataset.aeShown))); } catch {} } }
  async function askToBuy(o, card) {
    const seller = sellerOfCard(o, card);
    if (!seller) return toast('Не удалось понять, кто продаёт. Напишите продавцу в личные сообщения.');
    if (seller === String(uid())) return toast('Это ваша вещь.');
    const prev = myReqs.get(reqKey(seller, o.n, o.l));
    const v = prompt(prev ? `Вы уже предложили ${fmt(prev)} 🪙 за «${o.n}». Новая цена (разница зарезервируется):` : `Сколько золота предложить за «${o.n}»? Золото зарезервируется и вернётся, если продавец откажет или не ответит за 2 дня.`, prev ? String(prev) : '');
    if (v == null) return; const price = Math.floor(Number(v)); if (!(price > 0)) return toast('Укажите цену.');
    if (prev === price) return;
    if (await marketPost('request', {seller, price, item: {n: o.n, r: o.r, l: o.l, u: o.u, t: o.t, s: o.s, i: o.i, ...(o.g ? {g: o.g} : {})}}, '📨 Запрос отправлен продавцу')) {
      myReqs.set(reqKey(seller, o.n, o.l), price); myReqsAt = Date.now();
      if (o.w) redrawShown(); else card.querySelector('.ae-buy-shown')?.replaceWith(h('small', {class: 'ae-lot-price'}, `⏳ Ваша цена: ${fmt(price)} 🪙`));
    }
  }
  // The seller finds the requested item in the bag (by id from the chat card, else by name, level and rarity).
  function findRequested(r) {
    const p = me() || {}, worn = new Set(Object.values(p.equipped || {}).filter(Boolean).map(e => e.id)), inv = p.inventory || [];
    const byId = r.item.i && inv.find(i => i.id === r.item.i);
    const match = byId || inv.find(i => baseName(i) === r.item.n && (i.level || 1) === r.item.l && (i.rarity || 'common') === r.item.r);
    if (match) return {item: match};
    const w = Object.values(p.equipped || {}).find(i => i && (i.id === r.item.i || (baseName(i) === r.item.n && (i.level || 1) === r.item.l)));
    return {worn: !!w || worn.has(r.item.i)};
  }
  async function sellRequested(r) {
    const f = findRequested(r);
    if (!f.item) return toast(f.worn ? 'Эта вещь надета — сначала снимите её с героя.' : 'Этой вещи уже нет в сумке.');
    if (f.item.isLocked) return toast('Вещь заперта — сначала отоприте её.');
    if (!confirm(`Продать «${r.item.n}» игроку ${r.buyer} за ${r.price} 🪙?`)) return false;
    try { const id = await serverIdOf(f.item); await api('/api/ae-market/request/decide', 'POST', {id: r.id, accept: true, itemId: id}); dropFromBag(id); rememberGone([id]);
      toast(`💰 Продано за ${fmt(r.price)} 🪙`); sfx.play('coins'); setTimeout(() => sweepWallet(true), 800); return true; }
    catch (e) { toast(cleanError(e)); return false; }
  }
  function openAuction(tab = 'all') {
    firstStory('auction');
    let d = null, mine = null, pick = null, reqs = [];
    const load = async () => { try { [d, mine, reqs] = await Promise.all([api('/api/ae-market/lots'), api('/api/ae-market/lots?mine=1'), api('/api/ae-market/requests').then(r => r.requests)]); } catch (e) { toast(cleanError(e)); } if (openPanelState === st) st.rerender(); };
    const bid = async l => { const min = l.bid ? l.bid.amount + l.step : l.start, v = prompt(`Ваша ставка на «${baseName(l.item)}» (минимум ${min} 🪙):`, String(min)); if (v == null) return;
      if (await lotAction('bid', {id: l.id, amount: Math.floor(Number(v))}, '🔨 Ставка принята')) load(); };
    const st = openPanel('🔨 Аукцион и лоты', body => {
      const inc = (reqs || []).filter(r => r.incoming && r.status === 'pending').length;
      body.append(h('div', {class: 'ae-tabs'}, [['all', '🔨 Торги'], ['mine', '📦 Мои лоты'], ['req', `📨 Запросы${inc ? ' ' + inc : ''}`], ['sell', '➕ Выставить']].map(([k, l]) => h('button', {type: 'button', class: 'ae-tab' + (tab === k ? ' is-on' : ''), onclick: () => { tab = k; st.rerender(); }}, l))));
      body.append(h('div', {class: 'ae-row ae-wallet-line'}, h('span', {class: 'ae-grow'}, `🪙 Ваше золото: ${fmt(me()?.gold || 0)}`)));
      if (!d) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      if (tab === 'all') {
        if (!d.lots.length) body.append(h('p', {class: 'ae-empty'}, 'Сейчас торгов нет. Выставите свою вещь во вкладке «Выставить».'));
        for (const l of d.lots) body.append(h('div', {class: 'ae-card ae-lot'}, lotItemRow(l.item),
          h('div', {class: 'ae-lot-info'}, h('span', {}, l.bid ? `Ставка: ${fmt(l.bid.amount)} 🪙 · ${l.bid.mine ? 'ваша' : l.bid.name}` : `Старт: ${fmt(l.start)} 🪙`), h('span', {}, `⏳ ${leftShort(l.endsAt)} · ставок ${l.bids}`), h('small', {}, `Продавец: ${l.seller.name}`)),
          l.mine ? h('div', {class: 'ae-sub'}, 'Ваш лот') : h('div', {class: 'ae-row'}, h('button', {type: 'button', class: 'ae-btn ae-primary ae-grow', disabled: !!l.bid?.mine, onclick: () => bid(l)}, l.bid?.mine ? 'Вы лидируете' : `🔨 Ставка от ${fmt(l.bid ? l.bid.amount + l.step : l.start)}`),
            l.price ? h('button', {type: 'button', class: 'ae-btn', onclick: async () => { if (confirm(`Выкупить «${baseName(l.item)}» за ${l.price} 🪙?`) && await lotAction('buy', {id: l.id}, '🎁 Куплено — вещь в сумке')) load(); }}, `Выкуп ${fmt(l.price)}`) : '')));
        body.append(h('p', {class: 'ae-sub'}, 'Ставка списывается с вашего золота и возвращается, если её перебьют. Ставка в последние 2 минуты продлевает торги на 2 минуты. Налог продавца 3% (с Premium 0%).'));
      }
      if (tab === 'mine') {
        const list = mine?.lots || [];
        if (!list.length) body.append(h('p', {class: 'ae-empty'}, 'У вас нет лотов и ставок.'));
        for (const l of list) body.append(h('div', {class: 'ae-card ae-lot'}, lotItemRow(l.item),
          h('div', {class: 'ae-lot-info'}, h('span', {}, l.kind === 'auction' ? '🔨 Аукцион' : '💬 Продажа из чата'),
            h('span', {}, l.status === 'active' ? (l.kind === 'auction' ? `${l.bid ? `ставка ${fmt(l.bid.amount)} (${l.bid.mine ? 'ваша' : l.bid.name})` : `старт ${fmt(l.start)}`} · ⏳ ${leftShort(l.endsAt)}` : `${l.price ? `цена ${fmt(l.price)} 🪙` : 'только предложения'}${l.myOffer ? ` · ваше предложение ${fmt(l.myOffer)}` : ''}`)
              : l.status === 'sold' ? `✅ Продано за ${fmt(l.soldPrice)} 🪙 · ${l.buyer}` : l.status === 'returned' ? '↩️ Вернулось в сумку' : '✖️ Снято')),
          l.mine && l.offers?.length ? h('div', {class: 'ae-lot-offers'}, l.offers.map(o => h('div', {class: 'ae-row'}, h('span', {class: 'ae-grow'}, `💬 ${o.name}: ${fmt(o.price)} 🪙`),
            h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: async () => { if (await lotAction('decide', {id: l.id, offerId: o.id, accept: true}, '💰 Продано')) load(); }}, 'Принять'),
            h('button', {type: 'button', class: 'ae-btn', onclick: async () => { if (await lotAction('decide', {id: l.id, offerId: o.id, accept: false}, 'Отклонено')) load(); }}, '✖')))) : '',
          l.mine && l.status === 'active' && !(l.kind === 'auction' && l.bid) ? h('button', {type: 'button', class: 'ae-btn ae-wide', onclick: async () => { if (confirm('Снять лот? Вещь вернётся в сумку.') && await lotAction('cancel', {id: l.id}, '↩️ Лот снят')) load(); }}, 'Снять с продажи') : ''));
      }
      if (tab === 'req') {
        const list = reqs || [];
        body.append(h('p', {class: 'ae-sub'}, 'Запросы на покупку вещей, которые показывали в общем чате. Золото покупателя уже зарезервировано: нажмите «Продать» — вещь уйдёт ему, золото придёт вам.'));
        if (!list.length) body.append(h('p', {class: 'ae-empty'}, 'Запросов нет.'));
        for (const r of list) { const it = {name: r.item.n, rarity: r.item.r, level: r.item.l, upgradeLevel: r.item.u, type: r.item.t, stats: r.item.s, gems: r.item.g};
          body.append(h('div', {class: 'ae-card ae-lot'}, lotItemRow(it),
            h('div', {class: 'ae-lot-info'}, h('span', {}, r.incoming ? `💰 ${r.buyer} предлагает ${fmt(r.price)} 🪙` : `Вы предложили ${fmt(r.price)} 🪙 · продавец ${r.seller}`),
              h('span', {}, r.status === 'pending' ? `⏳ ждёт ответа, до ${new Date(r.expires).toLocaleString('ru-RU', {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'})}` : r.status === 'done' ? '✅ Сделка состоялась' : r.status === 'declined' ? '✖️ Отказ' : r.status === 'expired' ? '⌛ Истёк' : '✖️ Отменён')),
            r.status !== 'pending' ? '' : r.incoming ? h('div', {class: 'ae-row'}, h('button', {type: 'button', class: 'ae-btn ae-primary ae-grow', onclick: async () => { if (await sellRequested(r)) load(); }}, '💰 Продать'),
              h('button', {type: 'button', class: 'ae-btn', onclick: async () => { if (await marketPost('request/decide', {id: r.id, accept: false}, 'Отказано')) load(); }}, 'Отказать'))
              : h('button', {type: 'button', class: 'ae-btn ae-wide', onclick: async () => { if (await marketPost('request/cancel', {id: r.id}, '↩️ Запрос отменён, золото вернулось')) load(); }}, 'Отменить запрос'))); }
      }
      if (tab === 'sell') {
        const list = (me()?.inventory || []).filter(sellable).sort((a, b) => (b.level || 0) - (a.level || 0));
        if (!pick) {
          body.append(h('p', {class: 'ae-note'}, 'Выберите вещь. Пока идут торги, она хранится у рынка — покупатель получит её, даже если вы не в игре.'));
          if (!list.length) body.append(h('p', {class: 'ae-empty'}, 'В сумке нет вещей для продажи (надетые и запертые вещи не подходят).'));
          for (const it of list) body.append(h('button', {type: 'button', class: 'ae-chat-item ae-equip-row', 'data-ae-rarity': it.rarity || 'common', onclick: () => { pick = it; st.rerender(); }}, ...lotItemRow(it).childNodes));
          return;
        }
        const start = h('input', {class: 'ae-input', type: 'number', min: '1', placeholder: 'Стартовая цена', value: String(Math.max(10, (pick.sellPrice || 10) * 3))});
        const buyout = h('input', {class: 'ae-input', type: 'number', min: '1', placeholder: 'Цена выкупа (необязательно)'});
        let hours = 24; const dur = h('div', {class: 'ae-tabs'}, [1, 6, 24, 48].map(v => h('button', {type: 'button', class: 'ae-tab' + (v === hours ? ' is-on' : ''), onclick: e => { hours = v; dur.querySelectorAll('.ae-tab').forEach(b => b.classList.toggle('is-on', b === e.currentTarget)); }}, `${v} ч`)));
        body.append(h('div', {class: 'ae-card'}, lotItemRow(pick)), h('b', {}, 'Стартовая цена'), start, h('b', {}, 'Выкуп сразу (необязательно)'), buyout, h('b', {}, 'Длительность'), dur,
          h('div', {class: 'ae-grid2'}, h('button', {type: 'button', class: 'ae-btn', onclick: () => { pick = null; st.rerender(); }}, '← Другая вещь'),
            h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: async ev => {
              const err = canAct(); if (err) return toast(err); ev.currentTarget.disabled = true;
              try { const id = await serverIdOf(pick); await api('/api/ae-market/lot', 'POST', {kind: 'auction', itemId: id, start: Math.floor(Number(start.value)), price: buyout.value ? Math.floor(Number(buyout.value)) : null, hours});
                dropFromBag(id); rememberGone([id]); toast('🔨 Лот выставлен на аукцион'); sfx.play('coins'); pick = null; tab = 'mine'; load(); }
              catch (e) { toast(cleanError(e)); ev.currentTarget.disabled = false; } }}, '🔨 Выставить')));
      }
    }, {cls: 'ae-hq-panel'});
    load();
  }
  // Chat: share an item for show, or put it up for sale (fixed price and/or offers).
  function openShareItem(item) {
    const st = openPanel('📢 Вещь в общий чат', body => {
      const price = h('input', {class: 'ae-input', type: 'number', min: '1', placeholder: 'Цена в золоте (пусто — только предложения)'});
      body.append(h('div', {class: 'ae-card'}, lotItemRow(item)),
        h('button', {type: 'button', class: 'ae-btn ae-wide', onclick: () => { closePanel(); shareItem(item); }}, '👀 Просто показать'),
        h('h3', {class: 'ae-h3'}, '💰 Продать через чат'), price,
        h('p', {class: 'ae-sub'}, 'Вещь уйдёт на хранение рынку. Игроки смогут сразу купить её за вашу цену или предложить свою — вы примете лучшее предложение. Золото придёт вам, вещь без продажи вернётся через 7 дней.'),
        h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', disabled: !sellable(item), onclick: async ev => {
          const err = canAct(); if (err) return toast(err); ev.currentTarget.disabled = true;
          try { const id = await serverIdOf(item), p = price.value ? Math.floor(Number(price.value)) : null;
            const r = await api('/api/ae-market/lot', 'POST', {kind: 'chat', itemId: id, price: p}); dropFromBag(id); rememberGone([id]);
            const compact = {id: r.lot.id, p, n: baseName(item), r: item.rarity, l: item.level || 1, u: item.upgradeLevel || 0, t: item.type, ...(item.gems?.length ? {g: item.gems} : {}), ...(item.twoHanded ? {th: 1} : {}), s: Object.fromEntries(Object.entries(item.stats || {}).filter(([, v]) => typeof v === 'number').slice(0, 6))};
            await api('/api/chat/global', 'POST', {text: `💰 Продаю: ${compact.n}${p ? ` — ${p} 🪙` : ' — жду предложений'} ⟦ae:l:${enc(compact)}⟧`});
            closePanel(); toast('Вещь выставлена в общем чате'); sfx.play('coins'); }
          catch (e) { toast(cleanError(e)); ev.currentTarget.disabled = false; } }}, sellable(item) ? '💰 Выставить на продажу' : 'Эту вещь нельзя продать'));
    });
  }
  const lotCache = new Map(); let lotFetch = null;
  function lotStatus(id) {
    const c = lotCache.get(id); if (c && Date.now() - c.at < 30e3) return c.lot;
    if (!lotFetch) { lotFetch = setTimeout(async () => { const ids = [...document.querySelectorAll('[data-ae-lot]')].map(e => e.dataset.aeLot); lotFetch = null; if (!ids.length) return;
      try { const r = await api('/api/ae-market/lots?ids=' + [...new Set(ids)].join(',')); const got = new Set(); for (const l of r.lots) { lotCache.set(l.id, {lot: l, at: Date.now()}); got.add(l.id); }
        for (const id of ids) if (!got.has(id)) lotCache.set(id, {lot: {status: 'gone'}, at: Date.now()});
        for (const el of document.querySelectorAll('[data-ae-lot]')) el.replaceWith(lotChatCard(JSON.parse(el.dataset.aeLotData))); } catch {} }, 250); }
    return c?.lot || null;
  }
  function lotChatCard(o) {
    const l = lotStatus(o.id), fake = {name: o.n, rarity: o.r, level: o.l, upgradeLevel: o.u, type: o.t, stats: o.s}, closed = l && l.status !== 'active';
    const buy = async e => { e.stopPropagation(); if (!confirm(`Купить «${o.n}» за ${o.p} 🪙?`)) return; if (await lotAction('buy', {id: o.id}, '🎁 Куплено — вещь в сумке')) lotCache.delete(o.id); };
    const offer = async e => { e.stopPropagation(); const prev = lotCache.get(o.id)?.lot?.myOffer;
      const v = prompt(prev ? `Вы уже предложили ${fmt(prev)} 🪙 за «${o.n}». Новая цена (разница зарезервируется):` : `Ваша цена за «${o.n}» (золото резервируется и вернётся, если продавец откажет):`, String(prev || (o.p ? Math.round(o.p * 0.8) : ''))); if (v == null) return;
      const price = Math.floor(Number(v)); if (!(price > 0)) return toast('Укажите цену.'); if (price === prev) return;
      if (await lotAction('offer', {id: o.id, price}, '💬 Предложение отправлено продавцу')) {
        const c = lotCache.get(o.id); lotCache.set(o.id, {lot: {...(c?.lot || {status: 'active'}), myOffer: price}, at: Date.now()});
        for (const el of document.querySelectorAll('[data-ae-lot]')) if (el.dataset.aeLot === o.id) el.replaceWith(lotChatCard(o)); } };
    return h('div', {class: 'ae-chat-item ae-chat-lot' + (closed ? ' is-closed' : ''), 'data-ae-rarity': o.r || 'common', 'data-ae-lot': o.id, 'data-ae-lot-data': JSON.stringify(o), onclick: e => e.stopPropagation()},
      h('img', {src: iconFor(fake) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(fake)}),
      h('span', {class: 'ae-grow'}, h('b', {}, `${o.n}${o.u ? ' +' + o.u : ''}`), h('small', {}, `${RAR_RU[o.r] || o.r || ''} · ур. ${o.l}${o.th ? ' · 🗡️ двуручное' : ''}`), h('small', {class: 'ae-chat-item-stats'}, statLine(o.s) || ''),
        h('small', {class: 'ae-lot-price'}, closed ? (l.status === 'sold' ? `✅ Продано${l.soldPrice ? ` за ${fmt(l.soldPrice)} 🪙` : ''}` : '✖️ Снято с продажи') : o.p ? `💰 ${fmt(o.p)} 🪙` : '💬 Ждёт предложений')),
      closed ? '' : l?.mine ? h('button', {type: 'button', class: 'ae-btn', onclick: e => { e.stopPropagation(); openAuction('mine'); }}, l.offers?.length ? `Предложения: ${l.offers.length}` : 'Ваш лот')
        : h('span', {class: 'ae-lot-btns'}, o.p ? h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: buy}, 'Купить') : '', h('button', {type: 'button', class: 'ae-btn', onclick: offer}, l?.myOffer ? `Ваша: ${fmt(l.myOffer)}` : 'Своя цена')));
  }
  // Market screen: wallet controls + auction entry next to the market wallet line; a friendly fix for «not enough in the wallet».
  function injectMarketTools() {
    const main = document.querySelector('main'); if (!main) return;
    if (document.hidden) return;
    const line = [...main.querySelectorAll('p, div, span')].find(e => /^Кошелёк рынка:/.test((e.textContent || '').trim()) && (e.textContent || '').length < 60 && !e.querySelector('button, p, div'));
    for (const el of main.querySelectorAll('[data-ae-lot]')) { const c = lotCache.get(el.dataset.aeLot); if (!c || Date.now() - c.at > 30e3) lotStatus(el.dataset.aeLot); }
    if (line && !line.parentElement.querySelector(':scope > [data-ae-market-tools]')) line.after(h('div', {class: 'ae-market-one', 'data-ae-market-tools': '1'},
      h('small', {}, `🪙 Покупки оплачиваются золотом героя, выручка от продаж приходит туда же. Налог продавца 3% (с Premium 0%).`),
      h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', onclick: () => openAuction()}, '🔨 Аукцион и мои лоты')));
    if (line) line.classList.add('ae-hide');
    for (const el of main.querySelectorAll('p')) if (!el.dataset.aeOneGold && /отдельный серверный кошел[её]к рынка|Золото из локального сохранения/.test(el.textContent || '')) { el.dataset.aeOneGold = '1'; el.classList.add('ae-hide'); }
    for (const el of main.querySelectorAll('p, span, div')) if (!el.childElementCount && /^(Кошел[её]к рынка|Ваш кошел[её]к рынка)\b/.test((el.textContent || '').trim()) && el !== line) el.classList.add('ae-hide');
    for (const el of main.querySelectorAll('p, div, span')) if (!el.childElementCount && /Недостаточно золота в кошельке рынка/.test(el.textContent || '') && !el.dataset.aeWalletFix) {
      el.dataset.aeWalletFix = '1'; el.classList.add('ae-hide');
    }
  }
  setInterval(() => { if (document.hidden) return; for (const el of document.querySelectorAll('[data-ae-lot]')) { const c = lotCache.get(el.dataset.aeLot); if (!c || Date.now() - c.at > 15e3) { lotCache.delete(el.dataset.aeLot); lotStatus(el.dataset.aeLot); } } }, 15000);
  // «Купить» on a market listing: if the wallet is short, offer to top it up first and then buy.
  document.addEventListener('click', async e => {
    const btn = e.target.closest?.('main button'); if (!btn || btn.dataset.aeBuyOk || !/^Купить$/.test((btn.textContent || '').trim())) return;
    let card = btn; for (let i = 0; i < 5 && card && !/Продавец:/.test(card.textContent || ''); i++) card = card.parentElement;
    if (!card || !/Продавец:/.test(card.textContent || '')) return;
    const m = (card.textContent || '').replace(/ /g, ' ').match(/(\d[\d ]*)\s*Купить/); const price = m ? Number(m[1].replace(/ /g, '')) : 0; if (!price) return;
    e.preventDefault(); e.stopImmediatePropagation();
    if (walletBusy) return; walletBusy = true;
    try { if (!(await ensureWallet(price))) return; btn.dataset.aeBuyOk = '1'; btn.click(); setTimeout(() => { delete btn.dataset.aeBuyOk; }, 500); }
    catch (err) { toast(cleanError(err)); }
    finally { setTimeout(() => { walletBusy = false; sweepWallet(true); }, 4000); }
  }, true);
  function renderChatItems() {
    for (const el of document.querySelectorAll('main *, .game-dialog-backdrop *')) {
      if (!el.childElementCount && COOP_RE.test(el.textContent || '') && !el.closest('.ae-chat-item, textarea, input')) {
        const m = el.textContent.match(COOP_RE), o = dec(m[1]);
        if (o && o.r) { const before = el.textContent.replace(COOP_RE, '').replace(/🛡️ Ищу отряд в «[^»]*» \(ур\. [^)]*\)/, '').trim(); el.replaceChildren(before ? h('span', {}, before + ' ') : '', coopCard(o)); continue; }
      }
      if (!el.childElementCount && CLAN_RE.test(el.textContent || '') && !el.closest('.ae-chat-item, textarea, input')) {
        const m = el.textContent.match(CLAN_RE), o = dec(m[1]);
        if (o && o.c) { const before = el.textContent.replace(CLAN_RE, '').replace(/🛡️ Клан \[[^\]]*\] «[^»]*» набирает героев/, '').trim(); el.replaceChildren(before ? h('span', {}, before + ' ') : '', clanChatCard(o)); continue; }
      }
      if (!el.childElementCount && LOT_RE.test(el.textContent || '') && !el.closest('.ae-chat-item, textarea, input')) {
        const m = el.textContent.match(LOT_RE), o = dec(m[1]);
        if (o && o.id) { const before = el.textContent.replace(LOT_RE, '').replace(/💰 Продаю: .*$/, '').trim(); el.replaceChildren(before ? h('span', {}, before + ' ') : '', lotChatCard(o)); continue; }
      }
      if (el.childElementCount || !TOKEN_RE.test(el.textContent || '') || el.closest('.ae-chat-item, textarea, input')) continue;
      const m = (el.textContent || '').match(TOKEN_RE), o = m && dec(m[1]); if (!o) continue;
      const before = el.textContent.replace(TOKEN_RE, '').trim();
      el.replaceChildren(before ? h('span', {}, before + ' ') : '', itemCard(o));
    }
  }
  let lastTileId = null;
  document.addEventListener('pointerdown', e => { const t = e.target.closest?.('[data-inventory-item]'); if (t) lastTileId = t.getAttribute('data-inventory-item'); }, true);
  function injectShareButton() {
    if (!lastTileId) return;
    const item = findItem(lastTileId); if (!item) return;
    const dialogs = [...document.querySelectorAll('.game-dialog-backdrop, .bottom-sheet-backdrop, .fixed.inset-0')].filter(d => (d.textContent || '').includes(baseName(item)) && d.querySelector('button'));
    for (const d of dialogs) {
      if (d.querySelector('[data-ae-share]')) continue;
      const btns = [...d.querySelectorAll('button')].filter(b => /Надеть|Снять|Продать|Разобрать|Запереть|Отпереть|Экипировать|Защитить|кузниц/i.test(b.textContent || ''));
      const anchor = btns[btns.length - 1]; if (!anchor) continue;
      const styleFrom = btns.filter(b => !b.disabled && !/Экипировать/.test(b.textContent || '')).pop() || anchor;
      anchor.parentElement.insertBefore(h('button', {type: 'button', class: styleFrom.className.replace(/\bopacity-\S+|\bdisabled:\S+/g, '') + ' ae-share', 'data-ae-share': '1', onclick: () => openShareItem(findItem(lastTileId) || item)}, '📢 В чат'), anchor.nextSibling);
    }
  }

  // ---------- PvP tab: challenge by nickname ----------
  function injectPvp() {
    for (const el of document.querySelectorAll('main *')) {
      if (el.childElementCount || !/^(PvP с игроками|Дуэли игроков|PvP — игроки|Рейтинг PvP)/.test((el.textContent || '').trim()) || !el.offsetParent) continue;
      let host = el; while (host.parentElement && host.parentElement.tagName !== 'MAIN') host = host.parentElement;
      if (!host.parentElement || host.closest('button') || host.querySelector('[data-ae-duel]')) continue;
      host.prepend(h('button', {type: 'button', class: 'ae-coop-card', 'data-ae-duel': '1', onclick: () => openDuel()}, h('span', {class: 'ae-entry-icon'}, '⚔️'),
        h('span', {class: 'ae-grow'}, h('b', {}, 'Дуэль по нику'), h('small', {}, 'Бросьте вызов любому герою — пошаговый бой')), h('span', {class: 'ae-coop-go'}, '›')));
    }
  }


  // ================= batch 6 =================
  // ---------- travel screen: rotating banners with tips ----------
  const TIPS = ['Защищайтесь перед сильным ударом — прогноз приёма врага показан над кнопками боя.', 'Пиво в таверне восстанавливает энергию, но на несколько боёв снижает атаку и защиту.',
    'Одинаковые вещи объединяются прямо в Сумке: каждая ★ даёт +10% к характеристикам.', 'Заточка до +5 — без материалов и всегда успешна. Выше +5 понадобится руда из шахты.',
    'Осколки вознесения падают с боссов и элит — копите их для рангов на арене.', 'В кооп-подземельях лидер выбирает путь: неверная тропа может стоить отряду здоровья.',
    'Билеты арены обновляются в 00:00 UTC — не забывайте их тратить.', 'Друзей можно позвать в кооп одним нажатием — бот пришлёт им приглашение.',
    '«Густой туман» даёт больше добычи, но засады в нём опаснее.', 'Перед походом проверьте зелья: в бою они спасают от поражения.',
    'Спутники дают пассивные бонусы — Фею можно создать уже с 15 уровня горного дела.', 'Вызовите любого героя на дуэль по нику в разделе PvP на арене.',
    'Промокоды из канала t.me/Aethelgardo дают золото, осколки и Premium.', 'Лишние вещи продавайте на рынке — предмет можно показать в общем чате.',
    'Новые земли открываются с уровнем — следите за рекомендуемым уровнем локации.'];
  function decorateTravel() {
    for (const card of document.querySelectorAll('.fantasy-travel-overlay > section, .world-travel-overlay > div')) {
      if (card.querySelector(':scope > .ae-travel')) continue;
      let i = Number(localStorage.getItem('aeth_travel_i') || 0); localStorage.setItem('aeth_travel_i', String(i + 1));
      let tip = Number(localStorage.getItem('aeth_tip_i') || -1) + 1; if (tip >= TIPS.length) tip = 0; localStorage.setItem('aeth_tip_i', String(tip));
      card.prepend(h('figure', {class: 'ae-travel'}, h('div', {class: 'ae-travel-pic'}, h('img', {src: `/assets/travel/travel-${(i % 5) + 1}.webp`, alt: ''}), h('figcaption', {}, h('small', {}, `Совет ${tip + 1} из ${TIPS.length}`), TIPS[tip]))));
      card.classList.add('ae-travel-card');
    }
  }

  // ---------- tavern: stronger drink ----------
  function injectTavern() {
    const beer = [...document.querySelectorAll('main *')].find(e => !e.childElementCount && /^Кружка пива$/.test((e.textContent || '').trim()) && e.offsetParent);
    if (!beer) return;
    let card = beer; for (let i = 0; i < 6 && card && !card.querySelector('button'); i++) card = card.parentElement;
    if (!card) return;
    const p = me(), full = p && p.energy >= p.maxEnergy, mugs = p?.intoxication?.mugs || 0;
    const have = card.parentElement.querySelector(':scope > [data-ae-moonshine] [data-ae-drink]'); if (have) { if (have.disabled !== !!full) have.disabled = !!full; return; }
    const btn = card.querySelector('button[data-drink-beer]');
    const block = h('div', {class: 'tavern-beer-row ae-moonshine', 'data-ae-moonshine': '1'}, h('span', {class: 'ae-moon-thumb'}, '🥃'),
      h('div', {class: 'tavern-beer-copy'}, h('h3', {}, 'Гномий самогон'), h('p', {class: 'tavern-beer-benefits'}, '+25 энергии · −15% на 5 боёв')),
      h('button', {type: 'button', class: btn?.className || '', 'data-ae-drink': '1', disabled: full, onclick: drinkMoonshine}, 'Выпить'));
    card.parentElement.insertBefore(block, card.nextSibling);
    const det = card.parentElement.querySelector('.tavern-beer-details');
    if (det && !det.querySelector('[data-ae-moon-info]')) det.append(h('p', {'data-ae-moon-info': '1'}, 'Гномий самогон: +25 энергии, но −15% атаки и защиты на 5 боёв (как три кружки). Опьянение копится, максимум −50%.'));
  }
  // ---------- 📜 the kingdom board (server: tgcloud/lib/npc.js): results of players and NPCs, and who is online ----------
  let boardData = null, boardAt = 0, boardBusy = false;
  async function loadBoard(force) {
    if (boardBusy || (!force && Date.now() - boardAt < 45e3)) return boardData;
    boardBusy = true; try { boardData = await api('/api/ae-board'); boardAt = Date.now(); } catch {} finally { boardBusy = false; }
    return boardData;
  }
  const onlineText = o => o ? `🟢 В королевстве: ${o.players} ${plural(o.players, 'игрок', 'игрока', 'игроков')} · ${o.npc} NPC` : '🟢 В королевстве';
  function paintBoardStrip() {
    const head = document.querySelector('#tavern-chat .chat-header'); if (!head) return;
    let strip = document.querySelector('#tavern-chat [data-ae-board]');
    if (!strip) { strip = h('button', {type: 'button', class: 'ae-board-strip', 'data-ae-board': '1', onclick: () => openBoard()}); head.after(strip); }
    const d = boardData, last = d?.items?.[0];
    const html = `<b>${onlineText(d?.online)}</b><span>📜 ${last ? `${last.icon} ${esc(last.text)}` : 'Доска королевства'}</span>`;
    if (strip.innerHTML !== html) strip.innerHTML = html;
    loadBoard().then(() => { if (boardData && boardData !== d) paintBoardStrip(); });
  }
  setInterval(() => { if (!document.hidden && document.querySelector('#tavern-chat')) try { paintBoardStrip(); } catch {} }, 2000);
  function openBoard() {
    openPanel('📜 Доска королевства', body => {
      const d = boardData;
      body.append(h('p', {class: 'ae-note'}, 'Важные события королевства: новые герои, уровни, рекорды Орды, захваченные земли, итоги недели. Здесь и живые игроки, и NPC — жители королевства с пометкой «NPC».'));
      if (d?.online) body.append(h('div', {class: 'ae-pill'}, onlineText(d.online)));
      if (!d) { body.append(h('p', {class: 'ae-empty'}, 'Загрузка…')); loadBoard(true).then(() => openPanelState && openBoard()); return; }
      if (!d.items.length) body.append(h('p', {class: 'ae-empty'}, 'Пока пусто — станьте первым!'));
      for (const it of d.items) body.append(h('div', {class: 'ae-board-row' + (it.npc ? ' is-npc' : '')}, h('span', {class: 'ae-board-ico'}, it.icon),
        h('div', {class: 'ae-grow'}, h('span', {}, it.text), h('small', {}, agoText(it.at)))));
    }, {cls: 'ae-hq-panel'});
    loadBoard(true).then(() => { if (openPanelState?.root?.querySelector('[aria-label="📜 Доска королевства"]')) openPanelState.rerender(); });
  }
  // Modern style: the tall sticky header leaves little room, so on entering the tavern the page scrolls the chat
  // up under the header and the message list fills the rest of the screen.
  let tavernSeen = null;
  function fitTavernChat() {
    const chat = document.querySelector('#tavern-chat .chat-header'); if (!chat) { tavernSeen = null; return; }
    const head = document.querySelector('header.game-header'), nav = document.querySelector('nav.game-nav'), z = pageZoom(), root = document.documentElement.style;
    const setVar = (k, v) => { if (root.getPropertyValue(k) !== v + 'px') root.setProperty(k, v + 'px'); };
    if (nav) setVar('--ae-nav-h', Math.round(nav.getBoundingClientRect().height / z));
    if (tavernSeen === chat) return; tavernSeen = chat;
    setTimeout(() => {
      const form = document.querySelector('#tavern-chat .chat-composer'), px = el => el ? el.getBoundingClientRect().height / z : 0; // first room for a full screen of messages
      root.setProperty('--ae-chat-h', Math.max(240, Math.round(innerHeight - px(nav) - px(form) - px(chat) - 30)) + 'px');
      window.scrollBy({top: (chat.getBoundingClientRect().top - 6) / z});                  // chat header to the top of the screen…
      requestAnimationFrame(() => { const hb = head ? head.getBoundingClientRect() : null, stuck = hb && hb.top >= -1 && hb.bottom > 8;
        if (stuck) window.scrollBy({top: (chat.getBoundingClientRect().top - hb.bottom - 6) / z}); // …or just under the header if it stays on screen
        sizeTavernStream(); });
    }, 350);
  }
  // the message list ends right above the message box, which ends right above the bottom bar
  function sizeTavernStream() {
    const st = document.querySelector('#tavern-chat .chat-stream'), form = document.querySelector('#tavern-chat .chat-composer'), nav = document.querySelector('nav.game-nav'); if (!st) return;
    const z = pageZoom(), bottom = nav ? nav.getBoundingClientRect().top : innerHeight * z, formH = form ? form.getBoundingClientRect().height : 56;
    const h = Math.max(240, Math.round((bottom - formH - 14 - st.getBoundingClientRect().top) / z));
    document.documentElement.style.setProperty('--ae-chat-h', h + 'px');
  }
  // ---------- global chat: tap a message for actions, replies with a quote, @mentions, day separators, «new» pill, unread badge ----------
  window.__aeChatErr = msg => toast(cleanError(msg));
  // combat log: «96 физического урона» instead of «96 PHYSICAL урона» (stage38)
  // uk: the game's own dictionary translates the old upper-case words, so they are passed through unchanged
  const isUkLang = () => document.documentElement.lang === 'uk';
  const DMG_RU = {physical: 'физического', magic: 'магического', magical: 'магического', fire: 'огненного', ice: 'ледяного', frost: 'ледяного', lightning: 'электрического', poison: 'ядовитого', dark: 'тёмного', shadow: 'тёмного', holy: 'светлого', light: 'светлого', true: 'чистого', pure: 'чистого'};
  const FX_RU = {fortify: 'Укрепление', vulnerability: 'Уязвимость', stun: 'Оглушение', poison: 'Яд', burn: 'Горение', fury: 'Ярость', shield: 'Щит', bleed: 'Кровотечение', weaken: 'Ослабление', slow: 'Замедление'};
  const FX_UK = {fortify: 'Зміцнення', vulnerability: 'Вразливість', stun: 'Оглушення', poison: 'Отрута', burn: 'Горіння', fury: 'Лють', shield: 'Щит', bleed: 'Кровотеча', weaken: 'Послаблення', slow: 'Сповільнення'};
  window.__aeFxRu = t => { const k = String(t || '').toLowerCase(); return (isUkLang() ? FX_UK : FX_RU)[k] || String(t || ''); };
  window.__aeDmgRu = t => isUkLang() ? String(t || '').toUpperCase() : DMG_RU[String(t || '').toLowerCase()] || String(t || '').toLowerCase();
  const chatSeenKey = () => 'aeth_chat_seen_' + uid();
  let chatLastKnown = 0;
  const chatSeen = () => Number(localStorage.getItem(chatSeenKey())) || 0;
  function markChatSeen(id) { id = Number(id) || 0; if (id > chatSeen()) localStorage.setItem(chatSeenKey(), String(id)); if (id > chatLastKnown) chatLastKnown = id; paintChatBadge(); }
  function paintChatBadge() {
    const fab = document.querySelector('.ae-chat-fab'); if (!fab) return;
    const n = chatSeen() ? Math.max(0, chatLastKnown - chatSeen()) : 0; let b = fab.querySelector('.ae-chat-fab-n');
    if (!n) { b?.remove(); return; }
    if (!b) { b = h('b', {class: 'ae-chat-fab-n'}); fab.append(b); }
    const t = n > 9 ? '9+' : String(n); if (b.textContent !== t) b.textContent = t;
  }
  function chatPulse(last) { if (!(last > 0) || !uid()) return; chatLastKnown = Math.max(chatLastKnown, last); if (!chatSeen()) localStorage.setItem(chatSeenKey(), String(last)); paintChatBadge(); }
  const chatForm = () => document.querySelector('#tavern-chat .chat-composer');
  function setChatInput(v) {
    const inp = chatForm()?.querySelector('input, textarea'); if (!inp) return;
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(inp), 'value').set.call(inp, v); inp.dispatchEvent(new Event('input', {bubbles: true})); inp.focus();
  }
  const msgInfo = m => ({id: m.dataset.aeMid, uid: m.dataset.aeAuthor, own: m.classList.contains('is-own'),
    name: (m.querySelector('.chat-sender')?.textContent || 'Игрок').replace(/👑/g, '').trim(), text: (m.querySelector('.chat-message-text')?.textContent || '').trim()});
  // a zero-height layer right above the message box holds the reply bar and the «new» pill (the box itself is sticky)
  function chatFloat() {
    const form = chatForm(); if (!form) return null;
    let w = form.previousElementSibling?.classList.contains('ae-chat-float') ? form.previousElementSibling : null;
    if (!w) { w = h('div', {class: 'ae-chat-float'}); form.before(w); }
    return w;
  }
  function paintReplyBar() {
    const form = chatFloat(), r = window.__aeChatReply; if (!form) return;
    let bar = form.querySelector('.ae-chat-replybar');
    if (!r) { bar?.remove(); form.classList.remove('ae-has-reply'); return; }
    if (bar && bar.dataset.id === r.id) return; bar?.remove();
    bar = h('div', {class: 'ae-chat-replybar', 'data-id': r.id}, h('span', {class: 'ae-grow'}, '↩️ Ответ ', h('b', {}, r.name), h('small', {}, r.text.slice(0, 70) || '…')),
      h('button', {type: 'button', 'aria-label': 'Отменить ответ', onclick: e => { e.preventDefault(); window.__aeChatReply = null; paintReplyBar(); }}, '×'));
    form.classList.add('ae-has-reply'); form.prepend(bar);
  }
  addEventListener('ae-chat-sent', () => { paintReplyBar(); const st = document.querySelector('#tavern-chat .chat-stream'); if (st) setTimeout(() => { st.scrollTop = st.scrollHeight; }, 60); });
  function chatActions(m) {
    const x = msgInfo(m); if (!x.id || m.dataset.aeGone || m.classList.contains('is-del')) return;
    const mine = x.own || x.uid === uid(), admin = uid() === '437290420';
    const act = (icon, label, fn, cls = '') => h('button', {type: 'button', class: 'ae-btn ae-wide ' + cls, onclick: () => { closePanel(); fn(); }}, icon + ' ' + label);
    openPanel('💬 Сообщение', body => {
      body.append(h('div', {class: 'ae-chat-preview'}, h('b', {}, x.name), h('p', {}, x.text.slice(0, 300))),
        act('↩️', 'Ответить', () => { window.__aeChatReply = {id: x.id, name: x.name, text: x.text}; paintReplyBar(); setChatInput(chatForm()?.querySelector('input')?.value || ''); }, 'ae-primary'),
        mine ? '' : act('@', 'Упомянуть', () => { const cur = chatForm()?.querySelector('input')?.value || ''; setChatInput(`${cur && !cur.endsWith(' ') ? cur + ' ' : cur}@${x.name} `); }),
        mine ? '' : act('👤', 'Карточка героя', () => openPlayerCard(x.uid, x.name)),
        mine ? '' : act('✉️', 'Написать лично', () => openChat({id: x.uid, name: x.name})),
        navigator.clipboard ? act('📋', 'Скопировать текст', () => navigator.clipboard.writeText(x.text).then(() => toast('Текст скопирован'), () => {})) : '',
        mine || admin ? act('🗑', mine ? 'Удалить моё сообщение' : 'Удалить (админ)', async () => {
          try { await api('/api/ae-chat/delete', 'POST', {id: x.id}); m.dataset.aeGone = '1'; toast('Сообщение удалено'); } catch (e) { toast(cleanError(e)); }
        }, 'ae-danger') : '');
    }, {cls: 'ae-chat-menu'});
  }
  const dayLabel = d => { const t = new Date(), y = new Date(t - 864e5); return d.toDateString() === t.toDateString() ? 'Сегодня' : d.toDateString() === y.toDateString() ? 'Вчера' : d.toLocaleDateString('ru-RU', {day: 'numeric', month: 'long'}); };
  function decorateChat() {
    const st = document.querySelector('#tavern-chat .chat-stream'); if (!st) return;
    if (!st.dataset.aeChatOn) {
      st.dataset.aeChatOn = '1';
      st.addEventListener('click', e => {
        const q = e.target.closest('.ae-chat-quote');
        if (q) { const src = st.querySelector(`.chat-message[data-ae-mid="${q.dataset.aeReply}"]`); if (src) { src.scrollIntoView({block: 'center', behavior: 'smooth'}); src.classList.add('ae-flash'); setTimeout(() => src.classList.remove('ae-flash'), 1400); } else toast('Это сообщение уже ушло из истории.'); return; }
        const m = e.target.closest('.chat-message[data-ae-mid]');
        if (!m || e.target.closest('.ae-nick, .ae-nick-ava, .ae-chat-item, .ae-clan-tag, button, a, input')) return;
        chatActions(m);
      });
      // stuck to the bottom unless the player scrolled up: avatars, levels and cards drawn later make the list taller
      // stuck to the bottom only until the player moves the list: any move up, or a finger on it, lets go
      st.dataset.aeStick = '1'; st._aeTop = st.scrollTop; st._aeH = st.scrollHeight; st._aeTouch = 0;
      const hold = () => { st._aeTouch = Date.now() + 60000; st.dataset.aeStick = '0'; }, free = () => { st._aeTouch = Date.now() + 1200; };
      st.addEventListener('touchstart', hold, {passive: true}); st.addEventListener('touchend', free, {passive: true}); st.addEventListener('touchcancel', free, {passive: true});
      st.addEventListener('wheel', e => { st._aeTouch = Date.now() + 1200; if (e.deltaY < 0) st.dataset.aeStick = '0'; }, {passive: true});
      st.addEventListener('touchmove', () => { st._aeTouch = Math.max(st._aeTouch || 0, Date.now() + 1200); }, {passive: true});
      st.addEventListener('pointerdown', hold, {passive: true}); st.addEventListener('pointerup', free, {passive: true});
      st.addEventListener('scroll', () => { const near = st.scrollHeight - st.scrollTop - st.clientHeight < 24, up = st.scrollTop < (st._aeTop || 0) - 1; st._aeTop = st.scrollTop;
        const user = Date.now() < (st._aeTouch || 0);   // a finger / wheel right now (not the browser's own scroll anchoring)
        if (up && user) st.dataset.aeStick = '0'; else if (near && !user) st.dataset.aeStick = '1';
        if (near) decorateChat(); }, {passive: true});
    }
    // pull down only when the list grew (new messages, cards drawn later) and nobody is touching it
    { const grew = st.scrollHeight > (st._aeH || 0); st._aeH = st.scrollHeight;
      if (grew && st.dataset.aeStick === '1' && Date.now() > (st._aeTouch || 0) && st.scrollHeight - st.scrollTop - st.clientHeight > 2) { st.scrollTop = st.scrollHeight; st._aeTop = st.scrollTop; } }
    paintReplyBar();
    const msgs = st.querySelectorAll('.chat-message[data-ae-mid]'); if (!msgs.length) return;
    const myName = (me()?.name || '').trim().toLowerCase(); let prevDay = '';
    for (const m of msgs) {
      const at = new Date(m.dataset.aeAt || ''), day = isNaN(at) ? prevDay : at.toDateString(), lbl = day && day !== prevDay ? dayLabel(at) : '';
      if ((m.dataset.aeDay || '') !== lbl) { if (lbl) m.dataset.aeDay = lbl; else delete m.dataset.aeDay; }
      prevDay = day;
      if (m.classList.contains('is-own')) continue;
      const txt = (m.querySelector('.chat-message-text')?.textContent || '').toLowerCase(), qn = (m.querySelector('.ae-chat-quote > b')?.textContent || '').trim().toLowerCase();
      const hit = !!myName && (txt.includes('@' + myName) || qn === myName);
      if (m.classList.contains('ae-mention') !== hit) m.classList.toggle('ae-mention', hit);
    }
    // «↓ Новые сообщения» when something arrives while the player reads older messages
    const last = Number(msgs[msgs.length - 1].dataset.aeMid) || 0, near = st.scrollHeight - st.scrollTop - st.clientHeight < 64, form = chatFloat();
    let pill = form?.querySelector('.ae-chat-newpill');
    if (near) { markChatSeen(last); st.dataset.aeSeen = String(last); pill?.remove(); return; }
    if (!st.dataset.aeSeen) { st.dataset.aeSeen = String(last); markChatSeen(last); return; }
    const fresh = [...msgs].filter(m => Number(m.dataset.aeMid) > Number(st.dataset.aeSeen) && !m.classList.contains('is-own')).length;
    if (!fresh || !form) { pill?.remove(); return; }
    if (!pill) { pill = h('button', {type: 'button', class: 'ae-chat-newpill', onclick: e => { e.preventDefault(); st.scrollTo({top: st.scrollHeight, behavior: 'smooth'}); }}); form.append(pill); }
    const t = `↓ Новые: ${fresh}`; if (pill.textContent !== t) pill.textContent = t;
  }
  setInterval(() => { if (!document.hidden) try { decorateChat(); } catch (e) { console.warn('ae chat', e); } }, 800);
  // Telegram expands the app after start, the keyboard opens and closes: the message list follows the window height
  { let t = 0; const refit = () => { clearTimeout(t); t = setTimeout(() => { if (!document.querySelector('#tavern-chat .chat-stream')) return; try { sizeTavernStream(); decorateChat(); } catch {} }, 300); };
    addEventListener('resize', refit); window.visualViewport?.addEventListener('resize', refit); try { window.Telegram?.WebApp?.onEvent?.('viewportChanged', refit); } catch {} }
  function drinkMoonshine() {
    const b = B(), p = me(); if (!b || !p) return;
    if (p.worldPlace !== 'settlement' || p.worldJourney || document.documentElement.hasAttribute('data-in-combat')) return toast('Таверна работает только в поселении.');
    if (p.energy >= p.maxEnergy) return toast('Энергия полна. Самогон сейчас не нужен.');
    b.setPlayer(cur => cur && cur.energy < cur.maxEnergy ? {...cur, energy: Math.min(cur.maxEnergy, cur.energy + 25), flightPenalty: cur.flightPenalty ? {...cur.flightPenalty, battlesLeft: 0} : cur.flightPenalty,
      intoxication: {mugs: Math.min(10, (cur.intoxication?.mugs || 0) + 3), battlesLeft: Math.max(5, cur.intoxication?.battlesLeft || 0)}} : cur);
    b.sound?.playEnergyRefill?.(); toast('🥃 +25 энергии. Голова кружится: атака и защита снижены на 5 боёв.');
  }

  // ---------- events from the server: popups + admin-granted levels ----------
  const appliedKey = () => 'aeth_events_applied_' + uid();
  function applyEvent(e) {
    let done; try { done = new Set(JSON.parse(localStorage.getItem(appliedKey()) || '[]')); } catch { done = new Set(); }
    if (done.has(e.id)) return; done.add(e.id); localStorage.setItem(appliedKey(), JSON.stringify([...done].slice(-200)));
    const b = B();
    if (e.kind === 'admin_level' && b) {
      const target = Number(e.data?.level) || 0;
      b.setPlayer(p => { if (!p || !target || target === (p.level || 1)) return p;
        // lower: set it straight (an admin override, the cloud guard lets it through below)
        if (target < (p.level || 1)) return {...p, level: target, exp: 0, nextExp: Math.max(160, Math.round(160 * target ** 2.05)), ...(target < 120 ? {paragon: 0, paragonExp: 0} : {})};
        if (!b.gainExp) return p; let x = p; for (let i = 0; i < 130 && (x.level || 1) < target; i++) x = b.gainExp(x, Math.max(1, (x.nextExp || 100) - (x.exp || 0))).player; return x; });
      cloudForce = true; setTimeout(() => cloudPush(), 1500);
    }
    if (e.kind === 'market-item') setTimeout(refreshServerBag, 300);
    if (e.kind === 'market' || e.kind === 'auction-outbid') setTimeout(() => sweepWallet(true), 800);
    if (e.kind === 'trade_paid' && b) { if (!tradeDone().has('paid:' + e.data?.offerId)) { markTrade('paid:' + e.data?.offerId); b.setPlayer(p => p && {...p, gold: (p.gold || 0) + (Number(e.data?.gold) || 0)}); } }
    if (e.kind === 'trade_return' && b && e.data?.item) { if (!tradeDone().has('ret:' + e.data.offerId)) { markTrade('ret:' + e.data.offerId); giveItem(e.data.item); } }
    const act = eventAction(e) || [null, null];
    popup({icon: e.icon || '🔔', text: e.text, act: act[0], fn: act[1]});
  }

  // ---------- admin: give level ----------
  function adminLevelBlock() {
    let picked = null; const list = h('div', {class: 'ae-admin-list'}), status = h('div', {class: 'ae-sub'}, 'Игрок не выбран');
    const search = h('input', {class: 'ae-input', placeholder: 'Имя, @username или ID'}), lvl = h('input', {class: 'ae-input', type: 'number', min: '1', max: '120', value: '10', 'aria-label': 'Уровень'});
    const find = async () => { try { const r = (await api('/api/admin/players?search=' + encodeURIComponent(search.value.trim()))).players || []; list.replaceChildren(...r.slice(0, 6).map(pl => h('button', {type: 'button', class: 'ae-row ae-card ae-click', onclick: () => { picked = pl; status.textContent = `Выбран: ${pl.characterName || pl.displayName} · сейчас ур. ${pl.level}`; }},
      h('b', {class: 'ae-grow'}, pl.characterName || pl.displayName || 'Игрок'), h('span', {class: 'ae-sub'}, `ур. ${pl.level}`)))); } catch (e) { toast(cleanError(e)); } };
    search.addEventListener('keydown', e => e.key === 'Enter' && find());
    const give = async () => { if (!picked) return toast('Выберите игрока.'); const level = Number(lvl.value); if (!confirm(`Установить ${picked.characterName || picked.displayName} уровень ${level}?`)) return;
      try { await api('/api/admin/players/level', 'POST', {targetId: picked.telegramId, level}); toast(`Готово: уровень ${level} применится при входе игрока в игру`); } catch (e) { toast(cleanError(e)); } };
    return h('section', {class: 'ae-admin-premium', 'data-ae-admin-level': '1'}, h('div', {class: 'ae-h3'}, '🎖️ Выдать уровень игроку'), h('div', {class: 'ae-sub'}, 'Только повышение. Уровень применится, когда игрок откроет игру (в течение минуты, если он в сети).'),
      h('div', {class: 'ae-row'}, search, h('button', {class: 'ae-btn', type: 'button', onclick: find}, 'Найти')), list, status, h('div', {class: 'ae-row'}, h('span', {class: 'ae-sub'}, 'Уровень'), lvl, h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: give}, 'Выдать')));
  }


  // ================= batch 7 =================
  // ---------- quick access bar: duels + co-op on Arena and World screens ----------
  function quickBar() {
    return h('div', {class: 'ae-quick', 'data-ae-quick': '1'},
      h('button', {type: 'button', class: 'ae-quick-btn', onclick: () => openDuel()}, h('span', {}, '⚔️'), h('b', {}, 'Дуэли'), h('small', {}, 'PvP по нику')),
      h('button', {type: 'button', class: 'ae-quick-btn', onclick: () => openCoop()}, h('span', {}, '🤝'), h('b', {}, 'Кооп'), h('small', {}, 'Подземелья отрядом')),
      h('button', {type: 'button', class: 'ae-quick-btn', onclick: () => openHorde()}, h('span', {}, '🌕'), h('b', {}, 'Орда'), h('small', {}, 'быстрые бои')),
      h('button', {type: 'button', class: 'ae-quick-btn', 'data-ae-quests-btn': '1', onclick: () => openSpecialQuests()}, h('span', {}, '📜'), h('b', {}, 'Задания'), h('small', {}, 'кооп, PvP, орда'), questBadge()));
  }
  // ---------- special quests: co-op and PvP ----------
  let questCache = null;
  const questBadge = () => { const n = (questCache || []).filter(q => !q.claimed && q.progress >= q.need).length; return n ? h('i', {class: 'ae-qbadge'}, String(n)) : ''; };
  async function refreshQuestBadge() {
    if (!uid() || document.hidden) return;
    try { questCache = (await api('/api/quests/special')).quests; } catch { return; }
    for (const b of document.querySelectorAll('[data-ae-quests-btn]')) { b.querySelector('.ae-qbadge')?.remove(); const x = questBadge(); if (x) b.append(x); }
  }
  setTimeout(refreshQuestBadge, 8000); setInterval(refreshQuestBadge, 60000);
  // Apply the reward and its receipt in the same player update. A lost reply
  // is recovered from the server, never reconstructed from UI counters.
  const receiptHero = () => String(me()?.id || '');
  function creditClaim(r) {
    if (!r?.reward || r.alreadyClaimed || (r.receiptHero && r.receiptHero!==receiptHero())) return;
    const w = r.reward;
    applyReward({...w, fragments:w.fragments || Number(!!w.fragment),unique:w.unique||r.unique||0}, B(), r.receipt);
    setTimeout(cloudPush, 1800);
  }
  let checkedHero = '', checking = false;
  async function recoverClaims(snapshot) {
    const hero = receiptHero();
    if (!hero || checking || !cloudReady) return;
    const player = snapshot && JSON.parse(snapshot).player;
    const ack = player?.id === me()?.id ? (player.rewardReceipts || []) : [];
    if (checkedHero === hero && !ack.length) return;
    checking = true;
    try {
      const res = await api('/api/ae-receipts','POST',{receiptHero:hero,ack});
      if (!cloudReady || receiptHero()!==hero || !Array.isArray(res.pending)) return;
      checkedHero = hero;
      for (const entry of res.pending) {
        if (!me()?.rewardReceipts?.includes(entry.id)) creditClaim({...entry,receipt:entry.id});
      }
    } catch { checkedHero = ''; } finally { checking = false; }
  }
  setInterval(()=>{ if (!document.hidden && receiptHero()!==checkedHero) { const raw = localStorage.getItem(SAVE_KEY()); recoverClaims(raw && progressSig(raw)===localStorage.getItem(cKey('sig')) ? raw : null); } },12000);
  function applyReward(w, b = B(), receipt) {
    b.setPlayer(p => { if (!p || (receipt && p.rewardReceipts?.includes(receipt))) return p; let inv = p.inventory;
      if (w.fragments) { inv = inv.slice(); const i = inv.findIndex(x => x.templateId === 'ascension_fragment' && !x.serverOwned && !x.isLocked); if (i >= 0) inv[i] = {...inv[i], stackCount: (inv[i].stackCount || 1) + w.fragments}; else inv.push({id: 'quest_' + uuid4(), templateId: 'ascension_fragment', name: 'Осколок вознесения', type: 'material', rarity: 'rare', level: 1, upgradeLevel: 0, icon: '✦', stats: {}, sellPrice: 0, disassembleYield: {}, stackCount: w.fragments}); }
      const gifts=[]; for(let j=0;j<(w.unique||0);j++){const u=rollUnique(p);if(u)gifts.push(makeUnique(p,u));}
      if(gifts.length)inv=[...inv,...gifts];
      const n = {...p, ...(gifts.length?{aeUniques:[...new Set([...(p.aeUniques||[]),...gifts.map(i=>i.templateId.slice(8))])]}:{}), ...(receipt ? {rewardReceipts:[...(p.rewardReceipts || []).slice(-63),receipt]} : {}), inventory: inv, gold: (p.gold || 0) + (w.gold || 0), silver: (p.silver || 0) + (w.silver || 0), arenaTickets: (p.arenaTickets || 0) + (w.tickets || 0)};
      return w.exp && b.gainExp ? b.gainExp(n, w.exp).player : n; });
  }
  const rewardText = w => [w.gold && `${fmt(w.gold)} 🪙`, w.silver && `${fmt(w.silver)} 🥈`, w.exp && `${fmt(w.exp)} опыта`, w.fragments && `${w.fragments} ✦ осколок`, w.tickets && `${w.tickets} 🎟️ ${w.tickets === 1 ? 'билет' : w.tickets < 5 ? 'билета' : 'билетов'} арены`].filter(Boolean).join(' · ');
  function openSpecialQuests() {
    let quests = null;
    const load = async () => { try { quests = questCache = (await api('/api/quests/special')).quests; } catch (e) { toast(cleanError(e)); } if (openPanelState === st) st.rerender(); };
    const st = openPanel('📜 Задания: кооп, PvP, арена', body => {
      if (!quests) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      body.append(h('p', {class: 'ae-note'}, 'Проходите кооп-подземелья с друзьями и сражайтесь в дуэлях — за это дают золото, опыт и осколки вознесения. Ежедневные задания обновляются в 00:00 UTC, недельные — в понедельник.'));
      for (const [period, title] of [['day', '☀️ Ежедневные'], ['week', '📅 Недельные']]) {
        body.append(h('h3', {class: 'ae-h3'}, title));
        for (const q of quests.filter(x => x.period === period)) {
          const done = q.progress >= q.need;
          body.append(h('div', {class: 'ae-card ae-quest' + (q.claimed ? ' is-claimed' : done ? ' is-done' : '')},
            h('div', {class: 'ae-row'}, h('span', {class: 'ae-entry-icon'}, q.icon), h('div', {class: 'ae-grow'}, h('b', {}, q.title), h('div', {class: 'ae-sub'}, 'Награда: ' + rewardText(q.reward)))),
            h('div', {class: 'ae-bar'}, h('i', {style: `width:${100 * q.progress / q.need}%`}), h('span', {}, `${q.progress} / ${q.need}`)),
            q.claimed ? h('div', {class: 'ae-sub'}, '✓ Награда получена') : done ? h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: async () => {
              try { const r = await api('/api/quests/special/claim', 'POST', {id: q.id}); creditClaim(r); B()?.sound?.playVictory?.(); toast('Награда: ' + rewardText(r.reward)); load(); refreshQuestBadge(); } catch (e) { toast(cleanError(e)); }
            }}, '🎁 Забрать награду') : h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => /coop/.test(q.id) ? openCoop() : openDuel()}, /coop/.test(q.id) ? 'К кооп-подземельям' : 'К дуэлям')));
        }
      }
    });
    load();
  }
  function injectQuickBars() {
    for (const bar of document.querySelectorAll('main div, main nav, main section')) {
      if (bar.closest('button') || bar.parentElement?.querySelector(':scope > [data-ae-quick]')) continue;
      const labels = [...bar.querySelectorAll(':scope > button')].map(b => (b.textContent || '').trim());
      const arena = labels.length >= 2 && labels.some(t => /^Вознесение/.test(t)) && labels.some(t => /^Тренировка/.test(t));
      const world = labels.length >= 3 && labels.some(t => /^(Поля|Земли)$/.test(t)) && labels.some(t => /^(Пещеры|Подземелья)$/.test(t));
      if ((arena || world) && bar.offsetParent) bar.parentElement.insertBefore(quickBar(), bar.nextSibling);
    }
  }

  // ---------- direct trade between friends ----------
  const tradeDoneKey = () => 'aeth_trade_done_' + uid();
  const tradeDone = () => { try { return new Set(JSON.parse(localStorage.getItem(tradeDoneKey()) || '[]')); } catch { return new Set(); } };
  const markTrade = id => { const s = tradeDone(); s.add(id); localStorage.setItem(tradeDoneKey(), JSON.stringify([...s].slice(-200))); };
  function giveItem(item, note) {
    const b = B(); b.setPlayer(p => p && {...p, inventory: [...p.inventory, {...item, id: 'trade_' + uuid4(), serverOwned: false, isEquipped: false, isLocked: false}]}); if (note) toast(note);
  }
  function openSellToFriend(item0) {
    let friends = [], loading = true;
    api('/api/friends').then(r => { friends = r.friends || []; loading = false; st.rerender(); }, () => { loading = false; st.rerender(); });
    const st = openPanel('🤝 Продать другу', body => {
      const item = findItem(item0.id) || item0;
      body.append(h('div', {class: 'ae-chat-item', 'data-ae-rarity': item.rarity || 'common'}, h('img', {src: iconFor(item) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(item)}),
        h('span', {class: 'ae-grow'}, h('b', {}, `${baseName(item)}${item.upgradeLevel ? ' +' + item.upgradeLevel : ''}${ascOf(item) ? ' ★' + ascOf(item) : ''}`), h('small', {}, `${RARITY_RU[item.rarity] || ''} · ур. ${item.level || 1}${(item.stackCount || 1) > 1 ? ' · ×' + item.stackCount : ''}`))));
      if (loading) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка друзей…'));
      if (!friends.length) return body.append(h('p', {class: 'ae-empty'}, 'Сначала добавьте игрока в друзья — продавать напрямую можно только друзьям.'), h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: () => openFriends('search')}, 'Найти друзей'));
      const sel = h('select', {class: 'ae-input'}, friends.map(f => h('option', {value: f.id}, `${f.name} · ур. ${f.level}${f.online ? ' · в сети' : ''}`)));
      const price = h('input', {class: 'ae-input', type: 'number', min: '1', placeholder: 'Цена в золоте'});
      body.append(h('div', {class: 'ae-sub'}, 'Кому'), sel, h('div', {class: 'ae-sub'}, 'Цена (золото)'), price,
        h('p', {class: 'ae-note'}, 'Предмет уйдёт из сумки на хранение. Если друг откажется или не ответит за 48 часов — вещь вернётся к вам. Золото придёт, как только друг примет сделку.'),
        h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: async () => {
          const b = B(), cur = findItem(item.id); const pr = Math.floor(Number(price.value));
          if (!cur || cur.isEquipped || cur.isLocked || cur.boundToClan) return toast('Предмет надет, заперт или уже недоступен.');
          if (!Number.isInteger(pr) || pr < 1) return toast('Укажите цену.');
          try {
            let sellItem = cur;
            if (cur.serverOwned) { sellItem = await claimFromServer(cur); rememberGone([cur.id]); b.setPlayer(p => p && {...p, inventory: p.inventory.map(i => i.id === cur.id ? sellItem : i)}); }
            await api('/api/trade/offer', 'POST', {buyerId: sel.value, price: pr, item: sellItem, offerId: uuid4()});
            rememberGone([sellItem.id]); b.setPlayer(p => p && {...p, inventory: p.inventory.filter(i => i.id !== sellItem.id && i.id !== cur.id)});
            toast('Предложение отправлено другу'); sfx.play('coins'); closePanel();
          } catch (e) { toast(cleanError(e)); }
        }}, 'Предложить сделку'));
    });
  }
  function tradesTab(body, rerender) {
    body.append(h('p', {class: 'ae-empty'}, 'Загрузка сделок…'));
    api('/api/trade').then(r => {
      body.replaceChildren();
      body.append(h('div', {class: 'ae-tabs'}, h('button', {class: 'ae-tab', type: 'button', onclick: () => openFriends('friends')}, '← Друзья')));
      if (!r.incoming.length && !r.outgoing.length) body.append(h('p', {class: 'ae-empty'}, 'Сделок нет. Продать вещь другу: Сумка → предмет → «🤝 Продать другу».'));
      if (r.incoming.length) body.append(h('h3', {class: 'ae-h3'}, 'Вам предлагают'));
      for (const t of r.incoming) body.append(h('div', {class: 'ae-card ae-path'}, itemCard({n: baseName(t.item), r: t.item.rarity, l: t.item.level, u: t.item.upgradeLevel, a: ascOf(t.item), t: t.item.type, s: t.item.stats, g: t.item.gems}),
        h('div', {class: 'ae-sub'}, `${t.seller.name} · ${fmt(t.price)} 🪙`), h('div', {class: 'ae-grid2'},
          h('button', {class: 'ae-btn ae-primary', type: 'button', onclick: async () => {
            const p = me(); if ((p?.gold || 0) < t.price) return toast(`Нужно ${fmt(t.price)} золота.`);
            if (tradeDone().has(t.id)) return toast('Сделка уже проведена.');
            try { const res = await api('/api/trade/accept', 'POST', {offerId: t.id, gold: p.gold});
              if (!tradeDone().has(t.id)) { markTrade(t.id); B().setPlayer(x => x && {...x, gold: (x.gold || 0) - res.price, inventory: [...x.inventory, {...res.item, id: 'trade_' + uuid4(), serverOwned: false}]}); }
              toast(`Куплено: ${res.item.name}`); sfx.play('coins'); openFriends('trades'); } catch (e) { toast(cleanError(e)); }
          }}, `Купить · ${fmt(t.price)} 🪙`),
          h('button', {class: 'ae-btn', type: 'button', onclick: async () => { try { await api('/api/trade/decline', 'POST', {offerId: t.id}); toast('Вы отказались'); openFriends('trades'); } catch (e) { toast(cleanError(e)); } }}, 'Отказаться'))));
      if (r.outgoing.length) body.append(h('h3', {class: 'ae-h3'}, 'Ваши предложения'));
      for (const t of r.outgoing) body.append(h('div', {class: 'ae-card ae-path'}, itemCard({n: baseName(t.item), r: t.item.rarity, l: t.item.level, u: t.item.upgradeLevel, a: ascOf(t.item), t: t.item.type, s: t.item.stats, g: t.item.gems}),
        h('div', {class: 'ae-sub'}, `→ ${t.buyer.name} · ${fmt(t.price)} 🪙 · ждёт ответа`),
        h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: async () => { try { await api('/api/trade/cancel', 'POST', {offerId: t.id}); toast('Сделка отменена, предмет вернётся в сумку'); setTimeout(socialPulse, 400); openFriends('trades'); } catch (e) { toast(cleanError(e)); } }}, 'Отменить')));
    }, e => { body.replaceChildren(h('p', {class: 'ae-empty'}, cleanError(e))); });
  }
  function injectSellToFriend() {
    if (!lastTileId) return;
    const item = findItem(lastTileId); if (!item) return;
    for (const d of document.querySelectorAll('.game-dialog-backdrop, .bottom-sheet-backdrop, .fixed.inset-0')) {
      const share = d.querySelector('[data-ae-share]'); if (!share || d.querySelector('[data-ae-sell-friend]')) continue;
      share.parentElement.insertBefore(h('button', {type: 'button', class: share.className.replace('ae-share', '') + ' ae-share', 'data-ae-sell-friend': '1', onclick: () => openSellToFriend(findItem(lastTileId) || item)}, '🤝 Продать другу'), share.nextSibling);
    }
  }

  // ---------- menu entry points ----------
  const ENTRIES = [['🏆', 'Сезон 1', 'Очки, награды и рейтинг сезона', () => openSeason()], ['🎓', 'Наставничество', 'Помогите новичку — награды обоим', () => openMentor()], ['👤', 'Профиль', 'Титулы и аватарка', () => openProfile()], ['🔍', 'Интерфейс', 'Стиль, размер и эффекты боя', () => openUiScale()], ['📚', 'Коллекция', '360 уникальных вещей: соберите комплекты', () => openCollection()], ['☁️', 'Перенос героя', 'Один герой в Telegram и в приложении', () => openCloudPanel()], ['📱', 'Приложение Android', 'Играть без Telegram, напоминания на телефон', () => openApkInfo()], ['📰', 'Что нового', 'Обновления игры', () => openNews()],['🌕', 'Орда', 'Быстрые бои и Кровавая луна', () => openHorde()],['⚒️', 'Объединение', 'Сливайте одинаковые вещи в ★', openMerge], ['👥', 'Друзья', 'Друзья и личные сообщения', () => openFriends()], ['🎁', 'Пригласить друга', 'Premium вам и другу', () => openInvite()],
    ['🤝', 'Кооп-подземелья', 'Проходите подземелья отрядом', openCoop], ['🛡', 'Соратники', 'Свои боты-союзники: качайте и одевайте', openCompanions], ['⚔️', 'Дуэли', 'PvP по нику, пошаговый бой', () => openDuel()], ['📜', 'Задания', 'За кооп и PvP', () => openSpecialQuests()], ['🎁', 'Промокод', 'Активировать код', openPromo], ['📖', 'Вики', 'Как играть, где что найти', openWiki]];
  function entryBlock() {
    return h('section', {class: 'ae-entry', 'data-ae-entry': '1'}, h('h3', {}, 'Ещё возможности'),
      h('div', {class: 'ae-entry-grid'}, ENTRIES.map(([icon, title, sub, fn]) => h('button', {class: 'ae-entry-btn', type: 'button', 'data-ae-news-btn': title === 'Что нового' ? '1' : null, onclick: e => { e.stopPropagation(); fn(); }},
        h('span', {class: 'ae-entry-icon'}, icon), h('span', {}, h('b', {}, title), h('small', {}, sub))))));
  }
  function injectEntries() {
    const hosts = [];
    for (const el of document.querySelectorAll('main *')) {
      if (el.childElementCount || (el.textContent || '').trim() !== 'Все занятия под рукой' || !el.offsetParent) continue;
      let host = el; while (host.parentElement && host.parentElement.tagName !== 'MAIN') host = host.parentElement;
      if (host.parentElement && !host.closest('button')) hosts.push(host);
    }
    for (const sheet of document.querySelectorAll('.bottom-sheet-backdrop, .game-dialog-backdrop')) {
      const t = sheet.textContent || ''; if (/Рейтинг/.test(t) && /Чат/.test(t) && /(Журнал|Настройки)/.test(t)) hosts.push(sheet.firstElementChild || sheet);
    }
    for (const host of hosts) {
      if (!host || host.tagName === 'BUTTON' || host.closest('button')) continue;
      const menu = host.querySelector('.mechanics-menu-scroll');
      if (menu) { host.querySelector(':scope > [data-ae-entry]')?.remove(); tidyMechanicsMenu(menu); continue; }
      if (!host.querySelector(':scope > [data-ae-entry]')) host.append(entryBlock());
    }
    for (const stray of document.querySelectorAll('button [data-ae-entry], button [data-ae-merge], button [data-ae-coop-card], button [data-ae-bag-merge]')) stray.remove();
    for (const el of document.querySelectorAll('main *')) {
      if (el.childElementCount || !/^Выберите предмет для улучшения/i.test((el.textContent || '').trim()) || !el.offsetParent) continue;
      let host = el; while (host.parentElement && host.parentElement.tagName !== 'MAIN') host = host.parentElement;
      if (!host.parentElement || host.closest('button') || host.querySelector(':scope > [data-ae-merge]')) continue;
      host.append(h('button', {class: 'ae-entry-btn ae-merge-cta', 'data-ae-merge': '1', type: 'button', onclick: openMerge}, h('span', {class: 'ae-entry-icon'}, '⚒️'), h('span', {}, h('b', {}, 'Объединение предметов'), h('small', {}, 'Два одинаковых предмета → один со ★'))));
    }
  }

  // ================= batch 8 =================
  // ---------- equipment slots: tap an empty slot to pick gear from the bag ----------
  const SLOT_RU = {weapon: 'Оружие', offhand: 'Левая рука', helmet: 'Шлем', armor: 'Броня', pants: 'Штаны', gloves: 'Перчатки', boots: 'Сапоги', cloak: 'Плащ', amulet: 'Амулет', ring: 'Кольцо', belt: 'Пояс', artifact: 'Артефакт', pickaxe: 'Кирка', alchemyTool: 'Реторта'};
  function decorateSlots() {
    const p = me(); if (!p) return;
    for (const btn of document.querySelectorAll('[data-equipment-slot], [data-modern-equipment-slot]')) {
      if (btn.closest('.ae-panel')) continue;
      const slot = btn.getAttribute('data-equipment-slot') || btn.getAttribute('data-modern-equipment-slot'), eq = p.equipped?.[slot];
      if (eq) { applyIcon(btn.querySelector('img'), eq); if (btn.dataset.aeEmptySlot) delete btn.dataset.aeEmptySlot; continue; }
      if (btn.disabled || (btn.hasAttribute('data-modern-equipment-slot') && !btn.dataset.aeEmptySlot)) { btn.disabled = false; btn.dataset.aeEmptySlot = '1'; btn.title = (SLOT_RU[slot] || 'Слот') + ': нажмите, чтобы надеть'; }
    }
  }
  document.addEventListener('click', e => {
    const btn = e.target.closest?.('[data-ae-empty-slot]'); if (!btn) return;
    const slot = btn.getAttribute('data-equipment-slot') || btn.getAttribute('data-modern-equipment-slot'); if (me()?.equipped?.[slot]) return;
    e.preventDefault(); e.stopPropagation(); openEquipPicker(slot);
  }, true);
  function openEquipPicker(slot) {
    const st = openPanel(`🛡️ ${SLOT_RU[slot] || 'Слот'}: что надеть`, body => {
      const p = me(); if (!p) return body.append(h('p', {class: 'ae-empty'}, 'Игра ещё загружается.'));
      const list = (p.inventory || []).filter(i => i.type === slot).sort((a, b) => (Number(b.level) || 0) - (Number(a.level) || 0) || rank(b) - rank(a));
      if (!list.length) return body.append(h('p', {class: 'ae-empty'}, `В сумке нет предметов для слота «${SLOT_RU[slot] || slot}». Их можно найти в походах, купить на рынке или создать в кузнице.`));
      body.append(h('div', {class: 'ae-sub'}, 'Выберите предмет — он сразу наденется на героя.'));
      for (const item of list) {
        const need = slot !== 'pickaxe' && slot !== 'alchemyTool' && (Number(item.level) || 1) > (p.level || 1);
        body.append(h('button', {type: 'button', class: 'ae-chat-item ae-equip-row' + (need ? ' is-locked' : ''), 'data-ae-rarity': item.rarity || 'common', onclick: async () => {
          const b = B(); if (!b?.equipItem) return toast('Обновите игру, чтобы надевать из слота.');
          let r; try { r = await b.equipItem(item); } catch (err) { r = {success: false, message: cleanError(err)}; }
          if (r && r.success === false) return toast(r.message || 'Не удалось надеть предмет.');
          toast(`Надето: ${baseName(item)}`); closePanel();
        }},
          h('img', {src: iconFor(item) || '/assets/sprites/generated/ui/gear/' + slot + '.webp', alt: '', style: iconStyle(item)}),
          h('span', {class: 'ae-grow'}, h('b', {}, `${baseName(item)}${item.upgradeLevel ? ' +' + item.upgradeLevel : ''}${ascOf(item) ? ' ★' + ascOf(item) : ''}`),
            h('small', {}, `${RARITY_RU[item.rarity] || ''} · ур. ${item.level || 1}${item.twoHanded ? ' · 🗡️ двуручное' : ''}${need ? ' · нужен ' + item.level + ' ур.' : ''}`), h('small', {class: 'ae-chat-item-stats'}, statLine(item.stats) || ''), gemRow(item.gems)),
          h('span', {class: 'ae-equip-go'}, need ? '🔒' : 'Надеть')));
      }
    });
    return st;
  }


  // ---------- two-handed weapons: ×1.6 attack, both hands — no shield or second weapon while it is worn ----------
  // A share of newly found weapons comes out two-handed; any weapon can also be reforged into one for gold.
  const TWO_HAND_MULT = 1.6, TWO_HAND_CHANCE = 0.15;
  const isTwoHand = i => !!i?.twoHanded;
  const twoHandStats = st => { const out = {...(st || {})}; for (const k of ['attack', 'magicAttack']) if (Number(out[k]) > 0) out[k] = Math.round(out[k] * TWO_HAND_MULT); return out; };
  const makeTwoHand = it => ({...it, twoHanded: true, stats: twoHandStats(it.stats), ...(it.aeOver?.base ? {aeOver: {...it.aeOver, base: twoHandStats(it.aeOver.base)}} : {})});
  const canBeTwoHand = i => i && i.type === 'weapon' && !i.twoHanded && i.weaponClass !== 'dagger' && !/кинжал|стилет|кастет/i.test(i.name || '') && ((Number(i.stats?.attack) || 0) > 0 || (Number(i.stats?.magicAttack) || 0) > 0);
  const TWO_HAND_SKIP = /^(own_|srv_|trade_|merge_|regional_)/; // bought, traded, merged or shop items keep what they are
  const hashUnit = str => { let x = 2166136261; for (const c of String(str)) x = Math.imul(x ^ c.charCodeAt(0), 16777619); return (x >>> 0) / 4294967296; };
  const thSeenKey = () => 'aeth_2h_seen_' + uid();
  const RARITY_COST = {common: 1, uncommon: 1.4, rare: 2, epic: 3, legendary: 4.5, mythic: 6, ancient: 8, divine: 10};
  const reforgeCost = i => Math.round((300 + Math.pow(i.level || 1, 2) * 5) * (RARITY_COST[i.rarity] || 1) / 50) * 50;
  function unequipSlot(slot) {
    B()?.setPlayer(x => { const ue = x?.equipped?.[slot]; if (!ue) return x; const eq = {...x.equipped}; delete eq[slot]; return {...x, equipped: eq, inventory: [...x.inventory, {...ue, isEquipped: false}]}; });
    syncEquippedSoon();
  }
  let thPrev = null;
  function twoHandTick() {
    const p = me(), b = B(); if (!p || !b?.setPlayer || autoBusy) return;
    // newly found weapons: some come out two-handed (decided once per item)
    const weapons = (p.inventory || []).filter(i => i.type === 'weapon'), raw = localStorage.getItem(thSeenKey());
    if (raw == null) localStorage.setItem(thSeenKey(), JSON.stringify([...weapons, ...Object.values(p.equipped || {}).filter(Boolean)].map(i => i.id)));
    else {
      let seen; try { seen = new Set(JSON.parse(raw)); } catch { seen = new Set(); }
      const fresh = weapons.filter(i => !seen.has(i.id));
      if (fresh.length) {
        const lucky = fresh.filter(i => !TWO_HAND_SKIP.test(String(i.id)) && !i.serverOwned && canBeTwoHand(i) && hashUnit(i.id + ':' + uid()) < TWO_HAND_CHANCE);
        fresh.forEach(i => seen.add(i.id)); localStorage.setItem(thSeenKey(), JSON.stringify([...seen].slice(-800)));
        if (lucky.length) { const ids = new Set(lucky.map(i => i.id));
          b.setPlayer(x => x && {...x, inventory: x.inventory.map(i => ids.has(i.id) && !i.twoHanded ? makeTwoHand(i) : i)});
          toast(`🗡️ Двуручное оружие: «${baseName(lucky[0])}» — атака ×${TWO_HAND_MULT}, занимает обе руки`); sfx.play('coins'); return; }
      }
    }
    // both hands: a two-handed weapon and a shield / second weapon cannot be worn together
    if (p.worldJourney || document.documentElement.hasAttribute('data-in-combat')) return;
    const w = p.equipped?.weapon, o = p.equipped?.offhand, cur = {w: w?.id || null, o: o?.id || null};
    if (isTwoHand(w) && o) {
      const shieldJustWorn = thPrev && thPrev.o !== cur.o && thPrev.w === cur.w;
      if (shieldJustWorn) { unequipSlot('weapon'); toast(`«${baseName(w)}» снято: двуручное оружие не держат вместе со щитом или вторым оружием`); thPrev = {w: null, o: cur.o}; }
      else { unequipSlot('offhand'); toast(`«${baseName(o)}» убран в сумку: двуручное оружие занимает обе руки`); thPrev = {w: cur.w, o: null}; }
      return;
    }
    thPrev = cur;
  }
  function reforgeTwoHand(item) {
    const p = me(); if (!p || !canBeTwoHand(item)) return;
    if (item.serverOwned) return toast('Вещь ещё у рынка — подождите, пока она вернётся в сумку.');
    if (item.isEquipped || Object.values(p.equipped || {}).some(e => e?.id === item.id)) return toast('Сначала снимите оружие с героя.');
    const cost = reforgeCost(item);
    if ((p.gold || 0) < cost) return toast(`Перековка стоит ${fmt(cost)} 🪙 — не хватает ${fmt(cost - (p.gold || 0))} 🪙.`);
    if (!confirm(`Перековать «${baseName(item)}» в двуручное за ${fmt(cost)} 🪙?\n\nАтака ×${TWO_HAND_MULT}, но щит или второе оружие с ним надеть нельзя. Вернуть одноручным будет нельзя.`)) return;
    B().setPlayer(x => { if (!x || (x.gold || 0) < cost) return x; const i = x.inventory.findIndex(e => e.id === item.id); if (i < 0 || x.inventory[i].twoHanded) return x;
      const inv = x.inventory.slice(); inv[i] = makeTwoHand(inv[i]); return {...x, gold: x.gold - cost, inventory: inv}; });
    toast(`⚒️ «${baseName(item)}» перекован в двуручное: атака ×${TWO_HAND_MULT}`); sfx.play('heavy');
    document.querySelectorAll('[data-ae-2h]').forEach(e => e.remove());
  }
  // Item window: what a two-hander is, and the reforge button for one-handed weapons.
  function injectTwoHand() {
    if (!lastTileId) return;
    const item = findItem(lastTileId); if (!item || item.type !== 'weapon') return;
    const dialogs = [...document.querySelectorAll('.game-dialog-backdrop, .bottom-sheet-backdrop, .fixed.inset-0')].filter(d => (d.textContent || '').includes(baseName(item)) && d.querySelector('button'));
    for (const d of dialogs) {
      // the game's own weapon-class label «Двуручное оружие» only means a heavy weapon — real two-handers are marked by the add-on
      for (const el of d.querySelectorAll('p, span, div, small')) if (!el.childElementCount && /^(🗡️ )?(Двуручное|Тяжёлое) оружие$/.test((el.textContent || '').trim())) { const t = item.twoHanded ? '🗡️ Двуручное оружие' : 'Тяжёлое оружие'; if (el.textContent !== t) el.textContent = t; }
      const have = d.querySelector('[data-ae-2h]'); if (have && have.dataset.aeFor === item.id + (item.twoHanded ? '2' : '1')) continue; have?.remove();
      const btns = [...d.querySelectorAll('button')].filter(b => /Надеть|Снять|Продать|Разобрать|Экипировать|кузниц/i.test(b.textContent || ''));
      const anchor = btns[0]; if (!anchor) continue;
      let row = anchor; while (row.parentElement && row.parentElement !== d && row.parentElement.querySelectorAll('button').length <= btns.length + 3 && !row.parentElement.querySelector('h1,h2,h3')) row = row.parentElement;
      const note = item.twoHanded
        ? h('div', {class: 'ae-2h-note', 'data-ae-2h': '1', 'data-ae-for': item.id + '2'}, h('b', {}, '🗡️ Двуручное оружие'), h('small', {}, `Атака ×${TWO_HAND_MULT} (уже учтено в характеристиках). Занимает обе руки: щит или второе оружие с ним надеть нельзя.`))
        : canBeTwoHand(item) && !item.serverOwned ? h('button', {type: 'button', class: 'ae-btn ae-2h-btn', 'data-ae-2h': '1', 'data-ae-for': item.id + '1', onclick: e => { e.stopPropagation(); reforgeTwoHand(findItem(lastTileId) || item); }},
          `⚒️ Перековать в двуручное · ${fmt(reforgeCost(item))} 🪙`) : null;
      if (note) row.parentElement.insertBefore(note, row);
    }
  }
  // Hero screen: the second-hand slot shows it is taken by the two-handed weapon.
  function decorateTwoHandSlot() {
    const locked = isTwoHand(me()?.equipped?.weapon);
    for (const btn of document.querySelectorAll('[data-equipment-slot="offhand"], [data-modern-equipment-slot="offhand"]')) btn.classList.toggle('ae-2h-locked', locked);
    for (const tile of document.querySelectorAll('[data-inventory-item]')) { const it = findItem(tile.getAttribute('data-inventory-item')); tile.classList.toggle('ae-2h-tile', isTwoHand(it)); }
  }
  document.addEventListener('click', e => {
    const btn = e.target.closest?.('[data-equipment-slot="offhand"], [data-modern-equipment-slot="offhand"]'); if (!btn || btn.closest('.ae-panel')) return;
    const w = me()?.equipped?.weapon; if (!isTwoHand(w) || me()?.equipped?.offhand) return;
    e.preventDefault(); e.stopPropagation(); toast(`Обе руки заняты: «${baseName(w)}» — двуручное оружие. Снимите его, чтобы надеть щит или второе оружие.`);
  }, true);
  // ---------- travel: one picture card with destination + smooth progress ----------
  function syncTravel() {
    for (const card of document.querySelectorAll('.ae-travel-card')) {
      const fig = card.querySelector(':scope > .ae-travel'); if (!fig) continue;
      const title = (card.querySelector('h3')?.textContent || '').trim();
      const msg = (card.querySelector('.travel-message, p')?.textContent || '').trim();
      const bar = card.querySelector('[role=progressbar]') ;
      const jr = me()?.worldJourney, span = jr ? Number(jr.arrivesAt) - Number(jr.startedAt) : 0;
      let pct = span > 0 ? 100 * (Date.now() - Number(jr.startedAt)) / span : Number(bar?.getAttribute('aria-valuenow'));
      if (!Number.isFinite(pct)) { const w = card.querySelector('[style*="width"]:not(.ae-travel *)'); pct = parseFloat(w?.style.width) || 0; }
      let info = fig.querySelector('.ae-travel-info');
      if (!info) { info = h('div', {class: 'ae-travel-info'}, h('b', {class: 'ae-travel-dest'}), h('div', {class: 'ae-travel-bar'}, h('span')), h('div', {class: 'ae-travel-meta'}, h('span', {class: 'ae-travel-msg'}), h('strong', {class: 'ae-travel-pct'}))); fig.append(info); }
      const set = (sel, v) => { const e = info.querySelector(sel); if (e.textContent !== v) e.textContent = v; };
      set('.ae-travel-dest', title || 'В пути'); set('.ae-travel-msg', /Дождитесь|в пути/i.test(msg) ? 'Дорога займёт немного времени…' : msg); set('.ae-travel-pct', Math.round(pct) + '%');
      const fill = info.querySelector('.ae-travel-bar > span'), w = Math.max(0, Math.min(100, pct)) + '%'; if (fill.style.width !== w) fill.style.width = w;
    }
  }

  // ---------- forge: server-held items are moved into the bag first, then upgrade as usual ----------
  let forgeClaiming = false;
  async function claimServerGear() {
    const b = B(), p = me(); if (!b || !p || forgeClaiming) return;
    if (p.worldJourney || document.documentElement.hasAttribute('data-in-combat')) return toast('Сначала завершите бой или путь.');
    const eqIds = new Set(Object.values(p.equipped || {}).filter(Boolean).map(i => i.id));
    const shown = new Set([...document.querySelectorAll('main button')].map(x => (x.innerText || '').trim().split('\n')[0].trim()).filter(Boolean));
    const list = (p.inventory || []).filter(i => i.serverOwned && !i.isEquipped && !eqIds.has(i.id) && !i.boundToClan && shown.has(String(i.name || '').trim())).slice(0, 1);
    if (!list.length) return toast((p.inventory || []).some(i => i.serverOwned && i.boundToClan) ? 'Клановые вещи точить нельзя.' : 'Эта вещь надета на героя — снимите её в Сумке и подготовьте снова.');
    forgeClaiming = true; const release = b.busy ? b.busy() : () => {}; let done = 0;
    try {
      for (const it of list) {
        try { if (it.isLocked) throw new Error('Спочатку зніми захист із речі в сумці.'); const local = {...(await claimFromServer(it)), isLocked: false}; rememberGone([it.id]); b.setPlayer(cur => cur && {...cur, inventory: cur.inventory.map(i => i.id === it.id ? local : i)}); done++; }
        catch (e) { toast(cleanError(e)); }
      }
    } finally { release(); forgeClaiming = false; }
    if (done) { sfx.play('page'); toast(`Готово: ${done} ${done === 1 ? 'вещь готова' : 'вещи готовы'} к заточке. Выберите предмет ещё раз.`); }
  }
  function injectForgeClaim() {
    for (const el of document.querySelectorAll('main div')) {
      if (el.childElementCount || !/^Для заточки серверной вещи/.test((el.textContent || '').trim())) continue;
      el.replaceChildren(h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', 'data-ae-forge-claim': '1', onclick: claimServerGear}, '⚒️ Подготовить вещь к заточке'),
        h('small', {class: 'ae-sub', style: 'display:block;margin-top:6px'}, 'Вещь с рынка или подарок переносится в обычную сумку, после этого её можно точить.'));
      el.style.padding = '8px'; el.style.border = '0';
    }
  }

  // ---------- hunt modes: only names by default, details under a spoiler ----------
  let modesOpen = false;
  function injectModeToggle() {
    for (const grid of document.querySelectorAll('.region-dispatch .grid')) {
      if (!grid.querySelector('.hunting-mode-entry')) continue;
      const box = grid.closest('.region-dispatch'); box.classList.toggle('ae-modes-open', modesOpen);
      for (const b of grid.querySelectorAll('.hunting-mode-entry')) b.classList.toggle('ae-mode-locked', !!b.querySelector('.hunting-mode-lock'));
      if (grid.nextElementSibling?.hasAttribute?.('data-ae-modes')) { const t = modesOpen ? '▲ Скрыть подробности' : 'ℹ️ Подробнее: HP, урон, дроп, засады'; if (grid.nextElementSibling.textContent !== t) grid.nextElementSibling.textContent = t; continue; }
      grid.after(h('button', {type: 'button', class: 'ae-modes-toggle', 'data-ae-modes': '1', onclick: e => { e.stopPropagation(); modesOpen = !modesOpen; injectModeToggle(); }}, modesOpen ? '▲ Скрыть подробности' : 'ℹ️ Подробнее: HP, урон, дроп, засады'));
    }
  }

  // ---------- pets: drawn icons instead of emoji ----------
  const PET_ICONS = {'🐺': ['pet_wolf', 'Снежный лютоволк'], '🐉': ['pet_dragon', 'Огненный дракончик'], '🧚': ['pet_fairy', 'Астральная фея'], '🗿': ['pet_golem', 'Адамантитовый големчик'], '🌌': ['pet_voidling', 'Эфирный пустотник']};
  // ---------- energy cap: 100 for everyone (was 60). One-time raise; the gap is added to current energy. ----------
  const ENERGY_CAP = 100;
  function raiseEnergyCap() {
    const b = B(), p = me(); if (!b?.setPlayer || !p || !(Number(p.maxEnergy) < ENERGY_CAP)) return;
    const gap = ENERGY_CAP - Number(p.maxEnergy || 0);
    b.setPlayer(c => c && Number(c.maxEnergy) < ENERGY_CAP ? {...c, maxEnergy: ENERGY_CAP, energy: Math.min(ENERGY_CAP, Number(c.energy || 0) + gap)} : c);
    const k = 'aeth_energy100_' + uid();
    if (!localStorage.getItem(k)) { localStorage.setItem(k, '1'); setTimeout(() => toast(`⚡ Запас энергии увеличен до ${ENERGY_CAP}! +${gap} энергии в подарок`), 1500); }
  }
  setInterval(() => { try { raiseEnergyCap(); } catch (e) { console.warn('ae energy', e); } }, 2000);

  // ---------- pet hunger: satiety drains over a day; a hungry pet gives half its stats ----------
  const PET_DAY = 24 * 3600e3, HUNGRY_AT = 25;
  const petFoodKey = () => 'aeth_pet_food_' + uid();
  const petBaseStats = {};
  const FOOD_RE = /мясо|рыб|окун|карп|карас|щук|форел|лещ|сом\b|судак|угор|голец|хариус|ос[её]тр|кои\b|линь/i;
  const FISH_FEED = {common: 30, uncommon: 45, rare: 70, epic: 85, legendary: 100};
  const isFish = i => String(i?.templateId || '').startsWith('fish_');
  function petFood() { try { const s = JSON.parse(localStorage.getItem(petFoodKey()) || 'null'); if (s && typeof s.v === 'number') return s; } catch {} const s = {v: 100, t: Date.now()}; localStorage.setItem(petFoodKey(), JSON.stringify(s)); return s; }
  const petSat = () => { const s = petFood(); return Math.max(0, Math.min(100, s.v - (Date.now() - s.t) * 100 / PET_DAY)); };
  const petHungry = () => !!me()?.activePet && petSat() < HUNGRY_AT;
  const feedables = () => (me()?.inventory || []).filter(i => !i.isEquipped && !i.isLocked && !isFish(i) && /material|fish|food|consumable/.test(i.type || '') && FOOD_RE.test(i.name || ''));
  // The catch from fishing, grouped by kind, best first.
  const fishFeed = () => { const m = new Map(); for (const i of me()?.inventory || []) { if (!isFish(i) || i.isLocked) continue; const k = i.templateId, cur = m.get(k);
      if (cur) { cur.count += i.stackCount || 1; if (!i.serverOwned) cur.item = i; } else m.set(k, {item: i, count: i.stackCount || 1, add: FISH_FEED[i.rarity] || 30}); }
    return [...m.values()].sort((a, b) => b.add - a.add || b.count - a.count); };
  const petLvlKey = () => 'aeth_pet_levels_' + uid();
  const petLevels = () => { try { return JSON.parse(localStorage.getItem(petLvlKey()) || '{}'); } catch { return {}; } };
  const petMul = lvl => 1 + 0.06 * (Math.max(1, lvl) - 1);
  function applyPetHunger() {
    const b = B(), p = me(), pet = p?.activePet; if (!b || !pet?.stats || p.worldJourney || document.documentElement.hasAttribute('data-in-combat')) return;
    const hungry = petSat() < HUNGRY_AT, prog = petLevels()[pet.id], lvl = prog?.level || pet.aeLevel || 1;
    let base = pet.aePetBase;
    if (!base) { // first time: the catalogue stats (undo an older «hungry» halving if it is on)
      const bk = petFoodKey() + '_base_' + pet.id; let saved = null; try { saved = JSON.parse(localStorage.getItem(bk) || 'null'); } catch {}
      base = pet.aeHungry && saved ? saved : {...pet.stats};
    }
    const grown = v => v > 0 ? Math.max(Math.round(v * petMul(lvl)), v + lvl - 1) : v; // at least +1 per level even for small numbers
    const target = Object.fromEntries(Object.entries(base).map(([k, v]) => [k, typeof v === 'number' ? Math.floor(grown(v) * (hungry ? 0.5 : 1)) : v]));
    if (pet.aePetBase && pet.aeLevel === lvl && !!pet.aeHungry === hungry && pet.level === lvl && JSON.stringify(pet.stats) === JSON.stringify(target)) return;
    b.setPlayer(c => c?.activePet?.id === pet.id ? {...c, activePet: {...c.activePet, aePetBase: base, aeLevel: lvl, level: lvl, aeHungry: hungry, stats: target}} : c);
  }
  // Server answer → remember levels, celebrate a level-up.
  function petProgress(r) {
    if (!r) return;
    const all = {...petLevels()}; for (const [k, v] of Object.entries(r.pets || {})) all[k] = {...(all[k] || {}), level: v};
    if (r.pet) all[r.pet.id] = {level: r.pet.level, xp: r.pet.xp, need: r.pet.need, max: r.pet.max};
    localStorage.setItem(petLvlKey(), JSON.stringify(all));
    if (r.up > 0 && r.pet) { const nm = me()?.activePet?.name || 'Питомец'; bigBanner(`🐾 ${nm} достиг ${r.pet.level} уровня! Сила +${Math.round((petMul(r.pet.level) - 1) * 100)}%`, r.pet.level % 10 === 0); sfx.play('coins'); try { Telegram.WebApp.HapticFeedback.notificationOccurred('success'); } catch {} }
    applyPetHunger();
  }
  // Fights give the active pet XP: kills and bosses counted from the hero's stats, sent in small batches.
  let petSnap = null, petPend = {kills: 0, bosses: 0}, petFlushAt = 0;
  function petXpTick() {
    const p = me(); if (!p?.statsSummary || !p.activePet) return;
    const cur = {uid: p.userId, kills: p.statsSummary.monstersKilled || 0, bosses: p.statsSummary.bossesDefeated || 0};
    if (petSnap && petSnap.uid === cur.uid) { const dk = cur.kills - petSnap.kills, db = cur.bosses - petSnap.bosses; if (dk > 0 && dk < 60) petPend.kills += dk; if (db > 0 && db < 10) petPend.bosses += db; }
    petSnap = cur;
    if ((petPend.kills || petPend.bosses) && Date.now() - petFlushAt > 25e3) { petFlushAt = Date.now(); const send = petPend; petPend = {kills: 0, bosses: 0};
      api('/api/ae-pet', 'POST', {action: 'xp', pet: p.activePet.id, ...send}).then(petProgress, () => { petPend.kills += send.kills; petPend.bosses += send.bosses; }); }
  }
  // The server keeps satiety (so it follows the player across devices and the bot can remind); the device caches it.
  let petSyncAt = 0;
  async function petSync(force) {
    if (!uid() || (!force && Date.now() - petSyncAt < 10 * 60e3)) return; petSyncAt = Date.now();
    try { const r = await api('/api/ae-pet', 'POST', {local: petFood(), pet: me()?.activePet?.id}); localStorage.setItem(petFoodKey(), JSON.stringify({v: r.sat, t: Date.now()})); petProgress(r); } catch { petSyncAt = 0; }
  }
  let feeding = false;
  async function feedPet(how, fishItem) {
    const b = B(), p = me(); if (!b || !p?.activePet) return toast('Нет активного питомца.');
    if (feeding) return;
    const sat = petSat(); if (sat >= 99) return toast('Питомец сыт и не хочет есть.');
    const it = fishItem || (how === 'food' ? feedables()[0] : null), cost = how === 'feast' ? 30 : how === 'bowl' ? 10 : 0;
    if (how === 'food' && !it) return toast('В сумке нет мяса или рыбы.');
    if (cost && (p.gold || 0) < cost) return toast(`Нужно ${cost} золота.`);
    feeding = true; let r;
    try { r = await api('/api/ae-pet', 'POST', {action: 'feed', how, pet: p.activePet.id, itemId: it?.serverOwned ? it.id : undefined}); } catch (e) { feeding = false; return toast(cleanError(e)); }
    petProgress(r);
    feeding = false;
    if (it) b.setPlayer(c => c && {...c, inventory: c.inventory.flatMap(i => i.id !== it.id ? [i] : (i.stackCount || 1) > 1 ? [{...i, stackCount: i.stackCount - 1}] : [])});
    if (cost) b.setPlayer(c => c && {...c, gold: Math.max(0, (c.gold || 0) - cost)});
    localStorage.setItem(petFoodKey(), JSON.stringify({v: r.sat, t: Date.now()})); localStorage.removeItem(petFoodKey() + '_warned');
    sfx.play('potion'); toast(`🐾 ${p.activePet.name} доволен! Сытость ${Math.round(r.sat)}%`);
    setTimeout(() => { applyPetHunger(); document.querySelectorAll('.ae-petfood').forEach(e => e.replaceWith(petFoodCard())); paintPlaceBadges(); if (openPanelState?.root.querySelector('.ae-petfood')) openPanelState.rerender(); }, 50);
  }
  function petFoodCard() {
    const sat = Math.round(petSat()), hungry = sat < HUNGRY_AT, pet = me()?.activePet, food = feedables(), gold = me()?.gold || 0;
    const hrs = Math.max(0, Math.round((sat - HUNGRY_AT) * PET_DAY / 100 / 3600e3));
    return h('div', {class: 'ae-petfood' + (hungry ? ' is-hungry' : '')},
      h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, hungry ? `🍖 ${pet?.name || 'Питомец'} голоден!` : `🍖 Сытость: ${pet?.name || 'питомец'}`), h('span', {class: 'ae-petfood-pct'}, sat + '%')),
      h('div', {class: 'ae-petfood-bar'}, h('i', {style: `width:${sat}%`})),
      (() => { const g = petLevels()[pet?.id] || {level: 1, xp: 0, need: 90, max: 30}, lvl = g.level || 1, top = lvl >= (g.max || 30);
        return h('div', {class: 'ae-petlvl'}, h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, `⭐ Уровень ${lvl}${top ? ' · максимум' : ''}`), h('span', {}, `сила +${Math.round((petMul(lvl) - 1) * 100)}%`)),
          top ? '' : h('div', {class: 'ae-petfood-bar is-xp'}, h('i', {style: `width:${Math.min(100, Math.round(100 * (g.xp || 0) / Math.max(1, g.need || 90)))}%`})),
          h('small', {}, top ? 'Питомец достиг предела.' : `Опыт ${g.xp || 0}/${g.need || 90}: +2 за монстра, +15 за босса (до 600 в день), кормление даёт ещё — рыба по редкости, пир +25.`)); })(),
      h('p', {class: 'ae-note'}, hungry ? 'Голодный питомец даёт только половину характеристик. Покормите его!' : `Сытый питомец даёт полные бонусы. Проголодается примерно через ${hrs} ч — бот напомнит в Telegram, если уведомления включены.`),
      fishFeed().length ? h('div', {class: 'ae-petfood-fish'}, h('small', {}, '🐟 Улов с рыбалки:'), fishFeed().slice(0, 4).map(f => h('button', {type: 'button', class: 'ae-btn', disabled: sat >= 99, onclick: () => feedPet('fish_' + (f.item.rarity || 'common'), f.item)}, `${baseName(f.item)} ×${f.count} · +${f.add}%`))) : '',
      h('div', {class: 'ae-petfood-btns'},
        h('button', {type: 'button', class: 'ae-btn', disabled: !food.length, onclick: () => feedPet('food')}, food.length ? `🥩 ${food[0].name} · +40%` : '🥩 Мясо · нет'),
        h('button', {type: 'button', class: 'ae-btn', disabled: gold < 10, onclick: () => feedPet('bowl')}, '🥣 Миска корма · 10 🪙 · +50%'),
        h('button', {type: 'button', class: 'ae-btn ae-primary', disabled: gold < 30, onclick: () => feedPet('feast')}, '🍗 Пир · 30 🪙 · 100%')));
  }
  function injectPetFood() {
    if (!me()?.activePet) return;
    const anchor = document.querySelector('main .pet-codex-card.is-active') || [...document.querySelectorAll('main .ui-panel')].find(e => /КОМПАНЬОНЫ|Компаньоны/.test(e.firstElementChild?.textContent || e.textContent.slice(0, 40)));
    if (!anchor) return;
    const sat = String(Math.round(petSat())), cur = anchor.parentElement.querySelector(':scope > .ae-petfood') || anchor.querySelector(':scope > .ae-petfood');
    if (cur && cur.dataset.sat === sat) return;
    const card = petFoodCard(); card.dataset.sat = sat;
    if (cur) cur.replaceWith(card); else if (anchor.classList.contains('pet-codex-card')) anchor.after(card); else anchor.append(card);
  }
  function injectFishFeed() {
    if (!me()?.activePet || !fishFeed().length) return;
    const main = document.querySelector('main'); if (!main || main.querySelector('[data-ae-fish-feed]')) return;
    const h1 = [...main.querySelectorAll('h1, h2')].find(e => /Рыбацкий причал|Рыбалка/i.test(e.textContent || '')); if (!h1) return;
    const box = h1.closest('section, .ui-panel, .bestiary-panel, .rounded-2xl') || h1;
    box.after(h('button', {type: 'button', class: 'ae-bag-merge', 'data-ae-fish-feed': '1', onclick: () => openPanel('🐾 Покормить питомца', b => { b.append(h('img', {class: 'ae-petfood-art', src: `/assets/pets/icon-${me()?.activePet?.id || 'pet_wolf'}.webp`, alt: ''}), petFoodCard()); })},
      h('span', {class: 'ae-entry-icon'}, '🐾'), h('span', {class: 'ae-grow'}, h('b', {}, 'Покормить питомца уловом'), h('small', {}, `Сытость ${Math.round(petSat())}% · рыба даёт +30–70%`)), h('span', {class: 'ae-coop-go'}, '›')));
  }
  function petHungerTick() {
    if (!me()) return; petSync(); applyPetHunger();
    if (!petHungry()) return;
    const k = petFoodKey() + '_warned'; if (localStorage.getItem(k) || openPanelState || document.documentElement.hasAttribute('data-in-combat')) return;
    localStorage.setItem(k, String(Date.now())); sfx.play('bell');
    openPanel('🐾 Ваш питомец голоден!', body => { body.append(h('img', {class: 'ae-petfood-art', src: `/assets/pets/icon-${me()?.activePet?.id || 'pet_wolf'}.webp`, alt: ''}), petFoodCard()); });
  }
  setInterval(() => { try { petHungerTick(); } catch (e) { console.warn('ae pet', e); } }, 5000);

  function decoratePets() {
    for (const el of document.querySelectorAll('main span, main div, .bottom-sheet-backdrop span, .bottom-sheet-backdrop div, .game-dialog-backdrop span, .game-dialog-backdrop div')) {
      if (el.childElementCount || el.classList.contains('ae-pet-icon')) continue;
      const pet = PET_ICONS[(el.textContent || '').trim()]; if (!pet) continue;
      let card = el; for (let i = 0; i < 4 && card && !(card.textContent || '').includes(pet[1]); i++) card = card.parentElement;
      if (!card || !(card.textContent || '').includes(pet[1])) continue;
      el.classList.add('ae-pet-icon'); el.style.backgroundImage = `url(/assets/pets/icon-${pet[0]}.webp)`;
    }
  }

  // ---------- market: put bag gear on the market (the market only accepts server-held items) ----------
  const MARKET_GEAR = new Set(['weapon', 'offhand', 'helmet', 'armor', 'pants', 'gloves', 'boots', 'amulet', 'ring', 'belt', 'cloak', 'artifact']);
  const depositable = i => i && !i.serverOwned && !i.isEquipped && !i.boundToClan && MARKET_GEAR.has(i.type);
  const STACKABLE = new Set(['material', 'ore', 'potion', 'consumable', 'fish', 'food', 'scroll', 'resource']);
  const transferable = i => i && !i.serverOwned && !i.isEquipped && !i.isLocked && (MARKET_GEAR.has(i.type) ? !i.boundToClan : STACKABLE.has(i.type));
  // Puts a bag item on the server for a deal (market, auction, chat lot, clan storage). qty: how many of a stack.
  async function depositItem(item, qty = 1) {
    const b = B(), p = me(); if (!b || !p) throw new Error('Игра ещё загружается.');
    if (p.worldJourney || document.documentElement.hasAttribute('data-in-combat')) throw new Error('Сначала завершите бой или путь.');
    if (Object.values(p.equipped || {}).some(e => e && e.id === item.id)) throw new Error('Сначала снимите вещь с героя.');
    const n = MARKET_GEAR.has(item.type) ? 1 : Math.max(1, Math.min(item.stackCount || 1, qty));
    const one = {...item, stackCount: n};
    const r = await api('/api/items/deposit', 'POST', {operationId: uuid4(), item: one, quantity: n});
    const srv = {...one, ...(r.item || {}), id: r.itemId, serverOwned: true, marketTradable: true, isLocked: false, isEquipped: false, stackCount: n};
    if ((item.stackCount || 1) <= n) rememberGone([item.id]);
    b.setPlayer(cur => {
      if (!cur) return cur;
      const inv = cur.inventory.flatMap(i => i.id !== item.id ? [i] : (i.stackCount || 1) > n ? [{...i, stackCount: i.stackCount - n}] : []);
      return {...cur, inventory: [...inv, srv]};
    });
    sfx.play('coins'); return srv;
  }
  // ---------- one owner for every item: the bag lives on the device ----------
  // Server-held items that reached the hero (purchases, raid trophies, clan storage, deals) are taken into the bag as
  // ordinary items. The server keeps items only while they are in a deal, so the two sides never disagree about them.
  const claimKey = () => 'aeth_claims_' + uid();
  let claimBusy = false, claimAt = 0;
  async function claimServerItems(force) {
    const p = me(), b = B(); if (!p || !b || claimBusy || walletBusy) return;
    if (p.worldJourney || document.documentElement.hasAttribute('data-in-combat')) return;
    const hasServer = (p.inventory || []).some(i => i.serverOwned) || Object.values(p.equipped || {}).some(i => i?.serverOwned);
    if (!hasServer || (!force && Date.now() - claimAt < 20e3)) return;
    claimBusy = true; claimAt = Date.now();
    let done; try { done = new Set(JSON.parse(localStorage.getItem(claimKey()) || '[]')); } catch { done = new Set(); }
    const op = uuid4();
    try {
      const r = await api('/api/items/claim', 'POST', {operationId: op});
      if (done.has(op) || !r.items?.length) return; done.add(op); localStorage.setItem(claimKey(), JSON.stringify([...done].slice(-50)));
      const rows = new Map(r.items.map(x => [x.id, x]));
      const local = (x, prev) => ({...(prev || {}), ...x.item_json, name: prev?.name || x.item_json.name, id: 'own_' + uuid4(), stackCount: x.quantity, isLocked: x.locked, boundToClan: x.bound_clan_id || undefined, serverOwned: false, marketTradable: false, slot: undefined});
      rememberGone([...rows.keys()]);
      b.setPlayer(cur => {
        if (!cur) return cur;
        const seen = new Set(), equipped = {...(cur.equipped || {})};
        for (const [slot, it] of Object.entries(equipped)) { const x = it && rows.get(it.id); if (x) { equipped[slot] = {...local(x, it), isEquipped: true}; seen.add(x.id); } }
        const inventory = cur.inventory.map(it => { const x = rows.get(it.id); if (!x) return it; seen.add(x.id); return {...local(x, it), isEquipped: false}; });
        for (const x of r.items) if (!seen.has(x.id)) { const it = {...local(x), isEquipped: false}; if (x.equipped_slot && !equipped[x.equipped_slot]) equipped[x.equipped_slot] = {...it, isEquipped: true}; else inventory.push(it); }
        return {...cur, inventory, equipped};
      });
    } catch {} finally { claimBusy = false; }
  }
  setTimeout(() => claimServerItems(true), 10000); setInterval(() => { if (!document.hidden) claimServerItems(); }, 30e3);
  window.addEventListener('aethelgard-market-inventory-refresh', () => setTimeout(() => claimServerItems(true), 3500));
  // ---------- selling on the market: the item just moved to the market is already chosen, the price is filled in ----------
  let pendingSellId = null, sellAuto = null; const priceCache = new Map(), priceBusy = new Set();
  const sellDialog = () => document.querySelector('[role=dialog][aria-label="Выставить на рынок"]');
  const setVal = (el, v) => { const proto = el.tagName === 'SELECT' ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
    Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, String(v)); el.dispatchEvent(new Event(el.tagName === 'SELECT' ? 'change' : 'input', {bubbles: true})); };
  async function priceFor(it) {
    if (priceCache.has(it.id) || priceBusy.has(it.id)) return; priceBusy.add(it.id);
    try { const r = await api('/api/ae-market/price', 'POST', {items: [{id: it.id, templateId: it.templateId, upgradeLevel: it.upgradeLevel || 0, rarity: it.rarity, level: it.level, sellPrice: it.sellPrice, type: it.type, targetClass:it.targetClass, twoHanded:!!it.twoHanded, ascension: ascOf(it) || 0}]});
      if (r.prices?.[it.id]) priceCache.set(it.id, r.prices[it.id]); } catch {} finally { priceBusy.delete(it.id); }
  }
  const BASIS = {market: n => `по рынку: чуть ниже текущих лотов (${n})`, sales: n => `по продажам за 30 дней (${n})`, estimate: () => 'оценка по уровню, редкости и заточке'};
  function paintSellDialog() {
    const d = sellDialog(); if (!d) { sellAuto = null; return; }
    const sel = d.querySelector('select');
    if (pendingSellId && sel && [...sel.options].some(o => o.value === pendingSellId)) { if (sel.value !== pendingSellId) setVal(sel, pendingSellId); pendingSellId = null; return; }
    const id = sel?.value; if (!id) return;
    const nums = [...d.querySelectorAll('input[type=number]')], qtyIn = nums[0], priceIn = nums[1]; if (!priceIn) return;
    const it = (me()?.inventory || []).find(i => i.id === id); if (!it) return;
    const rec = priceCache.get(id); if (!rec) { priceFor(it); return; }
    const qty = Math.max(1, Math.floor(Number(qtyIn?.value) || 1)), want = rec.price * qty, sig = id + '|' + qty;
    if (!sellAuto || sellAuto.sig !== sig) {   // a new item or quantity: fill the price, unless the player typed their own
      if (!sellAuto || sellAuto.id !== id || Number(priceIn.value) === sellAuto.filled) { setVal(priceIn, want); sellAuto = {sig, id, filled: want}; } else sellAuto.sig = sig;
    }
    const grid = priceIn.closest('.grid') || priceIn.parentElement; let hint = d.querySelector('[data-ae-price-hint]');
    if (!hint) { hint = h('div', {class: 'ae-price-hint', 'data-ae-price-hint': '1'}); grid.after(hint); }
    const txt = `💡 Рекомендуемая цена: ${fmt(rec.price)} 🪙 за шт.${qty > 1 ? ` · ${fmt(want)} 🪙 за ${qty}` : ''} — ${BASIS[rec.basis](rec.n)}`;
    if (hint.dataset.txt !== txt) { hint.dataset.txt = txt; hint.replaceChildren(h('span', {}, txt), Number(priceIn.value) !== want ? h('button', {type: 'button', class: 'ae-btn', onclick: () => { setVal(priceIn, want); sellAuto = {sig, id, filled: want}; hint.dataset.txt = ''; }}, 'Подставить') : ''); }
    else if ((Number(priceIn.value) !== want) !== !!hint.querySelector('button')) hint.dataset.txt = '';
  }
  setInterval(() => { try { paintSellDialog(); } catch {} }, 300);
  const openSellDialog = () => [...document.querySelectorAll('main button')].find(x => /Продать вещь/.test(x.textContent) && !x.disabled)?.click();
  function openMarketDeposit() {
    const st = openPanel('🎒 Выставить вещь из сумки', body => {
      const list = (me()?.inventory || []).filter(depositable).sort((a, b) => (b.level || 0) - (a.level || 0));
      body.append(h('p', {class: 'ae-note'}, 'Рынок принимает только вещи, которые хранятся на сервере. Выберите экипировку — она переедет на склад рынка, и её можно будет выставить через «Продать вещь».'));
      if (!list.length) return body.append(h('p', {class: 'ae-empty'}, 'В сумке нет экипировки для продажи (надетые вещи сначала снимите).'));
      for (const it of list) body.append(h('button', {type: 'button', class: 'ae-chat-item ae-equip-row', 'data-ae-rarity': it.rarity || 'common', onclick: async () => {
        try { const srv = await depositItem(it); pendingSellId = srv.id; toast(`«${baseName(it)}» готова к продаже — цена уже подставлена`); closePanel(); setTimeout(openSellDialog, 500); }
        catch (e) { toast(cleanError(e)); }
      }}, h('img', {src: iconFor(it) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(it)}),
        h('span', {class: 'ae-grow'}, h('b', {}, `${baseName(it)}${it.upgradeLevel ? ' +' + it.upgradeLevel : ''}${ascOf(it) ? ' ★' + ascOf(it) : ''}`), h('small', {}, `${RARITY_RU[it.rarity] || ''} · ур. ${it.level || 1}`), h('small', {class: 'ae-chat-item-stats'}, statLine(it.stats) || ''), gemRow(it.gems)),
        h('span', {class: 'ae-equip-go'}, 'На рынок')));
    });
    return st;
  }
  function injectMarketDeposit() {
    const sell = [...document.querySelectorAll('main button')].find(x => /^Продать вещь/.test((x.textContent || '').trim()));
    if (sell && !sell.parentElement.querySelector('[data-ae-market-dep]'))
      sell.after(h('button', {type: 'button', class: sell.className + ' ae-market-dep', 'data-ae-market-dep': '1', onclick: openMarketDeposit}, '🎒 Выставить вещь из сумки'));
    if (!lastTileId) return;
    const item = findItem(lastTileId); if (!depositable(item)) return;
    for (const d of document.querySelectorAll('.game-dialog-backdrop, .bottom-sheet-backdrop, .fixed.inset-0')) {
      const share = d.querySelector('[data-ae-share]'); if (!share || d.querySelector('[data-ae-to-market]')) continue;
      share.parentElement.insertBefore(h('button', {type: 'button', class: share.className.replace('ae-share', '') + ' ae-share', 'data-ae-to-market': '1', onclick: async () => {
        const cur = findItem(lastTileId) || item; if (!confirm(`Перенести «${baseName(cur)}» на склад рынка? После этого её можно выставить в «Рынок → Продать вещь».`)) return;
        try { const srv = await depositItem(cur); pendingSellId = srv.id; toast('Готово: на Рынке нажмите «Продать вещь» — вещь и цена уже выбраны'); document.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true})); setTimeout(openSellDialog, 500); } catch (e) { toast(cleanError(e)); }
      }}, '🏷️ На рынок'), share.nextSibling);
    }
  }
  // ---------- modern «Меню»: one style, no duplicates, add-on features as a native group ----------
  // Line icons in the menu's own style (stroke = currentColor, 28×28 like the game's icons)
  const LINE = {
    season: '<path d="M9 4h10v5a5 5 0 0 1-10 0z"/><path d="M9 6H5a3 3 0 0 0 4 4M19 6h4a3 3 0 0 1-4 4M14 14v5M10 23h8M11 19h6"/>',
    mentor: '<circle cx="10" cy="8" r="3.5"/><circle cx="19.5" cy="11" r="2.5"/><path d="M3.5 22c.6-4 3.4-6.5 6.5-6.5s5.9 2.5 6.5 6.5M15.5 21.5c.4-2.6 2-4.2 4-4.2s3.6 1.6 4 4.2"/><path d="M8 3l2-1.5L12 3"/>',
    scale: '<circle cx="12" cy="12" r="7"/><path d="M17 17l7 7M9 12h6M12 9v6"/>',
    gems: '<path d="M8 4h12l4 6-10 14L4 10z"/><path d="M4 10h20M11 4l-2 6 5 14 5-14-2-6"/>',
    invite: '<circle cx="11" cy="10" r="4"/><path d="M3.5 23c.7-4 3.7-6.5 7.5-6.5 1.6 0 3 .4 4.2 1.2M21 14v8M17 18h8"/>',
    coop: '<path d="M5 24V12a9 9 0 0 1 18 0v12M3.5 24h21M11 24v-6a3 3 0 0 1 6 0v6M9 13.5h10"/>',
    duel: '<path d="M5 5l12 12M5 5h3.5L19 15.5M5 5v3.5L15.5 19M23 5L11 17M23 5h-3.5L9 15.5M23 5v3.5L12.5 19M8 20l-3 3M20 20l3 3M7 18l3 3M21 18l-3 3"/>',
    quests: '<path d="M9 5h12a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H10a2 2 0 0 1-2-2V7a2 2 0 0 0-2-2h3M6 5a2 2 0 0 0-2 2v2h4M12 11h7M12 15h7M12 19h4"/>',
    merge: '<path d="M14 4l2.6 5.3 5.9.9-4.2 4.1 1 5.8L14 17.4l-5.3 2.7 1-5.8-4.2-4.1 5.9-.9z"/>',
    friends: '<circle cx="10" cy="9.5" r="3.5"/><circle cx="19.5" cy="10.5" r="2.8"/><path d="M3.5 22.5c0-3.6 2.9-6.5 6.5-6.5s6.5 2.9 6.5 6.5M16 16.6c1-.6 2.2-.9 3.5-.9 2.8 0 5 2.2 5 5.3"/>',
    promo: '<rect x="5" y="12" width="18" height="11" rx="1.5"/><path d="M4 8.5h20V12H4zM14 8.5V23M14 8.5c-1.5-3-5.2-4-6.2-2.1s2 3 6.2 2.1zm0 0c1.5-3 5.2-4 6.2-2.1s-2 3-6.2 2.1z"/>',
    profile: '<circle cx="14" cy="10" r="4.5"/><path d="M5.5 23.5c.8-4.4 4.3-7 8.5-7s7.7 2.6 8.5 7"/><path d="M20.5 4.5l1 2 2.2.3-1.6 1.5.4 2.2-2-1-2 1 .4-2.2-1.6-1.5 2.2-.3z" fill="currentColor" stroke="none"/>',
    horde: '<path d="M14 4c-5 0-8.5 3.4-8.5 8 0 2.6 1.2 4.5 3 5.6V21a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-3.4c1.8-1.1 3-3 3-5.6 0-4.6-3.5-8-8.5-8z"/><circle cx="10.6" cy="12.6" r="1.8"/><circle cx="17.4" cy="12.6" r="1.8"/><path d="M12 22v-2.4M16 22v-2.4"/>',
    news: '<rect x="4.5" y="5.5" width="19" height="17" rx="2"/><path d="M8.5 10h11M8.5 14h11M8.5 18h6"/><circle cx="21.5" cy="6.5" r="2.5" fill="currentColor" stroke="none"/>',
    phone: '<rect x="8" y="3.5" width="12" height="21" rx="2.5"/><path d="M12.5 20.5h3"/>',
    wiki: '<path d="M14 7.5c-2.5-2-6-2.5-9.5-2v16c3.5-.5 7 0 9.5 2 2.5-2 6-2.5 9.5-2v-16c-3.5-.5-7 0-9.5 2zM14 7.5v16"/>',
    coll: '<path d="M5 5.5h5.5v17H5zM11.5 5.5H17v17h-5.5zM18.5 7l4.5-1.2 4 15.6-4.5 1.2z"/>',
    path: '<circle cx="14" cy="14" r="10"/><path d="M17.5 10.5l-2 5-5 2 2-5z"/>',
    gift: '<rect x="4.5" y="11" width="19" height="12" rx="1.5"/><path d="M3.5 7.5h21v3.5h-21zM14 7.5v15.5M14 7.5c-1.5-4-6-4.5-6-1.5 0 1.5 3 1.5 6 1.5zM14 7.5c1.5-4 6-4.5 6-1.5 0 1.5-3 1.5-6 1.5z"/>',
    chars: '<circle cx="10.5" cy="9.5" r="3.5"/><path d="M3.5 22.5c0-4 3-6.5 7-6.5s7 2.5 7 6.5"/><circle cx="19.5" cy="10.5" r="2.8"/><path d="M19.5 16c3 0 5 2 5 5.5"/>',
    cloud: '<path d="M8 21.5h12.5a4.5 4.5 0 0 0 .6-9 6.5 6.5 0 0 0-12.6-1.6A5.3 5.3 0 0 0 8 21.5z"/><path d="M14 13v6M11.5 16.5L14 19l2.5-2.5"/>'};
  const lineIcon = k => h('span', {class: 'reference-icon ae-line-icon', 'aria-hidden': 'true', html: `<svg width="25" height="25" viewBox="0 0 28 28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${LINE[k]}</svg>`});
  // ---------- 🧭 «Путь новичка»: 7 steps with rewards for a new hero (server: tgcloud/lib/path.js) ----------
  let pathState = null, pathAt = 0, pathBusy = false;
  async function loadPath(force) {
    if (!me() || pathBusy || (!force && Date.now() - pathAt < 120e3)) return pathState;
    pathBusy = true; try { pathState = await api('/api/ae-path'); pathAt = Date.now(); } catch {} finally { pathBusy = false; }
    paintPathPill(); return pathState;
  }
  const pathKey = k => `aeth_path_${k}_${uid()}`;
  const pathGearSig = p => Object.entries(p?.equipped || {}).filter(([, v]) => v).map(([k, v]) => k + ':' + (v.id || v.templateId || '')).sort().join('|');
  let lastSP = null;
  // what the game itself shows: a won fight, spent stat points, new gear, the settlement, level 5 (the skill: a click in a fight)
  function pathSeen() {
    const p = me(); if (!p) return [];
    const out = [];
    if ((p.statsSummary?.battlesWon || 0) >= 1 || (p.statsSummary?.monstersKilled || 0) >= 1) out.push('win');
    const sp = Number(p.statPoints) || 0; if (lastSP != null && sp < lastSP) out.push('stats'); lastSP = sp;
    const sig = pathGearSig(p), was = localStorage.getItem(pathKey('gear')); if (was == null) localStorage.setItem(pathKey('gear'), sig); else if (sig && sig !== was) out.push('gear');
    if (p.worldPlace === 'settlement') out.push('town');
    if ((p.level || 1) >= 5) out.push('level5');
    if (localStorage.getItem(pathKey('skill'))) out.push('skill');
    return out;
  }
  document.addEventListener('click', e => {
    if (!document.documentElement.hasAttribute('data-in-combat') || !pathState?.eligible) return;
    const b = e.target.closest?.('button'), names = (me()?.skills || []).map(x => x.name).filter(Boolean);
    if (b && names.some(n => (b.textContent || '').includes(n))) localStorage.setItem(pathKey('skill'), '1');
  }, true);
  async function pathTick() {
    if (!pathState?.eligible || document.hidden) return;
    const done = new Set(pathState.steps.filter(x => x.done).map(x => x.id)), fresh = pathSeen().filter(id => !done.has(id));
    if (!fresh.length) return;
    try { const before = done; pathState = await api('/api/ae-path/mark', 'POST', {steps: fresh}); pathAt = Date.now();
      for (const st of pathState.steps) if (st.done && !st.claimed && !before.has(st.id)) toast(`🧭 Путь новичка: «${st.title}» выполнено — заберите награду!`);
    } catch {}
    paintPathPill();
  }
  setTimeout(() => loadPath(true), 8000); setInterval(() => { if (me()) loadPath().then(() => pathTick()); }, 3000);
  function paintPathPill() {
    let pill = document.querySelector('.ae-path-pill'); const s = pathState;
    const hide = !s?.eligible || !me() || document.documentElement.hasAttribute('data-in-combat') || !!document.querySelector('.ae-panel, .ae-story, [role=dialog], .ae-relink, .registration-screen, #startup-splash, #tavern-chat') || !document.querySelector('nav');
    if (!pill) { if (!s?.eligible) return; pill = h('button', {type: 'button', class: 'ae-path-pill', onclick: () => openPath()}); document.body.append(pill); }
    pill.hidden = hide; if (hide) return;
    const txt = `🧭 Путь новичка ${s.claimed}/${s.steps.length}${s.ready ? ' · 🎁' : ''}`; if (pill.textContent !== txt) pill.textContent = txt;
    pill.classList.toggle('has-gift', !!s.ready);
  }
  setInterval(() => { try { paintPathPill(); } catch {} }, 1000);
  const goNav = t => () => { closePanel(); const nav = window.__aeNav; const tab = {"Мир":"world","Охота":"hunter","Поселение":"settlement","Сумка":"inventory"}[t]; if (nav && t==="Герой") return nav.sheet(true); if (nav && tab) return nav.go(tab); setTimeout(() => [...document.querySelectorAll("nav button, nav a")].find(b => (b.textContent || "").includes(t))?.click(), 200); };
  const PATH_GO = {win: ['Охота', goNav('Охота')], stats: ['Герой', goNav('Герой')], gear: ['Сумка', goNav('Сумка')], town: ['Поселение', () => { const has = [...document.querySelectorAll('nav button, nav a')].some(b => (b.textContent || '').includes('Поселение')); if (has) return goNav('Поселение')(); goNav('Мир')(); setTimeout(() => toast('🏘️ В «Мире» отправьтесь в Поселение — дорога займёт немного времени.'), 700); }], daily: ['Награда', () => openDaily()], channel: ['Канал', () => openSub()], bot: ['Бот', () => { try { Telegram.WebApp.openTelegramLink('https://t.me/Aethelgardr_RPG_Bot?start=notify'); } catch { window.open('https://t.me/Aethelgardr_RPG_Bot?start=notify'); } setTimeout(() => openInbox('events'), 400); }], level5: ['Охота', goNav('Охота')]};
  async function claimPath(step) {
    let pend; try { pend = JSON.parse(localStorage.getItem(pathKey('pending')) || 'null'); } catch { pend = null; }
    const op = pend?.step === step ? pend.op : uuid4(); localStorage.setItem(pathKey('pending'), JSON.stringify({step, op}));
    try {
      const r = await api('/api/ae-path/claim', 'POST', {step, operationId: op});
      let done; try { done = new Set(JSON.parse(localStorage.getItem(pathKey('done')) || '[]')); } catch { done = new Set(); }
      if (!done.has(op)) { const parts = grantReward(r.gifts || {}); done.add(op); localStorage.setItem(pathKey('done'), JSON.stringify([...done].slice(-20)));
        toast(r.finished ? `🎉 Путь новичка пройден! ${parts.join(', ')}` : `🧭 Награда: ${parts.join(', ')}`); sfx.play('coins'); if (r.finished) B()?.sound?.playVictory?.(); if (r.gifts?.premiumDays) setTimeout(() => checkPremium(), 800); }
      localStorage.removeItem(pathKey('pending')); pathState = r; pathAt = Date.now(); paintPathPill(); return true;
    } catch (e) { if (/уже получена/i.test(String(e?.message || ''))) localStorage.removeItem(pathKey('pending')); toast(cleanError(e)); return false; }
  }
  setTimeout(() => { try { const pend = JSON.parse(localStorage.getItem(pathKey('pending')) || 'null'); if (pend?.step) claimPath(pend.step); } catch {} }, 10000);   // a claim cut off mid-way
  function openPath() {
    openPanel('🧭 Путь новичка', body => {
      const s = pathState;
      if (!s) { body.append(h('p', {class: 'ae-empty'}, 'Загрузка…')); loadPath(true).then(() => openPanelState && openPath()); return; }
      if (!s.eligible) { body.append(h('p', {class: 'ae-note'}, s.finished ? '🎉 Путь новичка пройден — все награды получены. Удачи в королевстве!' : 'Путь новичка — для героев до 10 уровня.')); return; }
      body.append(h('p', {class: 'ae-note'}, 'Девять шагов, чтобы освоиться в Аэтельгарде. За каждый — награда, а за 5 уровень — 👑 Premium на сутки: автобой, офлайн-добыча и другие удобства.'),
        h('div', {class: 'ae-path-bar'}, h('i', {style: `width:${Math.round(100 * s.claimed / s.steps.length)}%`})));
      for (const st of s.steps) {
        const go = PATH_GO[st.id];
        body.append(h('div', {class: 'ae-path-step' + (st.claimed ? ' is-claimed' : st.done ? ' is-ready' : '')},
          h('span', {class: 'ae-path-ico'}, st.claimed ? '✅' : st.icon),
          h('div', {class: 'ae-grow'}, h('b', {}, st.title), h('small', {}, st.claimed ? 'Награда получена' : st.hint), h('div', {class: 'ae-path-gift'}, '🎁 ' + giftParts(st.gifts).join(' · '))),
          st.claimed ? '' : st.done ? h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: async ev => { ev.currentTarget.disabled = true; if (await claimPath(st.id)) openPath(); else ev.currentTarget.disabled = false; }}, 'Забрать')
            : go ? h('button', {type: 'button', class: 'ae-btn', onclick: go[1]}, go[0]) : ''));
      }
    }, {cls: 'ae-hq-panel'});
  }
  // ---------- 🤖 bot messages: on/off (the game's own notification setting) ----------
  function botToggleRow() {
    const row = h('div', {class: 'ae-bot-toggle'}, h('small', {class: 'ae-sub'}, '🤖 Сообщения от бота: загрузка…'));
    api('/api/notifications').then(d => {
      const on = d?.settings?.enabled === true, started = !!d?.botStarted;
      if (!started) { row.replaceChildren(h('div', {class: 'ae-grow'}, h('b', {}, '🤖 Сообщения от бота'), h('small', {}, 'Запустите бота, чтобы получать напоминания: награда за вход, энергия, шахта, подарки.')),
        h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: () => { try { Telegram.WebApp.openTelegramLink('https://t.me/Aethelgardr_RPG_Bot?start=notify'); } catch { window.open('https://t.me/Aethelgardr_RPG_Bot?start=notify'); } }}, 'Открыть бота')); return; }
      row.replaceChildren(h('div', {class: 'ae-grow'}, h('b', {}, `🤖 Сообщения от бота: ${on ? 'включены' : 'выключены'}`), h('small', {}, on ? 'Напоминания о награде за вход, энергии, шахте, арене и подарках.' : 'Включите, чтобы не пропускать награды и подарки.')),
        h('button', {type: 'button', class: 'ae-btn' + (on ? '' : ' ae-primary'), onclick: async ev => { ev.currentTarget.disabled = true;
          try { await api('/api/notifications/settings', 'POST', {enabled: !on}); toast(on ? '🔕 Сообщения от бота выключены.' : '🔔 Сообщения от бота включены.'); } catch (e) { toast(cleanError(e)); }
          row.replaceWith(botToggleRow()); }}, on ? 'Выключить' : 'Включить'));
    }, () => row.remove());
    return row;
  }
  // ---------- 📣 reward for subscribing to the channel (server checks the subscription with Telegram: tgcloud/lib/sub.js) ----------
  const subPendKey = () => 'aeth_sub_pending_' + uid(), subDoneKey = () => 'aeth_sub_done_' + uid();
  const openChannel = () => { try { Telegram.WebApp.openTelegramLink('https://t.me/Aethelgardo'); } catch { window.open('https://t.me/Aethelgardo'); } };
  async function claimSub(btn) {
    let op; try { op = JSON.parse(localStorage.getItem(subPendKey()) || 'null')?.op; } catch {} op ||= uuid4(); localStorage.setItem(subPendKey(), JSON.stringify({op}));
    if (btn) btn.disabled = true;
    try {
      const r = await api('/api/ae-sub/claim', 'POST', {operationId: op});
      if (!localStorage.getItem(subDoneKey())) { const parts = grantReward(r.gifts || {}); localStorage.setItem(subDoneKey(), op); toast(`📣 Спасибо за подписку! ${parts.join(', ')}`); sfx.play('coins'); B()?.sound?.playVictory?.(); setTimeout(() => checkPremium(), 800); }
      localStorage.removeItem(subPendKey()); openSub(); return true;
    } catch (e) { if (/уже получена/i.test(String(e?.message || ''))) localStorage.removeItem(subPendKey()); toast(cleanError(e)); if (btn) btn.disabled = false; return false; }
  }
  function openSub() {
    openPanel('📣 Канал Аэтельгарда', body => {
      const box = h('div', {}, h('p', {class: 'ae-empty'}, 'Загрузка…')); body.append(box);
      api('/api/ae-sub').then(d => {
        box.replaceChildren(h('p', {class: 'ae-note'}, 'В канале — обновления, события, промокоды и итоги сезона. Подпишитесь — и заберите подарок: один раз на аккаунт.'),
          h('div', {class: 'ae-card ae-apk-gift'}, h('b', {}, '🎁 Подарок за подписку'), h('div', {class: 'ae-sub'}, giftParts(d.gift).join(' · '))),
          d.claimed ? h('div', {class: 'ae-pill'}, '✅ Подарок получен — спасибо, что вы с нами!')
            : h('div', {class: 'ae-grid2'}, h('button', {type: 'button', class: 'ae-btn', onclick: openChannel}, '📣 Открыть канал'),
                h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: ev => claimSub(ev.currentTarget)}, d.subscribed ? '🎁 Забрать подарок' : '✅ Проверить и забрать')));
      }, e => box.replaceChildren(h('p', {class: 'ae-empty'}, cleanError(e))));
    }, {cls: 'ae-hq-panel'});
  }
  // offered once to heroes from level 3, when nothing else is on the screen
  setInterval(async () => {
    const p = me(); if (!p || (p.level || 1) < 3 || document.hidden || document.documentElement.hasAttribute('data-in-combat') || document.querySelector('.ae-panel, .ae-story, [role=dialog], .ae-relink')) return;
    const k = 'aeth_sub_offer_' + uid(); if (localStorage.getItem(k) || localStorage.getItem(subDoneKey())) return; localStorage.setItem(k, '1');
    try { const d = await api('/api/ae-sub'); if (!d.claimed) popup({icon: '📣', text: 'Подпишитесь на канал игры — и получите Premium на сутки, 500 🪙 и 50 ⚡!', act: 'Забрать', fn: () => openSub()}); } catch {}
  }, 20e3);
  setTimeout(() => { try { if (JSON.parse(localStorage.getItem(subPendKey()) || 'null')?.op) claimSub(); } catch {} }, 11000);
  // ---------- 🎁 Daily login reward: a 7-day calendar, one reward a day per Telegram account ----------
  const dailyDoneKey = () => 'aeth_daily_done_' + uid(), dailyPendKey = () => 'aeth_daily_pending_' + uid();
  const dailyDone = () => { try { return new Set(JSON.parse(localStorage.getItem(dailyDoneKey()) || '[]')); } catch { return new Set(); } };
  const dailyIcons = g => [g.premiumDays && '👑', g.gold && '🪙', g.silver && '🥈', g.fragments && '✦', g.energy && '⚡', g.arenaTickets && '🎟️'].filter(Boolean).slice(0, 3).join('');
  async function claimDaily(opIn) {
    const op = opIn || (() => { try { return JSON.parse(localStorage.getItem(dailyPendKey()) || 'null')?.op; } catch { return null; } })() || uuid4();
    localStorage.setItem(dailyPendKey(), JSON.stringify({op}));
    try {
      const r = await api('/api/ae-daily/claim', 'POST', {operationId: op});
      const d = dailyDone(); if (!d.has(op)) { const parts = grantReward(r.gifts || {}); d.add(op); localStorage.setItem(dailyDoneKey(), JSON.stringify([...d].slice(-40)));
        toast(`🎁 День ${r.day}: ${parts.join(', ')}`); sfx.play('coins'); B()?.sound?.playVictory?.(); if (r.gifts?.premiumDays) setTimeout(() => checkPremium(), 800); }
      localStorage.removeItem(dailyPendKey()); return r;
    } catch (e) { if (/уже получена/i.test(String(e?.message || ''))) localStorage.removeItem(dailyPendKey()); if (!opIn) toast(cleanError(e)); return null; }
  }
  function openDaily() {
    openPanel('🎁 Награда за вход', body => {
      body.append(h('p', {class: 'ae-note'}, 'Заходите каждый день и забирайте награду. Каждый следующий день — награда лучше, на 7-й день — 👑 Premium на сутки. Пропустили день — серия начнётся с первого дня. Одна награда в день на аккаунт.'));
      const box = h('div', {}, h('p', {class: 'ae-empty'}, 'Загрузка…')); body.append(box);
      api('/api/ae-daily').then(d => {
        const tiles = d.rewards.map((g, i) => { const n = i + 1, taken = n <= d.done, today = n === d.day && !d.claimedToday;
          return h('div', {class: 'ae-daily-day' + (taken ? ' is-taken' : '') + (today ? ' is-today' : '') + (n === 7 ? ' is-big' : '')},
            h('small', {}, `День ${n}`), h('span', {class: 'ae-daily-ico'}, taken ? '✅' : dailyIcons(g)), h('b', {}, giftParts(g).join(' · '))); });
        const left = Math.max(0, Date.parse(d.resetAt) - Date.now()), hh = Math.floor(left / 36e5), mm = Math.floor(left % 36e5 / 6e4);
        box.replaceChildren(h('div', {class: 'ae-daily-grid'}, ...tiles),
          d.claimedToday ? h('p', {class: 'ae-daily-next'}, `✅ Сегодняшняя награда получена. Следующая — через ${hh} ч ${mm} мин.`)
            : h('button', {type: 'button', class: 'ae-btn ae-primary ae-wide', onclick: async ev => { ev.currentTarget.disabled = true; if (await claimDaily()) openDaily(); else ev.currentTarget.disabled = false; }}, `🎁 Забрать награду дня ${d.day}`));
      }, e => box.replaceChildren(h('p', {class: 'ae-empty'}, cleanError(e))));
    }, {cls: 'ae-hq-panel'});
  }
  // once a day the calendar opens by itself (not in a fight, not over another window, not in a new hero's first minutes)
  async function dailyAutoOpen() {
    const p = me(); if (!p || (p.level || 1) < 2 || document.hidden || document.documentElement.hasAttribute('data-in-combat') || document.querySelector('.ae-panel, .ae-story, [role=dialog], .ae-relink')) return;
    const k = 'aeth_daily_seen_' + uid(), today = new Date().toISOString().slice(0, 10); if (localStorage.getItem(k) === today) return;
    let d; try { d = await api('/api/ae-daily'); } catch { return; }
    localStorage.setItem(k, today); if (!d.claimedToday) openDaily();
  }
  setTimeout(() => { try { const pend = JSON.parse(localStorage.getItem(dailyPendKey()) || 'null'); if (pend?.op) claimDaily(pend.op); } catch {} }, 9000);   // a claim cut off mid-way
  setInterval(() => { try { dailyAutoOpen(); } catch {} }, 15e3);
  // ---------- 👥 Several heroes on one Telegram account (the hero is chosen before the game loads: aeth-char.js) ----------
  const CH = window.__aeChar || null;
  function switchChar(slot) {
    if (!CH) return toast('Персонажи доступны в игре из Telegram.');
    try { if (slot) localStorage.setItem(CH.key, String(slot)); else localStorage.removeItem(CH.key); } catch {}
    sfx.play('page'); setTimeout(() => location.reload(), 150);
  }
  function openChars() {
    if (!CH) return toast('Персонажи доступны в игре из Telegram.');
    openPanel('👥 Персонажи', body => {
      body.append(h('p', {class: 'ae-note'}, 'На одном аккаунте Telegram можно играть тремя героями. Второй — бесплатно, третий открывается с 👑 Premium. Premium общий для всех героев; промокоды и подарок за приложение — один раз на аккаунт. Второго и третьего героя можно удалить (🗑), чтобы освободить место.'));
      const list = h('div', {class: 'ae-chars'}, h('p', {class: 'ae-empty'}, 'Загрузка…')); body.append(list);
      api('/api/ae-chars').then(d => {
        list.replaceChildren(...d.chars.map(c => {
          const n = c.slot + 1;
          if (c.exists) return h('div', {class: 'ae-char' + (c.current ? ' is-on' : '')},
            h('img', {class: 'ae-avatar', src: heroPortrait(c.cls), alt: ''}),
            h('div', {class: 'ae-grow'}, h('small', {}, `Персонаж ${n}${c.current ? ' · сейчас в игре' : ''}`), h('b', {}, c.name), h('div', {class: 'ae-sub'}, `${c.level} ур.${c.cls ? ' · ' + (CLASS_RU2[c.cls] || c.cls) : ''}`)),
            c.current ? h('span', {class: 'ae-char-tag'}, '✓') : h('div', {class: 'ae-char-acts'}, h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: () => switchChar(c.slot)}, 'Играть'),
              c.slot ? h('button', {type: 'button', class: 'ae-btn ae-char-del', title: 'Удалить героя', onclick: ev => deleteChar(c, ev.currentTarget)}, '🗑') : ''));
          if (c.locked) return h('div', {class: 'ae-char is-locked'}, h('span', {class: 'ae-char-plus'}, '👑'),
            h('div', {class: 'ae-grow'}, h('small', {}, `Персонаж ${n}`), h('b', {}, 'Откроется с Premium'), h('div', {class: 'ae-sub'}, 'Оформите Premium — и создайте третьего героя.')));
          return h('div', {class: 'ae-char is-empty'}, h('span', {class: 'ae-char-plus'}, '＋'),
            h('div', {class: 'ae-grow'}, h('small', {}, `Персонаж ${n}`), h('b', {}, 'Свободное место'), h('div', {class: 'ae-sub'}, 'Новый герой с 1 уровня: другой класс и своя история.')),
            h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: () => { if (confirm(`Создать персонажа ${n}? Текущий герой сохранится — вернуться к нему можно здесь же, в «Персонажах».`)) switchChar(c.slot); }}, 'Создать'));
        }));
      }, e => list.replaceChildren(h('p', {class: 'ae-empty'}, cleanError(e))));
    }, {cls: 'ae-hq-panel'});
  }
  async function deleteChar(c, btn) {
    if (!confirm(`Удалить героя «${c.name}» (${c.level} ур.) навсегда?\n\nУровень, вещи, золото, соратники, питомец и место в клане будут удалены. Отменить это нельзя.`)) return;
    if (!confirm(`Точно удалить «${c.name}»? Это последнее предупреждение.`)) return;
    const id = String(8e15 + Number(CH.tg) * 4 + c.slot);   // the same rule as tgcloud/lib/alts.js
    btn.disabled = true;
    try {
      await api('/api/ae-chars/delete', 'POST', {slot: c.slot, confirm: id});
      try { for (const k of Object.keys(localStorage)) if (k.includes(id)) localStorage.removeItem(k); } catch {}
      toast(`🗑 Герой «${c.name}» удалён. Место ${c.slot + 1} свободно.`); sfx.play('page'); openChars();
    } catch (e) { btn.disabled = false; toast(cleanError(e)); }
  }
  // A new hero's class screen: a way back to the hero the player already has.
  setInterval(() => {
    if (document.hidden || !CH?.slot || me()) return;
    const head = document.querySelector('[data-ae-cls-legend]'); if (!head || document.querySelector('[data-ae-char-back]')) return;
    head.before(h('button', {type: 'button', class: 'ae-btn ae-wide ae-char-back', 'data-ae-char-back': '1', onclick: () => switchChar(0)}, '↩ Вернуться к основному персонажу'));
  }, 800);
  const AE_GROUP = [['season', 'Сезон 1', () => openSeason()], ['mentor', 'Наставничество', () => openMentor()], ['profile', 'Профиль', () => openProfile()], ['gift', 'Награда за вход', () => openDaily()], ['news', 'Канал: подарок за подписку', () => openSub()], ['path', 'Путь новичка', () => openPath()], ['chars', 'Персонажи', () => openChars()], ['news', 'Что нового', openNews], ['horde', 'Орда', () => openHorde()], ['coop', 'Кооп', openCoop], ['duel', 'Дуэли', () => openDuel()], ['quests', 'Кооп и PvP задания', () => openSpecialQuests()], ['merge', 'Объединение', openMerge],
    ['friends', 'Друзья', () => openFriends()], ['invite', 'Пригласить друга', () => openInvite()], ['promo', 'Промокод', openPromo], ['wiki', 'Вики', openWiki], ['scale', 'Интерфейс: стиль и размер', () => openUiScale()], ['coll', 'Коллекция', () => openCollection()], ['cloud', 'Перенос героя', () => openCloudPanel()], ['phone', 'Приложение Android', () => openApkInfo()]];
  // Switch the game's interface style (the game's own switch lives in the Telegram settings button / desktop top bar).
  function switchStyle(k, label) {
    if ((isModern() ? 'modern' : 'fantasy') === k) return;
    const btn = [...document.querySelectorAll('button')].find(b => (b.textContent || '').trim() === label && !b.closest('.ae-panel'));
    if (btn) { btn.click(); setTimeout(() => { if (localStorage.getItem('aethelgard_interface_style') !== k) toast('Дождитесь загрузки героя и попробуйте ещё раз.'); }, 600); return; }
    try { localStorage.setItem('aethelgard_interface_style', k); } catch {}
    location.reload();
  }
  function openUiScale() {
    const st = openPanel('🔍 Интерфейс', body => {
      const cur = localStorage.getItem('aeth_ui_scale') || 'x1';
      body.append(h('p', {class: 'ae-note'}, 'Уменьшите интерфейс, если на экране тесно. Настройка сохраняется на этом устройстве.'));
      const style = isModern() ? 'modern' : 'fantasy';
      body.append(h('h3', {class: 'ae-h3'}, '🎨 Стиль интерфейса'), h('div', {class: 'ae-scale-list'}, [['modern', 'Современный'], ['fantasy', 'Фэнтези']].map(([k, l]) => h('button', {type: 'button', class: 'ae-btn ae-scale-opt' + (k === style ? ' ae-primary is-on' : ''), onclick: () => switchStyle(k, l)}, l))));
      const fxCur = fxMode();
      body.append(h('h3', {class: 'ae-h3'}, '✨ Эффекты боя'), h('div', {class: 'ae-scale-list'}, [['high', 'Полные'], ['low', 'Лёгкие'], ['off', 'Выключены']].map(([k, l]) => h('button', {type: 'button', class: 'ae-btn ae-scale-opt' + (k === fxCur ? ' ae-primary is-on' : ''), onclick: () => { localStorage.setItem('aeth_fx', k); syncAnim(); st.rerender(); }}, h('b', {}, l)))));
      body.append(h('div', {class: 'ae-scale-list'}, UI_SCALES.map(([k, label, z]) => h('button', {type: 'button', class: 'ae-btn ae-scale-opt' + (k === cur ? ' ae-primary is-on' : ''), onclick: () => {
        localStorage.setItem('aeth_ui_scale', k); applyUiScale(); sfx.play('page'); st.rerender(); setTimeout(() => window.dispatchEvent(new Event('resize')), 50); }},
        h('b', {}, label), h('small', {}, `${Math.round(z * 100)}%`)))));
    });
  }
  function tidyMechanicsMenu(menu) {
    if (!menu.querySelector(':scope > [data-ae-group]')) {
      const group = h('section', {class: 'mechanics-group', 'data-ae-group': '1'}, h('header', {}, h('h2', {}, 'Приключения'), h('p', {}, 'Вместе и против всех')),
        h('div', {class: 'mechanics-grid'}, AE_GROUP.filter(x => x[0] !== 'path' || pathState?.eligible).map(([icon, label, fn]) => h('div', {class: 'mechanics-entry'},
          h('button', {type: 'button', 'data-ae-news-btn': icon === 'news' ? '1' : null, onclick: e => { e.stopPropagation(); fn(); }}, lineIcon(icon), h('span', {class: 'mechanics-entry-label'}, label))))));
      const first = menu.querySelector(':scope > .mechanics-group');
      menu.insertBefore(group, first ? first.nextSibling : null);
    }
    // Places that live in «Поселение» are not repeated in the menu; groups left empty disappear.
    const SETTLEMENT = new Set(['Арена', 'Создание', 'Кузница', 'Алхимия', 'Шахта', 'Рыбалка', 'Клан', 'Чат', 'Рынок', 'Спутники', 'Задания']);
    for (const g of menu.querySelectorAll(':scope > .mechanics-group:not([data-ae-group])')) {
      let shown = 0;
      for (const e of g.querySelectorAll('.mechanics-entry')) {
        const dup = SETTLEMENT.has((e.querySelector('.mechanics-entry-label')?.textContent || '').trim());
        if (dup !== e.classList.contains('ae-dup')) e.classList.toggle('ae-dup', dup);
        if (!dup && !e.querySelector('.mechanics-pin[aria-pressed="true"]') && !/^Герой$/.test((e.querySelector('.mechanics-entry-label')?.textContent || '').trim())) shown++;
      }
      if (!shown !== g.classList.contains('ae-empty')) g.classList.toggle('ae-empty', !shown);
    }
    // «Журнал приключений» repeats «Задания» and «Достижения» from «Развитие»
    for (const b of menu.querySelectorAll(':scope > .mechanics-utilities > button'))
      if (/^Журнал приключений$/.test((b.textContent || '').trim()) && !b.classList.contains('ae-hide')) b.classList.add('ae-hide');
    // favorites: a small star on each pinned tile unpins it (the group copy of the entry is hidden)
    for (const fav of menu.querySelectorAll('.mechanics-favorites > div > button')) {
      if (fav.querySelector('.ae-unpin')) continue;
      const label = (fav.textContent || '').trim();
      fav.append(h('span', {class: 'ae-unpin', role: 'button', title: 'Убрать из избранного', onclick: e => { e.stopPropagation(); e.preventDefault(); [...menu.querySelectorAll('.mechanics-group .mechanics-pin')].find(x => (x.getAttribute('aria-label') || '').endsWith(': ' + label))?.click(); }}, '★'));
    }
  }
  // ---------- modern header: real gold / silver coins instead of two identical circles ----------
  function decorateCurrencies() {
    const p = me(); if (!p) return;
    const digits = v => String(v ?? '').replace(/\D/g, '');
    for (const r of document.querySelectorAll('.modern-resource')) {
      const n = digits(r.querySelector('b')?.textContent);
      const kind = n && n === digits(p.gold) ? 'gold' : n && n === digits(p.silver) ? 'silver' : r.getAttribute('data-ae-cur');
      if (kind && r.getAttribute('data-ae-cur') !== kind) { r.setAttribute('data-ae-cur', kind); r.title = kind === 'gold' ? 'Золото' : 'Серебро'; }
    }
    const pet = document.querySelector('[data-settlement-place="pets"] .settlement-place-icon img');
    if (pet && pet.getAttribute('src') !== '/assets/pets/place-icon-v1.webp') pet.setAttribute('src', '/assets/pets/place-icon-v1.webp');
  }

  // ---------- analytics: which sections players open (batched, sent once a minute) ----------
  const visitQ = [], visitLast = {};
  function logVisit(key) {
    key = String(key || '').replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!key || Date.now() - (visitLast[key] || 0) < 30e3) return; visitLast[key] = Date.now(); visitQ.push(key);
  }
  async function flushVisits() { if (!visitQ.length || !uid()) return; const s = visitQ.splice(0, 30); try { await api('/api/ae-track', 'POST', {s}); } catch { visitQ.unshift(...s.slice(0, 30 - visitQ.length)); } }
  setInterval(flushVisits, 60e3);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') flushVisits(); });
  document.addEventListener('click', e => {
    const nav = e.target.closest?.('nav button, nav a, .bottom-nav button, [class*="bottom-nav"] button');
    if (nav) logVisit('Меню: ' + (nav.innerText || nav.getAttribute('aria-label') || ''));
    const place = e.target.closest?.('[data-settlement-place]');
    if (place) logVisit('Поселение: ' + (place.querySelector('strong')?.textContent || place.dataset.settlementPlace));
  }, true);
  // ---------- settlement tiles: live notification badges that pull players into each place ----------
  const placeSeenKey = () => 'aeth_place_seen_' + uid();
  const today = () => new Date().toLocaleDateString('sv');
  const placeSeen = () => { try { return JSON.parse(localStorage.getItem(placeSeenKey()) || '{}'); } catch { return {}; } };
  const PLACE_HINT = {};
  const plural = (n, one, few, many) => { const m10 = n % 10, m100 = n % 100; return m10 === 1 && m100 !== 11 ? one : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? few : many; };
  // Re-open the Clan House so the game's own screen fetches fresh treasury / storage.
  const reopenClan = () => { const back = [...document.querySelectorAll('main button')].find(b => /^Назад$/.test((b.textContent || '').trim()));
    if (document.querySelector('[data-settlement-place="clan"]')) return clickPlace('clan');
    if (back) { back.click(); setTimeout(() => clickPlace('clan'), 450); } };
  const clickPlace = id => { const b = document.querySelector(`[data-settlement-place="${id}"]`); if (b) b.click(); else toast('Это место доступно в поселении.'); };
  let compCount = null, compDue = 0; const compSync = r => { compCount = (r.companions || []).length; compDue = (r.companions || []).filter(c => c.paid === false).length; };
  setTimeout(() => api('/api/ae-comp').then(compSync, () => {}), 8000); setInterval(() => { if (!document.hidden && compCount) api('/api/ae-comp').then(compSync, () => {}); }, 30 * 60e3);
  function placeBadge(id, p) {
    const now = Date.now(), cast = p.fishing?.cast, exp = p.miningExpedition;
    if (id === 'pets' && p.activePet) { const sat = petSat(); if (sat < HUNGRY_AT) return ['warn', '🍖 Питомец голоден']; if (sat < 50) return ['info', '🍖 Пора покормить']; }
    if (id === 'fishing' && cast) { if (cast.hookedAt || (Number.isFinite(cast.biteAt) && now >= cast.biteAt && !(now > cast.expiresAt))) return ['warn', '🐟 Клюёт! Подсекайте']; return ['busy', '⏳ Ждём клёва']; }
    if (id === 'mine' && exp) return Number(exp.endsAt) <= now ? ['ready', '⛏️ Добыча готова'] : ['busy', '⏳ Идёт добыча'];
    if (id === 'arena' && (p.arenaTickets || 0) > 0) { const n = p.arenaTickets; return ['ready', `🎟️ ${n} ${plural(n, 'билет', 'билета', 'билетов')}`]; }
    if (id === 'alchemy' && (p.alchemyEnergy || 0) >= (p.maxAlchemyEnergy || 100)) return ['ready', '⚗️ Можно варить'];
    if (id === 'chat' && p.energy < p.maxEnergy) return ['ready', '⚡ Энергия +25'];
    // The board's own quests (not the co-op/PvP/Horde «Задания» — those have their badge on the quick bar).
    if (id === 'quests') { const n = (B()?.quests || []).filter(q => q.completed && !q.claimed).length; if (n) return ['ready', `🎁 ${n} ${plural(n, 'награда', 'награды', 'наград')}`]; }
    if (id === 'barracks' && (p.level || 1) < 5) return ['busy', '🔒 С 5 уровня'];
    if (id === 'barracks' && (p.level || 1) >= 5 && compCount === 0) return ['ready', '🛡 Наймите соратника'];
    if (id === 'barracks' && compDue) return ['warn', '💰 Жалование'];
    if (id === 'clan' && clanX?.clan && (clanX.today || []).length) { const n = clanX.today.length, rew = clanX.today.some(x => x.pri === 0);
      return [rew ? 'ready' : 'info', `${rew ? '🎁' : '📋'} ${n} ${plural(n, 'дело', 'дела', 'дел')}`]; }
    if (id === 'chat') { const n = chatSeen() ? Math.max(0, chatLastKnown - chatSeen()) : 0; if (n) return ['info', `💬 ${n > 9 ? '9+' : n} ${plural(n, 'новое', 'новых', 'новых')}`]; }
    if (placeSeen()[id] !== today()) return ['new', ''];   // a small dot: not visited today
    return null;
  }
  function paintPlaceBadges() {
    const p = me(); const tiles = document.querySelectorAll('[data-settlement-place]'); if (!p || !tiles.length) { document.querySelectorAll('[data-ae-town-now]').forEach(e => e.remove()); return; }
    for (const t of tiles) {
      const id = t.dataset.settlementPlace, want = placeBadge(id, p), sig = want ? want.join('|') : '';
      if (!t.dataset.aeSeenHook) { t.dataset.aeSeenHook = '1'; t.addEventListener('click', () => { const s = placeSeen(); s[id] = today(); localStorage.setItem(placeSeenKey(), JSON.stringify(s)); }, true); }
      if ((t.dataset.aeBadge || '') === sig) continue;
      t.dataset.aeBadge = sig; t.querySelector(':scope > .ae-place-badge')?.remove(); t.removeAttribute('data-ae-badge-kind');
      if (!want) continue;
      const [kind, text] = want; t.setAttribute('data-ae-badge-kind', kind);
      t.append(h('span', {class: 'ae-place-badge is-' + kind, title: kind === 'new' ? 'Вы ещё не заходили сюда сегодня' : text}, text));
    }
    paintTownNow(tiles, p);
  }
  // «Сейчас в поселении»: everything ready or urgent, in one row under the square (the tiles take two screens)
  let townClanAt = 0;
  function paintTownNow(tiles, p) {
    const intro = document.querySelector('main .settlement-introduction'), host = intro?.parentElement;
    if (!host) { document.querySelectorAll('[data-ae-town-now]').forEach(e => e.remove()); return; }
    if (Date.now() - townClanAt > 120000) { townClanAt = Date.now(); if (Date.now() - clanXAt > 120000) loadClanX(true).then(() => { try { paintPlaceBadges(); } catch {} }); }
    const NAMES = {quests: 'Доска поручений', clan: 'Дом клана', chat: 'Таверна', pets: 'Приют спутников', barracks: 'Казарма', fishing: 'Причал', mine: 'Шахта', arena: 'Арена', alchemy: 'Алхимик'};
    const items = [...tiles].map(t => { const id = t.dataset.settlementPlace, b = placeBadge(id, p); return b && (b[0] === 'ready' || b[0] === 'warn' || (b[0] === 'info' && id !== 'pets')) ? {id, kind: b[0], text: b[1]} : null; }).filter(Boolean)
      .sort((a, b) => (a.kind === 'warn' ? 0 : a.kind === 'ready' ? 1 : 2) - (b.kind === 'warn' ? 0 : b.kind === 'ready' ? 1 : 2));
    let strip = host.nextElementSibling?.matches?.('[data-ae-town-now]') ? host.nextElementSibling : null;
    const sig = JSON.stringify(items);
    if (!items.length) { strip?.remove(); return; }
    if (strip && strip.dataset.sig === sig) return;
    const fresh = h('div', {class: 'ae-town-now', 'data-ae-town-now': '1', 'data-sig': sig}, h('b', {class: 'ae-town-now-h'}, '⚡ Сейчас в поселении'),
      h('div', {class: 'ae-town-now-row'}, items.map(x => h('button', {type: 'button', class: 'ae-town-chip is-' + x.kind, onclick: () => { sfx.play('page'); clickPlace(x.id); }}, h('small', {}, NAMES[x.id] || ''), h('span', {}, x.text)))));
    if (strip) strip.replaceWith(fresh); else host.after(fresh);
  }
  // ---------- caves: «for you / hard / easy» next to each cave, from its recommended level ----------
  function paintCaveTags() {
    const main = document.querySelector('main'), p = me(); if (!main || !p) return;
    const leaves = [...main.querySelectorAll('span, small, p, div')].filter(e => !e.childElementCount && /Рекомендуемый уровень · \d+\+|· уровень \d+ ·/.test(e.textContent || ''));
    if (!leaves.length) return;
    const L = Number(p.level) || 1, req = e => Number(((e.textContent || '').match(/Рекомендуемый уровень · (\d+)|уровень (\d+)/) || []).slice(1).find(Boolean)) || 1;
    const best = Math.max(0, ...leaves.map(req).filter(r => r <= L));
    for (const leaf of leaves) {
      const r = req(leaf), [cls, txt] = r > L ? ['is-hard', `⚠️ нужен ${r} ур.`] : r === best ? ['is-best', '★ для вас'] : ['is-easy', 'легко'];
      let tag = leaf.nextElementSibling?.classList?.contains('ae-cave-tag') ? leaf.nextElementSibling : null;
      if (!tag) { tag = h('span', {class: 'ae-cave-tag'}); leaf.after(tag); }
      if (tag.textContent !== txt) { tag.textContent = txt; tag.className = 'ae-cave-tag ' + cls; }
    }
  }
  // after losing to a dungeon boss: how close it was and what to do before the next try
  function paintBossDefeatTip() {
    const back = [...document.querySelectorAll('button')].find(b => /^Вернуться в подземелье$/.test((b.textContent || '').trim()) && b.offsetParent);
    const old = document.querySelector('[data-ae-boss-tip]');
    if (!back) { old?.remove(); return; }
    const box = back.closest('main') || document.body, txt = box.innerText || '';
    if (!/ПОРАЖЕНИЕ|Поражение/.test(txt) || !/👑 Босс|\(Босс\)/.test(txt)) { old?.remove(); return; }
    const m = txt.split(/👑 Босс/)[1]?.match(/([\d\s ]+)\s*\/\s*([\d\s ]+)/), hp = m ? Number(m[1].replace(/\D/g, '')) : null, max = m ? Number(m[2].replace(/\D/g, '')) : null;
    const pct = hp != null && max ? Math.max(1, Math.round(hp / max * 100)) : null, sig = String(pct);
    if (old?.dataset.sig === sig) return;
    const tip = h('div', {class: 'ae-boss-tip', 'data-ae-boss-tip': '1', 'data-sig': sig},
      h('b', {}, pct != null ? (pct <= 25 ? `💪 Почти! У босса осталось ${pct}% здоровья` : `У босса осталось ${pct}% здоровья`) : 'Босс оказался сильнее'),
      h('small', {}, 'Здоровье восстановлено — можно попробовать снова. Перед боем: пейте зелья, ставьте «Защиту» перед сильным ударом (прогноз над кнопками), заточите оружие или наденьте вещи получше.'));
    if (old) old.replaceWith(tip); else back.before(tip);
  }
  setInterval(() => { if (!document.hidden) try { paintCaveTags(); paintBossDefeatTip(); } catch (e) { console.warn('ae caves', e); } }, 1200);
  // ---------- fishing: what the rod upgrade still needs (the native button is just greyed out) ----------
  function paintRodNeeds() {
    const up = [...document.querySelectorAll('main button')].find(b => /^Улучшить удочку$/.test((b.textContent || '').trim())); if (!up) return;
    const p = me(); if (!p) return; const box = up.parentElement;
    const lines = [...box.querySelectorAll(':scope > p')].map(e => (e.textContent || '').trim());
    const head = lines.find(t => /Рыболов \d+/.test(t)) || '', mats = lines.find(t => /×\d+/.test(t) && !/Рыболов/.test(t)) || '';
    const needLvl = Number(head.match(/Рыболов (\d+)/)?.[1]) || 0, needSilver = Number(head.match(/(\d[\d\s ]*) серебра/)?.[1]?.replace(/\D/g, '')) || 0;
    const have = name => (p.inventory || []).reduce((n, i) => n + (i.name === name ? i.stackCount || 1 : 0), 0);
    const rows = [];
    if (needLvl) { const l = p.fishing?.level || 1; rows.push([l >= needLvl, `Рыболов ${needLvl} ур.`, `у вас ${l}`]); }
    if (needSilver) rows.push([(p.silver || 0) >= needSilver, `${fmt(needSilver)} 🥈`, `у вас ${fmt(p.silver || 0)}`]);
    for (const m of mats.split(/,\s*/)) { const mm = m.match(/^(.+?)\s*×\s*(\d+)/); if (!mm) continue; const n = have(mm[1].trim()); rows.push([n >= Number(mm[2]), `${mm[1].trim()} ×${mm[2]}`, `есть ${n}`, /руда/i.test(mm[1]) ? 'mine' : null]); }
    const sig = JSON.stringify(rows); let el = box.querySelector(':scope > [data-ae-rod]');
    if (!rows.length || !up.disabled) { el?.remove(); return; }
    if (el?.dataset.sig === sig) return;
    const fresh = h('div', {class: 'ae-rod-needs', 'data-ae-rod': '1', 'data-sig': sig}, h('small', {}, 'Для улучшения:'),
      ...rows.map(([ok, what, note, go]) => h('div', {class: 'ae-rod-need' + (ok ? ' is-ok' : '')}, h('span', {}, ok ? '✅' : '❌'), h('b', {}, what), h('small', {}, note),
        !ok && go === 'mine' ? h('button', {type: 'button', class: 'ae-pill-btn', onclick: () => { sfx.play('page'); const back = [...document.querySelectorAll('main button')].find(b => /^Назад$/.test(b.textContent.trim())); back?.click(); setTimeout(() => clickPlace('mine'), 450); }}, '⛏️ В шахту') : '')));
    if (el) el.replaceWith(fresh); else up.before(fresh);
  }
  setInterval(() => { if (!document.hidden) try { paintRodNeeds(); } catch (e) { console.warn('ae rod', e); } }, 1500);
  // ---------- first minutes: what to press next is always on the screen ----------
  // After a fight the game puts «Следующий противник» / «Новая серия» / «В локацию» below the bottom bar — bring it up once.
  const shown = new WeakSet(); let nextArmed = true;
  const NEXT_RE = /^(Следующий противник|Новая серия|В локацию|Итоги подземелья|Продолжить подземелье|Вернуться в подземелье|Вернуться в город)/i;
  function bringNextIntoView() {
    const nav = document.querySelector('nav.game-nav, nav'), navTop = nav ? nav.getBoundingClientRect().top : innerHeight;
    if (document.documentElement.hasAttribute('data-in-combat') && !document.querySelector('main button') ?.innerText?.match(NEXT_RE)) nextArmed = true;
    const b = [...document.querySelectorAll('main button')].find(x => x.offsetParent && !x.disabled && NEXT_RE.test((x.textContent || '').trim()));
    if (!b) nextArmed = true;
    else if (nextArmed) { nextArmed = false; const r = b.getBoundingClientRect(); if (r.bottom > navTop - 4 || r.top < 0) b.scrollIntoView({block: 'center', behavior: 'smooth'}); }
    // «Распредели свободные очки: нажимай «+»» — the + buttons are far below the hero picture
    const hint = [...document.querySelectorAll('main p, main div')].find(e => !e.childElementCount && /Распредели свободные очки/.test(e.textContent || ''));
    const plus = hint && [...document.querySelectorAll('main button')].find(x => x.offsetParent && !x.disabled && /^\+$/.test((x.innerText || '').trim()));
    if (plus && !shown.has(plus)) { shown.add(plus); setTimeout(() => plus.scrollIntoView({block: 'center', behavior: 'smooth'}), 900); }
  }
  // Up to level 10 a caster's plain attack uses the stronger of physical and magic power (stage39) — new players who just press «Атака» are not punished.
  window.__aeNoviceCaster = cls => ['mage', 'necromancer', 'druid'].includes(cls) && (me()?.level || 1) <= 10;
  // Class picker: one line about how each class plays (people pick by the picture)
  const CLASS_HOW = {Воин: ['🟢', 'простой старт: крепкий, бьёт оружием'], Берсерк: ['🟡', 'бьёт оружием, сильнее при низком здоровье'], Рыцарь: ['🟢', 'самый живучий: щит и защита'],
    Разбойник: ['🟡', 'быстрые удары, кровотечения и криты'], Ассасин: ['🔴', 'огромные криты, но мало здоровья'], Лучник: ['🟡', 'стрелы и высокий шанс крита'],
    Маг: ['🟡', 'бьёт магией через «Навыки»: огонь и лёд'], Некромант: ['🟡', 'бьёт магией через «Навыки», лечится вампиризмом'], Паладин: ['🟢', 'оружие и свет, умеет лечить себя'], Друид: ['🟡', 'магия природы: яды, лозы и лечение']};
  function paintClassHow() {
    const head = [...document.querySelectorAll('label, div, p, span, h2, h3')].find(e => !e.childElementCount && /ВЫБЕРИТЕ КЛАСС ГЕРОЯ|Выберите класс героя/i.test(e.textContent || '')); if (!head) return;
    for (const b of document.querySelectorAll('button')) {
      if (b.querySelector('.ae-cls-how')) continue;
      const name = Object.keys(CLASS_HOW).find(k => (b.textContent || '').trim().startsWith(k)); if (!name) continue;
      b.append(h('span', {class: 'ae-cls-how'}, `${CLASS_HOW[name][0]} ${CLASS_HOW[name][1]}`));
    }
    if (!head.parentElement.querySelector('[data-ae-cls-legend]')) head.after(h('div', {class: 'ae-cls-legend', 'data-ae-cls-legend': '1'}, '🟢 легко начать · 🟡 нужно пользоваться навыками · 🔴 для опытных'));
  }
  // Hero creation screen: the name first (a phone keyboard used to cover it), the old name replaced on the first tap,
  // the name shown on the hero picture, class portraits in both styles, «Начать путешествие» always on screen.
  const CLASS_ID = {Воин: 'warrior', Берсерк: 'berserker', Рыцарь: 'knight', Разбойник: 'rogue', Ассасин: 'assassin', Лучник: 'archer', Маг: 'mage', Некромант: 'necromancer', Паладин: 'paladin', Друид: 'druid',
    Воїн: 'warrior', Лицар: 'knight', Розбійник: 'rogue', Асасин: 'assassin', Друїд: 'druid'};
  const classOfName = t => CLASS_ID[Object.keys(CLASS_ID).sort((a, b) => b.length - a.length).find(k => String(t || '').trim().startsWith(k))] || null;
  function paintRegistration() {
    const reg = document.querySelector('.registration-screen'); if (!reg) return;
    reg.classList.add('ae-reg');
    const title = reg.firstElementChild?.firstElementChild; if (title && !title.querySelector('.ae-reg-hook')) title.append(h('div', {class: 'ae-reg-hook'}, '⚡ Ты пал в бою — боги вернули твою душу. Пробуди силу и пройди путь от ранга D до SSS!'));
    const inp = reg.querySelector('input[type=text]');
    if (inp && !inp.dataset.aeName) {
      inp.dataset.aeName = '1'; inp.setAttribute('enterkeyhint', 'done'); inp.setAttribute('autocomplete', 'off'); inp.maxLength = 24;
      const keep = () => { if (document.activeElement === inp) inp.scrollIntoView({block: 'center', behavior: 'smooth'}); };
      inp.addEventListener('focus', () => { setTimeout(() => { try { inp.select(); } catch {} }, 30); setTimeout(keep, 350); setTimeout(keep, 800); });
      window.visualViewport?.addEventListener('resize', keep);
      inp.addEventListener('keydown', e => { if (e.key === 'Enter') inp.blur(); });
    }
    const art = reg.querySelector('.registration-hero-art');
    // the same hero picture in both styles: the class portrait (the modern style used a wide banner)
    if (art) { const cls = classOfName((art.textContent.match(/Клас[с]?:\s*(\S+)/) || [])[1]);
      let pic = art.querySelector('.ae-reg-art'); if (cls && !pic) { pic = h('img', {class: 'ae-reg-art', alt: ''}); art.append(pic); }
      if (pic && cls) { const src = heroPortrait(cls); if (pic.getAttribute('src') !== src) pic.setAttribute('src', src); }
      art.classList.toggle('ae-has-art', !!(pic && cls)); }
    if (art && inp) { let tag = art.querySelector('.ae-reg-name'); if (!tag) { tag = h('div', {class: 'ae-reg-name'}); art.append(tag); }
      const v = inp.value.trim(); if (tag.textContent !== (v || 'Без имени')) tag.textContent = v || 'Без имени'; tag.classList.toggle('is-empty', !v); }
    for (const b of reg.querySelectorAll('button')) {   // the modern style shows only icons: add the class portrait
      if (b.querySelector('.registration-class-portrait, .ae-reg-portrait')) continue;
      const cls = classOfName(b.textContent); if (!cls || !b.querySelector('svg')) continue;
      b.classList.add('ae-reg-cls'); b.append(h('img', {class: 'ae-reg-portrait', src: heroPortrait(cls), alt: '', loading: 'lazy'}));
    }
  }
  setInterval(() => { if (!document.hidden && !me()) try { paintClassHow(); paintRegistration(); } catch {} }, 600);
  document.addEventListener('click', e => { if (e.target.closest?.('.registration-screen button')) setTimeout(() => { try { paintRegistration(); } catch {} }, 0); }, true);
  // Casters (mage, necromancer, druid): their power is in skills. New players are told so in the fight.
  const CASTER_TIP = {mage: '«Огненный шар»', necromancer: '«Касание смерти»', druid: '«Ядовитые споры»'};
  function coachCaster() {
    const p = me(), on = document.documentElement.hasAttribute('data-in-combat');
    const old = document.querySelector('[data-ae-coach]');
    if (!on || !p || !CASTER_TIP[p.classId] || (p.level || 1) > 10) { old?.remove(); document.querySelectorAll('.ae-coach-glow').forEach(e => e.classList.remove('ae-coach-glow')); return; }
    const sk = [...document.querySelectorAll('main button')].find(b => b.offsetParent && /^Навыки$/i.test((b.textContent || '').trim())); if (!sk) { old?.remove(); return; }
    if (!sk.classList.contains('ae-coach-glow')) sk.classList.add('ae-coach-glow');
    if (old) return;
    const row = sk.closest('div'); if (!row) return;
    const cls = CLASS_RU2[p.classId] || 'Маг';
    row.before(h('div', {class: 'ae-coach', 'data-ae-coach': '1'}, h('b', {}, `🔮 ${cls} сражается магией`), h('span', {}, ` — откройте «Навыки» и бейте ${CASTER_TIP[p.classId]}: навыки бьют намного сильнее обычной атаки. Маны хватит на много заклинаний, а «Защита» её восполняет.`)));
  }
  setInterval(() => { if (!document.hidden) try { bringNextIntoView(); coachCaster(); } catch {} }, 700);
  // ---------- World: «this land is below your level» hint with the game's own recommended land ----------
  const worldHintKey = () => 'aeth_world_hint_off_' + uid();
  function paintWorldHint() {
    const main = document.querySelector('main'), p = me(); if (!main || !p || p.worldJourney) return;
    const old = main.querySelector('[data-ae-world-hint]');
    const modernCur = main.querySelector('.world-current'), fantasyCur = main.querySelector('.region-dispatch');
    const curName = ((modernCur || fantasyCur)?.querySelector('h2, h3')?.textContent || '').trim(); if (!curName) { old?.remove(); return; }
    const low = [...main.querySelectorAll('details')].find(d => /низких уровней/.test(d.querySelector('summary')?.textContent || ''));
    const below = low && ([...low.querySelectorAll('strong, h3, b')].some(e => (e.textContent || '').trim() === curName) || /Вы здесь/.test(low.querySelector('summary')?.textContent || ''));
    // the game's own «по вашему уровню» land: modern list / the fantasy card right after «Земли и рубежи»
    const rec = [...main.querySelectorAll('button, [role=button]')].find(e => !e.closest('details, .region-dispatch, .world-current, [data-ae-world-hint]') && /Ур\.\s*\d+\s*-\s*\d+/.test(e.innerText || ''));
    const recName = ((rec?.innerText || '').split('\n').map(x => x.trim()).filter(Boolean)[0] || ''), lv = (rec?.innerText || '').match(/Ур\.\s*(\d+)\s*-\s*(\d+)/), recLvl = lv ? `${lv[1]}–${lv[2]}` : '';
    const off = sessionStorage.getItem(worldHintKey()) === curName;
    if (!below || !rec || !recName || recName === curName || off) { old?.remove(); return; }
    const sig = curName + '|' + recName; if (old?.dataset.sig === sig) return;
    const hint = h('div', {class: 'ae-world-hint', 'data-ae-world-hint': '1', 'data-sig': sig}, h('span', {class: 'ae-world-hint-ic'}, '🧭'),
      h('span', {class: 'ae-grow'}, h('b', {}, `«${curName.split(':')[0]}» — земля ниже вашего уровня`), h('small', {}, `Монстры ${p.level} уровня — в «${recName}»${recLvl ? ` (ур. ${recLvl})` : ''}.`)),
      h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: () => { sfx.play('page'); rec.scrollIntoView({block: 'center', behavior: 'smooth'}); setTimeout(() => rec.click(), 250); }}, 'Выбрать'),
      h('button', {type: 'button', class: 'ae-world-hint-x', 'aria-label': 'Скрыть', onclick: () => { sessionStorage.setItem(worldHintKey(), curName); hint.remove(); }}, '×'));
    if (old) old.replaceWith(hint); else if (modernCur) modernCur.after(hint); else fantasyCur.before(hint);
  }
  setInterval(() => { if (!document.hidden) try { paintWorldHint(); } catch (e) { console.warn('ae world hint', e); } }, 1500);
  // The Barracks: the companions' home in the settlement (a copy of the native «Приют спутников» tile).
  function injectBarracks() {
    const pets = document.querySelector('[data-settlement-place="pets"]'); if (!pets || pets.parentElement.querySelector('[data-settlement-place="barracks"]')) return;
    const t = pets.cloneNode(true); t.dataset.settlementPlace = 'barracks'; t.removeAttribute('data-ae-badge'); t.removeAttribute('data-ae-seen-hook'); delete t.dataset.aeBadge; delete t.dataset.aeSeenHook;
    t.querySelector(':scope > .ae-place-badge')?.remove();
    const title = t.querySelector('strong, h3, b'); if (title) title.textContent = 'Казарма';
    const sub = [...t.querySelectorAll('span, p, small, div')].find(e => !e.childElementCount && /Спутники/.test(e.textContent || '')); if (sub) sub.textContent = 'Соратники: найм, прокачка, снаряжение';
    const img = t.querySelector('img'); if (img) { img.src = '/assets/story/barracks.webp'; img.style.objectFit = 'cover'; img.style.objectPosition = '60% center'; img.style.borderRadius = '10px'; }
    t.addEventListener('click', e => { e.preventDefault(); e.stopImmediatePropagation(); logVisit('Поселение: Казарма'); openCompanions(); }, true);
    pets.after(t);
  }
  setInterval(() => { if (document.hidden) return; try { paintPlaceBadges(); } catch {} }, 4000);
  // Alchemy lab: recipes grouped by kind (healing, mana, buffs, throwing flasks) with a filter row.
  const ALCH_CATS = [['heal', '❤️ Лечение'], ['mana', '💧 Мана'], ['buff', '✨ Усиление'], ['throw', '☠️ Метательные']];
  let alchCat = 'all';
  const alchCatOf = card => { const t = (card.textContent || '').toLowerCase();
    if (/бросок|склянк|гадюк/.test(t)) return 'throw';
    if (/атак|защит|крит|неуязвим|ярост|стойкост/.test(t)) return 'buff';
    if (/ман/.test(t) && !/здоров|hp|исцел/.test(t)) return 'mana';
    return 'heal'; };
  function paintAlchemyGroups() {
    const rows = [...document.querySelectorAll('main .alchemy-recipe-row')]; if (!rows.length) return;
    const cards = rows.map(r => r.parentElement), box = cards[0]?.parentElement; if (!box) return;
    if (!box.classList.contains('ae-alch-box')) box.classList.add('ae-alch-box');
    let bar = box.previousElementSibling?.classList?.contains('ae-alch-cats') ? box.previousElementSibling : null;
    const counts = {}; for (const c of cards) { const k = c.dataset.aeCat || (c.dataset.aeCat = alchCatOf(c)); counts[k] = (counts[k] || 0) + 1; }
    const sig = alchCat + JSON.stringify(counts);
    if (!bar || bar.dataset.sig !== sig) {
      const nb = h('div', {class: 'ae-alch-cats', 'data-sig': sig}, h('button', {type: 'button', class: 'ae-pill-btn' + (alchCat === 'all' ? ' is-on' : ''), onclick: () => { alchCat = 'all'; paintAlchemyGroups(); }}, `Все · ${cards.length}`),
        ...ALCH_CATS.filter(([k]) => counts[k]).map(([k, l]) => h('button', {type: 'button', class: 'ae-pill-btn' + (alchCat === k ? ' is-on' : ''), onclick: () => { alchCat = k; paintAlchemyGroups(); }}, `${l} · ${counts[k]}`)));
      if (bar) bar.replaceWith(nb); else box.before(nb); }
    // ready to brew first, then «not enough ingredients», then recipes for a higher alchemy level (folded)
    const order = Object.fromEntries(ALCH_CATS.map(([k], i) => [k, i])), seen = new Set();
    const stateOf = c => { const bs = [...c.querySelectorAll('button')], t = c.textContent || '';
      if (bs.some(b => /^(С|Герой) \d+ ур/.test((b.textContent || '').trim()))) return 2;
      if (/Не хватает/.test(t)) return 1;
      return 0; };
    // ranked once per card (when it appears): brewing again and again must not move the recipe from under the finger
    const frozen = Date.now() < alchFreezeUntil;
    const rank = c => { if (!frozen || c.dataset.aeState == null) c.dataset.aeState = String(stateOf(c)); return Number(c.dataset.aeState); };
    if (!box.dataset.aeFreeze) { box.dataset.aeFreeze = '1'; box.addEventListener('click', () => { alchFreezeUntil = Date.now() + 8000; }, true); }
    const ST = ['✅ Можно сварить', '⚠️ Не хватает ингредиентов', '🔒 Откроются позже — нужен уровень алхимии или героя'];
    let locked = 0;
    for (const c of cards) { const k = c.dataset.aeCat, stt = rank(c), show = (alchCat === 'all' || alchCat === k) && (stt < 2 || alchLockedOpen);
      if (stt === 2 && (alchCat === 'all' || alchCat === k)) locked++;
      c.style.display = show ? '' : 'none'; c.style.order = String(stt * 100000 + (order[k] ?? 9) * 1000 + cards.indexOf(c));
      const key = stt; if (show && !seen.has(key)) { seen.add(key); c.dataset.aeCatTitle = ST[stt]; } else delete c.dataset.aeCatTitle; }
    let tg = box.querySelector(':scope > [data-ae-alch-locked]');
    if (!locked) { tg?.remove(); return; }
    const t = alchLockedOpen ? '▲ Скрыть закрытые рецепты' : `🔒 Ещё ${locked} ${plural(locked, 'рецепт', 'рецепта', 'рецептов')} — откроются с уровнем алхимии или героя`;
    if (!tg) { tg = h('button', {type: 'button', class: 'ae-veins-toggle', 'data-ae-alch-locked': '1', style: 'order:99999999', onclick: () => { alchLockedOpen = !alchLockedOpen; paintAlchemyGroups(); }}); box.append(tg); }
    if (tg.textContent !== t) tg.textContent = t;
  }
  let alchLockedOpen = false, alchFreezeUntil = 0;
  setInterval(() => { if (document.hidden) return; try { paintAlchemyGroups(); } catch {} }, 1200);
  // Hero power on the game's own screens: the bag heading (fantasy), the hero card and the bag (modern).
  function paintPowerNative() {
    const w = myProfile?.profile?.power; if (!w) return;
    const badge = () => h('button', {type: 'button', class: 'ae-power-native', title: 'Общая сила героя — нажмите, чтобы посмотреть, из чего она складывается', onclick: e => { e.stopPropagation(); openPlayerCard(uid(), myProfile.profile.name); }}, h('span', {}, '💪'), h('b', {}, fmt(w.total)), h('small', {}, 'сила героя'));
    const put = (host, mode) => { if (!host) return; const old = mode === 'before' ? host.previousElementSibling : host.querySelector(':scope > .ae-power-native');
      if (old?.classList?.contains('ae-power-native')) { const b = old.querySelector('b'); if (b && b.textContent !== fmt(w.total)) b.textContent = fmt(w.total); return; }
      if (mode === 'before') host.before(badge()); else host.append(badge()); };
    put(document.querySelector('main .inventory-page-heading'));
    for (const n of document.querySelectorAll('main h2[data-player-name]')) put(n.parentElement);
    if (!document.querySelector('main .inventory-page-heading')) { const d = [...document.querySelectorAll('main details')].find(x => /^\s*Снаряжение/.test(x.querySelector('summary')?.textContent || '')); if (d) put(d, 'before'); }
  }
  setInterval(() => { if (document.hidden) return; try { paintPowerNative(); } catch {} }, 1500);
  setInterval(() => { if (!document.hidden) try { injectBarracks(); } catch (e) { console.warn('ae barracks', e); } }, 1200);

  // ---------- «Что нового»: update posts (same as in the channel) ----------
  const newsSeenKey = () => 'aeth_news_seen_' + uid();
  let newsCache = null;
  const esc = t => String(t).replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c]));
  function newsHtml(text) {
    return esc(text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]{2,40})`/g, '<code class="ae-copy" title="Нажмите, чтобы скопировать">$1</code>')
      .replace(/(^|\s)(t\.me\/[A-Za-z0-9_/]+)/g, '$1<a href="https://$2" target="_blank" rel="noopener">$2</a>').replace(/\n/g, '<br>');
  }
  async function loadNews() { try { newsCache = (await api('/api/news')).posts || []; } catch { newsCache = newsCache || []; } return newsCache; }
  const unreadNews = () => { const seen = localStorage.getItem(newsSeenKey()) || ''; return (newsCache || []).filter(x => x.at > seen).length; };
  // ---------- Season 1: points, the 30-step track, the rating; at the end the heroes start over ----------
  const seasonEnd = s => new Date(s.end).toLocaleString('ru-RU', {day: 'numeric', month: 'long', hour: '2-digit', minute: '2-digit'});
  function openSeason() {
    let d = null, tab = 'track';
    const load = async () => { try { d = await api('/api/ae-season'); } catch (e) { toast(cleanError(e)); } if (openPanelState === st) st.rerender(); };
    const claim = async t => { try { const r = await api('/api/ae-season/claim', 'POST', {tier: t}); creditClaim(r); sfx.play('coins');
        bigBanner(`🏆 Сезон 1 · ступень ${t}: ${[rewardText(r.reward), r.title && `титул «${r.title}»`, r.premiumDays && `${r.premiumDays} дня Premium`].filter(Boolean).join(', ')}`, false); await load(); } catch (e) { toast(cleanError(e)); } };
    const st = openPanel('🏆 Сезон 1 · Пробуждение', body => {
      if (!d) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      const S = d.season, left = Date.parse(S.end) - Date.now(), next = Math.min(d.tiers, d.tier + 1), inStep = d.tier >= d.tiers ? d.step : d.pts - d.tier * d.step;
      body.append(h('div', {class: 'ae-card ae-season-head'},
        h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, S.live ? `До конца сезона: ${untilText(S.end)}` : 'Сезон завершён'), h('span', {class: 'ae-fort-lvl'}, `ступень ${d.tier}/${d.tiers}`)),
        h('div', {class: 'ae-sub'}, `Финал: ${seasonEnd(S)} (по времени вашего телефона).`),
        pbar(inStep, d.step, d.tier >= d.tiers ? `${fmt(d.pts)} очков · трек пройден` : `${fmt(d.pts)} очков · до ступени ${next}: ${fmt(next * d.step - d.pts)}`, 'is-mp'),
        h('div', {class: 'ae-sub'}, `Сегодня: ${fmt(d.dayPts)} / ${fmt(d.dailyCap)} очков${d.place ? ` · место в рейтинге: ${d.place}` : ''}`)),
        S.live ? h('div', {class: 'ae-card ae-season-warn'}, h('b', {}, '⚠️ В конце сезона герои начнут заново'),
          h('p', {class: 'ae-sub'}, 'Сбросятся уровень, вещи, золото, сумка, соратники и питомцы. Останутся: друзья, Premium, аватары и все сезонные титулы. Кланы сохранят название, тег и состав, но их уровень, казна, крепость и земли обнулятся.')) : document.createDocumentFragment(),
        h('div', {class: 'ae-tabs'}, [['track', '🎁 Награды'], ['top', '🏅 Рейтинг'], ['how', '❓ Очки']].map(([k, l]) => h('button', {type: 'button', class: 'ae-tab' + (tab === k ? ' is-on' : ''), onclick: () => { tab = k; st.rerender(); }}, l))));
      if (tab === 'track') {
        if (d.titles.length) body.append(h('div', {class: 'ae-sub'}, 'Ваши титулы сезона: ', d.titles.map(t => `${t.icon} ${t.name}`).join(', ')));
        for (const x of d.track) {
          const what = [x.text, x.gold && `${fmt(x.gold)} 🪙`, x.silver && `${fmt(x.silver)} 🥈`, x.fragments && `${x.fragments} ✦`, x.tickets && `${x.tickets} 🎟️`].filter(Boolean).join(' · ');
          body.append(h('div', {class: 'ae-season-step' + (x.got ? ' is-got' : x.open ? ' is-open' : '') + (x.title ? ' is-big' : '')},
            h('span', {class: 'ae-season-n'}, String(x.t)), h('span', {class: 'ae-grow'}, h('b', {}, what), h('small', {}, `${fmt(x.t * d.step)} очков`)),
            x.got ? h('span', {class: 'ae-sub'}, '✅') : x.open ? h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: () => claim(x.t)}, 'Забрать') : h('span', {class: 'ae-sub'}, '🔒')));
        }
      }
      if (tab === 'top') {
        body.append(h('p', {class: 'ae-sub'}, 'Места в конце сезона дают титулы навсегда:'), h('div', {class: 'ae-hq-pills'}, d.places.map(([ic, pl, t]) => h('span', {}, `${ic} ${pl}: ${t}`))));
        if (!d.top.length) body.append(h('p', {class: 'ae-empty'}, 'Пока никто не набрал очков — станьте первым!'));
        for (const r of d.top) body.append(h('div', {class: 'ae-season-row' + (r.me ? ' is-me' : '')}, h('b', {}, `${r.place <= 3 ? ['🥇', '🥈', '🥉'][r.place - 1] : r.place}`), h('span', {class: 'ae-grow'}, `${r.name} · ${r.level} ур.`), h('b', {}, fmt(r.pts))));
        if (d.place > 20) body.append(h('p', {class: 'ae-sub'}, `Ваше место: ${d.place}`));
      }
      if (tab === 'how') {
        body.append(h('p', {class: 'ae-sub'}, `Очки дают бои, которые проводит сервер. В день — не больше ${d.dailyCap}.`));
        for (const [ic, t, n] of d.sources) body.append(h('div', {class: 'ae-season-row'}, h('span', {}, ic), h('span', {class: 'ae-grow'}, t), h('b', {}, `+${n}`)));
      }
    }, {cls: 'ae-season-panel'});
    load();
  }
  // ---------- Mentorship: 50+ heroes lead up to 3 apprentices to 40 level ----------
  function openMentor() {
    let d = null, busy = false;
    const load = async () => { try { d = await api('/api/ae-mentor'); } catch (e) { toast(cleanError(e)); } if (openPanelState === st) st.rerender(); };
    const call = async (path, body) => { if (busy) return; busy = true; try { const r = await api('/api/ae-mentor/' + path, 'POST', body); d = r;
        if (r.reward) { creditClaim(r); sfx.play('coins'); bigBanner(`🎓 Награда наставничества: ${rewardText(r.reward)}`, false); }
        if (r.toast) toast(r.toast); } catch (e) { toast(cleanError(e)); } busy = false; if (openPanelState === st) st.rerender(); };
    const steps = (x, role) => h('div', {class: 'ae-mentor-steps'}, x.steps.map(s => { const got = role === 'm' ? s.gotM : s.gotA, rw = role === 'm' ? s.m : s.a;
      if (s.before) return h('div', {class: 'ae-mentor-step is-got'}, h('b', {}, `${s.lvl} ур.`), h('small', {}, 'пройдено до наставничества'));
      return h('div', {class: 'ae-mentor-step' + (got ? ' is-got' : s.reached ? ' is-open' : '')}, h('b', {}, `${s.lvl} ур.${s.grad ? ' 🎓' : ''}`), h('small', {}, rewardText(rw)),
        got ? h('small', {}, '✅ получено') : s.reached ? h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: () => call('claim', {id: x.id, lvl: s.lvl})}, 'Забрать') : h('small', {}, '🔒')); }));
    const st = openPanel('🎓 Наставничество', body => {
      if (!d) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      body.append(h('p', {class: 'ae-note'}, `Сильный герой (${d.mentorLvl}+ ур.) ведёт новичков (до ${d.apprenticeMax} ур.). Когда ученик достигает 10, 20, 30 и 40 уровня, награду получают оба. На 40 уровне ученик выпускается. Наставник забирает свою награду за ступень не раньше чем через 1–4 дня наставничества.`));
      if (d.mentor) { const x = d.mentor;
        body.append(h('div', {class: 'ae-card'}, h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, `Ваш наставник: ${x.mentor.name} · ${x.mentor.level} ур.`),
            h('button', {type: 'button', class: 'ae-btn', onclick: () => openChat({id: x.mentor.id, name: x.mentor.name})}, '✉️')),
          x.status === 'pending' ? h('p', {class: 'ae-sub'}, '⏳ Ждём ответа наставника.') : steps(x, 'a'),
          h('button', {type: 'button', class: 'ae-btn ae-wide', onclick: () => confirm('Завершить наставничество?') && call('leave', {id: x.id})}, x.status === 'pending' ? 'Отменить просьбу' : 'Завершить')));
      }
      if (d.canMentor) {
        body.append(h('h3', {class: 'ae-h3'}, `Ваши ученики · ${d.apprentices.filter(x => x.status === 'active').length}/${d.slots}`), h('p', {class: 'ae-sub'}, `Выпущено в этом сезоне: ${d.graduates} из ${d.gradCap}.`));
        if (!d.apprentices.length) body.append(h('p', {class: 'ae-empty'}, 'Учеников пока нет. Новички до 20 уровня видят вас в списке наставников и могут попросить о помощи.'));
        for (const x of d.apprentices) body.append(h('div', {class: 'ae-card'}, h('div', {class: 'ae-row'}, h('b', {class: 'ae-grow'}, `${x.apprentice.name} · ${x.apprentice.level} ур.`),
            h('button', {type: 'button', class: 'ae-btn', onclick: () => openChat({id: x.apprentice.id, name: x.apprentice.name})}, '✉️')),
          x.status === 'pending' ? h('div', {class: 'ae-row'}, h('button', {type: 'button', class: 'ae-btn ae-primary ae-grow', onclick: () => call('accept', {id: x.id})}, '✅ Взять в ученики'), h('button', {type: 'button', class: 'ae-btn ae-grow', onclick: () => call('decline', {id: x.id})}, 'Отказать'))
            : [steps(x, 'm'), h('p', {class: 'ae-sub'}, 'Помогайте ученику: зовите в кооп, советуйте в чате, делитесь вещами.'), h('button', {type: 'button', class: 'ae-btn ae-wide', onclick: () => confirm(`Завершить наставничество с ${x.apprentice.name}?`) && call('leave', {id: x.id})}, 'Завершить')]));
      } else if (!d.mentor && !d.canLearn) body.append(h('p', {class: 'ae-empty'}, `Стать наставником можно с ${d.mentorLvl} уровня. Учеником — до ${d.apprenticeMax} уровня.`));
      if (d.canLearn) {
        body.append(h('h3', {class: 'ae-h3'}, 'Выберите наставника'));
        if (!d.mentors.length) body.append(h('p', {class: 'ae-empty'}, 'Сейчас нет свободных наставников. Загляните позже.'));
        for (const m of d.mentors) body.append(h('div', {class: 'ae-card ae-row'}, h('span', {class: 'ae-grow'}, h('b', {}, `${m.name} · ${m.level} ур.`), h('small', {class: 'ae-sub'}, ` учеников ${m.busy}/${d.slots}${m.grads ? ` · выпустил ${m.grads}` : ''}`)),
          h('button', {type: 'button', class: 'ae-btn ae-primary', onclick: () => call('ask', {mentorId: m.id})}, 'Попросить')));
      }
    });
    load();
  }
  function openNews() {
    const st = openPanel('📰 Что нового', body => {
      if (!newsCache) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      body.append(h('p', {class: 'ae-note'}, h('span', {}, 'Все обновления игры. Новости первыми — в канале '), h('a', {href: 'https://t.me/Aethelgardo', target: '_blank', rel: 'noopener'}, 't.me/Aethelgardo')));
      if (!newsCache.length) return body.append(h('p', {class: 'ae-empty'}, 'Пока пусто.'));
      for (const n of newsCache) body.append(h('article', {class: 'ae-card ae-news'}, h('small', {}, new Date(n.at).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long', year: 'numeric'})), h('h3', {}, n.title), h('div', {class: 'ae-news-text', html: newsHtml(n.text)})));
    });
    st.body.addEventListener('click', e => { const c = e.target.closest('.ae-copy'); if (!c) return; navigator.clipboard?.writeText(c.textContent).then(() => toast('Промокод скопирован: ' + c.textContent), () => toast(c.textContent)); });
    loadNews().then(() => { if (newsCache[0]) localStorage.setItem(newsSeenKey(), newsCache[0].at); if (openPanelState === st) st.rerender(); paintNewsBadges(); });
  }
  function paintNewsBadges() {
    if (!newsCache) return;
    const n = unreadNews(), want = n ? String(n) : '';
    for (const b of document.querySelectorAll('[data-ae-news-btn]')) {
      const cur = b.querySelector(':scope > .ae-qbadge');
      if ((cur?.textContent || '') === want) continue;
      cur?.remove(); if (want) b.append(h('i', {class: 'ae-qbadge'}, want));
    }
  }
  // ---------- welcome window: greeting + what changed since the last visit ----------
  const visitKey = () => 'aeth_last_visit_' + uid();
  const DAY_MS = 864e5;
  const daysWord = n => n % 10 === 1 && n % 100 !== 11 ? 'день' : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? 'дня' : 'дней';
  function showWelcome(posts, awayDays) {
    const p = me(), name = p?.characterName || p?.name || 'герой', seenBefore = localStorage.getItem(newsSeenKey()) || '';
    const unread = posts.filter(x => x.at > seenBefore), list = unread.length ? unread : posts.slice(0, 1);
    const long = awayDays >= 3;
    const close = () => { if (posts[0]) localStorage.setItem(newsSeenKey(), posts[0].at); paintNewsBadges(); root.classList.add('is-out'); setTimeout(() => root.remove(), 300); sfx.play('page'); };
    const items = list.slice(0, 5).map((n, i) => h('details', {class: 'ae-welcome-item', open: i === 0 ? true : null},
      h('summary', {}, h('b', {}, n.title), h('small', {}, new Date(n.at).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long'}))), h('div', {class: 'ae-news-text', html: newsHtml(n.text)})));
    const root = h('div', {class: 'ae-story ae-welcome', role: 'dialog', 'aria-label': 'Добро пожаловать'},
      h('div', {class: 'ae-story-card'}, h('img', {src: '/assets/story/royal-return.webp', alt: ''}),
        h('div', {class: 'ae-story-text'},
          h('small', {}, long ? `Вас не было ${awayDays} ${daysWord(awayDays)}` : 'Новости королевства'),
          h('h2', {}, long ? `С возвращением, ${name}!` : `Рады видеть, ${name}!`),
          h('p', {}, long ? 'Пока вы странствовали, Аэтельгард изменился. Вот что нового:' : unread.length > 1 ? `Вышло обновлений: ${unread.length}. Вот что нового:` : 'В игре вышло обновление:'),
          h('div', {class: 'ae-welcome-list'}, items),
          unread.length > 5 ? h('p', {class: 'ae-sub'}, `И ещё ${unread.length - 5} — в разделе «Что нового».`) : '',
          h('div', {class: 'ae-row'}, h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => { close(); openNews(); }}, 'Все обновления'),
            h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: close}, long ? 'В бой!' : 'Отлично')))));
    root.addEventListener('click', e => { const c = e.target.closest('.ae-copy'); if (!c) return; navigator.clipboard?.writeText(c.textContent).then(() => toast('Промокод скопирован: ' + c.textContent), () => toast(c.textContent)); });
    document.body.append(root); sfx.play('bell');
  }
  setTimeout(async () => {
    if (!uid()) return;
    const lastVisit = Number(localStorage.getItem(visitKey()) || 0), now = Date.now();
    const awayDays = lastVisit ? Math.floor((now - lastVisit) / DAY_MS) : 0;
    localStorage.setItem(visitKey(), String(now)); setInterval(() => localStorage.setItem(visitKey(), String(Date.now())), 60000);
    await loadNews(); paintNewsBadges();
    if (!newsCache?.length) return;
    const seen = localStorage.getItem(newsSeenKey());
    // A brand-new player: no window over the tutorial, just mark everything as read.
    if (!lastVisit && !seen) { localStorage.setItem(newsSeenKey(), newsCache[0].at); paintNewsBadges(); return; }
    const hasUnread = newsCache[0].at > (seen || '');
    if (!hasUnread && awayDays < 7) return;
    // Wait for a calm moment: no battle, journey, open panel or story scene.
    const tryShow = () => {
      const busy = document.documentElement.hasAttribute('data-in-combat') || me()?.worldJourney || openPanelState || document.querySelector('.ae-story, .fantasy-travel-overlay, .world-travel-overlay, .game-dialog-backdrop');
      if (busy) return setTimeout(tryShow, 3000);
      showWelcome(newsCache, awayDays);
    };
    tryShow();
  }, 7000);
  // ---------- admin: player analytics ----------
  function adminStatsBlock() {
    return h('section', {class: 'ae-admin-premium', 'data-ae-admin-stats': '1'}, h('h3', {}, '📊 Аналитика игроков'),
      h('p', {class: 'ae-sub'}, 'Активность по дням, возвраты новичков, популярные разделы и где игроки бросают игру.'),
      h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: () => openAdminStats()}, 'Открыть аналитику'));
  }
  function openAdminStats() {
    let d = null, err = '';
    const st = openPanel('📊 Аналитика', body => {
      if (err) return body.append(h('p', {class: 'ae-empty'}, err));
      if (!d) return body.append(h('p', {class: 'ae-empty'}, 'Считаю…'));
      const pct = r => r?.pct == null ? '—' : r.pct + '%';
      const tile = (v, l, sub) => h('div', {class: 'ae-stat'}, h('b', {}, String(v)), h('span', {}, l), sub ? h('small', {}, sub) : '');
      body.append(h('div', {class: 'ae-stat-grid'}, tile(d.dau, 'Сегодня', 'игроков'), tile(d.wau, 'За 7 дней'), tile(d.mau, 'За 30 дней'), tile(d.total, 'Всего героев')));
      body.append(h('h3', {class: 'ae-h3'}, 'Возвращаются ли новички'));
      body.append(h('div', {class: 'ae-stat-grid'}, tile(pct(d.retention.d1), 'На 2-й день', `из ${d.retention.d1.base}`), tile(pct(d.retention.d3), 'На 4-й день', `из ${d.retention.d3.base}`), tile(pct(d.retention.d7), 'На 8-й день', `из ${d.retention.d7.base}`)));
      body.append(h('p', {class: 'ae-sub'}, 'Доля игроков, зарегистрированных за последние 30 дней, которые зашли снова через 1, 3 и 7 дней.'));
      body.append(h('h3', {class: 'ae-h3'}, 'Игроки по дням (14 дней)'));
      const max = Math.max(1, ...d.daily.map(x => x.dau));
      body.append(h('div', {class: 'ae-chart'}, d.daily.map(x => h('div', {class: 'ae-chart-col', title: `${x.day}: ${x.dau} игроков, ${x.new} новых`},
        h('span', {class: 'ae-chart-v'}, x.dau ? String(x.dau) : ''), h('i', {style: `height:${Math.round(100 * x.dau / max)}%`}, h('em', {style: `height:${x.dau ? Math.round(100 * x.new / x.dau) : 0}%`})), h('small', {}, x.day.slice(8))))));
      body.append(h('p', {class: 'ae-sub'}, 'Высота столбца — все игроки дня, светлая часть — новички.'));
      body.append(h('h3', {class: 'ae-h3'}, 'Популярные разделы (7 дней)'));
      if (!d.sections.length) body.append(h('p', {class: 'ae-empty'}, 'Данные начнут копиться после обновления.'));
      const smax = Math.max(1, ...d.sections.map(x => x.users));
      for (const x of d.sections) body.append(h('div', {class: 'ae-hbar'}, h('span', {}, x.s), h('i', {style: `width:${Math.round(100 * x.users / smax)}%`}), h('b', {}, `${x.users} чел · ${x.n}`)));
      body.append(h('h3', {class: 'ae-h3'}, `Где бросают игру (${d.quit.n} не заходят 3+ дня)`));
      if (!d.quit.list.length) body.append(h('p', {class: 'ae-empty'}, 'Пока таких нет.'));
      const qmax = Math.max(1, ...d.quit.list.map(x => x.n));
      for (const x of d.quit.list) body.append(h('div', {class: 'ae-hbar is-quit'}, h('span', {}, x.k), h('i', {style: `width:${Math.round(100 * x.n / qmax)}%`}), h('b', {}, String(x.n))));
      body.append(h('p', {class: 'ae-sub'}, 'Последний экран игры и уровень героя у тех, кто перестал заходить.'));
      body.append(h('div', {class: 'ae-pill'}, `🤖 Запустили бота: ${d.botUsers} · уведомления включены: ${d.notifyOn}`));
      if (d.roster?.length) {
        const ago = t => { if (!t || Date.parse(t) < Date.parse('2020-01-01')) return 'давно'; const days = Math.floor((Date.now() - Date.parse(t)) / 864e5); return days <= 0 ? 'сегодня' : days === 1 ? 'вчера' : `${days} ${plural(days, 'день', 'дня', 'дней')} назад`; };
        const dot = t => { const dd = (Date.now() - Date.parse(t || 0)) / 864e5; return dd < 1 ? '🟢' : dd < 3 ? '🟡' : '🔴'; };
        const heroes = d.roster.filter(r => r.level > 1 || r.days30 > 0), rest = d.roster.length - heroes.length;
        body.append(h('div', {class: 'ae-h3'}, `👥 Игроки · ${heroes.length}`), h('p', {class: 'ae-sub'}, '🟢 был(а) сегодня · 🟡 1–3 дня назад · 🔴 больше 3 дней. «Дней» — сколько дней заходил(а) за последние 30. Нажмите на игрока — его карточка.'));
        for (const r of heroes) body.append(h('button', {type: 'button', class: 'ae-roster-row', onclick: () => openPlayerCard(r.id, r.name)},
          h('span', {class: 'ae-roster-dot'}, dot(r.seen)), h('span', {class: 'ae-grow'}, h('b', {}, `${r.clan ? `[${r.clan}] ` : ''}${r.name}${r.alt ? ` · персонаж ${r.alt}` : ''}`), h('small', {}, `${r.level} ур.${r.cls ? ' · ' + (CLASS_RU2[r.cls] || r.cls) : ''} · ${ago(r.seen)}${r.screen ? ' · последний экран: ' + r.screen : ''}${r.bot ? '' : ' · 🤖 бот не запущен'}`)),
          h('span', {class: 'ae-roster-days'}, h('b', {}, String(r.days30)), h('small', {}, 'дней'))));
        if (rest) body.append(h('p', {class: 'ae-sub'}, `Ещё ${rest} — открыли игру, но не создали героя или не играли.`));
      }
      if (d.storage) { const sg = d.storage;
        body.append(h('div', {class: 'ae-card' + (sg.pct >= 70 ? ' ae-storage-warn' : '')}, h('b', {}, `${sg.pct >= 85 ? '🔴' : sg.pct >= 70 ? '🟠' : '🟢'} Хранилище игры: ${sg.pct}% (${fmt(sg.storedKb)} из ${fmt(sg.limitKb)} КБ)`),
          h('div', {class: 'ae-bar'}, h('i', {style: `width:${Math.min(100, sg.pct)}%`}), h('span', {}, `данные без сжатия: ${fmt(sg.rawKb)} КБ`)),
          h('div', {class: 'ae-sub'}, 'Самые большие таблицы: ' + sg.tables.map(t => `${t.k} — ${t.kb} КБ (${t.n})`).join(' · ')),
          sg.pct >= 70 ? h('div', {class: 'ae-sub'}, '⚠️ Места остаётся мало: при 100% игра перестанет сохраняться. Нужна чистка старых данных.') : '')); }
    });
    api('/api/ae-admin/stats').then(r => { d = r; }, e => { err = cleanError(e); }).finally(() => { if (openPanelState === st) st.rerender(); });
  }
  function adminNewsBlock() {
    let editId = null;
    const title = h('input', {class: 'ae-input', placeholder: 'Заголовок, например: Обновление: связки в коопе', maxlength: 120});
    const text = h('textarea', {class: 'ae-input ae-news-input', rows: 8, placeholder: 'Текст поста (как в канале). **жирный**, `ПРОМОКОД`'});
    const toChannel = h('input', {type: 'checkbox', checked: true});
    const mode = h('div', {class: 'ae-sub'}), go = h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button'}, 'Опубликовать'), cancel = h('button', {class: 'ae-btn ae-wide', type: 'button', style: 'display:none'}, 'Отменить правку');
    const list = h('div', {class: 'ae-admin-list'});
    const chMsg = c => c === 'sent' ? ' и в канале' : c === 'edited' ? ', в канале тоже изменено' : c === 'deleted' ? ', из канала тоже удалено' : c === 'not-in-channel' ? ' (в канале этого поста нет — правьте там вручную)' : c ? ` (канал: ${String(c).replace(/^failed: /, '')})` : '';
    const setEdit = post => { editId = post?.id || null; title.value = post?.title || ''; text.value = post?.text || '';
      mode.textContent = post ? `✏️ Правка поста «${post.title}»${post.inChannel ? ' — изменится и в канале' : ''}` : ''; go.textContent = post ? 'Сохранить изменения' : 'Опубликовать'; cancel.style.display = post ? '' : 'none';
      toChannel.checked = true; toChannel.parentElement && (toChannel.parentElement.style.display = post?.inChannel ? 'none' : ''); if (post) title.scrollIntoView({behavior: 'smooth', block: 'center'}); };
    const load = async () => { try { const r = await api('/api/admin/news'); list.replaceChildren(...(r.posts || []).map(p => h('div', {class: 'ae-row ae-card'},
      h('div', {class: 'ae-grow'}, h('b', {}, p.title), h('div', {class: 'ae-sub'}, `${new Date(p.at).toLocaleDateString('ru-RU')}${p.inChannel ? ' · 📣 в канале' : ''}`)),
      h('button', {class: 'ae-btn', type: 'button', title: 'Изменить', onclick: () => setEdit(p)}, '✏️'),
      h('button', {class: 'ae-btn', type: 'button', title: 'Удалить', onclick: async () => { if (!confirm(`Удалить «${p.title}»${p.inChannel ? ' — и из канала' : ''}?`)) return;
        try { const r2 = await api('/api/admin/news', 'DELETE', {id: p.id}); toast('Удалено из игры' + chMsg(r2.channel)); if (editId === p.id) setEdit(null); await load(); await loadNews(); paintNewsBadges(); } catch (e) { toast(cleanError(e)); } }}, '🗑')))); } catch {} };
    go.onclick = async () => {
      if (!title.value.trim() || text.value.trim().length < 10) return toast('Заполните заголовок и текст.');
      if (!confirm(editId ? 'Сохранить изменения поста?' : 'Опубликовать новость в игре' + (toChannel.checked ? ' и в канале' : '') + '?')) return;
      try { const r = await api('/api/admin/news', 'POST', {title: title.value, text: text.value, toChannel: toChannel.checked, editId: editId || undefined, operationId: editId ? undefined : uuid4()});
        toast((editId ? 'Изменено в игре' : 'Опубликовано в игре') + chMsg(r.channel)); setEdit(null); await load(); await loadNews(); paintNewsBadges(); }
      catch (e) { toast(cleanError(e)); }
    };
    cancel.onclick = () => setEdit(null);
    load();
    return h('section', {class: 'ae-admin-premium', 'data-ae-admin-news': '1'}, h('div', {class: 'ae-h3'}, '📰 Новости («Что нового»)'), h('div', {class: 'ae-sub'}, 'Текст появится в меню «Что нового» у всех игроков. Правка и удаление поста меняют его и в канале.'),
      mode, title, text, h('label', {class: 'ae-row ae-sub'}, toChannel, ' Отправить и в канал t.me/Aethelgardo'), go, cancel, h('div', {class: 'ae-h3'}, 'Опубликованные'), list);
  }
  // ---------- one battle screen for every add-on fight: a copy of the game's own monster-combat markup ----------
  // Same classes as the native combat screen, so each interface style (fantasy / modern) dresses it exactly the same way.
  const isModern = () => document.documentElement.getAttribute('data-interface') === 'modern';
  const pctOf = (a, b) => Math.max(0, Math.min(100, 100 * (Number(a) || 0) / Math.max(1, Number(b) || 1)));
  const ICON = k => `<span class="inline-flex items-center justify-center shrink-0 text-[#a48b60]" aria-hidden="true"><img alt="" aria-hidden="true" width="20" height="20" draggable="false" class="block shrink-0 object-contain" src="/assets/sprites/generated/ui/icons/${k}.webp"></span>`;
  // ---------- the real level of an enemy, from its final combat stats (docs/enemy-levels.md) ----------
  // Reference hero of level L with level gear (g = 1 + L/25): HP (160+48L)·g, attack (18+7L)·g, defence (6+3L)·g.
  // Reference monster of level L: survives 4 hits of that hero and takes 12 % of its HP per hit (after its defence).
  // Power = √(HP · (1 + defence/75) · attack). Real level = the L whose reference power × tier equals the enemy's power.
  const LV_TIER = {weak: 0.85, normal: 1, elite: 1.25, boss: 1.6, guardian: 1.6};
  const lvPower = (hp, atk, def) => Math.sqrt(Math.max(1, hp) * (1 + Math.max(0, def) / 75) * Math.max(1, atk));
  const lvStd = L => { const g = 1 + L / 25, hp = (160 + 48 * L) * g, atk = (18 + 7 * L) * g, def = (6 + 3 * L) * g;
    return lvPower(4 * atk, 0.12 * hp * (def + 75) / 75, 2 + 2.2 * L); };
  function realLevel(m, tier = 'normal') {
    if (!m) return 1;
    const p = lvPower(m.maxHp || m.hp, Math.max(Number(m.attack) || 0, Number(m.magicAttack) || 0), Number(m.defense) || 0) / (LV_TIER[tier] || 1);
    let lo = 1, hi = 400; for (let i = 0; i < 40; i++) { const mid = (lo + hi) / 2; if (lvStd(mid) < p) lo = mid; else hi = mid; }
    return Math.max(1, Math.round(lo));
  }
  const tierOf = m => m?.regionId === 'ascension' ? 'guardian' : m?.isBoss ? 'boss' : m?.isElite ? 'elite' : (Number(m?.level) || 1) < 3 ? 'weak' : 'normal';
  window.__aeRealLevel = (m, t) => realLevel(m, t || tierOf(m));
  // ---------- the battle scene: one look for every fight (fields, dungeons, arena, Horde, co-op, duels, clan fights) ----------
  // Fighters stand full-height on the arena ground; names, HP/MP, the enemy's next move and the effects (with turns left) above them.
  const FX_ICON = {poison: 'poison', burn: 'burn', bleed: 'bleed', stun: 'stun', shield: 'shield', fortify: 'shield', barrier: 'shield', invulnerable: 'shield', fury: 'fury', focus: 'focus', regen: 'regen', heal: 'regen', hot: 'regen'};
  const FX_EMOJI = {freeze: '❄️', frozen: '❄️', slow: '🐢', weaken: '🔻', vuln: '🎯', vulnerable: '🎯', silence: '🤐', curse: '💀', blind: '🌫️'};
  const fxChips = list => (list || []).filter(e => e && (e.duration ?? e.turns ?? e.left ?? 1) > 0).slice(0, 6).map(e => { const k = FX_ICON[e.type], n = e.duration ?? e.turns ?? e.left;
    return h('span', {class: 'ae-sc-fx', title: `${e.name || e.type}${n ? ` · ещё ${n} х.` : ''}`}, k ? h('img', {src: `/assets/battle/fx-${k}.webp`, alt: ''}) : h('i', {}, e.icon || FX_EMOJI[e.type] || '✨'), n ? h('b', {}, n) : ''); });
  const scBar = (cls, v, max) => h('div', {class: 'ae-sc-bar ' + cls}, h('i', {style: `width:${Math.max(0, Math.min(100, 100 * (v || 0) / Math.max(1, max || 1)))}%`}), h('span', {}, `${/is-mp/.test(cls) ? 'MP ' : ''}${fmt(Math.max(0, Math.round(v || 0)))} / ${fmt(max || 0)}`));
  const heroFig = cls => `/assets/sprites/generated/heroes/combat/${cls || 'warrior'}.webp`;
  // UI scale uses CSS zoom on <html>: rects come zoomed, fixed positions get zoomed again — divide once
  function zoomOf() { return document.documentElement.currentCSSZoom || parseFloat(getComputedStyle(document.documentElement).zoom) || 1; }
  function zrect(el) { const r = el.getBoundingClientRect(), z = zoomOf(); return z === 1 ? r : {left: r.left / z, top: r.top / z, right: r.right / z, bottom: r.bottom / z, width: r.width / z, height: r.height / z}; }
  // ---------- «Драконит 0/12»: tap a needed resource to see where to get it ----------
  let srcMap = null, srcLoading = null;
  const loadSources = () => srcLoading ||= fetch('/assets/item-sources-v2.json').then(r => r.json()).then(j => (srcMap = j)).catch(() => (srcMap = {}));
  const NEED_RE = /^(.{2,40}?[^\d\s:])[:\s]*(\d[\d\s]*)\s*\/\s*(\d[\d\s]*)$/;
  function markSourceChips() {
    if (!srcMap) { loadSources(); return; }
    for (const el of document.querySelectorAll('main span, main div, main li, main p')) {
      if (el.dataset.aeSrc !== undefined || el.childElementCount > 3 || el.closest('button, a, .ae-panel')) continue;
      const t = (el.textContent || '').trim(); if (t.length > 60) continue;
      const m = NEED_RE.exec(t); if (!m) continue;
      const name = m[1].replace(/^[^\p{L}]+/u, '').trim(); if (!srcMap[name]) continue;
      if ([...el.children].some(c => NEED_RE.test((c.textContent || '').trim()))) continue;  // the chip itself, not its row
      el.dataset.aeSrc = name; el.classList.add('ae-src-chip'); el.title = 'Где взять: ' + name;
    }
  }
  document.addEventListener('click', e => {
    const chip = e.target.closest?.('[data-ae-src]'); if (!chip || !srcMap) return;
    e.preventDefault(); e.stopPropagation(); sfx.play('page');
    const name = chip.dataset.aeSrc, m = NEED_RE.exec((chip.textContent || '').trim());
    const have = m ? Number(m[2].replace(/\s/g, '')) : null, need = m ? Number(m[3].replace(/\s/g, '')) : null;
    document.querySelector('.ae-src-pop')?.remove();
    const pop = h('div', {class: 'ae-src-pop', role: 'tooltip'}, h('b', {}, name, need && have < need ? h('small', {}, ` · нужно ещё ${need - have}`) : need ? h('small', {}, ' · хватает ✅') : ''),
      ...srcMap[name].map(t => h('div', {}, t)));
    document.body.append(pop);
    const r = zrect(chip), vw = innerWidth / zoomOf(), vh = innerHeight / zoomOf(), w = Math.min(300, vw - 16); pop.style.width = w + 'px';
    pop.style.left = Math.max(8, Math.min(vw - w - 8, r.left)) + 'px';
    const ph = pop.offsetHeight; pop.style.top = (r.bottom + 6 + ph < vh - 70 ? r.bottom + 6 : Math.max(8, r.top - ph - 6)) + 'px';
    const off = ev => { if (!pop.contains(ev.target)) { pop.remove(); document.removeEventListener('pointerdown', off, true); removeEventListener('scroll', off2, true); } }, off2 = () => off({target: document.body});
    setTimeout(() => { document.addEventListener('pointerdown', off, true); addEventListener('scroll', off2, true); }, 0);
  }, true);
  setInterval(() => { if (!document.hidden) try { markSourceChips(); } catch {} }, 1500);
  // ---------- arena leagues: the hero's league follows the rating; league card, rewards for reaching each league ----------
  const LEAGUES = [['bronze', '🥉', 'Бронза', 0], ['silver', '🥈', 'Серебро', 1200], ['gold', '🥇', 'Золото', 1600], ['platinum', '💠', 'Платина', 2200], ['diamond', '💎', 'Алмаз', 3000], ['master', '🔥', 'Мастер', 4000], ['grandmaster', '👑', 'Грандмастер', 5500], ['legend', '⚜️', 'Легенда', 7500]];
  const leagueIdx = r => { let i = 0; LEAGUES.forEach((l, k) => { if ((Number(r) || 0) >= l[3]) i = k; }); return i; };
  let leagueData = null, leagueAt = 0, leagueBusy = false;
  async function claimLeagues(quiet) {
    if (leagueBusy) return; leagueBusy = true;
    try { const r = await api('/api/ae-profile/league', 'POST', {}); leagueData = {...(leagueData || {}), ...r}; leagueAt = Date.now();
      if (r?.gift) { applyReward(r.gift); const L = LEAGUES.find(l => l[0] === r.league) || LEAGUES[0]; bigBanner(`${L[1]} Арена: лига «${L[2]}»!`, true); toast('Награда за лигу: ' + rewardText(r.gift)); sfx.play('coins'); }
      else if (!quiet) toast('Новых наград за лиги пока нет.');
    } catch (e) { if (!quiet) toast(cleanError(e)); } finally { leagueBusy = false; }
  }
  function paintLeague() {
    const p = me(); if (!p) return;
    const L = LEAGUES[leagueIdx(p.arenaRating ?? 1000)];
    if (p.arenaLeague !== L[2]) B()?.setPlayer?.(x => x && {...x, arenaLeague: L[2]});
    const lab = [...document.querySelectorAll('main div')].find(e => /^Лига:\s/.test((e.textContent || '').trim()) && e.childElementCount <= 2 && e.querySelector('span'));
    if (!lab) return;
    // the gladiators grow with the hero: they fight in the hero's league
    const NAMES = new Set(['Бронза', 'Серебро', 'Золото', 'Платина']);
    for (const b of document.querySelectorAll('main span, main div')) if (!b.childElementCount && NAMES.has((b.textContent || '').trim()) && b.closest('main') && !b.closest('[data-ae-league]') && b.textContent.trim() !== L[2]) { const box = b.parentElement?.parentElement; if (box && /Ур\.\s*\d+/.test(box.textContent || '')) b.textContent = L[2]; }
    const host = lab.closest('div.flex')?.parentElement || lab.parentElement; if (!host || host.querySelector(':scope > [data-ae-league]')) { const c = host?.querySelector(':scope > [data-ae-league]'); if (c && c.dataset.r !== String(p.arenaRating)) c.replaceWith(leagueCard(p)); return; }
    host.append(leagueCard(p));
    if (Date.now() - leagueAt > 60e3) { leagueAt = Date.now(); claimLeagues(true); }
  }
  function leagueCard(p) {
    const r = Number(p.arenaRating ?? 1000), i = leagueIdx(r), L = LEAGUES[i], N = LEAGUES[i + 1];
    const pct = N ? Math.max(0, Math.min(100, 100 * (r - L[3]) / (N[3] - L[3]))) : 100;
    return h('button', {type: 'button', class: 'ae-league', 'data-ae-league': '1', 'data-r': String(r), onclick: openLeagues},
      h('span', {class: 'ae-league-ic'}, L[1]), h('span', {class: 'ae-grow'}, h('b', {}, `Лига «${L[2]}» · ${fmt(r)}`), h('i', {class: 'ae-league-bar'}, h('i', {style: `width:${pct}%`})),
        h('small', {}, N ? `До «${N[2]}» ${N[1]}: ещё ${fmt(N[3] - r)} рейтинга` : 'Высшая лига арены!')), h('span', {class: 'ae-coop-go'}, '›'));
  }
  async function openLeagues() {
    const st = openPanel('🏟 Лиги арены', async body => {
      const p = me() || {}, r = Number(p.arenaRating ?? 1000), cur = leagueIdx(r);
      body.append(h('p', {class: 'ae-note'}, 'Лига зависит от рейтинга арены: побеждайте гладиаторов, чтобы подняться выше. За первое достижение каждой лиги — награда.'));
      let d = leagueData; try { d = await api('/api/ae-profile/league'); leagueData = d; } catch {}
      const claimed = new Set(d?.claimed || []), srv = Number(d?.rating ?? r), list = d?.leagues || [];
      body.append(h('div', {class: 'ae-league-list'}, LEAGUES.map(([id, ic, name, from], k) => { const g = list.find(x => x.id === id)?.gift;
        const state = k <= cur ? (g ? (claimed.has(id) ? '✅ получена' : '🎁 доступна') : '✅') : '🔒';
        return h('div', {class: 'ae-league-row' + (k === cur ? ' is-cur' : '') + (k > cur ? ' is-locked' : '')}, h('span', {class: 'ae-league-ic'}, ic),
          h('span', {class: 'ae-grow'}, h('b', {}, name, h('small', {}, ` · от ${fmt(from)}`)), g ? h('small', {}, rewardText(g)) : h('small', {}, 'Стартовая лига')), h('em', {}, state)); })));
      if (LEAGUES.some(([id, , , from], k) => k <= cur && list.find(x => x.id === id)?.gift && !claimed.has(id)))
        body.append(h('button', {type: 'button', class: 'ae-btn ae-wide ae-primary', onclick: async () => { await claimLeagues(false); st.rerender(); }}, h('b', {}, '🎁 Забрать награды за лиги')));
      if (srv + 50 < r) body.append(h('p', {class: 'ae-note'}, 'Рейтинг ещё синхронизируется с сервером — награды за новую лигу станут доступны через минуту-две.'));
    });
  }
  setInterval(() => { if (!document.hidden) try { paintLeague(); } catch {} }, 1500);
  window.__aeTestUnique = () => { const p = me(), b = B(), u = rollUnique(p); if (!u) return null; const it = makeUnique(p, u);  // harness only
    b.setPlayer(cur => cur && {...cur, inventory: [...cur.inventory, it], aeUniques: [...new Set([...(cur.aeUniques || []), u.id])]}); return it; };
  // ---------- «📚 Коллекция»: the 100 unique items, found ones open ----------
  function openCollection() {
    let band = 0;
    const BANDS = [[1, 30, 'I · 1–30'], [31, 60, 'II · 31–60'], [61, 90, 'III · 61–90'], [91, 120, 'IV · 91–120']];
    const TYPE_RU = {weapon: 'Оружие', armor: 'Доспех', helmet: 'Шлем', pants: 'Поножи', gloves: 'Перчатки', boots: 'Сапоги', amulet: 'Амулет', ring: 'Кольцо', belt: 'Пояс', cloak: 'Плащ', offhand: 'Щит', artifact: 'Реликвия'};
    const GROUP_RU = {melee: 'воины, рыцари, паладины, берсерки', rogue: 'разбойники и ассасины', ranged: 'лучники и охотники', caster: 'маги, некроманты, друиды'};
    const st = openPanel('📚 Коллекция уникальных вещей', body => {
      const p = me() || {}, have = uniqFound(p), L = p.level || 1, cls = p.classId;
      body.append(h('div', {class: 'ae-coll-head'}, h('b', {}, `${have.size} из ${UNIQ_TOTAL}`), h('small', {}, ' найдено'), pbar(have.size, UNIQ_TOTAL, `${have.size} / ${UNIQ_TOTAL}`, 'is-mp')));
      body.append(h('p', {class: 'ae-sub'}, 'На каждые 5 уровней — свой комплект из 15 уникальных вещей: броня, украшения и оружие для каждого класса. Выпадают редко (примерно 1 раз на 80 монстров, с боссов чаще) — вещи вашего уровня, сначала новые. Легендарные бывают на любом уровне, но выпадают реже.'));
      body.append(h('div', {class: 'ae-tabs'}, BANDS.map(([a, b, t], k) => { const n = UNIQUES.filter(u => u.level >= a && u.level <= b), got = n.filter(u => have.has(u.id)).length;
        return h('button', {type: 'button', class: 'ae-tab' + (band === k ? ' is-on' : ''), onclick: () => { band = k; st.rerender(); }}, `${t} · ${got}/${n.length}`); })));
      const [a, b] = BANDS[band];
      for (let sb = Math.ceil(a / 5); sb <= Math.ceil(b / 5); sb++) {
        const items = UNIQUES.filter(u => u.band === sb), got = items.filter(u => have.has(u.id)).length, lo = 5 * sb - 4;
        body.append(h('details', {class: 'ae-coll-set', open: L >= lo && L <= lo + 4 ? '' : null},
          h('summary', {}, h('b', {}, `Комплект ${items[0].set}`), h('small', {}, ` · ${lo}–${lo + 4} ур. · ${got}/${items.length}`)),
          ...items.map(u => { const ok = have.has(u.id), mine = uniqFits(u, cls);
            return h('div', {class: 'ae-coll-row' + (ok ? ' is-got' : '') + ' r-' + u.rarity + (mine ? '' : ' is-other')},
              h('span', {class: 'ae-coll-ic'}, ok ? h('img', {src: ownIcon({templateId: 'ae_uniq_' + u.id}), alt: '', loading: 'lazy'}) : '❔'),
              h('div', {class: 'ae-grow'}, h('b', {}, ok ? u.name : '???'), h('small', {}, `${TYPE_RU[u.type] || u.type} · ${u.level} ур. · ${RARITY_RU[u.rarity] || u.rarity}${u.type === 'weapon' ? ' · ' + GROUP_RU[u.group] : ''}`),
                ok && u.named ? h('small', {class: 'ae-coll-lore'}, `«${u.lore}»`) : '')); })));
      }
    });
  }
  // ---------- the forge made simple: the hero's gear as tiles, «+1…+5 free of materials», one tap to pick ----------
  async function openForge(itemName) {
    const place = () => document.querySelector('[data-settlement-place="blacksmith"]');
    if (!place()) { [...document.querySelectorAll('nav button, nav a')].find(b => /Поселение/.test(b.textContent || ''))?.click(); for (let i = 0; i < 14 && !place(); i++) await new Promise(r => setTimeout(r, 150)); }
    if (!place()) return toast('Кузница — в поселении.');
    closePanel(); place().click(); if (itemName) setTimeout(() => pickForgeItem(itemName), 700);
  }
  async function pickForgeItem(name) {
    const trig = document.querySelector('main .selection-trigger'); if (!trig) return;
    trig.click(); await new Promise(r => setTimeout(r, 250));
    const opt = [...document.querySelectorAll('.selection-option')].find(o => (o.textContent || '').includes(name)); if (opt) opt.click(); else document.querySelector('.selection-backdrop')?.click();
    setTimeout(() => document.querySelector('[data-ae-forge-tiles]')?.nextElementSibling?.scrollIntoView({block: 'start', behavior: 'smooth'}), 200);
  }
  const FORGE_SLOTS = ['weapon', 'offhand', 'helmet', 'armor', 'gloves', 'pants', 'boots', 'cloak', 'belt', 'amulet', 'ring', 'artifact'];
  function paintForge() {
    const head = [...document.querySelectorAll('main h1, main h2')].find(e => /Кузниц/.test(e.textContent || '')); const p = me();
    if (!head || !p) return;
    const anchor = [...document.querySelectorAll('main span, main div, main h2, main h3')].find(e => !e.childElementCount && /^(Выберите предмет( для улучшения)?:?)$/.test((e.textContent || '').trim()));
    const host = anchor?.closest('.space-y-2') || anchor?.parentElement?.parentElement; if (!host) return;
    const cur = (document.querySelector('main .selection-trigger')?.textContent || '').trim();
    const eq = FORGE_SLOTS.map(k => p.equipped?.[k]).filter(it => it && !it.serverOwned);
    const sig = JSON.stringify([eq.map(i => i.id + ':' + (i.upgradeLevel || 0)), cur]);
    let box = host.parentElement.querySelector(':scope > [data-ae-forge-tiles]');
    if (box && box.dataset.sig === sig) return;
    const fresh = h('div', {class: 'ae-forge-box', 'data-ae-forge-tiles': '1', 'data-sig': sig},
      h('div', {class: 'ae-forge-how'}, h('b', {}, '⚒️ Как точить'),
        h('span', {}, '+1…+5 — только золото и серебро, всегда успех'), h('span', {}, '+6 и выше — нужны руда и трофеи, есть шанс провала'), h('span', {}, 'Пороги +5, +10, +15, +20 не сгорают')),
      eq.length ? h('div', {class: 'ae-forge-tiles'}, eq.map(it => { const up = it.upgradeLevel || 0, on = cur.includes(it.name);
        return h('button', {type: 'button', class: 'ae-forge-tile' + (on ? ' is-on' : '') + (up < 5 ? ' is-easy' : ''), 'data-ae-rarity': it.rarity, onclick: () => pickForgeItem(it.name)},
          h('img', {src: iconFor(it) || '/assets/items/sprites/sword.webp', alt: '', style: iconStyle(it)}), h('i', {class: 'ae-doll-up'}, '+' + up), up < 5 ? h('em', {}, 'легко') : '', h('small', {}, it.name)); })) : h('p', {class: 'ae-sub'}, 'Наденьте снаряжение — его можно будет заточить здесь.'),
      eq.some(it => (it.upgradeLevel || 0) < 5) ? h('div', {class: 'ae-forge-tip'}, '💡 Вещи с меткой «легко» можно заточить до +5 прямо сейчас — без материалов.') : '');
    if (box) box.replaceWith(fresh); else host.before(fresh);
  }
  // no materials needed (up to +5): hide the «ore and catalyst…» hint
  function tidyForgeHint() {
    const hint = [...document.querySelectorAll('main p, main div')].find(e => !e.childElementCount && /^Руда и катализатор — в шахте/.test((e.textContent || '').trim()));
    if (!hint) return; const need = [...document.querySelectorAll('main [data-ae-src], main span, main div')].some(e => !e.childElementCount && /^[А-ЯЁа-яё ]{3,40}\s*\d+\s*\/\s*\d+$/.test((e.textContent || '').trim()));
    hint.style.display = need ? '' : 'none';
  }
  setInterval(() => { if (!document.hidden) try { paintForge(); tidyForgeHint(); } catch {} }, 1000);
  // ---------- the workshop made clear: recipes for your land first, what you can make now on top, materials in sight ----------
  let craftAutoLoc = false;
  function paintCrafting() {
    const head = [...document.querySelectorAll('main h1, main h2')].find(e => /^Крафт снаряжения/.test((e.textContent || '').trim()));
    if (!head) { craftAutoLoc = false; return; }
    const p = me() || {}, L = p.level || 1;
    // 1. the long intro folds into one line
    const intro = head.closest('.rounded-2xl, section, .ui-panel') || head.parentElement?.parentElement;
    if (intro && !intro.dataset.aeFold) { intro.dataset.aeFold = '1'; intro.classList.add('ae-craft-intro');
      intro.append(h('button', {type: 'button', class: 'ae-craft-more', onclick: e => { intro.classList.toggle('is-open'); e.currentTarget.textContent = intro.classList.contains('is-open') ? '▴ Свернуть' : 'ℹ️ Как устроено создание'; }}, 'ℹ️ Как устроено создание')); }
    // 2. the recipes of the hero's own land (once per visit)
    if (!craftAutoLoc) { craftAutoLoc = true; setTimeout(async () => { const trig = document.querySelector('main .selection-trigger'); if (!trig || !/с \d+ ур/.test(trig.textContent || '')) return;
      const curLv = Number((/с (\d+) ур/.exec(trig.textContent) || [])[1]) || 1; trig.click(); await new Promise(r => setTimeout(r, 250));
      const opts = [...document.querySelectorAll('.selection-option')].map(o => ({o, lv: Number((/с (\d+) ур/.exec(o.textContent || '') || [])[1]) || 0})).filter(x => x.lv <= L).sort((a, b) => b.lv - a.lv);
      if (opts[0] && opts[0].lv > curLv) opts[0].o.click(); else document.querySelector('.selection-backdrop')?.click(); }, 300); }
    // 3. recipe cards: ready first, then «almost», materials always open
    const cards = [...document.querySelectorAll('main details')].filter(d => /Что нужно для крафта/.test(d.textContent || '')).map(d => ({d, card: d.closest('section, .rounded-xl, .rounded-2xl, article, li')})).filter(x => x.card);
    if (!cards.length) return;
    const list = cards[0].card.parentElement; list.classList.add('ae-craft-list');
    let ready = 0, almost = 0;
    for (const {d, card} of cards) {
      if (!d.dataset.aeOpened) { d.dataset.aeOpened = '1'; d.open = true; }
      const m = /(\d+)\s*\/\s*(\d+)\s*материал/.exec(d.querySelector('summary')?.textContent || ''), have = m ? +m[1] : 0, need = m ? +m[2] : 1;
      const btn = [...card.querySelectorAll('button')].find(b => /^Создать/.test((b.textContent || '').trim()));
      const state = btn && !btn.disabled ? 'ready' : need - have <= 1 ? 'almost' : 'far';
      if (state === 'ready') ready++; else if (state === 'almost') almost++;
      if (card.dataset.aeCraft !== state) { card.dataset.aeCraft = state; card.style.order = state === 'ready' ? 0 : state === 'almost' ? 1 : 2; }
    }
    let sum = list.parentElement.querySelector(':scope > [data-ae-craft-sum]');
    const txt = `${ready}|${almost}`;
    if (!sum || sum.dataset.v !== txt) {
      const n = h('div', {class: 'ae-craft-sum', 'data-ae-craft-sum': '1', 'data-v': txt},
        h('div', {}, h('b', {class: ready ? 'ae-good' : ''}, `✅ Можно создать: ${ready}`), h('span', {}, `🔸 Не хватает одного материала: ${almost}`)),
        h('small', {}, 'Материалы падают с монстров земли и добываются в шахте. Нажмите на материал — подскажем, где его взять.'));
      if (sum) sum.replaceWith(n); else list.before(n);
    }
  }
  setInterval(() => { if (!document.hidden) try { paintCrafting(); } catch {} }, 1000);
  // ---------- painted UI icons instead of emoji in our menus, tiles and buttons ----------
  const UI_ICON = {'🔔': 'bell', '✉️': 'letter', '📨': 'letter', '📩': 'letter', '🎁': 'chest', '🔨': 'gavel', '⚔️': 'sword', '🔍': 'magnifier', '🔎': 'magnifier', '🐾': 'paw', '🎟️': 'ticket', '🎟': 'ticket',
    '📯': 'horn', '📜': 'scroll', '🤝': 'hands', '👥': 'hooded', '📖': 'spellbook', '💬': 'speech', '🏆': 'trophy', '🌕': 'moon', '📅': 'calendar', '🗓️': 'calendar'};
  function paintUiIcons() {
    for (const el of document.querySelectorAll('.ae-entry-icon, .ae-clan-tile-ic, .ae-hq-ic, .ae-chat-fab > span')) {
      const t = (el.textContent || '').trim(), k = UI_ICON[t]; if (!k || el.dataset.aeIco === k) continue;
      el.dataset.aeIco = k; el.textContent = ''; el.classList.add('ae-ui-ico'); el.append(h('img', {src: `/assets/ui-icons/${k}.webp`, alt: t, draggable: 'false'}));
    }
  }
  setInterval(() => { if (!document.hidden) try { paintUiIcons(); } catch {} }, 1000);
  // ---------- Paragon: after level 120 experience fills endless Paragon levels (+3 stat points each, +1 talent point every 5) ----------
  const PAR_BASE = Math.round(160 * 120 ** 2.05);
  const parNeed = P => Math.round(PAR_BASE * 0.2 * (1 + P * 0.03));
  let parSeen = null;
  function paintParagon() {
    const p = me(); if (!p) return;
    const P = Number(p.paragon) || 0, on = (Number(p.level) || 1) >= 120;
    // header chip next to the level («Ур. 120 ✦7»)
    const ownText = e => [...e.childNodes].filter(n => n.nodeType === 3).map(n => n.textContent).join('').trim();
    const lvl = [...document.querySelectorAll('header span, header p, header div')].find(e => e.offsetParent && /(^|\s)Ур\.\s*\d+/.test(ownText(e)));
    let chip = document.querySelector('header .ae-par-chip');
    if (!on || !P || !lvl) chip?.remove();
    else { if (!chip || chip.parentElement !== lvl) { chip?.remove(); chip = h('span', {class: 'ae-par-chip', title: 'Уровень Парагона', onclick: e => { e.stopPropagation(); openParagon(); }}); lvl.append(chip); } if (chip.textContent !== '✦' + P) chip.textContent = '✦' + P; }
    // the hero screen: the «До уровня 121» bar becomes the Paragon bar
    if (!on) return;
    const bar = [...document.querySelectorAll('main span, main div, main p')].find(e => !e.childElementCount && /^До уровня 12[1-9]/.test((e.textContent || '').trim()));
    const host = bar?.parentElement?.parentElement;
    // modern style: «EXP 0%» pill in the hero summary instead of the «До уровня» line
    const pill = !bar && [...document.querySelectorAll('main span, main div')].find(e => !e.childElementCount && /^EXP \d+%$/.test((e.textContent || '').trim()));
    if (pill) { pill.textContent = `✦ ${P}`; const box = pill.closest('section, .rounded-2xl, .rounded-xl'); if (box && !box.querySelector('[data-ae-par]')) box.append(paragonCard(p)); }
    if (host && !host.parentElement.querySelector(':scope > [data-ae-par]')) { host.style.display = 'none'; host.after(paragonCard(p)); }
    else { const c = document.querySelector('[data-ae-par]'); if (c && c.dataset.v !== `${P}:${p.paragonExp || 0}`) c.replaceWith(paragonCard(p)); }
    if (parSeen != null && P > parSeen) { bigBanner(`✦ Парагон ${P}! +3 очка характеристик${P % 5 === 0 ? ' и +1 очко таланта' : ''}`, P % 5 === 0); sfx.play('coins'); }
    parSeen = P;
  }
  function paragonCard(p) {
    const P = Number(p.paragon) || 0, cur = Number(p.paragonExp) || 0, need = parNeed(P);
    return h('button', {type: 'button', class: 'ae-par-card', 'data-ae-par': '1', 'data-v': `${P}:${cur}`, onclick: openParagon},
      h('span', {class: 'ae-par-ic'}, '✦'), h('span', {class: 'ae-grow'}, h('b', {}, `Парагон ${P}`, h('small', {}, ' · максимальный уровень 120 достигнут')),
        h('i', {class: 'ae-league-bar'}, h('i', {style: `width:${Math.min(100, 100 * cur / need)}%`})), h('small', {}, `До ✦${P + 1}: ${fmt(cur)} / ${fmt(need)} опыта`)), h('span', {class: 'ae-coop-go'}, '›'));
  }
  function openParagon() {
    const p = me() || {}, P = Number(p.paragon) || 0;
    openPanel('✦ Уровни Парагона', body => {
      body.append(h('p', {class: 'ae-note'}, 'На 120 уровне рост уровня заканчивается, но опыт не пропадает: он копится в бесконечные уровни Парагона.'));
      body.append(h('div', {class: 'ae-land-sum'}, h('div', {}, h('small', {}, 'Парагон'), h('b', {}, `✦ ${P}`)), h('div', {}, h('small', {}, 'Получено очков'), h('b', {}, `+${P * 3} хар.`)), h('div', {}, h('small', {}, 'Таланты'), h('b', {}, `+${Math.floor(P / 5)}`))));
      body.append(h('div', {class: 'ae-card'}, h('b', {}, 'За каждый уровень Парагона'), h('p', {class: 'ae-sub'}, '• +3 очка характеристик — распределите их в Герое → Характеристики.'), h('p', {class: 'ae-sub'}, '• Каждый 5-й уровень — ещё +1 очко таланта.'),
        h('p', {class: 'ae-sub'}, '• Значок ✦ рядом с уровнем видят все игроки в вашей карточке.')));
      body.append(h('div', {class: 'ae-card'}, h('b', {}, '⚒️ Мифическое снаряжение 120 уровня'), h('p', {class: 'ae-sub'}, 'В Мастерской (локация «Драконий сандор») открывается божественный комплект «Прадракона» 120 уровня — оружие, доспех, шлем и сапоги, обычный, усиленный и мастерский. Материалы — Осколок вечности и Небесная слеза из Эфириумной жилы, Эфириум и Звёздное ядро.')));
      body.append(h('p', {class: 'ae-sub'}, 'Опыт дают монстры, Орда, вознесение, кооп и арена — всё как раньше.'));
    });
  }
  setInterval(() => { if (!document.hidden) try { paintParagon(); } catch {} }, 1500);
  // ---------- mine: every vein shows its own ore ----------
  const VEIN_ORE = [[/угольн/i, 'coal'], [/медн/i, 'copper'], [/железн/i, 'iron'], [/серебрян/i, 'silver'], [/золот/i, 'gold'], [/кобальт/i, 'cobalt'], [/мифрил/i, 'mithril'], [/адамантит/i, 'adamantite'], [/обсидиан/i, 'obsidian'], [/драконит/i, 'draconite'], [/эфириум/i, 'aetherium']];
  function paintMineVeins() {
    for (const t of document.querySelectorAll('main h2, main h3, main h4, main strong, main b, main span, main p, main div')) {
      if (t.childElementCount) continue; const name = (t.textContent || '').trim(); if (!/^[А-Яа-яЁё ]*(жила|Жила [а-яё ]+)$/.test(name) || name.length > 40) continue;
      const ore = (VEIN_ORE.find(([re]) => re.test(name)) || [])[1]; if (!ore) continue;
      let row = t.parentElement; for (let i = 0; i < 5 && row && !(row.querySelector('img') && row.querySelector('button')); i++) row = row.parentElement;
      const img = row?.querySelector('img'); if (!img || img.closest('button') || img.dataset.aeVein === ore || !/×\s*\d/.test(row.textContent || '') || (row.textContent.match(/жила/gi) || []).length > 1) continue;
      img.dataset.aeVein = ore; img.src = `/assets/items/sprites/${ore}-ore.webp`; img.srcset = ''; img.style.objectFit = 'contain';
    }
  }
  // small «what can drop» chips: ores get their ore art; other materials get their own art once it is in MAT_ART
  const CHIP_ORE = {'Уголь': 'coal', 'Медная руда': 'copper', 'Железная руда': 'iron', 'Серебряная руда': 'silver', 'Золотая руда': 'gold', 'Кобальтовая руда': 'cobalt', 'Мифриловая руда': 'mithril', 'Адамантит': 'adamantite', 'Кровавый обсидиан': 'obsidian', 'Драконит': 'draconite', 'Эфириум': 'aetherium'};
  const MAT_ART = new Set([]);  // slugs of /assets/items/materials/<slug>.webp
  const matSlug = n => n.toLowerCase().replace(/ё/g, 'е').replace(/[^a-zа-я0-9]+/g, '-');
  function paintMineChips() {
    for (const img of document.querySelectorAll('main img')) {
      const chip = img.parentElement?.closest('span, div, li'); if (!chip || chip.childElementCount > 3) continue;
      const name = (chip.textContent || '').trim(); if (!name || name.length > 40) continue;
      const ore = CHIP_ORE[name], slug = matSlug(name);
      const src = ore ? `/assets/items/sprites/${ore}-ore.webp` : MAT_ART.has(slug) ? `/assets/items/materials/${slug}.webp` : '';
      if (!src || img.dataset.aeChip === src || img.closest('button')) continue;
      img.dataset.aeChip = src; img.src = src; img.srcset = ''; img.style.objectFit = 'contain';
    }
  }
  setInterval(() => { if (!document.hidden) try { paintMineVeins(); paintMineChips(); } catch {} }, 1200);
  // monster pictures drawn facing right: turn them to face the hero (who stands on the left)
  const FACE_RIGHT = new Set(['m_blood_hound', 'm_boar', 'm_dragon_boss', 'm_rift_drake', 'v_ri_serpent', 'v_ww_wolf', 'v_cu_lord', 'v_sw_queen', 'v_ww_raider', 'v_ww_shaman']);
  const facesRight = src => FACE_RIGHT.has((/\/monsters\/([\w-]+)\.webp/.exec(src || '') || [])[1]);
  function sceneNode(d) {
    const H = d.hero, F = d.foe && {...d.foe, mirror: !!d.foe.mirror !== facesRight(d.foe.img)};
    return h('div', {class: 'ae-scene' + (d.turn ? (d.turn.mine ? ' is-mine' : ' is-foe-turn') : ''), 'data-ae-scene': '1'},
      h('div', {class: 'ae-sc-bg', style: `background-image:url("${d.bg}")`}),
      h('div', {class: 'ae-sc-top'}, h('span', {class: 'ae-sc-place'}, d.place || ''), d.mode ? h('span', {class: 'ae-sc-mode'}, d.mode) : '', h('span', {class: 'ae-grow'}), d.round ? h('span', {class: 'ae-sc-round'}, d.round) : ''),
      d.turn ? h('div', {class: 'ae-sc-turn'}, d.turn.text) : '',
      h('div', {class: 'ae-sc-info is-hero'}, h('b', {}, H.name || 'Герой', H.level ? h('small', {}, ` · ${H.level} ур.`) : ''), scBar('is-hp', H.hp, H.maxHp), H.maxMp ? scBar('is-mp', H.mp, H.maxMp) : '', h('div', {class: 'ae-sc-fxs'}, fxChips(H.effects))),
      F ? h('div', {class: 'ae-sc-info is-foe'}, h('b', {}, F.name, F.level ? h('small', {}, ` · ${F.level}`) : ''), F.tag ? h('em', {}, F.tag) : '', scBar('is-hp is-foe', F.hp, F.maxHp), F.intent ? h('div', {class: 'ae-sc-intent', title: 'Что враг готовит на свой ход'}, F.intent) : '', h('div', {class: 'ae-sc-fxs'}, fxChips(F.effects))) : '',
      h('div', {class: 'ae-sc-fig is-hero', 'data-bv-hero': ''}, h('img', {class: 'ae-sc-body', src: H.img, alt: '', onerror: e => { if (H.img2 && !e.target.dataset.fb) { e.target.dataset.fb = 1; e.target.src = H.img2; } }}), H.pet ? h('img', {class: 'ae-sc-pet', src: H.pet, alt: '', onerror: e => e.target.remove()}) : ''),
      F ? h('div', {class: 'ae-sc-fig is-foe' + (F.mirror ? ' is-mirror' : '') + (F.glow ? ' glow-' + F.glow : ''), 'data-bv-foe': ''}, h('img', {class: 'ae-sc-body', src: F.img, alt: '', onerror: e => { if (F.img2 && !e.target.dataset.fb) { e.target.dataset.fb = 1; e.target.src = F.img2; } }})) : '',
      d.queue?.length ? h('div', {class: 'ae-sc-queue', title: 'Следующие враги'}, d.queue.slice(0, 3).map(q => h('img', {src: q, alt: ''}))) : '');
  }
  const sceneFloat = (root, sel, text, cls) => { const el = root?.querySelector(sel); if (!el) return; const r = zrect(el), n = h('div', {class: 'ae-float ' + cls, style: `left:${r.left + r.width * (0.3 + Math.random() * 0.3)}px;top:${r.top + r.height * 0.2}px`}, text); document.body.append(n); setTimeout(() => n.remove(), 900); };
  // ---------- attack effects on the scene: a sword swing, an arrow or a spell — by class; hit flash or «Промах» ----------
  const ATTACK_STYLE = {warrior: ['slash', '#e5e7eb'], knight: ['slash', '#cbd5e1'], berserker: ['slash', '#f87171'], paladin: ['slash', '#fde68a'], rogue: ['double', '#c4b5fd'], assassin: ['double', '#a78bfa'],
    hunter: ['arrow', '#d6b98a'], archer: ['arrow', '#e7d3a8'], mage: ['orb', '#60a5fa'], necromancer: ['orb', '#4ade80'], druid: ['orb', '#a3e635']};
  let pendingAct = 0;  // when the player last pressed an attack / skill button
  document.addEventListener('click', e => { if (e.target.closest?.('.ae-ai-attack, .ae-ai-skill, .combat-skill-ledger button, .combat-skill-entry')) pendingAct = Date.now(); else if (e.target.closest?.('main button, .ae-bv button') && /MP/.test(e.target.closest('button').textContent || '') && !/Защита/.test(e.target.closest('button').textContent || '')) pendingAct = Date.now(); }, true);
  const fxOff = () => document.documentElement.classList.contains('ae-anim-off');
  // «Защита»: a golden shield glow around the hero on the scene (the scene is redrawn after each move, so the glow is re-applied)
  let guardUntil = 0;
  document.addEventListener('click', e => { const b = e.target.closest?.('button'); if (b && /^Защита/.test((b.textContent || '').trim()) && !fxOff() && document.querySelector('[data-ae-scene]')) guardUntil = Date.now() + 1400; }, true);
  setInterval(() => {
    const on = Date.now() < guardUntil;
    for (const fig of document.querySelectorAll('[data-ae-scene] .ae-sc-fig.is-hero')) {
      if (on && !fig.querySelector('.ae-fx-guard')) { fig.append(h('div', {class: 'ae-fx-guard', style: `animation-delay:-${Math.max(0, 1400 - (guardUntil - Date.now()))}ms`})); fig.classList.add('is-guard'); }
      if (!on && fig.classList.contains('is-guard')) { fig.classList.remove('is-guard'); fig.querySelector('.ae-fx-guard')?.remove(); }
    }
  }, 100);
  function sceneFx(scene, who, opts = {}) {  // who: 'hero' attacks the foe, 'foe' attacks the hero
    if (!scene?.isConnected || fxOff()) return;
    const src = scene.querySelector(who === 'hero' ? '.ae-sc-fig.is-hero' : '.ae-sc-fig.is-foe'), dst = scene.querySelector(who === 'hero' ? '.ae-sc-fig.is-foe' : '.ae-sc-fig.is-hero'); if (!src || !dst) return;
    const box = zrect(scene), a = zrect(src), b = zrect(dst);
    const ax = a.left - box.left + a.width * 0.55, ay = a.top - box.top + a.height * 0.45, bx = b.left - box.left + b.width * 0.5, by = b.top - box.top + b.height * 0.42;
    const [kind, color] = who === 'foe' ? ['claw', '#ef4444'] : ATTACK_STYLE[opts.cls] || ATTACK_STYLE.warrior;
    const add = (cls, style, life = 700) => { const n = h('div', {class: 'ae-fx ' + cls, style: `--c:${color};` + style}); scene.append(n); setTimeout(() => n.remove(), life); return n; };
    // the figures move: a melee fighter dashes to the target, strikes and runs back; a shooter / caster steps forward
    const kick = (fig, cls, vars, ms) => { for (const [k, v] of Object.entries(vars)) fig.style.setProperty(k, v); fig.classList.remove(cls); void fig.offsetWidth; fig.classList.add(cls); setTimeout(() => fig.classList.remove(cls), ms); };
    const dir = who === 'hero' ? 1 : -1, melee = kind === 'slash' || kind === 'double' || kind === 'claw';
    const lead = melee ? 210 : 0;
    if (melee) kick(src, 'is-lunge', {'--lx': `${Math.round((b.left + b.width * (who === 'hero' ? 0.32 : 0.68)) - (a.left + a.width * 0.5))}px`}, 720);
    else kick(src, 'is-cast', {'--cx': `${dir * 18}px`}, 540);
    let delay = lead + 120;
    if (kind === 'arrow' || kind === 'orb') {
      const dx = (opts.hit ? bx : bx + (who === 'hero' ? 90 : -90)) - ax, dy = (opts.hit ? by : by - 40) - ay, ang = Math.atan2(dy, dx) * 180 / Math.PI;
      add(kind === 'arrow' ? 'ae-fx-arrow' : 'ae-fx-orb', `left:${ax}px;top:${ay}px;--dx:${dx}px;--dy:${dy}px;--ang:${ang}deg`, 600);
      delay = kind === 'arrow' ? 280 : 420;
    } else if (kind === 'double') { setTimeout(() => add('ae-fx-slash', `left:${bx}px;top:${by}px;--rot:-35deg`, 500), lead); setTimeout(() => add('ae-fx-slash', `left:${bx}px;top:${by}px;--rot:145deg`, 500), lead + 120); delay = lead + 200; }
    else setTimeout(() => add(kind === 'claw' ? 'ae-fx-claw' : 'ae-fx-slash', `left:${bx}px;top:${by}px;--rot:${kind === 'claw' ? 20 : -30}deg`, 520), lead);
    setTimeout(() => {
      if (!scene.isConnected) return;
      if (opts.hit) { add(kind === 'orb' ? 'ae-fx-burst' : 'ae-fx-hit', `left:${bx}px;top:${by}px`, 520); dst.classList.remove('is-hit'); void dst.offsetWidth; dst.classList.add('is-hit'); setTimeout(() => dst.classList.remove('is-hit'), 420);
        kick(dst, 'is-knock', {'--kx': `${dir * 16}px`}, 440); if (melee) kick(scene, 'is-shake', {}, 260); }
      else add('ae-fx-miss', `left:${bx}px;top:${by - 30}px`, 1000).textContent = opts.missText || (who === 'hero' ? 'Промах!' : 'Уклонение!');
    }, delay);
  }
  const recentLog = () => [...document.querySelectorAll('main .combat-ink, main [class*=font-mono] span, .ae-panel .ae-bv details span')].slice(-4).map(e => e.textContent || '').join(' ');
  // The game's own fights: our scene replaces the stock one (data from the combat bridge).
  // Ascension guardians (the game has no art for them): a figure each; [sprite, glow]
  const ASC_FIG = {D: ['m_peak_guard', ''], C: ['g4_dark_knight', ''], B: ['v_dr_priest', 'fire'], A: ['v_ww_shaman', ''], S: ['m_rift_drake', ''], SS: ['g4_lich', 'void'], SSS: ['m_death_knight_boss', 'gold']};
  let natPrev = null, bvPrev = null;
  function nativeScene() {
    const c = window.__aethBridge?.combat, page = document.querySelector('.fantasy-combat-page');
    // modern fight: the stock scene card = the nearest block around the background that holds «VS»; never one with the action buttons
    let modern = null; const sc = page ? null : document.querySelector('main [data-battle-scene]');
    for (let e = sc; e && e.tagName !== 'MAIN'; e = e.parentElement) if (/VS/.test(e.textContent || '')) { modern = e; break; }
    if (modern && [...modern.querySelectorAll('button')].some(b => /^(атака|навыки|защита)/i.test((b.textContent || '').trim()))) modern = null;
    if (page && [...(page.querySelector('.combat-scene')?.querySelectorAll('button') || [])].some(b => /^(атака|навыки)/i.test((b.textContent || '').trim()))) return;
    const old = document.querySelector('[data-ae-scene][data-ae-native]');
    if (!c?.inCombat || !c.monster || !(page || modern)) { natPrev = null; if (old) { old.remove(); document.querySelectorAll('.ae-nat-hide').forEach(e => { if (!e.closest('.ae-panel')) e.classList.remove('ae-nat-hide'); }); } return; }
    const host = page ? page.querySelector('.combat-hero-plaque') || page.querySelector('.combat-scene') : modern; if (!host) return;
    const nat = page ? page.querySelector('.combat-scene') : modern;
    const p = me() || {}, m = c.monster, fc = c.forecast;
    const texts = [...(nat?.querySelectorAll('span') || [])].map(e => (e.childElementCount ? '' : e.textContent || '').trim()).filter(Boolean);
    const place = texts.find(t => /:/.test(t) && t.length > 6) || texts.find(t => t.length > 8 && !/Раунд|Ваш ход|Ур\.|VS|Вы$/.test(t) && t !== m.name) || '';
    const mode = (texts.find(t => /^\[.*\]$/.test(t)) || '').replace(/^\[|\]$/g, '');
    const intent = fc && fc.monsterId === m.id && fc.skill ? `${fc.skill.icon || '💥'} ${fc.skill.name}${fc.skill.damageMultiplier ? ' ×' + Math.round(fc.skill.damageMultiplier * 100) + '%' : ''}` : '';
    const asc = m.regionId === 'ascension', echo = asc && String(m.id).startsWith('ascension_echo'), ascFig = ASC_FIG[String(m.id).replace('ascension_', '')];
    const d = {bg: asc ? '/assets/battle/arena-boss.webp' : m.regionId === 'arena' ? '/assets/battle/arena-pvp.webp' : nat?.querySelector('img')?.getAttribute('src') || '/assets/battle/arena-field.webp', place: asc ? 'Арена вознесения' : place, mode: asc ? '' : mode, round: `Раунд ${c.turn || 1}`,
      turn: c.ended ? null : {text: c.phase === 'player' ? '⚔️ Ваш ход' : '⏳ Ход противника', mine: c.phase === 'player'},
      hero: {name: p.name, level: p.level, hp: c.hp, maxHp: c.maxHp || c.hp, mp: c.mp, maxMp: c.maxMp || 0, img: heroFig(p.classId), effects: c.effects, pet: p.activePet ? `/assets/sprites/generated/pets/combat/${p.activePet.id}.webp` : ''},
      foe: {name: m.name, level: asc ? (echo ? 'эхо' : 'ранг ' + String(m.id).replace('ascension_', '')) + ` · ≈${realLevel(m, tierOf(m))} ур.` : `${realLevel(m, tierOf(m))} ур.`, tag: asc ? '✨ Испытание вознесения' : m.isBoss ? '👑 Босс' : m.isElite ? '⭐ Элита' : '', hp: m.hp, maxHp: m.maxHp,
        img: echo ? heroFig(p.classId) : ascFig ? `/assets/sprites/generated/monsters/${ascFig[0]}.webp` : `/assets/sprites/generated/monsters/${m.id}.webp`, img2: /^\//.test(m.avatar || '') ? m.avatar : '/assets/sprites/generated/monsters/m_dragon_boss.webp', mirror: echo, glow: echo ? 'echo' : ascFig?.[1] || '', effects: c.foeEffects, intent}};
    const sig = JSON.stringify([d.hero.hp, d.hero.mp, d.hero.maxHp, d.foe.hp, d.foe.name, d.turn?.text, d.round, d.place, intent, (c.effects || []).map(e => e.type + e.duration), (c.foeEffects || []).map(e => e.type + e.duration)]);
    page?.classList.add('ae-has-scene'); nat?.classList.add('ae-nat-hide'); if (page) page.querySelector('.combat-hero-plaque')?.classList.add('ae-nat-hide');
    if (old && old.dataset.sig === sig && old.isConnected && old.nextElementSibling === host) return;
    const node = sceneNode(d); node.dataset.aeNative = '1'; node.dataset.sig = sig;
    if (old) old.replaceWith(node); else host.before(node);
    if (node.nextElementSibling !== host) host.before(node);
    if (natPrev && natPrev.foe === m.name) {
      const cls = p.classId, fresh = Date.now() - pendingAct < 2500;
      if (m.hp < natPrev.mhp) { sceneFx(node, 'hero', {cls, hit: true}); setTimeout(() => sceneFloat(node, '[data-bv-foe]', '−' + fmt(natPrev2 - m.hp), 'is-dmg'), 300); pendingAct = 0; }
      else if (fresh && (c.turn !== natPrev.turn || c.phase !== natPrev.phase)) { sceneFx(node, 'hero', {cls, hit: false, missText: /блок/i.test(recentLog()) ? 'Блок!' : 'Промах!'}); pendingAct = 0; }
      if (c.hp < natPrev.hp) { const was = natPrev.hp; setTimeout(() => { sceneFx(node, 'foe', {hit: true}); setTimeout(() => sceneFloat(node, '[data-bv-hero]', '−' + fmt(was - c.hp), 'is-hurt'), 200); }, m.hp < natPrev.mhp ? 650 : 0); }
      else if (c.hp > natPrev.hp) sceneFloat(node, '[data-bv-hero]', '+' + fmt(c.hp - natPrev.hp), 'is-heal');
      else if (natPrev.phase === 'monster' && c.phase === 'player' && /уклон|мимо|промах/i.test(recentLog())) sceneFx(node, 'foe', {hit: false, missText: 'Уклонение!'});
    } else if (natPrev && Date.now() - pendingAct < 2500) { sceneFx(node, 'hero', {cls: p.classId, hit: true}); pendingAct = 0; }  // the killing blow: the next foe is already on the scene
    var natPrev2 = natPrev?.mhp;
    natPrev = {foe: m.name, mhp: m.hp, hp: c.hp, turn: c.turn, phase: c.phase};
  }
  setInterval(() => { if (!document.hidden) try { nativeScene(); paintActionIcons(); } catch (e) { console.warn('ae scene', e); } }, 160);
  // Action buttons: the same drawn icons in every fight.
  const ACT_RE = [[/^(атака|attack)/i, 'attack'], [/^навыки/i, 'skill'], [/^(🛡️\s*)?защита(?![а-яё])/i, 'defend'], [/^(🧪\s*)?зелья?(?![а-яё])/i, 'potion'], [/^(скрыться|покинуть бой|уйти|сдаться|отступить)/i, 'flee'], [/^автобой/i, 'auto']];
  // The enemy's next move is shown on the scene now: hide the separate forecast cards (and the Horde queue / duel shadow cards).
  const INTENT_RE = /^(Возможный приём|Следом бегут|Тень соперника готовит)/;
  function hideIntentCards() {
    if (!document.querySelector('[data-ae-scene]')) return;
    for (const el of document.querySelectorAll('main span, main b, main summary, .ae-bv span, .ae-bv b, .ae-bv summary')) {
      if (el.childElementCount > 1 || !INTENT_RE.test((el.textContent || '').trim())) continue;
      let c = el, card = null; for (let i = 0; i < 6 && c; i++) { if (c.tagName === 'DETAILS' || c.classList?.contains('bestiary-panel') || (/rounded-(xl|2xl)/.test(c.className || '') && /border/.test(c.className || ''))) { card = c; break; } c = c.parentElement; }
      // only the forecast card itself: never a block with buttons (actions, potions, skills) or the scene
      if (card && !card.querySelector('button') && !card.closest('[data-ae-scene]') && !card.classList.contains('ae-nat-hide') && card.textContent.length < 400) card.classList.add('ae-nat-hide');
    }
  }
  // The skills list opens under the action buttons: bring it into view (the taller scene pushed it below the fold).
  function revealSkillList() {
    for (const el of document.querySelectorAll('.ae-panel .ae-bv *:not([data-ae-shown])')) {
      if (el.childElementCount || !/^Выберите заклинание или навык/.test((el.textContent || '').trim())) continue;
      el.dataset.aeShown = '1'; const box = el.parentElement?.parentElement || el;
      requestAnimationFrame(() => box.scrollIntoView({block: 'center', behavior: 'smooth'}));
    }
    // modern fight: the skills list has no class — find it by the hero's skill names
    const names = (me()?.skills || []).map(k => k.name).filter(Boolean);
    if (names.length && document.documentElement.hasAttribute('data-in-combat')) {
      const b = [...document.querySelectorAll('main button')].find(x => names.some(n => (x.textContent || '').includes(n)) && /MP/.test(x.textContent || '') && !x.closest('[data-ae-shown]'));
      const box = b?.parentElement; if (box && !box.dataset.aeShown) { box.dataset.aeShown = '1'; const r = box.getBoundingClientRect(); if (r.bottom > innerHeight - 70) requestAnimationFrame(() => box.scrollIntoView({block: 'center', behavior: 'smooth'})); }
    }
    for (const box of document.querySelectorAll('main .combat-skill-ledger:not([data-ae-shown]), main #combat-potions:not([data-ae-shown])')) {
      box.dataset.aeShown = '1'; const r = box.getBoundingClientRect(); if (r.top > innerHeight * 0.55 || r.bottom > innerHeight - 70) requestAnimationFrame(() => box.scrollIntoView({block: 'center', behavior: 'smooth'}));
    }
  }
  function paintActionIcons() {
    hideIntentCards(); revealSkillList();
    if (!document.documentElement.hasAttribute('data-in-combat') && !document.querySelector('.ae-bv')) return;
    for (const b of document.querySelectorAll('main button:not([data-ae-ai]), .ae-panel .ae-bv button:not([data-ae-ai])')) {
      if (b.closest('.ae-assist-row, .ae-pot-pick, .combat-skill-ledger, [data-ae-scene]')) { b.dataset.aeAi = '-'; continue; }
      const t = (b.textContent || '').trim(), hit = ACT_RE.find(([re]) => re.test(t));
      b.dataset.aeAi = hit ? hit[1] : '-'; if (hit) b.classList.add('ae-ai', 'ae-ai-' + hit[1]);
    }
  }
  const KIND_ICON = {attack: 'attack', skill: 'skill', defend: 'defend', potion: 'potion'};
  const LUCIDE = {attack: '<polyline points="14.5 17.5 3 6 3 3 6 3 17.5 14.5"></polyline><line x1="13" x2="19" y1="19" y2="13"></line><line x1="16" x2="20" y1="16" y2="20"></line><line x1="19" x2="21" y1="21" y2="19"></line><polyline points="14.5 6.5 18 3 21 3 21 6 17.5 9.5"></polyline><line x1="5" x2="9" y1="14" y2="18"></line><line x1="7" x2="4" y1="17" y2="20"></line><line x1="3" x2="5" y1="19" y2="21"></line>',
    skill: '<path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z"></path>',
    defend: '<path d="M20 13c0 5-3.5 7.5-7.66 8.95a1 1 0 0 1-.67-.01C7.5 20.5 4 18 4 13V6a1 1 0 0 1 1-1c2 0 4.5-1.2 6.24-2.72a1.17 1.17 0 0 1 1.52 0C14.51 3.81 17 5 19 5a1 1 0 0 1 1 1z"></path>',
    potion: '<path d="M2 9.5a5.5 5.5 0 0 1 9.591-3.676.56.56 0 0 0 .818 0A5.49 5.49 0 0 1 22 9.5c0 2.29-1.5 4-3 5.5l-5.492 5.313a2 2 0 0 1-3 .019L5 15c-1.5-1.5-3-3.2-3-5.5"></path>',
    leave: '<path d="M4 16v-2.38C4 11.5 2.97 10.5 3 8c.03-2.72 1.49-6 4.5-6C9.37 2 10 3.8 10 5.5c0 3.11-2 5.66-2 8.68V16a2 2 0 1 1-4 0Z"></path><path d="M20 20v-2.38c0-2.12 1.03-3.12 1-5.62-.03-2.72-1.49-6-4.5-6C14.63 6 14 7.8 14 9.5c0 3.11 2 5.66 2 8.68V20a2 2 0 1 0 4 0Z"></path>',
    play: '<path d="M5 5a2 2 0 0 1 3.008-1.728l11.997 6.998a2 2 0 0 1 .003 3.458l-12 7A2 2 0 0 1 5 19z"></path>'};
  const lucide = (k, cls) => `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="${cls}" aria-hidden="true">${LUCIDE[k] || LUCIDE.attack}</svg>`;
  // o: {location, mode, round, scene, turn, hero:{name,cls,level,hp,maxHp,mp,maxMp,portrait,body}, foe:{name,level,hp,maxHp,atk,def,img,tint}, note, intent:{name,text,value},
  //     series:{label,value,sub}, actions:[{kind,label,onClick,disabled,attr}], secondary:[{label,onClick,auto,on,attr}], log:[], extra:Node|null, extraTop:Node|null}
  // The active companion next to the hero, exactly as in the field fight.
  const PET_SPOT = {pet_wolf: 'feet', pet_golem: 'feet', pet_dragon: 'shoulder', pet_fairy: 'shoulder', pet_voidling: 'shoulder'};
  const petArt = compact => { const pet = me()?.activePet; return pet && PET_SPOT[pet.id] ? `<span class="combat-companion at-${PET_SPOT[pet.id]}${compact ? ' is-compact' : ''}"><img alt="" draggable="false" src="/assets/sprites/generated/pets/combat/${esc(pet.id)}.webp" onerror="this.parentNode.remove()"></span>` : ''; };
  function battleView(o) {
    const E = esc, hero = o.hero, foe = o.foe, root = document.createElement('div'); root.className = 'ae-bv ' + (isModern() ? 'modern-shell' : 'shell-main');
    const handlers = [];
    const on = fn => { handlers.push(fn); return `data-bv="${handlers.length - 1}"`; };
    const attrs = a => a ? Object.entries(a).map(([k, v]) => `${k}="${E(v)}"`).join(' ') : '';
    const logRows = (o.log || []).slice(-12).reverse();
    const sceneData = () => ({bg: o.scene, place: o.location, mode: o.mode, round: o.round, turn: o.turnShort || o.turn ? {text: o.turnShort || o.turn, mine: !/враг|против|ждём|ожида|ход .*(тени|босс)/i.test(o.turnShort || o.turn)} : null,
      hero: {name: hero.name, level: hero.level, hp: hero.hp, maxHp: hero.maxHp, mp: hero.mp, maxMp: hero.maxMp, img: hero.body || heroFig(me()?.classId), img2: hero.portrait, effects: hero.effects, pet: me()?.activePet ? `/assets/sprites/generated/pets/combat/${me().activePet.id}.webp` : ''},
      foe: foe ? {name: foe.name, level: foe.level, tag: foe.tag, hp: foe.hp, maxHp: foe.maxHp, img: /\/heroes\/(?!combat\/)/.test(foe.img || '') ? foe.img.replace('/heroes/', '/heroes/combat/') : foe.img, img2: foe.img, mirror: foe.mirror, effects: foe.effects, intent: o.intent && !/Следом/.test(o.intent.label || '') ? `${o.intent.name || ''}${o.intent.value ? ' ' + o.intent.value : ''}`.trim() : ''} : null, queue: o.queue});
    if (!isModern()) {
      root.innerHTML = `<div class="folio-page fantasy-combat-page classic-fantasy-surface space-y-3 pt-3">
<section class="bestiary-panel combat-hero-plaque grid grid-cols-[52px_minmax(0,1fr)] items-center gap-2.5 p-2"><div class="relative h-[58px] w-[52px] overflow-hidden rounded-md border bg-[#0d1012] border-[#a98951]"><img alt="" class="h-full w-full object-cover object-top" src="${E(hero.portrait)}"></div><div class="min-w-0"><div class="mb-1.5 flex items-center justify-between gap-2"><span class="truncate text-xs font-semibold text-[#e1d5c0]">${E(hero.name)} · ${E(hero.cls)}</span><span class="shrink-0 font-mono text-[11px] text-[#d2b676]">Ур. ${E(hero.level)}</span></div><span role="status" class="combat-turn-label mb-1 block text-[11px] font-semibold text-[#d5ba89]">${E(o.turn || 'Ваш ход — выберите действие')}</span><div class="mb-1.5"><div class="mb-1 flex items-center justify-between gap-2 text-[11px] tabular-nums"><span class="text-[#918c82]">HP</span><span class="text-[#d8d1c4]">${fmt(hero.hp)}/${fmt(hero.maxHp)}</span></div><div role="progressbar" class="progress-track h-2"><div class="progress-fill is-hp" style="width:${pctOf(hero.hp, hero.maxHp)}%"></div></div></div>${hero.maxMp ? `<div><div class="mb-1 flex items-center justify-between gap-2 text-[11px] tabular-nums"><span class="text-[#918c82]">${E(hero.mpLabel || 'MANA')}</span><span class="text-[#d8d1c4]">${fmt(hero.mp)}/${fmt(hero.maxMp)}</span></div><div role="progressbar" class="progress-track h-2"><div class="progress-fill is-mana" style="width:${pctOf(hero.mp, hero.maxMp)}%"></div></div></div>` : ''}</div></section>
<div data-bv-extra-top></div>
<section class="combat-scene relative isolate flex min-h-[334px] flex-col overflow-hidden rounded-2xl border border-[#756344] bg-[#090b0d] p-3 sm:min-h-[390px]"><div class="absolute inset-0 -z-20"><div aria-hidden="true" class="absolute inset-0 pointer-events-none"><img alt="" class="h-full w-full object-cover object-center" src="${E(o.scene)}"><div class="absolute inset-0 bg-gradient-to-b from-slate-950/55 via-transparent to-slate-950/55"></div></div></div><div class="combat-scene-shade absolute inset-0 -z-10"></div><div class="combat-scene-header relative z-10 flex items-center justify-between gap-2 pb-2 text-[11px]"><span class="truncate font-semibold text-[#e0d2b7]">${E(o.location)}</span><div class="flex shrink-0 items-center gap-2"><span class="truncate text-[#b4aea2]">${E(o.mode || '')}</span><span class="combat-round">${E(o.round || '')}</span></div></div>
<div class="combat-player-art" data-bv-hero><div><div class="combat-player-breathe"><img alt="" class="h-full w-full object-contain object-bottom" src="${E(hero.body)}"></div></div>${petArt(false)}</div>
${foe ? `<div class="combat-monster-art pointer-events-none absolute right-0 top-9 z-0 flex h-[240px] w-[55%] items-end justify-end overflow-hidden sm:h-[292px] sm:w-[55%]" data-bv-foe><img alt="" class="h-full w-full object-contain object-right-bottom" style="${(!!foe.mirror !== facesRight(foe.img)) ? 'transform:scaleX(-1)' : ''}" src="${E(foe.img)}"></div>
<div class="combat-enemy-plaque relative z-10 mt-auto pb-1 ml-[25%] max-w-[75%]"><div class="mb-1 flex items-center gap-2"><span class="text-[11px] uppercase tracking-[.12em] text-[#c2b9a8]">${E(foe.level)}</span></div><h1 class="folio-title break-words text-xl font-bold leading-tight sm:text-2xl">${E(foe.name)}</h1><div class="mt-3 max-w-sm"><div class="mb-1 flex items-center justify-between gap-2 text-[11px] tabular-nums"><span class="text-[#918c82]">Здоровье противника</span><span class="text-[#d8d1c4]">${fmt(foe.hp)}/${fmt(foe.maxHp)}</span></div><div role="progressbar" class="progress-track h-2"><div class="progress-fill is-hp" style="width:${pctOf(foe.hp, foe.maxHp)}%"></div></div></div>${foe.atk != null ? `<div class="mt-2 flex items-center gap-3 text-[11px] text-[#d0c8b9]"><span class="inline-flex items-center gap-1">${ICON('attack').replace('width="20" height="20"', 'width="14" height="14"')}${fmt(foe.atk)}</span>${foe.def != null ? `<span class="inline-flex items-center gap-1">${ICON('defend').replace('width="20" height="20"', 'width="14" height="14"')}${fmt(foe.def)}</span>` : ''}</div>` : ''}</div>` : ''}
</section>
<div class="combat-command-center space-y-2">${o.note ? `<p role="status" class="bestiary-panel px-3 py-2 text-xs leading-relaxed text-[#d8d1c4]">${E(o.note)}</p>` : ''}${o.intent ? `<details class="bestiary-panel overflow-hidden" open><summary class="flex min-h-11 cursor-pointer list-none items-center gap-2 px-3 text-xs">${ICON('skill').replace('width="20" height="20"', 'width="17" height="17"')}<span class="min-w-0 flex-1"><span class="mr-1 text-[11px] text-[#918c82]">${E(o.intent.label || 'Возможный приём:')}</span><strong class="text-[#d8d1c4]">${E(o.intent.name)}</strong>${o.intent.text ? `<span class="mt-1 block text-[11px] leading-relaxed text-[#aaa49a]">${E(o.intent.text)}</span>` : ''}</span>${o.intent.value ? `<span class="shrink-0 font-mono text-[11px] text-[#d28f89]">${E(o.intent.value)}</span>` : ''}</summary></details>` : ''}${o.series ? `<div class="bestiary-panel flex min-h-8 items-center justify-between gap-3 px-3 py-1 text-[11px]"><span class="flex items-center gap-1.5 font-bold text-[#d1ad67]">${ICON('hunt').replace('width="20" height="20"', 'width="14" height="14"')}${E(o.series.label)}</span><span class="font-mono text-[#c5c0b6]">${E(o.series.value)}</span></div>` : ''}
<div class="space-y-2 transition-all opacity-100"><div class="combat-action-grid grid grid-cols-2 gap-2">${(o.actions || []).map(a => `<button ${on(a.onClick)} ${attrs(a.attr)} ${a.disabled ? 'disabled' : ''} class="combat-action combat-action-${a.kind} rpg-button ${a.kind === 'attack' ? 'rpg-button-primary' : 'rpg-button-secondary'} min-h-[76px] flex-col text-xs ${a.cls || ''}">${ICON(KIND_ICON[a.kind] || 'skill')}<span>${E(a.label)}</span>${a.sub ? `<small class="ae-bv-sub">${E(a.sub)}</small>` : ''}${a.cdSlot ? '<i class="ae-act-cd"></i>' : ''}</button>`).join('')}</div>
<div class="combat-secondary-actions flex gap-2">${(o.secondary || []).map(s => s.auto ? `<button ${on(s.onClick)} ${attrs(s.attr)} class="combat-auto-toggle pointer-events-auto inline-flex min-h-11 flex-1 justify-center items-center gap-1.5 rounded-md border px-2.5 text-[10px] font-bold transition-colors ${s.on ? 'border-[#c3a775] bg-[#3a2f1c] text-[#f0d79a]' : 'border-[#414345] bg-[#202428] text-[#c8c2b8]'} hover:text-white">${ICON('settings').replace('width="20" height="20"', 'width="15" height="15"')}<span>${E(s.label)}</span></button>` : `<button ${on(s.onClick)} ${attrs(s.attr)} ${s.disabled ? 'disabled' : ''} class="rpg-button rpg-button-secondary min-h-11 flex-1 text-xs text-[#aaa49a] ae-bv-sec">${E(s.label)}${s.cdSlot ? '<i class="ae-act-cd"></i>' : ''}</button>`).join('')}</div></div></div>
<div data-bv-extra></div>
<details class="bestiary-panel overflow-hidden" open><summary class="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 px-3 text-xs font-semibold text-[#cfc6b7]"><span class="flex items-center gap-2">${ICON('bestiary').replace('width="20" height="20"', 'width="17" height="17"')}Летопись боя</span><span class="font-mono text-[11px] text-[#918c82]">${(o.log || []).length} записей</span></summary><div class="max-h-40 space-y-1 overflow-y-auto border-t border-[#343638] px-3 py-2 text-xs">${logRows.map(l => `<div class="flex items-start gap-1.5 font-mono text-[11px] leading-snug"><span class="combat-ink">${E(l)}</span></div>`).join('')}</div></details></div>`;
    } else {
      const acts = o.actions || [];
      const mainActs = acts.slice(0, 3), restActs = acts.slice(3);
      const mainBtn = a => a.kind === 'defend' || a.kind === 'potion'
        ? `<button ${on(a.onClick)} ${attrs(a.attr)} ${a.disabled ? 'disabled' : ''} class="py-3 px-2 rounded-xl bg-gradient-to-b from-slate-800 to-slate-900 hover:from-slate-700 hover:to-slate-800 text-slate-200 font-cinzel font-bold text-xs flex flex-col items-center justify-center gap-1 active:scale-95 transition-all border border-slate-700 ${a.cls || ''}">${lucide(a.kind, 'lucide w-4 h-4 text-slate-300')}<span>${E(a.label)}</span>${a.sub ? `<small class="ae-bv-sub">${E(a.sub)}</small>` : ''}${a.cdSlot ? '<i class="ae-act-cd"></i>' : ''}</button>`
        : `<button ${on(a.onClick)} ${attrs(a.attr)} ${a.disabled ? 'disabled' : ''} class="ui-primary py-3 px-2 rounded-xl font-cinzel font-bold text-xs flex flex-col items-center justify-center gap-1 active:scale-95 transition-all border ${a.kind === 'attack' ? 'border-cyan-400/40' : 'border-indigo-400/40'} ${a.cls || ''}">${lucide(a.kind, `lucide w-4 h-4 ${a.kind === 'attack' ? 'text-cyan-200' : 'text-indigo-200'}`)}<span>${E(a.label)}</span>${a.sub ? `<small class="ae-bv-sub">${E(a.sub)}</small>` : ''}${a.cdSlot ? '<i class="ae-act-cd"></i>' : ''}</button>`;
      const smallBtn = a => a.kind === 'potion'
        ? `<button ${on(a.onClick)} ${attrs(a.attr)} ${a.disabled ? 'disabled' : ''} class="py-2 px-2 rounded-xl border text-xs font-medium flex items-center justify-center gap-1.5 transition-all bg-emerald-950/60 border-emerald-500/50 text-emerald-200 active:scale-95 ${a.cls || ''}">${lucide('potion', 'lucide w-3.5 h-3.5 text-emerald-400')}<span>${E(a.label)}</span>${a.cdSlot ? '<i class="ae-act-cd"></i>' : ''}</button>`
        : `<button ${on(a.onClick)} ${attrs(a.attr)} ${a.disabled ? 'disabled' : ''} class="py-2 px-2 rounded-xl bg-slate-900/80 border border-slate-800 hover:border-slate-700 text-slate-300 text-xs font-medium flex items-center justify-center gap-1.5 active:scale-95 transition-all ${a.cls || ''}">${lucide(a.kind === 'leave' ? 'leave' : a.kind, 'lucide w-3.5 h-3.5 text-slate-400')}<span>${E(a.label)}</span>${a.cdSlot ? '<i class="ae-act-cd"></i>' : ''}</button>`;
      const auto = (o.secondary || []).find(s => s.auto), others = (o.secondary || []).filter(s => !s.auto);
      root.innerHTML = `<div class="p-3 space-y-3 max-w-lg mx-auto pb-24"><div data-bv-extra-top></div>
<div class="relative rounded-2xl overflow-hidden border border-slate-700/60 bg-[#070b14] h-[33vh] min-h-[220px] max-h-[300px] flex flex-col justify-between p-3 select-none"><div aria-hidden="true" class="absolute inset-0 pointer-events-none"><img alt="" class="h-full w-full object-cover object-center" src="${E(o.scene)}"><div class="absolute inset-0 bg-gradient-to-b from-slate-950/55 via-transparent to-slate-950/55"></div></div>
<div class="relative z-10 flex items-center justify-between text-[11px] font-mono border-b border-slate-800/80 pb-1.5"><div class="flex items-center gap-1.5 text-cyan-300"><span class="font-bold truncate max-w-[120px]">${E(o.location)}</span><span class="text-slate-600">·</span><span class="text-amber-300 text-[10px]">${o.mode ? '[' + E(o.mode) + ']' : ''}</span></div><div class="flex items-center gap-2"><span class="text-slate-400 text-[10px]">${E(o.round || '')}</span><div class="px-2 py-0.5 rounded text-[10px] font-mono font-bold uppercase tracking-wider flex items-center gap-1 border transition-all bg-cyan-950/90 border-cyan-400/80 text-cyan-300 shadow-sm"><span>${E(o.turn || 'Ваш ход')}</span></div></div></div>
<div class="relative z-10 flex-1 grid grid-cols-5 items-center gap-2 py-1"><div class="col-span-2 flex flex-col items-center justify-center p-2 rounded-xl transition-all duration-300 ring-1 ring-[#c3a775] bg-slate-950/55" data-bv-hero><div class="relative"><div class="relative w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden border-2 border-cyan-400/60 shadow-md bg-slate-950"><img alt="" class="w-full h-full object-cover object-top" src="${E(hero.portrait)}"><span class="absolute bottom-0 inset-x-0 bg-slate-950/90 text-center text-[9px] font-mono text-cyan-300 py-0.5 truncate px-1">${E(hero.cls)}</span><span class="absolute top-1 left-1 w-2 h-2 rounded-full bg-cyan-400 shadow-sm"></span></div>${petArt(true)}</div><div class="w-full mt-1.5 text-center"><div class="flex items-center justify-between text-[11px] font-mono leading-none"><span class="font-bold text-slate-200 truncate max-w-[70px]">${E(hero.name)}</span><span class="text-cyan-400 font-bold text-[10px]">Ур. ${E(hero.level)}</span></div><div class="mt-1"><div class="flex justify-between text-[9px] font-mono text-emerald-400"><span class="font-bold">HP</span><span class="tabular-nums">${fmt(hero.hp)}/${fmt(hero.maxHp)}</span></div><div class="h-1.5 bg-slate-950 rounded-full overflow-hidden border border-emerald-950 mt-0.5"><div class="h-full bg-gradient-to-r from-emerald-500 to-cyan-400 transition-all duration-300 rounded-full" style="width:${pctOf(hero.hp, hero.maxHp)}%"></div></div></div>${hero.maxMp ? `<div class="mt-0.5"><div class="flex justify-between text-[9px] font-mono text-indigo-400"><span class="font-bold">${E(hero.mpLabel || 'MP')}</span><span class="tabular-nums">${fmt(hero.mp)}/${fmt(hero.maxMp)}</span></div><div class="h-1 bg-slate-950 rounded-full overflow-hidden border border-indigo-950"><div class="h-full bg-gradient-to-r from-indigo-500 to-purple-400 transition-all duration-300 rounded-full" style="width:${pctOf(hero.mp, hero.maxMp)}%"></div></div></div>` : ''}</div></div>
<div class="col-span-1 flex flex-col items-center justify-center"><div class="w-9 h-9 rounded-full flex items-center justify-center font-cinzel font-bold text-xs transition-all bg-[#302c24] text-[#d5ba89] border border-[#9d8459]">VS</div><div class="mt-1 text-center"><span class="text-[9px] font-mono font-bold block text-cyan-300">Вы</span></div></div>
${foe ? `<div class="col-span-2 flex flex-col items-center justify-center p-2 rounded-xl transition-all duration-300 opacity-90 bg-slate-900/40" data-bv-foe><div class="relative flex items-center justify-center w-20 h-20 sm:w-24 sm:h-24 rounded-xl overflow-hidden border-2 border-red-500/60 shadow-md bg-red-950/40"><img alt="" class="w-full h-full object-cover" src="${E(foe.img)}"><span class="absolute bottom-0 inset-x-0 bg-slate-950/90 text-center text-[9px] font-mono text-red-300 py-0.5 truncate px-1">${E(foe.name)}</span></div><div class="w-full mt-1.5 text-center"><div class="flex items-center justify-between text-[11px] font-mono leading-none"><span class="font-bold text-slate-200 truncate max-w-[70px]">${E(foe.name)}</span><span class="text-red-400 font-bold text-[10px]">${E(foe.level)}</span></div><div class="mt-1"><div class="flex justify-between text-[9px] font-mono text-red-400"><span class="font-bold">HP</span><span class="tabular-nums">${fmt(foe.hp)}/${fmt(foe.maxHp)}</span></div><div class="h-1.5 bg-slate-950 rounded-full overflow-hidden border border-red-950 mt-0.5"><div class="h-full bg-gradient-to-r from-red-600 via-rose-500 to-amber-400 transition-all duration-300 rounded-full" style="width:${pctOf(foe.hp, foe.maxHp)}%"></div></div></div>${foe.atk != null ? `<div class="mt-1 flex items-center justify-between text-[9px] font-mono text-slate-400"><span>⚔️ ${fmt(foe.atk)}</span>${foe.def != null ? `<span>🛡️ ${fmt(foe.def)}</span>` : ''}</div>` : ''}</div></div>` : ''}</div></div>
<div class="space-y-2"><div class="p-2.5 rounded-xl border flex items-center justify-between text-xs font-mono transition-all bg-[#252620] border-[#9d8459] text-[#d5ba89]"><div class="flex items-center gap-2"><span class="w-2 h-2 rounded-full bg-[#c3a775]"></span><span class="font-semibold">${E(o.turnShort || 'Ваш ход')}</span></div>${auto ? `<button ${on(auto.onClick)} class="px-2.5 py-1 rounded text-[11px] font-bold flex items-center gap-1.5 transition-colors ${auto.on ? 'bg-cyan-900 text-cyan-100' : 'bg-slate-800 text-slate-300'} hover:text-white">${lucide('play', 'lucide w-3.5 h-3.5')}<span>${E(auto.label)}</span></button>` : ''}</div>
${o.note ? `<p role="status" class="rounded-xl border border-slate-700 bg-slate-950/60 px-3 py-2 text-xs leading-relaxed text-slate-200">${E(o.note)}</p>` : ''}
${o.intent ? `<div class="rounded-xl border border-amber-500/40 bg-amber-950/30 p-2.5"><div class="flex items-center gap-2 text-amber-200 text-xs font-bold"><span>${E(o.intent.label || 'Возможный приём врага')}</span>${o.intent.value ? `<span class="ml-auto text-[10px] text-slate-400">${E(o.intent.value)}</span>` : ''}</div><div class="mt-1 flex items-center gap-2 text-[11px] font-mono"><span class="text-slate-100 font-bold">${E(o.intent.name)}</span></div>${o.intent.text ? `<div class="mt-1 text-[10px] text-slate-400"><p>${E(o.intent.text)}</p></div>` : ''}</div>` : ''}
${o.series ? `<div class="mb-2.5 rounded-xl border border-amber-500/30 bg-amber-950/20 p-2.5"><div class="flex items-center justify-between text-[11px] font-mono"><span class="text-amber-300 font-bold">🔥 ${E(o.series.label)}</span><span class="text-slate-300">${E(o.series.value)}</span></div>${o.series.sub ? `<div class="mt-1 text-[10px] text-slate-400">${E(o.series.sub)}</div>` : ''}</div>` : ''}
<div class="space-y-2 transition-all opacity-100"><div class="grid grid-cols-3 gap-2">${mainActs.map(mainBtn).join('')}</div><div class="grid grid-cols-3 gap-2">${[...restActs.map(smallBtn), ...others.map(s => smallBtn({kind: s.kind || 'leave', label: s.label, onClick: s.onClick, disabled: s.disabled, attr: s.attr, cdSlot: s.cdSlot}))].join('')}</div></div></div>
<div data-bv-extra></div>
<div class="rounded-xl border border-slate-800 bg-[#070a12] p-2.5 h-36 flex flex-col"><div class="text-[10px] font-mono text-slate-400 uppercase tracking-wider mb-1 flex items-center justify-between border-b border-slate-800/80 pb-1"><span>Журнал пошагового сражения</span><span>${(o.log || []).length} записей</span></div><div class="flex-1 overflow-y-auto space-y-1 text-xs pr-1">${logRows.map(l => `<div class="leading-snug flex items-start gap-1.5 font-mono text-[11px]"><span class="text-slate-300">${E(l)}</span></div>`).join('')}</div></div>
${(() => { const st = B()?.stats; return st ? `<div class="p-2.5 rounded-xl bg-[#090e1a] border border-cyan-500/20 text-[10px] font-mono flex items-center justify-between text-slate-300"><span>🩸 Вампиризм: <strong class="text-rose-400">+${fmt(st.vampirism || 0)}%</strong></span><span>⚔️ Пробитие: <strong class="text-amber-300">${fmt(st.armorPenetration || 0)}</strong></span><span>🛡️ Броня: <strong class="text-slate-200">${fmt(st.defense || 0)}</strong></span><span>💨 Уклон: <strong class="text-indigo-300">${fmt(st.evasion || 0)}%</strong></span><span>🎯 Крит: <strong class="text-cyan-300">${fmt(st.critChance || 0)}%</strong></span></div>` : ''; })()}</div>`;
    }
    { const stock = root.querySelector('.combat-scene') || root.querySelector('[data-bv-hero]')?.closest('.rounded-2xl');
      if (stock) { root.querySelector('.combat-hero-plaque')?.remove(); const sd = sceneData(), node = sceneNode(sd); stock.replaceWith(node);
        const prev = bvPrev, fresh = Date.now() - pendingAct < 3000, cls = me()?.classId;
        bvPrev = {foe: sd.foe?.name, fhp: sd.foe?.hp, hhp: sd.hero.hp, at: Date.now()};
        if (prev && Date.now() - prev.at < 60000) setTimeout(() => {
          if (!node.isConnected) return;
          const hitFoe = sd.foe && (prev.foe !== sd.foe.name ? fresh : sd.foe.hp < prev.fhp), hurt = sd.hero.hp < prev.hhp;
          if (hitFoe) { sceneFx(node, 'hero', {cls, hit: true}); pendingAct = 0; }
          else if (fresh && sd.foe && prev.foe === sd.foe.name && /промах|уклон|увернул|блок|мимо/i.test(recentLog())) { sceneFx(node, 'hero', {cls, hit: false, missText: /уклон|увернул|блок/i.test(recentLog()) ? 'Уклонение!' : 'Промах!'}); pendingAct = 0; }  // only a miss the fight log reports (not a redraw before the server answers)
          if (hurt) setTimeout(() => sceneFx(node, 'foe', {hit: true}), hitFoe ? 650 : 0);
        }, 40); } }
    root.querySelectorAll('[data-bv]').forEach(b => { const fn = handlers[Number(b.getAttribute('data-bv'))]; if (fn) b.addEventListener('click', e => { e.preventDefault(); if (!b.disabled) fn(e); }); });
    if (o.menu) root.querySelector('.space-y-2.transition-all')?.append(o.menu);
    if (o.extra) root.querySelector('[data-bv-extra]')?.append(o.extra);
    if (o.extraTop) root.querySelector('[data-bv-extra-top]')?.append(o.extraTop);
    return root;
  }
  // Full-screen battle mode for an add-on panel: hides the panel frame so the copy looks like the game's own screen.
  const battleMode = (body, on) => {
    const p = body.closest('.ae-panel'), b = body.closest('.ae-backdrop'); if (!p) return;
    p.classList.toggle('ae-battle-mode', !!on); b?.classList.toggle('ae-battle-backdrop', !!on);
    if (on && b) { const hd = isModern() ? document.querySelector('header.game-header') : null, nav = document.querySelector('nav.game-nav');
      const z = pageZoom(); // measured on screen, applied inside the zoomed page
      b.style.setProperty('--bv-top', (hd ? Math.max(0, Math.round(hd.getBoundingClientRect().bottom / z)) : 0) + 'px'); b.style.setProperty('--bv-nav', (nav ? Math.round(nav.getBoundingClientRect().height / z) : 0) + 'px'); }
    // First frame of a fight: bring the action buttons above the bottom nav (the field fight needs a manual scroll here).
    if (on && !p.dataset.bvScrolled) { p.dataset.bvScrolled = '1'; requestAnimationFrame(() => { const row = body.querySelector('.combat-secondary-actions') || [...body.querySelectorAll('.grid.grid-cols-3')].pop(); if (!row) return;
      const nav = document.querySelector('nav.game-nav'), limit = (nav ? nav.getBoundingClientRect().top : innerHeight) - 8, over = row.getBoundingClientRect().bottom - limit; if (over > 0) body.scrollTop += over / pageZoom(); }); }
    if (!on) delete p.dataset.bvScrolled;
    if (on && !p.dataset.bvBg) { const shell = document.querySelector('.game-shell') || document.body, cs = getComputedStyle(shell); p.dataset.bvBg = '1'; p.style.setProperty('--bv-bg', cs.backgroundColor && cs.backgroundColor !== 'rgba(0, 0, 0, 0)' ? cs.backgroundColor : '#0b0d10'); p.style.setProperty('--bv-bgi', cs.backgroundImage || 'none'); }
  };
  const heroPortrait = cls => `/assets/sprites/generated/heroes/${cls === 'hunter' ? 'archer' : cls || 'warrior'}.webp`;
  const heroBody = cls => `/assets/sprites/generated/heroes/combat/${cls === 'hunter' ? 'archer' : cls || 'warrior'}.webp`;
  const CLASS_RU2 = {warrior: 'Воин', knight: 'Рыцарь', paladin: 'Паладин', berserker: 'Берсерк', rogue: 'Разбойник', assassin: 'Ассасин', hunter: 'Охотник', archer: 'Лучник', mage: 'Маг', necromancer: 'Некромант', druid: 'Друид'};

  // ---------- «Орда»: fast endless fights, auto-battle without delays, Blood Moon ----------
  const HORDE_COST = 10;
  const untilText = at => { const ms = Math.max(0, Date.parse(at) - Date.now()), d = Math.floor(ms / 864e5), hh = Math.floor(ms % 864e5 / 3600e3), mm = Math.floor(ms % 3600e3 / 60e3);
    return d ? `${d} д ${hh} ч` : hh ? `${hh} ч ${mm} мин` : `${mm} мин`; };
  // ---------- invite a friend: personal link; both get Premium when the friend reaches level 10 ----------
  function openInvite() {
    let d = null, err = '';
    const share = () => {
      const text = 'Присоединяйся ко мне в Аэтельгарде — RPG прямо в Telegram! ⚔️ Охота на монстров, кооп-подземелья, дуэли и Орда. Перейди по ссылке:';
      const link = `https://t.me/share/url?url=${encodeURIComponent(d.url)}&text=${encodeURIComponent(text)}`;
      try { Telegram.WebApp.openTelegramLink(link); } catch { window.open(link, '_blank'); }
      logVisit('Приглашение: поделиться');
    };
    const copy = () => { navigator.clipboard?.writeText(d.url).then(() => toast('Ссылка скопирована'), () => toast(d.url)); logVisit('Приглашение: копировать'); };
    const st = openPanel('🎁 Пригласить друга', body => {
      if (err) return body.append(h('p', {class: 'ae-empty'}, err));
      if (!d) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      body.append(h('div', {class: 'ae-invite-hero'}, h('b', {}, `👑 Premium на ${d.rewardDays} дня — вам и другу`),
        h('span', {}, `Отправьте другу свою ссылку. Когда его герой достигнет ${d.requiredLevel} уровня, вы оба получите игровой Premium: автобой, офлайн-добычу и рынок без налога.`)));
      body.append(h('div', {class: 'ae-invite-link'}, h('code', {}, d.url)));
      body.append(h('div', {class: 'ae-row'}, h('button', {class: 'ae-btn ae-primary ae-grow', type: 'button', onclick: share}, '📨 Отправить другу'), h('button', {class: 'ae-btn', type: 'button', onclick: copy}, '📋 Копировать')));
      body.append(h('p', {class: 'ae-sub'}, 'Друг должен впервые открыть игру именно по вашей ссылке. Бот сообщит вам, когда он придёт и когда награда будет начислена.'));
      body.append(h('h3', {class: 'ae-h3'}, `Ваши приглашённые${d.invited.length ? ` (${d.invited.length})` : ''}`));
      if (!d.invited.length) body.append(h('p', {class: 'ae-empty'}, 'Пока никого — самое время позвать друзей!'));
      for (const f of d.invited) body.append(h('div', {class: 'ae-card ae-row ae-invite-row'},
        h('img', {src: heroPortrait(f.classId || 'warrior'), alt: ''}),
        h('div', {class: 'ae-grow'}, h('b', {}, f.name), f.rewarded ? h('div', {class: 'ae-sub ae-good'}, `✅ Награда получена — Premium на ${d.rewardDays} дня`)
          : h('div', {}, h('div', {class: 'ae-bar'}, h('i', {style: `width:${Math.min(100, 100 * f.level / d.requiredLevel)}%`}), h('span', {}, `ур. ${f.level} из ${d.requiredLevel}`))))));
      if (d.count) body.append(h('div', {class: 'ae-pill'}, `🏆 Наград за друзей получено: ${d.count}`));
    });
    api('/api/ae-referrals').then(r => { d = r; }, e => { err = cleanError(e); }).finally(() => { if (openPanelState === st) st.rerender(); });
  }
  function openHorde() {
    let info = null, run = null, busy = false, auto = false, alive = true, shake = {}, skillsOpen = false;
    const floats = [];
    const sprite = id => `/assets/sprites/generated/monsters/${id}.webp`;
    const load = async () => { try { info = await api('/api/horde'); run = info.run; } catch (e) { toast(cleanError(e)); } if (openPanelState === st) st.rerender(); };
    const feel = events => {
      // several exchanges come at once (auto-battle): one number per side, not a pile
      const evs = events || [], hits = evs.filter(e => e.t === 'hit'), hurts = evs.filter(e => e.t === 'hurt');
      if (hits.length > 1) { const sum = hits.reduce((a, e) => a + e.v, 0), big = hits.some(e => e.crit || e.power); floats.push({at: 'foe', text: (big ? '💥' : '') + '−' + fmt(sum) + ` ×${hits.length}`, cls: big ? 'is-dmg is-big' : 'is-dmg'}); shake.foe = Date.now() + 260; }
      if (hurts.length > 1) { floats.push({at: 'hero', text: '−' + fmt(hurts.reduce((a, e) => a + e.v, 0)), cls: 'is-hurt'}); shake.hero = Date.now() + 260; }
      for (const ev of evs) {
        if ((ev.t === 'hit' && hits.length > 1) || (ev.t === 'hurt' && hurts.length > 1)) continue;
        if (ev.t === 'hit') { floats.push({at: 'foe', text: (ev.crit ? '💥' : '') + '−' + fmt(ev.v), cls: ev.crit || ev.power ? 'is-dmg is-big' : 'is-dmg'}); shake.foe = Date.now() + 260; }
        if (ev.t === 'hurt') { floats.push({at: 'hero', text: '−' + fmt(ev.v), cls: 'is-hurt'}); shake.hero = Date.now() + 260; }
        if (ev.t === 'heal') floats.push({at: 'hero', text: '+' + fmt(ev.v), cls: 'is-heal'});
        if (ev.t === 'kill') { sfx.play(ev.kind === 'normal' ? 'hit' : 'heavy', 0.35); if (ev.kind === 'leader') bigBanner(`👑 ${ev.name} повержен!`, false); }
        if (ev.t === 'flee') floats.push({at: 'foe', text: '💨 убегает', cls: 'is-heal'});
        if (ev.t === 'join') floats.push({at: 'queue', text: '🩸 +1', cls: 'is-hurt'});
        if (ev.t === 'milestone') { bigBanner(`🏆 Веха ${ev.n}! Сундук: +${fmt(ev.gold)} 🪙${ev.frag ? ' и ✦' : ''}`, ev.n >= 60); sfx.play('coins', 0.5); try { Telegram.WebApp.HapticFeedback.notificationOccurred('success'); } catch {} }
        if (ev.t === 'dead') { auto = false; sfx.play('fail'); }
      }
    };
    const showFloats = () => { while (floats.length) { const f = floats.shift(), el = st.body.querySelector(f.at === 'hero' ? '[data-bv-hero], [data-hz="hero"]' : '[data-bv-foe], [data-hz="foe"]'); if (!el) continue;
      const r = zrect(el), n = h('div', {class: 'ae-float ' + f.cls, style: `left:${r.left + r.width * (0.3 + Math.random() * 0.35)}px;top:${r.top + r.height * 0.25}px`}, f.text); document.body.append(n); setTimeout(() => n.remove(), 900); } };
    const act = async (action, steps = 1, skillId) => {
      if (busy || !run || run.status !== 'active') return; busy = true;
      try { const r = await api('/api/horde/act', 'POST', {action, steps, skillId}); run = r.run; feel(r.events); if (action !== 'attack' || steps === 1) sfx.tick?.(); }
      catch (e) { auto = false; if (/Поход окончен|Похода нет/.test(cleanError(e))) { try { run = (await api('/api/horde')).run; } catch {} toast('Этот поход уже завершён — вот его итог.'); } else toast(cleanError(e)); } finally { busy = false; if (openPanelState === st) st.rerender(); }
    };
    // Auto-battle: back-to-back requests, several exchanges each, no artificial pauses.
    const autoLoop = async () => {
      while (auto && alive && run?.status === 'active') {
        const best = (heroKit()?.skills || []).filter(k => k.mult > 0 && k.mana <= (run.mp || 0)).sort((x, y) => y.mult - x.mult)[0];
        const a = run.hp < run.maxHp * 0.35 && run.potions > 0 ? 'potion' : best ? 'skill' : run.powerCd === 0 ? 'power' : 'attack';
        const t = Date.now(); await act(a, 3, best?.id);
        const rest = 300 - (Date.now() - t); if (rest > 0) await new Promise(r => setTimeout(r, rest)); // keep a visible rhythm on very fast connections

      }
      if (openPanelState === st) st.rerender();
    };
    const start = async blood => {
      const p = me(); if (!p) return;
      if ((p.energy || 0) < HORDE_COST) return toast(`Нужно ${HORDE_COST} энергии.`);
      if (p.worldJourney || document.documentElement.hasAttribute('data-in-combat')) return toast('Сначала завершите бой или путь.');
      try { const r = await api('/api/horde/start', 'POST', {blood}); run = r.run;
        B()?.setPlayer(x => x && {...x, energy: Math.max(0, (x.energy || 0) - HORDE_COST)}); sfx.play(blood ? 'heavy' : 'whoosh'); st.rerender(); }
      catch (e) { toast(cleanError(e)); }
    };
    let boonBusy = false;
    const BOON_RANK = ['fury', 'vigor', 'second', 'leech', 'eye', 'flask', 'focus', 'greed'];   // what auto-battle takes first
    const pickBoon = async id => { try { run = (await api('/api/horde/boon', 'POST', {id})).run; sfx.play('page'); } catch {} boonBusy = false; if (openPanelState === st) st.rerender(); };
    const claim = async () => {
      try { const r = await api('/api/horde/claim', 'POST', {receiptHero:receiptHero()}); if (!r.alreadyClaimed) { creditClaim(r); B()?.sound?.playVictory?.(); toast('Добыча: ' + rewardText(r.reward)); }
        run = null; await load(); refreshQuestBadge(); }
      catch (e) { toast(cleanError(e)); }
    };
    const bar = (cur, max, cls, label) => h('div', {class: 'ae-bar ' + (cls || '')}, h('i', {style: `width:${Math.max(0, Math.min(100, 100 * cur / Math.max(1, max)))}%`}), h('span', {}, label || `${fmt(cur)} / ${fmt(max)}`));
    const st = openPanel('🌕 Орда', body => {
      body.closest('.ae-panel')?.classList.toggle('is-blood', !!run?.blood && run.status === 'active');
      if (!info) return body.append(h('p', {class: 'ae-empty'}, 'Загрузка…'));
      const lvl = me()?.level || 1, energy = me()?.energy || 0;
      if (!run || (run.status === 'ended' && run.claimed)) {
        body.append(h('div', {class: 'ae-horde-hero'}, h('b', {}, 'Орда монстров'), h('span', {}, 'Бесконечный поток врагов, мгновенные бои и автобой. Добыча за каждого монстра, сундук каждые 20 убийств, а на 10-м, 30-м, 50-м… — Дар Орды на выбор.')));
        body.append(h('div', {class: 'ae-pill'}, `🏆 Рекорд: ${info.best.kills || 0} · 🌕 ${info.best.bloodKills || 0}`));
        if (info.week) { const W = info.week;
          body.append(h('details', {class: 'ae-combos ae-horde-week', open: !!W.top.length}, h('summary', {}, `🏅 Рейтинг недели${W.place ? ` · вы ${W.place}-й` : ''} · до ${new Date(W.ends).toLocaleDateString('ru-RU', {day: 'numeric', month: 'long'})}`),
            h('div', {class: 'ae-sub'}, `Лучший поход недели. Топ-3 получат письмо: 1 место — ${fmt(W.prizes[0].gold)} 🪙 и ${W.prizes[0].fragments} ✦, 2 — ${fmt(W.prizes[1].gold)} 🪙, 3 — ${fmt(W.prizes[2].gold)} 🪙.`),
            W.top.length ? W.top.map(r => h('div', {class: 'ae-season-row' + (r.me ? ' is-me' : '')}, h('b', {}, r.place <= 3 ? ['🥇', '🥈', '🥉'][r.place - 1] : String(r.place)), h('span', {class: 'ae-grow'}, `${r.name} · ${r.level} ур.`), h('b', {}, `☠️ ${r.kills}`)))
              : h('p', {class: 'ae-empty'}, 'На этой неделе ещё никто не ходил в Орду — займите первое место!'))); }
        const wk = info.weekend || {};
        if (wk.on) {
          body.append(h('div', {class: 'ae-weekend is-on'}, h('b', {}, '🌕 Выходные Кровавой луны!'), h('span', {}, `Каждый поход — Кровавая луна, награды ×2 (итого ×3.5 к обычной Орде). До конца: ${untilText(wk.endsAt)}.`)));
          body.append(h('button', {class: 'ae-btn ae-wide ae-horde-go is-blood', type: 'button', disabled: energy < HORDE_COST, onclick: () => start(true)}, h('b', {}, '🌕 В Кровавую Орду ×2'), h('small', {}, `${HORDE_COST} ⚡ · лунные чудовища и двойная добыча`)));
        } else {
          body.append(h('button', {class: 'ae-btn ae-primary ae-wide ae-horde-go', type: 'button', disabled: energy < HORDE_COST, onclick: () => start(false)}, h('b', {}, '⚔️ В Орду'), h('small', {}, `${HORDE_COST} ⚡ · обычный режим`)));
          body.append(h('button', {class: 'ae-btn ae-wide ae-horde-go is-blood', type: 'button', disabled: energy < HORDE_COST || lvl < 10, onclick: () => start(true)}, h('b', {}, '🌕 Кровавая луна'),
            h('small', {}, lvl < 10 ? 'откроется с 10 уровня' : `${HORDE_COST} ⚡ · монстры сильнее и злее, награда ×1.75`)));
          if (wk.nextAt) body.append(h('div', {class: 'ae-weekend'}, h('b', {}, '🗓️ Выходные Кровавой луны'), h('span', {}, `Каждую субботу и воскресенье Кровавая луна для всех с двойной наградой. Начнутся через ${untilText(wk.nextAt)}.`)));
        }
        if (energy < HORDE_COST) body.append(h('p', {class: 'ae-sub'}, 'Не хватает энергии — она восстанавливается со временем, а в таверне есть пиво и самогон.'));
        body.append(h('details', {class: 'ae-combos'}, h('summary', {}, '📜 Как играть'), h('div', {class: 'ae-sub', html: '• Каждое нажатие — мгновенный обмен ударами. <b>Автобой</b> бьёт без пауз.<br>• Каждый 10-й монстр — элита, каждый 20-й — вожак. Сундук — каждые 20 убийств.<br>• Каждый новый монстр чуть сильнее предыдущего — рано или поздно падёт любой герой. У добычи одного похода есть предел.<br>• ✨ <b>Дары Орды</b>: на 10-м, 30-м, 50-м… убийстве выберите 1 из 3 усилений до конца похода (в автобое выбирается само).<br>• 🏅 <b>Рейтинг недели</b>: лучший поход недели. Топ-3 в понедельник получают письмо с наградой.<br>• После каждой победы вы немного восстанавливаете здоровье, с собой 3 зелья.<br>• Погибнете — поход закончится, но вся добыча останется вашей.<br>• 🌕 <b>Кровавая луна</b>: монстры бьют сильнее и чаще, раненые убегают, на их место прибегают новые.<br>• Ежедневные задания: 20, 40 и 60 монстров Орды; недельное — 30 в Кровавую луну.'})));
        body.append(h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: () => openSpecialQuests()}, '📜 Задания Орды'));
        return;
      }
      const front = run.queue[0], next = run.next;
      battleMode(body, run.status === 'active' && !!front);
      if (run.status === 'active' && front) {
        const cls = me()?.classId || 'warrior', q = run.queue.slice(1);
        body.append(battleView({
          location: run.blood ? 'Орда · Кровавая луна' : 'Орда монстров', mode: run.weekend ? 'Выходные луны ×3.5' : run.blood ? 'Кровавая луна ×1.75' : 'Быстрый бой', round: `☠️ ${run.kills}`,
          scene: run.blood ? '/assets/battle/arena-bloodmoon.webp' : '/assets/battle/arena-horde.webp', turn: auto ? 'Автобой — бой идёт сам' : 'Ваш ход — выберите действие', turnShort: auto ? 'Автобой' : 'Ваш ход',
          hero: {name: me()?.name || 'Герой', cls: CLASS_RU2[cls] || cls, level: me()?.level || 1, hp: run.hp, maxHp: run.maxHp, mp: run.mp ?? 0, maxMp: run.maxMp || 100, mpLabel: 'MANA', portrait: heroPortrait(cls), body: heroBody(cls)},
          foe: {name: front.name, level: front.kind === 'leader' ? 'Вожак' : front.kind === 'elite' ? 'Элита' : 'Монстр орды', hp: front.hp, maxHp: front.maxHp, atk: front.atk, img: sprite(front.sprite)},
          note: (run.log || []).at(-1),
          queue: q.map(m => sprite(m.sprite)), intent: q.length ? {label: 'Следом бегут:', name: q.map(m => m.name).join(', '), text: run.blood ? 'Кровавая луна: монстры бьют сильнее, раненые могут сбежать, на их место прибегают новые.' : '', value: `+${q.length}`} : null,
          series: {label: 'Орда', value: next ? `${run.kills} / ${next}` : `${run.kills} · все вехи`, sub: `Добыча: ${rewardText(run.loot) || '—'}`},
          actions: [{kind: 'attack', label: 'Атака', onClick: () => { if (!auto) act('attack'); }},
            {kind: 'skill', label: 'Навыки', disabled: auto, attr: {'aria-expanded': String(skillsOpen), 'aria-controls': 'combat-skills'}, onClick: () => { if (!auto) { skillsOpen = !skillsOpen; st.rerender(); } }},
            {kind: 'defend', label: 'Захист (+25% MP)', disabled: auto, onClick: () => { if (!auto) act('defend'); }},
            {kind: 'potion', label: `Зелье (${potCount(run.potions || 0)})`, onClick: () => { if (!auto) pickPotion({free: run.potions || 0, freeText: '+40% HP', onFree: () => act('potion'), use: async it => { try { const r = await api('/api/horde/act', 'POST', {action: 'item', item: it}); run = r.run; feel(r.events); if (openPanelState === st) st.rerender(); return true; } catch (e) { toast(cleanError(e)); return false; } }}); }}],
          secondary: [{auto: true, on: auto, label: auto ? '⏸ Автобой: вкл' : 'Автобой', onClick: () => { auto = !auto; st.rerender(); if (auto) autoLoop(); }},
            {label: 'Уйти с добычей', onClick: async () => { auto = false; try { run = (await api('/api/horde/leave', 'POST', {})).run; } catch (e) { toast(cleanError(e)); } st.rerender(); }}],
          log: run.log || [],
          menu: skillsOpen ? skillMenu({mp: run.mp ?? 0, disabled: auto, onClose: () => { skillsOpen = false; st.rerender(); }, onUse: k => { skillsOpen = false; act('skill', 1, k.id); }}) : null}));
        if (run.boon) {
          if (auto) { if (!boonBusy) { boonBusy = true; pickBoon(run.boon.slice().sort((x, y) => BOON_RANK.indexOf(x.id) - BOON_RANK.indexOf(y.id))[0].id); } }
          else body.prepend(h('div', {class: 'ae-boon-pick'}, h('b', {}, '✨ Дар Орды — выберите усиление'), h('div', {class: 'ae-boon-row'}, run.boon.map(b => h('button', {type: 'button', class: 'ae-boon', onclick: () => pickBoon(b.id)}, h('span', {}, b.icon), h('b', {}, b.name), h('small', {}, b.text))))));
        }
        if (run.boons?.length) body.querySelector('.ae-bv')?.after(h('div', {class: 'ae-boon-chips'}, run.boons.map(b => h('span', {title: `${b.name}: ${b.text}`}, b.icon))));
        if ((shake.foe || 0) > Date.now()) body.querySelector('[data-bv-foe]')?.classList.add('ae-shake');
        if ((shake.hero || 0) > Date.now()) body.querySelector('[data-bv-hero]')?.classList.add('ae-shake');
        requestAnimationFrame(showFloats);
        return;
      }
      body.append(h('div', {class: 'ae-horde-top'}, h('div', {class: 'ae-horde-kills'}, h('b', {}, `☠️ ${run.kills}`), h('small', {}, next ? `до вехи ${next}: ${next - run.kills}` : 'все вехи взяты!')),
        h('div', {class: 'ae-horde-loot'}, h('span', {}, `🪙 ${fmt(run.loot.gold)}`), h('span', {}, `✨ ${fmt(run.loot.exp)}`), run.loot.fragments ? h('span', {}, `✦ ${run.loot.fragments}`) : '')));
      if (next) body.append(bar(run.kills - (next === 20 ? 0 : next - 20), 20, 'is-mp', `Веха ${next}: ${run.kills} / ${next}`));
      if (run.status === 'active' && front) {
        const cls = me()?.classId || 'warrior', heroCls = cls === 'hunter' ? 'archer' : cls;
        body.append(h('div', {class: 'ae-horde-stage' + (run.blood ? ' is-blood' : '')},
          h('div', {class: 'ae-horde-player' + ((shake.hero || 0) > Date.now() ? ' ae-shake ae-hit' : ''), 'data-hz': 'hero'},
            h('img', {src: `/assets/sprites/generated/heroes/combat/${heroCls}.webp`, alt: '', onerror: e => { e.target.src = '/assets/sprites/generated/heroes/combat/warrior.webp'; }}),
            h('div', {class: 'ae-horde-name'}, me()?.name || 'Герой'), bar(run.hp, run.maxHp, run.hp < run.maxHp * 0.3 ? 'is-down' : '')),
          h('div', {class: 'ae-horde-foe' + ((shake.foe || 0) > Date.now() ? ' ae-shake' : '') + ' is-' + front.kind, 'data-hz': 'foe'},
            h('img', {src: sprite(front.sprite), alt: '', onerror: e => { e.target.style.visibility = 'hidden'; }}),
            h('div', {class: 'ae-horde-name'}, front.name), bar(front.hp, front.maxHp, 'is-foe')),
          h('div', {class: 'ae-horde-queue', 'data-hz': 'queue'}, run.queue.slice(1).map(m => h('div', {class: 'ae-horde-q is-' + m.kind, title: m.name}, h('img', {src: sprite(m.sprite), alt: ''}))))));
      }
      if (!(run.status === 'active' && front)) body.append(h('div', {class: 'ae-horde-me', 'data-hz': 'hero'}, h('small', {}, '🛡️ Ваш герой'), bar(run.hp, run.maxHp, run.hp < run.maxHp * 0.3 ? 'is-down' : '')));
      if (run.status === 'active') {
        body.append(h('div', {class: 'ae-grid2 ae-acts ae-horde-acts'},
          h('button', {class: 'ae-btn ae-act ae-horde-attack', type: 'button', onpointerdown: e => { e.preventDefault(); if (!auto) act('attack'); }}, h('b', {}, '⚔️ Атака'), h('small', {}, 'мгновенный удар')),
          h('button', {class: 'ae-btn ae-act', type: 'button', disabled: run.powerCd > 0, onpointerdown: e => { e.preventDefault(); if (!auto) act('power'); }}, h('b', {}, '💥 Мощный'), h('small', {}, run.powerCd > 0 ? `через ${run.powerCd} уд.` : '×2.5 урона')),
          h('button', {class: 'ae-btn ae-act', type: 'button', onpointerdown: e => { e.preventDefault(); if (!auto) pickPotion({free: run.potions || 0, freeText: '+40% HP', onFree: () => act('potion'), use: async it => { try { const r = await api('/api/horde/act', 'POST', {action: 'item', item: it}); run = r.run; feel(r.events); if (openPanelState === st) st.rerender(); return true; } catch (e) { toast(cleanError(e)); return false; } }}); }}, h('b', {}, `🧪 Зелья ×${potCount(run.potions || 0)}`), h('small', {}, 'выбрать')),
          h('button', {class: 'ae-btn ae-act ae-horde-auto' + (auto ? ' is-on' : ''), type: 'button', onclick: () => { auto = !auto; st.rerender(); if (auto) autoLoop(); }}, h('b', {}, auto ? '⏸ Стоп' : '▶️ Автобой'), h('small', {}, auto ? 'бьёт без пауз' : 'сам бьёт и пьёт зелья'))));
        body.append(h('button', {class: 'ae-btn ae-wide', type: 'button', onclick: async () => { auto = false; try { run = (await api('/api/horde/leave', 'POST', {})).run; } catch (e) { toast(cleanError(e)); } st.rerender(); }}, '🏃 Уйти с добычей'));
      } else {
        body.append(h('div', {class: 'ae-card ae-result ' + (run.died ? 'is-loss' : 'is-win')}, h('b', {}, run.died ? `💀 Вы пали на ${run.kills}-м монстре` : `🏁 Поход завершён: ${run.kills} монстров`),
          h('div', {class: 'ae-sub'}, `Добыча: ${rewardText(run.loot) || 'пусто'}`)));
        if (!run.claimed) body.append(h('button', {class: 'ae-btn ae-primary ae-wide', type: 'button', onclick: claim}, '🎁 Забрать добычу'));
      }
      body.append(h('div', {class: 'ae-log'}, (run.log || []).slice().reverse().slice(0, 6).map(l => h('div', {}, l))));
      requestAnimationFrame(showFloats);
    }, {cls: 'ae-horde-panel', onClose: () => { alive = false; auto = false; }});
    load();
  }
  let heavyAt = 0, heavyTimer = 0;
  function heavyPass() {
    const run = () => { heavyAt = Date.now(); heavyTimer = 0; try { decorateLands(); decorateNicks(); renderChatItems(); injectShareButton(); injectTwoHand(); fitTavernChat(); injectPvp(); injectTavern(); decorateTravel(); injectQuickBars(); injectSellToFriend(); injectForgeClaim(); decoratePets(); injectMarketDeposit(); paintNewsBadges(); paintPlaceBadges(); injectPetFood(); decorateAlchemy(); injectRespec(); injectClanInvite(); injectClanHQ(); injectClanTreasury(); injectGemPlaces(); liftMineExpedition(); injectMarketTools(); injectFishFeed(); } catch (e) { console.warn('ae heavy', e); } };
    const wait = 500 - (Date.now() - heavyAt);
    if (wait <= 0) run(); else if (!heavyTimer) heavyTimer = setTimeout(run, wait);
  }
  let queued = false;
  new MutationObserver(muts => {
    for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) soundScan(n.matches?.('.combat-damage-pop') ? n.parentElement : n);
    if (queued) return; queued = true;
    requestAnimationFrame(() => { queued = false; try { injectEntries(); injectAdmin(); decorateDungeons(); injectBag(); injectDungeonExit(); decorateTiles(); decorateSlots(); decorateTwoHandSlot(); injectBell(); syncTravel(); injectModeToggle(); decorateCurrencies(); applyHeaderAvatar(); heavyPass(); } catch (e) { console.warn('ae inject', e); } });
  }).observe(document.documentElement, {childList: true, subtree: true});
  setInterval(() => { try { storyTick(); } catch (e) { console.warn('ae story', e); } }, 1200);
  // The game moves the travel bar by restyling it (no DOM insertions), so poll while a journey card is open.
  setInterval(() => { if (!document.hidden && document.querySelector('.ae-travel-card')) try { syncTravel(); } catch {} }, 100);

  // ---------- styles ----------
  const css = `
.ae-clan-tag{display:inline-block;margin-right:4px;padding:0 4px;border-radius:5px;background:#3b2f1a;border:1px solid #c79a3e88;color:#f3d27a;font:700 0.82em/1.35 system-ui,sans-serif;vertical-align:baseline}html[data-interface=modern] .ae-clan-tag{background:#1e293b;border-color:#38bdf866;color:#7dd3fc}
.ae-prof-clan{font-size:12.5px;color:#e5ce96;margin-top:2px}
.ae-scale-list{display:grid;grid-template-columns:1fr 1fr;gap:8px}.ae-scale-opt{display:flex;flex-direction:column;align-items:center;gap:2px;min-height:58px}.ae-scale-opt small{opacity:.75}
.ae-2h-note{display:flex;flex-direction:column;gap:2px;padding:8px 10px;margin:6px 0;border-radius:10px;border:1px solid rgba(232,184,92,.55);background:rgba(232,184,92,.12);font-size:12px;line-height:1.35}.ae-2h-note b{color:#f0c46a}html[data-interface=fantasy] .ae-2h-note{border-color:#9a6a2a;background:rgba(122,58,16,.1)}html[data-interface=fantasy] .ae-2h-note b{color:#7a3a10}.ae-2h-btn{width:100%;margin:6px 0}.ae-2h-locked{position:relative;opacity:.55}.ae-2h-locked::after{content:'🔒 Двуручное';position:absolute;left:50%;bottom:4px;transform:translateX(-50%);font-size:10px;font-weight:700;white-space:nowrap;padding:1px 6px;border-radius:8px;background:rgba(20,14,8,.85);color:#f0c46a;pointer-events:none}.ae-2h-tile::before{content:'2H';position:absolute;left:3px;top:3px;z-index:3;font-size:9px;font-weight:800;line-height:1;padding:2px 3px;border-radius:4px;background:#7a2f1c;color:#ffe2a8;pointer-events:none}.ae-2h-tile{position:relative}.ae-head-tools{display:flex;align-items:center;gap:2px}.ae-bell{position:relative}.ae-bell-n{position:absolute;top:2px;right:0;min-width:18px;height:18px;padding:0 5px;border-radius:9px;background:#e5484d;color:#fff;font:800 11px/18px system-ui,sans-serif;text-align:center;box-shadow:0 0 0 2px #0b0f0d}.ae-bell.has-new svg{animation:aering 2.4s ease-in-out infinite;transform-origin:50% 10%}@keyframes aering{0%,80%,100%{transform:rotate(0)}84%{transform:rotate(14deg)}88%{transform:rotate(-12deg)}92%{transform:rotate(8deg)}96%{transform:rotate(-4deg)}}.ae-bell-f{position:relative;flex:none;align-self:center;display:inline-flex;align-items:center;justify-content:center;width:34px;height:34px;margin:0 2px;border-radius:9px;border:1px solid #6b5631;background:rgba(20,14,8,.55);color:#e3c983}.ae-bell-f .ae-bell-n{top:-5px;right:-6px}.ae-bell-f.ae-bell-row{position:absolute;right:46px;top:4px;z-index:2}.shell-hud-content{position:relative}.ae-bell-f.ae-bell-nick{position:absolute;z-index:3;width:30px;height:30px;margin:0}.ae-bell-nick svg{width:19px;height:19px}.ae-bell-nick .ae-bell-n{top:-6px;right:-8px;min-width:16px;height:16px;line-height:16px;font-size:10px}.ae-inbox-row{display:flex;align-items:center;gap:10px;width:100%;text-align:left;padding:9px 10px;border-radius:10px;border:1px solid rgba(255,255,255,.08);background:rgba(255,255,255,.03);color:inherit;font:inherit;font-size:13px;line-height:1.3}.ae-inbox-row small{display:block;opacity:.6;font-size:11px;margin-top:2px}.ae-inbox-row.is-new{border-color:rgba(240,196,106,.6);background:rgba(240,196,106,.1)}.ae-inbox-i{font-size:20px;width:26px;text-align:center;flex:0 0 26px}.ae-mail{display:flex;flex-direction:column;gap:6px}.ae-mail.is-new{border-color:rgba(240,196,106,.7)!important}.ae-mail-text{margin:0;font-size:13px;line-height:1.4;white-space:pre-wrap}.ae-mail-gifts{display:flex;align-items:center;gap:8px;padding:8px 10px;border-radius:10px;background:rgba(240,196,106,.12);font-weight:700;font-size:13px}.ae-mail-grid{display:grid;grid-template-columns:1fr 1fr;gap:6px}.ae-threat-chip{position:fixed;left:50%;transform:translateX(-50%);top:calc(6px + env(safe-area-inset-top,0px));z-index:60;padding:3px 10px;border-radius:12px;background:rgba(60,14,10,.92);border:1px solid #e0603c;color:#ffd9b8;font:700 11px/1.4 system-ui,sans-serif;white-space:nowrap;pointer-events:none}html.ae-zoomed .ae-float{zoom:calc(1 / var(--ae-zoom))}html.ae-scaled .max-w-sm{max-width:calc(24rem / var(--ae-scale))}html.ae-scaled .max-w-md{max-width:calc(28rem / var(--ae-scale))}html.ae-scaled .max-w-lg{max-width:calc(32rem / var(--ae-scale))}html.ae-scaled .max-w-xl{max-width:calc(36rem / var(--ae-scale))}html.ae-scaled .max-w-2xl{max-width:calc(42rem / var(--ae-scale))}
html.ae-zoomed,html.ae-zoomed body{min-height:calc(100vh / var(--ae-zoom))}html.ae-zoomed .game-shell,html.ae-zoomed .min-h-screen{min-height:calc(100vh / var(--ae-zoom))!important}
.ae-nick-ava{width:26px;height:26px;border-radius:50%;object-fit:cover;object-position:top;flex:none;vertical-align:middle;margin-right:6px;border:1px solid #e5c67866;background:#0b0d10;cursor:pointer;display:inline-block}html[data-interface=modern] .ae-nick-ava{border-color:#38bdf866}
.ae-petlvl{display:flex;flex-direction:column;gap:4px;margin:8px 0 4px;font-size:12.5px}.ae-petlvl small{opacity:.75;font-size:11.5px;line-height:1.35}.ae-petfood-bar.is-xp i{background:linear-gradient(90deg,#a855f7,#facc15)!important}
.ae-prof-pet{display:flex;align-items:center;gap:6px;font-size:12.5px;margin-top:3px}.ae-prof-pet img{width:22px;height:22px;border-radius:6px;object-fit:cover}.ae-prof-pet small{opacity:.7;font-size:11px}
.ae-petfood-fish{display:flex;flex-wrap:wrap;gap:6px;align-items:center;margin:6px 0}.ae-petfood-fish small{width:100%;opacity:.8}.ae-petfood-fish .ae-btn{font-size:12px;min-height:34px;padding:4px 10px}
.ae-chat-item .ae-buy-shown{min-height:30px;padding:3px 10px;font-size:12px;cursor:pointer;display:inline-flex;align-items:center}
.ae-hide{display:none!important}.ae-market-one{display:flex;flex-direction:column;gap:6px;margin:6px 0}.ae-market-one small{opacity:.8;font-size:12px;line-height:1.4}
.ae-lot{display:flex;flex-direction:column;gap:6px}.ae-lot-item img{width:40px;height:40px;object-fit:contain;flex:none}.ae-lot-item small{display:block;opacity:.75;font-size:11.5px}
.ae-lot-info{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12px}.ae-lot-info small{opacity:.7;width:100%}.ae-lot-offers{display:flex;flex-direction:column;gap:4px}
.ae-wallet-line{font-size:12.5px;margin:4px 0}.ae-chat-lot{display:flex;align-items:center;gap:8px;cursor:default}.ae-chat-lot.is-closed{opacity:.6}
.ae-lot-price{color:#facc15;font-weight:700}.ae-lot-btns{display:flex;flex-direction:column;gap:4px;flex:none}.ae-lot-btns .ae-btn{min-height:30px;padding:3px 10px;font-size:12px}
.tavern-beer-card{padding:8px 10px!important;margin-bottom:8px!important}.tavern-beer-card .tavern-beer-row{gap:10px!important}
.tavern-beer-card .tavern-beer-row>img.tavern-beer-thumb,.ae-moon-thumb{flex:0 0 36px!important;width:36px!important;height:36px!important;border-radius:8px}
.game-tavern [data-ae-drink]{color:#ffe6ad;background:#604821;border:1px solid #a58a4f;border-radius:8px;font-weight:700}.game-tavern [data-ae-drink]:disabled{opacity:.55}
.ae-moon-thumb{display:grid;place-items:center;font-size:22px;background:#ffffff0d;border:1px solid #ffffff1a}
.tavern-beer-card .tavern-beer-copy h3{font-size:13.5px!important;margin:0 0 1px!important}.tavern-beer-card .tavern-beer-benefits{font-size:11px!important}
.tavern-beer-card .tavern-beer-row>button{min-height:34px!important;padding:4px 14px!important;font-size:12.5px!important;flex:none}
.tavern-beer-card .tavern-beer-row.ae-moonshine{display:flex!important;flex-direction:row!important;align-items:center!important;text-align:left!important;margin:8px 0 0!important;padding:8px 0 0!important;border:0!important;border-top:1px dashed #ffffff1a!important;border-radius:0!important;background:none!important;box-shadow:none!important}
.tavern-beer-card .tavern-beer-warning,.tavern-beer-card .tavern-current-effects{display:inline;margin:0!important;font-size:11px!important;opacity:.75}
.tavern-beer-card .tavern-beer-warning{display:block;margin-top:6px!important}.tavern-beer-card .tavern-current-effects{display:flex!important;margin-top:2px!important}
.tavern-beer-card .tavern-hint{display:none!important}
.tavern-beer-card .tavern-beer-details summary{min-height:30px!important;font-size:11.5px}
#tavern-chat .chat-header{padding:8px 12px!important}#tavern-chat .chat-eyebrow,#tavern-chat .chat-subtitle{display:none!important}
#tavern-chat .chat-header>div{margin-top:0!important}#tavern-chat .chat-header>div:last-child{position:absolute;right:58px;top:50%;transform:translateY(-50%)}
#tavern-chat .chat-header{position:relative}#tavern-chat .chat-header h2{font-size:16px!important}
#tavern-chat .chat-stream{min-height:max(300px,calc(100vh - 300px))!important}#tavern-chat .chat-stream{flex:none!important;min-height:0!important;height:var(--ae-chat-h,360px)!important;max-height:var(--ae-chat-h,360px)!important;overflow-y:auto!important}#tavern-chat .chat-header button[aria-label]{padding:5px!important}.tavern-beer-card{display:grid!important;grid-template-columns:1fr 1fr;gap:6px!important;padding:6px!important}.tavern-beer-card>.tavern-beer-row,.tavern-beer-card .tavern-beer-row.ae-moonshine{display:flex!important;flex-direction:row!important;align-items:center!important;gap:6px!important;margin:0!important;padding:5px 6px!important;border:1px solid #ffffff1a!important;border-radius:10px!important;min-width:0}.tavern-beer-card .tavern-beer-row>img.tavern-beer-thumb,.tavern-beer-card .ae-moon-thumb{flex:0 0 26px!important;width:26px!important;height:26px!important;font-size:18px;display:grid;place-items:center;border-radius:6px}.tavern-beer-card .tavern-beer-copy{min-width:0;flex:1}.tavern-beer-card .tavern-beer-copy h3{font-size:12px!important;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.tavern-beer-card .tavern-beer-benefits{font-size:10px!important;line-height:1.2;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.tavern-beer-card .tavern-beer-row>button{min-height:30px!important;padding:3px 8px!important;font-size:11.5px!important}.tavern-beer-card .tavern-beer-warning,.tavern-beer-card .tavern-current-effects{display:none!important}.tavern-beer-card .tavern-beer-details{grid-column:1/-1;margin:0!important}.tavern-beer-card .tavern-beer-details summary{min-height:22px!important;font-size:11px;padding:0 2px}#tavern-chat .chat-header{padding:6px 10px!important}#tavern-chat .chat-header .rpg-icon-button{width:32px!important;height:32px!important;min-width:32px!important;min-height:32px!important}#tavern-chat .chat-header h2{font-size:15px!important}#tavern-chat .chat-stream{gap:0}#tavern-chat .chat-stream>*+*{margin-top:5px!important}#tavern-chat .chat-message{padding:5px 8px!important;border-radius:10px!important}#tavern-chat .chat-message.is-own{margin-left:12px!important}#tavern-chat .chat-message>div:first-child{min-height:0!important;align-items:center}#tavern-chat .chat-message .ae-nick-ava{width:18px!important;height:18px!important}#tavern-chat .chat-sender,#tavern-chat .chat-time{line-height:18px!important}#tavern-chat .chat-message-text{margin-top:1px!important;line-height:1.3}
.game-tavern>h2,.game-tavern h2:first-child{margin-bottom:6px!important}
[data-ae-mine-lifted] button>div.justify-between{width:100%}[data-ae-mine-lifted] button>div.justify-between>div:first-child{flex:1;min-width:0;text-align:left}
[data-ae-mine-lifted] button>div.justify-between>span{flex:none;white-space:nowrap;min-width:52px;text-align:center}
html:not([data-interface=modern]) [data-ae-mine-lifted] .text-cyan-200{color:#e5c678!important;font-family:Georgia,serif;font-size:14px}
html:not([data-interface=modern]) [data-ae-mine-lifted] .text-xs.text-slate-500{color:#a79f8f!important}
html:not([data-interface=modern]) [data-ae-mine-lifted] button.w-full{padding:10px 12px!important}
html:not([data-interface=modern]) [data-ae-mine-lifted] button.w-full .text-slate-100{color:#efe4cc!important;font-size:13px}
html:not([data-interface=modern]) [data-ae-mine-lifted] button.w-full .text-slate-500{color:#a79f8f!important;font-family:system-ui,sans-serif;font-weight:400;line-height:1.35}
html:not([data-interface=modern]) [data-ae-mine-lifted] button.w-full>div>span{background:#2a2216!important;border-color:#a98951!important;color:#f0d79a!important;font-family:Georgia,serif}
html:not([data-interface=modern]) [data-ae-mine-lifted] button.w-full:hover>div>span{border-color:#e5c678!important}
.ae-exp-extra{display:flex;flex-direction:column;gap:8px;margin-top:10px;padding-top:10px;border-top:1px dashed #e5c67840;font-size:12.5px}
.ae-exp-table{display:flex;flex-direction:column;gap:4px}.ae-exp-row{display:grid;grid-template-columns:34px 1fr auto;gap:2px 8px;align-items:baseline}.ae-exp-row b{color:#facc15}.ae-exp-row small{grid-column:2/4;opacity:.7;font-size:11px}
.ae-exp-loot{display:flex;flex-wrap:wrap;gap:4px;align-items:center}.ae-exp-loot span{font-size:16px}.ae-exp-next{opacity:.65}
.ae-exp-tip{opacity:.75;font-size:11.5px;line-height:1.4}.ae-exp-haul{display:flex;flex-wrap:wrap;gap:4px;align-items:center}
.ae-exp-item{padding:2px 7px;border-radius:999px;border:1px solid #ffffff22;background:#ffffff0a;font-size:11.5px}.ae-exp-item.is-uncommon{border-color:#22c55e77}.ae-exp-item.is-rare{border-color:#38bdf8aa}.ae-exp-item.is-epic{border-color:#a855f7aa}.ae-exp-item.is-legendary{border-color:#f59e0bcc}
.ae-exp-ready{font-weight:700;color:#4ade80;font-size:13.5px}
.ae-exp-done{box-shadow:0 0 0 2px #4ade80aa,0 0 22px #4ade8055!important;animation:aeExpPulse 1.6s ease-in-out infinite}
@keyframes aeExpPulse{50%{box-shadow:0 0 0 2px #4ade80,0 0 30px #4ade8088}}
[data-ae-mine]{display:flex!important;flex-direction:column;gap:var(--ae-mine-gap,12px)}[data-ae-mine]>*{margin-top:0!important;margin-bottom:0!important}
[data-ae-mine-order="0"]{order:0}[data-ae-mine-order="1"]{order:1}[data-ae-mine-order="2"]{order:2}[data-ae-mine-order="3"]{order:3}[data-ae-mine-order="4"]{order:4}[data-ae-mine-order="5"]{order:5}[data-ae-mine-order="6"]{order:6}[data-ae-mine-order="7"]{order:7}[data-ae-mine-order="8"]{order:8}
[data-ae-mine-lifted]{box-shadow:0 0 0 1px #e5c67855,0 0 18px #e5c67822}
.ae-treasury-help{margin:4px 0;font-size:12px}.ae-treasury-help summary{cursor:pointer;opacity:.8;font-size:12px}.ae-treasury-help .ae-sub{margin-top:4px;line-height:1.5;font-size:12px}
.ae-tabs{flex-shrink:0}.ae-hq-panel .ae-body>*,.ae-horde-panel .ae-body>*{flex-shrink:0}
.ae-hq-head{display:flex;gap:10px;align-items:center;margin-bottom:8px}.ae-hq-head b{font-size:16px}.ae-hq-emblem{font-size:34px;width:52px;height:52px;display:grid;place-items:center;border-radius:14px;background:#ffffff10;border:1px solid #e5ce9655}
.ae-hq-bonus{padding:10px 12px;border-radius:12px;border:1px solid #e5ce9655;background:linear-gradient(135deg,#e5ce9618,#ffffff05);margin:8px 0;display:flex;flex-direction:column;gap:6px}.ae-hq-bonus small{opacity:.8;font-size:12px;line-height:1.35}
.ae-hq-pills{display:flex;flex-wrap:wrap;gap:6px}.ae-hq-pills span{padding:3px 9px;border-radius:999px;background:#22c55e22;border:1px solid #22c55e66;color:#bbf7d0;font-size:12px;font-weight:700}
.ae-hq-ic{font-size:24px;width:34px;text-align:center;flex:none}.ae-hq-chest.is-ready{border-color:#facc15aa;box-shadow:0 0 0 1px #facc1544,0 0 18px #facc1522}
.ae-bad{color:#fca5a5}.ae-fort-top{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:6px 0}.ae-fort-top>div{background:#0f1512;border:1px solid #6b563155;border-radius:12px;padding:7px 8px;display:flex;flex-direction:column;min-width:0}
.ae-fort-top small{font-size:10.5px;opacity:.72;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ae-fort-top b{font-size:14px;white-space:nowrap}
.ae-fort-tabs{flex-wrap:wrap}.ae-fort-tabs .ae-tab{flex:1 1 auto;padding-inline:8px}
.ae-fort-b{display:flex;flex-direction:column;gap:6px}.ae-fort-b.is-busy{border-color:#f0cf7a99;box-shadow:0 0 0 1px #f0cf7a33 inset}
.ae-fort-lvl{font-size:11px;padding:1px 7px;border-radius:999px;background:#2a2112;color:#ffe6a8;margin-left:4px;vertical-align:middle}
.ae-fort-pips{display:flex;gap:3px}.ae-fort-pips i{flex:1;height:5px;border-radius:3px;background:#ffffff1a}.ae-fort-pips i.is-on{background:linear-gradient(90deg,#f0cf7a,#c99a3c)}.ae-fort-pips i.is-next{background:#f0cf7a55;animation:ae-fort-pulse 1.4s ease-in-out infinite}
@keyframes ae-fort-pulse{50%{opacity:.35}}.ae-fort-next{align-items:center}.ae-fort-cost{white-space:normal}
.ae-fort-hire{display:flex;flex-direction:column;gap:4px}.ae-card.is-locked{opacity:.6}
.ae-fort-boss{display:flex;flex-direction:column;gap:6px}.ae-fort-boss.is-target{border-color:#f87171aa;box-shadow:0 0 14px #ef444433}.ae-fort-bimg{width:56px;height:56px;object-fit:contain;flex:none;filter:drop-shadow(0 2px 6px #000a)}
.ae-fort-alarm{border-color:#f0cf7a;background:linear-gradient(#2a1d10,#141a17)}.ae-fort-alarm.is-def{border-color:#ef4444;background:linear-gradient(#3a1414,#141a17);animation:ae-fort-pulse 2.4s ease-in-out infinite}
.ae-fort-log{display:flex;gap:8px;padding:6px 2px;border-bottom:1px solid #ffffff12;font-size:13px}.ae-fort-log small{display:block;opacity:.6;font-size:11px}
.ae-fort-entry{margin:6px 0}
.ae-comp{display:flex;flex-direction:column;gap:7px}.ae-comp-gear{display:grid;grid-template-columns:repeat(6,1fr);gap:4px}.ae-comp-slot{aspect-ratio:1;border-radius:9px;border:1px dashed #6b563177;background:#0f1512;display:flex;align-items:center;justify-content:center;padding:0}.ae-comp-slot.is-on{border:1px solid #c99a3c;background:#1d1a12}.ae-comp-slot img{width:80%;height:80%;object-fit:contain}.ae-comp-slot>i{font-style:normal;opacity:.3;font-size:18px;filter:grayscale(1)}.ae-comp-slot>i img{width:20px;height:20px}.ae-wrap{flex-wrap:wrap}
html.ae-apk body{-webkit-tap-highlight-color:transparent;overflow-x:clip}html.ae-apk[data-in-combat] header.game-header,html.ae-apk[data-in-combat] header:first-of-type{position:sticky;top:0;z-index:40}
html:not(.ae-anim-off) .ae-backdrop{animation:ae-fade-in .18s ease-out}html:not(.ae-anim-off) .ae-panel:not(.ae-battle-mode){animation:ae-sheet-up .26s cubic-bezier(.2,.9,.3,1.15)}
@keyframes ae-fade-in{from{opacity:0}}@keyframes ae-sheet-up{from{transform:translateY(28px) scale(.98);opacity:0}}
html:not(.ae-anim-off) .ae-btn,html:not(.ae-anim-off) .ae-tab,html:not(.ae-anim-off) [data-settlement-place]{transition:transform .12s ease,filter .12s ease,box-shadow .2s ease}
html:not(.ae-anim-off) .ae-btn:active:not(:disabled),html:not(.ae-anim-off) .ae-tab:active,html:not(.ae-anim-off) [data-settlement-place]:active{transform:scale(.96);filter:brightness(1.12)}
html:not(.ae-anim-off) .ae-bar>i{transition:width .5s cubic-bezier(.2,.8,.2,1)}html:not(.ae-anim-off) .ae-place-badge{animation:ae-badge-pop .4s cubic-bezier(.3,1.6,.5,1) both}@keyframes ae-badge-pop{from{transform:scale(.4);opacity:0}}
html:not(.ae-anim-off) main>*{animation:ae-fade-in .22s ease-out}
@media (max-width:480px){.ae-backdrop{padding:0 0 env(safe-area-inset-bottom)!important}.ae-panel:not(.ae-battle-mode){max-width:100%!important;border-radius:18px 18px 0 0!important;max-height:92vh!important;border-bottom:0!important}
 .ae-btn{min-height:42px}.ae-tab{min-height:38px}.ae-row>.ae-btn{min-width:44px}.ae-body{-webkit-overflow-scrolling:touch;overscroll-behavior:contain}}
html.ae-apk .ae-btn{min-height:44px}html.ae-apk .ae-backdrop{top:0!important;bottom:auto!important;height:var(--app-visible-height,100dvh)!important;padding:0!important}html.ae-apk .ae-panel:not(.ae-battle-mode){height:var(--app-visible-height,100dvh)!important;max-height:none!important;max-width:none!important;border-radius:0!important;border:0!important}html.ae-apk input,html.ae-apk textarea{font-size:16px}
.ae-assist{display:flex;align-items:center;gap:8px;width:100%;margin:0 0 8px;padding:6px 10px 6px 6px;border-radius:14px;border:1px solid #6b563188;background:linear-gradient(90deg,#1d2420,#141a17);color:#f1ead8;text-align:left;font:13px/1.25 system-ui,sans-serif;opacity:.6}.ae-assist img{width:40px;height:40px;border-radius:10px;object-fit:cover}.ae-assist small{display:block;opacity:.75;font-size:11.5px}.ae-assist-n{font-style:normal;min-width:26px;height:26px;border-radius:50%;display:grid;place-items:center;background:#000a;border:1px solid #f0cf7a88;font-weight:800;color:#ffe6a8}.ae-assist.is-ready{opacity:1;border-color:#f0cf7a;box-shadow:0 0 0 1px #f0cf7a55 inset,0 0 14px #f0cf7a44;animation:ae-assist-glow 1.6s ease-in-out infinite}@keyframes ae-assist-glow{50%{box-shadow:0 0 0 1px #f0cf7a88 inset,0 0 22px #f0cf7a77}}
html[data-in-combat][data-interface=modern] header.game-header{padding-top:calc(4px + var(--app-safe-top,0px))!important;padding-bottom:4px!important}
html[data-in-combat][data-interface=modern] header.game-header :is(.modern-brand,.modern-resources,.modern-appearance){display:none!important}
html[data-in-combat][data-interface=modern] header.game-header .modern-header-inner{gap:0!important}
html[data-in-combat][data-interface=modern] header.game-header .modern-header-inner>.flex{min-height:0!important}
html[data-in-combat][data-interface=modern] header.game-header img{width:34px!important;height:34px!important}
html[data-in-combat][data-interface=modern] header.game-header .modern-header-inner>.flex :is(h1,h2,strong,b){font-size:14px!important;line-height:1.1!important}
html[data-in-combat][data-interface=modern] .modern-reference-nav .reference-nav-items{height:38px!important}
html[data-in-combat][data-interface=modern] .modern-reference-nav .reference-icon{width:19px!important;height:19px!important}
.ae-comp-slot.is-locked{opacity:.45;border-style:dotted}.ae-comp-slot.is-locked small{font-size:10px;color:#cbd5e1}
.ae-comp-wage{display:flex;flex-wrap:wrap;align-items:center;gap:6px;padding:7px 9px;border-radius:12px;background:#0f1512;border:1px solid #6b563155;font-size:13px}.ae-comp-wage small{display:block;opacity:.7;font-size:11px}.ae-comp-wage.is-due{border-color:#f59e0b;background:#2a1d0c}
.ae-assist-med{position:relative;width:48px;height:48px;padding:0;border-radius:50%;border:2px solid #6b5631;background:#0b0f0d;box-shadow:0 2px 10px #000a;opacity:.7;flex:none;margin:4px auto 0;z-index:5}
.ae-assist-med.is-abs{position:absolute;left:8px;top:44px;margin:0}.ae-assist-med img{width:100%;height:100%;border-radius:50%;object-fit:cover}
.ae-assist-med .ae-assist-n{position:absolute;right:-6px;bottom:-4px;min-width:20px;height:20px;font-size:11px}.ae-assist-med small{position:absolute;left:-6px;top:-6px;min-width:18px;height:18px;border-radius:50%;background:#334155;color:#fff;font:700 11px/18px system-ui;text-align:center}.ae-assist-med small.is-warn{background:#dc2626}
.ae-assist-med.is-ready{opacity:1;border-color:#f0cf7a;animation:ae-assist-glow 1.6s ease-in-out infinite}.ae-assist-med.is-threat{border-color:#ef4444;box-shadow:0 0 14px #ef4444aa}
.ae-assist-menu{position:fixed;z-index:60;width:260px;display:flex;flex-direction:column;gap:5px;padding:8px;border-radius:14px;background:#141a17f2;border:1px solid #f0cf7a88;box-shadow:0 10px 30px #000c;animation:ae-sheet-up .18s ease-out}
.ae-assist-head{font:700 12px system-ui;color:#ffe6a8;padding:0 2px 2px}.ae-assist-act{display:flex;flex-direction:column;align-items:flex-start;text-align:left;padding:7px 10px;border-radius:10px;border:1px solid #6b563199;background:#1d2420;color:#f1ead8;font:13px system-ui}
.ae-assist-act small{opacity:.7;font-size:11px}.ae-assist-act.is-hot{border-color:#ef4444;background:#3a1414}.ae-assist-act:active{transform:scale(.97)}
.ae-assist-row{display:flex;align-items:center;gap:6px;margin:0 0 6px;padding:4px 5px;border-radius:12px;border:1px solid #6b563188;background:linear-gradient(90deg,#1d2420,#141a17);color:#f1ead8;font:12px/1.2 system-ui,sans-serif;opacity:.75}
.ae-assist-row>img{width:34px;height:34px;border-radius:9px;object-fit:cover;flex:none}.ae-as-who{flex:1;min-width:0}.ae-as-who b{display:block;font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ae-as-who small{display:block;opacity:.75;font-size:10.5px;white-space:nowrap}
.ae-as-b{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:1px;min-width:52px;height:38px;padding:2px 4px;border-radius:9px;border:1px solid #6b5631;background:#0f1512;color:#ffe6a8;font:600 10.5px system-ui}.ae-as-b i{font-style:normal;font-size:14px;line-height:1}
.ae-as-b:disabled{opacity:.45}.ae-assist-row.is-ready{opacity:1;border-color:#f0cf7a}.ae-assist-row.is-threat{border-color:#ef4444;box-shadow:0 0 12px #ef444466}.ae-as-b.is-hot{border-color:#ef4444;background:#3a1414;animation:ae-assist-glow 1.4s ease-in-out infinite}
.ae-prof-head.has-banner{position:relative;padding:12px;border-radius:14px;overflow:hidden;background:linear-gradient(90deg,#0b0f0dee 0%,#0b0f0dbb 55%,#0b0f0d55 100%),var(--ae-banner) center/cover no-repeat;border:1px solid #f0cf7a66}
.ae-banner-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}.ae-banner-pick{position:relative;height:70px;border-radius:12px;border:2px solid #6b563188;background:#141a17 center/cover no-repeat;display:flex;align-items:flex-end;padding:0;overflow:hidden}
.ae-banner-pick span{width:100%;padding:4px 6px;background:linear-gradient(transparent,#000c);color:#ffe6a8;font:600 11.5px system-ui;text-align:left}.ae-banner-pick.is-on{border-color:#f0cf7a;box-shadow:0 0 12px #f0cf7a66}.ae-banner-pick.is-locked{filter:saturate(.5) brightness(.75)}
.ae-apk-gift{border-color:#f0cf7a!important;background:linear-gradient(135deg,#2a1d10,#141a17)!important}
.ae-app-ico{display:inline-block;margin-left:4px;font-size:.85em;line-height:1;vertical-align:middle;filter:drop-shadow(0 0 3px #4ade8088)}
.ae-nick-flexrow{display:flex!important;flex-direction:row!important;flex-wrap:wrap!important;align-items:center!important;column-gap:6px;row-gap:2px}.ae-nick-flexrow>*{flex-basis:100%}.ae-nick-flexrow>:is(.ae-nick-ava,.ae-clan-tag,.ae-app-ico,[data-ae-uid],.ae-nick-inline){flex-basis:auto;margin-top:0!important;margin-bottom:0!important}.ae-nick-flexrow>.ae-app-ico{margin-left:0}
.ae-rank-ava{width:34px!important;height:34px!important}.ae-rank-ava>:not(.ae-rank-img){display:none!important}.ae-rank-img{width:34px;height:34px;border-radius:50%;object-fit:cover;border:1px solid #a58a4f;box-shadow:0 0 6px #0008}.ae-rank-ava+.ae-nick-flexrow .ae-nick-ava{display:none!important}
.ae-inbox-row.is-link{cursor:pointer}.ae-inbox-go{flex:none;align-self:center;font:700 11.5px system-ui;color:#ffe6a8;padding:4px 8px;border-radius:999px;border:1px solid #6b5631;background:#0f1512;white-space:nowrap}.ae-inbox-row.is-link:active{transform:scale(.98)}
.ae-gem-sockets{position:absolute;left:50%;bottom:2px;transform:translateX(-50%);display:flex;gap:2px;z-index:3;pointer-events:none}.ae-gem-sockets i{width:13px;height:13px;border-radius:50%;border:1px solid #f0cf7a88;background:#0009;display:grid;place-items:center;font-style:normal;font-size:8px;line-height:1}.ae-gem-sockets i.is-on{background:radial-gradient(circle at 35% 30%,#fff6,#7c3aed 60%,#2e1065);border-color:#e9d5ff;box-shadow:0 0 4px #a78bfa}
[data-equipment-slot] .ae-gem-sockets{left:auto;right:4px;bottom:4px;transform:none}.modern-gear-slot{position:relative}.modern-gear-slot>.ae-gem-sockets{left:5px!important;right:auto!important;top:5px!important;bottom:auto!important;transform:none!important}.modern-gear-slot>.ae-gem-sockets i{width:12px;height:12px;font-size:7px}
.ae-gem-sheet{display:flex;flex-direction:column;gap:6px;margin:8px 0;padding:10px;border-radius:12px;background:linear-gradient(135deg,#1c1530,#141a17);border:1px solid #a78bfa88;color:#f1ead8;font:13px/1.3 system-ui,sans-serif}
.ae-gem-line{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:10px;background:#0006}.ae-gem-line small{display:block;opacity:.75;font-size:11.5px}.ae-gem-ic{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;background:radial-gradient(circle at 35% 30%,#fff5,#6d28d9 65%);font-size:15px;flex:none}
.ae-gem-line.is-empty .ae-gem-ic{background:#0008;border:1px dashed #a78bfa88;color:#a78bfa}.ae-gem-line.is-empty{opacity:.8}.ae-gem-val{font-weight:800;color:#c4b5fd;white-space:nowrap}
.ae-gem-mark{font-size:.85em;filter:drop-shadow(0 0 3px #a78bfa)}
.ae-gem-note{display:block;color:#c4b5fd;font-size:11px;font-weight:600}
.ae-doll-wrap{display:flex;flex-direction:column;gap:8px}.ae-doll{display:grid;grid-template-columns:52px 1fr 52px;gap:6px;align-items:stretch}
.ae-doll-col{display:flex;flex-direction:column;gap:5px}.ae-doll-slot{position:relative;width:52px;height:52px;padding:3px;border-radius:10px;border:2px solid #6b5631;background:#0f1512;display:grid;place-items:center}
.ae-doll-slot img{width:40px;height:40px;object-fit:contain}.ae-doll-slot.is-empty{border-style:dashed;opacity:.55}.ae-doll-slot.is-empty small{font-size:9px;color:#cbd5e1;text-align:center;line-height:1.1}
.ae-doll-slot[data-ae-rarity=uncommon]{border-color:#22c55e}.ae-doll-slot[data-ae-rarity=rare]{border-color:#3b82f6}.ae-doll-slot[data-ae-rarity=epic]{border-color:#a855f7}.ae-doll-slot[data-ae-rarity=legendary]{border-color:#f59e0b;box-shadow:0 0 8px #f59e0b66}.ae-doll-slot[data-ae-rarity=mythic],.ae-doll-slot[data-ae-rarity=ancient],.ae-doll-slot[data-ae-rarity=divine]{border-color:#ef4444;box-shadow:0 0 8px #ef444466}
.ae-doll-slot.is-on{outline:2px solid #ffe6a8;outline-offset:1px}.ae-doll-up{position:absolute;top:-4px;left:-4px;font-style:normal;font:800 10px/1 system-ui;padding:2px 3px;border-radius:5px;background:#000c;color:#ffe6a8}
.ae-doll-gems{position:absolute;right:-3px;bottom:-3px;display:flex;gap:1px}.ae-doll-gems b{width:13px;height:13px;border-radius:50%;display:grid;place-items:center;font-size:8px;background:radial-gradient(circle at 35% 30%,#fff6,#7c3aed 65%);border:1px solid #e9d5ff}
.ae-doll-hero{position:relative;border-radius:14px;overflow:hidden;background:linear-gradient(#0b0f0d55,#0b0f0dcc),var(--ae-banner,radial-gradient(circle at 50% 30%,#2a1d10,#0b0f0d)) center/cover;border:1px solid #6b5631;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;min-height:300px}
.ae-doll-hero img{width:100%;max-height:340px;object-fit:contain;object-position:bottom}.ae-doll-hero small{position:absolute;top:6px;left:0;right:0;text-align:center;font:700 11px system-ui;color:#ffe6a8;text-shadow:0 1px 3px #000}
.ae-doll-info{display:flex;flex-direction:column;gap:3px}.ae-doll-hint{text-align:center}
.ae-prof-head{position:relative;border-radius:14px;padding:10px}.ae-prof-head:not(.has-banner).ae-theme-night{background:linear-gradient(135deg,#141a21,#0b0f0d)}.ae-prof-head:not(.has-banner).ae-theme-forest{background:linear-gradient(135deg,#0f2a1a,#0b130e)}.ae-prof-head:not(.has-banner).ae-theme-ember{background:linear-gradient(135deg,#3a1508,#140a06)}.ae-prof-head:not(.has-banner).ae-theme-ice{background:linear-gradient(135deg,#0e2a3a,#0a1218)}.ae-prof-head:not(.has-banner).ae-theme-royal{background:linear-gradient(135deg,#2a1f08,#160f22)}.ae-prof-head:not(.has-banner).ae-theme-blood{background:linear-gradient(135deg,#3a0a12,#120406)}.ae-prof-head:not(.has-banner).ae-theme-abyss{background:radial-gradient(circle at 30% 20%,#2e1065,#05030c)}
.ae-frame-bronze{border:2px solid #b07a45!important}.ae-frame-silver{border:2px solid #cbd5e1!important;box-shadow:0 0 8px #cbd5e155}.ae-frame-gold{border:2px solid #f0cf7a!important;box-shadow:0 0 12px #f0cf7a66}.ae-frame-fire{border:2px solid #f97316!important;box-shadow:0 0 14px #ef4444aa}.ae-frame-frost{border:2px solid #7dd3fc!important;box-shadow:0 0 14px #38bdf8aa}.ae-frame-royal{border:2px solid #c084fc!important;box-shadow:0 0 14px #a855f799}.ae-frame-clan{border:2px solid #22c55e!important}.ae-frame-pocket{border:2px dashed #4ade80!important}.ae-frame-void{border:2px solid #000!important;box-shadow:0 0 0 2px #7c3aed,0 0 18px #7c3aedcc}
.ae-prof-head[class*=ae-frame-] .ae-ava-frame{border-width:3px;border-style:solid;border-color:inherit}
.ae-nc-gold{color:#facc15!important}.ae-nc-crimson{color:#f87171!important}.ae-nc-emerald{color:#4ade80!important}.ae-nc-azure{color:#60a5fa!important}.ae-nc-violet{color:#c084fc!important}.ae-nc-rainbow{background:linear-gradient(90deg,#f87171,#facc15,#4ade80,#60a5fa,#c084fc);-webkit-background-clip:text;background-clip:text;color:transparent!important}
.ae-motto{font:italic 12.5px Georgia,serif;color:#ffe6a8;opacity:.9}.ae-showcase{display:flex;flex-wrap:wrap;gap:4px;margin:3px 0}.ae-showcase span{font-size:11px;padding:2px 7px;border-radius:999px;background:#0008;border:1px solid #f0cf7a66;color:#ffe6a8}
.ae-doll-hero .ae-doll-body{transition:filter .3s}.ae-aura-ember .ae-doll-body{filter:drop-shadow(0 0 10px #f97316) drop-shadow(0 0 22px #ef444477)}.ae-aura-frost .ae-doll-body{filter:drop-shadow(0 0 10px #7dd3fc) drop-shadow(0 0 22px #38bdf877)}.ae-aura-shadow .ae-doll-body{filter:drop-shadow(0 0 12px #000) drop-shadow(0 0 24px #4c1d95)}.ae-aura-holy .ae-doll-body{filter:drop-shadow(0 0 12px #fde68a) drop-shadow(0 0 26px #fbbf24aa)}.ae-aura-void .ae-doll-body{filter:drop-shadow(0 0 14px #7c3aed) drop-shadow(0 0 30px #000)}.ae-aura-royal .ae-doll-body{filter:drop-shadow(0 0 12px #c084fc) drop-shadow(0 0 24px #f0cf7a88)}
html:not(.ae-anim-off) .ae-doll-hero:not(.ae-aura-none) .ae-doll-body{animation:ae-aura-pulse 2.6s ease-in-out infinite}@keyframes ae-aura-pulse{50%{filter:brightness(1.12)}}
.ae-doll-hero:not([style*=--ae-banner]).ae-theme-forest{background:linear-gradient(#0f2a1a,#0b130e)}.ae-doll-hero:not([style*=--ae-banner]).ae-theme-ember{background:linear-gradient(#3a1508,#140a06)}.ae-doll-hero:not([style*=--ae-banner]).ae-theme-ice{background:linear-gradient(#0e2a3a,#0a1218)}.ae-doll-hero:not([style*=--ae-banner]).ae-theme-royal{background:linear-gradient(#2a1f08,#160f22)}.ae-doll-hero:not([style*=--ae-banner]).ae-theme-blood{background:linear-gradient(#3a0a12,#120406)}.ae-doll-hero:not([style*=--ae-banner]).ae-theme-abyss{background:radial-gradient(circle at 50% 30%,#2e1065,#05030c)}
.ae-doll-pet{position:absolute;left:6px;bottom:6px;width:46px;height:46px;border-radius:50%;object-fit:cover;border:2px solid #f0cf7a;background:#0008}.ae-doll-comp{position:absolute;right:6px;bottom:6px;display:flex;flex-direction:column;align-items:center;gap:1px}.ae-doll-comp img{width:46px;height:46px;border-radius:50%;object-fit:cover;border:2px solid #93c5fd}.ae-doll-comp small{font:600 10px system-ui;color:#e0f2fe;text-shadow:0 1px 2px #000}
.ae-look-grid{display:flex;flex-wrap:wrap;gap:6px}.ae-look-opt{display:flex;flex-direction:column;align-items:flex-start;gap:2px;padding:7px 10px;border-radius:10px;border:1px solid #6b563199;background:#141a17;color:#f1ead8;font:12.5px system-ui;text-align:left}.ae-look-opt small{font-size:10.5px;opacity:.7}.ae-look-opt.is-on{border-color:#f0cf7a;box-shadow:0 0 0 1px #f0cf7a inset}.ae-look-opt.is-locked{opacity:.55}
.ae-look-opt .ae-look-sw{display:none}.ae-look-opt[class*=ae-frame-]{border-radius:10px}.ae-look-opt[class*=ae-theme-]:not(.ae-theme-night){color:#fff}.ae-look-opt.ae-theme-forest{background:linear-gradient(135deg,#0f2a1a,#0b130e)}.ae-look-opt.ae-theme-ember{background:linear-gradient(135deg,#3a1508,#140a06)}.ae-look-opt.ae-theme-ice{background:linear-gradient(135deg,#0e2a3a,#0a1218)}.ae-look-opt.ae-theme-royal{background:linear-gradient(135deg,#2a1f08,#160f22)}.ae-look-opt.ae-theme-blood{background:linear-gradient(135deg,#3a0a12,#120406)}.ae-look-opt.ae-theme-abyss{background:radial-gradient(circle at 30% 20%,#2e1065,#05030c)}
.ae-look-opt[class*=ae-aura-]:not(.ae-aura-none) b{text-shadow:0 0 8px currentColor}.ae-look-opt.ae-aura-ember b{color:#fdba74}.ae-look-opt.ae-aura-frost b{color:#bae6fd}.ae-look-opt.ae-aura-shadow b{color:#a78bfa}.ae-look-opt.ae-aura-holy b{color:#fde68a}.ae-look-opt.ae-aura-void b{color:#c4b5fd}.ae-look-opt.ae-aura-royal b{color:#f0abfc}
.ae-look-opt.ae-nc-rainbow{background:#141a17!important;-webkit-background-clip:border-box!important;background-clip:border-box!important;color:#f1ead8!important}.ae-look-opt.ae-nc-rainbow b{background:linear-gradient(90deg,#f87171,#facc15,#4ade80,#60a5fa,#c084fc);-webkit-background-clip:text;background-clip:text;color:transparent}
html:not(.ae-apk) .ae-look-opt{filter:saturate(.6);opacity:.75}
.ae-craft-intro:not(.is-open) p,.ae-craft-intro:not(.is-open) details{display:none!important}.ae-craft-more{display:block;margin-top:6px;padding:4px 0;font-size:12px;color:#fde68a;background:none;border:0;text-align:left}
.ae-craft-list{display:flex!important;flex-direction:column;gap:8px}.ae-craft-list>*{margin:0!important}
.ae-craft-list>[data-ae-craft=ready]{border-color:#22c55e!important;box-shadow:0 0 10px #22c55e44}.ae-craft-list>[data-ae-craft=ready] button:not(:disabled){background:linear-gradient(#22c55e,#15803d)!important;color:#fff!important;border-color:#86efac!important}
.ae-craft-list>[data-ae-craft=almost]{border-color:#f59e0b88!important}.ae-craft-list>[data-ae-craft=far]{opacity:.8}
.ae-craft-sum{display:flex;flex-direction:column;gap:3px;padding:9px 11px;margin:6px 0 8px;border-radius:12px;border:1px solid #f0cf7a55;background:#f0cf7a12}.ae-craft-sum>div{display:flex;flex-wrap:wrap;gap:4px 14px;font-size:13px}.ae-craft-sum small{font-size:11.5px;opacity:.8}
.ae-forge-box{display:flex;flex-direction:column;gap:8px;margin:6px 0 10px}.ae-forge-how{display:flex;flex-direction:column;gap:2px;padding:9px 11px;border-radius:12px;border:1px solid #f0cf7a55;background:#f0cf7a12;font-size:12px}.ae-forge-how b{font-size:13px;color:#ffe6a8;margin-bottom:2px}
.ae-forge-how span::before{content:'• ';opacity:.6}.ae-forge-tiles{display:grid;grid-template-columns:repeat(4,1fr);gap:6px}
.ae-forge-tile{position:relative;display:flex;flex-direction:column;align-items:center;gap:2px;padding:6px 4px 5px;border-radius:12px;border:2px solid #6b5631;background:#0f1512;color:inherit;min-width:0}
.ae-forge-tile img{width:42px;height:42px;object-fit:contain}.ae-forge-tile small{font-size:9.5px;line-height:1.15;opacity:.8;max-width:100%;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ae-forge-tile em{position:absolute;top:-6px;right:-4px;font:800 8.5px/1 system-ui;font-style:normal;padding:2px 4px;border-radius:5px;background:#15803d;color:#ecfdf5}
.ae-forge-tile.is-on{box-shadow:0 0 0 2px #f0cf7a,0 0 12px #f0cf7a66}.ae-forge-tile[data-ae-rarity=uncommon]{border-color:#22c55e}.ae-forge-tile[data-ae-rarity=rare]{border-color:#3b82f6}.ae-forge-tile[data-ae-rarity=epic]{border-color:#a855f7}.ae-forge-tile[data-ae-rarity=legendary]{border-color:#f59e0b}
.ae-forge-tip{font-size:12px;color:#86efac}html[data-interface=fantasy] .ae-forge-tile{background:#1b150dcc}
.ae-doll-asc{position:absolute;top:-4px;right:-4px;font:800 9.5px/1 system-ui;font-style:normal;padding:2px 3px;border-radius:5px;background:#3b1a5ae6;color:#f0abfc;border:1px solid #c084fc88}
.ae-doll-rar{position:absolute;bottom:-5px;left:50%;transform:translateX(-50%);font:800 8px/1 system-ui;font-style:normal;padding:1px 4px;border-radius:4px;background:#000d;color:var(--ae-r,#cbd5e1);text-transform:uppercase;letter-spacing:.03em;white-space:nowrap}
.ae-doll-rar[data-ae-rarity=common]{--ae-r:#cbd5e1}.ae-doll-rar[data-ae-rarity=uncommon],.ae-doll-tag-r[data-ae-rarity=uncommon]{--ae-r:#4ade80}.ae-doll-rar[data-ae-rarity=rare],.ae-doll-tag-r[data-ae-rarity=rare]{--ae-r:#60a5fa}.ae-doll-rar[data-ae-rarity=epic],.ae-doll-tag-r[data-ae-rarity=epic]{--ae-r:#c084fc}
.ae-doll-rar[data-ae-rarity=legendary],.ae-doll-tag-r[data-ae-rarity=legendary]{--ae-r:#fbbf24}.ae-doll-rar:is([data-ae-rarity=mythic],[data-ae-rarity=ancient],[data-ae-rarity=divine]),.ae-doll-tag-r:is([data-ae-rarity=mythic],[data-ae-rarity=ancient],[data-ae-rarity=divine]){--ae-r:#f87171}
.ae-doll-tags{display:flex;flex-wrap:wrap;gap:4px;margin:4px 0}.ae-doll-tags span{font:700 11px system-ui;padding:2px 7px;border-radius:999px;background:#ffffff12;border:1px solid #ffffff22}
.ae-doll-tag-r{color:var(--ae-r,#e5e7eb);border-color:var(--ae-r,#ffffff22)!important}.ae-doll-tags .is-asc{color:#f0abfc;border-color:#c084fc88}
.ae-ui-ico{display:inline-grid;place-items:center}.ae-ui-ico img{width:1.55em;height:1.55em;object-fit:contain;filter:drop-shadow(0 1px 2px #000a)}.ae-entry-icon.ae-ui-ico img{width:30px;height:30px}
.ae-clan-tile-ic.ae-ui-ico img{width:26px;height:26px}.ae-hq-ic.ae-ui-ico img{width:30px;height:30px}.ae-chat-fab>span.ae-ui-ico img{width:32px;height:32px}
.ae-wild-regions{display:grid;grid-template-columns:repeat(3,1fr);gap:5px;margin:8px 0 4px}.ae-wild-reg{position:relative;display:flex;flex-direction:column;justify-content:flex-end;min-height:64px;padding:5px;border-radius:10px;border:1px solid #ffffff2a;color:#fff;text-align:left;background:linear-gradient(transparent 20%,#000d),var(--ae-reg) center/170% no-repeat #111;overflow:hidden}
.ae-wild-reg b{font-size:11px;line-height:1.15;text-shadow:0 1px 2px #000}.ae-wild-reg small{font-size:10px;color:#fde68a}.ae-wild-reg.is-going{border-color:#60a5fa;box-shadow:0 0 8px #60a5fa66}.ae-wild-reg:disabled:not(.is-going){opacity:.55}
.ae-wild-res{margin-top:3px}.ae-wild-boss.is-locked{opacity:.55}.ae-wild-boss.is-found{border-color:#ef444488!important;box-shadow:0 0 12px #ef444433}
.ae-wild-img{width:64px;height:64px;object-fit:contain;flex:0 0 64px;filter:drop-shadow(0 2px 4px #000)}.ae-wild-boss b small{font-weight:500;opacity:.7}
.ae-wild-me{font-size:12px;margin:5px 0;color:#fde68a}.ae-wild-top{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px}.ae-wild-top span{font-size:11px;padding:1px 7px;border-radius:999px;background:#ffffff12}.ae-wild-top span.is-me{background:#f0cf7a33;color:#ffe6a8}
.ae-wild-comp{display:flex;flex-wrap:wrap;gap:4px;margin-bottom:6px}.ae-chip{padding:4px 10px;border-radius:999px;border:1px solid #ffffff2a;background:#0003;color:inherit;font-size:12px}.ae-chip.is-on{border-color:#f0cf7a;background:#f0cf7a26;color:#ffe6a8}
.ae-wild-reward{border-color:#4ade80aa!important;box-shadow:0 0 14px #4ade8044!important}
.ae-clan-card .grid-cols-3{gap:6px!important;margin-top:8px!important}.ae-clan-card .grid-cols-3>div{padding:5px 4px!important;min-height:0!important}.ae-clan-card .grid-cols-3>div svg{width:13px!important;height:13px!important}
.ae-clan-card .ae-clan-tiles{grid-template-columns:repeat(3,1fr);margin:8px 0 6px}.ae-clan-card .ae-clan-tile{min-height:0;padding:7px 8px;align-items:center;text-align:center}.ae-clan-card .ae-clan-tile small{display:none}
.ae-clan-card .ae-clan-tile[data-k="bonus"] small{display:block;font-size:9.5px;color:#86efac;opacity:1}.ae-clan-card .ae-clan-tile b{font-size:12px}
.ae-clan-tile-hq{grid-column:1/-1;margin:0!important;min-height:44px}
.ae-clan-card .ae-clan-invite{margin-top:2px}.ae-clan-card .ae-clan-invite .ae-btn{min-height:36px;font-size:12.5px;padding:6px 8px}
.ae-clan-card>button:last-child{margin-top:6px!important;padding:5px!important;font-size:11.5px;opacity:.8}
.ae-fold{padding-top:10px!important;padding-bottom:10px!important}.ae-fold:not(.is-open)>:not(.ae-fold-head){display:none!important}
.ae-fold-head{display:flex!important;flex-wrap:wrap;align-items:center;gap:4px 8px;cursor:pointer}.ae-fold-head h3{margin:0!important}
.ae-fold-sum{flex:1;min-width:0;font-size:11px;opacity:.75;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ae-fold-chev{margin-left:auto;font-size:14px;opacity:.8;order:5}
.ae-fold.is-open .ae-fold-head{margin-bottom:8px}.ae-fold:not(.is-open) .ae-fold-head :is(p,.ae-proj-note){display:none!important}.ae-clan-card .rpg-button-danger{min-height:32px!important;margin-top:6px!important;font-size:12px!important;opacity:.85}.ae-fold-head>div{display:flex;flex-wrap:wrap;align-items:center;gap:4px 8px;flex:1;min-width:0}.ae-fold-head>span:not(.ae-fold-chev){order:3}
.ae-clan-tiles{display:grid;grid-template-columns:1fr 1fr;gap:6px;margin:6px 0 8px}.ae-clan-tile{display:flex;flex-direction:column;align-items:flex-start;gap:1px;padding:8px 10px;border-radius:12px;border:1px solid #f0cf7a55;background:#0003;color:inherit;text-align:left;min-height:62px}
.ae-clan-tile-ic{font-size:18px;line-height:1.1}.ae-clan-tile b{font-size:13px}.ae-clan-tile small{font-size:10.5px;opacity:.8;line-height:1.25}
html[data-interface=fantasy] .ae-clan-tile{background:#1b150dcc;color:#f3e6c8}.ae-proj-note{margin:2px 0 6px;font-size:11.5px}.ae-proj-note a{color:#fde68a;text-decoration:underline}
.ae-coll-set{margin-bottom:6px;border-radius:12px;border:1px solid #ffffff1f;background:#0002;padding:4px 6px}.ae-coll-set summary{cursor:pointer;padding:6px 4px;font-size:13px}.ae-coll-set summary small{opacity:.75}.ae-coll-row.is-other{opacity:.35}
.ae-coll-head{display:flex;align-items:baseline;gap:6px;flex-wrap:wrap;margin-bottom:6px}.ae-coll-head b{font:800 22px Georgia,serif;color:#ffe6a8}.ae-coll-head .ae-bar{flex-basis:100%}
.ae-coll-row{display:flex;align-items:center;gap:8px;padding:7px 9px;margin-bottom:5px;border-radius:10px;background:#0003;border:1px solid #ffffff18;opacity:.6}
.ae-coll-row.is-got{opacity:1;border-color:#f0cf7a55;background:#f0cf7a10}.ae-coll-n{font:700 10.5px system-ui;opacity:.6;min-width:30px}.ae-coll-ic{font-size:22px;width:40px;text-align:center}.ae-coll-ic img{width:40px;height:40px;object-fit:contain;filter:drop-shadow(0 1px 2px #000)}
.ae-coll-row b{font-size:13px}.ae-coll-row small{display:block;font-size:11px;opacity:.8}.ae-coll-lore{font-style:italic;opacity:.7!important}
.ae-coll-row.is-got.r-legendary b{color:#fbbf24}.ae-coll-row.is-got.r-epic b{color:#c084fc}.ae-coll-row.is-got.r-rare b{color:#60a5fa}.ae-coll-row.is-got.r-uncommon b{color:#4ade80}
.ae-par-chip{display:inline-flex;align-items:center;margin-left:5px;padding:0 6px;height:16px;border-radius:999px;font:800 10px/16px system-ui;color:#e9d5ff;background:#3b1a5acc;border:1px solid #c084fc99;vertical-align:middle;cursor:pointer;white-space:nowrap}
.ae-par-card{display:flex;align-items:center;gap:10px;width:100%;margin:8px 0;padding:9px 11px;border-radius:12px;border:1px solid #c084fc88;background:linear-gradient(135deg,#2a1240e6,#120a1ce6);color:#f3e8ff;text-align:left}
.ae-par-card b{font:700 13.5px Georgia,serif;color:#e9d5ff}.ae-par-card b small{font:500 10.5px system-ui;opacity:.75}.ae-par-card>span>small{display:block;font:11px system-ui;opacity:.85;margin-top:3px}.ae-par-ic{font-size:26px;color:#d8b4fe;text-shadow:0 0 10px #a855f7}
.ae-par-card .ae-league-bar i{background:linear-gradient(90deg,#c084fc,#7c3aed)}
.ae-src-card{display:flex;flex-direction:column;gap:6px}.ae-src-stats{display:flex;flex-wrap:wrap;gap:4px 12px;font-size:12.5px}.ae-src-who{display:flex;flex-wrap:wrap;gap:4px}.ae-src-who span{font-size:11px;padding:2px 7px;border-radius:999px;background:#ffffff12;border:1px solid #ffffff22}.ae-src-who span.is-new{border-color:#4ade8088;color:#86efac}
.ae-inv-search{gap:6px;margin-bottom:8px}.ae-inv-search .ae-inv-q{flex:1;min-width:0}
.ae-land-nocit{border-color:#f0cf7a88!important;text-align:center;margin-bottom:8px}.ae-land-nocit b{font-size:15px;color:#ffe6a8}
.ae-land-prot{max-width:120px;text-align:right;font-size:11px;line-height:1.25;opacity:.85}
.ae-land-entry{display:flex;align-items:center;gap:12px;width:100%;margin:8px 0;padding:10px;border-radius:14px;border:1px solid #f0cf7a88;background:linear-gradient(120deg,#3a2a12f0,#14100af0);color:#f3e6c8;text-align:left;box-shadow:0 0 14px #f0cf7a22}
.ae-land-entry img{width:62px;height:62px;border-radius:10px;object-fit:cover;object-position:center;clip-path:inset(0 round 10px);transform:scale(1.4);border:1px solid #f0cf7a66}.ae-land-entry b{font:700 15px Georgia,serif;color:#ffe6a8}.ae-land-entry small{display:block;font-size:12px;opacity:.85;margin-top:2px}
.ae-land-sum{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin-bottom:8px}.ae-land-sum>div{padding:8px;border-radius:12px;background:#0003;border:1px solid #ffffff1f;text-align:center}
.ae-land-sum small{display:block;font-size:10.5px;opacity:.75}.ae-land-sum b{font-size:13px}
.ae-land-help{margin:0 0 8px;padding:6px 10px;border-radius:10px;background:#0002;border:1px dashed #ffffff26;font-size:12.5px}.ae-land-help summary{cursor:pointer;font-weight:700}.ae-land-help p{margin:6px 0}
.ae-land{display:flex;align-items:center;gap:10px;padding:9px;margin-bottom:8px;border-radius:14px;border:1px solid #ffffff22;background:#00000038;cursor:pointer}
.ae-land.is-mine{border-color:#4ade8077;background:linear-gradient(120deg,#14532d33,#0003)}
.ae-land-pic{position:relative;flex:0 0 64px;width:64px;height:64px;border-radius:12px;overflow:hidden;border:1px solid #ffffff33}.ae-land-pic img{width:100%;height:100%;object-fit:cover;transform:scale(1.45)}
.ae-land-pic em{position:absolute;left:3px;top:3px;font:800 10px/1 Georgia,serif;font-style:normal;padding:2px 5px;border-radius:6px;background:#000c;color:#ffe6a8;border:1px solid #f0cf7a88}
.ae-land-mid{min-width:0;display:flex;flex-direction:column;gap:3px}.ae-land-title{display:flex;align-items:center;gap:6px;flex-wrap:wrap}.ae-land-title b{font-size:14px}
.ae-land-owner{font:700 10.5px system-ui;padding:1px 7px;border-radius:999px;background:#0006;border:1px solid #ffffff33;white-space:nowrap}.ae-land-owner.is-mine{color:#86efac;border-color:#4ade8088}.ae-land-owner.is-foe{color:#fca5a5;border-color:#ef444488}.ae-land-owner.is-free{color:#e5e7eb}
.ae-land-inc{font-size:11.5px;color:#fde68a}.ae-bar.is-good i{background:linear-gradient(90deg,#22c55e,#15803d)}
.ae-land-back{margin-bottom:8px}.ae-land-hero{height:150px;border-radius:14px;background:center 45%/165% auto no-repeat;background-color:#111;display:flex;align-items:flex-end;overflow:hidden;margin-bottom:8px;border:1px solid #f0cf7a66}
.ae-land-hero>div{width:100%;padding:10px 12px;background:linear-gradient(transparent,#000d 45%);color:#fff}.ae-land-hero small{font:700 11px system-ui;letter-spacing:.05em;color:#fde68a;text-transform:uppercase}.ae-land-hero b{display:block;font:700 19px Georgia,serif;margin:2px 0 4px}.ae-land-hero div div{display:flex;gap:6px;flex-wrap:wrap}
.ae-land-facts{display:grid;grid-template-columns:repeat(3,1fr);gap:6px;margin:8px 0}.ae-land-facts>div{padding:8px;border-radius:10px;background:#0003;text-align:center}.ae-land-facts small{display:block;font-size:10.5px;opacity:.75}.ae-land-facts b{font-size:12.5px}
.ae-land-specs{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.ae-land-spec{display:flex;flex-direction:column;align-items:center;gap:3px;padding:8px 6px;border-radius:12px;border:1px solid #ffffff26;background:#0003;color:inherit;text-align:center}
.ae-land-spec img{width:42px;height:42px;object-fit:contain}.ae-land-spec b{font-size:12px}.ae-land-spec small{font-size:10.5px;opacity:.8;line-height:1.25}.ae-land-spec em{font-style:normal;font-size:11px;font-weight:700;color:#fde68a}
.ae-land-spec.is-on{border-color:#f0cf7a;background:#f0cf7a22;box-shadow:0 0 10px #f0cf7a33}.ae-land-pips{display:flex;gap:2px}.ae-land-pips i{width:9px;height:5px;border-radius:2px;background:#ffffff26}.ae-land-pips i.is-on{background:#f0cf7a}
.ae-land-unit{display:flex;align-items:center;gap:8px;padding:7px;margin-bottom:6px;border-radius:12px;background:#0003;border:1px solid #ffffff1f}.ae-land-unit img{width:46px;height:46px;border-radius:10px;object-fit:cover}
.ae-land-unit b{font-size:13px}.ae-land-unit small{display:block;font-size:11px;opacity:.8}.ae-land-n{color:#fde68a}.ae-land-unit.is-locked{opacity:.55}
.ae-land-hire{display:flex;gap:4px}.ae-land-hire .ae-btn{display:flex;flex-direction:column;align-items:center;min-width:58px;padding:4px 6px;line-height:1.15}.ae-land-hire small{font-size:9.5px;opacity:.85}
.ae-land-gov{display:flex;align-items:center;gap:10px;width:100%;padding:8px;margin-bottom:6px;border-radius:12px;background:#0003;border:1px solid #ffffff26;color:inherit;text-align:left}.ae-land-gov img{width:48px;height:48px;border-radius:50%;object-fit:cover;border:2px solid #f0cf7a88}
.ae-land-gov b{font-size:13px}.ae-land-gov small{display:block;font-size:11px;opacity:.8}.ae-land-gov.is-empty{border-style:dashed}.ae-land-empty{text-align:center}
html[data-interface=fantasy] .ae-land:not(.is-mine),html[data-interface=fantasy] .ae-land-sum>div,html[data-interface=fantasy] .ae-land-unit,html[data-interface=fantasy] .ae-land-gov,html[data-interface=fantasy] .ae-land-spec,html[data-interface=fantasy] .ae-land-facts>div{background:#1b150dcc}
.ae-league{display:flex;align-items:center;gap:10px;width:100%;margin-top:10px;padding:9px 11px;border-radius:12px;border:1px solid #f0cf7a66;background:linear-gradient(135deg,#2a2112e6,#15120ce6);color:#f3e6c8;text-align:left}
.ae-league b{font:700 13px Georgia,serif;color:#ffe6a8}.ae-league small{display:block;font:11px system-ui;color:#d8c9aa;margin-top:3px}.ae-league-ic{font-size:26px;line-height:1}
.ae-league-bar{display:block;height:6px;margin-top:5px;border-radius:4px;background:#0008;overflow:hidden}.ae-league-bar i{display:block;height:100%;background:linear-gradient(90deg,#f0cf7a,#d97706)}
.ae-league-list{display:flex;flex-direction:column;gap:6px;margin:8px 0 12px}.ae-league-row{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:10px;background:#0003;border:1px solid #ffffff1f}
.ae-league-row b small{font-weight:500;opacity:.7}.ae-league-row small{display:block;font-size:11.5px;opacity:.85}.ae-league-row em{font-style:normal;font-size:11.5px;white-space:nowrap}.ae-league-row.is-cur{border-color:#f0cf7aaa;background:#f0cf7a1a}.ae-league-row.is-locked{opacity:.55}
html[data-interface=fantasy] .selection-trigger:is(.bestiary-panel,.leather-panel,[class*="bg-[#1"],[class*="bg-slate-9"]){color:#eadcbe!important}html[data-interface=fantasy] .selection-trigger:is(.bestiary-panel,.leather-panel,[class*="bg-[#1"],[class*="bg-slate-9"]) .selection-chevron{color:#d6b46a!important}
html[data-interface=fantasy] .codex-paper :is([class*="bg-[#111416]"],[class*="bg-[#101315]"]){background:#efe2c4!important;border-color:#b89a63!important;box-shadow:inset 0 1px 0 #fff6,0 1px 2px #0002}
html[data-interface=fantasy] .codex-paper [class*="bg-[#111416]"] > :first-child{color:#7a4a12!important}html[data-interface=fantasy] .codex-paper [class*="bg-[#111416]"] p{color:#4a3a26!important}
html[data-interface=fantasy] .codex-paper [class*="bg-[#101315]"] *{color:#3b2a18!important}html[data-interface=fantasy] .codex-paper [class*="bg-[#101315]"] :is(small,span:first-child,[class*=uppercase]){color:#7a5b33!important}
.ae-src-pop{position:fixed;z-index:200;padding:7px 9px;border-radius:10px;background:#111827f2;border:1px solid #f0cf7a88;color:#f1ead8;font:12px/1.4 system-ui;box-shadow:0 6px 18px #000a;display:flex;flex-direction:column;gap:2px}.ae-src-pop b{font-size:12.5px;color:#ffe6a8}.ae-src-pop b small{font-weight:500;color:#fca5a5}
.ae-src-chip{cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px}
.ae-src-list{margin:6px 0 10px;padding:0;list-style:none;display:flex;flex-direction:column;gap:6px}.ae-src-list li{padding:8px 10px;border-radius:10px;background:#0003;border:1px solid #ffffff1f;font-size:13px;line-height:1.35}
.ae-bag-tools{display:flex;flex-direction:column;gap:8px;margin:10px 0}.ae-bag-tools-h{font:700 12px system-ui;opacity:.75;padding:0 2px}
html[data-interface="fantasy"] .inventory-book .rpg-button-primary.inventory-ink,html[data-interface="fantasy"] .inventory-book .rpg-button-primary .inventory-ink{color:#f6e7c4!important;text-shadow:0 1px 2px #000a}
.ae-prem-chip{display:inline-flex;align-items:center;margin-left:6px;padding:0 6px;height:16px;border-radius:999px;font:800 10px/16px system-ui;color:#fde68a;background:#3a2a0acc;border:1px solid #f0cf7a88;white-space:nowrap;vertical-align:middle;cursor:pointer}.ae-prem-chip.is-low{color:#fecaca;border-color:#ef4444aa;background:#450a0acc}.ae-prem-line{display:flex;flex-direction:column;gap:2px;border-color:#f0cf7a88!important}.ae-title-row.is-secret{border-color:#a78bfa88!important;background:linear-gradient(90deg,#2e106533,transparent)}
html.ae-dizzy main{animation:ae-dizzy 4.5s ease-in-out infinite;transform-origin:50% 40%}@keyframes ae-dizzy{0%,100%{transform:rotate(0) translateX(0);filter:blur(0)}25%{transform:rotate(.8deg) translateX(3px);filter:blur(.6px)}50%{transform:rotate(-.6deg) translateX(-3px);filter:blur(1.1px) hue-rotate(8deg)}75%{transform:rotate(.5deg) translateX(2px);filter:blur(.4px)}}html.ae-anim-off.ae-dizzy main{animation:none;filter:blur(.6px)}
.ae-cloud{position:fixed;inset:0;z-index:100000;background:#000c;display:flex;align-items:center;justify-content:center;padding:18px}.ae-cloud-card{width:min(420px,100%);background:#141a17;border:1px solid #f0cf7a88;border-radius:16px;padding:18px;display:flex;flex-direction:column;gap:10px;align-items:center;text-align:center;color:#f1ead8}.ae-cloud-card h2{margin:0;font:800 19px Georgia,serif;color:#ffe6a8}.ae-cloud-card p{margin:0;font-size:13px;opacity:.85}.ae-cloud-pick .ae-btn{display:flex;flex-direction:column;gap:2px;padding:12px}.ae-cloud-pick small{font-size:11px;opacity:.75}.ae-cloud-spin{width:34px;height:34px;border-radius:50%;border:3px solid #f0cf7a44;border-top-color:#f0cf7a;animation:ae-spin 1s linear infinite}@keyframes ae-spin{to{transform:rotate(360deg)}}
.ae-sc-fig.glow-void .ae-sc-body{filter:drop-shadow(0 0 14px #7c3aed) drop-shadow(0 0 30px #4c1d95) hue-rotate(20deg)}.ae-sc-fig.glow-gold .ae-sc-body{filter:drop-shadow(0 0 14px #fbbf24) drop-shadow(0 0 28px #f59e0b88)}.ae-sc-fig.glow-fire .ae-sc-body{filter:drop-shadow(0 0 12px #f97316) drop-shadow(0 0 26px #ef444488)}.ae-sc-fig.glow-echo .ae-sc-body{filter:drop-shadow(0 0 12px #93c5fd) grayscale(.5) brightness(1.15);opacity:.82}
.ae-asc-pick{outline:2px solid #f0cf7a;outline-offset:3px;border-radius:12px;animation:ae-asc-pulse 1.4s ease-in-out infinite}@keyframes ae-asc-pulse{50%{outline-color:#f0cf7a33}}.ae-asc-need{font-size:14px!important;font-weight:800;color:#fde68a!important}.ae-asc-need::before{content:'👆 '}
.ae-chat-fab{position:fixed;right:12px;bottom:calc(84px + env(safe-area-inset-bottom));z-index:60;width:50px;height:50px;border-radius:50%;border:2px solid #f0cf7a;background:radial-gradient(circle at 35% 30%,#3a2c16,#141a17);box-shadow:0 4px 14px #000a,0 0 12px #f0cf7a44;display:grid;place-items:center;font-size:23px;cursor:pointer}.ae-chat-fab[hidden]{display:none}.ae-chat-fab:active{transform:scale(.92)}
#tavern-chat .chat-message>div:first-child{justify-content:flex-start!important;gap:6px!important;flex-wrap:nowrap}#tavern-chat .chat-message .chat-time{margin-left:auto;flex:none}#tavern-chat .chat-sender{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ae-chat-lvl{flex:none;font-size:10px;line-height:15px;padding:0 5px;border-radius:8px;background:#ffffff12;color:#cbd5e1;border:1px solid #ffffff1f;white-space:nowrap;font-weight:600}
#tavern-chat .chat-message-text{font-size:13.5px!important;line-height:1.35!important;color:#e5e7eb;white-space:pre-wrap}#tavern-chat .chat-sender{font-size:12px!important}#tavern-chat .chat-time{font-size:10px!important}
#tavern-chat .chat-message{cursor:pointer;position:relative;-webkit-tap-highlight-color:transparent}#tavern-chat .chat-message:active{filter:brightness(1.15)}
#tavern-chat .chat-message[data-ae-day]{margin-top:28px!important}#tavern-chat .chat-message[data-ae-day]::before{content:attr(data-ae-day);position:absolute;left:50%;top:-23px;transform:translateX(-50%);font-size:10.5px;line-height:16px;padding:1px 10px;border-radius:9px;background:#0b0f14e6;border:1px solid #ffffff22;color:#cbd5e1;white-space:nowrap;pointer-events:none}
.ae-chat-quote{margin:3px 0 2px;padding:3px 8px;border-left:3px solid #f0cf7a;border-radius:6px;background:#ffffff0d;font-size:11.5px;line-height:1.25;cursor:pointer;overflow:hidden}.ae-chat-quote b{display:block;color:#f0cf7a;font-size:11px}.ae-chat-quote span{display:block;color:#cbd5e1;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
html[data-interface=modern] .ae-chat-quote{border-left-color:#38bdf8}html[data-interface=modern] .ae-chat-quote b{color:#7dd3fc}
#tavern-chat .chat-message.ae-mention{border-color:#f0cf7a!important;box-shadow:0 0 0 1px #f0cf7a55,0 0 12px #f0cf7a33;background:#3a2c1655!important}
#tavern-chat .chat-message.is-del .chat-message-text{font-style:italic;opacity:.55}#tavern-chat .chat-message.is-del{cursor:default}
#tavern-chat .chat-message[data-ae-gone] .chat-message-text{font-size:0!important}#tavern-chat .chat-message[data-ae-gone] .chat-message-text::after{content:'· сообщение удалено ·';font-size:12px;font-style:italic;opacity:.55}#tavern-chat .chat-message[data-ae-gone] .ae-chat-quote{display:none}
#tavern-chat .chat-message.ae-flash{animation:ae-chat-flash 1.4s}@keyframes ae-chat-flash{30%{box-shadow:0 0 0 2px #f0cf7a,0 0 18px #f0cf7a88}}
.ae-chat-float{position:relative;height:0;margin-top:-12px;z-index:6;flex:none}
.ae-chat-replybar{position:absolute;left:0;right:0;bottom:-11px;display:flex;align-items:center;gap:6px;padding:5px 8px;border-radius:10px 10px 0 0;background:#141a17f5;border:1px solid #f0cf7a66;border-bottom:0;font-size:12px;z-index:2;min-width:0}.ae-chat-replybar>span{min-width:0}.ae-chat-replybar small{display:block;opacity:.75;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ae-chat-replybar b{color:#f0cf7a;margin-left:2px}
.ae-chat-replybar button{flex:none;width:28px!important;height:28px!important;min-width:0!important;min-height:0!important;padding:0!important;border-radius:50%;border:1px solid #ffffff33;background:#0006;color:#fff;font-size:16px;line-height:1;cursor:pointer}
html[data-interface=modern] .ae-chat-replybar{background:#0f172af5;border-color:#38bdf866}html[data-interface=modern] .ae-chat-replybar b{color:#7dd3fc}
.ae-chat-newpill{position:absolute;left:50%;transform:translateX(-50%);bottom:10px;z-index:3;padding:6px 14px;border-radius:16px;border:1px solid #f0cf7a;background:#3a2c16f0;color:#ffe9b0;font-size:12px;font-weight:700;box-shadow:0 4px 12px #000a;white-space:nowrap;cursor:pointer}.ae-has-reply .ae-chat-newpill{bottom:58px}
.ae-chat-fab-n{position:absolute;top:-5px;right:-5px;min-width:20px;height:20px;padding:0 5px;border-radius:10px;background:#dc2626;color:#fff;font:700 11px/16px system-ui,sans-serif;text-align:center;border:2px solid #141a17;box-sizing:border-box}
.ae-chat-preview{padding:8px 10px;border-radius:10px;background:#ffffff0d;margin-bottom:4px}.ae-chat-preview p{margin:4px 0 0;font-size:13px;white-space:pre-wrap;word-break:break-word}.ae-chat-menu .ae-btn{margin-top:6px}.ae-chat-menu .ae-btn.ae-danger{border-color:#ef444488!important;color:#fca5a5!important}
.ae-fx{position:absolute;z-index:6;pointer-events:none}
.ae-fx-slash{width:150px;height:150px;margin:-75px 0 0 -75px;border-radius:50%;border-top:7px solid var(--c);border-right:3px solid transparent;filter:drop-shadow(0 0 8px var(--c)) drop-shadow(0 0 2px #fff);transform:rotate(var(--rot)) scale(.5);opacity:0;animation:ae-slash .42s ease-out forwards}
@keyframes ae-slash{0%{opacity:0;transform:rotate(calc(var(--rot) - 70deg)) scale(.55)}25%{opacity:1}100%{opacity:0;transform:rotate(calc(var(--rot) + 60deg)) scale(1.05)}}
.ae-fx-claw{width:110px;height:110px;margin:-55px 0 0 -55px;background:repeating-linear-gradient(115deg,transparent 0 22px,var(--c) 22px 27px,transparent 27px 40px);filter:drop-shadow(0 0 6px var(--c));clip-path:polygon(10% 0,100% 0,90% 100%,0 100%);opacity:0;animation:ae-claw .45s ease-out forwards}
@keyframes ae-claw{0%{opacity:0;transform:translate(-30px,-30px) scale(.6)}30%{opacity:1}100%{opacity:0;transform:translate(18px,18px) scale(1.1)}}
.ae-fx-arrow{width:54px;height:4px;margin:-2px 0 0 -27px;border-radius:2px;background:linear-gradient(90deg,transparent,#8b6b3e 25%,var(--c));transform:rotate(var(--ang));animation:ae-fly .3s linear forwards}
.ae-fx-arrow::after{content:'';position:absolute;right:-9px;top:-5px;border:7px solid transparent;border-left:11px solid #e5e7eb;border-right:0}.ae-fx-arrow::before{content:'';position:absolute;left:0;top:-4px;width:12px;height:12px;background:linear-gradient(#f87171,#7f1d1d);clip-path:polygon(0 0,100% 50%,0 100%,30% 50%)}
.ae-fx-orb{width:30px;height:30px;margin:-15px 0 0 -15px;border-radius:50%;background:radial-gradient(circle at 40% 40%,#fff,var(--c) 45%,transparent 72%);box-shadow:0 0 18px 6px var(--c);animation:ae-fly .44s ease-in forwards}
@keyframes ae-fly{from{transform:translate(0,0) rotate(var(--ang,0deg))}to{transform:translate(var(--dx),var(--dy)) rotate(var(--ang,0deg))}}
.ae-fx-hit{width:90px;height:90px;margin:-45px 0 0 -45px;border-radius:50%;background:radial-gradient(circle,#fff 0,#fff8 22%,transparent 62%);animation:ae-pop .4s ease-out forwards}
.ae-fx-burst{width:130px;height:130px;margin:-65px 0 0 -65px;border-radius:50%;border:4px solid var(--c);box-shadow:0 0 22px var(--c),inset 0 0 22px var(--c);animation:ae-pop .5s ease-out forwards}
@keyframes ae-pop{from{transform:scale(.25);opacity:1}to{transform:scale(1.15);opacity:0}}
.ae-fx-miss{transform:translateX(-50%);font:900 20px Georgia,serif;color:#e5e7eb;text-shadow:0 2px 0 #000,0 0 10px #000;white-space:nowrap;animation:ae-miss 1s ease-out forwards}
@keyframes ae-miss{0%{opacity:0;transform:translate(-50%,10px) scale(.8)}20%{opacity:1;transform:translate(-50%,0) scale(1.05)}100%{opacity:0;transform:translate(-50%,-26px)}}
.ae-sc-fig.is-lunge{z-index:4;animation:ae-lunge .7s cubic-bezier(.25,.8,.3,1)}@keyframes ae-lunge{0%{transform:none}30%{transform:translateX(var(--lx)) translateY(-5px) scale(1.05)}50%{transform:translateX(var(--lx)) scale(1.05)}100%{transform:none}}.ae-sc-fig.is-cast{animation:ae-cast .52s ease-out}@keyframes ae-cast{35%{transform:translateX(var(--cx)) scale(1.03)}100%{transform:none}}.ae-sc-fig.is-knock{animation:ae-knock .44s ease-out}@keyframes ae-knock{25%{transform:translateX(var(--kx))}100%{transform:none}}.is-shake{animation:ae-scshake .26s linear}@keyframes ae-scshake{25%{transform:translate(3px,-2px)}50%{transform:translate(-3px,2px)}75%{transform:translate(2px,1px)}}.ae-fx-guard{position:absolute;left:50%;bottom:6%;width:78%;aspect-ratio:1;transform:translateX(-50%);border-radius:50%;pointer-events:none;z-index:3;background:radial-gradient(circle,#fde68a00 42%,#fbbf2455 60%,#f59e0b00 72%);box-shadow:0 0 0 2px #fde68a99,0 0 28px #fbbf24aa,inset 0 0 26px #fbbf2488;animation:ae-guard 1.3s ease-out forwards}@keyframes ae-guard{0%{opacity:0;transform:translateX(-50%) scale(.6)}25%{opacity:1;transform:translateX(-50%) scale(1)}70%{opacity:.85}100%{opacity:0;transform:translateX(-50%) scale(1.12)}}.ae-sc-fig.is-guard .ae-sc-body{filter:drop-shadow(0 0 12px #fbbf24) drop-shadow(0 0 24px #f59e0b88) brightness(1.12)!important}@media (prefers-reduced-motion: reduce){.ae-sc-fig.is-lunge,.ae-sc-fig.is-cast,.ae-sc-fig.is-knock,.is-shake{animation:none}}
.ae-sc-fig.is-hit .ae-sc-body{animation:ae-hit .38s ease-out!important}
@keyframes ae-hit{0%,100%{transform:translateX(0);filter:drop-shadow(0 8px 10px #000d)}20%{transform:translateX(-7px);filter:brightness(2.2) drop-shadow(0 0 10px #fff)}45%{transform:translateX(6px)}70%{transform:translateX(-3px)}}
.ae-sc-fig.is-mirror.is-hit .ae-sc-body{animation:ae-hit-m .38s ease-out!important}
@keyframes ae-hit-m{0%,100%{transform:scaleX(-1)}20%{transform:scaleX(-1) translateX(-7px);filter:brightness(2.2)}45%{transform:scaleX(-1) translateX(6px)}}
.ae-nat-hide{display:none!important}
.ae-scene{position:relative;height:330px;border-radius:16px;overflow:hidden;border:1px solid #6b5631;margin-bottom:8px;isolation:isolate;color:#f1ead8;box-shadow:0 6px 18px #0008}
.ae-sc-bg{position:absolute;inset:0;background:center 62%/cover no-repeat;z-index:-2}
.ae-scene::before{content:'';position:absolute;inset:0;z-index:-1;background:linear-gradient(#000c 0%,#0006 26%,#0000 45%,#0000 78%,#000a 100%)}
.ae-sc-top{display:flex;align-items:center;gap:6px;padding:7px 10px 0;font:600 11px system-ui;color:#e9dcc0;text-shadow:0 1px 2px #000}
.ae-sc-place{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:0 1 auto}
.ae-sc-mode{flex:0 0 auto;padding:1px 7px;border-radius:999px;background:#0009;border:1px solid #f0cf7a66;color:#ffe6a8;white-space:nowrap}
.ae-sc-round{flex:0 0 auto;color:#ffe6a8;font-weight:700}
.ae-sc-turn{position:absolute;left:50%;top:30px;transform:translateX(-50%);padding:3px 12px;border-radius:999px;font:800 11px system-ui;background:#0b0f0dd9;border:1px solid #f0cf7a99;color:#ffe6a8;white-space:nowrap;z-index:4;box-shadow:0 0 12px #f0cf7a33}
.ae-scene.is-foe-turn .ae-sc-turn{border-color:#ef4444aa;color:#fecaca;box-shadow:0 0 12px #ef444444}
.ae-sc-info{position:absolute;top:58px;width:45%;display:flex;flex-direction:column;gap:3px;z-index:5}
.ae-sc-info.is-hero{left:8px}.ae-sc-info.is-foe{right:8px;align-items:flex-end;text-align:right}
.ae-sc-info b{font:700 13.5px Georgia,serif;color:#fff;text-shadow:0 1px 3px #000,0 0 6px #000;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
.ae-sc-info b small{font:600 10.5px system-ui;color:#e9dcc0}
.ae-sc-info em{font:800 10px system-ui;font-style:normal;color:#fcd34d;text-shadow:0 1px 2px #000}
.ae-sc-bar{position:relative;width:100%;height:13px;border-radius:7px;background:#000b;border:1px solid #ffffff38;overflow:hidden}
.ae-sc-bar i{position:absolute;top:0;bottom:0;left:0;background:linear-gradient(#4ade80,#15803d);transition:width .35s ease}
.ae-sc-bar.is-foe i{background:linear-gradient(#f87171,#991b1b)}
.ae-sc-bar.is-mp{height:13px;margin-top:1px}.ae-sc-bar.is-mp i{background:linear-gradient(#60a5fa,#1d4ed8)}
.ae-sc-bar span{position:relative;display:block;text-align:center;font:800 9.5px/13px system-ui;color:#fff;text-shadow:0 1px 2px #000}
.ae-sc-bar.is-mp span{font-size:9.5px;line-height:13px}
.ae-sc-intent{font:700 10.5px system-ui;padding:2px 8px;border-radius:9px;background:#450a0ad9;border:1px solid #ef444499;color:#fecaca;max-width:100%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ae-sc-fxs{display:flex;gap:3px;flex-wrap:wrap;min-height:2px}.ae-sc-info.is-foe .ae-sc-fxs{justify-content:flex-end}
.ae-sc-fx{position:relative;width:26px;height:26px;display:grid;place-items:center}.ae-sc-fx img{width:26px;height:26px;filter:drop-shadow(0 1px 2px #000)}.ae-sc-fx i{font-style:normal;font-size:18px}
.ae-sc-fx b{position:absolute;right:-4px;bottom:-3px;font:800 9px/1 system-ui;padding:1px 3px;border-radius:5px;background:#000d;color:#fff;border:1px solid #ffffff44}
.ae-sc-fig{position:absolute;bottom:4px;height:58%;display:flex;align-items:flex-end;justify-content:center;z-index:2;pointer-events:none}
.ae-sc-fig.is-hero{left:1%;width:47%}.ae-sc-fig.is-foe{right:0;width:52%}
.ae-sc-fig .ae-sc-body{max-height:100%;max-width:100%;object-fit:contain;filter:drop-shadow(0 8px 10px #000d);transform-origin:50% 100%}
.ae-sc-fig.is-mirror .ae-sc-body{transform:scaleX(-1)}
.ae-sc-pet{position:absolute;left:0;bottom:0;height:36%;width:auto;filter:drop-shadow(0 4px 6px #000c)}
html:not(.ae-anim-off) .ae-sc-fig.is-hero .ae-sc-body{animation:ae-breathe 3.4s ease-in-out infinite}html:not(.ae-anim-off) .ae-sc-fig.is-foe:not(.is-mirror) .ae-sc-body{animation:ae-breathe 3s ease-in-out infinite .6s}
@keyframes ae-breathe{50%{transform:scale(1.012,1.022)}}
.ae-sc-queue{position:absolute;right:8px;bottom:8px;display:flex;gap:4px;z-index:3}.ae-sc-queue img{width:30px;height:30px;border-radius:8px;border:1px solid #ef444488;background:#000a;object-fit:cover}
.ae-ai svg,.ae-ai>span[aria-hidden],.ae-ai>img{display:none!important}.ae-ai::before{content:'';display:block;flex:0 0 auto;width:30px;height:30px;background:center/contain no-repeat;filter:drop-shadow(0 2px 3px #000a)}
.ae-ai-attack::before{background-image:url(/assets/battle/act-attack.webp)}.ae-ai-skill::before{background-image:url(/assets/battle/act-skill.webp)}.ae-ai-defend::before{background-image:url(/assets/battle/act-defend.webp)}
.ae-ai-potion::before{background-image:url(/assets/battle/act-potion.webp)}.ae-ai-flee::before{background-image:url(/assets/battle/act-flee.webp)}.ae-ai-auto::before{background-image:url(/assets/battle/act-auto.webp)}
.ae-ai-flee::before,.ae-ai-auto::before{width:20px;height:20px}
.ae-alch-cats{display:flex;flex-wrap:wrap;gap:5px;margin:6px 0 8px}.ae-alch-cats .ae-pill-btn{flex:0 0 auto;padding:6px 10px;font-size:12px}.ae-pill-btn.is-on{background:#e5ce96;color:#1a1306;border-color:#e5ce96}.ae-alch-box{display:flex!important;flex-direction:column;gap:10px}.ae-alch-box>*{margin-top:0!important}.ae-alch-box>[data-ae-cat-title]{position:relative;margin-top:26px!important}.ae-alch-box>[data-ae-cat-title]:first-child,.ae-alch-box>[data-ae-cat-title][style*='order: 0']{margin-top:22px!important}.ae-alch-box>[data-ae-cat-title]::before{content:attr(data-ae-cat-title);position:absolute;top:-22px;left:2px;font:700 12px Georgia,serif;letter-spacing:.06em;color:#e5ce96;text-transform:uppercase}
.ae-pot-pick{position:fixed;inset:0;z-index:9500;background:#0009;display:flex;align-items:flex-end;justify-content:center}.ae-pot-card{width:min(440px,100%);max-height:70vh;overflow:auto;background:#141a17;border:1px solid #6b5631;border-radius:16px 16px 0 0;padding:12px 12px max(14px,env(safe-area-inset-bottom));display:flex;flex-direction:column;gap:6px;color:#f1ead8}.ae-pot-row{display:flex;align-items:center;gap:10px;padding:8px 10px;border-radius:12px;border:1px solid #6b563188;background:#0f1512;color:inherit;font:inherit;text-align:left;cursor:pointer}.ae-pot-row img{width:36px;height:36px;object-fit:contain}.ae-pot-row small{display:block;font-size:11.5px;color:#a7f3d0}.ae-pot-row.is-free{border-color:#22c55e88}.ae-pot-row.is-free small{color:#fde68a}.ae-pot-ic{width:36px;text-align:center;font-size:24px}.ae-pot-n{font-weight:700;color:#ffe6a8}
.ae-comp-filter{display:flex;flex-wrap:wrap;gap:5px;margin:4px 0 8px}.ae-comp-filter .ae-pill-btn{flex:0 0 auto;padding:5px 9px;font-size:11.5px}.ae-comp-filter .is-locked{opacity:.5}.ae-comp-why{border-color:#b9474788!important}.ae-comp-cur{width:42px;height:42px;object-fit:contain}.ae-equip-row.is-heavy{opacity:.55}button.ae-comp-slot{cursor:pointer;font:inherit;color:inherit}
.ae-power-native{display:inline-flex;align-items:center;gap:5px;margin:6px 0 2px;padding:4px 12px 4px 8px;border-radius:999px;background:linear-gradient(90deg,#3a2508ee,#1a1206cc);border:1px solid #f0cf7a;box-shadow:0 0 10px #f0cf7a44;color:#ffe6a8;cursor:pointer;font:inherit}.ae-power-native b{font:800 15px Georgia,serif;color:#ffe6a8}.ae-power-native small{font-size:11px;color:#e9dcc0;opacity:.85}.inventory-page-heading{flex-wrap:wrap}.inventory-page-heading>.ae-power-native{order:3;flex-basis:auto}
.ae-power-badge{display:inline-flex;align-items:center;gap:5px;margin:3px 0;padding:3px 10px 3px 7px;border-radius:999px;background:linear-gradient(90deg,#3a2508ee,#1a1206cc);border:1px solid #f0cf7a;box-shadow:0 0 10px #f0cf7a44}.ae-power-badge b{font:800 15px Georgia,serif;color:#ffe6a8}.ae-power-badge small{font-size:10.5px;color:#e9dcc0;opacity:.85}
.ae-power-box summary{font-weight:700}.ae-power-row{display:flex;align-items:center;gap:8px;padding:5px 2px;border-bottom:1px solid #6b563133}.ae-power-row small{display:block;font-size:10.5px;opacity:.7}.ae-power-row b{color:#ffe6a8}
.ae-doll-pet-slot img{width:44px!important;height:44px!important;border-radius:50%;object-fit:cover}.ae-doll-pet-slot{border-color:#f0cf7a!important}.ae-doll-pet-slot.is-comp{border-color:#93c5fd!important}.ae-doll-tag{position:absolute;bottom:-1px;left:0;right:0;text-align:center;font:700 8.5px/1.2 system-ui;color:#ffe6a8;text-shadow:0 1px 2px #000;background:#0009;border-radius:0 0 8px 8px}
.ae-theme-night{--ae-theme:url(/assets/profile/theme-night.webp)}.ae-theme-forest{--ae-theme:url(/assets/profile/theme-forest.webp)}.ae-theme-ember{--ae-theme:url(/assets/profile/theme-ember.webp)}.ae-theme-ice{--ae-theme:url(/assets/profile/theme-ice.webp)}.ae-theme-royal{--ae-theme:url(/assets/profile/theme-royal.webp)}.ae-theme-blood{--ae-theme:url(/assets/profile/theme-blood.webp)}.ae-theme-abyss{--ae-theme:url(/assets/profile/theme-abyss.webp)}
.ae-frame-bronze{--ae-ring:url(/assets/profile/frame-bronze.webp)}.ae-frame-silver{--ae-ring:url(/assets/profile/frame-silver.webp)}.ae-frame-gold{--ae-ring:url(/assets/profile/frame-gold.webp)}.ae-frame-fire{--ae-ring:url(/assets/profile/frame-fire.webp)}.ae-frame-frost{--ae-ring:url(/assets/profile/frame-frost.webp)}.ae-frame-royal{--ae-ring:url(/assets/profile/frame-royal.webp)}.ae-frame-clan{--ae-ring:url(/assets/profile/frame-clan.webp)}.ae-frame-pocket{--ae-ring:url(/assets/profile/frame-pocket.webp)}.ae-frame-void{--ae-ring:url(/assets/profile/frame-void.webp)}
.ae-prof-head:not(.has-banner)[class*=ae-theme-]{background:linear-gradient(90deg,#0b0f0de8 0%,#0b0f0daa 55%,#0b0f0d40 100%),var(--ae-theme) center/cover no-repeat!important}
.ae-doll-hero:not([style*=--ae-banner])[class*=ae-theme-]{background:linear-gradient(#0b0f0d22,#0b0f0dcc),var(--ae-theme) center/cover no-repeat!important}
.ae-look-opt[class*=ae-theme-]{min-width:104px;min-height:48px;justify-content:flex-end;background:linear-gradient(#0003,#000b),var(--ae-theme) center/cover no-repeat!important;color:#fff;text-shadow:0 1px 3px #000}
.ae-ava-ring{position:relative;flex:0 0 auto;display:grid;place-items:center}
.ae-prof-head:not(.ae-frame-none) .ae-ava-ring{width:112px;height:112px;margin:-10px -6px}
.ae-prof-head:not(.ae-frame-none) .ae-ava-ring::after{content:'';position:absolute;inset:0;pointer-events:none;background:var(--ae-ring) center/contain no-repeat;filter:drop-shadow(0 2px 4px #000a)}
.ae-prof-head:not(.ae-frame-none) .ae-ava-ring .ae-avatar{width:64px;height:64px;flex-basis:64px;border:0!important;box-shadow:none}
.ae-look-opt[class*=ae-frame-]:not(.ae-frame-none) .ae-look-sw{display:block;width:40px;height:40px;align-self:center;background:var(--ae-ring) center/contain no-repeat}
.ae-look-opt[class*=ae-frame-]{align-items:center;text-align:center;min-width:78px}
.ae-fort-bpic{flex:0 0 64px;width:64px;height:64px;display:grid;place-items:center;font-size:30px;border-radius:12px;background:radial-gradient(circle at 50% 60%,#3a2c1688,#0000 70%)}.ae-fort-bpic img{width:64px;height:64px;object-fit:contain;filter:drop-shadow(0 3px 4px #000c)}.ae-fort-bpic.is-none img{filter:grayscale(.85) brightness(.6)}
.ae-barracks-hero{margin:-4px 0 10px;border-radius:14px;overflow:hidden;border:1px solid #c9a35a55;aspect-ratio:12/5}.ae-barracks-hero img{width:100%;height:100%;object-fit:cover;display:block}
.ae-horde-hero{background:linear-gradient(#0007,#000c),url(/assets/banners/banner-horde.webp) center/cover!important;min-height:120px;justify-content:flex-end}
.ae-horde-hero.ae-duel-hero{background:linear-gradient(#0006,#000c),url(/assets/banners/banner-arena.webp) center 35%/cover!important}
.ae-weekend{background:linear-gradient(90deg,#1a0505ee,#2a0d0d99),url(/assets/banners/banner-bloodmoon.webp) center 30%/cover!important}.ae-weekend.is-on{background:linear-gradient(90deg,#450a0add,#1f070799),url(/assets/banners/banner-bloodmoon.webp) center 30%/cover!important;min-height:84px;justify-content:flex-end}
.ae-guard-img{width:64px;height:64px;border-radius:12px;object-fit:cover;flex:none;border:1px solid #6b5631;box-shadow:0 2px 8px #0009}.ae-guard-card.is-locked .ae-guard-img{filter:grayscale(.8) brightness(.6)}
.ae-fort-boss{background:linear-gradient(90deg,#0b0f0df2 0%,#0b0f0dcc 55%,#0b0f0d66 100%),var(--ae-lair) center/cover no-repeat!important}.ae-fort-boss.is-locked{background:linear-gradient(#0b0f0dee,#0b0f0dee),var(--ae-lair) center/cover no-repeat!important}
.ae-comp-ava{width:64px!important;height:64px!important;border-radius:12px!important;object-fit:cover}
.ae-hq-goal{display:flex;flex-direction:column;gap:6px}.ae-hq-goal.is-done{border-color:#22c55e88}.ae-hq-raid,.ae-hq-war{display:flex;flex-direction:column;gap:6px}
.ae-hq-vs{display:flex;justify-content:space-between;align-items:center;font-size:14px}.ae-hq-vs b{font-size:20px;color:#facc15}
.ae-hq-rank{width:26px;text-align:center;font-weight:800;flex:none}.ae-hq-pts{text-align:right;display:flex;flex-direction:column;flex:none}.ae-hq-pts b{font-size:16px;color:#facc15}.ae-hq-pts small{opacity:.7;font-size:11px}
.ae-hq-mem.is-away{opacity:.72}.ae-hq-mine{border-color:#facc15aa}
.ae-hq-emblems{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}.ae-hq-em{font-size:24px;padding:6px 0;border-radius:10px;border:1px solid #ffffff22;background:#ffffff08;cursor:pointer}.ae-hq-em.is-on{border-color:#facc15;background:#facc1522}
.ae-hq-btn{position:relative;display:flex;flex-direction:column;align-items:center;gap:2px;margin:6px 0}.ae-hq-btn small{opacity:.8;font-size:11px;font-weight:500}.ae-hq-badge{position:absolute;top:-6px;right:-4px;min-width:20px;height:20px;padding:0 5px;border-radius:999px;background:#ef4444;color:#fff;font:700 12px/20px system-ui;font-style:normal}
.ae-clan-tag.is-p1{border-color:#facc15;box-shadow:0 0 6px #facc1588}.ae-clan-tag.is-p2{border-color:#cbd5e1;box-shadow:0 0 5px #cbd5e188}.ae-clan-tag.is-p3{border-color:#d97706;box-shadow:0 0 5px #d9770688}
.ae-clan-bonus-pop{position:fixed;left:50%;top:84px;transform:translateX(-50%);z-index:9999;padding:6px 12px;border-radius:999px;background:#14532dee;border:1px solid #22c55e;color:#dcfce7;font:700 12.5px system-ui;pointer-events:none;animation:aeFadeUp 2.2s ease forwards}
@keyframes aeFadeUp{0%{opacity:0;transform:translate(-50%,8px)}12%{opacity:1;transform:translate(-50%,0)}80%{opacity:1}100%{opacity:0;transform:translate(-50%,-10px)}}

.ae-admin-head{position:sticky;top:-16px;z-index:5;background:inherit;background-color:#0c0d1c;padding-top:6px;padding-bottom:6px}html[data-interface=fantasy] .ae-admin-head{background-color:#1b1712}
.ae-wiki-table{width:100%;border-collapse:collapse;font-size:11.5px;margin:6px 0;table-layout:fixed}.ae-wiki-table th:first-child,.ae-wiki-table td:first-child{width:30%}.ae-wiki-table th,.ae-wiki-table td{border:1px solid #ffffff22;padding:4px 6px;text-align:center}.ae-wiki-table td:first-child,.ae-wiki-table th:first-child{text-align:left}.ae-wiki-table th{color:#e5ce96}
.ae-clan-invite{margin:8px 0;gap:8px}.ae-respec{margin:8px 0;border-color:#a78bfa88!important;color:#ddd6fe!important}
.ae-forge-up{position:absolute;right:2px;bottom:2px;z-index:2;padding:0 5px;border-radius:6px;background:#1a1306e6;border:1px solid #e5ce96;color:#ffd77a;font:800 11px/16px system-ui,sans-serif;pointer-events:none}
.ae-forge-up.is-pop{animation:aeForgePop .6s ease-out}@keyframes aeForgePop{0%{transform:scale(1.9);color:#fff;box-shadow:0 0 16px #ffd77a}100%{transform:scale(1)}}
.ae-gem-row .ae-gem-i{font-size:26px;width:34px;text-align:center}.ae-gem-recipe{display:flex;flex-wrap:wrap;gap:4px;margin-top:4px}.ae-gem-recipe span{font-size:11px;padding:1px 6px;border-radius:6px;border:1px solid #ffffff22}
.ae-gem-pick{display:flex;flex-wrap:wrap;gap:6px}.ae-gem-chip{min-height:38px;font-size:12px}.ae-gem-chip.is-on{background:#e5ce96;color:#1a1306;font-weight:700}
.ae-ing-low{color:#fca5a5!important;border-color:#b91c1c!important}.ae-ing-ok{color:#86efac!important}
.alchemy-recipe-row:has(>.ae-alch-note){flex-wrap:wrap!important}.alchemy-recipe-row:has(>.ae-alch-note)>:first-child{flex:1 1 0;min-width:0}.alchemy-recipe-row>.ae-alch-note{flex:1 1 100%!important;order:99;max-width:100%;box-sizing:border-box}
.ae-alch-note{margin-top:6px;padding:6px 10px;border-radius:8px;background:#450a0a99;border:1px solid #b91c1c88;color:#fecaca;font-size:12px}
.ae-alch-blocked{filter:grayscale(.6);opacity:.75}
.ae-coop-skills{display:flex;flex-direction:column;gap:6px;margin:6px 0}
.ae-coop-skills-h{display:flex;justify-content:space-between;align-items:center;font-size:12.5px;color:#cbd5e1}.ae-coop-skills-h b{color:#e5ce96}
.ae-coop-skill-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px}
.ae-coop-skill{display:grid;grid-template-columns:auto 1fr;grid-template-rows:auto auto;column-gap:8px;align-items:center;text-align:left;min-height:52px;padding:6px 10px;border-radius:12px;border:1px solid #7c6a4a;background:linear-gradient(#2a2216,#17120c);color:#f1e6cc;cursor:pointer;font:inherit}
html[data-interface=modern] .ae-coop-skill{border-color:#334155;background:#111a2b;color:#e2e8f0}
.ae-coop-skill-i{grid-row:1/3;font-size:22px}.ae-coop-skill b{font-size:12.5px;line-height:1.15}.ae-coop-skill small{font-size:11px;color:#93c5fd}
.ae-coop-skill.is-off{opacity:.45;cursor:default}.ae-coop-skill.is-combo{border-color:#facc15;box-shadow:0 0 0 1px #facc15,0 0 16px #facc1566;animation:aePlaceBob 1.4s ease-in-out infinite}.ae-coop-skill.is-combo small{color:#fde047}.ae-coop-skill:not(.is-off):active{transform:scale(.97)}
.ae-asc-badge{display:inline-flex;align-items:center;gap:6px;margin-top:5px;padding:3px 10px 3px 3px;border-radius:14px;border:1px solid #a78bfa88;background:linear-gradient(90deg,#4c1d9566,#1e1b4b66);font-size:12px;color:#ddd6fe;max-width:100%}
.ae-asc-badge b{display:inline-grid;place-items:center;min-width:26px;height:22px;padding:0 5px;border-radius:999px;background:linear-gradient(#a78bfa,#6d28d9);color:#fff;font:800 11.5px/1 system-ui,sans-serif;letter-spacing:.02em;box-shadow:0 0 10px #8b5cf688}
.ae-asc-badge span{line-height:1.25}
.ae-asc-badge[data-asc=A] b,.ae-asc-badge[data-asc=B] b{background:linear-gradient(#60a5fa,#1d4ed8);box-shadow:0 0 10px #3b82f688}
.ae-asc-badge[data-asc^=S] b{background:linear-gradient(#fde68a,#d97706);color:#2a1a05;box-shadow:0 0 14px #f59e0bbb}.ae-asc-badge[data-asc^=S]{border-color:#f59e0b99;color:#fde68a;background:linear-gradient(90deg,#78350f66,#1c1917aa)}
.ae-asc-badge.is-none{border-color:#ffffff22;background:#ffffff08;color:#8b95a3}.ae-asc-badge.is-none b{background:#334155;box-shadow:none}
.ae-invite-hero{display:flex;flex-direction:column;gap:4px;padding:12px;border-radius:14px;border:1px solid #e5ce9688;background:linear-gradient(135deg,#3a2a0ecc,#141a21);font-size:13px}
.ae-invite-hero b{font-size:16px;color:#f3d27a}
.ae-invite-link{padding:10px;border-radius:10px;background:#0b0f14;border:1px dashed #ffffff33;overflow-wrap:anywhere;font-size:12.5px}.ae-invite-link code{color:#e5ce96}
.ae-invite-row img{width:40px;height:40px;border-radius:50%;object-fit:cover;border:1px solid #e5ce9666}.ae-invite-row .ae-bar{margin-top:4px;height:16px}
.ae-stat-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(70px,1fr));gap:6px}
.ae-stat{display:flex;flex-direction:column;align-items:center;padding:8px 4px;border-radius:12px;background:#ffffff0d;border:1px solid #ffffff17;text-align:center}
.ae-stat b{font-size:20px;color:#e5ce96}.ae-stat span{font-size:11.5px;color:#cbd5e1}.ae-stat small{font-size:10.5px;color:#8b95a3}
.ae-chart{display:flex;align-items:flex-end;gap:3px;height:130px;padding:6px 2px 0;border-bottom:1px solid #ffffff22}
.ae-chart-col{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;height:100%;min-width:0}
.ae-chart-col i{position:relative;display:block;width:100%;min-height:2px;border-radius:4px 4px 0 0;background:#c79a3e}.ae-chart-col i em{position:absolute;left:0;right:0;bottom:0;background:#f3e2b6;border-radius:0}
.ae-chart-v{font-size:9.5px;color:#cbd5e1;height:12px}.ae-chart-col small{font-size:9px;color:#8b95a3;margin-top:2px}
.ae-hbar{position:relative;display:flex;align-items:center;gap:6px;min-height:26px;padding:0 8px;border-radius:8px;background:#ffffff08;overflow:hidden;font-size:12px}
.ae-hbar i{position:absolute;inset:0 auto 0 0;background:#c79a3e33;z-index:0}.ae-hbar.is-quit i{background:#ef444433}.ae-hbar span{position:relative;flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ae-hbar b{position:relative;font-size:11.5px;color:#e5ce96}
.ae-weekend{display:flex;flex-direction:column;gap:2px;padding:10px 12px;border-radius:12px;border:1px dashed #b9474788;background:#2a0d0d66;color:#f3d6d6;font-size:12.5px}
.ae-weekend b{color:#fca5a5;font-size:13.5px}.ae-weekend.is-on{border-style:solid;border-color:#ef4444;background:linear-gradient(135deg,#450a0acc,#1f0707cc);box-shadow:0 0 18px #ef444444}
[data-settlement-place]{position:relative!important;overflow:visible!important}
.ae-place-badge{position:absolute;top:-8px;right:-4px;z-index:3;max-width:calc(100% - 4px);height:20px;padding:0 8px;border-radius:999px;font:700 10.5px/20px system-ui,sans-serif;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;box-shadow:0 2px 8px #0009}
.ae-place-badge.is-info{background:linear-gradient(#f59e0b,#b45309);color:#fff;border:1px solid #fde68a}
.ae-place-badge.is-new{background:linear-gradient(#f6d77c,#c99a35);color:#2a1a05;border:1px solid #fff3c4;animation:aePlaceTwinkle 2.6s ease-in-out infinite}
.ae-place-badge.is-ready{background:linear-gradient(#22c55e,#15803d);color:#fff;border:1px solid #bbf7d0;animation:aePlaceBob 1.8s ease-in-out infinite}
.ae-place-badge.is-warn{background:linear-gradient(#ef4444,#b91c1c);color:#fff;border:1px solid #fecaca;animation:aePlaceBob 1.1s ease-in-out infinite}
.ae-place-badge.is-busy{background:#1e293bee;color:#cbd5e1;border:1px solid #475569}
[data-ae-badge-kind=warn]{box-shadow:0 0 0 1px #ef444488,0 0 16px #ef444455!important}
[data-ae-badge-kind=ready]{box-shadow:0 0 0 1px #22c55e77,0 0 14px #22c55e40!important}
@keyframes aePlaceBob{0%,100%{transform:translateY(0)}50%{transform:translateY(-3px)}}
@keyframes aePlaceTwinkle{0%,100%{transform:scale(1);filter:brightness(1)}50%{filter:brightness(1.3)}}
@media (prefers-reduced-motion:reduce){.ae-place-badge{animation:none!important}}
.ae-petfood{margin:8px 0;padding:10px 12px;border-radius:12px;border:1px solid #a28a5299;background:#1d1710e6;color:#efe6d2;display:flex;flex-direction:column;gap:6px}
html[data-interface=modern] .ae-petfood{background:#0f172a;border-color:#2b3a52;color:#e2e8f0}
.ae-petfood.is-hungry{border-color:#dc2626;box-shadow:0 0 0 1px #dc262655,0 0 18px #dc262633}
.ae-petfood-pct{font:700 13px system-ui,sans-serif;color:#facc15}.ae-petfood.is-hungry .ae-petfood-pct{color:#f87171}
.ae-petfood-bar{height:8px;border-radius:99px;background:#0006;overflow:hidden}.ae-petfood-bar i{display:block;height:100%;background:linear-gradient(90deg,#f59e0b,#84cc16);transition:width .4s}
.ae-petfood.is-hungry .ae-petfood-bar i{background:linear-gradient(90deg,#b91c1c,#f97316)}
.ae-petfood-btns{display:grid;grid-template-columns:1fr 1fr;gap:6px}.ae-petfood-btns .ae-btn{font-size:12px;padding:0 8px}.ae-petfood-btns .ae-btn:first-child{grid-column:1/-1}
.ae-petfood-art{width:96px;height:96px;object-fit:contain;align-self:center}
.ae-backdrop{position:fixed;inset:0;z-index:170;background:#000b;display:flex;align-items:flex-end;justify-content:center;padding:8px 8px calc(8px + env(safe-area-inset-bottom))}
.ae-panel{width:100%;max-width:520px;max-height:88vh;display:flex;flex-direction:column;background:#141a21;color:#e7e2d6;border:1px solid #b4975680;border-radius:16px;box-shadow:0 20px 60px #000c;font:14px/1.45 system-ui,sans-serif}
html[data-interface=fantasy] .ae-panel{background:#1b1712;border-color:#a28a52;font-family:Georgia,serif}
.ae-head{display:flex;align-items:center;gap:8px;padding:12px 14px;border-bottom:1px solid #ffffff1a}.ae-head h2{flex:1;margin:0;font-size:16px;color:#e5ce96}
.ae-x{width:44px;height:44px;font-size:24px;color:#cbd5e1;background:none;border:0;cursor:pointer}
.ae-body{overflow:auto;padding:12px 14px 16px;display:flex;flex-direction:column;gap:8px}
.ae-card{background:#ffffff0d;border:1px solid #ffffff17;border-radius:12px;padding:10px}.ae-row{display:flex;align-items:center;gap:8px}.ae-grow{flex:1;min-width:0}
.ae-sub{font-size:12px;color:#a8b0bb}.ae-good{color:#86efac}.ae-note{font-size:12.5px;color:#c8c2b2;margin:0}.ae-empty{color:#94a3b8;text-align:center;padding:14px 0;margin:0}
.ae-h3{margin:8px 0 0;font-size:13px;color:#e5ce96;text-transform:uppercase;letter-spacing:.06em}
.ae-btn{min-height:44px;min-width:44px;padding:0 12px;border-radius:10px;border:1px solid #ffffff2a;background:#ffffff12;color:#f1ead8;font:inherit;font-size:13px;cursor:pointer}
.ae-btn:disabled{opacity:.45;cursor:default}.ae-primary{background:linear-gradient(#c79a3e,#8f6a24);border-color:#e5ce96;color:#1a1306;font-weight:700}.ae-wide{width:100%}
.ae-link{background:none;border:0;color:#e5ce96;text-align:left;padding:6px 0;font:inherit;cursor:pointer}
.ae-input{flex:1;min-width:0;min-height:44px;border-radius:10px;border:1px solid #ffffff2a;background:#0b0f14;color:#f1ead8;padding:0 12px;font:inherit}
.ae-tabs{display:flex;gap:6px;overflow-x:auto}.ae-tab{flex:1 0 auto;min-height:40px;padding:0 10px;border-radius:999px;border:1px solid #ffffff22;background:none;color:#cbd5e1;font:inherit;font-size:12.5px;cursor:pointer}.ae-tab.is-on{background:#e5ce96;color:#1a1306;font-weight:700}
.ae-dot{width:9px;height:9px;border-radius:50%;background:#64748b;flex:0 0 9px}.ae-dot.is-on{background:#22c55e}.ae-badge{background:#dc2626;color:#fff;border-radius:999px;padding:1px 7px;font-size:12px}
.ae-click{text-align:left;font:inherit;color:inherit;cursor:pointer}.ae-icon{font-size:24px;width:32px;text-align:center}.ae-pill{align-self:flex-start;background:#ffffff12;border-radius:999px;padding:3px 10px;font-size:12px;margin:0}
.ae-chat{display:flex;flex-direction:column;gap:6px;min-height:240px;max-height:52vh;overflow:auto;padding:4px}
.ae-msg{align-self:flex-start;max-width:82%;background:#ffffff14;border-radius:12px 12px 12px 4px;padding:7px 10px;white-space:pre-wrap;word-break:break-word}.ae-msg.is-mine{align-self:flex-end;background:#8f6a24;color:#fff;border-radius:12px 12px 4px 12px}
.ae-msg time{display:block;font-size:10px;opacity:.65;text-align:right}.ae-compose{position:sticky;bottom:0}
.ae-bar{position:relative;height:18px;border-radius:9px;background:#0008;overflow:hidden;margin-top:6px}.ae-bar i{position:absolute;inset:0 auto 0 0;background:linear-gradient(90deg,#16a34a,#4ade80)}.ae-bar.is-foe i{background:linear-gradient(90deg,#b91c1c,#f87171)}.ae-bar.is-down i{background:#475569}
.ae-bar span{position:relative;display:block;text-align:center;font-size:11px;line-height:18px;color:#fff;text-shadow:0 1px 2px #000}
.ae-grid2{display:grid;grid-template-columns:1fr 1fr;gap:8px}.ae-act{font-weight:700}.ae-foe{border-color:#f8717166}
.ae-log{font-size:12px;color:#cbd5e1;background:#0006;border-radius:10px;padding:8px;max-height:170px;overflow:auto;display:flex;flex-direction:column;gap:3px}.ae-body>*{flex-shrink:0}.ae-log{min-height:72px}.ae-log>div{flex-shrink:0}
.ae-wiki{background:#ffffff0a;border:1px solid #ffffff17;border-radius:12px;padding:0 12px}.ae-wiki summary{min-height:44px;display:flex;align-items:center;cursor:pointer;font-weight:700;color:#e5ce96}.ae-wiki p{margin:0 0 10px;font-size:13.5px}.ae-wiki a{color:#93c5fd}
.ae-entry{margin:14px 10px 8px}.ae-entry h3{margin:0 0 8px;font-size:13px;letter-spacing:.06em;text-transform:uppercase;color:#d5ba89}
.ae-entry-grid{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.ae-entry-btn{display:flex;align-items:center;gap:8px;min-height:56px;padding:8px 10px;text-align:left;border-radius:12px;border:1px solid #b4975666;background:#ffffff0d;color:inherit;font:inherit;cursor:pointer;width:100%}
.ae-entry-btn b{display:block;font-size:13px}.ae-entry-btn small{display:block;font-size:11px;opacity:.75}.ae-entry-icon{font-size:22px}.ae-merge-cta{margin-top:12px}
.ae-admin-premium{display:flex;flex-direction:column;gap:8px;margin:12px 0;padding:12px;border-radius:12px;border:1px solid #eab30866;background:#eab3080d;color:#f1ead8;font:13px system-ui,sans-serif}.ae-admin-list{display:flex;flex-direction:column;gap:6px}.ae-card.is-picked{border-color:#eab308;background:#eab3081f}
.ae-toast{position:fixed;left:50%;bottom:calc(96px + env(safe-area-inset-bottom));transform:translateX(-50%) translateY(20px);opacity:0;z-index:200;background:#111827f2;color:#f8fafc;border:1px solid #e5ce9666;border-radius:12px;padding:10px 14px;font:13px system-ui,sans-serif;transition:.25s;pointer-events:none;max-width:90vw;text-align:center}.ae-toast.is-on{opacity:1;transform:translateX(-50%)}
.ae-story{position:fixed;inset:0;z-index:180;background:#000d;display:flex;align-items:center;justify-content:center;padding:16px;animation:aeIn .4s ease}.ae-story.is-out{opacity:0;transition:opacity .3s;pointer-events:none}
.ae-story-card{max-width:480px;width:100%;border-radius:18px;overflow:hidden;background:#15110c;border:1px solid #a28a52;box-shadow:0 30px 80px #000}
.ae-story-card img{display:block;width:100%;aspect-ratio:16/10;object-fit:cover;animation:aeZoom 6s ease-out forwards}
.ae-story-text{padding:16px;color:#efe6d0;font-family:Georgia,serif}.ae-story-text small{color:#d5ba89;letter-spacing:.12em;text-transform:uppercase}.ae-story-text h2{margin:4px 0 8px;color:#f3d79a}.ae-story-text p{margin:0 0 14px;line-height:1.55}
.ae-premium-card{border-color:#e5c678;box-shadow:0 0 60px #e5c67855,0 30px 80px #000}.ae-perks{margin:0 0 14px;padding:0;list-style:none;display:grid;gap:4px;font:13px system-ui,sans-serif;color:#efe6d0}
.ae-confetti{position:absolute;top:-12px;width:8px;height:14px;border-radius:2px;animation:aeFall 2.6s ease-in forwards;pointer-events:none}@keyframes aeFall{to{transform:translateY(105vh) rotate(540deg);opacity:.2}}

.ae-bag-merge{display:flex;align-items:center;gap:10px;width:100%;min-height:52px;margin:8px 0;padding:8px 12px;text-align:left;border-radius:12px;border:1px solid #b4975666;background:#ffffff0a;color:inherit;font:inherit;cursor:pointer}.ae-bag-merge b{display:block;font-size:13px}.ae-bag-merge small{display:block;font-size:11px;opacity:.75}.ae-bag-merge.has-pairs{border-color:#e5c678;background:linear-gradient(100deg,#3a2c14cc,#1a1510cc);box-shadow:0 0 14px #e5c67833}
html[data-interface=fantasy] .ae-bag-merge{background:#2a2117;color:#f3e6c4;border-color:#a28a52}html[data-interface=fantasy] .ae-bag-merge.has-pairs{background:linear-gradient(#c79a3e,#8f6a24);color:#1a1306;border-color:#e5ce96}html[data-interface=fantasy] .ae-bag-merge.has-pairs .ae-coop-go{color:#1a1306}

/* Layering: keep every full-screen modal above the bottom navigation (140) while restoring the original
   relative order between modal levels, and keep the option picker (opened from inside modals) on top. */
.fixed.inset-0.z-50{z-index:150!important}.fixed.inset-0.z-\[60\]{z-index:152!important}.fixed.inset-0.z-\[70\]{z-index:154!important}
.fixed.inset-0.z-\[80\]{z-index:156!important}.fixed.inset-0.z-\[100\]{z-index:158!important}
.selection-backdrop{z-index:195!important}
.ae-story{z-index:185!important}

/* item tiles: rarity colors, badges */
[data-ae-rarity=common]{--ae-r:#9ca3af}[data-ae-rarity=uncommon]{--ae-r:#22c55e}[data-ae-rarity=rare]{--ae-r:#3b82f6}[data-ae-rarity=epic]{--ae-r:#a855f7}[data-ae-rarity=legendary]{--ae-r:#f59e0b}[data-ae-rarity=mythic]{--ae-r:#ef4444}
.ae-tile{position:relative!important;box-shadow:inset 0 0 0 2px var(--ae-r),0 0 10px -2px var(--ae-r)!important;border-color:var(--ae-r)!important}
.ae-tile[data-ae-rarity=common]{box-shadow:inset 0 0 0 1px var(--ae-r)!important}
.ae-tile::after{content:"";position:absolute;left:0;right:0;bottom:0;height:3px;background:var(--ae-r);border-radius:0 0 6px 6px;pointer-events:none}
.ae-tile .inventory-bag-upgrade{display:none!important}
.ae-b-better{position:absolute;top:3px;right:3px;z-index:4;padding:2px 4px;border-radius:6px;background:#064e3bf0;border:1px solid #34d399;color:#a7f3d0;font:800 9.5px/1 system-ui,sans-serif;pointer-events:none;box-shadow:0 0 8px #34d39966;white-space:nowrap}
[data-ae-asc]>.ae-b-better{top:21px}.ae-b-better i{font-style:normal}html[data-interface=fantasy] .ae-b-better i{display:none}html[data-interface=fantasy] .ae-b-better{padding:2px 3px;font-size:10px}
[data-ae-over] .ae-b-lvl{background:#7f1d1df0!important;color:#fecaca!important}.modern-item-card[data-ae-over]>div.justify-between>span:first-child{color:#f87171!important;font-weight:700}[data-ae-over]>img,[data-ae-over] img{filter:grayscale(.55) brightness(.8)}
.modern-item-card .ae-badges .ae-b-up,.modern-item-card .ae-badges .ae-b-lvl{display:none}
.ae-bag-sort{grid-column:1/-1;order:-100000;display:flex;flex-wrap:wrap;align-items:center;gap:5px;margin:2px 0 4px;font:600 11px system-ui,sans-serif}.ae-bag-sort>span{opacity:.75;margin-right:2px}
.ae-bag-sort button{min-height:28px!important;padding:3px 10px!important;border-radius:14px!important;border:1px solid #ffffff2e!important;background:#0000004d!important;color:inherit!important;font:600 11.5px system-ui,sans-serif!important;cursor:pointer}
.ae-bag-sort button.is-on{border-color:#f0cf7a!important;background:#f0cf7a2e!important;color:#ffe9b0!important}
html[data-interface=modern] .ae-bag-sort button.is-on{border-color:#38bdf8!important;background:#0c4a6e!important;color:#e0f2fe!important}
html[data-interface=fantasy] .ae-bag-sort{color:#3b2a14}html[data-interface=fantasy] .ae-bag-sort button{background:#2a2117!important;color:#f3e6c4!important;border-color:#a28a52!important}html[data-interface=fantasy] .ae-bag-sort button.is-on{background:linear-gradient(#c79a3e,#8f6a24)!important;color:#1a1306!important}
.ae-bag-sort[data-better]:not([data-better=''])::after{content:attr(data-better);flex-basis:100%;color:#34d399;font-size:11px;font-weight:700}html[data-interface=fantasy] .ae-bag-sort[data-better]:not([data-better=''])::after{color:#166534}
.ae-hide-note{display:none!important}
.ae-bag-tools{display:grid!important;grid-template-columns:1fr 1fr;gap:6px!important}.ae-bag-tools>.ae-bag-tools-h{grid-column:1/-1}
.ae-bag-tools .ae-bag-merge{margin:0!important;min-height:48px!important;padding:6px 8px!important;gap:7px!important}.ae-bag-tools .ae-bag-merge small,.ae-bag-tools .ae-bag-merge .ae-coop-go{display:none!important}.ae-bag-tools .ae-bag-merge b{font-size:12px!important;line-height:1.2}
.ae-bag-tools .ae-forge-entry small{display:block!important;font-size:10px!important;line-height:1.2;opacity:.8}.ae-bag-tools .ae-bag-merge .ae-entry-icon{flex:0 0 26px;width:26px;height:26px;font-size:18px}
.ae-clan-today{grid-column:1/-1;display:flex;flex-direction:column;gap:5px;padding:8px;border-radius:14px;border:1px solid #e5c67855;background:linear-gradient(160deg,#2a2112cc,#14110bcc)}
.ae-today-h{display:flex;align-items:baseline;justify-content:space-between;padding:0 2px}.ae-today-h b{font-size:13.5px;color:#ffe9b0}.ae-today-h small{font-size:11px;opacity:.7}
.ae-today-row{display:flex;align-items:center;gap:8px;width:100%;min-height:44px;padding:5px 8px;border-radius:10px;border:1px solid #ffffff1c;background:#0000003d;color:inherit;text-align:left;font:inherit;cursor:pointer}
.ae-today-row b{display:block;font-size:12.5px;line-height:1.2}.ae-today-row small{display:block;font-size:10.5px;opacity:.75;line-height:1.25;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.ae-today-row.is-reward{border-color:#facc15aa;background:#3a2c0f99;box-shadow:0 0 10px #facc1533}.ae-today-row.is-urgent{border-color:#f87171aa}
.ae-today-ic{flex:0 0 26px;font-size:19px;text-align:center}.ae-today-go{flex:none;font-size:18px;opacity:.6}
.ae-today-more{align-self:center;min-height:28px!important;padding:2px 14px!important;border-radius:14px!important;border:1px solid #ffffff2e!important;background:#0000004d!important;color:inherit!important;font:600 11.5px system-ui,sans-serif!important}
.ae-today-empty{font-size:12px;opacity:.8;padding:4px 2px}
html[data-interface=modern] .ae-clan-today{border-color:#2b3a52;background:#0d1524}html[data-interface=modern] .ae-today-h b{color:#e2e8f0}html[data-interface=modern] .ae-today-row{background:#111a2b;border-color:#2b3a52}html[data-interface=modern] .ae-today-row.is-reward{border-color:#facc15aa;background:#2a230e}
html[data-interface=fantasy] .ae-clan-today{border-color:#a28a52;background:#2a2117;color:#f3e6c4}
.ae-clan-xp{position:relative;height:16px;margin:4px 0 2px;border-radius:8px;background:#ffffff14;overflow:hidden;border:1px solid #ffffff1f}.ae-clan-xp i{position:absolute;inset:0 auto 0 0;background:linear-gradient(90deg,#a855f7,#f0cf7a);border-radius:8px}.ae-clan-xp small{position:relative;display:block;text-align:center;font:600 10px/14px system-ui,sans-serif;color:#fff;text-shadow:0 1px 2px #000}
.ae-place-badge.is-new{top:-4px!important;right:-3px!important;width:11px!important;height:11px!important;padding:0!important;border-radius:50%!important;background:#f6d77c!important;border:2px solid #2a1a05!important;box-shadow:0 0 8px #f6d77caa}
.ae-town-now{margin:10px 0 2px;padding:9px 10px;border-radius:14px;border:1px solid #e5c67855;background:linear-gradient(160deg,#2a2112cc,#14110bcc)}.ae-town-now-h{display:block;font-size:13px;color:#ffe9b0;margin-bottom:6px}
.ae-town-now-row{display:flex;flex-wrap:wrap;gap:6px}
.ae-town-chip{display:flex;flex-direction:column;align-items:flex-start;gap:1px;min-height:40px;padding:4px 10px!important;border-radius:12px!important;border:1px solid #ffffff2e!important;background:#0000004d!important;color:#fff!important;font:inherit;text-align:left;cursor:pointer}
.ae-town-chip small{font:600 9.5px system-ui,sans-serif;opacity:.7;text-transform:uppercase;letter-spacing:.03em}.ae-town-chip span{font:700 12px system-ui,sans-serif}
.ae-town-chip.is-ready{border-color:#22c55e!important;background:#14532d99!important}.ae-town-chip.is-warn{border-color:#ef4444!important;background:#7f1d1d99!important}.ae-town-chip.is-info{border-color:#f59e0b!important;background:#78350f80!important}
html[data-interface=modern] .ae-town-now{border-color:#2b3a52;background:#0d1524}html[data-interface=modern] .ae-town-now-h{color:#e2e8f0}
html[data-interface=fantasy] .ae-town-now{border-color:#a28a52;background:#2a2117}
[data-settlement-place]:last-of-type:nth-of-type(odd){grid-column:1/-1}
.ae-world-hint{display:flex;align-items:center;gap:8px;margin:10px 0;padding:9px 10px;border-radius:14px;border:1px solid #f59e0b88;background:linear-gradient(160deg,#3a2a0ccc,#1a140acc);color:#fde68a}
.ae-world-hint b{display:block;font-size:12.5px;color:#fff3c4}.ae-world-hint small{display:block;font-size:11.5px;opacity:.85;line-height:1.3}.ae-world-hint-ic{font-size:22px;flex:none}
.ae-world-hint .ae-btn{flex:none;min-height:36px!important;padding:6px 12px!important;font-size:12.5px!important}
.ae-world-hint-x{flex:none;width:26px!important;height:26px!important;min-width:0!important;min-height:0!important;padding:0!important;border-radius:50%!important;border:1px solid #ffffff33!important;background:#0006!important;color:#fff!important;font-size:15px!important;line-height:1}
html[data-interface=modern] .ae-quick-btn{flex-direction:column!important;justify-content:center!important;align-items:center!important;text-align:center!important;gap:3px!important;padding:6px 4px!important;min-width:0}
html[data-interface=modern] .ae-quick-btn b{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%;font-size:12px!important}
html[data-interface=fantasy] main details.leather-panel:not([open]){padding-top:2px!important;padding-bottom:2px!important}
.grid-cols-\\[1fr_1fr\\]{grid-template-columns:minmax(0,1fr) minmax(0,1fr)!important}.grid-cols-\\[1fr_1fr\\]>*{min-width:0}.grid-cols-\\[1fr_1fr\\] .truncate{white-space:normal!important;overflow:visible!important;text-overflow:clip!important;overflow-wrap:anywhere;line-height:1.25}
.grid-cols-\\[1fr_auto_auto\\]>:first-child{min-width:0;overflow-wrap:anywhere}
.game-header details.modern-appearance{display:none!important}
.world-travel-overlay,.fantasy-travel-overlay{min-height:100vh!important;min-height:calc(100dvh / var(--ae-zoom, 1))!important;bottom:auto!important}
.ae-cave-tag{display:inline-block;margin:3px 0 0 6px;padding:1px 8px;border-radius:9px;font:700 10.5px/16px system-ui,sans-serif;vertical-align:middle;white-space:nowrap}
.ae-cave-tag.is-best{background:#14532d;color:#bbf7d0;border:1px solid #22c55e}.ae-cave-tag.is-hard{background:#7f1d1d;color:#fecaca;border:1px solid #ef4444}.ae-cave-tag.is-easy{background:#ffffff14;color:#cbd5e1;border:1px solid #ffffff26}
.ae-boss-tip{margin:8px 0;padding:9px 11px;border-radius:12px;border:1px solid #f59e0b88;background:#3a2a0ccc;color:#fde68a;text-align:left}.ae-boss-tip b{display:block;font-size:13px;color:#fff3c4}.ae-boss-tip small{display:block;font-size:11.5px;line-height:1.35;opacity:.9;margin-top:2px}
.ae-comp-wage{flex-wrap:wrap!important}.ae-comp-wage>.ae-grow{flex-basis:100%!important}.ae-comp-wage>.ae-btn{flex:1 1 0!important}
.ae-comp-best{margin:6px 0!important;animation:none}
.ae-comp-more{margin-top:6px}.ae-comp-more>summary{cursor:pointer;font-size:12px;opacity:.75;padding:4px 2px;list-style:none}.ae-comp-more>summary::-webkit-details-marker{display:none}.ae-comp-more[open]>summary{opacity:1}
.ae-shift-yield{display:block;margin-top:3px;font:600 10.5px/1.3 system-ui,sans-serif;color:#86efac;opacity:.95}
.ae-vein-hidden{display:none!important}
.ae-veins-toggle{width:100%;min-height:42px;margin:4px 0;padding:8px 12px!important;border-radius:12px!important;border:1px dashed #ffffff40!important;background:#0000003d!important;color:inherit!important;font:600 12.5px system-ui,sans-serif!important;cursor:pointer}
div:has(>img[class*="fishing-water"]){aspect-ratio:auto!important;height:150px!important}
.ae-rod-needs{display:flex;flex-direction:column;gap:4px;margin:4px 0 6px;padding:7px 9px;border-radius:10px;border:1px solid #ffffff1f;background:#0000002e}.ae-rod-needs>small{font-size:11px;opacity:.7}
.ae-rod-need{display:flex;align-items:center;gap:7px;font-size:12px}.ae-rod-need b{font-weight:600}.ae-rod-need small{opacity:.7;font-size:11px;flex:1}.ae-rod-need.is-ok{opacity:.75}.ae-rod-need .ae-pill-btn{min-height:28px!important;padding:2px 10px!important;font-size:11.5px!important}
.ae-sc-intent{white-space:normal!important;overflow:visible!important;text-overflow:clip!important;line-height:1.25;text-align:right}
html[data-in-combat] main .border-cyan-500\\/20.text-\\[10px\\].font-mono:has(>span){display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr));gap:4px 8px!important;align-items:start}html[data-in-combat] main .border-cyan-500\\/20.text-\\[10px\\].font-mono:has(>span)>span{min-width:0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ae-season-head{display:flex;flex-direction:column;gap:6px}.ae-season-warn{border-color:#f59e0b88!important;background:#3a2a0c99!important}.ae-season-warn b{color:#fde68a}
.ae-season-step{display:flex;align-items:center;gap:8px;margin:5px 0;padding:7px 9px;border-radius:12px;border:1px solid #ffffff1f;background:#0000002e}.ae-season-step b{display:block;font-size:12.5px}.ae-season-step small{font-size:10.5px;opacity:.65}
.ae-season-step.is-open{border-color:#22c55e;background:#14532d55}.ae-season-step.is-got{opacity:.55}.ae-season-step.is-big{border-color:#f0cf7a88}
.ae-season-n{flex:0 0 30px;height:30px;display:grid;place-items:center;border-radius:50%;background:#ffffff14;font:800 12px system-ui}.ae-season-step.is-big .ae-season-n{background:#f0cf7a;color:#2a1a05}
.ae-season-row{display:flex;align-items:center;gap:8px;padding:6px 8px;border-bottom:1px solid #ffffff12;font-size:12.5px}.ae-season-row.is-me{background:#f0cf7a22;border-radius:8px}
.ae-mentor-steps{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:6px;margin:8px 0}.ae-mentor-step{display:flex;flex-direction:column;gap:3px;padding:7px;border-radius:10px;border:1px solid #ffffff1f;background:#0000002e;font-size:12px}
.ae-mentor-step.is-open{border-color:#22c55e}.ae-mentor-step.is-got{opacity:.55}.ae-mentor-step small{opacity:.75}.ae-mentor-step .ae-btn{min-height:30px!important;padding:3px 8px!important;font-size:12px!important}
.ae-boon-pick{position:sticky;top:0;z-index:5;margin:0 0 8px;padding:9px;border-radius:14px;border:2px solid #f0cf7a;background:linear-gradient(160deg,#3a2c14f5,#1a140af5);box-shadow:0 8px 24px #000c}.ae-boon-pick>b{display:block;text-align:center;color:#ffe9b0;font-size:14px;margin-bottom:7px}
.ae-boon-row{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:6px}.ae-boon{display:flex;flex-direction:column;align-items:center;gap:2px;padding:8px 5px!important;border-radius:12px!important;border:1px solid #f0cf7a88!important;background:#0007!important;color:#fff!important;cursor:pointer;min-width:0}
.ae-boon>span{font-size:24px}.ae-boon>b{font-size:12px;line-height:1.15}.ae-boon>small{font-size:10.5px;opacity:.8;line-height:1.2;text-align:center}.ae-boon:active{transform:scale(.96)}
.ae-boon-chips{display:flex;flex-wrap:wrap;gap:4px;margin:6px 0}.ae-boon-chips>span{width:28px;height:28px;display:grid;place-items:center;border-radius:8px;background:#f0cf7a26;border:1px solid #f0cf7a66;font-size:15px}
.ae-chars{display:flex;flex-direction:column;gap:8px}.ae-char{display:flex;align-items:center;gap:10px;padding:10px;border-radius:12px;border:1px solid #ffffff22;background:#0000002e}.ae-char.is-on{border-color:#c9a35a;box-shadow:0 0 0 1px #c9a35a55 inset}.ae-char small{display:block;font-size:10.5px;opacity:.7}.ae-char b{display:block;font-size:14px}.ae-char .ae-avatar{width:48px;height:48px;flex:0 0 48px}.ae-char-plus{flex:0 0 48px;height:48px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:22px;border:2px dashed #c9a35a88}.ae-char.is-locked{opacity:.7}.ae-path-pill{position:fixed;left:12px;bottom:84px;z-index:60;padding:9px 13px;border-radius:999px;border:1px solid #c9a35a;background:linear-gradient(#2a2112,#15110a);color:#ffe6a8;font:700 12.5px system-ui,sans-serif;box-shadow:0 4px 14px #000a}.ae-path-pill.has-gift{animation:aePathPulse 1.6s ease-in-out infinite}@keyframes aePathPulse{50%{box-shadow:0 0 0 4px #f0cf7a55,0 4px 14px #000a}}.ae-path-bar{height:8px;border-radius:6px;background:#ffffff1a;overflow:hidden;margin:4px 0 10px}.ae-path-bar i{display:block;height:100%;background:linear-gradient(90deg,#c99a3c,#f0cf7a)}.ae-path-step{display:flex;align-items:center;gap:10px;padding:9px;margin:6px 0;border-radius:12px;border:1px solid #ffffff1f;background:#0000002e}.ae-path-step.is-ready{border-color:#f0cf7a;box-shadow:0 0 0 1px #f0cf7a55 inset}.ae-path-step.is-claimed{opacity:.6}.ae-path-step b{display:block;font-size:13.5px}.ae-path-step small{display:block;font-size:11px;opacity:.8;line-height:1.35}.ae-path-gift{font-size:11px;color:#f0cf7a;margin-top:2px}.ae-path-ico{flex:none;font-size:22px;width:30px;text-align:center}.ae-bot-toggle{display:flex;align-items:center;gap:10px;margin-top:12px;padding:10px;border-radius:12px;border:1px solid #ffffff22;background:#0000002e}.ae-bot-toggle b{display:block;font-size:13px}.ae-bot-toggle small{display:block;font-size:11px;opacity:.8}.ae-board-strip{display:flex!important;flex-direction:column;gap:2px;width:100%;text-align:left;padding:7px 12px!important;border:0!important;border-bottom:1px solid #ffffff1a!important;background:linear-gradient(90deg,#2a211299,#0000)!important;color:inherit!important;font:inherit;cursor:pointer}.ae-board-strip b{font:700 11.5px system-ui,sans-serif;color:#9ee6a8}.ae-board-strip span{font-size:11.5px;opacity:.9;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ae-board-row{display:flex;gap:9px;align-items:flex-start;padding:8px 9px;margin:5px 0;border-radius:10px;border:1px solid #ffffff1a;background:#0000002e}.ae-board-row.is-npc{opacity:.85}.ae-board-row span{font-size:13px;line-height:1.35}.ae-board-row small{display:block;font-size:10.5px;opacity:.6;margin-top:2px}.ae-board-ico{flex:none;font-size:18px;width:24px;text-align:center}.ae-new-badge{display:inline-block;margin-left:5px;padding:1px 5px;border-radius:6px;background:#22c55e;color:#04210f;font:900 9px/1.4 system-ui,sans-serif;letter-spacing:.5px;vertical-align:middle;flex:none}.ae-price-hint{display:flex;align-items:center;gap:8px;margin-top:6px;padding:8px 10px;border-radius:10px;border:1px solid #22c55e55;background:#22c55e14;font:600 11.5px/1.35 system-ui,sans-serif;color:#bbf7d0}.ae-price-hint span{flex:1}.ae-price-hint .ae-btn{flex:none;padding:6px 10px!important;font-size:11px}.ae-daily-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:6px;margin:6px 0 10px}.ae-daily-day{display:flex;flex-direction:column;align-items:center;gap:2px;padding:7px 4px;border-radius:10px;border:1px solid #ffffff22;background:#0000002e;text-align:center;min-height:86px}.ae-daily-day small{font-size:10px;opacity:.75}.ae-daily-day b{font-size:9.5px;line-height:1.25;font-weight:600}.ae-daily-ico{font-size:20px;line-height:1.3}.ae-daily-day.is-today{border-color:#f0cf7a;box-shadow:0 0 0 2px #f0cf7a55,0 0 14px #f0cf7a44;background:#2a2112}.ae-daily-day.is-taken{opacity:.55}.ae-daily-day.is-big{grid-column:span 2;background:linear-gradient(#2a1d3a,#14101c);border-color:#b08cff88}.ae-daily-next{text-align:center;font-size:12.5px;opacity:.85}.ae-char-acts{display:flex;gap:6px;flex:none}.ae-char-del{min-width:40px;padding-left:8px!important;padding-right:8px!important}.ae-char-tag{flex:none;color:#7fd17f;font-weight:800;font-size:18px;padding:0 6px}.ae-char-back{margin:6px 0}\n.ae-roster-row{display:flex;align-items:center;gap:8px;width:100%;margin:4px 0;padding:7px 9px!important;border-radius:10px!important;border:1px solid #ffffff1f!important;background:#0000002e!important;color:inherit!important;text-align:left;font:inherit;cursor:pointer}
.ae-roster-row b{display:block;font-size:12.5px}.ae-roster-row small{display:block;font-size:10.5px;opacity:.75;line-height:1.3}.ae-roster-dot{flex:none;font-size:12px}
.ae-roster-days{flex:none;display:flex;flex-direction:column;align-items:center;min-width:34px}.ae-roster-days b{font-size:15px}.ae-roster-days small{font-size:9.5px;opacity:.65}
html[data-in-combat] div:has(>section.notification-onboarding-dialog){display:none!important}
.ae-coach{margin:6px 0;padding:8px 10px;border-radius:12px;border:1px solid #a78bfa;background:linear-gradient(160deg,#2e1065e6,#1e1b4be6);color:#ede9fe;font-size:12.5px;line-height:1.35}.ae-coach b{color:#fff}
.ae-coach-glow{box-shadow:0 0 0 2px #a78bfa,0 0 18px #a78bfacc!important;animation:ae-coach-pulse 1.4s ease-in-out infinite}@keyframes ae-coach-pulse{50%{box-shadow:0 0 0 3px #c4b5fd,0 0 26px #a78bfa}}
.ae-cls-how{display:block;margin-top:3px;font:600 9.5px/1.2 system-ui,sans-serif;opacity:.85;text-transform:none;letter-spacing:0;white-space:normal}
.ae-cls-legend{margin:4px 0 6px;font:600 11px system-ui,sans-serif;opacity:.8}
.registration-screen.ae-reg>div{display:flex;flex-direction:column;gap:14px}.registration-screen.ae-reg>div>*{margin-top:0!important;margin-bottom:0!important}
.registration-screen.ae-reg>div>div:first-child{order:0}
.registration-screen.ae-reg>div>div:has(>input){order:1;padding:12px;border-radius:14px;border:1px solid #c9a35a99;background:linear-gradient(#1b1710,#0d0f12);box-shadow:0 0 0 3px #c9a35a1f}
.registration-screen.ae-reg>div>div:has(>input)>label{font-size:0!important;letter-spacing:0}.registration-screen.ae-reg>div>div:has(>input)>label::before{content:"✍️ Имя героя";font:800 14px system-ui,sans-serif;color:#ffe6a8;text-transform:none}
.registration-screen.ae-reg>div>div:has(>input)::after{content:"Нажмите на поле и введите своё имя — его увидят другие игроки.";display:block;margin-top:6px;font:500 11px system-ui,sans-serif;opacity:.7}
.registration-screen.ae-reg input[data-ae-name]{font-size:17px!important;padding:12px 14px!important;border-color:#c9a35a!important}
.registration-screen.ae-reg .registration-hero-art{order:2;width:100%!important;max-width:360px!important;margin:0 auto!important;height:240px!important;max-height:240px;aspect-ratio:auto!important;background:#0a0f1d!important}.registration-screen.ae-reg .registration-hero-art.ae-has-art>img:not(.ae-reg-art){display:none!important}.registration-screen.ae-reg .registration-hero-art img.ae-reg-art{position:absolute!important;inset:0!important;width:100%!important;height:100%!important;max-width:none!important;object-fit:cover!important;object-position:center 15%!important;opacity:1!important;z-index:0}.registration-screen.ae-reg .registration-hero-art>div{z-index:1}
.ae-reg-hook{margin:8px auto 0;max-width:340px;padding:8px 12px;border-radius:12px;border:1px solid #c9a35a66;background:#c9a35a14;font:700 12.5px/1.35 system-ui,sans-serif;color:#ffe6a8}.ae-reg-name{position:absolute;top:10px;left:12px;right:12px;font:900 20px Georgia,serif;color:#ffe6a8;text-shadow:0 2px 8px #000,0 0 18px #000;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ae-reg-name.is-empty{opacity:.55;font-style:italic}
.registration-screen.ae-reg>div>div:has(.grid){order:3}
.registration-screen.ae-reg>div>div.rounded-xl{order:4}
.registration-screen.ae-reg>div>button.ui-primary{order:5;position:sticky;bottom:8px;z-index:5;box-shadow:0 -10px 24px #07090e,0 6px 18px #000a;font-size:16px!important;padding:15px!important}
.registration-screen.ae-reg>div>section.registration-interface-switch{order:6;padding:8px!important}.registration-screen.ae-reg>div>button:not(.ui-primary){order:7}
.registration-screen.ae-reg button:has(>.ae-reg-portrait){display:flex!important;flex-direction:column;align-items:center}.registration-screen.ae-reg button:has(>.ae-reg-portrait)>svg{display:none!important}.ae-reg-portrait,.registration-screen.ae-reg .registration-class-portrait{order:-1;width:52px!important;height:52px!important;border-radius:8px!important;overflow:hidden;object-fit:cover;object-position:center top;border:1px solid #c9a35a66!important;margin-bottom:5px}.registration-screen.ae-reg .registration-class-portrait img{object-fit:cover;object-position:center top}
.ae-badges{position:absolute;inset:0;pointer-events:none;z-index:3;font:700 10px/1 system-ui,sans-serif}
.ae-badges b{position:absolute;padding:2px 4px;border-radius:6px;background:#000c;color:#fff;text-shadow:0 1px 1px #000}
.ae-b-up{top:3px;left:3px;color:#fde68a!important}.ae-b-asc{top:3px;right:3px;color:#fcd34d!important;background:#3b2a05e6!important}.ae-b-lvl{bottom:5px;left:3px;color:#cbd5e1!important}
.modern-item-card .ae-badges .ae-b-lvl{bottom:auto;top:24px}
/* land icons */
img.ae-land-icon{width:40px!important;height:40px!important;border-radius:50%;object-fit:cover}
.region-map-seal img.ae-land-icon{width:44px!important;height:44px!important}
.ae-land-box{width:44px!important;height:44px!important;border:0!important;background:none!important;padding:0!important}
.region-dispatch .region-dispatch-name{font-size:15px!important;line-height:1.2!important;margin:0!important}.region-dispatch .region-starter-stamp{font-size:9px!important}.region-dispatch .region-dispatch-meta{font-size:11px!important}
.region-dispatch-heading{margin-bottom:2px!important}.region-dispatch>.pt-1{padding-top:0!important}
.ae-duel-panel{max-height:96vh!important}
.ae-arena{position:relative;border-radius:14px;padding:10px;background:linear-gradient(#0009,#000c),url(/assets/arena-D132A-sN.webp) center/cover;border:1px solid #c9a35a55;margin-bottom:8px}
.ae-arena-turn{position:absolute;top:8px;right:10px;font:700 11px system-ui,sans-serif;color:#e5c678;background:#0008;padding:3px 8px;border-radius:999px}
.ae-duelist{display:flex;gap:10px;align-items:flex-end}.ae-duelist.is-me{flex-direction:row-reverse;text-align:right}
.ae-duelist-img{width:96px;height:130px;object-fit:contain;object-position:bottom;filter:drop-shadow(0 6px 10px #000c)}.ae-duelist.is-foe .ae-duelist-img{transform:scaleX(-1)}
.ae-duelist-info{flex:1;min-width:0;display:flex;flex-direction:column;gap:4px}.ae-duelist-info b{color:#f3e2b6;font:700 15px Georgia,serif}.ae-duelist-info small{color:#cbb98f;font-size:11px}
.ae-duelist.is-me .ae-chips{justify-content:flex-end}
.ae-vs{text-align:center;font:900 18px Georgia,serif;color:#e5c678;text-shadow:0 0 12px #e5c67888;margin:2px 0}
.ae-spell.is-ready{border-color:#ffd36a!important;box-shadow:0 0 14px #ffd36a55}
.ae-duel-log .is-me{color:#f3d79a}.ae-duel-log .is-foe{color:#ff9a8a}
/* modern «Меню»: compact tiles in the game's style */
.mechanics-group{background:none!important;border:0!important;box-shadow:none!important;padding:0!important;margin-top:14px!important}
.mechanics-group>header{display:flex;align-items:baseline;justify-content:space-between;gap:8px;margin-bottom:8px}.mechanics-group>header h2{margin:0}.mechanics-group>header p{margin:0;font-size:11px!important}
.mechanics-grid{display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:8px!important}
.mechanics-entry{position:relative!important;display:block!important;border:0!important;background:none!important;padding:0!important;box-shadow:none!important}
.mechanics-entry>button:first-child{width:100%!important;min-height:66px;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;gap:5px!important;padding:8px 4px!important;border:1px solid #b08d4f8c!important;border-radius:10px!important;background:linear-gradient(#2a241a,#18150f)!important;text-align:center!important;color:#f0e2c2!important}
.mechanics-entry>button:first-child>span[aria-hidden="true"]:last-child:not(.reference-icon){display:none!important}
.mechanics-entry-label{font-size:12px!important;line-height:1.2!important;word-break:normal!important;overflow-wrap:normal!important;hyphens:none!important;white-space:normal}
.mechanics-pin{position:absolute!important;top:2px!important;right:2px!important;width:22px!important;height:22px!important;min-width:0!important;min-height:0!important;padding:0!important;border:0!important;background:none!important;font-size:12px!important;line-height:22px!important;opacity:.55;z-index:1}
.mechanics-entry:has(.mechanics-pin[aria-pressed="true"]),.mechanics-entry:has(.mechanics-pin[aria-label$=": Герой"]){display:none!important}
.mechanics-menu-scroll>.mechanics-utilities{display:grid!important;grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:8px!important;margin-top:14px!important;background:none!important;border:0!important;padding:0!important}
.mechanics-menu-scroll>.mechanics-utilities>button{min-height:58px;display:flex!important;flex-direction:column!important;align-items:center!important;justify-content:center!important;gap:4px!important;padding:8px 4px!important;border:1px solid #b08d4f8c!important;border-radius:10px!important;background:linear-gradient(#2a241a,#18150f)!important;color:#f0e2c2!important;font-size:12px!important;text-align:center!important;width:auto!important}
.mechanics-menu-scroll>.mechanics-utilities>button.ae-hide,.mechanics-group .mechanics-entry.ae-dup,.mechanics-menu-scroll>.mechanics-group.ae-empty{display:none!important}
.mechanics-entry:has(.mechanics-pin[aria-label$=": Спутники"]) .reference-icon{background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 28' fill='none' stroke='%23efe3c6' stroke-width='1.8' stroke-linecap='round' stroke-linejoin='round'%3E%3Ccircle cx='8.5' cy='11' r='2.3'/%3E%3Ccircle cx='12.5' cy='6.8' r='2.3'/%3E%3Ccircle cx='17.5' cy='6.8' r='2.3'/%3E%3Ccircle cx='21.5' cy='11' r='2.3'/%3E%3Cpath d='M9.5 20.5c0-3.3 2.4-6.5 5.5-6.5s5.5 3.2 5.5 6.5c0 2.1-2 2.6-3.1 2.3-1-.3-1.5-.7-2.4-.7s-1.4.4-2.4.7c-1.1.3-3.1-.2-3.1-2.3z'/%3E%3C/svg%3E") center/25px 25px no-repeat}.mechanics-entry:has(.mechanics-pin[aria-label$=": Спутники"]) .reference-icon>*{visibility:hidden}
.ae-line-icon{width:25px;height:25px;display:inline-flex!important;align-items:center;justify-content:center;color:inherit}
.modern-resource[data-ae-cur] > span:first-child svg{display:none}
.modern-resource[data-ae-cur] > span:first-child{width:34px!important;height:28px!important;flex:0 0 34px!important;margin-right:2px;background:center/contain no-repeat}
.modern-resource[data-ae-cur=gold] > span:first-child{background-image:url(/assets/sprites/generated/ui/icons/gold-g4.webp)}.modern-resource[data-ae-cur=gold] b{color:#f6cf6b}
.modern-resource[data-ae-cur=silver] > span:first-child{background-image:url(/assets/sprites/generated/ui/icons/silver-g4.webp)}.modern-resource[data-ae-cur=silver] b{color:#d7dde6}
/* art pack (Gemini): new gold coin and crown everywhere the game shows them; files are immutable, so the new art has new names */
img[src$="/ui/icons/gold.webp"]{content:url(/assets/sprites/generated/ui/icons/gold-g4.webp);object-fit:contain}
img[src$="/ui/icons/crown.webp"]{content:url(/assets/sprites/generated/ui/icons/crown-g4.webp);object-fit:contain}
.ae-land-sum{padding:44px 8px 8px;border-radius:14px;background:linear-gradient(#0000 0,#000a 55%,#000d),url(/assets/banners/banner-citadel.webp) center 30%/cover}
img[src$="/ui/icons/silver.webp"]{content:url(/assets/sprites/generated/ui/icons/silver-g4.webp);object-fit:contain}
img[src$="/ui/icons/energy.webp"]{content:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z' fill='%23ffd23a' stroke='%23b8860b' stroke-width='1' stroke-linejoin='round'/%3E%3C/svg%3E");object-fit:contain;filter:drop-shadow(0 0 3px #ffb80088)}
html[data-interface=fantasy] header.game-header .shell-currencies img,html[data-interface=fantasy] header.game-header .shell-energy img{width:21px!important;height:21px!important;max-width:none!important}
html[data-interface=fantasy] header.game-header .shell-hero-button{position:relative}
html[data-interface=fantasy] header.game-header .shell-hero-portrait{box-shadow:0 0 0 1px #2b2418,0 0 10px #d9b35a55}
html[data-interface=fantasy] header.game-header .shell-hero-button::after{content:"";position:absolute;left:-4px;top:-6px;width:22px;height:28px;background:url(/assets/sprites/generated/ui/icons/crest-g4.webp) center/contain no-repeat;filter:drop-shadow(0 1px 2px #000c);pointer-events:none}
html[data-interface=fantasy] header.game-header .shell-hero-button span.truncate:not(.shell-hero-class){font-family:Georgia,'Times New Roman',serif;font-size:15.5px!important;font-weight:700!important;color:#e7c578!important}
html[data-interface=fantasy] header.game-header .progress-track .progress-fill{background:linear-gradient(90deg,#7d5f27,#d7b462 70%,#f0d58a)!important}
/* modern header after the art pack mockup: dark bevelled plate, gold round portrait with a crest, level pill, gold XP bar, round resource pills */
html[data-interface=modern] header.game-header .modern-header-inner>.flex{position:relative;padding:10px 6px 10px 10px!important;border-radius:12px;background:linear-gradient(180deg,#202228,#121318)!important;border:1px solid #5c4d33;box-shadow:inset 0 1px #ffffff14,inset 0 -1px #0008,0 6px 16px #0006;clip-path:polygon(0 0,calc(100% - 10px) 0,100% 10px,100% calc(100% - 10px),calc(100% - 10px) 100%,0 100%)}
html[data-interface=modern] header.game-header .modern-profile{position:relative;flex:1 1 auto;gap:12px!important}
html[data-interface=modern] header.game-header .modern-profile>div{flex:1 1 auto}
html[data-interface=modern] header.game-header img.modern-avatar{width:60px!important;height:60px!important;border-radius:50%!important;object-fit:cover;border:3px solid #b8924a!important;box-shadow:0 0 0 2px #2b2418,0 0 0 3px #7a6236,0 0 12px #d9b35a55!important;background:#15161a}
html[data-interface=modern] header.game-header .modern-profile::after{content:"";position:absolute;left:44px;top:-6px;width:22px;height:28px;background:url(/assets/sprites/generated/ui/icons/crest-g4.webp) center/contain no-repeat;filter:drop-shadow(0 1px 2px #000c);pointer-events:none}
html[data-interface=modern] header.game-header .modern-profile strong{font-family:Georgia,'Times New Roman',serif!important;font-size:19px!important;font-weight:700!important;color:#e7c578!important;text-shadow:0 1px 0 #000a;letter-spacing:.2px}
html[data-interface=modern] header.game-header .modern-profile span.text-xs{display:inline-flex!important;align-items:center;margin-top:3px;padding:2px 10px;border-radius:999px;background:#0c0d10;border:1px solid #ffffff1c;color:#efe4c8!important;font-weight:700;font-size:12.5px!important}
html[data-interface=modern] header.game-header .modern-exp{height:9px!important;margin-top:7px!important;max-width:none!important;width:100%!important;border-radius:2px!important;background:#0a0a0c!important;border:1px solid #8a7444!important;box-shadow:inset 0 1px 2px #000;clip-path:polygon(5px 0,calc(100% - 5px) 0,100% 50%,calc(100% - 5px) 100%,5px 100%,0 50%)}
html[data-interface=modern] header.game-header .modern-exp>span{background:linear-gradient(90deg,#7d5f27,#d7b462 70%,#f0d58a)!important;border-radius:0!important}
html[data-interface=modern] header.game-header .ae-head-tools{align-self:stretch;display:flex;align-items:center;padding-left:6px;border-left:1px solid #ffffff17}
html[data-interface=modern] header.game-header .ae-head-tools button{color:#d9b768!important}
html[data-interface=modern] header.game-header .modern-resources{display:grid!important;grid-template-columns:minmax(0,1.45fr) minmax(0,.8fr) minmax(0,1.35fr)!important;gap:8px!important;margin-top:10px!important}
html[data-interface=modern] header.game-header .modern-resource{min-width:0!important}
html[data-interface=modern] header.game-header .modern-resource{min-height:46px!important;border-radius:999px!important;background:linear-gradient(180deg,#262930,#15171c)!important;border:1px solid #3c414c!important;box-shadow:inset 0 1px #ffffff14,0 3px 8px #0005!important;padding:0 8px 0 5px!important;gap:5px!important}
html[data-interface=modern] header.game-header .modern-resource b{font-size:clamp(12px,3.5vw,16.5px)!important;color:#eef0f3!important;font-weight:700;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
html[data-interface=modern] header.game-header .modern-resource[data-ae-cur]>span:first-child{width:clamp(24px,7.5vw,32px)!important;height:clamp(24px,7.5vw,32px)!important;flex:0 0 auto!important;margin-right:0!important}
html[data-interface=modern] header.game-header .modern-resource>svg.lucide-zap{flex:0 0 auto;width:clamp(20px,6.5vw,26px)!important;height:clamp(20px,6.5vw,26px)!important;color:#ffd23a!important;fill:#ffd23a!important;filter:drop-shadow(0 0 4px #ffb80088)}
html[data-interface=modern] header.game-header .modern-resource>svg.lucide-plus{flex:0 0 auto;width:20px!important;height:20px!important;padding:3px;border-radius:50%;background:#0d0e11;border:1px solid #ffffff22;color:#e8d29a;margin-left:auto}
/* battle mode: the add-on panel becomes a copy of the game's own combat screen */
.ae-backdrop.ae-battle-backdrop{padding:0!important;background:none!important;align-items:stretch!important;z-index:35!important;top:var(--bv-top,0)!important}
.ae-battle-backdrop .ae-panel.ae-battle-mode{top:var(--bv-top,0)!important;height:auto!important}
.ae-panel.ae-battle-mode .ae-head{display:none!important}
.ae-panel.ae-battle-mode{position:fixed!important;inset:0!important;width:100%!important;max-width:none!important;max-height:none!important;height:100%!important;border-radius:0!important;border:0!important;box-shadow:none!important;background-color:var(--bv-bg,#0b0d10)!important;background-image:var(--bv-bgi,none)!important;display:flex;flex-direction:column}
.ae-panel.ae-battle-mode .ae-head{position:absolute;top:8px;right:8px;z-index:6;padding:0!important;border:0!important;background:none!important}.ae-panel.ae-battle-mode .ae-head h2{display:none}
.ae-panel.ae-battle-mode .ae-head .ae-x{width:30px;height:30px;border-radius:50%;background:#000a;border:1px solid #ffffff33}
.ae-panel.ae-battle-mode>.ae-body{flex:1;overflow:auto;padding:0 0 calc(var(--bv-nav,70px) + 24px + env(safe-area-inset-bottom))!important;max-height:none!important}

.ae-bv .ae-act-cd{position:absolute;inset:0;display:none;align-items:center;justify-content:center;color:#fff;font:700 13px system-ui,sans-serif;font-style:normal;pointer-events:none;border-radius:inherit}
.ae-bv .ae-bv-sec{position:relative;overflow:hidden}.ae-bv-timer{display:block;font-size:10.5px;color:#e5c678;margin-top:2px}
.ae-bv-party{margin-top:8px;display:flex;flex-direction:column;gap:6px}.ae-bv-members{display:flex;flex-direction:column;gap:6px}
.ae-bv-member{display:flex;align-items:center;gap:8px;padding:6px 8px;border-radius:10px;background:#00000055;border:1px solid #ffffff1c}.ae-bv-member .ae-avatar{width:38px;height:38px}.ae-bv-member small{font-size:10.5px;opacity:.8}.ae-bv-member b{font-size:12.5px}
.ae-bv{max-width:448px;width:100%;margin:0 auto;box-sizing:border-box}
.ae-bv.modern-shell{background:none!important}.ae-bv.shell-main{padding-bottom:0!important;max-width:448px!important}.ae-bv-sub{display:block;font-size:10px;opacity:.75;font-weight:500;line-height:1.2;margin-top:2px;text-transform:none;letter-spacing:0}
.ae-bv .combat-action{position:relative;overflow:hidden}.ae-bv .combat-action:disabled,.ae-bv button:disabled{opacity:.5}
.ae-bv .ae-combo-glow{animation:ae-pulse .8s ease-in-out infinite;box-shadow:0 0 16px #ffd36a99!important;border-color:#ffd36a!important}
.ae-horde-panel{max-height:96vh!important}.ae-horde-panel.is-blood{background:linear-gradient(#2a0707,#120404)!important;border-color:#c0303099!important;box-shadow:0 0 40px #a0101066!important}
.ae-horde-hero{display:flex;flex-direction:column;gap:6px;padding:16px 14px;margin-bottom:10px;border-radius:14px;background:linear-gradient(#0008,#000c),url(/assets/arena-D132A-sN.webp) center/cover;border:1px solid #c9a35a55}
.ae-horde-hero b{font:800 22px Georgia,serif;color:#ffe6a8}.ae-horde-hero span{font-size:13px;color:#e9dcc0;line-height:1.4}
.ae-horde-go{display:flex!important;flex-direction:column;align-items:center;gap:2px;min-height:58px;margin:8px 0!important}.ae-horde-go b{font-size:16px}.ae-horde-go small{font-size:11px;opacity:.85}
.ae-horde-go.is-blood{background:linear-gradient(#7a1414,#3d0808)!important;border:1px solid #e0505099!important;color:#ffd9d0!important}
.ae-horde-top{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:6px}.ae-horde-kills b{display:block;font:900 26px/1 Georgia,serif;color:#ffe6a8}.ae-horde-kills small{font-size:11px;color:#bfae8c}
.ae-horde-loot{display:flex;gap:8px;flex-wrap:wrap;justify-content:flex-end;font:700 13px system-ui,sans-serif}.ae-horde-loot span{background:#ffffff12;border-radius:999px;padding:3px 8px}
.ae-horde-stage{position:relative;display:flex;gap:8px;align-items:flex-end;margin:8px 0;padding:10px;border-radius:14px;background:linear-gradient(#0007,#000b),url(/assets/arena-D132A-sN.webp) center/cover;border:1px solid #c9a35a44;min-height:250px}
.ae-horde-stage.is-blood{background:radial-gradient(circle at 80% 8%,#ff4a3a 0 26px,#ff4a3a55 27px,transparent 60px),linear-gradient(#3a0505aa,#000d),url(/assets/arena-D132A-sN.webp) center/cover;border-color:#e0505088}
.ae-horde-foe{flex:1;min-width:0;display:flex;flex-direction:column;align-items:center;gap:4px}.ae-horde-foe img{width:100%;max-width:170px;height:170px;object-fit:contain;filter:drop-shadow(0 8px 12px #000)}
.ae-avatar{width:56px;height:56px;border-radius:50%;object-fit:cover;object-position:center 20%;border:2px solid #c9a35a;background:#111;box-shadow:0 0 0 3px #0006}.ae-avatar.is-big{width:84px;height:84px;flex:0 0 84px}
.ae-header-avatar{border-radius:50%!important;object-fit:cover!important;object-position:center 20%!important;cursor:pointer}
.ae-prof-head{display:flex;gap:12px;align-items:center;margin-bottom:10px}.ae-prof-name{font:700 19px Georgia,serif;color:#f3e2b6}
.ae-title-badge{display:inline-block;margin-top:5px;padding:3px 10px;border-radius:999px;background:linear-gradient(#5a4316,#2c210b);border:1px solid #e5c678;color:#ffe6a8;font:700 12px system-ui,sans-serif}
.ae-prof-stats{display:flex;flex-wrap:wrap;gap:6px;margin:0 0 10px}.ae-prof-stats span{font-size:11.5px;padding:4px 8px;border-radius:999px;background:#ffffff10;border:1px solid #ffffff1c}
.ae-tabs{display:flex;gap:6px;margin:6px 0 10px}.ae-pill-btn{flex:1;padding:8px;border-radius:10px;border:1px solid #ffffff22;background:#ffffff0d;color:inherit;font:600 12.5px system-ui,sans-serif;cursor:pointer}.ae-pill-btn.is-on{border-color:#e5c678;background:#e5c67822;color:#ffe6a8}
.ae-avatar-grid{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:10px}.ae-avatar-pick{display:flex;flex-direction:column;align-items:center;gap:4px;padding:6px 2px;border:0;background:none;color:inherit;cursor:pointer}
.ae-avatar-pick small{font-size:10px;text-align:center;line-height:1.15;opacity:.85}.ae-avatar-pick.is-on .ae-avatar{border-color:#6fe39a;box-shadow:0 0 0 3px #6fe39a55}
.ae-title-row{display:flex;align-items:center;gap:10px;margin:6px 0}.ae-title-row.is-locked{opacity:.62}.ae-title-row.is-on{border-color:#e5c678!important;background:#e5c67814!important}.ae-title-row .ae-bar{margin-top:5px}
.ae-title-icon{font-size:24px;width:30px;text-align:center}
.ae-horde-player{flex:0 0 32%;display:flex;flex-direction:column;align-items:center;gap:4px}.ae-horde-player img{width:100%;height:170px;object-fit:contain;object-position:bottom;filter:drop-shadow(0 8px 12px #000)}.ae-horde-player .ae-bar{width:100%}
.ae-horde-player .ae-horde-name{font-size:13px}.ae-horde-foe .ae-horde-name{font-size:13px}
.ae-horde-foe.is-elite img{filter:drop-shadow(0 0 12px #e0913f) drop-shadow(0 8px 12px #000)}.ae-horde-foe.is-leader img{width:230px;height:230px;filter:drop-shadow(0 0 18px #ff5a5a) drop-shadow(0 8px 12px #000)}
.ae-horde-name{font:700 15px Georgia,serif;color:#f3e2b6;text-shadow:0 2px 4px #000;text-align:center}.ae-horde-foe .ae-bar{width:100%}
.ae-horde-queue{display:flex;flex-direction:column;gap:6px}.ae-horde-q{width:54px;height:54px;border-radius:12px;background:#0009;border:1px solid #ffffff22;display:flex;align-items:center;justify-content:center}.ae-horde-q img{width:48px;height:48px;object-fit:contain;opacity:.85}
.ae-horde-q.is-leader{border-color:#ff5a5a}.ae-horde-q.is-elite{border-color:#e0913f}
.ae-horde-me{margin:4px 0 8px}.ae-horde-me small{font-size:11px;color:#bfae8c}
.ae-horde-attack{background:linear-gradient(#8a6a2a,#4a3510)!important;border-color:#f0cf7a!important}.ae-horde-auto.is-on{background:linear-gradient(#1f6a4a,#0e3a28)!important;border-color:#6fe39a!important;animation:ae-pulse 1s ease-in-out infinite}
.ae-float.is-big{font-size:26px}
.ae-chat-coop{display:flex;align-items:center;gap:8px;cursor:default}.ae-chat-coop img{width:40px;height:40px;border-radius:50%;flex:0 0 40px}.ae-chat-coop .ae-btn{flex:0 0 auto;padding:7px 12px}
.ae-welcome .ae-story-card{max-height:92vh;display:flex;flex-direction:column}.ae-welcome .ae-story-card>img{max-height:28vh;object-fit:cover}.ae-welcome .ae-story-text{overflow:auto}
.ae-welcome-list{display:flex;flex-direction:column;gap:6px;margin:8px 0 12px;text-align:left}.ae-welcome-item{border:1px solid #c9a35a55;border-radius:10px;background:#0006;padding:8px 10px}
.ae-welcome-item summary{cursor:pointer;display:flex;flex-direction:column;gap:2px;list-style:none}.ae-welcome-item summary::-webkit-details-marker{display:none}.ae-welcome-item summary b{color:#f3e2b6;font:700 14px Georgia,serif}.ae-welcome-item summary small{color:#bfae8c;font-size:11px;text-transform:none;letter-spacing:0}
.ae-welcome-item .ae-news-text{margin-top:6px;font-size:12.5px}.ae-welcome .ae-story-text>.ae-row:last-child{gap:8px;position:sticky;bottom:-1px;margin:0 -16px -16px;padding:14px 16px 16px;background:linear-gradient(#14110d00,#14110d 22%,#14110d);box-shadow:0 30px 0 #14110d}
.ae-news h3{margin:2px 0 8px;font:700 17px Georgia,serif;color:#f3e2b6}.ae-news small{color:#bfae8c;font-size:11px}.ae-news-text{font-size:13.5px;line-height:1.5}.ae-news-text code{background:#ffd36a22;border:1px dashed #ffd36a88;border-radius:6px;padding:1px 6px;color:#ffe08a;cursor:pointer;font-weight:700}
.ae-news-text a{color:#7cc4ff}.ae-news-input{width:100%;min-height:140px;margin:6px 0;resize:vertical;font:13px/1.4 system-ui,sans-serif}[data-ae-news-btn],.ae-entry-btn{position:relative}
.ae-emoji-icon{font-size:22px;line-height:1;width:25px;height:25px;display:inline-flex!important;align-items:center;justify-content:center}
.mechanics-favorites>div>button{position:relative}.ae-unpin{position:absolute;top:2px;right:5px;color:#e5c678;font-size:12px;cursor:pointer}
/* modern interface: add-on controls in the modern look (slate cards, no fantasy gold) */
html[data-interface=modern] .ae-quick{gap:8px}
html[data-interface=modern] .ae-quick-btn{flex-direction:row!important;justify-content:flex-start!important;text-align:left!important;gap:8px!important;min-height:46px;padding:8px 10px!important;border:1px solid #2b3a52!important;border-radius:12px!important;background:#111a2b!important;color:#e2e8f0!important;font-family:inherit!important}
html[data-interface=modern] .ae-quick-btn span{font-size:18px!important}html[data-interface=modern] .ae-quick-btn b{color:#e2e8f0!important;font:600 12.5px system-ui,sans-serif!important}html[data-interface=modern] .ae-quick-btn small{display:none}
html[data-interface=modern] .ae-quick-btn:active{background:#18243a!important}
html[data-interface=modern] .ae-bag-merge{border:1px solid #2b3a52!important;border-radius:12px!important;background:#111a2b!important;color:#e2e8f0!important;font-family:system-ui,sans-serif!important}
html[data-interface=modern] .ae-bag-merge b{color:#e2e8f0!important}html[data-interface=modern] .ae-bag-merge small{color:#94a3b8!important}html[data-interface=modern] .ae-bag-merge.has-pairs{border-color:#22d3ee88!important}
html[data-interface=modern] section:has(>[data-ae-bag-merge]){border-color:#2b3a52!important;background:#0d1524!important}
html[data-interface=modern] .ae-qbadge{top:-6px;right:-6px}
/* modern «Мир»: compact header and current-land card */
html[data-interface=modern] .world-current-landscape{height:92px!important;max-height:92px!important;object-fit:cover!important}
/* «Мир»: the "go to the fields" card belongs to the Lands tab only */
.world-hub:not([data-world-section="lands"]) .world-current{display:none!important}
/* «Поселение»: compact place tiles, 3 per row */
/* «Сумка» (modern): smaller item tiles, 5 per row */
.modern-item-grid{grid-template-columns:repeat(5,minmax(0,1fr))!important;gap:5px!important}
.modern-item-card{min-height:0!important;padding:4px 3px 5px!important}.modern-item-card>div:nth-child(n+4){display:none!important}
.modern-item-card>div:first-child{height:32px!important;margin-top:2px!important}.modern-item-card>div:first-child img{width:32px!important;height:32px!important}
.modern-item-card>div:nth-child(2){min-height:22px!important;max-height:22px!important;font-size:8.5px!important;line-height:11px!important}.modern-item-card>div:nth-child(3){font-size:8.5px!important}
html[data-interface=modern] .world-current-body{padding:8px 10px!important}html[data-interface=modern] .world-current-body h2{font-size:17px!important;line-height:1.2!important;margin:0 0 4px!important}
.ae-qbadge{position:absolute;top:4px;right:6px;min-width:18px;height:18px;border-radius:9px;background:#e0443e;color:#fff;font:700 11px/18px system-ui,sans-serif;text-align:center;font-style:normal}
.ae-quest.is-done{border-color:#e5c67899}.ae-quest.is-claimed{opacity:.6}.ae-quest .ae-bar{margin:6px 0}
.ae-market-dep{margin-top:6px;width:100%}
.pet-artwork[aria-label="Эфирный пустотник"]{background:url(/assets/pets/art-pet_voidling.webp) center/cover no-repeat!important}.pet-artwork[aria-label="Эфирный пустотник"]>*{opacity:0!important}
.ae-pet-icon{color:transparent!important;background-size:cover;background-position:center;border-radius:12px;min-width:1.15em;min-height:1.15em;display:inline-block}
/* compact hunt mode picker */
.region-dispatch:not(.ae-modes-open) .hunting-mode-values,.region-dispatch:not(.ae-modes-open) .hunting-mode-lock,.region-dispatch:not(.ae-modes-open) p.hunting-mode-description{display:none!important}
.region-dispatch:not(.ae-modes-open) .hunting-mode-entry{display:flex!important;align-items:center;justify-content:center;min-height:40px!important}.region-dispatch:not(.ae-modes-open) .hunting-mode-entry>div{margin:0!important}
.hunting-mode-entry.ae-mode-locked .hunting-mode-name::after{content:' 🔒';font-size:10px}
.ae-modes-toggle{display:block;width:100%;margin:4px 0 0;padding:6px;border:1px dashed #9a7a4a88;border-radius:8px;background:none;color:inherit;font:600 12px Georgia,serif;opacity:.85;cursor:pointer}
.region-dispatch{padding:10px!important}.region-dispatch>*+*{margin-top:6px!important}
.region-dispatch .region-dispatch-description{display:none!important}
.region-dispatch .grid.grid-cols-2:has(.hunting-mode-entry){grid-template-columns:repeat(3,minmax(0,1fr))!important;gap:6px!important}
.hunting-mode-entry{padding:6px!important;min-height:0!important}
.hunting-mode-entry .hunting-mode-name{font-size:11.5px!important;line-height:1.15}
.hunting-mode-values{font-size:10px!important;line-height:1.3!important}
.hunting-mode-entry p,.hunting-mode-entry [class*=lock],.hunting-mode-entry [class*=closed]{display:-webkit-box!important;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;font-size:10px!important}
.hunting-mode-heading,.hunting-mode-description{font-size:11px!important;margin:0!important}
/* toasts */
.ae-pop{position:fixed;left:50%;top:calc(10px + env(safe-area-inset-top));transform:translate(-50%,-140%);z-index:199;display:flex;align-items:center;gap:8px;width:min(94vw,460px);padding:10px 10px 10px 12px;border-radius:14px;background:#141a21f5;color:#f1ead8;border:1px solid #e5c678;box-shadow:0 12px 30px #000a;font:13px/1.35 system-ui,sans-serif;transition:transform .3s}
.ae-pop.is-on{transform:translate(-50%,0)}.ae-pop-i{font-size:22px}.ae-pop .ae-btn{min-height:36px}.ae-pop-x{background:none;border:0;color:#94a3b8;font-size:20px;min-width:32px;min-height:36px;cursor:pointer}
/* duels */
.ae-bar.is-mp{height:12px;margin-top:4px}.ae-bar.is-mp i{background:linear-gradient(90deg,#1d4ed8,#60a5fa)}.ae-bar.is-mp span{font-size:9px;line-height:12px}
.ae-result{text-align:center;font-size:16px}.ae-result.is-win{border-color:#22c55e;background:#14532d55}.ae-result.is-loss{border-color:#ef4444;background:#7f1d1d55}
.ae-code{font:700 14px ui-monospace,monospace;letter-spacing:.06em;color:#fde68a}
/* nicknames */
.ae-nick{cursor:pointer;text-decoration:underline dotted;text-underline-offset:3px}.ae-nick:hover{color:#fde68a}
/* items in chat */
.ae-chat-item{display:flex;align-items:center;gap:8px;width:100%;max-width:320px;margin-top:4px;padding:6px 8px;text-align:left;border-radius:10px;border:2px solid var(--ae-r,#9ca3af);background:#0b0f14d9;color:#f1ead8;font:12px/1.3 system-ui,sans-serif;cursor:pointer}
.ae-chat-item img{width:34px;height:34px;object-fit:contain}.ae-chat-item b{display:block;color:var(--ae-r)}.ae-chat-item small{display:block;opacity:.8}
.ae-chat-item .ae-chat-item-stats{display:none}.ae-chat-item.is-open .ae-chat-item-stats{display:block;color:#86efac}

.ae-travel{margin:-4px -4px 10px;border-radius:12px;overflow:hidden;position:relative}.ae-travel-pic{position:relative}.ae-travel-pic::after{content:'';position:absolute;inset:40% 0 0;background:linear-gradient(transparent,#000d);pointer-events:none}.ae-travel figcaption{z-index:1}.ae-travel img{display:block;width:100%;aspect-ratio:9/5;object-fit:cover}
.ae-travel figcaption{position:absolute;left:0;right:0;bottom:0;padding:10px 12px;color:#f3e6c4;font:13px/1.4 Georgia,serif;text-align:left;text-shadow:0 1px 2px #000}
.ae-travel figcaption small{display:block;color:#e5c678;font:700 10px system-ui,sans-serif;letter-spacing:.1em;text-transform:uppercase}
html[data-interface=fantasy] .rpg-button-secondary.inventory-ink,html[data-interface=fantasy] .rpg-button-secondary.inventory-ink *{color:#f0dfb6!important}
[data-ae-empty-slot]{cursor:pointer}[data-ae-empty-slot]:hover,[data-ae-empty-slot]:focus-visible{filter:brightness(1.25);outline:1px dashed #d8b46a99;outline-offset:-3px}
.ae-equip-row{width:100%;margin:6px 0;cursor:pointer}.ae-equip-row.is-locked{opacity:.6}.ae-equip-go{flex:0 0 auto;font:700 12px system-ui,sans-serif;color:#1d1408;background:linear-gradient(#f0cf7a,#c99a3c);border-radius:8px;padding:7px 10px}.ae-equip-row.is-locked .ae-equip-go{background:#ffffff1a;color:#ddd}
.ae-travel-card{padding:0!important;background:#0b0d10!important;border:1px solid #c9a35a77!important;border-radius:16px!important;overflow:hidden;box-shadow:0 20px 60px #000c!important;max-width:420px!important;width:100%}
.ae-travel-card>:not(.ae-travel){display:none!important}
.ae-travel-card>.ae-travel{margin:0!important;border-radius:0!important}
.ae-travel-info{padding:12px 14px 14px;background:linear-gradient(#14110d,#0b0d10);text-align:left}
.ae-travel-dest{display:block;color:#f3e2b6;font:700 18px/1.25 Georgia,serif;margin-bottom:10px}
.ae-travel-bar{height:10px;border-radius:999px;background:#ffffff14;overflow:hidden;border:1px solid #c9a35a44}
.ae-travel-bar>span{display:block;height:100%;width:0;border-radius:inherit;background:linear-gradient(90deg,#8f6a2a,#e8c271,#8f6a2a);background-size:200% 100%;transition:width .15s linear;animation:ae-travel-shine 1.6s linear infinite}
@keyframes ae-travel-shine{from{background-position:200% 0}to{background-position:0 0}}
.ae-travel-meta{display:flex;justify-content:space-between;gap:8px;margin-top:7px;color:#bfae8c;font:12px system-ui,sans-serif}.ae-travel-meta strong{color:#e8c271}
.ae-moonshine{margin-top:8px;padding:10px;border-radius:12px;border:1px solid #b4975680;background:#2a1b0c33;display:flex;flex-direction:column;gap:6px}
.ae-stages{display:flex;gap:4px;justify-content:center}.ae-stages i{font-style:normal;width:30px;height:30px;border-radius:50%;display:grid;place-items:center;font:700 12px system-ui;border:1px solid #ffffff33;color:#94a3b8}
.ae-stages i.is-done{background:#14532d;color:#86efac;border-color:#22c55e}.ae-stages i.is-now{background:#8f6a24;color:#fff;border-color:#e5c678;box-shadow:0 0 10px #e5c67888}
.ae-path{display:flex;flex-direction:column;gap:8px}.ae-path.is-voted{border-color:#e5c678}

.ae-quick{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:8px 0}
.ae-quick-btn{display:grid;grid-template-columns:auto 1fr;grid-template-rows:auto auto;column-gap:8px;align-items:center;min-height:52px;padding:8px 10px;text-align:left;border-radius:12px;border:1px solid #d6b46a;background:linear-gradient(100deg,#3a2c14e6,#1a1510e6);color:#f3e6c4;font:inherit;cursor:pointer}
.ae-quick-btn span{grid-row:1/3;font-size:22px}.ae-quick-btn b{font-size:13px;color:#f3d79a}.ae-quick-btn small{font-size:10.5px;opacity:.8}
.ae-quick-btn{position:relative;display:flex!important;flex-direction:column;align-items:center;justify-content:center;text-align:center;gap:1px;padding:7px 4px!important}.ae-quick-btn span{font-size:20px!important}.ae-quick-btn small{font-size:9.5px!important;line-height:1.15}
/* dungeon icons */
[data-ae-dungeon] span.grid:first-child{width:52px!important;height:52px!important;border:0!important;border-radius:50%!important;background:center/cover no-repeat transparent!important;filter:drop-shadow(0 3px 6px #0009)}
[data-ae-dungeon] span.grid:first-child>*{display:none!important}
[data-ae-dungeon=bat_cave] span.grid:first-child{background-image:url(/assets/dungeons/dungeon-bat_cave.webp)!important}
[data-ae-dungeon=old_mine] span.grid:first-child{background-image:url(/assets/dungeons/dungeon-old_mine.webp)!important}
[data-ae-dungeon=spider_lair] span.grid:first-child{background-image:url(/assets/dungeons/dungeon-spider_lair.webp)!important}
[data-ae-dungeon=catacombs] span.grid:first-child{background-image:url(/assets/dungeons/dungeon-catacombs.webp)!important}
[data-ae-dungeon=demon_rift] span.grid:first-child{background-image:url(/assets/dungeons/dungeon-demon_rift.webp)!important}
[data-ae-dungeon=dragon_cave] span.grid:first-child{background-image:url(/assets/dungeons/dungeon-dragon_cave.webp)!important}
.ae-dthumb{width:48px;height:48px;flex:0 0 48px;border-radius:50%}
.ae-scene{margin:8px 0;padding:10px 12px;border-radius:12px;background:linear-gradient(135deg,#2a2116,#15120e);border:1px solid #c9a35a44;color:#e9dcc0;font:13px/1.45 Georgia,serif}.ae-scene small{display:block;color:#d9b66a;font:700 10px system-ui,sans-serif;letter-spacing:.08em;text-transform:uppercase;margin-bottom:3px}
.ae-foe.is-elite{border-color:#e0913f88}.ae-foe.is-boss{border-color:#e05a5a99;box-shadow:0 0 18px #e05a5a33}.ae-foe-tag{font:700 10px system-ui,sans-serif;text-transform:uppercase;letter-spacing:.06em;padding:3px 7px;border-radius:999px;background:#ffffff14}
.ae-foe-desc{margin:4px 0 6px;color:#cbbfa8;font:italic 12px/1.4 Georgia,serif}
.ae-intent{display:flex;gap:8px;align-items:center;margin-top:8px;padding:8px 10px;border-radius:10px;background:#ffffff0d;border:1px solid #ffffff1c;font-size:13px}.ae-intent small{display:block;color:#bfae8c;font-size:11px}.ae-intent-i{font-size:20px}
.ae-intent.is-heavy{border-color:#f09a3e88;background:#f09a3e14}.ae-intent.is-aoe{border-color:#ef5b5b99;background:#ef5b5b16}.ae-intent.is-me{box-shadow:inset 0 0 0 1px #ffd36a99}
.ae-tip{margin-top:6px;color:#e8d29a;font-size:12px}
.ae-act{position:relative;overflow:hidden;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:2px;min-height:52px;text-align:center}.ae-act small{font-size:10px;opacity:.75;font-weight:400}
.ae-act-cd{position:absolute;inset:0;display:none;align-items:center;justify-content:center;color:#fff;font:700 13px system-ui,sans-serif;font-style:normal;pointer-events:none}
.ae-act.is-cd{cursor:default}
.ae-spell{width:100%;margin:8px 0 6px;background:linear-gradient(135deg,#3a2a5c,#1d1630)!important;border-color:#9b7be088!important}.ae-spell.is-combo{animation:ae-pulse 0.8s ease-in-out infinite;border-color:#ffd36a!important;box-shadow:0 0 18px #ffd36a77}
@keyframes ae-pulse{50%{transform:scale(1.025);box-shadow:0 0 28px #ffd36aaa}}
.ae-chips{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0}.ae-chip{font-size:11px;padding:4px 8px;border-radius:999px;background:#ffffff12;border:1px solid #ffffff22}
.ae-chain{margin:6px 0;padding:9px 11px;border-radius:12px;border:1px dashed #ffd36a88;background:#ffd36a10;font-size:12px}.ae-chain b{display:block;color:#ffd36a;font-size:13px}.ae-chain small{color:#e9cf8a}.ae-chain.is-ready{border-style:solid;background:#ffd36a22;animation:ae-pulse 1s ease-in-out infinite}
.ae-pings{display:flex;gap:5px;flex-wrap:wrap;margin:8px 0}.ae-ping{flex:1 1 auto;font:600 11px system-ui,sans-serif;padding:7px 6px;border-radius:9px;border:1px solid #ffffff22;background:#ffffff0d;color:inherit;cursor:pointer}
.ae-combos{margin:6px 0 8px;font-size:12px}.ae-combos summary{cursor:pointer;color:#e5c678}.ae-combo-row{display:grid;grid-template-columns:28px 110px 1fr;gap:6px;align-items:center;padding:3px 0}
.ae-shake{animation:ae-shake .38s}@keyframes ae-shake{20%{transform:translateX(-5px)}40%{transform:translateX(5px)}60%{transform:translateX(-3px)}80%{transform:translateX(2px)}}
.ae-member.ae-hit{animation:ae-hitflash .6s}@keyframes ae-hitflash{0%,60%{box-shadow:inset 0 0 0 2px #ff5a5a,0 0 14px #ff5a5a88;background:#ff5a5a1c}}
.ae-float{position:fixed;z-index:400;pointer-events:none;font:900 18px system-ui,sans-serif;text-shadow:0 2px 3px #000;animation:ae-float 1.1s ease-out forwards}.ae-float.is-dmg{color:#ffd36a}.ae-float.is-hurt{color:#ff6b6b}.ae-float.is-heal{color:#6fe39a}
@keyframes ae-float{to{transform:translateY(-46px);opacity:0}}
.ae-combo-banner{position:fixed;left:50%;top:32%;z-index:420;transform:translate(-50%,-50%) scale(.6);opacity:0;max-width:88vw;text-align:center;padding:14px 18px;border-radius:16px;background:linear-gradient(135deg,#3a2a12,#1b120a);border:2px solid #ffd36a;color:#ffe9a8;font:800 16px/1.35 Georgia,serif;box-shadow:0 0 40px #ffd36a88;transition:all .25s ease-out;pointer-events:none}
.ae-combo-banner.is-on{opacity:1;transform:translate(-50%,-50%) scale(1)}.ae-combo-banner.is-triple{border-color:#c79bff;box-shadow:0 0 60px #c79bffaa;color:#f3e3ff}
.ae-coop-card{display:flex;align-items:center;gap:10px;width:100%;min-height:76px;margin:8px 0;padding:10px 12px;text-align:left;border-radius:14px;border:1px solid #d6b46a;background:linear-gradient(100deg,#3a2c14e6,#1a1510e6);color:#f3e6c4;font:inherit;cursor:pointer;box-shadow:0 0 18px #d6b46a33}
.ae-coop-card b{display:block;font-size:15px;color:#f3d79a}.ae-coop-card small{display:block;font-size:12px;opacity:.8}
.ae-coop-icons{display:flex}.ae-coop-icons img{width:40px;height:40px;border-radius:50%;margin-left:-12px}.ae-coop-icons img:first-child{margin-left:0}.ae-coop-go{font-size:24px;color:#d6b46a}
/* compact fantasy navigation during combat: plain icons instead of shrunken frames */
html[data-in-combat] .fantasy-shell-nav{background:linear-gradient(#1f1a12,#0e0c09)!important;border-top:1px solid #a28a52!important}
html[data-in-combat] .fantasy-shell-nav .shell-ornament{display:none!important}
html[data-in-combat] .fantasy-shell-nav .game-nav-item>*{transform:none!important}
html[data-in-combat] .fantasy-shell-nav .game-nav-item{height:48px!important;font-size:0!important;gap:0!important;border-radius:0!important;position:relative}
html[data-in-combat] .fantasy-shell-nav .game-nav-item img{width:24px!important;height:24px!important;opacity:.7;transition:opacity .15s}
html[data-in-combat] .fantasy-shell-nav .game-nav-item.is-active img{opacity:1;filter:drop-shadow(0 0 6px #e5c678aa)}
html[data-in-combat] .fantasy-shell-nav .game-nav-item.is-active::after{content:"";position:absolute;left:28%;right:28%;top:0;height:2px;background:#e5c678;border-radius:2px}
html[data-in-combat] .fantasy-shell-nav .game-nav-item+.game-nav-item::before{content:"";position:absolute;left:0;top:14px;bottom:14px;width:1px;background:#a28a5240}
@keyframes aeIn{from{opacity:0}}@keyframes aeZoom{from{transform:scale(1.12)}to{transform:scale(1)}}
@media (prefers-reduced-motion:reduce){.ae-story,.ae-story-card img{animation:none}.ae-confetti{display:none}}`;
  document.head.append(h('style', {id: 'ae-styles'}, css));
  window.__aethOpen = {sub: () => openSub(), board: () => openBoard(), path: () => openPath(), daily: () => openDaily(), chars: () => openChars(), stats: () => openAdminStats(), card: (id, n) => openPlayerCard(id, n), auction: t => openAuction(t || "all"), settings: () => openTgSettings(), ui: () => openUiScale(), coop: () => openCoop(), companions: () => openCompanions(), clanFort: () => openClanHQ("fort"), lands: () => openClanHQ("lands"), collection: () => openCollection(), wild: () => openClanHQ('wild'), promoAdmin: () => openPanel('🎟️ Промокоды', b => b.append(adminPromoBlock())), newsAdmin: () => openPanel('📰 Новости', b => b.append(adminNewsBlock())), mailAdmin: () => openPanel('✉️ Почта', b => b.append(adminMailBlock())), inbox: openInbox, merge: openMerge, friends: openFriends, coop: openCoop, wiki: openWiki, duel: openDuel, promo: openPromo, pulse: socialPulse, horde: () => openHorde(), profile: () => openProfile(), card: (id, name) => openPlayerCard(id, name), stats: () => openAdminStats(), quests: () => openSpecialQuests(), invite: () => openInvite(), clanHQ: t => openClanHQ(t), clanRaid: () => openClanRaid(), clanSearch: () => openClanSearch(), auction: t => openAuction(t), wallet: n => openMarketWallet(n), shareItem: it => openShareItem(it), clanDonate: () => openClanDonate(), clanDeposit: () => openClanDeposit(), gems: t => openGems(t), legend: () => makeLegendary(me()), gear: r => makeGear(me(), r)};
  installJourney({h,me,B,openPanel,closePanel,STORY,uniqFound,placeBadge,toast,request:api,special:{news:openNews,cloud:openCloudPanel,season:openSeason,mentor:openMentor,paragon:openParagon}});
})();
