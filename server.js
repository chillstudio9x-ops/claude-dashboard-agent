'use strict';
/*
 * Session Hub (dashboard_agent) — bảng điều khiển chung cho mọi session Claude Code.
 * - Chỉ ĐỌC file của Claude Code (.jsonl, sessions/*.json, subagents/*, ~/.claude.json). Không ghi, sửa, xóa.
 *   Hành động lên Claude Code: nút ⏻ tắt tiến trình của session (POST /api/close, chỉ từ trang localhost);
 *   Sếp duyệt / từ chối câu xin quyền qua hook hook/sep-duyet.js (POST /api/duyet, chỉ từ trang localhost, công tắc 🐃 tắt mặc định);
 *   💬 Sếp giao lệnh: cùng hook, sự kiện Stop — lệnh chỉ tới Claude khi session xong lượt (hoặc đang "giữ máy").
 * - Chỉ bind 127.0.0.1, chặn Host / Origin lạ. Không gọi mạng ra ngoài.
 *   Ngoại lệ duy nhất: chế độ "xem trên điện thoại" — chỉ mở khi người dùng bấm Bật trên trang ở chính máy này
 *   (POST /api/phone từ localhost), nghe thêm 1 IP mạng nội bộ (192.168 / 10 / 172.16–31), cổng PORT + 1,
 *   bắt buộc mã bí mật ngẫu nhiên (đổi mỗi lần bật), chỉ GET, không có /api/phone. Tắt hoặc tắt server là đóng.
 * - Chỉ dùng module có sẵn của Node.
 * Ghi: .server.json (pid, port) để extension / file .cmd biết server đang chạy; .phone.json (mã điện thoại);
 *   .duyet/bat.json (công tắc Sếp duyệt) và .duyet/ans-<rid>.json (trả lời cho hook), xoá req/ans của hook đã chết;
 *   .duyet/lenh-<sid>.json (lệnh chờ giao), .duyet/xem.json (trang đang mở + session được giữ máy), xoá cho-<sid>.json của hook đã chết.
 *
 * API:
 *   GET /api/office          session đang chạy + agent con + token + hạn mức
 *   GET /api/history         session cũ (chỉ thông tin tóm tắt)
 *   GET /api/session?id=...  các dòng cuối của một session
 *   GET /app.js, /chars.js, /qr.js   mã giao diện (tách khỏi index.html)
 *   GET/POST /api/phone      (chỉ localhost) trạng thái / bật / tắt xem trên điện thoại qua wifi
 *   POST /api/close {id}     (chỉ localhost) tắt tiến trình claude của một session đang mở (nút ⏻)
 *   POST /api/duyet {on} | {rid, behavior: allow|deny|pass, message}   (chỉ localhost) công tắc 🐃 / trả lời câu xin quyền
 *                   {lenh:{sid,text}} | {huy: sid}   💬 Sếp giao lệnh / huỷ lệnh chờ (hook Stop)
 */
const http = require('http'); // chỉ dùng để tạo server lắng nghe local, không gọi ra ngoài
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto'); // chỉ để sinh mã bí mật ngẫu nhiên và so sánh an toàn cho chế độ điện thoại

// ===== Hằng số chỉnh được =====
const PORT = Number(process.env.PORT) || 4747;
const HOST = '127.0.0.1';
const WORKING_MS = 10 * 1000;        // file .jsonl đổi trong 10 giây gần đây → "working" (khi không có file trạng thái)
const PENDING_MS = 8 * 1000;         // tool_use chưa có tool_result quá 8 giây → có thể đang chờ duyệt (suy đoán)
const IDLE_MS = 15 * 60 * 1000;      // không hoạt động quá 15 phút → "idle"
const SUB_ACTIVE_MS = 60 * 1000;     // agent con: file đổi trong 60 giây → đang làm
const SUB_DONE_SHOW_MS = 3 * 60 * 1000; // agent con đã xong vẫn hiện thêm 3 phút trong văn phòng
const SUB_STALE_SHOW_MS = 30 * 60 * 1000; // agent con chưa xong mà lâu không động tĩnh: hiện ngủ gục tối đa 30 phút
const HEAD_BYTES = 256 * 1024;       // đọc đầu file để lấy tiêu đề, cwd
const HEAD_MAX = 2 * 1024 * 1024;
const TAIL_BYTES = 256 * 1024;       // đọc đuôi file để lấy trạng thái, dòng cuối
const TAIL_MAX = 2 * 1024 * 1024;
const ACC_CHUNK = 8 * 1024 * 1024;   // đọc nối tiếp để cộng token, mỗi lần 8 MB
const TAIL_ITEMS = 14;               // số dòng hội thoại cuối trả về
const TEXT_MAX = 600;                // cắt ngắn mỗi dòng
const CHAT_ITEMS = 40, CHAT_TEXT_MAX = 4000; // cửa sổ 💬 Sếp giao việc: tin nhắn hai bên (tool gộp thành 1 dòng)
const STEPS_KEEP = 5;                // số bước tool cuối gửi cho bảng chính
const STEP_MAX = 1200;               // cắt lệnh / diff
const OUT_MAX = 1500;                // cắt kết quả tool
const ANSWER_MAX = 4000;             // cắt câu trả lời cuối
const CELEBRATE_MS = 2 * 60 * 1000;  // vừa xong trong 2 phút → ăn mừng
const BUG_MS = 45 * 1000;            // tool lỗi trong 45 giây → "Bug!!!"
const DETERMINED_MS = 15 * 60 * 1000; // làm liên tục quá 15 phút → quyết tâm
const SCAN_CACHE_MS = 700;           // nhiều tab cùng hỏi thì dùng chung kết quả quét
const CTX_WINDOW_ENV = Number(process.env.SESSION_HUB_CTX_WINDOW) || 0;

const APP_DIR = __dirname;
const STATE_FILE = path.join(APP_DIR, '.server.json');

// ===== Thư mục Claude =====
function claudeDirs() {
  const home = os.homedir();
  const dirs = new Set();
  const add = (d) => { try { if (d && fs.statSync(path.join(d, 'projects')).isDirectory()) dirs.add(path.resolve(d)); } catch { /* bỏ qua */ } };
  add(path.join(home, '.claude'));
  try {
    for (const n of fs.readdirSync(home)) if (/^\.claude-/.test(n)) add(path.join(home, n));
  } catch { /* bỏ qua */ }
  for (const d of (process.env.SESSION_HUB_CLAUDE_DIRS || '').split(';')) add(d.trim());
  return [...dirs];
}

// ===== Đọc một phần file (chỉ đọc) =====
function readRange(file, start, len) {
  const fd = fs.openSync(file, 'r');
  try {
    const buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, start);
    return buf.subarray(0, n).toString('utf8');
  } finally { fs.closeSync(fd); }
}

function parseLines(text, dropFirst, dropLast) {
  const lines = text.split('\n');
  if (dropFirst) lines.shift();
  if (dropLast) lines.pop();
  const out = [];
  for (const l of lines) {
    if (!l || l[0] !== '{') continue;
    try { out.push(JSON.parse(l)); } catch { /* dòng hỏng: bỏ qua */ }
  }
  return out;
}

// ===== Làm sạch nội dung =====
const STRIP_TAGS = /<(browser|system-reminder|ide_opened_file|ide_selection|ide_diagnostics|browser_instruction|local-command-stdout|local-command-stderr|local-command-caveat|command-message|command-args)\b[^>]*>[\s\S]*?<\/\1>/g;
function cleanUserText(s) {
  if (typeof s !== 'string') return '';
  s = s.replace(/<pasted_content\b[^>]*>([\s\S]*?)<\/pasted_content\b[^>]*>/g, '$1');
  s = s.replace(STRIP_TAGS, '');
  s = s.replace(/<command-name>([\s\S]*?)<\/command-name>/g, '$1 ');
  return s.replace(/\s+/g, ' ').trim();
}
const cut = (s, n = TEXT_MAX) => (s.length > n ? s.slice(0, n) + '…' : s);

function userTextOf(o) {
  const c = o.message && o.message.content;
  if (typeof c === 'string') return cleanUserText(c);
  if (!Array.isArray(c)) return '';
  return c.filter((b) => b && b.type === 'text').map((b) => cleanUserText(b.text)).filter(Boolean).join(' ');
}
function isHumanUser(o, sidechainOk) {
  if (o.type !== 'user' || o.isMeta || (o.isSidechain && !sidechainOk)) return false;
  if (!sidechainOk && o.origin && o.origin.kind && o.origin.kind !== 'human') return false;
  const c = o.message && o.message.content;
  if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result')) return false;
  return true;
}
function toolSummary(b) {
  let inp = b.input;
  if (typeof inp === 'string') { try { inp = JSON.parse(inp); } catch { return cut(inp, 160); } }
  if (!inp || typeof inp !== 'object') return '';
  if (typeof inp.file_path === 'string') return path.basename(inp.file_path);
  if (typeof inp.notebook_path === 'string') return path.basename(inp.notebook_path);
  const v = inp.description || inp.command || inp.pattern || inp.query || inp.url || inp.skill || inp.path || inp.prompt;
  return cut(typeof v === 'string' ? v.replace(/\s+/g, ' ') : JSON.stringify(inp), 160);
}
function resultText(b) {
  const c = b.content;
  if (typeof c === 'string') return c;
  if (Array.isArray(c)) return c.filter((x) => x && x.type === 'text').map((x) => x.text).join(' ');
  return '';
}

