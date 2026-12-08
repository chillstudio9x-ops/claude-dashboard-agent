'use strict';
/*
 * Session Hub — extension tối thiểu.
 * - child_process chỉ dùng để chạy "node server.js" (không chạy lệnh nào khác).
 * - Không gọi mạng. Kiểm tra server đang chạy qua file .server.json (pid còn sống).
 * - Chỉ dừng server khi VS Code đóng nếu chính extension này đã khởi động nó.
 */
const vscode = require('vscode');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

let child = null;   // server do extension này khởi động
let panel = null;
let out = null;

function cfg() {
  const c = vscode.workspace.getConfiguration('sessionHub');
  return { dir: c.get('serverDir'), port: Number(c.get('port')) || 4747, node: c.get('nodePath') || 'node' };
}

function runningServer(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, '.server.json'), 'utf8'));
    try { process.kill(j.pid, 0); } catch (e) { if (e.code !== 'EPERM') return null; }
    return j;
  } catch { return null; }
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function ensureServer() {
  const { dir, port, node } = cfg();
  if (!dir) throw new Error('Chưa đặt sessionHub.serverDir (đường dẫn thư mục chứa server.js).');
  const cur = runningServer(dir);
  if (cur) return cur.port;
  if (!fs.existsSync(path.join(dir, 'server.js'))) throw new Error('Không thấy server.js trong ' + dir + ' (chỉnh sessionHub.serverDir).');
  out = out || vscode.window.createOutputChannel('Session Hub');
  const env = Object.assign({}, process.env, { PORT: String(port) });
  child = cp.spawn(node, ['server.js'], { cwd: dir, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', (d) => out.append(d.toString()));
  child.stderr.on('data', (d) => out.append(d.toString()));
  let exitCode = null;
  child.on('exit', (code) => { exitCode = code; child = null; });
  child.on('error', (e) => { out.appendLine('Lỗi khởi động node: ' + e.message); exitCode = -1; });
  for (let i = 0; i < 50; i++) {
    await sleep(100);
    const s = runningServer(dir);
    if (s) return s.port;
    if (exitCode !== null) break;
  }
  out.show(true);
  if (exitCode === 98) throw new Error('Cổng ' + port + ' đang bị chương trình khác dùng.');
  throw new Error('Không khởi động được server (xem Output > Session Hub).');
}

function webviewHtml(src, origin) {
  const nonce = crypto.randomBytes(16).toString('base64');
  return `<!DOCTYPE html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; frame-src ${origin}; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';">
<style>html,body,iframe{margin:0;padding:0;border:0;width:100%;height:100%;overflow:hidden;background:#14161a}</style></head>
<body><iframe src="${src}"></iframe>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  window.addEventListener('message', (e) => {
    if (e.origin !== ${JSON.stringify(origin)}) return;
    const d = e.data;
    if (d && (d.type === 'needs-you' || d.type === 'open')) vscode.postMessage(d);
  });
</script></body></html>`;
}

function openFolder(p) {
  if (typeof p !== 'string' || !path.isAbsolute(p)) return;
  try { if (!fs.statSync(p).isDirectory()) return; } catch { return; }
  vscode.commands.executeCommand('vscode.openFolder', vscode.Uri.file(p), { forceNewWindow: true });
}

async function openPanel() {
  const port = await ensureServer();
  const ext = await vscode.env.asExternalUri(vscode.Uri.parse(`http://localhost:${port}/`));
  const src = ext.toString(true);
  const origin = `${ext.scheme}://${ext.authority}`;
  if (panel) { panel.reveal(); return; }
  panel = vscode.window.createWebviewPanel('sessionHub', 'Session Hub', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true });
  panel.webview.html = webviewHtml(src, origin);
  panel.onDidDispose(() => { panel = null; });
  panel.webview.onDidReceiveMessage((d) => {
    if (!d || typeof d !== 'object') return;
    if (d.type === 'open') openFolder(d.path);
    if (d.type === 'needs-you') {
      const msg = `Session Hub: "${String(d.project || '?').slice(0, 80)}" cần bạn — ${String(d.why || '').slice(0, 160)}`;
      vscode.window.showWarningMessage(msg, 'Mở project').then((c) => { if (c) openFolder(d.cwd); });
    }
  });
}

async function openBrowser() {
  const port = await ensureServer();
  vscode.env.openExternal(vscode.Uri.parse(`http://localhost:${port}/`));
}

function stopOwned() {
  if (child) { try { child.kill(); } catch { /* bỏ qua */ } child = null; }
}

function activate(context) {
  const wrap = (fn) => async () => { try { await fn(); } catch (e) { vscode.window.showErrorMessage('Session Hub: ' + e.message); } };
  context.subscriptions.push(
    vscode.commands.registerCommand('sessionHub.open', wrap(openPanel)),
    vscode.commands.registerCommand('sessionHub.openBrowser', wrap(openBrowser)),
    vscode.commands.registerCommand('sessionHub.stop', () => {
      if (child) { stopOwned(); vscode.window.showInformationMessage('Session Hub: đã dừng server.'); }
      else vscode.window.showInformationMessage('Session Hub: server không do cửa sổ này khởi động, không dừng.');
    }),
    { dispose: stopOwned }
  );
}

function deactivate() { stopOwned(); }

module.exports = { activate, deactivate };
