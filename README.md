# MyPDF – đọc & xử lý PDF miễn phí, gọn nhẹ

Trang chủ: **https://tranlinh.io.vn**

Phần mềm đọc và xử lý PDF tương tự PDFsam, **hoàn toàn miễn phí**; tệp không rời khỏi máy bạn.
Mọi xử lý diễn ra **ngay trên máy của bạn** – tệp không bị tải lên Internet.

## Tính năng

| Nhóm | Công cụ |
|---|---|
| **Đọc** | Xem PDF, ảnh thu nhỏ, thu phóng, xoay khi xem, tìm kiếm chữ, bôi đen/sao chép, in, toàn màn hình, mở tệp có mật khẩu |
| **Sắp xếp & ghép** | Gộp nhiều PDF (chọn khoảng trang từng tệp, tự tạo bookmark) · Tách PDF (mỗi trang, mỗi N trang, sau trang chỉ định, theo khoảng, lẻ/chẵn, theo bookmark) · Sắp xếp trang trực quan (kéo thả, xoay, xoá, nhân bản, chèn trang trắng) · Trộn xen kẽ 2 tệp (scan 2 mặt) |
| **Chỉnh sửa trang** | **Chú thích & vẽ** (bút vẽ, bút dạ quang, tô sáng, hình chữ nhật, elip, đường thẳng, mũi tên, chèn chữ tiếng Việt có dấu, chèn ảnh/chữ ký, hoàn tác/làm lại) · Xoay trang · Trích xuất trang · Xoá trang · Đánh số trang |
| **Chuyển đổi** | Ảnh → PDF · PDF → Ảnh (PNG/JPG, 72–300 DPI) · **PDF → Word (.docx)** · **PDF → Excel (.xlsx)** |
| **Khác** | Xem/sửa thông tin tài liệu (tiêu đề, tác giả…) |

### PDF → Word / Excel

- **Bộ chuyển đổi trên máy (miễn phí, không cần Internet):** dựng lại đoạn văn, căn lề, thụt dòng, cỡ chữ, đậm/nghiêng/gạch chân, màu chữ, bảng có kẻ khung (gộp ô, màu nền ô), bảng không kẻ khung (tiêu đề hai cột của văn bản hành chính), hình ảnh/logo/con dấu. Excel nhận đúng số kiểu Việt Nam (`1.234.567,89`), phần trăm, ngày `dd/mm/yyyy`.
- **Không lỗi font tiếng Việt:** tự nhận biết và chuyển font cũ TCVN3 (ABC, `.VnTime`, `.VnTimeH`) và VNI sang Unicode.
- **Bản scan:** nhận dạng chữ tiếng Việt (OCR, Tesseract) ngay trên máy; bảng trong bản scan được nhận dạng riêng từng ô. OCR chạy trong bản cài đặt và khi mở qua máy chủ web (trình duyệt không cho chạy OCR khi mở trực tiếp tệp `index.html`).
- **AI Gemini (tuỳ chọn, miễn phí):** dùng khoá API miễn phí của Google AI Studio (aistudio.google.com/apikey). Gói miễn phí giới hạn số trang mỗi phút và mỗi ngày; hết lượt của một mô hình thì ứng dụng tự chuyển sang mô hình Gemini khác, rồi tới bộ chuyển đổi trên máy. Các trang được gửi tới Google, và dữ liệu gửi qua gói miễn phí có thể được Google dùng để cải thiện sản phẩm, nên không dùng cho tài liệu mật.
- **AI Claude (tuỳ chọn, chính xác nhất):** dùng khoá API Claude của chính bạn (tạo tại console.anthropic.com). Các trang được gửi tới Anthropic để xử lý; phí tính theo lượng dùng, ứng dụng hiển thị chi phí ước tính sau mỗi lần chuyển. Khi AI lỗi hoặc từ chối một trang, trang đó tự động dùng bộ chuyển đổi trên máy.

Cú pháp khoảng trang: `1-3, 5, 8-` · `z` = trang cuối · `chẵn` / `lẻ` · `5-1` = đảo ngược.

## Cách dùng

