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

// 总管动作安全注册器：动作在页面顶层注册，异常统一转成 ActionError，避免注册失败影响核心功能。
function safeHandle(name, fn) {
  try { actions.handle(name, async (args, call) => { try { return await fn(args || {}, call) } catch (e) { return { error: { code: 'INTERNAL', message: String(e && e.message || e) } } } }) }
  catch (e) { console.warn('action registration failed', name, e) }
}

const $ = (id) => document.getElementById(id);

// ---- 鼠标选择文本兼容修复（Dopame 浏览器）----
// 实测该浏览器点击文本框只会聚焦，光标不随鼠标移动、也无法拖选文字（键盘方向键与 Ctrl+A 正常）。
// 用 canvas 按实际字体测量文字宽度，把鼠标横坐标换算成字符下标，
// 手动实现：单击定位光标 / 拖动选择 / 双击选词 / 三击全选，同时不破坏键盘全选。
function enableClickCaret(el) {
  if (!el || el._clickCaretFixed) return;
  el._clickCaretFixed = true;
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let dragging = false;
  let anchor = 0;

  // 鼠标横坐标 → 字符下标（支持中文等宽/非等宽字符）
  function idxFromClientX(clientX) {
    try {
      const cs = getComputedStyle(el);
      ctx.font = cs.font || ((parseFloat(cs.fontSize) || 16) + 'px ' + (cs.fontFamily || 'sans-serif'));
      const padL = parseFloat(cs.paddingLeft) || 0;
      const borderL = parseFloat(cs.borderLeftWidth) || 0;
      const x = clientX - el.getBoundingClientRect().left - padL - borderL + el.scrollLeft;
      const chars = Array.from(el.value);
      let idx = el.value.length;
      let w = 0;
      for (let i = 0; i < chars.length; i++) {
        w += ctx.measureText(chars[i]).width;
        if (w > x) { idx = chars.slice(0, i).join('').length; break; }
      }
      return idx;
    } catch { return el.value.length; }
  }
  function applySel(a, b) {
    try { el.setSelectionRange(Math.min(a, b), Math.max(a, b)); } catch { }
  }
  function isText() {
    return ['text', 'search', 'url', 'tel', 'password'].includes(String(el.type || 'text').toLowerCase());
  }

  el.addEventListener('mousedown', (ev) => {
    if (ev.button !== 0 || !isText()) return;
    anchor = idxFromClientX(ev.clientX);
    dragging = true;
    el.focus();
    applySel(anchor, anchor);
  }, true);

  // 监听 window 以便拖到输入框外也能正确钳制到首尾
  window.addEventListener('mousemove', (ev) => {
    if (!dragging) return;
    applySel(anchor, idxFromClientX(ev.clientX));
  }, true);
  window.addEventListener('mouseup', () => { dragging = false; }, true);

  // 双击选词；若点击处无单词字符则全选
  el.addEventListener('dblclick', (ev) => {
    if (!isText()) return;
    const idx = idxFromClientX(ev.clientX);
    const v = el.value;
    let s = idx, e = idx;
    while (s > 0 && /[A-Za-z0-9_]/.test(v[s - 1])) s--;
    while (e < v.length && /[A-Za-z0-9_]/.test(v[e])) e++;
    if (s === e) { s = 0; e = v.length; }
    applySel(s, e);
  }, true);

  // 三击全选
  el.addEventListener('click', (ev) => {
    if (isText() && ev.detail >= 3) applySel(0, el.value.length);
  }, true);
}

