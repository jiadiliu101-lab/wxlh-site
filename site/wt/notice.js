// 提示兜底：有的内置浏览器会屏蔽 alert()，导致「请先填写…」这类提示看不见、按钮像没反应。
// 这里把每条 alert 同时显示成页面底部的提示条（8 秒后消失），再调用原来的 alert。
(function () {
  var orig = window.alert ? window.alert.bind(window) : null;
  function show(msg) {
    try {
      var box = document.getElementById('wtNotice');
      if (!box) {
        box = document.createElement('div'); box.id = 'wtNotice';
        box.style.cssText = 'position:fixed;left:50%;bottom:84px;transform:translateX(-50%);z-index:99999;max-width:92vw;display:flex;flex-direction:column;gap:6px;pointer-events:none';
        (document.body || document.documentElement).appendChild(box);
      }
      var el = document.createElement('div');
      el.textContent = String(msg);
      el.style.cssText = 'background:#3a1d1d;color:#ffd7d7;border:1px solid #a33;border-radius:8px;padding:10px 14px;font-size:14px;line-height:1.5;white-space:pre-wrap;box-shadow:0 4px 16px rgba(0,0,0,.4);pointer-events:auto';
      box.appendChild(el);
      setTimeout(function () { el.remove(); }, 8000);
    } catch (e) {}
  }
  window.alert = function (msg) { show(msg); if (orig) { try { orig(msg); } catch (e) {} } };
})();
