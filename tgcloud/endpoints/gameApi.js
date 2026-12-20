import {api} from 'sdk';
import {nativeTransactions} from '../lib/nativeAtomicStorage.js';
import {handleProgressRequest, validateNativeWorld, compactGameReply, ADMIN_TELEGRAM_ID, PRODUCTION_DOCUMENT} from '../lib/gameEngine.js';
import {pruneWorld, clampProfileSync, syncCanonicalProfile} from '../lib/maintenance.js';
import {drainDeliveries, sendPremiumWelcome} from '../lib/deliveryWorker.js';
import {handleSocialRequest} from '../lib/social.js';
import {handleCloudSave,savedReceiptIds} from '../lib/cloudSave.js';
import {handleCombatMath} from '../lib/combatMath.js';
import {seasonHook} from '../lib/season.js';
import {charId, slotDenied, syncAccount, handleChars, realOf, deleteHero} from '../lib/alts.js';

// Telegram Serverless has no scheduler: deliver due notifications after player requests (throttled per isolate).
let lastDrain = 0, lastPrune = 0;
async function maybeDrain(now) {
  if (now - lastDrain < 30000) return;
  lastDrain = now;
  try { await drainDeliveries(5); } catch (error) { console.error('drain failed', error?.code || error?.name); }
}

export default async function (input, ctx) {
  try { return await handle(input, ctx); } finally { await maybeDrain(Date.now()); }
}

