// 随机认购板块（独立于其他板块）：一个账号（助记词/xprv 的 /0）既出资又做固定推荐人，
// 子地址由同一助记词按序号派生，每个子地址只认购一单（10/50/…U，档位金额从链上读取）。
// 助记词/私钥只在内存；本板块只把公钥地址、计划参数、交易哈希存在 localStorage 的 randsub: 命名空间。
export function createRandSub(d) {
  let PG = null;
  const { ethers, E, S, esc, short, $, provider, confirmDialog, logLine, explorerTx, explorerAddr, download, inviterEligible } = d;
  const NS = 'randsub:';
  const K = { book: NS + 'book', plan: NS + 'plan' };
  const R = { root: null, kind: '', prefix: '', funder: null, subs: new Map(), plan: null, results: {}, simOk: null, running: false, stop: false, tiers: [], cfg: null, refElig: null, dappId: 'tokenplus', useMaster: false };
  // 出资方：默认是本板块账号 /0（同时是固定推荐人）；勾选「用 ① 主钱包出资」后只把出资改成 ① 的主钱包，推荐人仍是 /0
  const masterW = () => (typeof d.getMaster === 'function' && d.getMaster()) || null;
  const payer = () => R.useMaster ? (masterW() ? masterW().connect(provider('bsc')) : null) : R.funder; // 勾选主钱包但未导入时返回 null，绝不悄悄换回 /0
  const payerTag = () => (R.useMaster && masterW()) ? '① 主钱包' : '本板块 /0';

  const lsGet = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const BSC = 'bsc';
  const prov = () => provider(BSC);
  const dappP = () => S.presets.dapps.find(x => x.id === R.dappId) || S.presets.dapps.find(x => x.id === 'tokenplus');
  const contracts = () => dappP().contracts;
  const sym = () => dappP().payTokenSymbol || 'uuuuu';
  const savedVer = sv => (sv && sv.dappId) || 'tokenplus-old'; // 12-01 之前保存的计划都属于旧版合约
  const ERC = E.ERC20;
  const SUB_IF = new ethers.Interface([
    'function getConfig() view returns (uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256)',
    'function tierBought(address,uint8) view returns (bool)',
    'function subscribe(uint8)',
    'function subscribeOpen() view returns (bool)'
  ]);
  const BIND_IF = new ethers.Interface(['function isBound(address) view returns (bool)', 'function bind(address)']);
  const TP_IF = new ethers.Interface(['function price() view returns (uint256)']);
  const fmtU = w => { const s = ethers.formatUnits(w, 18); return s.replace(/\.0$/, ''); };
  const has = () => !!R.root;

  // ---------- 随机数 / 计划 ----------
  function seedNum(str) { let h = 2166136261; for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { let a = seedNum(seed); return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const gcd = (a, b) => b ? gcd(b, a % b) : a;
  const randSeed = () => [...crypto.getRandomValues(new Uint8Array(5))].map(b => b.toString(16).padStart(2, '0')).join('');
  // 返回 { orders:[tierId...], sum, leftover }；exact=true 时必须凑满
  function makePlan({ total, tiers, seed, exact }) {
    if (!tiers.length) throw new Error('请至少勾选一个档位');
    const amts = tiers.map(t => t.u);
    const g = amts.reduce(gcd);
    if (exact && total % g !== 0) throw new Error(`总额 ${total} 无法由所选档位（${amts.join('/')} U）凑出：必须是 ${g} 的整数倍。可取消「必须刚好凑满」允许有剩余。`);
    const T = Math.floor(total / g);
    if (T > 200000) throw new Error('总额过大（最大 1,000,000 U）');
    const units = tiers.map(t => t.u / g);
    const reach = new Uint8Array(T + 1); reach[0] = 1;
    for (let r = 1; r <= T; r++) for (const u of units) if (r >= u && reach[r - u]) { reach[r] = 1; break; }
    let target = T;
    if (!reach[T]) {
      if (exact) throw new Error(`所选档位凑不出总额 ${total} U`);
      while (target > 0 && !reach[target]) target--;
    }
    if (target <= 0) throw new Error('总额小于最小档位，无法下单');
    const rand = rng(seed); const orders = []; let rem = target;
    while (rem > 0) {
      const opts = tiers.map((t, i) => ({ t, u: units[i] })).filter(o => rem >= o.u && reach[rem - o.u]);
      const pick = opts[Math.floor(rand() * opts.length)];
      orders.push(pick.t.id); rem -= pick.u;
      if (orders.length > 300) throw new Error('需要的订单数超过 300，请减小总额或勾选更大的档位');
    }
    const sum = orders.reduce((s, id) => s + tiers.find(t => t.id === id).u, 0);
    return { orders, sum, leftover: total - sum };
  }
  function shuffled(arr, seed) { const a = [...arr], r = rng(seed + ':order'); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

  // ---------- 账号 / 派生 ----------
  function deriveAt(i) {
    const node = R.root.deriveChild(i);
    return new ethers.Wallet(node.privateKey, prov());
  }
  function importAccount() {
    const raw = $('rsSecret').value.trim().replace(/\s+/g, ' ');
    const prefix = $('rsPrefix').value.trim() || "m/44'/60'/0'/0";
    if (!raw) return alert('请粘贴这个账号的助记词或 xprv');
    try {
      let root, kind;
      if (/^[xt]prv[1-9A-HJ-NP-Za-km-z]{80,}$/.test(raw)) { root = ethers.HDNodeWallet.fromExtendedKey(raw); kind = 'xprv'; if (!root.privateKey) throw new Error('这是 xpub，不能签名'); }
      else if (/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) throw new Error('本板块需要助记词或 xprv（要用它派生子地址），不接受单个私钥');
      else { if (!ethers.Mnemonic.isValidMnemonic(raw)) throw new Error('助记词无效'); root = ethers.HDNodeWallet.fromPhrase(raw, undefined, prefix); kind = 'mnemonic'; }
      R.root = root; R.kind = kind; R.prefix = prefix; R.subs.clear(); R.simOk = null;
      R.funder = deriveAt(0);
      $('rsSecret').value = '';
      logLine(`随机认购：已导入账号 ${R.funder.address}（${prefix}/0，出资 + 固定推荐人）`);
      afterImport();
    } catch (e) { alert('导入失败：' + e.message); }
  }
  async function afterImport() {
    renderAccount(); updateButtons(); await loadChainInfo(); renderAccount(); updateButtons();
    const saved = lsGet(K.plan);
    if (saved && saved.funder && saved.funder.toLowerCase() !== R.funder.address.toLowerCase()) {
      $('rsResume').innerHTML = `<span class="err">本机保存的计划属于另一个账号（${esc(short(saved.funder))}），与当前账号不同；生成新计划会覆盖它。</span>`;
    } else if (saved && saved.funder && savedVer(saved) !== R.dappId) {
      $('rsResume').innerHTML = `<span class="warn">本机保存的计划属于「${esc(savedVer(saved) === 'tokenplus-old' ? '旧版测试合约' : '正式版合约')}」，与当前选择的合约版本不同，未恢复。需要继续旧计划请先切换上方的合约版本。</span>`;
    } else if (saved && saved.funder) {
      applySavedParams(saved);
      $('rsResume').innerHTML = `<span class="ok">已找到同一账号的已保存计划，已恢复参数。点「生成/重新随机」会得到新计划；直接「模拟」可续跑，已完成的地址会自动跳过。</span>`;
      R.plan = saved.plan; R.results = saved.results || {}; renderPlan();
    }
  }
  function applySavedParams(s) {
    $('rsTotal').value = s.total; $('rsStart').value = s.start; $('rsSeed').value = s.seed;
    $('rsExact').checked = !!s.exact; $('rsShuffle').checked = !!s.shuffle;
    if (s.gasBnb) $('rsGas').value = s.gasBnb;
    if (s.prefix) $('rsPrefix').value = s.prefix;
    R.tiers = R.tiers.map(t => ({ ...t, on: (s.tierIds || []).includes(t.id) }));
    renderTiers();
  }

  // ---------- 链上信息 ----------
  async function loadChainInfo() {
    const p = prov(), c = contracts();
    try {
      const cfg = SUB_IF.decodeFunctionResult('getConfig', await p.call({ to: c.subscription, data: SUB_IF.encodeFunctionData('getConfig') }));
      const prev = new Map(R.tiers.map(t => [t.id, t.on]));
      R.tiers = [0, 1, 2].map(id => { const w = cfg[id]; const u = Number(ethers.formatUnits(w, 18)); return { id, w, u, on: prev.has(id) ? prev.get(id) : u <= 100 }; });
      renderTiers();
    } catch (e) { $('rsTiers').innerHTML = `<span class="err">读取档位失败：${esc(E.decodeErr(e))}</span>`; }
    if (!R.funder) return;
    try {
      R.refElig = await inviterEligible(p, { contracts: c }, R.funder.address);
      if (!payer()) { R.funderBal = null; return; }
      const fa = payer().address;
      const [tok, bnb] = await Promise.all([
        p.call({ to: c.payToken, data: ERC.encodeFunctionData('balanceOf', [fa]) }).then(BigInt), p.getBalance(fa)]);
      R.funderBal = { tok, bnb };
    } catch (e) { R.refElig = { ok: false, why: '读取失败：' + E.decodeErr(e) }; }
  }
  function renderTiers() {
    $('rsTiers').innerHTML = R.tiers.map(t => `<label class="pill" style="margin-right:6px"><input type="checkbox" data-rt="${t.id}" ${t.on ? 'checked' : ''}> 第${t.id + 1}档 ${fmtU(t.w)} U${t.u > 100 ? ' ⚠' : ''}</label>`).join('') +
      (R.tiers.some(t => t.u > 100) ? '<div class="warn" style="margin-top:6px">⚠ 链上第 3 档当前是 ' + fmtU(R.tiers[2].w) + ' U（不是 100 U）。默认不勾选，需要请自行确认。</div>' : '');
    $('rsTiers').querySelectorAll('[data-rt]').forEach(el => el.onchange = () => { R.tiers[Number(el.dataset.rt)].on = el.checked; invalidate(); });
  }
  function renderAccount() {
    if (!R.funder) { $('rsAcct').innerHTML = '<span class="muted">未导入账号</span>'; return; }
    const c = contracts(), fb = R.funderBal;
    const ref = R.refElig ? (R.refElig.ok ? `<span class="ok">推荐人资格 ✔ ${esc(R.refElig.why)}</span>` : `<span class="err">⚠ ${esc(R.refElig.why)}</span>`) : '<span class="muted">检查中…</span>';
    const pay = R.useMaster ? (masterW() ? `<div>出资账号（① 主钱包）：<span class="mono">${explorerAddr(masterW().address, BSC)}</span></div>` : '<div class="err">已勾选用主钱包出资，但「① 钱包导入」里还没有导入主钱包</div>') : '';
    $('rsAcct').innerHTML = `<div>${R.useMaster ? '固定推荐人（本板块 /0）' : '出资账号 = 固定推荐人'}：<span class="mono">${explorerAddr(R.funder.address, BSC)}</span></div>${pay}
      <div class="hint">${R.useMaster ? '主钱包余额' : '路径 ' + esc(R.prefix) + '/0'} · ${esc(sym())} ${fb ? fmtU(fb.tok) : '…'} · BNB ${fb ? ethers.formatEther(fb.bnb) : '…'} · 支付代币 ${esc(short(c.payToken))}</div><div>${ref}</div>`;
  }

  // ---------- 计划 ----------
  const params = () => {
    const total = Math.trunc(Number($('rsTotal').value));
    const start = Math.trunc(Number($('rsStart').value));
    if (!Number.isFinite(total) || total <= 0 || total > 1000000) throw new Error('总金额必须是 1–1,000,000 的整数（U）');
    if (!Number.isFinite(start) || start < 1 || start > 1e6) throw new Error('起始序号必须 ≥ 1（0 是出资账号本身）');
    const tiers = R.tiers.filter(t => t.on);
    const gasBnb = $('rsGas').value.trim();
    if (gasBnb && !/^\d+(\.\d+)?$/.test(gasBnb)) throw new Error('gas 预算格式不对');
    return { total, start, tiers, tierIds: tiers.map(t => t.id), seed: $('rsSeed').value.trim() || randSeed(), exact: $('rsExact').checked, shuffle: $('rsShuffle').checked, gasBnb };
  };
  function invalidate() { R.simOk = null; updateButtons(); }
  function generate(reroll) {
    if (!R.funder) return alert('请先导入账号');
    try {
      if (reroll || !$('rsSeed').value.trim()) $('rsSeed').value = randSeed();
      const pr = params();
      const mp = makePlan({ total: pr.total, tiers: pr.tiers, seed: pr.seed, exact: pr.exact });
      R.plan = { ...mp, params: pr };
      R.results = {}; R.simOk = null;
      persist();
      renderPlan(); updateButtons();
      logLine(`随机认购：生成计划，${mp.orders.length} 单，合计 ${mp.sum} U，种子 ${pr.seed}`);
    } catch (e) { alert(e.message); }
  }
  const slotAddr = i => { if (!R.subs.has(i)) R.subs.set(i, deriveAt(i)); return R.subs.get(i); };
  function slots() {
    const pr = R.plan.params;
    return R.plan.orders.map((tid, k) => {
      const index = pr.start + k; const w = slotAddr(index); const t = R.tiers.find(x => x.id === tid);
      return { k, index, path: `${R.prefix}/${index}`, address: w.address, wallet: w, tier: tid, w: t.w, u: t.u };
    });
  }
  function persist() {
    if (!R.plan || !R.funder) return;
    const pr = R.plan.params;
    lsSet(K.plan, { dappId: R.dappId, funder: R.funder.address, prefix: R.prefix, total: pr.total, start: pr.start, seed: pr.seed, exact: pr.exact, shuffle: pr.shuffle, gasBnb: pr.gasBnb, tierIds: pr.tierIds, plan: { orders: R.plan.orders, sum: R.plan.sum, leftover: R.plan.leftover, params: { ...pr, tiers: pr.tiers.map(t => ({ id: t.id, u: t.u })) } }, results: R.results });
    const sl = R.subs.size ? slots() : [];
    lsSet(K.book, { entries: [{ index: 0, path: `${R.prefix}/0`, address: R.funder.address, label: '出资账号/推荐人' }, ...sl.map(s => ({ index: s.index, path: s.path, address: s.address, label: '随机认购 #' + s.index }))] });
  }
  function renderPlan() {
    const el = $('rsPlan'); if (!R.plan) { el.innerHTML = ''; return; }
    const pr = R.plan.params;
    let rows = '';
    if (R.funder) {
      rows = slots().map(s => { const r = R.results[s.address.toLowerCase()] || {}; return rowHtml(s, r); }).join('');
    } else {
      rows = R.plan.orders.map((tid, k) => `<tr><td>${pr.start + k}</td><td class="muted">导入账号后显示</td><td>${(R.plan.params.tiers.find(t => t.id === tid) || {}).u} U</td><td>—</td><td></td></tr>`).join('');
    }
    const counts = {}; R.plan.orders.forEach(id => { const u = (pr.tiers.find(t => t.id === id) || {}).u; counts[u] = (counts[u] || 0) + 1; });
    const paint = html => PG ? PG.render(el, () => { el.innerHTML = html; }) : (el.innerHTML = html);
    paint(`<p>种子 <span class="mono">${esc(pr.seed)}</span> · ${R.plan.orders.length} 单 · 合计 <b>${R.plan.sum}</b> U${R.plan.leftover ? ` · 剩余 <b class="warn">${R.plan.leftover}</b> U 未分配` : ' · 刚好凑满'} · ${Object.entries(counts).map(([u, n]) => `${u}U×${n}`).join('，')}</p>
      <div class="tablewrap" style="max-height:340px"><table><tr><th>序号</th><th>地址</th><th>档位</th><th>状态</th><th>交易</th></tr>${rows}</table></div>`);
  }
  function rowHtml(s, r) {
    const tx = Object.entries(r.txs || {}).map(([k, h]) => `${k}:${explorerTx(h, BSC)}`).join(' ');
    const cls = r.status === 'done' ? 'ok' : r.status === 'failed' ? 'err' : r.status === 'skip' ? 'muted' : r.status === 'simok' ? 'ok' : 'warn';
    return `<tr${r.status === 'running' ? ' class="cur"' : ''}><td>${s.index}</td><td class="addr">${explorerAddr(s.address, BSC)}</td><td>${s.u} U</td><td class="${cls}" style="white-space:normal">${esc(r.text || '待处理')}</td><td style="white-space:normal">${tx}</td></tr>`;
  }
  function setRes(s, patch) { const k = s.address.toLowerCase(); const { tx, ...rest } = patch; const r = R.results[k] = Object.assign({ txs: {} }, R.results[k], rest); if (tx) Object.assign(r.txs, tx); renderPlan(); }

  // ---------- 链上读取 ----------
  async function readState(p, c, addr, tierW) {
    const call = (to, data) => p.call({ to, data });
    const bought = [];
    for (let t = 0; t < 3; t++) bought.push(!!SUB_IF.decodeFunctionResult('tierBought', await call(c.subscription, SUB_IF.encodeFunctionData('tierBought', [addr, t])))[0]);
    const [tok, bnb, bound, allow] = await Promise.all([
      call(c.payToken, ERC.encodeFunctionData('balanceOf', [addr])).then(BigInt), p.getBalance(addr),
      call(c.binding, BIND_IF.encodeFunctionData('isBound', [addr])).then(r => !!BIND_IF.decodeFunctionResult('isBound', r)[0]),
      call(c.payToken, ERC.encodeFunctionData('allowance', [addr, c.subscription])).then(BigInt)]);
    return { bought, tok, bnb, bound, allow };
  }
  async function gasBudget(p) {
    const pr = R.plan.params;
    if (pr.gasBnb) return ethers.parseEther(pr.gasBnb);
    const fee = await p.getFeeData(); const gp = fee.gasPrice || 1000000000n;
    const use = gp * 3n > 200000000n ? gp * 3n : 200000000n; // 至少 0.2 gwei
    return use * 1000000n; // 约 100 万 gas（bind + approve + subscribe，含余量）
  }

  // ---------- 执行（模拟 / 真实） ----------
  async function runAll(mode) {
    if (!R.plan || !R.funder) return alert('请先导入账号并生成计划');
    if (R.running) return;
    R.running = true; R.stop = false; updateButtons();
    const p = prov(), c = contracts(); const sim = mode === 'sim';
    const pr = R.plan.params; const log = [];
    try {
      const sl = slots();
      const budget = await gasBudget(p);
      const fee = await p.getFeeData(); const gp = fee.gasPrice || 0n;
      // 预检：账号资格 / 档位金额 / TP 价格 / 出资余额
      const elig = await inviterEligible(p, { contracts: c }, R.funder.address); R.refElig = elig;
      const cfg = SUB_IF.decodeFunctionResult('getConfig', await p.call({ to: c.subscription, data: SUB_IF.encodeFunctionData('getConfig') }));
      for (const s of sl) if (cfg[s.tier] !== s.w) throw new Error('链上档位金额与计划不一致（合约配置已变），请重新生成计划');
      let open = null; try { open = !!SUB_IF.decodeFunctionResult('subscribeOpen', await p.call({ to: c.subscription, data: SUB_IF.encodeFunctionData('subscribeOpen') }))[0]; } catch { /* 旧合约没有该开关 */ }
      if (open === false) throw new Error('认购合约当前已关闭（subscribeOpen=false），已停止');
      const price = TP_IF.decodeFunctionResult('price', await p.call({ to: c.tp, data: TP_IF.encodeFunctionData('price') }))[0];
      const states = new Array(sl.length);
      for (let i = 0; i < sl.length; i += 6) await Promise.all(sl.slice(i, i + 6).map((s, j) => readState(p, c, s.address, s.w).then(r => { states[i + j] = r; })));
      $('rsSummary').innerHTML = '<p class="muted">已读取链上状态，开始逐个地址' + (sim ? '模拟' : '执行') + '…</p>';
      let needTok = 0n, needBnb = 0n, todo = 0;
      sl.forEach((s, i) => { const st = states[i]; if (st.bought.some(Boolean)) return; todo++; if (st.tok < s.w) needTok += s.w - st.tok; if (st.bnb < budget) needBnb += budget - st.bnb; });
      if (R.useMaster && !masterW()) throw new Error('已勾选用主钱包出资，但还没有在「① 钱包导入」导入主钱包');
      const PW = payer();
      const fb = { tok: BigInt(await p.call({ to: c.payToken, data: ERC.encodeFunctionData('balanceOf', [PW.address]) })), bnb: await p.getBalance(PW.address) };
      R.funderBal = fb; renderAccount();
      const fundGas = BigInt(todo) * 2n * 80000n * gp * 12n / 10n;
      const tokOk = fb.tok >= needTok, bnbOk = fb.bnb >= needBnb + fundGas;
      const pre = `<p><b>预检</b>：待认购 ${todo} 个地址 · 需转入 ${esc(sym())} <b>${fmtU(needTok)}</b>（出资账号 ${payerTag()} ${esc(short(PW.address))} 有 ${fmtU(fb.tok)}）<span class="${tokOk ? 'ok' : 'err'}"> ${tokOk ? '足够' : '不足'}</span> · 需转入 BNB <b>${ethers.formatEther(needBnb)}</b> + 转账 gas ≈ ${ethers.formatEther(fundGas)}（有 ${ethers.formatEther(fb.bnb)}）<span class="${bnbOk ? 'ok' : 'err'}"> ${bnbOk ? '足够' : '不足'}</span><br>
        推荐人 ${esc(short(R.funder.address))}：<span class="${elig.ok ? 'ok' : 'err'}">${esc(elig.why)}</span> · TP 价格 ${ethers.formatUnits(price, 18)}${price === 0n ? ' <span class="warn">（为 0，认购可能失败）</span>' : ''} · 每地址 gas 预算 ${ethers.formatEther(budget)} BNB</p>`;
      $('rsPre').innerHTML = pre;
      if (!sim) {
        if (!elig.ok) throw new Error('推荐人（出资账号）尚未认购，合约会拒绝绑定，已停止。请先用该账号认购一单。');
        if (!tokOk || !bnbOk) throw new Error('出资账号余额不足，已停止');
      }
      const fctx = { wallet: PW, mode, chainId: S.chains[BSC].chainId, scope: {}, nextNonce: null, onPhase: t => PG.phase(t) };
      let fnonce = sim ? 0 : await p.getTransactionCount(PW.address, 'pending');
      fctx.nextNonce = async () => fnonce++;
      let order = sl.map((s, i) => i); if (pr.shuffle) order = shuffled(order, pr.seed);
      let okN = 0, skipN = 0, failN = 0;
      PG.start(order.length, sim ? '模拟中' : '执行中');
      for (let oi = 0; oi < order.length; oi++) {
        if (R.stop) { log.push('已手动停止'); break; }
        const i = order[oi], s = sl[i], st = states[i];
        PG.count({ ok: okN, skip: skipN, fail: failN }); PG.at(oi + 1, `序号 ${s.index} ${short(s.address)} 认购 ${s.u} U`);
        const prev = R.results[s.address.toLowerCase()] || {};
        if (st.bought.some(Boolean)) {
          const which = st.bought.map((b, k) => b ? k + 1 : 0).filter(Boolean);
          setRes(s, { status: 'skip', text: `已认购第${which.join('/')}档，跳过（一个地址只能认购一单）` }); skipN++; continue;
        }
        setRes(s, { status: 'running', text: sim ? '模拟中…' : '执行中…' });
        const sctx = { wallet: s.wallet, mode, chainId: S.chains[BSC].chainId, scope: {}, nextNonce: null, onPhase: t => PG.phase(t) };
        let sn = sim ? 0 : await p.getTransactionCount(s.address, 'pending'); sctx.nextNonce = async () => sn++;
        const notes = [];
        try {
          const step = async (ctx, label, tx, key, simExpectFail) => {
            const r = await E.sendOrSim(ctx, tx, `[${s.index}] ${label}`);
            if (r.tx) setRes(s, { tx: { [key]: r.tx } });
            if (r.status === 'fail') throw new Error(`${label}：${r.detail}`);
            if (r.status === 'sim-fail') { if (simExpectFail) { notes.push(`${label}：模拟无法验证（依赖前序步骤上链）`); return r; } throw new Error(`${label}：模拟回滚 ${r.detail}`); }
            notes.push(`${label}：${r.detail}`); return r;
          };
          if (st.tok < s.w) await step(fctx, `转入 ${fmtU(s.w - st.tok)} ${sym()}`, { to: c.payToken, data: ERC.encodeFunctionData('transfer', [s.address, s.w - st.tok]), value: 0n }, 'U');
          else notes.push(`地址已有足额 ${sym()}，跳过转入`);
          if (st.bnb < budget) await step(fctx, `转入 gas ${ethers.formatEther(budget - st.bnb)} BNB`, { to: s.address, value: budget - st.bnb }, 'gas');
          else notes.push('地址已有足够 BNB，跳过');
          if (!st.bound) await step(sctx, `绑定推荐人 ${short(R.funder.address)}`, { to: c.binding, data: BIND_IF.encodeFunctionData('bind', [R.funder.address]), value: 0n }, 'bind', false);
          else notes.push('已绑定（推荐人无法在链上读取，若不是你的账号请自行核对）');
          if (st.allow < s.w) await step(sctx, `授权 ${fmtU(s.w)} ${sym()}（确切金额）`, { to: c.payToken, data: ERC.encodeFunctionData('approve', [c.subscription, s.w]), value: 0n }, 'approve', false);
          await step(sctx, `认购第${s.tier + 1}档（${s.u} U）`, { to: c.subscription, data: SUB_IF.encodeFunctionData('subscribe', [s.tier]), value: 0n }, 'sub', sim);
          if (!sim) {
            const chk = SUB_IF.decodeFunctionResult('tierBought', await p.call({ to: c.subscription, data: SUB_IF.encodeFunctionData('tierBought', [s.address, s.tier]) }))[0];
            if (!chk) throw new Error('认购交易已确认但链上 tierBought 仍为否，已停止');
            setRes(s, { status: 'done', text: `已认购第${s.tier + 1}档（${s.u} U）` }); okN++; persist();
          } else { setRes(s, { status: 'simok', text: '模拟通过：' + notes.join('；') }); okN++; }
        } catch (e) {
          setRes(s, { status: 'failed', text: E.decodeErr(e) }); failN++; persist();
          if (!sim) { log.push('真实执行中出错，已停止：' + E.decodeErr(e)); break; }
        }
        persist();
        if (!sim && oi < order.length - 1) { const lo = Number($('rsDelayMin').value) || 0, hi = Math.max(lo, Number($('rsDelayMax').value) || 0); if (hi > 0) { const ms = (lo + Math.random() * (hi - lo)) * 1000; PG.phase(`按设定随机间隔等待约 ${Math.round(ms / 1000)} 秒`); await sleep(ms); } }
      }
      PG.count({ ok: okN, skip: skipN, fail: failN });
      PG.end(`成功 ${okN} · 跳过 ${skipN} · 失败 ${failN}${log.length ? ' · ' + log.join('；') : ''}`, failN ? 'err' : 'ok');
      const done = failN === 0 && !R.stop && (!sim || (tokOk && bnbOk && elig.ok));
      if (sim) { R.simOk = done ? simSig() : null; }
      $('rsSummary').innerHTML = `<p class="${failN ? 'err' : 'ok'}">${sim ? '模拟' : '执行'}完成：成功 ${okN} · 跳过 ${skipN} · 失败 ${failN}${log.length ? ' · ' + esc(log.join('；')) : ''}${sim && done ? '。可以点「执行（真实）」。' : ''}${sim && !done && failN === 0 ? '。预检未通过（余额不足或推荐人未认购），不能执行。' : ''}</p>`;
      logLine(`随机认购${sim ? '模拟' : '执行'}：成功 ${okN} 跳过 ${skipN} 失败 ${failN}`);
    } catch (e) { $('rsSummary').innerHTML = `<p class="err">${esc(E.decodeErr(e))}</p>`; if (sim) R.simOk = null; if (PG) PG.end('出错停止：' + E.decodeErr(e), 'err'); }
    finally { R.running = false; updateButtons(); }
  }
  const simSig = () => JSON.stringify({ f: R.funder && R.funder.address, pay: payer() ? payer().address : '', o: R.plan && R.plan.orders, s: R.plan && R.plan.params.start, sh: R.plan && R.plan.params.shuffle, g: R.plan && R.plan.params.gasBnb || '' });
  async function execute() {
    if (!R.plan) return;
    if (R.simOk !== simSig()) return alert('请先对当前计划完成一次「模拟」（全部通过）后再执行。计划或参数改动后需要重新模拟。');
    const pr = R.plan.params;
    const ok = await confirmDialog('确认真实执行（随机认购）', `<p class="err"><b>⚠️ 将广播真实交易，不可撤销。</b></p>
      <p>${R.useMaster ? `出资（① 主钱包）：<span class="mono">${esc(payer().address)}</span><br>推荐人（本板块 /0）` : '出资/推荐人'}：<span class="mono">${esc(R.funder.address)}</span><br>订单：<b>${R.plan.orders.length}</b> 单，合计 <b>${R.plan.sum} U</b>，种子 ${esc(pr.seed)}<br>每个子地址只认购一单；已认购的地址会自动跳过；顺序执行，失败即停止。</p>`, { requireType: true, okText: '确认执行' });
    if (!ok) return;
    await runAll('real');
  }
  async function reclaim() {
    if (!R.plan || !R.funder) return alert('请先导入账号并生成计划');
    if (!payer()) return alert('已勾选用主钱包出资，但还没有在「① 钱包导入」导入主钱包');
    const p = prov(); const sl = slots(); const fee = await p.getFeeData(); const gp = fee.gasPrice || 0n;
    const lines = []; let tot = 0n;
    for (const s of sl) { const b = await p.getBalance(s.address); const cost = 21000n * gp * 12n / 10n; if (b > cost * 2n) { lines.push({ s, amt: b - cost, cost }); tot += b - cost; } }
    if (!lines.length) return alert('子地址没有可回收的 BNB');
    const ok = await confirmDialog('回收剩余 BNB', `<p>把 ${lines.length} 个子地址的剩余 BNB 转回出资账号（${payerTag()} ${esc(short(payer().address))}），合计约 <b>${ethers.formatEther(tot)}</b> BNB。</p><p class="err">这是真实交易。</p>`, { requireType: true, okText: '确认回收' });
    if (!ok) return;
    for (const l of lines) {
      let n = await p.getTransactionCount(l.s.address, 'pending');
      const r = await E.sendOrSim({ wallet: l.s.wallet, mode: 'real', chainId: S.chains[BSC].chainId, scope: {}, nextNonce: async () => n++ }, { to: payer().address, value: l.amt }, `回收 ${l.s.index}`, { gasLimit: 21000n * 12n / 10n });
      logLine(`回收 #${l.s.index}：${r.status} ${r.detail}`); if (r.status !== 'ok') break;
    }
  }
  function exportCsv() {
    const s = lsGet(K.plan); if (!s) return alert('没有可导出的结果');
    const rows = ['index,path,address,tier_u,status,fund_token_tx,fund_gas_tx,bind_tx,approve_tx,subscribe_tx'];
    const book = (lsGet(K.book) || {}).entries || [];
    const byAddr = new Map(book.map(e => [e.address.toLowerCase(), e]));
    const pr = s.plan.params; 
    s.plan.orders.forEach((tid, k) => {
      const idx = pr.start + k; const addr = [...byAddr.values()].find(e => e.index === idx)?.address || '';
      const r = (s.results || {})[addr.toLowerCase()] || {}; const t = r.txs || {};
      const u = (pr.tiers.find(x => x.id === tid) || {}).u;
      rows.push([idx, `${s.prefix}/${idx}`, addr, u, (r.status || 'pending'), t.U || '', t.gas || '', t.bind || '', t.approve || '', t.sub || ''].join(','));
    });
    download('random_subscribe_results.csv', rows.join('\n'));
    logLine('已导出随机认购结果 CSV（不含私钥、不含助记词）');
  }
  function deleteSaved() {
    if (!confirm('删除本板块已保存的计划、地址和交易记录？（不影响链上，也不影响其他板块的地址）')) return;
    try { for (const k of Object.keys(localStorage)) if (k.startsWith(NS)) localStorage.removeItem(k); } catch {}
    R.plan = null; R.results = {}; R.simOk = null; renderPlan(); renderSaved(); updateButtons(); logLine('已删除随机认购板块保存的数据');
  }
  function renderSaved() {
    const b = (lsGet(K.book) || {}).entries || [];
    $('rsSaved').innerHTML = b.length ? `<div class="tablewrap" style="max-height:220px"><table><tr><th>序号</th><th>路径</th><th>地址</th></tr>${b.map(e => `<tr><td>${e.index}</td><td class="mono">${esc(e.path)}</td><td class="addr">${esc(e.address)}</td></tr>`).join('')}</table></div>` : '<span class="muted">暂无</span>';
  }
  function updateButtons() {
    const ready = !!(R.funder && R.plan) && !R.running;
    $('rsGen').disabled = !R.funder || R.running; $('rsReroll').disabled = !R.funder || R.running;
    $('rsSim').disabled = !ready; $('rsStop').disabled = !R.running;
    $('rsExec').disabled = !ready || R.simOk !== simSig();
    $('rsReclaim').disabled = !ready;
    $('rsExecHint').textContent = ready ? (R.simOk === simSig() ? '模拟已通过，可以执行。' : '需先对当前计划完成一次模拟') : '';
  }
  function wipe() {
    R.root = null; R.funder = null; R.subs.clear(); R.simOk = null; R.stop = true; R.funderBal = null; R.refElig = null;
    const sec = $('rsSecret'); if (sec) sec.value = '';
    try { renderAccount(); updateButtons(); } catch {}
  }
  function init() {
    PG = d.createProgress($('rsPlan'));
    $('rsImport').onclick = importAccount;
    $('rsUseMaster').onchange = e => { R.useMaster = e.target.checked; R.simOk = null; R.funderBal = null; if (R.funder) { renderAccount(); loadChainInfo().then(renderAccount).catch(() => {}); } updateButtons(); };
    $('rsGen').onclick = () => generate(false); $('rsReroll').onclick = () => generate(true);
    $('rsSim').onclick = () => runAll('sim'); $('rsExec').onclick = execute; $('rsStop').onclick = () => { R.stop = true; };
    $('rsReclaim').onclick = reclaim; $('rsExport').onclick = exportCsv; $('rsDelSaved').onclick = deleteSaved;
    ['rsTotal', 'rsStart', 'rsSeed', 'rsGas', 'rsExact', 'rsShuffle'].forEach(id => $(id).addEventListener('change', invalidate));
    const saved = lsGet(K.plan);
    $('rsDapp').value = R.dappId;
    $('rsDapp').onchange = () => {
      if (R.running) { $('rsDapp').value = R.dappId; return; }
      R.dappId = $('rsDapp').value; R.plan = null; R.results = {}; R.simOk = null; R.funderBal = null; R.refElig = null;
      $('rsPre').innerHTML = ''; $('rsSummary').innerHTML = ''; $('rsResume').innerHTML = ''; renderPlan();
      logLine('随机认购：合约版本切换为 ' + dappP().name);
      (R.funder ? afterImport() : loadChainInfoPublic()).catch(() => {});
    };
    if (saved && saved.plan && savedVer(saved) !== R.dappId) { $('rsResume').innerHTML = '<span class="warn">本机有一个旧版测试合约（uuuuu）的已保存计划；当前默认是正式版（USDT）。要继续旧计划请切换合约版本。</span>'; }
    else if (saved && saved.plan) { R.plan = saved.plan; R.results = saved.results || {}; $('rsResume').innerHTML = '<span class="muted">本机有已保存的随机认购计划（仅公开信息）。导入同一账号后可继续。</span>'; renderPlan(); }
    renderAccount(); renderSaved(); updateButtons();
    loadChainInfoPublic();
  }
  async function loadChainInfoPublic() {
    try { await loadChainInfo(); } catch {}
    const saved = lsGet(K.plan); if (saved && savedVer(saved) === R.dappId) applySavedParams(saved);
    renderAccount(); updateButtons();
  }
  return { init, wipe, has, isRunning: () => R.running };
}
