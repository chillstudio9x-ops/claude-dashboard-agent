'use strict';
/*
 * Chụp / soi giao diện bằng Edge headless qua DevTools Protocol (chỉ localhost).
 *   node kiem-thu/chup.js <url> <thư-mục-ảnh> [lệnh...]
 * Lệnh: shot:<tên>                      chụp cả trang
 *       clip:<tên>:<x>:<y>:<w>:<h>:<scale> chụp một vùng, phóng to
 *       eval:<biểu thức JS>              in kết quả
 *       wait:<ms>
 * Cửa sổ 1680x950. Cần Node 22+ (WebSocket có sẵn).
 */
const { spawn, spawnSync } = require('child_process'); // chỉ để chạy / tắt Edge headless khi kiểm thử
// Edge tách tiến trình con: tắt mọi msedge.exe dùng đúng hồ sơ thử nghiệm này (không đụng Edge của người dùng)
const killEdge = () => { try { spawnSync('powershell', ['-NoProfile', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | Where-Object { $_.CommandLine -like '*" + prof.replace(/'/g, "''") + "*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"]); } catch { /* bỏ qua */ } };
const http = require('http');
const fs = require('fs');
const path = require('path');

const [url, outDir, ...cmds] = process.argv.slice(2);
const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;
const prof = path.join(outDir, 'edge-prof');
try { fs.rmSync(prof, { recursive: true, force: true }); } catch { /* bỏ qua */ }
const edge = spawn(EDGE, ['--headless=new', '--disable-gpu', '--hide-scrollbars', '--remote-debugging-port=' + PORT, '--user-data-dir=' + prof, '--window-size=' + (process.env.W || 1680) + ',' + (process.env.H || 950), 'about:blank'], { stdio: 'ignore' });

const get = (p) => new Promise((res, rej) => http.get({ host: '127.0.0.1', port: PORT, path: p }, (r) => { let s = ''; r.on('data', (d) => (s += d)); r.on('end', () => res(JSON.parse(s))); }).on('error', rej));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  let tabs;
  for (let i = 0; i < 120; i++) { try { tabs = await get('/json'); break; } catch { await sleep(250); } } // chờ tối đa ~30 giây (lần đầu tạo hồ sơ Edge hơi lâu)
  if (!tabs) { console.error('Edge không mở được cổng debug ' + PORT); killEdge(); process.exit(1); }
  const page = tabs.find((t) => t.type === 'page');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => (ws.onopen = r));
  let id = 0; const wait = new Map();
  ws.onmessage = (m) => {
    const j = JSON.parse(m.data);
    if (j.method === 'Runtime.exceptionThrown') console.log('LỖI JS:', j.params.exceptionDetails.exception && j.params.exceptionDetails.exception.description);
    if (j.method === 'Runtime.consoleAPICalled' && j.params.type === 'error') console.log('console.error:', JSON.stringify(j.params.args.map((x) => x.value || x.description)));
    if (j.id && wait.has(j.id)) { wait.get(j.id)(j); wait.delete(j.id); }
  };
  const send = (method, params) => new Promise((r) => { const i = ++id; wait.set(i, r); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  await send('Emulation.setDeviceMetricsOverride', { width: Number(process.env.W || 1680), height: Number(process.env.H || 950), deviceScaleFactor: 1, mobile: false });
  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url });
  await sleep(3500);
  for (const c of cmds) {
    const [k, ...a] = c.split(':');
    if (k === 'wait') await sleep(Number(a[0]));
    else if (k === 'eval') { const r = await send('Runtime.evaluate', { expression: a.join(':'), returnByValue: true }); console.log(JSON.stringify(r.result.result.value !== undefined ? r.result.result.value : r.result)); }
    else if (k === 'shot' || k === 'clip') {
      const p = { format: 'png' };
      if (k === 'clip') p.clip = { x: +a[1], y: +a[2], width: +a[3], height: +a[4], scale: +a[5] || 1 };
      const r = await send('Page.captureScreenshot', p);
      fs.writeFileSync(path.join(outDir, a[0] + '.png'), Buffer.from(r.result.data, 'base64'));
      console.log('đã chụp', a[0]);
    }
  }
  ws.close(); killEdge();
  setTimeout(() => process.exit(0), 300);
})().catch((e) => { console.error(e); killEdge(); process.exit(1); });