async function handle(input, ctx) {
  const tgUser = ctx?.initData?.user;
  if (!Number.isSafeInteger(tgUser?.id) || tgUser.id <= 0) return {status: 401, body: {code: 'UNAUTHORIZED', error: 'Откройте игру из Telegram.'}};
  // Several heroes on one account: the Mini App names the hero (input.char = 1 or 2); hero 1 is the Telegram id itself.
  const slot = input?.char == null ? 0 : Number(input.char);
  if (!Number.isInteger(slot)||slot<0||slot>2) return {status:400,body:{error:'Невідомий слот героя.'}};
  const user = slot ? {...tgUser, id: charId(tgUser.id, slot), username: undefined} : tgUser;
  const startParam = slot ? undefined : ctx.initData.start_param;   // invitations count once per account (hero 1)
  if (input && 'char' in input) { input = {...input}; delete input.char; }
  if (JSON.stringify(input || {}).length > 1126400) return {status: 413, body: {error: 'Слишком большой запрос.'}};
  const at = Date.now();
  if(input?.path==='/api/ae-combat/math')return handleCombatMath(input);
  // Admin: the bot's public profile (name, short description, description) — what people see before pressing «Start»
  if (input?.path === '/api/admin/bot-profile' && user.id === ADMIN_TELEGRAM_ID) {
    const b = input.body || {}, out = {};
    for (const lang of b.langs || ['', 'ru']) {
      const lc = lang ? {language_code: lang} : {};
      try {
        if (b.name) out['name:' + lang] = await api.setMyName({name: b.name, ...lc});
        if (b.short) out['short:' + lang] = await api.setMyShortDescription({short_description: b.short, ...lc});
        if (b.description) out['desc:' + lang] = await api.setMyDescription({description: b.description, ...lc});
        out['now:' + lang] = {name: (await api.getMyName(lc)).name, short: (await api.getMyShortDescription(lc)).short_description, description: (await api.getMyDescription(lc)).description};
      } catch (error) { out['error:' + lang] = error?.description || String(error); }
    }
    return {status: 200, body: out};
  }
  // Channel subscription reward: the server asks Telegram whether this account is in the channel (the client cannot fake it)
  if (input?.path === '/api/ae-sub/claim' || input?.path === '/api/ae-sub') {
    let member = false;
    try { const m = await api.getChatMember({chat_id: '@Aethelgardo', user_id: tgUser.id}); member = ['member', 'administrator', 'creator'].includes(m.status) || (m.status === 'restricted' && m.is_member === true); }
    catch (error) { console.error('sub check failed', error?.description || error?.code); }
    input = {...input, __subscribed: member};
  }
  if (String(input?.path || '').startsWith('/api/ae-save')) { try {
    // A deleted alt retains its account slot, but must not revive a prior generation.
    let resetVersion = null, commandContext = {};
    if (slot || input.path === '/api/ae-save/command') {
      const {state} = await nativeTransactions.read(PRODUCTION_DOCUMENT);
      const denied = slotDenied(state, tgUser.id, slot, at); if (denied) return denied;
      syncAccount(state,user.id);
      const player=(state.tables.players || []).find(p => String(p.telegram_id) === String(user.id));
      resetVersion=Number(player?.reset_version||0);commandContext={now:at,premium:Date.parse(player?.premium_until||'')>at};
    }
    return await handleCloudSave(input, user.id, user.id === ADMIN_TELEGRAM_ID, resetVersion, commandContext);
  } catch (error) { console.error('cloud save failed', error?.code || error?.name); return {status: 500, body: {error: 'Облачное сохранение недоступно.'}}; } }
  if (input?.path === '/api/ae-receipts' && input.body?.ack?.length) {
    try { input = {...input, body:{...input.body,ack:await savedReceiptIds(user.id,input.body.receiptHero,input.body.ack)}}; }
    catch { return {status:503,body:{error:'Не вдалося перевірити збереження. Спробуй ще раз.'}}; }
  }
  try {
    const reply = await nativeTransactions.update(PRODUCTION_DOCUMENT, async world => {
      // how old a Telegram login the platform still accepts (the Android app reuses one login for a long time)
      const authAgeH = (at - Number(ctx.initData.auth_date || 0) * 1000) / 3600e3;
      if (authAgeH > 2 && authAgeH < 24 * 400) { const d = (world.tables.ae_apk_diag ||= [{maxAgeH: 0}])[0]; if (authAgeH > d.maxAgeH) Object.assign(d, {maxAgeH: Math.round(authAgeH), at: new Date(at).toISOString()}); }
      if (at - lastPrune > 3600e3 || Math.random() < 0.005) { lastPrune = at; pruneWorld(world, at); }
      const denied = slotDenied(world, tgUser.id, slot, at); if (denied) return denied;
      syncAccount(world, user.id);
      const chars = handleChars(world, input, tgUser.id, slot, at); if (chars) return chars;
      const engineUser = {id: user.id, username: user.username, displayName: [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'Игрок', allowsWriteToPm: user.allows_write_to_pm === true};
      if (input.path === '/api/ae-chars/delete' && String(input.method).toUpperCase() === 'POST') {   // the engine's own hero reset, allowed for the owner's own extra hero only
        const r = await deleteHero(world, tgUser.id, slot, input.body, sub => handleProgressRequest(world, sub, engineUser, {now: () => at, isAdmin: () => true}));
        if (r.status < 300) validateNativeWorld(world); return r;
      }
      const native = sub => handleProgressRequest(world, sub, engineUser, {now: () => at, isAdmin: id => id === ADMIN_TELEGRAM_ID, startParam});
      const social = await handleSocialRequest(world, input, {...user, isAdmin: user.id === ADMIN_TELEGRAM_ID}, at, native);
      if (social) { seasonHook(world, user.id, input, social, at); return social; }
      if (input.path === '/api/profile/sync' && input.body) {
        const synced = syncCanonicalProfile(world, user.id, input.body, at);
        if (synced) { validateNativeWorld(world); return synced; }
        input = {...input, body: clampProfileSync(world, user.id, input.body, at)};
      }
      const response = await handleProgressRequest(world, input, {id: user.id, username: user.username,
        displayName: [user.first_name, user.last_name].filter(Boolean).join(' ') || user.username || 'Игрок',
        allowsWriteToPm: user.allows_write_to_pm === true}, {now: () => at, isAdmin: id => id === ADMIN_TELEGRAM_ID, startParam});
      seasonHook(world, user.id, input, response, at);
      // the rating lists heroes only: an account that opened the game but never created a hero (or a deleted extra hero) is left out
      if (String(input.path || '').split('?')[0] === '/api/leaderboard' && Array.isArray(response?.body?.players)) {
        const named = new Set((world.tables.players || []).filter(x => x.character_name && String(x.character_name).trim()).map(x => String(x.telegram_id)));
        response.body.players = response.body.players.filter(x => named.has(String(x.telegram_id)));
      }
      validateNativeWorld(world); return response;
    }, {maxAttempts: input.path === '/api/admin/broadcasts' && String(input.method).toUpperCase() === 'POST' ? 32 : 8});
    if (input.path === '/api/admin/news' && reply.status < 300) reply.body.channel = await syncChannel(input, reply.body);
    if (input.path === '/api/admin/news' && reply.status === 201 && reply.body?.bot) { try { const r = await drainDeliveries(40); reply.body.botSent = r.sent; } catch (error) { console.error('news bot drain failed', error?.code || error?.name); } }
    if (input.path === '/api/admin/premium/grant' && reply.status === 200 && !reply.body?.replayed)
      await sendPremiumWelcome(realOf(Number(input.body.targetId)), Number(input.body.days), true);
    if (input.path === '/api/support/bug-report' && reply.status === 201 && reply.body?.report) {
      const r = reply.body.report; delete reply.body.report;
      try { await api.sendMessage({chat_id: ADMIN_TELEGRAM_ID, text: `🐞 Сообщение об ошибке\n${r.name}${r.username ? ' (@' + r.username + ')' : ''} · id ${r.u}${r.level ? ' · ур. ' + r.level : ''}\n\n${r.text}`.slice(0, 4096), link_preview_options: {is_disabled: true}}); }
      catch (e) { console.error('bug report forward failed', e?.description || e?.code); }
    }
    if (reply.effect?.method === 'createInvoiceLink') {
      // Premium is one per account and Telegram pays it from the account itself: the invoice always names the Telegram id
      const inv = slot ? {...reply.effect.payload, payload: String(reply.effect.payload?.payload || '').replace(/:\d+$/, ':' + tgUser.id)} : reply.effect.payload;
      try {return {status: reply.status, body: {...reply.body, invoiceLink: await api.createInvoiceLink(inv)}};}
      catch {return {status: 502, body: {error: 'Не удалось создать счёт Telegram Stars. Попробуйте снова.'}};}
    }
    const response = {status: reply.status, body: reply.body};
    return input.projectionProtocol === 1 ? compactGameReply(response) : response;
  } catch (error) {
    if (error?.code === 'STATE_BUSY') return {status: 503, body: {code: 'STATE_BUSY', retryable: true, error: 'Сервер занят. Повторите запрос через несколько секунд.'}};
    if (error?.code === 'STATE_NOT_INITIALIZED') return {status: 503, body: {code: 'MAINTENANCE', error: 'Перенос игровых данных ещё не завершён.'}};
    console.error('Native game request failed:', error?.code || error?.name || 'UNKNOWN');
    return {status: 503, body: {code: 'RESULT_UNKNOWN', error: 'Результат пока неизвестен. Восстановите операцию перед следующим действием.'}};
  }
}

// ---------- news → the game's Telegram channel: send, edit and delete the channel copy of a post ----------
const CHANNEL = '@Aethelgardo';
const escHtml = t => String(t).replace(/[&<>]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;'}[c]));
const channelText = post => `<b>${escHtml(post.title)}</b>\n\n${escHtml(post.text).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`\n]{1,60})`/g, '<code>$1</code>')}`.slice(0, 4096);
async function rememberChannelMsg(postId, msgId) {
  await nativeTransactions.update(PRODUCTION_DOCUMENT, world => {
    const post = (world.tables.ae_news || []).find(x => x.id === postId); if (post) post.channel = msgId ? {chat: CHANNEL, id: msgId} : undefined;
    validateNativeWorld(world); return null;
  });
}
async function syncChannel(input, body) {
  const method = String(input.method || 'GET').toUpperCase();
  try {
    if (method === 'DELETE' || input.body?.delete) {
      const msg = body.removed?.channel; if (!msg) return body.removed ? 'not-in-channel' : undefined;
      await api.deleteMessage({chat_id: msg.chat, message_id: msg.id}); return 'deleted';
    }
    if (method !== 'POST' || !body.post || body.replayed) return undefined;
    const post = body.post, payload = {text: channelText(post), parse_mode: 'HTML', link_preview_options: {is_disabled: true}};
    if (body.edited && post.channel) {
      try { await api.editMessageText({chat_id: post.channel.chat, message_id: post.channel.id, ...payload}); return 'edited'; }
      catch (e) { if (/not modified/i.test(e?.description || '')) return 'edited'; throw e; }
    }
    if (!input.body?.toChannel) return body.edited ? 'not-in-channel' : undefined;
    const sent = await api.sendMessage({chat_id: CHANNEL, ...payload});
    await rememberChannelMsg(post.id, sent?.message_id); return 'sent';
  } catch (e) { return 'failed: ' + (e?.description || e?.message || 'ошибка'); }
}
