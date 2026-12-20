// Actual alchemy recipes in the bundled client. Names are stable inventory keys;
// Ukrainian names are rendered separately. No inventory or currency mutation.
const M = {
  coal:['Уголь','Вугілля','mine'], copper:['Медная руда','Мідна руда','mine'],
  iron:['Железная руда','Залізна руда','mine'], perch:['Речной окунь','Річковий окунь','fishing'],
  carp:['Бронзовый карась','Бронзовий карась','fishing'], silvercarp:['Серебропёрый карп','Срібноперий короп','fishing'],
  pike:['Лесная щука','Лісова щука','fishing'], trout:['Ручьевая форель','Струмкова форель','fishing'],
  sturgeon:['Зимний осётр','Зимовий осетер','fishing'], char:['Ледяной голец','Крижаний голець','fishing'],
  grayling:['Глубинный хариус','Глибинний харіус','fishing'], essence:['Магическая эссенция','Магічна есенція','mine'],
  koi:['Рунный кои','Рунний кої','fishing'], tench:['Древний линь','Стародавній лин','fishing'], catfish:['Пещерный сом','Печерний сом','fishing']
};
const RECIPES = [
  ['Вогняна склянка','90 вогняної шкоди до опору',1,1,[['coal',2],['copper',1]]],
  ['Еліксир тихої води','120 HP і 60 MP',1,1,[['perch',2],['copper',1]]],
  ['Настій срібної луски','+20% захисту на 3 ходи',8,5,[['silvercarp',1],['carp',2],['iron',1]]],
  ['Олія хижака','+15% атаки та +5% криту на 3 ходи',10,8,[['pike',2],['trout',2]]],
  ['Зілля крижаної шкіри','180 HP і +25% захисту на 4 ходи',25,18,[['sturgeon',1],['char',3],['grayling',1]]],
  ['Морозна склянка','480 крижаної шкоди до опору',25,25,[['char',2],['essence',2],['iron',2]]],
  ['Рунний еліксир глибин','400 MP і +25% захисту на 4 ходи',45,35,[['koi',2],['tench',1],['catfish',2]]]
];
export function preparation(p) {
  const stock = new Map();
  for (const it of p.inventory || []) if (!it.isLocked) stock.set(it.name,(stock.get(it.name)||0)+(it.stackCount||1));
  return RECIPES.map(([title,effect,level,skill,parts])=>{
    const ingredients=parts.map(([key,need])=>{const [name,label,route]=M[key];return {label,route,need,have:stock.get(name)||0}});
    const missing=ingredients.find(x=>x.have<x.need);
    const locked=p.level<level || (p.alchemyLevel||1)<skill;
    return {title,effect,level,skill,ingredients,locked,ready:!locked&&!missing,route:locked?'alchemy':missing?.route||'alchemy'};
  });
}
const RARITY={common:'Звичайні',uncommon:'Незвичайні',rare:'Рідкісні',epic:'Епічні',legendary:'Легендарні',mythic:'Міфічні'};
export function equipmentOverview(p) {
  const worn=Object.values(p.equipped||{}).filter(Boolean);
  const tiers=Object.entries(RARITY).map(([key,label])=>({label,count:worn.filter(i=>i.rarity===key).length})).filter(x=>x.count);
  const old=worn.filter(i=>(Number(i.level)||1)<Math.max(1,p.level-10));
  const potions=(p.inventory||[]).filter(i=>i.type==='potion'&&!i.isLocked).reduce((n,i)=>n+(i.stackCount||1),0);
  return {worn: worn.length,tiers,old,potions,bag:(p.inventory||[]).length,capacity:p.maxInventorySlots||40};
}
export function priorities(p,quests) {
  const gear=equipmentOverview(p), results=[];
  if (p.statPoints||p.talentPoints) results.push({route:'sheet',title:'Розподіли очки',detail:'Очки характеристик і талантів · '+((p.statPoints||0)+(p.talentPoints||0))});
  if (gear.bag>=gear.capacity) results.push({route:'inventory',title:'Звільни місце в сумці',detail:gear.bag+'/'+gear.capacity});
  if (p.energy<=0) results.push({route:p.worldPlace==='settlement'?'chat':'return',title:'Віднови енергію',detail:'Таверна у поселенні'});
  if (quests.some(q=>q.completed&&!q.claimed)) results.push({route:'jobs',title:'Забери нагороди',detail:'Завершені доручення'});
  if (p.miningExpedition && Number(p.miningExpedition.endsAt)<=Date.now()) results.push({route:p.worldPlace==='settlement'?'mine':'return',title:'Забери здобич експедиції',detail:'Шахта'});
  if (!gear.potions && p.level>=5) results.push({route:p.worldPlace==='settlement'?'prepare':'return',title:'Приготуй зілля',detail:'Відновлення та підсилення для бою'});
  return results;
}
