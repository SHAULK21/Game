// The server owns mining draws, expedition settlement and smithing outcomes.
// All transitions are pure; persistence and replay protection belong to cloudSave.
import {veins,materials,pickaxes,retorts,bands,catalysts,expeditionPool} from './gatherCatalog.js';
const pickaxeImage=e=>`data:image/svg+xml,`+encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="m" x2="1" y2="1"><stop stop-color="#fff"/><stop offset=".45" stop-color="${e}"/><stop offset="1" stop-color="#45506d"/></linearGradient></defs><path d="m20 53 21-31" stroke="#483428" stroke-width="9" stroke-linecap="round"/><path d="m20 51 20-30" stroke="#bc8b58" stroke-width="5" stroke-linecap="round"/><path d="M9 28Q30 2 56 21L42 17 29 17z" fill="url(#m)" stroke="${e}" stroke-width="2"/><path d="m36 15 8 5-5 7-8-5z" fill="url(#m)" stroke="#e9e5db"/><path d="m22 44 5 3m0-11 5 3" stroke="#e0b88b" stroke-width="2"/></svg>`);
function makeRetort(e,t){let n=retorts.find(t=>t.id===e);if(!n)throw Error(`Реторта не найдена.`);let r=`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><path d="M26 8h13v17l15 13q8 13-4 19H18Q5 51 13 38l13-13z" fill="#132837" stroke="${n.color}" stroke-width="3"/><path d="M17 39h32l3 6q3 9-7 9H22q-10-1-7-9z" fill="${n.color}" opacity=".8"/><path d="M39 13h10l8 14" fill="none" stroke="${n.color}" stroke-width="4"/><path d="M30 14v12l-10 12" stroke="#fff" stroke-opacity=".6" fill="none"/><circle cx="31" cy="44" r="3" fill="#fff" opacity=".7"/></svg>`;return{id:t,templateId:n.id,name:n.name,type:`alchemyTool`,rarity:n.rarity,level:1,upgradeLevel:0,icon:`⚗️`,image:`data:image/svg+xml,`+encodeURIComponent(r),stats:{},stackCount:1,sellPrice:Math.floor(n.price*.15),disassembleYield:{silver:Math.floor(n.price*.1)},description:`Алхимия: +${n.expBonus}% опыта, ${n.extraChance}% шанс сварить 1 дополнительное зелье без дополнительных затрат. Требуется ${n.alchemyLevel} уровень алхимии.`}}
const fail=message=>({success:false,message});
const allowed=i=>i&&!i.isLocked&&!i.boundToClan&&!i.isEquipped&&!i.serverOwned;
const qty=i=>i?.stackCount??1;
const gear=new Set(['weapon','offhand','helmet','armor','pants','gloves','boots','ring','amulet','belt','cloak','artifact']);
const finite=v=>Number.isFinite(v)&&v>=0;
const stamp=n=>Number(n)||0;
const slug=n=>n.toLowerCase().replace(/[^a-zа-яё0-9]+/gi,'_');
const toolOf=(p,kind)=>{const i=p.equipped?.[kind],list=kind==='pickaxe'?pickaxes:retorts;return i?.type===kind?list.find(t=>t.id===i.templateId||!i.templateId&&t.name===i.name):null};
const claimed=(save,id)=>Array.isArray(save.achievements)&&save.achievements.some(a=>a.id===id&&a.claimed===true);
function add(bag,item,max){
 const stackable=['ore','material','potion'].includes(item.type),at=stackable?bag.findIndex(x=>allowed(x)&&x.templateId===item.templateId&&x.type===item.type&&x.name===item.name&&x.rarity===item.rarity):-1;
 if(at>=0){bag[at]={...bag[at],stackCount:qty(bag[at])+qty(item)};return true}
 if(bag.length>=max)return false;bag.push(item);return true;
}
function consume(bag,needs,except){
 let next=bag.map(i=>({...i}));
 for(const {name,count} of needs){let remaining=count;for(const i of next){if(i.id===except||i.name!==name||!allowed(i)||remaining<=0||!Number.isSafeInteger(qty(i))||qty(i)<=0)continue;let taken=Math.min(remaining,qty(i));remaining-=taken;i.stackCount=qty(i)-taken}if(remaining)return null}
 return next.filter(i=>i.stackCount!==0);
}
function draw(level,crit,random,min=1,max=5){
 const a=Math.max(1,Math.floor(min)),b=Math.max(a+1,Math.floor(max));if(random()<crit)return {count:b,isCrit:true};
 const span=b-a;if(span===1)return {count:a,isCrit:false};const s=Math.min(100,Math.max(1,level))-1,weights=span===2?[85+s*.05,15-s*.05]:[60+s*.12,28-s*.12,...Array(span-2).fill(12/(span-2))];let roll=random()*100;
 for(let i=0;i<weights.length;i++)if((roll-=weights[i])<0)return {count:a+i,isCrit:false};return {count:b-1,isCrit:false};
}
function miningCounters(save,p,amount,patch){
 patch.statsSummary={...p.statsSummary,oresMined:stamp(p.statsSummary?.oresMined)+amount};
 const quests=(save.quests||[]).map(q=>{if(q.category!=='mining')return q;const currentCount=Math.min(q.targetCount,stamp(q.currentCount)+amount);return {...q,currentCount,completed:currentCount>=q.targetCount}});
 const achievements=(save.achievements||[]).map(q=>{if(q.id!=='ach_4')return q;const progress=Math.min(q.maxProgress,stamp(q.progress)+amount);return {...q,progress,completed:progress>=q.maxProgress}});
 return {quests,achievements};
}
function levelFor(xp,level){while(xp>=level*175&&level<100)level++;return level}
function expeditionRewards(hours,level,random){
 const available=expeditionPool.filter(x=>x.minLevel<=Math.max(1,level)),out=new Map(),n=hours>=7?4:hours>=3?3:2,base=Math.max(1,Math.round(hours*.45));
 for(let i=0;i<n;i++){const mult=hours>=7?1.8:hours>=3?1.25:1,weights=available.map(x=>x.weight*(x.rarity==='common'?1:mult));let draw=random()*weights.reduce((a,b)=>a+b,0),c=available[0];for(let k=0;k<available.length;k++)if((draw-=weights[k])<=0){c=available[k];break}const r=c.rarity,f=r==='common'?1:r==='uncommon'?.8:r==='rare'?.55:r==='epic'?.35:.2,count=Math.max(1,Math.round((base+random()*(hours+2))*f));if(out.has(c.name))out.get(c.name).count+=count;else out.set(c.name,{name:c.name,icon:c.icon,type:c.type,rarity:r,count})}
 return [...out.values()];
}
export const gatherKinds=new Set(['mine','expedition-start','expedition-claim','expedition-leave','buy-pickaxe','buy-retort','upgrade','equip','unequip','lock','sell','disassemble']);
export function gatherCommand(save,command,{random=Math.random,id=()=>crypto.randomUUID(),now=Date.now(),premium=false}={}){
 const p=save.player,kind=command.kind,target=command.recipeId;
 if(p.inventory.some(i=>!i||typeof i.id!=='string'))return fail('Некоректна сумка героя.');
 if(p.worldJourney||save.activeDungeonRun)return fail('Спочатку заверши подорож або підземелля.');
 const anywhere=['equip','unequip','lock','sell','disassemble'].includes(kind);
 if(!anywhere&&p.worldPlace!=='settlement')return fail('Спочатку повернися в поселення.');
 let bag=p.inventory.map(i=>({...i})),patch={},extra={},details={},message='';
 const finish=()=>({success:true,message,player:{...p,...patch},patch,savePatch:extra,details});
 if(kind==='mine'){
  const v=veins.find(x=>x.id===target);if(!v)return fail('Невідома жила.');
  if(!finite(p.miningLevel)||p.miningLevel<v.levelReq||!finite(p.stamina)||p.stamina<v.staminaCost)return fail('Бракує рівня або енергії шахти.');
  const tool=toolOf(p,'pickaxe'),crit=Math.min(.025,Math.max(.004,.008-Math.max(0,v.levelReq-1)*.00003)+(tool?.critBonus||0)/100+Math.min(.003,Math.max(0,p.attributes?.luck||0)*.00003)+(claimed(save,'ach_4')?.001:0));
  const {count,isCrit}=draw(v.levelReq,crit,random,v.baseYieldMin,v.baseYieldMax);
  const ore={id:'ore_'+id(),templateId:v.id,name:v.oreYield,type:'ore',rarity:isCrit?'rare':'common',level:v.levelReq,upgradeLevel:0,icon:v.icon,description:'Добытая руда из жилы «'+v.name+'».',stats:{},sellPrice:Math.max(2,Math.round(10+v.levelReq*2)),disassembleYield:{ore:1},stackCount:count};
  if(!add(bag,ore,p.maxInventorySlots))return fail('Немає місця в сумці.');
  const bonus=[];
  for(const m of materials[v.id]||[]){if(random()>m.chance*.5)continue;const r=draw(v.levelReq+(m.rarity==='epic'?15:0),crit,random),item={id:'mine_mat_'+id(),templateId:'mine_mat_'+slug(m.name),name:m.name,type:'material',rarity:m.rarity,level:v.levelReq,upgradeLevel:0,icon:m.icon,description:'Редкий материал из жилы «'+v.name+'».',stats:{},sellPrice:Math.max(5,v.levelReq*2),disassembleYield:{silver:Math.max(2,Math.floor(v.levelReq/3))},stackCount:r.count};if(add(bag,item,p.maxInventorySlots))bonus.push(m.name+' ×'+r.count)}
  if(random()<v.gemChance){const item={id:'gem_'+id(),templateId:'mining_gem',name:'Сырой самоцвет',type:'material',rarity:'rare',level:v.levelReq,upgradeLevel:0,icon:'💎',description:'Самоцвет, найденный в руде.',stats:{},sellPrice:35+v.levelReq,disassembleYield:{silver:80},stackCount:draw(v.levelReq+20,crit,random,1,3).count};add(bag,item,p.maxInventorySlots)}
  const xp=stamp(p.miningExp)+Math.round(Math.max(8,v.levelReq*2+6)*(1+(tool?.expBonus||0)/100));patch={inventory:bag,stamina:p.stamina-v.staminaCost,miningExp:xp,miningLevel:levelFor(xp,p.miningLevel)};extra=miningCounters(save,p,count,patch);details={yieldCount:count,isCrit,oreName:[v.oreYield,...bonus].join(' + ')};message='Видобуто '+count+' × '+v.oreYield;return finish();
 }
 if(kind==='expedition-start'){
  const hours=Number(target);if(![1,3,7].includes(hours))return fail('Невідома тривалість експедиції.');
  if(premium)return fail('Premium видобуває ресурси автоматично.');
  if(!Number.isSafeInteger(p.miningLevel)||p.miningLevel<1)return fail('Некоректний рівень шахти.');
  if(p.miningExpedition)return fail('Експедиція вже триває.');
  patch.miningExpedition={durationHours:hours,startedAt:now,endsAt:now+hours*3600000,rewards:expeditionRewards(hours,p.miningLevel,random)};message='Експедиція розпочалася: '+hours+' год.';return finish();
 }
 if(kind==='expedition-claim'||kind==='expedition-leave'){
  const e=p.miningExpedition;if(!e)return fail('Немає активної експедиції.');
  const elapsed=Math.max(0,now-e.startedAt),ratio=Math.min(1,elapsed/Math.max(1,e.endsAt-e.startedAt)),claim=kind==='expedition-claim';
  if(claim&&now<e.endsAt)return fail('Експедиція ще триває.');
  if(![1,3,7].includes(e.durationHours)||!Array.isArray(e.rewards)||!Number.isFinite(e.startedAt)||!Number.isFinite(e.endsAt))return fail('Некоректні дані експедиції.');
  const fraction=claim?1:elapsed>=300000?ratio*.85:0;
  let rewards=e.rewards.map(x=>({...x,count:Math.floor(x.count*fraction)})).filter(x=>x.count>0);
  if(!claim&&fraction>0&&!rewards.length&&e.rewards.length)rewards=[{...e.rewards[0],count:1}];
  for(const x of rewards){if(!Number.isSafeInteger(x.count)||x.count>1000||!expeditionPool.some(t=>t.name===x.name&&t.type===x.type&&t.rarity===x.rarity))return fail('Некоректна здобич експедиції.');if(!add(bag,{id:'expedition_'+id(),templateId:'expedition_'+slug(x.name),name:x.name,type:x.type,rarity:x.rarity,level:1,upgradeLevel:0,icon:x.icon,description:'Добыто в шахтёрской экспедиции.',stats:{},sellPrice:2,disassembleYield:x.type==='ore'?{ore:1}:{silver:2},stackCount:x.count},p.maxInventorySlots))return fail('Немає місця в сумці.')}
  const amount=rewards.reduce((a,b)=>a+b.count,0),xp=stamp(p.miningExp)+Math.max(0,Math.round(e.durationHours*25*(claim?1:ratio*.85)));
  patch={inventory:bag,miningExp:xp,miningLevel:claim?levelFor(xp,p.miningLevel):p.miningLevel,miningExpedition:null};if(amount)extra=miningCounters(save,p,amount,patch);message='Отримано '+amount+' ресурсів.';return finish();
 }
 if(kind==='buy-pickaxe'||kind==='buy-retort'){
  const pick=kind==='buy-pickaxe',type=pick?'pickaxe':'alchemyTool',t=(pick?pickaxes:retorts).find(x=>x.id===target);if(!t)return fail('Невідомий інструмент.');
  if(!Number.isFinite(p[pick?'miningLevel':'alchemyLevel'])||p[pick?'miningLevel':'alchemyLevel']<t[pick?'miningLevel':'alchemyLevel'])return fail('Недостатній рівень ремесла.');
  if(!finite(p.gold)||p.gold<t.price)return fail('Бракує золота.');
  const uid='tool_'+id(),item=pick?{id:uid,templateId:t.id,name:t.name,type,rarity:t.rarity,level:1,upgradeLevel:0,icon:'⛏️',image:pickaxeImage(t.color),stats:{},description:'Шахта: +'+t.critBonus+' п.п. к шансу крита, +'+t.expBonus+'% опыта горного дела.',sellPrice:Math.floor(t.price*.15),disassembleYield:{silver:Math.floor(t.price*.1)},stackCount:1}:makeRetort(t.id,uid);
  if(!add(bag,item,p.maxInventorySlots))return fail('Немає місця в сумці.');
  patch={inventory:bag,gold:p.gold-t.price};message='Придбано: '+t.name;return finish();
 }
 const equipped={...p.equipped},at=bag.findIndex(x=>x.id===target),slot=Object.keys(equipped).find(k=>equipped[k]?.id===target),item=at>=0?bag[at]:equipped[slot];
 if(!item||item.serverOwned)return fail('Предмет недоступний у цьому сховищі.');
 if(kind==='lock'){const x={...item,isLocked:!item.isLocked};if(at>=0)bag[at]=x;else equipped[slot]=x;patch={inventory:bag,equipped};message=x.isLocked?'Предмет заблоковано.':'Предмет розблоковано.';return finish()}
 if(kind==='equip'){
  if(at<0||!gear.has(item.type)&&!['pickaxe','alchemyTool'].includes(item.type))return fail('Предмет не можна спорядити.');
  const tool=item.type==='pickaxe'||item.type==='alchemyTool';if(tool){const pick=item.type==='pickaxe',t=(pick?pickaxes:retorts).find(x=>x.id===item.templateId||!item.templateId&&x.name===item.name);if(!t||p[pick?'miningLevel':'alchemyLevel']<t[pick?'miningLevel':'alchemyLevel'])return fail('Недостатній рівень ремесла.')}else if(item.level>p.level+10)return fail('Недостатній рівень героя.');
  const prev=equipped[item.type];if(prev?.serverOwned)return fail('Спочатку зніми серверний предмет.');bag.splice(at,1);if(prev)bag.push({...prev,isEquipped:false});equipped[item.type]={...item,isEquipped:true};patch={inventory:bag,equipped};message='Споряджено: '+item.name;return finish();
 }
 if(kind==='unequip'){if(!slot||bag.length>=p.maxInventorySlots)return fail('Немає місця в сумці або предмет не споряджено.');delete equipped[slot];bag.push({...item,isEquipped:false});patch={inventory:bag,equipped};message='Знято: '+item.name;return finish()}
 if(kind==='sell'||kind==='disassemble'){
  if(at<0||!allowed(item))return fail('Захищений або споряджений предмет не можна видалити.');
  bag.splice(at,1);patch={inventory:bag};if(kind==='sell'){patch.gold=stamp(p.gold)+(finite(item.sellPrice)&&item.sellPrice?item.sellPrice:10);message='Предмет продано.'}else{const ore=stamp(item.disassembleYield?.ore),silver=stamp(item.disassembleYield?.silver);if(ore>0&&!add(bag,{id:'mat_iron_ore_'+id(),templateId:'iron_ore',name:'Железная руда',type:'ore',rarity:'common',level:1,upgradeLevel:0,icon:'⚪',description:'Руда, полученная разбором снаряжения.',stats:{},sellPrice:12,disassembleYield:{ore:1},stackCount:ore},p.maxInventorySlots))return fail('Немає місця для руди.');patch.silver=stamp(p.silver)+silver;message='Предмет розібрано.'}return finish();
 }
 if(kind==='upgrade'){
  if(!gear.has(item.type)||item.isLocked||item.boundToClan)return fail('Предмет не можна заточити.');
  const r=item.upgradeLevel||0;if(!Number.isSafeInteger(r)||r<0||r>=25)return fail('Досягнуто максимального рівня заточки.');
  const protection=command.protected===true,gold=Math.round(60*1.25**Math.min(10,r)*1.32**Math.max(0,r-10)),silver=Math.round(40*1.22**Math.min(10,r)*1.3**Math.max(0,r-10)),cost=silver+(protection?Math.max(250,Math.round(silver*1.5)):0);
  if(!finite(p.energy)||p.energy<4||!finite(p.gold)||p.gold<gold||!finite(p.silver)||p.silver<cost)return fail('Бракує енергії, золота або срібла.');
  const band=[...bands].reverse().find(b=>item.level>=b.level)||bands[0],needs=r<5?[]:[{name:band.ore,count:3+Math.floor(r/4)},{name:['armor','offhand','helmet'].includes(item.type)?band.armorMaterial:band.weaponMaterial,count:1+Math.floor(r/8)},...(r>=10?[{name:catalysts[band.ore],count:1+Math.floor(r/10)}]:[])];
  bag=consume(bag,needs,item.id);if(!bag)return fail('Бракує незаблокованих матеріалів.');
  const chance=Math.min(1,(r<5?1:r<10?.75:r<15?.45:r<20?.3:.2)+(claimed(save,'ach_5')?.03:0)),success=random()<chance,level=success?r+1:protection?r:Math.max(Math.floor(r/5)*5,r-1),newItem={...item,upgradeLevel:level};
  if(at>=0)bag=bag.map(x=>x.id===item.id?newItem:x);else equipped[slot]=newItem;
  patch={inventory:bag,equipped,energy:p.energy-4,gold:p.gold-gold,silver:p.silver-cost};
  if(success)patch.statsSummary={...p.statsSummary,itemsUpgraded:stamp(p.statsSummary?.itemsUpgraded)+1,maxUpgradeReached:Math.max(stamp(p.statsSummary?.maxUpgradeReached),level)};
  details={outcome:success};message=success?'Успіх! Заточено до +'+level+'.':'Заточка не вдалася. Рівень +'+level+'.';return finish();
 }
 return fail('Невідома команда.');
}
