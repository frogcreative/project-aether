# Project Aether 0.5.0

Bot pemain Minecraft Bedrock: Go, Gophertunnel v1.64.1 (Bedrock 26.70), Groq, SQLite.
Target server: **PaperMC + Geyser**.

**Status verifikasi: belum dikompilasi, dites, atau dijalankan.** Field paket dicocokkan dengan
source Gophertunnel 1.64.1, dan perilaku Geyser (gerakan, hancur/taruh blok, inventory, crafting,
resep, chunk, chat, palet) dibaca dari source Geyser. Itu bukan pengganti uji di server.

## Siapkan server

1. **Geyser versi terbaru** yang mendukung Bedrock 26.70.
2. **Floodgate**, dengan `auth-type: floodgate` di config Geyser. Dengan `online`, Geyser menampilkan
   form login akun Java yang tidak bisa diisi bot.
3. Jika server memakai whitelist, tambahkan nama Floodgate bot (biasanya berawalan titik):
   `fwhitelist add <gamertag>`.
4. Jika ada anti-cheat (Grim, Vulcan, dll.), beri pengecualian untuk bot; gerakannya tidak
   disimulasikan sepenuhnya.

## UI saat join (form, dialog, menu chest)

Dalam 2 menit pertama bot menjawab sendiri jika yakin: misalnya "Setuju", "Lanjut", "Survival",
"Main". Bot tidak memilih sendiri tombol berbau beli/bayar/hapus/transfer/teleport/trade/keluar.
Jika ragu, UI ditampilkan di terminal dan bot menunggu:

    /ui            lihat tombol
    /click 2       tekan tombol ke-2 (pilihan diingat untuk berikutnya)
    /submit ["teks",true,0]
    /close         tutup tanpa memilih

- Aturan tetap: `"ui_rules": [{"title": "pilih server", "button": "skyblock"}]` di config.
  Aturan dan pilihan yang diingat berlaku kapan saja, tidak hanya saat join.
- Form login/register: isi `AETHER_SERVER_PASSWORD` di `.env`.
- Matikan jawaban otomatis: `"auto_ui": false`.

## Menjalankan (Ubuntu 24.04)

    ./setup.sh
    cp .env.example .env && chmod 600 .env   # isi GROQ_API_KEY dan GROQ_MODEL
    nano configs/config.json                 # "server": "ip:19132" (port Geyser)
    ./aether
    > /connect

### data/block_palette.nbt

Sudah disertakan: `block_palette.26_70.nbt` dari source Geyser (lisensi MIT, `data/GEYSER-LICENSE`).
Jika Geyser diperbarui ke versi Bedrock baru, ganti file ini dan perbarui Gophertunnel.

## Penyesuaian untuk Geyser

- Flag `VERTICAL_COLLISION` dikirim saat menapak, supaya Paper tidak menganggap bot terbang.
- Latency ping dibalas seperti client asli (dipakai Geyser untuk teleport dan inventory).
- Crafting lewat grid seperti pemain, bukan auto-craft recipe book.
- Resep Java baru terkirim setelah terbuka, jadi bot membuat planks dan stick lebih dulu.
- Chat `<Nama> pesan` dari Java dikenali, termasuk awalan Floodgate.
- Form dari plugin ditutup otomatis.
- Setelah dipindahkan server, bot diam 5 tick agar teleport diterima (toleransi Geyser 0,1 blok).
- Permintaan inventory hanya diproses Geyser saat jendela terbuka, jadi bot membukanya dulu.

## Perilaku otonom (prioritas dari atas)

Bertahan/kabur, buka shelter saat pagi, makan, pulang atau membangun shelter saat malam,
berburu, membuat pickaxe, mengambil barang jatuh, membangun rumah 5x5, pedang, pickaxe batu,
menyapa, rencana dari LLM, menjelajah. Tujuan yang gagal diistirahatkan 2 menit.

Izin `allow_breaking`, `allow_building`, `allow_hunting` ada di config. Bot tidak mengenal klaim
lahan atau hewan ternak pemain lain.

## Belum ada

Smelting, bertani, memancing, peti, armor, kendaraan, pintu dan tempat tidur, integration test.

## Urutan uji yang disarankan (server uji, `allow_*` false dulu)

1. Login, spawn, tidak di-kick selama 2 menit diam.
2. Chat dan "ikuti aku".
3. `/status` menunjukkan `Blok: true`.
4. Nyalakan `allow_breaking` (menebang), lalu crafting, lalu `allow_building`.

Kirim output `./setup.sh`, atau `/errors`, `/goals`, dan log Geyser/Paper jika ada yang gagal.
