// ⑧ 批量计划（模拟真人节奏）— 独立板块：自己的助记词/xprv、自己的 localStorage 命名空间 bulk:，不与其他板块共用地址列表。
// 覆盖 TokenPlus 正式版：股东激活(binding.activateShareholder，金额=链上 shareholderGiftU)、认购三档(subscription.subscribe)、
// 发布求购(buy_order.createOrder)、求购单成交(buy_order.sell)、理财(finance.deposit，当前合约 canDeposit=否 → 只保留参数面板)。
// 助记词/私钥只在内存；这里只保存参数、计划（公钥地址、金额、时间）和交易哈希。
export function createBulk(d) {
  const { ethers, E, S, esc, short, $, provider, confirmDialog, logLine, explorerTx, explorerAddr, download, inviterEligible, runAirdropPipeline } = d;
  const NS = 'bulk:';
  const K = { cfg: NS + 'cfg', plan: NS + 'plan', reg: NS + 'reg' };
  // 出资方：默认是本板块导入账号的 /0；勾选「用主钱包出资」后改用 ① 导入的主钱包（推荐人仍是本板块 /0）
  const masterW = () => (typeof d.getMaster === 'function' && d.getMaster()) || null;
  const payer = () => B.useMaster ? (masterW() ? masterW().connect(provider('bsc')) : null) : B.funder; // 勾选主钱包但未导入时返回 null，绝不悄悄换回 /0
  const payerTag = () => (B.useMaster && masterW()) ? '主钱包' : '本板块 /0';
  const BSC = 'bsc';
  const B = { root: null, prefix: '', funder: null, useMaster: false, subs: new Map(), plan: null, results: {}, simOk: null, running: false, stop: false, chain: null };
  const lsGet = k => { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } };
  const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const prov = () => provider(BSC);
  const dapp = () => S.presets.dapps.find(x => x.id === 'tokenplus');
  const C = () => dapp().contracts;
  const ERC = E.ERC20;
  const BIND = new ethers.Interface(['function isBound(address) view returns (bool)', 'function bind(address)', 'function isShareholder(address) view returns (bool)',
    'function shareholderGiftU() view returns (uint256)', 'function shareholderActivateOpen() view returns (bool)', 'function activateShareholder()']);
  const SUB = new ethers.Interface(['function getConfig() view returns (uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256)',
    'function tierBought(address,uint8) view returns (bool)', 'function subscribe(uint8)', 'function subscribeOpen() view returns (bool)']);
  const BO = new ethers.Interface(['function createOrder(address,uint256,uint256)', 'function sell(uint256,uint256)']);
  const SEL = { market: ethers.id('market(address)').slice(0, 10), openOrders: ethers.id('openOrders(address,uint8,bool,uint256,uint256)').slice(0, 10),
    canDeposit: ethers.id('canDeposit()').slice(0, 10), finCfg: ethers.id('getConfig()').slice(0, 10) };
  const W = n => BigInt(n).toString(16).padStart(64, '0');
  const A = a => a.toLowerCase().replace(/^0x/, '').padStart(64, '0');
  const words = hex => { const h = (hex || '0x').slice(2); const o = []; for (let i = 0; i < h.length; i += 64) o.push(BigInt('0x' + h.slice(i, i + 64))); return o; };
  const fmt = (w, dp = 4) => { const s = ethers.formatUnits(w, 18); const [a, b = ''] = s.split('.'); const t = b.slice(0, dp).replace(/0+$/, ''); return t ? a + '.' + t : a; };
  const toW = x => ethers.parseUnits(String(x), 18);
  const floorD = (x, dec) => { const m = 10 ** dec; return (Math.floor(x * m + 1e-9) / m).toFixed(dec); };
  const has = () => !!B.root;
  const isRunning = () => B.running;

  // ---------- 随机数（可复现种子） ----------
  function seedNum(str) { let h = 2166136261; for (const c of String(str)) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return h >>> 0; }
  function rng(seed) { let a = seedNum(seed); return () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  const randSeed = () => [...crypto.getRandomValues(new Uint8Array(5))].map(b => b.toString(16).padStart(2, '0')).join('');

  // ---------- 参数面板 ----------
  const FLOWS = [
    { k: 'sh', name: '股东激活（1000U 档）', on: false },
    { k: 'sub', name: '认购三档', on: false },
    { k: 'bo', name: '发布求购', on: false },
    { k: 'fill', name: '求购单成交（卖给求购单）', on: false },
    { k: 'fin', name: '理财（暂未开放）', on: false }
  ];
  const DEF = {
    startAt: '', idxStart: '1', count: '', shuffle: true, jitter: '20', hourFrom: '9', hourTo: '23', maxPerDay: '', cap: '', seed: '', dec: '0',
    fund: true, fundMin: '60', fundMax: '600', regMin: '', regMax: '', gasPer: '', inviter: '',
    reg_idxStart: '', reg_count: '', reg_sel: '', reg_root: '', reg_mode: 'fixed', reg_fund: true, reg_fundBnb: '', reg_fwMin: '', reg_fwMax: '', reg_sweep: true, reg_sweepTo: '', reg_fast: false,
    sh_on: false, sh_ratio: '100', sh_gapAddrMin: '300', sh_gapAddrMax: '1800',
    sub_on: false, sub_ratio: '100', sub_gapAddrMin: '120', sub_gapAddrMax: '900', sub_gapSameMin: '60', sub_gapSameMax: '600', sub_w1: '1', sub_w2: '1', sub_w3: '1', sub_kMin: '1', sub_kMax: '1',
    bo_on: false, bo_ratio: '100', bo_token: 'TP', bo_gapAddrMin: '180', bo_gapAddrMax: '1200', bo_gapSameMin: '60', bo_gapSameMax: '600', bo_cntMin: '1', bo_cntMax: '3', bo_amtMin: '', bo_amtMax: '', bo_totMin: '', bo_totMax: '', bo_pxMin: '', bo_pxMax: '', bo_pxDec: '3', bo_qtyDec: '2',
    fill_on: false, fill_ratio: '100', fill_token: 'TP', fill_gapAddrMin: '180', fill_gapAddrMax: '1200', fill_gapSameMin: '60', fill_gapSameMax: '600', fill_cntMin: '1', fill_cntMax: '2', fill_amtMin: '', fill_amtMax: '', fill_totMin: '', fill_totMax: '', fill_minPx: '', fill_qtyDec: '2',
    fin_on: false, fin_ratio: '100', fin_gapAddrMin: '300', fin_gapAddrMax: '1800', fin_gapSameMin: '120', fin_gapSameMax: '900', fin_cntMin: '1', fin_cntMax: '1', fin_amtMin: '', fin_amtMax: '', fin_totMin: '', fin_totMax: '', fin_usdtPct: '70'
  };
  let CFG = { ...DEF, ...(lsGet(K.cfg) || {}) };
  if (CFG.inviter && !CFG.reg_root) CFG.reg_root = CFG.inviter; // 旧参数迁移：推荐人搬到注册计划
  const inp = (k, label, { w = 80, ph = '', type = 'number', step = 'any' } = {}) => `<label>${label} <input data-k="${k}" type="${type}" ${type === 'number' ? `step="${step}" min="0"` : ''} placeholder="${esc(ph)}" style="width:${w}px"></label>`;
  const rng2 = (k, label, unit = '', ph = ['', '']) => `<label>${label} <input data-k="${k}Min" type="number" step="any" min="0" placeholder="${esc(ph[0])}" style="width:80px"> ~ <input data-k="${k}Max" type="number" step="any" min="0" placeholder="${esc(ph[1])}" style="width:80px"> ${unit}</label>`;
  const chk = (k, label) => `<label><input type="checkbox" data-k="${k}"> ${label}</label>`;
  const sel = (k, label, opts) => `<label>${label} <select data-k="${k}">${opts.map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select></label>`;
  function flowCard(f, body, note) {
    return `<div class="card bkflow" data-flow="${f.k}"><h3><label><input type="checkbox" data-k="${f.k}_on"> ${f.name}</label></h3>${note ? `<p class="hint">${note}</p>` : ''}${body}</div>`;
  }
  function renderUi() {
    const sec = $('tab-bulk');
    sec.innerHTML = `
  <div class="card">
    <h3>批量计划 · 模拟真人节奏（独立板块）</h3>
    <p class="hint">这个板块用<b>自己导入的助记词/xprv</b>：路径 /0 = 出资账号（也是默认推荐人），子地址按序号派生，和其他板块的钱包、地址列表互不相通。
    所有金额、间隔、笔数都由你手动填写；先「生成计划」看时间表和合计，再「模拟」，模拟通过后才能「执行（真实）」并输入「确认」。真实执行时本页要一直开着（按计划时间逐笔等待）。</p>
    <textarea id="bkSecret" rows="2" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" data-gramm="false" data-lpignore="true" placeholder="助记词（12/24 词）或 xprv。账号 = 路径 /0；不接受单个私钥"></textarea>
    <div class="row"><label>派生路径前缀 <input id="bkPrefix" value="m/44'/60'/0'/0" size="18" autocomplete="off" spellcheck="false"></label><button id="bkImport" class="primary">导入账号</button></div>
    <div class="row"><label><input type="checkbox" id="bkUseMaster"> 用「钱包」板块的主钱包出资（转 U / TP / TPES / gas 都从主钱包出；推荐人仍是本板块 /0）</label></div>
    <div id="bkAcct"><span class="muted">未导入账号</span></div>
    <div id="bkChain" class="hint"></div>
  </div>
  <div class="card" id="bkRegCard">
    <h3>注册计划（可单独运行）</h3>
    <p class="hint">只做「（入金 →）绑定推荐人（→ 归集）」。只需填开始序号和注册钱包总量，地址自动从开始序号往后挑未注册的。先「生成注册预览」看地址、推荐人、时间，再「模拟注册」，通过后「执行注册（真实）」需输入「确认」。已绑定的地址自动跳过。完整计划共用这里的推荐人、绑定方式和批量注册间隔。</p>
    <div class="row">${inp('reg_idxStart', '从第几号钱包开始找', { w: 90, step: '1', ph: '留空=1' })}${inp('reg_count', '本次注册钱包总量', { w: 90, step: '1', ph: '必填' })}<span class="hint">从这个序号往后找，跳过已注册的，挑出这么多个未注册的地址。前面已经注册过的，填后面的序号就不用再从 1 号扫一遍；这个序号会记在本机，下次进来还在。</span><span id="bkRegNext" class="hint"></span></div>
    <div class="row">${inp('reg_root', '推荐人 / 根地址（留空=出资账号）', { type: 'text', w: 330, ph: '0x…' })}${sel('reg_mode', '绑定方式', [['fixed', '全部绑到这个推荐人下面'], ['chain', '链式：第 1 个绑推荐人，之后每个绑在上一个下面']])}</div>
    <div class="row">${rng2('reg', '批量注册间隔（注册完一个地址，到开始注册下一个地址之间等待，范围内随机）', '秒', ['必填', '必填'])}</div>
    <div class="row">${chk('reg_fund', '注册前由出资账号转入 BNB 付 gas（补足到下面的数量；注册不需要 USDT）')}${inp('reg_fundBnb', '每地址 BNB', { w: 90, ph: '入金时必填' })}${rng2('reg_fw', '入金后等待', '秒', ['入金时必填', '入金时必填'])}</div>
    <div class="row">${chk('reg_sweep', '注册后立即归集（绑定成功后，把该地址的 USDT 和剩余 BNB 转走，预留归集本身的 gas）')}${inp('reg_sweepTo', '归集地址（留空=出资账号/主地址）', { type: 'text', w: 330, ph: '0x…' })}</div>
    <div class="row">${chk('reg_fast', '极速批量（固定推荐人：先统一流水线补足 BNB，再 6 并发绑定与归集，跳过等待间隔）')}</div>
    <p class="hint">合约规则：推荐人必须是根地址、股东、运营中心，或已经认购过。<b>链式</b>时上一个地址要先认购，下一个地址才能绑到它下面——单独的注册计划里如果链上限制开着，链式会在第 2 个地址前停下；链式要配合认购时请用下面的完整计划。</p>
    <div class="row"><button id="bkRegGen" class="primary">生成注册预览</button><button id="bkRegSim" class="primary">① 模拟注册</button><button id="bkRegExec" class="danger">② 执行注册（真实）</button><button id="bkRegStop">停止</button><span id="bkRegHint" class="hint"></span></div>
    <div id="bkRegPre"></div><div id="bkRegSummary"></div><div id="bkRegPlan"></div>
  </div>
  <div class="card">
    <h3>通用参数</h3>
    <div class="row">${inp('idxStart', '子地址起始序号', { w: 80, step: '1' })}${inp('count', '地址数量', { w: 80, step: '1', ph: '必填' })}${chk('shuffle', '随机打乱地址顺序')}${inp('jitter', '间隔随机抖动 ±%', { w: 60 })}</div>
    <div class="row">${inp('startAt', '开始时间（留空=现在）', { type: 'datetime-local', w: 200 })}${inp('hourFrom', '活跃时段 从', { w: 56, step: '1' })}${inp('hourTo', '到（点，泰国本机时间；相同=全天）', { w: 56, step: '1' })}${inp('maxPerDay', '每天最多笔数', { w: 80, step: '1', ph: '不限' })}</div>
    <div class="row">${inp('cap', '总金额上限 U（所有花 U 的动作合计）', { w: 110, ph: '必填' })}${sel('dec', '金额小数位', [['0', '整数'], ['1', '1 位'], ['2', '2 位']])}${inp('seed', '种子（留空自动）', { type: 'text', w: 110 })}</div>
    <div class="row">${chk('fund', '模拟入金：每个地址开始前，由出资账号转入该地址所需的 USDT / TP / BNB')}${rng2('fund', '入金后等待', '秒')}</div>
    <p class="hint">注册（绑定推荐人）共用上面「注册计划」的推荐人、绑定方式和批量注册间隔。固定推荐人：先把所有地址注册完，再按各板块的求购间隔（换地址前等待）/ 挂单间隔（同一地址连续两笔挂单之间）做认购、求购、成交；链式：每个地址注册后先做完自己的动作（含认购），再等批量注册间隔注册下一个。已注册的地址自动跳过。</p>
    <div class="row">${inp('gasPer', '每地址 gas 预算 BNB', { w: 90, ph: '自动' })}</div>
  </div>
  ${flowCard(FLOWS[0], `<div class="row">${inp('sh_ratio', '参与地址比例 %', { w: 60 })}${rng2('sh_gapAddr', '换地址间隔', '秒')}</div>`,
    '合约：binding.activateShareholder()，付款金额读链上 shareholderGiftU（当前 1000 USDT），先只授权这个确切金额；已是股东的地址自动跳过；开关 shareholderActivateOpen。')}
  ${flowCard(FLOWS[1], `<div class="row">${inp('sub_ratio', '参与地址比例 %', { w: 60 })}${rng2('sub_gapAddr', '换地址间隔', '秒')}${rng2('sub_gapSame', '同地址两档间隔', '秒')}</div>
    <div class="row"><span>档位权重：</span>${inp('sub_w1', '第1档', { w: 56 })}${inp('sub_w2', '第2档', { w: 56 })}${inp('sub_w3', '第3档', { w: 56 })}${rng2('sub_k', '每地址认购档数', '（1–3，每档每地址只能一次）')}</div><div id="bkTiers" class="hint"></div>`,
    '合约：subscription.subscribe(tier)，档位金额读链上 getConfig()；每档每个地址只能买一次（tierBought）；权重为 0 的档不会被选到。')}
  ${flowCard(FLOWS[2], `<div class="row">${sel('bo_token', '币种', [['TP', 'TP'], ['TPES', 'TPES']])}${inp('bo_ratio', '参与地址比例 %', { w: 60 })}${rng2('bo_gapAddr', '求购间隔（做完一个地址，换下一个地址前等待）', '秒')}${rng2('bo_gapSame', '挂单间隔（同一地址连续两笔挂单之间）', '秒')}</div>
    <div class="row">${rng2('bo_cnt', '挂单笔数区间（每地址）', '笔')}${rng2('bo_amt', '挂单金额区间', 'U', ['必填', '必填'])}${rng2('bo_tot', '单号总额区间（每地址）', 'U', ['可空', '可空'])}</div>
    <div class="row">${rng2('bo_px', '求购单价 = 指导价 ×（1 + x%）', '%', ['必填，可负', '必填'])}${inp('bo_pxDec', '单价小数位', { w: 50, step: '1' })}${inp('bo_qtyDec', '数量小数位', { w: 50, step: '1' })}</div>`,
    '合约：buy_order.createOrder(币种, 单价, 数量)，付款 USDT = 单价×数量，只授权这个确切金额；指导价/是否开放读链上 market()。注意 % 输入框不能输负号时，请直接键入 -1 这样的值。')}
  ${flowCard(FLOWS[3], `<div class="row">${sel('fill_token', '币种', [['TP', 'TP'], ['TPES', 'TPES']])}${inp('fill_ratio', '参与地址比例 %', { w: 60 })}${rng2('fill_gapAddr', '成交间隔（换地址）', '秒')}${rng2('fill_gapSame', '同地址连续成交间隔', '秒')}</div>
    <div class="row">${rng2('fill_cnt', '成交笔数区间（每地址）', '笔')}${rng2('fill_amt', '每笔成交金额区间', 'U', ['必填', '必填'])}${rng2('fill_tot', '单号总额区间（每地址）', 'U', ['可空', '可空'])}</div>
    <div class="row">${inp('fill_minPx', '最低成交单价 U', { w: 80, ph: '不限' })}<span class="pill">成交对象：只卖给别人的求购单（固定，自动排除出资账号和本板块所有地址挂的单）</span>${inp('fill_qtyDec', '数量小数位', { w: 50, step: '1' })}</div>`,
    '合约：buy_order.sell(订单号, 数量)，卖出方付 TP 并另付手续费（读链上 market() 费率，当前 5%），授权 = 数量 + 手续费；订单从链上 openOrders() 实时挑选。地址需要持有 TP（勾选「模拟入金」会一起从出资账号转入）。')}
  ${flowCard(FLOWS[4], `<div class="row">${inp('fin_ratio', '参与地址比例 %', { w: 60 })}${rng2('fin_gapAddr', '换地址间隔', '秒')}${rng2('fin_gapSame', '同地址间隔', '秒')}</div>
    <div class="row">${rng2('fin_cnt', '笔数区间（每地址）', '笔')}${rng2('fin_amt', '每笔理财金额区间（最低 300）', 'U', ['≥300', '必填'])}${rng2('fin_tot', '单号总额区间（每地址）', 'U', ['可空', '可空'])}</div>
    <div class="row"><label>USDT 占比 <input data-k="fin_usdtPct" type="range" min="70" max="100" step="1" style="width:200px"></label> <span id="bkFinPct" class="pill"></span> <span class="hint">USDT 至少 70%，TP 最多 30%</span></div><div id="bkFin" class="hint"></div>`,
    '合约：finance(0x101C…221b).deposit(…)。规则：每笔最低 300 U；USDT 占比用滑块调，至少 70%（TP 最多 30%）。链上 canDeposit() 现在返回「未开放」，所以本板块保持禁用，只保存参数；开放后再接入执行。')}
  <div class="card">
    <div class="row">
      <button id="bkGen" class="primary">生成计划（预览时间表）</button><button id="bkReroll">重新随机</button>
      <button id="bkSim" class="primary">① 模拟</button><button id="bkExec" class="danger">② 执行（真实）</button><button id="bkStop">停止</button>
      <span id="bkHint" class="hint"></span>
    </div>
    <div class="row">
      <button id="bkCfgExport">导出参数 JSON</button><label class="filebtn">导入参数 JSON <input type="file" id="bkCfgImport" accept=".json,application/json" hidden></label>
      <button id="bkCfgReset">参数恢复默认</button><button id="bkCsv">导出计划/结果 CSV（不含密钥）</button><button id="bkDel">删除本板块已保存计划</button>
    </div>
    <div id="bkPre"></div><div id="bkSummary"></div><div id="bkPlan"></div>
  </div>`;
    fillUi();
    sec.querySelectorAll('[data-k]').forEach(el => el.addEventListener('change', () => { CFG = readUi(); lsSet(K.cfg, CFG); invalidate(); }));
    const sl = sec.querySelector('[data-k="fin_usdtPct"]'); const showPct = () => { const v = Math.max(70, Math.min(100, Number(sl.value) || 70)); $('bkFinPct').textContent = `USDT ${v}% · TP ${100 - v}%`; };
    sl.addEventListener('input', showPct); showPct();
    const fa = sec.querySelector('[data-k="fin_amtMin"]'); fa.min = '300'; fa.addEventListener('change', () => { if (fa.value !== '' && Number(fa.value) < 300) { fa.value = '300'; CFG = readUi(); lsSet(K.cfg, CFG); } });
  }
  function fillUi() {
    $('tab-bulk').querySelectorAll('[data-k]').forEach(el => { const v = CFG[el.dataset.k]; if (el.type === 'checkbox') el.checked = !!v; else el.value = v ?? ''; });
    const fin = $('tab-bulk').querySelector('[data-k="fin_on"]'); if (fin) { fin.checked = false; fin.disabled = !(B.chain && B.chain.finOpen); }
    const sl = $('tab-bulk').querySelector('[data-k="fin_usdtPct"]'); if (sl && $('bkFinPct')) { const v = Math.max(70, Math.min(100, Number(sl.value) || 70)); $('bkFinPct').textContent = `USDT ${v}% · TP ${100 - v}%`; }
  }
  function readUi() {
    const o = { ...CFG };
    $('tab-bulk').querySelectorAll('[data-k]').forEach(el => { o[el.dataset.k] = el.type === 'checkbox' ? el.checked : el.value.trim(); });
    return o;
  }

  // ---------- 参数校验 ----------
  function num(c, k, { req = false, min = -Infinity, max = Infinity, int = false, label = k } = {}) {
    const raw = String(c[k] ?? '').trim();
    if (raw === '') { if (req) throw new Error(`请填写「${label}」`); return null; }
    const v = Number(raw);
    if (!Number.isFinite(v) || v < min || v > max || (int && !Number.isInteger(v))) throw new Error(`「${label}」取值不对（${min}–${max === Infinity ? '∞' : max}${int ? '，整数' : ''}）`);
    return v;
  }
  function range(c, k, label, opts = {}) {
    const lo = num(c, k + 'Min', { ...opts, label: label + ' 最小' }), hi = num(c, k + 'Max', { ...opts, label: label + ' 最大' });
    if ((lo === null) !== (hi === null)) throw new Error(`「${label}」两个值要么都填，要么都空`);
    if (lo !== null && hi < lo) throw new Error(`「${label}」最大值小于最小值`);
    return lo === null ? null : [lo, hi];
  }
  function parseRegShared(c) {
    const root = String(c.reg_root || '').trim();
    if (root && !ethers.isAddress(root)) throw new Error('注册计划：推荐人/根地址格式不对');
    return { root, mode: c.reg_mode === 'chain' ? 'chain' : 'fixed', gap: range(c, 'reg', '批量注册间隔', { req: true, min: 0, max: 86400 }) };
  }
  function parseIdxList(txt) {
    const out = [];
    for (const part of String(txt).split(/[,，\s]+/).filter(Boolean)) {
      const m = part.match(/^(\d+)(?:-(\d+))?$/); if (!m) throw new Error('指定序号格式不对：' + part);
      const a = Number(m[1]), b = m[2] ? Number(m[2]) : a; if (a < 1 || b < a || b - a > 1000) throw new Error('指定序号范围不对：' + part);
      for (let i = a; i <= b; i++) if (!out.includes(i)) out.push(i);
    }
    if (!out.length) throw new Error('指定序号为空'); if (out.length > 1000) throw new Error('一次最多 1000 个地址');
    return out;
  }
  function parseRegStandalone(c) {
    const reg = parseRegShared(c);
    let idx;
    const want = num(c, 'reg_count', { req: true, min: 1, max: 1000, int: true, label: '本次注册钱包总量' }); idx = null; // 生成预览时自动挑未注册的子地址
    const from = num(c, 'reg_idxStart', { min: 1, max: 1e6, int: true, label: '从第几号钱包开始找' }) ?? 1;
    const fund = !!c.reg_fund;
    const fundBnb = fund ? num(c, 'reg_fundBnb', { req: true, min: 0.000001, max: 1, label: '每地址 BNB' }) : null;
    const fw = fund ? range(c, 'reg_fw', '入金后等待', { req: true, min: 0, max: 86400 }) : [0, 0];
    const sweep = !!c.reg_sweep; const sweepTo = String(c.reg_sweepTo || '').trim();
    if (sweep && sweepTo && !ethers.isAddress(sweepTo)) throw new Error('归集地址格式不对');
    if (sweep && sweepTo && /^0x0{40}$/i.test(sweepTo)) throw new Error('归集地址不能是零地址');
    return { ...reg, idx, want, from, fund, fundBnb, fundU: 0, fw, sweep, sweepTo: sweepTo ? ethers.getAddress(sweepTo) : '', fast: !!c.reg_fast };
  }
  function parse(c) {
    const p = {
      idxStart: num(c, 'idxStart', { req: true, min: 1, max: 1e6, int: true, label: '子地址起始序号' }),
      count: num(c, 'count', { req: true, min: 1, max: 1000, int: true, label: '地址数量' }),
      shuffle: !!c.shuffle, jitter: num(c, 'jitter', { min: 0, max: 90, label: '抖动%' }) || 0,
      hourFrom: num(c, 'hourFrom', { min: 0, max: 24, int: true, label: '活跃时段从' }) ?? 0, hourTo: num(c, 'hourTo', { min: 0, max: 24, int: true, label: '活跃时段到' }) ?? 0,
      maxPerDay: num(c, 'maxPerDay', { min: 1, max: 100000, int: true, label: '每天最多笔数' }),
      cap: num(c, 'cap', { req: true, min: 1, max: 1e8, label: '总金额上限' }), dec: Number(c.dec) || 0,
      fund: !!c.fund, fundGap: range(c, 'fund', '入金后等待', { min: 0 }) || [0, 0],
      reg: parseRegShared(c),
      gasPer: c.gasPer ? String(c.gasPer) : '',
      startAt: c.startAt ? new Date(c.startAt).getTime() : null
    };
    if (p.gasPer && !/^\d+(\.\d+)?$/.test(p.gasPer)) throw new Error('gas 预算格式不对');
    if (p.startAt !== null && !Number.isFinite(p.startAt)) throw new Error('开始时间不对');
    const f = {};
    for (const fl of FLOWS) {
      const k = fl.k; if (!c[k + '_on'] || k === 'fin') continue;
      const q = { ratio: num(c, k + '_ratio', { req: true, min: 1, max: 100, label: fl.name + ' 参与比例' }), gapAddr: range(c, k + '_gapAddr', fl.name + ' 换地址间隔', { req: true, min: 0 }) };
      if (k !== 'sh') q.gapSame = range(c, k + '_gapSame', fl.name + ' 同地址间隔', { req: true, min: 0 });
      if (k === 'sub') {
        q.w = [1, 2, 3].map(i => num(c, 'sub_w' + i, { req: true, min: 0, max: 1000, label: '第' + i + '档权重' }));
        if (!q.w.some(x => x > 0)) throw new Error('认购三档：至少一个档位权重大于 0');
        q.k = range(c, 'sub_k', '每地址认购档数', { req: true, min: 1, max: 3, int: true });
        if (q.k[0] > q.w.filter(x => x > 0).length) throw new Error('每地址认购档数最小值大于权重>0 的档位数');
      }
      if (k === 'bo' || k === 'fill') {
        q.token = c[k + '_token'] === 'TPES' ? 'TPES' : 'TP';
        q.cnt = range(c, k + '_cnt', fl.name + ' 笔数区间', { req: true, min: 1, max: 100, int: true });
        q.amt = range(c, k + '_amt', fl.name + ' 金额区间', { req: true, min: 0.01, max: 1e7 });
        q.tot = range(c, k + '_tot', fl.name + ' 单号总额区间', { min: 0.01, max: 1e8 });
        q.qtyDec = num(c, k + '_qtyDec', { min: 0, max: 6, int: true, label: '数量小数位' }) ?? 2;
      }
      if (k === 'bo') { q.px = range(c, 'bo_px', '求购单价 %', { req: true, min: -90, max: 500 }); q.pxDec = num(c, 'bo_pxDec', { min: 0, max: 8, int: true, label: '单价小数位' }) ?? 3; }
      if (k === 'fill') { q.minPx = num(c, 'fill_minPx', { min: 0, label: '最低成交单价' }); q.target = 'others'; /* 固定：只成交别人的求购单 */ }
      f[k] = q;
    }
    if (!Object.keys(f).length) throw new Error('请至少勾选一个动作板块');
    return { ...p, flows: f, seed: String(c.seed || '').trim() };
  }

  // ---------- 计划生成 ----------
  const roundD = (x, dec) => { const m = 10 ** dec; return Math.round(x * m) / m; };
  function genAmounts(r, cnt, amt, tot, dec) {
    let [nLo, nHi] = cnt;
    if (tot) { nLo = Math.max(nLo, Math.ceil(tot[0] / amt[1] - 1e-9)); nHi = Math.min(nHi, Math.floor(tot[1] / amt[0] + 1e-9)); }
    if (nLo > nHi) throw new Error('笔数区间 × 金额区间 不可能落在 单号总额区间 内，请调整参数');
    for (let tryN = 0; tryN < 500; tryN++) {
      const n = nLo + Math.floor(r() * (nHi - nLo + 1));
      const a = []; for (let i = 0; i < n; i++) a.push(Math.min(amt[1], Math.max(amt[0], roundD(amt[0] + r() * (amt[1] - amt[0]), dec))));
      const s = a.reduce((x, y) => x + y, 0);
      if (!tot || (s >= tot[0] - 1e-9 && s <= tot[1] + 1e-9)) return a.filter(x => x > 0);
    }
    throw new Error('随机 500 次仍凑不进 单号总额区间，请放宽金额或总额区间');
  }
  function pickTiers(r, w, kRange) {
    const k = kRange[0] + Math.floor(r() * (kRange[1] - kRange[0] + 1));
    const pool = [0, 1, 2].filter(i => w[i] > 0); const out = [];
    while (out.length < k && pool.length) {
      const tot = pool.reduce((s, i) => s + w[i], 0); let x = r() * tot; let j = 0;
      for (; j < pool.length - 1; j++) { x -= w[pool[j]]; if (x < 0) break; }
      out.push(pool.splice(j, 1)[0]);
    }
    return out;
  }
  const between = (r, g) => g[0] + r() * (g[1] - g[0]);
  function fitTime(t, p, r, dayCount) {
    const winOn = p.hourFrom !== p.hourTo;
    for (let guard = 0; guard < 4000; guard++) {
      const dt = new Date(t); const h = dt.getHours() + dt.getMinutes() / 60;
      if (winOn) {
        const inside = p.hourFrom < p.hourTo ? (h >= p.hourFrom && h < p.hourTo) : (h >= p.hourFrom || h < p.hourTo);
        if (!inside) {
          const n = new Date(t); n.setMinutes(0, 0, 0); n.setHours(p.hourFrom);
          if (n.getTime() <= t) n.setDate(n.getDate() + 1);
          t = n.getTime() + Math.floor(r() * 15 * 60000); continue;
        }
      }
      const day = new Date(t).toDateString();
      if (p.maxPerDay && (dayCount[day] || 0) >= p.maxPerDay) {
        const n = new Date(t); n.setDate(n.getDate() + 1); n.setHours(winOn ? p.hourFrom : 0, 0, 0, 0);
        t = n.getTime() + Math.floor(r() * 15 * 60000); continue;
      }
      dayCount[day] = (dayCount[day] || 0) + 1; return t;
    }
    throw new Error('时间安排失败（活跃时段/每天笔数设置过严）');
  }
  function build(p) {
    const ch = B.chain; if (!ch) throw new Error('链上信息还没读到，请稍等或刷新');
    const seed = p.seed || randSeed(); const r = rng(seed);
    let idx = Array.from({ length: p.count }, (_, i) => p.idxStart + i);
    if (p.shuffle) for (let i = idx.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [idx[i], idx[j]] = [idx[j], idx[i]]; }
    const pick = ratio => { const n = Math.round(p.count * ratio / 100); const s = [...idx]; for (let i = s.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [s[i], s[j]] = [s[j], s[i]]; } return new Set(s.slice(0, n)); };
    const part = {}; for (const k of Object.keys(p.flows)) part[k] = pick(p.flows[k].ratio);
    const jit = s => Math.max(0, s * (1 + (r() * 2 - 1) * p.jitter / 100));
    const t0 = p.startAt && p.startAt > Date.now() ? p.startAt : Date.now() + 60000;
    let t = t0; let spent = 0; let capHit = false; const acts = []; const dayCount = {}; let aid = 0;
    const tierU = ch.tiers.map(x => Number(ethers.formatUnits(x, 18))); const giftU = Number(ethers.formatUnits(ch.giftU, 18));
    const plans = [];
    for (const index of idx) {
      const mine = [];
      const take = u => { if (spent + u > p.cap + 1e-9) { capHit = true; return false; } spent += u; return true; };
      if (part.sh && part.sh.has(index) && take(giftU)) mine.push({ flow: 'sh', u: giftU });
      if (part.sub && part.sub.has(index)) for (const tier of pickTiers(r, p.flows.sub.w, p.flows.sub.k)) if (take(tierU[tier])) mine.push({ flow: 'sub', tier, u: tierU[tier] });
      if (part.bo && part.bo.has(index)) for (const u of genAmounts(r, p.flows.bo.cnt, p.flows.bo.amt, p.flows.bo.tot, p.dec)) if (take(u)) mine.push({ flow: 'bo', u, pxPct: roundD(between(r, p.flows.bo.px), 3) });
      if (part.fill && part.fill.has(index)) for (const u of genAmounts(r, p.flows.fill.cnt, p.flows.fill.amt, p.flows.fill.tot, p.dec)) mine.push({ flow: 'fill', u });
      if (mine.length) plans.push({ index, mine });
    }
    const pushFund = (index, mine) => {
      if (!p.fund) return;
      const need = { usdt: 0, tp: 0, tpes: 0 };
      for (const m of mine) {
        if (m.flow === 'fill') { const tk = p.flows.fill.token.toLowerCase(); const px = Number(ethers.formatUnits(ch.market[p.flows.fill.token].guide || 0n, 18)) || 0; if (px > 0) need[tk] += m.u / px * (1 + ch.market[p.flows.fill.token].feeBps / 10000) * 1.03; }
        else need.usdt += m.u;
      }
      t = fitTime(t + jit(between(r, [5, 30])) * 1000, p, r, dayCount);
      acts.push({ id: ++aid, t, index, flow: 'fund', u: need.usdt, need: { usdt: roundD(need.usdt, 6), tp: roundD(need.tp, 4), tpes: roundD(need.tpes, 4) } });
      t += jit(between(r, p.fundGap)) * 1000;
    };
    const pushReg = (index, refIdx) => {
      t = fitTime(t + (p.fund ? 0 : jit(between(r, [5, 30])) * 1000), p, r, dayCount);
      acts.push({ id: ++aid, t, index, flow: 'reg', u: 0, refIdx });
    };
    const pushActs = (index, mine) => {
      let first = true; let prevFlow = null;
      for (const m of mine) {
        const fl = p.flows[m.flow];
        // 每个地址第一笔 → 5–30 秒；同一地址后续动作 → 本板块「同地址间隔」（股东板块没有该项 → 30–180 秒）
        const gap = first ? [5, 30] : (fl.gapSame || [30, 180]);
        t = fitTime(t + jit(between(r, gap)) * 1000, p, r, dayCount);
        acts.push({ id: ++aid, t, index, ...m }); first = false; prevFlow = m.flow;
      }
      return prevFlow;
    };
    if (p.reg.mode === 'chain') {
      // 链式：注册 → 本地址动作（含认购）→ 等批量注册间隔 → 下一个地址绑到上一个下面
      plans.forEach(({ index, mine }, k) => {
        pushFund(index, mine); pushReg(index, k ? plans[k - 1].index : null); pushActs(index, mine);
        if (k < plans.length - 1) t += jit(between(r, p.reg.gap)) * 1000;
      });
    } else {
      // 固定推荐人：第一阶段批量注册（入金 → 绑定），地址之间等批量注册间隔；第二阶段各板块动作
      plans.forEach(({ index, mine }, k) => { pushFund(index, mine); pushReg(index, null); if (k < plans.length - 1) t += jit(between(r, p.reg.gap)) * 1000; });
      for (const { index, mine } of plans) {
        const prevFlow = pushActs(index, mine);
        // 换地址前的间隔：取最后一个动作所属板块的「换地址间隔」（求购板块 = 求购间隔）
        const lastFl = p.flows[prevFlow] || p.flows[Object.keys(p.flows)[0]];
        t += jit(between(r, lastFl.gapAddr)) * 1000;
      }
    }
    if (!acts.length) throw new Error('按当前参数没有生成任何动作（检查参与比例、总金额上限）');
    return { seed, t0, acts, spent: roundD(spent, 6), capHit, params: p, chainSnap: { giftU: ch.giftU.toString(), tiers: ch.tiers.map(String) } };
  }

  // ---------- 账号 ----------
  function deriveAt(i) { const node = B.root.deriveChild(i); return new ethers.Wallet(node.privateKey, prov()); }
  const sub = i => { if (!B.subs.has(i)) B.subs.set(i, deriveAt(i)); return B.subs.get(i); };
  function importAccount() {
    const el = $('bkSecret'); const raw = el.value.trim().replace(/\s+/g, ' '); el.value = '';
    const prefix = $('bkPrefix').value.trim() || "m/44'/60'/0'/0";
    if (!raw) return alert('请粘贴助记词或 xprv');
    try {
      let root;
      if (/^[xt]prv[1-9A-HJ-NP-Za-km-z]{80,}$/.test(raw)) { root = ethers.HDNodeWallet.fromExtendedKey(raw); if (!root.privateKey) throw new Error('这是 xpub，不能签名'); }
      else if (/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) throw new Error('本板块需要助记词或 xprv（要派生子地址），不接受单个私钥');
      else { if (!ethers.Mnemonic.isValidMnemonic(raw)) throw new Error('助记词无效'); root = ethers.HDNodeWallet.fromPhrase(raw, undefined, prefix); }
      B.root = root; B.prefix = prefix; B.subs.clear(); B.simOk = null; B.funder = deriveAt(0);
      logLine(`批量计划：已导入账号 ${B.funder.address}（${prefix}/0）`);
      renderAcct(); refreshChain().then(() => { renderAcct(); renderPlan(); }); renderPlan(); renderReg(); RG.simOk = null; updateButtons(); refreshBound();
    } catch (e) { alert('导入失败：' + e.message); }
  }
  async function renderAcct() {
    if (!B.funder) { $('bkAcct').innerHTML = '<span class="muted">未导入账号</span>'; return; }
    if (B.useMaster && !masterW()) { $('bkAcct').innerHTML = '<span class="err">已勾选用主钱包出资，但「钱包」板块里还没有导入主钱包</span>'; return; }
    const p = prov(), c = C(), a = payer().address;
    const inv = B.useMaster ? `<div class="hint">推荐人（本板块 /0）：<span class="mono">${esc(B.funder.address)}</span></div>` : '';
    $('bkAcct').innerHTML = `出资账号（${payerTag()}）：<span class="mono">${explorerAddr(a, BSC)}</span> <span class="muted">读取余额…</span>${inv}`;
    try {
      const [u, tp, tpes, bnb] = await Promise.all([bal(c.payToken, a), bal(c.tp, a), bal(c.tpes, a), p.getBalance(a)]);
      B.funderBal = { u, tp, tpes, bnb };
      $('bkAcct').innerHTML = `出资账号（${payerTag()}）：<span class="mono">${explorerAddr(a, BSC)}</span>${inv}<div class="hint">USDT ${fmt(u)} · TP ${fmt(tp)} · TPES ${fmt(tpes)} · BNB ${fmt(bnb, 6)}</div>`;
    } catch (e) { $('bkAcct').innerHTML += ` <span class="err">${esc(E.decodeErr(e))}</span>`; }
  }
  const bal = async (tok, a) => BigInt(await prov().call({ to: tok, data: ERC.encodeFunctionData('balanceOf', [a]) }));

  // ---------- 链上信息（只读） ----------
  async function readMarket(tokenAddr) {
    const w = words(await prov().call({ to: C().buyOrder, data: SEL.market + A(tokenAddr) }));
    return { guide: w[0] || 0n, open: (w[1] || 0n) === 1n, feeBps: Number(w[2] || 0n), openCount: Number(w[4] || 0n) };
  }
  async function refreshChain() {
    const p = prov(), c = C();
    try {
      const call = (to, data) => p.call({ to, data });
      const [cfg, subOpen, giftU, actOpen, mTP, mTPES, canDep] = await Promise.all([
        call(c.subscription, SUB.encodeFunctionData('getConfig')).then(r => SUB.decodeFunctionResult('getConfig', r)),
        call(c.subscription, SUB.encodeFunctionData('subscribeOpen')).then(r => !!SUB.decodeFunctionResult('subscribeOpen', r)[0]),
        call(c.binding, BIND.encodeFunctionData('shareholderGiftU')).then(r => BIND.decodeFunctionResult('shareholderGiftU', r)[0]),
        call(c.binding, BIND.encodeFunctionData('shareholderActivateOpen')).then(r => !!BIND.decodeFunctionResult('shareholderActivateOpen', r)[0]),
        readMarket(c.tp), readMarket(c.tpes),
        call(c.finance, SEL.canDeposit).then(words).catch(() => [0n, 0n])]);
      B.chain = { tiers: [cfg[0], cfg[1], cfg[2]], subOpen, giftU, actOpen, market: { TP: mTP, TPES: mTPES }, finOpen: (canDep[0] || 0n) === 1n };
      const ch = B.chain;
      $('bkChain').innerHTML = `链上（BSC，只读）：认购 ${ch.subOpen ? '<span class="ok">开放</span>' : '<span class="err">关闭</span>'}，三档 ${ch.tiers.map(x => fmt(x)).join(' / ')} U · 股东激活 ${ch.actOpen ? '<span class="ok">开放</span>' : '<span class="err">关闭</span>'} ${fmt(ch.giftU)} U · 求购 TP ${mTP.open ? `<span class="ok">开放</span> 指导价 ${fmt(mTP.guide)} 手续费 ${mTP.feeBps / 100}% 在挂 ${mTP.openCount} 单` : '<span class="err">关闭</span>'} · TPES ${mTPES.open ? '<span class="ok">开放</span>' : '<span class="muted">未开放</span>'} · 理财 ${ch.finOpen ? '<span class="ok">开放</span>' : '<span class="muted">未开放</span>'}`;
      const tiersEl = $('bkTiers'); if (tiersEl) tiersEl.textContent = `当前链上三档：第1档 ${fmt(ch.tiers[0])} U，第2档 ${fmt(ch.tiers[1])} U，第3档 ${fmt(ch.tiers[2])} U`;
      const finEl = $('bkFin'); if (finEl) finEl.innerHTML = ch.finOpen ? '<span class="warn">链上显示理财已开放，但本工具还没核对 deposit 参数，暂不执行。</span>' : '<span class="muted">链上 canDeposit() = 未开放；开放后再接入。</span>';
      fillUi();
    } catch (e) { $('bkChain').innerHTML = `<span class="err">读取链上信息失败：${esc(E.decodeErr(e))}</span>`; }
  }

  // ---------- 预览 ----------
  const FLOWNAME = { fund: '入金', reg: '注册（绑定推荐人）', sh: '股东激活', sub: '认购', bo: '发布求购', fill: '求购单成交' };
  const tstr = ms => { const d = new Date(ms); const p2 = n => String(n).padStart(2, '0'); return `${d.getMonth() + 1}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
  const dur = ms => { const s = Math.round(ms / 1000); const h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60); return h ? `${h} 小时 ${m} 分` : `${m} 分 ${s % 60} 秒`; };
  function detail(a) {
    const p = B.plan.params;
    if (a.flow === 'fund') return `USDT ${a.need.usdt}${a.need.tp ? ` · TP ${a.need.tp}` : ''}${a.need.tpes ? ` · TPES ${a.need.tpes}` : ''} · BNB gas`;
    if (a.flow === 'reg') return a.refIdx != null ? `链式：绑到 #${a.refIdx} 下面` : `绑定推荐人 ${p.reg && p.reg.root ? short(p.reg.root) : (p.inviter ? short(p.inviter) : '出资账号')}`;
    if (a.flow === 'sh') return '激活股东（付 USDT）';
    if (a.flow === 'sub') return `第${a.tier + 1}档`;
    if (a.flow === 'bo') return `${p.flows.bo.token} 单价=指导价×(1${a.pxPct >= 0 ? '+' : ''}${a.pxPct}%)`;
    if (a.flow === 'fill') return `卖 ${p.flows.fill.token} 给求购单（约 ${a.u} U）`;
    return '';
  }
  let PG = null, PGR = null;
  const paintIn = (pg, el, html) => { if (pg) pg.render(el, () => { el.innerHTML = html; }); else el.innerHTML = html; };
  function renderPlan() {
    const el = $('bkPlan'); if (!B.plan) { el.innerHTML = ''; $('bkSummary').innerHTML = ''; return; }
    const P = B.plan, acts = P.acts;
    const by = {}; for (const a of acts) { const x = by[a.flow] = by[a.flow] || { n: 0, u: 0 }; x.n++; x.u += a.flow === 'fund' || a.flow === 'reg' ? 0 : a.u; }
    const addrs = new Set(acts.map(a => a.index)).size;
    const fundSum = acts.filter(a => a.flow === 'fund').reduce((s, a) => ({ usdt: s.usdt + a.need.usdt, tp: s.tp + a.need.tp, tpes: s.tpes + a.need.tpes }), { usdt: 0, tp: 0, tpes: 0 });
    const last = acts[acts.length - 1].t;
    const bd = B.bound || {}; const regIdx = acts.filter(a => a.flow === 'reg').map(a => a.index); const regDone = regIdx.filter(ix => bd[ix]).length;
    const sumHtml = `<p>种子 <span class="mono">${esc(P.seed)}</span> · 地址 ${addrs} 个 · 动作 ${acts.length} 笔 · 花费 U 合计 <b>${P.spent}</b> / 上限 ${P.params.cap}${P.capHit ? ' <span class="warn">（已触到上限，后面的动作被截掉）</span>' : ''}<br>
      ${Object.entries(by).map(([k, v]) => `${FLOWNAME[k]} ${v.n} 笔${k === 'fund' || k === 'reg' ? '' : ` / ${Math.round(v.u * 1e4) / 1e4} U`}`).join(' · ')}<br>
      计划开始 ${tstr(acts[0].t)} · 结束约 ${tstr(last)}（泰国本机时间）· 总时长 ${dur(last - acts[0].t)}${P.params.fund ? `<br>出资账号需要转出：USDT ≈ ${Math.round(fundSum.usdt * 1e4) / 1e4}${fundSum.tp ? ` · TP ≈ ${Math.round(fundSum.tp * 1e4) / 1e4}` : ''}${fundSum.tpes ? ` · TPES ≈ ${Math.round(fundSum.tpes * 1e4) / 1e4}` : ''} + 每地址 BNB gas（模拟时按实时 gas 价计算${regDone ? '，已注册地址不算注册那笔 gas' : ''}）` : ''}<br>${B.root ? (B.bound ? `注册：<b>${regIdx.length - regDone}</b> 个待注册 · <b>${regDone}</b> 个已注册（跳过，不再注册）` : '注册：正在检查哪些地址已注册…') : '注册：导入账号后自动检查哪些地址已注册'}</p>`;
    $('bkSummary').innerHTML = sumHtml;
    const rows = acts.slice(0, 3000).map((a, i) => {
      const r = Object.assign({}, B.results[a.id] || {}); const addr = B.root ? sub(a.index).address : '';
      if (!r.status && a.flow === 'reg' && B.bound && B.bound[a.index]) { r.status = 'skip'; r.text = '已注册，跳过'; }
      const cls = r.status === 'done' || r.status === 'simok' ? 'ok' : r.status === 'failed' ? 'err' : r.status === 'skip' ? 'muted' : r.status === 'simwarn' ? 'warn' : '';
      const tx = Object.entries(r.txs || {}).map(([k, h]) => `${esc(k)}:${explorerTx(h, BSC)}`).join(' ');
      return `<tr${r.status === 'running' ? ' class="cur"' : ''}><td>${i + 1}</td><td>${tstr(a.t)}</td><td>+${dur(a.t - acts[0].t)}</td><td>${a.index}</td><td class="addr">${addr ? explorerAddr(addr, BSC) : '<span class="muted">导入后显示</span>'}</td><td>${FLOWNAME[a.flow]}</td><td>${a.flow === 'fund' || a.flow === 'reg' ? '—' : a.u}</td><td style="white-space:normal">${esc(detail(a))}</td><td class="${cls}" style="white-space:normal">${esc(r.text || '待处理')}</td><td style="white-space:normal">${tx}</td></tr>`;
    }).join('');
    paintIn(PG, el, `<div class="tablewrap" style="max-height:420px"><table><tr><th>#</th><th>计划时间</th><th>距开始</th><th>序号</th><th>地址</th><th>动作</th><th>金额 U</th><th>说明</th><th>状态</th><th>交易</th></tr>${rows}</table></div>${acts.length > 3000 ? `<p class="hint">只显示前 3000 行，共 ${acts.length} 行（CSV 里是全部）。</p>` : ''}`);
  }

  function generate(reroll) {
    try {
      CFG = readUi();
      if (reroll || !CFG.seed) { CFG.seed = randSeed(); const s = $('tab-bulk').querySelector('[data-k="seed"]'); if (s) s.value = CFG.seed; }
      lsSet(K.cfg, CFG);
      const p = parse(CFG);
      B.plan = build(p); B.results = {}; B.simOk = null; B.bound = null; persist(); renderPlan(); updateButtons(); refreshBound();
      $('bkPre').innerHTML = '';
      logLine(`批量计划：生成 ${B.plan.acts.length} 笔，花费 ${B.plan.spent} U，种子 ${B.plan.seed}`);
    } catch (e) { alert(e.message); }
  }
  function persist() { if (B.plan) lsSet(K.plan, { plan: B.plan, results: B.results, funder: B.funder ? B.funder.address : (lsGet(K.plan) || {}).funder || '', prefix: B.prefix }); }
  const simSig = () => B.plan && B.funder ? JSON.stringify({ f: B.funder.address, pay: payer() ? payer().address : '', s: B.plan.seed, n: B.plan.acts.length, t0: B.plan.t0, c: CFG.reg_root || '', m: CFG.reg_mode || '', g: CFG.gasPer || '' }) : '';
  function invalidate() { B.simOk = null; if (typeof RG !== 'undefined') RG.simOk = null; updateButtons(); }
  function updateButtons() {
    const ready = !!(B.funder && B.plan) && !B.running;
    $('bkGen').disabled = B.running; $('bkReroll').disabled = B.running; $('bkSim').disabled = !ready; $('bkStop').disabled = !B.running;
    $('bkExec').disabled = !ready || B.simOk !== simSig();
    const rready = !!(B.funder && RG.plan) && !B.running;
    $('bkRegGen').disabled = B.running; $('bkRegSim').disabled = !rready; $('bkRegStop').disabled = !B.running; $('bkRegExec').disabled = !rready || RG.simOk !== regSig();
    if (!B.running) $('bkRegHint').textContent = !B.funder ? '先导入账号' : !RG.plan ? '先生成注册预览' : RG.simOk === regSig() ? '模拟已通过，可以执行。' : '需要先模拟';
    $('bkHint').textContent = B.running ? '运行中…' : !B.funder ? '先导入账号' : !B.plan ? '先生成计划' : B.simOk === simSig() ? '模拟已通过，可以执行。' : '需要先模拟当前计划';
  }

  // ---------- 已注册检查（只读 isBound，Multicall3 批量 250/批，失败自动回退直连 10/批）----------
  async function boundMap(indices) {
    const p = prov(), c = C(), out = {}; const list = [...new Set(indices)];
    if (!list.length) return out;
    const calls = list.map(ix => ({ target: c.binding, callData: BIND.encodeFunctionData('isBound', [sub(ix).address]), allowFailure: true }));
    const res = await E.batchCalls(p, calls, 250);
    list.forEach((ix, k) => {
      const r = res[k];
      if (!r || !r.success || !r.returnData || r.returnData === '0x') throw new Error(`读取 isBound 失败（#${ix}）`);
      out[ix] = !!BIND.decodeFunctionResult('isBound', r.returnData)[0];
    });
    return out;
  }
  async function refreshBound() {
    if (!B.root) return;
    try { if (B.plan) { const m = await boundMap(B.plan.acts.filter(a => a.flow === 'reg').map(a => a.index)); B.bound = m; renderPlan(); } } catch (e) { logLine('读取已注册状态失败：' + E.decodeErr(e)); }
    try { if (RG.plan) { const m = await boundMap(RG.plan.rows.map(x => x.index)); RG.bound = m; renderReg(); } } catch (e) { logLine('读取已注册状态失败：' + E.decodeErr(e)); }
  }

  // ---------- 执行 ----------
  async function gasBudget(p, nTx) {
    if (B.plan.params.gasPer) return ethers.parseEther(B.plan.params.gasPer);
    const fee = await p.getFeeData(); const gp = fee.gasPrice || 1000000000n; const use = gp * 13n / 10n > 100000000n ? gp * 13n / 10n : 100000000n;
    return use * 220000n * BigInt(Math.max(1, nTx));
  }
  const txCount = (acts, index, bound) => acts.filter(a => a.index === index && a.flow !== 'fund' && !(a.flow === 'reg' && bound && bound[index])).reduce((s, a) => s + (a.flow === 'reg' ? 1 : a.flow === 'sh' || a.flow === 'sub' ? 3 : 2), 0);
  async function readOrders(token) {
    const c = C(); const tok = token === 'TPES' ? c.tpes : c.tp; const out = [];
    for (let off = 0; off < 300; off += 100) {
      const w = words(await prov().call({ to: c.buyOrder, data: SEL.openOrders + A(tok) + W(0) + W(0) + W(off) + W(100) }));
      const idsAt = Number(w[0] / 32n), dataAt = Number(w[1] / 32n); const n = Number(w[idsAt] || 0n); const m = Number(w[dataAt] || 0n);
      for (let i = 0; i < Math.min(n, m); i++) {
        const o = w.slice(dataAt + 1 + i * 9, dataAt + 10 + i * 9);
        out.push({ id: w[idsAt + 1 + i], buyer: ethers.getAddress('0x' + o[0].toString(16).padStart(40, '0')), price: o[2], amount: o[3], filled: o[4], status: Number(o[7]) });
      }
      if (n < 100) break;
    }
    return out.filter(o => o.status === 1 && o.amount > o.filled);
  }
  async function runAll(mode) {
    if (!B.plan || !B.funder) return alert('请先导入账号并生成计划');
    if (B.running) return;
    const sim = mode === 'sim'; B.running = true; B.stop = false; updateButtons();
    const p = prov(), c = C(), P = B.plan, pr = P.params, chainId = S.chains[BSC].chainId;
    const inviter = (pr.reg && pr.reg.root) || pr.inviter || B.funder.address;
    const refOf = {}; for (const a of P.acts) if (a.flow === 'reg') refOf[a.index] = a.refIdx != null ? sub(a.refIdx).address : inviter;
    let okN = 0, warnN = 0, failN = 0, skipN = 0; const notesTop = [];
    const pg = PG || { start() {}, at() {}, phase() {}, count() {}, end() {} };
    const cnt = () => pg.count({ ok: okN, warn: warnN, fail: failN, skip: skipN });
    pg.start(P.acts.length, sim ? '模拟中' : '真实执行中'); pg.phase('预检中…');
    try {
      await refreshChain(); const ch = B.chain;
      // 预检
      const need = { usdt: 0n, tp: 0n, tpes: 0n, bnb: 0n };
      const fee = await p.getFeeData(); const gp = fee.gasPrice || 0n;
      const idxs = [...new Set(P.acts.map(a => a.index))];
      const regIdxs = P.acts.filter(a => a.flow === 'reg').map(a => a.index);
      const bound0 = await boundMap(regIdxs); B.bound = bound0; const regDone = regIdxs.filter(ix => bound0[ix]).length;
      const budgets = {}; for (const i of idxs) budgets[i] = await gasBudget(p, txCount(P.acts, i, bound0));
      if (pr.fund) for (const a of P.acts.filter(x => x.flow === 'fund')) { need.usdt += toW(a.need.usdt.toFixed(6)); need.tp += toW(a.need.tp.toFixed(6)); need.tpes += toW(a.need.tpes.toFixed(6)); need.bnb += budgets[a.index] + 4n * 70000n * gp; }
      if (B.useMaster && !masterW()) throw new Error('已勾选用主钱包出资，但还没有在「钱包」板块导入主钱包');
      const PA = payer().address;
      const fb = { usdt: await bal(c.payToken, PA), tp: await bal(c.tp, PA), tpes: await bal(c.tpes, PA), bnb: await p.getBalance(PA) };
      const okU = fb.usdt >= need.usdt, okTp = fb.tp >= need.tp, okTpes = fb.tpes >= need.tpes, okB = fb.bnb >= need.bnb;
      const flowsUsed = new Set(P.acts.map(a => a.flow));
      const gates = [];
      if (flowsUsed.has('sub') && !ch.subOpen) gates.push('认购合约已关闭');
      if (flowsUsed.has('sh') && !ch.actOpen) gates.push('股东激活已关闭');
      if (flowsUsed.has('sh') && P.chainSnap.giftU !== ch.giftU.toString()) gates.push('股东金额已变化，请重新生成计划');
      if (flowsUsed.has('sub') && P.chainSnap.tiers.join() !== ch.tiers.map(String).join()) gates.push('认购档位金额已变化，请重新生成计划');
      if (flowsUsed.has('bo') && !ch.market[pr.flows.bo.token].open) gates.push(`${pr.flows.bo.token} 求购市场未开放`);
      if (flowsUsed.has('fill') && !ch.market[pr.flows.fill.token].open) gates.push(`${pr.flows.fill.token} 求购市场未开放`);
      let elig = { ok: true, why: '' };
      try { elig = await inviterEligible(p, { contracts: c }, inviter); } catch (e) { elig = { ok: false, why: E.decodeErr(e) }; }
      if (!elig.ok) gates.push('推荐人资格：' + elig.why);
      $('bkPre').innerHTML = `<p><b>预检</b>：出资账号（${payerTag()} ${esc(short(PA))}）USDT 需 ${fmt(need.usdt)} 有 ${fmt(fb.usdt)} <span class="${okU ? 'ok' : 'err'}">${okU ? '够' : '不足'}</span>
        ${need.tp ? ` · TP 需 ${fmt(need.tp)} 有 ${fmt(fb.tp)} <span class="${okTp ? 'ok' : 'err'}">${okTp ? '够' : '不足'}</span>` : ''}${need.tpes ? ` · TPES 需 ${fmt(need.tpes)} 有 ${fmt(fb.tpes)} <span class="${okTpes ? 'ok' : 'err'}">${okTpes ? '够' : '不足'}</span>` : ''}
        · BNB 需 ≈ ${fmt(need.bnb, 6)} 有 ${fmt(fb.bnb, 6)} <span class="${okB ? 'ok' : 'err'}">${okB ? '够' : '不足'}</span><br>注册：待注册 ${regIdxs.length - regDone} 个 · 已注册 ${regDone} 个（跳过，不再注册，BNB 预算已扣掉注册那笔）<br>推荐人 ${esc(short(inviter))}：<span class="${elig.ok ? 'ok' : 'err'}">${esc(elig.why || '可用')}</span>${gates.length ? `<br><span class="err">⚠ ${esc(gates.join('；'))}</span>` : ''}</p>`;
      const preOk = !gates.length && (!pr.fund || (okU && okTp && okTpes && okB));
      if (!sim && !preOk) throw new Error('预检未通过，已停止（见上方）');
      // 真实执行：整体平移到「现在」之后
      const shift = sim ? 0 : Math.max(0, Date.now() + 5000 - P.acts[0].t);
      const ctxOf = async w => ({ wallet: w, mode, chainId, scope: {}, onPhase: t => pg.phase(t) });
      const fctx = await ctxOf(payer());
      const simBound = new Set();
      for (const a of P.acts) {
        if (B.stop) { notesTop.push('已手动停止'); break; }
        cnt(); pg.at(P.acts.indexOf(a) + 1, `#${a.index} ${FLOWNAME[a.flow]}${a.flow === 'fund' || a.flow === 'reg' ? '' : ' ' + a.u + ' U'}`);
        const prev = B.results[a.id];
        if (!sim && prev && (prev.status === 'done' || prev.status === 'skip')) continue;
        if (!sim) {
          const at = a.t + shift;
          while (Date.now() < at && !B.stop) { $('bkHint').textContent = `等待 #${P.acts.indexOf(a) + 1} ${FLOWNAME[a.flow]}，还剩 ${dur(at - Date.now())}`; pg.phase(`按计划时间等待，还剩 ${dur(at - Date.now())}`, { noTimer: true }); await sleep(Math.min(1000, at - Date.now())); }
          if (B.stop) { notesTop.push('已手动停止'); break; }
        }
        const w = sub(a.index); const notes = [];
        const set = patch => { const { tx, ...rest } = patch; const r = B.results[a.id] = Object.assign({ txs: {} }, B.results[a.id], rest); if (tx) Object.assign(r.txs, tx); renderPlan(); };
        set({ status: 'running', text: sim ? '模拟中…' : '执行中…' });
        let depWarn = false;
        // 注册流水线（真实模式的认购/股东）：绑定+授权+认购先收集，flushSteps 时按 nonce
        // 连续广播、集中查回执，3 次等确认变 1 次。后一笔依赖前一笔状态，estimate 会回滚，
        // 用固定 gas 上限（实际消耗以回执为准）。模拟和其它流程保持逐笔不变。
        const PIPE_GAS = { bind: 250000n, approve: 120000n, sh: 600000n, sub: 600000n };
        let pipeItems = null;
        const flushSteps = async ctx => {
          if (!pipeItems || !pipeItems.length) { pipeItems = null; return; }
          const items = pipeItems; pipeItems = null;
          const res = await E.sendPipeline(ctx, items);
          const bad = res.find(r => r.status === 'fail');
          if (bad) throw new Error(`${bad.label}：${bad.detail}`);
        };
        const step = async (ctx, label, tx, key, depOk) => {
          if (pipeItems) {
            pipeItems.push({ tx, label: `[${a.index}] ${label}`, key, gasLimit: PIPE_GAS[key] || 600000n, onHash: hash => set({ tx: { [key]: hash } }) });
            notes.push(`${label} ✓`); return { status: 'ok' };
          }
          const r = await E.sendOrSim(ctx, tx, `[${a.index}] ${label}`);
          if (r.tx) set({ tx: { [key]: r.tx } });
          if (r.status === 'fail') throw new Error(`${label}：${r.detail}`);
          if (r.status === 'sim-fail') { if (depOk) { depWarn = true; notes.push(`${label}：依赖前序步骤上链，模拟无法验证`); return r; } throw new Error(`${label}：模拟回滚 ${r.detail}`); }
          notes.push(`${label} ✓`); return r;
        };
        try {
          const sctx = a.flow === 'fund' ? null : await ctxOf(w);
          const ensureBound = async () => {
            const bound = !!BIND.decodeFunctionResult('isBound', await p.call({ to: c.binding, data: BIND.encodeFunctionData('isBound', [w.address]) }))[0];
            if (bound || simBound.has(w.address)) return;
            const ref = refOf[a.index] || inviter; const chained = ref.toLowerCase() !== inviter.toLowerCase();
            if (!sim && chained) { const el = await inviterEligible(p, { contracts: c }, ref); if (!el.ok) throw new Error('链式推荐人还不能当推荐人：' + el.why); }
            await step(sctx, `绑定推荐人 ${short(ref)}`, { to: c.binding, data: BIND.encodeFunctionData('bind', [ref]), value: 0n }, 'bind', sim && chained);
            if (sim) simBound.add(w.address);
          };
          const approveExact = async (tok, spender, amt, label) => {
            const al = BigInt(await p.call({ to: tok, data: ERC.encodeFunctionData('allowance', [w.address, spender]) }));
            if (al >= amt) return;
            await step(sctx, `授权 ${label}（确切金额 ${fmt(amt)}）`, { to: tok, data: ERC.encodeFunctionData('approve', [spender, amt]), value: 0n }, 'approve', true);
          };
          if (a.flow === 'fund') {
            const tgt = { usdt: toW(a.need.usdt.toFixed(6)), tp: toW(a.need.tp.toFixed(6)), tpes: toW(a.need.tpes.toFixed(6)) };
            const have = { usdt: await bal(c.payToken, w.address), tp: await bal(c.tp, w.address), tpes: await bal(c.tpes, w.address), bnb: await p.getBalance(w.address) };
            const budget = budgets[a.index];
            for (const [k, tok, nm] of [['usdt', c.payToken, 'USDT'], ['tp', c.tp, 'TP'], ['tpes', c.tpes, 'TPES']]) {
              if (tgt[k] > have[k]) await step(fctx, `入金 ${fmt(tgt[k] - have[k])} ${nm}`, { to: tok, data: ERC.encodeFunctionData('transfer', [w.address, tgt[k] - have[k]]), value: 0n }, nm, false);
            }
            if (budget > have.bnb) await step(fctx, `入金 gas ${fmt(budget - have.bnb, 6)} BNB`, { to: w.address, value: budget - have.bnb }, 'BNB', false);
            if (!notes.length) notes.push('地址余额已足够，无需入金');
          } else if (a.flow === 'reg') {
            const bound = !!BIND.decodeFunctionResult('isBound', await p.call({ to: c.binding, data: BIND.encodeFunctionData('isBound', [w.address]) }))[0];
            if (bound) { set({ status: 'skip', text: '已注册（已绑定推荐人），跳过' }); skipN++; persist(); continue; }
            await ensureBound();
            if (!sim) { const ok = !!BIND.decodeFunctionResult('isBound', await p.call({ to: c.binding, data: BIND.encodeFunctionData('isBound', [w.address]) }))[0]; if (!ok) throw new Error('交易已确认但链上 isBound 仍为否'); }
          } else if (a.flow === 'sh') {
            const isSh = !!BIND.decodeFunctionResult('isShareholder', await p.call({ to: c.binding, data: BIND.encodeFunctionData('isShareholder', [w.address]) }))[0];
            if (isSh) { set({ status: 'skip', text: '已经是股东，跳过' }); skipN++; persist(); continue; }
            if (!sim) pipeItems = [];
            await ensureBound();
            await approveExact(c.payToken, c.binding, ch.giftU, 'USDT→股东');
            await step(sctx, `激活股东（${fmt(ch.giftU)} U）`, { to: c.binding, data: BIND.encodeFunctionData('activateShareholder'), value: 0n }, 'sh', true);
            await flushSteps(sctx);
            if (!sim) { const ok = !!BIND.decodeFunctionResult('isShareholder', await p.call({ to: c.binding, data: BIND.encodeFunctionData('isShareholder', [w.address]) }))[0]; if (!ok) throw new Error('交易已确认但链上 isShareholder 仍为否'); }
          } else if (a.flow === 'sub') {
            const bought = !!SUB.decodeFunctionResult('tierBought', await p.call({ to: c.subscription, data: SUB.encodeFunctionData('tierBought', [w.address, a.tier]) }))[0];
            if (bought) { set({ status: 'skip', text: `第${a.tier + 1}档已认购，跳过` }); skipN++; persist(); continue; }
            if (!sim) pipeItems = [];
            await ensureBound();
            await approveExact(c.payToken, c.subscription, ch.tiers[a.tier], 'USDT→认购');
            await step(sctx, `认购第${a.tier + 1}档（${fmt(ch.tiers[a.tier])} U）`, { to: c.subscription, data: SUB.encodeFunctionData('subscribe', [a.tier]), value: 0n }, 'sub', true);
            await flushSteps(sctx);
            if (!sim) { const ok = !!SUB.decodeFunctionResult('tierBought', await p.call({ to: c.subscription, data: SUB.encodeFunctionData('tierBought', [w.address, a.tier]) }))[0]; if (!ok) throw new Error('交易已确认但链上 tierBought 仍为否'); }
          } else if (a.flow === 'bo') {
            const q = pr.flows.bo; const tok = q.token === 'TPES' ? c.tpes : c.tp; const m = await readMarket(tok);
            if (!m.open || m.guide === 0n) throw new Error(`${q.token} 求购市场未开放或没有指导价`);
            const pxNum = Number(ethers.formatUnits(m.guide, 18)) * (1 + a.pxPct / 100);
            const price = toW(pxNum.toFixed(q.pxDec)); if (price <= 0n) throw new Error('单价算出来 ≤ 0');
            const qty = toW(floorD(a.u / Number(ethers.formatUnits(price, 18)), q.qtyDec)); if (qty <= 0n) throw new Error('数量算出来 ≤ 0');
            const usdt = price * qty / 10n ** 18n;
            notes.push(`单价 ${fmt(price, 8)} × 数量 ${fmt(qty)} = ${fmt(usdt)} U`);
            await ensureBound();
            await approveExact(c.payToken, c.buyOrder, usdt, 'USDT→求购');
            await step(sctx, '发布求购', { to: c.buyOrder, data: BO.encodeFunctionData('createOrder', [tok, price, qty]), value: 0n }, 'order', true);
          } else if (a.flow === 'fill') {
            const q = pr.flows.fill; const tok = q.token === 'TPES' ? c.tpes : c.tp; const m = await readMarket(tok);
            if (!m.open) throw new Error(`${q.token} 求购市场未开放`);
            const own = new Set(idxs.map(i => sub(i).address.toLowerCase())); own.add(B.funder.address.toLowerCase()); own.add(payer().address.toLowerCase());
            let list = (await readOrders(q.token)).filter(o => o.buyer.toLowerCase() !== w.address.toLowerCase());
            list = list.filter(o => !own.has(o.buyer.toLowerCase()));
            if (q.minPx !== null) list = list.filter(o => o.price >= toW(String(q.minPx)));
            if (!list.length) { if (sim) { set({ status: 'simwarn', text: '现在没有符合条件的求购单（执行时会实时再找）' }); warnN++; continue; } throw new Error('没有符合条件的求购单'); }
            const o = list[Math.floor(Math.random() * list.length)];
            const pxN = Number(ethers.formatUnits(o.price, 18));
            let qty = toW(floorD(a.u / pxN, q.qtyDec)); const rem = o.amount - o.filled; if (qty > rem) qty = rem;
            if (!sim) { const have = await bal(tok, w.address); const maxQ = have * 10000n / (10000n + BigInt(m.feeBps)); if (qty > maxQ) qty = maxQ; if (qty <= 0n) throw new Error(`地址 ${q.token} 余额不足`); }
            const feeAmt = qty * BigInt(m.feeBps) / 10000n;
            await ensureBound();
            notes.push(`订单 #${o.id} 单价 ${fmt(o.price, 8)} 卖 ${fmt(qty)} ${q.token}（手续费 ${fmt(feeAmt)}）`);
            await approveExact(tok, c.buyOrder, qty + feeAmt, `${q.token}→成交`);
            await step(sctx, '卖给求购单', { to: c.buyOrder, data: BO.encodeFunctionData('sell', [o.id, qty]), value: 0n }, 'sell', true);
          }
          if (sim) { if (depWarn) { warnN++; set({ status: 'simwarn', text: '模拟：' + notes.join('；') }); } else { okN++; set({ status: 'simok', text: '模拟通过：' + notes.join('；') }); } }
          else { okN++; set({ status: 'done', text: notes.join('；') }); }
        } catch (e) {
          failN++; set({ status: 'failed', text: E.decodeErr(e) });
          if (!sim) { notesTop.push('真实执行出错，已停止：' + E.decodeErr(e)); persist(); break; }
        }
        persist();
      }
      cnt(); pg.end(`${sim ? '模拟' : '执行'}结束：通过 ${okN} · 失败 ${failN}${notesTop.length ? ' · ' + notesTop.join('；') : ''}`, failN ? 'err' : 'ok');
      const passed = sim && failN === 0 && preOk && !B.stop;
      if (sim) B.simOk = passed ? simSig() : null;
      $('bkSummary').innerHTML = `<p class="${failN ? 'err' : 'ok'}">${sim ? '模拟' : '执行'}结束：通过 ${okN} · 依赖前序无法验证 ${warnN} · 跳过 ${skipN} · 失败 ${failN}${notesTop.length ? ' · ' + esc(notesTop.join('；')) : ''}${sim ? (passed ? '。可以点「执行（真实）」。' : '。预检或模拟未通过，不能执行。') : ''}</p>` + $('bkSummary').innerHTML;
      logLine(`批量计划${sim ? '模拟' : '执行'}：通过 ${okN} 警告 ${warnN} 跳过 ${skipN} 失败 ${failN}`);
    } catch (e) { pg.end('出错停止：' + E.decodeErr(e), 'err'); $('bkSummary').innerHTML = `<p class="err">${esc(E.decodeErr(e))}</p>` + $('bkSummary').innerHTML; if (sim) B.simOk = null; }
    finally { B.running = false; updateButtons(); renderAcct(); }
  }
  async function execute() {
    if (!B.plan || B.simOk !== simSig()) return alert('请先对当前计划完成一次模拟（预检通过）再执行');
    const P = B.plan;
    const ok = await confirmDialog('确认真实执行（批量计划）', `<p class="err"><b>⚠️ 将按时间表广播真实交易，不可撤销。</b></p>
      <p>出资账号（${payerTag()}）：<span class="mono">${esc(payer().address)}</span><br>动作 <b>${P.acts.length}</b> 笔，花费 U 合计 <b>${P.spent}</b>（上限 ${P.params.cap}），种子 ${esc(P.seed)}<br>
      时间表会整体平移到现在开始；本页必须一直开着，关闭或刷新即停止（密钥同时清除）。任何一步失败立即停止。授权都只授权确切金额。</p>`, { requireType: true, okText: '确认执行' });
    if (ok) await runAll('real');
  }

  // ---------- 注册计划（单独运行） ----------
  const RG = { plan: null, results: {}, simOk: null, bound: null, boundAt: 0 };
  const regSig = () => RG.plan && B.funder ? JSON.stringify({ f: B.funder.address, pay: payer() ? payer().address : '', t0: RG.plan.t0, i: RG.plan.rows.map(x => x.index), m: RG.plan.p.mode, r: RG.plan.p.root, b: RG.plan.p.fundBnb, sw: RG.plan.p.sweep ? (RG.plan.p.sweepTo || 'funder') : '', fs: !!RG.plan.p.fast }) : '';
  // 从开始序号 from（默认 1）往后扫（只读 isBound），挑出 want 个未注册的；每次最多扫 20000 个
  async function pickUnbound(want, from = 1) {
    const out = []; let start = from; const SPAN = 20000; const MAXI = from + SPAN - 1;
    while (out.length < want && start <= MAXI) {
      const batch = Array.from({ length: Math.min(250, MAXI - start + 1) }, (_, i) => start + i);
      $('bkRegHint').textContent = `正在查找未注册的子地址：已查到第 ${Math.min(start + 249, MAXI)} 个，找到 ${out.length}/${want}`;
      const m = await boundMap(batch);
      for (const ix of batch) { if (!m[ix]) out.push(ix); if (out.length >= want) break; }
      start += 250;
    }
    if (out.length < want) throw new Error(`第 ${from}–${MAXI} 号子地址里只找到 ${out.length} 个未注册的`);
    return out;
  }
  async function regGenerate() {
    if (B.running) return;
    try {
      CFG = readUi(); lsSet(K.cfg, CFG);
      const q = parseRegStandalone(CFG); RG.bound = null; RG.boundAt = 0;
      if (!B.root) throw new Error('请先导入账号（需要用助记词推出子地址，才能查哪些还没注册）');
      $('bkRegGen').disabled = true;
      try { q.idx = await pickUnbound(q.want, q.from); } finally { $('bkRegGen').disabled = false; $('bkRegHint').textContent = ''; }
      let t = Date.now() + 30000; const rows = [];
      q.idx.forEach((index, k) => {
        const row = { index, refIdx: q.mode === 'chain' && k ? q.idx[k - 1] : null };
        if (q.fund) { row.tFund = t; t += between(Math.random, q.fw) * 1000; }
        row.t = t; rows.push(row);
        if (k < q.idx.length - 1) t += between(Math.random, q.gap) * 1000;
      });
      const bInit = {}; q.idx.forEach(ix => { bInit[ix] = false; });
      RG.bound = bInit; RG.boundAt = Date.now();
      RG.plan = { p: q, rows, t0: rows[0].tFund || rows[0].t }; RG.results = {}; RG.simOk = null;
      lsSet(K.reg, { plan: RG.plan, results: RG.results }); renderReg(); updateButtons(); $('bkRegPre').innerHTML = '';
      logLine(`注册计划：从第 ${q.from} 号往后，自动挑出 ${rows.length} 个未注册子地址（序号 ${q.idx[0]}–${q.idx[q.idx.length - 1]}）`);
    } catch (e) { $('bkRegSummary').innerHTML = `<p class="err">生成失败：${esc(e.message)}</p>`; alert(e.message); }
  }
  const sweepDest = q => q.sweepTo || (B.funder ? (payer() ? payer().address : '主钱包（还没在「钱包」板块导入）') : '出资账号（导入后显示）');
  function renderReg() {
    const nx = $('bkRegNext'); if (nx) nx.textContent = RG.plan && RG.plan.rows.length ? `上次的注册预览到第 ${Math.max(...RG.plan.rows.map(x => x.index))} 号，全部注册完后可从第 ${Math.max(...RG.plan.rows.map(x => x.index)) + 1} 号开始。` : '';
    const el = $('bkRegPlan'); if (!el) return;
    if (!RG.plan) { el.innerHTML = ''; $('bkRegSummary').innerHTML = ''; return; }
    const q = RG.plan.p, rows = RG.plan.rows, rootTxt = q.root ? short(q.root) : (B.funder ? short(B.funder.address) + (B.useMaster ? '（本板块 /0）' : '（出资账号）') : '出资账号');
    const last = rows[rows.length - 1].t;
    const bd = RG.bound; const doneN = bd ? rows.filter(x => bd[x.index]).length : 0; const todoN = rows.length - doneN;
    const bnbTxt = q.fund ? `<br>已注册检查：${!B.root ? '导入账号后自动检查' : !bd ? '检查中…' : `待注册 <b>${todoN}</b> 个 · 已注册 <b>${doneN}</b> 个（跳过：不入金、不注册${q.sweep ? '，仍会归集' : ''}）`} · 出资账号需转出 BNB ≈ <b>${Math.round(Number(q.fundBnb) * todoN * 1e8) / 1e8}</b>（${q.fundBnb} × ${todoN}，按地址现有余额补足，实际可能更少；另加出资账号自己的转账 gas）` : `<br>已注册检查：${!B.root ? '导入账号后自动检查' : !bd ? '检查中…' : `待注册 <b>${todoN}</b> 个 · 已注册 <b>${doneN}</b> 个（跳过${q.sweep ? '，仍会归集' : ''}）`}`;
    $('bkRegSummary').innerHTML = `<p>${rows.length} 个地址 · 方式：${q.mode === 'chain' ? '链式' : '全部绑到 ' + esc(rootTxt)} · 批量注册间隔 ${q.gap[0]}–${q.gap[1]} 秒${q.fund ? ` · 每地址补足 BNB ${q.fundBnb}，入金后等 ${q.fw[0]}–${q.fw[1]} 秒` : ' · 不入金（地址需自己有 BNB 付 gas）'}${q.sweep ? `<br><b>注册后归集到：</b><span class="mono">${esc(sweepDest(q))}</span>${q.sweepTo ? ' <span class="warn">（指定地址，请核对）</span>' : '（出资账号/主地址）'}` : ''}${bnbTxt}<br>开始 ${tstr(RG.plan.t0)} · 结束约 ${tstr(last)}（泰国本机时间）· 共 ${dur(last - RG.plan.t0)}；真实执行会整体平移到点执行时开始</p>`;
    paintIn(PGR, el, `<div class="tablewrap" style="max-height:360px"><table><tr><th>#</th><th>序号</th><th>地址</th><th>推荐人</th><th>入金时间</th><th>注册时间</th><th>距开始</th><th>归集</th><th>状态</th><th>交易</th></tr>${rows.map((x, i) => {
      const r = Object.assign({}, RG.results[x.index] || {}); const addr = B.root ? sub(x.index).address : '';
      const isB = !!(bd && bd[x.index]); if (!r.status && isB) { r.status = 'skip'; r.text = '已注册，跳过' + (q.sweep ? '（会归集）' : ''); }
      const ref = x.refIdx != null ? `#${x.refIdx}${B.root ? ' ' + short(sub(x.refIdx).address) : ''}` : esc(rootTxt);
      const cls = r.status === 'done' || r.status === 'simok' ? 'ok' : r.status === 'failed' ? 'err' : r.status === 'skip' ? 'muted' : r.status === 'simwarn' ? 'warn' : '';
      const tx = Object.entries(r.txs || {}).map(([k, h]) => `${esc(k)}:${explorerTx(h, BSC)}`).join(' ');
      return `<tr${r.status === 'running' ? ' class="cur"' : ''}><td>${i + 1}</td><td>${x.index}</td><td class="addr">${addr ? explorerAddr(addr, BSC) : '<span class="muted">导入后显示</span>'}</td><td class="mono">${ref}</td><td>${x.tFund && !isB ? tstr(x.tFund) : '—'}</td><td>${tstr(x.t)}</td><td>+${dur(x.t - RG.plan.t0)}</td><td class="mono">${q.sweep ? '→ ' + esc(short(sweepDest(q))) : '—'}</td><td class="${cls}" style="white-space:normal">${esc(r.text || '待处理')}</td><td style="white-space:normal">${tx}</td></tr>`;
    }).join('')}</table></div>`);
  }
  // 注册后归集：绑定成功后立刻把 USDT + 剩余 BNB 转到归集地址（复用钱包页归集的 planChildSweep 计算：先代币、后原生币，预留 gas）
  async function sweepOne(w, sim, q, set, notes, step, ctxOf, already, opts = {}) {
    const p = prov(), c = C(); const to = q.sweepTo || payer().address;
    if (to.toLowerCase() === w.address.toLowerCase()) { notes.push('归集地址就是该地址本身，跳过归集'); return; }
    const [usdt, rawNative] = await Promise.all([
      opts.usdt !== undefined ? opts.usdt : bal(c.payToken, w.address),
      opts.native !== undefined ? opts.native : p.getBalance(w.address),
    ]);
    let native = rawNative;
    const chainId = S.chains[BSC].chainId;
    if (sim && !already) { // 模拟时地址还没入金/绑定：按「入金数量 − 当前绑定 gas」估算展示
      let bindCost = 0n;
      const qb = await E.quoteTx(p, w.address, { to: c.binding, data: BIND.encodeFunctionData('bind', [q.root || B.funder.address]), value: 0n }, chainId);
      if (qb.ok) bindCost = qb.gasCost;
      const assumed = q.fund ? toW(String(q.fundBnb)) : native;
      native = assumed > bindCost ? assumed - bindCost : 0n;
    }
    let gasEst = 0n, gp = opts.gasPrice || 0n;
    if (usdt > 0n) {
      const qt = await E.quoteTx(p, w.address, { to: c.payToken, data: ERC.encodeFunctionData('transfer', [to, usdt]), value: 0n }, chainId);
      if (qt.ok) { gasEst = qt.gas; gp = qt.gasPrice || gp; }
    }
    if (!gp) {
      const fee = await p.getFeeData(); gp = fee.gasPrice || 0n;
    }
    if (!gp) throw new Error('读不到当前 gas 价格');
    const plan = E.planChildSweep({ native, tokens: usdt > 0n && gasEst ? [{ symbol: 'USDT', address: c.payToken, decimals: 18, amount: usdt, gasEst }] : [], gasPrice: gp, nativeGasEst: 21000n });
    const canTok = usdt > 0n && !plan.topup && gasEst;
    if (sim) {
      const parts = [];
      if (usdt > 0n) parts.push(canTok ? `USDT ${fmt(usdt)}` : `USDT ${fmt(usdt)}（BNB 不够付转账 gas，会跳过）`);
      parts.push(plan.nativeSend > 0n ? `BNB ≈ ${fmt(plan.nativeSend, 6)}` : 'BNB 余额低于归集 gas，跳过');
      notes.push(`注册后归集到 ${short(to)}：${parts.join('，')}（按当前 gas 价预估，执行时会重估）`);
      return;
    }
    const ctx = await ctxOf(w);
    if (canTok) {
      await step(ctx, `归集 ${fmt(usdt)} USDT → ${short(to)}`, { to: c.payToken, data: ERC.encodeFunctionData('transfer', [to, usdt]), value: 0n }, 'sweepU', false);
    } else if (usdt > 0n) notes.push(`USDT ${fmt(usdt)} 未归集：BNB 不够付转账 gas 或无法预估`);
    const left = canTok ? await p.getBalance(w.address) : native;
    const bnbGasLimit = 21000n;
    const send = left > bnbGasLimit * gp ? left - bnbGasLimit * gp : 0n;
    if (send > 0n) {
      const res = await E.sendPipeline(ctx, [{
        tx: { to, value: send },
        label: `[注册 ${opts.index ?? ''}] 归集 ${fmt(send, 6)} BNB → ${short(to)}`,
        key: 'sweepB',
        gasLimit: bnbGasLimit,
        onHash: hash => set({ tx: { sweepB: hash } }),
      }]);
      if (res[0].status === 'fail') { const err = new Error(`归集 BNB：${res[0].detail}`); err.tx = res[0].tx; err.pending = !!res[0].pending; throw err; }
      notes.push(`归集 ${fmt(send, 6)} BNB → ${short(to)} ✓`);
    } else notes.push('剩余 BNB 低于归集 gas，留在地址里');
  }
  async function runReg(mode) {
    if (!RG.plan || !B.funder) return alert('请先导入账号并生成注册预览');
    if (B.running) return;
    const sim = mode === 'sim'; B.running = true; B.stop = false; updateButtons();
    const p = prov(), c = C(), q = RG.plan.p, rows = RG.plan.rows, chainId = S.chains[BSC].chainId;
    const root = q.root || B.funder.address;
    const fastReal = !sim && q.mode === 'fixed' && (q.fast || (q.gap[1] === 0 && q.fw[1] === 0));
    let okN = 0, warnN = 0, skipN = 0, failN = 0; const top = [];
    const pg = PGR || { start() {}, at() {}, phase() {}, count() {}, end() {} };
    const cnt = () => pg.count({ ok: okN, warn: warnN, fail: failN, skip: skipN });
    pg.start(rows.length, sim ? '注册模拟中' : (fastReal ? '极速注册执行中' : '注册执行中')); pg.phase('预检中…');
    try {
      const reuseBound = sim && RG.bound && RG.boundAt && (Date.now() - RG.boundAt < 10000) && rows.every(x => typeof RG.bound[x.index] === 'boolean');
      const [fee, bmap] = await Promise.all([
        p.getFeeData(),
        reuseBound ? Promise.resolve(RG.bound) : boundMap(rows.map(x => x.index)),
      ]);
      const gp = fee.gasPrice || 0n;
      RG.bound = bmap; if (!reuseBound) RG.boundAt = Date.now();
      const states = rows.map(x => !!bmap[x.index]);
      const todo = rows.filter((x, i) => !states[i]).length;
      const needB = q.fund ? toW(String(q.fundBnb)) * BigInt(todo) + BigInt(todo) * 70000n * gp : 0n, needU = 0n;
      const perAddrGas = (130000n + (q.sweep ? 2n * 70000n : 0n)) * gp; // 绑定 + 归集两笔的大致 gas
      if (B.useMaster && !masterW()) throw new Error('已勾选用主钱包出资，但还没有在「钱包」板块导入主钱包');
      const PA = payer().address;
      const [fbB, fbU, elig, bcfgRaw] = await Promise.all([
        p.getBalance(PA),
        bal(c.payToken, PA),
        inviterEligible(p, { contracts: c }, root).catch(e => ({ ok: false, why: E.decodeErr(e) })),
        p.call({ to: c.binding, data: SEL.finCfg }),
      ]);
      const bcfg = words(bcfgRaw); const limitOn = (bcfg[2] || 0n) === 1n;
      const okB = fbB >= needB, okU = fbU >= needU;
      const gates = []; if (!elig.ok) gates.push('推荐人：' + elig.why); if (q.fund && (!okB || !okU)) gates.push('出资账号余额不足');
      $('bkRegPre').innerHTML = `<p><b>预检</b>：待注册 ${todo} 个（已绑定 ${rows.length - todo} 个会跳过）${q.fund ? ` · 出资账号（${payerTag()} ${esc(short(PA))}）BNB 需 ≈ ${fmt(needB, 6)} 有 ${fmt(fbB, 6)} <span class="${okB ? 'ok' : 'err'}">${okB ? '够' : '不足'}</span>${needU ? ` · USDT 需 ${fmt(needU)} 有 ${fmt(fbU)} <span class="${okU ? 'ok' : 'err'}">${okU ? '够' : '不足'}</span>` : ''}${toW(String(q.fundBnb)) < perAddrGas ? ` <span class="warn">（每地址 ${q.fundBnb} BNB 可能不够付绑定${q.sweep ? '+归集' : ''}的 gas，按当前 gas 价约需 ${fmt(perAddrGas, 6)}）</span>` : ''}` : ''}${q.sweep ? `<br>注册后归集到 <span class="mono">${esc(sweepDest(q))}</span>` : ''}<br>
        推荐人 ${esc(short(root))}：<span class="${elig.ok ? 'ok' : 'err'}">${esc(elig.why || '可用')}</span>${q.mode === 'chain' && limitOn ? '<br><span class="warn">链式 + 合约推荐人限制开着：上一个地址没认购时，下一个地址无法绑到它下面，执行会在那里停下。</span>' : ''}${fastReal ? '<br><span class="ok">将使用极速批量：先流水线补足 BNB，再 6 并发绑定与归集（跳过等待间隔）。</span>' : ''}</p>`;
      if (!sim && gates.length) throw new Error('预检未通过：' + gates.join('；'));
      const shift = sim ? 0 : Math.max(0, Date.now() + 5000 - RG.plan.t0);
      const nonces = {};
      const simFund = sim && q.fund ? toW(String(q.fundBnb)) : null; // 模拟：子地址按「已入金」余额计算 gas
      const ctxOf = async w => { if (!sim && nonces[w.address] === undefined) nonces[w.address] = await p.getTransactionCount(w.address, 'pending'); return { wallet: w, mode, chainId, scope: {}, onPhase: t => pg.phase(t), nextNonce: async () => nonces[w.address]++, simMinBal: simFund && w.address !== PA ? simFund : undefined }; };
      let rrT = null; const rerender = () => { if (!sim && !fastReal) return renderReg(); if (!rrT) rrT = setTimeout(() => { rrT = null; renderReg(); }, 300); };
      if (fastReal) {
        if (!gp) throw new Error('读不到当前 gas 价格');
        const pendingItems = rows.map((x, i) => ({ x, i, w: sub(x.index) })).filter(({ x }) => {
          const prev = RG.results[x.index];
          return !(prev && (prev.status === 'done' || prev.status === 'skip'));
        });
        const setAt = (ix, patch) => {
          const { tx, ...rest } = patch;
          const r = RG.results[ix] = Object.assign({ txs: {} }, RG.results[ix], rest);
          if (tx) Object.assign(r.txs, tx);
          rerender();
        };
        const addrList = pendingItems.map(it => it.w.address);
        pg.phase('一次性批量读取子地址余额…');
        const tokKey = c.payToken.toLowerCase();
        const balSnap = addrList.length ? await E.balances(p, addrList, q.sweep ? [c.payToken] : []) : {};
        for (const it of pendingItems) {
          const entry = balSnap[it.w.address] || (balSnap[it.w.address] = {});
          if (entry.native == null) entry.native = await p.getBalance(it.w.address);
          if (q.sweep && entry[tokKey] == null) entry[tokKey] = await bal(c.payToken, it.w.address);
        }
        // 第一阶段：统一流水线补足 BNB
        const fundFailed = new Set();
        if (q.fund && pendingItems.length) {
          const tb = toW(String(q.fundBnb));
          const fundJobs = pendingItems
            .filter(it => !states[it.i] && balSnap[it.w.address].native < tb)
            .map(it => ({ ...it, delta: tb - balSnap[it.w.address].native }));
          if (fundJobs.length) {
            if (typeof runAirdropPipeline !== 'function') throw new Error('缺少流水线模块 runAirdropPipeline');
            const fundGasLimit = E.gasPad(21000n);
            const funder = payer();
            const startNonce = await p.getTransactionCount(funder.address, 'pending');
            let fk = 0;
            pg.phase(`第一阶段：流水线补足 ${fundJobs.length} 个地址 BNB…`);
            const out = await runAirdropPipeline(fundJobs, startNonce, {
              pollMs: 1000, maxWaitMs: 180000,
              broadcast: async (job, nonce) => {
                pg.at(++fk, `补足 BNB #${job.x.index} ${short(job.w.address)}`);
                const sent = await funder.sendTransaction({ to: job.w.address, value: job.delta, nonce, gasLimit: fundGasLimit, gasPrice: gp, chainId });
                return { hash: sent.hash };
              },
              record: (job, hash) => {
                setAt(job.x.index, { status: 'running', text: `补足 ${fmt(job.delta, 6)} BNB 已广播，待确认…`, tx: { BNB: hash } });
              },
              getReceipt: h => p.getTransactionReceipt(h),
              onUpdate: (job, u) => {
                if (u.st === 'confirmed') {
                  balSnap[job.w.address].native += job.delta;
                  setAt(job.x.index, { status: 'running', text: `补足 ${fmt(job.delta, 6)} BNB ✓，等待绑定…`, tx: { BNB: u.hash } });
                } else if (u.st === 'broadcast-failed') {
                  fundFailed.add(job.w.address.toLowerCase());
                  setAt(job.x.index, { status: 'failed', text: '补足 BNB 广播失败：' + E.decodeErr(u.error) });
                } else if (u.st === 'receipt-failed') {
                  fundFailed.add(job.w.address.toLowerCase());
                  setAt(job.x.index, { status: 'failed', text: '补足 BNB 链上失败（已回滚）', tx: { BNB: u.hash } });
                }
              },
            });
            for (const job of out.notSent) {
              fundFailed.add(job.w.address.toLowerCase());
              setAt(job.x.index, { status: 'failed', text: '补足 BNB 未广播（前面失败已停止）' });
            }
            for (const job of out.pending) {
              const target = job.item || job;
              fundFailed.add(target.w.address.toLowerCase());
              setAt(target.x.index, { status: 'failed', text: '补足 BNB 等待确认超时（请先到浏览器核对）' });
            }
            lsSet(K.reg, { plan: RG.plan, results: RG.results });
          }
        }
        // 第二阶段：6 并发绑定与归集
        const sweepTo = q.sweepTo || PA;
        let doneN = 0, next = 0;
        const doFastRow = async it => {
          const { x, i, w } = it;
          const addr = w.address;
          if (fundFailed.has(addr.toLowerCase())) { failN++; return; }
          const set = patch => setAt(x.index, patch);
          const notes = [];
          const snap = balSnap[addr] || { native: 0n };
          const usdt0 = q.sweep ? (snap[tokKey] ?? 0n) : 0n;
          const step = async (ctx, label, tx, key) => {
            const r = await E.sendOrSim(ctx, tx, `[注册 ${x.index}] ${label}`);
            if (r.tx) set({ tx: { [key]: r.tx } });
            if (r.status === 'fail') { const err = new Error(`${label}：${r.detail}`); err.tx = r.tx; err.pending = !!r.pending; throw err; }
            notes.push(`${label} ✓`);
          };
          const sweepFast = async (already) => {
            if (sweepTo.toLowerCase() === addr.toLowerCase()) { notes.push('归集地址就是该地址本身，跳过归集'); return; }
            if (usdt0 === 0n) {
              const left = already ? snap.native : await p.getBalance(addr);
              const bnbGasLimit = 21000n;
              const send = left > bnbGasLimit * gp ? left - bnbGasLimit * gp : 0n;
              if (send > 0n) {
                const sres = await E.sendPipeline({ wallet: w, mode: 'real', chainId, scope: {}, onPhase: t => pg.phase(t) }, [{
                  tx: { to: sweepTo, value: send },
                  label: `[注册 ${x.index}] 归集 ${fmt(send, 6)} BNB → ${short(sweepTo)}`,
                  key: 'sweepB',
                  gasLimit: bnbGasLimit,
                  onHash: hash => set({ tx: { sweepB: hash } }),
                }]);
                if (sres[0].status === 'fail') { const err = new Error(`归集 BNB：${sres[0].detail}`); err.tx = sres[0].tx; err.pending = !!sres[0].pending; throw err; }
                notes.push(`归集 ${fmt(send, 6)} BNB → ${short(sweepTo)} ✓`);
              } else notes.push('剩余 BNB 低于归集 gas，留在地址里');
            } else {
              await sweepOne(w, false, q, set, notes, step, ctxOf, already, { usdt: usdt0, gasPrice: gp, index: x.index });
            }
          };
          try {
            if (states[i]) {
              if (q.sweep) { set({ status: 'running', text: '执行归集中…' }); await sweepFast(true); }
              set({ status: 'skip', text: '已注册，跳过（不入金、不注册）' + (notes.length ? '；' + notes.join('；') : '') });
              skipN++;
            } else {
              set({ status: 'running', text: '绑定中…' });
              const bres = await E.sendPipeline({ wallet: w, mode: 'real', chainId, scope: {}, onPhase: t => pg.phase(t) }, [{
                tx: { to: c.binding, data: BIND.encodeFunctionData('bind', [root]), value: 0n },
                label: `[注册 ${x.index}] 绑定推荐人 ${short(root)}`,
                key: 'bind',
                gasLimit: 250000n,
                onHash: hash => set({ tx: { bind: hash } }),
              }]);
              if (bres[0].status === 'fail') { const err = new Error(`绑定推荐人：${bres[0].detail}`); err.tx = bres[0].tx; err.pending = !!bres[0].pending; throw err; }
              notes.push(`绑定推荐人 ${short(root)} ✓`);
              if (q.sweep) { set({ status: 'running', text: '归集中…' }); await sweepFast(false); }
              okN++; set({ status: 'done', text: notes.join('；') });
            }
          } catch (e) {
            failN++; set({ status: 'failed', text: E.decodeErr(e) });
            top.push(`序号 ${x.index} 失败：` + E.decodeErr(e));
          }
          lsSet(K.reg, { plan: RG.plan, results: RG.results });
        };
        const worker = async () => {
          while (next < pendingItems.length && !B.stop) {
            const it = pendingItems[next++];
            await doFastRow(it);
            doneN++; cnt(); $('bkRegHint').textContent = `极速执行 ${doneN}/${pendingItems.length}`; pg.at(doneN, '极速批量（6 并发）');
          }
        };
        await Promise.all(Array.from({ length: Math.min(6, pendingItems.length) }, worker));
        if (B.stop) top.push('已手动停止');
      } else {
        const fctx = await ctxOf(payer());
        // 一个地址的完整流程；返回 'stop' 表示停止后续
        const doRow = async i => {
          if (B.stop) return 'stop';
          const x = rows[i], w = sub(x.index), prev = RG.results[x.index];
          if (!sim && prev && (prev.status === 'done' || prev.status === 'skip')) return;
          const set = patch => { const { tx, ...rest } = patch; const r = RG.results[x.index] = Object.assign({ txs: {} }, RG.results[x.index], rest); if (tx) Object.assign(r.txs, tx); rerender(); };
          const waitTo = async at => {
            const ms = at - Date.now();
            while (!sim && Date.now() < at && !B.stop) { $('bkRegHint').textContent = `等待 #${i + 1}（序号 ${x.index}），还剩 ${dur(at - Date.now())}`; pg.phase(`按计划时间等待，还剩 ${dur(at - Date.now())}`, { noTimer: true }); await sleep(Math.min(1000, at - Date.now())); }
            return ms > 5000;
          };
          const notes = []; let dep = false;
          const step = async (ctx, label, tx, key, depOk) => {
            const r = await E.sendOrSim(ctx, tx, `[注册 ${x.index}] ${label}`);
            if (r.tx) set({ tx: { [key]: r.tx } });
            if (r.status === 'fail') { const err = new Error(`${label}：${r.detail}`); err.tx = r.tx; err.pending = !!r.pending; throw err; }
            if (r.status === 'sim-fail') { if (depOk) { dep = true; notes.push(`${label}：依赖前一个地址上链，模拟无法验证`); return; } throw new Error(`${label}：模拟回滚 ${r.detail}`); }
            notes.push(`${label} ✓`);
          };
          // 已注册：不入金、不注册；勾了归集才归集
          const skipBound = async why => {
            if (q.sweep) { set({ status: 'running', text: (sim ? '模拟' : '执行') + '归集中…' }); try { await sweepOne(w, sim, q, set, notes, step, ctxOf, true, { gasPrice: gp, index: x.index }); } catch (e) { notes.push('归集失败：' + E.decodeErr(e)); } }
            set({ status: 'skip', text: why + (notes.length ? '；' + notes.join('；') : '') }); skipN++;
          };
          if (!(sim && q.mode !== 'chain')) pg.at(i + 1, `序号 ${x.index} ${short(w.address)}`);
          if (states[i]) { await skipBound('已注册，跳过（不入金、不注册）'); lsSet(K.reg, { plan: RG.plan, results: RG.results }); return; }
          set({ status: 'running', text: sim ? '模拟中…' : '执行中…' });
          try {
            if (q.fund) {
              const longWait = await waitTo(x.tFund + shift); if (B.stop) return 'stop';
              if (!sim && longWait && !!BIND.decodeFunctionResult('isBound', await p.call({ to: c.binding, data: BIND.encodeFunctionData('isBound', [w.address]) }))[0]) { await skipBound('入金前复查：已注册，跳过（未入金）'); lsSet(K.reg, { plan: RG.plan, results: RG.results }); return; }
              const hb = await p.getBalance(w.address), tb = toW(String(q.fundBnb));
              if (tb > hb) await step(fctx, `入金 ${fmt(tb - hb, 6)} BNB`, { to: w.address, value: tb - hb }, 'BNB', false);
            }
            const longWait2 = await waitTo(x.t + shift); if (B.stop) return 'stop';
            if (!sim && !q.fund && longWait2 && !!BIND.decodeFunctionResult('isBound', await p.call({ to: c.binding, data: BIND.encodeFunctionData('isBound', [w.address]) }))[0]) { await skipBound('注册前复查：已注册，跳过'); lsSet(K.reg, { plan: RG.plan, results: RG.results }); return; }
            const ref = x.refIdx != null ? sub(x.refIdx).address : root;
            if (!sim && x.refIdx != null) { const el = await inviterEligible(p, { contracts: c }, ref); if (!el.ok) throw new Error('上一个地址还不能当推荐人：' + el.why); }
            await step(await ctxOf(w), `绑定推荐人 ${short(ref)}`, { to: c.binding, data: BIND.encodeFunctionData('bind', [ref]), value: 0n }, 'bind', sim && x.refIdx != null);
            if (!sim) { const ok = !!BIND.decodeFunctionResult('isBound', await p.call({ to: c.binding, data: BIND.encodeFunctionData('isBound', [w.address]) }))[0]; if (!ok) throw new Error('交易已确认但链上 isBound 仍为否'); }
            if (q.sweep && !dep) await sweepOne(w, sim, q, set, notes, step, ctxOf, false, { gasPrice: gp, index: x.index });
            if (sim) { if (dep) { warnN++; set({ status: 'simwarn', text: '模拟：' + notes.join('；') }); } else { okN++; set({ status: 'simok', text: '模拟通过：' + notes.join('；') }); } }
            else { okN++; set({ status: 'done', text: notes.join('；') }); }
          } catch (e) {
            failN++; set({ status: 'failed', text: E.decodeErr(e) });
            if (!sim) {
              const go = await confirmDialog('本地址失败，是否继续？', `<p>序号 ${x.index} <span class="mono">${esc(short(w.address))}</span> 未完成：</p><p class="err">${esc(E.decodeErr(e))}</p>${e.tx ? `<p>交易：${explorerTx(e.tx, BSC)}</p>` : ''}<p class="hint">${q.mode === 'chain' ? '链式绑定下，上一个失败后通常不应继续。' : ''}默认请停止，先到区块浏览器核对。若确定可以跳过这个地址，再继续下一个。</p>`, { okText: '跳过并继续下一地址', cancelText: '停止后续' });
              if (!go) { top.push('出错已停止：' + E.decodeErr(e)); return 'stop'; }
              top.push(`序号 ${x.index} 已跳过：` + E.decodeErr(e));
            }
          }
          lsSet(K.reg, { plan: RG.plan, results: RG.results });
        };
        // 模拟 + 固定推荐人：各地址互不依赖，同时跑 6 个，速度快很多；链式和普通真实执行仍逐个按顺序来
        let doneN = 0; const progress = () => { cnt(); if (sim) $('bkRegHint').textContent = `模拟中 ${doneN}/${rows.length}`; if (sim && q.mode !== 'chain') pg.at(doneN, '同时模拟 6 个'); };
        if (sim && q.mode !== 'chain') {
          let next = 0;
          const worker = async () => { while (next < rows.length && !B.stop) { const i = next++; await doRow(i); doneN++; progress(); } };
          await Promise.all(Array.from({ length: Math.min(6, rows.length) }, worker));
          if (B.stop) top.push('已手动停止');
        } else {
          for (let i = 0; i < rows.length; i++) {
            if (B.stop) { top.push('已手动停止'); break; }
            if (await doRow(i) === 'stop') break;
            doneN++; progress();
          }
        }
      }
      renderReg(); cnt(); pg.end(`注册${sim ? '模拟' : '执行'}结束：通过 ${okN} · 失败 ${failN}${top.length ? ' · ' + top.join('；') : ''}`, failN ? 'err' : 'ok');
      const passed = sim && failN === 0 && !gates.length && !B.stop;
      if (sim) RG.simOk = passed ? regSig() : null;
      $('bkRegSummary').innerHTML = `<p class="${failN ? 'err' : 'ok'}">注册${sim ? '模拟' : '执行'}结束：通过 ${okN} · 依赖前一个无法验证 ${warnN} · 跳过 ${skipN} · 失败 ${failN}${top.length ? ' · ' + esc(top.join('；')) : ''}${sim ? (passed ? '。可以点「执行注册（真实）」。' : '。预检或模拟未通过，不能执行。') : ''}</p>` + $('bkRegSummary').innerHTML;
      logLine(`注册计划${sim ? '模拟' : '执行'}：通过 ${okN} 警告 ${warnN} 跳过 ${skipN} 失败 ${failN}`);
    } catch (e) { pg.end('出错停止：' + E.decodeErr(e), 'err'); $('bkRegSummary').innerHTML = `<p class="err">${esc(E.decodeErr(e))}</p>` + $('bkRegSummary').innerHTML; if (sim) RG.simOk = null; }
    finally { B.running = false; $('bkRegHint').textContent = ''; updateButtons(); lsSet(K.reg, { plan: RG.plan, results: RG.results }); renderAcct(); }
  }
  async function regExecute() {
    if (!RG.plan || RG.simOk !== regSig()) return alert('请先对当前注册预览完成一次模拟（预检通过）再执行');
    const q = RG.plan.p;
    const isFast = q.mode === 'fixed' && (q.fast || (q.gap[1] === 0 && q.fw[1] === 0));
    const ok = await confirmDialog('确认真实执行（注册计划）', `<p class="err"><b>⚠️ 将广播真实交易（${q.fund ? '入金 + ' : ''}绑定推荐人${q.sweep ? ' + 归集' : ''}），绑定不可撤销。</b></p>
      <p>出资账号（${payerTag()}）：<span class="mono">${esc(payer().address)}</span><br>地址 <b>${RG.plan.rows.length}</b> 个 · 方式 ${q.mode === 'chain' ? '链式' : '固定推荐人 ' + esc(q.root || B.funder.address)}${isFast ? ' · <b>极速批量</b>' : ''}<br>
      ${q.sweep ? `<b>注册后归集到：</b><span class="mono">${esc(sweepDest(q))}</span>${q.sweepTo ? ' <span class="warn">（指定地址，请再核对一遍）</span>' : '（出资账号/主地址）'}<br>每个地址绑定成功后立刻把 USDT 和剩余 BNB 转过去；余额不够付 gas 的跳过。<br>` : ''}已绑定的地址自动跳过；本页必须一直开着。<br>${isFast ? '极速批量：先一次性批量查余额并用流水线补足 BNB，再 6 并发发送绑定（固定 gas 上限 250000）与归集（纯 BNB 归集固定 21000）；单地址失败不影响其他地址，结束后统一查看结果。' : '每一笔都会重新 estimateGas（加 20% 缓冲）、读取当前 gas 价，并在发送前检查发送方 BNB；一笔确认成功（回执 status=1）后才进行下一步或下一个地址；nonce 每次从链上 pending 读取。某一笔失败或等待确认超时会停下，可选择停止后续或跳过该地址继续。'}</p>`, { requireType: true, okText: '确认执行' });
    if (ok) await runReg('real');
  }

  // ---------- 导入导出 / 清理 ----------
  function exportCfg() { download('bulk-params.json', JSON.stringify(readUi(), null, 1), 'application/json'); }
  function importCfg(ev) {
    const f = ev.target.files[0]; if (!f) return;
    f.text().then(t => {
      const j = JSON.parse(t); if (!j || typeof j !== 'object') throw new Error('格式不对');
      if (/mnemonic|privateKey|xprv|secret/i.test(t)) throw new Error('文件里像是含有密钥字段，已拒绝导入');
      const o = { ...DEF }; for (const k of Object.keys(DEF)) if (k in j) o[k] = typeof DEF[k] === 'boolean' ? !!j[k] : String(j[k]).slice(0, 80);
      CFG = o; lsSet(K.cfg, CFG); fillUi(); invalidate(); logLine('批量计划：已导入参数');
    }).catch(e => alert('导入失败：' + e.message)).finally(() => { ev.target.value = ''; });
  }
  function exportCsv() {
    if (!B.plan) return alert('没有计划');
    const rows = ['n,time,index,address,action,amount_u,detail,status,txs'];
    B.plan.acts.forEach((a, i) => { const r = B.results[a.id] || {}; rows.push([i + 1, new Date(a.t).toISOString(), a.index, B.root ? sub(a.index).address : '', FLOWNAME[a.flow], a.flow === 'fund' || a.flow === 'reg' ? '' : a.u, '"' + detail(a).replace(/"/g, "'") + '"', r.status || 'pending', Object.entries(r.txs || {}).map(([k, h]) => k + ':' + h).join(' ')].join(',')); });
    download('bulk_plan.csv', rows.join('\n')); logLine('已导出批量计划 CSV（不含密钥）');
  }
  function deleteSaved() {
    if (!confirm('删除本板块保存的计划和结果？（参数保留；不影响链上）')) return;
    try { localStorage.removeItem(K.plan); } catch {}
    B.plan = null; B.results = {}; B.simOk = null; renderPlan(); updateButtons();
  }
  function wipe() {
    B.root = null; B.funder = null; B.subs.clear(); B.simOk = null; B.stop = true; B.funderBal = null;
    const s = $('bkSecret'); if (s) s.value = '';
    RG.simOk = null;
    try { renderAcct(); renderPlan(); renderReg(); updateButtons(); } catch {}
  }
  function init() {
    renderUi();
    if (d.createProgress) { PG = d.createProgress($('bkPlan')); PGR = d.createProgress($('bkRegPlan')); }
    $('bkImport').onclick = importAccount;
    $('bkUseMaster').onchange = e => { B.useMaster = e.target.checked; B.simOk = null; RG.simOk = null; if (B.funder) renderAcct(); renderReg(); updateButtons(); };
    $('bkGen').onclick = () => generate(false); $('bkReroll').onclick = () => generate(true);
    $('bkSim').onclick = () => runAll('sim'); $('bkExec').onclick = execute; $('bkStop').onclick = () => { B.stop = true; };
    $('bkCfgExport').onclick = exportCfg; $('bkCfgImport').onchange = importCfg;
    $('bkCfgReset').onclick = () => { if (!confirm('参数恢复默认？')) return; CFG = { ...DEF }; lsSet(K.cfg, CFG); fillUi(); invalidate(); };
    $('bkCsv').onclick = exportCsv; $('bkDel').onclick = deleteSaved;
    $('bkRegGen').onclick = regGenerate; $('bkRegSim').onclick = () => runReg('sim'); $('bkRegExec').onclick = regExecute; $('bkRegStop').onclick = () => { B.stop = true; };
    const sreg = lsGet(K.reg); if (sreg && sreg.plan) { RG.plan = sreg.plan; RG.results = sreg.results || {}; renderReg(); }
    const saved = lsGet(K.plan); if (saved && saved.plan) { B.plan = saved.plan; B.results = saved.results || {}; }
    refreshChain().then(() => { renderPlan(); });
    renderPlan(); updateButtons();
  }
  return { init, wipe, has, isRunning };
}
