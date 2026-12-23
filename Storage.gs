/**
 * PENYIMPANAN & RIWAYAT PER PENGGUNA
 *
 * Tiap guru punya pengaturan folder sendiri (disimpan di User Properties, tidak dibagi ke guru lain).
 *
 * SYARAT: web app harus di-deploy dengan "Jalankan sebagai: Pengguna yang mengakses aplikasi web"
 * (appsscript.json: "webapp": {"executeAs": "USER_ACCESSING", "access": "ANYONE"}),
 * supaya DriveApp bekerja di Drive milik guru yang sedang memakai aplikasi, bukan milik admin.
 *
 * Pengaturan yang tersedia:
 *   mode "nama"   : folder bernama tertentu di Drive Saya (dibuat otomatis bila belum ada)
 *   mode "tautan" : folder yang sudah ada, lewat tautan/ID (boleh folder bersama; wajib akses Editor)
 *   subfolder     : opsional, memisahkan berkas per jenis dokumen (RPP, Soal, LKPD, Media, dst.)
 *
 * File ini menggantikan getRiwayat() di Code.gs dan moveToFolder_() di Media.gs.
 */

const KEY_STORAGE = 'storage';
const SUBFOLDER_NAMES = ['RPP', 'RPP Konversi', 'Soal', 'LKPD', 'Bahan Ajar', 'Rubrik', 'Media'];
const MIME_HASIL = [
  'application/vnd.google-apps.document',
  'application/vnd.google-apps.presentation',
  'application/vnd.google-apps.form'
];

/* ============ PENGATURAN ============ */

function prefs_() {
  try {
    return JSON.parse(PropertiesService.getUserProperties().getProperty(KEY_STORAGE) || '{}') || {};
  } catch (e) { return {}; }
}

function savePrefs_(p) {
  PropertiesService.getUserProperties().setProperty(KEY_STORAGE, JSON.stringify(p));
}

