// Run with Node 24. No network requests or Telegram credentials.
import {strict as assert} from 'node:assert';
import {DatabaseSync} from 'node:sqlite';
import {registerHooks} from 'node:module';
import {trail,chapters} from '../addons/journey-v4.js';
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
assert.ok(Object.values(imports).includes('/assets/aeth-shell-v3.js'));
for(const path of Object.values(imports)){
  const src=readFileSync(new URL(path.slice(1),dist),'utf8');
  assert.doesNotMatch(src,/BetaHuntDashboard|FantasyBetaLayout|entry-D8TTaueX|entry-D7bEWsF/);
}
assert.ok(!readdirSync(new URL('assets/',dist)).some(f=>/^(?:BetaHuntDashboard|FantasyBetaLayout|entry-D8TTaueX|entry-D7bEWsF)/.test(f)));
console.log('Two live interfaces; retired assets and loaders removed OK');
