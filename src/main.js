// 宝可梦对战大厅 · 前端逻辑
// 每个标签页用 sessionStorage 存自己的 playerId，开两个标签页即可对战
const $ = (id) => document.getElementById(id);
const lobby = $('lobby'), battle = $('battle');

// 可选角色（图片在 public/sprites/）
const ROSTER = [
  { id: 'pikachu', name: '皮卡丘' }, { id: 'charizard', name: '喷火龙' },
  { id: 'blastoise', name: '水箭龟' }, { id: 'venusaur', name: '妙蛙花' },
  { id: 'eevee', name: '伊布' }, { id: 'snorlax', name: '卡比兽' },
  { id: 'mewtwo', name: '超梦' }, { id: 'lucario', name: '路卡利欧' },
  { id: 'garchomp', name: '烈咬陆鲨' }, { id: 'greninja', name: '甲贺忍蛙' },
  { id: 'mimikyu', name: '谜拟Q' }, { id: 'corviknight', name: '铠鸦' },
];
const AVATARS = new Set(ROSTER.map(m => m.id));

function pid() { return sessionStorage.getItem('ps_player'); }
function avatar() {
  const a = sessionStorage.getItem('ps_avatar');
  return AVATARS.has(a) ? a : 'pikachu';
}

// ---- 选角色界面 ----
let chosen = avatar();
function buildRoster() {
  const box = $('roster');
  box.innerHTML = '';
  for (const m of ROSTER) {
    const d = document.createElement('div');
    d.className = 'mon' + (m.id === chosen ? ' sel' : '');
    d.innerHTML = `<img src="/sprites/${m.id}.gif" alt="${m.name}"><div class="nm">${m.name}</div>`;
    d.onclick = () => {
      chosen = m.id;
      sessionStorage.setItem('ps_avatar', chosen);
      box.querySelectorAll('.mon').forEach(el => el.classList.remove('sel'));
      d.classList.add('sel');
      $('sel-hint').textContent = '已选择：' + m.name;
    };
    box.appendChild(d);
  }
  $('sel-hint').textContent = '已选择：' + (ROSTER.find(m => m.id === chosen)?.name || chosen);
}
buildRoster();

$('join').onclick = async () => {
  const name = $('name').value.trim() || '训练家';
  const r = await fetch('/api/join', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, avatar: chosen }),
  }).then(x => x.json());
  sessionStorage.setItem('ps_player', r.playerId);
  lobby.style.display = 'none';
  battle.style.display = 'block';
  poll();
};
if (pid()) { lobby.style.display = 'none'; battle.style.display = 'block'; poll(); }

// ---- 解析引擎日志，拼出双方宝可梦状态 ----
function parseState(logs, slot) {
  const st = {
    me: { name: '—', hp: 0, max: 0 },
    foe: { name: '—', hp: 0, max: 0 },
    turn: null, winner: null, lines: [],
  };
  const species = {};
  for (const line of logs) {
    const p = line.split('|');
    if (p[1] === 'poke') {
      species[p[2]] = (p[3] || '').split(',')[0];
    } else if (p[1] === 'switch' || p[1] === 'replace') {
      const who = (p[2] || '').split(':')[0];
      if (/^p[12]/.test(who)) {
        const s = who.slice(0, 2);
        const nm = (p[3] || '').split(',')[0];
        species[s] = nm;
        const hp = parseHp(p[4]);
        const t = s === slot ? st.me : st.foe;
        t.name = nm;
        if (hp) { t.hp = hp[0]; t.max = hp[1]; }
      }
    } else if (p[1] === 'win') {
      st.winner = p[2] === slot ? '你赢了！ 🎉' : '对手获胜 💀';
    } else if (p[1] === 'turn') {
      st.turn = p[2];
    }
    const side = damageSide(p);
    if (side) {
      const hp = parseHp(p[3] || p[4] || '');
      if (hp) {
        const t = side === slot ? st.me : st.foe;
        t.hp = hp[0]; if (!t.max) t.max = hp[1];
      }
    }
    if (/^(move|-damage|-heal|switch|turn|win|faint|cant|crit|effect|weather|message)$/.test(p[1])) {
      st.lines.push(p.slice(1).join('|'));
    }
  }
  const foeSlot = slot === 'p1' ? 'p2' : 'p1';
  if (st.me.name === '—' && species[slot]) st.me.name = species[slot];
  if (st.foe.name === '—' && species[foeSlot]) st.foe.name = species[foeSlot];
  return st;
}
function parseHp(s) { const m = String(s).match(/(\d+)\/(\d+)/); return m ? [+m[1], +m[2]] : null; }
function damageSide(p) {
  if (['-damage', '-heal', 'faint', 'sethp'].includes(p[1])) {
    const w = (p[2] || '').split(':')[0];
    if (/^p[12]/.test(w)) return w.slice(0, 2);
  }
  return null;
}
function setSprite(id, av) {
  const el = $(id);
  const src = `/sprites/${av}.gif`;
  if (el.dataset.av !== av) { el.innerHTML = `<img src="${src}" alt="${av}">`; el.dataset.av = av; }
}
function renderPoke(prefix, t) {
  $(prefix + '-name').textContent = t.name || '—';
  const pct = t.max ? Math.max(0, Math.round(t.hp / t.max * 100)) : 100;
  const fill = $(prefix + '-hpfill');
  fill.style.width = pct + '%';
  fill.className = 'hpfill' + (pct <= 20 ? ' crit' : pct <= 50 ? ' warn' : '');
  $(prefix + '-hp').textContent = t.max ? t.hp + '/' + t.max : '—/—';
}
function escapeHtml(s) { return String(s).replace(/[&<>]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c])); }

