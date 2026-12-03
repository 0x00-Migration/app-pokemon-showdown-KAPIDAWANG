import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

// 加载原版对战引擎（ESM 项目里用 createRequire 才能 require CJS 模块）
// 平台 build 后 backend/server.js 在 .acde/backend/，引擎随 public/ 打包进 .acde/web/upstream/dist
const require = createRequire(import.meta.url);
const DIR = path.dirname(fileURLToPath(import.meta.url));
const candidates = [
    path.join(DIR, 'public', 'upstream', 'dist', 'sim', 'index.js'),           // 本地直接跑 server.ts
    path.join(DIR, 'upstream', 'dist', 'sim', 'index.js'),                     // 本地备用
    path.join(DIR, '..', 'web', 'upstream', 'dist', 'sim', 'index.js'),        // 平台 build 后的 .acde/backend/
];
const simPath = candidates.find(p => { try { return !!require.resolve(p); } catch { return false; } });
if (!simPath) throw new Error('找不到对战引擎，请确认 upstream/dist 或 public/upstream/dist 存在');
const SIM = require(simPath);
const { BattleStream, getPlayerStreams } = SIM;
const WEB_DIR = existsSync(path.join(DIR, 'index.html')) ? DIR : path.join(DIR, '..', 'web');

type P = {
    id: string; name: string; slot: 'p1' | 'p2';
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
        // 按 SIMULATOR.md 协议启动 gen9 随机对战
        void this.stream.write(
            '>start {"formatid":"gen9randombattle"}\n' +
            '>player p1 {"name":' + JSON.stringify(p1.name) + '}\n' +
            '>player p2 {"name":' + JSON.stringify(p2.name) + '}\n'
        );
        // 后台持续收引擎输出：日志存起来，|request| 解析后给前端出招按钮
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
        this.side[p.slot].write(choice);   // 自动加 >p1 / >p2 前缀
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
        // 前端页面（平台 build 后 index.html 在 .acde/web/，main.js 被打包进 chunk；本地在 src/）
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
        // 平台 build 后 index.html 引用 /app/<id>/chunk-*.js，映射到 .acde/web/
        if (u.pathname.startsWith('/app/')) {
            const rel = u.pathname.replace(/^\/app\/[^/]+\//, '');
            const fp = path.join(WEB_DIR, rel);
            if (existsSync(fp)) {
                res.writeHead(200, { 'Content-Type': 'text/javascript; charset=utf-8' });
                res.end(readFileSync(fp));
                return;
            }
        }
        // 加入大厅
        if (u.pathname === '/api/join' && req.method === 'POST') {
            const b = await body(req);
            const id = Math.random().toString(36).slice(2);
            const p: P = { id, name: String(b.name || '训练家').slice(0, 20), slot: 'p1', logs: [], request: null };
            players.set(id, p);
            waiting.push(id);
            match();
            json({ playerId: id });
            return;
        }
        // 轮询状态
        if (u.pathname === '/api/state') {
            const p = players.get(u.searchParams.get('player') || '');
            if (!p) { json({ error: '未找到玩家，请刷新重新进入大厅' }); return; }
            json({
                name: p.name, slot: p.slot, matched: !!p.game, waiting: waiting.length,
                logs: p.logs.slice(-300), request: summarize(p.request),
            });
            return;
        }
        // 出招 / 换人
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