# Booking Sport — Microservices Backend REST API

Backend REST API untuk sistem reservasi lapangan olahraga per jam (**futsal**, **badminton**, **mini soccer** — kategori **e-commerce**) yang dibangun dengan arsitektur **Microservices** menggunakan **Node.js + Express.js**, **PostgreSQL (Database-per-Service)**, **JWT RS256**, dan integrasi **Midtrans Snap API (Sandbox)**.

---

## 1. Arsitektur Sistem

Sistem terdiri dari **1 API Gateway** sebagai satu-satunya pintu masuk publik dan **9 Microservices** di jaringan internal (3 Stateless, 4 Persistence dengan 4 database PostgreSQL terpisah, 2 Aggregation tanpa database), ditambah layanan web publik **Midtrans Snap** dan **SMTP (Mailpit)**.

```mermaid
flowchart TD
    Client["Client (Postman / Browser Midtrans)"] --> GW["API Gateway (:3100)\nRS256 Verify | RBAC | Rate Limit | Strip Spoofed Headers"]

    GW --> KAT["Katalog Aggregator (:3008)\n[Aggregation]"]
    GW --> LAP["Laporan Aggregator (:3009)\n[Aggregation — Owner Only]"]
    GW --> AUTH["Auth Service (:3001)\n[Stateless — RS256 Private Key]"]
    GW --> USR["User Service (:3004)\n[Persistence -> user_db]"]
    GW --> VEN["Venue Service (:3005)\n[Persistence -> venue_db]"]
    GW --> BOK["Booking Service (:3006)\n[Persistence -> booking_db + btree_gist + cron]"]
    GW --> PAY["Payment Service (:3007)\n[Persistence -> payment_db]"]

    AUTH --> USR
    KAT --> VEN
    KAT --> BOK
    KAT --> PRC["Pricing Service (:3002)\n[Stateless — Internal Only]"]
    LAP --> VEN
    LAP --> BOK
    LAP --> PAY
    BOK --> VEN
    BOK --> PRC
    BOK --> PAY
    BOK --> NOTIF["Notification Service (:3003)\n[Stateless — Internal Only]"]
    PAY --> BOK
    PAY <--> MID["Midtrans Snap API (Public Web Service)"]
    NOTIF --> SMTP["SMTP / Mailpit (:1025 / UI :8025)"]
```

### Peta 10 Service & Isolasi Data

| Service | Tipe | Port Internal | Database / Secret Eksklusif | Tanggung Jawab |
| :--- | :--- | :---: | :--- | :--- |
| `api-gateway` | Ingress | `3100` *(publik)* | `JWT_PUBLIC_KEY` saja | Single entry point, validasi JWT RS256, RBAC, rate limit, strip header klien |
| `auth-service` | Stateless | `3001` | `JWT_PRIVATE_KEY` eksklusif | Login & penerbitan JWT RS256 (1 jam), anti-enumeration |
| `pricing-service` | Stateless | `3002` | Tidak ada | Hitung tarif reguler vs jam ramai WIB + DP 50% (single & batch anti N+1) |
| `notification-service` | Stateless | `3003` | `SMTP_*` eksklusif | Kirim email e-ticket & pembatalan (HTML escaped, anti CRLF) |
| `user-service` | Persistence | `3004` | `user_db` (`user_svc`) | Registrasi bcrypt, profil `/users/me`, verifikasi kredensial internal |
| `venue-service` | Persistence | `3005` | `venue_db` (`venue_svc`) | CRUD venue, lapangan, jam buka, tarif reguler/peak + ownership check |
| `booking-service` | Persistence | `3006` | `booking_db` (`booking_svc`) | Reservasi anti double-booking (`btree_gist` `tstzrange` -> `409`), Saga rollback, `node-cron` 15 menit |
| `payment-service` | Persistence | `3007` | `payment_db` (`payment_svc`), `MIDTRANS_SERVER_KEY` eksklusif | Midtrans Snap, verifikasi webhook SHA-512, idempotency, kontrak `200`/`503`, flag `NEEDS_MANUAL_REFUND` |
| `katalog-aggregator` | Aggregation | `3008` | Tidak ada | Komposisi lapangan + slot kosong bebas PII + harga batch + *graceful degradation* |
| `laporan-aggregator` | Aggregation | `3009` | Tidak ada | Laporan `owner`-only (total reservasi, jam terpakai, DP diterima, refund manual) |

---

## 2. Daftar Endpoint Publik (Melalui API Gateway `:3100`)