const panels = { setup: $('setup'), hall: $('hall'), battle: $('battle') };
enableClickCaret($('name'));
enableClickCaret($('chat-input'));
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
const SAVED_KEY = 'ps_saved_identities';
function saveIdentity(name, avatar, id) {
  sessionStorage.setItem(ID_KEY, JSON.stringify({ id, name, avatar }));
  // 新功能「玩家名持久化」：最近使用的 {name, avatar} 同时写入 localStorage，关闭窗口后仍可用于预填。
  try {
    const list = loadSavedIdentities().filter(x => x.name.toLowerCase() !== String(name).toLowerCase());
    list.unshift({ name: String(name), avatar });
    localStorage.setItem(SAVED_KEY, JSON.stringify(list.slice(0, 10)));
    populateSavedNames();
  } catch { }
}
function clearIdentity() { sessionStorage.removeItem(ID_KEY); }
function loadSavedIdentities() {
  try {
    const v = JSON.parse(localStorage.getItem(SAVED_KEY) || '[]');
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}
function populateSavedNames() {
  const box = $('saved-names');
  if (!box) return;
  const list = loadSavedIdentities().filter(x => x && x.name);
  box.innerHTML = list.length
    ? '<span class="lbl">最近的名字：</span>' + list.map(x =>
        `<button type="button" class="chip" data-name="${escapeHtml(x.name)}" aria-label="填入最近使用的名字 ${escapeHtml(x.name)}">${escapeHtml(x.name)}</button>`
      ).join('')
    : '';
  box.querySelectorAll('button.chip').forEach(b => {
    b.onclick = () => {
      $('name').value = b.dataset.name;
      $('name').focus();
    };
  });
}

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
  lastSig = ''; lastDamageCount = 0; lastLobbySig = ''; lastAutoKey = null;
  $('hall-who').textContent = `${name}（${(ROSTER.find(m => m.id === avatar) || {}).name || avatar}）`;
  // 清除上一场对局的结束态，避免下一场刚进入时闪现旧的「游戏结束」与返回按钮。
  $('winner').style.display = 'none';
  $('back-to-hall').style.display = 'none';
  showPanel('hall');
  poll();
  return true;
}

$('join').onclick = async () => {
  const name = $('name').value.trim() || '训练家';
  await enterLobby(name, chosen, myId);
};

// 新功能 UI 绑定：战斗记录导出 / 招式推荐助手（自动对战开关在 poll() 中读取）。
$('export-log').onclick = exportBattleLog;
$('recommend').onclick = recommendMove;

// ---- 退出大厅：回到选角色界面 ----
$('leave').onclick = async () => {
  if (myId) await fetch('/api/leave', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: myId }),
  }).catch(() => {});
  myId = null;
  clearIdentity();
  lastSig = ''; lastDamageCount = 0; lastLobbySig = ''; lastAutoKey = null;
  showPanel('setup');
};

// ---- 战斗结束后返回大厅：结束当前对局并以原身份重新进入大厅 ----
let switchingToHall = false;
async function backToHall() {
  const saved = loadSavedIdentities()[0];
  const ident = (sessionStorage.getItem(ID_KEY) ? JSON.parse(sessionStorage.getItem(ID_KEY) || 'null') : null);
  const name = (ident && ident.name) || (saved && saved.name);
  const avatar = (ident && ident.avatar) || (saved && saved.avatar) || 'pikachu';
  if (!name) { returnToLobby(); return; }
  switchingToHall = true;
  try {
    await enterLobby(name, avatar, myId);
  } finally {
    switchingToHall = false;
  }
}
$('back-to-hall').onclick = backToHall;

