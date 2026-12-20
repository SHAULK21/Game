// Keep a server-authored receipt until the browser confirms a saved snapshot.
// The account slot is taken from the authenticated request, never from its body.
const CLAIMS = new Set(['/api/coop/claim','/api/horde/claim','/api/duel/claim']);
const TTL = 14 * 86400000;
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
    .filter(row => now-row.at<TTL && !(mine(row) && ack.has(row.id)));
  const pending = list.filter(mine);
  if (sync) return {status:200,body:{pending:pending.map(({id,reward})=>({id,reward}))}};
  if (pending.length>=64) return {status:409,body:{error:'Спочатку синхронізуй збереження героя'}};
  const reply = await dispatch();
  if (reply?.status===200 && reply.body?.reward && !reply.body.alreadyClaimed) {
    const id = crypto.randomUUID();
    const reward = {...reply.body.reward};
    list.push({id,owner,hero,at:now,reward});
    reply.body.receipt = id;
  }
  return reply;
}
