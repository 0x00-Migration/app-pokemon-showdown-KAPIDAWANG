import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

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

// 玩家在选人界面挑的角色 = 进入对战时首发的宝可梦
// 每个角色一套 gen9 可用配置；等级统一 100，血量由种族值决定，天然不同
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
    // 单只队伍：玩家选的角色就是全部战力，倒下即判定胜负。
    // 个体值固定 31、努力值 0、性格中性 —— 与原版种族值 HP 公式完全一致。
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

type P = {
    id: string; name: string; avatar: string; slot: 'p1' | 'p2';
    logs: string[]; request: any; game?: Game;
    challengeTo?: string | null; challengeFrom?: string | null;
    // 本回合已出的招式（服务端记录，双方都能看到对方的）
    pendingMove?: string | null;
    timer?: ReturnType<typeof setTimeout> | null;
    timerAt?: number | null;
};

const players = new Map<string, P>();
const lobbyChat: { name: string; avatar: string; text: string; t: number }[] = [];
const MAX_CHAT = 100;

// 30 秒内不选择 = 放弃出招，自动使用引擎默认招式
const CHOICE_TIMEOUT_MS = 30_000;

// 把引擎给的 |request| 精简成前端能用的按钮列表
function summarize(r: any) {
    if (!r) return null;
    // 引擎用 forceSwitch 表示"强制换人"；部分版本也有 requestType:'switch'
    const forceSwitch = !!(r.forceSwitch && r.forceSwitch.some(Boolean));
    const type = (forceSwitch || r.requestType === 'switch') ? 'switch' : 'move';
    const moves = (((r.active && r.active[0] && r.active[0].moves) || []).map((m: any, i: number) => ({
        n: i + 1, name: m.move, disabled: !!m.disabled,
    })));
    // 候选换上场的宝可梦：未倒下且不是当前在场；n 用原始下标，匹配 "switch N"
    const bench = ((r.side && r.side.pokemon) || []).map((p: any, i: number) => ({
        n: i + 1, name: p.ident, alive: p.condition !== '0 fnt' && !p.active,
    }));
    return { type, moves, bench };
}

