import {recipeOptions,gearDeltas,saleOptions,qty,statLabels,slotLabels} from './planner-v3.js';
const routeNames={mine:'Шахта',fishing:'Риболовля',world:'Полювання',market:'Ринок'};
export function installPlanner({h,me,B,openPanel,toast,request,move}) {
  let sources={}, sourceLoad;
  const tr=x=>B()?.catalog?.translate?.(String(x||''))||String(x||'');
  const action=(title,fn,disabled=false,extra={})=>h('button',{class:'aj-action',type:'button',onclick:fn,...(disabled?{disabled:true}:{}),...extra},title);
  const choices=(items,active,fn)=>h('div',{class:'aj-filters'},items.map(([id,label])=>action(label,()=>fn(id),false,{'aria-pressed':String(id===active)})));
  const options=p=>recipeOptions(p,B()?.catalog,sources);
  const selected=p=>options(p).find(r=>r.id===p.aeRecipePlan);
  const pinSummary=p=>{const r=selected(p);return r?tr(r.recipe.name)+' · '+(r.ready?'можна виготовити':r.missing.length+' бракує'):'Обери рецепт і збирай матеріали';};
  const home=()=>me()?.worldPlace==='settlement';
  const visit=id=>move(id==='world'||home()?id:'return');
  const refresh=st=>{if(st.root.isConnected)st.rerender()};
  function openRecipes() {
    let kind='alchemy',filter='level',page=0,busy=false;
    const pin=me()?.aeRecipePlan;
    if(pin&&selected(me())?.kind==='crafting')kind='crafting';
    const st=openPanel('Підготовка до походу',(body,state)=>{
      const p=me(),rows=options(p),pinned=rows.find(r=>r.id===p.aeRecipePlan);
      body.append(h('p',{},home()?'Виготовлення використовує матеріали з твоєї сумки.':'У полі можна спланувати рецепт. Виготовлення — у поселенні.'));
      if(pinned)body.append(h('div',{class:'aj-recipe'},h('strong',{},'Обраний рецепт · '+tr(pinned.recipe.name)),...pinned.ingredients.map(i=>h('div',{class:i.have>=i.need?'aj-enough':'aj-missing'},tr(i.name)+' '+i.have+'/'+i.need)),action('Відкріпити',()=>{B().setPlayer(cur=>({...cur,aeRecipePlan:null}));setTimeout(()=>refresh(state),100)})));
      body.append(choices([['alchemy','Алхімія'],['crafting','Майстерня']],kind,id=>{kind=id;page=0;refresh(state)}));
      body.append(choices([['level','За рівнем'],['ready','Готові'],['all','Усі']],filter,id=>{filter=id;page=0;refresh(state)}));
      const list=rows.filter(r=>r.kind===kind&&(filter==='all'||(filter==='ready'?r.ready:r.level<=p.level&&r.skill<=(kind==='alchemy'?p.alchemyLevel||1:p.miningLevel||1))));
      list.sort((a,b)=>Number(b.id===p.aeRecipePlan)-Number(a.id===p.aeRecipePlan)||Number(b.ready)-Number(a.ready)||a.level-b.level);
      body.append(h('small',{},list.length+' рецептів · '+list.filter(r=>r.ready).length+' готових'));
      for(const r of list.slice(page*12,page*12+12)) {
        const recipe=r.recipe;
        const craft=async()=>{if(busy||!home())return;busy=true;refresh(state);try{
          const result=await (kind==='alchemy'?B().craftAlchemy(r.id):B().craftBasicItem(r.id));
          if(result===true||result?.success){toast('Річ виготовлено');setTimeout(()=>{try{B()?.flushProgress?.()}catch{}},200)}else toast(result?.message?tr(result.message):'Не вдалося виготовити. Перевір матеріали, енергію та місце в сумці.');
        }catch{toast('Не вдалося виготовити')}finally{setTimeout(()=>{busy=false;refresh(state)},250)}};
        body.append(h('article',{class:'aj-recipe','data-recipe':r.id},h('strong',{},recipe.icon+' '+tr(recipe.name)+(recipe.silverReward?' · '+recipe.silverReward+' срібла':' · базово ×'+(recipe.resultCount||recipe.result?.count||1))),h('p',{},tr(recipe.description)),h('small',{},'Герой '+r.level+' · '+(kind==='alchemy'?'Алхімія ':'Гірнича справа ')+r.skill+(r.energy?' · Енергія '+r.energy:'')),r.blocked.length?h('p',{class:'aj-missing'},r.blocked.join(' · ')):'',
          ...r.ingredients.map(i=>h('div',{},h('span',{class:i.have>=i.need?'aj-enough':'aj-missing'},tr(i.name)+' '+i.have+'/'+i.need),i.have<i.need?h('div',{},...i.sources.slice(0,3).map(x=>h('small',{class:'aj-source-note'},tr(x))),h('div',{class:'aj-filters'},i.routes.map(route=>action(routeNames[route],()=>visit(route))))):'')),
          h('div',{class:'aj-grid'},action('Виготовити',craft,busy||!r.ready||!home()),action(r.id===p.aeRecipePlan?'Обрано':'Запланувати',()=>{B().setPlayer(cur=>({...cur,aeRecipePlan:r.id}));setTimeout(()=>refresh(state),100)},r.id===p.aeRecipePlan))));
      }
      if(!list.length)body.append(h('p',{},'Немає рецептів за цим фільтром.'));
      body.append(h('div',{class:'aj-grid'},action('← Назад',()=>{page--;refresh(state)},page===0),action('Далі →',()=>{page++;refresh(state)},(page+1)*12>=list.length)));
      body.append(action(home()?'До '+(kind==='alchemy'?'алхімії':'майстерні'):'До поселення',()=>visit(kind)));
    },{cls:'aj-panel'});
    sourceLoad ||= fetch('/assets/item-sources-v2.json').then(r=>{if(!r.ok)throw Error();return r.json()}).then(x=>{sources=x}).catch(()=>{sourceLoad=null});
    sourceLoad.then(()=>refresh(st));
  }
  function openGear() {
    let page=0,busy=false;
    openPanel('Порівняння спорядження',(body,state)=>{
      const p=me(),list=gearDeltas(p,B()?.catalog);
      body.append(h('p',{},'Порівняння з одягненою річчю у відповідному слоті. Заміна може зменшити окремі характеристики.'));
      for(const r of list.slice(page*12,page*12+12))body.append(h('article',{class:'aj-recipe'},h('strong',{},tr(r.item.name)),h('small',{},(slotLabels[r.item.type]||r.item.type)+' · '+(r.old?tr(r.old.name):'Порожній слот')),h('div',{class:'aj-stat-grid'},r.deltas.map(d=>h('span',{class:d.value>0?'aj-enough':'aj-missing'},(statLabels[d.key]||d.key)+' '+(d.value>0?'+':'')+d.value))),action('Спорядити',async()=>{if(busy)return;busy=true;refresh(state);try{const result=await B().equipItem(r.item);if(!result?.success)toast(tr(result?.message)||'Не вдалося спорядити')}catch{toast('Не вдалося спорядити')}finally{setTimeout(()=>{busy=false;refresh(state)},300)}},busy)));
      if(!list.length)body.append(h('p',{},'У сумці немає речей із кращими характеристиками.'));
      body.append(h('div',{class:'aj-grid'},action('← Назад',()=>{page--;refresh(state)},!page),action('Далі →',()=>{page++;refresh(state)},(page+1)*12>=list.length)),action('До сумки',()=>move('inventory')));
    },{cls:'aj-panel'});
  }
  function openEconomy() {
    let page=0,quotes={},wallet=null,error=false,loading=true;
    const p=me(), list=saleOptions(p,selected(p));
    const load=async st=>{loading=true;error=false;refresh(st);try{
      const [r,w]=await Promise.all([request('/api/ae-market/price','POST',{items:list.slice(page*16,page*16+16).map(x=>x.item)}),request('/api/ae-market/wallet')]);quotes=r.prices||{};wallet=w.balance;
    }catch{error=true}finally{loading=false;refresh(st)}};
    const st=openPanel('Торгівля та ресурси',(body,state)=>{
      body.append(h('div',{class:'aj-recipe'},h('strong',{},'Золото героя · '+(me().gold||0)),h('span',{},'Гаманець ринку · '+(wallet??'—')),h('small',{},pinSummary(me()))));
      if(error)body.append(action('Не вдалося отримати ціни · повторити',()=>load(state)));
      if(loading)body.append(h('p',{},'Оновлення цін…'));
      for(const r of list.slice(page*16,page*16+16)){
        const q=quotes[r.item.id];
        body.append(h('article',{class:'aj-recipe'},h('strong',{},tr(r.item.name)+' ×'+qty(r.item)),h('small',{},'Вільно '+r.available+' · заплановано '+r.held),q?h('div',{},'Жителі: '+q.resident+' золота/шт.',h('br',{}),'Ринок: ≈ '+q.price+' · після податку ≈ '+q.net+' /шт.',h('br',{}),h('small',{},({market:'Активні пропозиції',sales:'Завершені продажі',estimate:'Розрахункова ціна'})[q.basis]+' · '+q.n+' · '+q.day)):h('span',{},'Ціна недоступна')));
      }
      if(!list.length)body.append(h('p',{},'Немає доступної здобичі для продажу.'));
      body.append(h('div',{class:'aj-grid'},action('← Назад',()=>{page--;quotes={};load(state)},loading||!page),action('Далі →',()=>{page++;quotes={};load(state)},loading||(page+1)*16>=list.length)),action(home()?'Відкрити ринок':'Повернутися в поселення',()=>visit('market')));
    },{cls:'aj-panel'});load(st);
  }
  return {openRecipes,openGear,openEconomy,pinSummary,count:p=>options(p).filter(r=>r.ready).length};
}
