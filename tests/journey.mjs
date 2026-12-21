// Run with Node 24. No network requests or Telegram credentials.
import {strict as assert} from 'node:assert';
import {DatabaseSync} from 'node:sqlite';
import {registerHooks} from 'node:module';
import {trail,chapters,storyProgress} from '../addons/journey-v5.js';
import {guardMana,fieldPotion} from '../tgcloud/lib/skills.js';
const hero={level:5,regionProgress:{}};
assert.equal(trail(hero).length,9);
assert.match(trail(hero)[1].need,/ранг/);
hero.regionProgress.reg_plains={kills:6,eliteWins:1};
assert.equal(trail(hero)[0].score,7);
Object.assign(hero.regionProgress.reg_plains,{eliteWins:2,bossWins:1});
assert.ok(trail(hero)[0].done);
hero.ascension={rank:'D'};
assert.equal(trail(hero)[1].need,'');
hero.level=120;
for(const [id] of chapters) hero.regionProgress[id]={kills:12,eliteWins:5,bossWins:1};
assert.ok(trail(hero).every(r=>r.done&&r.score===9));
assert.ok(storyProgress(trail(hero)).every(r=>r.passages.length===4));
const newHero={level:100,regionProgress:{reg_plains:{kills:6,eliteWins:1},reg_dragon:{kills:6,eliteWins:2,bossWins:1}}};
const preview=storyProgress(trail(newHero));assert.equal(preview[0].passages.length,2);
assert.equal(preview[8].passages.length,0);assert.equal(preview[8].done,true);
newHero.regionProgress.reg_plains.eliteWins=2;assert.equal(storyProgress(trail(newHero))[0].passages.length,3);
newHero.regionProgress.reg_plains.bossWins=1;newHero.ascension={rank:'D'};assert.equal(storyProgress(trail(newHero))[1].passages.length,1);

