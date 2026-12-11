'use strict';
/*
 * Hook PermissionRequest của Claude Code → Sếp Trâu duyệt / từ chối trên Session Hub.
 * - Hộp thư bằng file, KHÔNG gọi mạng: ghi câu hỏi vào .duyet/req-<rid>.json, chờ .duyet/ans-<rid>.json do server ghi.
 * - Không quyết gì (exit 0, không in) khi: chưa bật "🐃 Sếp duyệt" trên trang, server không chạy, đọc stdin lỗi,
 *   tool là AskUserQuestion / ExitPlanMode, quá hạn chờ, hoặc Sếp bấm "Để VS Code hỏi" → Claude Code hỏi như bình thường.
 * - Chỉ trả "allow" một lần (không thêm luật quyền, không sửa input) hoặc "deny" kèm lý do.
 * - Chỉ dùng module có sẵn của Node.
 *
 * Sự kiện Stop (💬 Sếp giao lệnh): Claude xong lượt →
 * - có .duyet/lenh-<sid>.json (Sếp đã gửi lệnh) → lấy lệnh (rename rồi xoá), trả {decision:"block", reason: lệnh} → Claude làm tiếp;
 * - không có lệnh, Sếp đang mở trang (.duyet/xem.json mới trong 90 giây và có session này) → TỰ GIỮ MÁY: ghi cho-<sid>.json,
 *   chờ lệnh; nhả (exit 0, Claude dừng như thường) ngay khi anh gõ trong VS Code (log của session có queue-operation
 *   "enqueue" mới — chỉ ĐỌC log), tắt 🐃, không ai mở trang, hoặc quá 55 phút;
 * - còn lại: exit 0 ngay.
 *
 * Sự kiện PreToolUse, tool AskUserQuestion (❓ Sếp chọn đáp án): trang Hub đang mở → ghi
 * req-<rid>.json kind "question", chờ ans {behavior:"answer", answers:{<câu hỏi>: <đáp án>}} → trả permissionDecision "allow"
 * + updatedInput = input gốc + answers. "pass" / đóng trang / quá hạn → exit 0, VS Code hiện hộp chọn như thường.
 * Cài: thêm vào ~/.claude/settings.json (xem README › Sếp duyệt từ Session Hub).
 * Kiểm thử: SESSION_HUB_DUYET_DIR trỏ thư mục hộp thư khác (server thử dùng cùng biến).
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto'); // chỉ để sinh mã câu hỏi ngẫu nhiên

const DIR = process.env.SESSION_HUB_DUYET_DIR || path.join(__dirname, '..', '.duyet');
const WAIT_MS = 280 * 1000;   // chờ tối đa (settings.json đặt timeout 300 giây); quá hạn → để Claude Code hỏi
const POLL_MS = 400;
const INPUT_MAX = 64 * 1024;  // cắt input quá lớn trước khi ghi ra file
const HOLD_MAX_MS = 55 * 60 * 1000; const VIEW_MS = 90 * 1000; // Stop: giữ máy tối đa (settings.json đặt timeout 3600 giây cho Stop)
const SKIP = new Set(['AskUserQuestion', 'ExitPlanMode']); // cần câu trả lời có nội dung, không chỉ cho phép / từ chối

let reqFile = null, ansFile = null, choFile = null;
function cleanup() {
  for (const f of [reqFile, ansFile, choFile]) if (f) { try { fs.unlinkSync(f); } catch { /* đã xoá */ } }
}
function pass() { cleanup(); process.exit(0); }
function alive(pid) {
  if (!Number.isInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
// Đang bật khi .duyet/bat.json có on = true và pid server còn sống
function isOn() {
  try { const j = JSON.parse(fs.readFileSync(path.join(DIR, 'bat.json'), 'utf8')); return !!j && j.on === true && alive(j.pid); } catch { return false; }
}
function writeAtomic(file, text) {
  const tmp = file + '.' + process.pid + '.tmp';
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}
function capInput(v) {
  const s = JSON.stringify(v == null ? {} : v);
  if (s.length <= INPUT_MAX) return v;
  // quá lớn: giữ các chuỗi đầu, cắt ngắn từng chuỗi
  const out = {};
  if (v && typeof v === 'object') for (const k of Object.keys(v).slice(0, 20)) out[k] = typeof v[k] === 'string' ? v[k].slice(0, 4000) : v[k];
  return JSON.stringify(out).length <= INPUT_MAX ? out : { _cut: s.slice(0, 4000) };
}

if (!isOn()) process.exit(0);

let raw = '';
const guard = setTimeout(pass, 5000); // stdin không kết thúc → bỏ qua
process.stdin.setEncoding('utf8');
process.stdin.on('data', (d) => { raw += d; if (raw.length > 4 * 1024 * 1024) pass(); });
process.stdin.on('error', pass);
process.stdin.on('end', () => {
  clearTimeout(guard);
  let j;
  try { j = JSON.parse(raw); } catch { return pass(); }
  if (j && j.hook_event_name === 'Stop') return stopFlow(j);
  if (!j || typeof j !== 'object' || typeof j.tool_name !== 'string') return pass();
  if (!/^[0-9a-f-]{8,64}$/i.test(j.session_id || '')) return pass();
  // ❓ PreToolUse AskUserQuestion: Sếp chọn đáp án trên Hub (chỉ khi trang đang mở và session ở văn phòng; hộp chọn của VS Code
  // chỉ hiện sau khi hook này thoát → "Để VS Code hỏi" / đóng trang / quá hạn là trả về VS Code)
  const isQ = j.hook_event_name === 'PreToolUse';
  if (isQ && (j.tool_name !== 'AskUserQuestion' || !j.tool_input || !Array.isArray(j.tool_input.questions) || !viewing(j.session_id))) return pass();
  if (!isQ && SKIP.has(j.tool_name)) return pass();
  const rid = crypto.randomBytes(12).toString('hex');
  reqFile = path.join(DIR, 'req-' + rid + '.json');
  ansFile = path.join(DIR, 'ans-' + rid + '.json');
  const at = Date.now();
  try {
    writeAtomic(reqFile, JSON.stringify({
      v: 1, rid, at, until: at + WAIT_MS, hookPid: process.pid,
      sessionId: j.session_id, cwd: typeof j.cwd === 'string' ? j.cwd : null, mode: j.permission_mode || null,
      kind: isQ ? 'question' : 'permission', tool: j.tool_name, input: capInput(j.tool_input),
    }));
  } catch { reqFile = null; return pass(); }
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(sig, pass);
  const timer = setInterval(() => {
    let a = null;
    try { a = JSON.parse(fs.readFileSync(ansFile, 'utf8')); } catch { /* chưa có trả lời */ }
    if (a) {
      clearInterval(timer);
      if (isQ) { // đáp án của Sếp: giữ nguyên input gốc, thêm answers {câu hỏi: đáp án}
        if (a.behavior !== 'answer' || !a.answers || typeof a.answers !== 'object') return pass();
        cleanup();
        process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'allow', permissionDecisionReason: 'Sếp Trâu trả lời trên Session Hub', updatedInput: Object.assign({}, j.tool_input, { answers: a.answers }) } }), () => process.exit(0));
        return;
      }
      let out = null;
      if (a.behavior === 'allow') out = { behavior: 'allow' };
      else if (a.behavior === 'deny') out = { behavior: 'deny', message: 'Sếp Trâu (Session Hub) từ chối' + (typeof a.message === 'string' && a.message.trim() ? ': ' + a.message.trim().slice(0, 500) : '.') };
      if (!out) return pass(); // "pass": để Claude Code hỏi như bình thường
      cleanup();
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision: out } }), () => process.exit(0));
      return;
    }
    if (Date.now() - at > WAIT_MS || !isOn() || !fs.existsSync(reqFile) || (isQ && !viewing(j.session_id))) { clearInterval(timer); pass(); }
  }, POLL_MS);
});

