// Reward for subscribing to the game's channel @Aethelgardo: once per Telegram account. Whether the account is in the
// channel is asked from Telegram by gameApi before the world transaction (input.__subscribed) — the client cannot fake it.
// Premium is set here (for every hero of the account); gold and energy are added by the client like other gifts.
import {realOf, accountIds} from './alts.js';

const rows = (world, n) => (world.tables[n] ||= []);
const same = (a, b) => String(a) === String(b);
const ok = (body, status = 200) => ({status, body}), fail = (error, status = 400) => ({status, body: {error}});
const iso = t => new Date(t).toISOString(), DAY = 864e5;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const SUB_GIFT = {premiumDays: 1, gold: 500, energy: 50};
export const CHANNEL = 't.me/Aethelgardo';

export function handleSub(world, input, user, now) {
  const path = String(input?.path || '').split('?')[0]; if (path !== '/api/ae-sub' && path !== '/api/ae-sub/claim') return null;
  const me = String(user.id), tg = String(realOf(me)), rec = rows(world, 'ae_sub').find(r => same(r.u, tg));
  if (path === '/api/ae-sub') return ok({claimed: !!rec, subscribed: input.__subscribed === true, gift: SUB_GIFT, channel: CHANNEL});
  if (String(input?.method || '').toUpperCase() !== 'POST') return fail('Метод не поддерживается.', 405);
  const op = String(input.body?.operationId || ''); if (!UUID.test(op)) return fail('Нет идентификатора операции.');
  if (rec) return rec.op === op ? ok({gifts: rec.gifts, replayed: true}) : fail('Награда за подписку уже получена на вашем аккаунте.');
  if (input.__subscribed !== true) return fail('Подписка не найдена. Подпишитесь на канал и нажмите «Проверить» ещё раз.');
  const players = rows(world, 'players');
  for (const id of accountIds(me)) { const h = players.find(p => same(p.telegram_id, id)); if (h) h.premium_until = iso(Math.max(now, Date.parse(h.premium_until || 0) || 0) + SUB_GIFT.premiumDays * DAY); }
  rows(world, 'ae_sub').push({u: tg, op, by: me, at: iso(now), gifts: SUB_GIFT});
  return ok({gifts: SUB_GIFT});
}
