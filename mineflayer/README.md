# Project Aether 0.6.3 (Mineflayer)

Tahap 1: connect, login AuthMe, `/walk`, `follow me`, stop, dan koordinat. Chat AI, kill aura,
kerja (kayu, crafting, rumah), dan memori belum dipindahkan dari versi Go.

Butuh Node.js 22 atau lebih baru. Bot masuk ke port **Java** dengan akun offline.

    cp .env.example .env    # isi AUTH_PASSWORD
    npm install
    npm test
    npm start

Jika muncul error versi protokol tidak didukung, pasang ViaVersion dan ViaBackwards di server,
lalu isi `MC_VERSION=26.1`.

Belum diuji terhadap server.