| Method | Endpoint | Akses | Keterangan |
| :--- | :--- | :--- | :--- |
| `GET` | `/healthz`, `/readyz` | Publik | Liveness & readiness probe |
| `POST` | `/users` | Publik | Registrasi akun (`role`: `customer` atau `owner`) |
| `POST` | `/auth/login` | Publik (Rate Limit ketat) | Login & terbitkan JWT RS256 |
| `GET` | `/users/me` | JWT (`customer` / `owner`) | Profil pengguna terautentikasi |
| `GET` | `/katalog?tanggal=YYYY-MM-DD&jenis=...&kota=...` | Publik | Daftar lapangan, slot kosong (bebas PII), dan harga reguler/peak |
| `GET` | `/venues`, `/fields`, `/fields/:id` | Publik / Opsional JWT | Daftar venue & lapangan aktif |
| `POST` | `/venues`, `PUT /venues/:id` | JWT **`owner`** | Tambah & ubah venue milik sendiri |
| `POST` | `/fields`, `PUT /fields/:id`, `DELETE /fields/:id` | JWT **`owner`** | Kelola lapangan & tarif milik sendiri (anti-IDOR) |
| `POST` | `/reservasi` | JWT (`customer` / `owner`) | Pesan slot (min 1 jam, hitung DP 50% server-side, dapat `redirect_url` Midtrans) |
| `GET` | `/reservasi`, `GET /reservasi/:id` | JWT (pemilik/pemesan) | Daftar & detail reservasi |
| `GET` | `/payments/booking/:bookingId` | JWT (pemilik/pemesan) | Status transaksi & `redirect_url` pembayaran |
| `POST` | `/payments/webhook` | Midtrans (SHA-512) | Callback status pembayaran dari Midtrans (idempoten, balas `200`/`503`) |
| `GET` | `/laporan?dari=YYYY-MM-DD&sampai=YYYY-MM-DD` | JWT **`owner`** | Laporan pendapatan DP & jam terpakai (ID pemilik diambil dari JWT) |

---

## 3. Cara Menjalankan

### Prasyarat
- **Node.js >= 20** (`npm`)
- **Docker Desktop** (untuk PostgreSQL 16 + Mailpit + opsional mode Full Docker)
- Akun **Midtrans Sandbox** untuk `MIDTRANS_SERVER_KEY`

### Langkah 1 — Setup Awal (1 Kali)
```bash
npm install
npm run setup
```
Perintah `npm run setup` otomatis:
1. Membuat pasangan kunci **RS256 2048-bit** di `keys/jwt-private.pem` & `keys/jwt-public.pem` *(gitignored)*.
2. Membuat file `.env` dari `.env.example` dengan `INTERNAL_SERVICE_TOKEN` acak 64-hex *(gitignored)*.

Buka `.env` dan isi **`MIDTRANS_SERVER_KEY`** dengan Sandbox Server Key milikmu (`SB-Mid-server-...`).

### Langkah 2A — Mode Pengembangan Harian (Hybrid — Cepat)
```bash
# 1. Jalankan PostgreSQL (4 DB terisolasi + btree_gist) & Mailpit
npm run infra:up

# 2. Jalankan seluruh 10 service (1 Gateway + 9 Microservices)
npm run dev
```
- **API Gateway**: `http://localhost:3100`
- **Mailpit Web UI** (cek email e-ticket & pembatalan): `http://localhost:8025`

### Langkah 2B — Mode Demo Full Docker (Isolasi Jaringan Penuh)
Menjalankan seluruh 10 service + PostgreSQL + Mailpit di dalam Docker internal network — **hanya port `3100` (`api-gateway`)** yang dibuka ke host (seluruh 9 microservice internal tidak membuka port ke luar):
```bash
npm run docker:full:up
```
Untuk menghentikan:
```bash
npm run docker:full:down
```

---

## 4. Pengujian dengan Postman & Midtrans Sandbox (`ngrok`)

### Import Koleksi Postman
1. Buka **Postman**, lalu import 2 file dari folder `postman/`:
   - `postman/Booking-Sport-Microservices.postman_collection.json`
   - `postman/Booking-Sport-Local.postman_environment.json`
2. Pilih environment **Booking Sport — Local Environment**.
3. Jika ingin menguji simulasi webhook langsung dari Postman, isi variabel `midtrans_server_key` di Postman Environment *(lokal saja, jangan disimpan ke file repo)* agar pre-request script otomatis menghitung signature `SHA-512`.
4. Jalankan urutan request dari folder `00` -> `6.1` -> `6.6` -> `6.2` -> `6.3` -> `6.4` -> `6.7`.

### Uji Bayar Live Midtrans Sandbox + Webhook via `ngrok`
1. Jalankan backend (`npm run dev` atau `npm run docker:full:up`).
2. Ekspos **API Gateway saja** (`port 3100`) ke internet sementara lewat ngrok:
   ```bash
   ngrok http 3100
   ```
3. Salin URL HTTPS ngrok (mis. `https://xxxx.ngrok-free.app`) lalu daftarkan di **Midtrans Sandbox Dashboard -> Settings -> Configuration -> Payment Notification URL**:
   ```text
   https://xxxx.ngrok-free.app/payments/webhook
   ```
4. Buat reservasi lewat Postman (`POST /reservasi`), salin `data.payment.redirect_url`, buka di browser, lalu selesaikan pembayaran menggunakan **Midtrans Payment Simulator** (QRIS/VA Sandbox).
5. Midtrans akan mengirim webhook otomatis ke `/payments/webhook`, status reservasi berubah menjadi `CONFIRMED`, dan e-ticket muncul di `http://localhost:8025` (**Mailpit**).

---

## 5. Automated Testing & Audit Keamanan

Pastikan PostgreSQL & Mailpit sedang berjalan (`npm run infra:up`), lalu jalankan:

```bash
# 1. Seluruh unit & integration tests (12 files, 54 tests — termasuk 10-way concurrent double-booking 409)
npm test

# 2. Audit hak akses least-privilege & isolasi 4x4 lintas database PostgreSQL
npm run audit:db

# 3. Full-system live 10-service E2E smoke test melalui API Gateway
npm run test:e2e

# 4. Chaos Engineering, Live Attack & Live node-cron auto-expire suite (10 services)
npm run test:chaos

# 5. Uji konektivitas live Midtrans Sandbox Server Key di .env
npm run test:midtrans
```

