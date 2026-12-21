import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as ethers from '../../site/wt/vendor/ethers.min.js';
import { createEngine, MULTICALL3 } from '../../site/wt/engine.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(__dirname, '../..');
const E = createEngine(ethers, {});

const sha256_8 = rel => crypto.createHash('sha256').update(fs.readFileSync(path.join(ROOT, rel))).digest('hex').slice(0, 8);
const sha384_b64 = rel => crypto.createHash('sha384').update(fs.readFileSync(path.join(ROOT, rel))).digest('base64');

test('E.batchCalls：空数组直接返回空数组', async () => {
  const res = await E.batchCalls({ call: async () => { throw new Error('should not call'); } }, []);
  assert.deepEqual(res, []);
});

test('E.batchCalls：Multicall3 分批聚合与解码', async () => {
  const seenChunks = [];
  const provider = {
    call: async ({ to, data }) => {
      assert.equal(to, MULTICALL3);
      const [calls] = E.MC.decodeFunctionData('aggregate3', data);
      seenChunks.push(calls.length);
      const ret = calls.map((c, idx) => ({
        success: c.callData !== '0xdead',
        returnData: c.callData !== '0xdead'
          ? '0x' + BigInt(idx + 1).toString(16).padStart(64, '0')
          : '0x',
      }));
      return E.MC.encodeFunctionResult('aggregate3', [ret]);
    },
  };
  const target = '0x1111111111111111111111111111111111111111';
  const res = await E.batchCalls(provider, [
    { target, callData: '0x01' },
    { target, callData: '0xdead' },
    { target, callData: '0x03' },
  ], 2);
  assert.deepEqual(seenChunks, [2, 1]);
  assert.equal(res.length, 3);
  assert.equal(res[0].success, true);
  assert.equal(BigInt(res[0].returnData), 1n);
  assert.equal(res[1].success, false);
  assert.equal(res[1].returnData, '0x');
  assert.equal(res[2].success, true);
  assert.equal(BigInt(res[2].returnData), 1n);
});

test('E.batchCalls：Multicall3 失败时自动回退为直连 provider.call（10/批）', async () => {
  const target = '0x2222222222222222222222222222222222222222';
  let directCalls = 0;
  const provider = {
    call: async ({ to, data }) => {
      if (to === MULTICALL3) throw new Error('multicall disabled');
      directCalls++;
      if (data === '0xbad0') throw new Error('revert');
      return '0x' + '0'.repeat(63) + '1';
    },
  };
  const calls = Array.from({ length: 12 }, (_, i) => ({
    target,
    callData: i === 5 ? '0xbad0' : '0x01',
    allowFailure: true,
  }));
  const res = await E.batchCalls(provider, calls, 250);
  assert.equal(directCalls, 12);
  assert.equal(res.length, 12);
  assert.equal(res[5].success, false);
  assert.equal(res[5].returnData, '0x');
  assert.equal(res[0].success, true);
  assert.equal(BigInt(res[0].returnData), 1n);

  await assert.rejects(
    () => E.batchCalls(provider, [{ target, callData: '0xbad0', allowFailure: false }], 250),
    /revert/,
  );
});

test('E.sendPipeline：feeData、balance、pending nonce 并行读取', async () => {
  const addr = '0x1111111111111111111111111111111111111111';
  const started = [];
  let releaseAll;
  const gate = new Promise(r => { releaseAll = r; });
  const provider = {
    getFeeData: () => { started.push('fee'); if (started.length === 3) releaseAll(); return gate.then(() => ({ gasPrice: 100000000n })); },
    getBalance: () => { started.push('bal'); if (started.length === 3) releaseAll(); return gate.then(() => 10n ** 18n); },
    getTransactionCount: () => { started.push('nonce'); if (started.length === 3) releaseAll(); return gate.then(() => 42); },
    getTransactionReceipt: async () => ({ status: 1, blockNumber: 100, gasUsed: 21000n }),
  };
  const wallet = {
    address: addr,
    provider,
    sendTransaction: async req => ({ hash: 'h' + req.nonce }),
  };
  const res = await Promise.race([
    E.sendPipeline({ wallet, mode: 'real', chainId: 56, scope: {} }, [{ tx: { to: addr, value: 0n }, label: 't', gasLimit: 21000n }]),
    new Promise((_, rej) => setTimeout(() => rej(new Error('not parallel: ' + started.join(','))), 500)),
  ]);
  assert.deepEqual(started.sort(), ['bal', 'fee', 'nonce']);
  assert.equal(res[0].status, 'ok');
  assert.equal(res[0].tx, 'h42');
});

