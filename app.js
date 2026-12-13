"use strict";
// ---------- ネットワーク構築 ----------
const stations = new Map(); // name -> {name,lat,lon,terminal}
const adj = new Map(); // name -> [{to,line,mins}]
const lineEdges = [];
const stationLines = new Map();
for(const [name,lat,lon,kana] of STATIONS){
  stations.set(name,{name,lat,lon,kana:kana||"",terminal:TERMINALS.has(name)});
  adj.set(name,[]);
  stationLines.set(name,[]);
}
for(const [ai,bi,line,color,mins] of EDGES){
  const a=STATIONS[ai][0], b=STATIONS[bi][0];
  adj.get(a).push({to:b,line,mins});
  adj.get(b).push({to:a,line,mins});
  if(line!=="__walk"){
    lineEdges.push({a,b,color});
    for(const n of [a,b]) if(!stationLines.get(n).includes(line)) stationLines.get(n).push(line);
  }
}

// ---------- ダイクストラ（状態=駅×路線、乗換ペナルティ付き） ----------
function dijkstra(start, transferPenalty){
  const dist = new Map(); // "station\0line" -> mins
  const best = new Map(); // station -> mins
  const pq = [[0,start,null]];
  const pqPush=item=>{ pq.push(item); let i=pq.length-1;
    while(i>0){ const p=(i-1)>>1; if(pq[p][0]<=pq[i][0]) break; [pq[p],pq[i]]=[pq[i],pq[p]]; i=p; } };
  const pqPop=()=>{ const top=pq[0], last=pq.pop();
    if(pq.length){ pq[0]=last; let i=0;
      for(;;){ const l=2*i+1, r=l+1; let m=i;
        if(l<pq.length&&pq[l][0]<pq[m][0]) m=l;
        if(r<pq.length&&pq[r][0]<pq[m][0]) m=r;
        if(m===i) break; [pq[m],pq[i]]=[pq[i],pq[m]]; i=m; } }
    return top; };
  dist.set(start+"\0",0);
  while(pq.length){
    const [d,st,line] = pqPop();
    if(d > (dist.get(st+"\0"+(line||"")) ?? Infinity)) continue;
    if(d < (best.get(st) ?? Infinity)) best.set(st,d);
    for(const e of adj.get(st)||[]){
      let nd = d + e.mins;
      let nline = e.line;
      if(e.line==="__walk"){ nline=null; }
      else if(line && line!==e.line){ nd += transferPenalty; }
      const key = e.to+"\0"+(nline||"");
      if(nd < (dist.get(key) ?? Infinity)){ dist.set(key,nd); pqPush([nd,e.to,nline]); }
    }
  }
  return best;
}

// ---------- 状態 ----------
const COLORS = ["#e60012","#0072bc","#00a040","#f68b1e","#8f76d6","#dd0077","#00ac9a","#b8860b","#444444","#ff69b4","#228b22","#4169e1"];
const PRESET = ["たまプラーザ","矢口渡","祖師ヶ谷大蔵","立川","一橋学園","国分寺","京王堀之内","いずみ中央"];
const DEFAULT_STATIONS = ["新宿","渋谷","東京","品川"];
let inputs = [...DEFAULT_STATIONS];
let results = null; // {dists:[Map], candidates:[{name,times,sum,mean,variance,sd,max,min,terminal}]}
let selected = null;
let animTime = 0, playing=false, lastTs=null, animRate=6, foundAt=Infinity, focusStation=null, resultsShown=false;

const $ = id => document.getElementById(id);

