"use strict";
// 夜盘终端 (t399) — paper-only strategy N. Reads https://<server>:8788/api/night.json (read-only). Real data only.
(()=>{
const API="https://18-140-17-186.sslip.io:8788/api/night.json";
const U=()=>window.UI;const esc=s=>U().esc(s);const ic=n=>window.ic(n);
const N=v=>{const n=Number(v);return Number.isFinite(n)?n:null};
const sol=(v,d=4)=>{const n=N(v);return n==null?"—":n.toFixed(d)};
const sgn=(v,d=4)=>{const n=N(v);return n==null?"—":(n>0?"+":n<0?"−":"")+Math.abs(n).toFixed(d)};
const px=v=>{const n=N(v);return n==null?"—":n<0.001?n.toExponential(3):n.toPrecision(4)};
const usd=(v,r)=>{const n=v==null?null:N(v),k=r==null?null:N(r);return n==null||k==null?"":"≈ $"+(n*k).toFixed(2)};
const cls=v=>{const n=N(v);return n==null||n===0?"":n>0?"pos":"neg"};
const CN=[["holders","持币人不足 300"],["frozen_mint","冻结权限没放弃"],["open_mint","增发权限没放弃"],["lp_unlocked","LP 没烧也没锁"],["lp_pulled","LP 被撤"],["dev_sold","开发者卖出，立刻全卖"],["quote_not_sol","不是 SOL 交易对"],["rug_check honeypot","模拟卖出没通过（貔貅/权限）"],["07:00 recap","07:00 复盘"],["rules v2","规则换成视频版"],["non_canonical_pool","非官方毕业池（过滤 A）"],["liquidity_pulled","流动性被撤"],["liquidity","流动性不足"],["vol_m5","5 分钟成交额不足"],["signals","信号不足 2 个"],["no_chase","不追高：1 小时涨太多且没回调"],["rug_check","防骗检查没通过"],["name_blacklist","同名黑名单"],["max_open","已持 2 个，满仓"],["slippage","滑点超过上限"],["hard_stop","硬止损"],["time_stop","持仓到时"],["trail_stop","跟踪止损"],["tp1","第一档止盈"],["tp2","第二档止盈"],["already_traded","这个币做过了"],["daily_dd","当日回撤暂停"],["daily drawdown","当日回撤暂停"],["pool_age","池子超过 6 小时"],["no_quote","拿不到报价"],["cash","余额不足"],["split entry","分批第 2 笔"],["2nd part skipped","第 2 笔取消"],["paper only","模拟盘启动"],["outside_window","现在不在 23:00–07:00，不开新仓"],["lp_lock_<30d","LP 锁仓不到 30 天"],["lp_lock_duration","LP 锁了但查不到是否满 30 天"],["lp_unlocked","LP 没烧也没锁 30 天"]];
const dl=s=>String(s||"").replace(/^\$+/,"");const cn=r=>{r=String(r||"");for(const [k,v] of CN)if(r.startsWith(k))return v;return ""};
const PILL={RECAP:["st","RECAP"],ENTER:["en","ENTER"],EXIT:["ex","EXIT"],PARTIAL:["pa","PART"],FILTERED:["fi","FILTERED"],PAUSE:["ps","PAUSE"],START:["st","START"],ADD_SKIP:["fi","SKIP"]};
const AG=[["scanner","扫描","SCANNER","search","#ff8b3d","SCAN","新池 · 聪明钱 · KOL 钱包"],["rug","防骗","RUG CHECK","triangle-alert","#ff4d5a","PASS","开发者 · 前十 · 捆绑 · LP · 貔貅"],["sizer","仓位","SIZER","percent","#b57bff","SIZE","余额 20–40%，不固定金额"],["executor","执行","EXECUTOR","play","#3dd68c","LIVE","分 2 笔进，分批出"],["logger","日志","LOGGER","receipt","#ffb224","WRITE","每笔都写理由"],["equity","资金","EQUITY","wallet","#3b9eff","UPDATE","每次平仓更新，复利"]];
const T={d:null,el:null,timer:null,clk:null,seen:0,chipKeys:"",err:null,
 load(el){this.el=el;this.seen=0;this.chipKeys="";el.innerHTML=this.shell();this.fetch();clearInterval(this.timer);clearInterval(this.clk);
  this.timer=setInterval(()=>{if(!document.hidden&&el.dataset.tool==="night")this.fetch()},3000);
  this.clk=setInterval(()=>{if(el.dataset.tool!=="night"){clearInterval(this.clk);clearInterval(this.timer);return}this.tick()},1000)},
 async fetch(){const c=new AbortController();const t=setTimeout(()=>c.abort(),8000);
  try{const r=await fetch(API,{mode:"cors",credentials:"omit",cache:"no-store",signal:c.signal});const j=await r.json();if(!j.ok)throw new Error(j.error==="night_not_running"?"模拟器还没启动":"数据错误");this.d=j;this.err=null}
  catch(e){this.err=e.name==="AbortError"?"服务器超时":(e.message||"网络错误")}finally{clearTimeout(t)}
  if(this.el&&this.el.dataset.tool==="night")this.update()},
 click(t){if(t.dataset.ntev){const e=(this.d&&this.d.events||[]).find(x=>String(x.n)===t.dataset.ntev);if(e){const o={时间:e.ts,类型:e.k,币:e.sym,理由:e.reason,说明:cn(e.reason),"金额 SOL":e.sizeSol,成交价:e.fill,"滑点 %":e.slip,"盈亏 SOL":e.pnlSol,"盈亏 %":e.pnlPct,价格来源:e.src,mint:e.mint};if(e.m)for(const [k,v] of Object.entries(e.m))o["数据 "+k]=v;U().detailSheet("日志 #"+e.n,o)}return true}
  if(t.id==="ntRules"){U().detailSheet("夜盘 N 规则",this.rules());return true}return false},
 rules(){const p=(this.d&&this.d.params)||{};const sp=p.sizePctBySignals||{2:.2,3:.3,4:.4};return{"性质":"只跑模拟，不碰实盘、钱包和私钥。规则按视频 overnight.prompt 原文，不加我们自己的门槛","候选":"最近 6 小时新开或迁移的 DEX 池：pump.fun、Raydium、Meteora（不再用官方毕业池过滤 A）","门槛":"流动性 ≥ $"+(p.minLiqUsd||40000)+"，5 分钟成交额 ≥ $"+(p.minVolM5Usd||25000)+"，持币人 ≥ "+(p.minHolders||300),"直接跳过":"冻结权限、增发权限没放弃，或 LP 没烧也没锁满 30 天","扫描信号（至少 2 个）":"5 分钟量 > 1 小时均值 5 倍；买单占比 > 70%；持币人增长（约 10 分钟内有增加即可）；40 个聪明钱里 10 分钟内 ≥ 3 个买入；KOL 钱包真的买了","防骗（全过才 PASS）":"开发者持仓 < "+(p.devMaxPct||5)+"%；前十大 < "+(p.top10MaxPct||35)+"%（不含池子）；不是捆绑发射（只用 Rugcheck 内部人/捆绑标记）；LP 已烧或锁 30 天+；模拟卖出能卖出","仓位":"当前余额的 "+Object.entries(sp).map(([k,v])=>k+(k=="4"?"+":"")+" 个信号 "+v*100+"%").join("，")+"；最多 "+(p.maxOpen||2)+" 个；连亏 2 笔减半；盈利滚进下一笔（复利）。20/30/40% 是对原文「20–40%」的解读","执行":"分 2 笔买入，滑点上限 "+(p.maxSlipPct||2.5)+"%（Jupiter 报价）","止盈":p.tp||"","止损":"硬止损 −"+(p.hardStopPct||12)+"%，最多拿 "+(p.timeStopMin||25)+" 分钟；开发者一卖或 LP 被撤立刻全卖","不追高":"1 小时涨 ≥ 300% 且 5 分钟没下跌（视为没回调）就跳过","当日回撤":"从本夜高点回撤 "+(p.dailyDdPct||30)+"% 暂停到 07:00","复盘":"每天 07:00 出：起点 vs 终点、最好/最差一笔、总笔数、赚最多的 3 个币","资金":"起始 $70，按启动时汇率折成 SOL 记账，页面同时显示美元","数据来源":"候选：模拟盘候选日志 + GeckoTerminal 新池；行情：DexScreener；持币人/前十/开发者/捆绑/LP：Rugcheck；成交和貔貅：Jupiter 报价；钱包：kolscan.io 名单 + 公开 Solana 节点。全部免费、不用登录"}},
 shell(){return `<div class="nt" id="nt">
 <div class="nt-win"><i></i><i></i><i></i><span>overnight.prompt · 原文参数 · $70 · 23:00–07:00</span><b class="nt-pill">模拟 · paper only</b></div>
 <div class="nt-card nt-hd">
  <div class="nt-me"><img src="/img/logo.webp" alt=""><div><h1>夜盘终端 <em id="ntVer">N v3</em></h1><div class="nt-run" id="ntRun"><i></i><span id="ntState">连接中</span> · <span class="mono" id="ntClock">--:--:--</span></div></div></div>
  <div class="nt-last mono" id="ntLast">等待第一条日志</div>
  <div class="nt-stats"><div><b class="mono" id="ntBal">—</b><span id="ntBalU">余额 balance</span></div><div><b class="mono" id="ntTr">—</b><span>平仓 trades</span></div><div><b class="mono pos" id="ntW">—</b><span>盈 wins</span></div><div><b class="mono neg" id="ntL">—</b><span>亏 losses</span></div></div>
 </div>
 <div class="nt-sec">AGENTS · 6 个分工<span id="ntOnline">—</span></div>
 <div class="nt-agents" id="ntAgents">${AG.map(([k,cnn,en,icn,col,badge,sub])=>`<div class="nt-ag" data-ag="${k}" style="--c:${col}"><div class="nt-agh"><span class="nt-ic">${ic(icn)}</span><div><b>${cnn} <small>${en}</small></b><span>${sub}</span></div><em>${badge}</em></div><p class="mono" data-agst="${k}">—</p></div>`).join("")}</div>
 <div class="nt-card nt-flow">
  <div class="nt-h">LIVE FLOW · 扫描 → 防骗 → 仓位 → 执行 → 日志<span class="mono" id="ntChecked">—</span></div>
  <div class="nt-chips" id="ntChips"><div class="nt-empty">还没有候选币</div></div>
  <svg class="nt-svg" viewBox="0 0 340 130" preserveAspectRatio="xMidYMid meet" aria-hidden="true">
   <defs><radialGradient id="ntg1"><stop offset="0" stop-color="#ff4d5a" stop-opacity=".4"/><stop offset="1" stop-color="#ff4d5a" stop-opacity="0"/></radialGradient><radialGradient id="ntg2"><stop offset="0" stop-color="#3dd68c" stop-opacity=".4"/><stop offset="1" stop-color="#3dd68c" stop-opacity="0"/></radialGradient></defs>
   <path id="ntPath" d="M70 62 C 130 30, 210 94, 270 62" fill="none" stroke="#3a3f46" stroke-width="2" stroke-dasharray="4 6" class="nt-dash"/>
   <circle cx="70" cy="62" r="44" fill="url(#ntg1)" class="nt-pulse"/><circle cx="270" cy="62" r="44" fill="url(#ntg2)" class="nt-pulse b"/>
   <circle cx="70" cy="62" r="24" fill="#0a0b0d" stroke="#ff4d5a" stroke-width="3"/><path d="M70 50 l11 20 h-22z" fill="#ff4d5a"/><rect x="68.8" y="56" width="2.4" height="8" fill="#fff"/><rect x="68.8" y="66" width="2.4" height="2.4" fill="#fff"/>
   <circle cx="270" cy="62" r="24" fill="#0a0b0d" stroke="#3dd68c" stroke-width="3"/><rect x="263" y="54" width="5" height="16" rx="1" fill="#3dd68c"/><rect x="272" y="54" width="5" height="16" rx="1" fill="#3dd68c"/>
   <text x="170" y="84" text-anchor="middle" class="nt-svt">pass → size → enter</text>
   <text x="70" y="104" text-anchor="middle" class="nt-svl" fill="#ff4d5a">RUG CHECK</text><text x="70" y="117" text-anchor="middle" class="nt-svs" id="ntRugL">待命</text>
   <text x="270" y="104" text-anchor="middle" class="nt-svl" fill="#3dd68c">EXECUTOR</text><text x="270" y="117" text-anchor="middle" class="nt-svs" id="ntExL">空仓</text>
   <g id="ntTok" class="nt-tok"><circle r="9" fill="#0a0b0d" stroke="#b57bff" stroke-width="2"/><circle r="3.5" fill="#b57bff"/><text y="-14" text-anchor="middle" class="nt-svs" id="ntTokL"></text>
    <animateMotion dur="3.2s" repeatCount="indefinite" rotate="0"><mpath href="#ntPath"/></animateMotion></g>
  </svg>
  <div class="nt-cnt"><div style="--c:#ff4d5a"><span>FILTERED 拦截</span><b class="mono" id="ntF">—</b><small id="ntFr">—</small><small>LP 拦截 <b class="mono" id="ntLp" style="font-size:10px">0</b></small></div><div style="--c:#b57bff"><span>SIZER 仓位</span><b class="mono" id="ntS">—</b><small id="ntSr">—</small></div><div style="--c:#ffb224"><span>LOGGER</span><b class="mono" id="ntLn">—</b><small>每条都有理由</small></div><div style="--c:#3b9eff"><span>EQUITY 上次平仓</span><b class="mono" id="ntE">—</b><small id="ntEr">—</small></div></div>
 </div>
 <div class="nt-card" id="ntTrade"></div>
 <div class="nt-card nt-tail"><div class="nt-h"><span class="mono">$ tail -f night.log</span><span class="mono" id="ntLines">—</span></div><div class="nt-log mono" id="ntLog"></div></div>
 <div class="nt-card" id="ntRes"></div>
<div class="nt-card" id="ntRecap"></div>
 <div class="nt-card" id="ntData"></div>
 <div class="nt-card"><div class="nt-h">LOG · 决策记录<span>点一行看详情</span></div><div id="ntTbl"><div class="nt-empty">还没有记录</div></div></div>
 <div class="nt-card" id="ntInterp"></div>
 <button class="nt-card nt-rules" id="ntRules">${ic("book-open")}<span>夜盘 N 的规则、解读说明、数据来源</span>${ic("chevron-right")}</button>
 <div class="nt-foot mono" id="ntFoot">只读接口 · 模拟盘 · 不下真实订单</div>
</div>`},
 tick(){const d=this.d;if(!d)return;const s0=Date.parse(String(d.startedAtIct).replace(" ","T")+"+07:00");if(!s0)return;let s=Math.max(0,Math.floor((Date.now()-s0)/1000));const h=Math.floor(s/3600),m=Math.floor(s%3600/60);s%=60;const p=n=>String(n).padStart(2,"0");const e=document.getElementById("ntClock");if(e)e.textContent=(h>99?h:p(h))+":"+p(m)+":"+p(s)},
 update(){const d=this.d,$=id=>document.getElementById(id);if(!$("nt"))return;
  const nt=$("nt");nt.classList.toggle("off",!d||!!this.err);
  if(this.err&&!d){$("ntState").textContent=this.err;return}
  const stale=Date.now()-d.updatedAt>30000;
  $("ntState").textContent=this.err?this.err:stale?"数据停更":d.paused?"当日回撤暂停":(d.inWindow===false?"时段外（23:00 再开仓）":"运行中 running");$("ntRun").className="nt-run "+(this.err||stale?"bad":d.paused?"warn":"");
  this.tick();
  const eu=d.equityUsd!=null?d.equityUsd:(N(d.equitySol)!=null&&N(d.solUsd)!=null?d.equitySol*d.solUsd:null);const su=d.startUsd!=null?d.startUsd:70;$("ntBal").textContent=eu!=null?("$"+eu.toFixed(2)):sol(d.equitySol)+" SOL";$("ntBalU").textContent=eu!=null?("余额 · 起始 $"+Number(su).toFixed(2)+(d.equitySol!=null?" · "+sol(d.equitySol)+" SOL":"")):"余额";
  $("ntTr").textContent=d.trades;$("ntW").textContent=d.wins;$("ntL").textContent=d.losses;
  const ev=d.events||[];const last=[...ev].reverse().find(e=>e.k!=="FILTERED")||ev[ev.length-1];
  $("ntLast").textContent=last?`${last.k} · ${last.sym||""} ${cn(last.reason)||last.reason||""}`.slice(0,64):"等待第一条日志";
  // agents
  const A=d.agents||{};let act=null,at=0;for(const [k] of AG){const a=A[k]||{};if(a.at>at){at=a.at;act=k}}
  if(Date.now()-at>15000)act=null;
  for(const [k] of AG){const a=A[k]||{};const p=document.querySelector(`[data-agst="${k}"]`);if(p&&p.textContent!==(a.st||"—"))p.textContent=a.st||"—";const c=document.querySelector(`[data-ag="${k}"]`);if(c)c.classList.toggle("on",k===act)}
  $("ntOnline").textContent=stale?"离线":"6 在线";
  // chips
  const ch=d.chips||[];const key=ch.map(c=>c.mint+c.state).join();
  if(key!==this.chipKeys){const old=new Set(this.chipKeys.split(",").filter(Boolean));this.chipKeys=key;
   $("ntChips").innerHTML=ch.length?ch.slice(0,8).map(c=>`<div class="nt-chip ${esc(c.state)} ${old.has(c.mint+c.state)?"":"new"}"><b>${esc(c.sym||"?")}</b><span>${esc(c.state==="enter"?"已开仓":c.state==="signal"?c.tag:(cn(c.tag)||c.tag))}</span></div>`).join(""):`<div class="nt-empty">还没有候选币</div>`}
  $("ntChecked").textContent="checked "+(d.counters?d.counters.checked:0);
  const rug=A.rug||{};$("ntRugL").textContent=(rug.st||"待命").slice(0,18);
  const op=d.open||[];$("ntExL").textContent=op.length?`持仓 ${op.length}/${d.params?d.params.maxOpen:2}`:"空仓";
  const recent=[...ev].reverse().find(e=>(e.k==="ENTER"||(e.k==="FILTERED"&&/^rug_check|^max_open|^slippage/.test(e.reason||"")))&&Date.now()-e.t<180000);
  const tok=op[0]||recent;$("ntTok").classList.toggle("idle",!tok);$("ntTokL").textContent=tok?("$"+dl(tok.sym)).slice(0,10):"";
  // counters
  $("ntF").textContent=d.counters?d.counters.filtered:0;$("ntLp").textContent=d.counters?d.counters.lpBlocked||0:0;const tr=(d.topReasons||[])[0];$("ntFr").textContent=tr?(cn(tr[0])||tr[0])+" "+tr[1]:"—";
  $("ntS").textContent=d.nextStakePct||"20–40%";$("ntSr").textContent=d.consecLosses>=2?"连亏 2 笔，减半中":"按信号数 · 复利";$("ntVer").textContent="N "+(d.version||"v3");
  $("ntLn").textContent="line #"+(d.lines||0);
  const lc=(d.closes||[])[d.closes.length-1];$("ntE").textContent=lc?sgn(lc.pnlSol):"—";$("ntE").className="mono "+(lc?cls(lc.pnlSol):"");$("ntEr").textContent=lc?esc(lc.sym||""):"还没有平仓";
  // trade card
  const p0=op[0];const lx=[...ev].reverse().find(e=>e.k==="EXIT");
  let th=`<div class="nt-h">TRADE · 入场 vs 出场<span class="nt-tag ${p0?"g":""}">${p0?"持仓中 OPEN":lx?"上一笔 CLOSED":"空仓"}</span></div>`;
  if(p0){const g=(p0.x-1)*100;th+=`<div class="nt-tr"><div class="nt-trh"><span class="nt-coin">${esc((p0.sym||"?").slice(0,1))}</span><b>$${esc(dl(p0.sym))}</b><span class="nt-tag o">LONG</span><b class="mono ${cls(g)}">${g>=0?"+":""}${g.toFixed(1)}%</b></div>
   <dl class="mono"><dt>入场 entry</dt><dd>${px(p0.avg)}</dd><dt>现价 mark</dt><dd>${px(p0.mark)}</dd><dt>滑点 slip</dt><dd>${p0.slip==null?"—":p0.slip.toFixed(2)+"%"}</dd><dt>仓位 size</dt><dd>${sol(p0.sizeSol)} SOL · ${p0.parts}/2 笔${p0.tp1?" · 已止盈1":""}${p0.tp2?"·2":""}</dd><dt>持有</dt><dd>${Math.floor(p0.heldS/60)}m ${p0.heldS%60}s · 峰值 ${N(p0.peakX)?p0.peakX.toFixed(2)+"×":"—"}</dd></dl><div class="nt-why">理由：${esc(p0.reason||"")}</div></div>`}
  else if(lx){const en=[...ev].reverse().find(e=>e.k==="ENTER"&&e.mint===lx.mint&&e.n<lx.n);th+=`<div class="nt-tr"><div class="nt-trh"><span class="nt-coin">${esc((lx.sym||"?").slice(0,1))}</span><b>$${esc(dl(lx.sym))}</b><b class="mono ${cls(lx.pnlSol)}">${sgn(lx.pnlSol)} SOL</b></div>
   <dl class="mono"><dt>入场 entry</dt><dd>${en?px(en.fill):"—"}</dd><dt>出场 exit</dt><dd>${px(lx.fill)}</dd><dt>滑点 slip</dt><dd>${lx.slip==null?"—":lx.slip+"%"}</dd><dt>回收 SOL</dt><dd>${sol(lx.sizeSol)}</dd></dl><div class="nt-why">理由：${esc(cn(lx.reason)||"")} · ${esc(lx.reason)}</div></div>`}
  else th+=`<div class="nt-empty">还没有开过仓。信号要至少命中 2 个、防骗检查 PASS 才会买。</div>`;
  if($("ntTrade").innerHTML!==th)$("ntTrade").innerHTML=th;
  // tail log (append-only)
  const lg=$("ntLog");const nw=ev.filter(e=>e.n>this.seen);
  if(nw.length){const atBottom=lg.scrollHeight-lg.scrollTop-lg.clientHeight<40;const frag=document.createDocumentFragment();
   for(const e of nw.slice(-60)){const div=document.createElement("div");div.className="ln k-"+e.k+(this.seen?" new":"");
    const sub=e.k==="ENTER"?`size ${sol(e.sizeSol,3)} · fill ${px(e.fill)} · slip ${e.slip==null?"—":e.slip+"%"}`:(e.k==="EXIT"||e.k==="PARTIAL")?`pnl ${sgn(e.pnlSol)} (${e.pnlPct}%) · fill ${px(e.fill)}`:"";
    div.innerHTML=`<span class="t">${esc(String(e.ts||"").slice(0,5))}</span> <b>${esc(e.k)}</b> ${esc(e.sym?"$"+dl(e.sym):"")} <span class="r">${esc(e.reason||"")}</span>${sub?`<i>${esc(sub)}</i>`:""}`;frag.appendChild(div)}
   lg.appendChild(frag);while(lg.childNodes.length>80)lg.removeChild(lg.firstChild);if(atBottom||!this.seen)lg.scrollTop=lg.scrollHeight;this.seen=ev[ev.length-1].n}
  $("ntLines").textContent=(d.lines||0)+" lines";
  // result
  const startU=d.startUsd!=null?d.startUsd:(d.startSol&&d.solUsd?d.startSol*d.solUsd:null);const nowU=d.equityUsd!=null?d.equityUsd:(d.equitySol&&d.solUsd?d.equitySol*d.solUsd:null);const g=(startU&&nowU)?(nowU/startU-1)*100:((d.startSol&&d.equitySol)?(d.equitySol/d.startSol-1)*100:0);const w=Math.max(2,Math.min(100,(nowU||d.equitySol)/Math.max(startU||d.startSol||1,nowU||d.equitySol||1)*100));
  const rh=`<div class="nt-h">RESULT · 起点 vs 现在<span>${esc(String(d.startedAtIct).slice(5,16))} 起</span></div>
   <div class="nt-res"><span>START</span><div class="nt-bar"><i style="width:${Math.min(100,(startU||d.startSol)/Math.max(startU||d.startSol||1,nowU||d.equitySol||1)*100)}%" class="s"></i></div><b class="mono">${startU!=null?"$"+Number(startU).toFixed(2):sol(d.startSol)+" SOL"}</b></div>
   <div class="nt-res"><span>NOW</span><div class="nt-bar"><i style="width:${w}%" class="${g>=0?"g":"r"}"></i></div><b class="mono ${cls(g)}">${nowU!=null?"$"+Number(nowU).toFixed(2):sol(d.equitySol)+" SOL"}</b></div>
   <div class="nt-resf"><b class="pos">${d.wins} W</b> / <b class="neg">${d.losses} L</b><span class="mono ${cls(g)}">${g>=0?"+":""}${g.toFixed(2)}%</span><span>已实现 ${d.realizedUsd!=null?"$"+Number(d.realizedUsd).toFixed(2):sgn(d.realizedSol)+" SOL"}</span></div>`;
  if($("ntRes").innerHTML!==rh)$("ntRes").innerHTML=rh;
  // recap 07:00
  const rc=(d.recaps||[])[0];const ng=d.night;
  let rr=`<div class="nt-h">RECAP · 07:00 复盘<span>23:00 → 07:00</span></div>`;
  const ngStart=ng&&(ng.startUsd!=null?("$"+Number(ng.startUsd).toFixed(2)):sol(ng.startEq)+" SOL");const nowShow=d.equityUsd!=null?("$"+Number(d.equityUsd).toFixed(2)):sol(d.equitySol)+" SOL";
  if(ng)rr+=`<div class="nt-rc"><b>今晚进行中</b><p>${esc(String(ng.startIct).slice(5,16))} 开始 · 起始 ${esc(ngStart||"—")} · 现在 ${esc(nowShow)} · 已平仓 ${ng.trades} 笔 · 07:00 自动出复盘</p></div>`;
  const pnl=x=>{if(!x)return "—";const u=x.pnlUsd!=null?"$"+Number(x.pnlUsd).toFixed(2):sgn(x.pnlSol)+" SOL";return esc(x.sym)+" "+u};
  if(rc)rr+=`<div class="nt-rc"><b>${esc(rc.day)} 复盘${rc.partial?"（不满一整夜）":""}</b><dl class="nt-kv mono"><dt>起点 → 终点</dt><dd>${rc.startUsd!=null?"$"+Number(rc.startUsd).toFixed(2):sol(rc.startEq)+" SOL"} → <span class="${cls((rc.endUsd??rc.endEq)-(rc.startUsd??rc.startEq))}">${rc.endUsd!=null?"$"+Number(rc.endUsd).toFixed(2):sol(rc.endEq)+" SOL"}</span></dd><dt>总笔数</dt><dd>${rc.trades}（${rc.wins} 盈 / ${rc.losses} 亏）</dd><dt>最好一笔</dt><dd>${pnl(rc.best)}</dd><dt>最差一笔</dt><dd>${pnl(rc.worst)}</dd><dt>赚最多的 3 个币</dt><dd>${(rc.top3||[]).map(x=>esc(x.sym)+" "+(x.pnlUsd!=null?"$"+Number(x.pnlUsd).toFixed(2):sgn(x.pnlSol))).join("、")||"—"}</dd></dl></div>`;
  else if(!ng)rr+=`<div class="nt-empty">还没有复盘。每天 07:00 自动生成。</div>`;
  if($("ntRecap").innerHTML!==rr)$("ntRecap").innerHTML=rr;
  const ip=d.interpretations||[];
  const ih=`<div class="nt-h">解读说明 · 原文没写死、只能这么实现的地方<span>纯视频参数</span></div>`+(ip.length?`<ol class="nt-interp">${ip.map(x=>`<li>${esc(x)}</li>`).join("")}</ol>`:`<div class="nt-empty">等待模拟器上报解读说明</div>`);
  if($("ntInterp")&&$("ntInterp").innerHTML!==ih)$("ntInterp").innerHTML=ih;
  // data sources / wallet tracker
  const wv=d.wallets||{};const lb=wv.lastBuy;
  const dh=`<div class="nt-h">DATA · 聪明钱 / KOL 跟踪<span>${wv.cycleS?"每 "+wv.cycleS+" 秒一轮":"首轮建立基线"}</span></div><dl class="nt-kv mono">
   <dt>聪明钱钱包</dt><dd>${wv.smart||0} 个</dd><dt>KOL 钱包</dt><dd>${wv.kol||0} 个</dd><dt>已查询 / 交易</dt><dd>${wv.polls||0} / ${wv.txs||0}</dd><dt>看到的买入</dt><dd>${wv.buys||0} 笔 · ${wv.mintsWithBuys||0} 个币</dd>
   <dt>最近一次</dt><dd>${lb?esc((lb.kind==="smart"?"聪明钱 ":"KOL ")+(lb.name||"")+" 买入 "+String(lb.mint).slice(0,6)):"—"}</dd><dt>限流</dt><dd>${wv.r429||0} 次</dd></dl>
   <div class="nt-empty" style="padding-bottom:0">名单来自 kolscan.io 公开排行榜（不用登录），钱包买入从公开 Solana 节点读取。</div>`
   +(()=>{const F=wv.funnel;if(!F)return "";const st={dead:"已淘汰",watch:"观察中"};return `<div class="nt-h" style="margin-top:10px">钱包漏斗 · 新增 11-20<span>门槛不变（信号 ≥2）</span></div><dl class="nt-kv mono">
   <dt>重启恢复买入</dt><dd>${F.restored||0} 笔</dd><dt>已存盘</dt><dd>${F.persisted||0} 笔</dd><dt>内盘买入→毕业</dt><dd>${F.gradHits||0} 个</dd><dt>等毕业（内盘）</dt><dd>${F.curveWaits||0} 次</dd><dt>评估时有钱包</dt><dd>${F.evalsWithWallets||0} 次</dd><dt>聪明钱 ≥3</dt><dd>${F.smart3||0} 次</dd></dl>`
   +((F.top||[]).length?`<div class="nt-empty" style="padding-bottom:0">${F.top.map(x=>`$${esc(dl(x.sym))} 聪明钱 ${x.smart}·KOL ${x.kol}（${esc(st[x.state]||cn(x.state)||x.state||"")}）`).join("<br>")}</div>`:"")})();
  if($("ntData").innerHTML!==dh)$("ntData").innerHTML=dh;
  // table
  const rows=[...ev].reverse().filter(e=>PILL[e.k]).slice(0,30);
  const tb=rows.length?rows.map(e=>{const pl=PILL[e.k];const right=e.pnlSol!=null?`<b class="mono ${cls(e.pnlSol)}">${sgn(e.pnlSol)}</b>`:e.k==="ENTER"?`<b class="mono">size ${sol(e.sizeSol,3)}</b>`:"";
   return `<div class="nt-row" data-ntev="${e.n}"><span class="mono t">${esc(String(e.ts||"").slice(0,5))}</span><span class="nt-p ${pl[0]}">${pl[1]}</span><div class="m"><b>${e.sym?"$"+esc(dl(e.sym)):"—"}</b><span>${esc(cn(e.reason)||"")}${cn(e.reason)?" · ":""}${esc(e.reason||"")}${(e.smart||e.kol)?` · 钱包 聪明钱${e.smart||0}/KOL${e.kol||0}`:""}</span></div>${right}</div>`}).join(""):`<div class="nt-empty">还没有记录</div>`;
  if(this._tb!==tb){this._tb=tb;$("ntTbl").innerHTML=tb}
  $("ntFoot").textContent=`更新于 ${String(d.updatedIct).slice(11)} ICT · 只读接口 · 模拟盘 · 不下真实订单`;
 }};
window.Tools=window.Tools||{};window.Tools.night=T;
document.addEventListener("visibilitychange",()=>{const n=document.getElementById("nt");if(n)n.classList.toggle("paused",document.hidden)});
})();
