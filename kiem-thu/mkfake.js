'use strict';
/*
 * Tạo dữ liệu giả để chụp / kiểm tra giao diện (đủ các tâm trạng nhân vật). Toàn bộ nội dung là bịa.
 * Cách dùng:
 *   node kiem-thu/mkfake.js <thư-mục-đích> <pid-còn-sống>
 *   rồi chạy server với USERPROFILE=<thư-mục-đích>, PORT=4752, SESSION_HUB_NO_STATE=1
 * PID phải là tiến trình Windows còn sống (vd explorer.exe), không dùng $$ của Git Bash.
 * Chỉ ghi vào <thư-mục-đích>, không đụng ~/.claude thật.
 * TUYỆT ĐỐI không bấm nút ⏻ / gọi /api/close với session giả (PID giả trỏ vào tiến trình thật).
 */
const fs = require('fs');
const path = require('path');

const root = path.resolve(process.argv[2] || 'fake');
const PID = Number(process.argv[3]);
if (!PID) { console.error('Thiếu pid còn sống'); process.exit(1); }
const C = path.join(root, '.claude');
fs.rmSync(C, { recursive: true, force: true });
fs.mkdirSync(path.join(C, 'sessions'), { recursive: true });

const now = Date.now();
const iso = (ms) => new Date(ms).toISOString();
let seq = 0;
const uid = () => 'toolu_' + (++seq).toString().padStart(6, '0');
const hex = (n) => [...Array(n)].map(() => '0123456789abcdef'[Math.floor(Math.random() * 16)]).join('');
const sid = () => hex(8) + '-' + hex(4) + '-4' + hex(3) + '-a' + hex(3) + '-' + hex(12);

function usage(ctx) { return { input_tokens: 2000, output_tokens: 1500, cache_read_input_tokens: ctx || 120000, cache_creation_input_tokens: 9000 }; }
function L(cwd, o) { return Object.assign({ cwd, sessionId: 'x', gitBranch: 'main', entrypoint: 'claude-vscode' }, o); }
const user = (cwd, t, text) => L(cwd, { type: 'user', timestamp: iso(t), origin: { kind: 'human' }, message: { role: 'user', content: text } });
const ai = (cwd, t, blocks, ctx) => L(cwd, { type: 'assistant', timestamp: iso(t), message: { id: 'msg_' + hex(10), model: 'claude-opus-5-5', role: 'assistant', content: blocks, usage: usage(ctx) } });
const say = (cwd, t, text, ctx) => ai(cwd, t, [{ type: 'text', text }], ctx);
const use = (cwd, t, name, input, ctx) => { const id = uid(); const o = ai(cwd, t, [{ type: 'tool_use', id, name, input }], ctx); o._id = id; return o; };
const res = (cwd, t, id, text, err) => L(cwd, { type: 'user', timestamp: iso(t), message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: id, content: text, is_error: !!err }] } });

let pidFile = 1;
function session(cwd, title, lines, live, agoSec, subs) {
  const mtimeAgo = (agoSec || 0) * 1000;
  const id = sid();
  const dir = path.join(C, 'projects', cwd.replace(/[:\\/ ]/g, '-'));
  fs.mkdirSync(dir, { recursive: true });
  const all = [L(cwd, { type: 'ai-title', aiTitle: title })].concat(lines).map((o) => { const x = Object.assign({}, o); delete x._id; x.sessionId = id; return JSON.stringify(x); });
  const f = path.join(dir, id + '.jsonl');
  fs.writeFileSync(f, all.join('\n') + '\n');
  const mt = (now - (mtimeAgo || 0)) / 1000;
  fs.utimesSync(f, mt, mt);
  if (live) {
    fs.writeFileSync(path.join(C, 'sessions', (pidFile++) + '.json'), JSON.stringify(Object.assign({
      pid: PID, sessionId: id, cwd, startedAt: now - 3600e3 + pidFile * 60e3, kind: 'interactive', entrypoint: 'claude-vscode',
      updatedAt: now - (mtimeAgo || 0), statusUpdatedAt: now - (mtimeAgo || 0),
    }, live)));
  }
  (subs || []).forEach((sb) => {
    const sd = path.join(dir, id, 'subagents');
    fs.mkdirSync(sd, { recursive: true });
    const aid = 'a' + hex(15);
    const sl = [L(cwd, { type: 'user', isSidechain: true, timestamp: iso(now - 90e3), message: { role: 'user', content: sb.prompt } })].concat(sb.lines || []).map((o) => { const x = Object.assign({}, o, { isSidechain: true }); delete x._id; return JSON.stringify(x); });
    fs.writeFileSync(path.join(sd, 'agent-' + aid + '.jsonl'), sl.join('\n') + '\n');
    fs.writeFileSync(path.join(sd, 'agent-' + aid + '.meta.json'), JSON.stringify({ description: sb.desc, model: 'claude-haiku-5-5', agentType: 'Explore', finished: !!sb.finished }));
  });
  return id;
}

// Hạn mức 5H / 7D (server đọc ~/.claude.json → cachedUsageUtilization)
fs.writeFileSync(path.join(root, '.claude.json'), JSON.stringify({
  cachedUsageUtilization: { fetchedAtMs: now, utilization: {
    five_hour: { utilization_precise: 38, resets_at: iso(now + 2.5 * 3600e3) },
    seven_day: { utilization_precise: 54, resets_at: iso(now + 3 * 86400e3) },
  } },
}));