// 一局对战：两个玩家 + 一个引擎流
class Game {
    stream: any;
    side: any;
    constructor(public p1: P, public p2: P) {
        p1.slot = 'p1'; p2.slot = 'p2';
        p1.game = this; p2.game = this;
        this.stream = new BattleStream({ keepAlive: true });
        this.side = getPlayerStreams(this.stream);
        // customgame 允许指定队伍；每人第一只就是自己选的角色
        void this.stream.write(
            '>start {"formatid":"gen9customgame"}\n' +
            '>player p1 ' + JSON.stringify({ name: p1.name, team: buildTeam(p1.avatar) }) + '\n' +
            '>player p2 ' + JSON.stringify({ name: p2.name, team: buildTeam(p2.avatar) }) + '\n'
        );
        this.listen(this.side.p1, p1);
        this.listen(this.side.p2, p2);
        this.listen(this.side.omniscient, null);
    }
    async listen(s: any, p: P | null) {
        for await (const chunk of s) {
            for (const line of chunk.split('\n')) {
                if (line.startsWith('|request|')) {
                    if (p) {
                        try {
                            const req = JSON.parse(line.slice(9));
                            if (req.teamPreview) {
                                // 队伍预览阶段自动选第一位（即玩家选的角色）上场
                                p.request = null;
                                this.side[p.slot].write('team 1');
                            } else {
                                p.request = req;
                                // 每次轮到出招，启动 30 秒倒计时
                                this.armTimer(p);
                            }
                        } catch { }
                    }
                } else if (line) {
                    // 新回合开始：清掉上一回合双方"已出招"标记
                    if (line.startsWith('|turn|')) {
                        this.p1.pendingMove = null;
                        this.p2.pendingMove = null;
                    }
                    if (p) {
                        p.logs.push(line);
                        // |move| 行：记录该玩家本回合已出的招式，让对手也能看到
                        if (line.startsWith('|move|')) {
                            const parts = line.split('|');
                            const who = (parts[2] || '').split(':')[0].slice(0, 2);
                            const move = parts[3] || '';
                            if (who === 'p1' || who === 'p2') {
                                const owner = who === 'p1' ? this.p1 : this.p2;
                                owner.pendingMove = move;
                            }
                        }
                    }
                }
            }
        }
    }
    // 30 秒未出招 → 自动放弃，引擎按默认招式继续
    armTimer(p: P) {
        this.clearTimer(p);
        p.timerAt = Date.now() + CHOICE_TIMEOUT_MS;
        p.timer = setTimeout(() => {
            p.timer = null; p.timerAt = null;
            if (p.game === this && p.request && !this.ended) {
                p.logs.push('|message|' + p.name + ' 超时未选择，视为放弃选择，系统自动出招！');
                this.side[p.slot].write('default');
                p.request = null;
            }
        }, CHOICE_TIMEOUT_MS);
    }
    clearTimer(p: P) {
        if (p.timer) { clearTimeout(p.timer); p.timer = null; }
        p.timerAt = null;
    }
    get ended(): boolean {
        return this.p1.logs.some(l => l.startsWith('|win|') || l.startsWith('|tie|'));
    }
    choose(p: P, choice: string) {
        this.clearTimer(p);
        // 记录玩家实际选的招式编号对应的招式名
        const req = p.request;
        if (req && choice.startsWith('move ')) {
            const idx = parseInt(choice.slice(5), 10) - 1;
            const rawMoves = (req.active && req.active[0] && req.active[0].moves) || req.moves;
            const m = rawMoves && rawMoves[idx];
            if (m) p.pendingMove = m.move || m.name;
        }
        this.side[p.slot].write(choice);
        p.request = null;
    }
}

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

        // ---- 进入大厅：选好名字和角色后登记 ----
        if (u.pathname === '/api/join' && req.method === 'POST') {
            const b = await body(req);
            const name = String(b.name || '训练家').trim().slice(0, 20);
            // 两个玩家不能取同样的名字（忽略大小写）
            const replace = String(b.replace || '');
            const dup = [...players.values()].some(p =>
                p.id !== replace && p.name.trim().toLowerCase() === name.toLowerCase()
            );
            if (dup) { json({ error: '这个名字已被其他玩家使用，请换一个名字' }); return; }
            const id = Math.random().toString(36).slice(2);
            const avatar = /^[a-z0-9-]+$/.test(String(b.avatar || '')) ? String(b.avatar) : 'pikachu';
            // 替换旧身份：刷新/复制标签页时不留下幽灵玩家
            if (replace) {
                const old = players.get(replace);
                if (old) {
                    if (old.challengeTo) { const f = players.get(old.challengeTo); if (f) f.challengeFrom = null; }
                    if (old.challengeFrom) { const f = players.get(old.challengeFrom); if (f) f.challengeTo = null; }
                    players.delete(replace);
                }
            }
            const p: P = {
                id, name, avatar,
                slot: 'p1', logs: [], request: null,
            };
            players.set(id, p);
            json({ playerId: id, avatar });
            return;
        }

        // ---- 大厅：在线玩家列表（可挑战的人） ----
        if (u.pathname === '/api/lobby') {
            const me = u.searchParams.get('player') || '';
            const list = [...players.values()]
                .filter(p => p.id !== me && !p.game)
                .map(p => ({ id: p.id, name: p.name, avatar: p.avatar, busy: !!p.challengeTo }));
            json({ players: list, chat: lobbyChat.slice(-MAX_CHAT) });
            return;
        }

        // ---- 发起挑战 ----
        if (u.pathname === '/api/challenge' && req.method === 'POST') {
            const b = await body(req);
            const me = players.get(String(b.player || ''));
            const target = players.get(String(b.to || ''));
            if (!me || !target || me === target || me.game || target.game) {
                json({ ok: false, error: '无法发起挑战' }); return;
            }
            me.challengeTo = target.id;
            target.challengeFrom = me.id;
            lobbyChat.push({ name: '系统', avatar: '', text: `${me.name} 向 ${target.name} 发起了对战挑战！`, t: Date.now() });
            json({ ok: true });
            return;
        }

        // ---- 接受 / 拒绝挑战 ----
        if (u.pathname === '/api/respond' && req.method === 'POST') {
            const b = await body(req);
            const me = players.get(String(b.player || ''));
            const accept = !!b.accept;
            if (!me || !me.challengeFrom) { json({ ok: false }); return; }
            const foe = players.get(me.challengeFrom);
            me.challengeFrom = null;
            if (foe) foe.challengeTo = null;
            if (accept && foe && !foe.game && !me.game) {
                new Game(foe, me); // 发起者是 p1，接受者是 p2
                lobbyChat.push({ name: '系统', avatar: '', text: `${me.name} 接受了挑战，对战开始！`, t: Date.now() });
            } else if (foe) {
                lobbyChat.push({ name: '系统', avatar: '', text: `${me.name} 拒绝了挑战。`, t: Date.now() });
            }
            json({ ok: true });
            return;
        }

        // ---- 大厅聊天 ----
        if (u.pathname === '/api/chat' && req.method === 'POST') {
            const b = await body(req);
            const me = players.get(String(b.player || ''));
            const text = String(b.text || '').trim().slice(0, 200);
            if (me && text) {
                lobbyChat.push({ name: me.name, avatar: me.avatar, text, t: Date.now() });
                if (lobbyChat.length > MAX_CHAT) lobbyChat.splice(0, lobbyChat.length - MAX_CHAT);
            }
            json({ ok: !!(me && text) });
            return;
        }

        // ---- 退出大厅/对战：清除该玩家的身份 ----
        if (u.pathname === '/api/leave' && req.method === 'POST') {
            const b = await body(req);
            const p = players.get(String(b.player || ''));
            if (p) {
                if (p.game) p.game.clearTimer(p);
                // 清理挑战关系
                if (p.challengeTo) { const f = players.get(p.challengeTo); if (f) f.challengeFrom = null; }
                if (p.challengeFrom) { const f = players.get(p.challengeFrom); if (f) f.challengeTo = null; }
                players.delete(p.id);
            }
            json({ ok: !!p });
            return;
        }

        // ---- 对战状态 ----
        if (u.pathname === '/api/state') {
            const p = players.get(u.searchParams.get('player') || '');
            if (!p) { json({ error: '未找到玩家，请刷新重新进入大厅' }); return; }
            const foe = p.game ? (p.game.p1 === p ? p.game.p2 : p.game.p1) : null;
            json({
                name: p.name, avatar: p.avatar, slot: p.slot, foeName: foe ? foe.name : null,
                matched: !!p.game,
                // 双方本回合已出的招式（对手出招实时可见）
                myMove: p.pendingMove || null,
                foeMove: foe ? (foe.pendingMove || null) : null,
                // 30 秒出招倒计时截止时间戳（毫秒），前端据此显示剩余秒数
                timerAt: p.timerAt || null,
                challengeFrom: p.challengeFrom ? (() => {
                    const f = players.get(p.challengeFrom!);
                    return f ? { id: f.id, name: f.name, avatar: f.avatar } : null;
                })() : null,
                challengeTo: p.challengeTo ? (() => {
                    const f = players.get(p.challengeTo!);
                    return f ? { id: f.id, name: f.name } : null;
                })() : null,
                foe: foe ? { name: foe.name, avatar: foe.avatar } : null,
                logs: p.logs.slice(-300), request: summarize(p.request),
            });
            return;
        }

        // ---- 出招 / 换人 ----
        if (u.pathname === '/api/move' && req.method === 'POST') {
            const b = await body(req);
            const p = players.get(String(b.player || ''));
            if (p && p.game) p.game.choose(p, String(b.choice || 'move 1'));
            json({ ok: !!(p && p.game) });
            return;
        }
        json({ error: 'not found' });
    } catch (e: any) {
        json({ error: String(e && e.message || e) });
    }
});

server.listen(PORT, () => console.log('battle server on http://localhost:' + PORT));
