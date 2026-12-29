export const demoHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Order Queue Service — Live Demo</title><style>
body{font-family:system-ui,-apple-system,Segoe UI,Roboto,sans-serif;background:#0b1220;color:#e6edf3;margin:0;padding:32px 18px}
.wrap{max-width:920px;margin:auto}h1{font-size:34px;margin:0 0 8px}.sub{color:#9fb3c8;line-height:1.6}
.card{background:#111a2e;border:1px solid #22314f;border-radius:16px;padding:20px;margin:18px 0}
button{background:#2563eb;color:#fff;border:0;border-radius:10px;padding:11px 16px;font-weight:650;cursor:pointer;margin:4px 6px 4px 0}
button.alt{background:#334155}button.danger{background:#b91c1c}code{background:#0f172a;padding:2px 6px;border-radius:6px}
.badge{display:inline-block;padding:3px 10px;border-radius:999px;font-size:12px;font-weight:700}
.queued{background:#334155}.processing{background:#b45309}.retrying{background:#a16207}.completed{background:#15803d}.dead_letter{background:#b91c1c}
.order{border-top:1px solid #22314f;padding:12px 0}.muted{color:#9fb3c8;font-size:14px}.grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:12px}
.stat{background:#0f172a;border-radius:12px;padding:14px}.stat b{font-size:24px;display:block}
</style></head><body><div class="wrap">
<h1>Order Queue Service</h1>
<p class="sub">Microservice-style order processing: API accepts the order instantly, a worker processes it from a queue with retries, exponential backoff and a dead-letter queue. Production driver is <b>BullMQ + Redis</b>; this free demo runs the same interface on an in-memory queue, so data resets on restart and the first load after idle can take ~50s.</p>
<div class="card"><h3>Try it live</h3>
<button onclick="submitOrder(0)">Submit normal order</button>
<button class="alt" onclick="submitOrder(2)">Submit order that fails twice, then succeeds</button>
<button class="danger" onclick="submitOrder(99)">Submit order that always fails (DLQ)</button>
<p class="muted">Watch status move: queued → processing → completed / retrying → dead_letter. Duplicate submissions with the same Idempotency-Key return the same order.</p></div>
<div class="card"><h3>Queue metrics</h3><div class="grid" id="metrics"></div></div>
<div class="card"><h3>Orders</h3><div id="orders" class="muted">Loading…</div></div>
<p class="muted">API: <code>POST /api/orders</code> · <code>GET /api/orders</code> · <code>GET /api/queue</code> · <code>GET /api/dlq</code> · <code>GET /health</code> · <code>GET /metrics</code></p>
</div><script src="/demo.js"></script></body></html>`;

export const demoJs = `
async function submitOrder(failures){
  const key = 'demo-' + Date.now() + '-' + Math.random().toString(36).slice(2,8);
  await fetch('/api/orders',{method:'POST',headers:{'Content-Type':'application/json','Idempotency-Key':key},
    body:JSON.stringify({customer:'Demo Customer',items:[{sku:'SKU-100',qty:2,price:499},{sku:'SKU-200',qty:1,price:999}],simulateFailures:failures})});
  refresh();
}
async function refresh(){
  try{
    const [m,o]=await Promise.all([fetch('/metrics').then(r=>r.json()),fetch('/api/orders').then(r=>r.json())]);
    const q=m.queue;
    document.getElementById('metrics').innerHTML =
      [['Driver',q.driver],['Waiting',q.waiting],['Active',q.active],['Completed jobs',q.completed],['Failed attempts',q.failed],['Dead-letter',q.deadLetter]]
      .map(([k,v])=>'<div class="stat"><span class="muted">'+k+'</span><b>'+v+'</b></div>').join('');
    document.getElementById('orders').innerHTML = o.orders.length ? o.orders.map(x=>
      '<div class="order"><span class="badge '+x.status+'">'+x.status+'</span> <b>₹'+x.total+'</b> · '+x.customer+
      ' · attempts '+x.attempts+'/'+x.maxAttempts+'<div class="muted">'+x.id+'<br>'+
      x.events.map(e=>e.type+': '+e.message).join('<br>')+'</div></div>').join('') : 'No orders yet. Submit one above.';
  }catch(e){ document.getElementById('orders').textContent='Waking up… refresh in a few seconds.'; }
}
refresh(); setInterval(refresh,1500);
`;
