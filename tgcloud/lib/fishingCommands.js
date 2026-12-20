import {normalizeFishing,castLine,hookFish,reelFish,landFish,cancelFishing,upgradeRod} from './fishingRules.js';
export const fishingKinds=new Set(['fish-cast','fish-hook','fish-pull','fish-slack','fish-brace','fish-land','fish-cancel','fish-upgrade']);
export function fishingCommand(save,command,{random=Math.random,id=()=>crypto.randomUUID(),now=Date.now()}={}){
 const current=save.player,kind=command.kind,target=command.recipeId;
 if(current.worldPlace!=='settlement'||current.worldJourney||current.miningExpedition||save.activeDungeonRun)return {success:false,message:'Риболовля доступна у поселенні, поза боєм, подорожжю та експедицією.'};
 // Once a new client has used the command lane, its fishing journal comes from the accepted server record.
 // Initial legacy saves are adopted as-is so records and a fish already on the hook survive migration.
 const p={...current,fishing:normalizeFishing(save.engineFishing||current.fishing)};
 if(!Number.isFinite(p.stamina)||p.stamina<0||!Number.isFinite(p.silver)||p.silver<0)return {success:false,message:'Некоректні ресурси героя.'};
 let result;
 if(kind==='fish-cast')result=castLine(p,target,now,random,id);
 else if(kind==='fish-hook')result=hookFish(p,target,now);
 else if(kind==='fish-land')result=landFish(p,target,now);
 else if(kind==='fish-cancel')result=cancelFishing(p);
 else if(kind==='fish-upgrade')result=upgradeRod(p);
 else if(['fish-pull','fish-slack','fish-brace'].includes(kind)){
  if(!Number.isSafeInteger(command.step)||command.step<0||command.step>26)return {success:false,message:'Некоректний крок риболовлі.'};
  result=reelFish(p,target,kind.slice(5),command.step,now);
 }
 else return {success:false,message:'Невідома дія риболовлі.'};
 if(!result.success)return {success:false,message:result.message};
 const player=result.player,details={serverNow:now,fishing:player.fishing,...(result.fish?{fish:result.fish,grams:result.grams}:{})};
 return {success:true,message:result.message,player,patch:{fishing:player.fishing,stamina:player.stamina,inventory:player.inventory,silver:player.silver},savePatch:{engineFishing:player.fishing},details};
}
