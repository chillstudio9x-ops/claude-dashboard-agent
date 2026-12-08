/*
 * Tạo mã QR (Model 2, chế độ byte, mức sửa lỗi M, phiên bản 1–10) — tự viết, không thư viện ngoài.
 * QR.svg(text, px) → phần tử <svg> (nền trắng, chừa lề 4 ô) để quét bằng điện thoại.
 * Thuật toán theo chuẩn ISO/IEC 18004: mã hoá → Reed-Solomon → xếp khối → đặt module → chọn mặt nạ ít phạt nhất.
 */
(function () {
  'use strict';
  // mức M, phiên bản 1..10: số byte sửa lỗi mỗi khối, số khối
  var ECC_PER_BLOCK = [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26];
  var NUM_BLOCKS = [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5];
  var FORMAT_M = 0; // bit mức sửa lỗi M trong thông tin định dạng

  function rawModules(v) { var r = (16 * v + 128) * v + 64; if (v >= 2) { var n = Math.floor(v / 7) + 2; r -= (25 * n - 10) * n - 55; if (v >= 7) r -= 36; } return r; }
  function dataCodewords(v) { return Math.floor(rawModules(v) / 8) - ECC_PER_BLOCK[v] * NUM_BLOCKS[v]; }
  function alignPos(v) {
    if (v === 1) return [];
    var n = Math.floor(v / 7) + 2, size = v * 4 + 17, step = Math.ceil((v * 4 + 4) / (n * 2 - 2)) * 2, r = [6];
    for (var p = size - 7; r.length < n; p -= step) r.splice(1, 0, p);
    return r;
  }
  // GF(256), đa thức 0x11D
  function mul(x, y) { var z = 0; for (var i = 7; i >= 0; i--) { z = (z << 1) ^ ((z >>> 7) * 0x11D); z ^= ((y >>> i) & 1) * x; } return z & 0xFF; }
  function rsDivisor(deg) {
    var r = []; for (var i = 0; i < deg - 1; i++) r.push(0); r.push(1);
    var root = 1;
    for (var k = 0; k < deg; k++) { for (var j = 0; j < r.length; j++) { r[j] = mul(r[j], root); if (j + 1 < r.length) r[j] ^= r[j + 1]; } root = mul(root, 0x02); }
    return r;
  }
  function rsRemainder(data, div) {
    var r = div.map(function () { return 0; });
    data.forEach(function (b) { var f = b ^ r.shift(); r.push(0); div.forEach(function (c, i) { r[i] ^= mul(c, f); }); });
    return r;
  }
  function utf8(s) { var b = [], e = unescape(encodeURIComponent(s)); for (var i = 0; i < e.length; i++) b.push(e.charCodeAt(i)); return b; }

  function encode(text, forceMask) {
    var bytes = utf8(text), v;
    for (v = 1; v <= 10; v++) if (4 + (v < 10 ? 8 : 16) + bytes.length * 8 <= dataCodewords(v) * 8) break;
    if (v > 10) throw new Error('Chuỗi quá dài cho mã QR');
    // chuỗi bit dữ liệu
    var bits = [];
    function put(val, n) { for (var i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); }
    put(4, 4); put(bytes.length, v < 10 ? 8 : 16); bytes.forEach(function (b) { put(b, 8); });
    var cap = dataCodewords(v) * 8;
    put(0, Math.min(4, cap - bits.length));
    put(0, (8 - bits.length % 8) % 8);
    for (var pad = 0xEC; bits.length < cap; pad ^= 0xEC ^ 0x11) put(pad, 8);
    var data = []; for (var i = 0; i < bits.length; i += 8) { var x = 0; for (var j = 0; j < 8; j++) x = (x << 1) | bits[i + j]; data.push(x); }
    // chia khối, thêm Reed-Solomon, xen kẽ
    var nb = NUM_BLOCKS[v], el = ECC_PER_BLOCK[v], raw = Math.floor(rawModules(v) / 8), nShort = nb - raw % nb, shortLen = Math.floor(raw / nb);
    var blocks = [], div = rsDivisor(el), k = 0;
    for (var bi = 0; bi < nb; bi++) {
      var dat = data.slice(k, k + shortLen - el + (bi < nShort ? 0 : 1)); k += dat.length;
      var ecc = rsRemainder(dat, div);
      if (bi < nShort) dat.push(0);
      blocks.push(dat.concat(ecc));
    }
    var cw = [];
    for (var ci = 0; ci < blocks[0].length; ci++) for (var bj = 0; bj < blocks.length; bj++) if (ci !== shortLen - el || bj >= nShort) cw.push(blocks[bj][ci]);
    // ma trận
    var size = v * 4 + 17, M = [], F = [];
    for (var y = 0; y < size; y++) { M.push(new Array(size).fill(false)); F.push(new Array(size).fill(false)); }
    function fn(x, y, d) { M[y][x] = d; F[y][x] = true; }
    for (var t = 0; t < size; t++) { fn(6, t, t % 2 === 0); fn(t, 6, t % 2 === 0); }
    [[3, 3], [size - 4, 3], [3, size - 4]].forEach(function (c) {
      for (var dy = -4; dy <= 4; dy++) for (var dx = -4; dx <= 4; dx++) { var xx = c[0] + dx, yy = c[1] + dy, dd = Math.max(Math.abs(dx), Math.abs(dy)); if (xx >= 0 && xx < size && yy >= 0 && yy < size) fn(xx, yy, dd !== 2 && dd !== 4); }
    });
    var ap = alignPos(v), last = ap.length - 1;
    ap.forEach(function (a, ai) { ap.forEach(function (b, bj2) {
      if ((ai === 0 && bj2 === 0) || (ai === 0 && bj2 === last) || (ai === last && bj2 === 0)) return;
      for (var dy = -2; dy <= 2; dy++) for (var dx = -2; dx <= 2; dx++) fn(a + dx, b + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }); });
    function formatBits(mask) {
      var d = (FORMAT_M << 3) | mask, r = d;
      for (var i = 0; i < 10; i++) r = (r << 1) ^ ((r >>> 9) * 0x537);
      return ((d << 10) | r) ^ 0x5412;
    }
    function drawFormat(mask) {
      var b = formatBits(mask), g = function (i) { return ((b >>> i) & 1) !== 0; };
      for (var i = 0; i <= 5; i++) fn(8, i, g(i));
      fn(8, 7, g(6)); fn(8, 8, g(7)); fn(7, 8, g(8));
      for (i = 9; i < 15; i++) fn(14 - i, 8, g(i));
      for (i = 0; i < 8; i++) fn(size - 1 - i, 8, g(i));
      for (i = 8; i < 15; i++) fn(8, size - 15 + i, g(i));
      fn(8, size - 8, true);
    }
    drawFormat(0); // giữ chỗ để đánh dấu vùng chức năng
    if (v >= 7) {
      var r = v; for (var q = 0; q < 12; q++) r = (r << 1) ^ ((r >>> 11) * 0x1F25);
      var vb = (v << 12) | r;
      for (q = 0; q < 18; q++) { var bit = ((vb >>> q) & 1) !== 0, a2 = size - 11 + q % 3, b2 = Math.floor(q / 3); fn(a2, b2, bit); fn(b2, a2, bit); }
    }
    // đặt dữ liệu theo đường zigzag
    var n = 0;
    for (var right = size - 1; right >= 1; right -= 2) {
      if (right === 6) right = 5;
      for (var vert = 0; vert < size; vert++) for (var jj = 0; jj < 2; jj++) {
        var x2 = right - jj, up = ((right + 1) & 2) === 0, y2 = up ? size - 1 - vert : vert;
        if (!F[y2][x2] && n < cw.length * 8) { M[y2][x2] = ((cw[n >>> 3] >>> (7 - (n & 7))) & 1) !== 0; n++; }
      }
    }
    var MASKS = [
      function (x, y) { return (x + y) % 2 === 0; }, function (x, y) { return y % 2 === 0; }, function (x) { return x % 3 === 0; },
      function (x, y) { return (x + y) % 3 === 0; }, function (x, y) { return (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0; },
      function (x, y) { return x * y % 2 + x * y % 3 === 0; }, function (x, y) { return (x * y % 2 + x * y % 3) % 2 === 0; },
      function (x, y) { return ((x + y) % 2 + x * y % 3) % 2 === 0; },
    ];
    function applyMask(m) { for (var y = 0; y < size; y++) for (var x = 0; x < size; x++) if (!F[y][x] && MASKS[m](x, y)) M[y][x] = !M[y][x]; }
    function penalty() {
      var p = 0, y, x, run, dark = 0;
      function line(get) {
        for (var i = 0; i < size; i++) {
          run = 1;
          for (var j = 1; j < size; j++) { if (get(i, j) === get(i, j - 1)) { run++; if (run === 5) p += 3; else if (run > 5) p++; } else run = 1; }
          for (j = 0; j + 10 < size; j++) { // mẫu giống ô định vị 1:1:3:1:1 có 4 ô sáng một bên
            var s = ''; for (var t2 = 0; t2 < 11; t2++) s += get(i, j + t2) ? '1' : '0';
            if (s === '10111010000' || s === '00001011101') p += 40;
          }
        }
      }
      line(function (i, j) { return M[i][j]; });
      line(function (i, j) { return M[j][i]; });
      for (y = 0; y + 1 < size; y++) for (x = 0; x + 1 < size; x++) { var c = M[y][x]; if (c === M[y][x + 1] && c === M[y + 1][x] && c === M[y + 1][x + 1]) p += 3; }
      for (y = 0; y < size; y++) for (x = 0; x < size; x++) if (M[y][x]) dark++;
      var tot = size * size;
      p += (Math.ceil(Math.abs(dark * 20 - tot * 10) / tot) - 1) * 10;
      return p;
    }
    var best = 0, bestP = Infinity;
    for (var m = 0; m < 8; m++) { applyMask(m); drawFormat(m); var pp = penalty(); if (pp < bestP) { bestP = pp; best = m; } applyMask(m); }
    if (forceMask != null) best = forceMask; // chỉ dùng khi kiểm thử đối chiếu
    applyMask(best); drawFormat(best);
    return M;
  }

  function svg(text, px) {
    var M = encode(text), n = M.length, q = 4, NS = 'http://www.w3.org/2000/svg';
    var s = document.createElementNS(NS, 'svg');
    s.setAttribute('viewBox', '0 0 ' + (n + q * 2) + ' ' + (n + q * 2));
    s.setAttribute('width', px); s.setAttribute('height', px);
    s.setAttribute('shape-rendering', 'crispEdges');
    var bg = document.createElementNS(NS, 'rect'); bg.setAttribute('width', n + q * 2); bg.setAttribute('height', n + q * 2); bg.setAttribute('fill', '#ffffff'); s.appendChild(bg);
    var d = '';
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++) if (M[y][x]) d += 'M' + (x + q) + ' ' + (y + q) + 'h1v1h-1z';
    var p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); p.setAttribute('fill', '#000000'); s.appendChild(p);
    return s;
  }

  window.QR = { svg: svg, encode: encode };
})();