// ---------- 入力UI（サジェスト付き） ----------
const toHiragana=s=>s.replace(/[ァ-ヶ]/g,c=>String.fromCharCode(c.charCodeAt(0)-0x60));
function suggestStations(q){
  q=q.trim();
  if(!q) return [];
  const qh=toHiragana(q);
  const starts=[], includes=[];
  for(const st of stations.values()){
    const kana=toHiragana(st.kana);
    if(st.name.startsWith(q) || kana.startsWith(qh)) starts.push(st.name);
    else if(st.name.includes(q) || kana.includes(qh)) includes.push(st.name);
  }
  starts.sort(); includes.sort();
  return [...starts,...includes].slice(0,12);
}
function renderInputs(){
  const wrap = $("inputs"); wrap.innerHTML="";
  inputs.forEach((name,i)=>{
    const row=document.createElement("div"); row.className="input-row";
    const dot=document.createElement("span"); dot.className="dot"; dot.style.background=COLORS[i%COLORS.length];
    const inp=document.createElement("input");
    inp.value=name; inp.placeholder="駅名を入力（例：新宿）"; inp.autocomplete="off";
    const box=document.createElement("div"); box.className="suggest hidden";
    let activeIdx=-1, items=[];
    const closeBox=()=>{ box.classList.add("hidden"); activeIdx=-1; };
    const choose=n=>{ inputs[i]=n; inp.value=n; closeBox(); validateInputs(); };
    const showBox=()=>{
      items=suggestStations(inp.value);
      if(!items.length){ closeBox(); return; }
      box.innerHTML="";
      items.forEach((n,j)=>{
        const d=document.createElement("div");
        if(j===activeIdx) d.className="active";
        const lines=(stationLines.get(n)||[]).slice(0,3).join("・");
        d.innerHTML=`<span class="s-name">${n}駅</span><span class="s-lines">${lines}</span>`;
        d.addEventListener("mousedown",ev=>{ ev.preventDefault(); choose(n); });
        box.appendChild(d);
      });
      box.classList.remove("hidden");
    };
    inp.addEventListener("input",()=>{ inputs[i]=inp.value.trim(); activeIdx=-1; showBox(); validateInputs(); });
    inp.addEventListener("focus",showBox);
    inp.addEventListener("blur",()=>setTimeout(closeBox,150));
    inp.addEventListener("keydown",ev=>{
      if(ev.key==="ArrowDown"||ev.key==="ArrowUp"){
        ev.preventDefault();
        activeIdx=Math.max(0,Math.min(items.length-1,activeIdx+(ev.key==="ArrowDown"?1:-1)));
        showBox();
      }else if(ev.key==="Enter"){
        ev.preventDefault();
        if(activeIdx>=0 && items[activeIdx]) choose(items[activeIdx]);
        else if(items.length===1) choose(items[0]);
      }else if(ev.key==="Escape") closeBox();
    });
    const del=document.createElement("button"); del.textContent="×"; del.title="削除";
    del.addEventListener("click",()=>{ inputs.splice(i,1); renderInputs(); validateInputs(); });
    row.append(dot,inp,del,box); wrap.appendChild(row);
  });
}
function validateInputs(){
  const invalid=inputs.filter(n=>n && !stations.has(n));
  $("invalid").textContent = invalid.length ? "候補にない駅: "+invalid.join("、")+"（サジェストから選んでください）" : "";
  return inputs.filter(n=>stations.has(n));
}

// ---------- 計算 ----------
function recalc(){
  const valid = validateInputs();
  if(valid.length<2){ results=null; return false; }
  const penalty = Number($("penalty").value);
  const dists = valid.map(n=>dijkstra(n,penalty));
  const candidates=[];
  for(const st of stations.values()){
    const times = dists.map(d=>d.get(st.name));
    if(times.some(t=>t===undefined)) continue;
    const sum = times.reduce((a,b)=>a+b,0);
    const mean = sum/times.length;
    const variance = times.reduce((a,b)=>a+(b-mean)**2,0)/times.length;
    candidates.push({name:st.name,terminal:st.terminal,times,sum,mean,variance,sd:Math.sqrt(variance),
      max:Math.max(...times),min:Math.min(...times)});
  }
  results={valid,dists,candidates};
  selected = bestOf(candidates,false,"sum")?.name;
  const q = new URLSearchParams({s:valid.join(",")});
  history.replaceState(null,"","?"+q.toString());
  return true;
}
function bestOf(cands,terminalOnly,key){
  const pool = terminalOnly ? cands.filter(c=>c.terminal) : cands;
  return pool.slice().sort((a,b)=>a[key]-b[key] || a.sum-b.sum)[0];
}
function fmt(n){ return Math.round(n*10)/10; }