assert.equal(guardMana({mp:30,maxMp:100},{blockMana:5}),30);
assert.equal(guardMana({mp:95,maxMp:100}),5);
assert.equal(fieldPotion({hp:1,maxHp:100}),40);
assert.equal(fieldPotion({hp:99,maxHp:100}),1);
assert.equal(fieldPotion({hp:0,maxHp:100},true),30);
const sql=new DatabaseSync(':memory:');
sql.exec('CREATE TABLE cloud_saves(user_id TEXT PRIMARY KEY,rev INTEGER,saved_at TEXT,device TEXT,level INTEGER,hero_name TEXT,data TEXT)');
globalThis.testDb={
  async get(q,p){return sql.prepare(q).get(p)},
  async run(q,p){return {rowsAffected:Number(sql.prepare(q).run(p).changes)}}
};
registerHooks({resolve(name,ctx,next){return name==='sdk'?{url:'data:text/javascript,export const db=globalThis.testDb',shortCircuit:true}:next(name,ctx)}});
const {handleCloudSave}=await import('../tgcloud/lib/cloudSave.js');
const write=(baseRev,device,level=10,force=false)=>handleCloudSave({method:'POST',body:{baseRev,device,force,data:JSON.stringify({player:{userId:'7',level,name:device}})}},'7');
for (let rev=0;rev<3;rev++) {
  const pair=await Promise.all([write(rev,'A'+rev),write(rev,'B'+rev)]);
  assert.deepEqual(pair.map(x=>x.status).sort(),[200,409]);
}
assert.equal((await write(1,'A2',10,true)).status,409);
assert.equal((await write(3,'A2',5)).status,409);
assert.equal((await write(3,'C',5,true)).status,200);
const read=async query=>(await handleCloudSave({path:'/api/ae-save?'+query},'7')).body;
assert.equal(JSON.parse((await read('bak=1')).data).player.level,10);
assert.equal(JSON.parse((await read('full=1')).data).player.level,5);
console.log('Journal, combat, concurrent saves, backup and restore OK');
const {withReceipts}=await import('../tgcloud/lib/rewardReceipts.js');
const world={tables:{}};
for (const mode of ['coop','duel','horde']) {
  const request={method:'POST',path:'/api/'+mode+'/claim',body:{receiptHero:'A'}};
  const send=(claimed=false)=>withReceipts(world,request,{id:7},100,()=>({status:200,body:{reward:{gold:19},alreadyClaimed:claimed}}));
  await send(); // disconnect before reading the response
  await send(true);
  const pending=async(id,hero,ack=[])=>(await withReceipts(world,{method:'POST',path:'/api/ae-receipts',body:{receiptHero:hero,ack}},{id},101)).body.pending;
  const list=await pending(7,'A');
  assert.equal(list.length,1);
  assert.equal(list[0].reward.gold,19);
  assert.deepEqual(await pending(8,'A',[list[0].id]),[]);
  assert.deepEqual(await pending(7,'B',[list[0].id]),[]);
  assert.deepEqual(await pending(7,'A'),list);
  assert.deepEqual(await pending(7,'A',[list[0].id]),[]);
}
console.log('Receipts for three modes, ownership and acknowledgement OK');
const {preparation,equipmentOverview,priorities}=await import('../addons/progression-v2.js');
const testPlayer={level:1,alchemyLevel:1,inventory:[{name:'Уголь',stackCount:2},{name:'Медная руда'}],equipped:{},energy:0};
assert.equal(preparation(testPlayer)[0].ready,true);
assert.equal(preparation(testPlayer)[1].route,'fishing');
assert.equal(preparation(testPlayer)[2].locked,true);
assert.equal(priorities(testPlayer,[])[0].route,'return');
assert.equal(equipmentOverview(testPlayer).bag,2);
const alt='8000000000000001';
const altWrite=(baseRev,resetVersion,level=10,expected=0)=>handleCloudSave({method:'POST',body:{baseRev,device:'test',data:JSON.stringify({resetVersion,player:{userId:alt,level,name:'test'}})}},alt,false,expected);
assert.equal((await altWrite(0,0)).status,200);
assert.equal((await handleCloudSave({path:'/api/ae-save?full=1'},alt,false,1)).body.resetRequired,true);
assert.equal((await altWrite(1,0,10,1)).status,409);
assert.equal((await altWrite(1,1,1,1)).status,200);
assert.equal((await handleCloudSave({path:'/api/ae-save?full=1'},alt,false,1)).body.level,1);
console.log('Preparation, gear and reset generations OK');
const {recipeOptions,saleOptions,gearDeltas}=await import('../addons/planner-v3.js');
const recipe={id:'coal',levelReq:1,ingredients:[{name:'coal',count:2}]};
const inv=[{id:'a',name:'coal',stackCount:1,sellPrice:3},{id:'b',name:'coal',stackCount:4,isLocked:true,sellPrice:3},{id:'c',name:'coal',stackCount:3,sellPrice:3}];
const plannerHero={level:1,alchemyLevel:1,alchemyEnergy:4,inventory:inv};
const catalog={alchemy:[recipe],crafting:[]};
const opt=recipeOptions(plannerHero,catalog)[0];
assert.equal(opt.ingredients[0].have,4);
assert.equal(opt.ready,true);
assert.equal(recipeOptions({...plannerHero,inventory:inv.slice(0,2)},catalog)[0].ready,false);
assert.deepEqual(saleOptions(plannerHero,opt).map(x=>[x.held,x.available]),[[1,0],[1,2]]);
assert.deepEqual(gearDeltas({level:10,inventory:[{id:'new',type:'weapon',level:10,stats:{attack:5,defense:1}}],equipped:{weapon:{stats:{attack:3,defense:2}}}},{}).map(x=>x.allBetter),[false]);
for(const path of ['/api/ae-clanx/goal/claim','/api/ae-clanx/chest','/api/ae-clanx/raid/claim','/api/ae-clanx/fort/hunt/claim','/api/ae-clanx/wild/claim','/api/ae-clanx/wild/collect','/api/quests/special/claim','/api/ae-season/claim','/api/ae-mentor/claim']){
  const w={tables:{}},r=await withReceipts(w,{path,method:'POST',body:{receiptHero:'hero'}},{id:9},100,()=>({status:200,body:{reward:{gold:2},unique:1}}));
  assert.ok(r.body.receipt);
  assert.equal(w.tables.reward_receipts[0].reward.unique,path.endsWith('/collect')?1:undefined);
}
const {residentQuote}=await import('../tgcloud/lib/economy.js');
const {recommendPrice}=await import('../tgcloud/lib/marketPlus.js');
const item={id:'itm',templateId:'ore_coal',type:'ore',sellPrice:20,rarity:'common'};
const now=Date.parse('2026-12-20T22:01:00Z');
assert.equal(residentQuote(item,now).day,'2026-12-21');
assert.equal(residentQuote({...item,sellPrice:0},now).resident,0);
const q=recommendPrice({tables:{market_listings:[{status:'active',item_json:item,price_gold:99999,quantity:1},{status:'sold',item_json:item,price_gold:30,quantity:2,sold_at:new Date(now-1000).toISOString()}]}},item,now);
assert.equal(q.price,15);assert.equal(q.basis,'sales');assert.equal(q.n,1);
const {potionFx}=await import('../tgcloud/lib/potions.js');
assert.equal(potionFx({templateId:'pot_hp_small'}).heal,120);
assert.equal(potionFx({templateId:'basic_boar_ration'}).heal,100);
console.log('Live plan, protected stock, trade quotes and extended receipts OK');

