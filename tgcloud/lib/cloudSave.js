// Cloud save: the hero (the game's local save) shared between devices — Telegram on any phone / PC and the Android app.
// GET  /api/ae-save            → {rev, savedAt, device, level, heroName} (no data) or {rev: 0}
// GET  /api/ae-save?full=1     → the same + data
// POST /api/ae-save {baseRev, device, data, force} → {rev} | 409 {conflict, rev, savedAt, device, level, heroName}
import {db} from 'sdk';
import {executeHeroCommand} from './heroCommands.js';
import {gatherKinds} from './gatherCommands.js';
import {fishingKinds} from './fishingCommands.js';
import {encodeDocument, decodeDocument} from './storageCodec.js';

const MAX = 600 * 1024;
const meta = r => r ? {rev: Number(r.rev) || 0, savedAt: r.saved_at, device: r.device, level: Number(r.level) || 1, heroName: r.hero_name || ''} : {rev: 0};

export async function handleCloudSave(input, userId, isAdmin = false, resetVersion = null, commandContext = {}) {
  const me = String(userId), method = String(input?.method || 'GET').toUpperCase(), path = String(input?.path || '');
  if (/^\/api\/ae-save\/audit/.test(path)) {  // admin: every hero in the cloud, with the kept previous version
    if (!isAdmin) return {status: 403, body: {error: 'Недостаточно прав.'}};
    const rows = await db.all('SELECT user_id, rev, saved_at, device, level, hero_name FROM cloud_saves ORDER BY saved_at DESC');
    return {status: 200, body: {rows: rows.map(r => ({u: r.user_id, rev: r.rev, at: r.saved_at, dev: r.device, lv: r.level, name: r.hero_name}))}};
  }
  const row = await db.get('SELECT rev, saved_at, device, level, hero_name, data FROM cloud_saves WHERE user_id=:u', {':u': me});
  const versionOf = r => { try { return Number(JSON.parse(decodeDocument(r.data)).resetVersion || 0); } catch { return -1; } };
  const stale = r => !!r && resetVersion !== null && versionOf(r) !== resetVersion;
  if (path === '/api/ae-save/command') return runHeroCommand(input,me,row,resetVersion,commandContext);
  if (method === 'GET' && /[?&]bak=1/.test(path)) {
    const b = await db.get('SELECT rev, saved_at, device, level, hero_name, data FROM cloud_saves WHERE user_id=:u', {':u': me + '#bak'});
    if (!b || stale(b)) return {status: 404, body: {error: 'Прошлой версии нет.'}};
    let data; try { data = decodeDocument(b.data); } catch { data = b.data; }
    return {status: 200, body: {...meta(b), data}};
  }
  if (method === 'GET') {
    if (stale(row)) return {status: 200, body: {rev: Number(row.rev), resetRequired: true, resetVersion}};
    const out = meta(row);
    const b = await db.get('SELECT rev, saved_at, device, level, hero_name, data FROM cloud_saves WHERE user_id=:u', {':u': me + '#bak'});
    if (b && !stale(b)) out.backup = meta(b);
    if (row && /[?&]full=1/.test(path)) { try { out.data = decodeDocument(row.data); } catch { out.data = row.data; } }
    return {status: 200, body: out};
  }
  if (method !== 'POST') return {status: 405, body: {error: 'Метод не поддерживается.'}};
  const b = input.body || {}, data = typeof b.data === 'string' ? b.data : '';
  if (!data || data.length > MAX) return {status: 400, body: {error: 'Сохранение слишком большое или пустое.'}};
  let save; try { save = JSON.parse(data); } catch { return {status: 400, body: {error: 'Повреждённое сохранение.'}}; }
  if (!save?.player || String(save.player.userId) !== me) return {status: 403, body: {error: 'Это сохранение другого игрока.'}};
  if (resetVersion !== null && Number(save.resetVersion || 0) !== resetVersion)
    return {status:409, body:{conflict:true,resetRequired:true,resetVersion,...meta(row)}};
  const cur = Number(row?.rev) || 0, device = String(b.device || '').slice(0, 40);
  // a lower hero never replaces a higher one silently (old clients included): the player has to choose
  if (row && !stale(row) && !b.force && (Number(save.player.level) || 1) < (Number(row.level) || 1)) return {status: 409, body: {conflict: true, lower: true, ...meta(row)}};
  // someone else (another device) saved after this device last synced: do not overwrite silently
  if (Number(b.baseRev ?? 0) !== cur) return {status: 409, body: {conflict: true, ...meta(row)}};
  const now = new Date().toISOString(), level = Math.max(1, Math.min(999, Number(save.player.level) || 1)), name = String(save.player.name || '').slice(0, 40);
  // Operation receipts are server-owned metadata; old snapshot writers cannot erase or invent them.
  let previous;try{previous=row&&!stale(row)?JSON.parse(decodeDocument(row.data)):null}catch{}
  delete save.engineReceipts;delete save.engineFishing;
  if(previous&&previous.player?.id===save.player.id&&Number(previous.resetVersion||0)===Number(save.resetVersion||0)&&Array.isArray(previous.engineReceipts))save.engineReceipts=previous.engineReceipts;
  if(previous&&previous.player?.id===save.player.id&&Number(previous.resetVersion||0)===Number(save.resetVersion||0)&&previous.engineFishing){save.engineFishing=previous.engineFishing;save.player.fishing=previous.engineFishing;}
  const enc = encodeDocument(JSON.stringify(save));
  // keep the replaced hero when the new one is weaker or comes from another device: «Вернуть прошлую версию» can bring it back
  if (row && !stale(row) && (level < (Number(row.level) || 1) || row.device !== device || b.force)) {
    const bak = me + '#bak';
    await db.run(`INSERT INTO cloud_saves (user_id, rev, saved_at, device, level, hero_name, data)
      SELECT :bak, rev, saved_at, device, level, hero_name, data FROM cloud_saves WHERE user_id=:u AND rev=:cur
      ON CONFLICT(user_id) DO UPDATE SET rev=excluded.rev, saved_at=excluded.saved_at, device=excluded.device,
        level=excluded.level, hero_name=excluded.hero_name, data=excluded.data
      WHERE excluded.rev > cloud_saves.rev`, {':bak': bak, ':u': me, ':cur': cur});
  }
  const params = {':u': me, ':t': now, ':d': device, ':l': level, ':n': name, ':x': enc};
  const result = row
    ? await db.run(`UPDATE cloud_saves SET rev=rev+1, saved_at=:t, device=:d, level=:l, hero_name=:n, data=:x
        WHERE user_id=:u AND rev=:cur RETURNING rev`, {...params, ':cur': cur})
    : await db.run(`INSERT INTO cloud_saves (user_id, rev, saved_at, device, level, hero_name, data)
        VALUES (:u, 1, :t, :d, :l, :n, :x) ON CONFLICT(user_id) DO NOTHING RETURNING rev`, params);
  if (result.rowsAffected !== 1) {
    const current = await db.get('SELECT rev, saved_at, device, level, hero_name FROM cloud_saves WHERE user_id=:u', {':u': me});
    return {status: 409, body: {conflict: true, ...meta(current)}};
  }
  return {status: 200, body: {rev: cur + 1, savedAt: now}};
}

