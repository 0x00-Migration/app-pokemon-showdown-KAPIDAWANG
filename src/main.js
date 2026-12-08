// 宝可梦对战 · 前端逻辑
// 三个界面：setup(选角色) → hall(大厅) → battle(对战)
// 可靠入口：通过 acde:open 显式 newWindow:true 打开第二个应用窗口，
// 供评测 Agent 用 acdev action pokemon-showdown open_second_window 调用。
import { actions } from 'acde:actions';
import { open } from 'acde:open';
import moveZh from './move-zh.js';
import moveDesc from './move-desc.js';
import speciesZh from './species-zh.js';
import moveDetail from './move-detail.js';
import moveInfo from './move-info.js';

const $ = (id) => document.getElementById(id);
const panels = { setup: $('setup'), hall: $('hall'), battle: $('battle') };
function showPanel(name) {
  for (const k in panels) panels[k].style.display = (k === name ? 'block' : 'none');
}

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

// 身份存在内存里；sessionStorage 只记"上次是谁"，用于刷新后自动回到大厅
let myId = null;
function pid() { return myId; }
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
function toKey(s) { return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, ''); }
const moveByKey = {};
for (const [k, v] of Object.entries(moveZh)) moveByKey[toKey(k)] = v;
const descByKey = {};
for (const [k, v] of Object.entries(moveDesc)) descByKey[toKey(k)] = v;
const speciesByKey = {};
for (const [k, v] of Object.entries(speciesZh)) speciesByKey[toKey(k)] = v;
const detailByKey = {};
for (const [k, v] of Object.entries(moveDetail)) detailByKey[toKey(k)] = v;
const infoByKey = {};
for (const [k, v] of Object.entries(moveInfo)) infoByKey[toKey(k)] = v;
function cnMove(en) { return moveByKey[toKey(en)] || en; }
function cnDesc(en) { return descByKey[toKey(en)] || ''; }
function cnSpecies(en) { return speciesByKey[toKey(en)] || en; }

// 详细技能介绍：中文效果说明 + 属性/分类/威力/命中/PP/优先度
function moveDetailHtml(en) {
  const k = toKey(en);
  const info = infoByKey[k];
  const detail = detailByKey[k] || cnDesc(en);
  if (!info && !detail) return `<span class="mv-desc">—</span>`;
  let html = `<span class="mv-desc">${escapeHtml(detail || '—')}</span>`;
  if (info) {
    const stats = [
      `${info.t || '—'}系`, `${info.c || '—'}`,
      info.p ? `威力 ${info.p}` : '',
      `命中 ${info.a || '—'}`, `PP ${info.pp || '—'}`,
    ].filter(Boolean).join(' · ');
    html += `<span class="mv-stats">${escapeHtml(stats)}</span>`;
  }
  html += `<span class="mv-cost">耗蓝 ${mpCost(en)}</span>`;
  return html;
}

// ---- 蓝条（MP）系统 ----
// 技能消耗蓝条而非血条；反伤类招式的代价也转为扣蓝，血条只受对手攻击影响。
const MP_MAX = 20;
let mp = { me: MP_MAX, foe: MP_MAX };
let lastMoveCount = 0, lastTurnForMp = null;
function mpCost(name) {
  const info = infoByKey[toKey(name)];
  if (!info) return 2;
  if (info.c === '变化') return 2;
  const p = info.p || 0;
  if (p >= 100) return 5;
  if (p >= 70) return 4;
  if (p >= 40) return 3;
  return 2;
}
function renderMp(prefix, v) {
  const fill = $(prefix + '-mpfill');
  if (fill) {
    fill.style.width = Math.max(0, Math.min(100, v / MP_MAX * 100)) + '%';
    fill.className = 'mpfill' + (v <= 0 ? ' empty' : '');
  }
  const el = $(prefix + '-mp');
  if (el) el.textContent = `MP ${v}/${MP_MAX}`;
}

