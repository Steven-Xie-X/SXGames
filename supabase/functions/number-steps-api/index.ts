import { createClient } from 'npm:@supabase/supabase-js@2.95.0';
import { hasPuzzle, levels, metrics, validRoute, validSeedRoute } from './verify.mjs';
import { levelForId, normalizePuzzleId } from './generator.mjs';

const url = Deno.env.get('SUPABASE_URL')!;
const options = { auth: { persistSession: false, autoRefreshToken: false } };
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, options);
const auth = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, options);
const allowedOrigins = new Set((Deno.env.get('ALLOWED_ORIGINS') || 'https://steven-xie-x.github.io')
  .split(',').map(origin => origin.trim()));
allowedOrigins.add('https://steven-xie-x.github.io');

const validName = /^[A-Za-z0-9_\u4e00-\u9fff]{3,20}$/;
const validUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

class RequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

function checked<T>({ data, error }: { data: T; error: { message: string } | null }): T {
  if (error) throw Error(error.message);
  return data;
}

async function readBody(request: Request) {
  const reader = request.body?.getReader();
  if (!reader) throw new RequestError('缺少请求内容。');
  const decoder = new TextDecoder();
  let length = 0;
  let text = '';
  while (true) {
    const chunk = await reader.read();
    if (chunk.done) break;
    length += chunk.value.byteLength;
    if (length > 450_000) {
      await reader.cancel();
      throw new RequestError('请求内容过大。', 413);
    }
    text += decoder.decode(chunk.value, { stream: true });
  }
  try { return JSON.parse(text + decoder.decode()); }
  catch { throw new RequestError('请求格式不正确。'); }
}

async function player(request: Request) {
  const token = request.headers.get('authorization')?.match(/^Bearer (.+)$/i)?.[1];
  if (!token) throw new RequestError('请先登录账号。', 401);
  const { data, error } = await auth.auth.getUser(token);
  if (error || !data.user?.email_confirmed_at || data.user.is_anonymous) {
    throw new RequestError('会话已失效或邮箱尚未确认，请重新登录。', 401);
  }
  const user = data.user;
  const profile = checked(await admin.from('number_steps_profiles').select('display_name,banned')
    .eq('user_id', user.id).maybeSingle());
  if (profile?.banned) throw new RequestError('该账号无法上传成绩。', 403);
  return { user, profile };
}

async function defaultName(userId: string) {
  const official = checked(await admin.from('qkm_login_names').select('username').eq('user_id', userId).maybeSingle());
  if (official) return official.username;
  const fishing = checked(await admin.from('fishing_profiles').select('display_name')
    .eq('user_id', userId).maybeSingle());
  return fishing?.display_name ?? null;
}

async function saveName(userId: string, displayName: unknown) {
  const name = typeof displayName === 'string' ? displayName.trim().normalize('NFC') : '';
  if (!validName.test(name)) throw new RequestError('排行榜名称须为 3–20 位字母、数字、汉字或下划线。');
  const reserved = checked(await admin.from('qkm_login_names').select('user_id')
    .eq('username_key', name.toLowerCase()).maybeSingle());
  if (reserved && reserved.user_id !== userId) throw new RequestError('名称已被使用。', 409);
  const result = await admin.from('number_steps_profiles').upsert({ user_id: userId, display_name: name }, { onConflict: 'user_id' });
  if (result.error?.code === '23505') throw new RequestError('名称已被使用。', 409);
  checked(result);
  return name;
}

async function digest(value: string) {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)));
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('');
}

async function signIn(request: Request, value: unknown, password: unknown) {
  const name = typeof value === 'string' ? value.trim().normalize('NFC') : '';
  const failed = () => new RequestError('名称或密码不正确，或邮箱尚未确认。', 401);
  if (!validName.test(name) || typeof password !== 'string' || password.length < 8 || password.length > 64) throw failed();
  const address = (request.headers.get('x-forwarded-for') || request.headers.get('x-real-ip') || 'unknown')
    .split(',')[0].trim().slice(0, 100);
  const lower = name.toLowerCase();
  const [ip, account] = await Promise.all([digest('ns-ip:' + address), digest('ns-name:' + lower)]);
  const permitted = await Promise.all([
    admin.rpc('qkm_login_gate', { p_bucket: 'ip:' + ip, p_max: 60 }),
    admin.rpc('qkm_login_gate', { p_bucket: 'name:' + account, p_max: 10 })
  ]);
  if (!permitted.map(checked).every(Boolean)) throw new RequestError('尝试次数过多，请 15 分钟后再试。', 429);
  const begin = Date.now();
  const id = checked(await admin.from('number_steps_profiles').select('user_id').eq('name_key', lower).maybeSingle())
    ?? checked(await admin.from('qkm_login_names').select('user_id').eq('username_key', lower).maybeSingle());
  if (id) {
    const { data } = await admin.auth.admin.getUserById(id.user_id);
    if (data.user?.email && data.user.email_confirmed_at) {
      const signing = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, options);
      const result = await signing.auth.signInWithPassword({ email: data.user.email, password });
      if (result.data.session && !result.error) {
        const { access_token, refresh_token } = result.data.session;
        return { access_token, refresh_token };
      }
    }
  }
  await new Promise(resolve => setTimeout(resolve, Math.max(0, 600 - (Date.now() - begin))));
  throw failed();
}

