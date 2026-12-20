// Numerical combat rules shared by every native solo encounter. No storage mutation.
// Inputs are the existing live combat context, not authoritative hero state yet.
const finite=(n,min=0,max=1e14)=>typeof n==='number'&&Number.isFinite(n)&&n>=min&&n<=max;
const check=(condition)=>{if(!condition)throw Error('Некоректні параметри бою.')};
const types=new Set(['physical','magic','true','fire','poison','ice','holy','dark','lightning','bleed','nature','arcane','shadow']);
const typeOk=t=>typeof t==='string'&&/^[a-z_]{2,20}$/.test(t); // preserve all native damage types
const clamp=(x,a,b)=>Math.min(b,Math.max(a,x));
export function damageValue(x){
 const {power,multiplier,damageType,targetDefense=0,targetMagicDefense=0,armorPenetration=0,targetResistances,extraDamageMultiplier=1}=x;
 check(finite(power)&&finite(multiplier,0,1e6)&&typeOk(damageType)&&finite(targetDefense)&&finite(targetMagicDefense)&&finite(armorPenetration,0,1e9)&&finite(extraDamageMultiplier,0,1e6));
 if(damageType==='true')return Math.max(1,Math.round(power*multiplier*extraDamageMultiplier));
 const defense=damageType==='physical'?Math.max(0,targetDefense-armorPenetration):targetMagicDefense;
 const resistance=targetResistances?.[damageType]??0;check(finite(resistance,-1e9,1e9));
 return Math.max(1,Math.round(Math.max(1,power*multiplier)*(1-defense/(defense+(damageType==='physical'?75:90)))*(1-clamp(resistance,-75,85)/100)*extraDamageMultiplier));
}
export function playerStrikes(x,random=Math.random){
 const {hits,mainHits,extraStrike=0,accuracy,evasion,guaranteed,invulnerable,guaranteedCrit,critChance,critDamage}=x;
 check(Number.isInteger(hits)&&hits>=1&&hits<=64&&Number.isInteger(mainHits)&&mainHits>=1&&mainHits<=hits&&finite(extraStrike,0,1e5)&&finite(accuracy,-1e8,1e8)&&finite(evasion,-1e8,1e8)&&finite(critChance,-1e8,1e8)&&finite(critDamage,0,1e6));
 const threshold=clamp(accuracy-clamp(evasion,0,60),30,98),contest=guaranteed&&invulnerable,out=[];
 for(let i=0;i<hits;i++){
  const hit=contest?random()<.5:!!guaranteed||!invulnerable&&random()*100<=threshold;
  if(!hit){out.push({hit:false,critical:false,damage:0});continue}
  const base=damageValue({...x,multiplier:x.multiplier/mainHits*(i>=mainHits?extraStrike/100:1)}),critical=!!guaranteedCrit||random()*100<Math.min(75,critChance);
  out.push({hit:true,critical,damage:critical?Math.round(base*critDamage/100):base});
 }return out;
}
export function enemyStrike(x,random=Math.random){
 const {power,skillMultiplier=1,attackMultiplier,levelScale,enrage,modeMultiplier,mitigation,resistance,damageTaken,immune,evasion,critChance}=x;
 for(const v of [power,skillMultiplier,attackMultiplier,levelScale,enrage,modeMultiplier,damageTaken])check(finite(v,0,1e14));
 check(finite(mitigation,0,1)&&finite(resistance,-75,85)&&finite(evasion,-1e8,1e8)&&finite(critChance,-1e8,1e8));
 const base=Math.max(0,Math.round(power*skillMultiplier*attackMultiplier*levelScale*enrage*modeMultiplier*(1-mitigation)*(1-resistance/100)*damageTaken*!immune));
 if(base<=0)return {damage:0,evaded:false,critical:false};
 const evaded=random()*100>=clamp(95-clamp(evasion,0,60),30,98),critical=!evaded&&random()*100<clamp(critChance,0,75);
 return {damage:evaded?0:Math.round(base*(critical?1.5:1)),evaded,critical};
}
export function handleCombatMath(input,random=Math.random){
 if(input?.method!=='POST')return {status:405,body:{error:'Метод не підтримується.'}};
 const {kind,context}=input.body||{};
 try{
  check(context&&typeof context==='object'&&JSON.stringify(context).length<=8000);
  let result;
  if(kind==='damage')result=damageValue(context);
  else if(kind==='player')result=playerStrikes(context,random);
  else if(kind==='enemy')result=enemyStrike(context,random);
  else if(kind==='flee')result=random()<.65;
  else throw Error('Невідома дія бою.');
  return {status:200,body:{result}};
 }catch(e){return {status:400,body:{error:e.message||'Некоректна дія бою.'}}}
}
