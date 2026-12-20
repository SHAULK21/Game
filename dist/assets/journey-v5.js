import {installPlanner} from "./planner-ui-v4.js";
import {equipmentOverview,priorities} from "./progression-v2.js";
// The journal derives all counters from the existing save and never grants loot.
export const chapters = [
  ['reg_plains',1,'Зелені рівнини','За порожнім возом тягнеться слід вовків. На зламаній осі вирізано знак королівської варти.'],
  ['reg_whisper_woods',5,'Шепіт лісу','Вовки ведуть до покинутої застави. У вогнищі вціліла карта підземного склепу.'],
  ['reg_forgotten_crypt',8,'Забутий склеп','На камені викарбувано імена зниклих вартових. Зі стелі звисає чорне павутиння.'],
  ['reg_forest',12,'Темний ліс','Павуки обплели сигнальну вежу. З її вершини видно, як на болоті спалахують вогні варти.'],
  ['reg_swamp',25,'Згубні болота','Вогні горять під водою. У затонулій скрині лежить лист про караван, що віз печатку через піски.'],
  ['reg_desert',40,'Палаюча пустеля','Караван загинув під час бурі. Уламки печатки досі гарячі, а їхні тіні вказують на північ.'],
  ['reg_cursed',55,'Прокляті землі','Варта тримала тут останню оборону. Крізь тріщину в брамі чути голоси полеглих.'],
  ['reg_rift',75,'Демонічний розлом','За брамою б’ється серце печатки. Його охороняє тінь дракона з далеких вершин.'],
  ['reg_dragon',90,'Драконячі вершини','На вершині видно всі дев’ять веж. Здолай вартового печатки, щоб запалити їх знову.']
];

// Every chapter is unlocked by the preceding chapter, not by a separate quest currency.
const scenes = [
  ['Король доручив з’ясувати, чому замовкла перша вежа. Знайди сліди варти на рівнинах.',
   'Відбитки лап оточують розбитий віз: хтось зігнав звірів на королівський шлях.',
   'Вожак відступає до старої дороги. За ним видно сигнальний камінь варти.',
   'Знак варти знайдено. Слід веде в Шепіт лісу.'],
  ['Знайди заставу, з якої на рівнини мали надіслати підкріплення.',
   'На деревах вирізано попередження: не йти за голосами в тумані.',
   'Залишки загону охороняють шлях до покинутої застави.',
   'Карта вказує на Забутий склеп. Варта знала про загрозу ще до нападу.'],
  ['Карта привела тебе до місця, де вартові ховали свої таємниці.',
   'Могили порожні, а на плитах залишилися чорні нитки.',
   'Серед імен є командир варти. Його останній наказ — перевірити сигнальну вежу.',
   'Павутиння веде в Темний ліс. Хтось навмисно перервав зв’язок між вежами.'],
  ['Відшукай вежу, яку вартові не встигли запалити.',
   'Павуки загородили стежку. Під коконами лежать уламки сигнального дзвона.',
   'Із верхівки вежі видно вогні, що рухаються проти вітру.',
   'Сигнали йдуть із Згубних боліт. Там загубився наступний слід печатки.'],
  ['Знайди джерело вогнів. Не дай болотам затягнути сліди каравану.',
   'Під водою лежать розбиті ліхтарі та монети королівської варти.',
   'На березі видно сліди затонулої скрині, яку охороняють потвори.',
   'Лист урятовано: караван із печаткою зник у Палаючій пустелі.'],
  ['Відшукай караван, який мав доставити печатку на північ.',
   'Пісок ховає уламки возів. На них — той самий знак, що й на рівнинах.',
   'Сліди ведуть до уламків печатки, що випромінюють неприродне тепло.',
   'Печатку розбито навмисно. Її тіні вказують на Прокляті землі.'],
  ['Дізнайся, що сталося з останнім загоном королівства.',
   'На полі бою лишилися дев’ять знамен. Варта захищала не скарб, а браму.',
   'Голоси полеглих повторюють попередження: не дати розлому розширитися.',
   'Брама відкрита. У Демонічному розломі приховано серце печатки.'],
  ['Пройди крізь розлом і знайди джерело прокляття.',
   'Чим ближче до серця, тим тихіше стають голоси варти.',
   'У тіні печатки проступає силует вартового з далеких вершин.',
   'Серце печатки знайдено. Останнє випробування чекає на Драконячих вершинах.'],
  ['Піднімися до вартового дев’яти веж і заверши доручення короля.',
   'Із гірських стежок видно всі краї, які ти вже звільнив.',
   'Вартовий печатки прокинувся. Дев’ять веж чекають на його поразку.',
   'Печатку відновлено. Вежі знову сяють, а варта повертається на дороги. Королівство вистояло завдяки тобі.']
];
export function storyProgress(rows){
  let unlocked=true;
  return rows.map((r,i)=>{
    const available=unlocked&&!r.need;
    const phase=r.done?3:r.kills>=6&&r.eliteWins>=2?2:r.kills>=6?1:0;
    const read=unlocked&&(available||r.done);
    const result={...r,available,storyUnlocked:read,phase,passages:read?scenes[i].slice(0,phase+1):[]};
    unlocked=unlocked&&r.done;
    return result;
  });
}
export function trail(p,catalog) {
  const rows = [];
  for (const [id,min,title,story] of chapters) {
    const {kills=0,eliteWins=0,bossWins=0} = (catalog?.regions&&catalog.regionProgress?.(p,catalog.regions.find(r=>r.id===id))) || p.regionProgress?.[id] || {};
    const done = kills>=6 && eliteWins>=2 && bossWins>=1;
    const rank = id==='reg_whisper_woods' && !kills && !eliteWins && !bossWins &&
      p.currentRegionId!==id && !p.unlockedRegionIds?.includes(id) &&
      (!rows[0].done || (p.ascension?.rank || 'E')==='E');
    const need = p.level<min ? 'Досягни рівня '+min : rank ? 'Освой рівнини та здобудь ранг D' : '';
    const goal = done ? 'Край освоєно' : need || (kills<6 ? 'Звичайні вороги · '+kills+'/6' :
      eliteWins<2 ? 'Еліта · '+eliteWins+'/2' : 'Здолай боса краю');
    rows.push({id,min,title,story,done,need,goal,kills,eliteWins,bossWins,score:Math.min(6,kills)+Math.min(2,eliteWins)+Math.min(1,bossWins)});
  }
  return rows;
}

