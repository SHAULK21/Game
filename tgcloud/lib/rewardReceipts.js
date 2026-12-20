// Keep a server-authored receipt until the browser confirms a saved snapshot.
// The account slot is taken from the authenticated request, never from its body.
const CLAIMS = new Set(['/api/coop/claim','/api/horde/claim','/api/duel/claim','/api/ae-clanx/goal/claim','/api/ae-clanx/chest','/api/ae-clanx/raid/claim','/api/ae-clanx/fort/hunt/claim','/api/ae-clanx/wild/claim','/api/ae-clanx/wild/collect','/api/quests/special/claim','/api/ae-season/claim','/api/ae-mentor/claim']);
export async function withReceipts(world,input,user,now,dispatch) {
  const path = input?.path;
  const sync = path === '/api/ae-receipts';
  if (!sync && (!CLAIMS.has(path) || !input.body?.receiptHero)) return dispatch();
  const hero = input.body?.receiptHero;
  if (input.method !== 'POST' || typeof hero !== 'string' || !hero || hero.length>128)
    return {status:400,body:{error:'Невідомий герой'}};
  const owner = String(user.id);
  const mine = row => row.owner === owner && row.hero === hero;
  const ack = new Set(sync && Array.isArray(input.body.ack) ? input.body.ack.slice(0,64) : []);
  const list = world.tables.reward_receipts = (world.tables.reward_receipts || [])
    .filter(row => !(mine(row) && ack.has(row.id)));
  const pending = list.filter(mine);
  if (sync) return {status:200,body:{pending:pending.map(({id,reward})=>({id,reward}))}};
  if (pending.length>=64) return {status:409,body:{error:'Спочатку синхронізуй збереження героя'}};
  const reply = await dispatch();
  if (reply?.status===200 && reply.body?.reward && !reply.body.alreadyClaimed) {
    const id = crypto.randomUUID();
    const reward = {...reply.body.reward,...(path==='/api/ae-clanx/wild/collect'?{unique:reply.body.unique||0}:{})};
    list.push({id,owner,hero,at:now,reward});
    reply.body.receipt = id;
    reply.body.receiptHero=hero;
  }
  return reply;
}