function cardHTML(title,c,metric){
  if(!c) return `<div class="card"><h3>${title}</h3><p>候補なし</p></div>`;
  const val = metric==="sum" ? `合計 ${fmt(c.sum)}分（平均 ${fmt(c.mean)}分）`
                              : `分散 ${fmt(c.variance)}分²（標準偏差 ${fmt(c.sd)}分）`;
  return `<div class="card ${selected===c.name?'sel':''}" data-station="${c.name}">
    <h3>${title}</h3><div class="card-station">${c.name}駅</div>
    <div>${val}</div><div class="sub">最短 ${fmt(c.min)}分 ／ 最長 ${fmt(c.max)}分 ／ 合計 ${fmt(c.sum)}分</div></div>`;
}
function renderResults(){
  const cards=$("cards"), rank=$("rankings"), detail=$("detail");
  if(!results){ cards.innerHTML="<p>駅を2つ以上入力してください。</p>"; rank.innerHTML=""; detail.innerHTML=""; return; }
  const c=results.candidates;
  cards.innerHTML =
    cardHTML("合計最小（全駅）",bestOf(c,false,"sum"),"sum") +
    cardHTML("分散最小（全駅）",bestOf(c,false,"variance"),"variance") +
    cardHTML("合計最小（ターミナル駅）",bestOf(c,true,"sum"),"sum") +
    cardHTML("分散最小（ターミナル駅）",bestOf(c,true,"variance"),"variance");
  cards.querySelectorAll(".card").forEach(el=>el.addEventListener("click",()=>{ selected=el.dataset.station; renderResults(); draw(); }));

  const top=(key,term)=> (term?c.filter(x=>x.terminal):c).slice().sort((a,b)=>a[key]-b[key]).slice(0,8);
  const table=(title,list,key)=>`<div class="rank"><h3>${title}</h3><table>`+
    list.map((x,i)=>`<tr data-station="${x.name}" class="${selected===x.name?'sel':''}"><td>${i+1}</td><td>${x.name}${x.terminal?' ★':''}</td><td>${key==="sum"?fmt(x.sum)+"分":"分散 "+fmt(x.variance)}</td><td class="sub">平均${fmt(x.mean)}・最長${fmt(x.max)}</td></tr>`).join("")+
    `</table></div>`;
  rank.innerHTML = table("合計が小さい順（全駅）",top("sum",false),"sum")
                 + table("分散が小さい順（全駅）",top("variance",false),"variance")
                 + table("合計が小さい順（ターミナル）",top("sum",true),"sum")
                 + table("分散が小さい順（ターミナル）",top("variance",true),"variance");
  rank.querySelectorAll("tr").forEach(el=>el.addEventListener("click",()=>{ selected=el.dataset.station; renderResults(); draw(); }));

  const sel=c.find(x=>x.name===selected);
  if(sel){
    const maxT=Math.max(...sel.times,1);
    detail.innerHTML=`<h3>${sel.name}駅 までの所要時間${sel.terminal?'（ターミナル駅）':''}</h3>`+
      sel.times.map((t,i)=>`<div class="bar-row"><span class="dot" style="background:${COLORS[i%COLORS.length]}"></span>
        <span class="bar-name">${results.valid[i]}</span>
        <span class="bar-track"><span class="bar" style="width:${t/maxT*100}%;background:${COLORS[i%COLORS.length]}"></span></span>
        <span>${fmt(t)}分</span></div>`).join("")+
      `<p class="sub">合計 ${fmt(sel.sum)}分 ／ 平均 ${fmt(sel.mean)}分 ／ 分散 ${fmt(sel.variance)}分² ／ 標準偏差 ${fmt(sel.sd)}分 ／ 最短 ${fmt(sel.min)}分 ／ 最長 ${fmt(sel.max)}分</p>`;
  } else detail.innerHTML="";
}

// ---------- 地図描画（ベクター描画・自動拡縮＋手動操作） ----------
const canvas=$("map"), ctx=canvas.getContext("2d");
let viewW=800, viewH=560;
let camera=null;          // {cx,cy: 中心の世界座標, s: px/度}
let autoFit=true;         // 自動拡縮
let camAnim=false;
const worldX = st => st.lon*0.82;
const px = st => (worldX(st)-camera.cx)*camera.s + viewW/2;
const py = st => viewH/2 - (st.lat-camera.cy)*camera.s;
const pxPerKm = () => camera.s/111;

