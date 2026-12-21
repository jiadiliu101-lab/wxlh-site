// 通用执行引擎（不依赖 DOM，可在 Node 中测试）
// createEngine(ethers, io) — io.apiFetch(spec) => {status, ok, json, text}
export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11';

/** 与真实发送时一致：在 estimateGas 结果上加 20% 作为 gasLimit，预留金额 = gasPrice * gasLimit */
export function gasPad(est) {
  const g = BigInt(est);
  return g + g / 5n;
}
export function feeUnit(fee, chainId) {
  if (fee && fee.maxFeePerGas && Number(chainId) !== 56) return fee.maxFeePerGas;
  return (fee && fee.gasPrice) || 0n;
}
/**
 * 纯函数：根据子钱包余额和各笔 gas 估算，计算归集计划。
 * tokens 已过滤零余额，每项 {symbol, address, decimals, amount, gasEst}
 */
export function planChildSweep({ native, tokens = [], gasPrice, nativeGasEst = 21000n }) {
  native = BigInt(native);
  gasPrice = BigInt(gasPrice);
  const tokenRows = tokens.map(t => {
    const gasLimit = gasPad(t.gasEst);
    return { ...t, amount: BigInt(t.amount), gasEst: BigInt(t.gasEst), gasLimit, gasCost: gasLimit * gasPrice, type: 'token' };
  });
  const nativeGasLimit = gasPad(nativeGasEst);
  const nativeGasCost = nativeGasLimit * gasPrice;
  const tokenGasCost = tokenRows.reduce((s, r) => s + r.gasCost, 0n);
  let topup = 0n, nativeSend = 0n, note = '', skip = false;
  if (tokenRows.length) {
    if (native < tokenGasCost) {
      topup = tokenGasCost - native;
      note = '原生币不足以支付代币转账 gas，需主钱包先补齐';
    } else {
      const leftover = native - tokenGasCost;
      if (leftover > nativeGasCost) nativeSend = leftover - nativeGasCost;
      else if (leftover > 0n) note = '代币归集后剩余原生币不足以再转一笔，将留在子钱包';
    }
  } else if (native > nativeGasCost) {
    nativeSend = native - nativeGasCost;
  } else {
    skip = true;
    note = '无代币且原生币不足以支付 gas，跳过';
  }
  return { tokenRows, nativeGasLimit, nativeGasCost, tokenGasCost, topup, nativeSend, note, skip, gasPrice };
}


