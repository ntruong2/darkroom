# Darkroom — chỉnh ảnh offline kiểu Lightroom

**Dùng thử ngay:** https://darkroom2.pages.dev/

Ứng dụng web chạy hoàn toàn trên máy (không cần mạng, không dùng AI). Xử lý ảnh bằng GPU (WebGL2), chỉnh sửa không phá hủy ảnh gốc.

![Giao diện chỉnh sửa: ảnh RAW từ điện thoại Pixel 4a với preset Hoàng hôn ấm](docs/images/1-chinh-sua.jpg)

| Trước / Sau tách đôi | Mặt nạ bầu trời tự động |
|---|---|
| ![So sánh trước và sau khi chỉnh](docs/images/2-truoc-sau.jpg) | ![Mặt nạ bầu trời với lớp phủ đỏ](docs/images/3-mat-na.jpg) |
| **Cắt ảnh theo tỷ lệ khung (4:5)** | |
| ![Công cụ cắt với tỷ lệ 4:5](docs/images/4-cat.jpg) | |

<sub>Ảnh mẫu trong hình chụp màn hình lấy từ [raw.pixls.us](https://raw.pixls.us) (CC0).</sub>

## Cách chạy
- Cách nhanh: mở `index.html` bằng Chrome hoặc Edge (nhấp đúp).
- Nếu trình duyệt chặn file cục bộ, chạy một máy chủ nhỏ trong thư mục này rồi mở http://localhost:8765:
  ```
  python -m http.server 8765
  ```

## Chức năng
| Nhóm | Nội dung |
|---|---|
| Cấu hình | Màu chuẩn, Tiêu chuẩn, Rực rỡ, Chân dung, Phong cảnh, Trung tính, Đơn sắc + các cấu hình sáng tạo, chỉnh cường độ |
| Ánh sáng | Phơi sáng, Tương phản, Vùng sáng/tối, Vùng trắng/đen, Đường cong RGB + từng kênh, Đường cong tham số |
| Màu | Nhiệt độ, Sắc thái, chọn điểm trắng, Độ rực, Độ bão hòa, Trộn màu HSL 8 màu, Trộn đen trắng, Phân cấp màu 3 vùng + toàn cục |
| Hiệu ứng | Kết cấu, Độ rõ nét, Khử mờ, Họa tiết (vignette), Hạt |
| Chi tiết | Làm nét (lượng/bán kính/chi tiết/mặt nạ cạnh), Giảm nhiễu độ sáng và nhiễu màu |
| Quang học | Xóa quang sai màu, khử viền tím/xanh, chỉnh méo & tối góc ống kính bằng tay |
| Hình học | Dọc, Ngang, Xoay, Tỷ lệ khung hình, Tỷ lệ, Độ lệch X/Y |
| Cắt & Khung | Tỷ lệ cắt có sẵn, xoay thẳng (kéo ngoài khung), xoay 90°, lật; **mở rộng ra ngoài ảnh** (lấp bằng viền mờ hoặc màu); **khung viền** theo tỷ lệ 1:1, 4:5, 9:16… nền màu hoặc ảnh mờ |
| Mặt nạ (tối đa 8) | Cọ (có **tự động bám màu**), Tuyến tính, Xuyên tâm, Bầu trời (tự động theo màu và vị trí), Phạm vi màu, Phạm vi độ sáng, Toàn ảnh; giao với phạm vi; thêm/bớt bằng cọ; đảo ngược; 15 điều chỉnh cục bộ + phủ màu |
| Cài sẵn | Preset có sẵn, lưu preset, sao chép/dán, áp cho tất cả ảnh |
| Tệp | JPG/PNG/WebP, RAW (CR2, CR3, NEF, ARW, DNG, RAF, ORF, RW2, PEF…), nhập **.xmp / .lrtemplate** của Lightroom, xuất .xmp, xuất JPEG/PNG/WebP theo kích thước |

## Giao diện (kiểu Lightroom Desktop)
- **Trái**: Điều hướng (Vừa / 100% / 200%, kéo để di chuyển vùng xem), Cài sẵn (rê chuột để xem trước), Ảnh chụp nhanh, Lịch sử (có tên thao tác và giá trị, rê chuột để xem trước).
- **Giữa**: ảnh + thanh công cụ dưới: Sau / Trước | Sau (kéo vạch chia) / Trước, Lưới, Báo vùng cháy, giá trị RGB dưới con trỏ, hoàn tác, thu phóng.
- **Phải**: histogram (kéo ngang để chỉnh Đen / Tối / Phơi sáng / Sáng / Trắng), dải công cụ Chỉnh sửa · Cắt · Mặt nạ, các bảng xếp dọc có công tắc bật/tắt; nút *Trước đó* và *Đặt lại*.
- **Dưới**: dải phim.

## Phím tắt
`Y` Trước | Sau tách đôi · `J` báo vùng cháy · `W` chọn cân bằng trắng · `Tab` ẩn/hiện bảng hai bên ·
`Ctrl+Z / Ctrl+Y` hoàn tác/làm lại · `\` xem ảnh gốc · `Z` phóng 100% · `R` cắt · `M` mặt nạ · `G` lưới · `O` lớp phủ mặt nạ ·
`[ ]` cỡ cọ · `Alt` khi vẽ = xóa · `Space` + kéo = di chuyển ảnh · `Ctrl+C / Ctrl+V` sao chép/dán thông số · `← →` ảnh trước/sau · `Ctrl+E` xuất ảnh.
Nhấp đúp vào tên thanh trượt để đặt lại.

## Giới hạn
- **RAW gốc** (giải mã dữ liệu cảm biến thật, khử khảm trên GPU, lưu 16-bit nên cứu được vùng cháy sáng):
  - **Canon CR3** (RAW và C-RAW: R5, R6, R6 II, R8, R50, R10, R7, RP, 90D, M50…) và **CR2** (máy trước 2018)
  - **Nikon NEF** (nén có/không mất dữ liệu 12/14-bit và không nén)
  - **Fujifilm RAF** không nén, nén lossless và nén (X-Trans và Bayer, cả dòng GFX)
  - **Sony ARW** (cRAW nén, nén lossless cỡ L, không nén)
  - **Panasonic RW2** (định dạng 12-bit cổ điển: GH5, G9, GX9…)
  - **DNG** (điện thoại Android/Pixel/Samsung, DNG chuyển từ Adobe, Pentax, Leica…: không nén hoặc nén lossless)

  Ma trận màu có sẵn cho khoảng 500 máy Canon, Nikon, Sony, Fujifilm, Panasonic; DNG dùng ma trận ghi trong file. Độ sáng nền được khớp tự động với ảnh JPEG của máy ảnh.
- **Chưa giải mã gốc, dùng ảnh JPEG xem trước nhúng**: Nikon NEF nén HE/HE\* (Z8, Z9, Zf), Sony lossless cỡ M/S, Panasonic 14-bit đời mới, Olympus/OM, Pentax PEF, iPhone ProRAW và DNG đã khử khảm/nén mất dữ liệu, CR3 dual-pixel/HDR. Một số DNG từ điện thoại không có ảnh nhúng.
- **XMP**: nhập các thông số toàn cục (Ánh sáng, Màu, HSL, Phân cấp màu, Đường cong, Hiệu ứng, Chi tiết, Quang học, Hình học, vùng cắt của sidecar). Mặt nạ trong XMP của Lightroom không được nhập. Thuật toán khác Adobe nên màu sắc giống khoảng 80–90%, không trùng tuyệt đối.
- Không có profile máy ảnh/ống kính của Adobe; các cấu hình và hiệu chỉnh ống kính là mô phỏng hoặc chỉnh tay.
- Chỉnh sửa của từng ảnh và preset được lưu trong trình duyệt (localStorage) theo tên và dung lượng file.

## Đăng lên web
1. Đóng gói (cần Node.js và terser):
   ```
   npm i -D terser
   node build.js
   ```
   Kết quả nằm trong `dist/`: mã app được nén và đổi tên biến (`js/a.js`, `js/d.js`, `js/w.js`); các file chuyển từ LibRaw nằm nguyên dạng trong `dist/js/lib/` kèm `LICENSE.txt` (bắt buộc theo LGPL). Không kèm `samples/`.
2. Đăng thư mục `dist/` (hoặc file `darkroom-web.zip`) lên dịch vụ web tĩnh có https: Netlify (kéo thả tại app.netlify.com/drop), Cloudflare Pages (Upload assets)…
3. Không cần máy chủ xử lý: ảnh được giải mã ngay trên máy người dùng, không tải lên đâu cả.

## Ghi công
Các bộ giải mã RAW được viết lại bằng JavaScript dựa trên thuật toán của [LibRaw](https://www.libraw.org) (LGPL 2.1 / CDDL 1.0) và dcraw của Dave Coffin:
- CR3 (CRX): `crx.cpp`, `cr3_parser.cpp`, `canon.cpp` — © Alexey Danilchenko, Alex Tutubalin, LibRaw LLC
- Fujifilm RAF nén: `fuji_compressed.cpp` — © Alexey Danilchenko, LibRaw LLC
- Sony lossless, Nikon, Canon CR2, Panasonic, Sony cRAW: theo dcraw / LibRaw
- Bảng ma trận màu (`js/camdata.js`): `colordata.cpp` của LibRaw, gốc từ Adobe DNG Converter