test('presets.json：BSC 免费节点重排且全部在 CSP 白名单中，bind/chainBind 带固定 gasLimit', () => {
  const presets = JSON.parse(fs.readFileSync(path.join(ROOT, 'site/wt/presets.json'), 'utf8'));
  const headers = fs.readFileSync(path.join(ROOT, 'site/_headers'), 'utf8');
  assert.equal(presets.chains.bsc.rpc, 'https://bsc-rpc.publicnode.com');
  assert.deepEqual(presets.chains.bsc.rpcBackup, [
    'https://bsc-dataseed.binance.org',
    'https://1rpc.io/bnb',
    'https://bsc.drpc.org',
  ]);
  const allBsc = [presets.chains.bsc.rpc, ...presets.chains.bsc.rpcBackup];
  const walletBlock = headers.match(/\n\/wallet\n([\s\S]*?)(?:\n\/|$)/);
  assert.ok(walletBlock, 'CSP /wallet block missing');
  const cspMatch = walletBlock[1].match(/connect-src\s+([^;]+);/);
  assert.ok(cspMatch, 'CSP connect-src missing in /wallet');
  const connectSrc = cspMatch[1];
  for (const u of allBsc) {
    const origin = new URL(u).origin;
    assert.ok(connectSrc.includes(origin), `CSP missing origin: ${origin}`);
  }
  for (const id of ['tokenplus', 'tokenplus-old']) {
    const dapp = presets.dapps.find(d => d.id === id);
    assert.ok(dapp, `missing dapp ${id}`);
    for (const aid of ['bind', 'chainBind']) {
      const act = dapp.actions.find(a => a.id === aid);
      assert.ok(act, `missing action ${id}.${aid}`);
      const callStep = act.steps.find(s => s.type === 'call' && String(s.abi || '').includes('bind('));
      assert.equal(callStep.gasLimit, 250000, `${id}.${aid} should have gasLimit=250000`);
    }
  }
});

test('?v= 版本哈希与 SRI sha384 与磁盘文件完全一致', () => {
  const appJs = fs.readFileSync(path.join(ROOT, 'site/wt/app.js'), 'utf8');
  const walletHtml = fs.readFileSync(path.join(ROOT, 'site/wallet.html'), 'utf8');
  for (const [label, regex, rel] of [
    ['engine.js', /\.\/engine\.js\?v=([0-9a-f]{8})/, 'site/wt/engine.js'],
    ['bulk.js', /\.\/bulk\.js\?v=([0-9a-f]{8})/, 'site/wt/bulk.js'],
    ['presets.json', /\/wt\/presets\.json\?v=([0-9a-f]{8})/, 'site/wt/presets.json'],
  ]) {
    const m = appJs.match(regex);
    assert.ok(m, `app.js missing ?v= for ${label}`);
    assert.equal(m[1], sha256_8(rel), `app.js ?v= mismatch for ${label}`);
  }
  const wm = walletHtml.match(/src="\/wt\/app\.js\?v=([0-9a-f]{8})"\s+integrity="sha384-([^"]+)"/);
  assert.ok(wm, 'wallet.html missing app.js ?v= or SRI');
  assert.equal(wm[1], sha256_8('site/wt/app.js'), 'wallet.html app.js ?v= mismatch');
  assert.equal(wm[2], sha384_b64('site/wt/app.js'), 'wallet.html app.js SRI mismatch');
});

test('bulk.js / app.js 关键提速结构检查', async () => {
  const bulkMod = await import('../../site/wt/bulk.js');
  assert.equal(typeof bulkMod.createBulk, 'function');
  const bulkJs = fs.readFileSync(path.join(ROOT, 'site/wt/bulk.js'), 'utf8');
  const appJs = fs.readFileSync(path.join(ROOT, 'site/wt/app.js'), 'utf8');
  assert.ok(bulkJs.includes('E.batchCalls(p, calls, 250)'));
  assert.ok(bulkJs.includes('reg_fast'));
  assert.ok(bulkJs.includes('runAirdropPipeline(fundJobs'));
  assert.ok(bulkJs.includes('Array.from({ length: Math.min(6, pendingItems.length) }, worker)'));
  assert.ok(appJs.includes('pipeline: [\'subscribe\', \'chainBindSub\', \'bind\', \'chainBind\'].includes(a.id)'));
  assert.ok(appJs.includes('chainAct && chainPlan && chainPrefs && chainPrefs.same'));
  assert.ok(appJs.includes('E.balances(p, allAddrs, tokList)'));
  assert.ok(appJs.includes('tokGasLimit'));
  assert.ok(appJs.includes('runAirdropPipeline });'));
});
