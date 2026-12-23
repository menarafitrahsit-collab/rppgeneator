# Generator Perangkat Ajar

Aplikasi web (Google Apps Script + Gemini) untuk menyusun perangkat ajar: Pembelajaran Mendalam terintegrasi TERPADU JSIT dan INTROFLEX.

## Fitur
- RPP / Modul Ajar, lengkap dengan LKPD dan rubrik
- Konversi RPP lama ke format baru
- Soal dan kisi-kisi, LKPD, bahan ajar, rubrik
- Media: Slides, kuis dan refleksi (Google Form), naskah video, dan lainnya
- Hasil tersimpan di Google Drive masing-masing pengguna

## Isi proyek
| File | Fungsi |
|---|---|
| `Code.gs` | Alur utama, Gemini, pembuatan Google Docs |
| `Prompts.gs` | Format dokumen dan prompt |
| `Media.gs` | Slides, Form, media lain |
| `Storage.gs` | Folder penyimpanan dan riwayat |
| `Index.html` | Tampilan web |
| `appsscript.json` | Konfigurasi proyek |

## Cara memasang
1. Buka [script.google.com](https://script.google.com) lalu buat proyek baru.
2. Salin semua file `.gs` dan `Index.html`. Nama file harus sama.
3. Di **Setelan proyek**, tampilkan file manifes `appsscript.json`, lalu ganti isinya.
4. Di **Setelan proyek > Properti skrip**, isi:
   - `GEMINI_API_KEY` (wajib), dibuat di [Google AI Studio](https://aistudio.google.com)
   - `GEMINI_MODEL`, `NAMA_SEKOLAH`, `GEMINI_THINKING` (opsional)
5. Pilih **Deploy > Deployment baru > Aplikasi web**:
   - Jalankan sebagai: **Pengguna yang mengakses aplikasi web**
   - Yang memiliki akses: **Siapa saja yang memiliki akun Google**
6. Setujui izin, lalu bagikan URL yang berakhiran `/exec`.

## Keamanan
Jangan pernah menulis kunci API di dalam kode atau mengunggahnya ke GitHub. Simpan hanya di Properti skrip.

## Catatan
Hasil AI adalah draf. Periksa isi, perhitungan, dan dalil sebelum dipakai.
