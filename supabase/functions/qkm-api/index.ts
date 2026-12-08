// @ts-nocheck
import { createClient } from 'npm:@supabase/supabase-js@2.95.0';
import {normalizeConfig,verifyBlueprint,parseDraw} from './validate-board.mjs';
const URL_BASE=Deno.env.get('SUPABASE_URL');
const admin=createClient(URL_BASE,Deno.env.get('SUPABASE_SERVICE_ROLE_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
const verifier=createClient(URL_BASE,Deno.env.get('SUPABASE_ANON_KEY'),{auth:{persistSession:false,autoRefreshToken:false}});
const origins=new Set((Deno.env.get('ALLOWED_ORIGINS')||'https://steven-xie-x.github.io').split(',').map(s=>s.trim()).filter(Boolean));
function headers(req){const origin=req.headers.get('origin');return {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','Vary':'Origin',...(origin&&origins.has(origin)?{'Access-Control-Allow-Origin':origin}:{}),'Access-Control-Allow-Headers':'authorization,apikey,content-type,x-client-info','Access-Control-Allow-Methods':'GET,POST,OPTIONS'}}
function json(req,data,status=200){return new Response(JSON.stringify(data),{status,headers:headers(req)})}
async function body(req){const limit=200000;if(Number(req.headers.get('content-length'))>limit)throw Error('请求过大');const reader=req.body?.getReader();if(!reader)throw Error('缺少请求内容');let size=0;const parts=[];while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>limit){await reader.cancel();throw Error('请求过大')}parts.push(value)}const bytes=new Uint8Array(size);let at=0;for(const p of parts){bytes.set(p,at);at+=p.length}return JSON.parse(new TextDecoder().decode(bytes))}
function unwrap(result){if(result.error)throw Error(result.error.message);return result.data}
Deno.serve(async req=>{
  const origin=req.headers.get('origin');if(origin&&!origins.has(origin))return json(req,{error:'请求来源不被允许'},403);
  if(req.method==='OPTIONS')return new Response(null,{status:204,headers:headers(req)});
  try{
    if(req.method==='GET'){
      const u=new URL(req.url);if(u.searchParams.get('action')!=='leaderboard')return json(req,{error:'未知接口'},404);
      const cfg=normalizeConfig({n:Number(u.searchParams.get('n')||3),d:Number(u.searchParams.get('d')||0),nets:[1]});
      const rows=unwrap(await admin.from('qkm_leaderboard').select('rank,user_id,display_name,duration_ms,completed_at').eq('board_size',cfg.n).eq('difficulty',cfg.d).order('rank').limit(50));
      return json(req,{rows});
    }
    if(req.method!=='POST')return json(req,{error:'请求方式不支持'},405);
    const authorization=req.headers.get('authorization')||'';if(!authorization.startsWith('Bearer '))return json(req,{error:'请先登录'},401);
    const {data:auth,error:authError}=await verifier.auth.getUser(authorization.slice(7));if(authError||!auth?.user||auth.user.is_anonymous)return json(req,{error:'登录已失效，请重新登录'},401);
    const user=auth.user,input=await body(req);
    if(input.action==='start'){
      const cfg=normalizeConfig(input.config),name=String(user.user_metadata?.user_name||user.user_metadata?.preferred_username||user.user_metadata?.name||'玩家').trim().slice(0,40)||'玩家';
      unwrap(await admin.from('qkm_profiles').upsert({user_id:user.id,display_name:name,updated_at:new Date().toISOString()}));
      const bytes=crypto.getRandomValues(new Uint8Array(16)),seed='QKM-'+Array.from(bytes,b=>b.toString(16).padStart(2,'0')).join('');
      const ticket=unwrap(await admin.rpc('qkm_start_attempt',{p_user:user.id,p_seed:seed,p_n:cfg.n,p_d:cfg.d,p_nets:cfg.nets}));
      return json(req,{ticket});
    }
    const action=input.action;if(!['ready','state','pause','resume','check','answer','submit','abandon'].includes(action)||typeof input.attemptId!=='string'||!/^[0-9a-f-]{36}$/i.test(input.attemptId))throw Error('挑战操作无效');
    const attempt=unwrap(await admin.from('qkm_attempts').select('id,user_id,board_size,difficulty,net_styles,generator_version,state').eq('id',input.attemptId).eq('user_id',user.id).maybeSingle());
    if(!attempt)return json(req,{error:'挑战不存在或不属于当前用户'},404);
    const cfg={n:attempt.board_size,d:attempt.difficulty,nets:attempt.net_styles};
    const args={p_user:user.id,p_id:attempt.id,p_action:action};
    if(action==='ready'){
      if(attempt.generator_version!=='surface-bands-3')throw Error('游戏版本不匹配');
      const verified=verifyBlueprint(cfg,input.blueprint);
      const hash=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(JSON.stringify(input.blueprint)));
      args.p_hash=Array.from(new Uint8Array(hash),b=>b.toString(16).padStart(2,'0')).join('');args.p_expected=verified.expected;args.p_layout=input.blueprint.style;
    }
    if(action==='check'||action==='submit')args.p_cells=parseDraw(cfg,input.drawn);
    const result=unwrap(await admin.rpc('qkm_control_attempt',args));return json(req,result);
  }catch(e){console.error('qkm-api request rejected:',e?.message);return json(req,{error:typeof e?.message==='string'?e.message:'请求失败，请稍后重试'},400)}
});
