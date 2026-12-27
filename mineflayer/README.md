# Project Aether 0.7.7 (Mineflayer)

Semua fitur utama versi Go sudah dipindahkan ke sini. Butuh Node.js 22.13 atau lebih baru.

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
- Otonom (prioritas dari atas): bertahan/kabur, buka shelter, makan, pulang/bangun shelter saat
  malam, berburu, bikin pickaxe, ambil barang, bangun rumah, pedang, pickaxe batu, sapa, rencana AI,
  jalan-jalan.
- Kill aura untuk mob hostile (bukan pemain, hewan, villager, creeper, warden).
- Memori SQLite di `data/aether.db`: percakapan, pengalaman, lokasi, kematian, sifat.

## Perintah terminal

    /help /status /connect /disconnect /chat <pesan> /goals /memory /inventory /errors
    /walk <x> <y> <z>   /follow <nama>   /pos   /diag   /stop (jeda AI)   /resume
    /monitor   /gui   /click <slot> [kanan]   /use <1-9>   /close   /dialog <nomor>   /exit

## Menu server (chest GUI)

Isi menu tampil di terminal. Pilih dengan `/click <slot>`; pilihan diingat untuk join berikutnya.
Atau tulis di `.env`: `MENU_CLICK=survival` (nama item atau nomor slot). Jika menu dibuka lewat
item di hotbar, pakai `/use <1-9>`. Untuk server dengan lobby, isi juga `JOIN_COMMANDS=/server`.

## Belum ada

Captcha, smelting, bertani, memancing, peti, armor, pintu, tidur.

Lulus tes dengan bot tiruan, belum diuji dengan Mineflayer asli di server.