function fitTarget(){
  if(focusStation && stations.has(focusStation)){
    const st=stations.get(focusStation);
    return {cx:worldX(st), cy:st.lat, s:Math.min(14000,Math.max(camera?camera.s:0, 9000))};
  }
  let pts=[];
  const names = results ? results.valid : inputs.filter(n=>stations.has(n));
  names.forEach(n=>pts.push(stations.get(n)));
  if(results){
    for(const st of stations.values())
      if(results.dists.some(d=>(d.get(st.name)??Infinity)<=animTime)) pts.push(st);
  }
  if(selected && stations.has(selected)) pts.push(stations.get(selected));
  if(!pts.length) pts=[...stations.values()];
  let minX=1e9,maxX=-1e9,minY=1e9,maxY=-1e9;
  pts.forEach(p=>{const x=worldX(p);minX=Math.min(minX,x);maxX=Math.max(maxX,x);
                  minY=Math.min(minY,p.lat);maxY=Math.max(maxY,p.lat);});
  const spanX=Math.max((maxX-minX)*1.18,0.035), spanY=Math.max((maxY-minY)*1.18,0.035);
  const s=Math.max(600,Math.min(60000,Math.min(viewW/spanX,viewH/spanY)));
  return {cx:(minX+maxX)/2, cy:(minY+maxY)/2, s};
}
function updateCamera(){
  if(!camera){ camera=fitTarget(); return; }
  if(!autoFit) return;
  const t=fitTarget(), k=0.18;
  camera.cx += (t.cx-camera.cx)*k;
  camera.cy += (t.cy-camera.cy)*k;
  camera.s = Math.exp(Math.log(camera.s)+(Math.log(t.s)-Math.log(camera.s))*k);
  const diff=Math.abs(t.cx-camera.cx)+Math.abs(t.cy-camera.cy)+Math.abs(Math.log(t.s/camera.s));
  if(diff>0.002 && !camAnim){
    camAnim=true;
    requestAnimationFrame(()=>{ camAnim=false; draw(); });
  }
}
function setAutoFit(v){
  autoFit=v;
  const cb=$("auto-fit"); if(cb) cb.checked=v;
  if(v) draw();
}
function zoomAt(mx,my,factor){
  setAutoFit(false);
  const wx=camera.cx+(mx-viewW/2)/camera.s;
  const wy=camera.cy-(my-viewH/2)/camera.s;
  camera.s=Math.max(500,Math.min(80000,camera.s*factor));
  camera.cx=wx-(mx-viewW/2)/camera.s;
  camera.cy=wy+(my-viewH/2)/camera.s;
  draw();
}
function draw(){
  updateCamera();
  const W=viewW,H=viewH;
  ctx.clearRect(0,0,W,H);
  ctx.fillStyle="#f7f9fb"; ctx.fillRect(0,0,W,H);
  // 路線
  ctx.lineWidth=1;
  for(const e of lineEdges){
    const a=stations.get(e.a), b=stations.get(e.b);
    ctx.strokeStyle=e.color+"55"; ctx.beginPath();
    ctx.moveTo(px(a),py(a)); ctx.lineTo(px(b),py(b)); ctx.stroke();
  }
  if(results){
    // 到達範囲（駅から徒歩80m/分で広がる円の和集合として表示）
    results.dists.forEach((dist,i)=>{
      ctx.fillStyle=COLORS[i%COLORS.length]+"2e";
      for(const st of stations.values()){
        const d=dist.get(st.name);
        if(d===undefined||d>animTime) continue;
        const r=Math.min((animTime-d)*0.08*pxPerKm(), 26);
        if(r<0.6) continue;
        ctx.beginPath(); ctx.arc(px(st),py(st),r,0,Math.PI*2); ctx.fill();
      }
    });
    // 到達済み駅
    for(const st of stations.values()){
      const reachedBy=[];
      results.dists.forEach((dist,i)=>{ const d=dist.get(st.name); if(d!==undefined&&d<=animTime) reachedBy.push(i); });
      const x=px(st),y=py(st);
      if(reachedBy.length===results.dists.length && results.dists.length>1){
        ctx.fillStyle="#111"; ctx.beginPath(); ctx.arc(x,y,3.4,0,Math.PI*2); ctx.fill();
        ctx.strokeStyle="#fff"; ctx.lineWidth=1; ctx.stroke();
      }else if(reachedBy.length){
        ctx.fillStyle=COLORS[reachedBy[0]%COLORS.length];
        ctx.beginPath(); ctx.arc(x,y,2.4,0,Math.PI*2); ctx.fill();
      }else{
        ctx.fillStyle="#c3ccd4"; ctx.beginPath(); ctx.arc(x,y,1.6,0,Math.PI*2); ctx.fill();
      }
    }
  }else{
    for(const st of stations.values()){
      ctx.fillStyle="#c3ccd4"; ctx.beginPath();
      ctx.arc(px(st),py(st),1.6,0,Math.PI*2); ctx.fill();
    }
  }
  // ラベル：入力駅・選択駅・主要ターミナル
  ctx.font="12px sans-serif"; ctx.textBaseline="bottom";
  const label=(name,color,bold)=>{
    const st=stations.get(name); if(!st) return;
    const x=px(st),y=py(st);
    ctx.font=(bold?"bold ":"")+"12px sans-serif";
    ctx.fillStyle="rgba(255,255,255,.85)";
    const w=ctx.measureText(name).width;
    ctx.fillRect(x+5,y-15,w+4,14);
    ctx.fillStyle=color; ctx.fillText(name,x+7,y-2);
  };
  if(camera.s>1800) for(const st of stations.values()) if(st.terminal) label(st.name,"#66707a",false);
  if(results) results.valid.forEach((n,i)=>{
    const st=stations.get(n);
    ctx.fillStyle=COLORS[i%COLORS.length];
    ctx.beginPath(); ctx.arc(px(st),py(st),6,0,Math.PI*2); ctx.fill();
    ctx.strokeStyle="#fff"; ctx.lineWidth=2; ctx.stroke();
    label(n,COLORS[i%COLORS.length],true);
  });
  if(selected && stations.has(selected)){
    const st=stations.get(selected),x=px(st),y=py(st);
    ctx.strokeStyle="#111"; ctx.lineWidth=2.5;
    ctx.beginPath(); ctx.arc(x,y,11,0,Math.PI*2); ctx.stroke();
    label(selected,"#111",true);
  }
  updateAnimInfo();
}
function updateAnimInfo(){
  $("time-label").textContent = Math.round(animTime)+"分";
  if(!results){ $("anim-info").textContent=""; return; }
  const counts=results.dists.map(d=>[...d.values()].filter(v=>v<=animTime).length);
  let all=0;
  for(const st of stations.values())
    if(results.dists.every(d=>(d.get(st.name)??Infinity)<=animTime)) all++;
  $("anim-info").textContent =
    results.valid.map((n,i)=>`${n}: ${counts[i]}駅`).join(" ／ ") +
    ` ／ 全員が到達できる駅: ${all}駅`;
}