// Câu mô tả việc đang làm, hiện trong bóng thoại
function toolVerb(name, summary) {
  const n = name || '';
  const s = summary ? ': ' + summary : '';
  if (/^(Read|NotebookRead)$/.test(n)) return 'Đang đọc' + s;
  if (/^(Edit|Write|MultiEdit|NotebookEdit)$/.test(n)) return 'Đang sửa' + s;
  if (/^(Bash|PowerShell)$/.test(n)) return 'Đang chạy lệnh' + s;
  if (/^(Grep|Glob)$/.test(n)) return 'Đang tìm' + s;
  if (/^Web(Fetch|Search)$/.test(n)) return 'Đang tra web' + s;
  if (n === 'Agent' || n === 'Task') return 'Giao việc cho agent' + s;
  if (n === 'AskUserQuestion') return 'Đang hỏi anh';
  if (n === 'TodoWrite') return 'Cập nhật danh sách việc';
  if (n === 'Skill') return 'Dùng skill' + s;
  if (n === 'ToolSearch') return 'Nạp công cụ';
  if (/^mcp__claude-in-chrome__/.test(n)) return 'Thao tác trình duyệt (' + n.replace(/^mcp__claude-in-chrome__/, '') + ')';
  if (/^mcp__/.test(n)) return 'Gọi ' + n.replace(/^mcp__/, '').replace(/__/g, ' › ');
  return 'Dùng ' + n + s;
}

// ===== Phân tích đầu file: cwd, tin nhắn đầu, ai-title =====
function parseHead(file, size, sidechainOk) {
  const h = { cwd: null, firstPrompt: null, aiTitle: null, gitBranch: null, entrypoint: null, firstTs: null };
  let len = Math.min(size, HEAD_BYTES);
  for (;;) {
    const objs = parseLines(readRange(file, 0, len), false, len < size);
    for (const o of objs) {
      if (!h.cwd && o.cwd) h.cwd = o.cwd;
      if (!h.firstTs && o.timestamp) h.firstTs = Date.parse(o.timestamp) || null;
      if (!h.gitBranch && o.gitBranch) h.gitBranch = o.gitBranch;
      if (!h.entrypoint && o.entrypoint) h.entrypoint = o.entrypoint;
      if (o.type === 'ai-title' && o.aiTitle) h.aiTitle = o.aiTitle;
      if (!h.firstPrompt && isHumanUser(o, sidechainOk)) { const t = userTextOf(o); if (t) h.firstPrompt = cut(t, 300); }
    }
    if ((h.cwd && h.firstPrompt) || len >= size || len >= HEAD_MAX) break;
    len = Math.min(size, len * 4, HEAD_MAX);
  }
  return h;
}

// ===== Phân tích đuôi file: trạng thái + dòng cuối =====
function parseTail(file, size, sidechainOk) {
  let len = Math.min(size, TAIL_BYTES);
  let t;
  for (;;) {
    const start = size - len;
    const objs = parseLines(readRange(file, start, len), start > 0, false);
    t = analyzeTail(objs, sidechainOk);
    if (t.items.length >= 3 || len >= size || len >= TAIL_MAX) break;
    len = Math.min(size, len * 4, TAIL_MAX);
  }
  return t;
}

// Một bước (tool) để vẽ lên bảng chính: lệnh + kết quả, diff, file đọc...
function parseInput(b) {
  let inp = b.input;
  if (typeof inp === 'string') { try { inp = JSON.parse(inp); } catch { return { _raw: inp }; } }
  return inp && typeof inp === 'object' ? inp : {};
}
function stepOf(b, ts) {
  const inp = parseInput(b), n = b.name || '?';
  const str = (v, m) => cut(typeof v === 'string' ? v : v == null ? '' : JSON.stringify(v), m);
  const st = { id: b.id, name: n, ts, kind: 'other', title: toolVerb(n, toolSummary(b)), done: false, error: false };
  if (/^(Bash|PowerShell)$/.test(n)) { st.kind = 'term'; st.cmd = str(inp.command, STEP_MAX); st.desc = str(inp.description, 160); }
  else if (n === 'Edit' || n === 'MultiEdit') {
    const e = n === 'MultiEdit' && Array.isArray(inp.edits) ? inp.edits[0] || {} : inp;
    st.kind = 'edit'; st.file = str(inp.file_path, 300); st.old = str(e.old_string, STEP_MAX); st.new = str(e.new_string, STEP_MAX);
  }
  else if (n === 'Write' || n === 'NotebookEdit') { st.kind = 'edit'; st.file = str(inp.file_path || inp.notebook_path, 300); st.old = ''; st.new = str(inp.content || inp.new_source, STEP_MAX); }
  else if (n === 'Read' || n === 'NotebookRead') { st.kind = 'read'; st.file = str(inp.file_path || inp.notebook_path, 300); }
  else if (n === 'Grep' || n === 'Glob') { st.kind = 'search'; st.cmd = str(inp.pattern, 300) + (inp.path ? '  (' + path.basename(String(inp.path)) + ')' : ''); }
  else if (n === 'Agent' || n === 'Task') { st.kind = 'agent'; st.cmd = str(inp.description, 200); st.text = str(inp.prompt, 600); }
  else if (/^Web(Fetch|Search)$/.test(n)) { st.kind = 'web'; st.cmd = str(inp.url || inp.query, 400); }
  else if (n === 'AskUserQuestion') {
    st.kind = 'ask';
    st.questions = (Array.isArray(inp.questions) ? inp.questions : []).slice(0, 4).map((q) => ({
      q: str(q && q.question, 400), header: str(q && q.header, 40), multi: !!(q && q.multiSelect),
      options: (q && Array.isArray(q.options) ? q.options : []).slice(0, 6).map((o) => ({ label: str(o && o.label, 100), desc: str(o && o.description, 200) })),
    }));
  }
  else if (n === 'ExitPlanMode') { st.kind = 'plan'; st.text = str(inp.plan, 2000); }
  else st.cmd = toolSummary(b);
  return st;
}
// Đoạn cuối của câu trả lời (câu hỏi thường ở cuối)
function lastPara(s, n) {
  s = String(s || '').trim();
  const parts = s.split(/\n\s*\n/);
  let p = parts.pop() || '';
  while (p.length < 80 && parts.length) p = parts.pop() + '\n\n' + p;
  return p.length > n ? '…' + p.slice(-n) : p;
}

function analyzeTail(objs, sidechainOk) {
  const t = { items: [], chat: [], aiTitle: null, lastPrompt: null, cwd: null, lastConv: null, pendingTool: null, gitBranch: null, toolCount: 0, errorCount: 0,
    steps: [], lastAnswer: null, turnStart: null, turnTools: 0, lastErrorTs: null, compactTs: null };
  const pending = new Map();
  const stepById = new Map();
  for (const o of objs) {
    if (o.isSidechain && !sidechainOk) continue;
    if (o.cwd) t.cwd = o.cwd;
    if (o.gitBranch) t.gitBranch = o.gitBranch;
    if (o.type === 'ai-title' && o.aiTitle) { t.aiTitle = o.aiTitle; continue; }
    if (o.type === 'last-prompt' && o.lastPrompt) { t.lastPrompt = cut(cleanUserText(o.lastPrompt), 300); continue; }
    const ts = o.timestamp ? Date.parse(o.timestamp) : null;
    if (o.type === 'assistant' && o.message && Array.isArray(o.message.content)) {
      for (const b of o.message.content) {
        if (!b) continue;
        if (b.type === 'text' && b.text && b.text.trim()) {
          const txt = b.text.trim();
          t.items.push({ role: 'assistant', text: cut(txt), ts });
          t.chat.push({ role: 'assistant', text: cut(txt, CHAT_TEXT_MAX), ts });
          // các đoạn text liền nhau (không xen tool) là cùng một câu trả lời
          const prev = t.lastConv && t.lastConv.kind === 'assistant-text' && t.lastAnswer ? t.lastAnswer.text + '\n\n' : '';
          t.lastAnswer = { text: cut(prev + txt, ANSWER_MAX), ts };
          t.lastConv = { kind: 'assistant-text', text: txt, ts };
        } else if (b.type === 'tool_use') {
          const sum = toolSummary(b);
          t.toolCount++; t.turnTools++;
          t.items.push({ role: 'tool', name: b.name || '?', text: sum, ts });
          const lc = t.chat[t.chat.length - 1];
          if (lc && lc.role === 'tools') { lc.n++; lc.text = (b.name || '?') + '  ' + sum; lc.ts = ts; } else t.chat.push({ role: 'tools', n: 1, text: (b.name || '?') + '  ' + sum, ts });
          const st = stepOf(b, ts);
          t.steps.push(st); stepById.set(b.id, st);
          if (t.steps.length > 40) t.steps.splice(0, t.steps.length - 40);
          pending.set(b.id, { name: b.name || '?', ts, step: st });
          t.lastConv = { kind: 'tool-use', name: b.name, summary: sum, ts };
        }
      }
    } else if (o.type === 'user' && o.message) {
      const c = o.message.content;
      if (Array.isArray(c) && c.some((b) => b && b.type === 'tool_result')) {
        for (const b of c) {
          if (!b || b.type !== 'tool_result') continue;
          pending.delete(b.tool_use_id);
          const rt = resultText(b);
          if (b.is_error) { t.errorCount++; t.lastErrorTs = ts; }
          t.items.push({ role: 'result', error: !!b.is_error, text: cut(rt.replace(/\s+/g, ' ').trim(), 200), ts });
          const st = stepById.get(b.tool_use_id);
          if (st) { st.done = true; st.error = !!b.is_error; st.out = cut(rt.replace(/\r/g, ''), OUT_MAX); }
        }
        t.lastConv = { kind: 'tool-result', ts };
      } else if (isHumanUser(o, sidechainOk)) {
        const txt = userTextOf(o);
        if (!txt) continue;
        t.items.push({ role: 'user', text: cut(txt), ts });
        t.chat.push({ role: 'user', text: cut(txt, CHAT_TEXT_MAX), ts });
        t.lastConv = { kind: 'user', ts };
        t.turnStart = ts; t.turnTools = 0;
      }
    } else if (o.type === 'system' && o.subtype === 'compact_boundary') {
      t.items.push({ role: 'system', text: '— đã nén ngữ cảnh (compact) —', ts });
      t.compactTs = ts;
    }
  }
  if (t.lastConv && t.lastConv.kind === 'tool-use' && pending.size) t.pendingTool = [...pending.values()].pop();
  t.items = t.items.slice(-TAIL_ITEMS);
  t.chat = t.chat.slice(-CHAT_ITEMS);
  t.steps = t.steps.slice(-STEPS_KEEP);
  return t;
}

