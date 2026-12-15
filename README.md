# 📘 Project Setup for Dockerize Jarvis Web

## 🚀 Project Overview

Project ini terdiri dari **3 service utama**:

- **Backend** → Node.js Express
- **Frontend** → Vue.js 3
- **Worker** → RabbitMQ consumer di dalam folder backend

Tambahan service internal:

- **Redis** (cache & queue)
- **RabbitMQ** (message broker)

---

## 📂 Struktur Folder

```

project-root/
├── backend/ # repo backend (bitbucket branch uat)
├── frontend/ # repo frontend (bitbucket branch uat)
├── workers/ # repo workers (bitbucket branch master)
├── docker-compose.dev.yml # config untuk development
├── Makefile # shortcut command
└── README.md

```

---

## 🐳 Docker Compose

### Development Mode

Menjalankan backend, frontend, worker dengan **hot reload** (mount volume ke host)

```bash
make sanctum
```

Akses:

- Frontend → [http://localhost:8084](http://localhost:8084)
- Backend → [http://localhost:7002](http://localhost:7002)
- Rabbitmq → [http://localhost:15674](http://localhost:15674)

## 📜 Makefile Commands

| Command                | Deskripsi                                                                 |
| ---------------------- | ------------------------------------------------------------------------- |
| `make sanctum`         | Pull branch terbaru, install dependency, lalu jalankan container (**development**) |
| `make sanctum-dev`     | Jalankan container saja, tanpa pull / install (pakai saat ada perubahan lokal) |
| `make sanctum-new`     | Sama seperti `make sanctum`, untuk Docker version terbaru (`docker compose`) |
| `make sanctum-new-dev` | Sama seperti `make sanctum-dev`, untuk Docker version terbaru             |

Untuk setup pertama kali, bisa juga jalankan `./setup.sh` (otomatis menjalankan langkah-langkah di "Rekomendasi Workflow" di bawah).

Semua command memakai branch `uat` untuk backend dan frontend secara default (workers selalu `master`). Untuk branch lain, set `GIT_BRANCH`, mis. `GIT_BRANCH=master ./setup.sh` atau `make sanctum-new GIT_BRANCH=master`.

---

## 📦 Dependency Changes

`node_modules` backend dan workers di-install di host lalu di-bind-mount ke container, jadi perubahan dependency tidak perlu rebuild maupun restart seluruh environment. Cukup install di host, lalu restart container yang terdampak saja. Command di bawah melakukan keduanya: memakai Node.js version yang benar, dan hanya me-restart container yang sedang jalan.

Frontend berbeda: binary native Vite (esbuild, rollup) yang di-build di macOS tidak bisa jalan di container Alpine, jadi `node_modules` frontend ada di dalam container dan `npm` dijalankan di sana. Container frontend harus sedang jalan.

| Task                                                                 | Command                                                               |
| -------------------------------------------------------------------- | --------------------------------------------------------------------- |
| Install setelah `package.json` berubah (mis. setelah pull)           | `make deps-backend` / `make deps-workers` / `make deps-frontend`      |
| Tambah atau upgrade library                                          | `make deps-backend ARGS="install lodash"`                             |
| Hapus library                                                        | `make deps-backend ARGS="uninstall lodash"`                           |
| Update `sociolla-core` dan `metric-collector` ke commit terbaru       | `make update-sociolla-core` (backend dan workers)                     |
| Restart saja (setelah menjalankan `npm` sendiri)                     | `make restart-backend` / `make restart-workers` / `make restart-frontend` |
| Hapus volume `node_modules` lama backend/worker-send-email (sekali, setelah update ke versi bind-mount) | `make clean-old-volumes` |

`ARGS` bekerja sama untuk `deps-workers` dan `deps-frontend`. Perubahan backend me-restart `backend` dan `worker-export-data`; workers me-restart `worker-send-email`; frontend me-restart `frontend`. Command ini memakai `docker compose` jika tersedia, kalau tidak `docker-compose`, dan bisa dijalankan dari folder mana saja dengan `make -C <project-root> ...`.

`make clean-old-volumes` menghapus container `backend` dan `worker-send-email` yang masih memakai volume anonim `/app/node_modules` lama, lalu volume-nya. Container dibuat ulang saat stack dijalankan. Volume `node_modules` frontend, data Redis dan RabbitMQ tidak tersentuh. `./setup.sh` juga menjalankan ini otomatis sebelum start.

> Catatan: dependency backend/workers dengan native code harus punya prebuild untuk Linux (musl), karena `node_modules` dari macOS dipakai di container Linux. Contoh: `bcrypt` sudah menyertakan prebuild `linux-*-musl`.

---

## 🛠 Logs & Debugging

Lalu buka [http://localhost:15674](http://localhost:15674)
(default login: `guest` / `guest`).

---

## ✅ Rekomendasi Workflow

1. Install Node.js, NVM (Node Version Manager), Docker dan Git di local. Jalankan cek version ini:

   ```bash
   node -v
   nvm -v
   docker -v
   git -v
   ```

   → Pastikan Node.js, NVM, Docker dan Git sudah terinstall di local

   NVM (Node Version Manager) ini digunakan untuk bisa switch ke Node version yang ingin digunakan

2. Jalankan ini:

   ```bash
   git clone git@github.com:batosayjeycode/jarvis-dockerize.git
   cd jarvis-dockerize
   git checkout feature/sanctum-dockerize
   ```

   → Ini adalah clone repo ini, lalu pindah ke folder clone, kemudian pilih branch "feature/sanctum-dockerize"

3. Jalankan ini:

   ```bash
   git clone git@ssh.bitbucket.org:Sociolla/sanctum-api.git backend-temp
   rsync -av backend-temp/ backend/
   rm -rf backend-temp
   ```

   → Ini adalah clone repo sanctum-api, lalu menimpa isi file yang ada di folder backend

4. Jalankan ini:

   ```bash
   git clone git@ssh.bitbucket.org:Sociolla/sanctum-web.git frontend-temp
   rsync -av frontend-temp/ frontend/
   rm -rf frontend-temp
   ```

   → Ini adalah clone repo sanctum-web, lalu menimpa isi file yang ada di folder frontend

5. Jalankan ini:

   ```bash
   git clone git@ssh.bitbucket.org:Sociolla/workers.git workers-temp
   rsync -av workers-temp/ workers/
   rm -rf workers-temp
   ```

   → Ini adalah clone repo workers, lalu timpa isi file yang ada di folder workers

6. Cek node version dengan menjalankan ini:

   ```bash
   node -v
   ```

   → pastikan menggunakan node versi "**v16.14.2**"

7. Jalankan ini:

   ```bash
   cd backend
   git checkout uat
   ```

   Tidak perlu melakukan "npm install" di local folder backend karena sudah ditambahkan "npm install" pada file "Makefile"

   Lalu Buat file ".env" di folder backend (copy paste dari .env uat), lalu sesuaikan isinya dengan yang ada di file ".env-local"

8. Jalankan ini:

   ```bash
   cd ..
   cd frontend
   git checkout uat
   ```

   Tidak perlu melakukan "npm install" di local folder frontend (karna tidak support untuk copy paste folder node_modules), ini akan dilakukan di dalam Dockerfile di container

   Cek file "config/default.env.js" di folder frontend, lalu sesuaikan isinya dengan yang ada di file "config/default-local.env.js"

   Cek file "config/web.env.js" di folder frontend, lalu sesuaikan isinya dengan yang ada di file "config/web-local.env.js"

   Cek juga di file "package.json", lalu sesuaikan isinya dengan yang ada di file "package-local.json"

   Cek juga di file ".dockerignore", lalu sesuaikan isinya dengan yang ada di file ".dockerignore-local"

   → Jika memakai `./setup.sh`, keempat penyesuaian di atas dilakukan otomatis.

9. Jalankan ini:

   ```bash
   cd workers
   git checkout master
   ```

   Tidak perlu melakukan "npm install" di local folder backend karena sudah ditambahkan "npm install" pada file "Makefile"

   Lalu Buat file ".env" di folder backend (copy paste dari .env uat), lalu sesuaikan isinya dengan yang ada di file ".env-local"

   Cek file "send-email/index.js", pada branch master (prod) kita hanya diberikan access readonly di Mongodb, sehingga proses insert / update pada script untuk Mongodb harus di-comment/di nonaktifkan agar proses send email bisa berjalan dengan baik. Sesuaikan isinya dengan yang ada di file "send-email/index-local-prod.js"

   Noted: Jika melakukan git switch branch di folder backend, jangan lupa service "workers" ini di-restart di Docker ya

10. Jalankan:

```bash
docker pull redis:6
docker pull rabbitmq:3-management
docker pull node:16.14.2-alpine
```

→ Ini dilakukan untuk download image Docker yang digunakan terlebih dahulu. Image ini digunakan di file docker-compose.dev.yml dan Dockerfile

11. Jalankan:

    untuk Docker version lama, menggunakan perintah `docker-compose`. Jalankan ini:

    ```bash
    cd ..
    make sanctum
    ```

    atau untuk Docker version terbaru, menggunakan perintah `docker compose`, bukan `docker-compose`. Jalankan ini:

    ```bash
    cd ..
    make sanctum-new
    ```

    → Pindah ke root folder, kemudian jalankan container

---

⚡ Dengan setup ini:

- Redis & RabbitMQ hanya internal (lebih aman)
- Backend & Frontend bisa auto update dari branch `uat`
- Development & Production environment bisa dipilih dengan mudah

---
