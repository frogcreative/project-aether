# Project Aether 0.10.0

> **Versi Go (Bedrock) sudah tidak dilanjutkan.** Pengembangan sekarang di folder `mineflayer/`
> (Java). Bagian di bawah riwayat versi adalah dokumentasi lama versi Go.

Bot pemain Minecraft Bedrock: Go, Gophertunnel v1.64.1 (Bedrock 26.70), Groq, SQLite.
Target server: **PaperMC + Geyser**.

**Status verifikasi: belum dikompilasi, dites, atau dijalankan.** Field paket dicocokkan dengan
source Gophertunnel 1.64.1, dan perilaku Geyser (gerakan, hancur/taruh blok, inventory, crafting,
resep, chunk, chat, palet) dibaca dari source Geyser. Itu bukan pengganti uji di server.

## Riwayat versi

- **0.10.0** (Mineflayer): perintah berantai, ambil barang dari chest/barrel, laporan selesai/mentok.
  Rincian di `mineflayer/README.md`.
- **0.9.1** (Mineflayer): perbaikan bahaya palsu, creeper, rencana yang sering ganti, dan perintah
  tanpa AI. Rincian di `mineflayer/README.md`.
- **0.9.0** (Mineflayer): mining ala Baritone `#mine`, pintu rumah, kasur, peti, dan obor.
  Lulus 31 tes bot tiruan, belum diuji di server. Rincian di `mineflayer/README.md`.
- **0.8.0** (Mineflayer): tujuan bertahap (kayu sampai diamond), tambang, lebur, armor dan perisai,
  combat baru, ambil lagi barang setelah mati, perilaku lebih mirip pemain. Lulus tes bot tiruan,
  belum diuji di server. Rincian di `mineflayer/README.md`.
- **0.7.7**: `/diag` dan laporan otomatis saat bot tidak maju; tarikan server mencatat posisi asal.
- **0.7.6**: bot tidak lagi tersangkut saat menempel dinding (lebar badan disamakan dengan server).
- **0.7.5**: jeda gerak otomatis (ditarik balik, dialog, lobby) dihapus.
- **0.7.4**: `JOIN_COMMANDS` untuk pindah dari lobby, bot diam selama menunggu, dan mulai segar
  setelah pindah server.
- **0.7.3**: bot diam saat ditahan server (dialog yang menunggu pemain, atau ditarik balik berulang),
  kode di dialog ditampilkan, dan tidak mengirim login jika sesi sudah dipulihkan.
- **0.7.2**: menu chest dibaca setelah terisi, mengenali huruf kecil kapital, bisa diatur dengan
  `MENU_CLICK`, dan ada perintah `/use`.
- **0.7.1**: dialog register/login AuthMe diisi otomatis.
- **0.7.0**: fitur versi Go dipindahkan ke `mineflayer/` (AI Groq, memori, perilaku otonom, skill,
  kill aura, menu server), ditambah monitor login. `/register` kembali dua password. Lihat
  `mineflayer/README.md`.
- **0.6.3**: perintah chat tetap terbaca jika server tidak menampilkan nama pengirim.
- **0.6.2**: `/register` dikirim dengan satu password, sesuai format server.
- **0.6.1**: bot Mineflayer otomatis mengirim `/register` lalu `/login` setiap kali masuk server.
- **0.6.0**: bot baru berbasis Mineflayer di folder `mineflayer/` (tahap 1). Versi Go tetap ada
  sebagai cadangan.
- **0.5.10**: saat server menarik bot, posisi yang dilaporkan bot dan posisi dari server ikut dicatat.
- **0.5.9**: "jalur terhalang" sekarang disertai diagnosa: berapa kali server menarik bot kembali dan
  blok di sekitarnya.
- **0.5.8**: kill aura untuk mob hostile dalam jarak 3 blok (pemain, hewan, villager, creeper, dan
  warden tidak dipukul). Selama HP di atas 10 bot melawan, selain itu kabur. Jika kabur atau mengejar
  gagal, baru dicoba lagi setelah 15 detik.
- **0.5.7**: custom block dari server ikut dimasukkan ke palet, supaya nomor blok tidak bergeser.
  Saat connect muncul baris `Palet blok: ...`, dan diagnosa jalur menampilkan nomor blok mentah.
- **0.5.6**: perintah terminal `/walk <x> <y> <z>` atau `/walk <x> <z>`. Tinggi (Y) tidak dipaksakan:
  bot berjalan ke titik X Z. `aether stop` atau `/stop` membatalkannya.
- **0.5.5**: portal nether bisa dilewati. Sebelumnya dianggap tembok, jadi bot terkurung jika
  dikelilingi portal. Jika portalnya aktif dan bot diam di dalamnya, ia bisa berpindah ke Nether.
- **0.5.4**: pencari jalur memulai dengan benar saat bot berdiri di dirt path, slab, atau farmland,
  dan lebih banyak blok kecil dianggap bisa dilewati. Jika masih "tidak ada jalur", terminal
  menampilkan blok di sekitar bot. Pintu dan pagar masih dianggap tembok.
- **0.5.3**: perbaikan `follow me` ("pemain player tidak terlihat"). Target pengganti seperti
  `player` diubah jadi nama pembicara, pencocokan nama lebih longgar, dan bot menunggu 15 detik
  sebelum menyerah.
- **0.5.2**: bot sigap saat namanya disebut. Koordinat, ikut/sini, dan stop dijawab langsung tanpa
  LLM; sisanya dijawab Groq, dan pemain diberi tahu jika AI error.
- **0.5.1**: bot tidak lagi diam di tempat. Ia jalan-jalan dulu, lalu mencari kayu atau hewan
  sambil berkeliling.
- **0.5.0**: versi awal.

Perubahan 0.5.10 belum dikompilasi atau diuji di server.

## Perintah chat cepat

Sebut `aether` di chat (atau whisper). Jika hanya satu pemain yang terlihat, nama tidak perlu.

| Contoh | Hasil |
|---|---|
| `aether kamu di koordinat berapa` | menjawab X, Y, Z |
| `aether follow me`, `aether ikut aku`, `aether sini` | mengikuti selama 2 menit |
| `aether stop`, `aether diam di sini` | berhenti, lalu diam sekitar 1 menit |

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
menyapa, rencana dari LLM, jalan-jalan. Tujuan yang gagal diistirahatkan 2 menit.

Sekitar 25 detik pertama setelah masuk, bot jalan-jalan dulu sebelum mulai bekerja. Jika tidak ada
kayu atau hewan di dekatnya, bot berkeliling mencarinya. Malam hari bot yang sudah punya rumah atau
shelter tidak keluyuran.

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
