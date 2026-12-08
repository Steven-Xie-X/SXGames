import {createTiles,buildSurfaceGraph,hasFoldedSameColor2x2,hasFoldedBlack2x2,blackRouteKeySet,cloneTiles,applyCubeMove,reducedMoveLength,cubeStateFingerprint,scrambleScore,scoreInBand,FACE_ORDER} from './cube-core.mjs';
const RULES=[{min:.15,max:.30,faces:[2,3],steps:[8,10],axes:1},{min:.35,max:.55,faces:[4,6],steps:[12,16],axes:2},{min:.65,max:.80,faces:[6,6],steps:[20,26],axes:3},{min:.90,max:1,faces:[6,6],steps:[32,40],axes:3}];
export function normalizeConfig(value){
  const n=value?.n,d=value?.d,nets=value?.nets;
  if(!Number.isInteger(n)||n<3||n>8||!Number.isInteger(d)||d<0||d>3||!Array.isArray(nets)||!nets.length||nets.length>11||nets.some(x=>!Number.isInteger(x)||x<1||x>11)||new Set(nets).size!==nets.length)throw Error('题目设置无效');
  return {n,d,nets:[...nets].sort((a,b)=>a-b)};
}
export function validMove(m){
  if(!m||![1,-1].includes(m.sign))throw Error('转动参数无效');
  if(m.kind==='face'&&FACE_ORDER.includes(m.face))return {kind:'face',face:m.face,sign:m.sign};
  if(m.kind==='slice'&&m.layer===0&&Array.isArray(m.axis)&&m.axis.length===3&&m.axis.every(x=>x===0||x===1)&&m.axis.reduce((a,b)=>a+b,0)===1)return{kind:'slice',axis:m.axis.slice(),layer:0,sign:m.sign};
  throw Error('中间层转动无效');
}
export function verifyBlueprint(config,input){
  const {n,d,nets}=normalizeConfig(config),rule=RULES[d],tiles=createTiles(n);
  if(!input||!Array.isArray(input.patterns)||input.patterns.length!==54||!nets.includes(input.style))throw Error('题面数据不完整');
  input.patterns.forEach((bits,i)=>{
    if(typeof bits!=='string'||bits.length!==n*n||/[^01]/.test(bits))throw Error('题面格子无效');
    tiles[i].pattern=Array.from({length:n},(_,r)=>Array.from({length:n},(_,c)=>bits[r*n+c]==='1'));
  });
  if(hasFoldedSameColor2x2(tiles))throw Error('复原题面存在2×2同色区域');
  const graph=buildSurfaceGraph(tiles),N=graph.cells.length,open=new Uint8Array(N);
  graph.cells.forEach((cell,i)=>{const tile=tiles.find(t=>t.id===cell.tileId);open[i]=tile.pattern[cell.row][cell.col]?0:1});
  const ends=input.endpoints;if(!Array.isArray(ends)||ends.length!==2||ends[0]===ends[1]||ends.some(x=>!Number.isInteger(x)||x<0||x>=N||!open[x]))throw Error('端点无效');
  function walk(root){const prev=new Int32Array(N).fill(-2),distance=new Int32Array(N),queue=[root];prev[root]=-1;let edges=0,end=root;
    for(let q=0;q<queue.length;q++){const i=queue[q];if(distance[i]>distance[end])end=i;for(const j of graph.adj[i])if(open[j]){edges++;if(prev[j]===-2){prev[j]=i;distance[j]=distance[i]+1;queue.push(j)}}}
    return {prev,distance,end,count:queue.length,edges};
  }
  const first=walk(ends[0]),whiteCount=open.reduce((a,b)=>a+b,0);
  if(first.count!==whiteCount||first.edges!==2*(whiteCount-1))throw Error('白色迷宫不是连通无环树');
  const path=[];for(let i=ends[1];i!==-1;i=first.prev[i]){if(i===-2)throw Error('端点不连通');path.push(i)}path.reverse();
  const diameter=walk(walk(ends[0]).end).distance,diameterBlack=Math.max(...diameter)-1,black=path.length-2;
  const faces=new Set(path.map(i=>graph.cells[i].tileId[0]));
  if(black<1||black<diameterBlack*rule.min||black>diameterBlack*rule.max||faces.size<rule.faces[0]||faces.size>rule.faces[1])throw Error('答案路线不符合难度规则');
  const route=path.map(i=>graph.cells[i]);if(hasFoldedBlack2x2(tiles,blackRouteKeySet(route)))throw Error('黑色答案存在2×2区域');
  if(!Array.isArray(input.moves)||input.moves.length<rule.steps[0]||input.moves.length>rule.steps[1])throw Error('打乱步数不符合难度');
  const moves=input.moves.map(validMove),middle=new Set(moves.filter(m=>m.kind==='slice').map(m=>m.axis.join(',')));
  if(middle.size!==rule.axes||new Set(moves.filter(m=>m.kind==='face').map(m=>m.face)).size!==6||reducedMoveLength(moves)!==moves.length)throw Error('打乱步骤无效');
  const probe=cloneTiles(tiles),visited=new Set([cubeStateFingerprint(probe)]);
  for(let i=0;i<moves.length;i++){
    const a=moves[i-1],b=moves[i];if(a&&a.kind===b.kind&&(b.kind==='face'?a.face===b.face:a.axis.join(',')===b.axis.join(',')))throw Error('相邻步骤重复同一层');
    applyCubeMove(probe,b);const state=cubeStateFingerprint(probe);if(visited.has(state))throw Error('打乱包含重复状态');visited.add(state);
  }
  const score=scrambleScore(probe);if(!scoreInBand(score,d)||hasFoldedSameColor2x2(probe))throw Error('最终打乱状态不合格');
  return {expected:path.slice(1,-1).sort((a,b)=>a-b),score,whiteCount,blackCount:black,cellCount:N};
}
export function parseDraw(config,value){
  const {n}=normalizeConfig(config),tiles=createTiles(n),byId=new Map(tiles.map((t,i)=>[t.id,i]));
  if(!Array.isArray(value)||value.length>54*n*n)throw Error('绘制数据无效');
  const indices=value.map(k=>{if(typeof k!=='string')throw Error('格子格式无效');const [id,rs,cs,...rest]=k.split('|'),r=Number(rs),c=Number(cs),i=byId.get(id);if(rest.length||i===undefined||!Number.isInteger(r)||!Number.isInteger(c)||r<0||c<0||r>=n||c>=n||`${id}|${r}|${c}`!==k)throw Error('格子超出范围');return i*n*n+r*n+c});
  if(new Set(indices).size!==indices.length)throw Error('格子重复');return indices.sort((a,b)=>a-b);
}
export function answerStats(expected,cells){const e=new Set(expected),s=new Set(cells);return{wrong:cells.filter(x=>!e.has(x)).length,missing:expected.filter(x=>!s.has(x)).length}};
