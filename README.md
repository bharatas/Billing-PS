# PS Billing — Aplikasi Billing PlayStation + Kontrol TV Android (ADB/PiPup)

Aplikasi web lokal (localhost) untuk mengelola billing rental PS yang terhubung ke TV Android via ADB, dengan opsi notifikasi visual lewat PiPup.

## Yang dibutuhkan sebelum menjalankan

1. **Node.js versi 22.5 atau lebih baru** (disarankan versi LTS terbaru) → https://nodejs.org
   - Aplikasi ini memakai modul database bawaan Node (`node:sqlite`), jadi **tidak perlu Visual Studio Build Tools / kompilasi native** sama sekali — cukup install Node.js saja.
2. **ADB (Android Debug Bridge)** terpasang dan ada di PATH sistem.
   - Windows: install "Android SDK Platform Tools" lalu tambahkan foldernya ke Environment Variable `PATH`.
   - Cek dengan membuka Command Prompt/Terminal: `adb version`
3. Setiap **TV Android** harus mengaktifkan **Debugging USB/Network** (Settings → Tentang → ketuk build number 7x → Developer Options → aktifkan "ADB debugging" / "Network debugging"), dan terhubung ke jaringan WiFi/LAN yang sama dengan komputer server.

## Cara menjalankan

```bash
cd ps-billing
npm install
npm start
```

Setelah berjalan, buka browser ke:

```
http://localhost:3000
```

Saat pertama kali dibuka, Anda akan diarahkan ke halaman **Registrasi** untuk membuat akun admin pertama (pemilik rental). Setelah itu, login menggunakan akun tersebut setiap kali membuka aplikasi.

## Fitur yang tersedia

- **Dashboard TV**: kartu untuk setiap TV menampilkan status online/offline, timer sesi berjalan, dan tombol kontrol (Wake, Sleep, Volume +/-, mulai sewa paket/main bebas, pause/resume, tambah waktu, pindah billing, selesaikan sesi + cetak struk).
- **Manajemen TV**: tambah/ubah/hapus daftar TV beserta alamat IP-nya (format `ip:port`, default port ADB 5555).
- **Paket Sewa**: kelola paket durasi & harga (dilindungi password proteksi, atur di menu Pengaturan).
- **POS Makanan/Minuman**: kelola item, stok otomatis berkurang saat terjual, transaksi bisa dikaitkan ke TV yang sedang aktif.
- **Riwayat & Laporan**: filter berdasarkan TV, IP, paket/item, jenis transaksi, status bayar, rentang tanggal. Kalkulasi total Lunas/Belum Lunas otomatis. Ekspor/impor Excel (.xlsx).
- **Cetak Struk**: setiap transaksi sewa atau penjualan item bisa langsung mencetak struk melalui dialog print bawaan browser (gunakan printer default Windows Anda di dialog tersebut).
- **Pengaturan**: info rental (nama/alamat/WA) untuk struk, tarif main bebas per jam, tema (Light/Dark/System), warna aksen sidebar, ubah password login, password proteksi fitur krusial, generate token akses ringkasan laporan web, dan **pengaturan peringatan waktu habis di TV**.
- **Peringatan Waktu Habis di TV** (baru): server otomatis mengecek setiap 20 detik semua sesi sewa paket yang sedang berjalan. Saat sisa waktu mencapai ambang yang diatur (default 5 menit), aplikasi mengirim notifikasi otomatis ke layar TV. Metode bisa dipilih di Pengaturan: ADB (`cmd notification post`) atau PiPup (`http://IP-TV:7979/notify`). Peringatan hanya terkirim sekali per sesi, dan akan ter-reset otomatis jika operator menambah waktu sesi tersebut.
  - **Catatan kompatibilitas PENTING**: notifikasi visual Android TV **hanya terlihat saat TV menampilkan UI Android TV/Google TV (Home/launcher)**. Jika TV menampilkan input HDMI dari konsol PS (kondisi umum saat pelanggan sedang bermain), overlay notifikasi visual **tidak akan terlihat di layar** — ini keterbatasan arsitektur Android TV, bukan bug aplikasi. Untuk kasus ini, gunakan **Alarm Bunyi (Volume Beep)** di bawah sebagai cara yang lebih bisa diandalkan.
  - Ada tombol **"🔔 Tes Notifikasi"** dan **"🔊 Tes Bunyi"** di tiap kartu TV pada Dashboard untuk menguji secara manual mana yang benar-benar berfungsi di TV Anda sebelum mengandalkan fitur ini sepenuhnya.
