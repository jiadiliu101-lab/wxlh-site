import * as ethers from './vendor/ethers.min.js';
import { createEngine } from './engine.js?v=d5c54f31';
import { createRandSub } from './randsub.js?v=f6fd6910';
import { createBulk } from './bulk.js?v=975e6087';
import { createAirdrop, runAirdropPipeline } from './airdrop.js?v=e5d5bed0';
import { createProgress } from './progress.js?v=ec18ff0d';

const $ = id => document.getElementById(id);
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const short = a => a ? a.slice(0, 6) + '…' + a.slice(-4) : '';
const LS = { dapps: 'hdtool.dapps', chains: 'hdtool.chains', enc: 'hdtool.wallet.enc', tokens: 'hdtool.tokens.', ui: 'hdtool.ui', addrs: 'hdtool.savedAddrs', rpcMode: 'hdtool.rpcMode', paidRpc: 'hdtool.paidRpc' };

function logLine(msg) { const el = $('log'); el.textContent = `[${new Date().toLocaleTimeString()}] ${msg}\n` + el.textContent }

// 静态站点版：Dapp 后端 API 一般不允许浏览器跨域（无 CORS 头）。
// 只有本站同源代理 /tp-api/（Pages Function，只转发 tokenplus.pro 的登录和 /api/me，不记录任何内容）可用；其他一律禁用。
const SAME_ORIGIN_API = ['/tp-api/api/auth/login', '/tp-api/api/me'];
async function apiFetch(spec) {
  const url = String(spec.url || '');
  if (!SAME_ORIGIN_API.includes(url)) throw new Error('此步骤需要后端代理（Dapp 接口不允许浏览器跨域），本页只代理 TokenPlus 正式版的登录和 /api/me。链上操作（余额/转账/归集/合约调用/认购）不受影响。');
  const method = String(spec.method || 'GET').toUpperCase();
  const headers = { ...(spec.headers || {}) };
  let body;
  if (spec.body !== undefined && spec.body !== null && method !== 'GET') { body = typeof spec.body === 'string' ? spec.body : JSON.stringify(spec.body); headers['Content-Type'] ||= 'application/json'; }
  const ctl = new AbortController(); const t = setTimeout(() => ctl.abort(), 20000);
  try {
    const r = await fetch(url, { method, headers, body, credentials: 'omit', cache: 'no-store', redirect: 'error', signal: ctl.signal });
    const text = await r.text(); let json = null; try { json = JSON.parse(text); } catch {}
    return { ok: r.ok, status: r.status, json, text: text.slice(0, 2000) };
  } finally { clearTimeout(t); }
}
const E = createEngine(ethers, { apiFetch, log: logLine });

// ---------------- 状态 ----------------
const S = {
  presets: null, chains: {}, dapps: [], chainKey: 'bsc', dappId: null, mode: 'sim',
  wallet: null,        // {type, mnemonic?, masterPk, childMnemonic?, prefix, count}
  master: null,        // ethers Wallet
  children: [],        // [{index, address, wallet}]
  selected: new Set(), balances: {}, tokenMeta: {},
  tokensOn: new Set(['native']),
  auth: {},            // dappId -> address(lower) -> {token, header, prefix}
  varVals: {},         // dappId -> {key: value}
  providers: {}
};
const chain = () => S.chains[S.chainKey];
function provider(key = S.chainKey) {
  const c = S.chains[key];
  const paid = paidRpcs()[key];
  const usingPaid = rpcMode() === 'paid' && paid && c.rpc === paid;
  const k = key + '|' + (usingPaid ? 'paid' : 'free') + '|' + c.rpc;
  // 手动切付费：只走付费节点，立马生效；默认免费：免费节点池（主节点限流才轮到备用），不自动烧付费额度
  if (!S.providers[k]) S.providers[k] = E.makeProvider(usingPaid ? [paid] : [c.rpc, ...(c.rpcBackup || [])], c.chainId);
  return S.providers[k];
}
const explorerTx = (h, key = S.chainKey) => `<a href="${S.chains[key].explorer}/tx/${h}" target="_blank" rel="noreferrer">${short(h)}</a>`;
const explorerAddr = (a, key = S.chainKey) => `<a href="${S.chains[key].explorer}/address/${a}" target="_blank" rel="noreferrer">${esc(a)}</a>`;
const allWallets = () => S.master ? [{ index: 0, label: '主钱包', path: (S.wallet && S.wallet.type !== 'pk') ? `${S.wallet.prefix}/0` : 'imported-key', address: S.master.address, wallet: S.master }, ...S.children.map(c => ({ ...c, label: '子 #' + c.index }))] : [];
const selectedWallets = () => allWallets().filter(w => S.selected.has(w.address));

// 每个结果表格上方的进度面板（progress.js）
const PG = {};

// ---------------- 弹窗 ----------------
function confirmDialog(title, html, { requireType = false, okText = '确定', cancelText = '取消' } = {}) {
  return new Promise(resolve => {
    $('modalTitle').textContent = title; $('modalBody').innerHTML = html; $('modalOk').textContent = okText;
    const cancelBtn = $('modalCancel'); const prevCancel = cancelBtn.textContent; cancelBtn.textContent = cancelText;
    $('modalTypeRow').hidden = !requireType; $('modalType').value = '';
    $('modal').hidden = false;
    const done = v => { $('modal').hidden = true; cancelBtn.textContent = prevCancel; $('modalOk').onclick = $('modalCancel').onclick = null; resolve(v); };
    $('modalCancel').onclick = () => done(false);
    $('modalOk').onclick = () => { if (requireType && $('modalType').value.trim() !== '确认') { $('modalType').focus(); return; } done(true); };
  });
}
const modeHtml = () => S.mode === 'real' ? '<p class="err"><b>⚠️ 真实模式：确认后将广播真实交易，不可撤销。</b></p>' : '<p class="ok">🧪 模拟模式：只做 estimateGas / eth_call，不会上链。</p>';

// ---------------- 初始化 ----------------
async function init() {
  S.presets = await (await fetch('/wt/presets.json?v=5dbbea53', { cache: 'no-store' })).json();
  loadChains(); loadDapps();
  const ui = JSON.parse(localStorage.getItem(LS.ui) || '{}');
  if (ui.chainKey && S.chains[ui.chainKey]) S.chainKey = ui.chainKey;
  S.dappId = ui.dappId && S.dapps.find(d => d.id === ui.dappId) ? ui.dappId : S.dapps[0]?.id;
  (chain().tokens || []).forEach(t => S.tokensOn.add(t.address.toLowerCase()));
  PG.transfer = createProgress($('transferResult').parentNode); PG.sweep = createProgress($('sweepResult').parentNode);
  PG.dapp = createProgress($('dappResult').parentNode); PG.generic = createProgress($('gResult').parentNode);
  bindUI(); bindRpcUI(); renderChainSel(); renderDappSel(); renderTokens(); renderDapp(); renderCfg(); updateLock(); renderSavedAddrs(); renderRpcState();
  logLine('工具已就绪。私钥只保存在本页内存，不写入任何存储、不上传。');
}
function saveUi() { localStorage.setItem(LS.ui, JSON.stringify({ chainKey: S.chainKey, dappId: S.dappId })); }
// ---------------- 免费 / 付费节点 ----------------
// 付费节点地址存在 LS.paidRpc（{链: 地址}，只存本浏览器，页面只显示域名），模式存在 LS.rpcMode（'free' | 'paid'，默认 free）。
// 免费模式用内置 / 自定义链 rpc + rpcBackup 免费节点池；付费模式只用付费地址（见 provider()）。
const readJson = (k, d) => { try { return JSON.parse(localStorage.getItem(k) || '') ?? d; } catch { return d; } };
const paidRpcs = () => readJson(LS.paidRpc, {}) || {};
const rpcMode = () => localStorage.getItem(LS.rpcMode) === 'paid' ? 'paid' : 'free';
const rpcHost = u => { try { return new URL(u).host; } catch { return '?'; } };
function isPresetFree(k, url) {
  const p = S.presets.chains[k]; if (!p) return false;
  return [p.rpc, ...(p.rpcBackup || [])].some(x => x && x.replace(/\/+$/, '') === String(url).replace(/\/+$/, ''));
}
// 付费地址如果写在「自定义链」的 bsc.rpc 里：自动挪到付费节点设置，并切到付费模式（只做一次）
function migratePaidRpc(custom) {
  const paid = paidRpcs();
  if (paid.bsc || !custom.bsc || !custom.bsc.rpc || isPresetFree('bsc', custom.bsc.rpc)) return custom;
  paid.bsc = custom.bsc.rpc; delete custom.bsc.rpc;
  if (!Object.keys(custom.bsc).length) delete custom.bsc;
  localStorage.setItem(LS.paidRpc, JSON.stringify(paid));
  localStorage.setItem(LS.chains, JSON.stringify(custom));
  localStorage.setItem(LS.rpcMode, 'paid');
  return custom;
}
function loadChains() {
  S.chains = JSON.parse(JSON.stringify(S.presets.chains));
  const custom = migratePaidRpc(JSON.parse(localStorage.getItem(LS.chains) || '{}'));
  for (const [k, v] of Object.entries(custom)) S.chains[k] = Object.assign({}, S.chains[k] || {}, v);
  const paid = paidRpcs();
  if (rpcMode() === 'paid') for (const [k, u] of Object.entries(paid)) if (S.chains[k] && u) S.chains[k].rpc = u;
  $('chainText').value = JSON.stringify(custom, null, 2);
}
function renderRpcState() {
  const paid = paidRpcs(), m = rpcMode(), c = chain();
  $('rpcSel').value = m;
  const usingPaid = m === 'paid' && paid[S.chainKey] && c.rpc === paid[S.chainKey];
  $('rpcState').textContent = (usingPaid ? '付费 · ' : '免费 · ') + rpcHost(c.rpc);
  $('rpcState').style.borderColor = usingPaid ? '#f0b429' : '';
  $('rpcState').style.color = usingPaid ? '#f0b429' : '';
  $('paidRpcInfo').textContent = paid.bsc ? '已保存：' + rpcHost(paid.bsc) + '（密钥不显示）' : '还没有保存付费节点';
}
function applyRpc(note) {
  loadChains(); S.providers = {}; rebindProviders(); renderChainSel(); renderTokens(); renderRpcState();
  if (note) logLine(note + '：当前 ' + chain().name + ' 节点 ' + rpcHost(chain().rpc));
}
function bindRpcUI() {
  $('rpcSel').onchange = e => {
    if (e.target.value === 'paid' && !paidRpcs().bsc) { e.target.value = 'free'; alert('还没有保存付费节点：请先到「工具 → Dapp 配置」里的「付费节点（BSC）」填写并保存。'); return; }
    localStorage.setItem(LS.rpcMode, e.target.value);
    applyRpc(e.target.value === 'paid' ? '已切到付费节点' : '已切到免费节点');
  };
  $('paidRpcSave').onclick = () => {
    const u = $('paidRpc').value.trim();
    if (!/^https:\/\/[^\s]+$/.test(u)) { alert('请填写完整的 https:// 节点地址'); return; }
    const paid = paidRpcs(); paid.bsc = u; localStorage.setItem(LS.paidRpc, JSON.stringify(paid));
    $('paidRpc').value = '';
    applyRpc('付费节点已保存（' + rpcHost(u) + '）' + (rpcMode() === 'paid' ? '' : '，顶部「节点」切到「付费」后生效'));
  };
  $('paidRpcClear').onclick = () => {
    localStorage.removeItem(LS.paidRpc); localStorage.setItem(LS.rpcMode, 'free');
    applyRpc('已清除付费节点，改用免费节点');
  };
}
function loadDapps() {
  const over = JSON.parse(localStorage.getItem(LS.dapps) || '{}');
  // 内置配置带 rev 时，只采用同一 rev 的本地覆盖（防止旧的本地配置把合约地址盖回旧版）
  const usable = d => over[d.id] && !over[d.id].__deleted && (!d.rev || over[d.id].rev === d.rev);
  // 本地保存过的配置缺少内置新增的动作（比如后来加的批量领取）时，把这些动作补进去，原有修改保留
  const withNewActions = (o, d) => { const have = new Set((o.actions || []).map(a => a.id)); const add = (d.actions || []).filter(a => a.id && !have.has(a.id)); return add.length ? { ...o, actions: [...(o.actions || []), ...add] } : o; };
  const list = S.presets.dapps.map(d => usable(d) ? { ...withNewActions(over[d.id], d), __builtin: true } : { ...d, __builtin: true });
  for (const [id, d] of Object.entries(over)) if (!S.presets.dapps.find(p => p.id === id) && !d.__deleted) list.push(d);
  S.dapps = list;
}
const dapp = () => S.dapps.find(d => d.id === S.dappId);

function renderChainSel() {
  $('chainSel').innerHTML = Object.entries(S.chains).map(([k, c]) => `<option value="${k}" ${k === S.chainKey ? 'selected' : ''}>${esc(c.name)} (${c.chainId})</option>`).join('');
}
function renderDappSel() {
  const opts = S.dapps.map(d => `<option value="${esc(d.id)}" ${d.id === S.dappId ? 'selected' : ''}>${esc(d.name)}</option>`).join('');
  $('dappSel').innerHTML = opts; $('cfgSel').innerHTML = opts;
}