function activityOf(lc) {
  if (!lc) return null;
  if (lc.kind === 'tool-use') return toolVerb(lc.name, lc.summary);
  if (lc.kind === 'tool-result' || lc.kind === 'user') return 'Đang suy nghĩ…';
  if (lc.kind === 'assistant-text') return 'Đang viết trả lời';
  return null;
}

// ===== Cộng token: đọc nối tiếp, chỉ đọc phần mới thêm =====
const acc = new Map(); // file -> { offset, ids, sum, byDay, model, ctx }
function dayKey(ms) { const d = new Date(ms); return d.getFullYear() + '-' + (d.getMonth() + 1) + '-' + d.getDate(); }
function addRec(a, r, sign) {
  a.sum.in += sign * r.in; a.sum.out += sign * r.out; a.sum.cr += sign * r.cr; a.sum.cc += sign * r.cc;
  if (r.day) {
    const d = a.byDay.get(r.day) || { tok: 0, out: 0 };
    d.tok += sign * (r.in + r.out + r.cc); d.out += sign * r.out;
    a.byDay.set(r.day, d);
  }
}
function processChunk(a, text) {
  for (const l of text.split('\n')) {
    if (l.indexOf('"usage"') < 0 || l.indexOf('"assistant"') < 0) continue;
    let o;
    try { o = JSON.parse(l); } catch { continue; }
    if (o.type !== 'assistant' || !o.message || !o.message.usage) continue;
    const u = o.message.usage;
    const id = o.message.id || o.uuid;
    const ts = o.timestamp ? Date.parse(o.timestamp) : NaN;
    const r = { in: u.input_tokens || 0, out: u.output_tokens || 0, cr: u.cache_read_input_tokens || 0, cc: u.cache_creation_input_tokens || 0, day: isNaN(ts) ? null : dayKey(ts) };
    const old = a.ids.get(id);
    if (old) addRec(a, old, -1); // một câu trả lời được ghi thành nhiều dòng: chỉ tính một lần
    a.ids.set(id, r);
    addRec(a, r, 1);
    if (o.message.model && o.message.model !== '<synthetic>') {
      a.model = o.message.model;
      a.ctx = r.in + r.cr + r.cc;
    }
  }
}
function account(file, size) {
  let a = acc.get(file);
  if (!a || size < a.offset) {
    a = { offset: 0, ids: new Map(), sum: { in: 0, out: 0, cr: 0, cc: 0 }, byDay: new Map(), model: null, ctx: 0 };
    acc.set(file, a);
  }
  if (a.offset >= size) return a;
  const fd = fs.openSync(file, 'r');
  try {
    while (a.offset < size) {
      const len = Math.min(ACC_CHUNK, size - a.offset);
      const buf = Buffer.alloc(len);
      const n = fs.readSync(fd, buf, 0, len, a.offset);
      if (n <= 0) break;
      const nl = buf.subarray(0, n).lastIndexOf(0x0a);
      if (nl < 0) {
        if (n < ACC_CHUNK) break; // dòng cuối đang ghi dở: chờ lượt sau
        a.offset += n; continue;  // một dòng dài hơn 8 MB: bỏ qua
      }
      processChunk(a, buf.subarray(0, nl).toString('utf8'));
      a.offset += nl + 1;
    }
  } finally { fs.closeSync(fd); }
  return a;
}
const tokOf = (a) => ({ tok: a.sum.in + a.sum.out + a.sum.cc, out: a.sum.out, cacheRead: a.sum.cr });
function ctxInfo(model, used) {
  if (!used) return null;
  let win = CTX_WINDOW_ENV;
  if (!win) win = used > 200000 || /-5-|-5$|fable|\[1m\]/i.test(model || '') ? 1000000 : 200000;
  return { used, window: win, pct: Math.min(100, Math.round((used / win) * 100)) };
}

// ===== Hạn mức 5 giờ / tuần: bản Claude Code lưu trong ~/.claude.json =====
let limCache = { sig: '', v: null };
function readLimits() {
  const f = process.env.CLAUDE_CONFIG_DIR ? path.join(process.env.CLAUDE_CONFIG_DIR, '.claude.json') : path.join(os.homedir(), '.claude.json');
  try {
    const st = fs.statSync(f);
    const sig = st.mtimeMs + ':' + st.size;
    if (sig !== limCache.sig) {
      const j = JSON.parse(fs.readFileSync(f, 'utf8'));
      const c = j.cachedUsageUtilization;
      const pick = (x) => (x ? { pct: x.utilization_precise != null ? x.utilization_precise : x.utilization, resetsAt: Date.parse(x.resets_at) || null } : null);
      limCache = { sig, v: c && c.utilization ? { fetchedAt: c.fetchedAtMs || null, fiveHour: pick(c.utilization.five_hour), week: pick(c.utilization.seven_day) } : null };
    }
  } catch { /* file đang ghi dở hoặc không có: giữ giá trị cũ */ }
  return limCache.v;
}

// ===== File trạng thái của session đang chạy (sessions/<pid>.json) =====
function pidAlive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
// Đệm 5 giây: file trạng thái đang ghi dở thì dùng bản vừa thấy, tránh session chớp ra / vào văn phòng
const LIVE_GRACE_MS = 5000;
const liveSeen = new Map(); // sessionId -> { L, at }
function readLive(dir) {
  const live = new Map();
  const sdir = path.join(dir, 'sessions');
  let names = [];
  try { names = fs.readdirSync(sdir); } catch { return live; }
  for (const n of names) {
    if (!/^\d+\.json$/.test(n)) continue;
    try {
      const j = JSON.parse(fs.readFileSync(path.join(sdir, n), 'utf8'));
      if (!j.sessionId || j.spare || !pidAlive(j.pid)) continue;
      live.set(j.sessionId, {
        pid: j.pid, status: j.status, waitingFor: j.waitingFor || null, cwd: j.cwd, name: j.name || null,
        entrypoint: j.entrypoint || null, kind: j.kind || null,
        statusUpdatedAt: j.statusUpdatedAt || j.updatedAt || null, startedAt: j.startedAt || null,
      });
    } catch { /* file đang được ghi dở: bỏ qua lượt này */ }
  }
  return live;
}

// ===== Tắt nhanh session (nút ⏻) =====
// Chỉ tắt tiến trình claude ghi trong sessions/<pid>.json đọc lại NGAY LÚC BẤM, đúng sessionId, còn sống.
// Không ghi / xoá file nào của Claude Code; file sessions/<pid>.json còn lại thì lần quét sau thấy pid chết → Lịch sử.
function closeSession(id) {
  if (!/^[0-9a-f-]{8,64}$/i.test(id || '')) return { error: 'id không hợp lệ', code: 400 };
  for (const dir of claudeDirs()) {
    const L = readLive(dir).get(id);
    if (!L) continue;
    if (/^sdk/.test(L.entrypoint || '')) return { error: 'Không tắt tiến trình do công cụ khác gọi', code: 403 };
    if (L.pid === process.pid || L.pid === process.ppid) return { error: 'Không tắt được tiến trình của chính server', code: 403 };
    try { process.kill(L.pid); } catch (e) { return { error: 'Không tắt được pid ' + L.pid + ': ' + (e.code || e.message) }; }
    liveSeen.delete(id);
    scanCache = { at: 0, result: null };
    return { ok: true, pid: L.pid };
  }
  return { error: 'Session không còn tiến trình (có thể đã tắt)', code: 404 };
}