// ---- 刷新后自动回到大厅（替换掉服务器上的旧幽灵身份） ----
(async () => {
  populateSavedNames();
  let saved = null;
  try { saved = JSON.parse(sessionStorage.getItem(ID_KEY) || 'null'); } catch { }
  if (saved && saved.name) {
    const av = AVATARS.has(saved.avatar) ? saved.avatar : 'pikachu';
    chosen = av;
    await enterLobby(saved.name, av, saved.id);
  } else {
    // 新功能「玩家名持久化」：没有 session 身份时用上次用过的名字预填输入框。
    const recent = loadSavedIdentities();
    if (recent.length && recent[0].name) {
      $('name').value = recent[0].name;
      if (AVATARS.has(recent[0].avatar)) {
        chosen = recent[0].avatar;
        buildRoster();
      }
    }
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

// ---- 新功能：战斗记录导出 / 招式推荐助手 ----
// 导出与「战斗记录」同源：从 /api/state 的 logs 重建 st.lines，逐行生成中文文本。
function exportBattleLog() {
  if (!pid()) { alert('请先进入对战'); return; }
  fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json()).then(r => {
    if (!r || r.error || !r.matched) { alert('当前没有进行中的对战'); return; }
    const st = parseState(r.logs || [], r.slot || 'p1', r.name);
    const head = `宝可梦对战记录 · ${r.name} vs ${r.foeName || '对手'}\n导出时间：${new Date().toLocaleString('zh-CN')}\n\n`;
    const lines = st.lines.map(l => {
      const p = l.split('|');
      if (p[0] === 'move') return `${cnSpecies(p[1] || '')} 使用了 ${cnMove(p[2] || '')}！`;
      if (p[0] === '-damage') return `${cnSpecies(p[1] || '')} 受到了伤害`;
      if (p[0] === '-heal') return `${cnSpecies(p[1] || '')} 回复了体力`;
      if (p[0] === 'faint') return `${cnSpecies(p[1] || '')} 倒下了！`;
      if (p[0] === 'turn') return `—— 第 ${p[1]} 回合 ——`;
      if (p[0] === 'win') return `${p[1] || '玩家'} 获胜！游戏结束`;
      if (p[0] === 'switch') return `${cnSpecies((p[2] || '').split(',')[0])} 上场了！`;
      if (p[0] === 'cant') return `${cnSpecies(p[1] || '')} 无法行动`;
      if (p[0] === 'message') return p[1] || '';
      return l.replace(/\|/g, ' ');
    });
    const blob = new Blob([head + lines.join('\n') + '\n'], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = `battle-${pid()}.txt`;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
}

// 属性克制表（简化）：key 为攻击属性，value 为被其克制的属性列表。
const TYPE_ADVANTAGE = {
  '火': ['草', '冰', '虫', '钢'], '水': ['火', '地面', '岩石'], '草': ['水', '地面', '岩石'],
  '电': ['水', '飞行'], '冰': ['草', '地面', '飞行', '龙'], '格斗': ['一般', '冰', '岩石', '恶', '钢'],
  '毒': ['草', '妖精'], '地面': ['火', '电', '毒', '岩石', '钢'], '飞行': ['草', '格斗', '虫'],
  '超能力': ['格斗', '毒'], '虫': ['草', '超能力', '恶'], '岩石': ['火', '冰', '飞行', '虫'],
  '幽灵': ['超能力', '幽灵'], '龙': ['龙'], '恶': ['超能力', '幽灵'], '钢': ['冰', '岩石', '妖精'],
  '妖精': ['格斗', '龙', '恶'], '一般': [],
};
// 从对手角色 id 推断其属性（用于"克制火属性"这类中文提示）。
const AVATAR_TYPES = {
  charizard: '火', blastoise: '水', venusaur: '草', pikachu: '电', eevee: '一般',
  snorlax: '一般', mewtwo: '超能力', lucario: '格斗', garchomp: '地面',
  greninja: '水', mimikyu: '幽灵', corviknight: '飞行',
};
function recommendMove() {
  const el = $('recommend-hint');
  if (!pid()) { if (el) el.textContent = '请先进入对战'; return; }
  fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json()).then(r => {
    if (!r || r.error || !r.matched) { if (el) el.textContent = '当前没有进行中的对战'; return; }
    const moves = (r.request && r.request.type === 'move' && r.request.moves) ? r.request.moves.filter(m => !m.disabled) : [];
    if (!moves.length) { if (el) el.textContent = '当前没有可选的招式'; return; }
    const foeType = AVATAR_TYPES[r.foe && r.foe.avatar] || '';
    const score = (m) => {
      const info = infoByKey[toKey(m.name)];
      const power = (info && info.p) || 0;
      const type = (info && info.t) || '';
      let s = power;
      if (foeType && TYPE_ADVANTAGE[type] && TYPE_ADVANTAGE[type].includes(foeType)) s += 120;
      if (info && info.c === '变化') s -= 80;
      return s;
    };
    const best = moves.slice().sort((a, b) => score(b) - score(a))[0];
    const info = infoByKey[toKey(best.name)];
    const type = (info && info.t) || '';
    let reason = '';
    if (foeType && TYPE_ADVANTAGE[type] && TYPE_ADVANTAGE[type].includes(foeType)) {
      reason = `（克制${foeType}属性）`;
    } else if (info && info.p) {
      reason = `（威力 ${info.p}）`;
    }
    if (el) el.textContent = `推荐：${cnMove(best.name)}${reason} —— 仅供参考，请手动选择招式`;
  });
}

let lastSig = '', lastDamageCount = 0, lastMatchKey = null;
// 新功能「自动对战开关」去重守卫：同一回合/同一 request 只自动提交一次，避免重复出招。
let lastAutoKey = null;

function returnToLobby(msg) {
  myId = null; clearIdentity();
  lastSig = ''; lastDamageCount = 0; lastLobbySig = ''; lastMatchKey = null; lastAutoKey = null;
  showPanel('setup');
  $('name').value = '';
  alert(msg || '请重新进入大厅');
}

async function poll() {
  if (!pid()) return;
  const r = await fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json());
  if (r.error) {
    // 战斗结束返回大厅时旧身份正在切换，忽略这一拍的旧请求错误，避免误弹窗。
    if (switchingToHall) { setTimeout(poll, 300); return; }
    returnToLobby('服务器已重启，请重新进入大厅'); return;
  }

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
    $('back-to-hall').style.display = over ? 'block' : 'none';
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

  // 新功能「自动对战开关」：开启且本回合尚未提交时，自动出第一个可用招式。
  // 去重键同时包含回合号与 request 内容，确保同一回合/同一请求绝不重复提交。
  const autoBox = $('auto-battle');
  if (autoBox && autoBox.checked && r.matched && r.request && r.request.type === 'move') {
    const turnKey = (st.turn || '?') + '|' + reqSig;
    const available = (r.request.moves || []).filter(m => !m.disabled);
    if (available.length && turnKey !== lastAutoKey && !r.myMove) {
      lastAutoKey = turnKey;
      send('move ' + available[0].n);
    }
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

// ---- 窗口尺寸统一：所有实例都用同一固定尺寸，保证两个窗口一样大 ----
const WIN_W = 1100, WIN_H = 760;
async function applyUniformWindowSize() {
  try {
    const mod = await import('acde:window');
    mod.window.setBounds({ width: WIN_W, height: WIN_H });
  } catch { /* 平台不支持窗口尺寸时忽略 */ }
}
applyUniformWindowSize();

// ---- 打开第二个应用窗口（UI 按钮 / 总管动作共用）----
// 用于本地双人对战：两个独立窗口以不同身份进入同一大厅。
async function openSecondWindow() {
  await open('pokemon-showdown', { kind: 'open-second-window' }, { newWindow: true, size: [WIN_W, WIN_H] });
}
const openSecondBtn = $('open-second');
if (openSecondBtn) openSecondBtn.onclick = async () => {
  try {
    openSecondBtn.disabled = true;
    await openSecondWindow();
  } catch (e) {
    alert('打开第二个窗口失败：' + (e && e.message || e));
  } finally {
    openSecondBtn.disabled = false;
  }
};

// ---- 总管动作（actions.handle）----
// 打开第二个应用窗口：评测 Agent 通过总管动作调用，用于本地双人对战。
safeHandle('open_second_window', async () => {
  await openSecondWindow();
  return { ok: true, output: { opened: true } };
});

// 核心功能1：以指定身份加入大厅。
safeHandle('join_as', async (a) => {
  const name = String(a.name == null ? '' : String(a.name).trim());
  if (!name || name.length > 20) return { error: { code: 'INVALID_NAME', message: '名字长度需为 1-20 字' } };
  if (!AVATARS.has(a.avatar)) return { error: { code: 'INVALID_AVATAR', message: '角色 id 不在可选名单中' } };
  const ok = await enterLobby(name, a.avatar, myId);
  if (!ok) return { error: { code: 'JOIN_FAILED', message: '名字可能已被占用' } };
  return { ok: true, output: { playerId: pid(), name } };
});

// 核心功能1/2/4：只读大厅列表与聊天。
safeHandle('get_lobby', async () => {
  if (!pid()) return { error: { code: 'NOT_IN_LOBBY', message: '请先加入大厅' } };
  const r = await fetch('/api/lobby?player=' + encodeURIComponent(pid())).then(x => x.json());
  return { ok: true, output: { players: r.players || [], chat: r.chat || [] } };
});

// 核心功能2：向大厅玩家发起挑战（按 id 或名字，不区分大小写）。
safeHandle('send_challenge', async (a) => {
  if (!pid()) return { error: { code: 'NOT_IN_LOBBY', message: '请先加入大厅' } };
  if (!a.to) return { error: { code: 'INVALID_TARGET', message: '请指定挑战对象 to' } };
  const r = await fetch('/api/lobby?player=' + encodeURIComponent(pid())).then(x => x.json());
  const key = String(a.to).toLowerCase();
  const target = (r.players || []).find(p => p.id === a.to || String(p.name).toLowerCase() === key);
  if (!target) return { error: { code: 'TARGET_NOT_FOUND', message: '大厅中没有找到该玩家' } };
  await challenge(target.id);
  return { ok: true, output: { targetId: target.id, name: target.name } };
});

// 核心功能2：接受挑战。
safeHandle('accept_challenge', async () => {
  if (!pid()) return { error: { code: 'NOT_IN_LOBBY', message: '请先加入大厅' } };
  const r = await fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json());
  if (!r.challengeFrom) return { error: { code: 'NO_CHALLENGE', message: '当前没有待接受的对战挑战' } };
  await respond(true);
  return { ok: true, output: { accepted: true } };
});

// 核心功能2：拒绝挑战（可选动作）。
safeHandle('reject_challenge', async () => {
  if (!pid()) return { error: { code: 'NOT_IN_LOBBY', message: '请先加入大厅' } };
  const r = await fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json());
  if (!r.challengeFrom) return { error: { code: 'NO_CHALLENGE', message: '当前没有待拒绝的对战挑战' } };
  await respond(false);
  return { ok: true, output: { rejected: true } };
});

// 核心功能3：只读对战状态。
safeHandle('get_battle_state', async () => {
  if (!pid()) return { error: { code: 'NOT_IN_BATTLE', message: '请先加入大厅并开始对战' } };
  const r = await fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json());
  const st = parseState(r.logs || [], r.slot || 'p1', r.name);
  return {
    ok: true,
    output: {
      matched: !!r.matched, turn: st.turn, foeMove: r.foeMove || '',
      moves: (r.request && r.request.type === 'move') ? r.request.moves : [],
      logs: r.logs || [], me: st.me, foe: st.foe,
    },
  };
});

// 核心功能3：按序号或英文名出招。
safeHandle('choose_move', async (a) => {
  if (!pid()) return { error: { code: 'NOT_IN_BATTLE', message: '请先加入大厅并开始对战' } };
  if (!a.move) return { error: { code: 'INVALID_MOVE', message: '请指定招式 move' } };
  const r = await fetch('/api/state?player=' + encodeURIComponent(pid())).then(x => x.json());
  if (!r.matched || !r.request || r.request.type !== 'move') {
    return { error: { code: 'NO_MOVE_REQUEST', message: '当前没有待选择的招式请求' } };
  }
  let m = null;
  if (/^[1-4]$/.test(String(a.move))) {
    const n = Number(a.move);
    m = (r.request.moves || []).find(x => x.n === n && !x.disabled);
  } else {
    const key = String(a.move).toLowerCase();
    m = (r.request.moves || []).find(x => String(x.name).toLowerCase() === key && !x.disabled);
  }
  if (!m) return { error: { code: 'INVALID_MOVE', message: '招式不存在或已被禁用' } };
  await send('move ' + m.n);
  return { ok: true, output: { choice: 'move ' + m.n, name: m.name } };
});

// 核心功能4：发送大厅聊天，并刷新 UI。
safeHandle('send_chat', async (a) => {
  if (!pid()) return { error: { code: 'NOT_IN_LOBBY', message: '请先加入大厅' } };
  const text = String(a.text == null ? '' : a.text).trim().slice(0, 200);
  if (!text) return { error: { code: 'INVALID_TEXT', message: '消息不能为空' } };
  await fetch('/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: pid(), text }),
  });
  lastLobbySig = ''; pollLobby();
  return { ok: true, output: { sent: true } };
});

// 可选：退出大厅/对战，回到选角界面。
safeHandle('leave_lobby', async () => {
  if (pid()) await fetch('/api/leave', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ player: pid() }),
  }).catch(() => {});
  myId = null; clearIdentity();
  lastSig = ''; lastDamageCount = 0; lastLobbySig = ''; lastMatchKey = null; lastAutoKey = null;
  showPanel('setup');
  return { ok: true, output: { left: true } };
});