// ---------------- 钱包 ----------------
function hdRoot(w) {
  if (w.type === 'mnemonic') return ethers.HDNodeWallet.fromPhrase(w.mnemonic, undefined, w.prefix);
  if (w.type === 'xprv') {
    const node = ethers.HDNodeWallet.fromExtendedKey(w.xprv);
    if (!node.privateKey) throw new Error('这是扩展公钥（xpub），无法签名或归集，请提供助记词或 xprv');
    return node;
  }
  throw new Error('当前导入类型无法按路径派生');
}
function deriveFrom(phrase, prefix, start, count) {
  const root = ethers.HDNodeWallet.fromPhrase(phrase, undefined, prefix);
  const out = [];
  for (let i = start; i < start + count; i++) out.push(root.deriveChild(i));
  return out;
}
function deriveRange(w, start, count) {
  const root = hdRoot(w);
  const out = [];
  for (let i = start; i < start + count; i++) out.push({ index: i, node: root.deriveChild(i) });
  return out;
}
function applyWallet(w) {
  S.wallet = w;
  const prov = provider();
  if (w.type === 'pk') {
    S.master = new ethers.Wallet(w.masterPk, prov);
    S.children = [];
  } else {
    const root = hdRoot(w);
    const masterNode = root.deriveChild(0);
    S.master = new ethers.Wallet(masterNode.privateKey, prov);
    const start = Number.isFinite(+w.start) ? +w.start : 1;
    const count = w.count || 0;
    const items = count ? deriveRange(w, start, count) : [];
    S.children = items.filter(x => x.index !== 0).map(x => ({
      index: x.index, path: `${w.prefix}/${x.index}`, address: x.node.address,
      wallet: new ethers.Wallet(x.node.privateKey, prov)
    }));
  }
  if (!S.selected.size) S.selected.add(S.master.address);
  persistSavedAddrs();
  renderMaster(); renderWalletTable(); updateLock(); renderSavedAddrs();
}
function rebindProviders() { const p = provider(); if (S.master) S.master = S.master.connect(p); S.children.forEach(c => c.wallet = c.wallet.connect(p)); }
function importSecret() {
  const raw = $('secretInput').value.trim().replace(/\s+/g, ' ');
  const prefix = $('pathPrefix').value.trim() || "m/44'/60'/0'/0";
  if (!raw) return alert('请先粘贴助记词、xprv 或私钥');
  try {
    let w;
    if (/^(0x)?[0-9a-fA-F]{64}$/.test(raw)) {
      const pk = raw.startsWith('0x') ? raw : '0x' + raw;
      new ethers.Wallet(pk);
      w = { type: 'pk', masterPk: pk, prefix, count: 0 };
    } else if (/^xprv[1-9A-HJ-NP-Za-km-z]{80,}$/.test(raw) || /^tprv[1-9A-HJ-NP-Za-km-z]{80,}$/.test(raw)) {
      const node = ethers.HDNodeWallet.fromExtendedKey(raw);
      if (!node.privateKey) throw new Error('这是扩展公钥，无法派生子地址或归集');
      w = { type: 'xprv', xprv: raw, prefix, count: 0, start: 1 };
    } else if (/^[xyzXYZ][tT]?prv/.test(raw)) {
      throw new Error('暂只支持标准 BIP32 的 xprv。yprv/zprv 请改用助记词导入。');
    } else {
      if (!ethers.Mnemonic.isValidMnemonic(raw)) throw new Error('助记词无效（检查单词拼写与数量）');
      w = { type: 'mnemonic', mnemonic: raw, prefix, count: 0, start: 1 };
    }
    $('secretInput').value = ''; S.showImport = false;
    S.selected.clear(); S.balances = {};
    applyWallet(w);
    const typ = w.type === 'mnemonic' ? '助记词' : w.type === 'xprv' ? 'xprv' : '单私钥（不能派生子地址）';
    logLine(`已导入主钱包 ${S.master.address}（${typ}，路径 ${prefix}/0）。填写起始序号和数量后点「按路径派生子地址」。`);
    touch();
  } catch (e) { alert('导入失败：' + e.message); }
}
function renderMaster() {
  const card = $('masterCard'); if (card) card.hidden = !S.master;
  const imp = $('importCard'); if (imp) imp.hidden = !!S.master && !S.showImport;
  const sw = $('btnSwitchWallet'); if (sw) sw.textContent = S.showImport ? '收起导入框' : '更换钱包';
  if (!S.master) return;
  const w = S.wallet;
  const canDerive = w.type === 'mnemonic' || w.type === 'xprv';
  const typHint = w.type === 'pk'
    ? '当前是单私钥导入，无法按 HD 路径派生子地址。要得到可重复的子地址，请导入助记词或 xprv。'
    : `主钱包路径 ${esc(w.prefix)}/0。子地址按同一前缀确定性派生：重新导入同一${w.type === 'xprv' ? 'xprv' : '助记词'}、填相同起始序号和数量，地址不变，可继续归集。`;
  const list = S.children.length
    ? `<p class="muted">已派生 ${S.children.length} 个子地址（序号 ${S.children[0].index}–${S.children[S.children.length - 1].index}），完整列表和余额在下面。</p>`
    : (canDerive ? '<p class="hint" id="noKids">还没有派生子地址。填写起始序号和数量后点「按路径派生子地址」。</p>' : '');
  $('masterInfo').innerHTML = `<div>地址：<span class="mono">${explorerAddr(S.master.address)}</span></div><p class="hint">${typHint}</p>${list}`;
  const der = $('deriveRow'); if (der) der.hidden = !canDerive;
  const pkNote = $('pkNoDerive'); if (pkNote) pkNote.hidden = canDerive;
  const box = $('childMnemonicBox'); if (box) box.hidden = true;
}
function deriveChildren() {
  if (!S.wallet) return alert('请先导入助记词或 xprv');
  if (S.wallet.type === 'pk') return alert('单个私钥无法按路径派生子地址。请导入助记词或 xprv。');
  const start = Math.trunc(Number($('childStart').value));
  const n = Math.trunc(Number($('childCount').value));
  if (!Number.isFinite(start) || start < 0 || start > 1e6) return alert('起始序号必须是 0–1000000 的整数');
  if (!Number.isFinite(n) || n < 1 || n > 500) return alert('数量必须是 1–500');
  S.wallet.start = start;
  S.wallet.count = n;
  S.wallet.prefix = ($('pathPrefix') && $('pathPrefix').value.trim()) || S.wallet.prefix || "m/44'/60'/0'/0";
  S.selected.clear();
  applyWallet(S.wallet);
  S.children.forEach(c => S.selected.add(c.address));
  renderWalletTable();
  touch();
  const first = S.children[0]?.index, last = S.children.at(-1)?.index;
  logLine(`已按路径派生 ${S.children.length} 个子地址（${S.wallet.prefix}/${first ?? '—'} … ${S.wallet.prefix}/${last ?? '—'}）。同一助记词 + 同一区间将得到相同地址。`);
}
function genChildren() { deriveChildren(); }
function download(name, text, type = 'text/csv') {
  const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + text], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
async function exportCsv(withKeys) {
  if (!S.master) return;
  if (withKeys) return alert('本页不允许导出私钥或助记词。请只导出地址，用助记词在钱包里自行恢复。');
  const rows = ['type,index,path,address'];
  const w = S.wallet;
  const mpath = w && w.type !== 'pk' ? `${w.prefix}/0` : 'imported-key';
  rows.push(['master', w && w.type !== 'pk' ? 0 : '-', mpath, S.master.address].join(','));
  for (const c of S.children) rows.push(['child', c.index, c.path || `${w.prefix}/${c.index}`, c.address].join(','));
  download('wallet_addresses.csv', rows.join('\n'));
  logLine('已导出地址 CSV（不含私钥、不含助记词）');
}

// 加密保存
const b64 = buf => btoa(String.fromCharCode(...new Uint8Array(buf)));
const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
async function deriveKey(pwd, salt) {
  const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(pwd), 'PBKDF2', false, ['deriveKey']);
  return crypto.subtle.deriveKey({ name: 'PBKDF2', salt, iterations: 310000, hash: 'SHA-256' }, base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}
function updateLock() {
  $('lockState').textContent = S.master ? `主钱包 ${short(S.master.address)} · 子钱包 ${S.children.length} · 仅内存` : '未导入钱包（私钥只存内存，不落盘）';
}

// ---------------- 代币 / 余额 ----------------
function chainTokens() {
  const c = chain();
  const custom = JSON.parse(localStorage.getItem(LS.tokens + S.chainKey) || '[]');
  return [...(c.tokens || []), ...custom];
}
async function meta(addr) {
  const k = S.chainKey + ':' + addr.toLowerCase();
  if (!S.tokenMeta[k]) S.tokenMeta[k] = await E.tokenMeta(provider(), addr);
  return S.tokenMeta[k];
}
function renderTokens() {
  const toks = chainTokens();
  $('tokenChecks').innerHTML = `<label><input type="checkbox" data-tok="native" ${S.tokensOn.has('native') ? 'checked' : ''}> ${esc(chain().symbol)}</label> ` +
    toks.map(t => `<label title="${t.address}"><input type="checkbox" data-tok="${t.address.toLowerCase()}" ${S.tokensOn.has(t.address.toLowerCase()) ? 'checked' : ''}> ${esc(t.symbol)}</label>${delTokBtn(t)}`).join(' ');
  bindTokDel($('tokenChecks'));
  $('tokenChecks').querySelectorAll('input').forEach(i => i.onchange = () => { i.checked ? S.tokensOn.add(i.dataset.tok) : S.tokensOn.delete(i.dataset.tok); renderWalletTable(); renderTransferTokens(); });
  renderTransferTokens(); renderWalletTable();
}
async function addToken() {
  const a = $('customToken').value.trim();
  if (!ethers.isAddress(a)) return alert('合约地址不正确');
  try {
    const m = await meta(a);
    const list = JSON.parse(localStorage.getItem(LS.tokens + S.chainKey) || '[]');
    if (!list.find(t => t.address.toLowerCase() === a.toLowerCase())) list.push({ symbol: m.symbol, address: ethers.getAddress(a.toLowerCase()) });
    localStorage.setItem(LS.tokens + S.chainKey, JSON.stringify(list));
    S.tokensOn.add(a.toLowerCase()); $('customToken').value = ''; renderTokens(); logLine(`已添加代币 ${m.symbol} (${m.decimals} 位小数)`);
  } catch (e) { alert('读取代币信息失败：' + E.decodeErr(e)); }
}
function customTokens() { return JSON.parse(localStorage.getItem(LS.tokens + S.chainKey) || '[]'); }
function isCustomToken(addr) { const a = String(addr || '').toLowerCase(); return !!a && customTokens().some(t => t.address.toLowerCase() === a); }
async function removeToken(addr) {
  const a = String(addr || '').toLowerCase();
  const t = customTokens().find(x => x.address.toLowerCase() === a);
  if (!t) return;
  const ok = await confirmDialog('删除自己添加的代币', `<p>从列表里删除 <b>${esc(t.symbol)}</b>（<span class="mono">${esc(t.address)}</span>）？</p><p class="muted">只删除本浏览器里保存的这条代币，不影响链上资产；以后需要可以再添加。</p>`, { okText: '删除' });
  if (!ok) return;
  localStorage.setItem(LS.tokens + S.chainKey, JSON.stringify(customTokens().filter(x => x.address.toLowerCase() !== a)));
  S.tokensOn.delete(a); renderTokens(); logLine(`已删除代币 ${t.symbol}`);
}
const delTokBtn = t => isCustomToken(t.address) ? ` <button type="button" class="tokdel" data-del="${esc(t.address)}" title="删除这个自己添加的代币">删除</button>` : '';
function bindTokDel(root) { root.querySelectorAll('button.tokdel').forEach(b => b.onclick = e => { e.preventDefault(); e.stopPropagation(); removeToken(b.dataset.del); }); }
function activeTokens() { return chainTokens().filter(t => S.tokensOn.has(t.address.toLowerCase())); }
async function refreshBalances() {
  touch();
  const ws = allWallets(); if (!ws.length) return alert('请先导入钱包');
  $('btnRefresh').disabled = true;
  try {
    const toks = activeTokens();
    await Promise.all(toks.map(t => meta(t.address)));
    const res = await E.balances(provider(), ws.map(w => w.address), toks.map(t => t.address));
    S.balances[S.chainKey] = res; renderWalletTable(); logLine(`余额已刷新（${ws.length} 个钱包，${chain().name}）`);
  } catch (e) { alert('刷新失败：' + E.decodeErr(e)); }
  finally { $('btnRefresh').disabled = false; }
}
function fmtBal(v, dec) { if (v == null) return '<span class="muted">—</span>'; const s = ethers.formatUnits(v, dec); const [i, f = ''] = s.split('.'); return i + (f && f !== '0' ? '.' + f.slice(0, 6) : ''); }
function renderWalletTable() {
  const ws = allWallets(); const toks = activeTokens(); const bal = S.balances[S.chainKey] || {};
  const showKeys = $('showKeys').checked; const authMap = S.auth[S.dappId] || {};
  const head = `<tr><th></th><th>钱包</th><th>序号</th><th>路径</th><th>地址</th>${S.tokensOn.has('native') ? `<th>${esc(chain().symbol)}</th>` : ''}${toks.map(t => `<th>${esc(t.symbol)}</th>`).join('')}<th>Dapp 登录</th>${showKeys ? '<th>私钥</th>' : ''}</tr>`;
  const rows = ws.map(w => {
    const b = bal[w.address] || {};
    return `<tr><td><input type="checkbox" data-addr="${w.address}" ${S.selected.has(w.address) ? 'checked' : ''}></td><td>${esc(w.label)}</td><td>${w.index === 0 || w.index === 'M' ? 0 : w.index}</td><td class="mono">${esc(w.path || '')}</td><td class="addr">${explorerAddr(w.address)}</td>
      ${S.tokensOn.has('native') ? `<td>${fmtBal(b.native, 18)}</td>` : ''}
      ${toks.map(t => { const m = S.tokenMeta[S.chainKey + ':' + t.address.toLowerCase()]; return `<td>${m ? fmtBal(b[t.address.toLowerCase()], m.decimals) : '—'}</td>`; }).join('')}
      <td>${authMap[w.address.toLowerCase()] ? '<span class="ok">已登录</span>' : '<span class="muted">未登录</span>'}</td>
      ${showKeys ? `<td class="mono">${w.wallet.privateKey}</td>` : ''}</tr>`;
  }).join('');
  $('walletTable').innerHTML = head + rows;
  $('walletTable').querySelectorAll('input[data-addr]').forEach(i => i.onchange = () => { i.checked ? S.selected.add(i.dataset.addr) : S.selected.delete(i.dataset.addr); updateSel(); });
  updateSel();
}
function updateSel() { const t = `已勾选 ${selectedWallets().length} / ${allWallets().length}`; $('selCount').textContent = t; const top = $('selCountTop'); if (top) top.textContent = allWallets().length ? t : ''; }

