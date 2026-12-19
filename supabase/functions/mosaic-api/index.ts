import {createClient} from 'npm:@supabase/supabase-js@2.95.0';
import './puzzle.js';

type Answer = [number, number, number, number];
type Puzzle = {
  originals: string[][][];
  tiles: string[][][];
  solutions: Map<number, {board: number; row: number; col: number}>;
};
type Format = {boardCount: number; optionCount: number; answerCount: number};
type Dimensions = {boardSize: number; optionSize: number};
const {generatePuzzle, seededRandom, rankingFormats, dimensionsFit} = (globalThis as typeof globalThis & {
  MosaicPuzzle: {
    generatePuzzle(settings: Format & Dimensions, mixed: boolean, random: () => number): Puzzle;
    seededRandom(seed: number): () => number;
    rankingFormats: Record<string, Format>;
    dimensionsFit(boardSize: number, optionSize: number, answersPerBoard?: number): boolean;
  };
}).MosaicPuzzle;
const url = Deno.env.get('SUPABASE_URL')!;
const authOptions = {auth: {persistSession: false, autoRefreshToken: false}};
const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, authOptions);
const auth = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!, authOptions);
const rules = new Set(['full', 'random']);
const origin = 'https://steven-xie-x.github.io';

function responseHeaders(request: Request) {
  return {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Vary': 'Origin',
    ...(request.headers.get('Origin') === origin ? {'Access-Control-Allow-Origin': origin} : {}),
    'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  };
}

async function requestBody(request: Request): Promise<Record<string, unknown>> {
  const reader = request.body?.getReader();
  if (!reader) throw new SyntaxError('缺少请求内容。');
  let body = '';
  let length = 0;
  const decoder = new TextDecoder();
  try {
    for (;;) {
      const {value, done} = await reader.read();
      if (done) break;
      length += value.byteLength;
      if (length > 4096) {
        await reader.cancel();
        throw new SyntaxError('请求过大。');
      }
      body += decoder.decode(value, {stream: true});
    }
  } finally {
    reader.releaseLock();
  }
  const value = JSON.parse(body + decoder.decode());
  if (!value || Array.isArray(value) || typeof value !== 'object') throw new SyntaxError('请求格式无效。');
  return value;
}

function answerList(input: unknown): Answer[] | null {
  if (!Array.isArray(input) || ![2, 4, 6].includes(input.length)) return null;
  const limits = [15, 3, 16, 16];
  if (input.some(row => !Array.isArray(row) || row.length !== limits.length ||
    row.some((value, index) => !Number.isInteger(value) || value < 0 || value >= limits[index]))) return null;
  if (new Set(input.map(row => row[0])).size !== input.length) return null;
  return input.sort((first, second) => first[0] - second[0]);
}

Deno.serve(async request => {
  const headers = responseHeaders(request);
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {status, headers});
  const requestOrigin = request.headers.get('Origin');
  if (requestOrigin && requestOrigin !== origin) return json({error: '请求来源不受支持。'}, 403);
  if (request.method === 'OPTIONS') return new Response(null, {status: 204, headers});

  try {
    if (request.method === 'GET') {
      const query = new URL(request.url).searchParams;
      const mode = query.get('mode') ?? 'full';
      const format = query.get('format') ?? '3x15';
      const boardSize = Number(query.get('board_size') ?? '12');
      const optionSize = Number(query.get('option_size') ?? '5');
      if (!rules.has(mode)) return json({error: '反色规则无效。'}, 400);
      if (!Object.hasOwn(rankingFormats, format)) return json({error: '榜单规格无效。'}, 400);
      if (!dimensionsFit(boardSize, optionSize, 2)) return json({error: '盘面和选项尺寸不适用。'}, 400);
      const {data, error} = await admin.rpc('mosaic_best_times', {p_mode: mode, p_format: format, p_board_size: boardSize, p_option_size: optionSize});
      if (error) throw error;
      return json({rows: data});
    }
    if (request.method !== 'POST') return json({error: '请求方法不受支持。'}, 405);
    const token = request.headers.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
    if (!token) return json({error: '请先登录。'}, 401);
    const {data, error} = await auth.auth.getUser(token);
    if (error || !data.user || data.user.is_anonymous) return json({error: '登录已失效，请重新登录。'}, 401);
    const user = data.user.id;
    const body = await requestBody(request);
    if (body.action === 'start') {
      if (typeof body.mode !== 'string' || !rules.has(body.mode)) return json({error: '反色规则无效。'}, 400);
      const format = body.format ?? '3x15';
      if (typeof format !== 'string' || !Object.hasOwn(rankingFormats, format)) return json({error: '挑战规格无效。'}, 400);
      const settings = rankingFormats[format];
      const boardSize = body.boardSize ?? 12;
      const optionSize = body.optionSize ?? 5;
      if (typeof boardSize !== 'number' || typeof optionSize !== 'number' || !dimensionsFit(boardSize, optionSize, 2)) {
        return json({error: '盘面和选项尺寸不适用于挑战。'}, 400);
      }
      const seed = 1 + (crypto.getRandomValues(new Uint32Array(1))[0] % 999999999);
      const puzzle = generatePuzzle({...settings, boardSize, optionSize}, body.mode === 'random', seededRandom(seed));
      const expected = [...puzzle.solutions].map(([option, place]) => [option, place.board, place.row, place.col]);
      const started = await admin.rpc('mosaic_start_attempt', {p_user: user, p_mode: body.mode, p_answers: expected,
        p_seed: seed, p_format: format, p_board_size: boardSize, p_option_size: optionSize});
      if (started.error) throw started.error;
      return json({id: started.data.id, originals: puzzle.originals, tiles: puzzle.tiles, answerCount: settings.answerCount});
    }
    if (body.action !== 'submit' && body.action !== 'reveal' && body.action !== 'abandon') return json({error: '挑战操作无效。'}, 400);
    if (typeof body.id !== 'string' || !/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(body.id)) {
      return json({error: '挑战编号无效。'}, 400);
    }
    const answers = body.action === 'submit' ? answerList(body.answers) : null;
    if (body.action === 'submit' && !answers) return json({error: '请提交符合挑战规格的框选。'}, 400);
    const finished = await admin.rpc('mosaic_finish_attempt', {p_user: user, p_id: body.id, p_action: body.action, p_answers: answers});
    if (finished.error) throw finished.error;
    return json(finished.data);
  } catch (failure) {
    if (failure instanceof SyntaxError) return json({error: '请求格式无效。'}, 400);
    const error = failure as {code?: string; message?: string};
    if (error.code === 'P0001') return json({error: error.message}, 409);
    console.error('mosaic-api request failed', error.code ?? 'unknown');
    return json({error: '排行榜服务暂时不可用。'}, 503);
  }
});
