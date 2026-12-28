# Project Aether 0.10.0 (Mineflayer)

Versi Go (Bedrock) sudah tidak dilanjutkan; pengembangan ada di sini. Butuh Node.js 22.13 atau lebih baru.

    cp .env.example .env    # isi MC_HOST, MC_PORT, AUTH_PASSWORD, GROQ_*
    npm install
    npm test
    npm start

## Fitur

- Login otomatis: `/register <pw> <pw>` lalu `/login <pw>`. Jika server membalas bahwa `/register`
  hanya butuh satu password, bot mengulang dengan format itu.
- Dialog AuthMe (register/login sebelum masuk dunia) diisi otomatis; dialog lain: `/dialog <nomor>`.
- Monitor login: title, action bar, boss bar, menu, resource pack, permintaan server, alasan kick.
- Chat: koordinat, ikut, stop dijawab langsung. Sisanya dijawab Groq.
- Otonom (prioritas dari atas): bertahan/kabur, buka shelter, makan, ambil barang setelah mati,
  tidur/pulang/bangun shelter saat malam, berburu, ambil barang jatuh, tujuan bertahap, rencana AI,
  jalan-jalan.
- Kill aura untuk mob hostile (bukan pemain, hewan, villager, creeper, warden).
- Memori SQLite di `data/aether.db`: percakapan, pengalaman, lokasi, kematian, sifat.

## Perintah terminal

    /help /status /connect /disconnect /chat <pesan> /goals /memory /inventory /errors
    /walk <x> <y> <z>   /follow <nama>   /pos   /diag   /stop (jeda AI)   /resume
    /monitor   /gui   /click <slot> [kanan]   /use <1-9>   /close   /dialog <nomor>   /exit

## Tujuan bertahap

Dihitung dari barang yang dimiliki, jadi setelah kehilangan barang bot mengulang dari tahap yang
sesuai. Tahap yang gagal diistirahatkan 2 menit dan bot mengerjakan tahap lain.

1. Pickaxe kayu, lalu pickaxe, pedang, dan kapak batu.
2. Stok makanan, masak daging, bangun rumah, pintu, peti, kasur, obor.
3. Pickaxe besi, pedang besi, perisai, armor besi.
4. Pickaxe dan pedang diamond.

Tanya `aether lagi ngapain?` untuk tahu tujuan bot sekarang.

## Combat

- Ayunan menunggu cooldown senjata penuh, dengan pukulan kritis (lompat), strafe, dan mundur.
- Perisai diangkat di sela serangan dan saat mendekati mob jarak jauh.
- Busur dipakai jika bot punya busur dan panah (bot belum bisa membuatnya).
- Creeper ikut kill aura; dengan pedang/kapak dilawan pola pukul-mundur plus perisai, tanpa senjata kabur.
- Kabur jika HP tipis, kalah jumlah, atau ada warden. Mob di balik tembok diabaikan.
- Enderman dan piglin dilawan hanya jika menyerang duluan. Pemain tidak pernah dipukul.

## Mining (ala Baritone `#mine`)

    /mine diamond 5                      (terminal)
    aether cariin diamond 5              (chat; juga: mine besi 10, nambang coal)

Ore: stone, coal, copper, iron, lapis, gold, redstone, diamond.

Bot memindai chunk yang termuat (radius 64), termasuk ore yang tertutup, memilih yang paling murah
dijangkau, menggali ke sana, lalu mengulang. Jika tidak ada yang terlihat, ia membuat terowongan di
ketinggian ore itu. Ini bukan mod Baritone, hanya perilakunya yang ditiru dengan mineflayer-pathfinder.

Perilaku ini sama dengan X-ray: pakai hanya di server sendiri atau yang mengizinkan. Dengan
anti-xray Paper (engine-mode 2) bot bisa mengejar ore palsu.

## Perintah tanpa AI

    aether ikut aku            aether sini
    aether pulang              aether ini rumah kita
    aether cari batu 16 kasih ke aku
    aether tebang kayu 8 taruh di peti
    aether taruh batu di barrel
    aether kasih besi ke aku

## Patch 0.10.0

- **Perintah berantai:** pisahkan dengan koma, `terus`, `lalu`, `habis itu`, `kemudian`, atau `dan`.
  Hasil satu langkah dipakai langkah berikutnya.

      aether cari besi 32, lebur, taruh di barrel
      aether ambil besi dari peti, lebur, kasih ke aku
      aether tebang kayu 16 terus taruh di peti terus pulang

  Langkah: cari ore, tebang kayu, lebur/masak, ambil, taruh, kasih, pulang, ikut aku (paling akhir).
  Jika ada bagian yang tidak dikenali, seluruh rantai tidak dijalankan dan bot menyebut bagiannya.
  Pickaxe kayu/batu, furnace, dan bahan bakar disiapkan sendiri bila kurang. Pickaxe besi belum.
- **Ambil dari chest/barrel** (radius 16, di rumah jika rumah sudah diingat):

      aether ambil besi dari barrel        (semua besi)
      aether ambil 16 kayu dari peti
      aether ambil pickaxe batu di peti
      aether ambil semua dari barrel

  Barang yang diambil tidak disimpan ulang otomatis selama 10 menit.
