import {test} from 'node:test';
import assert from 'node:assert/strict';
import * as ethers from '../../site/wt/vendor/ethers.min.js';
import {createEngine} from '../../site/wt/engine.js';

const E = createEngine(ethers, {});

test('单个 RPC 仍是普通 JsonRpcProvider（行为不变）', () => {
  const p = E.makeProvider('https://bsc-dataseed.binance.org', 56);
  assert.ok(p instanceof ethers.JsonRpcProvider);
});

test('多个免费节点组成 FallbackProvider：按顺序优先级、quorum=1 不并行打全部', () => {
  const urls = ['https://bsc-dataseed.binance.org', 'https://bsc-rpc.publicnode.com', 'https://bsc.drpc.org', 'https://1rpc.io/bnb'];
  const p = E.makeProvider(urls, 56);
  assert.ok(p instanceof ethers.FallbackProvider);
  const cfgs = p.providerConfigs;
  assert.equal(cfgs.length, 4);
  assert.deepEqual(cfgs.map((c) => c.priority), [1, 2, 3, 4]);
  assert.equal(p.quorum, 1);
});

test('重复/空地址去重后只剩一个时不套 Fallback', () => {
  const p = E.makeProvider(['https://bsc-dataseed.binance.org', 'https://bsc-dataseed.binance.org', ''], 56);
  assert.ok(p instanceof ethers.JsonRpcProvider);
});