- **Alarm Bunyi (Volume Beep)** (baru): selain notifikasi visual, sistem juga mengirim pola naik-turun volume cepat 3x ke TV via ADB saat waktu hampir habis. Kontrol volume tetap berfungsi terlepas dari input HDMI apa yang sedang ditampilkan di layar, sehingga jauh lebih bisa diandalkan untuk memberi tahu pelanggan saat TV sedang menampilkan PlayStation lewat HDMI. Bisa diaktifkan/nonaktifkan terpisah dari notifikasi visual di Pengaturan.
- **Integrasi PiPup**: install aplikasi PiPup di Android TV, pastikan TV dan komputer server berada di jaringan yang sama, lalu pilih metode `PiPup` di menu Pengaturan. Alamat IP tetap diambil dari data TV; jika IP TV disimpan sebagai `192.168.1.10:5555`, aplikasi otomatis memakai `192.168.1.10:7979` untuk PiPup.
- **Status Pembayaran Saat Mulai Sesi** (baru): saat memulai sewa paket, main bebas, atau menambah waktu, sekarang ada pilihan **Sudah Dibayar / Belum Dibayar** langsung di modal. Status ini tercatat ke riwayat sesuai pilihan, sehingga tidak semua transaksi otomatis berstatus "Belum Lunas" seperti sebelumnya.
- **Promo Otomatis** (baru): memberi bonus waktu gratis otomatis pada sesi sewa paket setiap kelipatan durasi bermain tertentu (default: setiap 2 jam/120 menit bermain dapat tambahan gratis 30 menit). Berlaku otomatis baik saat memulai sesi dengan paket berdurasi panjang maupun saat menambah waktu secara bertahap — sistem melacak total menit yang sudah dibayar dan total bonus yang sudah diberikan agar promo tidak diberikan dobel untuk blok yang sama. Bisa diatur penuh di Pengaturan → "Promo Otomatis": aktif/nonaktif, ambang menit bermain, dan jumlah menit bonus. *(Catatan: promo ini berlaku untuk mode sewa paket; mode Main Bebas tidak memakai promo ini karena durasinya open-ended dan baru diketahui totalnya saat sesi dihentikan.)*
- **Pesan Makanan/Minuman Langsung dari Dashboard TV** (baru): setiap kartu TV yang sedang memiliki sesi aktif kini punya tombol **"🍔 Pesan"**. Klik untuk membuka daftar item POS lengkap dengan stepper jumlah (+/-), pilih item & kuantitas, atur status pembayaran, lalu proses — transaksi otomatis tercatat terkait ke TV tersebut tanpa perlu pindah ke menu POS terpisah.
- **Auto-Sleep TV Saat Waktu Habis**: selain peringatan, server juga otomatis mengirim perintah Sleep ke TV via ADB saat waktu sewa paket benar-benar habis (overtime), tanpa perlu staf menekan tombol Sleep manual. Bisa diatur di Pengaturan: aktif/nonaktif, dan jeda waktu (grace period) dalam menit sebelum TV benar-benar dimatikan (misal beri jeda 2 menit agar pelanggan sempat beres-beres atau memutuskan tambah waktu). Sesi billing tetap berjalan/tercatat seperti biasa — fitur ini hanya mengontrol TV-nya, operator tetap perlu menyelesaikan sesi secara manual lewat tombol "Selesai" di Dashboard.

## Cara membuka aplikasi dari HP Android

Server tetap berjalan di komputer (PC/laptop yang menjalankan `npm start`). HP Android hanya membuka browser ke alamat komputer tersebut, selama keduanya berada di jaringan WiFi yang sama.

**Langkah-langkah:**

1. **Cek IP lokal komputer server** (Windows):
   - Buka Command Prompt, ketik `ipconfig`, lalu cari baris **IPv4 Address** di adapter WiFi/Ethernet yang aktif. Contoh: `192.168.1.5`.

2. **Izinkan port 3000 di Firewall Windows** (sekali saja):
   - Buka "Windows Defender Firewall with Advanced Security" → Inbound Rules → New Rule → pilih **Port** → TCP → masukkan `3000` → Allow the connection → centang semua profile → beri nama "PS Billing".

3. **Pastikan HP Android terhubung ke WiFi yang sama** dengan komputer server (bukan data seluler).

4. **Buka browser di HP** (Chrome dianjurkan), lalu ketik:
   ```
   http://192.168.1.5:3000
   ```
   (ganti `192.168.1.5` dengan IP komputer Anda dari langkah 1)

5. Login seperti biasa. Tampilan otomatis menyesuaikan untuk layar HP: navigasi bawah untuk menu utama (TV, POS, Riwayat, Paket, Atur), dan ikon ☰ di pojok kanan atas untuk membuka menu lengkap termasuk Manajemen TV.