export function createEngine(ethers, io = {}) {
  const log = io.log || (() => {});
  const ERC20 = new ethers.Interface([
    'function balanceOf(address) view returns (uint256)',
    'function allowance(address,address) view returns (uint256)',
    'function approve(address,uint256) returns (bool)',
    'function transfer(address,uint256) returns (bool)',
    'function decimals() view returns (uint8)',
    'function symbol() view returns (string)'
  ]);
  const MC = new ethers.Interface([
    'function aggregate3((address target,bool allowFailure,bytes callData)[] calls) payable returns ((bool success,bytes returnData)[])',
    'function getEthBalance(address) view returns (uint256)'
  ]);

  // ---------- 模板 ----------
  function getPath(obj, path) {
    if (!path) return obj;
    return String(path).split('.').reduce((o, k) => (o == null ? undefined : o[k]), obj);
  }
  function fmtDateTz(d = new Date()) {
    const p = n => String(n).padStart(2, '0');
    const off = -d.getTimezoneOffset(), s = off >= 0 ? '+' : '-', a = Math.abs(off);
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} ${s}${p(Math.floor(a / 60))}${p(a % 60)}`;
  }
  function lookup(key, scope) {
    if (key === 'datetime_tz') return fmtDateTz();
    if (key === 'timestamp') return String(Math.floor(Date.now() / 1000));
    if (key === 'timestamp_ms') return String(Date.now());
    if (key === 'iso_time') return new Date().toISOString();
    if (key.startsWith('units:')) { // {units:变量:小数位}
      const [, v, dec] = key.split(':');
      const raw = getPath(scope, v);
      if (raw == null || raw === '') throw new Error(`模板变量 ${v} 为空`);
      return ethers.parseUnits(String(raw), Number(dec ?? 18)).toString();
    }
    const v = getPath(scope, key);
    return v;
  }
  function tpl(input, scope) {
    if (input == null) return input;
    if (Array.isArray(input)) return input.map(x => tpl(x, scope));
    if (typeof input === 'object') { const o = {}; for (const [k, v] of Object.entries(input)) o[k] = tpl(v, scope); return o; }
    if (typeof input !== 'string') return input;
    const whole = input.match(/^\{([^{}]+)\}$/);
    if (whole) { const v = lookup(whole[1], scope); if (v === undefined) throw new Error(`未定义的模板变量 {${whole[1]}}`); return typeof v === 'bigint' ? v.toString() : v; }
    return input.replace(/\{([^{}\s"]+)\}/g, (m, k) => {
      const v = lookup(k, scope);
      if (v === undefined) throw new Error(`未定义的模板变量 {${k}}`);
      return typeof v === 'object' ? JSON.stringify(v) : String(v);
    });
  }
  function norm(v) {
    if (typeof v === 'bigint') return v.toString();
    if (typeof v === 'boolean') return v ? 'true' : 'false';
    if (v && typeof v.toArray === 'function') return v.toArray().map(norm);
    if (Array.isArray(v)) return v.map(norm);
    return v;
  }
  function cond(c, scope) {
    if (!c) return false;
    const v = getPath(scope, c.var);
    const s = v == null ? '' : String(norm(v)).toLowerCase();
    if (c.empty !== undefined) return c.empty ? s === '' : s !== '';
    if (c.eq !== undefined) return s === String(c.eq).toLowerCase();
    if (c.neq !== undefined) return s !== String(c.neq).toLowerCase();
    if (c.truthy !== undefined) return c.truthy ? (s !== '' && s !== '0' && s !== 'false') : (s === '' || s === '0' || s === 'false');
    return false;
  }
  function convertArg(v, param) {
    const t = param.type;
    if (typeof v === 'string' && (t.endsWith(']') || t.startsWith('tuple'))) return JSON.parse(v);
    if (t === 'bool') return v === true || String(v).toLowerCase() === 'true' || v === '1';
    if (t === 'address' && typeof v === 'string') { if (!ethers.isAddress(v)) throw new Error(`参数 ${param.name || ''} 不是合法地址: ${v}`); return ethers.getAddress(v.toLowerCase()); }
    return v;
  }
  function frag(abi) {
    const iface = new ethers.Interface(Array.isArray(abi) ? abi : [abi]);
    const fn = iface.fragments.find(f => f.type === 'function');
    if (!fn) throw new Error('ABI 中没有函数');
    return { iface, fn };
  }
  function decodeErr(e) {
    const m = e?.reason || e?.shortMessage || e?.info?.error?.message || e?.error?.message || e?.message || String(e);
    return String(m).slice(0, 300);
  }

  // ---------- RPC ----------
  // 免费优先节点池（2026-12-20）：rpcUrl 可以是单个地址或数组（免费节点在前）。
  // 多个时用 FallbackProvider 按优先级排队，quorum=1：第一个节点限流/超时/报错才轮到下一个，
  // 不并行打所有节点（省流量）。付费节点如需接入，只放在数组最后作兜底。
  function makeProvider(rpcUrl, chainId, viaProxyBase) {
    const urls = [...new Set((Array.isArray(rpcUrl) ? rpcUrl : [rpcUrl]).filter(Boolean))];
    const mk = (u) => {
      const url = viaProxyBase ? `${viaProxyBase}/rpc?u=${encodeURIComponent(u)}` : u;
      const req = new ethers.FetchRequest(url);
      if (viaProxyBase) req.setHeader('X-Local-Tool', '1');
      req.timeout = 30000;
      const prov = new ethers.JsonRpcProvider(req, chainId, { staticNetwork: ethers.Network.from(chainId), batchMaxCount: 1 });
      prov.pollingInterval = 1000;   // 回执轮询 1 秒（默认 4 秒，每笔白等几秒）
      return prov;
    };
    if (urls.length <= 1) return mk(urls[0]);
    // pollingInterval 必须传构造选项：FallbackProvider 的 pollingInterval 只有 getter，
    // 只设内层节点时 sent.wait() 仍按外层默认 4 秒轮询
    return new ethers.FallbackProvider(
      urls.map((u, i) => ({ provider: mk(u), priority: i + 1, stallTimeout: 2000, weight: 1 })),
      chainId, { quorum: 1, pollingInterval: 1000 });
  }

  async function tokenMeta(provider, address) {
    const [d, s] = await Promise.all([
      provider.call({ to: address, data: ERC20.encodeFunctionData('decimals') }).then(r => Number(ERC20.decodeFunctionResult('decimals', r)[0])),
      provider.call({ to: address, data: ERC20.encodeFunctionData('symbol') }).then(r => ERC20.decodeFunctionResult('symbol', r)[0]).catch(() => '?')
    ]);
    return { decimals: d, symbol: s };
  }

  // 用 Multicall3 批量执行只读 eth_call（每批默认 250 条）；失败时回退为每批 10 条直连 provider.call
  // calls: [{ target, callData, allowFailure? }]；返回 [{ success, returnData }]
  async function batchCalls(provider, calls, chunkSize = 250) {
    if (!calls || !calls.length) return [];
    const size = Math.max(1, Number(chunkSize) || 250);
    const out = new Array(calls.length);
    for (let i = 0; i < calls.length; i += size) {
      const chunk = calls.slice(i, i + size);
      try {
        const data = MC.encodeFunctionData('aggregate3', [chunk.map(c => ({ target: c.target, allowFailure: c.allowFailure !== false, callData: c.callData }))]);
        const res = MC.decodeFunctionResult('aggregate3', await provider.call({ to: MULTICALL3, data }))[0];
        for (let j = 0; j < chunk.length; j++) out[i + j] = { success: !!res[j].success, returnData: res[j].returnData };
      } catch {
        for (let k = 0; k < chunk.length; k += 10) {
          const sub = chunk.slice(k, k + 10);
          const subRes = await Promise.all(sub.map(async c => {
            try { return { success: true, returnData: await provider.call({ to: c.target, data: c.callData }) }; }
            catch (e) { if (c.allowFailure === false) throw e; return { success: false, returnData: '0x' }; }
          }));
          for (let j = 0; j < subRes.length; j++) out[i + k + j] = subRes[j];
        }
      }
    }
    return out;
  }

  // 用 Multicall3 一次读全部余额；tokens: [address]；返回 {addr: {native: bigint, [token]: bigint}}
  async function balances(provider, addrs, tokens) {
    const calls = [];
    for (const a of addrs) {
      calls.push({ target: MULTICALL3, allowFailure: true, callData: MC.encodeFunctionData('getEthBalance', [a]), a, k: 'native' });
      for (const t of tokens) calls.push({ target: t, allowFailure: true, callData: ERC20.encodeFunctionData('balanceOf', [a]), a, k: t.toLowerCase() });
    }
    const out = {}; for (const a of addrs) out[a] = {};
    for (let i = 0; i < calls.length; i += 250) {
      const chunk = calls.slice(i, i + 250);
      const data = MC.encodeFunctionData('aggregate3', [chunk.map(c => ({ target: c.target, allowFailure: true, callData: c.callData }))]);
      const res = MC.decodeFunctionResult('aggregate3', await provider.call({ to: MULTICALL3, data }))[0];
      res.forEach((r, j) => { const c = chunk[j]; out[c.a][c.k] = r.success && r.returnData.length >= 66 ? BigInt(r.returnData.slice(0, 66)) : null; });
    }
    return out;
  }

  // ---------- 发送 / 模拟 ----------
  // 每笔现估 estimateGas（+20% 缓冲）、现取网络 gas 价、现取链上 pending nonce；
  // 发送前检查发送方 BNB 是否够付 value+gas；真实模式等回执 status=1 才返回成功。不使用调用方传入的固定 gasLimit/gasPrice。
  const sleep = ms => new Promise(r => setTimeout(r, ms));
  async function pollReceipt(provider, hash, ms) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      try { const rc = await provider.getTransactionReceipt(hash); if (rc) return rc; } catch {}
      await sleep(3000);
    }
    return null;
  }
  async function revertReason(provider, from, tx, blockTag) {
    try { await provider.call({ from, to: tx.to, data: tx.data, value: tx.value || 0n }, blockTag); return ''; }
    catch (e) { return decodeErr(e); }
  }
  async function quoteTx(provider, from, tx, chainId) {
    let gas, fee;
    try { [gas, fee] = await Promise.all([provider.estimateGas({ from, ...tx }), provider.getFeeData()]); }
    catch (e) { return { ok: false, error: '预估失败（交易会回滚）：' + decodeErr(e) }; }
    const gasLimit = gasPad(gas);
    const gp = feeUnit(fee, chainId);
    if (!gp || gp === 0n) return { ok: false, error: '读不到当前网络 gas 价格' };
    return { ok: true, gas, gasLimit, gasPrice: gp, gasCost: gasLimit * gp, fee };
  }
  async function sendOrSim(ctx, tx, label, _opts = {}) {
    const { wallet, mode } = ctx;
    const provider = wallet.provider;
    // 只用于页面显示进度（ctx.onPhase 可选）；出错也不影响发送
    const phase = t => { try { if (typeof ctx.onPhase === 'function') ctx.onPhase(t, label); } catch {} };
    phase('估算 gas…');
    const value = BigInt(tx.value || 0n);
    let q, bal;
    try { [q, bal] = await Promise.all([quoteTx(provider, wallet.address, tx, ctx.chainId), provider.getBalance(wallet.address)]); }
    catch (e) { return { status: mode === 'sim' ? 'sim-fail' : 'fail', detail: '读取 BNB 余额失败：' + decodeErr(e) }; }
    if (!q.ok) return { status: mode === 'sim' ? 'sim-fail' : 'fail', detail: q.error };
    // 模拟时，前面的「入金」并没有真的转过来：按调用方给的「入金后余额」计算（只影响模拟，真实执行照常查链上余额）
    if (mode === 'sim' && typeof ctx.simMinBal === 'bigint' && ctx.simMinBal > bal) bal = ctx.simMinBal;
    if (bal < value + q.gasCost) {
      return { status: mode === 'sim' ? 'sim-fail' : 'fail', insufficient: true,
        detail: `发送方 BNB 不足：有 ${ethers.formatEther(bal)}，本笔需要转出 ${ethers.formatEther(value)} + gas ${ethers.formatEther(q.gasCost)}（limit ${q.gasLimit} × ${ethers.formatUnits(q.gasPrice, 'gwei')} gwei）` };
    }
    const feeNote = `预估 gas ${q.gas}（上限 ${q.gasLimit}），当前 ${ethers.formatUnits(q.gasPrice, 'gwei')} gwei`;
    if (mode === 'sim') return { status: 'ok', detail: '模拟通过，' + feeNote };
    if (mode !== 'real') throw new Error('未知模式');
    let nonce;
    phase('读取 nonce…');
    try { nonce = typeof ctx.nextNonce === 'function' ? await ctx.nextNonce() : await provider.getTransactionCount(wallet.address, 'pending'); }
    catch (e) { return { status: 'fail', detail: '读取 nonce 失败：' + decodeErr(e) }; }
    const req = { ...tx, nonce, gasLimit: q.gasLimit, chainId: ctx.chainId };
    if (q.fee.maxFeePerGas && ctx.chainId !== 56) {
      req.maxFeePerGas = q.fee.maxFeePerGas;
      req.maxPriorityFeePerGas = q.fee.maxPriorityFeePerGas ?? q.fee.maxFeePerGas;
    } else req.gasPrice = q.gasPrice;
    let sent;
    phase('签名并广播…');
    try { sent = await wallet.sendTransaction(req); }
    catch (e) { return { status: 'fail', detail: '广播失败：' + decodeErr(e) }; }
    log(`[${wallet.address}] ${label} 已广播 ${sent.hash}`);
    if (ctx.scope) ctx.scope.lastTx = sent.hash;
    let rc = null;
    phase('已广播，等待上链确认…');
    try { rc = await sent.wait(1, 180000); }
    catch (e) { phase('还没确认，继续查询回执…'); rc = await pollReceipt(provider, sent.hash, 60000); }
    if (!rc) return { status: 'fail', pending: true, tx: sent.hash, detail: `等待确认超时（已广播，可能仍在打包，请先到区块浏览器核对，勿立刻重发）：${sent.hash}` };
    if (rc.status !== 1) {
      const why = await revertReason(provider, wallet.address, tx, rc.blockNumber);
      return { status: 'fail', tx: sent.hash, detail: '链上执行失败（已回滚）' + (why ? '：' + why : '') };
    }
    return { status: 'ok', tx: sent.hash, detail: `已确认 区块 ${rc.blockNumber} · ${feeNote}` };
  }

  // ---------- 流水线发送（同一钱包多笔依赖交易，如绑定→授权→认购）----------
  // 按 nonce 递增连续广播、不逐笔等确认，广播完集中并行查回执（1 秒一轮）。
  // 后一笔依赖前一笔上链状态（如认购依赖绑定+授权），广播前 estimateGas 会回滚，
  // 所以每笔必须由调用方给固定 gasLimit 上限（实际消耗以回执为准，多余不扣）。
  // items: [{tx:{to,data,value}, label, gasLimit, key?, onHash?(hash)}]
  // 返回与 items 等长的结果数组 [{status:'ok'|'fail', tx?, detail, pending?, notSent?}]。
  // 广播失败同 nonce 重发一次；仍失败则停下后续广播（防 nonce 空洞），已广播的照常查回执。
  async function sendPipeline(ctx, items) {
    const { wallet } = ctx;
    const provider = wallet.provider;
    const phase = t => { try { if (typeof ctx.onPhase === 'function') ctx.onPhase(t); } catch {} };
    const results = items.map(it => ({ status: 'fail', detail: '未执行', key: it.key, label: it.label }));
    if (!items.length) return results;
    phase('一次性查 gas 价 / 余额 / nonce…');
    let fee, bal, startNonce = null;
    try {
      const useLocalNonce = typeof ctx.nextNonce !== 'function';
      [fee, bal, startNonce] = await Promise.all([
        provider.getFeeData(),
        provider.getBalance(wallet.address),
        useLocalNonce ? provider.getTransactionCount(wallet.address, 'pending') : null
      ]);
    } catch (e) {
      results.forEach(r => { r.detail = '发送前读取失败，未广播任何一笔：' + decodeErr(e); });
      return results;
    }
    const gp = feeUnit(fee, ctx.chainId);
    if (!gp || gp === 0n) { results.forEach(r => { r.detail = '读不到当前网络 gas 价格，未广播任何一笔'; }); return results; }
    const need = items.reduce((s, it) => s + BigInt(it.tx.value || 0n) + BigInt(it.gasLimit) * gp, 0n);
    if (bal < need) {
      results.forEach(r => { r.insufficient = true; r.detail = `发送方 BNB 不足：有 ${ethers.formatEther(bal)}，${items.length} 笔合计上限需要 ${ethers.formatEther(need)}（固定 gas 上限 × ${ethers.formatUnits(gp, 'gwei')} gwei，实际消耗会少于上限），未广播任何一笔`; });
      return results;
    }
    const sent = [];   // {i, hash, nonce}
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      let nonce;
      try { nonce = typeof ctx.nextNonce === 'function' ? await ctx.nextNonce() : startNonce++; }
      catch (e) { results[i].detail = '读取 nonce 失败，已停下后续广播：' + decodeErr(e); break; }
      const req = { ...it.tx, nonce, gasLimit: BigInt(it.gasLimit), chainId: ctx.chainId };
      if (fee.maxFeePerGas && ctx.chainId !== 56) {
        req.maxFeePerGas = fee.maxFeePerGas;
        req.maxPriorityFeePerGas = fee.maxPriorityFeePerGas ?? fee.maxFeePerGas;
      } else req.gasPrice = gp;
      phase(`连续广播 ${i + 1}/${items.length}：${it.label}…`);
      let hash = null, lastErr = null;
      for (let attempt = 0; attempt < 2 && !hash; attempt++) {
        try { hash = (await wallet.sendTransaction(req)).hash; } catch (e) { lastErr = e; }
      }
      if (!hash) {
        results[i].detail = `广播失败（同 nonce ${nonce} 重发仍失败，已停下后续广播）：` + decodeErr(lastErr);
        for (let j = i + 1; j < items.length; j++) { results[j].notSent = true; results[j].detail = '前面广播失败后已停止，未广播'; }
        break;
      }
      sent.push({ i, hash, nonce });
      results[i].tx = hash;
      if (ctx.scope) ctx.scope.lastTx = hash;
      try { if (typeof it.onHash === 'function') it.onHash(hash); } catch {}
      log(`[${wallet.address}] ${it.label} 已广播 ${hash}（nonce ${nonce}，流水线 ${i + 1}/${items.length}）`);
    }
    if (sent.length) {
      phase(`已广播 ${sent.length} 笔，集中查回执…`);
      const pending = new Map(sent.map(s => [s.hash, s]));
      const end = Date.now() + 180000;
      while (pending.size && Date.now() < end) {
        await Promise.all([...pending.values()].map(async s => {
          let rc = null;
          try { rc = await provider.getTransactionReceipt(s.hash); } catch {}
          if (!rc) return;
          pending.delete(s.hash);
          const it = items[s.i];
          if (rc.status === 1) {
            results[s.i] = { status: 'ok', tx: s.hash, key: it.key, label: it.label,
              detail: `已确认 区块 ${rc.blockNumber} · 实际 gas ${rc.gasUsed}（上限 ${it.gasLimit}）· ${ethers.formatUnits(gp, 'gwei')} gwei` };
          } else {
            const why = await revertReason(provider, wallet.address, it.tx, rc.blockNumber);
            results[s.i] = { status: 'fail', tx: s.hash, key: it.key, label: it.label,
              detail: '链上执行失败（已回滚）' + (why ? '：' + why : '') };
          }
        }));
        if (pending.size) await sleep(1000);
      }
      for (const s of pending.values()) {
        results[s.i] = { status: 'fail', pending: true, tx: s.hash, key: items[s.i].key, label: items[s.i].label,
          detail: `等待确认超时（已广播，可能仍在打包，请先到区块浏览器核对，勿立刻重发）：${s.hash}` };
      }
    }
    return results;
  }

  async function buildSweepPlans({ provider, master, children, tokens, chainId }) {
    const fee = await provider.getFeeData();
    const gp = feeUnit(fee, chainId);
    if (!gp || gp === 0n) throw new Error('读不到 gas 价格');
    const plans = [];
    for (const addr of children) {
      const native = await provider.getBalance(addr);
      const tokenPart = [];
      for (const tok of tokens) {
        const raw = await provider.call({ to: tok.address, data: ERC20.encodeFunctionData('balanceOf', [addr]) });
        const amount = BigInt(raw || '0x0');
        if (amount === 0n) continue;
        let gasEst;
        try { gasEst = await provider.estimateGas({ from: addr, to: tok.address, data: ERC20.encodeFunctionData('transfer', [master, amount]) }); }
        catch { gasEst = 65000n; }
        tokenPart.push({ symbol: tok.symbol, address: tok.address, decimals: tok.decimals, amount, gasEst });
      }
      let nativeGasEst = 21000n;
      try { if (native > 0n) nativeGasEst = await provider.estimateGas({ from: addr, to: master, value: native > 1n ? 1n : native }); }
      catch { nativeGasEst = 21000n; }
      plans.push({ address: addr, native, ...planChildSweep({ native, tokens: tokenPart, gasPrice: gp, nativeGasEst }) });
    }
    return { gasPrice: gp, fee, plans };
  }

  async function apiCall(ctx, spec) {
    const headers = Object.assign({}, spec.headers || {});
    if (spec.auth) {
      if (!ctx.auth?.token) throw new Error('该钱包尚未登录 Dapp（没有 token）');
      headers[ctx.auth.header || 'Authorization'] = (ctx.auth.prefix ?? 'Bearer ') + ctx.auth.token;
    }
    return io.apiFetch({ url: spec.url, method: spec.method || 'GET', headers, body: spec.body });
  }

  // ---------- 步骤执行 ----------
  async function runSteps(steps, ctx) {
    const results = [];
    const { wallet, scope } = ctx;
    const provider = wallet.provider;
    // 流水线模式（ctx.pipeline，真实模式）：call/approve 步骤先排队，读/检查步骤照常先行，
    // 全部排完后按 nonce 连续广播、集中查回执（绑定→授权→认购 3 次等确认变 1 次）。
    // 只适用于读/检查不依赖前面写步骤结果的动作（如认购）；模拟模式不排队，行为不变。
    const pipe = ctx.mode === 'real' && !!ctx.pipeline;
    const queue = [];   // {r, tx, label, gasLimit, extra, warn}
    const flushPipe = async () => {
      if (!queue.length) return;
      const items = queue.splice(0);
      const res = await sendPipeline(ctx, items);
      items.forEach((q, i) => {
        Object.assign(q.r, res[i]);
        if (q.extra) q.r.detail += q.extra;
        if (q.warn && q.r.status === 'ok') q.r.status = 'warn';
      });
    };
    const dropPipe = why => { for (const q of queue.splice(0)) { q.r.status = 'skip'; q.r.detail = why; } };
    for (const raw of steps || []) {
      const label = raw.label || raw.type;
      const r = { label, status: 'ok', detail: '' };
      try {
        if (raw.skipIf && cond(raw.skipIf, scope)) { r.status = 'skip'; r.detail = '条件满足，跳过'; results.push(r); continue; }
        const s = raw.type === 'api' ? raw : tpl({ ...raw, skipIf: undefined, failIf: undefined }, scope);
        if (s.type === 'check') {
          if (raw.failIf && cond(raw.failIf, scope)) { r.status = raw.warnOnly ? 'warn' : 'fail'; r.detail = s.message || '检查未通过'; }
          else r.detail = '通过';
        } else if (s.type === 'read') {
          const { iface, fn } = frag(s.abi);
          const args = (s.args || []).map((a, i) => convertArg(a, fn.inputs[i]));
          const data = iface.encodeFunctionData(fn, args);
          // 静态读缓存（getConfig/price/subscribeOpen 等与钱包无关）：同批次只查一次
          const cacheable = ctx.readCache && !data.toLowerCase().includes(wallet.address.slice(2).toLowerCase());
          const ck = s.to.toLowerCase() + ':' + data;
          let ret;
          if (cacheable && ctx.readCache.has(ck)) ret = ctx.readCache.get(ck);
          else { ret = await provider.call({ to: s.to, from: wallet.address, data }); if (cacheable) ctx.readCache.set(ck, ret); }
          const dec = iface.decodeFunctionResult(fn, ret);
          let val = s.pick !== undefined && s.pick !== '' ? dec[Number(s.pick)] : (dec.length === 1 ? dec[0] : dec);
          val = norm(val);
          if (s.saveAs) scope[s.saveAs] = val;
          r.detail = `= ${typeof val === 'object' ? JSON.stringify(val) : val}`;
        } else if (s.type === 'call') {
          const { iface, fn } = frag(s.abi);
          const args = (s.args || []).map((a, i) => convertArg(a, fn.inputs[i]));
          const data = iface.encodeFunctionData(fn, args);
          const value = s.valueWei ? BigInt(s.valueWei) : ethers.parseEther(String(s.value || '0'));
          if (pipe) queue.push({ r, tx: { to: s.to, data, value }, label, gasLimit: BigInt(s.gasLimit || 600000) });
          else Object.assign(r, await sendOrSim(ctx, { to: s.to, data, value }, label));
          if (ctx.mode === 'sim' && r.status === 'ok') ctx.simNote = '注意：模拟时前面的链上步骤（如绑定、授权）并没有真正执行，所以依赖它们的后续步骤显示回滚（bind / allowance 等）属于预期。';
        } else if (s.type === 'approve') {
          const tok = s.token, sp = s.spender;
          let need;
          if (s.amountWei !== undefined && s.amountWei !== '') need = BigInt(s.amountWei);
          else { const m = await tokenMeta(provider, tok); need = ethers.parseUnits(String(s.amount), m.decimals); }
          const [al, bal] = await Promise.all([
            provider.call({ to: tok, data: ERC20.encodeFunctionData('allowance', [wallet.address, sp]) }).then(BigInt),
            provider.call({ to: tok, data: ERC20.encodeFunctionData('balanceOf', [wallet.address]) }).then(BigInt)
          ]);
          const balNote = bal < need ? `（⚠ 余额不足：有 ${bal}，需要 ${need}）` : '';
          if (al >= need) { r.status = 'skip'; r.detail = `授权已足够 (${al} ≥ ${need})${balNote}`; }
          else {
            const amt = s.max ? ethers.MaxUint256 : need;
            if (pipe) queue.push({ r, tx: { to: tok, data: ERC20.encodeFunctionData('approve', [sp, amt]), value: 0n }, label, gasLimit: BigInt(s.gasLimit || 120000), extra: ` 授权 ${amt === ethers.MaxUint256 ? '无限' : amt} 给 ${sp}${balNote}`, warn: bal < need });
            else {
              Object.assign(r, await sendOrSim(ctx, { to: tok, data: ERC20.encodeFunctionData('approve', [sp, amt]), value: 0n }, label));
              r.detail += ` 授权 ${amt === ethers.MaxUint256 ? '无限' : amt} 给 ${sp}${balNote}`;
            }
            if (ctx.mode === 'sim' && r.status === 'ok') ctx.simNote = '注意：模拟时前面的链上步骤（如绑定、授权）并没有真正执行，所以依赖它们的后续步骤显示回滚（bind / allowance 等）属于预期。';
          }
          if (bal < need && r.status !== 'fail') r.status = r.status === 'skip' ? 'skip' : 'warn';
        } else if (s.type === 'api') {
          await flushPipe();   // API 可能要用 {lastTx}，先把排队的交易广播并确认
          const spec = tpl({ url: raw.url, method: raw.method, headers: raw.headers, body: raw.body, auth: raw.auth }, scope);
          const m = (spec.method || 'GET').toUpperCase();
          if (ctx.mode === 'sim' && m !== 'GET' && !raw.sendInSim) { r.status = 'skip'; r.detail = `模拟模式不发送写入型 API：${m} ${spec.url} ${spec.body ? JSON.stringify(spec.body).slice(0, 200) : ''}`; }
          else {
            const resp = await apiCall(ctx, spec);
            const val = raw.path ? getPath(resp.json, raw.path) : (resp.json ?? resp.text);
            if (raw.saveAs) scope[raw.saveAs] = val;
            r.detail = `HTTP ${resp.status} ${JSON.stringify(resp.json ?? resp.text ?? '').slice(0, 300)}`;
            if (!resp.ok) r.status = raw.optional ? 'warn' : 'fail';
          }
        } else if (s.type === 'wait') {
          await flushPipe();
          if (ctx.mode === 'real') await new Promise(res => setTimeout(res, Number(s.ms || 1000)));
          r.status = ctx.mode === 'real' ? 'ok' : 'skip'; r.detail = `等待 ${s.ms}ms`;
        } else throw new Error('未知步骤类型 ' + s.type);
      } catch (e) {
        r.status = raw.optional ? 'warn' : 'fail'; r.detail = decodeErr(e);
      }
      results.push(r);
      // 真实模式：失败即停止；模拟模式：链上步骤失败继续，以便看到完整流程，但检查失败停止
      // 流水线排队中的交易还没广播：检查/读取失败就整批不发，避免半截注册
      if (r.status === 'fail') { dropPipe('前置检查未通过，未广播'); break; }
    }
    await flushPipe();
    return results;
  }

  // ---------- 登录 ----------
  function siweMessage(o) {
    return `${o.domain} wants you to sign in with your Ethereum account:\n${o.address}\n\n${o.statement || ''}\n\nURI: ${o.uri}\nVersion: ${o.version || '1'}\nChain ID: ${o.chainId}\nNonce: ${o.nonce}\nIssued At: ${new Date().toISOString()}`;
  }
  async function login(dapp, ctx) {
    const L = dapp.login || { type: 'none' };
    const steps = [];
    if (L.type === 'none') return { ok: true, steps: [{ label: '无需登录', status: 'skip', detail: '' }] };
    if (L.preSteps?.length) {
      const pre = await runSteps(L.preSteps, ctx); steps.push(...pre);
      if (pre.some(x => x.status === 'fail')) return { ok: false, steps };
    }
    const scope = ctx.scope;
    try {
      if (L.nonce) {
        const ns = tpl(L.nonce, scope);
        const resp = await io.apiFetch({ url: ns.url, method: ns.method || 'GET', headers: ns.headers, body: ns.body });
        scope.nonce = getPath(resp.json, ns.path || 'nonce') ?? resp.text;
        if (!scope.nonce) throw new Error('没拿到 nonce：HTTP ' + resp.status);
        steps.push({ label: '获取 nonce', status: 'ok', detail: String(scope.nonce) });
      }
      let message;
      if (L.type === 'siwe') message = siweMessage({ ...tpl(L.siwe, scope), address: ctx.wallet.address, chainId: ctx.chainId, nonce: scope.nonce });
      else message = tpl(L.messageTemplate, scope);
      scope.message = message;
      scope.signature = await ctx.wallet.signMessage(message);
      steps.push({ label: '本地签名', status: 'ok', detail: message.replace(/\n/g, ' ⏎ ').slice(0, 160) });
      if (ctx.loginDryRun) { steps.push({ label: '登录请求（未发送）', status: 'skip', detail: JSON.stringify(tpl(L.request, scope)).slice(0, 300) }); return { ok: true, steps, dry: true }; }
      const rq = tpl(L.request, scope);
      const resp = await io.apiFetch({ url: rq.url, method: rq.method || 'POST', headers: rq.headers, body: rq.body });
      const token = getPath(resp.json, L.tokenPath || 'token');
      if (!resp.ok || !token) { steps.push({ label: '登录接口', status: 'fail', detail: `HTTP ${resp.status} ${JSON.stringify(resp.json ?? resp.text).slice(0, 200)}` }); return { ok: false, steps }; }
      ctx.auth = { token, header: L.tokenHeader || 'Authorization', prefix: L.tokenPrefix ?? 'Bearer ' };
      scope.token = token;
      steps.push({ label: '登录接口', status: 'ok', detail: `拿到 token ${String(token).slice(0, 12)}…` });
      if (L.postSteps?.length) steps.push(...await runSteps(L.postSteps, ctx));
      return { ok: true, steps, auth: ctx.auth };
    } catch (e) {
      steps.push({ label: '登录', status: 'fail', detail: decodeErr(e) });
      return { ok: false, steps };
    }
  }

  return { ERC20, MC, tpl, getPath, cond, fmtDateTz, frag, convertArg, decodeErr, makeProvider, tokenMeta, batchCalls, balances, quoteTx, sendOrSim, sendPipeline, runSteps, login, siweMessage, buildSweepPlans, gasPad, feeUnit, planChildSweep };
}