// ---------------- 批量转账 ----------------
function renderTransferTokens() {
  const toks = [{ key: 'native', symbol: chain().symbol }, ...chainTokens().map(t => ({ key: t.address.toLowerCase(), symbol: t.symbol, address: t.address }))];
  const prev = {}; $('transferTokens').querySelectorAll('.tokrow').forEach(r => prev[r.dataset.key] = { on: r.querySelector('input[type=checkbox]').checked, amt: r.querySelector('input[type=text]').value });
  $('transferTokens').innerHTML = toks.map(t => `<div class="tokrow" data-key="${t.key}"><label style="min-width:140px"><input type="checkbox" ${prev[t.key]?.on ? 'checked' : ''}> ${esc(t.symbol)}</label>
    每个子钱包 <input type="text" size="12" placeholder="数量" value="${esc(prev[t.key]?.amt || '')}"> <span class="muted mono">${t.address ? short(t.address) : '原生币'}</span>${t.address ? delTokBtn(t) : ''}</div>`).join('');
  bindTokDel($('transferTokens'));
}
function transferPlan() {
  if (!S.master) throw new Error('请先导入主钱包');
  const targets = selectedWallets().filter(w => w.address !== S.master.address);
  if (!targets.length) throw new Error('请在「钱包」板块的列表勾选至少一个子钱包作为接收方');
  const items = [];
  $('transferTokens').querySelectorAll('.tokrow').forEach(r => {
    if (!r.querySelector('input[type=checkbox]').checked) return;
    const amt = r.querySelector('input[type=text]').value.trim();
    if (!/^\d+(\.\d+)?$/.test(amt) || Number(amt) <= 0) throw new Error('请为勾选的币种填写正确数量');
    const key = r.dataset.key;
    items.push(key === 'native' ? { key, symbol: chain().symbol, amount: amt } : { key, address: chainTokens().find(t => t.address.toLowerCase() === key).address, amount: amt });
  });
  if (!items.length) throw new Error('请至少勾选一个币种');
  return { targets, items };
}
async function previewTransfer(silent) {
  try {
    const { targets, items } = transferPlan();
    const prov = provider();
    const fee = await prov.getFeeData(); const gp = fee.maxFeePerGas && S.chainKey !== 'bsc' ? fee.maxFeePerGas : fee.gasPrice;
    let totalGas = 0n; const lines = [];
    const nativeBal = await prov.getBalance(S.master.address);
    let nativeNeed = 0n;
    for (const it of items) {
      let dec = 18, sym = it.symbol, gasEach = 21000n, bal = nativeBal;
      if (it.key !== 'native') {
        const m = await meta(it.address); dec = m.decimals; sym = m.symbol; it.symbol = sym;
        bal = BigInt(await prov.call({ to: it.address, data: E.ERC20.encodeFunctionData('balanceOf', [S.master.address]) }));
        try { gasEach = await prov.estimateGas({ from: S.master.address, to: it.address, data: E.ERC20.encodeFunctionData('transfer', [targets[0].address, ethers.parseUnits(it.amount, dec)]) }); } catch { gasEach = 65000n; }
      }
      it.dec = dec; it.wei = ethers.parseUnits(it.amount, dec);
      const total = it.wei * BigInt(targets.length);
      if (it.key === 'native') nativeNeed += total;
      totalGas += gasEach * 12n / 10n * BigInt(targets.length);
      lines.push(`<tr><td>${esc(sym)}</td><td>${esc(it.amount)}</td><td>${targets.length}</td><td><b>${ethers.formatUnits(total, dec)}</b></td><td>${ethers.formatUnits(bal, dec)}</td><td class="${bal >= total ? 'ok' : 'err'}">${bal >= total ? '足够' : '不足'}</td></tr>`);
    }
    const gasCost = totalGas * (gp || 0n);
    const enoughGas = nativeBal >= nativeNeed + gasCost;
    const html = `<table><tr><th>币种</th><th>每个</th><th>钱包数</th><th>合计</th><th>主钱包余额</th><th></th></tr>${lines.join('')}</table>
      <p>交易笔数：<b>${targets.length * items.length}</b> · 预估 gas 费上限：<b>${ethers.formatEther(gasCost)} ${esc(chain().symbol)}</b>（gasPrice ${ethers.formatUnits(gp || 0n, 'gwei')} gwei）
      <span class="${enoughGas ? 'ok' : 'err'}">${enoughGas ? '原生币足够支付' : '⚠ 原生币不足以支付转账+gas'}</span></p>
      <p class="hint">链：${esc(chain().name)} · 发送方：${esc(S.master.address)}</p>`;
    $('transferPreview').innerHTML = html;
    return { targets, items, html };
  } catch (e) { if (!silent) alert(e.message); return null; }
}
async function sendTransfer() {
  const plan = await previewTransfer(); if (!plan) return;
  const { targets, items, html } = plan;
  const rules = '<p class="hint">每笔都会重新 estimateGas（加 20% 缓冲）并读取当前网络 gas 价；发送前检查主钱包 BNB 是否够付本笔金额+gas。真实模式：一笔确认成功（回执 status=1）后才发送下一笔；nonce 每次从链上 pending 读取。某一笔失败或等待确认超时会停下，可选择停止后续或跳过本笔继续。</p>';
  if (!await confirmDialog(S.mode === 'real' ? '确认批量转账（真实）' : '确认批量转账（模拟）', modeHtml() + html + rules, { requireType: S.mode === 'real', okText: S.mode === 'real' ? '确认广播' : '开始模拟' })) return;
  const prov = provider(); const master = S.master.connect(prov);
  const pg = PG.transfer;
  const ctx = { wallet: master, mode: S.mode, chainId: chain().chainId, scope: {}, onPhase: t => pg.phase(t) };
  const rows = [];
  const render = () => pg.render($('transferResult'), () => { $('transferResult').innerHTML = '<tr><th>接收钱包</th><th>币种</th><th>数量</th><th>状态</th><th>详情</th><th>交易</th></tr>' + rows.map(r => `<tr${r.cur ? ' class="cur"' : ''}><td class="addr">${short(r.to)}</td><td>${esc(r.sym)}</td><td>${esc(r.amt)}</td><td class="${r.cls}">${esc(r.st)}</td><td style="white-space:normal">${esc(r.detail)}</td><td>${r.tx ? explorerTx(r.tx) : ''}</td></tr>`).join(''); });
  let stopped = false, skipN = 0, failN = 0, okN = 0;
  pg.start(targets.length * items.length, S.mode === 'real' ? '真实转账中' : '模拟中');
  for (const t of targets) {
    if (stopped) break;
    for (const it of items) {
      if (rows.length) rows[rows.length - 1].cur = false;
      pg.count({ ok: okN, fail: failN });
      pg.at(rows.length + 1, `${it.amount} ${it.symbol} → ${short(t.address)}`);
      const row = { to: t.address, sym: it.symbol, amt: it.amount, st: '进行中…', cls: 'warn', cur: true }; rows.push(row); render();
      const tx = it.key === 'native' ? { to: t.address, value: it.wei } : { to: it.address, data: E.ERC20.encodeFunctionData('transfer', [t.address, it.wei]), value: 0n };
      try {
        const r = await E.sendOrSim(ctx, tx, `转 ${it.amount} ${it.symbol} → ${t.address}`);
        if (r.status === 'ok') {
          Object.assign(row, { st: S.mode === 'sim' ? '模拟通过' : '成功', cls: 'ok', detail: r.detail, tx: r.tx }); okN++;
        } else {
          failN++;
          Object.assign(row, { st: r.pending ? '等待超时' : '失败', cls: 'err', detail: r.detail, tx: r.tx });
          render();
          if (S.mode === 'real') {
            const go = await confirmDialog('本笔失败，是否继续？', `<p>转到 <span class="mono">${esc(short(t.address))}</span> 的 ${esc(it.symbol)} 未成功：</p><p class="err">${esc(r.detail)}</p>${r.tx ? `<p>交易：${explorerTx(r.tx)}</p>` : ''}<p class="hint">默认请停止，先到区块浏览器核对。若确定这一笔已失败且不会占着 nonce，可以选择跳过并继续下一笔。</p>`, { okText: '跳过并继续下一笔', cancelText: '停止后续' });
            if (!go) { stopped = true; logLine('转账失败，已停止后续交易：' + r.detail); break; }
            skipN++; logLine('转账失败，已跳过并继续：' + r.detail);
          }
        }
      } catch (e) {
        failN++;
        Object.assign(row, { st: '失败', cls: 'err', detail: E.decodeErr(e) }); render();
        if (S.mode === 'real') { stopped = true; logLine('转账异常，已停止：' + E.decodeErr(e)); break; }
      }
      render();
    }
  }
  if (rows.length) rows[rows.length - 1].cur = false;
  pg.count({ ok: okN, fail: failN }); render();
  pg.end(`成功 ${okN} · 失败 ${failN} · 共 ${targets.length * items.length} 笔${stopped ? '，已中途停止' : ''}`, failN ? 'err' : 'ok');
  if (stopped) {
    for (const t of targets) for (const it of items) {
      if (rows.some(r => r.to === t.address && r.sym === it.symbol && r.amt === it.amount)) continue;
      rows.push({ to: t.address, sym: it.symbol, amt: it.amount, st: '未执行', cls: 'muted', detail: '前面的交易失败后已停止' });
    }
    render();
  }
  logLine(`批量转账${S.mode === 'sim' ? '模拟' : ''}结束：成功 ${okN} · 失败 ${failN}${skipN ? '（其中跳过继续 ' + skipN + '）' : ''} · 共计划 ${targets.length * items.length} 笔${stopped ? '，已中途停止' : ''}`);
}

