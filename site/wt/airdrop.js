// 空投名单转账 — 读取 TP 看板每日空投名单（GitHub airdrop/latest.json），用主钱包按名单逐个地址转币。
// 名单里每个地址的数量各不相同，所以不用「每个子钱包相同数量」的批量转账。
// 私钥/助记词仍只在内存（沿用 ① 钱包导入的主钱包）。名单只含地址 + 数量，不含备注。
// 防重复：真实模式下，成功的 (日期, 代币, 地址) 记在本机 localStorage（只存地址和交易哈希），再次执行会跳过。
export const LIST_URL = 'https://raw.githubusercontent.com/jiadiliu101-lab/TP_dashboard/main/airdrop/latest.json';
export const TP_PANEL = 'https://tp-dashboard-aeg.pages.dev/airdrop.html';

/** 校验名单；返回 {rows:[{address,amount}], total} 或抛错。纯函数，ethers 由调用方传入。 */
export function validateList(ethers, doc) {
  if (!doc || !Array.isArray(doc.rows) || !doc.rows.length) throw new Error('名单为空或格式不对');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(doc.date || ''))) throw new Error('名单缺少日期');
  const seen = new Set(); const rows = []; let total = 0n;
  for (const r of doc.rows) {
    const a = String(r.address || '');
    if (!/^0x[0-9a-fA-F]{40}$/.test(a) || !ethers.isAddress(a.toLowerCase())) throw new Error('名单里有无效地址：' + a.slice(0, 12));
    const k = a.toLowerCase(); if (seen.has(k)) throw new Error('名单里有重复地址：' + k.slice(0, 12));
    seen.add(k);
    const amt = String(r.amount || '');
    if (!/^\d+(\.\d{1,18})?$/.test(amt) || /^0+(\.0+)?$/.test(amt)) throw new Error(`地址 ${k.slice(0, 10)}… 的数量无效：${amt}`);
    rows.push({ address: ethers.getAddress(k), amount: amt });
    total += ethers.parseUnits(amt, 18);
  }
  return { rows, total };
}