function validateEvent(raw: any, userId: string, now: number) {
  const bank = raw?.bank ?? 1;
  const seeded = raw?.seed !== undefined;
  const seed = normalizePuzzleId(raw?.seed);
  const validPuzzle = seeded
    ? bank === 2 && seed && levelForId(seed) === raw?.level
    : Number.isInteger(raw?.index) && hasPuzzle(raw?.level, raw?.index, bank);
  if (!raw || typeof raw.id !== 'string' || !validUuid.test(raw.id)
    || typeof raw.device !== 'string' || !validUuid.test(raw.device)
    || !Number.isInteger(raw.seq) || raw.seq < 1 || raw.seq > 2147483647
    || !levels.has(raw.level) || !validPuzzle
    || !Number.isSafeInteger(raw.started) || !Number.isSafeInteger(raw.ended)
    || raw.started < 1577836800000 || raw.ended < raw.started || raw.ended > now + 300_000
    || !['solved', 'abandoned'].includes(raw.outcome)) {
    throw new RequestError('挑战记录格式不正确。');
  }
  const elapsed = raw.ended - raw.started;
  if (raw.outcome === 'solved') {
    const optimal = seeded ? validSeedRoute(raw.level, seed, raw.moves)
      : validRoute(raw.level, raw.index, raw.moves, bank);
    if (elapsed < 1 || !optimal) throw new RequestError('作答未通过最优解核验。');
  }
  return {
    id: raw.id, user_id: userId, device_id: raw.device, sequence: raw.seq, level: raw.level,
    puzzle_index: seeded ? null : raw.index, puzzle_seed: seeded ? seed : null, bank_version: bank,
    started_at: new Date(raw.started).toISOString(), finished_at: new Date(raw.ended).toISOString(), elapsed_ms: elapsed,
    outcome: raw.outcome
  };
}

Deno.serve(async request => {
  const origin = request.headers.get('origin');
  const headers = {
    'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', Vary: 'Origin',
    ...(origin && allowedOrigins.has(origin) ? { 'Access-Control-Allow-Origin': origin } : {}),
    'Access-Control-Allow-Headers': 'authorization,apikey,content-type,x-client-info',
    'Access-Control-Allow-Methods': 'GET,POST,OPTIONS'
  };
  const reply = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers });
  if (origin && !allowedOrigins.has(origin)) return reply({ error: '请求来源不被允许。' }, 403);
  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  try {
    if (request.method === 'GET') {
      const query = new URL(request.url).searchParams;
      const level = Number(query.get('level'));
      const metric = query.get('metric') || 'Best';
      const bank = Number(query.get('bank') ?? 1);
      if (!levels.has(level) || !metrics.has(metric) || !hasPuzzle(level, 0, bank)) {
        throw new RequestError('未知的排行榜分类。');
      }
      const rows = checked(await admin.rpc('number_steps_rank_by_bank', { p_level: level, p_metric: metric, p_bank: bank }));
      return reply({ rows });
    }
    if (request.method !== 'POST') return reply({ error: '不支持此请求。' }, 405);
    const input = await readBody(request);
    if (input?.action === 'login_name') return reply({ session: await signIn(request, input.name, input.password) });
    const { user, profile } = await player(request);
    if (input?.action === 'me') return reply({ name: profile?.display_name ?? await defaultName(user.id) });
    if (input?.action === 'profile') return reply({ name: await saveName(user.id, input.name) });
    if (input?.action !== 'upload' || !Array.isArray(input.events) || !input.events.length || input.events.length > 40) {
      throw new RequestError('未知的操作或上传记录过多。');
    }
    const now = Date.now();
    const events = input.events.map((item: unknown) => validateEvent(item, user.id, now));
    if (!profile) {
      const name = await defaultName(user.id);
      if (!name) throw new RequestError('请先设置排行榜名称。', 409);
      await saveName(user.id, name);
    }
    checked(await admin.from('number_steps_events').upsert(events, { onConflict: 'id', ignoreDuplicates: true }));
    const stored = checked(await admin.from('number_steps_events').select('id').eq('user_id', user.id).in('id', events.map(row => row.id)));
    return reply({ accepted: stored.map(row => row.id) });
  } catch (error) {
    if (error instanceof RequestError) return reply({ error: error.message }, error.status);
    console.error(error instanceof Error ? error.message : 'Unexpected Number Steps error');
    return reply({ error: '在线服务暂时不可用，请稍后重试。' }, 500);
  }
});