### 1. Bản cài đặt Windows (.exe) – tự động cập nhật
Tải `MyPDF-Setup-x.y.z.exe` ở mục **Releases** của repo và cài đặt.
Mỗi lần mở, ứng dụng tự kiểm tra phiên bản mới, tải về ở chế độ nền và hỏi
bạn khởi động lại để cập nhật (nếu chọn "Để sau", bản mới được cài khi đóng ứng dụng).
Sau khi cài, có thể chọn MyPDF làm ứng dụng mặc định để mở tệp `.pdf`.

### 2. Không cần cài đặt
Mở trực tiếp tệp `index.html` bằng Chrome, Edge hoặc Firefox (chạy offline).

### 3. Cài như ứng dụng từ trình duyệt (PWA)
Chạy qua máy chủ web (ví dụ GitHub Pages, hoặc `python3 -m http.server`),
mở trang bằng Chrome/Edge rồi bấm biểu tượng **Cài đặt** trên thanh địa chỉ.

## Phát hành phiên bản mới (dành cho người phát triển)

**Thiết lập một lần:** trên GitHub, tạo tệp `.github/workflows/release.yml` với nội dung
chép từ `desktop/release-workflow.yml` (Add file → Create new file → dán nội dung → Commit changes).

**Mỗi lần phát hành:**
1. Sửa mã nguồn ở thư mục gốc (ứng dụng web), commit và đẩy lên.
2. Vào tab **Actions** → **Phát hành bản Windows** → **Run workflow**, nhập số phiên bản
   mới (lớn hơn bản trước, ví dụ `1.0.1`) rồi bấm **Run workflow**.
   (Hoặc đẩy tag: `git tag v1.0.1 && git push origin v1.0.1`.)
3. Sau khoảng 5–10 phút, bản cài `MyPDF-Setup-1.0.1.exe` xuất hiện ở mục **Releases**.
   Máy người dùng sẽ tự cập nhật ở lần mở ứng dụng kế tiếp.

> **Lưu ý:** tính năng tự cập nhật đọc bản phát hành từ GitHub Releases, vì vậy repo chứa
> bản phát hành cần để **công khai (public)**. Nếu muốn giữ mã nguồn riêng tư, hãy tạo một repo
> công khai chỉ để chứa bản phát hành và sửa `owner`/`repo` trong mục `build.publish`
> của `desktop/package.json` (khi đó cần token có quyền ghi vào repo đó trong secret `GH_TOKEN`).

Build thủ công trên Windows:
```bash
cd desktop
npm install
npm run dist        # tạo bản cài trong thư mục dist/
npm start           # chạy thử ứng dụng máy tính
```

## Cấu trúc

```
index.html, css/, js/       Ứng dụng web (giao diện tiếng Việt)
  js/core.js                Tiện ích chung, phân tích khoảng trang
  js/viewer.js              Trình đọc PDF (pdf.js)
  js/tools.js               Các công cụ xử lý (pdf-lib)
  js/annotate.js            Chú thích, vẽ, chèn ảnh
  js/convert.js             PDF → Word/Excel: phân tích bố cục, bảng, font Việt cũ, OCR, AI Gemini/Claude
  js/office.js              Ghi tệp .docx / .xlsx
  js/app.js                 Điều hướng, giao diện sáng/tối, PWA, tích hợp bản máy tính
vendor/                     pdf.js 3.11, pdf-lib 1.17, JSZip 3.10, Tesseract.js 7 + dữ liệu tiếng Việt (đi kèm để chạy offline)
desktop/                    Vỏ Electron + tự động cập nhật (electron-updater)
  desktop/release-workflow.yml  Quy trình GitHub Actions đóng gói .exe & phát hành
tests/e2e.js                Kiểm thử tự động bằng trình duyệt thật (Playwright)
```

Chạy kiểm thử: `npm i -D playwright && npx playwright install chromium && node tests/e2e.js`

## Giấy phép
MIT. Thư viện trong `vendor/` giữ giấy phép riêng (pdf.js – Apache-2.0, pdf-lib – MIT, JSZip – MIT, Tesseract.js và tesseract-core – Apache-2.0, dữ liệu ngôn ngữ tessdata – Apache-2.0).
