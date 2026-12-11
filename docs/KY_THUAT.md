# Tài liệu kỹ thuật — Session Hub

> Quay lại [README](../README.md). Trang này gom phần cấu trúc, cấu hình, cách suy trạng thái, kiểm tra an toàn và giới hạn đã biết.

## Thành phần

| File | Vai trò |
|---|---|
| `server.js` | Server HTTP `127.0.0.1:4747`. `GET /` trả `index.html`; `GET /app.js`, `/chars.js`, `/qr.js` (danh sách cố định `STATIC_JS`); `GET /api/office` (session đang chạy, agent con, token, hạn mức, câu hỏi đang chờ `ask`, tâm trạng `mood`, các bước `steps`, câu trả lời cuối `lastAnswer`); `GET /api/history` (session cũ); `GET /api/session?id=` (các dòng cuối của một session); `GET/POST /api/phone` (chỉ localhost: trạng thái / bật / tắt xem trên điện thoại); `POST /api/close` (chỉ localhost: nút ⏻ tắt tiến trình của một session); `POST /api/duyet` (chỉ localhost: công tắc 🐃, trả lời câu xin quyền / câu hỏi, 💬 gửi / huỷ tin cho session). Khi bật chia sẻ: nghe thêm IP wifi, cổng 4748. |
| `index.html` | Khung trang + CSS. Mở `http://localhost:4747/#history` để vào thẳng tab Lịch sử, `#phone` để mở thẳng hộp thoại điện thoại. |
| `app.js` | Logic giao diện: gom session thành văn phòng, bàn, thẻ việc, agent con, màn hình tường, Sếp Trâu, danh sách, ticker, ngăn chi tiết, Lịch sử, hộp thoại 📱, bố cục điện thoại. |
| `chars.js` | Hình pixel tự vẽ trên lưới điểm ảnh (nhân viên 80 × 114, Sếp 80 × 144), xuất path SVG sắc cạnh; tường kính thành phố + sàn thảm (ảnh PNG sinh tại chỗ). 6 loài nhân viên, Sếp Trâu, mèo văn phòng, 8 món đồ đạc; mọi biểu cảm vẽ sẵn, đổi bằng `setMood`. |
| `hook/sep-duyet.js` | Hook của Claude Code (chỉ chạy khi bạn đã cài, xem [🐃 Sếp điều khiển từ Hub](#-sếp-điều-khiển-từ-hub)). Trao đổi với server qua hộp thư file `.duyet/`, không gọi mạng. |
| `hook/cai-hook.js` | Cài / gỡ 3 hook trên vào `~/.claude/settings.json` với đúng đường dẫn thư mục của bạn (sao lưu settings trước khi ghi). `hook/settings-mau.json`: mẫu để tự dán tay. |
| `qr.js` | Tạo mã QR tự viết (chế độ byte, mức sửa lỗi M, phiên bản 1–10). Đã đối chiếu khớp từng module với bộ QR của Kazuhiko Arase (có trong `npm/qrcode-terminal`). |
| `kiem-thu/` | Công cụ kiểm thử, không chạy cùng server: `mkfake.js` (dữ liệu giả, toàn nội dung bịa), `chup.js` (chụp / soi trang bằng Edge headless qua DevTools Protocol, có in lỗi JS), `bang-pixel.html` (bảng 6 loài × 12 biểu cảm, Sếp, đồ đạc, 3 kiểu trời; mở bằng file://, thêm `#meo` để xem một loài). |
| `Open Session Hub.cmd` / `Close Session Hub.cmd` | Bấm đúp để mở dashboard trong trình duyệt (tự chạy server ngầm) / tắt server. Mất `.server.json` thì `Close` tìm node đang nghe `127.0.0.1:4747` (kiểm đúng là Session Hub) rồi mới tắt; tắt không được thì báo lỗi và giữ cửa sổ. |
| `extension/` | Extension VS Code tối thiểu (`local.session-hub`). Cài bằng cách copy thư mục `extension/` vào `%USERPROFILE%\.vscode\extensions\local.session-hub-0.1.0\`, rồi đặt `sessionHub.serverDir`. Sửa `extension/` thì phải copy lại. |
| `.server.json` | Server ghi ra (pid, port) để extension / file .cmd biết server đang chạy. Tự xóa khi server tắt bình thường. |
| `.duyet/` | Hộp thư giữa server và hook: `bat.json` (công tắc 🐃), `req-*` / `ans-*` (câu xin quyền / câu hỏi và trả lời), `lenh-*` (tin chờ giao), `xem.json` (trang đang mở + session được giữ máy), `cho-*` (hook đang chờ). Tự dọn. |
| `.phone.json` | Server ghi ra khi bật chia sẻ điện thoại: mã bí mật + IP lần trước, để mã giữ nguyên qua các lần mở lại server. Xoá file này (khi server tắt) = lần bật sau có mã mới. |

## Cách chạy

**Trong VS Code:** `Ctrl+Shift+P` → `Session Hub: Open` (mở trong tab webview) hoặc `Session Hub: Open in Browser`.
Extension tự chạy `node server.js` nếu server chưa chạy, và dừng nó khi cửa sổ VS Code đó đóng (chỉ khi chính cửa sổ đó đã khởi động server). `Session Hub: Stop Server` để dừng tay.

**Chạy tay:**

```powershell
cd "<thư-mục-chứa-server.js>"
node server.js
# mở http://localhost:4747
```

Trong trình duyệt, bấm **🔔** một lần để nhận thông báo desktop khi một session chuyển sang "Chờ anh". Trong webview, thông báo hiện thành thông báo của VS Code (có nút "Mở project").

**Sau khi sửa `server.js`** phải tắt rồi mở lại server (`Close Session Hub.cmd` → `Open Session Hub.cmd`). `Open` thấy cổng 4747 đã mở thì chỉ mở trình duyệt, không thay server: nếu tính năng mới chưa có, xem `Close` có báo "Da tat" không. Sửa `index.html`, `app.js`, `chars.js`, `qr.js` thì chỉ cần F5.

## Xem trên điện thoại qua wifi

Mặc định tắt. Chỉ bật được từ trang trên chính máy này.

1. Trên máy tính bấm nút **📱** (thanh trên) → chọn IP wifi của máy → **▶ Bật chia sẻ**.
2. Điện thoại vào **cùng wifi** với máy tính, mở camera quét mã QR (hoặc gõ link hiện dưới mã).
3. Muốn mở như app: trong trình duyệt điện thoại chọn **Thêm vào màn hình chính** (iPhone: nút Chia sẻ → Thêm vào MH chính).

**Tường lửa Windows (làm một lần).** Nếu điện thoại quét đúng link mà trang trắng / quay mãi, là tường lửa đang chặn. Kiểm loại mạng:

```powershell
Get-NetConnectionProfile | Select-Object InterfaceAlias, NetworkCategory
```

- Wifi tin cậy (nhà, văn phòng): đổi sang **Private**: Settings → Network & internet → Wi-Fi → tên wifi → Network profile type → **Private**. Rồi mở PowerShell **Run as administrator**:

  ```powershell
  New-NetFirewallRule -DisplayName "Session Hub - dien thoai" -Direction Inbound -Action Allow -Protocol TCP -LocalPort 4748 -Program "C:\Program Files\nodejs\node.exe" -RemoteAddress LocalSubnet -Profile Private
  ```

  Luật này chỉ mở cổng 4748, chỉ cho `node.exe`, chỉ máy cùng mạng nội bộ, chỉ khi wifi là Private. Gỡ: `Remove-NetFirewallRule -DisplayName "Session Hub - dien thoai"`.
- Wifi công cộng (quán cà phê…): không nên chia sẻ.

**An toàn:**

- Chỉ bật / tắt được bằng nút 📱 trên trang localhost (`POST /api/phone` phải có Origin trùng Host + header `X-Session-Hub: 1`, trang lạ không gửi được).
- Chỉ nghe đúng 1 IP mạng nội bộ (192.168.x / 10.x / 172.16–31.x) mà bạn chọn, cổng 4748 (`PORT + 1`). Host phải đúng IP:cổng.
- Mã bí mật ngẫu nhiên (18 byte) nằm trong link QR, **giữ nguyên qua các lần bật / mở lại server** (lưu ở `.phone.json`) để icon màn hình chính vẫn vào được; chỉ đổi khi bấm 🔄 **Đổi mã** (mọi link cũ hết hiệu lực ngay). Thiếu / sai mã → 403; sai 20 lần trong 10 phút → khoá IP đó 10 phút.
- Mở link có mã → trang kèm cookie `hub_k` (HttpOnly, SameSite=Lax) cho các lệnh xem sau đó. Mã được giữ trong link vì icon màn hình chính của iPhone có kho cookie riêng.
- Điện thoại chỉ xem (chỉ GET), không gọi được `/api/phone`, không có nút VS Code.
- **Đổi wifi / router cấp IP khác** (khi đang bật chia sẻ): server tự đóng cổng ở IP cũ và mở lại trên IP mới (ưu tiên IP lần trước, rồi card mạng thật đầu tiên), **cùng mã**; mất wifi thì chờ, có wifi lại thì tự mở. Nút 📱 sáng cam, hộp 📱 báo "IP máy đã đổi" kèm mã QR mới: điện thoại quét lại (link / icon cũ chứa IP cũ), bấm **✓ Đã quét lại** để thôi nhắc. Wifi mới phải là Private thì tường lửa mới cho điện thoại vào. Đã bấm Tắt thì đổi wifi không tự mở.
- **⏹ Tắt chia sẻ** hoặc tắt server → cổng 4748 đóng. Mở lại server thì chia sẻ ở trạng thái tắt: bấm 📱 → Bật lại (IP lần trước được chọn sẵn), điện thoại dùng lại link / icon cũ.

**Giao diện điện thoại (màn ≤ 760 px):** mọi văn phòng xếp dọc (chờ anh → ghim → còn lại), mỗi phòng cao khoảng nửa màn hình (thấy 2 phòng một lúc, cuộn xem tiếp); phòng đông tự cao thêm. Không có màn hình treo tường; Sếp nhỏ lại. Danh sách thẻ ở dưới; bấm thẻ thì cuộn tới phòng đó, bấm đúp mở chi tiết. Có việc chờ anh: rung (Android) và âm báo nếu đã bật loa 🔊.

## 🐃 Sếp điều khiển từ Hub

Mặc định Session Hub **chỉ xem**. Cài thêm hook thì bạn (Sếp Trâu) điều khiển được session ngay trên trang, **chỉ trên máy này** (điện thoại vẫn chỉ xem):

- **Duyệt quyền:** Claude xin chạy lệnh / sửa file → câu hỏi hiện trên bàn nhân viên; bấm **✔ Cho phép (1 lần)**, **✖ Từ chối** (kèm lý do gửi cho Claude) hoặc **↩ Để VS Code hỏi**.
- **Câu hỏi có lựa chọn** (`AskUserQuestion`): mỗi lựa chọn là một nút, chọn nhiều được, có ô "Khác" gõ đáp án riêng.
- **💬 Giao việc / chat:** nút vàng trên đầu Sếp Trâu → cửa sổ chat kiểu VS Code (Enter gửi). Nhân viên vừa trả lời xong sẽ **chờ lệnh Sếp**: nhắn là Claude làm ngay, xong lại chờ.

### Cài (một lần)

```powershell
cd "<thư-mục-chứa-server.js>"
node hook/cai-hook.js          # cài (in ra thay đổi, sao lưu settings.json trước khi ghi)
node hook/cai-hook.js --xem    # chỉ xem sẽ đổi gì
node hook/cai-hook.js --go     # gỡ
```

Sau khi cài: **mở lại các tab Claude Code** (hoặc gõ `/hooks` trong từng tab) để session nhận hook. Muốn dán tay: xem `hook/settings-mau.json`, thay đường dẫn bằng đường dẫn tuyệt đối tới `hook/sep-duyet.js` (dùng dấu `/`). **Đổi chỗ thư mục** Session Hub thì chạy lại `node hook/cai-hook.js`.

### Cách chạy và lưu ý

- Công tắc **🐃 Sếp** trên thanh trên **bật sẵn** mỗi lần mở server; bấm để tắt. Tắt (hoặc tắt server) thì hook thoát ngay (~50 ms) và Claude Code hỏi như bình thường. Chưa cài hook thì công tắc không làm gì.
- Hook chỉ chờ Hub khi có **trang localhost đang mở**: không trang nào hỏi server trong 15 giây (câu xin quyền / câu hỏi) hoặc 90 giây (chờ lệnh) thì trả về VS Code.
- **Xin quyền** (`PermissionRequest`): trả `allow` đúng lần đó (không thêm luật quyền, không sửa lệnh) hoặc `deny` + lý do. Hết 280 giây, bấm "Để VS Code hỏi", hoặc bạn trả lời trong VS Code trước → hook nhả.
- **Câu hỏi** (`PreToolUse` cho `AskUserQuestion`): trả `allow` + `updatedInput` = câu hỏi gốc + `answers` (chọn nhiều nối bằng ", "). **Trong lúc hook chờ, VS Code chưa hiện hộp chọn**; muốn chọn ở VS Code thì bấm "↩ Để VS Code hỏi".
- **Chờ lệnh** (`Stop`): Claude xong lượt mà Hub đang mở → hook không cho dừng hẳn mà chờ tin của bạn (tối đa 55 phút); có tin → trả `{"decision":"block","reason":"<tin>"}`, Claude làm tiếp. Trong lúc chờ, tab VS Code hiện Claude **vẫn đang chạy**. Bạn **gõ trong VS Code** → hook thấy log có `queue-operation` "enqueue" mới và nhả ngay; tin của bạn chạy bình thường. Trong VS Code, tin từ Hub hiện thành "Stop hook feedback" (kèm dòng đỏ "Stop hook blocking error…" — đó là cách Claude Code ghi, không phải lỗi).
- Session đã dừng **từ trước** khi mở Hub: không có cách đánh thức mà không gọi `claude -p` (Session Hub không làm). Tin chờ tới khi Claude xong việc kế tiếp; gõ một tin bất kỳ trong VS Code là "nối máy".
- Chỉ áp dụng cho session đang có trong văn phòng; tiến trình `claude -p` của công cụ khác không bị giữ.
- Hook là lệnh `node "<đường dẫn>"`: cần `node` trong PATH của Claude Code. Chạy được cả khi Claude Code dùng Git Bash hay PowerShell.

## Cấu hình

| Biến / setting | Mặc định | Ý nghĩa |
|---|---|---|
| `PORT` / `sessionHub.port` | 4747 | Cổng server |
| `SESSION_HUB_LAN_PORT` | `PORT + 1` (4748) | Cổng cho điện thoại khi bật chia sẻ |
| `SESSION_HUB_CLAUDE_DIRS` | (trống) | Thêm thư mục Claude, cách nhau bằng `;`. `%USERPROFILE%\.claude` và mọi `%USERPROFILE%\.claude-*` được quét tự động. |
| `SESSION_HUB_CTX_WINDOW` | (tự đoán) | Cỡ cửa sổ ngữ cảnh để tính % ctx |
| `SESSION_HUB_NO_STATE` | (trống) | Chỉ cho server thử: không ghi `.server.json`; tắt 🐃 trừ khi có `SESSION_HUB_DUYET_DIR` |
| `SESSION_HUB_DUYET_DIR` | `.duyet` cạnh `server.js` | Thư mục hộp thư 🐃 (server và hook phải cùng giá trị; dùng khi kiểm thử) |
| `SESSION_HUB_DUYET_OFF` | (trống) | `1` = mở server với 🐃 tắt |
| `CLAUDE_CONFIG_DIR` | `~/.claude` | `hook/cai-hook.js` ghi vào `settings.json` trong thư mục này |
| `SESSION_HUB_LAN_TEST_IP` | (trống) | Chỉ để kiểm thử: dùng IP loopback `127.x` (cách nhau dấu phẩy) làm "IP wifi" và BỎ QUA card mạng thật, để kiểm chế độ điện thoại mà không đụng tường lửa. Dạng `@<file>`: đọc danh sách IP từ file mỗi lần → sửa file để giả đổi wifi. |
| `sessionHub.serverDir` | (trống, **bắt buộc đặt**) | Đường dẫn tuyệt đối tới thư mục chứa `server.js` |
| `sessionHub.nodePath` | `node` | Đường dẫn `node.exe` nếu không có trong PATH |

Ngưỡng thời gian (`WORKING_MS`, `PENDING_MS`, `IDLE_MS`, kích thước đọc đầu / đuôi) là hằng số ở đầu `server.js`.

## Giao diện bản 4: Văn phòng 9.0 pixel

- **Phong cách:** pixel art nhìn thẳng, sau lưng là tường kính nhìn ra thành phố. Trời đổi theo giờ máy (ngày 7–16 h, chạng vạng 16–18 h và 6 h, đêm còn lại; kiểm lại mỗi 5 phút). Mọi chuyển động nhảy theo bước điểm ảnh. Hình hiện nhỏ (phòng thấp, ảnh đầu ở danh sách, agent con) thì được làm mịn cạnh để nét mảnh không mất.
- **Văn phòng = project** (thư mục `cwd`). Máy tính hiện cùng lúc 3 văn phòng: 2 phòng trên, phòng đông nhân viên nhất nằm dưới. Góc trái mỗi phòng có nhãn tên, số nhân viên, tổng token. Chọn phòng hiện theo: **phòng có việc chờ anh luôn hiện trước** → phòng ghim → còn lại. Bấm tên nhóm ở danh sách phải để ghim (📌, tối đa 3, lưu trong trình duyệt). Bấm thẻ của phòng đang ẩn thì phòng đó được ghim lên; nếu cả 3 chỗ đều là phòng đang chờ thì mở ngăn chi tiết.
- **Nhân viên** (to nhất): mỗi session một con thú cố định theo id, không trùng loài trong một phòng khi còn loài trống. 6 loài: **Mèo Code, Bò Sữa Cày Cuốc, Hamster Vận Hành, Lười Siêu Cấp, Cừu Đếm Bug, Rắn Văn Phòng**. Cạnh mỗi người là **thẻ việc** ngắn: việc đang làm, thời gian lượt, token, ctx; đang chờ thì hiện câu hỏi ngắn. Chi tiết chỉ ở màn hình tường để khỏi lặp.
- **Agent con — bàn tròn**: dùng cùng 6 loài (khác loài nhân viên chính), **ngồi quanh một bàn tròn** ở hàng sau, phía trên thẻ việc. Hiện **đủ** mọi agent đang làm, agent vừa xong (3 phút) và agent lâu không động tĩnh (tối đa 30 phút); không cắt bớt. Chỗ ngồi theo thứ tự bắt đầu nên không nhảy chỗ.
  - **Không con nào đè con nào**: trang đo kích thước thật của khung (từ mép dưới màn hình treo tường tới sát thẻ việc), thử xếp 1–3 hàng và chọn cách cho nhân vật to nhất. Hàng sau cao hơn đúng một cái đầu + một nhãn nên đầu hàng sau nằm trọn phía trên đầu hàng trước.
  - 1 hàng: ngồi sau bàn tròn, bàn che thân. Nhiều hàng: hàng đầu ngồi trước bàn, các hàng sau ngồi sau bàn.
  - Mỗi agent có **nhãn ⚡ token riêng** ngay dưới cằm (chưa có token thì "⚡–"; bàn quá chật thì bỏ ký hiệu ⚡). **Rê chuột** lên con nào (hoặc nhãn của nó) thì con đó sáng viền, nhãn đổi vàng, tooltip hiện mô tả, việc đang làm, token, model.
  - Đang làm: gõ máy. Xong: uống cà phê + ✅. Lâu không hoạt động: ngủ gục + 💤.
- **⏻ Tắt nhanh session**: rê chuột vào bàn → nút **⏻ Tắt** ở góc nhân vật; hoặc mở ngăn chi tiết → **⏻ Tắt session**. Bấm lần 1 nút chuyển đỏ **"Tắt?"** (session đang làm thì **"⚠ Đang làm! Tắt?"**) trong 4 giây, bấm lần 2 mới tắt. Dùng khi đã mở session mới nhưng session cũ vẫn "ngủ" trên dashboard: lý do là tiến trình `claude.exe` của nó vẫn chạy (tab VS Code còn giữ). Tắt xong session sang Lịch sử; log còn nguyên, mở lại được. Tab VS Code của session đó sẽ báo tiến trình đã dừng. Không có trên điện thoại.
- **Sếp Trâu (bạn)**: đứng ở cột riêng phía sau, nhỏ hơn nhân viên, luôn khoanh tay, mặt nghiêm. Chỉ lên tiếng khi phòng có việc chờ: bong bóng liệt kê việc chờ (bấm để mở).
- **Đồ đạc tĩnh** (tủ sách, máy in, cây nước, chậu cây, tủ hồ sơ, giấy xếp chồng, máy cà phê, bảng việc) đứng sau dãy bàn, mỗi phòng một kiểu bày.
- **Màn hình treo tường** (2–4 màn / phòng, ưu tiên: chờ anh → đang làm → vừa xong): terminal (lệnh + kết quả), editor (diff), file đang đọc, câu trả lời cuối (markdown), câu hỏi đang chờ. Bấm vào màn để xem lớn. Phòng chỉ có 1 session thì màn thứ hai là "Nhật ký" (các bước tool gần nhất).
- **Thanh trên**: số việc chờ anh (bấm để nhảy tới), đang làm, token hôm nay, thanh **5H** (đỏ) và **7D** (xanh) kiểu game hiện phần ĐÃ DÙNG và ngày giờ hồi (rê chuột xem chi tiết), đồng hồ, 🔊 âm báo, 🔔 thông báo desktop, 📱 xem trên điện thoại.
- **Nút VS Code** trên thẻ việc và thẻ danh sách: mở thư mục project trong VS Code (`vscode://file/...`; trong webview thì nhờ extension mở). Không có trên điện thoại.
- **Danh sách phải**: mỗi project một nhóm (tổng token, 👁 đang hiện / 📌 ghim / ○ ẩn), mỗi session một **thẻ trạng thái** (❗ CHỜ ANH, 💥 LỖI, ⚙️ ĐANG LÀM, ✅ XONG, 💤 NGỦ, 🆕 MỚI MỞ). Rê chuột lên nhóm thì văn phòng đó sáng viền và ngược lại.
- **Mèo văn phòng** (pixel, 96 × 60 px) đi chậm giữa thanh dưới, nóc các màn hình treo tường và mép sàn văn phòng; ngồi liếm lông, cuộn tròn ngủ, vờn cuộn len (ẩn trên điện thoại). **Ticker dưới**: lần lượt các việc đang chờ (bấm để nhảy tới).

| Tâm trạng (`mood`) | Khi nào (dữ liệu thật) | Hình |
|---|---|---|
| `ask` | session chờ anh | Đứng dậy, giơ bảng "?", mắt tròn, giọt mồ hôi, "Anh ơi!" |
| `think` | vừa nhận trả lời / kết quả tool | Chống cằm, miệng chữ o |
| `focus` | đang làm | Đeo kính, gõ phím |
| `determined` | làm liên tục > 15 phút hoặc > 30 tool trong lượt | Băng đô, nghiến răng, giọt mồ hôi, chồng giấy |
| `bug` | tool lỗi trong 45 giây | Ôm đầu, mắt > <, khóc thành dòng, 💢 |
| `tired` | ctx ≥ 70% | Mắt thâm, gục đầu, mồ hôi |
| `overload` | ctx ≥ 90% | Nhắm mắt, hồn lìa khỏi xác |
| `delegate` | đang gọi Agent | Chỉ tay giao việc |
| `refresh` | vừa nén ngữ cảnh (1 phút) | Giơ tay |
| `celebrate` | xong trong 2 phút | Nhảy 3 cái |
| `relax` | xong lâu hơn | Ngả lưng nhấp cà phê |
| `sleep` | không hoạt động > 15 phút | Ngáp → gục bàn, Zzz |

**Hiệu ứng chỉ khi có sự kiện**: gọi tool mới → icon bay lên + câu ngắn; tool lỗi → "Bug!!!"; xong → "Xong rồi!" + nhảy; bắt đầu làm → "Bắt tay vào việc!". Lúc rảnh chỉ thỉnh thoảng (~47 giây) hai người đang nghỉ tán gẫu một câu. Không tự zoom; bấm trong danh sách / ticker thì bàn đó nháy sáng. Máy bật "giảm chuyển động" thì tắt hoạt ảnh.

## Nguồn dữ liệu và cách suy trạng thái

- **Agent con:** `<project>/<session-id>/subagents/agent-*.jsonl` + `.meta.json` (`description`, `model`, `finished`). Hiện agent đang làm, agent vừa xong trong 3 phút (`SUB_DONE_SHOW_MS`) và agent chưa xong mà lâu không động tĩnh trong 30 phút (`SUB_STALE_SHOW_MS`).
- **Tắt session (`POST /api/close {id}`):** cùng hàng rào như `/api/phone` (Origin trùng Host + `X-Session-Hub: 1` + JSON). Server đọc lại `sessions/<pid>.json` ngay lúc bấm, phải đúng `sessionId`, pid còn sống, không phải tiến trình `sdk*` của công cụ khác, không phải chính server → `process.kill(pid)`. Không ghi / xoá file nào của Claude Code. Cổng điện thoại chỉ nhận GET nên không gọi được. Token của từng agent con cộng dồn cả file log của agent đó.
- **Token:** cộng `message.usage` của từng câu trả lời (một câu trả lời ghi thành nhiều dòng chỉ tính một lần). Đọc nối tiếp: lần đầu đọc cả file, sau đó chỉ đọc phần mới thêm. Số "token" = input + output + cache ghi (khớp cách tính của Agent Standup); cache đọc xem trong ngăn chi tiết.
- **ctx:** token đầu vào của lượt cuối / cỡ cửa sổ (1M cho model đời 5, 200K cho model cũ; chỉnh bằng `SESSION_HUB_CTX_WINDOW`). Là ước tính.
- **Hạn mức 5H / 7D:** `~/.claude.json` → `cachedUsageUtilization`. Claude Code chỉ làm mới con số này khi đang dùng hoặc khi mở xem usage, nên số có thể cũ:
  - số cũ hơn 30 phút → thanh mờ đi, rê chuột thấy số lấy cách đây bao lâu;
  - giờ hồi trong số đã lưu **đã qua** (vd sáng ra vẫn còn số hôm qua) → thanh trống, ghi **"↻ đã hồi"**; 7D tự tính mốc hồi kế tiếp (+7 ngày), 5H ghi "chờ số mới". Số thật hiện lại ngay khi Claude Code lấy số mới.
- Tiến trình `claude -p` do công cụ khác gọi (`entrypoint` dạng `sdk-*`, không có log) không hiện trong văn phòng.

1. `%USERPROFILE%\.claude\sessions\<pid>.json`: Claude Code ghi cho mỗi tiến trình đang chạy, có `sessionId`, `cwd`, `status` (`busy` / `idle` / `waiting`) và `waitingFor`. Server chỉ dùng file có pid còn sống. **Đây là nguồn chắc chắn.**
2. `%USERPROFILE%\.claude\projects\<thư-mục>\<session-id>.jsonl`: log hội thoại. Đọc phần đầu (256 KB) một lần để lấy `cwd` và tin nhắn đầu; đọc phần đuôi (256 KB, nới tới 2 MB nếu cần) khi `mtime` hoặc `size` đổi. Dòng JSON hỏng bị bỏ qua.

| Trạng thái | Có file trạng thái (chắc chắn) | Chỉ có log (đánh dấu "suy đoán") |
|---|---|---|
| `needs-you` | `status = waiting` | `tool_use` cuối chưa có `tool_result` quá 8 giây; hoặc câu trả lời cuối kết thúc bằng `?` |
| `working` | `status = busy` | Log đổi trong 10 giây gần đây |
| `done` | `status = idle`, hoạt động trong 15 phút | Câu trả lời cuối là text |
| `idle` | Không hoạt động quá 15 phút | như cột bên |

**Session đã đóng** (máy có thư mục `sessions/`): không còn tiến trình → sang tab Lịch sử ngay (đệm 5 giây chống chớp). Cột "chỉ có log" chỉ dùng khi không có thư mục `sessions/`.

Ngoại lệ suy đoán ở cả hai cột: `status = idle` nhưng câu trả lời cuối kết thúc bằng `?` → xếp vào `needs-you` (Claude đang hỏi bạn).

Tiêu đề chính lấy `ai-title` (tiêu đề Claude Code tự đặt), vì nhiều session mở đầu bằng "newtab". Tin nhắn đầu và tin nhắn gần nhất xem khi mở rộng dòng.

## Kiểm tra an toàn

```powershell
cd "<thư-mục-chứa-server.js>"
# 1. Không có lời gọi mạng ra ngoài / eval
Select-String -Path server.js,index.html,app.js,chars.js,qr.js,hook\sep-duyet.js,hook\cai-hook.js,extension\extension.js -Pattern "fetch\(|https?\.(get|request)|XMLHttpRequest|WebSocket|sendBeacon|child_process|eval\(|new Function"
# 2. Giao diện không có URL ngoài (chỉ được có namespace http://www.w3.org/2000/svg)
Select-String -Path index.html,app.js,chars.js,qr.js -Pattern "https?://"
# 3. Cổng đang nghe: 127.0.0.1:4747; thêm <IP wifi>:4748 CHỈ khi đang bật chia sẻ điện thoại
netstat -ano | findstr "4747 4748"
# 4. Chặn Host / Origin lạ (phải ra 403)
curl.exe -s -o NUL -w "%{http_code}`n" -H "Host: evil.com" http://127.0.0.1:4747/api/office
curl.exe -s -o NUL -w "%{http_code}`n" -H "Origin: http://evil.com" http://127.0.0.1:4747/api/office
# 5. Bật chia sẻ từ trang lạ / thiếu header (phải ra 403)
curl.exe -s -o NUL -w "%{http_code}`n" -X POST -H "Content-Type: application/json" -d "{}" http://127.0.0.1:4747/api/phone
# 6. Tắt session từ trang lạ / thiếu header (phải ra 403); server cũ chưa có nút ⏻ thì ra 405
curl.exe -s -o NUL -w "%{http_code}`n" -X POST -H "Content-Type: application/json" -d "{}" http://127.0.0.1:4747/api/close
# 7. 🐃 Sếp từ trang lạ / thiếu header (phải ra 403)
curl.exe -s -o NUL -w "%{http_code}`n" -X POST -H "Content-Type: application/json" -d "{}" http://127.0.0.1:4747/api/duyet
```

Kết quả mong đợi của (1): `fetch(` trong `app.js` chỉ gọi `/api/office`, `/api/history`, `/api/session`, `/api/phone`, `/api/close` (nút ⏻ tắt session), `/api/duyet` (🐃 Sếp) cùng origin (CSP `connect-src 'self'` chặn mọi đích khác); `child_process` trong `extension.js` chỉ để chạy `node server.js`. `server.js` dùng `http.createServer` (lắng nghe), không có `http.get` / `http.request`; `crypto` chỉ để sinh và so mã bí mật / mã câu hỏi. `hook/sep-duyet.js` chỉ đọc / ghi file trong `.duyet/` và ĐỌC log của session; `hook/cai-hook.js` chỉ đọc / ghi `settings.json` (có sao lưu).

Khi đang bật chia sẻ, kiểm thêm cổng điện thoại (thay `<IP>`): không mã → 403; `/?k=sai` → 403; `/api/phone` có cookie → 404; `POST` → 405; Host lạ → 403.

Thêm: `/server.js` hoặc đường dẫn có `..` phải ra 404 (server chỉ phục vụ danh sách file cố định). `kiem-thu/chup.js` dùng `child_process` để chạy Edge headless khi kiểm thử; không thuộc server.

## Kiểm thử giao diện

`kiem-thu/chup.js` chụp / soi trang bằng Edge headless qua DevTools Protocol (in lỗi JS, tự tắt các Edge headless nó mở); `kiem-thu/bang-pixel.html` là bảng xem mọi nhân vật / biểu cảm (mở bằng `file://`, thêm `#meo` để xem một loài). Thử với dữ liệu giả (PowerShell, trong thư mục kho mã): `node kiem-thu/mkfake.js fake <pid-explorer>` tạo `fake/.claude` (3 project giả, 6 session, đủ tâm trạng), rồi chạy `$env:USERPROFILE="$PWD\fake"; $env:PORT="4752"; $env:SESSION_HUB_NO_STATE="1"; node server.js` và mở `http://localhost:4752/`. `<pid-explorer>` là PID một tiến trình Windows còn sống (ví dụ `(Get-Process explorer)[0].Id`). **Không bấm nút ⏻ trên session giả**, vì PID giả trỏ vào tiến trình thật.

**Không mở cổng trên IP wifi thật khi kiểm thử**: Windows hiện hộp hỏi tường lửa trên màn hình, bấm nhầm Cancel là tạo luật chặn. Dùng `SESSION_HUB_LAN_TEST_IP=127.0.0.2` (127.0.0.2 không phải "localhost" nên trang chạy đúng chế độ điện thoại).

## Giới hạn đã biết

- Chưa nhảy được đúng tab / panel Claude Code trong một cửa sổ VS Code; nút "VS Code" chỉ mở hoặc đưa lên cửa sổ của project.
- Trạng thái "suy đoán" (cột phải bảng trên) có thể sai: tool chạy lâu (ví dụ build 2 phút) trông giống chờ duyệt; câu trả lời kết thúc bằng `?` chưa chắc là câu hỏi cần trả lời.
- Hạn mức 5H / 7D chỉ mới bằng lần Claude Code lấy gần nhất; dashboard không tự hỏi server Anthropic (không gọi mạng ra ngoài).
- Điện thoại: không có thông báo khi tắt màn hình (cần dịch vụ đẩy bên ngoài); iPhone không rung được từ trình duyệt. Trình duyệt điện thoại tạm dừng trang khi khoá màn hình / chuyển app; mở lại thì trang tự lấy số mới ngay. Nếu IP wifi của máy đổi (đổi wifi, router cấp IP khác) thì cổng tự mở lại trên IP mới nhưng link / icon cũ chứa IP cũ: quét lại QR (đặt IP cố định cho máy trên router thì tránh được ở wifi quen).
- Nút ⏻ tắt cứng tiến trình (như End task): lượt đang chạy dở bị cắt ngang. Session có log thì phần đã ghi vẫn còn.
- Tổng tool / lỗi trong ngăn chi tiết chỉ đếm trên đoạn cuối log (256 KB), không phải cả session.
- Session không còn chạy thì không tính token riêng (tab Lịch sử chỉ hiện dung lượng file); token của chúng vẫn được cộng vào "hôm nay" nếu có hoạt động trong ngày.
- Nếu cửa sổ VS Code đã khởi động server bị đóng, các nơi khác đang xem (kể cả điện thoại) sẽ báo "mất kết nối server". Chạy lại `Session Hub: Open` ở cửa sổ còn lại.
- Trong webview, thông báo desktop của trình duyệt không dùng được; thay bằng thông báo VS Code.
- 🐃 Sếp: chưa duyệt được kế hoạch (`ExitPlanMode`) trên Hub; điện thoại chỉ xem. Phần hook dựa trên tài liệu hooks hiện tại của Claude Code (`PermissionRequest`, `PreToolUse` + `updatedInput.answers`, `Stop` + `decision: block`) và bản ghi `queue-operation` trong log; Claude Code đổi cách này thì có thể cần cập nhật. Tối đa `timeout` của hook tài liệu không ghi (mẫu đặt 3600 giây cho `Stop`).