// The retired style is only recognized for migrating old preferences, never as a lazy entry.
const {readFileSync,readdirSync}=await import('node:fs');
const dist=new URL('../dist/',import.meta.url);
const html=readFileSync(new URL('index.html',dist),'utf8');
const imports=JSON.parse(html.match(/<script type="importmap">(.*?)<\/script>/s)[1]).imports;
assert.ok(Object.values(imports).includes('/assets/aeth-shell-v6.js'));
for(const path of Object.values(imports)){
  const src=readFileSync(new URL(path.slice(1),dist),'utf8');
  assert.doesNotMatch(src,/BetaHuntDashboard|FantasyBetaLayout|entry-D8TTaueX|entry-D7bEWsF/);
}
assert.ok(!readdirSync(new URL('assets/',dist)).some(f=>/^(?:BetaHuntDashboard|FantasyBetaLayout|entry-D8TTaueX|entry-D7bEWsF)/.test(f)));
console.log('Two live interfaces; retired assets and loaders removed OK');
const {executeHeroCommand}=await import('../tgcloud/lib/heroCommands.js');
const {catalog:liveCatalog}=await import('../tgcloud/lib/recipeCatalog.js');
const recipeSave={resetVersion:0,player:{id:'hero-command',userId:'701',name:'Hero',level:30,worldPlace:'settlement',maxInventorySlots:30,alchemyLevel:1,alchemyEnergy:50,alchemyExp:0,miningLevel:1,silver:0,equipped:{},statsSummary:{},inventory:[{id:'protected',name:'Уголь',type:'ore',stackCount:9,isLocked:true},{id:'free',name:'Уголь',type:'ore',stackCount:2}]}};
const cmd={kind:'alchemy',recipeId:'alc_hp_small'};
const crafted=executeHeroCommand(recipeSave,cmd,{random:()=>.5,id:()=>'test'});
assert.ok(crafted.success);assert.equal(crafted.player.alchemyEnergy,46);assert.equal(crafted.player.inventory.find(i=>i.id==='protected').stackCount,9);
assert.equal(crafted.player.inventory.find(i=>i.templateId==='alc_hp_small').stackCount,2);
assert.equal(executeHeroCommand({...recipeSave,player:{...recipeSave.player,worldPlace:'field'}},cmd).success,false);
assert.equal(executeHeroCommand({...recipeSave,player:{...recipeSave.player,inventory:[recipeSave.player.inventory[0]]}},cmd).success,false);
const writeHero=(baseRev,save)=>handleCloudSave({path:'/api/ae-save',method:'POST',body:{baseRev,device:'test',data:JSON.stringify(save)}},'701',false,0);
assert.equal((await writeHero(0,recipeSave)).status,200);
const command=(op,rev=1,recipe=cmd,user='701')=>handleCloudSave({path:'/api/ae-save/command',method:'POST',body:{operationId:op,baseRev:rev,hero:'hero-command',resetVersion:0,command:recipe}},user,false,0);
const op=crypto.randomUUID();
const pair=await Promise.all([command(op),command(op)]);
assert.deepEqual(pair.map(x=>x.status),[200,200]);assert.ok(pair.some(x=>x.body.replayed));
const applied=JSON.parse(pair[0].body.data);assert.equal(applied.player.alchemyEnergy,46);assert.equal(applied.player.inventory.find(i=>i.templateId==='alc_hp_small').stackCount,2);
assert.equal((await command(op,1,{kind:'alchemy',recipeId:'alc_mp_small'})).status,409);
assert.equal((await command(crypto.randomUUID(),1)).status,409);
assert.equal((await command(crypto.randomUUID(),2)).status,422);
const old={...applied};delete old.engineReceipts;assert.equal((await writeHero(2,old)).status,200);
const replay=await command(op);assert.ok(replay.body.replayed);assert.equal(replay.body.rev,3);
assert.equal(JSON.parse(replay.body.data).player.alchemyEnergy,46);
assert.equal((await command(op,1,cmd,'702')).status,409);
// Exercise each actual recipe with legal stock and highest skills (all class and regional variants).
for(const [kind,list] of [['alchemy',liveCatalog.alchemy],['craft',liveCatalog.crafting]])for(const r of list){
 const save={player:{...recipeSave.player,level:120,alchemyLevel:100,miningLevel:100,alchemyEnergy:100,smithingXp:10000,classId:r.result?.targetClass||'warrior',statsSummary:{monstersKilled:100},inventory:r.ingredients.map((i,j)=>({id:'i'+j,name:i.name,type:'material',stackCount:i.count}))}};
 const res=executeHeroCommand(save,{kind,recipeId:r.id},{random:()=>.7,id:()=>r.id});
 assert.ok(res.success,r.id+': '+res.message);
}
console.log('Server command CAS, replay, protection, ownership and full recipe catalog OK',liveCatalog.alchemy.length,liveCatalog.crafting.length);
const {veins,bands}=await import('../tgcloud/lib/gatherCatalog.js');
const gatherBase={resetVersion:0,player:{...recipeSave.player,level:100,miningLevel:100,miningExp:10000,stamina:100,energy:100,gold:100000,silver:100000,inventory:[],equipped:{},attributes:{luck:10},statsSummary:{oresMined:0},maxInventorySlots:60},quests:[{id:'mine-q',category:'mining',targetCount:20,currentCount:0}],achievements:[{id:'ach_4',maxProgress:50,progress:0}]};
const g=(save,kind,recipeId,opts={})=>executeHeroCommand(save,{kind,recipeId,...(opts.protected?{protected:true}:{})},{random:()=>.5,id:()=>crypto.randomUUID(),now:1000000,...opts});
for(const v of veins){
 const r=g(gatherBase,'mine',v.id);assert.ok(r.success,v.id);assert.equal(r.player.stamina,100-v.staminaCost);assert.ok(r.details.yieldCount>=v.baseYieldMin);assert.equal(r.savePatch.quests[0].currentCount,r.details.yieldCount);assert.equal(r.savePatch.achievements[0].progress,r.details.yieldCount);
}
assert.equal(g({...gatherBase,player:{...gatherBase.player,stamina:0}},'mine','ore_coal').success,false);
assert.equal(g(gatherBase,'mine','unknown').success,false);
const start=g(gatherBase,'expedition-start','3');assert.ok(start.success);assert.equal(g({...gatherBase,player:start.player},'expedition-claim','active').success,false);
assert.equal(g(gatherBase,'expedition-start','3',{premium:true}).success,false);
const claim= g({...gatherBase,player:start.player},'expedition-claim','active',{now:start.player.miningExpedition.endsAt});assert.ok(claim.success);assert.equal(claim.player.miningExpedition,null);assert.ok(claim.player.inventory.length);assert.equal(g({...gatherBase,player:claim.player},'expedition-claim','active').success,false);
const purchase=g(gatherBase,'buy-pickaxe','pickaxe_common');assert.ok(purchase.success);assert.equal(purchase.player.gold,99750);
const tool=purchase.player.inventory[0],eq=g({...gatherBase,player:purchase.player},'equip',tool.id);assert.ok(eq.success);assert.equal(eq.player.equipped.pickaxe.id,tool.id);assert.equal(eq.player.inventory.length,0);
const uneq=g({...gatherBase,player:eq.player},'unequip',tool.id);assert.ok(uneq.success);assert.equal(uneq.player.inventory[0].id,tool.id);
const sword={id:'weapon-1',name:'Sword',type:'weapon',level:1,upgradeLevel:0,sellPrice:100,disassembleYield:{silver:20},stats:{attack:10}};
const eqSave={...gatherBase,player:{...gatherBase.player,inventory:[sword]}};
const up=g(eqSave,'upgrade',sword.id);assert.ok(up.success);assert.equal(up.player.inventory[0].upgradeLevel,1);assert.equal(up.player.gold,99940);assert.equal(up.player.silver,99960);
const locked=g(eqSave,'lock',sword.id);assert.equal(g({...eqSave,player:locked.player},'sell',sword.id).success,false);
assert.equal(g(eqSave,'sell',sword.id).player.gold,100100);assert.equal(g(eqSave,'disassemble',sword.id).player.silver,100020);
const higher={...sword,upgradeLevel:5},band=bands[0],highSave={...gatherBase,player:{...gatherBase.player,inventory:[higher,{id:'ore',name:band.ore,stackCount:4},{id:'trophy',name:band.weaponMaterial,stackCount:1}]}};
const failed=g(highSave,'upgrade',higher.id,{random:()=>.99,protected:true});assert.ok(failed.success);assert.equal(failed.details.outcome,false);assert.equal(failed.player.inventory[0].upgradeLevel,5);assert.ok(failed.player.gold<highSave.player.gold);
assert.equal(g({...highSave,player:{...highSave.player,inventory:[higher,{id:'ore',name:band.ore,stackCount:4,isLocked:true},{id:'trophy',name:band.weaponMaterial,stackCount:1}]}},'upgrade',higher.id).success,false);
const mineSave={...gatherBase,player:{...gatherBase.player,userId:'703',id:'mine-703'}};
assert.equal((await handleCloudSave({path:'/api/ae-save',method:'POST',body:{data:JSON.stringify(mineSave),baseRev:0,device:'test'}},'703',false,0)).status,200);
const mineOp={path:'/api/ae-save/command',method:'POST',body:{operationId:crypto.randomUUID(),baseRev:1,hero:'mine-703',resetVersion:0,command:{kind:'mine',recipeId:'ore_coal'}}};
const miningPair=await Promise.all([handleCloudSave(mineOp,'703',false,0),handleCloudSave(mineOp,'703',false,0)]);assert.ok(miningPair.every(r=>r.status===200));assert.ok(miningPair.some(r=>r.body.replayed));assert.equal(miningPair[0].body.details.yieldCount,miningPair[1].body.details.yieldCount);assert.equal(JSON.parse(miningPair[0].body.data).player.stamina,97);
console.log('All 11 veins, expedition, equipment, disposal and forge with paid failure and replay OK');
// Fishing uses the original 4 spots, 12 species, and 3 rod tiers; server time and step gate each transition.
const {fishCatalog,fishingSpots,fishingRods,fishIntent}=await import('../tgcloud/lib/fishingRules.js');
assert.equal(fishCatalog.length,12);assert.equal(fishingSpots.length,4);assert.equal(fishingRods.length,3);
const fishBase={...gatherBase,player:{...gatherBase.player,stamina:100,silver:1000,fishing:{exp:0,level:1,rod:0}}};
const fish=(sv,kind,id,now,step)=>executeHeroCommand(sv,{kind:'fish-'+kind,recipeId:id,step},{random:()=>.8,id:()=>crypto.randomUUID(),now});
let f=fish(fishBase,'cast','river',1000000);assert.ok(f.success);assert.equal(f.player.stamina,96);
let sv={...fishBase,player:f.player,...f.savePatch},cast=f.player.fishing.cast;
assert.equal(fish(sv,'hook',cast.id,cast.biteAt-1).success,false);
assert.equal(fish(sv,'hook',cast.id,cast.expiresAt+1).success,false);
f=fish(sv,'hook',cast.id,cast.biteAt);assert.ok(f.success);sv={...sv,player:f.player,...f.savePatch};
assert.equal(fish(sv,'pull',cast.id,cast.biteAt,0).success,false);
for(let i=0;i<26;i++){
 const c=sv.player.fishing.cast;if(c.fight.progress>=100||c.fight.lost)break;
 const intent=fishIntent(c),action=c.fight.tension>75?'slack':intent.mood==='rush'?'brace':'pull';
 const next=fish(sv,action,c.id,c.fight.readyAt,c.fight.step);assert.ok(next.success);sv={...sv,player:next.player,...next.savePatch};
 assert.equal(fish(sv,action,c.id,c.fight.readyAt+1000,c.fight.step).success,false);
}
if(sv.player.fishing.cast.fight.progress>=100){f=fish(sv,'land',cast.id,cast.expiresAt+100000);assert.ok(f.success);assert.equal(f.player.fishing.catches,1);assert.equal(f.player.inventory.filter(i=>i.templateId.startsWith('fish_')).length,1);assert.equal(fish({...sv,player:f.player,...f.savePatch},'land',cast.id,cast.expiresAt+100000).success,false);}
else assert.ok(sv.player.fishing.cast.fight.lost);
const fishSave={...fishBase,player:{...fishBase.player,userId:'704',id:'fish-704'}};
await handleCloudSave({path:'/api/ae-save',method:'POST',body:{data:JSON.stringify(fishSave),baseRev:0,device:'test'}},'704',false,0);
const fishOp={path:'/api/ae-save/command',method:'POST',body:{operationId:crypto.randomUUID(),baseRev:1,hero:'fish-704',resetVersion:0,command:{kind:'fish-cast',recipeId:'river'}}};
const fp=await Promise.all([handleCloudSave(fishOp,'704',false,0,{now:1000000}),handleCloudSave(fishOp,'704',false,0,{now:1000000})]);assert.ok(fp.every(x=>x.status===200));assert.equal(fp[0].body.details.fishing.cast.id,fp[1].body.details.fishing.cast.id);
const fake=JSON.parse(fp[0].body.data);fake.player.fishing={...fake.player.fishing,catches:999};fake.engineFishing=fake.player.fishing;
assert.equal((await handleCloudSave({path:'/api/ae-save',method:'POST',body:{baseRev:2,device:'test',data:JSON.stringify(fake)}},'704',false,0)).status,200);
const canonicalFish=JSON.parse((await handleCloudSave({path:'/api/ae-save?full=1'},'704',false,0)).body.data);
assert.equal(canonicalFish.engineFishing.catches,0);assert.equal(canonicalFish.player.fishing.catches,0);
console.log('Fishing: server clock, movement gates, protected journal, CAS replay and catalog OK');
// Exact formulas of the native combat build, with deterministic rolls.
const {damageValue,playerStrikes,enemyStrike,handleCombatMath}=await import('../tgcloud/lib/combatMath.js');
const strike={power:100,multiplier:1,damageType:'physical',targetDefense:75,targetMagicDefense:0,armorPenetration:0};
assert.equal(damageValue(strike),50);
assert.equal(damageValue({...strike,armorPenetration:75}),100);
assert.equal(damageValue({...strike,damageType:'true',extraDamageMultiplier:.5}),50);
assert.equal(damageValue({...strike,damageType:'fire',targetMagicDefense:90,targetResistances:{fire:20}}),40);
const playerHit={...strike,hits:1,mainHits:1,accuracy:100,evasion:0,critChance:25,critDamage:150};
assert.deepEqual(playerStrikes(playerHit,()=>.1),[{hit:true,critical:true,damage:75}]);
assert.deepEqual(playerStrikes({...playerHit,invulnerable:true},()=>0),[{hit:false,critical:false,damage:0}]);
assert.equal(playerStrikes({...playerHit,guaranteed:true,invulnerable:true},()=>.7)[0].hit,false);
const enemy={power:100,attackMultiplier:1,levelScale:1,enrage:1,modeMultiplier:1,mitigation:.5,resistance:20,damageTaken:1,evasion:0,critChance:25};
assert.deepEqual(enemyStrike(enemy,()=>.1),{damage:60,evaded:false,critical:true});
assert.deepEqual(enemyStrike(enemy,()=>.99),{damage:0,evaded:true,critical:false});
assert.equal(handleCombatMath({method:'POST',body:{kind:'damage',context:{...strike,power:-1}}}).status,400);
assert.equal(handleCombatMath({method:'POST',body:{kind:'flee',context:{}}},()=>.64).body.result,true);
assert.equal(handleCombatMath({method:'POST',body:{kind:'flee',context:{}}},()=>.65).body.result,false);
console.log('Combat: native damage, resistance, accuracy, crits, invulnerability and flee math OK');
// A manual mining swing now synchronizes and commits in one revision; old commands remain compatible.
const combinedBase={...mineSave,player:{...mineSave.player,userId:'705',id:'mine-705',stamina:50},engineFishing:{catches:99}};
const initial=await handleCloudSave({path:'/api/ae-save',method:'POST',body:{data:JSON.stringify(combinedBase),baseRev:0,device:'test'}},'705',false,0);
assert.equal(initial.status,200);
const mkCombined=(baseRev,save,device='test')=>({path:'/api/ae-save/command',method:'POST',body:{operationId:crypto.randomUUID(),baseRev,hero:'mine-705',resetVersion:0,device,command:{kind:'mine',recipeId:'ore_coal'},syncData:JSON.stringify(save)}});
const incoming={...combinedBase,player:{...combinedBase.player,stamina:53,gold:100010},engineReceipts:[{id:'fake'}]};
const combined=mkCombined(1,incoming);
const both=await Promise.all([handleCloudSave(combined,'705',false,0),handleCloudSave(combined,'705',false,0)]);
assert.ok(both.every(x=>x.status===200));assert.ok(both.some(x=>x.body.replayed));
assert.equal(both[0].body.rev,2);assert.equal(both[1].body.rev,2);
const afterCombined=JSON.parse(both[0].body.data);
assert.equal(afterCombined.player.stamina,50);assert.equal(afterCombined.player.gold,100010);assert.equal(afterCombined.engineReceipts.length,1);
assert.equal((await handleCloudSave(mkCombined(1,incoming),'705',false,0)).status,409);
assert.equal((await handleCloudSave(mkCombined(2,{...afterCombined,player:{...afterCombined.player,stamina:0}}),'705',false,0)).status,422);
assert.equal((await handleCloudSave(mkCombined(2,{...afterCombined,player:{...afterCombined.player,userId:'999'}}),'705',false,0)).status,403);
const switchDevice=await handleCloudSave(mkCombined(2,afterCombined,'other'),'705',false,0);
assert.equal(switchDevice.status,200);assert.equal(switchDevice.body.rev,3);
const previousDevice=await handleCloudSave({path:'/api/ae-save?bak=1'},'705',false,0);
assert.equal(previousDevice.body.rev,2);
assert.equal(JSON.parse(previousDevice.body.data).player.stamina,50);
console.log('Fast mining: single revision, concurrent retry, resource validation, conflict and device backup OK');