// 上次渲染的签名：数据没变就完全不碰 DOM，杜绝刷新闪烁
let lastSig = '';

async function poll() {
  const r = await fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json());
  if (r.error) { $('status').textContent = r.error; return; }
  const st = parseState(r.logs, r.slot || 'p1');

  // 用签名判断是否真的有变化
  const reqSig = r.request ? JSON.stringify(r.request) : '';
  const sig = JSON.stringify([
    r.name, r.avatar, r.foe && r.foe.name, r.foe && r.foe.avatar,
    st.turn, st.winner, st.me, st.foe, st.lines.length, reqSig, r.waiting,
  ]);
  if (sig === lastSig) { setTimeout(poll, 700); return; }
  lastSig = sig;

  // 训练家名字 + 角色图片
  $('who').textContent = r.name;
  $('foe-trainer').textContent = r.foe ? r.foe.name : '等待对手…';
  setSprite('me-sprite', r.avatar || avatar());
  setSprite('foe-sprite', r.foe ? r.foe.avatar : '');

  renderPoke('me', st.me);
  renderPoke('foe', st.foe);
  $('turn').textContent = st.turn ? '回合 ' + st.turn : '准备中…';

  const log = $('log');
  log.innerHTML = st.lines.map(l => {
    let cls = '';
    if (/damage|faint/i.test(l)) cls = 'dmg';
    else if (/turn|win/i.test(l)) cls = 'turn';
    else if (/move/i.test(l)) cls = 'hl';
    return `<div class="${cls}">${escapeHtml(l)}</div>`;
  }).join('');
  log.scrollTop = log.scrollHeight;

  $('winner').style.display = st.winner ? 'block' : 'none';
  if (st.winner) $('winner').textContent = st.winner;

  const acts = $('actions');
  acts.innerHTML = '';
  const q = r.request;
  if (q && q.type === 'move') {
    $('status').textContent = st.turn ? `第 ${st.turn} 回合 · 选择招式！` : '等待对手…';
    for (const m of q.moves) {
      const b = document.createElement('button');
      b.className = 'move'; b.textContent = m.name; b.disabled = m.disabled;
      b.onclick = () => send('move ' + m.n);
      acts.appendChild(b);
    }
  } else if (q && q.type === 'switch') {
    $('status').textContent = '宝可梦倒下了，选择换上谁！';
    for (const p of q.bench.filter(p => p.alive)) {
      const b = document.createElement('button');
      b.className = 'move switch-move'; b.textContent = '换上 ' + p.name;
      b.onclick = () => send('switch ' + p.n);
      acts.appendChild(b);
    }
  } else {
    $('status').textContent = st.turn ? `第 ${st.turn} 回合 · 等待双方出招…` : '等待对手加入…';
  }
  setTimeout(poll, 700);
}

async function send(choice) {
  $('actions').querySelectorAll('button').forEach(b => b.disabled = true);
  await fetch('/api/move', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: pid(), choice }),
  });
  setTimeout(poll, 200);
}
