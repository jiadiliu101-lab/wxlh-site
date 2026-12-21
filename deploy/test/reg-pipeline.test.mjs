import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as ethers from '../../site/wt/vendor/ethers.min.js';
import { createEngine } from '../../site/wt/engine.js';

const E = createEngine(ethers, {});
const ADDR = '0x1111111111111111111111111111111111111111';

function fakeCtx({ bal = 10n ** 18n, receipts = {}, failBroadcast = null } = {}) {
  const order = [];
  const provider = {
    getFeeData: async () => ({ gasPrice: 100000000n }),
    getBalance: async () => bal,
    getTransactionCount: async () => 7,
    getTransactionReceipt: async (hash) => { order.push('q' + hash); return receipts[hash] ?? { status: 1, blockNumber: 99, gasUsed: 50000n }; },
    // allowance 返回 0（需要授权），balanceOf 返回足够余额
    call: async ({ data }) => '0x' + (data.startsWith('0x70a08231') ? (10n ** 18n).toString(16).padStart(64, '0') : '0'.repeat(64)),
  };
  const wallet = {
    address: ADDR, provider,
    sendTransaction: async (req) => {
      order.push('b' + req.nonce);
      if (failBroadcast && failBroadcast(req)) throw new Error('rate limit');
      return { hash: 'h' + req.nonce };
    },
  };
  return { ctx: { wallet, mode: 'real', chainId: 56, scope: {} }, order };
}
const items3 = () => [
  { tx: { to: ADDR, data: '0x01', value: 0n }, label: '绑定', key: 'bind', gasLimit: 200000n },
  { tx: { to: ADDR, data: '0x02', value: 0n }, label: '授权', key: 'approve', gasLimit: 100000n },
  { tx: { to: ADDR, data: '0x03', value: 0n }, label: '认购', key: 'sub', gasLimit: 400000n },
];

test('注册流水线：连续广播不等确认，nonce 递增，全部广播完才查回执', async () => {
  const { ctx, order } = fakeCtx();
  const res = await E.sendPipeline(ctx, items3());
  assert.deepEqual(res.map(r => r.status), ['ok', 'ok', 'ok']);
  assert.deepEqual(order.slice(0, 3), ['b7', 'b8', 'b9']);
  assert.ok(order.indexOf('qh7') > order.indexOf('b9'));
  assert.equal(ctx.scope.lastTx, 'h9');
});

test('广播失败同 nonce 重发一次，仍失败停下后续且已广播照常确认', async () => {
  let tries = 0;
  const { ctx, order } = fakeCtx({ failBroadcast: req => req.nonce === 8 && ++tries > 0 });
  const res = await E.sendPipeline(ctx, items3());
  assert.deepEqual(order.filter(x => x.startsWith('b')), ['b7', 'b8', 'b8']);
  assert.equal(res[0].status, 'ok');
  assert.equal(res[1].status, 'fail');
  assert.equal(res[2].notSent, true);
});

test('BNB 不足以付全部固定 gas 上限时一笔都不广播', async () => {
  const { ctx, order } = fakeCtx({ bal: 1000n });
  const res = await E.sendPipeline(ctx, items3());
  assert.equal(order.length, 0);
  assert.ok(res.every(r => r.status === 'fail' && r.insufficient));
});

test('回执 status=0 记失败，其余照常确认', async () => {
  const { ctx } = fakeCtx({ receipts: { h8: { status: 0, blockNumber: 99, gasUsed: 40000n } } });
  const res = await E.sendPipeline(ctx, items3());
  assert.deepEqual(res.map(r => r.status), ['ok', 'fail', 'ok']);
});

test('runSteps 流水线：读/检查先行，call+approve 排队后连续广播', async () => {
  const { ctx, order } = fakeCtx();
  ctx.pipeline = true;
  ctx.scope = { bound: 'false', inviter: ADDR, payWei: '1000' };
  const steps = [
    { type: 'call', label: '绑定推荐人 bind(inviter)', to: ADDR, abi: 'function bind(address)', args: ['{inviter}'], gasLimit: 200000 },
    { type: 'approve', label: '授权', token: ADDR, spender: ADDR, amountWei: '{payWei}', gasLimit: 100000 },
    { type: 'call', label: '认购 subscribe(tier)', to: ADDR, abi: 'function subscribe(uint8)', args: ['0'], gasLimit: 400000 },
  ];
  const res = await E.runSteps(steps, ctx);
  assert.deepEqual(res.map(r => r.status), ['ok', 'ok', 'ok']);
  assert.deepEqual(order.filter(x => x.startsWith('b')), ['b7', 'b8', 'b9']);
});

test('runSteps 流水线：检查失败时排队交易整批不广播', async () => {
  const { ctx, order } = fakeCtx();
  ctx.pipeline = true;
  ctx.scope = { inviter: ADDR, bought: 'true' };
  const steps = [
    { type: 'call', label: '绑定推荐人 bind(inviter)', to: ADDR, abi: 'function bind(address)', args: ['{inviter}'], gasLimit: 200000 },
    { type: 'check', label: '防重复认购', failIf: { var: 'bought', eq: 'true' }, message: '这一档已经认购过' },
  ];
  const res = await E.runSteps(steps, ctx);
  assert.equal(order.filter(x => x.startsWith('b')).length, 0);
  assert.equal(res[0].status, 'skip');
  assert.equal(res[1].status, 'fail');
});

test('FallbackProvider 外层轮询 1 秒（免费节点池）', () => {
  const p = E.makeProvider(['https://bsc-dataseed.binance.org', 'https://bsc-rpc.publicnode.com'], 56);
  assert.ok(p instanceof ethers.FallbackProvider);
  assert.equal(p.pollingInterval, 1000);
  assert.equal(p.providerConfigs[0].provider.pollingInterval, 1000);
});