const SHOP = 'C:\\work\\shop-web', API = 'C:\\work\\api-server', APP = 'C:\\work\\mobile-app';
const T = (s) => now - s * 1000;

// ===== shop-web: 2 session (1 đang chờ bạn, 1 đang sửa giao diện) + agent con =====
{
  const u = use(SHOP, T(40), 'AskUserQuestion', { questions: [{ header: 'Cart', question: 'Should the shopping cart persist after the user signs out?', multiSelect: false,
    options: [{ label: 'Keep for 30 days', description: 'Store the cart server-side, merge on next sign-in' }, { label: 'Clear on sign-out', description: 'Simplest, matches current behaviour' }, { label: 'Ask the user', description: 'Show a prompt on sign-out' }] }] });
  session(SHOP, 'Persist cart after sign-out', [user(SHOP, T(600), 'Make the cart survive sign-out'), say(SHOP, T(60), 'I read the cart reducer and the session middleware.'), u],
    { status: 'waiting', waitingFor: 'dialog open' }, 30, [
      { desc: 'Find cart reducers', prompt: 'Find every reducer that touches the cart' },
      { desc: 'Audit localStorage usage', prompt: 'List all localStorage keys used by the cart' },
      { desc: 'Check e2e specs', prompt: 'Which e2e specs cover checkout?', finished: true },
    ]);
}
{
  const u = use(SHOP, T(2), 'Edit', { file_path: 'C:\\work\\shop-web\\src\\styles\\theme.css', old_string: ':root {\n  --bg: #ffffff;\n  --fg: #1a1a1a;\n}', new_string: ':root {\n  --bg: #ffffff;\n  --fg: #1a1a1a;\n}\n\n[data-theme="dark"] {\n  --bg: #14161a;\n  --fg: #e8eaed;\n}' });
  session(SHOP, 'Add dark mode toggle', [user(SHOP, T(240), 'Add a dark mode toggle to the header'), u], { status: 'busy' }, 1);
}

// ===== api-server: 1 session lỗi test, 1 session làm lâu (quyết tâm) =====
{
  const u = use(API, T(20), 'Bash', { command: 'npm test -- payments/webhook', description: 'Run the webhook tests' });
  session(API, 'Fix flaky payment webhook test', [user(API, T(300), 'The webhook test fails every third run, please fix'), u,
    res(API, T(10), u._id, 'FAIL  tests/payments/webhook.test.js\n  ● webhook › retries signed payload\n    expect(received).toBe(expected)\n    Expected: 200\n    Received: 409\n\n  at Object.<anonymous> (tests/payments/webhook.test.js:48:27)', true)],
  { status: 'busy' }, 2);
}
{
  const lines = [user(API, T(1500), 'Migrate every route to the v2 router')];
  for (let i = 0; i < 34; i++) { const u = use(API, T(1400 - i * 30), 'Grep', { pattern: 'router.get\\(', path: 'C:\\work\\api-server\\src\\routes' }); lines.push(u, res(API, T(1395 - i * 30), u._id, 'src/routes/orders.js:' + (10 + i))); }
  lines.push(use(API, T(4), 'Edit', { file_path: 'C:\\work\\api-server\\src\\routes\\orders.js', old_string: "router.get('/orders', list);", new_string: "v2.get('/orders', withAuth(list));" }));
  session(API, 'Migrate routes to the v2 router', lines, { status: 'busy' }, 1, [
    { desc: 'Map legacy endpoints', prompt: 'List all legacy endpoints and their handlers' },
    { desc: 'Check auth middleware', prompt: 'Verify every v2 route is wrapped with auth', finished: true },
  ]);
}

// ===== mobile-app: 1 session vừa xong (ăn mừng), 1 session ctx gần đầy (mệt) =====
session(APP, 'Draft the 2.4 release notes', [user(APP, T(400), 'Draft the release notes for 2.4'),
  say(APP, T(40), 'The release notes for 2.4 are drafted in `docs/release-2.4.md`. Nothing is waiting for review.\n\n- **New:** offline mode for saved lists. The sync queue lives in `src/sync/queue.ts`.\n- **Fixed:** crash when rotating the checkout screen (reproduced on iOS 16 and 17).\n- **Changed:** the minimum iOS version is now 16, so the old fallback in `Podfile` is gone.\n\nI left the store screenshots untouched.\n\nLessons recorded: none.')],
{ status: 'idle' }, 40);
{
  const u = use(APP, T(3), 'Read', { file_path: 'C:\\work\\mobile-app\\src\\navigation\\RootNavigator.tsx' }, 820000);
  session(APP, 'Refactor the navigation stack', [user(APP, T(900), 'Split the root navigator into tabs and modals'), u,
    res(APP, T(2), u._id, '     1\timport { createNativeStackNavigator } from "@react-navigation/native-stack";\n     2\t\n     3\tconst Stack = createNativeStackNavigator();\n     4\t\n     5\texport function RootNavigator() {\n     6\t  return (\n     7\t    <Stack.Navigator>\n     8\t      <Stack.Screen name="Home" component={Home} />'),
    say(APP, T(1), 'The navigator mixes tabs and modals in one stack.', 820000)], { status: 'busy' }, 1);
}
console.log('Đã tạo dữ liệu giả (project giả: shop-web, api-server, mobile-app) ở', root);