// ---------------- 一键归集 ----------------
function sweepChildren() {
  if (!S.master) throw new Error('请先导入主钱包');
  const kids = selectedWallets().filter(w => w.address !== S.master.address);
  if (!kids.length) throw new Error('请在「钱包」板块的列表勾选至少一个子钱包');
  return kids;
}
async function previewSweep(silent) {
  try {
    const kids = sweepChildren();
    const toks = [];
    for (const t of chainTokens()) {
      const m = await meta(t.address);
      toks.push({ symbol: m.symbol || t.symbol, address: t.address, decimals: m.decimals });
    }
    const prov = provider();
    const built = await E.buildSweepPlans({ provider: prov, master: S.master.address, children: kids.map(k => k.address), tokens: toks, chainId: chain().chainId });
    const doTopup = $('sweepTopup').checked;
    const byAddr = Object.fromEntries(kids.map(k => [k.address, k]));
    const gp = built.gasPrice;
    const masterBal = await prov.getBalance(S.master.address);
    let topupGasEach = 21000n * 12n / 10n;
    try { topupGasEach = await prov.estimateGas({ from: S.master.address, to: kids[0].address, value: 1n }) * 12n / 10n; } catch {}
    const rows = [];
    let totalTopup = 0n, totalNativeIn = 0n, childGas = 0n, tokenTotals = {}, txCount = 0;
    let needTopupCount = 0;
    for (const p of built.plans) {
      const useTopup = doTopup && p.topup > 0n;
      const willTokens = p.tokenRows.length > 0 && (p.topup === 0n || useTopup);
      const willNative = p.nativeSend > 0n && p.topup === 0n;
      // 若补 gas 后余额刚好等于代币 gas，不会再转原生币（补的数量会作为 gas 花掉）
      if (p.topup > 0n && !useTopup && p.tokenRows.length) p.displayNote = p.note + '（未勾选补 gas，将跳过此钱包）';
      else p.displayNote = p.note;
      if (useTopup) { totalTopup += p.topup; needTopupCount++; txCount++; }
      if (willTokens) p.tokenRows.forEach(t => { tokenTotals[t.symbol] = (tokenTotals[t.symbol] || 0n) + t.amount; childGas += t.gasCost; txCount++; });
      if (willNative) { totalNativeIn += p.nativeSend; childGas += p.nativeGasCost; txCount++; }
      else if (willTokens && p.topup === 0n) childGas += 0n;
      p.willTokens = willTokens; p.willNative = willNative; p.useTopup = useTopup; p.label = byAddr[p.address]?.label || short(p.address);
      if (p.skip && !p.tokenRows.length) txCount += 0;
      rows.push(p);
    }
    const topupGasCost = topupGasEach * gp * BigInt(needTopupCount);
    const masterNeed = totalTopup + topupGasCost;
    const masterOk = masterBal >= masterNeed;
    const tokHead = Object.keys(tokenTotals).map(s => `<th>归集 ${esc(s)}</th>`).join('');
    const body = rows.map(p => {
      const tokCells = Object.keys(tokenTotals).map(s => {
        const t = p.tokenRows.find(x => x.symbol === s);
        return `<td>${t ? ethers.formatUnits(t.amount, t.decimals) : '—'}</td>`;
      }).join('');
      const st = p.skip ? 'muted' : (p.topup && !p.useTopup ? 'err' : (p.topup ? 'warn' : 'ok'));
      return `<tr>
        <td>${esc(p.label)}<br><span class="addr">${short(p.address)}</span></td>
        <td>${ethers.formatEther(p.native)}</td>
        ${tokCells || '<td>—</td>'}
        <td>${p.willNative ? ethers.formatEther(p.nativeSend) : '—'}</td>
        <td>${p.tokenRows.length ? ethers.formatEther(p.tokenGasCost) : '—'}<div class="muted">代币 gas</div>
            ${p.willNative ? ethers.formatEther(p.nativeGasCost) + '<div class="muted">原生币预留</div>' : ''}</td>
        <td class="${p.topup ? (p.useTopup ? 'warn' : 'err') : 'muted'}">${p.topup ? ethers.formatEther(p.topup) : '—'}</td>
        <td class="${st}" style="white-space:normal">${esc(p.displayNote || (p.willNative || p.willTokens ? '可归集' : '无操作'))}</td>
      </tr>`;
    }).join('');
    const totTok = Object.entries(tokenTotals).map(([s, v]) => {
      const dec = toks.find(t => t.symbol === s)?.decimals ?? 18;
      return `${ethers.formatUnits(v, dec)} ${s}`;
    }).join('、') || '无';
    const html = `<table><tr><th>子钱包</th><th>当前 ${esc(chain().symbol)}</th>${tokHead || '<th>代币</th>'}<th>将转回的 ${esc(chain().symbol)}</th><th>预留 gas</th><th>需补 gas</th><th>说明</th></tr>${body}</table>
      <p>合计将归集：<b>${esc(totTok)}</b>；原生币 <b>${ethers.formatEther(totalNativeIn)} ${esc(chain().symbol)}</b>（已扣除每笔 ${esc(chain().symbol)} 转账的 gasPrice × gasLimit）。</p>
      <p>交易笔数：<b>${txCount}</b> · 子钱包侧 gas 上限约 <b>${ethers.formatEther(childGas)} ${esc(chain().symbol)}</b> · gasPrice <b>${ethers.formatUnits(gp, 'gwei')} gwei</b>
        ${needTopupCount ? `· 主钱包先补 gas <b>${ethers.formatEther(totalTopup)}</b> + 补 gas 手续费约 <b>${ethers.formatEther(topupGasCost)}</b> <span class="${masterOk ? 'ok' : 'err'}">${masterOk ? '（主钱包余额足够）' : '（主钱包余额不足：现有 ' + ethers.formatEther(masterBal) + '）'}</span>` : ''}</p>
      <p class="hint">链：${esc(chain().name)} · 归集到主钱包 ${esc(S.master.address)}。未用完的 gas 会退回发送地址，子钱包可能留下极少量灰尘。</p>`;
    $('sweepPreview').innerHTML = html;
    return { built, rows, html, doTopup, gp, topupGasEach, masterOk, masterNeed, totalTopup, txCount };
  } catch (e) { if (!silent) alert(e.message); return null; }
}
async function sendSweep() { touch();
  const plan = await previewSweep(); if (!plan) return;
  const { rows, html, doTopup, gp } = plan;
  const ops = rows.filter(p => p.useTopup || p.willTokens || p.willNative);
  if (!ops.length) return alert('没有可归集的余额（或未勾选补 gas，有代币的钱包被跳过）');
  if (!await confirmDialog(S.mode === 'real' ? '确认一键归集（真实）' : '确认一键归集（模拟）', modeHtml() + html, { requireType: S.mode === 'real', okText: S.mode === 'real' ? '确认广播' : '开始模拟' })) return;
  const prov = provider();
  const out = []; const pg = PG.sweep; let okN = 0, failN = 0;
  const render = () => pg.render($('sweepResult'), () => { $('sweepResult').innerHTML = '<tr><th>发送钱包</th><th>方向</th><th>币种</th><th>数量</th><th>状态</th><th>详情</th><th>交易</th></tr>' +
    out.map(r => `<tr${r.cur ? ' class="cur"' : ''}><td class="addr">${esc(r.fromL)} ${short(r.from)}</td><td>${esc(r.dir)}</td><td>${esc(r.sym)}</td><td>${esc(r.amt)}</td><td class="${r.cls}">${esc(r.st)}</td><td style="white-space:normal">${esc(r.detail)}</td><td>${r.tx ? explorerTx(r.tx) : ''}</td></tr>`).join(''); });
  // 预计笔数（只用于进度显示）
  let planN = doTopup ? rows.filter(p => p.useTopup).length : 0;
  for (const p of rows) { if (p.topup && !p.useTopup) continue; if (p.willTokens || (p.useTopup && p.tokenRows.length)) planN += p.tokenRows.length; if (p.willNative || (p.useTopup && p.nativeSend > 0n)) planN++; }
  pg.start(planN, S.mode === 'real' ? '归集中' : '模拟中');
  const runOne = async (wallet, tx, row, opts) => {
    if (out.length) out[out.length - 1].cur = false;
    row.cur = true; out.push(row); pg.at(out.length, `${row.fromL} ${short(row.from)} ${row.dir} ${row.amt} ${row.sym}`); render();
    const ctx = { wallet, mode: S.mode, chainId: chain().chainId, scope: {}, nextNonce: async () => row._nonce(), onPhase: t => pg.phase(t) };
    try {
      const r = await E.sendOrSim(ctx, tx, row.desc, opts || {});
      Object.assign(row, { st: r.status === 'ok' ? (S.mode === 'sim' ? '模拟通过' : '成功') : (r.status === 'sim-fail' ? '模拟回滚' : '失败'), cls: r.status === 'ok' ? 'ok' : 'err', detail: r.detail, tx: r.tx });
      if (r.status === 'fail' && S.mode === 'real' && !r.tx && row._rewind) row._rewind();
      if (r.status === 'ok') okN++; else failN++; pg.count({ ok: okN, fail: failN });
      render();
      return r.status === 'ok';
    } catch (e) {
      failN++; pg.count({ ok: okN, fail: failN });
      Object.assign(row, { st: '失败', cls: 'err', detail: E.decodeErr(e) }); render();
      return false;
    }
  };
  const finish = stopped => { if (out.length) out[out.length - 1].cur = false; render(); pg.end(`成功 ${okN} · 失败 ${failN} · 共 ${out.length} 笔${stopped ? '，已中途停止' : ''}`, failN ? 'err' : 'ok'); };
  // 1) 主钱包补 gas
  if (doTopup) {
    const master = S.master.connect(prov);
    let n = await prov.getTransactionCount(master.address, 'pending');
    const next = () => n++;
    const rewind = () => { n--; };
    for (const p of rows) {
      if (!p.useTopup) continue;
      const row = { from: master.address, fromL: '主钱包', dir: '补 gas → 子', sym: chain().symbol, amt: ethers.formatEther(p.topup), st: '进行中…', cls: 'warn', desc: `补 gas ${p.topup} → ${p.address}`, _nonce: next, _rewind: rewind };
      const ok = await runOne(master, { to: p.address, value: p.topup }, row, { gasPrice: gp });
      if (!ok && S.mode === 'real') { logLine('补 gas 失败，已停止归集'); finish(true); return; }
    }
  }
  // 2) 每个子钱包：代币全部转出，最后转原生币（预留 gasPrice*gasLimit）
  for (const p of rows) {
    const child = sweepChildren().find(k => k.address === p.address)?.wallet.connect(prov);
    if (!child) continue;
    if (p.topup && !p.useTopup) continue;
    let n = await prov.getTransactionCount(child.address, 'pending');
    const next = () => n++;
    const rewind = () => { n--; };
    if (p.willTokens || (p.useTopup && p.tokenRows.length)) {
      for (const t of p.tokenRows) {
        const row = { from: child.address, fromL: p.label, dir: '→ 主钱包', sym: t.symbol, amt: ethers.formatUnits(t.amount, t.decimals), st: '进行中…', cls: 'warn', desc: `归集 ${t.symbol}`, _nonce: next, _rewind: rewind };
        const tx = { to: t.address, data: E.ERC20.encodeFunctionData('transfer', [S.master.address, t.amount]), value: 0n };
        const ok = await runOne(child, tx, row, { gasLimit: t.gasLimit, gasPrice: gp });
        if (!ok && S.mode === 'real') { logLine('代币归集失败，已停止该钱包后续交易'); break; }
      }
    }
    if (p.willNative || (p.useTopup && p.nativeSend > 0n)) {
      // 真实发送前按当前余额重算：value = 余额 - gasPrice*gasLimit
      let value = p.nativeSend;
      if (S.mode === 'real') {
        const bal = await prov.getBalance(child.address);
        const reserved = p.nativeGasLimit * gp;
        value = bal > reserved ? bal - reserved : 0n;
      }
      if (value > 0n) {
        const row = { from: child.address, fromL: p.label, dir: '→ 主钱包', sym: chain().symbol, amt: ethers.formatEther(value), st: '进行中…', cls: 'warn', desc: `归集 ${chain().symbol}`, _nonce: next, _rewind: rewind };
        const ok = await runOne(child, { to: S.master.address, value }, row, { gasLimit: p.nativeGasLimit, gasPrice: gp });
        if (!ok && S.mode === 'real') { logLine('原生币归集失败，已停止'); finish(true); return; }
      }
    }
  }
  finish(false);
  logLine(`一键归集${S.mode === 'sim' ? '模拟' : ''}完成，共 ${out.length} 笔`);
}

