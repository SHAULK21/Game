// Pure domain transitions. No network/storage side effects. The caller commits a whole command or nothing.
import {catalog,classes} from './recipeCatalog.js';
import {gatherCommand,gatherKinds} from './gatherCommands.js';
import {fishingCommand,fishingKinds} from './fishingCommands.js';
const recipes={alchemy:new Map(catalog.alchemy.map(r=>[r.id,r])),craft:new Map(catalog.crafting.map(r=>[r.id,r]))};
const gear=new Set(['weapon','offhand','helmet','armor','pants','gloves','boots','amulet','ring','belt','cloak','artifact']);
const retorts=[['common','Реторта ученика',1,10,1],['uncommon','Усиленная реторта',10,20,2],['rare','Кристальная реторта',25,35,3],['epic','Руническая реторта',50,55,4],['legendary','Реторта великого алхимика',80,80,5]];
const baseStats={alc_hp_small:{heal:120},alc_mp_small:{manaRestore:80},alc_hp_great:{heal:650},alc_berserk:{attackPercent:25,critChance:15,buffDuration:5},alc_stoneskin:{defensePercent:40,buffDuration:5},alc_dragon_blood:{healFull:1,invulnerable:1}};
const rarity=[['common',.46,1,'Обычный'],['uncommon',.27,1.15,'Необычный'],['rare',.14,1.35,'Редкий'],['epic',.08,1.65,'Эпический'],['legendary',.05,2.1,'Легендарный']];
const suffix='новобранца.дозорного.следопыта.лесного стража.склепного охотника.ночного разведчика.болотного хранителя.ядовитого ловца.сумеречного рыцаря.песчаного странника.пустынного воителя.огненного стража.пепельного охотника.проклятого рыцаря.грозового вестника.ледяного хранителя.рунического мастера.теневого палача.стража разлома.демонического победителя.владыки Бездны.драконьего охотника.стража драконьего пика.наследника Аэтельгора.эфирного рыцаря.звёздного хранителя.небесного воителя.первозданного стража.повелителя вечности.Прадракона'.split('.');
const names={weapon:'Клинок',offhand:'Щит',helmet:'Шлем',armor:'Доспех',pants:'Поножи',gloves:'Перчатки',boots:'Сапоги',amulet:'Амулет',ring:'Кольцо',belt:'Пояс',cloak:'Плащ',artifact:'Реликвия'};
const usable=i=>i&&!i.isLocked&&!i.boundToClan&&!i.isEquipped&&!i.serverOwned;
const qty=i=>Number.isSafeInteger(i.stackCount??1)&&i.stackCount!==0?Math.max(0,i.stackCount??1):0;
const fail=message=>({success:false,message});
const progress=(p,id)=>p.regionProgress?.[id]||(!p.regionProgress&&p.level>=(catalog.regions.find(r=>r.id===id)?.minLevel||Infinity)&&(p.statsSummary?.monstersKilled||0)>=6?{kills:6,eliteWins:2,bossWins:1}:{});
const quality=(xp,roll)=>{const bonus=Math.min(.1,(Math.min(100,1+Math.floor(Math.max(0,xp||0)/250))-1)*.001);let sum=0;return rarity.find(([r,c])=>(sum+=c+(r==='common'?-bonus:r==='rare'?bonus:0),roll<sum))||rarity[4];};
const group=l=>1+Math.floor((Math.max(1,Math.floor(l))-1)/4)*4;
function nameOf(name,type,level,target) {
  let base=names[type];if(!base)return name;
  if(type==='weapon')base=/посох|жезл/i.test(name)?'Посох':/лук|арбалет/i.test(name)?'Лук':/кинжал/i.test(name)?'Кинжал':'Клинок';
  if(target&&classes[target]&&(type==='weapon'||type==='armor'))base=classes[target][type];
  const i=(group(level)-1)/4;return base+' '+(suffix[i]||'покорителя ступени '+(i+1));
}
function normalizeGear(item) {
  if(item.type!=='weapon'&&item.type!=='armor')return item;
  const target=classes[item.targetClass]?item.targetClass:Object.keys(classes).find(k=>item.name.startsWith(classes[k][item.type]))||'warrior';
  const c=classes[target],weapon=item.type==='weapon',stats={...item.stats};
  if(weapon&&c.weaponClass==='staff'){if(stats.magicAttack!==undefined||stats.attack!==undefined)stats.magicAttack=stats.magicAttack??stats.attack;delete stats.attack}
  return {...item,targetClass:target,stats,name:nameOf(c[item.type],item.type,item.level,target),...(weapon?{weaponClass:c.weaponClass}:{armorClass:c.armorClass}),icon:weapon?({bow:'🏹',staff:'🪄',dagger:'🗡️'}[c.weaponClass]||'⚔️'):'🥋'};
}
function consume(inventory,ingredients) {
  const bag=inventory.map(i=>({...i}));
  for(const {name,count} of ingredients){
    let need=count;
    for(const item of bag){if(need<=0)break;if(item.name!==name||!usable(item))continue;const used=Math.min(need,qty(item));need-=used;item.stackCount=qty(item)-used}
    if(need)return null;
  }
  return bag.filter(i=>i.stackCount!==0);
}
function add(bag,item,limit) {
  const at=['material','ore','potion'].includes(item.type)?bag.findIndex(i=>usable(i)&&i.templateId===item.templateId&&i.type===item.type&&i.name===item.name&&i.rarity===item.rarity):-1;
  if(at>=0){bag[at]={...bag[at],stackCount:qty(bag[at])+qty(item)};return true}
  if(bag.length>=limit)return false;bag.push(item);return true;
}
export function executeHeroCommand(save,command,{random=Math.random,id=()=>crypto.randomUUID(),now=Date.now(),premium=false}={}) {
  const p=save?.player;if(!p||!Array.isArray(p.inventory)||!Number.isSafeInteger(p.maxInventorySlots)||p.maxInventorySlots<1||p.maxInventorySlots>10000)return fail('Некоректне збереження героя.');
  const kind=command?.kind;
  if(fishingKinds.has(kind))return fishingCommand(save,command,{random,id,now});
  if(gatherKinds.has(kind))return gatherCommand(save,command,{random,id,now,premium});
  const r=recipes[kind]?.get?.(command.recipeId);
  if(!r)return fail('Невідомий рецепт.');
  if(p.worldPlace!=='settlement'||p.worldJourney||save.activeDungeonRun)return fail('Спочатку повернися в поселення.');
  if(p.level<(kind==='alchemy'?r.heroLevelReq||1:r.levelReq||1))return fail('Недостатній рівень героя.');
  const skill=kind==='alchemy'?p.alchemyLevel:p.miningLevel;
  if(!Number.isSafeInteger(skill)||skill<(kind==='alchemy'?r.levelReq:r.miningLevelReq||1))return fail('Недостатній рівень ремесла.');
  const pr=progress(p,r.regionId);
  if(r.huntStage==='boss'&&!pr.bossWins||r.huntStage==='elite'&&!pr.eliteWins&&!pr.bossWins)return fail('Спочатку переможи вартового краю.');
  const bag=consume(p.inventory,r.ingredients);if(!bag)return fail('Бракує незаблокованих матеріалів.');
  let patch={inventory:bag}, item, message;
  if(kind==='alchemy'){
    const energy=Math.max(4,Math.min(20,4+Math.floor(r.levelReq/5)));
    if(!Number.isFinite(p.alchemyEnergy)||p.alchemyEnergy<energy)return fail('Бракує енергії алхімії.');
    const tool=p.equipped?.alchemyTool,retort=tool?.type==='alchemyTool'?retorts.find(([k,n,l])=>(tool.templateId==='retort_'+k||!tool.templateId&&tool.name===n)&&skill>=l):null;
    const count=r.resultCount+Number(!!retort&&random()<retort[4]/100);
    item={id:'pot_crafted_'+id(),templateId:r.id,name:r.resultItem,type:'potion',rarity:r.levelReq>=50?'mythic':r.levelReq>=30?'epic':r.levelReq>=15?'rare':'uncommon',level:Math.max(1,r.levelReq),upgradeLevel:0,icon:r.icon,description:r.description,stats:r.resultStats||baseStats[r.id]||{},sellPrice:Math.max(10,r.levelReq*4),disassembleYield:{silver:Math.max(4,Math.floor(r.levelReq*3))},stackCount:count};
    if(!add(bag,item,p.maxInventorySlots))return fail('Немає місця в сумці.');
    const xp=(p.alchemyExp||0)+Math.round(Math.max(6,6+Math.floor(r.levelReq*.8))*(1+(retort?.[3]||0)/100));let level=skill;
    while(xp>=level*220&&level<100)level++;
    Object.assign(patch,{alchemyEnergy:p.alchemyEnergy-energy,alchemyExp:xp,alchemyLevel:level,statsSummary:{...p.statsSummary,potionsCrafted:(p.statsSummary?.potionsCrafted||0)+count}});
    message='Зілля виготовлено ×'+count;
  }else{
    const result=r.result;let q=result&&gear.has(result.type)?quality(p.smithingXp,random()):null;
    if(q&&r.id.startsWith('regional_')){const min=r.huntStage?2:1;if(rarity.indexOf(q)<min)q=quality(0,min===2?.8:.6)}
    const base=result?.level||Math.max(1,Math.min(10,p.level)),level=q?group(base)+Math.floor(random()*4):base;
    const roll=q?random():1,up=roll<.0015?5:roll<.006?4:roll<.015?3:roll<.03?2:Number(roll<.05),factor=q?(10+level)/(10+base):1;
    if(result){item=normalizeGear({id:'basic_craft_'+id(),templateId:r.id,name:nameOf(result.name,result.type,level,result.targetClass),type:result.type,targetClass:result.targetClass,rarity:q?.[0]||result.rarity,level,upgradeLevel:up,icon:result.icon,description:q?r.description+' Качество: '+q[3]+'.':r.description,stats:Object.fromEntries(Object.entries(result.stats).map(([k,v])=>[k,q&&!['speed','critChance','evasion'].includes(k)?Math.round(v*q[2]*factor):v])),sellPrice:Math.round(result.sellPrice*(q?.[2]||1)),disassembleYield:{silver:Math.max(4,Math.round(result.sellPrice*(q?.[2]||1)*.35))},stackCount:result.count});
      if(!add(bag,item,p.maxInventorySlots))return fail('Немає місця в сумці.');
    }
    Object.assign(patch,{silver:(p.silver||0)+(r.silverReward||0),smithingXp:(p.smithingXp||0)+(q?10+Math.floor(Math.max(1,r.levelReq||1)/2):0)});
    message=r.silverReward?'Перероблено: +'+r.silverReward+' срібла':'Виготовлено: '+item.name;
  }
  return {success:true,message,player:{...p,...patch},patch};
}