// Only a receipt in an accepted cloud snapshot can retire a pending reward.
export async function savedReceiptIds(userId,hero,ids) {
  if (!Array.isArray(ids) || !ids.length) return [];
  const row=await db.get('SELECT data FROM cloud_saves WHERE user_id=:u',{':u':String(userId)});
  if (!row) return [];
  try {
    const player=JSON.parse(decodeDocument(row.data)).player;
    if (String(player?.id)!==hero) return [];
    const saved=new Set(player.rewardReceipts||[]);
    return ids.slice(0,64).filter(id=>saved.has(id));
  } catch { return []; }
}

// Per-hero CAS command lane. An operation is computed from the accepted server snapshot, never a client-supplied patch.
// Receipts and resource changes commit in the same SQLite UPDATE. A retried command cannot spend twice.
async function runHeroCommand(input,me,row,resetVersion,commandContext) {
  const b=input.body||{}, op=b.operationId, command=b.command;
  const bad=(status,error,extra={})=>({status,body:{error,...extra}});
  if(String(input.method).toUpperCase()!=='POST'||typeof op!=='string'||! /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(op)||
     !command||!['alchemy','craft',...gatherKinds,...fishingKinds].includes(command.kind)||typeof command.recipeId!=='string'||command.recipeId.length>100||
     typeof b.hero!=='string'||!Number.isSafeInteger(b.baseRev)||!Number.isSafeInteger(b.resetVersion))return bad(400,'Некоректна команда.');
  if(!row)return bad(409,'Спочатку синхронізуй героя.',{conflict:true,rev:0});
  let save;try{save=JSON.parse(decodeDocument(row.data))}catch{return bad(409,'Не вдалося прочитати збереження.')}
  if(String(save.player?.userId)!==me||String(save.player?.id)!==b.hero||Number(save.resetVersion||0)!==b.resetVersion||
     (resetVersion!==null&&resetVersion!==b.resetVersion))return bad(409,'Герой змінився. Онови гру.',{conflict:true,resetRequired:resetVersion!==null&&resetVersion!==b.resetVersion,...meta(row)});
  const receipt=Array.isArray(save.engineReceipts)?save.engineReceipts.find(x=>x.id===op):null;
  const fingerprint=command.kind+':'+command.recipeId+(command.kind==='upgrade'&&command.protected===true?':protected':'')+(fishingKinds.has(command.kind)&&Number.isSafeInteger(command.step)?':'+command.step:'');
  if(receipt){
    if(receipt.fingerprint!==fingerprint)return bad(409,'Команда вже використана для іншої дії.');
    return {status:200,body:{...meta(row),data:JSON.stringify(save),message:receipt.message,details:receipt.details,replayed:true,commandRev:receipt.rev}};
  }
  if(Number(row.rev)!==b.baseRev)return bad(409,'Збереження змінилося на іншому пристрої.',{conflict:true,...meta(row)});
  // Mining combines the existing snapshot synchronization and the roll into one CAS.
  // Validate the snapshot exactly as the separate upload would; never trust its receipts.
  const combined=command.kind==='mine'&&typeof b.syncData==='string';
  if(b.syncData!==undefined&&!combined)return bad(400,'Некоректна синхронізація.');
  const device=String(b.device||row.device||'').slice(0,40);
  if(combined){
    if(!b.syncData||b.syncData.length>MAX)return bad(400,'Некоректне збереження.');
    let incoming;try{incoming=JSON.parse(b.syncData)}catch{return bad(400,'Пошкоджене збереження.')}
    if(String(incoming?.player?.userId)!==me||String(incoming.player?.id)!==b.hero)return bad(403,'Це збереження іншого героя.');
    if(Number(incoming.resetVersion||0)!==b.resetVersion)return bad(409,'Герой змінився.',{conflict:true,...meta(row)});
    if((Number(incoming.player.level)||1)<(Number(row.level)||1)&&!b.force)return bad(409,'Рівень героя змінився.',{conflict:true,lower:true,...meta(row)});
    delete incoming.engineReceipts;delete incoming.engineFishing;
    if(Array.isArray(save.engineReceipts))incoming.engineReceipts=save.engineReceipts;
    if(save.engineFishing){incoming.engineFishing=save.engineFishing;incoming.player.fishing=save.engineFishing;}
    save=incoming;
  }
  const result=executeHeroCommand(save,command,commandContext);
  if(!result.success)return bad(422,result.message);
  const rev=Number(row.rev)+1,now=new Date().toISOString();
  save.player=result.player;Object.assign(save,result.savePatch||{});save.engineReceipts=[...(save.engineReceipts||[]).slice(-63),{id:op,fingerprint,message:result.message,details:result.details,rev}];
  const data=JSON.stringify(save);
  if(data.length>MAX)return bad(422,'Збереження переповнене. Звільни місце в сумці.');
  // A different device or intentional level reduction still retains the previous save.
  const level=Math.max(1,Math.min(999,Number(save.player.level)||1)),name=String(save.player.name||'').slice(0,40);
  if(combined&&(row.device!==device||level<(Number(row.level)||1)||b.force)){
    await db.run(`INSERT INTO cloud_saves (user_id,rev,saved_at,device,level,hero_name,data)
      SELECT :bak,rev,saved_at,device,level,hero_name,data FROM cloud_saves WHERE user_id=:u AND rev=:cur
      ON CONFLICT(user_id) DO UPDATE SET rev=excluded.rev,saved_at=excluded.saved_at,device=excluded.device,
      level=excluded.level,hero_name=excluded.hero_name,data=excluded.data WHERE excluded.rev>cloud_saves.rev`,
      {':bak':me+'#bak',':u':me,':cur':b.baseRev});
  }
  const write=await db.run('UPDATE cloud_saves SET rev=rev+1, saved_at=:t, device=:d, level=:l, hero_name=:n, data=:x WHERE user_id=:u AND rev=:cur RETURNING rev',{':t':now,':d':device,':l':level,':n':name,':x':encodeDocument(data),':u':me,':cur':b.baseRev});
  if(write.rowsAffected!==1){const current=await db.get('SELECT rev,saved_at,device,level,hero_name,data FROM cloud_saves WHERE user_id=:u',{':u':me});if(current&&Number(current.rev)>b.baseRev){
    let latest;try{latest=JSON.parse(decodeDocument(current.data))}catch{}
    const got=latest?.engineReceipts?.find(x=>x.id===op);
    if(got&&got.fingerprint===fingerprint&&String(latest.player?.id)===b.hero&&Number(latest.resetVersion||0)===b.resetVersion)return {status:200,body:{...meta(current),data:JSON.stringify(latest),message:got.message,details:got.details,replayed:true,commandRev:got.rev}};
    return bad(409,'Збереження змінилося.',{conflict:true,...meta(current)});
  }return bad(409,'Збереження змінилося.',{conflict:true});}
  return {status:200,body:{rev,savedAt:now,device,data,patch:result.patch,message:result.message,details:result.details,commandRev:rev}};
}