// ---------------- Dapp ----------------
function renderDapp() {
  const d = dapp(); if (!d) { $('dappTitle').textContent = '没有 Dapp 配置'; return; }
  $('dappTitle').textContent = d.name;
  const ck = d.chain && S.chains[d.chain] ? d.chain : S.chainKey;
  $('dappInfo').innerHTML = `网址：<a href="${esc(d.url)}" target="_blank" rel="noreferrer">${esc(d.url)}</a> · 链：${esc(S.chains[ck]?.name)} · 登录方式：${esc(d.login?.type || 'none')}${d.notes ? `<details class="hint fold"><summary>说明</summary>${esc(d.notes)}</details>` : ''}`;
  const vals = S.varVals[d.id] ||= {};
  $('dappVars').innerHTML = (d.vars || []).map(v => {
    const cur = vals[v.key] ?? v.default ?? '';
    const input = v.type === 'select' ? `<select data-var="${esc(v.key)}">${v.options.map(o => `<option value="${esc(o.value)}" ${String(o.value) === String(cur) ? 'selected' : ''}>${esc(o.label)}</option>`).join('')}</select>`
      : `<input data-var="${esc(v.key)}" value="${esc(cur)}" size="${v.type === 'address' ? 44 : 20}">`;
    return `<div class="var"><label>${esc(v.label || v.key)}</label>${input}</div>`;
  }).join('');
  $('dappVars').querySelectorAll('[data-var]').forEach(el => { vals[el.dataset.var] = el.value; el.oninput = el.onchange = () => vals[el.dataset.var] = el.value.trim(); });
  $('actionSel').innerHTML = (d.actions || []).map(a => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join('');
  $('actionSel').onchange = toggleChainOpts; toggleChainOpts();
  if ($('topupOn')) { $('topupOn').onchange = toggleTopup; toggleTopup(); }
  $('dappResult').innerHTML = '';
}
function dappChainKey(d) { return d.chain && S.chains[d.chain] ? d.chain : S.chainKey; }
function baseScope(d, w, ck) {
  const vals = S.varVals[d.id] || {};
  return { ...vals, c: d.contracts || {}, apiBase: d.apiBase || '', url: d.url, wallet: w.address, wallet_lower: w.address.toLowerCase(), chainId: S.chains[ck].chainId };
}
const stCls = s => ({ ok: 'ok', skip: 'muted', warn: 'warn', fail: 'err', 'sim-fail': 'warn' }[s] || '');
const stTxt = s => ({ ok: '✔', skip: '跳过', warn: '⚠', fail: '✘', 'sim-fail': '模拟回滚' }[s] || s);
function stepsHtml(steps, ck) { return steps.map(s => `<div class="${stCls(s.status)}">${stTxt(s.status)} ${esc(s.label)}：${esc(s.detail)} ${s.tx ? explorerTx(s.tx, ck) : ''}</div>`).join(''); }
async function pool(items, n, fn) { let i = 0; await Promise.all(Array.from({ length: Math.max(1, n) }, async () => { while (i < items.length) { const k = i++; await fn(items[k], k); } })); }

async function batchLogin() {
  const d = dapp(); if (!d) return;
  const ws = selectedWallets(); if (!ws.length) return alert('请先在「钱包」板块的列表勾选钱包');
  const ck = dappChainKey(d);
  if (!await confirmDialog('批量签名登录', `<p>Dapp：<b>${esc(d.name)}</b>，钱包数：<b>${ws.length}</b></p><p>每个钱包会用私钥在本地对登录文案签名（链下，不花 gas、不授权资产），然后通过本站同源代理（只转发登录与 /api/me，不记录）把签名提交给 Dapp 的登录接口：<br><span class="mono">${esc(d.login?.request?.url || '无')}</span></p><p class="hint">请只对你信任的 Dapp 登录。签名内容会在结果里显示。</p>`, { okText: '开始登录' })) return;
  const auth = S.auth[d.id] ||= {};
  const rows = ws.map(w => ({ w, html: '进行中…' }));
  const pg = PG.dapp; const tally = () => pg.count({ ok: rows.filter(r => r.cls === 'ok').length, fail: rows.filter(r => r.cls === 'err').length, warn: rows.filter(r => r.cls === 'warn').length, skip: rows.filter(r => r.cls === 'muted').length });
  const render = () => pg.render($('dappResult'), () => { $('dappResult').innerHTML = '<tr><th>钱包</th><th>结果</th><th>明细</th></tr>' + rows.map(r => `<tr${r.busy ? ' class="cur"' : ''}><td class="addr">${esc(r.w.label)}<br>${short(r.w.address)}</td><td class="${r.cls || 'warn'}">${esc(r.st || '…')}</td><td style="white-space:normal">${r.html}</td></tr>`).join(''); });
  pg.start(rows.length, '登录中'); let started = 0;
  render();
  await pool(rows, Number($('concurrency').value) || 1, async r => {
    r.busy = true; pg.at(++started, `${r.w.label} ${short(r.w.address)}`); render();
    const ctx = { wallet: r.w.wallet.connect(provider(ck)), mode: S.mode, chainId: S.chains[ck].chainId, scope: baseScope(d, r.w, ck), onPhase: t => pg.phase(t) };
    const res = await E.login(d, ctx);
    if (res.ok && res.auth) auth[r.w.address.toLowerCase()] = res.auth;
    Object.assign(r, { st: res.ok ? '登录成功' : '失败', cls: res.ok ? 'ok' : 'err', html: stepsHtml(res.steps, ck), busy: false }); tally(); render();
  });
  pg.end(`登录成功 ${rows.filter(r => r.cls === 'ok').length} / ${rows.length}`, rows.some(r => r.cls === 'err') ? 'err' : 'ok');
  renderWalletTable(); logLine(`批量登录完成：${rows.filter(r => r.cls === 'ok').length}/${rows.length} 成功`);
}


function isChainAction(a) { return a && (a.id === 'chainBind' || a.id === 'chainBindSub'); }
function toggleChainOpts() {
  const el = $('chainBindOpts'); if (!el) return;
  const a = (dapp()?.actions || []).find(x => x.id === $('actionSel')?.value);
  el.hidden = !isChainAction(a);
}
function chainBindPrefs() {
  return { src: ($('inviterSrc') && $('inviterSrc').value) || 'field', same: !!($('sameInviter') && $('sameInviter').checked) };
}
function resolveChainInviters(ws, vals, prefs) {
  let first;
  if (prefs.src === 'master') {
    if (!S.master) throw new Error('还没有导入主钱包，无法用主钱包当推荐人');
    first = S.master.address;
  } else {
    const raw = String(vals.inviter || '').trim();
    if (!ethers.isAddress(raw)) throw new Error('请填写合法的推荐人地址，或把「第一个推荐人」改成主钱包');
    first = ethers.getAddress(raw);
  }
  const plan = ws.map((w, i) => {
    const inv = (prefs.same || i === 0) ? first : ws[i - 1].address;
    const self = inv.toLowerCase() === w.address.toLowerCase();
    return { w, inviter: ethers.isAddress(inv) ? ethers.getAddress(inv) : inv, self };
  });
  return { first, plan };
}
const _inviterCache = new Map();
async function inviterEligibleOnchain(p, d, inviter) {
  const addr = ethers.getAddress(inviter);
  const cacheKey = d.contracts.binding + ':' + addr.toLowerCase();
  if (_inviterCache.has(cacheKey)) return _inviterCache.get(cacheKey);
  const done = (r) => { if (r.ok) _inviterCache.set(cacheKey, r); return r; };
  const cfgI = E.frag('function getConfig() view returns (uint256,uint256,uint256,uint256,uint256)');
  const cfg = cfgI.iface.decodeFunctionResult(cfgI.fn, await p.call({ to: d.contracts.binding, data: cfgI.iface.encodeFunctionData(cfgI.fn, []) }));
  if (cfg[2] !== 1n) return done({ ok: true, why: '合约当前未要求推荐人已认购' });
  const root = ethers.getAddress('0x' + cfg[4].toString(16).padStart(40, '0'));
  if (addr.toLowerCase() === root.toLowerCase()) return done({ ok: true, why: '推荐人是合约根地址，无需认购' });
  try {
    const sh = E.frag('function isShareholder(address) view returns (bool)');
    const op = E.frag('function isOpCenter(address) view returns (bool)');
    const [a, b] = await Promise.all([
      p.call({ to: d.contracts.binding, data: sh.iface.encodeFunctionData(sh.fn, [addr]) }),
      p.call({ to: d.contracts.binding, data: op.iface.encodeFunctionData(op.fn, [addr]) })
    ]);
    if (sh.iface.decodeFunctionResult(sh.fn, a)[0]) return done({ ok: true, why: '推荐人是股东地址，无需认购' });
    if (op.iface.decodeFunctionResult(op.fn, b)[0]) return done({ ok: true, why: '推荐人是运营中心，无需认购' });
  } catch { /* 选择器不可用时退回认购检查 */ }
  try {
    const hs = E.frag('function hasSubscribed(address) view returns (bool)');
    const r = await p.call({ to: d.contracts.subscription, data: hs.iface.encodeFunctionData(hs.fn, [addr]) });
    if (hs.iface.decodeFunctionResult(hs.fn, r)[0]) return done({ ok: true, why: '推荐人已认购（hasSubscribed=是）' });
  } catch { /* 旧合约没有 hasSubscribed，退回 tierBought */ }
  const tb = E.frag('function tierBought(address,uint8) view returns (bool)');
  const bought = (await Promise.all([0, 1, 2].map(t => p.call({ to: d.contracts.subscription, data: tb.iface.encodeFunctionData(tb.fn, [addr, t]) }))))
    .map(r => !!tb.iface.decodeFunctionResult(tb.fn, r)[0]);
  const ok = bought.some(Boolean);
  const which = bought.map((b, i) => b ? (i + 1) : null).filter(Boolean);
  if (ok) return done({ ok: true, why: '推荐人已认购第' + which.join('/') + '档' });
  return done({ ok: false, why: `推荐人 ${addr} 尚未认购任何档位（认购合约 tierBought 第1/2/3档均为否）。合约要求推荐人必须先认购，已停止，避免后续绑定失败。` });
}

// ---------- ④ 执行前从主钱包补足（只补差额） ----------
function topupInputs() { return { on: !!$('topupOn')?.checked, bnb: ($('topupBnb')?.value || '').trim(), tok: $('topupTok')?.value || '', amt: ($('topupAmt')?.value || '').trim() }; }
function toggleTopup() { const on = !!$('topupOn')?.checked; $('topupRow').hidden = !on; $('topupHint').hidden = !on; }
async function buildTopup(d, a, ws, ck, vals) {
  const I = topupInputs(); if (!I.on) return null;
  if (!S.master) throw new Error('勾选了「从主钱包补足」，请先在「钱包」板块导入主钱包');
  const p = provider(ck), c = d.contracts || {};
  const kids = ws.filter(w => w.address.toLowerCase() !== S.master.address.toLowerCase());
  const nTx = Math.max(1, a.steps.filter(s => ['call', 'approve'].includes(s.type)).length);
  const fee = await p.getFeeData(); const gp = E.feeUnit(fee, S.chains[ck].chainId) || 0n;
  if (!gp) throw new Error('读不到 gas 价格');
  let bnbTarget, bnbHow;
  if (I.bnb) { if (!/^\d+(\.\d+)?$/.test(I.bnb)) throw new Error('BNB 补到的数量格式不对'); bnbTarget = ethers.parseEther(I.bnb); bnbHow = '你填写的'; }
  else { bnbTarget = BigInt(nTx) * 300000n * gp * 13n / 10n; bnbHow = `自动：${nTx} 笔交易 × 30 万 gas × ${ethers.formatUnits(gp, 'gwei')} gwei × 1.3`; }
  let tok = null;
  if (I.tok) {
    if (!/^\d+(\.\d+)?$/.test(I.amt)) throw new Error('选了补代币，请填写每个钱包补到多少');
    const addr = c[I.tok]; if (!addr) throw new Error('当前 Dapp 没有配置这个代币的合约地址');
    const m = await E.tokenMeta(p, addr);
    tok = { address: addr, symbol: m.symbol, decimals: m.decimals, target: ethers.parseUnits(I.amt, m.decimals), how: '你填写的' };
  } else if (String(d.id).startsWith('tokenplus') && a.steps.some(s => s.type === 'approve') && String(vals.tier ?? '') !== '') {
    const cfg = E.frag('function getConfig() view returns (uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256)');
    const r = cfg.iface.decodeFunctionResult(cfg.fn, await p.call({ to: c.subscription, data: cfg.iface.encodeFunctionData(cfg.fn, []) }));
    const m = await E.tokenMeta(p, c.payToken);
    tok = { address: c.payToken, symbol: d.payTokenSymbol || m.symbol, decimals: m.decimals, target: r[Number(vals.tier)], how: `默认：第${Number(vals.tier) + 1}档认购金额（链上 getConfig）` };
  }
  const allAddrs = [S.master.address, ...kids.map(w => w.address)];
  const tokList = tok ? [tok.address] : [];
  const tokKey = tok ? tok.address.toLowerCase() : '';
  const balMap = await E.balances(p, allAddrs, tokList);
  const readNative = async addr => (balMap[addr] && balMap[addr].native != null) ? balMap[addr].native : p.getBalance(addr);
  const readTok = async addr => {
    if (!tok) return 0n;
    return (balMap[addr] && balMap[addr][tokKey] != null) ? balMap[addr][tokKey] : BigInt(await p.call({ to: tok.address, data: E.ERC20.encodeFunctionData('balanceOf', [addr]) }));
  };
  const rows = await Promise.all(kids.map(async w => {
    const [b, t] = await Promise.all([readNative(w.address), readTok(w.address)]);
    return { w, bnb: b, tok: t, needB: b < bnbTarget ? bnbTarget - b : 0n, needT: tok && t < tok.target ? tok.target - t : 0n };
  }));
  const totB = rows.reduce((s, r) => s + r.needB, 0n), totT = rows.reduce((s, r) => s + r.needT, 0n);
  const count = rows.reduce((s, r) => s + (r.needB > 0n ? 1 : 0) + (r.needT > 0n ? 1 : 0), 0);
  const [mB, mT] = await Promise.all([readNative(S.master.address), readTok(S.master.address)]);
  const fundGas = BigInt(count) * 70000n * gp * 12n / 10n;
  const sig = JSON.stringify({ d: d.id, a: a.id, m: S.master.address, w: kids.map(k => k.address), i: I, tier: String(vals.tier ?? '') });
  return { kids, rows, tok, bnbTarget, bnbHow, totB, totT, count, mB, mT, fundGas, okB: mB >= totB + fundGas, okT: !tok || mT >= totT, sig, ck };
}
function topupHtml(T) {
  const fmtT = v => ethers.formatUnits(v, T.tok.decimals);
  const lines = T.rows.filter(r => r.needB > 0n || r.needT > 0n).map(r => `<li>${esc(r.w.label)} <span class="mono">${esc(short(r.w.address))}</span>：${r.needT > 0n ? `${fmtT(r.needT)} ${esc(T.tok.symbol)}` : ''}${r.needT > 0n && r.needB > 0n ? ' + ' : ''}${r.needB > 0n ? `${ethers.formatEther(r.needB)} BNB` : ''}</li>`).join('');
  return `<div class="card" style="margin:8px 0"><p><b>先从主钱包补足</b>（主钱包 <span class="mono">${esc(S.master.address)}</span>）</p>
    <p>BNB 每个钱包补到 <b>${ethers.formatEther(T.bnbTarget)}</b>（${esc(T.bnbHow)}）${T.tok ? `<br>${esc(T.tok.symbol)} 每个钱包补到 <b>${fmtT(T.tok.target)}</b>（${esc(T.tok.how)}）` : '<br>不补代币'}</p>
    <p>要补的钱包 ${T.rows.filter(r => r.needB > 0n || r.needT > 0n).length} / ${T.rows.length} 个，共 ${T.count} 笔转账：
      BNB 合计 <b>${ethers.formatEther(T.totB)}</b> + 转账 gas ≈ ${ethers.formatEther(T.fundGas)}（主钱包有 ${ethers.formatEther(T.mB)}）<span class="${T.okB ? 'ok' : 'err'}">${T.okB ? '够' : '不足'}</span>
      ${T.tok ? `· ${esc(T.tok.symbol)} 合计 <b>${fmtT(T.totT)}</b>（主钱包有 ${fmtT(T.mT)}）<span class="${T.okT ? 'ok' : 'err'}">${T.okT ? '够' : '不足'}</span>` : ''}</p>
    ${lines ? `<ol>${lines}</ol>` : '<p class="muted">所有钱包余额都够，不用转。</p>'}</div>`;
}
// 逐笔从主钱包转出；返回 { ok, res: {addr: html} }。真实模式任何一笔失败立即停止。
async function runTopup(T, pg) {
  const p = provider(T.ck); const master = S.master.connect(p);
  const res = {}, fail = new Set();
  pg.start(T.count, S.mode === 'real' ? '主钱包补足中（流水线广播）' : '主钱包补足模拟中');
  if (S.mode === 'real') {
    // 流水线：主钱包 nonce 递增连续广播全部补足转账，集中查回执，不逐笔等确认
    const jobs = [];
    for (const r of T.rows) {
      if (r.needT > 0n) jobs.push({ r, label: `${ethers.formatUnits(r.needT, T.tok.decimals)} ${T.tok.symbol}`, tx: { to: T.tok.address, data: E.ERC20.encodeFunctionData('transfer', [r.w.address, r.needT]), value: 0n } });
      if (r.needB > 0n) jobs.push({ r, label: `${ethers.formatEther(r.needB)} BNB`, tx: { to: r.w.address, value: r.needB } });
    }
    const parts = new Map(T.rows.map(r => [r.w.address.toLowerCase(), []]));
    let okAll = true;
    try {
      const [fee, nonce0] = await Promise.all([p.getFeeData(), p.getTransactionCount(master.address, 'pending')]);
      const gasPrice = E.feeUnit(fee, S.chains[T.ck].chainId);
      if (!gasPrice) throw new Error('读不到 gas 价格');
      const firstTokJob = jobs.find(j => !!j.tx.data);
      const tokGasLimit = firstTokJob ? E.gasPad(await p.estimateGas({ from: master.address, ...firstTokJob.tx }).catch(() => 90000n)) : 0n;
      const bnbGasLimit = E.gasPad(21000n);
      let k = 0;
      const out = await runAirdropPipeline(jobs, nonce0, {
        pollMs: 1000, maxWaitMs: 180000,
        broadcast: async (job, nonce) => {
          pg.at(++k, `广播补 ${job.label} → ${job.r.w.label}`);
          const gasLimit = job.tx.data ? tokGasLimit : bnbGasLimit;
          const sent = await master.sendTransaction({ ...job.tx, nonce, gasLimit, gasPrice, chainId: S.chains[T.ck].chainId });
          job.hash = sent.hash; return { hash: sent.hash };
        },
        record: () => {},
        getReceipt: (h) => p.getTransactionReceipt(h),
        onUpdate: (job, u) => {
          if (u.st === 'confirmed') parts.get(job.r.w.address.toLowerCase()).push(`<div class="ok">主钱包补 ${esc(job.label)}：已到账 ${explorerTx(u.hash, T.ck)}</div>`);
          else if (u.st !== 'broadcast') { okAll = false; fail.add(job.r.w.address.toLowerCase()); parts.get(job.r.w.address.toLowerCase()).push(`<div class="err">主钱包补 ${esc(job.label)}：失败（${esc(u.st)}）${u.hash ? ' ' + explorerTx(u.hash, T.ck) : ''}</div>`); }
        },
      });
      for (const job of out.notSent) { okAll = false; fail.add(job.r.w.address.toLowerCase()); parts.get(job.r.w.address.toLowerCase()).push(`<div class="err">主钱包补 ${esc(job.label)}：未广播（前面失败已停止）</div>`); }
      if (out.failed.length || out.pending.length) okAll = false;
    } catch (e) { okAll = false; T.rows.forEach(r => fail.add(r.w.address.toLowerCase())); logLine('主钱包补足失败：' + E.decodeErr(e)); }
    for (const r of T.rows) { const a = parts.get(r.w.address.toLowerCase()); res[r.w.address.toLowerCase()] = a.length ? a.join('') : '<div class="muted">余额够，主钱包没有转</div>'; }
    pg.end(okAll ? `主钱包补足完成，共 ${T.count} 笔` : '主钱包补足有失败，见下表', okAll ? 'ok' : 'err');
    return { ok: okAll, res, fail };
  }
  const ctx = { wallet: master, mode: S.mode, chainId: S.chains[T.ck].chainId, scope: {}, onPhase: t => pg.phase(t) };
  let k = 0, okAll = true;
  for (const r of T.rows) {
    const parts = [];
    const one = async (label, tx) => {
      pg.at(++k, `${label} → ${r.w.label} ${short(r.w.address)}`);
      const x = await E.sendOrSim(ctx, tx, `主钱包补足 ${label} → ${r.w.address}`);
      parts.push(`<div class="${x.status === 'ok' ? 'ok' : 'err'}">主钱包补 ${esc(label)}：${esc(x.status === 'ok' ? '模拟通过' : '失败')} <span class="muted">${esc(x.detail || '')}</span></div>`);
      if (x.status !== 'ok') { okAll = false; fail.add(r.w.address.toLowerCase()); }
      return x.status === 'ok';
    };
    if (r.needT > 0n) await one(`${ethers.formatUnits(r.needT, T.tok.decimals)} ${T.tok.symbol}`, { to: T.tok.address, data: E.ERC20.encodeFunctionData('transfer', [r.w.address, r.needT]), value: 0n });
    if (r.needB > 0n) await one(`${ethers.formatEther(r.needB)} BNB`, { to: r.w.address, value: r.needB });
    res[r.w.address.toLowerCase()] = parts.length ? parts.join('') : '<div class="muted">余额够，主钱包没有转</div>';
  }
  pg.end(okAll ? `主钱包补足模拟通过，共 ${T.count} 笔` : '主钱包补足有失败，见下表', okAll ? 'ok' : 'err');
  return { ok: okAll, res, fail };
}

async function batchAction() {
  touch();
  const d = dapp(); if (!d) return;
  const a = (d.actions || []).find(x => x.id === $('actionSel').value); if (!a) return alert('没有可执行的动作');
  const ws = selectedWallets(); if (!ws.length) return alert('请先在「钱包」板块的列表勾选钱包');
  const ck = dappChainKey(d);
  const vals = S.varVals[d.id] || {};
  const chainAct = isChainAction(a);
  const txSteps = a.steps.filter(s => ['call', 'approve'].includes(s.type)).map(s => `<li>${esc(s.label || s.type)}</li>`).join('');
  let extra = '';
  if (String(d.id).startsWith('tokenplus') && a.steps.some(s => s.type === 'approve')) { // 预估每个钱包需支付的金额
    if (String(vals.tier ?? '') === '') return alert('请先选择认购档位（金额从链上读取，不替你默认）');
    try {
      const p = provider(ck); const cfg = E.frag('function getConfig() view returns (uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256,uint256)');
      const r = cfg.iface.decodeFunctionResult(cfg.fn, await p.call({ to: d.contracts.subscription, data: cfg.iface.encodeFunctionData(cfg.fn, []) }));
      const pay = r[Number(vals.tier)]; extra = `<p>每个钱包支付：<b>${ethers.formatUnits(pay, 18)}</b> ${esc(d.payTokenSymbol || '支付代币')}（${short(d.contracts.payToken)}，从链上 getConfig 读取），只授权这个确切金额，合计 <b>${ethers.formatUnits(pay * BigInt(ws.length), 18)}</b>，另需每个钱包少量 BNB 作 gas。</p>`;
    } catch {}
  }
  let chainPlan = null, chainPrefs = null;
  if (chainAct) {
    chainPrefs = chainBindPrefs();
    try { chainPlan = resolveChainInviters(ws, vals, chainPrefs); }
    catch (e) { return alert(e.message); }
    extra += `<p><b>${chainPrefs.same ? '全部绑到同一推荐人' : '链式：前一个推荐后一个'}</b> · 第一个推荐人：<span class="mono">${esc(chainPlan.first)}</span>${chainPrefs.src === 'master' ? '（主钱包）' : ''}</p>`;
    extra += '<ol>' + chainPlan.plan.map(p => `<li>${esc(p.w.label)} <span class="mono">${esc(short(p.w.address))}</span> ← 推荐人 <span class="mono">${esc(short(p.inviter))}</span>${p.self ? ' <span class="err">（不能绑自己，将跳过）</span>' : ''}</li>`).join('') + '</ol>';
    extra += `<p class="hint">${chainPrefs.same ? '全部绑到同一推荐人：只查一次推荐人资格后按并发数执行。' : '将按此顺序逐个执行，上一笔确认后才进行下一笔。'}绑定前会读取认购合约的 tierBought，确认推荐人已认购（根地址/股东/运营中心除外）。</p>`;
  }
  let topup = null;
  try { topup = await buildTopup(d, a, ws, ck, vals); } catch (e) { return alert(E.decodeErr(e)); }
  if (topup) {
    extra += topupHtml(topup);
    if (S.mode === 'real' && topup.count) {
      if (S.topupSim !== topup.sig) return alert('「从主钱包补足」：请先切到「模拟」用同样的钱包和设置跑一次，补足部分全部模拟通过后，再切回真实执行。');
      if (!topup.okB || !topup.okT) return alert('主钱包余额不够补足，已停止（确认框里有明细）。');
    }
  }
  const varsHtml = (d.vars || []).map(v => `${esc(v.label || v.key)}：<b>${esc(vals[v.key] ?? '')}</b>`).join('<br>');
  if (!await confirmDialog(`批量执行：${a.name}`, `${modeHtml()}<p>Dapp：<b>${esc(d.name)}</b> · 链：${esc(S.chains[ck].name)} · 钱包数：<b>${ws.length}</b></p><p>${varsHtml}</p>${extra}<p>会发送的链上步骤（每个钱包，已满足的会自动跳过）：</p><ol>${txSteps || '<li>无（只读）</li>'}</ol>`, { requireType: S.mode === 'real' && (!!txSteps || !!(topup && topup.count)), okText: S.mode === 'real' ? '确认执行' : '开始模拟' })) return;
  const auth = S.auth[d.id] || {};
  const rows = ws.map(w => ({ w }));
  const pg = PG.dapp; const tally = () => pg.count({ ok: rows.filter(r => r.cls === 'ok').length, fail: rows.filter(r => r.cls === 'err').length, warn: rows.filter(r => r.cls === 'warn').length, skip: rows.filter(r => r.cls === 'muted').length }); let started = 0;
  const render = () => pg.render($('dappResult'), () => { $('dappResult').innerHTML = '<tr><th>钱包</th><th>结果</th><th>明细</th></tr>' + rows.map(r => `<tr${r.busy ? ' class="cur"' : ''}><td class="addr">${esc(r.w.label)}<br>${short(r.w.address)}</td><td class="${r.cls || 'warn'}">${esc(r.st || '进行中…')}</td><td style="white-space:normal">${r.top || ''}${r.html || ''}</td></tr>`).join(''); });
  if (topup && topup.count) {
    render();
    const T = await runTopup(topup, pg);
    rows.forEach(r => { r.top = T.res[r.w.address.toLowerCase()] || ''; r.topFail = T.fail.has(r.w.address.toLowerCase()); });
    if (S.mode === 'sim') S.topupSim = T.ok ? topup.sig : null;
    if (!T.ok && S.mode === 'real') {
      rows.forEach(r => Object.assign(r, { st: '未执行', cls: 'muted' })); render();
      logLine('主钱包补足有一笔失败，已停止，后面的动作都没有执行'); return;
    }
  }
  pg.start(rows.length, S.mode === 'real' ? '执行中' : '模拟中');
  render();
  const runOne = async (r, inviterOverride, eligible) => {
    r.busy = true; pg.at(++started, `${r.w.label} ${short(r.w.address)}`); render();
    const p = provider(ck);
    const wallet = r.w.wallet.connect(p);
    let nonce = null;
    const scope = baseScope(d, r.w, ck);
    if (inviterOverride) scope.inviter = inviterOverride;
    if (eligible) { scope.inviterEligible = eligible.ok ? 'true' : 'false'; scope.inviterMsg = eligible.why || ''; }
    const ctx = { wallet, mode: S.mode, chainId: S.chains[ck].chainId, scope, readCache: batchAction._readCache ||= new Map(), auth: auth[r.w.address.toLowerCase()], onPhase: t => pg.phase(t),
      pipeline: ['subscribe', 'chainBindSub', 'bind', 'chainBind'].includes(a.id),   // 绑定/授权/认购连续广播集中确认（真实模式）
      simMinBal: topup && S.mode === 'sim' && r.w.address.toLowerCase() !== S.master?.address.toLowerCase() ? topup.bnbTarget : undefined,
      nextNonce: async () => { if (nonce === null) nonce = await p.getTransactionCount(wallet.address, 'pending'); return nonce++; } };
    try {
      const steps = await E.runSteps(a.steps, ctx);
      const onlyDup = steps.some(s => s.label === '防重复认购' && s.status === 'fail') && steps.every(s => s.status !== 'fail' || s.label === '防重复认购');
      const failed = steps.some(s => s.status === 'fail') && !onlyDup;
      const simFail = steps.some(s => s.status === 'sim-fail');
      let okSub = false;
      if (a.id === 'chainBindSub') {
        if (onlyDup) okSub = true;
        else if (steps.some(s => (s.label || '').includes('认购 subscribe') && s.status === 'ok')) okSub = true;
        else if (S.mode === 'sim' && steps.some(s => (s.label || '').includes('认购 subscribe') && s.status === 'sim-fail')
          && steps.some(s => (s.label || '').includes('绑定推荐人') && (s.status === 'ok' || s.status === 'skip'))) {
          okSub = 'sim';
        }
      }
      Object.assign(r, { st: onlyDup ? '已认购过' : failed ? '失败' : simFail ? '模拟有回滚' : (S.mode === 'sim' ? '模拟通过' : '完成'), cls: failed ? 'err' : simFail ? 'warn' : 'ok', html: stepsHtml(steps, ck) + (ctx.simNote ? `<div class="hint">${esc(ctx.simNote)}</div>` : ''), _okSub: okSub });
    } catch (e) { Object.assign(r, { st: '失败', cls: 'err', html: esc(E.decodeErr(e)) }); }
    finally { if (r.topFail) Object.assign(r, { st: '补足失败（' + (r.st || '') + '）', cls: 'err' }); r.busy = false; tally(); }
  };
  if (chainAct && chainPlan && chainPrefs && chainPrefs.same) {
    const p = provider(ck);
    let eligible;
    try { eligible = await inviterEligibleOnchain(p, d, chainPlan.first); }
    catch (e) {
      const msg = '读取推荐人认购状态失败：' + esc(E.decodeErr(e));
      rows.forEach(r => Object.assign(r, { st: '失败', cls: 'err', html: msg }));
      render();
      eligible = null;
    }
    if (eligible && !eligible.ok) {
      rows.forEach(r => Object.assign(r, { st: '已停止', cls: 'err', html: esc(eligible.why) }));
      logLine('绑定已停止：' + eligible.why);
      render();
    } else if (eligible) {
      const conc = Number($('concurrency').value) || 1;
      await pool(rows, conc, async (r, i) => {
        const item = chainPlan.plan[i];
        if (item.self) { Object.assign(r, { st: '已跳过', cls: 'warn', html: '推荐人不能是自己' }); render(); return; }
        await runOne(r, item.inviter, eligible);
        r.html = `<div class="hint">推荐人 ${esc(short(item.inviter))}：${esc(eligible.why)}</div>` + (r.html || '');
        render();
      });
    }
  } else if (chainAct && chainPlan) {
    const assumed = new Set(); // addresses considered subscribed within this batch (after a successful/simulated subscribe)
    let stopped = false;
    for (let i = 0; i < rows.length; i++) {
      const r = rows[i];
      const item = chainPlan.plan[i];
      if (stopped) { Object.assign(r, { st: '未执行', cls: 'muted', html: '前面的钱包已停止，本地址未执行' }); render(); continue; }
      if (item.self) { Object.assign(r, { st: '已跳过', cls: 'warn', html: '推荐人不能是自己' }); render(); continue; }
      const p = provider(ck);
      let eligible;
      if (assumed.has(item.inviter.toLowerCase())) {
        eligible = { ok: true, why: (S.mode === 'sim' ? '本批次前一个钱包已模拟认购（尚未上链，仅本页继续检查用）' : '本批次前一个钱包已认购并确认') };
      } else {
        try { eligible = await inviterEligibleOnchain(p, d, item.inviter); }
        catch (e) { Object.assign(r, { st: '失败', cls: 'err', html: '读取推荐人认购状态失败：' + esc(E.decodeErr(e)) }); stopped = true; render(); continue; }
      }
      if (!eligible.ok) {
        Object.assign(r, { st: '已停止', cls: 'err', html: esc(eligible.why) });
        stopped = true; render();
        logLine('链式绑定已停止：' + eligible.why);
        continue;
      }
      await runOne(r, item.inviter, eligible);
      r.html = `<div class="hint">推荐人 ${esc(short(item.inviter))}：${esc(eligible.why)}</div>` + (r.html || '');
      if (r.cls === 'err') { stopped = true; }
      else if (a.id === 'chainBindSub' && (r._okSub || S.mode === 'sim')) {
        assumed.add(r.w.address.toLowerCase());
        if (S.mode === 'sim') r.html += '<div class="hint">模拟模式下，下一笔将把本地址视为已认购（实际上链后才真正生效）。</div>';
      } else if (r._okSub) {
        assumed.add(r.w.address.toLowerCase());
      }
      render();
    }
  } else {
    await pool(rows, Number($('concurrency').value) || 1, async r => { await runOne(r); render(); });
  }
  tally(); render();
  pg.end(`成功 ${rows.filter(r => r.cls === 'ok').length} · 失败 ${rows.filter(r => r.cls === 'err').length} · 共 ${rows.length} 个钱包`, rows.some(r => r.cls === 'err') ? 'err' : 'ok');
  logLine(`动作「${a.name}」${S.mode === 'sim' ? '模拟' : ''}完成`);
}

// ---------------- 通用合约调用 ----------------
let G = { iface: null };
function parseAbi() {
  const t = $('gAbi').value.trim(); if (!t) return alert('请粘贴 ABI');
  try {
    const abi = t.startsWith('[') || t.startsWith('{') ? JSON.parse(t.startsWith('{') ? `[${t}]` : t) : t.split('\n').map(x => x.trim()).filter(Boolean);
    G.iface = new ethers.Interface(abi);
    const fns = G.iface.fragments.filter(f => f.type === 'function');
    $('gFn').innerHTML = fns.map((f, i) => `<option value="${i}">${esc(f.format('sighash'))}${f.constant ? '（只读）' : f.payable ? '（payable）' : ''}</option>`).join('');
    G.fns = fns; renderGArgs();
  } catch (e) { alert('ABI 解析失败：' + e.message); }
}
function renderGArgs() {
  const f = G.fns?.[Number($('gFn').value)]; if (!f) return;
  $('gArgs').innerHTML = f.inputs.map((p, i) => `<div class="var"><label>${esc(p.name || 'arg' + i)} <span class="muted">${esc(p.type)}</span></label><input data-garg="${i}" size="50" placeholder="${p.type === 'address' ? '0x… 或 {wallet} / {inviter}' : ''}"></div>`).join('');
}
async function runGeneric() {
  const to = $('gAddr').value.trim();
  if (!ethers.isAddress(to)) return alert('合约地址不正确');
  const f = G.fns?.[Number($('gFn').value)]; if (!f) return alert('请先解析 ABI 并选择函数');
  const ws = selectedWallets(); if (!ws.length) return alert('请先勾选钱包');
  const args = [...$('gArgs').querySelectorAll('[data-garg]')].map(i => i.value.trim());
  const abi = f.format('full');
  const steps = [];
  const apT = $('gApproveToken').value.trim(), apA = $('gApproveAmt').value.trim();
  if (apT) { if (!ethers.isAddress(apT) || !apA) return alert('授权代币地址或数量不正确'); steps.push({ type: 'approve', label: '授权代币', token: apT, spender: to, amount: apA }); }
  steps.push(f.constant ? { type: 'read', label: f.name, to, abi, args, saveAs: 'result' } : { type: 'call', label: f.name, to, abi, args, value: $('gValue').value.trim() || '0' });
  const writes = steps.some(s => s.type !== 'read');
  if (writes && !await confirmDialog('通用合约调用', `${modeHtml()}<p>合约：<span class="mono">${esc(to)}</span><br>函数：<b>${esc(f.format('sighash'))}</b><br>参数：${esc(JSON.stringify(args))}<br>value：${esc($('gValue').value)} · 钱包数：<b>${ws.length}</b>${apT ? `<br>先授权 ${esc(apA)} 个 ${esc(apT)}` : ''}</p>`, { requireType: S.mode === 'real', okText: S.mode === 'real' ? '确认执行' : '开始模拟' })) return;
  const d = dapp(); const vals = d ? (S.varVals[d.id] || {}) : {};
  const rows = ws.map(w => ({ w }));
  const pg = PG.generic; let started = 0;
  const render = () => pg.render($('gResult'), () => { $('gResult').innerHTML = '<tr><th>钱包</th><th>结果</th><th>明细</th></tr>' + rows.map(r => `<tr${r.busy ? ' class="cur"' : ''}><td class="addr">${esc(r.w.label)} ${short(r.w.address)}</td><td class="${r.cls || 'warn'}">${esc(r.st || '…')}</td><td style="white-space:normal">${r.html || ''}</td></tr>`).join(''); });
  pg.start(rows.length, writes ? (S.mode === 'real' ? '执行中' : '模拟中') : '读取中');
  render();
  await pool(rows, Number($('concurrency').value) || 1, async r => {
    r.busy = true; pg.at(++started, `${r.w.label} ${short(r.w.address)}`); render();
    const p = provider(); const wallet = r.w.wallet.connect(p); let nonce = null;
    const ctx = { wallet, mode: S.mode, chainId: chain().chainId, onPhase: t => pg.phase(t), scope: { ...vals, c: d?.contracts || {}, wallet: wallet.address, wallet_lower: wallet.address.toLowerCase() },
      nextNonce: async () => { if (nonce === null) nonce = await p.getTransactionCount(wallet.address, 'pending'); return nonce++; } };
    const st = await E.runSteps(steps, ctx);
    const bad = st.some(s => s.status === 'fail'), sf = st.some(s => s.status === 'sim-fail');
    Object.assign(r, { st: bad ? '失败' : sf ? '模拟回滚' : '成功', cls: bad ? 'err' : sf ? 'warn' : 'ok', html: stepsHtml(st, S.chainKey), busy: false });
    pg.count({ ok: rows.filter(x => x.cls === 'ok').length, fail: rows.filter(x => x.cls === 'err').length, warn: rows.filter(x => x.cls === 'warn').length }); render();
  });
  pg.end(`成功 ${rows.filter(x => x.cls === 'ok').length} · 失败 ${rows.filter(x => x.cls === 'err').length} · 共 ${rows.length} 个钱包`, rows.some(x => x.cls === 'err') ? 'err' : 'ok');
}

// ---------------- 配置编辑 ----------------
function renderCfg() {
  const d = S.dapps.find(x => x.id === $('cfgSel').value) || dapp();
  if (!d) { $('cfgText').value = ''; return; }
  $('cfgSel').value = d.id;
  const { __builtin, ...clean } = d; $('cfgText').value = JSON.stringify(clean, null, 2);
}
function saveCfg() {
  try {
    const d = JSON.parse($('cfgText').value);
    if (!d.id || !d.name) throw new Error('必须包含 id 和 name');
    if (d.chain && !S.chains[d.chain]) throw new Error('未知链 ' + d.chain + '，可选：' + Object.keys(S.chains).join(', '));
    const over = JSON.parse(localStorage.getItem(LS.dapps) || '{}'); over[d.id] = d;
    localStorage.setItem(LS.dapps, JSON.stringify(over)); loadDapps(); S.dappId = d.id; saveUi();
    renderDappSel(); renderCfg(); renderDapp(); $('cfgMsg').textContent = '已保存 ' + d.name;
  } catch (e) { $('cfgMsg').textContent = '保存失败：' + e.message; }
}
function newCfg() {
  const id = 'dapp-' + Date.now().toString(36);
  $('cfgText').value = JSON.stringify({ id, name: '新 Dapp', url: 'https://', chain: S.chainKey, apiBase: '', contracts: { payToken: '', target: '' },
    vars: [{ key: 'amount', label: '金额', type: 'text', default: '10' }],
    login: { type: 'none' },
    actions: [{ id: 'buy', name: '购买', steps: [{ type: 'approve', label: '授权', token: '{c.payToken}', spender: '{c.target}', amount: '{amount}' }, { type: 'call', label: '购买', to: '{c.target}', abi: 'function buy(uint256)', args: ['{units:amount:18}'] }] }] }, null, 2);
  $('cfgMsg').textContent = '已生成模板，修改后点“保存”';
}
function resetCfg() {
  const id = $('cfgSel').value; const over = JSON.parse(localStorage.getItem(LS.dapps) || '{}');
  if (!S.presets.dapps.find(p => p.id === id)) return alert('这不是内置配置');
  delete over[id]; localStorage.setItem(LS.dapps, JSON.stringify(over)); loadDapps(); renderDappSel(); renderCfg(); renderDapp(); $('cfgMsg').textContent = '已恢复内置';
}
function deleteCfg() {
  const id = $('cfgSel').value; if (!confirm('删除配置 ' + id + '？')) return;
  const over = JSON.parse(localStorage.getItem(LS.dapps) || '{}');
  if (S.presets.dapps.find(p => p.id === id)) over[id] = { __deleted: true }; else delete over[id];
  localStorage.setItem(LS.dapps, JSON.stringify(over)); loadDapps(); S.dappId = S.dapps[0]?.id; saveUi(); renderDappSel(); renderCfg(); renderDapp();
}
function importCfg(file) {
  const fr = new FileReader();
  fr.onload = () => {
    try {
      let data = JSON.parse(fr.result); if (!Array.isArray(data)) data = data.dapps || [data];
      const over = JSON.parse(localStorage.getItem(LS.dapps) || '{}');
      for (const d of data) { if (!d.id || !d.name) throw new Error('每个配置都需要 id 和 name'); over[d.id] = d; }
      localStorage.setItem(LS.dapps, JSON.stringify(over)); loadDapps(); renderDappSel(); renderCfg(); renderDapp(); $('cfgMsg').textContent = `已导入 ${data.length} 个配置`;
    } catch (e) { $('cfgMsg').textContent = '导入失败：' + e.message; }
  };
  fr.readAsText(file);
}
const cleanD = d => { const { __builtin, ...c } = d; return c; };

// ---------------- 事件 ----------------
function setMode(m) {
  S.mode = m; $('modeSel').value = m;
  $('modeBanner').className = 'banner ' + m;
  $('modeBanner').textContent = m === 'sim' ? '当前为模拟模式：所有转账 / 下单只做 estimateGas 和 eth_call，不会广播任何交易。' : '⚠️ 真实模式：转账 / 下单会广播真实交易，每次执行前都会要求输入“确认”。';
}
// 板块分组：一个按钮可显示多个 section（data-show），或带子切换（data-sub="id:名称 id:名称"）
function showGroup(b, sub) {
  document.querySelectorAll('#wtabs button').forEach(x => x.classList.toggle('active', x === b));
  const seg = $('subtabs'); let ids;
  if (b.dataset.sub) {
    const subs = b.dataset.sub.split(' ').reduce((a, t) => { if (t.includes(':')) a.push(t.split(':')); else a[a.length - 1][1] += ' ' + t; return a; }, []);
    sub = sub || b._sub || subs[0][0]; b._sub = sub; ids = [sub];
    seg.innerHTML = subs.map(([k, n]) => `<button data-k="${k}" class="${k === sub ? 'active' : ''}">${esc(n)}</button>`).join('');
    seg.querySelectorAll('button').forEach(x => x.onclick = () => showGroup(b, x.dataset.k));
    seg.hidden = false;
  } else { ids = (b.dataset.show || b.dataset.tab).split(' '); seg.hidden = true; seg.innerHTML = ''; }
  document.querySelectorAll('main > .tab').forEach(t => t.classList.toggle('active', ids.includes(t.id.slice(4))));
  if (ids.includes('transfer')) previewTransfer(true);
  window.scrollTo({ top: 0 });
}
// 长说明默认收起：没有 id 的 p.hint 超过 60 字时，包成「说明」折叠（动态渲染的也处理）
function foldHints(root) {
  (root.querySelectorAll ? root.querySelectorAll('p.hint:not([id])') : []).forEach(p => {
    if (p.closest('details') || p.closest('.modal') || p.textContent.trim().length < 60) return;
    const d = document.createElement('details'); d.className = 'hint fold';
    const sm = document.createElement('summary'); sm.textContent = '说明'; d.appendChild(sm);
    p.replaceWith(d); d.appendChild(p);
  });
}
function bindUI() {
  document.querySelectorAll('#wtabs button').forEach(b => b.onclick = () => showGroup(b));
  $('modeSel').onchange = async e => {
    if (e.target.value === 'real') {
      const ok = await confirmDialog('切换到真实模式', '<p class="err">真实模式下，转账和下单会广播真实交易，花费真实资产，无法撤销。建议先用模拟模式确认全部步骤通过，并用小额钱包测试。</p>', { requireType: true, okText: '切换' });
      setMode(ok ? 'real' : 'sim');
    } else setMode('sim');
  };
  $('chainSel').onchange = e => { S.chainKey = e.target.value; saveUi(); rebindProviders(); renderTokens(); renderRpcState(); logLine('已切换到 ' + chain().name); };
  $('dappSel').onchange = e => {
    S.dappId = e.target.value; saveUi(); const d = dapp();
    if (d?.chain && S.chains[d.chain] && d.chain !== S.chainKey) { S.chainKey = d.chain; renderChainSel(); rebindProviders(); renderTokens(); renderRpcState(); logLine(`Dapp 使用 ${chain().name}，已自动切换链`); }
    $('cfgSel').value = S.dappId; renderDapp(); renderCfg(); renderWalletTable();
  };
  $('btnImport').onclick = importSecret;
  $('btnNewMnemonic').onclick = async () => {
    const m = ethers.Wallet.createRandom().mnemonic.phrase;
    if (!await confirmDialog('新助记词', `<p class="err">这会生成一组全新助记词，只用于新建钱包。子地址将从这组词按路径派生；清除后必须用同一组词才能恢复同一批地址。请先抄写备份，本页不会保存。</p><p class="mono warnbox">${esc(m)}</p>`, { okText: '已备份，导入' })) return;
    $('secretInput').value = m; importSecret();
  };
  if ($('btnGenChildren')) $('btnGenChildren').onclick = deriveChildren;
  if ($('btnExportAddr')) $('btnExportAddr').onclick = () => exportCsv(false);
  const wipeKeys = () => { if (confirm('清除内存中的密钥和助记词？已保存的地址列表会保留。')) wipe('手动清除'); };
  $('btnForget').onclick = wipeKeys;
  $('btnSwitchWallet').onclick = () => { S.showImport = !S.showImport; renderMaster(); if (S.showImport) $('secretInput').focus(); };
  foldHints(document.querySelector('main'));
  new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => n.nodeType === 1 && foldHints(n.matches?.('p.hint') ? n.parentNode : n)))).observe(document.querySelector('main'), { childList: true, subtree: true });
  if ($('btnWipeKeys')) $('btnWipeKeys').onclick = wipeKeys;
  if ($('btnDelAddrs')) $('btnDelAddrs').onclick = deleteSavedAddrs;

  $('btnAddToken').onclick = addToken; $('btnRefresh').onclick = refreshBalances;
  $('selAll').onclick = () => { allWallets().forEach(w => S.selected.add(w.address)); renderWalletTable(); };
  $('selNone').onclick = () => { S.selected.clear(); renderWalletTable(); };
  $('selChildren').onclick = () => { S.selected.clear(); S.children.forEach(c => S.selected.add(c.address)); renderWalletTable(); };
  $('showKeys').onchange = renderWalletTable;
  $('btnPreview').onclick = () => previewTransfer(); $('btnSendTransfer').onclick = sendTransfer;
  $('btnSweepPreview').onclick = () => previewSweep(); $('btnSweep').onclick = sendSweep;
  $('btnLogin').onclick = batchLogin; $('btnRunAction').onclick = batchAction;
  $('gParse').onclick = parseAbi; $('gFn').onchange = renderGArgs; $('gRun').onclick = runGeneric;
  $('cfgSel').onchange = renderCfg; $('cfgSave').onclick = saveCfg; $('cfgNew').onclick = newCfg; $('cfgReset').onclick = resetCfg; $('cfgDelete').onclick = deleteCfg;
  $('cfgExport').onclick = () => { const d = S.dapps.find(x => x.id === $('cfgSel').value); if (d) download(d.id + '.json', JSON.stringify(cleanD(d), null, 2), 'application/json'); };
  $('cfgExportAll').onclick = () => download('dapps.json', JSON.stringify(S.dapps.map(cleanD), null, 2), 'application/json');
  $('cfgImport').onchange = e => { if (e.target.files[0]) importCfg(e.target.files[0]); e.target.value = ''; };
  $('chainSave').onclick = () => { try { const c = JSON.parse($('chainText').value || '{}'); localStorage.setItem(LS.chains, JSON.stringify(c)); loadChains(); S.providers = {}; renderChainSel(); rebindProviders(); renderTokens(); renderRpcState(); logLine('链配置已保存'); } catch (e) { alert('JSON 错误：' + e.message); } };
  $('logClear').onclick = () => $('log').textContent = '';
  window.addEventListener('beforeunload', e => { if (S.wallet || (RS && RS.has())) { e.preventDefault(); e.returnValue = ''; } });
  window.addEventListener('pagehide', () => wipe('离开页面', true));
  ['pointerdown', 'keydown', 'input', 'scroll', 'touchstart', 'click', 'wheel'].forEach(ev => window.addEventListener(ev, touch, { passive: true, capture: true }));
  
}