export function createAirdrop(d) {
  const { ethers, E, S, esc, short, $, provider, confirmDialog, logLine, explorerTx, download, chain, modeHtml, meta } = d;
  const A = { doc: null, rows: [], tok: null, extra: [] };
  const sentKey = () => `airdrop:sent:${A.doc.date}:${A.tok.address.toLowerCase()}`;
  const sentGet = () => { try { return JSON.parse(localStorage.getItem(sentKey()) || '{}'); } catch { return {}; } };
  const sentSet = (a, tx) => { try { const m = sentGet(); m[a.toLowerCase()] = tx || true; localStorage.setItem(sentKey(), JSON.stringify(m)); } catch {} };

  function mount() {
    const host = $('tab-transfer'); if (!host || $('adCard')) return;
    host.insertAdjacentHTML('beforeend', `<div class="card" id="adCard">
      <h3>空投名单转账（读取 TP 看板当天名单）</h3>
      <p class="hint">从 GitHub 读取最新空投名单，<b>按名单里每个地址各自的数量</b>用主钱包转账（先在「① 钱包导入」导入主钱包，链选 BSC）。转完后回 <a href="${TP_PANEL}" target="_blank" rel="noopener noreferrer">TP 空投面板</a> 点「确认已完成」。</p>
      <div class="row"><button id="adLoad" class="primary">读取最新名单</button><span id="adInfo" class="muted"></span></div>
      <div id="adTok"></div>
      <div class="row"><button id="adPreview" class="primary" disabled>预览（汇总 + Gas）</button><button id="adSend" class="danger" disabled>执行空投转账</button><button id="adCsv" disabled>导出结果 CSV</button></div>
      <div id="adPrev"></div>
      <div class="tablewrap" style="max-height:420px"><table id="adResult"></table></div></div>`);
    $('adLoad').onclick = load; $('adPreview').onclick = () => preview(); $('adSend').onclick = send; $('adCsv').onclick = exportCsv;
  }

  async function load() {
    try {
      $('adInfo').textContent = '读取中…';
      const r = await fetch(LIST_URL, { cache: 'no-store' }); if (!r.ok) throw new Error('读取失败 HTTP ' + r.status);
      const doc = await r.json(); const v = validateList(ethers, doc);
      A.doc = doc; A.rows = v.rows;
      const toks = chain().tokens ? [...chain().tokens] : [];
      try { toks.push(...JSON.parse(localStorage.getItem('hdtool.tokens.' + S.chainKey) || '[]')); } catch {}
      if (!toks.some(t => t.address.toLowerCase() === String(doc.contract).toLowerCase())) toks.unshift({ symbol: doc.token || 'TP', address: doc.contract });
      for (const x of A.extra) if (!toks.some(t => t.address.toLowerCase() === x.address.toLowerCase())) toks.push(x);
      $('adTok').innerHTML = `<div class="row">代币 <select id="adTokSel">${toks.map(t => `<option value="${esc(t.address)}" ${t.address.toLowerCase() === String(doc.contract).toLowerCase() ? 'selected' : ''}>${esc(t.symbol)} · ${short(t.address)}</option>`).join('')}</select><span class="muted">名单指定：${esc(doc.token)} ${esc(doc.contract)}</span></div>
        <div class="row">其他代币合约 <input id="adCustom" type="text" style="width:100%;max-width:100%;box-sizing:border-box" placeholder="0x… 代币合约地址（数量按名单里的数字原样转）"><button id="adAddTok">添加并选用</button></div>`;
      $('adAddTok').onclick = addCustom;
      $('adInfo').innerHTML = `日期 <b>${esc(doc.date)}</b> · ${esc(doc.snapshot || '')} · <b>${A.rows.length}</b> 个地址 · 合计 <b>${esc(doc.total)}</b> ${esc(doc.token)}`;
      $('adPreview').disabled = false; $('adSend').disabled = false; $('adCsv').disabled = false;
      $('adResult').innerHTML = ''; $('adPrev').innerHTML = '';
      logLine(`已读取空投名单 ${doc.date}：${A.rows.length} 个地址，合计 ${doc.total} ${doc.token}`);
    } catch (e) { $('adInfo').innerHTML = `<span class="err">${esc(e.message)}</span>`; }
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
    if (!A.doc) throw new Error('请先读取名单');
    if (!S.master) throw new Error('请先在「① 钱包导入」导入主钱包');
    if (Number(chain().chainId) !== 56) throw new Error('空投转账只支持 BSC 链，请在顶部把链切到 BSC');
    const addr = $('adTokSel').value; const m = await meta(addr);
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
      const html = `<table><tr><th>日期</th><th>代币</th><th>地址数</th><th>合计</th><th>主钱包余额</th><th></th></tr>
        <tr><td>${esc(A.doc.date)}</td><td>${esc(A.tok.symbol)}<br><span class="mono muted">${esc(A.tok.address)}</span></td><td>${A.rows.length}（待发 ${todo}）</td><td><b>${ethers.formatUnits(total, A.tok.decimals)}</b></td><td>${ethers.formatUnits(bal, A.tok.decimals)}</td><td class="${enough ? 'ok' : 'err'}">${enough ? '足够' : '⚠ 不足'}</td></tr></table>
        <p>预估 gas 上限：<b>${ethers.formatEther(gasCost)} ${esc(chain().symbol)}</b> · 主钱包 ${ethers.formatEther(nat)} <span class="${gasOk ? 'ok' : 'err'}">${gasOk ? '够付 gas' : '⚠ gas 不足'}</span></p>
        ${A.tok.address.toLowerCase() !== String(A.doc.contract).toLowerCase() ? `<p class="err"><b>⚠ 当前代币不是名单指定的 ${esc(A.doc.token)}：</b>名单里的数量会按数字原样转成 ${esc(A.tok.symbol)}，请确认。</p>` : ''}<p class="hint">发送方：${esc(S.master.address)}${todo < A.rows.length ? ` · 本机记录里已有 ${A.rows.length - todo} 个地址发过，会自动跳过` : ''}</p>`;
      $('adPrev').innerHTML = `<div class="tablewrap" style="overflow-x:auto">${html}</div>`; return { wei, total, html, enough, gasOk };
    } catch (e) { if (!silent) alert(e.message); return null; }
  }

  async function send() {
    const p = await preview(); if (!p) return;
    if (!p.enough) return alert('主钱包代币余额不足，已停止');
    if (!p.gasOk && S.mode === 'real') return alert('主钱包 gas 不足，已停止');
    const rules = '<p class="hint">按名单顺序逐笔发送；每笔 estimateGas 加 20% 缓冲，上一笔回执成功才发下一笔。失败会停下让你选择。成功的地址会记在本机，重复点不会重复发。</p>';
    if (!await confirmDialog(S.mode === 'real' ? '确认空投转账（真实）' : '确认空投转账（模拟）', modeHtml() + p.html + rules, { requireType: S.mode === 'real', okText: S.mode === 'real' ? '确认广播' : '开始模拟' })) return;
    const prov = provider(); const ctx = { wallet: S.master.connect(prov), mode: S.mode, chainId: chain().chainId, scope: {} };
    const done = sentGet(); const rows = [];
    const render = () => $('adResult').innerHTML = '<tr><th>#</th><th>地址</th><th>数量</th><th>状态</th><th>详情</th><th>交易</th></tr>' + rows.map((r, i) => `<tr><td>${i + 1}</td><td class="addr">${esc(r.to)}</td><td>${esc(r.amt)}</td><td class="${r.cls}">${esc(r.st)}</td><td style="white-space:normal">${esc(r.detail || '')}</td><td>${r.tx ? explorerTx(r.tx) : ''}</td></tr>`).join('');
    A.last = rows; let ok = 0, fail = 0, skip = 0, stopped = false;
    for (let i = 0; i < A.rows.length && !stopped; i++) {
      const t = A.rows[i]; const row = { to: t.address, amt: t.amount, st: '进行中…', cls: 'warn' }; rows.push(row);
      if (S.mode === 'real' && done[t.address.toLowerCase()]) { Object.assign(row, { st: '已发过（跳过）', cls: 'muted', tx: typeof done[t.address.toLowerCase()] === 'string' ? done[t.address.toLowerCase()] : '' }); skip++; render(); continue; }
      render();
      try {
        const r = await E.sendOrSim(ctx, { to: A.tok.address, data: E.ERC20.encodeFunctionData('transfer', [t.address, p.wei[i]]), value: 0n }, `空投 ${t.amount} ${A.tok.symbol} → ${t.address}`);
        if (r.status === 'ok') { Object.assign(row, { st: S.mode === 'sim' ? '模拟通过' : '成功', cls: 'ok', detail: r.detail, tx: r.tx }); ok++; if (S.mode === 'real') sentSet(t.address, r.tx); }
        else {
          fail++; Object.assign(row, { st: r.pending ? '等待超时' : '失败', cls: 'err', detail: r.detail, tx: r.tx }); render();
          if (S.mode === 'real') { stopped = true; logLine('空投转账失败，已停止（先到区块浏览器核对，不要直接重发）：' + r.detail); }
        }
      } catch (e) { fail++; Object.assign(row, { st: '失败', cls: 'err', detail: E.decodeErr(e) }); if (S.mode === 'real') { stopped = true; logLine('空投转账异常，已停止：' + E.decodeErr(e)); } }
      render();
    }
    if (stopped) { for (let j = rows.length; j < A.rows.length; j++) rows.push({ to: A.rows[j].address, amt: A.rows[j].amount, st: '未执行', cls: 'muted', detail: '前面失败后已停止' }); render(); }
    logLine(`空投转账${S.mode === 'sim' ? '模拟' : ''}结束：成功 ${ok} · 失败 ${fail} · 跳过 ${skip} · 共 ${A.rows.length}${stopped ? '，已中途停止' : ''}`);
    if (!stopped && fail === 0) alert(`${A.doc.date} 空投${S.mode === 'sim' ? '（模拟）' : ''}全部完成。请回 TP 空投面板点「确认已完成」。`);
  }

  function exportCsv() {
    if (!A.doc) return;
    const rows = A.last && A.last.length ? A.last : A.rows.map(r => ({ to: r.address, amt: r.amount, st: '', tx: '' }));
    download(`airdrop_${A.doc.date}.csv`, ['address,amount,status,tx', ...rows.map(r => [r.to, r.amt, r.st || '', r.tx || ''].join(','))].join('\n'));
  }
  return { init: mount };
}