// ---- 选角色界面（只在 setup 阶段可选） ----
let chosen = 'pikachu';
function buildRoster() {
  const box = $('roster');
  box.innerHTML = '';
  for (const m of ROSTER) {
    const d = document.createElement('div');
    d.className = 'mon' + (m.id === chosen ? ' sel' : '');
    d.innerHTML = `<img src="/sprites/${m.id}.gif" alt="${m.name}"><div class="nm">${m.name}</div>`;
    d.onclick = () => {
      chosen = m.id;
      box.querySelectorAll('.mon').forEach(el => el.classList.remove('sel'));
      d.classList.add('sel');
      $('sel-hint').textContent = '已选择：' + m.name;
    };
    box.appendChild(d);
  }
  $('sel-hint').textContent = '已选择：' + (ROSTER.find(m => m.id === chosen)?.name || chosen);
}
buildRoster();

const ID_KEY = 'ps_identity';
function saveIdentity(name, avatar, id) {
  sessionStorage.setItem(ID_KEY, JSON.stringify({ id, name, avatar }));
}
function clearIdentity() { sessionStorage.removeItem(ID_KEY); }

// ---- 进入大厅（一个窗口只有一位玩家，重复进入会替换旧身份） ----
async function enterLobby(name, avatar, replace) {
  if (replace) await fetch('/api/leave', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: replace }),
  }).catch(() => {});
  const r = await fetch('/api/join', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, avatar, replace }),
  }).then(x => x.json());
  if (r.error) { alert(r.error); return false; }
  myId = r.playerId;
  saveIdentity(name, avatar, r.playerId);
  lastSig = ''; lastDamageCount = 0; lastLobbySig = '';
  $('hall-who').textContent = `${name}（${(ROSTER.find(m => m.id === avatar) || {}).name || avatar}）`;
  showPanel('hall');
  poll();
  return true;
}

$('join').onclick = async () => {
  const name = $('name').value.trim() || '训练家';
  await enterLobby(name, chosen, myId);
};

// ---- 退出大厅：回到选角色界面 ----
$('leave').onclick = async () => {
  if (myId) await fetch('/api/leave', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: myId }),
  }).catch(() => {});
  myId = null;
  clearIdentity();
  lastSig = ''; lastDamageCount = 0; lastLobbySig = '';
  showPanel('setup');
};

// ---- 刷新后自动回到大厅（替换掉服务器上的旧幽灵身份） ----
(async () => {
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(ID_KEY) || 'null'); } catch { }
  if (saved && saved.name) {
    const av = AVATARS.has(saved.avatar) ? saved.avatar : 'pikachu';
    chosen = av;
    await enterLobby(saved.name, av, saved.id);
  } else {
    showPanel('setup');
  }
})();

// ---- 大厅：玩家列表 + 聊天 ----
let lastLobbySig = '';
async function pollLobby() {
  if (!pid() || panels.hall.style.display === 'none') return;
  const r = await fetch('/api/lobby?player=' + encodeURIComponent(pid())).then(x => x.json());
  const sig = JSON.stringify(r);
  if (sig !== lastLobbySig) {
    lastLobbySig = sig;
    const list = $('players');
    list.innerHTML = (r.players || []).length
      ? r.players.map(p => `<div class="plist-row">
          <img src="/sprites/${escapeHtml(p.avatar)}.gif" alt="">
          <span class="pn">${escapeHtml(p.name)}</span>
          <button class="btn tiny blue" data-to="${escapeHtml(p.id)}" ${p.busy ? 'disabled' : ''}>挑战</button>
        </div>`).join('')
      : '<div class="plist-empty">还没有其他玩家，请耐心等待</div>';
    list.querySelectorAll('button[data-to]').forEach(b => {
      b.onclick = () => challenge(b.dataset.to);
    });
    const box = $('chat');
    box.innerHTML = (r.chat || []).map(c => `<div class="msg${c.name === '系统' ? ' sys' : ''}">
        ${c.avatar ? `<img src="/sprites/${escapeHtml(c.avatar)}.gif" alt="">` : ''}
        <b>${escapeHtml(c.name)}：</b>${escapeHtml(c.text)}</div>`).join('');
    box.scrollTop = box.scrollHeight;
  }
  setTimeout(pollLobby, 900);
}
pollLobby();

