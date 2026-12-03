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
const { BattleStream, getPlayerStreams } = SIM;
const WEB_DIR = existsSync(path.join(DIR, 'index.html')) ? DIR : path.join(DIR, '..', 'web');
// 角色精灵图：本地在 public/sprites，平台 build 后在 .acde/web/sprites
const SPRITE_DIR = [path.join(DIR, 'public', 'sprites'), path.join(WEB_DIR, 'sprites')].find(existsSync)
    || path.join(WEB_DIR, 'sprites');

type P = {
    id: string; name: string; avatar: string; slot: 'p1' | 'p2';
    logs: string[]; request: any; game?: Game;
};

const players = new Map<string, P>();
const waiting: string[] = [];

// 把引擎给的 |request| 精简成前端能用的按钮列表
function summarize(r: any) {
    if (!r) return null;
    const moves = (((r.active && r.active[0] && r.active[0].moves) || []).map((m: any, i: number) => ({
        n: i + 1, name: m.move, disabled: !!m.disabled,
    })));
    return {
        type: r.requestType || 'move',
        moves,
        bench: r.requestType === 'switch'
            ? ((r.side && r.side.pokemon || []).map((p: any, i: number) => ({
                n: i + 1, name: p.ident, alive: p.condition !== '0 fnt',
            })))
            : [],
    };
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
        void this.stream.write(
            '>start {"formatid":"gen9randombattle"}\n' +
            '>player p1 {"name":' + JSON.stringify(p1.name) + '}\n' +
            '>player p2 {"name":' + JSON.stringify(p2.name) + '}\n'
        );
        this.listen(this.side.p1, p1);
        this.listen(this.side.p2, p2);
        this.listen(this.side.omniscient, null);
    }
    async listen(s: any, p: P | null) {
        for await (const chunk of s) {
            for (const line of chunk.split('\n')) {
                if (line.startsWith('|request|')) {
                    if (p) { try { p.request = JSON.parse(line.slice(9)); } catch { } }
                } else if (line && p) {
                    p.logs.push(line);
                }
            }
        }
    }
    choose(p: P, choice: string) {
        this.side[p.slot].write(choice);
        p.request = null;
    }
}

// 大厅：凑够两个人就开一局
function match() {
    while (waiting.length >= 2) {
        const a = players.get(waiting.shift()!)!;
        const b = players.get(waiting.shift()!)!;
        if (!a.game && !b.game) new Game(a, b);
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
        if (u.pathname === '/api/join' && req.method === 'POST') {
            const b = await body(req);
            const id = Math.random().toString(36).slice(2);
            const avatar = /^[a-z0-9]+$/.test(String(b.avatar || '')) ? String(b.avatar) : 'pikachu';
            const p: P = {
                id, name: String(b.name || '训练家').slice(0, 20), avatar,
                slot: 'p1', logs: [], request: null,
            };
            players.set(id, p);
            waiting.push(id);
            match();
            json({ playerId: id, avatar });
            return;
        }
        if (u.pathname === '/api/state') {
            const p = players.get(u.searchParams.get('player') || '');
            if (!p) { json({ error: '未找到玩家，请刷新重新进入大厅' }); return; }
            const foe = p.game ? (p.game.p1 === p ? p.game.p2 : p.game.p1) : null;
            json({
                name: p.name, avatar: p.avatar, slot: p.slot, matched: !!p.game,
                waiting: waiting.length,
                foe: foe ? { name: foe.name, avatar: foe.avatar } : null,
                logs: p.logs.slice(-300), request: summarize(p.request),
            });
            return;
        }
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
