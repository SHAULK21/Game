// Views of the live recipes and equipment. Never synthesize an item or grant a reward here.
export const usable = i => i && !i.isLocked && !i.boundToClan && !i.isEquipped && !i.serverOwned;
export const qty = i => Math.max(0, Number(i?.stackCount ?? 1) || 0);
export const armorSlots=['weapon','offhand','helmet','armor','pants','gloves','boots','amulet','ring','belt','cloak','artifact'];
export const slotLabels={weapon:'Зброя',offhand:'Друга рука',helmet:'Шолом',armor:'Обладунок',pants:'Поножі',gloves:'Рукавиці',boots:'Чоботи',amulet:'Амулет',ring:'Перстень',belt:'Пояс',cloak:'Плащ',artifact:'Реліквія'};
export const statLabels={attack:'Атака',magicAttack:'Магічна атака',defense:'Захист',magicDefense:'Магічний захист',maxHp:'Здоров’я',maxMp:'Мана',strength:'Сила',intelligence:'Інтелект',vitality:'Витривалість',spirit:'Дух',agility:'Спритність',willpower:'Воля',luck:'Удача',critChance:'Крит (%)',critDamage:'Критична шкода (%)',accuracy:'Точність',evasion:'Ухилення',armorPenetration:'Пробиття',hpRegen:'Відновлення HP',mpRegen:'Відновлення MP',speed:'Швидкість',vampirism:'Вампіризм',heal:'Лікування HP',manaRestore:'Відновлення MP',healFull:'Повне лікування',invulnerable:'Невразливість',attackPercent:'Атака (%)',defensePercent:'Захист (%)',fireDamage:'Вогняна шкода',poisonDamage:'Отруйна шкода',iceDamage:'Крижана шкода',buffDuration:'Ходи'};
export function stockOf(p) {
  const stock=new Map();
  for(const i of p.inventory||[]) if(usable(i)) stock.set(i.name,(stock.get(i.name)||0)+qty(i));
  return stock;
}
export function routesFor(name,sources) {
  const list=sources?.[name]||[], routes=[];
  for(const s of list) {
    const route=s.includes('⛏')?'mine':s.includes('🎣')?'fishing':s.includes('⚔')?'world':s.includes('🛒')?'market':'';
    if(route&&!routes.includes(route)) routes.push(route);
  }
  return [...new Set([...routes,'market'])];
}
export function recipeOptions(p,catalog,sources) {
  const stock=stockOf(p), recipes=[];
  const cls=p.classId==='hunter'?'archer':p.classId;
  for(const [kind,list] of [['alchemy',catalog?.alchemy||[]],['crafting',catalog?.crafting||[]]]) {
    for(const recipe of list) {
      const target=recipe.result?.targetClass;
      if(target&&target!==cls) continue;
      const level=kind==='alchemy'?recipe.heroLevelReq||1:recipe.levelReq||1;
      const skill=kind==='alchemy'?recipe.levelReq||1:recipe.miningLevelReq||1;
      const blocked=[];
      if(p.level<level)blocked.push('Герой '+level);
      if((kind==='alchemy'?p.alchemyLevel||1:p.miningLevel||1)<skill)blocked.push((kind==='alchemy'?'Алхімія ':'Гірнича справа ')+skill);
      const stage=recipe.huntStage, region=catalog?.regions?.find(r=>r.id===recipe.regionId), progress=(region&&catalog.regionProgress?.(p,region))||p.regionProgress?.[recipe.regionId]||{};
      if(stage==='boss'&&!progress.bossWins)blocked.push('Переможи боса краю');
      else if(stage==='elite'&&!progress.eliteWins&&!progress.bossWins)blocked.push('Переможи еліту краю');
      const energy=kind==='alchemy'?Math.max(4,Math.min(20,4+Math.floor(skill/5))):0;
      if(energy>(p.alchemyEnergy||0))blocked.push('Енергія алхімії '+energy);
      const ingredients=(recipe.ingredients||[]).map(({name,count})=>({name,need:count,have:stock.get(name)||0,routes:routesFor(name,sources),sources:sources?.[name]||[]}));
      let available=ingredients.every(i=>i.have>=i.need);
      const missing=ingredients.filter(i=>i.have<i.need);
      recipes.push({recipe,id:recipe.id,kind,level,skill,energy,blocked,ingredients,missing,ready:available&&!blocked.length});
    }
  }
  return recipes;
}
export function gearDeltas(p,catalog) {
  const effective=(i)=>i?((typeof catalog?.stats==='function'&&catalog.stats(i,p.classId))||i.stats||{}):{};
  const worn=p.equipped||{};
  const entries=[];
  for(const i of p.inventory||[]) {
    if(!armorSlots.includes(i.type)||i.isEquipped||i.isLocked||i.boundToClan||i.serverOwned||i.level>p.level+10) continue;
    const old=worn[i.type], before=effective(old), after=effective(i);
    const keys=[...new Set([...Object.keys(before),...Object.keys(after)])].filter(k=>Number.isFinite(before[k]??0)&&Number.isFinite(after[k]??0));
    const deltas=keys.map(k=>({key:k,value:Math.round(((after[k]||0)-(before[k]||0))*100)/100})).filter(x=>x.value!==0);
    if(!old||deltas.some(d=>d.value>0))entries.push({item:i,old,deltas,allBetter:!old||deltas.every(d=>d.value>=0)});
  }
  return entries.sort((a,b)=>Number(b.allBetter)-Number(a.allBetter)||b.item.level-a.item.level);
}
export function saleOptions(p,recipe) {
  // Reserve the entire required amount across all matching stacks before suggesting a sale.
  const reserve=new Map((recipe?.ingredients||[]).map(x=>[x.name,x.need]));
  return (p.inventory||[]).filter(usable).map(item=>{
    const held=Math.min(qty(item),reserve.get(item.name)||0);
    reserve.set(item.name,Math.max(0,(reserve.get(item.name)||0)-held));
    return {item,held,available:qty(item)-held};
  }).filter(x=>Number(x.item.sellPrice)>0);
}
