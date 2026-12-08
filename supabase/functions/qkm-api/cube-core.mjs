// Geometry and scoring extracted from the shipped game; no DOM or random search.
const FACE_ORDER=["U","L","F","R","B","D"];
const FRAME={
  F:{n:[0,0,1],u:[1,0,0],v:[0,-1,0]},
  B:{n:[0,0,-1],u:[-1,0,0],v:[0,-1,0]},
  R:{n:[1,0,0],u:[0,0,-1],v:[0,-1,0]},
  L:{n:[-1,0,0],u:[0,0,1],v:[0,-1,0]},
  U:{n:[0,1,0],u:[1,0,0],v:[0,0,1]},
  D:{n:[0,-1,0],u:[1,0,0],v:[0,0,-1]}
};
const COLORS={U:"#f2b800",L:"#ece800",F:"#f11616",R:"#8cc94f",B:"#8a8a8a",D:"#1baae3"};
const FACE_NAMES={U:"上面",L:"左面",F:"前面",R:"右面",B:"后面",D:"下面"};
const FACE_COLOR_NAMES={U:"金黄色",L:"亮黄色",F:"红色",R:"绿色",B:"灰色",D:"蓝色"};
const FACE_INK={U:"#172a45",L:"#172a45",F:"#ffffff",R:"#172a45",B:"#172a45",D:"#102b43"};
const DIRS=["N","E","S","W"];
const OPP={N:"S",E:"W",S:"N",W:"E"};

