import {test} from 'node:test';
import assert from 'node:assert/strict';
import {runAirdropPipeline} from '../../site/wt/airdrop.js';

const items = n => Array.from({length:n},(_,i)=>({to:'0x'+String(i).padStart(40,'0')}));

test('连续广播不等确认：全部广播完才查回执，nonce 递增，哈希即时记录', async () => {
  const order=[]; const recorded=[];
  const res = await runAirdropPipeline(items(61), 100, {
    sleep: async()=>{},
    broadcast: async (it,nonce)=>{ order.push('b'+nonce); return {hash:'h'+nonce}; },
    record: (it,hash)=>{ recorded.push(hash); order.push('r'+hash); },
    getReceipt: async (hash)=>{ order.push('q'+hash); return {status:1,blockNumber:1}; },
  });
  assert.equal(res.confirmed,61); assert.equal(res.failed.length,0);
  assert.equal(recorded.length,61);
  // 第一笔回执查询发生在最后一笔广播之后
  assert.ok(order.indexOf('qh100') > order.indexOf('b160'));
  // 每笔记录紧跟广播
  assert.equal(order[0],'b100'); assert.equal(order[1],'rh100');
});

test('广播失败同 nonce 重发一次，成功后继续', async () => {
  let tries=0; const nonces=[];
  const res = await runAirdropPipeline(items(3), 7, {
    sleep: async()=>{},
    broadcast: async (it,nonce)=>{ nonces.push(nonce); if(nonce===8 && ++tries===1) throw new Error('rate limit'); return {hash:'h'+nonce}; },
    record: ()=>{}, getReceipt: async()=>({status:1,blockNumber:1}),
  });
  assert.deepEqual(nonces,[7,8,8,9]); assert.equal(res.confirmed,3);
});

test('广播两次失败停下：后续不广播，失败单独列出', async () => {
  const nonces=[];
  const res = await runAirdropPipeline(items(5), 0, {
    sleep: async()=>{},
    broadcast: async (it,nonce)=>{ nonces.push(nonce); if(nonce===1) throw new Error('reject'); return {hash:'h'+nonce}; },
    record: ()=>{}, getReceipt: async()=>({status:1,blockNumber:1}),
  });
  assert.deepEqual(nonces,[0,1,1]);
  assert.equal(res.failed.length,1); assert.equal(res.failed[0].phase,'broadcast');
  assert.equal(res.notSent.length,3); assert.equal(res.confirmed,1);
});

test('回执 status=0 记失败不重发，其余照常确认', async () => {
  const res = await runAirdropPipeline(items(3), 0, {
    sleep: async()=>{},
    broadcast: async (it,nonce)=>({hash:'h'+nonce}),
    record: ()=>{},
    getReceipt: async (hash)=>({status: hash==='h1'?0:1, blockNumber:1}),
  });
  assert.equal(res.confirmed,2); assert.equal(res.failed.length,1); assert.equal(res.failed[0].phase,'receipt');
});

test('回执轮询 1 秒间隔并行查，超时记 pending', async () => {
  let t=0; const sleeps=[]; let queries=0;
  const res = await runAirdropPipeline(items(2), 0, {
    pollMs:1000, maxWaitMs:3000, now:()=>t,
    sleep: async(ms)=>{ sleeps.push(ms); t+=ms; },
    broadcast: async (it,nonce)=>({hash:'h'+nonce}),
    record: ()=>{},
    getReceipt: async()=>{ queries++; return null; },
  });
  assert.equal(res.pending.length,2); assert.ok(sleeps.every(ms=>ms===1000));
  assert.ok(queries>=6);
});