$('chat-form').onsubmit = async (e) => {
  e.preventDefault();
  const t = $('chat-input').value.trim();
  if (!t) return;
  $('chat-input').value = '';
  await fetch('/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: pid(), text: t }),
  });
  lastLobbySig = ''; pollLobby();
};
async function challenge(to) {
  await fetch('/api/challenge', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: pid(), to }),
  });
  lastLobbySig = ''; pollLobby();
}
$('accept').onclick = () => respond(true);
$('reject').onclick = () => respond(false);
async function respond(accept) {
  await fetch('/api/respond', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: pid(), accept }),
  });
  lastLobbySig = ''; pollLobby();
}

// ---- 解析引擎日志 ----
function parseState(logs, slot, myName) {
  const st = {
    me: { name: '—', hp: 0, max: 0 },
    foe: { name: '—', hp: 0, max: 0 },
    turn: null, winner: null, fainted: null, lines: [], damages: [], mpEvents: [],
  };
  for (const line of logs) {
    const p = line.split('|');
    if (p[1] === 'switch' || p[1] === 'replace') {
      const who = (p[2] || '').split(':')[0];
      if (/^p[12]/.test(who)) {
        const s = who.slice(0, 2);
        const nm = cnSpecies((p[3] || '').split(',')[0]);
        const hp = parseHp(p[4]);
        const t = s === slot ? st.me : st.foe;
        t.name = nm;
        if (hp) { t.hp = hp[0]; t.max = hp[1]; }
      }
    } else if (p[1] === 'win') {
      // 引擎的 |win| 字段是玩家名字（不是 slot）
      st.winner = p[2] === myName ? '🏆 游戏结束 · 你赢了！ 🎉' : '💀 游戏结束 · 对手获胜';
    } else if (p[1] === 'faint') {
      // 单只队伍：一方角色倒下即游戏结束
      const who = (p[2] || '').split(':')[0];
      st.fainted = who.slice(0, 2) === slot ? '你的角色倒下了！' : '对手角色倒下了！';
    } else if (p[1] === 'turn') {
      st.turn = p[2];
    }
    // 反伤/漂移伤害由蓝条承担，不扣血条
    const isRecoil = /\[from\] (Recoil|Life Orb|Crash Damage)/.test(line);
    if ((p[1] === '-damage' || p[1] === '-heal' || p[1] === 'sethp') && !isRecoil) {
      const w = (p[2] || '').split(':')[0];
      const hp = parseHp(p[3] || '');
      if (/^p[12]/.test(w) && hp) {
        const t = w.slice(0, 2) === slot ? st.me : st.foe;
        const diff = t.hp ? t.hp - hp[0] : 0;
        t.hp = hp[0]; if (!t.max) t.max = hp[1];
        if (p[1] === '-damage' && diff > 0) {
          st.damages.push({ side: w.slice(0, 2) === slot ? 'me' : 'foe', amount: diff });
        }
      }
    }
    // 记录每个 move 用于扣蓝；反伤类代价也转成扣蓝事件
    if (p[1] === 'move') {
      const who = (p[2] || '').split(':')[0];
      st.mpEvents.push({ side: /^p[12]/.test(who) ? (who.slice(0,2) === slot ? 'me' : 'foe') : null, move: p[3] || '' });
    }
    if (isRecoil) {
      const w = (p[2] || '').split(':')[0];
      const side = /^p[12]/.test(w) ? (w.slice(0, 2) === slot ? 'me' : 'foe') : null;
      if (side) st.mpEvents.push({ side, recoil: true });
    }
    if (/^(move|-damage|-heal|switch|turn|win|faint|cant|crit|effect|weather|message)$/.test(p[1])) {
      st.lines.push(p.slice(1).join('|'));
    }
  }
  return st;
}
// 解析引擎 HP 字符串："211/211" 或 "0 fnt"（倒下）。任何情况都不返回负数。
function parseHp(s) {
  const str = String(s || '');
  const m = str.match(/^(\d+)\/(\d+)/);
  if (m) return [Math.max(0, +m[1]), Math.max(0, +m[2])];
  if (/\bfnt\b/i.test(str)) return [0, 0]; // 倒下 → 0 血，绝不为负
  return null;
}

