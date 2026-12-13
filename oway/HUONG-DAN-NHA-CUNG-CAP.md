# Nối OVoice và OVeo3 vào shop

Shop bán hàng thật, nhưng **chưa nối nhà cung cấp AI**. File này là hợp đồng cần
hai bên khớp để đơn tự giao.

Hiện trạng: `OWAY_PROVIDER=mock` — đặt đơn và thanh toán chạy, nhưng "kết quả" là
chuỗi giả. Đổi sang `that` + điền hai URL là chạy thật.

---

## 1. Định tuyến: nhóm hàng nào đi đâu

| Nhóm trong `catalog.json` | Đi tới | Biến |
|---|---|---|
| `Giọng nói` | **OVoice** | `OVOICE_URL`, `OVOICE_KEY` |
| `Video` | **OVeo3** | `OVEO3_URL`, `OVEO3_KEY` |
| `Ảnh` | chưa nối | — |
| `Edit`, `Tool`, `Dịch vụ` | chưa nối | — |

Nhóm chưa nối thì đơn **tự chuyển sang "chờ giao tay"**, không báo lỗi cho khách.
Khách đã trả tiền, việc của shop là giao, không phải trả lại vì API chưa cấu hình.

Muốn một món đi chỗ khác nhóm của nó, thêm `"nhaCungCap": "tts"` (hoặc `video`,
`image`, `edit`, `tool`, `service`) vào món đó trong `catalog.json`.

---

## 2. Hợp đồng API — chỉ cần hai endpoint

Mỗi nhà cung cấp cần đúng hai route. Tên trường phải khớp, còn lại tuỳ bạn.

### 2.1 Tạo việc

```
POST {OVOICE_URL}/jobs      (hoặc {OVEO3_URL}/jobs)
Authorization: Bearer {KEY}
Content-Type: application/json
```

Thân gửi đi:

```json
{
  "id": "oway-OW20000002-giong-doc-tts",
  "kind": "tts",
  "productId": "giong-doc-tts",
  "productName": "Giọng đọc TTS",
  "quantity": 1,
  "orderCode": "OW20000002",
  "prompt": "Nội dung khách ghi chú trong đơn",
  "customer": { "email": "khach@example.com" }
}
```

`kind` là một trong: `tts`, `video`, `image`, `edit`, `tool`, `service`.

Ba dạng trả lời đều được chấp nhận:

```json
{ "id": "abc123" }                                  // xong sau → hỏi tiếp
{ "jobId": "abc123" }
{ "status": "done", "result": ["https://…/a.mp4"] } // xong ngay
```

### 2.2 Hỏi kết quả

```
GET {OVOICE_URL}/jobs/{id}
Authorization: Bearer {KEY}
```

```json
{ "status": "running" }
{ "status": "done", "result": ["https://cdn…/a.mp4"] }
{ "status": "failed", "error": "lý do" }
```

`status` nhận: `queued` · `running` · `done` · `failed`
(hay `completed`/`success`/`error`/`canceled` cũng được, module tự hiểu).

`result` là mảng — phần tử là **chuỗi URL** hoặc `{ "url": "…" }`. Shop hiện các
link này cho khách ở trang đơn.

---

## 3. Biến môi trường

```bash
OWAY_PROVIDER=that

# OVoice — nhóm "Giọng nói"
OVOICE_URL=https://voice.ostudio.io.vn/api
OVOICE_KEY=<khoá>

# OVeo3 — nhóm "Video"
OVEO3_URL=https://tool.ostudio.io.vn/api
OVEO3_KEY=<khoá>

# Tuỳ chọn
OWAY_PROVIDER_TIMEOUT_MS=15000
```

`OVOICE_URL` / `OVEO3_URL` **phải là `https://`**. `http://` trần bị từ chối vì
prompt của khách đi qua đó. Ngoại lệ: `http://127.0.0.1` (proxy cùng máy, kiểm thử).

---

## 4. Kiểm trước khi bật

Tự kiểm không cần hai bên nối thật:

```bash
node tools/kiem-nha-cung-cap.mjs   # 26 kiểm: định tuyến, cấu hình, thiếu nối, http
node tools/kiem-giao-hang.mjs      # 15 kiểm: đơn thật → tiền vào → đúng nhà cung cấp
```

Kiểm với API thật của bạn — chạy tay trước khi mở bán:

```bash
curl -sS -X POST "$OVEO3_URL/jobs" \
  -H "Authorization: Bearer $OVEO3_KEY" -H 'Content-Type: application/json' \
  -d '{"id":"test-1","kind":"video","productId":"video-tu-chu","quantity":1,"prompt":"mèo bay"}'
# → phải trả { "id": "..." }
```

Rồi hỏi lại bằng id đó, phải ra `status: done` và một URL mở được.

---

## 5. Sau khi nối

Đơn đi theo luồng:

```
khách đặt → tạo QR → khách chuyển khoản → poll TPBank thấy tiền
  → trạng thái "dang-giao" → gọi POST /jobs
  → hỏi GET /jobs/<id> mỗi 3 giây, tối đa 40 lần (~2 phút)
  → xong: đơn "da-giao", link kết quả hiện ở trang đơn
  → quá 2 phút: đơn "cho-giao", cảnh báo trên panel — KHÔNG im lặng
```

Nhà cung cấp chết **không làm sập trang bán hàng**: mọi lời gọi có timeout
(mặc định 15s) và trả lỗi dạng giá trị, không ném exception.

---

## 6. Còn thiếu

| Nhóm | Cần gì |
|---|---|
| `Ảnh` | API tạo ảnh (nếu có) — cùng hợp đồng, thêm `IMAGE_URL` / `IMAGE_KEY` |
| `Edit` | API dựng/edit video — `EDIT_URL` / `EDIT_KEY` |
| `Tool` | Giao license qua `license: true` trong catalog, không cần API |

Thêm nhà cung cấp cho nhóm mới = thêm một mục trong `LOAI_VIEC` và một cặp biến
trong `lib/nha-cung-cap.mjs`. Không phải sửa chỗ nào khác.