// ===== Sếp duyệt từ Session Hub (hook PermissionRequest) =====
// Hộp thư bằng file trong .duyet/ (hook/sep-duyet.js ghi req-<rid>.json, server ghi ans-<rid>.json). Không gọi mạng.
// Công tắc .duyet/bat.json {on, pid}: TẮT mỗi lần mở server; chỉ bật từ trang localhost. Server thử (NO_STATE) chỉ dùng
// được khi có SESSION_HUB_DUYET_DIR riêng (không đụng hộp thư thật).
const DUYET_DIR = process.env.SESSION_HUB_DUYET_DIR || (process.env.SESSION_HUB_NO_STATE ? null : path.join(APP_DIR, '.duyet'));
const DUYET_MAX_AGE = 10 * 60 * 1000;
const DUYET_VIEW_MS = 15 * 1000; // trang localhost hỏi /api/office trong 15 giây gần đây = Sếp đang xem
const duyet = { on: false, seen: new Map(), lastView: 0 }; // seen: rid -> đã thấy session ở trạng thái waiting
// Khi bật: tự quét mỗi 2 giây để nhả hook kịp thời cả lúc không ai mở trang
setInterval(() => { if (duyet.on) { try { scan(); } catch { /* bỏ qua lượt này */ } } }, 2000).unref();
function duyetSetOn(on) {
  if (!DUYET_DIR) throw new Error('Server thử không có hộp thư duyệt');
  fs.mkdirSync(DUYET_DIR, { recursive: true });
  const f = path.join(DUYET_DIR, 'bat.json');
  fs.writeFileSync(f + '.tmp', JSON.stringify({ on: !!on, pid: process.pid, at: Date.now() }));
  fs.renameSync(f + '.tmp', f);
  duyet.on = !!on;
  if (!on) lenhClearAll();
}
function duyetOff() { // lúc tắt server: chỉ xoá công tắc của chính mình
  if (!DUYET_DIR) return;
  const f = path.join(DUYET_DIR, 'bat.json');
  try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); if (j.pid === process.pid) fs.unlinkSync(f); } catch { /* bỏ qua */ }
}
// Câu hỏi đang chờ, theo sessionId (câu mới nhất). Dọn câu của hook đã chết / quá cũ.
function duyetRequests(now) {
  const out = new Map();
  if (!DUYET_DIR || !duyet.on) return out;
  let names = [];
  try { names = fs.readdirSync(DUYET_DIR); } catch { return out; }
  for (const n of names) {
    const m = /^req-([0-9a-f]{24})\.json$/.exec(n);
    if (!m) continue;
    const f = path.join(DUYET_DIR, n);
    let r;
    try { r = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { continue; }
    if (!r || r.rid !== m[1] || !/^[0-9a-f-]{8,64}$/i.test(r.sessionId || '') || typeof r.tool !== 'string' ||
        !pidAlive(r.hookPid) || now - (r.at || 0) > DUYET_MAX_AGE) {
      try { fs.unlinkSync(f); } catch { /* bỏ qua */ }
      try { fs.unlinkSync(path.join(DUYET_DIR, 'ans-' + m[1] + '.json')); } catch { /* bỏ qua */ }
      duyet.seen.delete(m[1]);
      continue;
    }
    if (fs.existsSync(path.join(DUYET_DIR, 'ans-' + r.rid + '.json'))) continue; // đã trả lời, chờ hook đọc
    const old = out.get(r.sessionId);
    if (!old || old.at < r.at) out.set(r.sessionId, r);
  }
  return out;
}
function duyetAnswer(rid, behavior, message, answers) {
  if (!DUYET_DIR || !duyet.on) return { error: 'Chưa bật 🐃 Sếp duyệt', code: 409 };
  if (!/^[0-9a-f]{24}$/.test(rid || '')) return { error: 'mã câu hỏi không hợp lệ', code: 400 };
  if (!['allow', 'deny', 'pass', 'answer'].includes(behavior)) return { error: 'quyết định không hợp lệ', code: 400 };
  const reqF = path.join(DUYET_DIR, 'req-' + rid + '.json');
  if (!fs.existsSync(reqF)) return { error: 'Câu hỏi đã hết hạn hoặc đã được trả lời trong VS Code', code: 404 };
  const ans = { behavior, message: cut(String(message || ''), 500), at: Date.now() };
  if (behavior === 'answer' || behavior === 'allow' || behavior === 'deny') {
    const r = readJ(reqF), isQ = !!r && r.kind === 'question';
    if ((behavior === 'answer') !== isQ) return { error: isQ ? 'Câu hỏi cần chọn đáp án' : 'quyết định không hợp lệ', code: 400 };
    if (isQ) { // đáp án theo thứ tự câu → ghép với chữ gốc đầy đủ của câu hỏi
      const qs = r.input && Array.isArray(r.input.questions) ? r.input.questions : [];
      if (!Array.isArray(answers) || answers.length !== qs.length) return { error: 'Cần trả lời đủ ' + qs.length + ' câu', code: 400 };
      ans.answers = {};
      for (let i = 0; i < qs.length; i++) {
        const v = typeof answers[i] === 'string' ? answers[i].trim() : '';
        if (!v || v.length > 1000 || typeof (qs[i] && qs[i].question) !== 'string') return { error: 'Câu ' + (i + 1) + ': chưa chọn đáp án', code: 400 };
        ans.answers[qs[i].question] = v;
      }
    }
  }
  try {
    fs.writeFileSync(path.join(DUYET_DIR, 'ans-' + rid + '.json'), JSON.stringify(ans), { flag: 'wx' });
  } catch (e) { return { error: e.code === 'EEXIST' ? 'Câu hỏi này đã được trả lời' : 'Không ghi được trả lời: ' + e.code, code: 409 }; }
  duyet.seen.delete(rid);
  scanCache = { at: 0, result: null };
  return { ok: true };
}
// Gắn câu hỏi vào session; anh đã trả lời trong VS Code (session hết "waiting") → nhả hook ngay
function duyetApply(s, req) {
  const L = s.live;
  if (L && L.status === 'waiting') duyet.seen.set(req.rid, true);
  else if (duyet.seen.get(req.rid)) { duyetAnswer(req.rid, 'pass'); return; }
  const st = stepOf({ id: 'duyet-' + req.rid, name: req.tool, input: req.input }, req.at);
  if (req.kind === 'question') {
    s.state = 'needs-you'; s.guess = false;
    s.why = 'Claude hỏi anh (chọn ngay trên Session Hub)';
    s.duyetAsk = { kind: 'question', title: 'Claude hỏi anh', questions: st.questions || [], rid: req.rid, at: req.at, until: req.until || null, mode: req.mode };
    return;
  }
  const what = st.kind === 'term' ? st.cmd : st.kind === 'edit' || st.kind === 'read' ? st.file : (st.cmd || st.title);
  s.state = 'needs-you'; s.guess = false;
  s.why = 'Xin quyền: ' + req.tool + ' (Sếp duyệt được ngay trên Session Hub)';
  s.duyetAsk = { kind: 'permission', title: 'Xin quyền: ' + req.tool, text: what || '', desc: st.desc || '', step: st, rid: req.rid, at: req.at, until: req.until || null, mode: req.mode };
}

// ===== 💬 Sếp giao lệnh (hook Stop) =====
// Cùng hộp thư .duyet/, cùng công tắc 🐃. Không gọi mạng, không claude -p: lệnh chỉ tới Claude khi session XONG LƯỢT
// (hook Stop trả decision "block" + reason = lệnh của Sếp → Claude làm tiếp).
//   lenh-<sid>.json {v,id,at,text}  lệnh chờ giao (server ghi; hook lấy bằng rename rồi xoá)
//   xem.json        {at, pid, ids}  Sếp đang mở trang (at = lần trang localhost hỏi gần nhất) + các session được giữ máy
//   cho-<sid>.json  {hookPid,at,until} hook Stop đang chờ lệnh (hook ghi, tự xoá khi thoát)
// Tự giữ máy: khi 🐃 bật và trang đang mở, session trong văn phòng
// xong lượt thì hook Stop chờ lệnh Sếp. Hook nhả ngay khi: anh gõ trong VS Code (log có queue-operation "enqueue" mới),
// tắt 🐃, không ai mở trang 90 giây, hoặc quá 55 phút. Tiến trình claude -p của công cụ khác không nằm trong ids → không giữ.
const LENH_MAX = 4000, LENH_MAX_AGE = 60 * 60 * 1000;
const GIU_VIEW_MS = 90 * 1000;
let xemKey = '', xemAt = 0;
const lenhSent = new Map(); // sid -> [{id, text, at, givenAt}] (20 lệnh gần nhất, mới nhất cuối)
function readJ(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
function rmQuiet(f) { try { fs.unlinkSync(f); } catch { /* đã xoá */ } }
function lenhFile(kind, sid) { return path.join(DUYET_DIR, kind + '-' + sid + '.json'); }
// Tình trạng giao lệnh của một session (chỉ khi 🐃 bật)
function lenhState(sid, now) {
  if (!DUYET_DIR || !duyet.on) return null;
  let q = readJ(lenhFile('lenh', sid));
  if (q && !(now - (q.at || 0) < LENH_MAX_AGE)) { rmQuiet(lenhFile('lenh', sid)); q = null; }
  let w = readJ(lenhFile('cho', sid));
  if (w && !pidAlive(w.hookPid)) { rmQuiet(lenhFile('cho', sid)); w = null; }
  const arr = lenhSent.get(sid), sent = arr && arr[arr.length - 1];
  if (sent && !sent.givenAt && !(q && q.id === sent.id)) sent.givenAt = now; // file lệnh đã được hook lấy = đã giao
  if (!q && !w && !sent) return null;
  return {
    q: q && typeof q.text === 'string' ? { id: q.id, text: q.text, at: q.at } : null,
    cho: w ? { at: w.at, until: w.until || null } : null,
    last: sent && sent.givenAt ? { text: sent.text, at: sent.givenAt } : null,
  };
}
function lenhClearAll() { // tắt 🐃 / mở server: huỷ lệnh chờ, thả máy (xoá xem.json → hook đang chờ thoát)
  if (!DUYET_DIR) return;
  let names = [];
  try { names = fs.readdirSync(DUYET_DIR); } catch { return; }
  for (const n of names) if (/^(lenh|giu)-[0-9a-f-]{8,64}\.json$/i.test(n) || n === 'xem.json') rmQuiet(path.join(DUYET_DIR, n));
  lenhSent.clear(); xemKey = '';
}
// Ghi xem.json (tối đa 5 giây / lần, hoặc khi danh sách đổi): hook chỉ giữ máy session có trong ids khi at còn mới
function xemWrite(office, now) {
  if (!DUYET_DIR || !duyet.on) return;
  if (now - duyet.lastView > GIU_VIEW_MS) { if (xemKey) { rmQuiet(path.join(DUYET_DIR, 'xem.json')); xemKey = ''; } return; }
  const ids = office.filter((s) => s.live && !/^sdk/.test(s.entrypoint || '')).map((s) => s.id).sort();
  const k = ids.join(',');
  if (k === xemKey && now - xemAt < 5000) return;
  try { const f = path.join(DUYET_DIR, 'xem.json'); fs.writeFileSync(f + '.tmp', JSON.stringify({ at: duyet.lastView, pid: process.pid, ids })); fs.renameSync(f + '.tmp', f); xemKey = k; xemAt = now; } catch { /* lượt sau ghi lại */ }
}
function liveOfficeSession(sid) {
  const r = scan();
  return r.office.find((s) => s.id === sid && s.live) || null;
}
function lenhSend(sid, text) {
  if (!DUYET_DIR || !duyet.on) return { error: 'Chưa bật 🐃 Sếp duyệt', code: 409 };
  if (!/^[0-9a-f-]{8,64}$/i.test(sid)) return { error: 'session không hợp lệ', code: 400 };
  text = String(text || '').replace(/\r\n?/g, '\n').trim();
  if (!text) return { error: 'Lệnh trống', code: 400 };
  if (text.length > LENH_MAX) return { error: 'Lệnh dài quá ' + LENH_MAX + ' ký tự', code: 400 };
  if (!liveOfficeSession(sid)) return { error: 'Session không còn chạy', code: 404 };
  const id = require('crypto').randomBytes(8).toString('hex'), at = Date.now(), f = lenhFile('lenh', sid);
  const replaced = fs.existsSync(f);
  try { fs.writeFileSync(f + '.tmp', JSON.stringify({ v: 1, id, at, text })); fs.renameSync(f + '.tmp', f); } catch (e) { return { error: 'Không ghi được lệnh: ' + e.code, code: 409 }; }
  const arr = (lenhSent.get(sid) || []).filter((x) => x.givenAt); // lệnh chưa giao bị thay thì bỏ
  arr.push({ id, text, at, givenAt: 0 });
  lenhSent.set(sid, arr.slice(-20));
  scanCache = { at: 0, result: null };
  return { ok: true, id, replaced };
}
function lenhCancel(sid) {
  if (!DUYET_DIR || !/^[0-9a-f-]{8,64}$/i.test(sid)) return { error: 'session không hợp lệ', code: 400 };
  const f = lenhFile('lenh', sid);
  if (!fs.existsSync(f)) return { error: 'Lệnh đã được giao hoặc không còn', code: 404 };
  rmQuiet(f);
  const arr = lenhSent.get(sid); if (arr) lenhSent.set(sid, arr.filter((x) => x.givenAt));
  scanCache = { at: 0, result: null };
  return { ok: true };
}
// Gắn tình trạng lệnh vào session; hook đang giữ máy → Claude đã xong lượt, đang chờ Sếp
function lenhApply(s, now) {
  const l = lenhState(s.id, now);
  if (!l) return;
  s.lenh = l;
  if (l.cho && s.state !== 'needs-you') {
    s.state = 'done'; s.guess = false;
    s.why = 'Xong lượt · chờ lệnh Sếp (gõ trong VS Code là nhả)';
  }
}

// ===== Suy ra trạng thái =====
function endsWithQuestion(s) { return typeof s === 'string' && /[?？]\s*[`*_)"'”]*\s*$/.test(s); }

function deriveState(s, now) {
  const age = now - s.lastActive;
  const L = s.live;
  const lc = s.lastConv;
  const idleWhy = 'Không hoạt động hơn ' + Math.round(IDLE_MS / 60000) + ' phút';
  if (L) {
    if (L.status === 'waiting') return { state: 'needs-you', why: 'Đang chờ anh' + (L.waitingFor ? ': ' + L.waitingFor : ''), guess: false };
    if (L.status === 'busy') return { state: 'working', why: activityOf(lc) || 'Đang chạy', guess: false };
    if (age > IDLE_MS) return { state: 'idle', why: idleWhy, guess: false };
    if (lc && lc.kind === 'assistant-text' && endsWithQuestion(lc.text)) return { state: 'needs-you', why: 'Claude vừa hỏi anh (đoán từ dấu ? cuối câu)', guess: true };
    return { state: 'done', why: 'Đã trả lời xong, chờ lượt của anh', guess: false };
  }
  // Không có file trạng thái (session đã đóng, hoặc bản Claude Code không ghi file này): suy từ log.
  if (age < WORKING_MS) return { state: 'working', why: (activityOf(lc) || 'Log vừa thay đổi'), guess: true };
  if (age > IDLE_MS) return { state: 'idle', why: idleWhy, guess: false };
  if (s.pendingTool && age > PENDING_MS) {
    const ask = s.pendingTool.name === 'AskUserQuestion';
    return { state: 'needs-you', why: ask ? 'Claude đang hỏi anh (AskUserQuestion chưa có trả lời)' : 'Tool ' + s.pendingTool.name + ' chưa có kết quả: có thể chờ duyệt quyền, tool chạy lâu, hoặc session đã đóng', guess: true };
  }
  if (lc && lc.kind === 'assistant-text' && endsWithQuestion(lc.text)) return { state: 'needs-you', why: 'Claude vừa hỏi anh', guess: true };
  if (lc && lc.kind === 'assistant-text') return { state: 'done', why: 'Claude đã trả lời xong (theo log)', guess: true };
  return { state: 'done', why: 'Không thấy tiến trình đang chạy', guess: true };
}

// ===== Câu hỏi đang chờ người dùng (chỉ khi needs-you) =====
const WAITING_VI = {
  'input needed': 'Cần anh nhập thông tin', 'dialog open': 'Đang mở hộp thoại chờ anh',
  'sandbox request': 'Xin quyền ra ngoài sandbox', 'worker request': 'Agent phụ xin quyền', 'goal proposal': 'Đề xuất mục tiêu chờ anh duyệt',
};
function askOf(s, tail) {
  const p = s.pendingTool;
  const st = p && p.step;
  if (st && st.kind === 'ask') return { kind: 'question', title: 'Claude hỏi anh', questions: st.questions };
  if (st && st.kind === 'plan') return { kind: 'plan', title: 'Duyệt kế hoạch', text: st.text };
  if (st) {
    const what = st.kind === 'term' ? st.cmd : st.kind === 'edit' || st.kind === 'read' ? st.file : (st.cmd || st.title);
    return { kind: 'permission', title: 'Xin quyền: ' + st.name, text: what || '', desc: st.desc || '', step: st };
  }
  const lc = s.lastConv;
  if (lc && lc.kind === 'assistant-text') return { kind: 'text', title: 'Claude hỏi anh', text: lastPara(tail.lastAnswer ? tail.lastAnswer.text : lc.text, 500) };
  const w = s.live && s.live.waitingFor;
  if (w) return { kind: 'other', title: WAITING_VI[w] || w, text: '' };
  return { kind: 'other', title: 'Đang chờ anh', text: '' };
}

// ===== Tâm trạng nhân vật: suy từ dữ liệu thật =====
function moodOf(s, tail, now) {
  if (s.state === 'needs-you') return 'ask';
  if (s.state === 'idle') return 'sleep';
  if (s.state === 'done') return now - s.lastActive < CELEBRATE_MS ? 'celebrate' : 'relax';
  // working
  if (tail.compactTs && now - tail.compactTs < 60000) return 'refresh';
  if (tail.lastErrorTs && now - tail.lastErrorTs < BUG_MS) return 'bug';
  if (s.ctx && s.ctx.pct >= 90) return 'overload';
  if (s.ctx && s.ctx.pct >= 70) return 'tired';
  const lc = s.lastConv;
  if (lc && lc.kind === 'tool-use' && (lc.name === 'Agent' || lc.name === 'Task')) return 'delegate';
  if ((tail.turnStart && now - tail.turnStart > DETERMINED_MS) || tail.turnTools > 30) return 'determined';
  if (!lc || lc.kind === 'tool-result' || lc.kind === 'user') return 'think';
  return 'focus';
}

// ===== Agent con: <project>/<session-id>/subagents/agent-*.jsonl + .meta.json =====
const metaCache = new Map(); // file -> { mtimeMs, v }
function readMeta(file) {
  try {
    const st = fs.statSync(file);
    const c = metaCache.get(file);
    if (c && c.mtimeMs === st.mtimeMs) return c.v;
    const v = JSON.parse(fs.readFileSync(file, 'utf8'));
    metaCache.set(file, { mtimeMs: st.mtimeMs, v });
    return v;
  } catch { return null; }
}
const subCache = new Map(); // file -> { mtimeMs, size, head, tail }
function subagentsOf(sessDir, now, parentLive, wantDetail, todayStart, onAccount) {
  const sdir = path.join(sessDir, 'subagents');
  let names;
  try { names = fs.readdirSync(sdir); } catch { return null; }
  const list = [];
  for (const n of names) {
    if (!/^agent-.+\.jsonl$/.test(n)) continue;
    const file = path.join(sdir, n);
    let st;
    try { st = fs.statSync(file); } catch { continue; }
    if (!wantDetail) { if (st.mtimeMs >= todayStart) onAccount(account(file, st.size)); continue; }
    const meta = readMeta(file.replace(/\.jsonl$/, '.meta.json')) || {};
    let c = subCache.get(file);
    try {
      if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size) {
        c = { mtimeMs: st.mtimeMs, size: st.size, head: c && c.head && c.head.firstPrompt ? c.head : parseHead(file, st.size, true), tail: parseTail(file, st.size, true) };
        subCache.set(file, c);
      }
    } catch { continue; }
    const a = account(file, st.size);
    if (st.mtimeMs >= todayStart) onAccount(a);
    let state;
    if (meta.finished) state = 'done';
    else if (now - st.mtimeMs < SUB_ACTIVE_MS || parentLive) state = 'working';
    else state = 'stale';
    list.push({
      id: n.slice(6, -6),
      description: meta.description || (c.head.firstPrompt ? cut(c.head.firstPrompt, 80) : 'Agent phụ'),
      agentType: meta.agentType || null,
      model: a.model || meta.model || null,
      background: meta.requestShape === 'background',
      state,
      activity: state === 'working' ? activityOf(c.tail.lastConv) : null,
      lastActive: st.mtimeMs,
      startedAt: c.head.firstTs || st.birthtimeMs || null,
      tokens: tokOf(a),
      toolCount: c.tail.toolCount,
      lastStep: state === 'working' ? c.tail.steps[c.tail.steps.length - 1] || null : null,
    });
  }
  list.sort((x, y) => (x.startedAt || 0) - (y.startedAt || 0));
  return list;
}

// ===== Quét =====
const fileCache = new Map(); // file -> { mtimeMs, size, head, tail }
let scanCache = { at: 0, result: null };

function scan() {
  const now = Date.now();
  if (scanCache.result && now - scanCache.at < SCAN_CACHE_MS) return scanCache.result;
  const todayStart = new Date(new Date(now).toDateString()).getTime();
  const todayKey = dayKey(now);
  const today = { tok: 0, out: 0, sessions: 0 };
  const addToday = (a) => { const d = a.byDay.get(todayKey); if (d) { today.tok += d.tok; today.out += d.out; } };
  const office = [];
  const history = [];
  const dirs = claudeDirs();
  const reqs = duyetRequests(now), reqUsed = new Set();
  for (const dir of dirs) {
    const live = readLive(dir);
    // Bản Claude Code có ghi sessions/<pid>.json: session không còn tiến trình = đã đóng → sang Lịch sử ngay.
    // Bản không ghi (không có thư mục sessions): đoán theo log như cũ.
    const tracked = fs.existsSync(path.join(dir, 'sessions'));
    for (const [id, L] of live) liveSeen.set(id, { L, at: now });
    for (const [id, v] of liveSeen) { if (!live.has(id)) { if (now - v.at < LIVE_GRACE_MS && pidAlive(v.L.pid)) live.set(id, v.L); else if (now - v.at >= LIVE_GRACE_MS) liveSeen.delete(id); } }
    const seen = new Set();
    const pdir = path.join(dir, 'projects');
    let projs = [];
    try { projs = fs.readdirSync(pdir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name); } catch { continue; }
    for (const proj of projs) {
      let files = [];
      try { files = fs.readdirSync(path.join(pdir, proj)).filter((f) => f.endsWith('.jsonl')); } catch { continue; }
      for (const f of files) {
        const file = path.join(pdir, proj, f);
        const id = f.slice(0, -6);
        let st;
        try { st = fs.statSync(file); } catch { continue; }
        const L = live.get(id) || null;
        let c = fileCache.get(file);
        try {
          if (!c || c.mtimeMs !== st.mtimeMs || c.size !== st.size) {
            const head = c && c.head && c.head.cwd && c.head.firstPrompt ? c.head : parseHead(file, st.size, false);
            c = { mtimeMs: st.mtimeMs, size: st.size, head, tail: st.size ? parseTail(file, st.size, false) : analyzeTail([], false) };
            fileCache.set(file, c);
          }
        } catch { continue; }
        seen.add(id);
        const lastActive = Math.max(st.mtimeMs, (L && L.statusUpdatedAt) || 0);
        const cwd = (L && L.cwd) || c.tail.cwd || c.head.cwd || null;
        const s = {
          id, cwd, project: cwd ? path.basename(cwd) : proj,
          title: c.head.firstPrompt || c.tail.lastPrompt || (L && L.name) || '(chưa có tin nhắn)',
          aiTitle: c.tail.aiTitle || c.head.aiTitle || null,
          lastPrompt: c.tail.lastPrompt,
          gitBranch: c.tail.gitBranch || c.head.gitBranch,
          entrypoint: (L && L.entrypoint) || c.head.entrypoint,
          startedAt: (L && L.startedAt) || c.head.firstTs || st.birthtimeMs,
          lastActive, size: st.size, live: L,
          lastConv: c.tail.lastConv, pendingTool: c.tail.pendingTool,
        };
        Object.assign(s, deriveState(s, now));
        if (L && reqs.has(id)) { reqUsed.add(id); duyetApply(s, reqs.get(id)); }
        if (L) lenhApply(s, now);
        const inOffice = !!L || (!tracked && now - lastActive < IDLE_MS);
        const sessDir = path.join(pdir, proj, id);
        if (inOffice) {
          const a = account(file, st.size);
          if (st.mtimeMs >= todayStart) addToday(a);
          s.tokens = tokOf(a);
          s.model = a.model;
          s.ctx = ctxInfo(a.model, a.ctx);
          s.activity = s.state === 'working' ? activityOf(c.tail.lastConv) : null;
          s.items = c.tail.items;
          s.toolCount = c.tail.toolCount;
          s.errorCount = c.tail.errorCount;
          const subs = subagentsOf(sessDir, now, !!L && L.status === 'busy', true, todayStart, addToday) || [];
          s.subagentTotal = subs.length;
          s.subTokens = subs.reduce((n, x) => n + x.tokens.tok, 0);
          // bàn tròn: hiện đủ mọi agent con đang làm, vừa xong (3 phút), lâu không động tĩnh (30 phút, quá nữa coi như bỏ dở)
          s.subagents = subs.filter((x) => x.state === 'working' || now - x.lastActive < (x.state === 'done' ? SUB_DONE_SHOW_MS : SUB_STALE_SHOW_MS));
          s.ask = s.duyetAsk || (s.state === 'needs-you' ? askOf(s, c.tail) : null);
          delete s.duyetAsk;
          s.mood = moodOf(s, c.tail, now);
          s.steps = c.tail.steps;
          s.lastAnswer = c.tail.lastAnswer;
          s.turnStart = c.tail.turnStart;
          delete s.lastConv; delete s.pendingTool;
          office.push(s);
        } else {
          if (st.mtimeMs >= todayStart) { addToday(account(file, st.size)); subagentsOf(sessDir, now, false, false, todayStart, addToday); }
          history.push({ id, cwd: s.cwd, project: s.project, title: s.title, aiTitle: s.aiTitle, lastPrompt: s.lastPrompt, gitBranch: s.gitBranch, lastActive, size: st.size });
        }
        if (st.mtimeMs >= todayStart) today.sessions++;
      }
    }
    // Session đang chạy nhưng chưa có file .jsonl
    for (const [id, L] of live) {
      if (seen.has(id)) continue;
      // Tiến trình "claude -p" do công cụ khác gọi (vd dịch thuật, --no-session-persistence): không phải session làm việc
      if (/^sdk/.test(L.entrypoint || '')) continue;
      const s = { id, cwd: L.cwd, project: L.cwd ? path.basename(L.cwd) : '?', title: L.name || '(session mới)', aiTitle: null,
        startedAt: L.startedAt || now, lastActive: L.statusUpdatedAt || L.startedAt || now, live: L, items: [], subagents: [], subagentTotal: 0, tokens: null, steps: [] };
      Object.assign(s, deriveState(s, now));
      if (reqs.has(id)) { reqUsed.add(id); duyetApply(s, reqs.get(id)); }
      lenhApply(s, now);
      const noTail = analyzeTail([], false);
      s.ask = s.duyetAsk || (s.state === 'needs-you' ? askOf(s, noTail) : null);
      delete s.duyetAsk;
      s.mood = moodOf(s, noTail, now);
      // session vừa mở, chưa có hội thoại: không phải "vừa xong"
      if (s.state === 'done' && !s.ask && !(s.lenh && s.lenh.cho)) { s.why = 'Mới mở, chưa giao việc'; s.mood = 'relax'; s.fresh = true; }
      delete s.lastConv;
      office.push(s);
    }
  }
  // câu hỏi của session không hiện trong văn phòng (công cụ khác gọi claude -p, session đã tắt): nhả hook để Claude Code tự xử lý
  // không còn trang localhost nào đang mở (Sếp không ngồi xem): nhả mọi câu hỏi ngay, không bắt Claude chờ tới hết hạn
  const noViewer = now - duyet.lastView > DUYET_VIEW_MS;
  for (const [id, r] of reqs) if (noViewer || (!reqUsed.has(id) && now - r.at > 5000)) duyetAnswer(r.rid, 'pass');
  // giữ máy chờ lệnh: không ai mở trang 90 giây (tab ẩn bị trình duyệt giãn nhịp hỏi) → xoá xem.json, hook thoát, Claude dừng như thường
  xemWrite(office, now);
  const rank = { 'needs-you': 0, working: 1, done: 1, idle: 1 };
  office.sort((a, b) => rank[a.state] - rank[b.state] || (a.startedAt || 0) - (b.startedAt || 0));
  history.sort((a, b) => b.lastActive - a.lastActive);
  const counts = { 'needs-you': 0, working: 0, done: 0, idle: 0 };
  for (const s of office) counts[s.state]++;
  const result = { now, counts, today, limits: readLimits(), office, history, dirs, duyet: { available: !!DUYET_DIR, on: duyet.on }, thresholds: { WORKING_MS, PENDING_MS, IDLE_MS } };
  scanCache = { at: now, result };
  return result;
}

function sessionDetail(id) {
  for (const [file, c] of fileCache) {
    if (path.basename(file, '.jsonl') === id) return { id, chat: c.tail.chat, sep: lenhSent.get(id) || [], items: c.tail.items, title: c.head.firstPrompt, lastPrompt: c.tail.lastPrompt, cwd: c.tail.cwd || c.head.cwd, toolCount: c.tail.toolCount, errorCount: c.tail.errorCount };
  }
  return null;
}

// ===== HTTP =====
const ALLOWED_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);
function hostOk(req) {
  const h = req.headers.host;
  if (!h) return false;
  const m = /^(\[::1\]|[^:]+)(?::(\d+))?$/.exec(h.toLowerCase());
  if (!m || !ALLOWED_HOSTS.has(m[1])) return false;
  if (m[2] && Number(m[2]) !== PORT) return false;
  return true;
}
function originOk(req) {
  const o = req.headers.origin;
  if (o === undefined) return true;
  return o.toLowerCase() === 'http://' + String(req.headers.host).toLowerCase();
}
const CSP = "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'";
function send(res, code, type, body, extra) {
  res.writeHead(code, Object.assign({
    'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
  }, extra || {}));
  res.end(body);
}
const json = (res, v) => send(res, 200, 'application/json; charset=utf-8', JSON.stringify(v));

// Các đường dẫn dùng chung cho máy này và điện thoại (remote = qua wifi)
const STATIC_JS = new Set(['/app.js', '/chars.js', '/qr.js']); // danh sách cố định, không ghép đường dẫn từ URL
function route(req, res, url, remote) {
  if (url.pathname === '/' || url.pathname === '/index.html') return send(res, 200, 'text/html; charset=utf-8', fs.readFileSync(path.join(APP_DIR, 'index.html')), { 'Content-Security-Policy': CSP });
  if (STATIC_JS.has(url.pathname)) return send(res, 200, 'text/javascript; charset=utf-8', fs.readFileSync(path.join(APP_DIR, url.pathname.slice(1))));
  switch (url.pathname) {
    case '/api/office': { if (!remote) duyet.lastView = Date.now(); const r = scan(); return json(res, Object.assign({}, r, { history: undefined, historyCount: r.history.length })); }
    case '/api/history': { const r = scan(); return json(res, { now: r.now, history: r.history }); }
    case '/api/session': {
      const id = url.searchParams.get('id') || '';
      if (!/^[0-9a-f-]{8,64}$/i.test(id)) return send(res, 400, 'text/plain; charset=utf-8', 'id không hợp lệ');
      scan();
      const d = sessionDetail(id);
      return d ? json(res, d) : send(res, 404, 'text/plain; charset=utf-8', 'Không thấy session');
    }
    case '/api/phone': if (!remote) return json(res, phoneInfo()); break; // điện thoại không được xem / đổi chế độ này
    case '/favicon.ico': return send(res, 204, 'text/plain', '');
  }
  return send(res, 404, 'text/plain; charset=utf-8', 'Not Found');
}

const server = http.createServer((req, res) => {
  try {
    if (!hostOk(req) || !originOk(req)) return send(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
    const url = new URL(req.url, 'http://localhost');
    // Bật / tắt chế độ điện thoại: chỉ từ trang của chính máy này (Origin bắt buộc + header riêng → trang lạ không gửi được)
    if (req.method === 'POST' && url.pathname === '/api/phone') {
      if (req.headers['x-session-hub'] !== '1' || !req.headers.origin || !/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 2000) req.destroy(); });
      req.on('end', () => {
        let j; try { j = JSON.parse(body); } catch { return send(res, 400, 'text/plain; charset=utf-8', 'JSON không hợp lệ'); }
        // người dùng bấm Bật / Đổi mã: ghi nhận "muốn chia sẻ" (để tự theo IP mới khi đổi wifi); bấm Tắt: thôi theo
        if (j && j.on) phoneStart(String(j.ip || ''), !!j.renew, (e) => { if (e) return send(res, 409, 'application/json; charset=utf-8', JSON.stringify({ error: phoneErr(e) })); phone.want = true; phone.changed = null; json(res, phoneInfo()); });
        else { phone.want = false; phone.changed = null; phoneStop(() => json(res, phoneInfo())); }
      });
      return;
    }
    // Sếp duyệt: bật / tắt công tắc, hoặc trả lời một câu xin quyền. Cùng hàng rào như /api/close;
    // điện thoại không có đường này (cổng điện thoại chỉ GET)
    if (req.method === 'POST' && url.pathname === '/api/duyet') {
      if (req.headers['x-session-hub'] !== '1' || !req.headers.origin || !/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 24000) req.destroy(); });
      req.on('end', () => {
        let j; try { j = JSON.parse(body); } catch { return send(res, 400, 'text/plain; charset=utf-8', 'JSON không hợp lệ'); }
        if (!j || typeof j !== 'object') return send(res, 400, 'text/plain; charset=utf-8', 'JSON không hợp lệ');
        let r;
        if (typeof j.on === 'boolean') {
          try { duyetSetOn(j.on); r = { ok: true, on: duyet.on }; } catch (e) { r = { error: e.message, code: 409 }; }
          scanCache = { at: 0, result: null };
        } else if (j.lenh && typeof j.lenh === 'object') r = lenhSend(String(j.lenh.sid || ''), j.lenh.text);
        else if (typeof j.huy === 'string') r = lenhCancel(j.huy);
        else r = duyetAnswer(String(j.rid || ''), String(j.behavior || ''), j.message, j.answers);
        if (r.error) return send(res, r.code || 409, 'application/json; charset=utf-8', JSON.stringify({ error: r.error }));
        json(res, r);
      });
      return;
    }
    // Tắt nhanh một session: cùng hàng rào như /api/phone; điện thoại không có đường này
    if (req.method === 'POST' && url.pathname === '/api/close') {
      if (req.headers['x-session-hub'] !== '1' || !req.headers.origin || !/^application\/json/.test(req.headers['content-type'] || '')) return send(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
      let body = '';
      req.on('data', (d) => { body += d; if (body.length > 2000) req.destroy(); });
      req.on('end', () => {
        let j; try { j = JSON.parse(body); } catch { return send(res, 400, 'text/plain; charset=utf-8', 'JSON không hợp lệ'); }
        const r = closeSession(j && String(j.id || ''));
        if (r.error) return send(res, r.code || 409, 'application/json; charset=utf-8', JSON.stringify({ error: r.error }));
        json(res, r);
      });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed', { Allow: 'GET, HEAD' });
    return route(req, res, url, false);
  } catch (e) {
    return send(res, 500, 'text/plain; charset=utf-8', 'Lỗi server: ' + (e && e.message));
  }
});

// ===== Xem trên điện thoại qua wifi =====
const LAN_PORT = Number(process.env.SESSION_HUB_LAN_PORT) || PORT + 1;
const phone = { server: null, ip: null, token: null, clients: new Map(), fails: new Map() };
// Mã bí mật giữ qua các lần mở lại server để icon màn hình chính trên điện thoại vẫn vào được.
// File thứ hai server được ghi (ngoài .server.json). Chỉ đổi mã khi bấm "Đổi mã". Server thử (NO_STATE) không đọc / ghi file này.
// Chia sẻ vẫn TẮT mỗi lần mở lại server: phải bấm Bật trên máy.
const PHONE_FILE = path.join(APP_DIR, '.phone.json');
function phoneLoad() {
  if (process.env.SESSION_HUB_NO_STATE) return {};
  try { const j = JSON.parse(fs.readFileSync(PHONE_FILE, 'utf8')); return j && /^[A-Za-z0-9_-]{20,64}$/.test(j.token || '') ? j : {}; } catch { return {}; }
}
function phoneSave(j) {
  if (process.env.SESSION_HUB_NO_STATE) return;
  try { fs.writeFileSync(PHONE_FILE, JSON.stringify(j), { mode: 0o600 }); } catch { /* không ghi được thì mã chỉ sống tới lần mở lại server */ }
}
let phoneSaved = phoneLoad();
// IPv4 mạng nội bộ của máy; card mạng ảo (Hyper-V, WSL, VirtualBox, VMware, Docker) xếp sau
function lanIps() {
  const out = [], nets = os.networkInterfaces();
  for (const name of Object.keys(nets)) for (const a of nets[name] || []) {
    if ((a.family !== 'IPv4' && a.family !== 4) || a.internal) continue;
    if (!/^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address)) continue;
    out.push({ ip: a.address, name, virt: /vethernet|virtualbox|vmware|hyper-v|wsl|docker|loopback|bluetooth/i.test(name) });
  }
  // kiểm thử: biến môi trường cho thêm 1 địa chỉ loopback 127.x giả làm IP wifi (không ra mạng, không đụng tường lửa)
  // "@<đường dẫn file>": đọc danh sách IP thử (cách nhau bởi dấu phẩy / xuống dòng) mỗi lần gọi → giả được việc đổi wifi
  // Có biến này thì CHỈ dùng IP thử, bỏ qua card mạng thật (tránh tự mở cổng trên wifi thật → hộp hỏi tường lửa)
  let tip = process.env.SESSION_HUB_LAN_TEST_IP;
  if (tip) {
    if (tip.charAt(0) === '@') { try { tip = fs.readFileSync(tip.slice(1), 'utf8'); } catch { tip = ''; } }
    out.length = 0;
    tip.split(/[\s,]+/).forEach((t) => { if (/^127\.\d+\.\d+\.\d+$/.test(t)) out.push({ ip: t, name: 'thử nghiệm', virt: false }); });
  }
  const wifi = (x) => (/wi-?fi|wlan|wireless/i.test(x.name) ? 0 : 1);
  return out.sort((a, b) => a.virt - b.virt || wifi(a) - wifi(b));
}
function phoneInfo() {
  const now = Date.now();
  for (const [k, t] of phone.clients) if (now - t > 2 * 60000) phone.clients.delete(k);
  return { on: !!phone.server, want: phone.want, waiting: phone.want && !phone.server, changed: phone.changed, ip: phone.ip, lastIp: phoneSaved.ip || null, port: LAN_PORT, ips: lanIps(), url: phone.server ? 'http://' + phone.ip + ':' + LAN_PORT + '/?k=' + phone.token : null, clients: phone.clients.size };
}
function phoneErr(e) {
  if (e && e.code === 'EADDRINUSE') return 'Cổng ' + LAN_PORT + ' đang bị chương trình khác dùng.';
  if (e && e.code === 'EADDRNOTAVAIL') return 'IP này không còn trên máy (đổi wifi?). Chọn lại IP.';
  return (e && e.message) || 'Không mở được cổng.';
}
function phoneStop(cb) {
  const s0 = phone.server;
  phone.server = null; phone.token = null; phone.clients.clear();
  if (!s0) return cb && cb();
  s0.close(() => cb && cb());
  if (s0.closeAllConnections) s0.closeAllConnections();
}
// Tự theo IP mới khi máy đổi wifi / router cấp IP khác. Chỉ khi người dùng đã bấm Bật
// (phone.want) trong lần chạy server này. IP đang dùng biến mất → đóng cổng cũ, mở lại trên IP mới (ưu tiên IP đã lưu,
// rồi card thật đầu tiên), CÙNG mã; ghi phone.changed để hộp 📱 báo "quét lại QR". Không còn IP nội bộ nào → chờ mạng.
phone.want = false; phone.changed = null; phone.moving = false;
function phoneWatch() {
  if (!phone.want || phone.moving) return;
  const ips = lanIps();
  if (phone.server && ips.some((x) => x.ip === phone.ip)) return;
  const from = phone.ip;
  const pick = ips.find((x) => x.ip === phoneSaved.ip) || ips.find((x) => !x.virt) || null;
  if (!pick) { if (phone.server) { console.log('Xem trên điện thoại: mất IP ' + from + ', chờ mạng wifi'); phoneStop(); } return; }
  phone.moving = true;
  phoneStart(pick.ip, false, (e) => {
    phone.moving = false;
    if (e) { console.log('Xem trên điện thoại: chưa mở lại được trên ' + pick.ip + ': ' + phoneErr(e)); return; }
    if (from && from !== pick.ip) phone.changed = { from, to: pick.ip, at: Date.now() };
  });
}
setInterval(phoneWatch, 5000).unref();
function phoneStart(ip, renew, cb) {
  let done = false; const fin = (e) => { if (!done) { done = true; cb(e); } };
  if (!lanIps().some((x) => x.ip === ip)) return fin(new Error('IP không thuộc mạng nội bộ của máy.'));
  phoneStop(() => {
    // dùng lại mã đã lưu; chỉ sinh mã mới khi chưa có hoặc khi bấm "Đổi mã" (renew)
    const tok = (!renew && phoneSaved.token) || crypto.randomBytes(18).toString('base64url');
    phoneSaved = { token: tok, ip }; phoneSave(phoneSaved);
    const s1 = http.createServer(lanHandler);
    s1.on('error', (e) => { if (phone.server === s1) { phone.server = null; phone.token = null; } fin(e); });
    s1.listen(LAN_PORT, ip, () => { phone.server = s1; phone.ip = ip; phone.token = tok; console.log('Xem trên điện thoại: đang mở http://' + ip + ':' + LAN_PORT + ' (cần mã bí mật)'); fin(null); });
  });
}
function cookieTok(req) { const m = /(?:^|;\s*)hub_k=([A-Za-z0-9_-]+)/.exec(req.headers.cookie || ''); return m ? m[1] : ''; }
function tokOk(t) { if (!phone.token || !t) return false; const a = Buffer.from(t), b = Buffer.from(phone.token); return a.length === b.length && crypto.timingSafeEqual(a, b); }
const PHONE_DENY = '<!DOCTYPE html><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="font:16px sans-serif;background:#110d22;color:#ece8ff;padding:24px">' +
  '<h3>Văn phòng 9.0</h3><p>Link đã hết hạn hoặc chia sẻ đang tắt.</p><p>Trên máy tính: bấm nút 📱, bật chia sẻ rồi quét lại mã QR.</p></body>';
function lanHandler(req, res) {
  try {
    const ra = req.socket.remoteAddress || '';
    const fl = phone.fails.get(ra);
    if (fl && fl.n >= 20 && Date.now() - fl.t < 10 * 60000) return send(res, 429, 'text/plain; charset=utf-8', 'Thử sai quá nhiều lần, chờ 10 phút.');
    const host = phone.ip + ':' + LAN_PORT;
    if (String(req.headers.host || '').toLowerCase() !== host) return send(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
    if (req.headers.origin !== undefined && String(req.headers.origin).toLowerCase() !== 'http://' + host) return send(res, 403, 'text/plain; charset=utf-8', 'Forbidden');
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'text/plain; charset=utf-8', 'Method Not Allowed', { Allow: 'GET, HEAD' });
    const fail = () => { const x = phone.fails.get(ra) || { n: 0, t: 0 }; x.n = Date.now() - x.t > 10 * 60000 ? 1 : x.n + 1; x.t = Date.now(); phone.fails.set(ra, x); };
    const url = new URL(req.url, 'http://' + host);
    const qk = url.pathname === '/' ? url.searchParams.get('k') : null;
    if (qk) {
      // mở link trong mã QR: trả thẳng trang (không chuyển hướng) kèm cookie cho các lệnh /api sau đó.
      // Không chuyển hướng / không bỏ mã khỏi link vì: Safari iOS mở từ app Camera có thể không gửi cookie ở bước chuyển hướng,
      // và icon "Thêm vào màn hình chính" của iOS có kho cookie riêng → phải giữ mã trong link để icon tự vào được.
      // SameSite=Lax là đủ: phía điện thoại chỉ có GET để xem, không có lệnh thay đổi gì.
      if (!tokOk(qk)) { fail(); return send(res, 403, 'text/html; charset=utf-8', PHONE_DENY); }
      phone.fails.delete(ra);
      res.setHeader('Set-Cookie', 'hub_k=' + qk + '; HttpOnly; SameSite=Lax; Path=/; Max-Age=86400');
    } else if (!tokOk(cookieTok(req))) { fail(); return send(res, 403, 'text/html; charset=utf-8', PHONE_DENY); }
    phone.clients.set(ra, Date.now());
    return route(req, res, url, true);
  } catch (e) {
    return send(res, 500, 'text/plain; charset=utf-8', 'Lỗi server: ' + (e && e.message));
  }
}

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') { console.error('Cổng ' + PORT + ' đang được dùng (có thể Session Hub đã chạy).'); process.exit(98); }
  console.error(e); process.exit(1);
});
server.listen(PORT, HOST, () => {
  // 🐃 bật sẵn mỗi lần mở server; SESSION_HUB_DUYET_OFF=1 để mở ở trạng thái tắt (kiểm thử)
  if (DUYET_DIR) { try { duyetSetOn(false); if (!process.env.SESSION_HUB_DUYET_OFF) duyetSetOn(true); } catch { /* chưa tạo được thư mục: tính năng tắt */ } }
  // Server thử nghiệm (SESSION_HUB_NO_STATE=1) không ghi đè .server.json của server chính
  if (!process.env.SESSION_HUB_NO_STATE) { try { fs.writeFileSync(STATE_FILE, JSON.stringify({ pid: process.pid, port: PORT, startedAt: Date.now() })); } catch { /* không bắt buộc */ } }
  console.log('Session Hub: http://localhost:' + PORT + '  (thư mục Claude: ' + claudeDirs().join(', ') + ')');
});
function cleanup() {
  try { const j = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8')); if (j.pid === process.pid) fs.unlinkSync(STATE_FILE); } catch { /* bỏ qua */ }
}
process.on('exit', () => { cleanup(); duyetOff(); });
for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(sig, () => process.exit(0));
