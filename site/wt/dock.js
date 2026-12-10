(()=>{
const T=[["live","实盘"],["sim","模拟盘"],["night","夜盘"],["perp","合约模拟"],["pred","币价预测"],["wallet","钱包"]];
const I={live:'<path d="M13 2 4 14h7l-1 8 9-12h-7z"/>',sim:'<path d="M3 3v18h18"/><path d="m7 15 4-4 3 3 5-6"/>',night:'<path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/>',perp:'<path d="m21 16-4 4-4-4"/><path d="M17 20V4"/><path d="m3 8 4-4 4 4"/><path d="M7 4v16"/>',pred:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',wallet:'<path d="M20 7H5a2 2 0 0 1 0-4h13v4"/><path d="M3 5v14a2 2 0 0 0 2 2h15V7"/><circle cx="16.5" cy="14" r="1.2"/>'};
const d=document.getElementById("dock");
d.innerHTML=T.map(([k,n])=>`<a class="dtab${k==="wallet"?" on":""}" href="/" data-t="${k}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${I[k]}</svg>${n}</a>`).join("");
d.addEventListener("click",e=>{const a=e.target.closest(".dtab");if(!a)return;const k=a.dataset.t;if(k==="wallet"){e.preventDefault();return}
 try{const p=JSON.parse(localStorage.getItem("wxlh_pref")||"{}");p.tab=k;localStorage.setItem("wxlh_pref",JSON.stringify(p))}catch(_){}});
})();