// ---------------- 已保存地址（只存公钥，绝不存助记词/私钥/xprv） ----------------
try { localStorage.removeItem('hdtool.autoWipe'); } catch {}
let RS = null;
let BK = null;
function startRandSub() {
  RS = createRandSub({ ethers, E, S, esc, short, $, provider, confirmDialog, logLine, explorerTx, explorerAddr, download, inviterEligible: inviterEligibleOnchain, createProgress, getMaster: () => S.master });
  RS.init();
  BK = createBulk({ ethers, E, S, esc, short, $, provider, confirmDialog, logLine, explorerTx, explorerAddr, download, inviterEligible: inviterEligibleOnchain, createProgress, getMaster: () => S.master, runAirdropPipeline });
  BK.init();
  createAirdrop({ ethers, E, S, esc, short, $, provider, confirmDialog, logLine, explorerTx, download, chain, modeHtml, meta, createProgress }).init();
}

function sanitizeAddrBook(book) {
  if (!book || typeof book !== 'object') return { entries: [] };
  const entries = [];
  const seen = new Set();
  for (const x of (book.entries || [])) {
    if (!x || typeof x !== 'object') continue;
    const address = String(x.address || '');
    if (!/^0x[0-9a-fA-F]{40}$/.test(address)) continue;
    const key = address.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const index = Number(x.index);
    entries.push({
      index: Number.isFinite(index) ? index : '',
      path: String(x.path || '').slice(0, 80),
      address,
      label: String(x.label || '').slice(0, 40),
      prefix: String(x.prefix || '').slice(0, 80)
    });
  }
  entries.sort((a, b) => String(a.prefix).localeCompare(String(b.prefix)) || (a.index - b.index));
  return { entries };
}
function loadSavedAddrs() {
  try { return sanitizeAddrBook(JSON.parse(localStorage.getItem(LS.addrs) || '{"entries":[]}')); }
  catch { return { entries: [] }; }
}
function persistSavedAddrs() {
  if (!S.master) return;
  const book = loadSavedAddrs();
  const by = new Map(book.entries.map(e => [e.address.toLowerCase(), e]));
  const prefix = (S.wallet && S.wallet.type !== 'pk' && S.wallet.prefix) ? S.wallet.prefix : '';
  const upsert = (row) => { if (row.address) by.set(row.address.toLowerCase(), row); };
  upsert({ index: 0, path: prefix ? `${prefix}/0` : 'imported-key', address: S.master.address, label: '主钱包', prefix });
  for (const c of S.children) upsert({ index: c.index, path: c.path || (prefix ? `${prefix}/${c.index}` : ''), address: c.address, label: '子 #' + c.index, prefix });
  const clean = sanitizeAddrBook({ entries: [...by.values()] });
  const json = JSON.stringify(clean);
  if (/"mnemonic"|"masterPk"|"privateKey"|"xprv"|"childMnemonic"/i.test(json)) return;
  try { localStorage.setItem(LS.addrs, json); } catch {}
}
function deleteSavedAddrs() {
  const n = loadSavedAddrs().entries.length;
  if (!n) return alert('没有已保存的地址');
  if (!confirm(`删除已保存的 ${n} 条地址？这只清除本页记住的地址列表，不影响链上资产，也不会删除内存中的密钥。`)) return;
  try { localStorage.removeItem(LS.addrs); } catch {}
  renderSavedAddrs();
  logLine('已删除已保存的地址列表');
}
function renderSavedAddrs() {
  const card = $('savedAddrCard'), table = $('savedAddrTable');
  if (!card || !table) return;
  const entries = loadSavedAddrs().entries;
  card.hidden = entries.length === 0;
  if (!entries.length) { table.innerHTML = ''; return; }
  table.innerHTML = '<tr><th>标签</th><th>序号</th><th>路径</th><th>地址</th></tr>' + entries.map(e =>
    `<tr><td>${esc(e.label)}</td><td>${e.index === '' ? '—' : e.index}</td><td class="mono">${esc(e.path)}</td><td class="addr">${explorerAddr(e.address)}</td></tr>`
  ).join('');
}