// ---------- アニメーションと画面遷移 ----------
function tick(ts){
  if(!playing) return;
  if(lastTs===null) lastTs=ts;
  const dt=(ts-lastTs)/1000; lastTs=ts;
  animTime += dt*animRate;
  if(animTime>=foundAt){ animTime=foundAt; playing=false; draw(); onFound(); return; }
  draw();
  if(playing) requestAnimationFrame(tick);
}
function startAnimation(){
  const best=bestOf(results.candidates,false,"sum");
  foundAt=best.max;                       // 全員が最適駅に到達できる時刻
  animRate=Math.max(foundAt,24)/7;        // 約7秒で到達
  animTime=0; playing=true; lastTs=null;
  focusStation=null; resultsShown=false;
  $("found").classList.add("hidden");
  $("map-controls").classList.add("hidden");
  $("screen-results").classList.add("hidden");
  setAutoFit(true);
  draw();
  requestAnimationFrame(tick);
}
function onFound(){
  const best=bestOf(results.candidates,false,"sum");
  selected=best.name; focusStation=best.name;
  setAutoFit(true);
  $("found-name").textContent=best.name+"駅";
  $("found-detail").textContent=
    `全員の合計 ${fmt(best.sum)}分 ／ 平均 ${fmt(best.mean)}分 ／ 最長 ${fmt(best.max)}分`;
  $("found").classList.remove("hidden");
  $("map-controls").classList.remove("hidden");
  renderResults();
  draw();
  setTimeout(()=>{
    if(resultsShown) return;
    resultsShown=true;
    $("screen-results").classList.remove("hidden");
    $("screen-results").scrollIntoView({behavior:"smooth",block:"start"});
  },2200);
}
$("decide").addEventListener("click",()=>{
  if(!recalc()){
    $("invalid").textContent="駅を2つ以上、サジェストから選んで入力してください。";
    return;
  }
  $("screen-input").classList.add("hidden");
  $("screen-map").classList.remove("hidden");
  resize();
  startAnimation();
  $("screen-map").scrollIntoView({behavior:"smooth",block:"start"});
});
$("replay").addEventListener("click",()=>{ if(results) startAnimation(); });
$("back").addEventListener("click",()=>{
  playing=false;
  $("screen-map").classList.add("hidden");
  $("screen-results").classList.add("hidden");
  $("screen-input").classList.remove("hidden");
  $("screen-input").scrollIntoView({behavior:"smooth",block:"start"});
});

