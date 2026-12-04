# Sự cố: bot mất kết nối Telegram ~2h15 vì DNS hỏng (2026-12-04)

- **Ngày:** 2026-12-04
- **Trạng thái:** đã khắc phục thủ công trên máy; bot cần fix code (mục 5)
- **Ảnh hưởng:** `opencode-bot` không nhận/gửi được tin Telegram từ 07:06 đến 09:35 (+07). `stockbot` (repo khác) bị cùng lỗi.
- **Liên quan:** `src/dns-heal.ts`, `src/telegram.ts` (`runDnsHeal`), `deploy/opencode-bot.service`

> Repo public: IP DNS nội bộ của VPN và domain nội bộ được ghi là `<VPN_DNS_IP>` / `<internal-domain>`.

## 1. Tóm tắt

Máy vẫn có internet (ping `1.1.1.1` OK, gọi thẳng IP Telegram OK), nhưng **không phân giải được tên miền**.
`/etc/resolv.conf` là file tĩnh do Tailscale/OpenVPN ghi đè, trỏ tới các DNS không trả lời
(`100.100.100.100` của Tailscale và `<VPN_DNS_IP>` khi VPN đã tắt). Mọi `getUpdates` báo `fetch failed`.

DNS heal của bot **có chạy** (13 lần) nhưng **từ chối restart** vì điều kiện của nó không khớp
với kiểu hỏng này (xem mục 3).

## 2. Timeline (+07)

| Thời điểm | Sự kiện |
|---|---|
| 12-03 16:16 | Máy boot. 16:17 bot thoát `Server process exited with code 1` (OpenCode chưa lên, `OpenCodeCtl.establishClient`); systemd restart, sau đó chạy được. |
| 12-04 07:05:51 | `enp3s0` mất carrier rồi nhận lại DHCP lease (mạng LAN chập chờn). |
| 07:06:57 | Lỗi đầu tiên: `Telegram poll error: Network error calling getUpdates: fetch failed`. |
| 07:08:36 | `DNS heal: 3 fetch failures in a row (heal check #1)`. |
| 07:08 → 09:17 | 13 lần heal check, lần nào cũng: `no stale VPN DNS detected — not restarting systemd-resolved`. Tổng 174 dòng `fetch failed`. |
| 09:23 | Người dùng reboot máy. Sau boot, `/etc/resolv.conf` chỉ còn `nameserver 100.100.100.100` (Tailscale) → timeout. Cả 2 bot crash-loop (`stockbot` restart 5 lần). |
| 09:32 | `sudo tailscale set --accept-dns=false` → Tailscale khôi phục file cũ do OpenVPN ghi (`<VPN_DNS_IP>`), VPN đang tắt → vẫn timeout. |
| 09:34 | `sudo ln -sf /run/systemd/resolve/stub-resolv.conf /etc/resolv.conf` → DNS qua systemd-resolved, phân giải OK. |
| 09:35 | Bot chạy lại, không còn lỗi. |

## 3. Root cause

1. **Hai chương trình ghi đè `/etc/resolv.conf`**: OpenVPN 3 (khi kết nối) và Tailscale ("Use Tailscale DNS",
   chế độ ghi file trực tiếp). Khi bên đã ghi file ngừng phục vụ DNS, cả máy mất DNS, dù internet vẫn thông.
2. **DNS heal không áp dụng được.** Heal chỉ restart `systemd-resolved` khi `resolvectl status` còn liệt kê
   `OPENCODE_TG_DNS_STALE_IP`. Lần này `/etc/resolv.conf` **không trỏ về** systemd-resolved (`127.0.0.53`), nên:
   - process Node đọc thẳng nameserver trong file, không qua resolved;
   - `resolvectl` không phản ánh cái Node thực sự dùng → probe trả "no stale DNS";
   - kể cả restart resolved cũng không sửa được, vì file không trỏ tới nó.
3. **Không có cảnh báo cho người dùng.** `notifyDnsHeal` chỉ gửi khi heal chạy, và lúc DNS hỏng thì bot cũng
   không gửi được Telegram. Người dùng chỉ biết khi thấy bot không trả lời.