// ---------------- 内存清除 / 空闲自动清除 ----------------
// 空闲自动清除：默认关闭（可在顶部选择 5–120 分钟）。有批量任务在跑时不会清除。
const AW_KEY = 'wt.autoWipeMin';
let lastAct = Date.now();
function touch() { lastAct = Date.now(); }
function anyRunning() { return !!((RS && RS.isRunning && RS.isRunning()) || (BK && BK.isRunning && BK.isRunning())); }
function anyKeys() { return !!S.wallet || !!(RS && RS.has()) || !!(BK && BK.has()); }
function wipe(why, silent) {
  const had = anyKeys();
  if (RS) RS.wipe();
  if (BK) BK.wipe();
  S.wallet = S.master = null; S.children = []; S.selected.clear(); S.auth = {}; S.balances = {}; S.providers = {};
  for (const id of ['secretInput', 'pwd', 'customToken']) { const el = $(id); if (el) el.value = ''; }
  const cm = $('childMnemonic'); if (cm) cm.textContent = '******';
  const cb = $('childMnemonicBox'); if (cb) cb.hidden = true;
  const sk = $('showKeys'); if (sk) sk.checked = false;
  if (silent) return;
  try { renderMaster(); renderWalletTable(); updateLock(); renderSavedAddrs(); } catch {}
  if (had) logLine('已清除内存中的密钥（' + why + '）。已保存的地址仍保留。');
}
function tickIdle() {
  const sel = $('autoWipeSel'); const min = sel ? Number(sel.value) || 0 : 0; const el = $('idleLeft');
  if (!min || !anyKeys()) { if (el) el.textContent = ''; return; }
  if (anyRunning()) { lastAct = Date.now(); if (el) el.textContent = '任务运行中，暂停计时'; return; }
  const left = min * 60000 - (Date.now() - lastAct);
  if (left <= 0) { wipe(`空闲 ${min} 分钟自动清除`); if (el) el.textContent = ''; return; }
  if (el) el.textContent = `${Math.ceil(left / 60000)} 分钟后自动清除`;
}
(function setupAutoWipe() {
  const sel = $('autoWipeSel'); if (!sel) return;
  try { sel.value = localStorage.getItem(AW_KEY) || '0'; } catch {}
  sel.onchange = () => { try { localStorage.setItem(AW_KEY, sel.value); } catch {} touch(); tickIdle(); };
  setInterval(tickIdle, 5000);
})();
// 「显示私钥」60 秒后自动关掉
let showKeyTimer = null;
document.addEventListener('change', e => { if (e.target && e.target.id === 'showKeys') { clearTimeout(showKeyTimer); if (e.target.checked) showKeyTimer = setTimeout(() => { const sk = $('showKeys'); if (sk && sk.checked) { sk.checked = false; renderWalletTable(); } }, 60000); } });

try { localStorage.removeItem(LS.enc); } catch {}
init().then(startRandSub).catch(e => { alert('初始化失败：' + e.message); });