**Tips agar lebih praktis:**
- Tambahkan ke layar utama HP: di Chrome, buka menu (titik tiga) → "Tambahkan ke layar Utama" / "Add to Home screen" — ikon akan muncul seperti aplikasi biasa tanpa address bar browser.
- Agar IP komputer server tidak berubah-ubah (DHCP), atur **IP Statis** di pengaturan router untuk komputer tersebut, supaya alamat `http://192.168.1.5:3000` selalu sama setiap saat.
- Jika ingin mengakses dari **luar jaringan WiFi rental** (misalnya saat Anda di luar), gunakan VPN mesh gratis seperti **Tailscale** — install di komputer server dan di HP, lalu akses lewat IP virtual Tailscale dari mana saja tanpa perlu buka port ke internet (lebih aman daripada port forwarding router).



- Database tersimpan otomatis di `data/billing.db` (SQLite) — semua data persist meski aplikasi ditutup.
- Mode **Main Bebas**: biaya dihitung otomatis secara proporsional per jam berdasarkan tarif yang diset di Pengaturan, dihitung saat sesi dihentikan.
- Mode **Pause**: ketika di-resume, sisa waktu paket otomatis disesuaikan sehingga pelanggan tidak kehilangan waktu yang sudah dibayar.
- **Pindah Billing**: memindahkan sesi (dengan semua waktu & data yang sudah berjalan) ke TV lain yang sedang kosong tanpa membuat sesi baru.
- Kontrol TV menggunakan command `adb connect`, `adb shell input keyevent ...`. Pastikan tidak ada aplikasi lain yang merebut koneksi ADB ke TV yang sama secara bersamaan.
- Untuk produksi/jangka panjang, disarankan menjalankan dengan `pm2` atau sebagai Windows Service agar otomatis berjalan saat komputer menyala.

## TV offline / tidak bisa di-Wake setelah Sleep (auto atau manual)

Banyak Android TV mematikan total radio WiFi-nya saat masuk mode sleep untuk hemat daya, sehingga ADB ikut terputus dan perintah Wake dari aplikasi tidak bisa sampai ke TV. Solusinya:

1. **Paling andal — pakai kabel Ethernet/LAN** ke TV jika memungkinkan secara fisik. Koneksi kabel tidak mati saat TV sleep, ADB hampir selalu tetap hidup.
2. **Kalau harus WiFi**, aktifkan fitur standby jaringan di pengaturan TV (nama berbeda tiap merk):
   - Google TV (Chromecast, Sony, TCL, dll): Settings → System → Power & Energy → **Fast Standby / Quick Start Mode**
   - Nvidia Shield: Settings → Device Preferences → Power & Energy → **Networked Standby**
   - Merk lain: cari opsi serupa "Stay connected" / "Network standby" di menu Power
3. Jalankan sekali per TV lewat Terminal komputer server:
   ```
   adb connect [IP-TV]:5555
   adb shell settings put global wifi_sleep_policy 2
   ```
   Ini mencegah sistem mematikan WiFi secara otomatis kapan pun, termasuk saat layar mati.

Aplikasi ini sendiri sudah dilengkapi retry otomatis: saat menekan tombol Wake, server mencoba reconnect ADB hingga 4 kali (jeda 1.5 detik) sebelum dianggap gagal — ini menutupi keterlambatan singkat saat TV baru mulai bangun, tapi **tidak bisa menembus kondisi WiFi yang benar-benar dimatikan total** oleh sistem TV. Untuk itu, langkah 1–3 di atas tetap wajib dilakukan di sisi TV.

## Catatan tentang fitur yang disederhanakan

Beberapa fitur dari permintaan awal diimplementasikan dengan pendekatan yang dapat dijalankan murni sebagai aplikasi web (tanpa software desktop terpisah):

- **Cetak struk**: menggunakan dialog print browser (memilih printer default Windows) bukan generate file gambar otomatis tanpa dialog — ini tetap mendukung pencetakan langsung ke printer default Anda.
- **Sinkronisasi server & pencegahan duplikasi instance**: karena ini berjalan sebagai satu server web (bukan aplikasi desktop multi-instance), seluruh data sudah otomatis tersimpan terpusat di satu database; tidak ada risiko duplikasi instance pada arsitektur ini.
- **Logging**: error pada server dicetak ke terminal tempat `npm start` dijalankan. Jika ingin log ke file, bisa ditambahkan modul seperti `winston` di kemudian hari.

Jika ingin saya kembangkan lebih lanjut (misalnya jadi installer Windows, multi-user, atau integrasi WhatsApp notifikasi), beri tahu saya kebutuhan detailnya.