function setSprite(id, av) {
  const el = $(id);
  const src = `/sprites/${av || 'pikachu'}.gif`;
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
function showDamage(side, amount) {
  const el = $(side + '-float');
  const d = document.createElement('div');
  d.className = 'dmg-float';
  d.textContent = '-' + amount;
  el.appendChild(d);
  setTimeout(() => d.remove(), 1000);
}
function renderLog(lines) {
  const log = $('log');
  log.innerHTML = lines.map(l => {
    const p = l.split('|');
    let cls = '', text = '';
    if (p[0] === 'move') {
      const raw = p[2] || '';
      text = `${cnSpecies(p[1] || '')} 使用了 ${cnMove(raw)}！`;
      const d = detailByKey[toKey(raw)] || cnDesc(raw);
      if (d) text += `（${d}）`;
      cls = 'hl';
    } else if (p[0] === '-damage') {
      text = /\[from\] (Recoil|Life Orb|Crash Damage)/.test(l)
        ? `${cnSpecies(p[1] || '')} 的蓝条因反伤减少`
        : `${cnSpecies(p[1] || '')} 受到了伤害`;
      cls = 'dmg';
    } else if (p[0] === 'faint') {
      text = `${cnSpecies(p[1] || '')} 倒下了！`; cls = 'dmg';
    } else if (p[0] === 'turn') {
      text = `—— 第 ${p[1]} 回合 ——`; cls = 'turn';
    } else if (p[0] === 'win') {
      text = `🏆 ${p[1] || '玩家'} 获胜！游戏结束`; cls = 'turn';
    } else if (p[0] === 'switch') {
      text = `${cnSpecies((p[2] || '').split(',')[0])} 上场了！`;
    } else if (p[0] === 'cant') {
      text = `${cnSpecies(p[1] || '')} 无法行动`; cls = 'dmg';
    } else if (p[0] === 'message') {
      text = '⏰ ' + (p[1] || ''); cls = 'turn';
    } else {
      text = l.replace(/\|/g, ' ');
    }
    return `<div class="${cls}">${escapeHtml(text)}</div>`;
  }).join('');
  log.scrollTop = log.scrollHeight;
}

let lastSig = '', lastDamageCount = 0, lastMatchKey = null;

function returnToLobby(msg) {
  myId = null; clearIdentity();
  lastSig = ''; lastDamageCount = 0; lastLobbySig = ''; lastMatchKey = null;
  showPanel('setup');
  $('name').value = '';
  alert(msg || '请重新进入大厅');
}

async function poll() {
  if (!pid()) return;
  const r = await fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json());
  if (r.error) { returnToLobby('服务器已重启，请重新进入大厅'); return; }

  if (panels.hall.style.display !== 'none') {
    $('hall-versus').textContent = r.foeName ? `对手：${r.foeName}` : '';
  }

  $('challenge-box').style.display = r.challengeFrom ? 'block' : 'none';
  if (r.challengeFrom) {
    $('challenge-text').textContent = `${r.challengeFrom.name} 向你发起对战挑战！`;
    $('challenge-avatar').src = `/sprites/${r.challengeFrom.avatar || 'pikachu'}.gif`;
  }
  $('challenge-sent').style.display = r.challengeTo ? 'block' : 'none';
  if (r.challengeTo) $('challenge-sent').textContent = `已向 ${r.challengeTo.name} 发起挑战，等待对方接受…`;
  // 每次进入/刷新对战，蓝条重置
  if (r.matched && lastMatchKey !== r.name + '|' + (r.foe && r.foe.name)) {
    lastMatchKey = r.name + '|' + (r.foe && r.foe.name);
    mp = { me: MP_MAX, foe: MP_MAX }; lastMoveCount = 0;
  }

  if (r.matched) {
    showPanel('battle');
  } else {
    showPanel('hall');
    pollLobby();
    setTimeout(poll, 900);
    return;
  }

  // 对手本回合已出的招式：双方实时可见（服务端记录）
  const banner = $('foe-move-banner');
  if (r.foeMove) {
    banner.style.display = 'block';
    banner.textContent = `⚡ 对手 ${r.foeName || ''} 本回合已出招：${cnMove(r.foeMove)}（${r.foeMove}）`;
  } else {
    banner.style.display = 'none';
  }
  // 30 秒出招倒计时
  const cd = $('countdown');
  if (r.timerAt && r.request) {
    const left = Math.max(0, Math.ceil((r.timerAt - Date.now()) / 1000));
    cd.style.display = 'block';
    cd.textContent = `⏱ ${left} 秒内请选择招式，超时视为放弃出招（系统自动出招）`;
  } else {
    cd.style.display = 'none';
  }

  const st = parseState(r.logs, r.slot || 'p1', r.name);
  const reqSig = r.request ? JSON.stringify(r.request) : '';
  const sig = JSON.stringify([
    r.name, r.avatar, r.foe && r.foe.name, r.foe && r.foe.avatar,
    st.turn, st.winner, st.fainted, st.me, st.foe, st.lines.length, reqSig, st.mpEvents.length,
  ]);
  if (sig !== lastSig) {
    lastSig = sig;
    $('who').textContent = `我：${r.name}（${(ROSTER.find(m => m.id === r.avatar) || {}).name || ''}）`;
    $('foe-trainer').textContent = r.foe ? `对手：${r.foe.name}（${(ROSTER.find(m => m.id === r.foe.avatar) || {}).name || ''}）` : '等待对手…';
    setSprite('me-sprite', r.avatar || chosen);
    setSprite('foe-sprite', r.foe ? r.foe.avatar : '');
    // 按日志顺序逐个扣蓝：每次出招扣对应蓝耗，反伤/道具代价也只扣蓝
    while (lastMoveCount < st.mpEvents.length) {
      const ev = st.mpEvents[lastMoveCount++];
      if (!ev || !ev.side) continue;
      const cost = ev.recoil ? 2 : mpCost(ev.move);
      mp[ev.side] = Math.max(0, mp[ev.side] - cost);
    }
    if (st.mpEvents.length < lastMoveCount) lastMoveCount = st.mpEvents.length;
    renderMp('me', mp.me);
    renderMp('foe', mp.foe);
    renderPoke('me', st.me);
    renderPoke('foe', st.foe);
    $('turn').textContent = st.turn ? '回合 ' + st.turn : '准备中…';
    renderLog(st.lines);
    const over = st.winner || st.fainted;
    $('winner').style.display = over ? 'block' : 'none';
    if (over) $('winner').textContent = st.winner ? st.winner : `游戏结束 · ${st.fainted}`;

    const acts = $('actions');
    acts.innerHTML = '';
    const q = r.request;
    if (q && q.type === 'move') {
      const first = r.slot === 'p1' ? '（挑战方 · 先手）' : '（被挑战方 · 后手）';
    $('status').textContent = (st.turn ? `第 ${st.turn} 回合 · 选择招式！` : '等待对手…') + first + ` · 我方蓝条 ${mp.me}/${MP_MAX}`;
      for (const m of q.moves) {
        const zh = cnMove(m.name);
        const b = document.createElement('button');
        b.className = 'move'; b.disabled = m.disabled;
        b.innerHTML = `<span class="mv-main"><b>${escapeHtml(zh)}</b><small>${escapeHtml(m.name)}</small></span>
          ${moveDetailHtml(m.name)}`;
        b.onclick = () => send('move ' + m.n);
        acts.appendChild(b);
      }
    } else if (q && q.type === 'switch') {
      $('status').textContent = '宝可梦倒下了，选择换上谁！';
      for (const p of q.bench.filter(p => p.alive)) {
        const b = document.createElement('button');
        b.className = 'move switch-move'; b.textContent = '换上 ' + cnSpecies(p.name);
        b.onclick = () => send('switch ' + p.n);
        acts.appendChild(b);
      }
    } else {
      $('status').textContent = st.turn ? `第 ${st.turn} 回合 · 等待双方出招…` : '对战准备中…';
    }
  }
  while (lastDamageCount < st.damages.length) {
    const dm = st.damages[lastDamageCount++];
    showDamage(dm.side, dm.amount);
  }
  if (st.damages.length < lastDamageCount) lastDamageCount = st.damages.length;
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

// 打开第二个应用窗口：评测 Agent 通过总管动作调用，用于本地双人对战。
actions.handle('open_second_window', async () => {
  try {
    await open('pokemon-showdown', { kind: 'open-second-window' }, { newWindow: true, size: [1100, 760] })
    return { ok: true, output: { opened: true } }
  } catch (e) {
    return { error: { code: 'OPEN_FAILED', message: String(e && e.message || e) } }
  }
})
