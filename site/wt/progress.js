// 进度面板 + 「状态更新时不跳回顶部」。只管显示，不碰任何签名 / 发送逻辑。
//
// 用法：
//   const pg = createProgress(document.getElementById('xxx'));   // 面板插在这个元素前面
//   pg.start(总数, '模拟中' | '真实转账中' …);   // 结束时标题里的「中」换成「结束」
//   pg.at(第几个(从1开始), '当前在做什么');  pg.phase('等待上链确认…');  pg.phase('按计划时间等待，还剩 03:20', { noTimer: true });
//   pg.count({ ok, fail, skip, warn });       pg.end('结束说明', 'ok' | 'err');
//   pg.render(表格元素, () => { 表格.innerHTML = … });   // 重画表格时保留滚动位置 / 跟随当前行
//
// 跟随规则：默认跟随「当前行」（带 class="cur" 的那一行）；你一用手指 / 滚轮翻表格，就停止跟随，
// 位置保持不动；点「回到当前行」再恢复跟随。

const fmtDur = ms => { const s = Math.max(0, Math.floor(ms / 1000)); const m = Math.floor(s / 60); const h = Math.floor(m / 60); const p = n => String(n).padStart(2, '0'); return h ? `${h}:${p(m % 60)}:${p(s % 60)}` : `${p(m)}:${p(s % 60)}`; };

function boxesOf(el) {
  const out = [];
  const up = el.closest && el.closest('.tablewrap'); if (up) out.push(up);
  if (el.querySelectorAll) out.push(...el.querySelectorAll('.tablewrap'));
  return out;
}

/** 重画 el 里的内容，保持里面（以及外层）滚动框的位置不变。follow=true 时把当前行（tr.cur）滚到可见。 */
export function keepScroll(el, fn, follow = false) {
  if (!el) return fn();
  const before = boxesOf(el).map(b => [b.scrollTop, b.scrollLeft]);
  const r = fn();
  const after = boxesOf(el);
  after.forEach((b, i) => { if (before[i]) { b.scrollTop = before[i][0]; b.scrollLeft = before[i][1]; } });
  if (follow) {
    for (const b of after) {
      const cur = b.querySelector('tr.cur'); if (!cur) continue;
      const head = b.querySelector('tr'); const hh = head && head !== cur ? head.offsetHeight : 0;
      const top = cur.getBoundingClientRect().top - b.getBoundingClientRect().top + b.scrollTop, bot = top + cur.offsetHeight;
      if (top - hh < b.scrollTop || bot > b.scrollTop + b.clientHeight) b.scrollTop = Math.max(0, top - hh - Math.round(b.clientHeight / 3));
    }
  }
  return r;
}

export function createProgress(anchor) {
  const host = document.createElement('div');
  host.className = 'prog'; host.hidden = true;
  host.innerHTML = `<div class="prog-top"><b class="prog-title"></b> <span class="prog-cnt"></span> <span class="prog-time muted"></span></div>
    <div class="prog-bar"><i></i></div>
    <div class="prog-now"></div>
    <div class="prog-phase muted"></div>
    <div class="prog-follow" hidden><button type="button">回到当前行</button> <span class="muted">你在翻表格，已暂停自动跟随</span></div>`;
  if (anchor && anchor.parentNode) anchor.parentNode.insertBefore(host, anchor);
  const q = s => host.querySelector(s);
  const card = (anchor && anchor.closest && anchor.closest('.card')) || host.parentNode;
  const st = { total: 0, i: 0, ok: 0, fail: 0, skip: 0, warn: 0, t0: 0, ph0: 0, ph: '', phNoT: false, running: false, follow: true, title: '' };
  let timer = null; let lastEl = null;

  // 用户手动翻表格 → 停止跟随
  const manual = e => { if (!st.running) return; const t = e.target; if (t && t.closest && t.closest('.tablewrap')) { st.follow = false; q('.prog-follow').hidden = false; } };
  if (card) { card.addEventListener('wheel', manual, { passive: true }); card.addEventListener('touchmove', manual, { passive: true }); }
  q('.prog-follow button').onclick = () => { st.follow = true; q('.prog-follow').hidden = true; if (lastEl) keepScroll(lastEl, () => {}, true); };

  function paint() {
    const now = Date.now();
    q('.prog-title').textContent = st.title;
    const parts = [];
    if (st.total) parts.push(`第 ${Math.min(st.i, st.total)} / ${st.total} 个`); else if (st.i) parts.push(`第 ${st.i} 个`);
    parts.push(`成功 ${st.ok}`); if (st.warn) parts.push(`有提醒 ${st.warn}`); parts.push(`失败 ${st.fail}`); if (st.skip) parts.push(`跳过 ${st.skip}`);
    q('.prog-cnt').textContent = '· ' + parts.join(' · ');
    q('.prog-time').textContent = st.t0 ? `· 用时 ${fmtDur((st.running ? now : st.tEnd) - st.t0)}` : '';
    const doneN = st.ok + st.fail + st.skip + st.warn;
    const pct = st.total ? Math.min(100, Math.round(doneN / st.total * 100)) : (st.running ? 0 : 100);
    q('.prog-bar i').style.width = pct + '%';
    const phEl = q('.prog-phase');
    if (st.running && st.ph) phEl.textContent = st.phNoT ? st.ph : `${st.ph}（${fmtDur(now - st.ph0)}）`;
    else if (!st.running) phEl.textContent = '';
  }
  function tickOn() { if (!timer) timer = setInterval(paint, 1000); }
  function tickOff() { if (timer) { clearInterval(timer); timer = null; } }

  const api = {
    start(total, title) {
      Object.assign(st, { total: total || 0, i: 0, ok: 0, fail: 0, skip: 0, warn: 0, t0: Date.now(), tEnd: 0, ph: '准备中…', ph0: Date.now(), phNoT: false, running: true, follow: true, title: (title || '进行中') });
      host.hidden = false; host.className = 'prog run'; q('.prog-now').textContent = ''; q('.prog-follow').hidden = true;
      paint(); tickOn();
    },
    at(i, text) { st.i = i; q('.prog-now').textContent = text ? '当前：' + text : ''; st.ph = ''; paint(); },
    phase(text, opt) { if (!st.running) return; st.ph = text || ''; st.ph0 = Date.now(); st.phNoT = !!(opt && opt.noTimer); paint(); },
    count(c) { Object.assign(st, c); paint(); },
    end(text, cls) {
      st.running = false; st.tEnd = Date.now(); tickOff();
      host.className = 'prog ' + (cls === 'err' ? 'bad' : 'good');
      st.title = st.title.replace(/中$/, '') + '结束';
      q('.prog-now').textContent = text || ''; q('.prog-follow').hidden = true; paint();
    },
    /** 重画表格：保持滚动位置；跟随模式下把当前行滚到可见 */
    render(el, fn) { lastEl = el; return keepScroll(el, fn, st.running && st.follow); },
    get following() { return st.running && st.follow; }
  };
  return api;
}
