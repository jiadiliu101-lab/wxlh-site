// 空投名单转账 — 两种方式取得名单（① 读取 TP 看板在 GitHub 上的当天名单；② 手动导入文件），
// 先逐地址预览、再模拟，模拟全部通过后才允许真实批量转账。名单里每个地址的数量各不相同。
// 私钥/助记词仍只在内存（沿用 ① 钱包导入的主钱包）。名单只含地址 + 数量。
// 防重复：真实模式下，广播成功的 (名单, 代币, 地址) 立刻记在本机 localStorage（只存地址和交易哈希），再次执行会跳过。
// 真实发送走流水线：一次性查余额/gas/nonce，nonce 递增连续广播（不逐笔等确认），广播完集中并行轮询回执。
export const LIST_URL = 'https://raw.githubusercontent.com/jiadiliu101-lab/TP_dashboard/main/airdrop/latest.json';
export const TP_PANEL = 'https://tp-dashboard-aeg.pages.dev/#airdrop';

const AMT = /^\d+(\.\d+)?$/;
/** 校验名单；返回 {rows:[{address,amount}], total} 或抛错。纯函数，ethers 由调用方传入。 */
export function validateList(ethers, doc) {
  if (!doc || !Array.isArray(doc.rows) || !doc.rows.length) throw new Error('名单为空或格式不对');
  if (!String(doc.date || '').trim()) throw new Error('名单缺少日期/名称');
  const seen = new Set(); const rows = []; let total = 0n;
  for (const r of doc.rows) {
    const a = String(r.address || '').trim();
    if (!/^0x[0-9a-fA-F]{40}$/.test(a) || !ethers.isAddress(a.toLowerCase())) throw new Error('名单里有无效地址：' + a.slice(0, 12));
    const k = a.toLowerCase(); if (seen.has(k)) throw new Error('名单里有重复地址：' + k.slice(0, 12));
    seen.add(k);
    const amt = String(r.amount ?? '').trim();
    if (!/^\d+(\.\d{1,18})?$/.test(amt) || /^0+(\.0+)?$/.test(amt)) throw new Error(`地址 ${k.slice(0, 10)}… 的数量无效：${amt}`);
    rows.push({ address: ethers.getAddress(k), amount: amt });
    total += ethers.parseUnits(amt, 18);
  }
  return { rows, total };
}
/** 解析手动导入的文件文本：JSON（{rows:[…]} 或数组）或 CSV/TXT（每行含一个 0x 地址，数量取该行最后一个数字列）。 */
export function parseListText(ethers, text, fileName = '') {
  const t = String(text || '').replace(/^﻿/, '').trim();
  if (!t) throw new Error('文件是空的');
  let doc;
  if (/^[\[{]/.test(t)) {
    const j = JSON.parse(t);
    doc = Array.isArray(j) ? { rows: j } : { ...j };
    doc.rows = (doc.rows || []).map(r => ({ address: r.address ?? r.to ?? r.addr, amount: r.amount ?? r.value ?? r.tp }));
  } else {
    const rows = [];
    for (const line of t.split(/\r?\n/)) {
      const f = line.split(/[,\t;]/).map(x => x.trim().replace(/^"|"$/g, ''));
      const ai = f.findIndex(x => /^0x[0-9a-fA-F]{40}$/.test(x));
      if (ai < 0) continue;                                   // 表头 / 合计 / 空行
      let amount = ''; for (let i = f.length - 1; i > ai; i--) if (AMT.test(f[i])) { amount = f[i]; break; }
      if (!amount) for (let i = ai - 1; i >= 0; i--) if (AMT.test(f[i]) && f[i].includes('.')) { amount = f[i]; break; }
      rows.push({ address: f[ai], amount });
    }
    doc = { rows };
  }
  const key = ethers.id(JSON.stringify(doc.rows)).slice(2, 10);
  doc.date = String(doc.date || '').trim() || ((fileName.match(/\d{4}-\d{2}-\d{2}/) || [])[0] ? (fileName.match(/\d{4}-\d{2}-\d{2}/)[0] + '-手动') : '手动-' + key);
  doc.snapshot = '手动导入：' + (fileName || '文件');
  doc.token = doc.token || '';
  const v = validateList(ethers, doc);
  doc.total = ethers.formatUnits(v.total, 18).replace(/\.0$/, '');
  return doc;
}

/**
 * 空投流水线广播（纯逻辑，deps 注入便于测试）。
 * items: 待发项数组；deps.broadcast(item, nonce) -> {hash}；deps.record(item, hash) 广播成功瞬间同步落记录；
 * deps.getReceipt(hash) -> receipt|null；deps.sleep(ms)；deps.onUpdate(item, state) 可选。
 * 广播失败：同 nonce 立即重发一次，仍失败则停下（不广播后续，避免 nonce 空洞），失败项单独返回。
 * 全部广播后每 pollMs 并行查全部未确认回执；status=0 记失败不自动重发；超时记 pending。
 * 返回 {broadcast:[{item,nonce,hash}], confirmed, failed:[{item,hash?,error,phase}], pending, notSent}
 */
export async function runAirdropPipeline(items, startNonce, deps) {
  const pollMs = deps.pollMs ?? 1000;
  const maxWaitMs = deps.maxWaitMs ?? 180000;
  const sleep = deps.sleep || (ms => new Promise(r => setTimeout(r, ms)));
  const now = deps.now || (() => Date.now());
  const broadcast = []; const failed = []; let notSent = [];
  let nonce = startNonce;
  for (let i = 0; i < items.length; i++) {
    const item = items[i]; let sent = null; let lastErr = null;
    for (let attempt = 0; attempt < 2 && !sent; attempt++) {
      try { sent = await deps.broadcast(item, nonce); }
      catch (e) { lastErr = e; }
    }
    if (!sent || !sent.hash) {
      failed.push({ item, nonce, phase: 'broadcast', error: lastErr });
      notSent = items.slice(i + 1);
      if (deps.onUpdate) deps.onUpdate(item, { st: 'broadcast-failed', nonce, error: lastErr });
      break;
    }
    deps.record(item, sent.hash);   // 广播成功瞬间先落本机记录，防刷新/重复点重复发
    const rec = { item, nonce, hash: sent.hash };
    broadcast.push(rec);
    if (deps.onUpdate) deps.onUpdate(item, { st: 'broadcast', nonce, hash: sent.hash });
    nonce++;
  }
  const pending = new Map(broadcast.map(r => [r.hash, r]));
  let confirmed = 0;
  const deadline = now() + maxWaitMs;
  while (pending.size && now() < deadline) {
    const recs = [...pending.values()];
    const receipts = await Promise.all(recs.map(r => Promise.resolve().then(() => deps.getReceipt(r.hash)).catch(() => null)));
    receipts.forEach((rc, i) => {
      if (!rc) return;
      const r = recs[i]; pending.delete(r.hash);
      if (Number(rc.status) === 1) { confirmed++; if (deps.onUpdate) deps.onUpdate(r.item, { st: 'confirmed', nonce: r.nonce, hash: r.hash, receipt: rc }); }
      else { failed.push({ item: r.item, nonce: r.nonce, hash: r.hash, phase: 'receipt', receipt: rc }); if (deps.onUpdate) deps.onUpdate(r.item, { st: 'receipt-failed', nonce: r.nonce, hash: r.hash, receipt: rc }); }
    });
    if (pending.size) await sleep(pollMs);
  }
  const pendingList = [...pending.values()];
  for (const r of pendingList) if (deps.onUpdate) deps.onUpdate(r.item, { st: 'pending', nonce: r.nonce, hash: r.hash });
  return { broadcast, confirmed, failed, pending: pendingList, notSent };
}

export function createAirdrop(d) {
  const { ethers, E, S, esc, short, $, provider, confirmDialog, logLine, explorerTx, download, chain, modeHtml, meta, createProgress } = d;
  let PG = null;
  const A = { doc: null, rows: [], tok: null, extra: [], simKey: null, last: null };
  const listKey = () => ethers.id([A.doc.date, A.tok.address.toLowerCase(), ...A.rows.map(r => r.address + ':' + r.amount)].join('|')).slice(0, 18);
  const sentKey = () => `airdrop:sent:${A.doc.date}:${A.tok.address.toLowerCase()}`;
  const sentGet = () => { try { return JSON.parse(localStorage.getItem(sentKey()) || '{}'); } catch { return {}; } };
  const sentSet = (a, tx) => { try { const m = sentGet(); m[a.toLowerCase()] = tx || true; localStorage.setItem(sentKey(), JSON.stringify(m)); } catch {} };

  function mount() {
    const host = $('tab-transfer'); if (!host || $('adCard')) return;
    host.insertAdjacentHTML('beforeend', `<div class="card" id="adCard">
      <h3>空投名单转账（按名单逐个地址发不同数量）</h3>
      <p class="hint">流程：<b>① 取得名单</b>（GitHub 读取 TP 看板当天名单，或手动导入文件）→ <b>② 预览</b>（逐个地址和数量）→ <b>③ 点「模拟空投转账」</b>跑一遍（不上链）→ 全部通过后 <b>④ 点「执行真实转账」</b>（需输入「确认」）。主钱包请先在「钱包」板块导入，链选 BSC。转完回 <a href="${TP_PANEL}" target="_blank" rel="noopener noreferrer">看板「空投」板块</a> 点「确认已完成」。</p>
      <div class="row"><button id="adLoad" class="primary">读取最新名单（GitHub）</button>
        <label class="btn" style="cursor:pointer">导入名单文件 <input id="adFile" type="file" accept=".csv,.json,.txt,text/csv,application/json,text/plain" hidden></label>
        <span class="muted">文件支持 CSV / TXT（每行含地址和数量）或 JSON；看板导出的「TP空投清单」可直接导入</span></div>
      <div id="adInfo" class="muted" style="margin:6px 0"></div>
      <div id="adTok"></div>
      <div class="row"><button id="adPreview" class="primary" disabled>预览（逐地址）</button><button id="adSim" class="primary" disabled>模拟空投转账（不上链）</button><button id="adReal" class="danger" disabled>执行真实转账（上链）</button><button id="adCsv" disabled>导出结果 CSV</button></div>
      <div id="adPrev"></div>
      <div class="tablewrap" style="max-height:420px;overflow:auto"><table id="adResult"></table></div></div>`);
    PG = createProgress($('adResult').parentNode);
    $('adLoad').onclick = loadRemote; $('adFile').onchange = loadFile; $('adPreview').onclick = () => preview(); $('adSim').onclick = () => send(false); $('adReal').onclick = () => send(true); $('adCsv').onclick = exportCsv;
  }

  function setDoc(doc, v) {
    A.doc = doc; A.rows = v.rows; A.simKey = null; A.last = null;
    const toks = chain().tokens ? [...chain().tokens] : [];
    try { toks.push(...JSON.parse(localStorage.getItem('hdtool.tokens.' + S.chainKey) || '[]')); } catch {}
    if (doc.contract && !toks.some(t => t.address.toLowerCase() === String(doc.contract).toLowerCase())) toks.unshift({ symbol: doc.token || 'TP', address: doc.contract });
    for (const x of A.extra) if (!toks.some(t => t.address.toLowerCase() === x.address.toLowerCase())) toks.push(x);
    const pick = String(doc.contract || '').toLowerCase();
    $('adTok').innerHTML = `<div class="row">代币 <select id="adTokSel">${doc.contract ? '' : '<option value="">— 请选择代币 —</option>'}${toks.map(t => `<option value="${esc(t.address)}" ${t.address.toLowerCase() === pick ? 'selected' : ''}>${esc(t.symbol)} · ${short(t.address)}</option>`).join('')}</select>${doc.contract ? `<span class="muted">名单指定：${esc(doc.token)} ${esc(doc.contract)}</span>` : '<span class="muted">手动导入的名单没有指定代币，请选择或在下面填合约地址</span>'}</div>
      <div class="row">其他代币合约 <input id="adCustom" type="text" style="width:100%;max-width:100%;box-sizing:border-box" placeholder="0x… 代币合约地址（数量按名单里的数字原样转）"><button id="adAddTok">添加并选用</button></div>`;
    $('adAddTok').onclick = addCustom;
    $('adInfo').innerHTML = `${esc(doc.snapshot || '')} · 名称/日期 <b>${esc(doc.date)}</b> · <b>${A.rows.length}</b> 个地址 · 合计 <b>${esc(doc.total)}</b> ${esc(doc.token || '')}`;
    $('adPreview').disabled = false; $('adSim').disabled = false; $('adReal').disabled = false; $('adCsv').disabled = false;
    $('adResult').innerHTML = ''; $('adPrev').innerHTML = '';
    logLine(`已载入空投名单 ${doc.date}：${A.rows.length} 个地址，合计 ${doc.total} ${doc.token || ''}`);
  }
  async function loadRemote() {
    try {
      $('adInfo').textContent = '读取中…';
      const r = await fetch(LIST_URL, { cache: 'no-store' }); if (!r.ok) throw new Error('读取失败 HTTP ' + r.status);
      const doc = await r.json(); if (!/^\d{4}-\d{2}-\d{2}$/.test(String(doc.date || ''))) throw new Error('名单缺少日期');
      setDoc(doc, validateList(ethers, doc));
    } catch (e) { $('adInfo').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
  }
  async function loadFile(ev) {
    const f = ev.target.files && ev.target.files[0]; ev.target.value = ''; if (!f) return;
    try {
      if (f.size > 2e6) throw new Error('文件太大');
      const doc = parseListText(ethers, await f.text(), f.name);
      setDoc(doc, validateList(ethers, doc));
    } catch (e) { $('adInfo').innerHTML = `<span class="err">导入失败：${esc(e.message)}</span>`; }
  }

  async function addCustom() {
    const a = $('adCustom').value.trim();
    if (!ethers.isAddress(a)) return alert('合约地址不正确');
    try {
      const m = await meta(a); const addr = ethers.getAddress(a.toLowerCase());
      if (!A.extra.some(x => x.address === addr)) A.extra.push({ symbol: m.symbol, address: addr });
      const sel = $('adTokSel'); let o = [...sel.options].find(x => x.value.toLowerCase() === addr.toLowerCase());
      if (!o) { o = document.createElement('option'); o.value = addr; o.textContent = `${m.symbol} · ${short(addr)}`; sel.appendChild(o); }
      sel.value = o.value; $('adCustom').value = '';
      logLine(`空投转账已选用代币 ${m.symbol}（${m.decimals} 位小数）${addr}`);
    } catch (e) { alert('读取代币信息失败：' + E.decodeErr(e)); }
  }

  async function plan() {
    if (!A.doc) throw new Error('请先取得名单（读取 GitHub 或导入文件）');
    if (!S.master) throw new Error('请先在「钱包」板块导入主钱包');
    if (Number(chain().chainId) !== 56) throw new Error('空投转账只支持 BSC 链，请在顶部把链切到 BSC');
    const addr = $('adTokSel').value; if (!ethers.isAddress(addr)) throw new Error('请先选择代币（或填合约地址并「添加并选用」）');
    const m = await meta(addr);
    A.tok = { address: addr, symbol: m.symbol, decimals: m.decimals };
    const wei = A.rows.map(r => ethers.parseUnits(r.amount, m.decimals));   // 小数位超出会直接抛错，不会四舍五入
    return { wei, total: wei.reduce((s, x) => s + x, 0n) };
  }

  async function preview(silent) {
    try {
      const { wei, total } = await plan(); const prov = provider();
      const bal = BigInt(await prov.call({ to: A.tok.address, data: E.ERC20.encodeFunctionData('balanceOf', [S.master.address]) }));
      const fee = await prov.getFeeData(); const gp = fee.gasPrice || 0n;
      let gasEach = 65000n;
      try { gasEach = await prov.estimateGas({ from: S.master.address, to: A.tok.address, data: E.ERC20.encodeFunctionData('transfer', [A.rows[0].address, wei[0]]) }); } catch {}
      const done = sentGet(); const todo = A.rows.filter(r => !done[r.address.toLowerCase()]).length;
      const gasCost = gasEach * 12n / 10n * BigInt(todo) * gp; const nat = await prov.getBalance(S.master.address);
      const enough = bal >= total, gasOk = nat >= gasCost;
      let cum = 0n;
      const lines = A.rows.map((r, i) => { cum += wei[i]; const sent = !!done[r.address.toLowerCase()];
        return `<tr><td>${i + 1}</td><td class="addr">${esc(r.address)}</td><td>${esc(r.amount)}</td><td>${sent ? '<span class="muted">已发过</span>' : '待发'}</td><td class="${bal >= cum ? 'ok' : 'err'}">${bal >= cum ? '够' : '不够'}</td></tr>`; }).join('');
      const html = `<table><tr><th>名单</th><th>代币</th><th>地址数</th><th>合计</th><th>主钱包 ${esc(A.tok.symbol)} 余额</th><th></th></tr>
        <tr><td>${esc(A.doc.date)}</td><td>${esc(A.tok.symbol)}<br><span class="mono muted">${esc(A.tok.address)}</span></td><td>${A.rows.length}（待发 ${todo}）</td><td><b>${ethers.formatUnits(total, A.tok.decimals)}</b></td><td>${ethers.formatUnits(bal, A.tok.decimals)}</td><td class="${enough ? 'ok' : 'err'}">${enough ? '足够' : '⚠ 不足'}</td></tr></table>
        <p>预估 gas 上限：<b>${ethers.formatEther(gasCost)} ${esc(chain().symbol)}</b> · 主钱包 ${ethers.formatEther(nat)} <span class="${gasOk ? 'ok' : 'err'}">${gasOk ? '够付 gas' : '⚠ gas 不足'}</span></p>
        ${A.doc.contract && A.tok.address.toLowerCase() !== String(A.doc.contract).toLowerCase() ? `<p class="err"><b>⚠ 当前代币不是名单指定的 ${esc(A.doc.token)}：</b>名单里的数量会按数字原样转成 ${esc(A.tok.symbol)}，请确认。</p>` : ''}
        <p class="hint">发送方：${esc(S.master.address)}${todo < A.rows.length ? ` · 本机记录里已有 ${A.rows.length - todo} 个地址发过，真实模式会自动跳过` : ''}</p>
        <div class="tablewrap" style="max-height:300px;overflow:auto"><table><tr><th>#</th><th>地址</th><th>数量</th><th>状态</th><th>累计所需 vs 余额</th></tr>${lines}</table></div>`;
      $('adPrev').innerHTML = `<div style="overflow-x:auto">${html}</div>`; return { wei, total, html, enough, gasOk, bal };
    } catch (e) { if (!silent) alert(e.message); return null; }
  }

  async function sendReal(p) {
    const prov = provider();
    const wallet = S.master.connect(prov);
    const done = sentGet();
    const rows = A.rows.map((t, i) => ({ to: t.address, amt: t.amount, wei: p.wei[i], idx: i,
      st: done[t.address.toLowerCase()] ? '已发过（跳过）' : '待广播',
      cls: done[t.address.toLowerCase()] ? 'muted' : 'warn',
      tx: typeof done[t.address.toLowerCase()] === 'string' ? done[t.address.toLowerCase()] : '', detail: '' }));
    const render = () => PG.render($('adResult'), () => { $('adResult').innerHTML = '<tr><th>#</th><th>地址</th><th>数量</th><th>状态</th><th>详情</th><th>交易</th></tr>' + rows.map((r, i) => `<tr><td>${i + 1}</td><td class="addr">${esc(r.to)}</td><td>${esc(r.amt)}</td><td class="${r.cls}">${esc(r.st)}</td><td style="white-space:normal">${esc(r.detail || '')}</td><td>${r.tx ? explorerTx(r.tx) : ''}</td></tr>`).join(''); });
    A.last = rows;
    const todo = rows.filter(r => !done[r.to.toLowerCase()]);
    const skip = rows.length - todo.length;
    PG.start(A.rows.length, '真实转账中（流水线广播）'); render();
    if (!todo.length) { PG.count({ ok: 0, fail: 0, skip }); PG.end(`成功 0 · 失败 0 · 跳过 ${skip} · 共 ${rows.length}`, 'ok'); alert(`${A.doc.date} 空投全部完成。请回看板「空投」板块点「确认已完成」。`); return; }
    // 一次性查：代币余额已在 preview 查过；这里一次查 gas 价、单笔 gas（按最大一笔估）、BNB 余额、起始 nonce
    let gasLimit, gasPrice, startNonce;
    try {
      PG.phase('一次性查 gas / 余额 / nonce…');
      const biggest = todo.reduce((a, b) => (b.wei > a.wei ? b : a), todo[0]);
      const [fee, est, nat, nonce] = await Promise.all([
        prov.getFeeData(),
        prov.estimateGas({ from: S.master.address, to: A.tok.address, data: E.ERC20.encodeFunctionData('transfer', [biggest.to, biggest.wei]) }).catch(() => 65000n),
        prov.getBalance(S.master.address),
        prov.getTransactionCount(S.master.address, 'pending'),
      ]);
      gasPrice = E.feeUnit(fee, chain().chainId);
      if (!gasPrice) throw new Error('读不到当前网络 gas 价格');
      gasLimit = E.gasPad(est);
      const need = gasLimit * gasPrice * BigInt(todo.length);
      if (nat < need) throw new Error(`主钱包 BNB 不足付全部 gas：有 ${ethers.formatEther(nat)}，需要约 ${ethers.formatEther(need)}`);
      startNonce = nonce;
    } catch (e) {
      PG.end('发送前检查失败，未广播任何一笔', 'err');
      logLine('空投流水线发送前检查失败：' + E.decodeErr(e));
      return alert('发送前检查失败，未广播任何一笔：' + E.decodeErr(e));
    }
    let broadcastCount = 0;
    const res = await runAirdropPipeline(todo, startNonce, {
      pollMs: 1000, maxWaitMs: 180000,
      broadcast: async (r, nonce) => {
        PG.at(r.idx + 1, `广播 ${short(r.to)} → ${r.amt} ${A.tok.symbol}（nonce ${nonce}）`);
        const sent = await wallet.sendTransaction({ to: A.tok.address, data: E.ERC20.encodeFunctionData('transfer', [r.to, r.wei]), value: 0n, nonce, gasLimit, gasPrice, chainId: chain().chainId });
        broadcastCount++;
        return { hash: sent.hash };
      },
      record: (r, hash) => sentSet(r.to, hash),
      getReceipt: (hash) => prov.getTransactionReceipt(hash),
      onUpdate: (r, u) => {
        if (u.hash) r.tx = u.hash;
        if (u.st === 'broadcast') { r.st = '已广播，等待确认'; r.cls = 'warn'; r.detail = `nonce ${u.nonce}`; PG.phase(`已广播 ${broadcastCount}/${todo.length}，集中查回执…`); }
        else if (u.st === 'confirmed') { r.st = '成功'; r.cls = 'ok'; r.detail = `已确认 区块 ${u.receipt.blockNumber} · nonce ${u.nonce}`; }
        else if (u.st === 'receipt-failed') { r.st = '链上失败'; r.cls = 'err'; r.detail = `回执 status=0（已回滚，未转出）· nonce ${u.nonce}，请核对后单独补发`; }
        else if (u.st === 'broadcast-failed') { r.st = '广播失败'; r.cls = 'err'; r.detail = `同 nonce ${u.nonce} 重发仍失败，已停下后续广播：${E.decodeErr(u.error)}`; }
        else if (u.st === 'pending') { r.st = '等待确认超时'; r.cls = 'err'; r.detail = '已广播，可能仍在打包，请先到区块浏览器核对，勿重发'; }
        PG.count({ ok: rows.filter(x => x.st === '成功').length, fail: rows.filter(x => x.cls === 'err').length, skip });
        render();
      },
    });
    for (const r of res.notSent) { r.st = '未执行'; r.cls = 'muted'; r.detail = '前面广播失败后已停止，未广播'; }
    const ok = res.confirmed, fail = res.failed.length + res.pending.length;
    PG.count({ ok, fail, skip }); render();
    PG.end(`成功 ${ok} · 失败 ${fail} · 跳过 ${skip} · 共 ${rows.length}${res.notSent.length ? `，未广播 ${res.notSent.length}` : ''}`, fail || res.notSent.length ? 'err' : 'ok');
    logLine(`空投流水线结束：广播 ${res.broadcast.length} · 成功 ${ok} · 失败 ${res.failed.length} · 待确认 ${res.pending.length} · 跳过 ${skip} · 未广播 ${res.notSent.length}`);
    if (!fail && !res.notSent.length && ok + skip === rows.length) alert(`${A.doc.date} 空投全部完成。请回看板「空投」板块点「确认已完成」。`);
    else alert(`空投未全部完成：成功 ${ok}，失败/待确认 ${fail}，未广播 ${res.notSent.length}。失败地址已在表中单独列出，请先到区块浏览器核对，不要直接整批重发。`);
  }


  async function send(real) {   // 两个独立按钮：模拟 / 真实，不再依赖顶部「模式」下拉
    const p = await preview(); if (!p) return;
    if (real) {
      if (A.simKey !== listKey()) return alert('真实转账前必须先在「模拟」模式把这份名单、这个代币完整模拟一遍并全部通过。\n请先点「模拟空投转账」。');
      if (!p.enough) return alert('主钱包代币余额不足，已停止');
      if (!p.gasOk) return alert('主钱包 gas 不足，已停止');
    }
    const rules = real ? '<p class="hint">流水线发送：一次性查余额、gas 和 nonce，按 nonce 递增连续广播，不逐笔等确认；广播完集中查回执。广播成功的地址立刻记在本机，重复点不会重复发。全部回执成功才算完成；有失败会单独列出，先到区块浏览器核对，不要直接重发。</p>'
      : '<p class="hint">模拟：对每个地址做一次 estimateGas / eth_call，不会广播。余额不足的地址会显示失败。全部通过后才能进行真实转账。</p>';
    if (!await confirmDialog(real ? '确认空投转账（真实）' : '确认空投转账（模拟）', `<p><b>${real ? '真实转账：会上链，不可撤回' : '模拟：不上链'}</b></p>` + p.html + rules, { requireType: real, okText: real ? '确认广播' : '开始模拟' })) return;
    if (real) return sendReal(p);
    const prov = provider(); const ctx = { wallet: S.master.connect(prov), mode: real ? 'real' : 'sim', chainId: chain().chainId, scope: {}, onPhase: t => PG.phase(t) };
    const done = sentGet(); const rows = [];
    const render = () => PG.render($('adResult'), () => { $('adResult').innerHTML = '<tr><th>#</th><th>地址</th><th>数量</th><th>状态</th><th>详情</th><th>交易</th></tr>' + rows.map((r, i) => `<tr${r.cur ? ' class="cur"' : ''}><td>${i + 1}</td><td class="addr">${esc(r.to)}</td><td>${esc(r.amt)}</td><td class="${r.cls}">${esc(r.st)}</td><td style="white-space:normal">${esc(r.detail || '')}</td><td>${r.tx ? explorerTx(r.tx) : ''}</td></tr>`).join(''); });
    A.last = rows; let ok = 0, fail = 0, skip = 0, stopped = false, cum = 0n;
    PG.start(A.rows.length, real ? '真实转账中' : '模拟中');
    for (let i = 0; i < A.rows.length && !stopped; i++) {
      const t = A.rows[i]; cum += p.wei[i];
      if (rows.length) { rows[rows.length - 1].cur = false; PG.count({ ok, fail, skip }); }
      const row = { to: t.address, amt: t.amount, st: '进行中…', cls: 'warn', cur: true }; rows.push(row);
      PG.at(i + 1, `${short(t.address)} → ${t.amount} ${A.tok.symbol}`);
      if (real && done[t.address.toLowerCase()]) { Object.assign(row, { st: '已发过（跳过）', cls: 'muted', tx: typeof done[t.address.toLowerCase()] === 'string' ? done[t.address.toLowerCase()] : '' }); skip++; render(); continue; }
      render();
      if (!real && p.bal < cum) { fail++; Object.assign(row, { st: '模拟失败', cls: 'err', detail: `代币余额不足：累计需要 ${ethers.formatUnits(cum, A.tok.decimals)}，主钱包只有 ${ethers.formatUnits(p.bal, A.tok.decimals)}` }); render(); continue; }
      try {
        const r = await E.sendOrSim(ctx, { to: A.tok.address, data: E.ERC20.encodeFunctionData('transfer', [t.address, p.wei[i]]), value: 0n }, `空投 ${t.amount} ${A.tok.symbol} → ${t.address}`);
        if (r.status === 'ok') { Object.assign(row, { st: real ? '成功' : '模拟通过', cls: 'ok', detail: r.detail, tx: r.tx }); ok++; if (real) sentSet(t.address, r.tx); }
        else {
          fail++; Object.assign(row, { st: real ? (r.pending ? '等待超时' : '失败') : '模拟失败', cls: 'err', detail: r.detail, tx: r.tx }); render();
          if (real) { stopped = true; logLine('空投转账失败，已停止（先到区块浏览器核对，不要直接重发）：' + r.detail); }
        }
      } catch (e) { fail++; Object.assign(row, { st: real ? '失败' : '模拟失败', cls: 'err', detail: E.decodeErr(e) }); if (real) { stopped = true; logLine('空投转账异常，已停止：' + E.decodeErr(e)); } }
      render();
    }
    if (rows.length) rows[rows.length - 1].cur = false;
    PG.count({ ok, fail, skip }); render();
    PG.end(`成功 ${ok} · 失败 ${fail} · 跳过 ${skip} · 共 ${A.rows.length}${stopped ? '，出错后已停止' : ''}`, fail ? 'err' : 'ok');
    if (stopped) { for (let j = rows.length; j < A.rows.length; j++) rows.push({ to: A.rows[j].address, amt: A.rows[j].amount, st: '未执行', cls: 'muted', detail: '前面失败后已停止' }); render(); }
    logLine(`空投转账${real ? '' : '模拟'}结束：成功 ${ok} · 失败 ${fail} · 跳过 ${skip} · 共 ${A.rows.length}${stopped ? '，已中途停止' : ''}`);
    if (!real) {
      if (fail === 0 && ok === A.rows.length) { A.simKey = listKey(); alert(`模拟全部通过（${ok}/${A.rows.length}）。现在可以点「执行真实转账」。`); }
      else { A.simKey = null; alert(`模拟有 ${fail} 个地址未通过，请看下表的详情；全部通过后才能真实转账。`); }
    } else if (!stopped && fail === 0) alert(`${A.doc.date} 空投全部完成。请回看板「空投」板块点「确认已完成」。`);
  }

  function exportCsv() {
    if (!A.doc) return;
    const rows = A.last && A.last.length ? A.last : A.rows.map(r => ({ to: r.address, amt: r.amount, st: '', tx: '' }));
    download(`airdrop_${A.doc.date}.csv`, ['address,amount,status,tx', ...rows.map(r => [r.to, r.amt, r.st || '', r.tx || ''].join(','))].join('\n'));
  }
  return { init: mount };
}