Lỗi lúc boot 12-03 16:17 (OpenCode server exit code 1) là vấn đề riêng, bot tự hồi phục nhờ `Restart=always`.

## 4. Khắc phục đã làm trên máy (thủ công)

```
sudo tailscale set --accept-dns=false
sudo ln -sf /run/systemd/resolve/stub-resolv.conf /etc/resolv.conf
systemctl --user restart opencode-bot stockbot
```

Còn nên làm (chưa xác nhận đã chạy):

```
sudo systemctl restart systemd-resolved     # xóa DNS Global cũ còn sót (<VPN_DNS_IP>, 100.100.100.100)
sudo openvpn3-admin netcfg-service --config-set systemd-resolved 1   # OpenVPN đăng ký DNS qua resolved, không ghi file
```

Kiểm tra: `ls -l /etc/resolv.conf` phải là symlink; `resolvectl dns` không còn `Global:` cũ;
`getent hosts api.telegram.org` trả IP, cả khi VPN bật và tắt.

## 5. Việc cần fix trong bot

Thứ tự ưu tiên. Mỗi việc viết test trước (`scripts/test-dns-heal.ts`, `scripts/test-health.ts`), giữ `dns-heal.ts` pure.

### F1. Phát hiện `/etc/resolv.conf` không trỏ về systemd-resolved
- Khi heal check chạy, đọc thêm `/etc/resolv.conf` (read-only) và nhận diện: file không phải stub
  (không có `nameserver 127.0.0.53`) → log rõ nguyên nhân, ví dụ
  `DNS heal: /etc/resolv.conf bypasses systemd-resolved (nameservers: ...) — restart would not help`.
- Hàm parse thuần trong `dns-heal.ts` (ví dụ `parseResolvConf`, `bypassesResolved`).
- **AC:** test với file stub, file Tailscale (`100.100.100.100`), file OpenVPN; heal không restart resolved
  khi file bypass, nhưng log nguyên nhân thay vì `no stale VPN DNS detected`.

### F2. Fallback resolver trong process (tự hồi phục không cần sudo)
- Sau N lần `fetch failed` mà lỗi là DNS (`EAI_AGAIN`/`ENOTFOUND`/timeout lookup), chuyển undici sang
  `lookup` tùy biến dùng `dns.Resolver` với server công khai (cấu hình được, ví dụ
  `OPENCODE_TG_DNS_FALLBACK=1.1.1.1,8.8.8.8`, tắt được bằng rỗng). Chỉ áp dụng cho `api.telegram.org`.
- Quay lại resolver hệ thống khi lookup hệ thống thành công lại.
- **AC:** test thuần cho quyết định chuyển/quay lại; khi DNS hệ thống hỏng mà internet còn, polling
  hồi phục trong ≤ 2 chu kỳ poll, không cần restart process.

### F3. Cảnh báo người dùng sau sự cố
- Khi poll thành công trở lại sau một chuỗi lỗi dài (≥ ngưỡng, ví dụ 10 phút), gửi 1 tin vào chat gần nhất:
  thời gian mất kết nối, số lần lỗi, nguyên nhân phát hiện được (F1), và đã hồi phục bằng gì.
- **AC:** đúng 1 tin mỗi sự cố; nhãn tiếng Việt; không gửi khi chuỗi lỗi ngắn.

### F4. `/health` hiển thị trạng thái DNS
- Thêm vào probe `dnsHeal`: resolv.conf có trỏ về resolved không, có đang dùng fallback (F2) không.
- **AC:** `scripts/test-health.ts` có case "bypass" và "fallback active".

### F5. Tài liệu deploy
- Ghi trong comment của `deploy/opencode-bot.service` (hoặc `docs/user-guide.md`) các yêu cầu máy chủ:
  `/etc/resolv.conf` là symlink tới stub của systemd-resolved; Tailscale `--accept-dns=false`;
  OpenVPN 3 dùng `systemd-resolved`.

## 6. Ngoài phạm vi

- `stockbot` (repo `stock-research-bot`, Python) cùng lỗi, crash rồi restart liên tục; cần fix riêng ở repo đó.
- Lỗi OpenCode server exit code 1 lúc boot (12-03 16:17): theo dõi thêm, chưa đủ dữ liệu.