export function installJourney({h,me,B,openPanel,closePanel,STORY,uniqFound,placeBadge,special,toast,request}) {
  const api = window.__aethOpen;
  for (const [id,,title,story] of chapters) STORY[id] = [STORY[id][0],title,story];
  const tabs = ['Пригоди','Поселення','Герой','Журнал','Спільнота'];
  const icons = ['⚔','⌂','♜','✦','♟'];
  const town = ['arena','pets','market','crafting','blacksmith','mine','alchemy','fishing','chat','clan'];
  const isBusy = p => !p?.userId || (p.firstJourney && p.firstJourney!=='done') || p.firstJourneyDeparture || p.worldJourney || B()?.combat?.inCombat ||
    B()?.inDungeonRun || !window.__aeNav || window.__aeNav.admin || window.__aeNav.opened ||
    document.documentElement.hasAttribute('data-in-combat');
  function move(id) {
    const p = me(), nav = window.__aeNav;
    if (isBusy(p)) return;
    closePanel();
    if (id==='return') return B().returnToSettlement();
    if (id==='admin') return nav.openAdmin?.();
    if (id==='sheet') return nav.sheet(true);
    if (id==='prepare') return planner.openRecipes();
    if (id==='gear-plan') return planner.openGear();
    if (id==='trade-plan') return planner.openEconomy();
    const section = {jobs:'quests',achievements:'achievements',preferences:'settings'}[id];
    if (section) {
      try { sessionStorage.setItem('aethelgard_ui_target_journal_'+p.userId,section); } catch {}
      window.dispatchEvent(new CustomEvent('aethelgard:section-target',{detail:{kind:'journal',value:section}}));
      return nav.go('more');
    }
    if (Object.hasOwn(special,id)) return special[id]();
    if (Object.hasOwn(api,id)) return api[id]();
    nav.go(id);
  }
  const planner=installPlanner({h,me,B,openPanel,toast,request,move});
  const ready = () => (B()?.quests||[]).filter(q=>q.completed&&!q.claimed).length;
  const button = (title,id,sub='',primary=false) => h('button',{type:'button',class:'aj-action'+(primary?' aj-primary':''),'data-route':id,
    onclick:()=>move(id)}, h('b',{},title), sub && h('small',{},sub));
  function show(index) {
    if (isBusy(me())) return;
    openPanel(tabs[index] || 'Підготовка до походу', body=>{
      const p=me(), home=p.worldPlace==='settlement', rows=storyProgress(trail(p,B()?.catalog));
      const current=rows.find(r=>r.id===p.currentRegionId&&!r.done&&!r.need);
      const next=rows.find(r=>!r.done);
      const group = (...nodes) => body.append(h('div',{class:'aj-grid'},nodes));
      const heading = text => body.append(h('h3',{},text));
      const job = (title,id,desc) => {
        const status=placeBadge(id,p)?.[0];
        return button(title,id,status==='ready'?'Готово':status==='warn'?'Потребує уваги':desc);
      };
      if (index===0 || index===3) {
        const r = next || rows.at(-1);
        body.append(h('section',{class:'aj-scene',style:'background-image:linear-gradient(0deg,#0d1119 6%,#0d11196b 92%),url('+STORY[r.id][0]+')'},
          h('small',{},'Вежі варти · '+rows.filter(x=>x.done).length+'/9'),
          h('strong',{},next?r.title:'Дев’ять веж знову сяють'),h('span',{},next?r.goal:'Випробуй загін у підземеллі')));
        body.append(h('p',{class:'ae-note'},r.passages.at(-1)||r.need||'Заверши попередній розділ.'));
      }
      if (index===0) {
        const plan=priorities(p,B()?.quests||[]);
        if(plan.length){heading('Перед походом');group(...plan.slice(0,4).map(x=>button(x.title,x.route,x.detail)));}
        const hunt=next===current && !!current && !home;
        const low=p.energy<=0;
        body.append(!next?button('До підземель','coop','',true):
          low?button(home?'До таверни':'Повернутися в поселення',home?'chat':'return','Віднови енергію',true):
          button(hunt?'Продовжити полювання':'Карта світу',hunt?'hunter':'world',next.title,true));
        group(button('Карта світу','world'),button('Спорядження','gear-plan'),
          button('Орда','horde'),button('Підземелля','coop'),button('Дуель','duel'),button('Шлях героя','path'));
        body.append(button('Підготовка','prepare',planner.pinSummary(p)));
        body.append(h('details',{},h('summary',{},'Правила бою'),h('p',{},'Захист відновлює 25% максимальної мани; таланти можуть посилити ефект. Зілля, спорядження та навички готуй до походу.')));
        if (!home) body.append(button('Повернутися в поселення','return','Відпочинок, торгівля й ремесла'));
      } else if (index===1) {
        if (!home) {
          body.append(button('Повернутися в поселення','return','У дорозі заняття недоступні',true),button('Карта','world'));
          return;
        }
        body.append(button('Площа поселення','settlement','Усі будівлі',true));
        group(job('Таверна','chat','Енергія та розмови'),button('Дошка завдань','jobs',ready()?'Нагороди · '+ready():'Доручення'),
          job('Арена','arena','Поєдинки'),job('Ринок','market','Купівля й продаж'));
        heading('Від здобичі до спорядження');
        group(job('Шахта','mine','Руда та експедиції'),job('Майстерня','crafting','Створення речей'),
          job('Кузня','blacksmith','Поліпшення речей'),job('Риболовля','fishing','Улов'),
          job('Алхімія','alchemy','Зілля в дорогу'),job('Улюбленці','pets','Догляд'));
        body.append(button('Підготуватися до походу','world'));
        const readyRecipes=planner.count(p);
        body.append(button('Підготовка · рецепти','prepare',readyRecipes+' готових · '+planner.pinSummary(p)));
      } else if (index===2) {
        if(window.__aeNav?.canAdmin) body.append(button('Панель адміністратора','admin','Керування грою та гравцями',true));
        const level=p.level, pts=(p.statPoints||0)+(p.talentPoints||0);
        body.append(button('Розвиток героя','sheet','Рівень '+level+' · вільні очки '+pts,true));
        const found=uniqFound(p), worn=Object.values(p.equipped||{}).filter(Boolean);
        const band=Math.min(24,Math.ceil(level/5));
        const set=window.__aeUniques.filter(x=>x.band===band);
        const owned=set.filter(x=>found.has(x.id)).length;
        const equipped=set.filter(x=>worn.some(i=>i.templateId==='ae_uniq_'+x.id)).length;
        group(button('Сумка','inventory','Речей · '+(p.inventory||[]).length),button('Злиття','merge'),
          button('Кристали','gems'),button('Соратники','companions',level<5?'Від рівня 5':'Загін'));
        const equipment=equipmentOverview(p);
        heading('Стан спорядження');
        group(button('Рідкість речей','inventory',equipment.tiers.map(x=>x.label+' '+x.count).join(' · ') || 'Немає спорядження'),button('Оновити речі','gear-plan',equipment.old.length+' речей нижче рівня героя на 10+'),button('Підготувати зілля','prepare',equipment.potions+' у сумці'),button('Торгівля','trade-plan','Продаж здобичі та закупівля'));
        heading('Комплект · '+set[0].set);
        body.append(button('Колекція','collection',`Знайдено ${owned}/${set.length} · споряджено ${equipped}`));
        if (level>=120) body.append(button('Парагон','paragon'));
        group(button('Профіль','profile'),button('Мої герої','chars'),button('Збереження','cloud'),button('Меню','menu'),button('Налаштування','preferences'),button('Масштаб','ui'));
      } else if (index===3) {
        group(button('Шлях героя','path'),button('Завдання','quests','День і тиждень'),
          button('Сезон','season'),button('Нагорода дня','daily'));
        group(button('Доручення','jobs','Готових нагород · '+ready()),button('Досягнення','achievements'));
        const target=[[5,'Найми першого соратника'],[8,'Тренуй загін'],[10,'Поклич соратника в бій'],[12,'Візьми соратника в підземелля'],[14,'Другий соратник'],[20,'Третій соратник'],[40,'Палаюча пустеля'],[55,'Прокляті землі'],[75,'Демонічний розлом'],[90,'Драконячі вершини'],[120,'Парагон']].find(([l])=>l>p.level);
        if (target) heading('Рівень '+target[0]+' · '+target[1]);
        for (const [i,r] of rows.entries()) body.append(h('details',{open:r===next},
          h('summary',{},(r.done?'✓ ':i+1+' · ')+r.title+' · '+r.score+'/9'),
          ...(r.storyUnlocked?r.passages.map((line,j)=>h('p',{},line)): [h('p',{},r.need||'Заверши попередній розділ, щоб відкрити історію.')]),
          h('progress',{value:r.score,max:9,'aria-label':r.title}),
          r.storyUnlocked&&r.phase>=1?h('p',{class:'ae-note'},r.story):'',
          r.storyUnlocked?h('small',{},'Вороги '+Math.min(6,r.kills)+'/6 · Еліта '+Math.min(2,r.eliteWins)+'/2 · Бос '+Math.min(1,r.bossWins)+'/1'):'',
          button(r.goal,'world','Карта · рівень '+r.min),r.done&&!p.regionalRewardsClaimed?.includes(r.id)?h('button',{class:'aj-action',onclick:()=>{B().claimRegionCompletion(r.id);setTimeout(()=>{if(document.querySelector('.aj-panel'))show(3)},300)}},'Забрати нагороду краю'):''));
        body.append(button('Довідник','wiki'));
      } else {
        group(button('Друзі','friends'),button('Пошта','inbox'),button('Клани','clanSearch'),button('Штаб клану','clanHQ'),
          button('Наставництво','mentor'),button('Запросити','invite'),button('Новини гри','news'),button('Події королівства','board'),button('Рейтинг','leaderboard'));
        if (home) body.append(button('Розмови в таверні','chat'));
      }
    },{cls:'aj-panel'});
  }
  const dock=h('div',{class:'aj-dock',role:'navigation','aria-label':'Подорож'},tabs.map((title,i)=>
    h('button',{type:'button',onclick:()=>show(i),'aria-label':title},h('span',{'aria-hidden':'true'},icons[i]),title)));
  function sync() {
    const p=me(), nav=window.__aeNav;
    const base=document.querySelector('nav.game-nav,nav.fantasy-shell-nav');
    if (!base || isBusy(p) || !base.getClientRects().length) {
      document.querySelector('.aj-source')?.classList.remove('aj-source');
      dock.remove(); return;
    }
    if (!dock.isConnected) document.body.append(dock);
    base.classList.add('aj-source');
    const n=town.includes(nav.tab)||nav.tab==='settlement'?1:['inventory','menu','more','character'].includes(nav.tab)?2:nav.tab==='leaderboard'?4:0;
    if (dock.dataset.active!==String(n)) {
      dock.dataset.active=n;
      [...dock.children].forEach((el,i)=>el.setAttribute('aria-current',i===n?'page':'false'));
    }
    dock.children[3].classList.toggle('has-loot',!!ready());
  }
  window.addEventListener('aethelgard:screen',()=>requestAnimationFrame(sync));
  setInterval(()=>{if (!document.hidden) sync();},500);
}
