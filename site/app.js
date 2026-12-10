"use strict";
(()=>{
const API_HOST="https://18-140-17-186.sslip.io:8788";
const KEY="wxlh_k", PREF="wxlh_pref";
const $=id=>document.getElementById(id);
const esc=s=>String(s==null?"":s).replace(/[&<>"']/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&#39;"}[c]));
const N=v=>{const n=Number(v);return Number.isFinite(n)?n:null};
const f=(v,d=4)=>{const n=N(v);return n==null?"—":n.toFixed(d)};
const sg=(v,d=4)=>{const n=N(v);return n==null?"—":(n>0?"+":"")+n.toFixed(d)};
const cls=v=>{const n=N(v);return n==null||n===0?"":n>0?"pos":"neg"};
const pct=(v,d=1)=>{const n=N(v);return n==null?"—":(n*100).toFixed(d)+"%"};
const hm=t=>{const m=String(t||"").match(/(\d{2}-\d{2}) (\d{2}:\d{2})(:\d{2})?/);return m?m[1]+" "+m[2]:esc(t||"")};
const safeUrl=u=>/^https:\/\/(solscan\.io|dexscreener\.com|www\.dexscreener\.com|pump\.fun)\//.test(String(u||""))?String(u):"";
// ---- auth: access code from #k=... (fragment is never sent to any server) or localStorage
(function(){const m=location.hash.match(/[#&]k=([A-Za-z0-9_\-]{16,128})/);if(m){localStorage.setItem(KEY,m[1]);history.replaceState(null,"",location.pathname+location.search)}})();
localStorage.removeItem(KEY);let tok="open"; // notoken: no access code any more
const pref=Object.assign({poll:15,tab:"live"},JSON.parse(localStorage.getItem(PREF)||"{}"));
if(!["live","sim","perp","night","pred"].includes(pref.tab))pref.tab="live";
const savePref=()=>localStorage.setItem(PREF,JSON.stringify(pref));
const base=()=>API_HOST;
async function api(path,opt){
  const ctl=new AbortController();const to=setTimeout(()=>ctl.abort(),opt&&opt.timeout||20000);
  try{const r=await fetch(base()+"/"+path,Object.assign({cache:"no-store",mode:"cors",credentials:"omit",signal:ctl.signal},opt||{}));
    if(r.status===404)throw new Error("接口不存在");
    const j=await r.json().catch(()=>({ok:false,msg:"返回格式错误"}));j._status=r.status;return j;}
  finally{clearTimeout(to)}
}
async function postSwitch(body){
  return api("api/switch",{method:"POST",headers:{"Content-Type":"application/json","X-Wxlh-Switch":"1"},body:JSON.stringify(body),timeout:70000});
}
// ---- UI helpers
function gauge(pct,label,tone){
  const p=(pct==null||pct==="")?null:N(pct);
  const v=p==null?0:Math.max(0,Math.min(p,100));
  const C=2*Math.PI*54,off=C*(1-v/100);
  const col=tone==="neg"?"#ff6b6b":tone==="pos"?"#3ee0a0":"#6cb0ff";
  const txt=p==null?"—":Math.round(p)+"%";
  return `<div class="gauge ${tone||""}"><svg viewBox="0 0 128 128" aria-hidden="true"><circle cx="64" cy="64" r="54" fill="none" stroke="rgba(255,255,255,.08)" stroke-width="10"/><circle cx="64" cy="64" r="54" fill="none" stroke="${col}" stroke-width="10" stroke-linecap="round" transform="rotate(-90 64 64)" stroke-dasharray="${C.toFixed(2)}" stroke-dashoffset="${off.toFixed(2)}"/></svg><div class="mid"><div class="pct num">${txt}</div><div class="gl">${esc(label)}</div></div></div>`;
}
let toastT;function toast(t,k){const e=$("toast");e.textContent=t;e.className="toast on "+(k||"");clearTimeout(toastT);toastT=setTimeout(()=>e.className="toast",3200)}
function sheet(html,onMount){$("sheetBody").innerHTML=html;$("mask").classList.add("on");$("sheet").classList.add("on");$("sheet").scrollTop=0;if(onMount)onMount($("sheetBody"))}
function closeSheet(){$("mask").classList.remove("on");$("sheet").classList.remove("on")}
$("mask").onclick=closeSheet;
(function(){let y0=null;const s=$("sheet");s.addEventListener("touchstart",e=>{y0=s.scrollTop<=0?e.touches[0].clientY:null},{passive:true});s.addEventListener("touchend",e=>{if(y0!=null&&e.changedTouches[0].clientY-y0>90)closeSheet();y0=null},{passive:true})})();
function confirmSheet({title,body,okText="确认",danger=false,pin=false,typed=null}){
  return new Promise(res=>{
    sheet(`<h2>${esc(title)}</h2><div class="note" style="font-size:14px;color:#ddd">${body}</div>
      ${pin?`<div class="pin"><input id="cPin" type="password" inputmode="numeric" pattern="[0-9]*" autocomplete="off" maxlength="6" placeholder="••••••"></div><div class="note" style="text-align:center">输入 6 位开关密码（PIN）</div>`:""}
      ${typed?`<input class="search" id="cTyped" style="margin-top:12px" placeholder="请输入「${esc(typed)}」确认" autocomplete="off">`:""}
      <div class="btns"><button class="btn" id="cNo">取消</button><button class="btn ${danger?"dng":"pri"}" id="cOk">${esc(okText)}</button></div>`,
    b=>{const ok=b.querySelector("#cOk");const p=b.querySelector("#cPin");const ty=b.querySelector("#cTyped");
      const chk=()=>{ok.disabled=(p&&!/^\d{6}$/.test(p.value))||(ty&&ty.value.trim()!==typed)};chk();
      if(p){p.addEventListener("input",chk);setTimeout(()=>p.focus(),250)} if(ty)ty.addEventListener("input",chk);
      b.querySelector("#cNo").onclick=()=>{closeSheet();res(null)};
      ok.onclick=()=>{const v=p?p.value:true;closeSheet();res(v)}; });
  });
}
function detailSheet(title,obj,extra){
  const rows=Object.entries(obj||{}).filter(([k,v])=>v!==""&&v!=null&&typeof v!=="object").map(([k,v])=>{
    const u=safeUrl(v);return `<dt>${esc(k)}</dt><dd>${u?`<a href="${esc(u)}" target="_blank" rel="noopener noreferrer" style="color:var(--cyan)">打开链接 ↗</a>`:esc(v)}</dd>`}).join("");
  sheet(`<h2>${esc(title)}</h2>${extra||""}<dl class="dl">${rows||'<dd class="mut">无更多字段</dd>'}</dl><div class="btns"><button class="btn" id="dClose">关闭</button></div>`,b=>b.querySelector("#dClose").onclick=closeSheet);
}
function spark(arr,h=120){
  const v=(arr||[]).map(N).filter(x=>x!=null);if(v.length<2)return `<div class="empty">数据不足，暂无曲线</div>`;
  const w=320,mn=Math.min(0,...v),mx=Math.max(0,...v),rg=(mx-mn)||1,X=i=>i*w/(v.length-1),Y=x=>h-6-(x-mn)/rg*(h-12);
  const pts=v.map((x,i)=>X(i).toFixed(1)+","+Y(x).toFixed(1)).join(" ");const up=v[v.length-1]>=0,c=up?"#30d158":"#ff453a";
  return `<svg class="spark" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none"><defs><linearGradient id="sg${up?1:0}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${c}" stop-opacity=".35"/><stop offset="1" stop-color="${c}" stop-opacity="0"/></linearGradient></defs>
  <line x1="0" x2="${w}" y1="${Y(0)}" y2="${Y(0)}" stroke="#3a3a3c" stroke-dasharray="3 4"/>
  <polygon points="0,${Y(0)} ${pts} ${w},${Y(0)}" fill="url(#sg${up?1:0})"/><polyline points="${pts}" fill="none" stroke="${c}" stroke-width="2" vector-effect="non-scaling-stroke"/></svg>`;
}
window.UI={esc,sheet:(...a)=>sheet(...a),closeSheet:()=>closeSheet(),toast:(...a)=>toast(...a),detailSheet:(...a)=>detailSheet(...a),confirmSheet:(...a)=>confirmSheet(...a),skel:n=>skel(n)};
const skel=n=>Array.from({length:n},()=>'<div class="card"><div class="sk" style="width:40%"></div><div class="sk"></div><div class="sk" style="width:70%"></div></div>').join("");
// ---- state
const S={tab:pref.tab,seg:{live:"ov",sim:"ov"},nl:null,live:null,liveFull:null,sim:null,snap:null,params:{},toggles:{},filter:{live:"all",sim:"all"},book:"period",pSearch:"",edits:{},busy:false,err:null,last:0};
const app=$("app");
// ---- header
function header(){
  const t={live:"实盘",sim:"模拟盘",perp:"合约模拟",night:"夜盘终端",pred:"币价预测"}[S.tab];
  $("hTitle").innerHTML=`${t}<small>${S.err?'<span class="neg">'+esc(S.err)+'</span>':["pred","perp","night"].includes(S.tab)?({pred:"每小时自动生成与对账",perp:"纸面合约 · 不下真实订单",night:"打新策略 N · 只跑模拟"})[S.tab]:S.last?"更新于 "+new Date(S.last).toLocaleTimeString("zh-CN",{hour12:false})+" · 每 "+pref.poll+" 秒":"连接中…"}</small>`;
  let b=["n","—"];
  if(S.tab==="live"&&S.live){const s=S.live.switch||{};b=s.state==="running"?["g","运行中"]:s.state==="pausing"?["y","暂停中"]:s.state==="paused"||s.state==="stopped"?["r","已停止"]:["n",s.stateCn||"未知"];if(s.entriesOff&&s.state==="running")b=["y","新开仓关"]}
  else if(S.tab==="sim"&&S.sim){const s=S.sim.simSwitch||{};b=s.state==="archived"?["n","已归档"]:s.state==="running"?(S.sim.paused?["y","运行·暂停开仓"]:["g","运行中"]):["r",s.stateCn||"已停"]}
  else if(["pred","perp","night"].includes(S.tab))b=["g","在线"];
  $("hBadge").className="badge "+b[0];$("hBadge").innerHTML="<i></i>"+esc(b[1]);
  document.querySelectorAll(".tab").forEach(x=>x.classList.toggle("on",x.dataset.t===S.tab));
}
// ---- data loading
async function load(force){
  if(!tok)return;
  if(S.busy&&!force)return;S.busy=true;$("btnRefresh").classList.add("spin");
  try{
    if(S.tab==="live"){
      const seg=S.seg.live;
      const jobs=[api("api/pulse.json?m=live").then(j=>S.live=j)];
      if(seg==="nl")jobs.push(api("api/night-live.json").then(j=>S.nl=j));
      if(seg!=="ov"||!S.liveFull||force||Date.now()-(S.liveFullAt||0)>30000)jobs.push(api("api/live.json").then(j=>{S.liveFull=j.live;S.liveFullAt=Date.now()}));
      if(seg==="pa"&&(!S.params.live||force))jobs.push(api("api/params.json?m=live").then(j=>S.params.live=j));
      if(seg==="tg"&&(!S.toggles.live||force))jobs.push(api("api/toggles.json?m=live").then(j=>S.toggles.live=j));
      await Promise.all(jobs);
    }else if(S.tab==="sim"){
      const seg=S.seg.sim;
      const jobs=[api("api/pulse.json?m=sim").then(j=>S.sim=j)];
      if(seg==="tr"&&(!S.snap||force||Date.now()-(S.snapAt||0)>30000))jobs.push(api("api.json?run=current").then(j=>{S.snap=j;S.snapAt=Date.now()}));
      if(seg==="pa"&&(!S.params.sim||force))jobs.push(api("api/params.json?m=sim").then(j=>S.params.sim=j));
      if(seg==="tg"&&(!S.toggles.sim||force))jobs.push(api("api/toggles.json?m=sim").then(j=>S.toggles.sim=j));
      await Promise.all(jobs);
    }
    S.err=null;S.last=Date.now();
  }catch(e){S.err=e.name==="AbortError"?"服务器响应超时":(e.message||"网络错误").slice(0,40)}
  finally{S.busy=false;$("btnRefresh").classList.remove("spin")}
  render();
}
// ---- renderers
function segBar(mode,items){return `<div class="seg">${items.map(([k,t])=>`<button data-seg="${mode}:${k}" class="${S.seg[mode]===k?"on":""}">${t}</button>`).join("")}</div>`}
function pipeline(p){
  const steps=[["scan","扫描"],["safety","安全"],["news","消息"],["risk","风控"],["exec","执行"]];
  return `<div class="card"><h3>决策流水线<span class="sp"></span><span class="sub">点格子看详情</span></h3><div class="pipe">${steps.map(([k,n])=>{const x=(p||{})[k]||{};
    const v=k==="safety"?x.verdictCn:k==="risk"?(x.blocked?"禁止":"放行"):k==="news"?(x.fng!=null?"恐贪 "+x.fng:x.result):x.result;
    const c=k==="safety"?(x.verdict==="pass"?"ok":x.verdict==="fail"?"bad":x.verdict?"wn":""):k==="risk"?(x.blocked?"bad":"ok"):"";
    return `<div class="step ${c}" data-pipe="${k}"><div class="n">${n}</div><div class="v">${esc(v||"—")}</div><div class="n" style="font-size:10px">${esc(x.symbol||"")}</div></div>`}).join("")}</div></div>`;
}
function streamRows(list,mode){
  const fl=S.filter[mode];
  const kind=e=>{const k=String(e.k||"").toUpperCase();return k==="BUY"||k==="ENTRY"?"buy":k==="SELL"||k==="EXIT"?"sell":k==="SAFE"?"safe":k==="SIG"||k==="SIGNAL"?"sig":"other"};
  let L=(list||[]).map((e,i)=>Object.assign({_i:i,_k:kind(e)},e));
  if(fl==="buy")L=L.filter(e=>e._k==="buy");else if(fl==="sell")L=L.filter(e=>e._k==="sell");else if(fl==="safe")L=L.filter(e=>e._k==="safe");else if(fl==="loss")L=L.filter(e=>N(e.pnl)<0);else if(fl==="win")L=L.filter(e=>N(e.pnl)>0);
  const chips=[["all","全部"],["buy","买入"],["sell","卖出"],["safe","安全检查"],["win","盈利"],["loss","亏损"]].map(([k,t])=>`<button class="chip ${fl===k?"on":""}" data-filter="${mode}:${k}">${t}</button>`).join("");
  const lbl={buy:"买",sell:"卖",safe:"检",sig:"信",other:"·"};
  return `<div class="chips">${chips}</div><div class="list">${L.length?L.map(e=>`<div class="row tap" data-stream="${mode}:${e._i}"><div class="ic ${e._k==="other"?"warn":e._k}">${lbl[e._k]}</div><div class="mid"><b>${esc(e.sym||e.k||"—")}</b><span>${esc(e.txt||"")}</span></div><div class="end">${e.pnl!=null?`<b class="${cls(e.pnl)} num">${sg(e.pnl)}</b>`:""}<span>${hm(e.t)}</span></div></div>`).join(""):'<div class="empty">没有符合条件的记录</div>'}</div>`;
}
function renderNL(){
  const d=S.nl;if(!d)return skel(3);
  const st=d.status||{},c=d.config||{},run=!!d.running,ar=!!d.armed,sg=v=>{const n=N(v);return n==null?"—":(n>0?"+":"")+n.toFixed(4)};
  const tone=run&&ar?"g":ar?"y":"r",label=run&&ar?"运行中（已授权）":ar?"已授权·程序未运行":run?"运行中·未授权（只管理持仓）":"未开启";
  const tr=st.trial||{},nt=st.night||{},bal=N(st.balanceSol);
  let o=`<div class="alert ${ar?"y":"b"}">夜盘实盘 = 夜盘模拟的买卖规则 + 真钱执行。与上面的旧实盘（狙击规则）完全分开，两套不会同时跑。${ar?"":"<b>目前没有开启，也没有资金。</b>"}</div>`;
  o+=`<div class="card"><h3>状态<span class="sp"></span><span class="badge ${tone}">${label}</span></h3><div class="grid">
    <div class="kv"><span>夜盘信号源</span><b>${d.nightPaper==="active"?"运行中":"未运行"}</b></div>
    <div class="kv"><span>钱包余额</span><b class="num">${bal==null?"程序未运行":bal.toFixed(5)+" SOL"}</b></div>
    <div class="kv"><span>当前时段</span><b>${st.inWindow==null?"—":st.inWindow?"可开仓 21:00–09:00":"窗口外（不开新仓）"}</b></div>
    <div class="kv"><span>下一笔本金</span><b class="num">${st.nextStakeSol!=null?st.nextStakeSol+" SOL":"—"}</b></div></div>
    ${(st.blockers||[]).length?`<div class="note" style="margin-top:8px">当前不开仓原因：${esc(st.blockers.join("；"))}</div>`:""}
    <div class="btns" style="margin-top:10px"><button class="btn dng" id="nlOff" ${ar||run?"":"disabled"}>暂停夜盘实盘（PIN）</button><button class="btn ok" id="nlOn" ${ar&&run?"disabled":""}>开启夜盘实盘（PIN）</button></div></div>`;
  o+=`<div class="card"><h3>安全上限</h3><div class="grid">
    <div class="kv"><span>每笔</span><b class="num">${esc(c.sizeSol)} SOL（分${esc(c.splitEntries)}笔）</b></div>
    <div class="kv"><span>最多持仓</span><b class="num">${esc(c.maxOpen)}</b></div>
    <div class="kv"><span>今晚已实现 / 上限</span><b class="num ${cls(nt.realizedSol)}">${sg(nt.realizedSol)} / -${esc(c.nightLossCapSol)}</b></div>
    <div class="kv"><span>累计已实现 / 上限</span><b class="num ${cls(tr.realizedSol)}">${sg(tr.realizedSol)} / -${esc(c.totalLossCapSol)}</b></div>
    <div class="kv"><span>试运行进度</span><b class="num">${esc(tr.closed??0)} / ${esc(c.trialTrades)} 笔</b></div>
    <div class="kv"><span>连亏</span><b class="num">${esc(st.consecLosses??0)}（≥2 笔减半）</b></div></div></div>`;
  const op=st.open||[];
  o+=`<div class="card"><h3>当前持仓<span class="sp"></span><span class="sub">${op.length} / ${esc(c.maxOpen)}</span></h3>${op.length?`<table class="tbl"><tr><th>币</th><th>倍数</th><th>峰值</th><th>成本</th><th>状态</th></tr>${op.map(p=>`<tr><td>${esc(p.sym)}</td><td class="${p.x>=1?"pos":"neg"}">${(+p.x).toFixed(2)}x</td><td>${(+p.peakX).toFixed(2)}x</td><td>${esc(p.costSol)}</td><td>${p.tp2?"TP2已出":p.tp1?"TP1已出":"持有"}</td></tr>`).join("")}</table>`:'<div class="note">没有持仓</div>'}</div>`;
  const pm=d.postmortems||[];
  o+=`<div class="card"><h3>每笔复盘<span class="sp"></span><span class="sub">自动生成</span></h3>${pm.length?pm.map(p=>`<div class="row" style="display:block;padding:8px 0;border-top:1px solid rgba(255,255,255,.06)"><b>${esc(p.sym)}</b> <span class="${cls(p.pnlSol)}">${sg(p.pnlSol)} SOL（${esc(p.pnlPct)}%）</span> <span class="note">· ${esc(p.exitKind)} · ${esc(p.holdMin)} 分 · 峰值 ${esc(p.peakX)}x${p.dry?" · 演练":""}</span><div class="note">费用 ${esc(p.costs&&p.costs.networkAndPrioritySol)} SOL · 租金净 ${esc(p.costs&&p.costs.ataRentNetSol)} · 入场滑点 ${esc(p.costs&&p.costs.entrySlipPct)}% · 出场滑点 ${esc(p.costs&&p.costs.exitSlipPct)}%</div>${(p.lessons||[]).map(x=>`<div class="note">· ${esc(x)}</div>`).join("")}</div>`).join(""):'<div class="note">还没有成交</div>'}</div>`;
  const dv=c._deviations||[];
  o+=`<div class="card"><h3>规则与偏离</h3><div class="note">原始参数：${esc(c._original_params||"")}</div><div class="note" style="margin-top:6px">相对夜盘模拟的改动（已全部列出）：</div>${dv.map(x=>`<div class="note">· ${esc(x)}</div>`).join("")}</div>`;
  o+=`<div class="card"><h3>开启前需要</h3><div class="note">1) 往钱包 ${esc(d.wallet||"")} 充值，建议 ${esc((d.fund||{}).recommendedSol)} SOL（最少 ${esc((d.fund||{}).minSol)}）。${esc((d.fund||{}).why||"")}<br>2) 夜盘模拟必须在运行（信号来源）。<br>3) 点上面“开启夜盘实盘”并输入 PIN。试运行 ${esc(c.trialTrades)} 笔后自动停止，需你重新批准。</div></div>`;
  return o;
}
function renderLive(){
  const d=S.live,full=S.liveFull||{};if(!d)return skel(3);
  const sw=d.switch||{},h=d.hero||{},seg=S.seg.live;
  let o=segBar("live",[["ov","概览"],["tr","交易"],["pa","参数"],["tg","开关"],["nl","夜盘实盘"]]);
  if(seg==="nl")return o+renderNL();
  if(seg==="ov"){
    const net=N(h.netSol),usd=N(h.solUsd),_wt=(N(h.wins)||0)+(N(h.losses)||0),wrN=_wt?((N(h.wins)||0)/_wt*100):null,wr=wrN==null?"—":wrN.toFixed(0)+"%";
    if(sw.lockedSec)o+=`<div class="alert r">${ic("lock")} PIN 输错次数过多，锁定 ${Math.ceil(sw.lockedSec/60)} 分钟</div>`;
    if(!sw.handlerInstalled)o+=`<div class="alert r">开关服务未安装，按钮暂不可用</div>`;
    o+=`<div class="card hero hero-g"><div class="hero-row"><div class="hero-copy"><div class="sub">钱包余额（真实资金）</div><div class="big num">${f(h.balanceSol,4)} <span style="font-size:15px;color:var(--mut)">SOL</span></div>
      <div class="sub num">${usd&&N(h.balanceSol)!=null?"≈ $"+(h.balanceSol*usd).toFixed(2)+" · ":""}起始 ${f(h.startBalanceSol,4)} SOL</div></div>${gauge(wrN,"胜率",N(net)<0?"neg":N(net)>0?"pos":"")}</div>
      <div class="grid"><div class="kv"><span>累计净盈亏</span><b class="${cls(net)} num">${sg(net)}</b></div><div class="kv"><span>胜 / 负</span><b class="num">${h.wins||0} / ${h.losses||0}</b></div><div class="kv"><span>胜率</span><b class="num">${wr}</b></div>
      <div class="kv"><span>持仓</span><b class="num">${h.open||0} / ${h.maxOpen||"—"}</b></div><div class="kv"><span>每笔</span><b class="num">${f(h.sizeSol,3)}</b></div><div class="kv"><span>SOL 价格</span><b class="num">${usd?"$"+usd.toFixed(2):"—"}</b></div></div></div>`;
    {const ms=d.master||{},ul=ms.units||[];const mb=ms.state==="running"?"g":ms.state==="partial"?"y":"r";
    o+=`<div class="card"><h3>总开关<span class="sp"></span><span class="badge ${mb}"><i></i>${esc(ms.stateCn||"—")}</span></h3>
      <div class="note">一键停止/启动全部量化程序（模拟盘、夜盘、数据源、仓位统计）。实盘不受控制，保持${ms.live==="active"?"运行":"停止"}。停止不会删除任何数据和记录。</div>
      <div class="chips" style="margin-top:8px">${ul.map(u=>`<span class="chip ${u.state==="active"?"on":""}">${u.state==="active"?"●":"○"} ${esc(u.name)}</span>`).join("")}</div>
      <div class="btns"><button class="btn dng" id="mstOff" ${ms.state==="stopped"||!ms.handlerInstalled?"disabled":""}>全部停止（PIN）</button><button class="btn ok" id="mstOn" ${ms.state==="running"||!ms.handlerInstalled?"disabled":""}>全部启动（PIN）</button></div></div>`;}
    o+=`<div class="card"><h3>实盘开关<span class="sp"></span><span class="badge ${sw.state==="running"&&!sw.entriesOff?"g":sw.state==="running"||sw.state==="pausing"?"y":"r"}"><i></i>${esc(sw.stateCn||"—")}</span></h3>
      <div class="note">开仓授权 ${sw.armed?"已开启":"未开启"} · 实盘程序 ${sw.daemonRunning?"运行":"停止"} · 新开仓 ${sw.entriesOff?'<span class="warn">已关闭</span>':"开启"} · 持仓 ${sw.openPositions||0} 个${sw.openPositions?"（暂停后仍按止盈止损卖出）":""}${sw.pendingStop?" · 清仓后自动停止":""}</div>
      <div class="btns"><button class="btn dng" id="lvOff" title="需要 PIN" ${sw.state==="paused"||sw.state==="stopped"||!sw.handlerInstalled?"disabled":""}>暂停实盘（PIN）</button><button class="btn ok" id="lvOn" ${(sw.state==="running"&&!sw.entriesOff)||sw.lockedSec>0||!sw.handlerInstalled?"disabled":""}>开启实盘（PIN）</button></div>
      ${(sw.log||[]).length?`<div class="note mono" style="margin-top:10px">${(sw.log||[]).slice(0,3).map(esc).join("<br>")}</div>`:""}</div>`;
    const ps=full.openPositions||[];
    o+=`<div class="card"><h3>当前持仓<span class="sp"></span><span class="sub">${ps.length} 个</span></h3><div class="list">${ps.length?ps.map((p,i)=>{const r=N(p.midReturnPct);return `<div class="row tap" data-pos="${i}"><div class="ic buy">${esc(String(p.symbol||"?").slice(0,3))}</div><div class="mid"><b>${esc(p.symbol)}</b><span>开仓 ${hm(p.openedAtIct)} · 成本 ${f(p.costSol,4)} SOL</span></div><div class="end"><b class="${cls(r)} num">${r==null?"—":(r>0?"+":"")+r.toFixed(1)+"%"}</b><span>中间价</span></div>${ic("chevron-right","chev")}</div>`}).join(""):'<div class="empty">空仓</div>'}</div></div>`;
    o+=`<div class="card"><h3>权益曲线<span class="sp"></span><span class="sub">每笔已实现盈亏累计（SOL）</span></h3>${spark(d.equity)}</div>`;
    o+=pipeline(d.pipeline);
    const sm=full.summary||{};
    o+=`<div class="card"><h3>执行统计</h3><div class="grid"><div class="kv"><span>买入成交</span><b class="num">${sm.buysLanded??"—"}</b></div><div class="kv"><span>发送失败</span><b class="num">${sm.sendFailures??"—"}</b></div><div class="kv"><span>已平仓</span><b class="num">${sm.closed??"—"}</b></div><div class="kv"><span>网络费</span><b class="num">${f(sm.networkFeesSol,4)}</b></div><div class="kv"><span>优先费</span><b class="num">${f(sm.priorityFeesSol,4)}</b></div><div class="kv"><span>近期中止</span><b class="num">${sm.abortedRecent??"—"}</b></div></div></div>`;
    o+=`<div class="card"><h3>最新动态<span class="sp"></span><button class="more" data-seg="live:tr">全部 ›</button></h3>${streamRows((d.stream||[]).slice(0,6),"live")}</div>`;
  }else if(seg==="tr"){
    o+=`<div class="card"><h3>决策与成交流</h3>${streamRows(d.stream,"live")}</div>`;
    const ev=full.events||[];
    o+=`<div class="card"><h3>链上成交记录<span class="sp"></span><span class="sub">${ev.length} 条</span></h3><div class="list">${ev.length?ev.map((e,i)=>`<div class="row tap" data-ev="${i}"><div class="ic ${e.event==="entry"?"buy":/fail/.test(e.event)?"warn":"sell"}">${e.event==="entry"?"买":/fail/.test(e.event)?"败":"卖"}</div><div class="mid"><b>${esc(e.symbol||"—")}</b><span>${esc(e.reason||e.event||"")}</span></div><div class="end">${e.pnl_sol_net?`<b class="${cls(e.pnl_sol_net)} num">${sg(e.pnl_sol_net)}</b>`:e.size_sol?`<b class="num">${f(e.size_sol,3)}</b>`:""}<span>${hm(e.ts_ict)}</span></div></div>`).join(""):'<div class="empty">暂无</div>'}</div></div>`;
    const pm=full.postmortems||[];
    o+=`<div class="card"><h3>实盘复盘<span class="sp"></span><span class="sub">${pm.length} 笔</span></h3><div class="list">${pm.length?pm.map((p,i)=>`<div class="row tap" data-pm="${i}"><div class="ic ${N(p.pnlSol)>0?"buy":"sell"}">${N(p.pnlSol)>0?"盈":"亏"}</div><div class="mid"><b>${esc(p.symbol)} · ${esc(p.exitReasonZh||p.exitReason||"")}</b><span>${esc(p.analysis||"")}</span></div><div class="end"><b class="${cls(p.pnlSol)} num">${sg(p.pnlSol)}</b><span>${hm(p.tsIct)}</span></div></div>`).join(""):'<div class="empty">暂无</div>'}</div></div>`;
    const at=full.attempts||[];
    o+=`<div class="card"><h3>最近尝试（守护进程日志）</h3><div class="note mono">${at.slice(0,25).map(a=>`<div style="padding:3px 0;border-bottom:.5px solid var(--line)">${esc(hm(a.tsIct))} ${esc(a.msg)}</div>`).join("")||"暂无"}</div></div>`;
  }else if(seg==="pa")o+=renderParams("live");
  else if(seg==="tg")o+=renderToggles("live");
  return o;
}
function renderArchived(d){
  const a=d.archived||{},bk=a.books||{},ids=Object.keys(bk).sort(),sg=v=>{const n=N(v);return n==null?"—":(n>0?"+":"")+n.toFixed(3)};
  let o=`<div class="alert b">模拟盘已于 ${esc(a.archivedAtIct||"")} 归档并停止（数据已压缩备份，没有删除）。夜盘继续运行。</div>`;
  o+=`<div class="card"><h3>历史合计<span class="sp"></span><span class="sub">${esc(a.rangeFrom||"")} → ${esc(a.rangeTo||"")}</span></h3><div class="grid">
    <div class="kv"><span>平仓笔数</span><b class="num">${esc(a.closedTrades??"—")}</b></div>
    <div class="kv"><span>候选记录</span><b class="num">${esc(a.candidateRows??"—")}</b></div>
    <div class="kv"><span>最后一期净盈亏</span><b class="num ${cls(a.finalNetSol)}">${sg(a.finalNetSol)} SOL</b></div></div></div>`;
  o+=`<div class="card"><h3>各账本最终结果</h3><table class="tbl"><tr><th>账本</th><th>平仓</th><th>胜</th><th>净盈亏 SOL</th></tr>${ids.map(k=>{const b=bk[k]||{};return `<tr><td>${esc(k)}</td><td>${esc(b.closedTrades??"—")}</td><td>${esc(b.wins??"—")}</td><td class="${cls(b.netPnlSol)}">${sg(b.netPnlSol)}</td></tr>`}).join("")}</table>
    <div class="note" style="margin-top:8px">${esc(a.note||"")}</div></div>`;
  o+=`<div class="card"><div class="note">备份位置：${esc(a.archiveNote||"")}。要看历史明细需要先从备份还原；新的纸面测试请看夜盘。</div></div>`;
  return o;
}
function renderSim(){
  const d=S.sim;if(!d)return skel(3);
  if(d.archived)return renderArchived(d);
  const ss=d.simSwitch||{},h=d.hero||{},seg=S.seg.sim;
  let o=segBar("sim",[["ov","概览"],["bk","账本"],["tr","交易"],["pa","参数"],["tg","开关"]]);
  if(seg==="ov"){
    const br=d.breaker||{},risk=(d.pipeline||{}).risk||{},bl=((((d.v2||{}).A||{}).breaker)||{}).level;
    o+=`<div class="alert b">模拟盘只用纸面资金，不会发送任何交易。</div>`;
    if(risk.blocked)o+=`<div class="alert y">${ic("triangle-alert")} ${esc(risk.result||"暂停开仓")}</div>`;
    const _wt=(N(h.wins)||0)+(N(h.losses)||0),wrN=_wt?((N(h.wins)||0)/_wt*100):null;
    o+=`<div class="card hero hero-g"><div class="hero-row"><div class="hero-copy"><div class="sub">主模拟盘 A 权益（虚拟本金 ${f(h.capitalSol,2)} SOL）</div><div class="big num">${f(h.balanceSol,4)} <span style="font-size:15px;color:var(--mut)">SOL</span></div>
      <div class="sub num">本周期自 ${esc(ss.periodStartIct||"—")}</div></div>${gauge(wrN,"胜率",N(h.netSol)<0?"neg":N(h.netSol)>0?"pos":"")}</div>
      <div class="grid"><div class="kv"><span>净盈亏</span><b class="${cls(h.netSol)} num">${sg(h.netSol)}</b></div><div class="kv"><span>今日</span><b class="${cls(h.todaySol)} num">${sg(h.todaySol)}</b></div><div class="kv"><span>胜 / 负</span><b class="num">${h.wins||0} / ${h.losses||0}</b></div>
      <div class="kv"><span>持仓</span><b class="num">${h.open||0}</b></div><div class="kv"><span>数据异常</span><b class="num">${h.dataErrors||0}</b></div><div class="kv"><span>熔断</span><b class="${bl&&bl!=="ok"&&bl!=="none"?"neg":br.tripped?"neg":""}">${({warn:"预警",pause:"暂停",hard:"硬熔断"})[bl]||(br.tripped?"已触发":"正常")}</b></div></div></div>`;
    o+=`<div class="card"><h3>模拟盘控制<span class="sp"></span><span class="badge ${ss.state==="running"?"g":"r"}"><i></i>${esc(ss.stateCn||"—")}</span></h3>
      <div class="note">${Object.entries(ss.units||{}).map(([k,v])=>`${esc(k)}：${v==="active"?'<span class="pos">运行</span>':'<span class="neg">'+esc(v)+'</span>'}`).join(" · ")}${ss.liveDepends?"<br>实盘信号依赖模拟盘，停掉模拟盘实盘也不会再开仓。":""}</div>
      <div class="btns"><button class="btn" id="smResume">熔断恢复</button><button class="btn dng" id="smReset">清空重算</button></div>
      <div class="btns" style="margin-top:8px"><button class="btn ghost sm" id="smOff" ${ss.state!=="running"||!ss.handlerInstalled?"disabled":""}>暂停模拟盘</button><button class="btn ghost sm" id="smOn" ${ss.state==="running"||!ss.handlerInstalled?"disabled":""}>启动模拟盘</button></div></div>`;
    o+=`<div class="card"><h3>权益曲线</h3>${spark(d.equity)}</div>`;
    o+=pipeline(d.pipeline);
    const sc=d.safetyCounters||{},va=d.variants||{};
    o+=`<div class="card"><h3>安全检查统计</h3><div class="grid"><div class="kv"><span>已检查</span><b class="num">${sc.checked??"—"}</b></div><div class="kv"><span>通过</span><b class="pos num">${sc.pass??"—"}</b></div><div class="kv"><span>警告</span><b class="warn num">${sc.warn??"—"}</b></div><div class="kv"><span>未通过</span><b class="neg num">${sc.fail??"—"}</b></div><div class="kv"><span>超时/错误</span><b class="num">${sc.errors??"—"}</b></div><div class="kv"><span>限流</span><b class="num">${sc.rug429??"—"}</b></div></div>
      <div class="note" style="margin-top:10px">对照：全部 ${sg(va.pnlAll)} · 跳过未通过 ${sg(va.pnlSkipFail)} · 带熔断 ${sg(va.pnlWithBreaker)} SOL</div></div>`;
    {const t=d.t447||{},q=d.shadowQuantorb||{},qr=d.qoRecent||[],ar=d.af2Recent||[];const BN={CLEAN:"干净",OK:"一般",RISKY:"有风险",DANGER:"危险"};
    o+=`<div class="card"><h3>新增检查（11-20）<span class="sp"></span><span class="badge b">影子 · 只记录不拦截</span></h3>
      <div class="grid"><div class="kv"><span>复查次数（30/60/120/180 秒）</span><b class="num">${t.rechecksFired??"—"}</b></div><div class="kv"><span>链上补流动性</span><b class="num">${t.liqOnchain??"—"}</b></div><div class="kv"><span>早期成交额拦截</span><b class="num">${t.earlyVolRejects??"—"}</b></div>
      <div class="kv"><span>120 秒影子检查</span><b class="num">${t.poolShadowRun??0} / 今日 ${t.poolShadowToday??0}</b></div><div class="kv"><span>持币结构扫描</span><b class="num">${q.checked??0}</b></div><div class="kv"><span>结构危险</span><b class="neg num">${q.danger??0}</b></div></div>
      <div class="note" style="margin-top:10px">早期成交额：${t.earlyVolOn?'<span class="pos">开</span>':'<span class="neg">关</span>'}，前 ${Math.round((t.earlyVolWindowMs||180000)/1000)} 秒成交额 ≥ $${(t.maxEarlyVolUsd||50000).toLocaleString()} 不进（这一条会拦截）。持币结构扫描（QuantOrb 规则）和 6 项防假检查只记录，不影响开仓，用来积累数据判断有没有用。${t.bookNotes&&t.bookNotes.D?"<br>"+esc(t.bookNotes.D):""}</div>
      ${qr.length?`<div class="list" style="margin-top:8px">${qr.slice(0,6).map(r=>`<div class="row"><div class="ic ${r.band==="DANGER"?"sell":r.band==="CLEAN"||r.band==="OK"?"buy":""}">${esc(String(r.score??"?"))}</div><div class="mid"><b>${esc(r.sym||String(r.mint||"").slice(0,6))}</b><span>${esc(BN[r.band]||r.state||r.band||"")} · 卖压冲击 ${r.impact??"—"}% · 新钱包 ${r.virginPct??"—"}% · 转入 ${r.transferPct??"—"}%</span></div><div class="end"><span>${hm(r.tsIct)}</span></div></div>`).join("")}</div>`:""}
      ${ar.length?`<div class="note" style="margin-top:8px">防假检查最近：${ar.slice(0,5).map(r=>esc((r.sym||String(r.mint||"").slice(0,6))+"："+((r.flags||[]).join("、")||"无标记"))).join(" · ")}</div>`:""}</div>`;}
    o+=`<div class="card"><h3>最新动态<span class="sp"></span><button class="more" data-seg="sim:tr">全部 ›</button></h3>${streamRows((d.stream||[]).slice(0,6),"sim")}</div>`;
  }else if(seg==="bk"){
    const bc=d.bookCapital||{},per=S.book==="period"?bc.period:bc.sinceV2,books=(per||{}).books||{};
    const arr=Object.values(books);const best=arr.reduce((a,b)=>N(b.returnPct)>N(a&&a.returnPct)?b:a,null);
    o+=`<div class="chips"><button class="chip ${S.book==="period"?"on":""}" data-book="period">本周期</button><button class="chip ${S.book==="v2"?"on":""}" data-book="v2">自 V2.0 起</button></div>
      <div class="note" style="margin:0 4px 10px">${esc((per||{}).label||"")} · 起点 ${esc((per||{}).startIct||"—")}</div>`;
    o+=arr.map(b=>{const r=N(b.returnPct);return `<div class="card tap row" style="display:block;cursor:pointer" data-bookid="${esc(b.id)}"><h3><span class="ic ${r>=0?"buy":"sell"}" style="width:28px;height:28px">${esc(b.id)}</span>${esc(b.name)}${best&&best.id===b.id?' <span class="badge g">最佳</span>':""}<span class="sp"></span><b class="${cls(r)} num">${r==null?"—":(r>0?"+":"")+r.toFixed(2)+"%"}</b></h3>
      <div class="grid"><div class="kv"><span>权益</span><b class="num">${f(b.balanceSol,4)}</b></div><div class="kv"><span>已实现</span><b class="${cls(b.realizedSol)} num">${sg(b.realizedSol)}</b></div><div class="kv"><span>胜率</span><b class="num">${pct(b.winRate,0)}</b></div><div class="kv"><span>交易</span><b class="num">${b.trades||0}</b></div><div class="kv"><span>最大回撤</span><b class="num">${f(b.maxDrawdownSol,4)}</b></div><div class="kv"><span>持仓</span><b class="num">${b.open||0}</b></div></div></div>`}).join("")||'<div class="card empty">暂无账本数据</div>';
    o+=`<div class="note" style="margin:0 4px">${esc(bc.note||"")}</div>`;
  }else if(seg==="tr"){
    o+=`<div class="card"><h3>决策流</h3>${streamRows(d.stream,"sim")}</div>`;
    const sn=S.snap;
    if(!sn)o+=skel(1);else{
      const op=sn.openPositions||[],ct=sn.closedTrades||[];
      o+=`<div class="card"><h3>模拟持仓<span class="sp"></span><span class="sub">${op.length} 个</span></h3><div class="list">${op.length?op.map((p,i)=>`<div class="row tap" data-sop="${i}"><div class="ic buy">${esc(String(p.symbol||"?").slice(0,3))}</div><div class="mid"><b>${esc(p.symbol)}</b><span>${esc(p.openedAtIct||p.tsIct||"")}</span></div><div class="end"><b class="${cls(p.midReturnPct)} num">${N(p.midReturnPct)==null?"—":sg(p.midReturnPct,1)+"%"}</b></div></div>`).join(""):'<div class="empty">空仓</div>'}</div></div>`;
      const st=sn.stats||{};
      o+=`<div class="card"><h3>已平仓<span class="sp"></span><span class="sub">本周期 ${st.closedTrades||0} 笔 · 胜率 ${pct(st.winRate,0)} · <span class="${cls(st.realizedPnlSol)}">${sg(st.realizedPnlSol)}</span></span></h3><div class="list">${ct.length?ct.slice(0,40).map((t,i)=>`<div class="row tap" data-sct="${i}"><div class="ic ${N(t.pnlSol)>0?"buy":"sell"}">${N(t.pnlSol)>0?"盈":"亏"}</div><div class="mid"><b>${esc(t.symbol)}</b><span>${esc(t.reason||"")}</span></div><div class="end"><b class="${cls(t.pnlSol)} num">${sg(t.pnlSol)}</b><span>${hm(t.tsIct)}</span></div></div>`).join(""):'<div class="empty">本周期暂无平仓</div>'}</div></div>`;
    }
    const ar=(d.simSwitch||{}).archives||[];
    o+=`<div class="card"><h3>历史周期（清空重算前的存档，只读）</h3><div class="list">${ar.length?ar.map(a=>`<div class="row"><div class="mid"><b>${esc(a.fromIct||"?")} → ${esc(a.resetAtIct||"?")}</b><span>${a.trades||0} 笔 · 胜 ${a.wins||0} / 负 ${a.losses||0}</span></div><div class="end"><b class="${cls(a.netPnlSol)} num">${sg(a.netPnlSol)}</b></div></div>`).join(""):'<div class="empty">暂无</div>'}</div></div>`;
  }else if(seg==="pa")o+=renderParams("sim");
  else if(seg==="tg")o+=renderToggles("sim");
  return o;
}
function renderParams(mode){
  const P=S.params[mode];if(!P)return skel(2);
  const E=S.edits[mode]||{},q=S.pSearch.trim().toLowerCase();
  let o="";
  if(mode==="live")o+=`<div class="alert r">实盘参数会影响真实资金，保存时需要 PIN。硬上限：每笔 ≤ ${esc((P.hard||{}).maxSizeSol)} SOL · 持仓 ≤ ${esc((P.hard||{}).maxOpen)} · 滑点 ≤ ${esc((P.hard||{}).maxSlippageBps)} bps</div>`;
  (P.warnings||[]).forEach(w=>o+=`<div class="alert y">${esc(w)}</div>`);
  o+=`<input class="search" id="pSearch" placeholder="搜索参数（名称或说明）" value="${esc(S.pSearch)}">`;
  const groups={};(P.items||[]).forEach(it=>{if(q&&!(String(it.label)+it.key+(it.what||"")).toLowerCase().includes(q))return;(groups[it.group||"其他"]=groups[it.group||"其他"]||[]).push(it)});
  for(const [g,its] of Object.entries(groups)){
    o+=`<div class="grp">${esc(g)}</div><div class="card" style="padding:4px 14px">`+its.map(it=>{const v=E[it.key]!==undefined?E[it.key]:it.value;const ch=E[it.key]!==undefined;
      return `<div class="prm ${ch?"chg":""}" data-pk="${esc(it.key)}"><div class="l"><b>${esc(it.label)} <button class="info" data-pinfo="${mode}:${esc(it.key)}">${ic("info","sm")}</button></b><span>${esc(it.min)} ~ ${esc(it.max)}${ch?' · 原值 '+esc(it.value):""}</span></div>
      <input type="number" inputmode="decimal" step="any" min="${esc(it.min)}" max="${esc(it.max)}" value="${esc(v)}" data-pin="${mode}:${esc(it.key)}"><span class="u">${esc(it.unit||"")}</span></div>`}).join("")+`</div>`;
  }
  if(!Object.keys(groups).length)o+=`<div class="card empty">没有匹配的参数</div>`;
  o+=`<div class="grp">修改记录</div><div class="card note mono">${(P.log||[]).map(esc).join("<br>")||"暂无"}</div>`;
  return o;
}
function renderToggles(mode){
  const T=S.toggles[mode];if(!T)return skel(2);
  let o="";
  if(mode==="live")o+=`<div class="alert r">实盘条件开关修改需要 PIN。锁定项为资金保护，不能关闭。</div>`;
  else if(T.liveDepends)o+=`<div class="alert y">实盘信号来自模拟盘：标「影响实盘」的开关会同时改变实盘入场，需要 PIN。</div>`;
  o+=`<div class="note" style="margin:0 4px 6px">已关闭 ${T.offCount||0} 项 · 更新 ${esc(T.updatedAtIct||"—")}</div>`;
  const groups={};(T.items||[]).forEach(it=>(groups[it.group||"其他"]=groups[it.group||"其他"]||[]).push(it));
  for(const [g,its] of Object.entries(groups)){
    o+=`<div class="grp">${esc(g)}</div><div class="card" style="padding:4px 14px">`+its.map(it=>`<div class="prm"><div class="l tap" data-tinfo="${mode}:${esc(it.key)}" style="cursor:pointer"><b>${it.locked?ic("lock","sm"):""}${esc(it.name)}${it.affectsLive&&mode==="sim"?' <span class="badge y" style="font-size:10px">影响实盘</span>':""}${it.exp?' <span class="badge b" style="font-size:10px">实验</span>':""}</b><span>${esc(it.value||"")} · ${esc(it.effective||"")}</span></div>
      <label class="sw"><input type="checkbox" ${it.on?"checked":""} ${it.locked?"disabled":""} data-tog="${mode}:${esc(it.key)}"><span></span></label></div>`).join("")+`</div>`;
  }
  return o;
}
function render(){
  header();
  const y=window.scrollY,act=document.activeElement,actId=act&&act.id,selS=act&&act.selectionStart;
  if(act&&act.dataset&&act.dataset.pin)return; // don't clobber while typing a param
  if(["pred","perp","night"].includes(S.tab)){if(app.dataset.tool!==S.tab){app.dataset.tool=S.tab;window.Tools[S.tab].load(app)}updateSaveBar();return}
  app.dataset.tool="";
  app.innerHTML=S.tab==="live"?renderLive():renderSim();
  window.scrollTo(0,y);
  if(actId==="pSearch"){const e=$("pSearch");if(e){e.focus();try{e.setSelectionRange(selS,selS)}catch(_){}}}
  updateSaveBar();
}
// ---- params save bar
function updateSaveBar(){
  const mode=S.tab==="live"?"live":"sim";const E=S.edits[mode]||{};const n=Object.keys(E).length;
  const on=(S.tab==="live"||S.tab==="sim")&&S.seg[mode]==="pa"&&n>0;
  $("saveBar").classList.toggle("on",on);$("saveGo").textContent=`保存 ${n} 项更改${mode==="live"?"（PIN）":""}`;
}
$("saveCancel").onclick=()=>{const mode=S.tab;delete S.edits[mode];render()};
$("saveGo").onclick=async()=>{
  const mode=S.tab,E=S.edits[mode]||{},P=S.params[mode];if(!P)return;
  const by=Object.fromEntries((P.items||[]).map(i=>[i.key,i]));
  for(const [k,v] of Object.entries(E)){const it=by[k];if(!it||!Number.isFinite(v)||v<it.min||v>it.max){toast(`「${it?it.label:k}」超出范围 ${it?it.min+"~"+it.max:""}`,"err");return}if(it.type==="int"&&!Number.isInteger(v)){toast(`「${it.label}」必须是整数`,"err");return}}
  const list=Object.entries(E).map(([k,v])=>`<div class="row"><div class="mid"><b>${esc(by[k].label)}</b><span>${esc(by[k].value)} → <b class="warn">${esc(v)}</b> ${esc(by[k].unit||"")}</span></div></div>`).join("");
  const r=await confirmSheet({title:mode==="live"?"修改实盘参数":"修改模拟盘参数",body:`<div class="list">${list}</div><p>${mode==="live"?"会影响真实资金，实盘热加载生效（不会改变开关状态）。":"只影响模拟盘纸面交易。"}</p>`,okText:"确认保存",danger:mode==="live",pin:mode==="live"});
  if(r===null)return;
  const body={action:"params",confirm:true,mode,changes:E};if(mode==="live")body.pin=r;
  toast("正在保存…");
  try{const j=await postSwitch(body);toast(j.msg||(j.ok?"已保存":"保存失败"),j.ok?"ok":"err");if(j.ok){delete S.edits[mode];S.params[mode]=null}}catch(e){toast("提交失败："+e.message,"err")}
  load(true);
};
// ---- event delegation
app.addEventListener("click",async ev=>{
  if(["pred","perp","night"].includes(S.tab)){const t=ev.target.closest("[data-phz],[data-psym],[data-masset],[data-ntev],button");if(t)window.Tools[S.tab].click(t,app);return}
  const t=ev.target.closest("[data-seg],[data-filter],[data-stream],[data-pos],[data-ev],[data-pm],[data-pipe],[data-book],[data-bookid],[data-sct],[data-sop],[data-pinfo],[data-tinfo],button");if(!t)return;
  const ds=t.dataset;
  if(ds.seg){const [m,k]=ds.seg.split(":");S.seg[m]=k;window.scrollTo(0,0);render();load();return}
  if(ds.filter){const [m,k]=ds.filter.split(":");S.filter[m]=k;render();return}
  if(ds.book){S.book=ds.book;render();return}
  if(ds.stream){const [m,i]=ds.stream.split(":");const e=((m==="live"?S.live:S.sim)||{}).stream[+i];if(e)detailSheet((e.sym||"")+" · "+(e.k||""),Object.assign({时间:e.t,类型:e.k,币:e.sym,盈亏SOL:e.pnl,结果:e.v,说明:e.txt},e));return}
  if(ds.pos){const p=(S.liveFull.openPositions||[])[+ds.pos];if(p)detailSheet("持仓 · "+p.symbol,{币:p.symbol,合约:p.mint,开仓时间:p.openedAtIct,成本SOL:p.costSol,入场中间价:p.entryMidSol,入场成交价:p.entryFillSol,最新中间价:p.lastMidSol,"涨跌%":p.midReturnPct,已部分止盈:p.tp1Done?"是":"否",买入交易:p.buySolscan,DexScreener:p.mint?"https://dexscreener.com/solana/"+p.mint:""});return}
  if(ds.ev){const e=(S.liveFull.events||[])[+ds.ev];if(e)detailSheet("成交 · "+(e.symbol||""),e);return}
  if(ds.pm){const p=(S.liveFull.postmortems||[])[+ds.pm];if(p){const ex=`<div class="alert b">${esc(p.analysis||"")}${p.suggestion?"<br><br>建议："+esc(p.suggestion):""}</div>${(p.details||[]).length?'<div class="note mono" style="margin-bottom:10px">'+p.details.map(esc).join("<br>")+"</div>":""}`;
    detailSheet("复盘 · "+p.symbol,{币:p.symbol,开仓:p.openedAtIct,平仓:p.tsIct,"持有秒":p.holdSec,离场原因:p.exitReasonZh,原因细节:p.exitReasonDetail,盈亏SOL:p.pnlSol,"盈亏%":p.pnlPct,总成本SOL:(p.costs||{}).totalCostSol,模拟盘同笔:(p.paper||{}).pnlSol,买入交易:(p.solscan||{}).buy,卖出交易:(p.solscan||{}).exit},ex)}return}
  if(ds.pipe){const d=S.tab==="live"?S.live:S.sim;const x=((d||{}).pipeline||{})[ds.pipe]||{};const o={};for(const [k,v] of Object.entries(x))o[k]=Array.isArray(v)?v.join("；"):v;detailSheet({scan:"扫描",safety:"安全检查",news:"消息面",risk:"风控",exec:"执行"}[ds.pipe],o);return}
  if(ds.bookid){const b=(((S.sim||{}).v2||{}).books||{})[ds.bookid]||(ds.bookid==="A"?((S.sim||{}).v2||{}).A:null);if(b){const m=b.metrics||{};const ex=(b.blocked||[]).length?`<div class="alert y">${b.blocked.map(esc).join("<br>")}</div>`:"";
    detailSheet(`账本 ${b.id} · ${b.name}`,Object.assign({交易:m.trades,胜:m.wins,负:m.losses,期望SOL:m.expectancySol&&(+m.expectancySol).toFixed(5),"手续费占比":m.feeShare!=null?pct(m.feeShare):"","平均持有秒":m.avgHoldS,信号:m.signals,入场:m.entries,连亏:b.consecutiveLosses},Object.fromEntries(Object.entries(b.params||{}).filter(([k])=>k!=="id"&&k!=="name").map(([k,v])=>["参数 "+k,v]))),ex)}return}
  if(ds.sct){const x=((S.snap||{}).closedTrades||[])[+ds.sct];if(x)detailSheet("平仓 · "+x.symbol,x);return}
  if(ds.sop){const x=((S.snap||{}).openPositions||[])[+ds.sop];if(x)detailSheet("模拟持仓 · "+x.symbol,x);return}
  if(ds.pinfo){const [m,k]=ds.pinfo.split(":");const it=((S.params[m]||{}).items||[]).find(i=>i.key===k);if(it)detailSheet(it.label,{键名:it.key,作用:it.what,调高:it.up,调低:it.down,范围:it.min+" ~ "+it.max+" "+(it.unit||""),当前值:it.value});return}
  if(ds.tinfo){const [m,k]=ds.tinfo.split(":");const it=((S.toggles[m]||{}).items||[]).find(i=>i.key===k);if(it)detailSheet(it.name,{作用:it.desc,关闭后:it.off,阈值:it.value,状态:it.on?"开":"关",生效:it.effective,锁定:it.locked?"是："+(it.lockReason||""):"否",需要PIN:it.pinRequired?"是":"否",影响实盘:it.affectsLive?"是":"否"});return}
  switch(t.id){
    case "lvOff":{const pin=await confirmSheet({title:"暂停实盘？",body:"· 立即停止新开仓<br>· 已有持仓继续按止盈/止损/时间止损卖出，清仓后自动停止<br>· 不会改任何交易参数",okText:"暂停实盘",danger:true,pin:true});if(pin===null)return;await doSwitch({action:"off",confirm:true,pin});return}
    case "mstOff":{const pin=await confirmSheet({title:"停止全部量化程序？",body:"· 停止模拟盘、夜盘、pumpdev 数据源、仓位统计<br>· 实盘不受影响（保持停止）<br>· 所有数据和历史记录保留，随时可一键启动",okText:"全部停止",danger:true,pin:true});if(pin===null)return;await doSwitch({action:"all_off",confirm:true,pin});return}
    case "mstOn":{const pin=await confirmSheet({title:"启动全部量化程序？",body:"启动模拟盘、夜盘、pumpdev 数据源、仓位统计。实盘不会启动。",okText:"全部启动",pin:true});if(pin===null)return;await doSwitch({action:"all_on",confirm:true,pin});return}
    case "nlOn":{const pin=await confirmSheet({title:"开启夜盘实盘",body:'<span class="neg">会用钱包里的真实资金按夜盘规则自动买卖。</span><br>· 每笔 0.05 SOL，最多 2 仓<br>· 今晚亏 0.05 SOL、累计亏 0.12 SOL 自动停<br>· 试运行 20 笔后停止<br>请确认已充值且资金可承受。',okText:"开启夜盘实盘",pin:true});if(pin===null)return;await doSwitch({action:"nl_on",confirm:true,pin});return}
    case "nlOff":{const pin=await confirmSheet({title:"暂停夜盘实盘？",body:"· 立即停止新开仓<br>· 已有持仓继续按规则平仓，清仓后程序自动退出<br>· 不改任何参数",okText:"暂停",danger:true,pin:true});if(pin===null)return;await doSwitch({action:"nl_off",confirm:true,pin});return}
    case "lvOn":{const pin=await confirmSheet({title:"开启实盘",body:'<span class="neg">实盘会用真实资金自动买入。</span>请确认参数和余额无误。',okText:"开启实盘",pin:true});if(pin===null)return;await doSwitch({action:"on",confirm:true,pin});return}
    case "smResume":{const ok=await confirmSheet({title:"恢复模拟盘熔断？",body:"解除模拟盘的熔断暂停，继续按规则开纸面仓。不影响历史记录。",okText:"恢复"});if(ok===null)return;await doSwitch({action:"sim_breaker_resume",confirm:true});return}
    case "smReset":{const ok=await confirmSheet({title:"清空重算模拟盘？",body:"当前周期的模拟成绩会存档（不会删除），然后从虚拟本金重新开始统计。<br>实盘不受影响。",okText:"清空重算",danger:true,typed:"清空"});if(ok===null)return;toast("正在清空重算，最多 1 分钟…");await doSwitch({action:"sim_reset",confirm:true});return}
    case "smOff":{const ok=await confirmSheet({title:"暂停模拟盘？",body:"模拟盘停止后，实盘也拿不到新信号。确定要暂停吗？",okText:"暂停",danger:true});if(ok===null)return;await doSwitch({action:"sim_off",confirm:true});return}
    case "smOn":{const ok=await confirmSheet({title:"启动模拟盘？",body:"恢复模拟盘运行。",okText:"启动"});if(ok===null)return;await doSwitch({action:"sim_on",confirm:true});return}
  }
});
app.addEventListener("input",ev=>{
  const t=ev.target;
  if(t.id==="pSearch"){S.pSearch=t.value;render();return}
  if(t.dataset.pin){const [m,k]=t.dataset.pin.split(":");const it=((S.params[m]||{}).items||[]).find(i=>i.key===k);const v=t.value===""?NaN:Number(t.value);
    S.edits[m]=S.edits[m]||{};if(it&&v===Number(it.value))delete S.edits[m][k];else S.edits[m][k]=v;
    const row=t.closest(".prm");row.classList.toggle("chg",k in S.edits[m]);row.classList.toggle("bad",!(it&&Number.isFinite(v)&&v>=it.min&&v<=it.max));updateSaveBar();}
});
app.addEventListener("focusout",ev=>{if(ev.target.dataset&&ev.target.dataset.pin)setTimeout(()=>{if(!(document.activeElement&&document.activeElement.dataset&&document.activeElement.dataset.pin))render()},50)});
app.addEventListener("change",async ev=>{
  const t=ev.target;if(!t.dataset.tog)return;
  const [mode,key]=t.dataset.tog.split(":");const it=((S.toggles[mode]||{}).items||[]).find(i=>i.key===key);const value=t.checked;t.checked=!value;
  if(!it||it.locked)return;
  const needPin=mode==="live"||it.pinRequired;
  const r=await confirmSheet({title:`${value?"打开":"关闭"}「${it.name}」`,body:`${esc(it.desc||"")}${!value&&it.off?'<br><br><span class="warn">'+esc(it.off)+"</span>":""}${mode==="sim"&&it.affectsLive?'<br><br><span class="neg">这一项也会影响实盘入场。</span>':""}`,okText:value?"打开":"关闭",danger:!value,pin:needPin});
  if(r===null)return;
  const body={action:"toggle",confirm:true,mode,key,value};if(needPin)body.pin=r;
  try{const j=await postSwitch(body);toast(j.msg||(j.ok?"已更新":"失败"),j.ok?"ok":"err")}catch(e){toast("提交失败："+e.message,"err")}
  S.toggles[mode]=null;load(true);
});
async function doSwitch(body){
  try{const j=await postSwitch(body);toast(j.msg||(j.ok?"完成":"失败"),j.ok?"ok":"err")}catch(e){toast("提交失败："+e.message,"err")}
  load(true);
}
// ---- tabs / header buttons
$("tabs").addEventListener("click",e=>{const b=e.target.closest(".tab");if(!b)return;if(b.dataset.t==="wallet")return;S.tab=b.dataset.t;pref.tab=S.tab;savePref();window.scrollTo(0,0);render();load()});
$("btnRefresh").onclick=()=>{if(["pred","perp","night"].includes(S.tab)){window.Tools[S.tab].load(app,true);return}S.params={};S.toggles={};load(true)};
$("btnSettings").onclick=()=>{
  sheet(`<h2>设置</h2>
   <div class="grp">自动刷新间隔</div><div class="chips">${[10,15,30,60].map(s=>`<button class="chip ${pref.poll===s?"on":""}" data-poll="${s}">${s} 秒</button>`).join("")}</div>
   <div class="note">页面在后台时自动停止刷新，节省服务器资源。</div>
   <div class="grp">更多</div>
   <div class="list"><a class="row tap" href="/classic.html" style="color:inherit;text-decoration:none"><div class="ic sig">旧</div><div class="mid"><b>完整版（旧界面）</b><span>行情、热门跟单、守护进程状态等全部原有功能</span></div>${ic("chevron-right","chev")}</a>
</div>
   <div class="grp">关于</div><div class="note">界面托管在 Cloudflare Pages；数据直接从交易服务器 HTTPS 接口读取，不经过 Worker。所有开关操作都由服务器端校验（实盘需 PIN）。</div>
   <div class="btns"><button class="btn" id="stClose">关闭</button></div>`,b=>{
     b.querySelectorAll("[data-poll]").forEach(x=>x.onclick=()=>{pref.poll=+x.dataset.poll;savePref();schedule();closeSheet();header()});
     b.querySelector("#stClose").onclick=closeSheet;
   });
};
// ---- polling (only active tab, only when visible)
let timer=null;
function schedule(){clearInterval(timer);timer=setInterval(()=>{if(!document.hidden&&tok&&(S.tab==="live"||S.tab==="sim"))load()},pref.poll*1000)}
document.addEventListener("visibilitychange",()=>{if(!document.hidden)load()});
document.querySelectorAll(".tab").forEach(b=>{const m={live:"zap",sim:"chart-line",perp:"arrow-up-down",night:"moon",pred:"brain-circuit"}[b.dataset.t];b.innerHTML=ic(m)+b.textContent.replace("建","").trim()});
$("btnRefresh").innerHTML=ic("refresh-cw");$("btnSettings").innerHTML=ic("settings");
schedule();render();load();
})();