function cleanName_(v) {
  return String(v || '').replace(/[\\\/:*?"<>|\r\n\t]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
}

function parseFolderId_(v) {
  const s = String(v || '').trim();
  const m = s.match(/\/folders\/([a-zA-Z0-9_-]{10,})/) ||
    s.match(/[?&]id=([a-zA-Z0-9_-]{10,})/) ||
    s.match(/^([a-zA-Z0-9_-]{20,})$/);
  return m ? m[1] : '';
}

/** Folder dasar milik pengguna ini. create=true: buat bila belum ada (mode nama). */
function getBaseFolder_(create) {
  const p = prefs_();
  if (p.folderId) {
    let f = null;
    try {
      f = DriveApp.getFolderById(p.folderId);
      if (f.isTrashed()) f = null;
    } catch (e) { f = null; }
    if (!f) {
      throw new Error('Folder penyimpanan yang dipilih tidak dapat dibuka atau sudah dihapus. ' +
        'Buka "Pengaturan penyimpanan" lalu pilih folder lain.');
    }
    return f;
  }
  const nama = cleanName_(p.folderName) || FOLDER_NAME;
  const root = DriveApp.getRootFolder();
  const it = root.getFoldersByName(nama);
  while (it.hasNext()) {
    const f2 = it.next();
    if (!f2.isTrashed()) return f2;
  }
  return create ? root.createFolder(nama) : null;
}

/** Folder dasar + subfolder jenis dokumen yang dikenal aplikasi. */
function foldersIn_(base) {
  const out = [base];
  const it = base.getFolders();
  while (it.hasNext()) {
    const f = it.next();
    if (SUBFOLDER_NAMES.indexOf(f.getName()) >= 0) out.push(f);
  }
  return out;
}

function subFolder_(base, nama) {
  const it = base.getFoldersByName(nama);
  while (it.hasNext()) {
    const f = it.next();
    if (!f.isTrashed()) return f;
  }
  return base.createFolder(nama);
}

/**
 * Pindahkan berkas hasil ke folder penyimpanan pengguna.
 * sub = nama subfolder bila pengguna mengaktifkan "per jenis" (bawaan 'Media' untuk pemanggil di Media.gs).
 */
function moveToFolder_(fileId, sub) {
  const nama = (sub === undefined) ? 'Media' : sub;
  try {
    const base = getBaseFolder_(true);
    let dest = base;
    if (prefs_().subfolder && nama) dest = subFolder_(base, cleanName_(nama) || 'Lainnya');
    DriveApp.getFileById(fileId).moveTo(dest);
    return true;
  } catch (e) {
    return false;   // berkas tetap ada di Drive Saya; tautannya tetap ditampilkan ke pengguna
  }
}

/** Pastikan pengguna boleh menulis ke folder (Editor/Pemilik). */
function cekTulis_(f) {
  let ak = null;
  try { ak = f.getAccess(Session.getActiveUser()); } catch (e) { return; }   // tidak bisa dicek: lanjutkan
  const P = DriveApp.Permission;
  if ([P.OWNER, P.EDIT, P.ORGANIZER, P.FILE_ORGANIZER].indexOf(ak) < 0) {
    throw new Error('Anda hanya punya akses lihat/komentar pada folder ini. Minta akses Editor, atau pilih folder lain.');
  }
}

function getPengaturan() {
  const p = prefs_();
  let nama = '', url = '', ok = true, pesan = '';
  try {
    const f = getBaseFolder_(false);
    if (f) { nama = f.getName(); url = f.getUrl(); }
  } catch (e) {
    ok = false;
    pesan = String(e.message || e);
  }
  return {
    mode: p.folderId ? 'tautan' : 'nama',
    folderName: p.folderName || '',
    folderLink: p.folderId ? 'https://drive.google.com/drive/folders/' + p.folderId : '',
    subfolder: !!p.subfolder,
    defaultName: FOLDER_NAME,
    aktifNama: nama,
    aktifUrl: url,
    ada: !!nama,
    ok: ok,
    pesan: pesan
  };
}

function simpanPengaturan(s) {
  s = s || {};
  const mode = (s.mode === 'tautan') ? 'tautan' : 'nama';
  const p = { subfolder: !!s.subfolder };
  if (mode === 'tautan') {
    const id = parseFolderId_(s.folderLink);
    if (!id) throw new Error('Tautan atau ID folder tidak dikenali. Buka folder di Google Drive, lalu salin alamatnya (berbentuk .../folders/...).');
    let f;
    try {
      f = DriveApp.getFolderById(id);
      f.getName();
    } catch (e) {
      throw new Error('Folder tidak bisa dibuka. Pastikan tautannya benar dan Anda punya akses Editor.');
    }
    if (f.isTrashed()) throw new Error('Folder itu ada di Sampah. Pilih folder lain.');
    cekTulis_(f);
    p.folderId = id;
    savePrefs_(p);
  } else {
    p.folderName = cleanName_(s.folderName);   // kosong = nama bawaan
    savePrefs_(p);
    getBaseFolder_(true);                      // buat sekarang agar langsung terlihat
  }
  return getPengaturan();
}

function resetPengaturan() {
  PropertiesService.getUserProperties().deleteProperty(KEY_STORAGE);
  return getPengaturan();
}

/* ============ RIWAYAT ============ */

/** Daftar dokumen di folder penyimpanan pengguna (Docs, Slides, Form), terbaru dulu. */
function getRiwayat() {
  let base;
  try {
    base = getBaseFolder_(false);
  } catch (e) {
    return { files: [], folderUrl: '', error: String(e.message || e) };
  }
  if (!base) return { files: [], folderUrl: '' };

  const folders = foldersIn_(base);
  let list = [];

  try {
    if (typeof Drive !== 'undefined') {
      const q = '(' + folders.map(function (f) { return "'" + f.getId() + "' in parents"; }).join(' or ') + ')' +
        ' and trashed=false and (' +
        MIME_HASIL.map(function (m) { return "mimeType='" + m + "'"; }).join(' or ') + ')';
      const res = Drive.Files.list({
        q: q,
        orderBy: 'modifiedTime desc',
        pageSize: 40,
        fields: 'files(id,name,webViewLink,modifiedTime,mimeType)',
        supportsAllDrives: true,
        includeItemsFromAllDrives: true
      });
      list = (res.files || []).map(function (x) {
        return { id: x.id, name: x.name, url: x.webViewLink, updated: new Date(x.modifiedTime).getTime(), mime: x.mimeType };
      });
    }
  } catch (e2) { list = []; }

  if (!list.length) {
    // Cadangan tanpa layanan Drive: DriveApp tidak terurut dari server, jadi baca lebih banyak lalu urutkan
    folders.forEach(function (fo) {
      const it = fo.getFiles();
      while (it.hasNext() && list.length < 500) {
        const f = it.next();
        if (MIME_HASIL.indexOf(f.getMimeType()) < 0) continue;
        list.push({ id: f.getId(), name: f.getName(), url: f.getUrl(), updated: f.getLastUpdated().getTime(), mime: f.getMimeType() });
      }
    });
    list.sort(function (a, b) { return b.updated - a.updated; });
    list = list.slice(0, 40);
  }
  return { files: list, folderUrl: base.getUrl() };
}

/**
 * Hapus dokumen dari riwayat = pindahkan ke Sampah Drive (bisa dipulihkan ±30 hari).
 * Hanya berkas di dalam folder penyimpanan pengguna ini yang boleh dihapus.
 */
function hapusRiwayat(id) {
  id = String(id || '');
  if (!/^[a-zA-Z0-9_-]{10,}$/.test(id)) throw new Error('ID dokumen tidak valid.');
  const base = getBaseFolder_(false);
  if (!base) throw new Error('Folder penyimpanan tidak ditemukan.');

  let file;
  try { file = DriveApp.getFileById(id); } catch (e) { throw new Error('Dokumen tidak ditemukan atau Anda tidak punya akses.'); }
  if (MIME_HASIL.indexOf(file.getMimeType()) < 0) throw new Error('Jenis berkas ini tidak bisa dihapus dari sini.');

  const boleh = foldersIn_(base).map(function (f) { return f.getId(); });
  let didalam = false;
  const ps = file.getParents();
  while (ps.hasNext()) {
    if (boleh.indexOf(ps.next().getId()) >= 0) { didalam = true; break; }
  }
  if (!didalam) throw new Error('Dokumen ini tidak berada di folder penyimpanan Anda, jadi tidak dapat dihapus dari sini.');

  const nama = file.getName();
  try {
    file.setTrashed(true);
  } catch (e3) {
    throw new Error('Tidak dapat menghapus "' + nama + '". Mungkin dokumen ini milik orang lain; hapus langsung dari Google Drive.');
  }
  return { id: id, nama: nama };
}
