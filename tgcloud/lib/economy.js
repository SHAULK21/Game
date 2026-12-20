const categories=['material','ore','fish','potion','equipment'];
const mins=[8,10,12,15,30], percents=[140,120,100,90,80];
export function residentQuote(it,now=Date.now()) {
  const parts=new Intl.DateTimeFormat('en-CA',{timeZone:'Europe/Kyiv',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date(now));
  const day=['year','month','day'].map(k=>parts.find(x=>x.type===k).value).join('-');
  const cat=it.type==='material'&&it.templateId?.startsWith('fish_')?'fish':categories.includes(it.type)&&it.type!=='fish'?it.type:'equipment';
  const idx=categories.indexOf(cat), rotation=Math.floor(Date.parse(day+'T00:00:00Z')/864e5)%5, percent=percents[(idx-rotation+5)%5];
  const rarity=Math.max(0,['common','uncommon','rare','epic','legendary','mythic','ancient','divine'].indexOf(it.rarity||'common'));
  const level=Number.isFinite(it.level)?Math.max(1,Math.min(100,Math.floor(it.level))):1, val=Number(it.sellPrice??10);
  const base=Number.isFinite(val)&&val>0?Math.max(mins[idx]+rarity*2+Math.floor(level/10)*2,Math.floor(Math.min(1e5,val)*.7)):0;
  return {resident:base?Math.max(5,Math.floor(base*percent/100)):0,day,percent};
}