- **Laporan:** `Selesai: ...` atau `Mentok waktu <langkah> (dapat x dari y): <sebab>.` untuk perintah.
  Untuk tujuan sendiri hanya jika ada pemain terlihat, paling sering sekali per menit.
  `aether lagi ngapain?` menyebut langkah yang sedang dikerjakan.
- **Lain:** bisa melebur emas dan tembaga; bahan bakar dihitung dari semua tumpukan.
- **Batasan:** pintu rumah pemain belum bisa dibuka, `bikin <item>` belum bisa dirantai.
- **Status:** 39 tes lulus dengan bot tiruan, belum diuji di server.

## Patch 0.9.1

- **Bahaya:** hanya mob dalam 5 blok yang terlihat. Mob yang menjauh lebih dari 8 blok tidak dikejar.
  Kabur 10 blok dan memilih darat, bukan air. Rute jalan menghindari air, dan bot naik ke daratan
  jika menganggur di air.
- **Creeper:** kena kill aura dan bisa dilawan.
- **Perintah saat bertarung** tidak ditolak; dijalankan setelah pertarungan.
- **Rencana stabil:** tugas yang dipotong pertarungan atau makan dilanjutkan, tahap tujuan
  diselesaikan dulu, gagal sekali dicoba ulang. Malam tidak memotong mining atau perintah.
- **AI:** tidak lagi membuat rencana berkala. Hanya untuk kalimat yang tidak dikenali aturan dan saat
  bot gagal dua kali (jeda minimal `PLAN_INTERVAL_SECONDS`, bawaan 180; 0 mematikan).
- **Baru:** antar barang ke pemain, simpan ke chest/barrel terdekat, `ini rumah kita`, bikin pickaxe
  kayu sendiri sebelum mining batu atau coal.
- **Status:** 34 tes lulus dengan bot tiruan, belum diuji di server.

## Patch 0.9.0

- **Baru:** mining ala Baritone (menggantikan pencarian ore yang hanya melihat ore terbuka),
  perintah `/mine` dan lewat chat, ore copper, lapis, gold, redstone.
- **Baru:** pintu rumah (dibuka dan ditutup saat lewat), kasur (berburu domba untuk wol), peti
  (simpan barang berlebih, ambil perlengkapan setelah mati), bikin obor dan terangi rumah.
- **Diperbaiki:** resep pintu, peti, dan alat kayu memakai planks sejenis; tidak keluar rumah malam
  hanya untuk memungut barang; menggali tidak dianggap tersangkut.
- **Batasan:** hanya pintu rumahnya sendiri. Kalau ada crafting table atau furnace di posisi kasur
  atau peti dalam rumah, pindahkan dulu. Posisi chest dan kasur tetap (rumah 5x5 buatan bot).
- **Status:** 31 tes lulus dengan bot tiruan. **Belum diuji dengan Mineflayer asli di server.**

## Patch 0.8.0

- **Baru:** tujuan bertahap, menambang (tangga turun, hindari lava/air, pasang obor jika punya),
  melebur dan memasak di furnace, pakai armor dan perisai otomatis, tidur jika ada kasur di rumah.
- **Baru:** setelah mati bot kembali mengambil barang (batas 6 menit, maksimal 3 percobaan). Tidak
  dikejar jika hangus di lava atau jatuh ke void, atau titik itu sudah berkali-kali membunuhnya.
  Antrean ini hilang jika program di-restart.
- **Combat:** ditulis ulang (lihat di atas).
- **Mirip pemain:** balasan chat berjeda seperti mengetik (`HUMAN_CHAT`), melirik sekitar saat diam,
  berenang ke atas saat hampir tenggelam, buang batu tak berguna saat inventory penuh.
- **Diperbaiki:** tidak lagi jalan-jalan 25 detik setelah masuk; mencari batu dengan menggali, bukan
  keliling; barang yang tak terjangkau tidak dikejar terus; gagal melawan tidak lagi mematikan
  refleks kabur; jendela furnace/crafting tidak dianggap menu server; bot yang macet ganti rencana.
- **Status:** 26 tes lulus dengan bot tiruan. **Belum diuji dengan Mineflayer asli di server**, jadi
  gerakan, combat, tambang, dan furnace perlu dicoba dulu.

Kepintaran bot berupa aturan ditambah rencana dari LLM. Bot tidak belajar dengan menonton pemain.

## Menu server (chest GUI)

Isi menu tampil di terminal. Pilih dengan `/click <slot>`; pilihan diingat untuk join berikutnya.
Atau tulis di `.env`: `MENU_CLICK=survival` (nama item atau nomor slot). Jika menu dibuka lewat
item di hotbar, pakai `/use <1-9>`. Untuk server dengan lobby, isi juga `JOIN_COMMANDS=/server`.

## Belum ada

Captcha, bertani, ternak, memancing, peti di luar rumah, pintu selain rumah sendiri, enchant,
membuat busur, Nether.

Urutan uji yang disarankan (server uji): ikuti dan chat, tebang kayu dan crafting, lawan zombie,
`/kill` bot yang membawa barang, lalu biarkan menambang. Kirim output `/errors` dan `/goals` jika gagal.
