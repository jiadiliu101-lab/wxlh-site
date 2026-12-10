// t447 C (2026-11-25): strategy tabs inside existing pages (no new pages).
// 合约模拟: 预测概率(原有) | BEST 追踪止盈 (TradingView, 回测) | AI MFI (TradingView, 指标)
// 币价预测: 概率预测(原有) | Quant Reversal Pace (15 分钟涨跌, 只模拟)
(function(){
const T=window.Tools;if(!T)return;
const esc=s=>String(s??"").replace(/[&<>"]/g,c=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
const pc=(v,d=1)=>v==null||!isFinite(v)?"—":(v*100).toFixed(d)+"%";
const P=(v,d=1)=>v==null||!isFinite(v)?"—":(v>0?"+":"")+Number(v).toFixed(d)+"%";
const seg=(key,cur,items)=>`<div class="seg">${items.map(([k,t])=>`<button data-${key}="${k}" class="${cur===k?"on":""}">${t}</button>`).join("")}</div>`;
const hero=(t,s)=>`<div class="thero perp"><h2>${t}<span class="paper-tag">模拟</span></h2><p>${s}</p></div>`;
function wrap(name,key,tabs,alt){const o=T[name];if(!o)return;o.stab=localStorage.getItem("stab_"+name)||tabs[0][0];
 const r0=o.render,c0=o.click;
 o.render=function(el){if(this.stab===tabs[0][0]){r0.call(this,el);const h=el.querySelector(".thero");const s=seg(key,this.stab,tabs);if(h)h.insertAdjacentHTML("afterend",s);else el.insertAdjacentHTML("afterbegin",s);return}
  return alt[this.stab].call(this,el,seg(key,this.stab,tabs))};
 o.click=function(t,el){const v=t.dataset&&t.dataset[key];if(v){this.stab=v;localStorage.setItem("stab_"+name,v);this.render(el);if(v===tabs[0][0]&&this.startLive)this.startLive();return true}return c0.call(this,t,el)};}
// ---- 合约模拟: BEST
let best=null;
async function bestHtml(){if(!best){try{best=await (await fetch("/tv-best.json?v=1")).json()}catch(e){return `<div class="alert r">回测数据加载失败</div>`}}
 const rows=best.rows||[];const tf={"15m":"15 分钟","1h":"1 小时"};
 let o=`<div class="alert y">TradingView「BEST Trailing Profit Strategy」(Daveatt) 原参数：SMA20/50 交叉开多/空，涨到 +3% 后启用 1% 追踪止盈，手续费每边 0.2%，下一根开盘成交，全仓 1 倍。只回测，不开仓，不下真实订单。</div>`;
 o+=`<div class="card"><h3>回测结果（Binance 历史 K 线）<span class="sp"></span><span class="sub">${esc(best.generatedAt)}</span></h3><table class="tbl"><tr><th>币/周期</th><th>版本</th><th>笔数</th><th>胜率</th><th>净收益</th><th>未扣费</th><th>近一年</th><th>最大回撤</th></tr>`+
 rows.map(r=>`<tr><td>${esc(r.sym.replace("USDT",""))} ${tf[r.tf]||r.tf}</td><td>${r.variant==="literal"?"原文":"对照"}</td><td>${r.trades}</td><td>${r.winRate}%</td><td class="${r.netPct>=0?"pos":"neg"}">${P(r.netPct)}</td><td class="${r.grossNetPct>=0?"pos":"neg"}">${P(r.grossNetPct)}</td><td class="${(r.last365||{}).netPct>=0?"pos":"neg"}">${P((r.last365||{}).netPct)}</td><td class="neg">${r.maxDDPct}%</td></tr>`).join("")+`</table>
 <div class="note" style="margin-top:8px">「原文」= 脚本原样；「对照」= 触发 +3% 后按常规 1% 追踪止损（不是原文，只作比较）。结论：12 组全部扣费后亏光，主要输在手续费（交易太频繁）；部分组合不扣费时为正（如 ETH 15 分钟 +264%），扣费后全部为负。暂不建议放进合约模拟盘开仓。</div></div>`;
 return o}
const mfiHtml=()=>`<div class="alert y">TradingView「AI Adaptive Money Flow Index」(AlgoAlpha / Allen)：MFI 14，用最近 300 根做聚类自适应超买/超卖线（75 / 50 / 25）。</div>
 <div class="card"><h3>状态</h3><div class="note">这是指标，原脚本没有开仓/平仓规则。按“原参数、不加自己的规则”的要求，没有替它编买卖条件，所以暂未回测、未开仓。需要你给出入场和出场规则（例如上穿超卖线做多、到中线平仓），才能接到合约模拟里。</div></div>`;
wrap("perp","pst",[["main","预测概率"],["best","BEST 追踪止盈"],["mfi","AI MFI"]],{
 best:async function(el,s){el.innerHTML=hero("合约模拟","TradingView 策略 · 只回测")+s+`<div class="empty">加载中…</div>`;const h=await bestHtml();if(this.stab==="best")el.innerHTML=hero("合约模拟","TradingView 策略 · 只回测")+s+h},
 mfi:function(el,s){el.innerHTML=hero("合约模拟","TradingView 指标")+s+mfiHtml()}});
// ---- 币价预测: Quant Reversal Pace (15m up/down; reference = window open; flip-rate table from last ~16h of 1m bars)
const QS=["BTC","ETH","SOL"];let qc={at:0,res:null};
async function kl(sym){for(const b of["https://data-api.binance.vision","https://api.binance.com"]){try{const r=await fetch(`${b}/api/v3/klines?symbol=${sym}USDT&interval=1m&limit=1000`);if(r.ok)return (await r.json()).map(k=>[+k[0],+k[1],+k[4]])}catch(e){}}return null}
const ZB=[0.25,0.5,1,2,1e9];const zb=z=>ZB.findIndex(x=>z<x);
function model(a){const W=15*60e3,n=a.length,ret=a.map((k,i)=>i?Math.log(k[2]/a[i-1][2]):0);
 const sig=i=>{let s=0,c=0;for(let j=Math.max(1,i-60);j<i;j++){s+=ret[j]*ret[j];c++}return c>10?Math.sqrt(s/c):null};
 const tab={};const samp=[];
 for(let i=0;i<n;i++){const t=a[i][0];if(t%W!==0)continue;const end=i+14;if(end>=n)break;if(a[end][0]!==t+14*60e3)continue;
  const ref=a[i][1],fin=a[end][2];if(fin===ref)continue;const up=fin>ref;
  for(let m=0;m<14;m++){const c=a[i+m][2];if(c===ref)continue;const s=sig(i+m);if(!s)continue;const rem=14-m;const z=Math.abs(Math.log(c/ref))/(s*Math.sqrt(rem));
   const k=(rem<=4?"a":rem<=9?"b":"c")+zb(z);const e=tab[k]||(tab[k]={n:0,f:0});e.n++;if((c>ref)!==up)e.f++;samp.push([k,c>ref,up])}}
 const fr=k=>{const e=tab[k];return e&&e.n>=8?(e.f+1)/(e.n+2):0.5};
 let br=0,hit=0;for(const[k,cu,up]of samp){const pu=cu?1-fr(k):fr(k);br+=(pu-(up?1:0))**2;hit+=((pu>=0.5)===up)?1:0}
 const L=a[n-1],t0=Math.floor(L[0]/W)*W,i0=a.findIndex(k=>k[0]===t0);let cur=null;
 if(i0>=0){const ref=a[i0][1],c=L[2],s=sig(n-1),rem=Math.max(1,14-(n-1-i0));const z=s?Math.abs(Math.log(c/ref))/(s*Math.sqrt(rem)):0;const k=(rem<=4?"a":rem<=9?"b":"c")+zb(z);
  const f=fr(k);cur={ref,c,rem,z,pUp:c>ref?1-f:c<ref?f:0.5,flip:f,n:(tab[k]||{}).n||0,winEnd:t0+W}}
 return {cur,n:samp.length,brier:samp.length?br/samp.length:null,hit:samp.length?hit/samp.length:null}}
async function qrpRun(){if(qc.res&&Date.now()-qc.at<60e3)return qc.res;const out=[];for(const s of QS){const a=await kl(s);out.push({s,m:a&&a.length>200?model(a):null})}qc={at:Date.now(),res:out};return out}
function qrpHtml(res){const tm=t=>new Date(t).toLocaleTimeString("zh-CN",{timeZone:"Asia/Bangkok",hour:"2-digit",minute:"2-digit"});
 let o=`<div class="alert y">Quant Reversal Pace：模仿 Polymarket「15 分钟涨/跌」盘口。参考价 = 本 15 分钟开盘价；看现价离参考价多远、剩余时间里按近期波动要以多快的速度才能回到参考价，再查近 16 小时同类情况的「翻转率」，得出收盘高于参考价的概率。只用公开 K 线模拟，不下注、不交易。</div>`;
 o+=`<div class="card"><h3>当前窗口<span class="sp"></span><span class="sub">每分钟刷新 · 曼谷时间</span></h3><div class="list">`+res.map(({s,m})=>{const c=m&&m.cur;if(!c)return `<div class="row"><div class="coin c-${s}">${s}</div><div class="mid"><b>${s}</b><span>数据获取失败</span></div></div>`;const up=c.pUp>=0.5;
  return `<div class="row"><div class="coin c-${s}">${s}</div><div class="mid"><b>${s} 参考价 ${c.ref.toPrecision(6)} → 现价 ${c.c.toPrecision(6)}</b><span>剩 ${c.rem} 分钟（${tm(c.winEnd)} 收盘）· 回归速度 ${c.z.toFixed(2)}σ · 同类样本 ${c.n} · 翻转率 ${pc(c.flip,0)}</span></div><div class="end" style="min-width:100px"><b class="${up?"pos":"neg"} num">${up?"看涨 ":"看跌 "}${pc(up?c.pUp:1-c.pUp,0)}</b><div class="pbar"><i style="width:${c.pUp*100}%"></i></div></div></div>`}).join("")+`</div></div>`;
 o+=`<div class="card"><h3>近 16 小时回放<span class="sp"></span><span class="sub">样本内，仅参考</span></h3><table class="tbl"><tr><th>币</th><th>样本(分钟点)</th><th>方向准确率</th><th>Brier</th></tr>`+res.map(({s,m})=>`<tr><td>${s}</td><td>${m?m.n:"—"}</td><td>${m?pc(m.hit):"—"}</td><td>${m&&m.brier!=null?m.brier.toFixed(3):"—"}</td></tr>`).join("")+`</table><div class="note" style="margin-top:6px">Brier 0.25 = 瞎猜，越低越好。翻转率按剩余时间（1–4 / 5–9 / 10–14 分钟）× 回归速度分 5 档统计，样本少于 8 个按 50%。这里还没有接实时对账，数字来自同一段数据，偏乐观。</div></div>`;
 return o}
wrap("pred","qst",[["main","概率预测"],["qrp","Quant Reversal Pace"]],{
 qrp:async function(el,s){const H=hero("币价预测","Quant Reversal Pace · 15 分钟涨跌 · 只模拟");if(!qc.res)el.innerHTML=H+s+`<div class="empty">计算中…</div>`;const r=await qrpRun();if(this.stab!=="qrp")return;el.innerHTML=H+s+qrpHtml(r);
  clearTimeout(this._qt);this._qt=setTimeout(()=>{if(this.stab==="qrp"&&el.querySelector('[data-qst="qrp"].on'))this.render(el)},60e3)}});
})();
