const lobby = document.getElementById('lobby');
const battle = document.getElementById('battle');
const who = document.getElementById('who');
const statusEl = document.getElementById('status');
const actions = document.getElementById('actions');
const logEl = document.getElementById('log');

// 用 sessionStorage：每个标签页是独立玩家，方便本机开两页测试
function pid() { return sessionStorage.getItem('ps_player'); }

document.getElementById('join').onclick = async () => {
  const name = document.getElementById('name').value.trim() || '训练家';
  const r = await fetch('/api/join', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  }).then(x => x.json());
  sessionStorage.setItem('ps_player', r.playerId);
  lobby.style.display = 'none';
  battle.style.display = 'block';
  poll();
};

if (pid()) {
  lobby.style.display = 'none';
  battle.style.display = 'block';
  poll();
}

async function poll() {
  const r = await fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json());
  if (r.error) { statusEl.textContent = r.error; return; }
  who.textContent = r.name;
  statusEl.textContent = r.matched ? '' : `等待对手中…（大厅 ${r.waiting} 人）`;
  logEl.textContent = r.logs.join('\n');
  actions.innerHTML = '';
  const q = r.request;
  if (q && q.type === 'move') {
    for (const m of q.moves) {
      const b = document.createElement('button');
      b.textContent = m.name;
      b.disabled = m.disabled;
      b.onclick = () => send('move ' + m.n);
      actions.appendChild(b);
    }
  } else if (q && q.type === 'switch') {
    for (const p of q.bench.filter(p => p.alive)) {
      const b = document.createElement('button');
      b.textContent = '换上 ' + p.name;
      b.onclick = () => send('switch ' + p.n);
      actions.appendChild(b);
    }
  }
  setTimeout(poll, 800);
}

async function send(choice) {
  await fetch('/api/move', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: pid(), choice }),
  });
  setTimeout(poll, 200);
}