// ===== 💬 Stop: giao lệnh của Sếp =====
function readJ(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }
// lấy lệnh đúng một lần: rename sang tên riêng của tiến trình này rồi đọc, xoá
function takeLenh(sid) {
  const f = path.join(DIR, 'lenh-' + sid + '.json'), mine = f + '.' + process.pid + '.take';
  try { fs.renameSync(f, mine); } catch { return null; }
  const q = readJ(mine);
  try { fs.unlinkSync(mine); } catch { /* bỏ qua */ }
  return q && typeof q.text === 'string' && q.text.trim() ? q.text.trim().slice(0, 4000) : null;
}
function giveLenh(text) {
  cleanup();
  const reason = 'Lệnh mới của người dùng, gửi từ Session Hub (Sếp Trâu) trên chính máy này. Hãy xử lý như một tin nhắn mới của người dùng:\n\n' + text;
  process.stdout.write(JSON.stringify({ decision: 'block', reason }), () => process.exit(0));
}
// Sếp đang mở trang và session này nằm trong văn phòng
function viewing(sid) {
  const x = readJ(path.join(DIR, 'xem.json'));
  return !!x && typeof x.at === 'number' && Date.now() - x.at < VIEW_MS && Array.isArray(x.ids) && x.ids.includes(sid) && alive(x.pid);
}
// Theo dõi log của session (chỉ đọc phần mới ghi thêm): có "enqueue" = anh vừa gõ trong VS Code / có thông báo mới → nhả
function logWatcher(p) {
  if (typeof p !== 'string' || !/\.jsonl$/i.test(p)) return () => false;
  let pos = 0;
  try { pos = fs.statSync(p).size; } catch { return () => false; }
  return () => {
    let size = 0;
    try { size = fs.statSync(p).size; } catch { return false; }
    if (size <= pos) { pos = Math.min(pos, size); return false; }
    const n = Math.min(size - pos, 1024 * 1024), buf = Buffer.alloc(n);
    let fd = null;
    try { fd = fs.openSync(p, 'r'); fs.readSync(fd, buf, 0, n, pos); } catch { return false; } finally { if (fd !== null) try { fs.closeSync(fd); } catch { /* bỏ qua */ } }
    pos += n;
    return /"type":"queue-operation"[^\n]*"operation":"enqueue"|"operation":"enqueue"[^\n]*"type":"queue-operation"/.test(buf.toString('utf8'));
  };
}
function stopFlow(j) {
  const sid = j.session_id;
  if (!/^[0-9a-f-]{8,64}$/i.test(sid || '')) return pass();
  const t = takeLenh(sid);
  if (t) return giveLenh(t);
  if (!viewing(sid)) return pass();
  const start = Date.now(), typed = logWatcher(j.transcript_path);
  choFile = path.join(DIR, 'cho-' + sid + '.json');
  try { writeAtomic(choFile, JSON.stringify({ hookPid: process.pid, at: start, until: start + HOLD_MAX_MS })); } catch { choFile = null; return pass(); }
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGBREAK', 'SIGHUP']) process.on(sig, pass);
  let n = 0;
  const timer = setInterval(() => {
    const t2 = takeLenh(sid);
    if (t2) { clearInterval(timer); return giveLenh(t2); }
    if (typed() || Date.now() - start > HOLD_MAX_MS || (++n % 3 === 0 && (!isOn() || !viewing(sid)))) { clearInterval(timer); pass(); }
  }, POLL_MS);
}
