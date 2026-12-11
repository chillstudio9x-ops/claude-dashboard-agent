'use strict';
/*
 * Cài / gỡ hook "🐃 Sếp" của Session Hub vào ~/.claude/settings.json (chỉ module có sẵn của Node, không gọi mạng).
 *   node hook/cai-hook.js          cài (hoặc cập nhật đường dẫn nếu đã cài)
 *   node hook/cai-hook.js --go     gỡ
 *   node hook/cai-hook.js --xem    chỉ in ra sẽ thay đổi gì, không ghi
 * Thêm 3 mục, cùng gọi hook/sep-duyet.js của THƯ MỤC NÀY (đường dẫn tuyệt đối, tự tính):
 *   PermissionRequest (matcher "*", 300 giây)       duyệt / từ chối quyền trên Hub
 *   PreToolUse (matcher "AskUserQuestion", 300 giây) chọn đáp án câu hỏi trên Hub
 *   Stop (3600 giây)                                  💬 giao việc / chat từ Hub
 * Giữ nguyên mọi thiết lập khác. Trước khi ghi: sao lưu settings.json → settings.json.bak-<thời điểm>.
 * Chạy lại an toàn: mục cũ trỏ tới sep-duyet.js được thay, không nhân đôi.
 * Sau khi cài: mở lại các tab / cửa sổ Claude Code (hoặc gõ /hooks) để session nhận hook.
 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const args = process.argv.slice(2);
const GO = args.includes('--go'), DRY = args.includes('--xem');
const HOOK = path.join(__dirname, 'sep-duyet.js').replace(/\\/g, '/');
const CMD = 'node "' + HOOK + '"';
const FILE = path.join(process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude'), 'settings.json');
const WANT = [
  ['PermissionRequest', '*', 300],
  ['PreToolUse', 'AskUserQuestion', 300],
  ['Stop', null, 3600],
];
const ours = (h) => h && typeof h.command === 'string' && /sep-duyet\.js/.test(h.command);

if (!fs.existsSync(HOOK)) { console.error('Không thấy ' + HOOK); process.exit(1); }
let raw = '', cfg = {};
if (fs.existsSync(FILE)) {
  raw = fs.readFileSync(FILE, 'utf8');
  try { cfg = raw.trim() ? JSON.parse(raw) : {}; } catch (e) {
    console.error('settings.json không phải JSON hợp lệ (' + e.message + '). Sửa file rồi chạy lại; không ghi gì.');
    process.exit(1);
  }
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) { console.error('settings.json không phải đối tượng JSON; không ghi gì.'); process.exit(1); }
}
const hooks = cfg.hooks && typeof cfg.hooks === 'object' ? cfg.hooks : {};
const log = [];
// bỏ mục cũ của Session Hub ở mọi sự kiện
for (const ev of Object.keys(hooks)) {
  if (!Array.isArray(hooks[ev])) continue;
  const before = JSON.stringify(hooks[ev]);
  hooks[ev] = hooks[ev].map((g) => (g && Array.isArray(g.hooks) ? Object.assign({}, g, { hooks: g.hooks.filter((h) => !ours(h)) }) : g))
    .filter((g) => !(g && Array.isArray(g.hooks) && g.hooks.length === 0));
  if (JSON.stringify(hooks[ev]) !== before) log.push('- bỏ mục cũ: ' + ev);
  if (!hooks[ev].length) delete hooks[ev];
}
if (!GO) {
  for (const [ev, matcher, timeout] of WANT) {
    const g = { hooks: [{ type: 'command', command: CMD, timeout }] };
    if (matcher) g.matcher = matcher;
    (hooks[ev] = hooks[ev] || []).push(Object.assign(matcher ? { matcher } : {}, g));
    log.push('+ ' + ev + (matcher ? ' [' + matcher + ']' : '') + ' → ' + CMD + ' (' + timeout + ' giây)');
  }
}
if (Object.keys(hooks).length) cfg.hooks = hooks; else delete cfg.hooks;
const out = JSON.stringify(cfg, null, 2) + '\n';

console.log('File: ' + FILE);
console.log(log.length ? log.join('\n') : '(không có gì để đổi)');
if (out === raw) { console.log('Không thay đổi.'); process.exit(0); }
if (DRY) { console.log('--xem: chưa ghi.'); process.exit(0); }
fs.mkdirSync(path.dirname(FILE), { recursive: true });
if (raw) {
  const bak = FILE + '.bak-' + new Date().toISOString().replace(/[:.]/g, '-');
  fs.writeFileSync(bak, raw);
  console.log('Sao lưu: ' + bak);
}
fs.writeFileSync(FILE + '.tmp', out);
fs.renameSync(FILE + '.tmp', FILE);
console.log(GO ? 'Đã gỡ hook Session Hub.' : 'Đã cài. Mở lại các tab Claude Code (hoặc gõ /hooks) để session nhận hook.');