// ---------- その他UI ----------
$("add").addEventListener("click",()=>{ inputs.push(""); renderInputs(); });
$("preset").addEventListener("click",()=>{ inputs=[...PRESET]; renderInputs(); validateInputs(); });
$("clear").addEventListener("click",()=>{ inputs=["",""]; renderInputs(); validateInputs(); });
$("penalty").addEventListener("input",e=>{ $("penalty-label").textContent=e.target.value+"分"; });
window.addEventListener("resize",()=>{ resize(); draw(); });
function resize(){
  const w=canvas.parentElement.clientWidth;
  const h=Math.max(420,Math.min(680,w*0.72));
  const dpr=window.devicePixelRatio||1;
  canvas.width=Math.round(w*dpr); canvas.height=Math.round(h*dpr);
  canvas.style.height=h+"px";
  ctx.setTransform(dpr,0,0,dpr,0,0);
  viewW=w; viewH=h;
}
// 手動操作：ドラッグで移動、ホイール／ピンチで拡縮、クリックで駅選択
const pointers=new Map();
let dragMoved=0, pinchDist=0;
canvas.addEventListener("pointerdown",ev=>{
  canvas.setPointerCapture(ev.pointerId);
  pointers.set(ev.pointerId,{x:ev.offsetX,y:ev.offsetY});
  dragMoved=0;
  if(pointers.size===2){
    const [a,b]=[...pointers.values()];
    pinchDist=Math.hypot(a.x-b.x,a.y-b.y);
  }
});
canvas.addEventListener("pointermove",ev=>{
  if(!pointers.has(ev.pointerId)) return;
  const prev=pointers.get(ev.pointerId);
  const dx=ev.offsetX-prev.x, dy=ev.offsetY-prev.y;
  pointers.set(ev.pointerId,{x:ev.offsetX,y:ev.offsetY});
  dragMoved+=Math.abs(dx)+Math.abs(dy);
  if(pointers.size===1){
    if(dragMoved>3) setAutoFit(false);
    camera.cx-=dx/camera.s; camera.cy+=dy/camera.s;
    draw();
  }else if(pointers.size===2){
    const [a,b]=[...pointers.values()];
    const d=Math.hypot(a.x-b.x,a.y-b.y);
    if(pinchDist>0) zoomAt((a.x+b.x)/2,(a.y+b.y)/2,d/pinchDist);
    pinchDist=d;
  }
});
function endPointer(ev){
  const wasClick = pointers.size===1 && dragMoved<=5;
  pointers.delete(ev.pointerId);
  if(wasClick){
    let best=null,bd=1e9;
    for(const st of stations.values()){
      const d=(px(st)-ev.offsetX)**2+(py(st)-ev.offsetY)**2;
      if(d<bd){bd=d;best=st.name;}
    }
    if(best && bd<900){ selected=best; renderResults(); draw(); }
  }
}
canvas.addEventListener("pointerup",endPointer);
canvas.addEventListener("pointercancel",endPointer);
canvas.addEventListener("wheel",ev=>{
  ev.preventDefault();
  zoomAt(ev.offsetX,ev.offsetY,Math.exp(-ev.deltaY*0.0012));
},{passive:false});

// URLパラメータ
const qs=new URLSearchParams(location.search).get("s");
if(qs) inputs=qs.split(",").map(s=>s.trim()).filter(Boolean);
renderInputs(); validateInputs();
if(typeof DATA_INFO!=="undefined"){
  $("coverage").textContent=`対象は一都三県（東京・神奈川・埼玉・千葉）の全駅（${DATA_INFO.stations}駅・${DATA_INFO.lines}路線）です。所要時間は距離と路線種別からの概算値＋乗換ペナルティで、実際の時刻表とは数分ずれることがあります。駅名を入力すると候補が表示されます。`;
  $("source").textContent=DATA_INFO.source;
}
