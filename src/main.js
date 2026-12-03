// 宝可梦对战大厅 · 前端逻辑
// 每个标签页用 sessionStorage 存自己的 playerId，开两个标签页即可对战
const $ = (id) => document.getElementById(id);
const lobby = $('lobby'), battle = $('battle');

function pid() { return sessionStorage.getItem('ps_player'); }

$('join').onclick = async () => {
  const name = $('name').value.trim() || '训练家';
  const r = await fetch('/api/join', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name }),
  }).then(x => x.json());
  sessionStorage.setItem('ps_player', r.playerId);
  lobby.style.display = 'none';
  battle.style.display = 'block';
  poll();
};
if (pid()) { lobby.style.display = 'none'; battle.style.display = 'block'; poll(); }

// ---- 解析引擎日志，拼出双方宝可梦状态 ----
// 引擎日志形如 |poke|p1|Talonflame, Lv. 75|
//                |switch|p1a: Talonflame|Talonflame, Lv. 75|251/251
//                |-damage|p2a: Minun|180/230
//                |move|p1a: Talonflame|Flare Blitz|p2a: Minun
const POKE_EMOJI = { fire:'🔥', water:'💧', grass:'🍃', electric:'⚡', ice:'❄', fighting:'🥊',
  poison:'☠', ground:'🌍', flying:'🕊', psychic:'🔮', bug:'🐛', rock:'🪨', ghost:'👻',
  dragon:'🐉', dark:'🌑', steel:'⚙', fairy:'✨', normal:'⭐' };

function parseState(logs, slot) {
  const foeSlot = slot === 'p1' ? 'p2' : 'p1';
  const st = {
    me:   { name:'—', species:'', hp:0, max:0 },
    foe:  { name:'—', species:'', hp:0, max:0 },
    turn: null, winner: null, lines: [],
  };
  const species = {}; // p1/p2 -> 宝可梦名
  for (const line of logs) {
    const p = line.split('|');
    if (p[1] === 'poke') {
      species[p[2]] = (p[3] || '').split(',')[0];
    } else if (p[1] === 'switch' || p[1] === 'replace' || p[1] === 'cant') {
      const who = (p[2] || '').split(':')[0];
      if (who.startsWith('p1') || who.startsWith('p2')) {
        const s = who.slice(0, 2);
        const nm = (p[3] || '').split(',')[0];
        species[s] = nm;
        const hp = parseHp(p[4]);
        const t = s === slot ? st.me : st.foe;
        t.name = nm; t.species = nm;
        if (hp) { t.hp = hp[0]; t.max = hp[1]; }
      }
    } else if (p[1] === 'win') {
      st.winner = p[2] === slot ? '你赢了！ 🎉' : '对手获胜 💀';
    } else if (p[1] === 'turn') {
      st.turn = p[2];
    }
    // 更新 HP（含伤害/治疗）
    const side = damageSide(p);
    if (side) {
      const hp = parseHp(p[3] || p[4] || '');
      if (hp) {
        const t = side === slot ? st.me : st.foe;
        t.hp = hp[0]; if (!t.max) t.max = hp[1];
      }
    }
    if (p[1] === 'move' || p[1] === '-damage' || p[1] === '-heal' ||
        p[1] === 'switch' || p[1] === 'turn' || p[1] === 'win' ||
        p[1] === 'faint' || p[1] === 'cant' || p[1] === 'crit' ||
        p[1] === 'effect' || p[1] === 'weather' || p[1] === 'message') {
      st.lines.push(p.slice(1).join('|'));
    }
  }
  // 补一下物种（若没有 switch 但有 poke）
  if (st.me.name === '—' && species[slot]) st.me.name = species[slot];
  if (st.foe.name === '—' && species[foeSlot]) st.foe.name = species[foeSlot];
  return st;
}
function parseHp(s) {
  const m = String(s).match(/(\d+)\/(\d+)/);
  return m ? [+m[1], +m[2]] : null;
}
function damageSide(p) {
  if (['-damage','-heal','faint','sethp'].includes(p[1])) {
    const w = (p[2] || '').split(':')[0];
    if (/^p[12]/.test(w)) return w.slice(0, 2);
  }
  return null;
}
function emojiFor(name) {
  // 简单猜测：按名字里出现的属性词，没有就随机挑一个
  for (const k of Object.keys(POKE_EMOJI)) if (name.toLowerCase().includes(k)) return POKE_EMOJI[k];
  const keys = Object.keys(POKE_EMOJI);
  return keys[[...name].reduce((a, c) => a + c.charCodeAt(0), 0) % keys.length];
}
function renderPoke(prefix, t) {
  $(prefix + '-name').textContent = t.name || '—';
  $(prefix + '-sprite').textContent = t.species ? emojiFor(t.species) : '❓';
  const pct = t.max ? Math.max(0, Math.round(t.hp / t.max * 100)) : 100;
  const fill = $(prefix + '-hpfill');
  fill.style.width = pct + '%';
  fill.className = 'hpfill' + (pct <= 20 ? ' crit' : pct <= 50 ? ' warn' : '');
  $(prefix + '-hp').textContent = t.max ? t.hp + '/' + t.max : '—/—';
}

async function poll() {
  const r = await fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json());
  if (r.error) { $('status').textContent = r.error; return; }
  $('who').textContent = r.name;
  const st = parseState(r.logs, r.slot || 'p1');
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

  if (st.winner) {
    $('winner').style.display = 'block';
    $('winner').textContent = st.winner;
  } else {
    $('winner').style.display = 'none';
  }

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
  setTimeout(poll, 900);
}
function escapeHtml(s) { return String(s).replace(/[&<>]/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;'}[c])); }
async function send(choice) {
  $('actions').querySelectorAll('button').forEach(b => b.disabled = true);
  await fetch('/api/move', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: pid(), choice }),
  });
  setTimeout(poll, 200);
}
