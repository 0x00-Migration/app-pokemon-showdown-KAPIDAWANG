import http from 'node:http';
import { readFileSync, existsSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import path from 'node:path';

// 共享存储：Dopame 多开时每个窗口的后端跑在独立 namespace/进程里，
// 但 acdev 把 ~/.local/share/acde/storage/app-<id> 显式 bind 到每个窗口，
// 这是唯一跨窗口共享且持久的目录（hedgedoc 已验证）。大厅/挑战/聊天/对战日志
// 全部落在这里；对战引擎只在“接受挑战”的那个窗口进程里跑（game host），
// 另一窗口通过 commands 表把出招交给 host，再把 host 写的日志读回来显示。
let Sqlite: any;
try {
    Sqlite = (await import('bun:sqlite')).Database;
} catch {
    Sqlite = (await import('node:sqlite')).DatabaseSync;
}
const DATA_CANDIDATES = [
    path.join(homedir(), '.local', 'share', 'acde', 'storage', 'app-pokemon-showdown'),
    process.env.ACDE_APP_DATA,
    path.join(homedir(), '.local', 'share', 'acde', 'apps', 'pokemon-showdown'),
    path.join(homedir(), '.cache', 'pokemon-showdown-data'),
].filter(Boolean) as string[];
let db: any = null;
for (const d of DATA_CANDIDATES) {
    try {
        mkdirSync(d, { recursive: true });
        db = new Sqlite(path.join(d, 'ps.sqlite'));
        break;
    } catch { }
}
if (!db) throw new Error('找不到可写的共享数据目录');
db.exec('PRAGMA journal_mode = WAL');
db.exec('PRAGMA busy_timeout = 5000');
db.exec(`
CREATE TABLE IF NOT EXISTS ps_players (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, avatar TEXT NOT NULL,
  slot TEXT NOT NULL DEFAULT 'p1', game_id TEXT,
  challenge_to TEXT, challenge_from TEXT,
  pending_move TEXT, timer_at INTEGER, updated_at INTEGER
);
CREATE TABLE IF NOT EXISTS ps_chat (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, avatar TEXT, text TEXT, t INTEGER
);
CREATE TABLE IF NOT EXISTS ps_games (
  id TEXT PRIMARY KEY, p1_id TEXT, p2_id TEXT, host_token TEXT, created_at INTEGER
);
CREATE TABLE IF NOT EXISTS ps_logs (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT, player_id TEXT, line TEXT
);
CREATE TABLE IF NOT EXISTS ps_requests (
  game_id TEXT, player_id TEXT, summary_json TEXT, timer_at INTEGER,
  PRIMARY KEY (game_id, player_id)
);
CREATE TABLE IF NOT EXISTS ps_commands (
  seq INTEGER PRIMARY KEY AUTOINCREMENT,
  game_id TEXT, player_id TEXT, choice TEXT, applied INTEGER DEFAULT 0
);
`);

function all(sql: string, ...args: any[]): any[] {
    try { return db.query(sql).all(...args); } catch { return db.prepare(sql).all(...args); }
}
function one(sql: string, ...args: any[]): any {
    try { return db.query(sql).get(...args); } catch { return db.prepare(sql).get(...args); }
}
function run(sql: string, ...args: any[]) {
    try { return db.query(sql).run(...args); } catch { return db.prepare(sql).run(...args); }
}

// ---- 共享数据访问层 ----
type PlayerRow = {
    id: string; name: string; avatar: string; slot: string;
    game_id: string | null; challenge_to: string | null; challenge_from: string | null;
    pending_move: string | null; timer_at: number | null; updated_at: number;
};
function getPlayer(id: string): PlayerRow | undefined {
    return one('SELECT * FROM ps_players WHERE id=?', id);
}
function allPlayers(): PlayerRow[] {
    return all('SELECT * FROM ps_players');
}
function savePlayer(p: { id: string; name: string; avatar: string }) {
    run(`INSERT OR REPLACE INTO ps_players
         (id,name,avatar,slot,game_id,challenge_to,challenge_from,pending_move,timer_at,updated_at)
         VALUES (?,?,?,'p1',NULL,NULL,NULL,NULL,NULL,?)`,
        p.id, p.name, p.avatar, Date.now());
}
function deletePlayer(id: string) {
    run('DELETE FROM ps_players WHERE id=?', id);
}
function setField(id: string, field: string, value: any) {
    // field 只来自代码内常量，不接外部输入
    run(`UPDATE ps_players SET ${field}=?, updated_at=? WHERE id=?`, value, Date.now(), id);
}
function addChat(name: string, avatar: string, text: string) {
    run('INSERT INTO ps_chat (name,avatar,text,t) VALUES (?,?,?,?)', name, avatar, text, Date.now());
    const n = one('SELECT COUNT(*) AS n FROM ps_chat').n;
    if (n > 100) run('DELETE FROM ps_chat WHERE seq <= (SELECT seq FROM ps_chat ORDER BY seq DESC LIMIT 1 OFFSET 100)');
}
function getChat() {
    return all('SELECT name,avatar,text,t FROM ps_chat ORDER BY seq');
}
function createGameRow(id: string, p1: string, p2: string, token: string) {
    run('INSERT OR REPLACE INTO ps_games VALUES (?,?,?,?,?)', id, p1, p2, token, Date.now());
}
function getGameRow(id: string) {
    return one('SELECT * FROM ps_games WHERE id=?', id);
}
function deleteGameRow(id: string) {
    run('DELETE FROM ps_games WHERE id=?', id);
    run('DELETE FROM ps_logs WHERE game_id=?', id);
    run('DELETE FROM ps_requests WHERE game_id=?', id);
    run('DELETE FROM ps_commands WHERE game_id=?', id);
}
function addLog(gameId: string, playerId: string, line: string) {
    run('INSERT INTO ps_logs (game_id,player_id,line) VALUES (?,?,?)', gameId, playerId, line);
}
function getLogs(gameId: string, limit = 300): string[] {
    return all('SELECT line FROM ps_logs WHERE game_id=? ORDER BY seq DESC LIMIT ?', gameId, limit)
        .reverse().map(r => r.line as string);
}
function setRequest(gameId: string, playerId: string, summary: any, timerAt: number | null) {
    run(`INSERT OR REPLACE INTO ps_requests (game_id,player_id,summary_json,timer_at) VALUES (?,?,?,?)`,
        gameId, playerId, summary ? JSON.stringify(summary) : null, timerAt);
}
function getRequest(gameId: string, playerId: string) {
    const r = one('SELECT * FROM ps_requests WHERE game_id=? AND player_id=?', gameId, playerId);
    if (!r || !r.summary_json) return null;
    return { summary: JSON.parse(r.summary_json), timerAt: r.timer_at as number | null };
}
function clearRequest(gameId: string, playerId: string) {
    run('DELETE FROM ps_requests WHERE game_id=? AND player_id=?', gameId, playerId);
}
function addCommand(gameId: string, playerId: string, choice: string) {
    run('INSERT INTO ps_commands (game_id,player_id,choice,applied) VALUES (?,?,?,0)', gameId, playerId, choice);
}
function pendingCommands(gameId: string) {
    return all('SELECT * FROM ps_commands WHERE game_id=? AND applied=0 ORDER BY seq', gameId);
}
function markCommand(seq: number) {
    run('UPDATE ps_commands SET applied=1 WHERE seq=?', seq);
}

// 加载原版对战引擎（ESM 项目里用 createRequire 才能 require CJS 模块）
const require = createRequire(import.meta.url);
const DIR = path.dirname(fileURLToPath(import.meta.url));
const candidates = [
    path.join(DIR, 'public', 'upstream', 'dist', 'sim', 'index.js'),
    path.join(DIR, 'upstream', 'dist', 'sim', 'index.js'),
    path.join(DIR, '..', 'web', 'upstream', 'dist', 'sim', 'index.js'),
];
const simPath = candidates.find(p => { try { return !!require.resolve(p); } catch { return false; } });
if (!simPath) throw new Error('找不到对战引擎，请确认 upstream/dist 或 public/upstream/dist 存在');
const SIM = require(simPath);
const { BattleStream, getPlayerStreams, Teams } = SIM;

const HERO_SETS: Record<string, any> = {
    pikachu: { species: 'Pikachu', ability: 'Lightning Rod', item: 'Light Ball', moves: ['Thunderbolt', 'Volt Tackle', 'Quick Attack', 'Iron Tail'], teraType: 'Electric' },
    charizard: { species: 'Charizard', ability: 'Blaze', item: 'Heavy-Duty Boots', moves: ['Flamethrower', 'Air Slash', 'Dragon Pulse', 'Roost'], teraType: 'Fire' },
    blastoise: { species: 'Blastoise', ability: 'Torrent', item: 'Leftovers', moves: ['Hydro Pump', 'Ice Beam', 'Dark Pulse', 'Rapid Spin'], teraType: 'Water' },
    venusaur: { species: 'Venusaur', ability: 'Overgrow', item: 'Big Root', moves: ['Solar Beam', 'Sludge Bomb', 'Sleep Powder', 'Giga Drain'], teraType: 'Grass' },
    eevee: { species: 'Eevee', ability: 'Adaptability', item: 'Eviolite', moves: ['Double-Edge', 'Quick Attack', 'Bite', 'Sand Attack'], teraType: 'Normal' },
    snorlax: { species: 'Snorlax', ability: 'Thick Fat', item: 'Leftovers', moves: ['Body Slam', 'Crunch', 'Earthquake', 'Rest'], teraType: 'Normal' },
    mewtwo: { species: 'Mewtwo', ability: 'Pressure', item: 'Life Orb', moves: ['Psystrike', 'Ice Beam', 'Shadow Ball', 'Recover'], teraType: 'Psychic' },
    lucario: { species: 'Lucario', ability: 'Inner Focus', item: 'Life Orb', moves: ['Aura Sphere', 'Flash Cannon', 'Extreme Speed', 'Swords Dance'], teraType: 'Fighting' },
    garchomp: { species: 'Garchomp', ability: 'Rough Skin', item: 'Leftovers', moves: ['Earthquake', 'Dragon Claw', 'Fire Fang', 'Swords Dance'], teraType: 'Ground' },
    greninja: { species: 'Greninja', ability: 'Protean', item: 'Leftovers', moves: ['Hydro Pump', 'Dark Pulse', 'Ice Beam', 'U-turn'], teraType: 'Water' },
    mimikyu: { species: 'Mimikyu', ability: 'Disguise', item: 'Leftovers', moves: ['Shadow Claw', 'Play Rough', 'Shadow Sneak', 'Swords Dance'], teraType: 'Ghost' },
    corviknight: { species: 'Corviknight', ability: 'Pressure', item: 'Leftovers', moves: ['Brave Bird', 'Iron Head', 'Roost', 'Defog'], teraType: 'Flying' },
};

function buildTeam(avatar: string): string {
    const hero = HERO_SETS[avatar] || HERO_SETS.pikachu;
    const mon = {
        name: hero.species, species: hero.species, gender: 'M', level: 100,
        moves: hero.moves, ability: hero.ability, item: hero.item, teraType: hero.teraType,
        ivs: { hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31 },
        evs: { hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0 },
        nature: 'Serious',
    };
    return Teams.pack([mon]);
}
const WEB_DIR = existsSync(path.join(DIR, 'index.html')) ? DIR : path.join(DIR, '..', 'web');
const SPRITE_DIR = [path.join(DIR, 'public', 'sprites'), path.join(WEB_DIR, 'sprites')].find(existsSync)
    || path.join(WEB_DIR, 'sprites');

const CHOICE_TIMEOUT_MS = 30_000;
const HOST_TOKEN = Math.random().toString(36).slice(2);

function summarize(r: any) {
    if (!r) return null;
    const forceSwitch = !!(r.forceSwitch && r.forceSwitch.some(Boolean));
    const type = (forceSwitch || r.requestType === 'switch') ? 'switch' : 'move';
    const moves = (((r.active && r.active[0] && r.active[0].moves) || []).map((m: any, i: number) => ({
        n: i + 1, name: m.move, disabled: !!m.disabled,
    })));
    const bench = ((r.side && r.side.pokemon) || []).map((p: any, i: number) => ({
        n: i + 1, name: p.ident, alive: p.condition !== '0 fnt' && !p.active,
    }));
    return { type, moves, bench };
}

// host 进程里的玩家运行时对象（引擎流/定时器只在本进程有意义）
type LiveP = {
    id: string; name: string; avatar: string; slot: 'p1' | 'p2';
    request: any; game?: Game; timer?: ReturnType<typeof setTimeout> | null;
};
const liveGames = new Map<string, Game>();

function liveFrom(row: PlayerRow): LiveP {
    return { id: row.id, name: row.name, avatar: row.avatar, slot: 'p1', request: null, timer: null };
}

class Game {
    id: string;
    stream: any;
    side: any;
    p1: LiveP;
    p2: LiveP;
    ended = false;
    constructor(p1row: PlayerRow, p2row: PlayerRow) {
        this.id = 'g' + Math.random().toString(36).slice(2);
        this.p1 = liveFrom(p1row);
        this.p2 = liveFrom(p2row);
        this.p1.slot = 'p1'; this.p2.slot = 'p2';
        this.p1.game = this; this.p2.game = this;
        createGameRow(this.id, p1row.id, p2row.id, HOST_TOKEN);
        setField(p1row.id, 'game_id', this.id);
        setField(p2row.id, 'game_id', this.id);
        setField(p1row.id, 'slot', 'p1');
        setField(p2row.id, 'slot', 'p2');
        liveGames.set(this.id, this);
        this.stream = new BattleStream({ keepAlive: true });
        this.side = getPlayerStreams(this.stream);
        void this.stream.write(
            '>start {"formatid":"gen9customgame"}\n' +
            '>player p1 ' + JSON.stringify({ name: p1row.name, team: buildTeam(p1row.avatar) }) + '\n' +
            '>player p2 ' + JSON.stringify({ name: p2row.name, team: buildTeam(p2row.avatar) }) + '\n'
        );
        this.listen(this.side.p1, this.p1);
        this.listen(this.side.p2, this.p2);
        this.listen(this.side.omniscient, null);
    }
    async listen(s: any, p: LiveP | null) {
        for await (const chunk of s) {
            for (const line of chunk.split('\n')) {
                if (!line) continue;
                // 只从 omniscient 流记录全局日志一次：p1/p2/omniscient 三条流
                // 都会收到 |turn|/|move|/|-damage|/|switch| 等全局行，若每条流都
                // addLog 会把同一行写 3 遍。omniscient 能看到双方全部事件，用它作唯一日志源。
                if (!p) addLog(this.id, '', line);
                if (line.startsWith('|request|')) {
                    if (p) {
                        try {
                            const req = JSON.parse(line.slice(9));
                            if (req.teamPreview) {
                                p.request = null;
                                setRequest(this.id, p.id, null, null);
                                this.side[p.slot].write('team 1');
                            } else {
                                p.request = req;
                                const at = Date.now() + CHOICE_TIMEOUT_MS;
                                setRequest(this.id, p.id, summarize(req), at);
                                setField(p.id, 'timer_at', at);
                                this.armTimer(p);
                            }
                        } catch { }
                    }
                } else if (line.startsWith('|turn|')) {
                    // 新回合开始：清掉上一回合双方"已出招"标记
                    if (this.p1.game) setField(this.p1.id, 'pending_move', null);
                    if (this.p2.game) setField(this.p2.id, 'pending_move', null);
                    setField(this.p1.id, 'timer_at', null);
                    setField(this.p2.id, 'timer_at', null);
                } else if (line.startsWith('|win|') || line.startsWith('|tie|')) {
                    this.ended = true;
                } else if (p && line.startsWith('|move|')) {
                    const parts = line.split('|');
                    const who = (parts[2] || '').split(':')[0].slice(0, 2);
                    const move = parts[3] || '';
                    if (who === 'p1' || who === 'p2') {
                        const owner = who === 'p1' ? this.p1 : this.p2;
                        setField(owner.id, 'pending_move', move);
                    }
                }
            }
        }
    }
    armTimer(p: LiveP) {
        this.clearTimer(p);
        p.timer = setTimeout(() => {
            p.timer = null;
            if (this.ended) return;
            if (getRequest(this.id, p.id) && p.request) {
                addLog(this.id, p.id, '|message|' + p.name + ' 超时未选择，视为放弃选择，系统自动出招！');
                this.choose(p, 'default');
            }
        }, CHOICE_TIMEOUT_MS);
    }
    clearTimer(p: LiveP) {
        if (p.timer) { clearTimeout(p.timer); p.timer = null; }
    }
    choose(p: LiveP, choice: string) {
        this.clearTimer(p);
        const req = p.request;
        if (req && choice.startsWith('move ')) {
            const idx = parseInt(choice.slice(5), 10) - 1;
            const rawMoves = (req.active && req.active[0] && req.active[0].moves) || req.moves;
            const m = rawMoves && rawMoves[idx];
            if (m) setField(p.id, 'pending_move', m.move || m.name);
        }
        this.side[p.slot].write(choice);
        p.request = null;
        clearRequest(this.id, p.id);
        setField(p.id, 'timer_at', null);
    }
    liveBy(id: string): LiveP | undefined {
        return this.p1.id === id ? this.p1 : (this.p2.id === id ? this.p2 : undefined);
    }
}

// host 定期把别处窗口写入的 choice 应用到引擎（150ms，足够实时）
setInterval(() => {
    for (const game of liveGames.values()) {
        for (const c of pendingCommands(game.id)) {
            const p = game.liveBy(c.player_id);
            if (p) game.choose(p, String(c.choice || 'move 1'));
            markCommand(c.seq);
        }
    }
}, 150);

function body(req: http.IncomingMessage): Promise<any> {
    return new Promise(res => {
        let s = '';
        req.on('data', c => { s += c; });
        req.on('end', () => { try { res(JSON.parse(s || '{}')); } catch { res({}); } });
    });
}

const PORT = Number(process.env.PORT) || 8000;

const server = http.createServer(async (req, res) => {
    const u = new URL(req.url || '/', 'http://localhost');
    const json = (o: any) => {
        res.writeHead(200, { 'Content-Type': 'application/json; charset=utf-8' });
        res.end(JSON.stringify(o));
    };
    try {
        if (u.pathname === '/' || u.pathname === '/index.html') {
            res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
            res.end(readFileSync(path.join(WEB_DIR, 'index.html')));
            return;
        }
        if (u.pathname.startsWith('/src/')) {
            res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
            res.end(readFileSync(path.join(WEB_DIR, u.pathname)));
            return;
        }
        if (u.pathname.startsWith('/sprites/')) {
            const fp = path.join(SPRITE_DIR, path.basename(u.pathname));
            if (existsSync(fp)) {
                res.writeHead(200, { 'Content-Type': 'image/gif' });
                res.end(readFileSync(fp));
                return;
            }
        }
        if (u.pathname.startsWith('/app/')) {
            const rel = u.pathname.replace(/^\/app\/[^/]+\//, '');
            const fp = path.join(WEB_DIR, rel);
            if (existsSync(fp)) {
                res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
                res.end(readFileSync(fp));
                return;
            }
        }

        // ---- 进入大厅 ----
        if (u.pathname === '/api/join' && req.method === 'POST') {
            const b = await body(req);
            const name = String(b.name || '训练家').trim().slice(0, 20);
            const replace = String(b.replace || '');
            const dup = allPlayers().some(p =>
                p.id !== replace && p.name.trim().toLowerCase() === name.toLowerCase()
            );
            if (dup) { json({ error: '这个名字已被其他玩家使用，请换一个名字' }); return; }
            const id = Math.random().toString(36).slice(2);
            const avatar = /^[a-z0-9-]+$/.test(String(b.avatar || '')) ? String(b.avatar) : 'pikachu';
            if (replace) {
                const old = getPlayer(replace);
                if (old) {
                    if (old.challenge_to) { const f = getPlayer(old.challenge_to); if (f) setField(f.id, 'challenge_from', null); }
                    if (old.challenge_from) { const f = getPlayer(old.challenge_from); if (f) setField(f.id, 'challenge_to', null); }
                    deletePlayer(replace);
                }
            }
            savePlayer({ id, name, avatar });
            json({ playerId: id, avatar });
            return;
        }

        // ---- 在线玩家列表 ----
        if (u.pathname === '/api/lobby') {
            const me = u.searchParams.get('player') || '';
            const list = allPlayers()
                .filter(p => p.id !== me && !p.game_id)
                .map(p => ({ id: p.id, name: p.name, avatar: p.avatar, busy: !!p.challenge_to }));
            json({ players: list, chat: getChat() });
            return;
        }

        // ---- 发起挑战 ----
        if (u.pathname === '/api/challenge' && req.method === 'POST') {
            const b = await body(req);
            const me = getPlayer(String(b.player || ''));
            const target = getPlayer(String(b.to || ''));
            if (!me || !target || me.id === target.id || me.game_id || target.game_id) {
                json({ ok: false, error: '无法发起挑战' }); return;
            }
            setField(me.id, 'challenge_to', target.id);
            setField(target.id, 'challenge_from', me.id);
            addChat('系统', '', `${me.name} 向 ${target.name} 发起了对战挑战！`);
            json({ ok: true });
            return;
        }

        // ---- 接受 / 拒绝挑战 ----
        if (u.pathname === '/api/respond' && req.method === 'POST') {
            const b = await body(req);
            const me = getPlayer(String(b.player || ''));
            const accept = !!b.accept;
            if (!me || !me.challenge_from) { json({ ok: false }); return; }
            const foe = getPlayer(me.challenge_from);
            setField(me.id, 'challenge_from', null);
            if (foe) setField(foe.id, 'challenge_to', null);
            if (accept && foe && !foe.game_id && !me.game_id) {
                new Game(foe, me); // 发起者是 p1，接受者是 p2（本进程成为 host）
                addChat('系统', '', `${me.name} 接受了挑战，对战开始！`);
            } else if (foe) {
                addChat('系统', '', `${me.name} 拒绝了挑战。`);
            }
            json({ ok: true });
            return;
        }

        // ---- 大厅聊天 ----
        if (u.pathname === '/api/chat' && req.method === 'POST') {
            const b = await body(req);
            const me = getPlayer(String(b.player || ''));
            const text = String(b.text || '').trim().slice(0, 200);
            if (me && text) addChat(me.name, me.avatar, text);
            json({ ok: !!(me && text) });
            return;
        }

        // ---- 退出大厅/对战 ----
        if (u.pathname === '/api/leave' && req.method === 'POST') {
            const b = await body(req);
            const p = getPlayer(String(b.player || ''));
            if (p) {
                if (p.challenge_to) { const f = getPlayer(p.challenge_to); if (f) setField(f.id, 'challenge_from', null); }
                if (p.challenge_from) { const f = getPlayer(p.challenge_from); if (f) setField(f.id, 'challenge_to', null); }
                if (p.game_id) {
                    const g = getGameRow(p.game_id);
                    if (g) {
                        const foeId = g.p1_id === p.id ? g.p2_id : g.p1_id;
                        const foe = getPlayer(foeId);
                        addLog(p.game_id, '', '|message|' + p.name + ' 离开了对战');
                        setField(foeId, 'game_id', null);
                        setField(foeId, 'pending_move', null);
                        setField(foeId, 'timer_at', null);
                        const live = liveGames.get(p.game_id);
                        if (live) { live.clearTimer(live.p1); live.clearTimer(live.p2); liveGames.delete(p.game_id); }
                        if (foe) addChat('系统', '', `${p.name} 离开了对战，${foe.name} 的对局已结束。`);
                    }
                    deleteGameRow(p.game_id);
                }
                deletePlayer(p.id);
            }
            json({ ok: !!p });
            return;
        }

        // ---- 对战状态（两个窗口的后端都从共享库读，行为一致） ----
        if (u.pathname === '/api/state') {
            const p = getPlayer(u.searchParams.get('player') || '');
            if (!p) { json({ error: '未找到玩家，请刷新重新进入大厅' }); return; }
            let foe: PlayerRow | undefined;
            let logs: string[] = [];
            let request: any = null;
            let timerAt: number | null = null;
            if (p.game_id) {
                const g = getGameRow(p.game_id);
                if (g) {
                    const foeId = g.p1_id === p.id ? g.p2_id : g.p1_id;
                    foe = getPlayer(foeId);
                    logs = getLogs(p.game_id, 300);
                    const rq = getRequest(p.game_id, p.id);
                    request = rq ? rq.summary : null;
                    timerAt = rq ? rq.timerAt : p.timer_at;
                }
            }
            const resolve = (id: string | null) => {
                if (!id) return null;
                const f = getPlayer(id);
                return f ? { id: f.id, name: f.name, avatar: f.avatar } : null;
            };
            json({
                name: p.name, avatar: p.avatar, slot: p.slot, foeName: foe ? foe.name : null,
                matched: !!p.game_id,
                myMove: p.pending_move || null,
                foeMove: foe ? (foe.pending_move || null) : null,
                timerAt: timerAt || null,
                challengeFrom: resolve(p.challenge_from),
                challengeTo: resolve(p.challenge_to),
                foe: foe ? { name: foe.name, avatar: foe.avatar } : null,
                logs, request,
            });
            return;
        }

        // ---- 出招 / 换人：写入共享 commands，由 host 进程应用 ----
        if (u.pathname === '/api/move' && req.method === 'POST') {
            const b = await body(req);
            const p = getPlayer(String(b.player || ''));
            if (p && p.game_id) addCommand(p.game_id, p.id, String(b.choice || 'move 1'));
            json({ ok: !!(p && p.game_id) });
            return;
        }
        json({ error: 'not found' });
    } catch (e: any) {
        json({ error: String(e && e.message || e) });
    }
});

server.listen(PORT, () => console.log('battle server on http://localhost:' + PORT));
