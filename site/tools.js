"use strict";
(()=>{
const API="https://wxlh-api.jiadiliu101.workers.dev";
const U=()=>window.UI;const esc=s=>U().esc(s);const ic=window.ic;
const N=v=>{const n=Number(v);return Number.isFinite(n)?n:null};
const pc=(v,d=1)=>{const n=N(v);return n==null?"—":(n*100).toFixed(d)+"%"};
const sp=(v,d=2)=>{const n=N(v);return n==null?"—":(n>0?"+":"")+(n*100).toFixed(d)+"%"};
const tm=ms=>{if(!ms)return"—";const d=new Date(ms);return d.toLocaleString("zh-CN",{month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",hour12:false})};
async function get(path,opt){const c=new AbortController();const t=setTimeout(()=>c.abort(),(opt&&opt.timeout)||30000);try{const r=await fetch(API+path,Object.assign({mode:"cors",credentials:"omit",cache:"no-store",signal:c.signal},opt||{}));return await r.json()}catch(e){return{ok:false,msg:e.name==="AbortError"?"请求超时":"网络错误"}}finally{clearTimeout(t)}}
const hero=(img,title,sub)=>img?`<div class="thero" style="background-image:linear-gradient(180deg,rgba(0,0,0,.05),rgba(0,0,0,.85)),url(/img/${img}.webp)"><h2>${title}</h2><p>${sub}</p></div>`:`<div class="thero perp"><h2>${title}</h2><p>${sub}</p></div>`;
const T={};
// ===================== 币价预测 =====================
const DASH="https://18-140-17-186.sslip.io:8788";
const BINANCE_MAP={BTC:"BTCUSDT",ETH:"ETHUSDT",SOL:"SOLUSDT",BNB:"BNBUSDT",XRP:"XRPUSDT"};
const mkNum=v=>{if(v==null||v==="")return null;const n=Number(v);return Number.isFinite(n)?n:null};
const mkCls=n=>n==null||Number.isNaN(n)?"":(n>0?"pos":n<0?"neg":"");
const mkPct=(n,d=1)=>n==null||Number.isNaN(n)?"—":((n>=0?"+":"")+Number(n).toFixed(d)+"%");
const mkTrend=t=>({bull:"偏多",bear:"偏空",range:"震荡",unknown:"不明"}[t]||t||"—");
const mkDec=n=>{if(n==null||Number.isNaN(n))return 2;const a=Math.abs(n);if(a>=100)return 2;if(a>=1)return 3;if(a>=0.01)return 5;return 8};
const mkArrow=n=>n==null||Number.isNaN(n)||n===0?"":(n>0?"▲ ":"▼ ");
const mkNowIct=()=>{try{const parts=new Intl.DateTimeFormat("en-GB",{timeZone:"Asia/Bangkok",year:"numeric",month:"2-digit",day:"2-digit",hour:"2-digit",minute:"2-digit",second:"2-digit",hour12:false}).formatToParts(new Date());const g=Object.fromEntries(parts.filter(p=>p.type!=="literal").map(p=>[p.type,p.value]));return `${g.year}-${g.month}-${g.day} ${g.hour}:${g.minute}:${g.second} ICT`;}catch(e){return new Date().toISOString()}};
const mkFmtPrice=(n,d)=>{if(n==null||Number.isNaN(n))return "—";return "$"+Number(n).toLocaleString("en-US",{maximumFractionDigits:d,minimumFractionDigits:Math.min(d,n>=1000?2:Math.min(2,d))})};
const mkPriceHtml=(n,d)=>{if(n==null||Number.isNaN(n))return "—";const s=Number(n).toFixed(d);const[a,b]=s.split(".");const int="$"+Number(a).toLocaleString("en-US");return esc(int)+(b!=null?('<span class="mk-dec">.'+esc(b)+"</span>"):"")};
function mkFlash(el,dir){if(!el||!dir)return;el.classList.remove("tick-up","tick-dn");void el.offsetWidth;el.classList.add(dir>0?"tick-up":"tick-dn")}
function mkSetTxt(el,html,dir){if(!el)return;const prev=el.dataset.sig||"";if(html!==prev){el.innerHTML=html;el.dataset.sig=html;if(dir)mkFlash(el,dir)}}
function mkDrawArea(svg,points,color){
  if(!svg)return;
  const w=440,h=160,pl=8,pr=8,pt=16,pb=16,iw=w-pl-pr,ih=h-pt-pb;
  if(!points.length){svg.innerHTML=`<text x="220" y="84" text-anchor="middle" fill="rgba(255,255,255,.35)" font-size="12" font-family="system-ui">暂无 7 日数据</text>`;return}
  const ys=points.map(p=>p.y).filter(v=>v!=null&&!Number.isNaN(v));
  if(!ys.length){svg.innerHTML="";return}
  let ymin=Math.min(...ys),ymax=Math.max(...ys);
  if(ymin===ymax){ymin-=1;ymax+=1}
  const pad=(ymax-ymin)*0.12;ymin-=pad;ymax+=pad;
  const X=i=>pl+iw*(points.length===1?0.5:i/(points.length-1));
  const Y=v=>pt+ih*(1-(v-ymin)/(ymax-ymin));
  const line=points.map((p,i)=>X(i)+","+Y(p.y)).join(" ");
  const area=line+" "+X(points.length-1)+","+Y(ymin)+" "+X(0)+","+Y(ymin);
  const id="g"+Math.random().toString(36).slice(2,7);
  svg.innerHTML=`<defs><linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="${color}" stop-opacity=".42"/><stop offset="1" stop-color="${color}" stop-opacity="0"/></linearGradient></defs><polygon points="${area}" fill="url(#${id})"/><polyline points="${line}" fill="none" stroke="${color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>`;
}

T.pred={data:null,hz:"4h",market:null,prices:null,liveQuotes:{},curAsset:"BTC",_tick:null,_bundleTick:null,_predErr:null,
 async load(el,force){
  if(!this.data||force){
    el.innerHTML=hero("hero_pred","币价预测","主流币行情 + 4 小时 / 24 小时涨跌概率 · 到期自动对账")+U().skel(3);
    const d=await get("/pred/summary");
    if(!d.ok){this.data=null;this._predErr=d.msg||"加载失败"}else{this.data=d;this._predErr=null}
  }
  if(!this.market||force) await this.fetchBundle();
  this.render(el);
  this.startLive();
 },
 render(el){
  let o=hero("hero_pred","币价预测","主流币行情 + 4 小时 / 24 小时涨跌概率 · 到期自动对账");
  o+=this.marketHtml();
  if(this._predErr&&!this.data) o+=`<div class="alert r">${ic("triangle-alert")} ${esc(this._predErr)}</div>`;
  if(this.data){
    const d=this.data,hz=this.hz;const lv=d.live[hz]||{},ra=(d.replayAll||{})[hz]||{};
    o+=`<div class="seg">${[["4h","未来 4 小时"],["24h","未来 24 小时"]].map(([k,t])=>`<button data-phz="${k}" class="${hz===k?"on":""}">${t}</button>`).join("")}</div>`;
    o+=`<div class="card"><h3>${ic("target")}预测记分卡<span class="sp"></span><span class="sub">${hz}</span></h3>
   <div class="grid"><div class="kv"><span>实时记录·准确率</span><b class="num">${lv.n?pc(lv.accuracy):"—"}</b></div><div class="kv"><span>已对账 / 待到期</span><b class="num">${lv.n||0} / ${lv.pending||0}</b></div><div class="kv"><span>Brier 分数</span><b class="num">${lv.brier!=null?lv.brier.toFixed(3):"—"}</b></div>
   <div class="kv"><span>历史回放·准确率</span><b class="num">${pc(ra.accuracy)}</b></div><div class="kv"><span>回放样本</span><b class="num">${ra.n||0}</b></div><div class="kv"><span>回放 Brier</span><b class="num">${ra.brier!=null?ra.brier.toFixed(3):"—"}</b></div></div>
   <div class="note" style="margin-top:8px">「实时记录」是上线后每条预测到期的真实对账；「历史回放」用同一模型回放最近 K 线，仅供参考。Brier 越低越好，0.25 等于瞎猜。</div></div>`;
    o+=`<div class="card"><h3>${ic("activity")}最新预测<span class="sp"></span><span class="sub">${tm(d.generatedAt)} 更新</span></h3><div class="list">`+d.syms.map(s=>{const l=(s.latest||{})[hz];const p=l?l.p:null;const up=p!=null&&p>=0.5;
    return `<div class="row tap" data-psym="${esc(s.sym)}"><div class="coin c-${esc(s.sym)}">${esc(s.sym)}</div><div class="mid"><b>${esc(s.sym)}/USDT <span class="mut num" style="font-weight:400">$${N(s.price)!=null?(s.price>=100?s.price.toFixed(2):s.price.toPrecision(4)):"—"}</span></b><span class="${N(s.chg24)>0?"pos":"neg"} num">24h ${sp(s.chg24)}</span></div>
    <div class="end" style="min-width:108px"><b class="${p==null?"":up?"pos":"neg"} num">${p==null?"—":(up?"看涨 ":"看跌 ")+pc(up?p:1-p,0)}</b><div class="pbar"><i style="width:${p==null?50:p*100}%"></i></div><span>上涨概率 ${pc(p,1)}</span></div>${ic("chevron-right","chev")}</div>`}).join("")+`</div></div>`;
    const cal=(lv.calib||[]);
    o+=`<div class="card"><h3>${ic("gauge")}校准度（实时记录）</h3><table class="tbl"><tr><th>预测区间</th><th>样本</th><th>平均预测</th><th>实际上涨</th></tr>${cal.map(c=>`<tr><td>${esc(c.range)}</td><td>${c.n}</td><td>${pc(c.avgP)}</td><td>${pc(c.hit)}</td></tr>`).join("")}</table><div class="note" style="margin-top:6px">校准好的模型：预测 60% 的那一组，实际大约 60% 上涨。样本满 30 条后才有参考意义。</div></div>`;
    const hs=(d.history||[]).filter(h=>h.hz===hz).slice(0,30);
    o+=`<div class="card"><h3>${ic("history")}预测记录</h3><div class="list">${hs.length?hs.map(h=>`<div class="row"><div class="coin sm c-${esc(h.sym)}">${esc(h.sym)}</div><div class="mid"><b class="num">上涨概率 ${pc(h.p,1)}</b><span>${tm(h.t0)} → ${tm(h.t1)} · 起点 ${N(h.p0)}</span></div><div class="end">${h.outcome==null?`<span class="badge n">${ic("clock")}待到期</span>`:((h.p>=.5)===(h.outcome===1)?`<span class="badge g">${ic("circle-check")}命中</span>`:`<span class="badge r">${ic("x")}未中</span>`)}</div></div>`).join(""):'<div class="empty">还没有记录，每整点自动生成</div>'}</div></div>`;
    o+=`<div class="card note">${ic("info")} ${esc(d.model)}。数据来自 OKX 公共行情（Kraken 备用），每小时由 Cloudflare 定时任务生成与对账，不占用交易服务器。概率只代表模型倾向，不构成投资建议。</div>`;
  }
  el.innerHTML=o;
  this.paintChart();
 },
 click(t,el){
  if(t.dataset.masset){this.curAsset=t.dataset.masset;this.render(el);return true}
  if(t.dataset.phz){this.hz=t.dataset.phz;this.render(el);return true}
  if(t.dataset.psym){const s=this.data.syms.find(x=>x.sym===t.dataset.psym);const l=(s.latest||{})[this.hz];const r=(this.data.replay[s.sym]||{})[this.hz]||{};
   U().detailSheet(`${s.sym} · ${this.hz} 预测`,l?{上涨概率:pc(l.p,1),预测时间:tm(l.t0),到期时间:tm(l.t1),起点价格:l.p0,"动量因子":l.feat.mom,"趋势因子(EMA50)":l.feat.trend,"RSI(14)":l.feat.rsi,"资金费率":l.feat.funding,"回放准确率":pc(r.accuracy),"回放样本":r.n,"回放 Brier":r.brier!=null?r.brier.toFixed(3):"—"}:{说明:"该周期暂无预测"});return true}return false},
 livePx(id){
  const q=this.liveQuotes[id];
  const p=(this.prices&&this.prices.items||[]).find(x=>x.id===id);
  const a=(this.market&&this.market.assets||[]).find(x=>x.id===id)||{};
  const price=(q&&q.price!=null)?q.price:(p&&p.price!=null?p.price:a.price);
  const ch=(q&&q.change24hPct!=null)?q.change24hPct:(p&&p.change24hPct!=null?p.change24hPct:a.change24hPct);
  const dec=(q&&q.decimals!=null)?q.decimals:((p&&p.decimals)!=null?p.decimals:(a.decimals||mkDec(price)));
  return {price,change24hPct:ch,source:(q&&q.source)||(p&&p.source)||a.tickerSource,decimals:dec,at:(q&&q.at)||(this.prices&&this.prices.generatedAtIct)};
 },
 applyQuotes(items,source,at){
  let any=false;
  for(const it of (items||[])){
    const price=mkNum(it.price);if(it.id==null||price==null)continue;
    const prev=this.liveQuotes[it.id];
    const dir=(prev&&prev.price!=null&&price!==prev.price)?Math.sign(price-prev.price):0;
    this.liveQuotes[it.id]={price,change24hPct:mkNum(it.change24hPct),source:it.source||source,decimals:it.decimals!=null?it.decimals:mkDec(price),dir,at:at||mkNowIct(),t:Date.now()};
    if(dir||!prev)any=true;
  }
  return any;
 },
 applyPricePayload(payload){
  if(!payload)return;
  this.prices=payload;
  const items=(this.prices&&this.prices.items)||[];
  if(!items.length)return;
  this.applyQuotes(items.map(it=>Object.assign({},it,{source:it.source||"relay"})),"relay",this.prices.generatedAtIct);
 },
 async fetchBundle(){
  try{
    const r=await fetch(DASH+"/api/bundle.json",{cache:"default",mode:"cors",credentials:"omit"});
    if(!r.ok)return false;
    const data=await r.json();
    if(data&&data.market)this.market=data.market;
    if(data&&data.prices)this.applyPricePayload(data.prices);
    const ids=(this.market&&(this.market.assetIds||(this.market.assets||[]).map(a=>a.id)))||[];
    if(ids.length&&!ids.includes(this.curAsset))this.curAsset=ids[0];
    return !!this.market;
  }catch(e){return false}
 },
 async fetchBinanceLive(){
  const symbols=JSON.stringify(Object.values(BINANCE_MAP));
  const urls=[
    "https://data-api.binance.vision/api/v3/ticker/24hr?symbols="+encodeURIComponent(symbols),
    "https://api.binance.com/api/v3/ticker/24hr?symbols="+encodeURIComponent(symbols)
  ];
  for(const url of urls){
    try{
      const r=await fetch(url,{cache:"no-store"});
      if(!r.ok)continue;
      const rows=await r.json();
      if(!Array.isArray(rows)||!rows.length)continue;
      const inv=Object.fromEntries(Object.entries(BINANCE_MAP).map(([k,v])=>[v,k]));
      const items=rows.map(row=>{
        const id=inv[row.symbol];if(!id)return null;
        const price=mkNum(row.lastPrice);
        return {id,price,change24hPct:mkNum(row.priceChangePercent),decimals:mkDec(price),source:url.includes("binance.vision")?"binance-vision":"binance"};
      }).filter(Boolean);
      this.applyQuotes(items,"binance",mkNowIct());
      return true;
    }catch(e){}
  }
  return false;
 },
 startLive(){
  this.stopLive();
  this._tick=setInterval(()=>this.tickLive(),2500);
  this._bundleTick=setInterval(()=>this.fetchBundle().then(ok=>{if(ok&&document.getElementById("mkRoot"))this.tickMarketDom()}),20000);
  this.tickLive();
 },
 stopLive(){
  if(this._tick)clearInterval(this._tick);
  if(this._bundleTick)clearInterval(this._bundleTick);
  this._tick=this._bundleTick=null;
 },
 async tickLive(){
  if(document.hidden||!document.getElementById("mkRoot")){if(!document.getElementById("mkRoot"))this.stopLive();return}
  await this.fetchBinanceLive();
  this.tickMarketDom();
 },
 tickMarketDom(){
  const market=this.market;if(!market||!document.getElementById("mkRoot"))return;
  const ids=market.assetIds||(market.assets||[]).map(a=>a.id);
  ids.forEach(id=>{
    const el=document.querySelector('.mk-asset[data-masset="'+id+'"]');if(!el)return;
    const lp=this.livePx(id);const d=lp.decimals||2;
    const s=el.querySelector(".s");
    const txt=lp.price==null?"—":mkFmtPrice(lp.price,d);
    const prev=s&&mkNum(s.dataset.px);
    const dir=(lp.price!=null&&prev!=null&&lp.price!==prev)?Math.sign(lp.price-prev):0;
    if(s){s.className="s "+mkCls(lp.change24hPct);mkSetTxt(s,esc(txt),dir);s.dataset.px=lp.price==null?"":String(lp.price)}
  });
  const a=(market.assets||[]).find(x=>x.id===this.curAsset)||{};
  const lp=this.livePx(this.curAsset);const d=lp.decimals||2;
  const priceEl=document.getElementById("mkPrice");if(!priceEl)return;
  const prevPx=mkNum(priceEl.dataset.px);
  const dir=(lp.price!=null&&prevPx!=null&&lp.price!==prevPx)?Math.sign(lp.price-prevPx):0;
  const htmlStr=mkPriceHtml(lp.price,d);
  if(priceEl.innerHTML!==htmlStr){priceEl.innerHTML=htmlStr;if(dir)mkFlash(priceEl,dir)}
  priceEl.dataset.px=lp.price==null?"":String(lp.price);
  const src=document.getElementById("mkSrc");
  if(src)src.textContent=(a.name||this.curAsset)+" · "+(lp.source||a.tickerSource||"—")+" · "+(lp.at||mkNowIct());
  const ch=lp.change24hPct;const chEl=document.getElementById("mkChg");
  if(chEl){
    const prevCh=mkNum(chEl.dataset.ch);
    const chDir=(ch!=null&&prevCh!=null&&ch!==prevCh)?Math.sign(ch-prevCh):dir;
    chEl.className="mk-chg "+mkCls(ch);
    const chHtml=`<span class="live">${mkArrow(ch)}24小时 ${mkPct(ch,2)}</span> · 7日 ${mkPct(a.change7dPct,2)}`;
    if(chEl.innerHTML!==chHtml){chEl.innerHTML=chHtml;if(chDir)mkFlash(chEl,chDir)}
    chEl.dataset.ch=ch==null?"":String(ch);
  }
  const line=document.getElementById("mkLine");
  if(line){const t=this.policyLine(a,lp);if(t)line.textContent=t}
  if(dir&&lp.price!=null)this.paintChart();
 },
 paintChart(){
  const svg=document.getElementById("mkChart");if(!svg||!this.market)return;
  const a=(this.market.assets||[]).find(x=>x.id===this.curAsset)||{};
  const lp=this.livePx(this.curAsset);
  const series=(a.chart7d||[]).map(r=>({y:r.p,x:r.d}));
  if(series.length&&lp.price!=null)series[series.length-1].y=lp.price;
  const col=(a.change7dPct||0)>=0?"#30d158":"#ff453a";
  mkDrawArea(svg,series.map(s=>({y:s.y})),col);
  const meta=document.getElementById("mkChartMeta");
  if(meta)meta.textContent=series.length?(`${series[0].x||""}  →  ${series[series.length-1].x||""}`):"暂无 7 日数据";
 },
 policyLine(a,lp){
  const bits=[a.line,a.blurb,a.headline,a.newsLine,a.view,a.outlook,a.comment,a.policy,a.news,a.take,a.summary,a.riskNote,a.oneLiner,a.note].filter(x=>typeof x==="string"&&x.trim()&&x.trim().length<280);
  if(!bits.length)return "";
  const text=bits[0].trim();
  if(/报\$|：/.test(text))return text;
  const id=a.id||this.curAsset;
  return `${id}：报${mkFmtPrice(lp.price,lp.decimals||2)}，${mkTrend(a.trend)}；${text}`;
 },
 marketHtml(){
  const market=this.market;
  if(!market)return `<div class="card mk-miss"><h3>${ic("chart-candlestick")}行情</h3><div class="note">行情数据暂未载入，下拉刷新或稍后再试。预测内容不受影响。</div></div>`;
  const ids=market.assetIds||(market.assets||[]).map(a=>a.id);
  if(ids.length&&!ids.includes(this.curAsset))this.curAsset=ids[0];
  const a=(market.assets||[]).find(x=>x.id===this.curAsset)||{};
  const lp=this.livePx(this.curAsset);const d=lp.decimals||2;
  const chips=[];
  if(a.atr!=null)chips.push(`<span class="chip">日ATR ${mkFmtPrice(a.atr,d)}</span>`);
  if(a.rsi!=null)chips.push(`<span class="chip">RSI ${Number(a.rsi).toFixed(1)}</span>`);
  if(a.trend)chips.push(`<span class="chip">${esc(mkTrend(a.trend))}</span>`);
  if(a.rank)chips.push(`<span class="chip">市值第 ${esc(a.rank)}</span>`);
  const sc=a.scenarios||{},probs=sc.probs||{},pick=sc.pick;
  const row=(clsN,title,prob,desc,key)=>`<div class="mk-scen ${clsN} ${pick===key?"on":""}"><div class="t">${title}${pick===key?" · 当前最可能":""}</div><div class="p">${desc} · 历史频率 ${prob==null?"—":Math.round(prob*100)+"%"}</div><div class="meter"><i style="width:${prob==null?0:Math.round(prob*100)}%"></i></div></div>`;
  const tfs=a.timeframes||{};
  const tfChips=["1h","4h","1d"].map(tf=>{const t=tfs[tf]||{};return `<span class="chip">${tf.toUpperCase()} ${esc(mkTrend(t.trend))} · RSI ${t.rsi??"—"}</span>`}).join("");
  const levels=[["下方支撑",a.support,"pos"],["上方压力",a.resistance,"neg"],["7日高点",a.high7d,""],["7日低点",a.low7d,""]].map(([k,v,c])=>`<div class="mk-lvl"><div class="k">${k}</div><div class="v num ${c}">${v==null?"—":mkFmtPrice(v,d)}</div></div>`).join("");
  const f=a.funding||{};
  const fund=f.ok?`资金费率 ${f.fundingRatePct==null?"—":((f.fundingRatePct>=0?"+":"")+Number(f.fundingRatePct).toFixed(4)+"%")} · 合约持仓量 ${f.openInterest??"—"}（只读）`:"资金费率 / 持仓量暂不可用";
  const s=market.scorecard||{};
  const line=this.policyLine(a,lp);
  const bp=sc.baseProbs||{};
  const assets=ids.map(id=>{
    const q=this.livePx(id);const dd=q.decimals||2;
    return `<button type="button" class="mk-asset ${id===this.curAsset?"on":""}" data-masset="${esc(id)}"><b>${esc(id)}</b><span class="s ${mkCls(q.change24hPct)}" data-px="${q.price==null?"":q.price}">${q.price==null?"—":mkFmtPrice(q.price,dd)}</span></button>`;
  }).join("");
  return `<section class="mk" id="mkRoot">
    <div class="mk-hd"><h2>行情</h2><span class="sub">公开行情 · 约 2.5 秒刷新</span></div>
    <div class="mk-assets" id="mkAssets">${assets}</div>
    <div class="card mk-hero">
      <div class="mk-kicker">${esc(a.name||this.curAsset)}</div>
      <div class="mk-price num" id="mkPrice" data-px="${lp.price==null?"":lp.price}">${mkPriceHtml(lp.price,d)}</div>
      <div class="mk-src" id="mkSrc">${esc((a.name||this.curAsset)+" · "+(lp.source||a.tickerSource||"—")+" · "+(lp.at||(this.prices&&this.prices.generatedAtIct)||market.generatedAtIct||""))}</div>
      <div class="mk-chg ${mkCls(lp.change24hPct)}" id="mkChg" data-ch="${lp.change24hPct==null?"":lp.change24hPct}"><span class="live">${mkArrow(lp.change24hPct)}24小时 ${mkPct(lp.change24hPct,2)}</span> · 7日 ${mkPct(a.change7dPct,2)}</div>
      <div class="mk-chips" id="mkChips">${chips.join("")}</div>
      ${line?`<div class="mk-line" id="mkLine">${esc(line)}</div>`:""}
      <div class="mk-chart-box"><div class="mk-chart-lab">近 7 日</div><svg id="mkChart" viewBox="0 0 440 160" preserveAspectRatio="none"></svg><div class="mk-chart-meta" id="mkChartMeta"></div></div>
    </div>
    <div class="card">
      <h3>未来 24 小时情景（历史频率）</h3>
      ${row("dn","先触及 −1 ATR",probs.down,sc.downPrice!=null?("看 "+mkFmtPrice(sc.downPrice,d)):"下行","down")}
      ${row("","24小时内不先触及 ±1 ATR",probs.side,"视为震荡","side")}
      ${row("up","先触及 +1 ATR",probs.up,sc.upPrice!=null?("看 "+mkFmtPrice(sc.upPrice,d)):"上行","up")}
      <div class="note" style="margin-top:10px">分档 ${esc(sc.regime||"—")}（样本 ${sc.regimeN??"—"}）· 模型样本 ${sc.modelN??"—"} · 无条件频率 上 ${bp.up==null?"—":Math.round(bp.up*100)+"%"} / 震 ${bp.side==null?"—":Math.round(bp.side*100)+"%"} / 下 ${bp.down==null?"—":Math.round(bp.down*100)+"%"}。这是历史频率，不是保证。不构成投资建议。</div>
    </div>
    <div class="card">
      <h3>关键价位与周期</h3>
      <div class="mk-chips">${tfChips}</div>
      <div class="mk-lvls">${levels}</div>
      <div class="note" style="margin-top:10px">${esc(fund)}</div>
    </div>
    <div class="card">
      <h3>行情记分卡</h3>
      <div class="grid g2"><div class="kv"><span>命中率</span><b class="num">${s.hitRate==null?"—":(s.hitRate*100).toFixed(1)+"%"}</b><span class="mk-kvsub">已兑现 ${s.nResolved||0} · 未到期 ${s.nOpen||0}</span></div><div class="kv"><span>Brier / 基础</span><b class="num">${s.brierModel==null?"—":s.brierModel.toFixed(3)}</b><span class="mk-kvsub">基础发生率 ${s.brierBase==null?"—":s.brierBase.toFixed(3)}</span></div></div>
      <div class="note" style="margin-top:8px">${esc(s.note||"样本少时分数不稳定。")}</div>
    </div>
    <div class="note mk-disc">数据来自公开行情接口的历史频率与技术指标整理。<b>不构成投资建议</b>，不能作为交易依据。</div>
  </section>`;
 }
};

function lines(series,colors,h=170,fmt){const w=340;const all=series.flat();const mn=Math.min(...all),mx=Math.max(...all),rg=mx-mn||1;const step=Math.max(1,Math.floor(series[0].length/340));
 const pts=s=>s.filter((_,i)=>i%step===0||i===s.length-1).map((v,i,arr)=>`${(i*w/(arr.length-1)).toFixed(1)},${(h-4-(v-mn)/rg*(h-8)).toFixed(1)}`).join(" ");
 return `<svg class="spark" style="height:${h}px" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${series.map((s,k)=>`<polyline points="${pts(s)}" fill="none" stroke="${colors[k]}" stroke-width="${k?1.4:2}" vector-effect="non-scaling-stroke" ${k?'stroke-dasharray="4 3"':""}/>`).join("")}</svg><div class="axis"><span>${fmt(mx)}</span><span>${fmt(mn)}</span></div>`}
// ===================== 合约模拟盘（纸面，不下真实订单） =====================
const usd=v=>{const n=N(v);if(n==null)return"—";const a=Math.abs(n).toFixed(2);return (n<0?"-":"")+"$"+a};
const usds=v=>{const n=N(v);if(n==null)return"—";return (n>0?"+":n<0?"-":"")+"$"+Math.abs(n).toFixed(2)};
const px=v=>{const n=N(v);if(n==null)return"—";return n>=100?n.toFixed(2):n>=1?n.toFixed(4):n.toPrecision(4)};
T.perp={data:null,
 async load(el,force){if(!this.data||force){el.innerHTML=hero("","合约模拟","纸面永续合约 · 不下真实订单 · 不需要钱包")+U().skel(3);el.querySelector(".thero").classList.add("perp");const d=await get("/perp/summary",{timeout:45000});if(!d.ok){el.innerHTML+=`<div class="alert r">${ic("triangle-alert")} ${esc(d.msg||"加载失败")}</div>`;return}this.data=d}this.render(el)},
 render(el){const d=this.data,a=d.account||{},st=d.stats||{},bt=d.backtest||{};
  let o=`<div class="thero perp"><h2>合约模拟<span class="paper-tag">模拟盘</span></h2><p>用币价预测的 4 小时概率开纸面仓，行情来自公开接口，不会下真实订单</p></div>`;
  o+=`<div class="alert y">${ic("triangle-alert")} ${esc(d.disclaimer||"这是合约模拟盘，不下真实订单，不需要钱包或密钥。")}${d.source?` 行情源：${esc(d.source==="hyperliquid"?"Hyperliquid":d.source)}。`:""}</div>`;
  if(a.halted)o+=`<div class="alert r">${ic("pause")} 今日亏损已触及权益 ${Math.round(((d.cfg||{}).dailyStopPct||0.05)*100)}% 的熔断线，已平掉持仓并暂停新开仓，要到下一个泰国时间 0 点才会恢复。</div>`;
  if(d.lastError)o+=`<div class="alert y">${ic("triangle-alert")} 最近一次记账：${esc(d.lastError)}</div>`;
  const chg=a.equity-a.start;
  o+=`<div class="card hero"><div class="sub">账户权益 · 起始 ${usd(a.start)}</div>
    <div class="big num ${chg>=0?"pos":"neg"}">${usd(a.equity)}</div>
    <div class="sub"><span class="${chg>=0?"pos":"neg"}">${usds(chg)}（${sp(a.equity/a.start-1)}）</span> · 可用 ${usd(a.cash)} · 保证金 ${usd(a.usedMargin)} · 浮盈亏 ${usds(a.uPnL)}</div>
    <div class="grid"><div class="kv"><span>已平仓</span><b class="num">${st.trades||0}</b></div>
    <div class="kv"><span>胜率</span><b class="num">${st.trades?pc(st.winRate,0):"—"}</b></div>
    <div class="kv"><span>最大回撤</span><b class="neg num">${pc(st.mdd,1)}</b></div>
    <div class="kv"><span>已实现盈亏</span><b class="num ${N(st.pnl)>=0?"pos":"neg"}">${usds(st.pnl)}</b></div>
    <div class="kv"><span>手续费</span><b class="num">${usd(st.fees)}</b></div>
    <div class="kv"><span>资金费</span><b class="num ${N(st.funding)>=0?"pos":"neg"}">${usds(st.funding)}</b></div></div>
    <div class="note" style="margin-top:8px">上次记账 ${tm(d.lastRun)} · 约每 15 分钟检查一次止盈止损</div></div>`;
  const cv=(d.curve||[]).map(x=>x.equity);
  o+=`<div class="card"><h3>${ic("trending-up")}权益曲线<span class="sp"></span><span class="sub">起始 ${usd(a.start)}</span></h3>${cv.length>1?lines([cv],["#0a84ff"],150,v=>usd(v)):'<div class="empty">还没有记账点，开仓或下次定时任务后会出现曲线</div>'}</div>`;
  const cfg=d.cfg||{};
  o+=`<div class="card"><h3>${ic("layers")}当前持仓<span class="sp"></span><span class="sub">${(d.open||[]).length}/${cfg.maxOpen||2}</span></h3>`;
  if(!(d.open||[]).length)o+=`<div class="empty">暂无持仓。开仓条件：4 小时上涨概率 ≥ ${pc(cfg.longP||0.58,0)} 且价格在 EMA50 上方（做多），或 ≤ ${pc(cfg.shortP||0.42,0)} 且在均线下方（做空）。</div>`;
  else o+=`<div class="list">`+d.open.map(p=>`<div class="row"><div class="coin c-${esc(p.sym)}">${esc(p.sym)}</div><div class="mid"><b>${esc(p.sym)} <span class="side ${p.side}">${p.side==="long"?"多":"空"}</span> · ${esc(p.lev)}x 逐仓</b><span>开仓 ${px(p.entry)} · 现价 ${px(p.mark)} · ${tm(p.openedAt)}</span></div><div class="end"><b class="${N(p.uPnL)>=0?"pos":"neg"} num">${usds(p.uPnL)}</b><span class="${N(p.uPnLPct)>=0?"pos":"neg"} num">${sp(p.uPnLPct)}</span></div></div>`).join("")+`</div>`;
  o+=`</div>`;
  const fields=d.fields||[], ed=d.cfg||{};
  const show=f=>{const v=ed[f.key];if(f.kind==="pct"){const x=Number(v)*100;return Number.isFinite(x)?(x%1?x.toFixed(1):String(x)):""; } return v==null?"":v;};
  o+=`<div class="card" id="perpParams"><h3>${ic("sliders-horizontal")}参数设置<span class="sp"></span><span class="sub">保存后用于新开仓</span></h3>
    <div class="note" style="margin-bottom:8px">已有持仓的保证金和杠杆不变；止盈止损、移动止盈、持仓时长和日亏损熔断按最新参数执行。起始资金只在重置后生效。保存需要管理员密钥。</div><div class="list">`;
  for(const f of fields){
    if(f.kind==="syms"){
      const sel=new Set(ed.syms||[]);
      o+=`<div class="prm" style="flex-wrap:wrap;align-items:flex-start"><div class="l" style="flex:1 1 100%"><b>${esc(f.label)}</b><span>${esc(f.hint||"")}</span></div><div class="sympick">`+(["BTC","ETH","SOL","BNB","XRP","DOGE","XAU"].map(s=>`<button type="button" class="chip ${sel.has(s)?"on":""}" data-perpsym="${s}">${s}</button>`).join(""))+`</div></div>`;
      continue;
    }
    if(f.kind==="bool"){
      o+=`<div class="prm"><div class="l"><b>${esc(f.label)}</b><span>${esc(f.hint||"")}</span></div><label class="sw"><input type="checkbox" id="pp-${esc(f.key)}" ${ed[f.key]?"checked":""}><span></span></label></div>`;
      continue;
    }
    o+=`<div class="prm"><div class="l"><b>${esc(f.label)}</b><span>${esc(f.hint||(f.min!=null?`范围 ${f.min}–${f.max}${f.unit?" "+f.unit:""}`:""))}</span></div>
      <input id="pp-${esc(f.key)}" type="number" inputmode="decimal" step="${f.step||1}" min="${f.min}" max="${f.max}" value="${esc(show(f))}"><span class="u">${esc(f.unit||"")}</span></div>`;
  }
  o+=`</div><div class="note" style="margin-top:8px">保证金模式固定为逐仓；手续费单边 0.045%；资金费率按行情源计提。名义仓位 = 保证金 × 杠杆。</div>
    <div class="btns"><button class="btn pri" id="perpSave">${ic("check")} 保存参数</button><button class="btn ghost" id="perpDefaults">${ic("rotate-ccw")} 恢复默认</button></div></div>`;
  const pl=d.paramLog||[];
  o+=`<div class="card" id="perpLog"><h3>${ic("history")}参数变更<span class="sp"></span><span class="sub">${pl.length} 条</span></h3>`;
  if(!pl.length)o+=`<div class="empty">还没有改过参数。保存或恢复默认后会在这里留下记录。</div>`;
  else o+=`<div class="list">`+pl.map(e=>`<div class="row"><div class="ic sig">${ic("sliders-horizontal")}</div><div class="mid"><b>${tm(e.at)}</b><span>${(e.changes||[]).map(c=>esc(c.label)+" "+esc(c.from)+" → "+esc(c.to)).join("；")||"无变化"}</span></div></div>`).join("")+`</div>`;
  o+=`</div>`;
  // 历史回放
  o+=`<div class="card"><h3>${ic("history")}历史回放<span class="sp"></span><span class="sub">同一规则 · 最近约 300 根 4 小时 K 线</span></h3>`;
  if(!bt||bt.ok===false)o+=`<div class="empty">${esc((bt&&bt.msg)||"回放尚未生成")}</div>`;
  else{
    const ov=bt.overall||{};
    o+=`<div class="sub" style="margin-bottom:8px">${tm(bt.from)} → ${tm(bt.to)} · ${bt.bars||0} 根 K 线 · 组合账户起始 ${usd((d.cfg||{}).startEquity||a.start||100)}</div>
      <div class="grid"><div class="kv"><span>回放权益</span><b class="num ${N(ov.equity)>=((d.cfg||{}).startEquity||100)?"pos":"neg"}">${usd(ov.equity)}</b></div>
      <div class="kv"><span>盈亏</span><b class="num ${N(ov.pnl)>=0?"pos":"neg"}">${usds(ov.pnl)}</b></div>
      <div class="kv"><span>收益率</span><b class="num ${N(ov.pnlPct)>=0?"pos":"neg"}">${sp(ov.pnlPct)}</b></div>
      <div class="kv"><span>交易次数</span><b class="num">${ov.trades||0}</b></div>
      <div class="kv"><span>胜率</span><b class="num">${pc(ov.winRate,0)}</b></div>
      <div class="kv"><span>最大回撤</span><b class="neg num">${pc(ov.mdd,1)}</b></div></div>`;
    const bcv=(bt.curve||[]).map(x=>x.equity);
    if(bcv.length>1)o+=`<div style="margin-top:10px">${lines([bcv],["#30d158"],140,v=>usd(v))}</div>`;
    const rows=Object.entries(bt.per||{});
    if(rows.length)o+=`<table class="tbl" style="margin-top:12px"><thead><tr><th>币种</th><th>交易</th><th>胜率</th><th>盈亏</th></tr></thead><tbody>`+rows.map(([s,r])=>`<tr><td>${esc(s)}</td><td class="num">${r.trades||0}</td><td class="num">${pc(r.winRate,0)}</td><td class="num ${N(r.pnl)>=0?"pos":"neg"}">${usds(r.pnl)}</td></tr>`).join("")+`</tbody></table>`;
    o+=`<div class="note" style="margin-top:10px">${esc(bt.note||"")}</div>`;
  }
  o+=`</div>`;
  const ts=d.trades||[];
  o+=`<div class="card"><h3>${ic("receipt")}成交记录<span class="sp"></span><span class="sub">${ts.length} 条</span></h3>`;
  if(!ts.length)o+=`<div class="empty">还没有模拟成交。系统会按预测信号自动记账。</div>`;
  else o+=`<div class="list">`+ts.map(t=>`<div class="row"><div class="ic ${t.action==="open"?"sig":(N(t.pnl)>=0?"buy":"sell")}">${ic(t.action==="open"?"play":(N(t.pnl)>=0?"trending-up":"trending-down"))}</div><div class="mid"><b>${esc(t.sym)} <span class="side ${t.side}">${t.side==="long"?"多":"空"}</span> ${t.action==="open"?"开仓":"平仓"}</b><span>${tm(t.at)} · ${esc(t.reason||"")} · ${px(t.price)}</span></div><div class="end">${t.action==="close"?`<b class="${N(t.pnl)>=0?"pos":"neg"} num">${usds(t.pnl)}</b><span>权益 ${usd(t.equity)}</span>`:`<b class="mut num">—</b><span>手续费 ${usd(t.fee)}</span>`}</div></div>`).join("")+`</div>`;
  o+=`</div>`;
  const rst=usd(a.nextStart||(d.cfg||{}).startEquity||a.start||100);
  o+=`<div class="btns"><button class="btn dng" id="perpReset">${ic("rotate-ccw")} 重置模拟盘</button></div>
    <div class="note" style="margin:10px 2px 20px">重置会把模拟资金恢复为 ${rst} 并清空成交（交易参数会保留），需要管理员密钥。历史回放会重新计算。这不会影响打新实盘或打新模拟盘。</div>`;
  el.innerHTML=o},
 async askKey(okText){
  let key=localStorage.getItem("wxlh_csadm")||"";
  if(key)return key;
  return await new Promise(res=>{
    U().sheet(`<h2>输入管理员密钥</h2><div class="note">不会出现在地址栏里。</div>
      <input class="search" id="perpAk" type="password" autocomplete="off" placeholder="管理员密钥">
      <div class="btns"><button class="btn" id="perpNo">取消</button><button class="btn pri" id="perpYes">${okText||"确定"}</button></div>`,
      b=>{b.querySelector("#perpNo").onclick=()=>{U().closeSheet();res(null)};
         const go=()=>{const v=b.querySelector("#perpAk").value.trim();U().closeSheet();res(v||null)};
         b.querySelector("#perpYes").onclick=go;
         b.querySelector("#perpAk").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();go()}});});
  });
 },
 readForm(){
  const fields=(this.data&&this.data.fields)||[]; const cfg={};
  for(const f of fields){
    if(f.kind==="syms"){cfg.syms=[...document.querySelectorAll("[data-perpsym].on")].map(x=>x.dataset.perpsym);continue}
    const el=document.getElementById("pp-"+f.key); if(!el)continue;
    if(f.kind==="bool"){cfg[f.key]=!!el.checked;continue}
    const n=Number(el.value);
    cfg[f.key]=f.kind==="pct"?n/100:n;
  }
  return cfg;
 },
 async askTotp(){
  return await new Promise(res=>{
    U().sheet(`<h2>输入谷歌验证码</h2><div class="note">管理操作还要验证器 6 位码。进站时用过的码不能再用，请等新码出现再输。</div>
      <input class="search" id="perpTotp" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="6 位码" style="text-align:center;font-size:22px;letter-spacing:6px">
      <div class="btns"><button class="btn" id="perpTotpNo">取消</button><button class="btn pri" id="perpTotpYes">确定</button></div>`,
      b=>{b.querySelector("#perpTotpNo").onclick=()=>{U().closeSheet();res(null)};
         const go=()=>{const v=b.querySelector("#perpTotp").value.trim();U().closeSheet();res(/^\d{6}$/.test(v)?v:null)};
         b.querySelector("#perpTotpYes").onclick=go;
         b.querySelector("#perpTotp").addEventListener("keydown",e=>{if(e.key==="Enter"){e.preventDefault();go()}});});
  });
 },
 async postAdmin(path,body,el,retryId){
  let key=await this.askKey("确定"); if(!key)return null;
  let r=await get(path,{method:"POST",headers:{"Content-Type":"application/json","X-Admin-Key":key},body:JSON.stringify(body||{})});
  if(!r.ok && (r.needTotp || /验证码/.test(r.msg||""))){
    const code=await this.askTotp(); if(!code)return null;
    r=await get(path,{method:"POST",headers:{"Content-Type":"application/json","X-Admin-Key":key,"X-Totp":code},body:JSON.stringify(body||{})});
    if(!r.ok && (r.needTotp || /验证码/.test(r.msg||"")))U().toast(r.msg||"验证码不对，等新码再试","err");
  }
  if(!r.ok && /密钥|管理员/.test(r.msg||"") && !/验证码/.test(r.msg||"") && localStorage.getItem("wxlh_csadm")){
    localStorage.removeItem("wxlh_csadm");
    U().toast("密钥无效，请重新输入","err");
    if(retryId)return this.click({id:retryId},el);
    return r;
  }
  if(r.ok&&key)localStorage.setItem("wxlh_csadm",key);
  return r;
 },
 async click(t,el){
  const ds=t.dataset||{};
  if(ds.perpsym){t.classList.toggle("on");return true}
  if(t.id==="perpSave"){
    const body=this.readForm();
    if(!(body.syms&&body.syms.length)){U().toast("至少选择 1 个交易品种","err");return true}
    if(body.longP<=body.shortP){U().toast("做多阈值必须高于做空阈值","err");return true}
    const ok=await U().confirmSheet({title:"保存合约参数？",body:"新参数用于之后的新开仓。已有持仓的保证金和杠杆不变。历史回放会按新规则重算。<br><br>需要管理员密钥。",okText:"保存"});
    if(ok===null)return true;
    U().toast("正在保存…");
    const r=await this.postAdmin("/perp/params",body,el,"perpSave");
    if(!r)return true;
    U().toast(r.ok?(r.msg||"已保存"):(r.msg||"保存失败"),r.ok?"ok":"err");
    if(r.ok){this.data=null;await this.load(el,true);const box=document.getElementById("perpParams");if(box)box.scrollIntoView({block:"start"})}
    return true;
  }
  if(t.id==="perpDefaults"){
    const ok=await U().confirmSheet({title:"恢复默认参数？",body:"会把杠杆、保证金、开仓阈值、止盈止损等全部恢复为初始值（100 USDC、3 倍、最多 2 笔等）。不影响当前模拟资金和成交记录，但历史回放会按默认规则重算。<br><br>需要管理员密钥。",okText:"恢复默认"});
    if(ok===null)return true;
    U().toast("正在恢复默认…");
    const r=await this.postAdmin("/perp/params",{defaults:true},el,"perpDefaults");
    if(!r)return true;
    U().toast(r.ok?(r.msg||"已恢复默认"):(r.msg||"失败"),r.ok?"ok":"err");
    if(r.ok){this.data=null;await this.load(el,true);const box=document.getElementById("perpParams");if(box)box.scrollIntoView({block:"start"})}
    return true;
  }
  if(t.id!=="perpReset")return false;
  const rst=usd(((this.data||{}).account||{}).nextStart||((this.data||{}).cfg||{}).startEquity||100);
  const body=`会把合约模拟盘的资金恢复为 ${rst}，并清空持仓和成交记录。当前交易参数会保留。历史回放会按最新行情重算。<br><br>需要管理员密钥。不影响打新实盘和打新模拟盘。`;
  const ok=await U().confirmSheet({title:"重置合约模拟盘？",body,okText:"继续",danger:true});
  if(ok===null)return true;
  U().toast("正在重置…");
  const r=await this.postAdmin("/perp/reset",{},el,"perpReset");
  if(!r)return true;
  U().toast(r.ok?(r.msg||"已重置"):(r.msg||"重置失败"),r.ok?"ok":"err");
  if(r.ok){this.data=null;this.load(el,true)}
  return true}
};
window.Tools=T;
})();