const config={boardSize:3,difficulty:0};
const normalToFace=new Map(Object.entries(FRAME).map(([face,f])=>[key(f.n),face]));
const SCRAMBLE_SCORE_BANDS=[[24,30],[33,36],[38,40],[42,46]];
function key(v){return v.join(",")}
function add(a,b){return[a[0]+b[0],a[1]+b[1],a[2]+b[2]]}
function scale(a,k){return[a[0]*k,a[1]*k,a[2]*k]}
function dot(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]}
function cross(a,b){return[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]}
function same(a,b){return a[0]===b[0]&&a[1]===b[1]&&a[2]===b[2]}
function neg(v){return[-v[0],-v[1],-v[2]]}
function tileId(face,row,col){return`${face}_${row}_${col}`}
function sideVector(face,side){
  const f=FRAME[face];
  if(side==="N")return scale(f.v,-1);
  if(side==="E")return f.u;
  if(side==="S")return f.v;
  return scale(f.u,-1);
}
function sideTangent(face,side){return(side==="N"||side==="S")?FRAME[face].u:FRAME[face].v}
function createTiles(n=config.boardSize){
  const list=[];
  for(const face of FACE_ORDER){
    const f=FRAME[face];
    for(let row=0;row<3;row++)for(let col=0;col<3;col++){
      const pos=add(add(f.n,scale(f.u,col-1)),scale(f.v,row-1));
      list.push({
        id:tileId(face,row,col),originFace:face,homeFace:face,homeRow:row,homeCol:col,
        face,row,col,pos:pos.slice(),normal:f.n.slice(),right:f.u.slice(),down:f.v.slice(),
        color:COLORS[face],pattern:Array.from({length:n},()=>Array(n).fill(true))
      });
    }
  }
  return list;
}
function tileNeighbor(tile,side,byId){
  let row=tile.row,col=tile.col;
  if(side==="N")row--;if(side==="S")row++;if(side==="W")col--;if(side==="E")col++;
  if(row>=0&&row<3&&col>=0&&col<3)return{tile:byId.get(tileId(tile.face,row,col)),side:OPP[side]};
  const targetFace=normalToFace.get(key(sideVector(tile.face,side)));
  const tf=FRAME[targetFace];
  const targetRow=Math.round(dot(tile.pos,tf.v)+1);
  const targetCol=Math.round(dot(tile.pos,tf.u)+1);
  const targetSide=DIRS.find(d=>same(sideVector(targetFace,d),FRAME[tile.face].n));
  return{tile:byId.get(tileId(targetFace,targetRow,targetCol)),side:targetSide};
}
function blackRouteKeySet(solution){
  return new Set(solution.slice(1,-1).map(cell=>cell.key));
}
function cellCornerKeysForTileMap(tileById,cell){
  const n=tileById.get(cell.tileId).pattern.length,faceSpan=3*n;
  const tile=tileById.get(cell.tileId);
  const frame=FRAME[tile.face];
  const faceBase=scale(frame.n,faceSpan);
  const bigR=tile.row*n+cell.row,bigC=tile.col*n+cell.col;
  const u0=-faceSpan+2*bigC,u1=u0+2;
  const v0=-faceSpan+2*bigR,v1=v0+2;
  return[
    key(add(faceBase,add(scale(frame.u,u0),scale(frame.v,v0)))),
    key(add(faceBase,add(scale(frame.u,u1),scale(frame.v,v0)))),
    key(add(faceBase,add(scale(frame.u,u0),scale(frame.v,v1)))),
    key(add(faceBase,add(scale(frame.u,u1),scale(frame.v,v1))))
  ];
}
function edgeKeysFromCorners(corners){
  return[
    corners[0]<corners[1]?`${corners[0]}~${corners[1]}`:`${corners[1]}~${corners[0]}`,
    corners[0]<corners[2]?`${corners[0]}~${corners[2]}`:`${corners[2]}~${corners[0]}`,
    corners[1]<corners[3]?`${corners[1]}~${corners[3]}`:`${corners[3]}~${corners[1]}`,
    corners[2]<corners[3]?`${corners[2]}~${corners[3]}`:`${corners[3]}~${corners[2]}`
  ];
}
function hasFoldedBlack2x2(allTiles,blackKeys){
  if(!blackKeys||!blackKeys.size)return false;
  const tileById=new Map(allTiles.map(tile=>[tile.id,tile]));
  const byVertex=new Map();
  for(const cellKey of blackKeys){
    const parts=cellKey.split("|");
    const cell={tileId:parts[0],row:Number(parts[1]),col:Number(parts[2]),key:cellKey};
    for(const corner of cellCornerKeysForTileMap(tileById,cell)){
      let set=byVertex.get(corner);
      if(!set){set=new Set();byVertex.set(corner,set);}
      set.add(cellKey);
      if(set.size>=4)return true;
    }
  }
  return false;
}
function findFoldedSameColor2x2(allTiles){
  const tileById=new Map(allTiles.map(tile=>[tile.id,tile]));
  const byVertex=new Map(),violations=[],seen=new Set();
  for(const tile of allTiles){
    for(let r=0;r<tile.pattern.length;r++)for(let c=0;c<tile.pattern.length;c++){
      const local=patternCoordForDisplay(tile,r,c);
      if(!tile.pattern[local.row][local.col])continue; // 白色通路不属于彩色区域
      const cellKey=`${tile.id}|${r}|${c}`;
      for(const corner of cellCornerKeysForTileMap(tileById,{tileId:tile.id,row:r,col:c,key:cellKey})){
        let byColor=byVertex.get(corner);
        if(!byColor){byColor=new Map();byVertex.set(corner,byColor);}
        let cells=byColor.get(tile.color);
        if(!cells){cells=new Set();byColor.set(tile.color,cells);}
        cells.add(cellKey);
        if(cells.size>=4){
          const signature=[corner,tile.color,[...cells].sort().join(",")].join("|");
          if(!seen.has(signature)){
            seen.add(signature);
            violations.push({corner,color:tile.color,cells:[...cells]});
          }
        }
      }
    }
  }
  return violations;
}
function hasFoldedSameColor2x2(allTiles){
  return findFoldedSameColor2x2(allTiles).length>0;
}
function rotateVector(v,axis,sign){return add(scale(axis,dot(axis,v)),scale(cross(axis,v),sign))}
function turnSlice(allTiles,axis,layer,sign){
  // axis is a signed unit vector; layer is -1, 0, or +1.
  // layer=0 rotates the true middle slice (12 visible stickers), not an outer face.
  for(const tile of allTiles)if(Math.round(dot(tile.pos,axis))===layer){
    tile.pos=rotateVector(tile.pos,axis,sign);tile.normal=rotateVector(tile.normal,axis,sign);
    tile.right=rotateVector(tile.right,axis,sign);tile.down=rotateVector(tile.down,axis,sign);
    tile.face=normalToFace.get(key(tile.normal));
    tile.row=Math.round(dot(tile.pos,FRAME[tile.face].v)+1);
    tile.col=Math.round(dot(tile.pos,FRAME[tile.face].u)+1);
  }
}
function turnFace(allTiles,face,sign){
  turnSlice(allTiles,FRAME[face].n,1,sign);
}
function applyCubeMove(allTiles,move,direction=1){
  const sign=move.sign*direction;
  if(move.kind==="slice")turnSlice(allTiles,move.axis,move.layer,sign);
  else turnFace(allTiles,move.face,sign);
}
function cloneTiles(source){
  return source.map(t=>({...t,pos:t.pos.slice(),normal:t.normal.slice(),right:t.right.slice(),down:t.down.slice(),
    pattern:t.pattern.map(row=>row.slice())}));
}
function cubeOrientations(){
  const rotations=[[[1,0,0],[0,1,0],[0,0,1]]],seen=new Set([JSON.stringify(rotations[0])]);
  const turn=(v,k)=>k===0?[v[0],-v[2],v[1]]:k===1?[v[2],v[1],-v[0]]:[-v[1],v[0],v[2]];
  for(let i=0;i<rotations.length;i++)for(let axis=0;axis<3;axis++){
    const next=rotations[i].map(v=>turn(v,axis)),signature=JSON.stringify(next);
    if(!seen.has(signature)){seen.add(signature);rotations.push(next)}
  }
  return rotations;
}
function transformBasis(v,m){return[0,1,2].map(i=>v[0]*m[0][i]+v[1]*m[1][i]+v[2]*m[2][i])}
function scrambleScore(allTiles){
  const homes=allTiles.map(t=>{const f=FRAME[t.homeFace];return{pos:add(add(f.n,scale(f.u,t.homeCol-1)),scale(f.v,t.homeRow-1)),right:f.u,down:f.v}});
  let best=Infinity;
  for(const rotation of CUBE_ORIENTATIONS){
    let total=0;
    for(let i=0;i<allTiles.length;i++){
      const t=allTiles[i],h=homes[i],pos=transformBasis(t.pos,rotation),right=transformBasis(t.right,rotation),down=transformBasis(t.down,rotation);
      const position=pos.reduce((sum,x,j)=>sum+Math.abs(x-h.pos[j]),0)/6;
      const orientation=(2-dot(right,h.right)-dot(down,h.down))/4;
      total+=.6*position+.4*orientation;
    }
    best=Math.min(best,total/allTiles.length*100);
  }
  return best;
}
function cubeStateFingerprint(allTiles){
  let result="";
  for(const t of allTiles)for(const vector of [t.pos,t.right,t.down])for(const c of vector)result+=String.fromCharCode(c+49);
  return result;
}
function reducedMoveLength(moves){
  const blocks=[];
  for(const move of moves){
    const vector=move.kind==="face"?FRAME[move.face].n:move.axis,axis=vector.findIndex(c=>c!==0),direction=vector[axis];
    const layer=move.kind==="face"?direction:move.layer*direction,amount=move.sign*direction;
    let block=blocks.at(-1);
    if(!block||block.axis!==axis){block={axis,turns:[0,0,0]};blocks.push(block)}
    block.turns[layer+1]=((block.turns[layer+1]+amount)%4+4)%4;
    if(block.turns.every(q=>q===0))blocks.pop();
  }
  return blocks.reduce((sum,b)=>sum+b.turns.reduce((s,q)=>s+Math.min(q,4-q),0),0);
}
function scoreInBand(score,level){const [min,max]=SCRAMBLE_SCORE_BANDS[level];return score>=min&&(level===3?score<=max:score<max)}
function patternCoordForDisplayFrame(tile,r,c,displayFrame){
  const center=(tile.pattern.length-1)/2;
  const offset=add(scale(displayFrame.u,c-center),scale(displayFrame.v,r-center));
  return{
    row:Math.max(0,Math.min(tile.pattern.length-1,Math.round(dot(offset,tile.down)+center))),
    col:Math.max(0,Math.min(tile.pattern.length-1,Math.round(dot(offset,tile.right)+center)))
  };
}
function patternCoordForDisplay(tile,r,c){
  return patternCoordForDisplayFrame(tile,r,c,FRAME[tile.face]);
}
function buildSurfaceGraph(allTiles){
  const n=allTiles[0].pattern.length,byId=new Map(allTiles.map(t=>[t.id,t]));
  const cells=[],indices=new Map(),vertices=new Map();
  for(const tile of allTiles)for(let r=0;r<n;r++)for(let c=0;c<n;c++){
    const cell={tileId:tile.id,row:r,col:c,key:`${tile.id}|${r}|${c}`};
    indices.set(cell.key,cells.length);cells.push(cell);
  }
  const adj=cells.map(cell=>{
    const tile=byId.get(cell.tileId),out=[];
    for(const side of DIRS){
      let r=cell.row,c=cell.col;
      if(side==="N")r--;if(side==="S")r++;if(side==="W")c--;if(side==="E")c++;
      let id=tile.id;
      if(r<0||r>=n||c<0||c>=n){
        const nb=tileNeighbor(tile,side,byId),other=nb.tile;
        const along=side==="N"||side==="S"?cell.col:cell.row;
        const k=dot(sideTangent(tile.face,side),sideTangent(other.face,nb.side))>0?along:n-1-along;
        id=other.id;
        if(nb.side==="N"){r=0;c=k}if(nb.side==="S"){r=n-1;c=k}
        if(nb.side==="W"){r=k;c=0}if(nb.side==="E"){r=k;c=n-1}
      }
      out.push(indices.get(`${id}|${r}|${c}`));
    }
    return out;
  });
  cells.forEach((cell,i)=>{
    for(const v of cellCornerKeysForTileMap(byId,cell)){
      if(!vertices.has(v))vertices.set(v,[]);vertices.get(v).push(i);
    }
  });
  // 同色墙窗口也包含贴片接缝；不同颜色跨棱窗口不构成同色墙块。
  const windows=[...vertices.values()].filter(w=>w.length===4&&new Set(w.map(i=>byId.get(cells[i].tileId).color)).size===1);
  const windowsAt=cells.map(()=>[]);
  windows.forEach((w,j)=>w.forEach(i=>windowsAt[i].push(j)));
  return{cells,adj,windows,windowsAt};
}
const CUBE_ORIENTATIONS=cubeOrientations();
export { key,add,scale,dot,cross,same,neg,tileId,sideVector,sideTangent,createTiles,tileNeighbor,blackRouteKeySet,cellCornerKeysForTileMap,edgeKeysFromCorners,hasFoldedBlack2x2,findFoldedSameColor2x2,hasFoldedSameColor2x2,rotateVector,turnSlice,turnFace,applyCubeMove,cloneTiles,cubeOrientations,transformBasis,scrambleScore,cubeStateFingerprint,reducedMoveLength,scoreInBand,patternCoordForDisplayFrame,patternCoordForDisplay,buildSurfaceGraph, FACE_ORDER,FRAME,COLORS };
