/**
 * MEDIA PEMBELAJARAN (berbasis katalog pilihan)
 *
 * Setiap pilihan menghasilkan file sungguhan:
 *   Google Slides (PPT, infografis), Google Form (kuis, refleksi), atau Google Docs (naskah, kartu, dll).
 * Video tidak bisa dibuat Apps Script; yang dibuat adalah naskah + storyboard untuk Google Vids/Canva/CapCut.
 *
 * MENAMBAH PILIHAN BARU: cukup tambah satu entri di MEDIA_TYPES di bawah
 * (dan satu fungsi prompt). Tampilan pilihan di formulir ikut bertambah otomatis.
 *   cat: 'slides' | 'kuis' | 'infografis' | 'refleksi' | 'doc'
 *   Untuk cat 'doc': keluaran Gemini memakai skema "sections" biasa, dirender oleh buildDoc_().
 *
 * Butuh izin Google Slides dan Google Forms (otorisasi ulang saat deploy versi baru).
 */

const MEDIA_MAKS = 6; // batas hasil sekali buat (batas waktu Apps Script 6 menit)

const MEDIA_TYPES = {
  ppt: {
    label: 'PPT / Slide', desc: 'Google Slides 14–16 slide: rumus, diagram, ayat, contoh soal',
    cat: 'slides', short: 'Slide', noSchema: true, on: true, prompt: promptSlides_
  },
  kuis: {
    label: 'Kuis interaktif', desc: 'Google Form, dinilai otomatis + pembahasan',
    cat: 'kuis', short: 'Kuis', noSchema: true, on: true, prompt: promptKuis_
  },
  video: {
    label: 'Naskah & storyboard video', desc: 'Siap dipakai di Google Vids / Canva / CapCut',
    cat: 'doc', short: 'Naskah Video', docTitle: 'NASKAH & STORYBOARD VIDEO PEMBELAJARAN', on: true, prompt: promptVideo_
  },
  infografis: {
    label: 'Infografis / poster', desc: '1 slide berisi kartu-kartu ringkas',
    cat: 'infografis', short: 'Infografis', noSchema: true, prompt: promptInfografis_
  },
  kartu: {
    label: 'Kartu belajar (flashcard)', desc: 'Tabel istilah-jawaban, siap cetak & gunting',
    cat: 'doc', short: 'Kartu Belajar', docTitle: 'KARTU BELAJAR (FLASHCARD)', prompt: promptKartu_
  },
  game: {
    label: 'Permainan edukatif', desc: 'Aturan, alat, tantangan, dan penilaian',
    cat: 'doc', short: 'Permainan', docTitle: 'PERMAINAN EDUKATIF KELAS', prompt: promptGame_
  },
  diskusi: {
    label: 'Poling & diskusi', desc: 'Pertanyaan untuk Mentimeter / Padlet / Classroom',
    cat: 'doc', short: 'Poling Diskusi', docTitle: 'BANK PERTANYAAN POLING & DISKUSI', prompt: promptDiskusi_
  },
  refleksi: {
    label: 'Formulir refleksi siswa', desc: 'Google Form: pemahaman + refleksi duniawi & ukhrawi',
    cat: 'refleksi', short: 'Refleksi', noSchema: true, prompt: promptRefleksi_
  },
  handout: {
    label: 'Handout ringkasan 1 halaman', desc: 'Ringkasan materi padat untuk dibagikan',
    cat: 'doc', short: 'Handout', docTitle: 'HANDOUT RINGKASAN MATERI', prompt: promptHandout_
  }
};

/** Daftar pilihan untuk formulir (dikirim lewat getInitData). */
function mediaList_() {
  return Object.keys(MEDIA_TYPES).map(function (id) {
    const m = MEDIA_TYPES[id];
    return { id: id, label: m.label, desc: m.desc, on: !!m.on };
  });
}

function generateMedia_(f) {
  const pilih = String(f.media || '').split(',').map(function (x) { return x.trim(); });
  const keys = Object.keys(MEDIA_TYPES).filter(function (k) { return pilih.indexOf(k) >= 0; });
  if (!keys.length) throw new Error('Pilih minimal satu hasil media.');
  if (keys.length > MEDIA_MAKS) throw new Error('Pilih maksimal ' + MEDIA_MAKS + ' hasil sekali buat agar proses tidak kehabisan waktu.');

  // Satu permintaan Gemini per hasil, dikirim paralel
  const items = keys.map(function (k) {
    const m = MEDIA_TYPES[k];
    const it = { prompt: m.prompt(f) };
    if (m.noSchema) it.noSchema = true;
    return it;
  });
  const hasil = callGeminiMany_(items);

  const stamp = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm');
  const base = (f.mapel + ' - ' + f.topik).slice(0, 70) + ' (' + stamp + ')';
  const links = [];
  const gagal = [];

  keys.forEach(function (k, i) {
    const m = MEDIA_TYPES[k];
    const nama = 'Media - ' + m.short + ' - ' + base;
    try {
      if (m.cat === 'slides') {
        links.push({ label: 'Buka ' + m.short, url: buildSlides_(f, hasil[i], nama).url });
      } else if (m.cat === 'infografis') {
        links.push({ label: 'Buka ' + m.short, url: buildInfografis_(f, hasil[i], nama).url });
      } else if (m.cat === 'kuis') {
        const r = buildKuis_(f, hasil[i], nama);
        links.push({ label: 'Buka Kuis (edit)', url: r.editUrl });
        links.push({ label: 'Tautan kuis untuk siswa', url: r.studentUrl });
      } else if (m.cat === 'refleksi') {
        const r = buildRefleksi_(f, hasil[i], nama);
        links.push({ label: 'Buka Refleksi (edit)', url: r.editUrl });
        links.push({ label: 'Tautan refleksi untuk siswa', url: r.studentUrl });
      } else {
        const t = { short: 'Media - ' + m.short, docTitle: m.docTitle, signature: false, subtitle: subtitleUmum_ };
        links.push({ label: 'Buka ' + m.short, url: buildDoc_(t, f, hasil[i].sections || []).url });
      }
    } catch (e) {
      gagal.push(m.label + ' (' + String(e.message || e).slice(0, 120) + ')');
    }
  });

  if (!links.length) throw new Error('Tidak ada media yang berhasil dibuat: ' + gagal.join('; '));
  return {
    url: links[0].url, name: f.topik, links: links,
    catatan: gagal.length ? 'Belum berhasil dibuat, ulangi untuk bagian ini saja: ' + gagal.join('; ') : ''
  };
}

/* ============ PROMPT ============ */

const JSON_NOTE_ = 'Teks polos tanpa markdown. Pangkat ditulis dengan tanda ^.\n';

function promptSlides_(f) {
  return ctx_(f) + '\n' +
    'TUGAS: Susun isi SLIDE PRESENTASI MATERI AJAR yang layak ditayangkan di depan kelas. Isinya adalah MATERI PELAJARAN itu sendiri, BUKAN rencana pembelajaran atau RPP. ' +
    'DILARANG memakai istilah sintaks atau tahapan RPP pada judul maupun poin: TERPADU, Telaah, Eksplorasi, Rumuskan, Presentasikan, Aplikasikan, Duniawi, Ukhrawi, INTROFLEX, Mindful, Meaningful, Joyful, 8DPL, Tahap 1/2/3. ' +
    'Judul slide adalah nama konsep yang dijelaskan dan harus sesuai isinya.\n' +
    'CAKUPAN: bahas topik secara lengkap sesuai tingkat kelas/fase: semua subtopik baku yang lazim diajarkan (definisi yang tepat secara ilmiah, rumus utama beserta arti simbol dan satuannya, hukum atau prinsip, contoh, penerapan). ' +
    'Jangan melewatkan subtopik inti (contoh untuk momentum kelas XI: impuls, hubungan impuls dan momentum, hukum kekekalan momentum, jenis tumbukan). Jangan ada slide pengisi atau pengulangan.\n' +
    'URUTAN (14 sampai 16 slide): tujuan belajar (sudut pandang siswa); pemantik (poin pertama berupa pertanyaan nyata dari konteks lokal); 5 sampai 7 slide materi inti dari dasar ke lanjut; ' +
    'minimal 1 slide diagram atau ilustrasi; slide rumus untuk setiap rumus utama bila mata pelajarannya berhitung; slide tabel atau bandingkan bila ada pembedaan konsep; ' +
    '1 sampai 2 slide ayat Al-Quran bila benar-benar relevan; 2 slide contoh soal; 1 slide latihan berisi 3 soal nyata; 1 slide rangkuman yang akurat.\n' +
    'TIPE SLIDE (isi field "tipe" dan field yang sesuai):\n' +
    '- "isi": judul, poin (3 sampai 5 kalimat lengkap, maksimal 18 kata per poin), sorotan (opsional, satu kalimat kunci).\n' +
    '- "rumus": judul, rumus [{"nama":"...","rumus":"..."}] (1 sampai 3 rumus), simbol ["p = momentum (kg m/s)", ...] (arti tiap simbol beserta satuan).\n' +
    '- "diagram": judul, diagram, keterangan. diagram berbentuk {"jenis":"alur","langkah":[{"judul":"...","isi":"..."}]} (3 sampai 5 langkah) ' +
    'atau {"jenis":"ilustrasi","baris":[{"judul":"Sebelum tumbukan","objek":[{"label":"Mobil A","info":"m = 1000 kg\\nv = 20 m/s","arah":"kanan","bentuk":"kotak"}]}]} ' +
    '(1 sampai 2 baris, 2 sampai 4 objek per baris, arah: kanan, kiri, atau diam; bentuk: kotak atau bulat). Pakai ilustrasi untuk gerak, gaya, benda, dan peristiwa; pakai alur untuk proses.\n' +
    '- "bandingkan": judul, kiri {"judul":"...","poin":["..."]}, kanan {"judul":"...","poin":["..."]} (2 sampai 4 poin tiap sisi).\n' +
    '- "tabel": judul, tabel {"header":["..."],"baris":[["..."]]} (maksimal 5 kolom dan 6 baris).\n' +
    '- "contoh": judul yang sesuai soal, soal, langkah ["Diketahui: ...","Ditanya: ...","Jawab: ...","Jadi, ..."]. Angka dan satuan wajar, hitungan HARUS benar dan diperiksa ulang.\n' +
    '- "ayat": judul, ayat {"surah":nomor,"ayat":nomor,"nama":"nama surah","kaitan":"1 sampai 2 kalimat yang menghubungkan makna ayat dengan materi"}. ' +
    'Tulis HANYA nomor surah dan nomor ayat; jangan menulis teks Arab atau terjemahan karena akan diambil otomatis dari sumber resmi. ' +
    'Pilih ayat yang nomornya Anda yakini benar dan maknanya jelas berkaitan dengan materi; bila tidak ada, jangan membuat slide ayat.\n' +
    'Semua tipe boleh memuat "visual" (ide gambar atau foto yang cocok disertai kata kunci pencarian) dan "catatan" (2 sampai 3 kalimat cara guru menjelaskan; kegiatan kelas hanya boleh di sini).\n' +
    'Slide latihan memakai tipe "isi" dengan poin bernomor ("1. ...") berisi 3 soal nyata lengkap dengan data, dan kunci jawabannya di "catatan".\n' +
    'ATURAN TEKS: teks polos tanpa markdown. Tulis perkalian dengan ×, pangkat dengan ^ (m^2, 10^-6), dan indeks bawah dengan _ (m_1, v_2, E_k). ' +
    'Jangan mengarang data atau fakta; jangan menyalin kalimat perintah guru ke dalam slide.\n' +
    'FORMAT KELUARAN (wajib): JSON valid tanpa markdown, bentuk {"slides":[{"tipe":"isi","judul":"...","poin":["..."],"visual":"...","catatan":"..."}]}';
}

function promptKuis_(f) {
  const n = f.jumlahKuis;
  return ctx_(f) + '\n' +
    'TUGAS: Susun KUIS INTERAKTIF ' + n + ' soal pilihan ganda (4 opsi) untuk menguji pemahaman topik ini setelah pembelajaran. ' +
    'Campurkan tingkat kesulitan (mudah, sedang, beberapa soal bernalar). Opsi pengecoh harus masuk akal; panjang opsi seimbang; ' +
    'posisi kunci jawaban tersebar merata di antara 4 opsi. Angka dan satuan harus masuk akal secara fisis. ' +
    'Beri pembahasan singkat (1 sampai 2 kalimat) untuk setiap soal. ' + JSON_NOTE_ +
    'FORMAT KELUARAN (wajib): JSON valid tanpa markdown, bentuk:\n' +
    '{"soal":[{"pertanyaan":"...","opsi":["...","...","...","..."],"kunci":0,"pembahasan":"..."}]}\n' +
    '"kunci" adalah nomor urut opsi yang benar, dimulai dari 0.';
}

function promptVideo_(f) {
  return ctx_(f) + '\n' + '\n' +
    'TUGAS: Susun NASKAH DAN STORYBOARD VIDEO pembuka/pemantik berdurasi 3 sampai 4 menit untuk topik ini. Section berurutan: ' +
    '"Ringkasan Video" (tujuan, sasaran penonton, gaya video, dan saran sarana gratis: Google Vids, Canva, CapCut; paragraph + bullets), ' +
    '"Storyboard & Naskah" (table dengan headers ["Menit","Visual","Narasi"], 8 sampai 12 baris; narasi ditulis utuh dan siap dibaca, ' +
    'visual berupa deskripsi gambar/animasi/rekaman yang konkret dan terkait konteks lokal), ' +
    '"Kata Kunci Pencarian Gambar & Klip" (bullets), dan "Daftar Persiapan Guru" (bullets).';
}

function promptInfografis_(f) {
  return ctx_(f) + '\n' +
    'TUGAS: Susun isi INFOGRAFIS satu halaman tentang topik ini: judul menarik, 4 atau 6 kartu informasi yang saling melengkapi ' +
    '(konsep kunci, rumus/ciri penting, contoh konteks lokal, fakta menarik yang benar, nilai duniawi & ukhrawi, dan sebagainya), ' +
    'serta satu pesan kunci di bagian bawah. Judul kartu maksimal 5 kata; isi kartu maksimal 28 kata; pesan kunci maksimal 20 kata. ' +
    JSON_NOTE_ +
    'FORMAT KELUARAN (wajib): JSON valid tanpa markdown, bentuk:\n' +
    '{"judul":"...","kartu":[{"judul":"...","isi":"..."}],"pesan":"..."}';
}

function promptKartu_(f) {
  return ctx_(f) + '\n' +
    'TUGAS: Susun KARTU BELAJAR (flashcard) untuk topik ini. Section berurutan: ' +
    '"Kartu Istilah & Konsep" (table headers ["No","Sisi Depan (istilah/pertanyaan)","Sisi Belakang (jawaban/penjelasan singkat)"], 18 sampai 24 baris; ' +
    'campur definisi, contoh, dan pertanyaan penalaran; jawaban maksimal 25 kata), ' +
    'dan "Cara Memakai Kartu" (bullets: cetak, gunting, dan 3 cara bermain seperti berpasangan, kuis cepat, atau tebak istilah).';
}

function promptGame_(f) {
  return ctx_(f) + '\n' + '\n' +
    'TUGAS: Rancang satu PERMAINAN EDUKATIF kelas yang menguatkan pemahaman topik ini dan tidak memerlukan alat mahal. Section berurutan: ' +
    '"Ringkasan Permainan" (nama permainan, tujuan pembelajaran, durasi, jumlah pemain/kelompok; paragraph + bullets), ' +
    '"Alat & Bahan" (bullets), "Aturan & Langkah Bermain" (numbered), ' +
    '"Bank Tantangan" (table headers ["No","Tantangan / Pertanyaan","Jawaban / Kunci","Poin"], 12 sampai 16 baris), ' +
    '"Penilaian & Variasi" (bullets, termasuk versi lebih mudah dan lebih sulit), dan "Refleksi Penutup" (bullets pertanyaan refleksi duniawi & ukhrawi).';
}

function promptDiskusi_(f) {
  return ctx_(f) + '\n' +
    'TUGAS: Susun BANK PERTANYAAN POLING DAN DISKUSI untuk dipakai di Mentimeter, Padlet, atau Google Classroom. Section berurutan: ' +
    '"Poling Pilihan Ganda" (table headers ["No","Pertanyaan","Opsi A | B | C | D","Jawaban yang diharapkan"], 5 baris), ' +
    '"Word Cloud / Jawaban Singkat" (numbered, 3 pertanyaan), ' +
    '"Skala & Peringkat" (numbered, 2 pertanyaan beserta label skala), ' +
    '"Pertanyaan Diskusi Terbuka" (numbered, 5 pertanyaan bernalar kritis yang dikaitkan dengan konteks lokal), ' +
    'dan "Panduan Singkat Pemakaian" (bullets cara memasukkan pertanyaan ke Mentimeter, Padlet, dan Classroom).';
}

function promptHandout_(f) {
  return ctx_(f) + '\n' +
    'TUGAS: Susun HANDOUT RINGKASAN MATERI yang muat satu halaman A4 untuk dibagikan ke siswa. Section berurutan: ' +
    '"Konsep Kunci" (bullets, 5 sampai 7 butir), "Rumus / Ciri Penting" (table, headers sesuai isi; hilangkan bila tidak relevan), ' +
    '"Contoh Singkat" (1 contoh lengkap dengan penyelesaian), "Kaitan Konteks Lokal & Nilai Duniawi-Ukhrawi" (paragraph singkat), ' +
    'dan "Cek Pemahaman" (numbered, 3 pertanyaan). Padat dan ringkas; jangan memakai paragraf panjang.';
}

function promptRefleksi_(f) {
  return ctx_(f) + '\n' +
    'TUGAS: Susun FORMULIR REFLEKSI SISWA untuk akhir pembelajaran topik ini, terdiri dari 8 sampai 10 pertanyaan: ' +
    '3 skala 1-5 tentang tingkat pemahaman konsep utama, 2 pilihan (misalnya bagian paling sulit atau cara belajar yang paling membantu), ' +
    '3 esai singkat (apa yang dipelajari, manfaatnya dalam kehidupan di lingkungan sekitar, dan refleksi duniawi & ukhrawi berupa komitmen kecil), ' +
    'serta 1 esai untuk saran bagi guru. Bahasa ramah, sesuai usia siswa. ' + JSON_NOTE_ +
    'FORMAT KELUARAN (wajib): JSON valid tanpa markdown, bentuk:\n' +
    '{"pertanyaan":[{"tipe":"skala","teks":"..."},{"tipe":"pilihan","teks":"...","opsi":["...","..."]},{"tipe":"esai","teks":"..."}]}\n' +
    '"tipe" hanya salah satu dari: skala, pilihan, esai.';
}

/* ============ GOOGLE SLIDES: PPT ============ */

const SL = { W: 720, H: 405, M: 28 };

function arr_(x) { return (Array.isArray(x) ? x : []).map(s_).filter(Boolean); }

function judulKapital_(t) {
  return String(t || '').replace(/(^|\s)([a-z])/g, function (m, a, b) { return a + b.toUpperCase(); });
}

/** Pisahkan penanda ^ (pangkat) dan _ (indeks bawah) dari teks; kembalikan teks bersih + rentang formatnya. */
function mathRuns_(raw) {
  const re = /([\^_])(-?[0-9A-Za-z]+)/g;
  const runs = [];
  let out = '', last = 0, m;
  while ((m = re.exec(raw)) !== null) {
    out += raw.slice(last, m.index);
    runs.push({ start: out.length, end: out.length + m[2].length, sup: m[1] === '^' });
    out += m[2];
    last = re.lastIndex;
  }
  out += raw.slice(last);
  return { text: out, runs: runs };
}

/** Isi teks pada bentuk/kotak teks/sel tabel lengkap dengan gaya, pangkat, dan indeks bawah. */
function put_(el, raw, o) {
  o = o || {};
  const r = mathRuns_(s_(raw));
  const tr = el.getText();
  if (!r.text) { tr.setText(' '); return; }
  tr.setText(r.text);
  tr.getTextStyle().setFontFamily(o.font || 'Arial').setFontSize(o.size || 16)
    .setForegroundColor(o.color || '#1F2937').setBold(!!o.bold).setItalic(!!o.italic);
  if (o.align) { try { tr.getParagraphStyle().setParagraphAlignment(o.align); } catch (e) { /* abaikan */ } }
  if (o.labels) { // tebalkan label sebelum tanda ":" pada tiap baris
    let pos = 0;
    r.text.split('\n').forEach(function (ln) {
      const mm = ln.match(/^([^:\n]{2,16}):\s/);
      if (mm) tr.getRange(pos, pos + mm[1].length + 1).getTextStyle().setBold(true).setForegroundColor(WARNA.utama);
      pos += ln.length + 1;
    });
  }
  r.runs.forEach(function (x) {
    tr.getRange(x.start, x.end).getTextStyle().setBaselineOffset(
      x.sup ? SlidesApp.TextBaselineOffset.SUPERSCRIPT : SlidesApp.TextBaselineOffset.SUBSCRIPT);
  });
}

function bullets_(el) {
  try { el.getText().getListStyle().applyListPreset(SlidesApp.ListPreset.DISC_CIRCLE_SQUARE); } catch (e) { /* abaikan */ }
  try { el.getText().getParagraphStyle().setSpaceBelow(6); } catch (e2) { /* abaikan */ }
}

function rect_(sl, x, y, w, h, fill, o) {
  o = o || {};
  const sh = sl.insertShape(o.type || SlidesApp.ShapeType.RECTANGLE, x, y, w, h);
  sh.getFill().setSolidFill(fill);
  if (o.line) { sh.getBorder().getLineFill().setSolidFill(o.line); sh.getBorder().setWeight(1); } else { sh.getBorder().setTransparent(); }
  return sh;
}

function tbox_(sl, x, y, w, h) { return sl.insertTextBox(' ', x, y, w, h); }

function mid_(el) { try { el.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE); } catch (e) { /* abaikan */ } }

const CTR_ = function () { return SlidesApp.ParagraphAlignment.CENTER; };

function header_(sl, judul, no, f) {
  rect_(sl, 0, 0, SL.W, 62, WARNA.utama);
  rect_(sl, 0, 62, SL.W, 4, WARNA.emas);
  const t = tbox_(sl, SL.M, 6, SL.W - 2 * SL.M, 50);
  put_(t, judul, { size: judul.length > 44 ? 21 : 26, bold: true, color: '#FFFFFF' });
  mid_(t);
  const ft = tbox_(sl, SL.M, 383, 520, 18);
  put_(ft, [f.mapel, f.topik].filter(Boolean).join(' • '), { size: 9, color: '#6B7280' });
  const nm = tbox_(sl, SL.W - 80, 383, 52, 18);
  put_(nm, String(no), { size: 9, color: '#6B7280', align: SlidesApp.ParagraphAlignment.END });
}

function sorotan_(sl, txt) {
  const bx = rect_(sl, SL.M, 322, SL.W - 2 * SL.M, 50, WARNA.krem, { type: SlidesApp.ShapeType.ROUND_RECTANGLE, line: WARNA.emas });
  put_(bx, txt, { size: 14, bold: true, color: WARNA.emasTua, align: CTR_() });
  mid_(bx);
}

function slCover_(sl, f) {
  sl.getPageElements().forEach(function (e) { try { e.remove(); } catch (x) { /* abaikan */ } });
  sl.getBackground().setSolidFill(WARNA.utama);
  rect_(sl, 0, 0, 14, SL.H, WARNA.emas);
  const tag = tbox_(sl, 48, 56, 400, 20);
  put_(tag, 'MEDIA PEMBELAJARAN', { size: 12, bold: true, color: WARNA.emas });
  rect_(sl, 48, 150, 90, 5, WARNA.emas);
  const t = tbox_(sl, 48, 162, SL.W - 96, 110);
  put_(t, judulKapital_(f.topik), { size: 40, bold: true, color: '#FFFFFF' });
  const sub = [f.mapel, f.kelas].filter(Boolean).join('  •  ') +
    (f.sekolah ? '\n' + f.sekolah : '') + (f.guru ? '\n' + f.guru : '');
  const st = tbox_(sl, 48, 284, SL.W - 96, 80);
  put_(st, sub, { size: 16, color: '#E8F0EA' });
}

function slIsi_(sl, sd) {
  const poin = arr_(sd.poin).slice(0, 6);
  const sor = s_(sd.sorotan);
  const total = poin.join(' ').length;
  const b = tbox_(sl, SL.M, 82, SL.W - 2 * SL.M, sor ? 232 : 286);
  put_(b, poin.join('\n'), { size: total > 330 ? 16 : total > 240 ? 18 : 20, labels: true });
  bullets_(b);
  if (sor) sorotan_(sl, sor);
}

function slRumus_(sl, sd) {
  const rs = (Array.isArray(sd.rumus) ? sd.rumus : []).filter(function (r) { return r && r.rumus; }).slice(0, 3);
  if (!rs.length) return slIsi_(sl, sd);
  const ch = rs.length === 1 ? 92 : rs.length === 2 ? 76 : 62;
  let y = 80;
  rs.forEach(function (r) {
    const c = rect_(sl, SL.M + 40, y, SL.W - 2 * SL.M - 80, ch, WARNA.muda, { type: SlidesApp.ShapeType.ROUND_RECTANGLE, line: WARNA.garis });
    const fr = s_(r.rumus);
    put_(c, fr, { size: fr.length > 44 ? 22 : 30, bold: true, color: WARNA.utama, align: CTR_() });
    mid_(c);
    if (r.nama) {
      const nm = tbox_(sl, SL.M + 52, y + 3, 400, 18);
      put_(nm, r.nama, { size: 11, italic: true, color: '#6B7280' });
    }
    y += ch + 8;
  });
  const sim = arr_(sd.simbol).slice(0, 7);
  if (sim.length) {
    const b = tbox_(sl, SL.M + 40, y + 4, SL.W - 2 * SL.M - 80, 372 - y - 4);
    put_(b, sim.join('\n'), { size: sim.length > 5 ? 13 : 15 });
    bullets_(b);
  }
}

function ayatOk_(a) {
  if (!a) return false;
  const s = parseInt(a.surah, 10), n = parseInt(a.ayat, 10);
  return s >= 1 && s <= 114 && n >= 1 && n <= 286;
}

/** Ambil teks Arab + terjemahan Indonesia dari sumber Al-Quran digital, berdasarkan nomor surah dan ayat. */
function ambilAyat_(surah, ayat) {
  try {
    const url = 'https://api.alquran.cloud/v1/ayah/' + parseInt(surah, 10) + ':' + parseInt(ayat, 10) +
      '/editions/quran-uthmani,id.indonesian';
    const r = UrlFetchApp.fetch(url, { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) return null;
    const d = JSON.parse(r.getContentText()).data;
    const out = { arab: '', arti: '', nama: '' };
    (d || []).forEach(function (e) {
      if (!e || !e.edition) return;
      if (e.edition.identifier === 'quran-uthmani') { out.arab = e.text; if (e.surah) out.nama = e.surah.englishName; }
      if (e.edition.identifier === 'id.indonesian') out.arti = e.text;
    });
    return out.arab ? out : null;
  } catch (e) { return null; }
}

function slAyat_(sl, sd) {
  const a = sd.ayat || {};
  const d = ambilAyat_(a.surah, a.ayat);
  const nama = (d && d.nama) || s_(a.nama) || 'Surah';
  const ref = 'QS. ' + nama + ' (' + parseInt(a.surah, 10) + '): ' + parseInt(a.ayat, 10);
  const W = SL.W - 2 * SL.M;
  rect_(sl, SL.M, 80, W, 196, WARNA.muda, { type: SlidesApp.ShapeType.ROUND_RECTANGLE, line: WARNA.garis });
  if (d) {
    const ar = tbox_(sl, SL.M + 16, 86, W - 32, 100);
    const n = d.arab.length;
    put_(ar, d.arab, { size: n > 220 ? 17 : n > 130 ? 21 : 26, font: 'Amiri', color: WARNA.utama, align: SlidesApp.ParagraphAlignment.END });
    try { ar.getText().getParagraphStyle().setTextDirection(SlidesApp.TextDirection.RIGHT_TO_LEFT); } catch (e) { /* abaikan */ }
    mid_(ar);
    const tj = tbox_(sl, SL.M + 16, 188, W - 32, 62);
    const m = d.arti.length;
    put_(tj, '“' + d.arti + '”', { size: m > 300 ? 11 : m > 200 ? 12 : 14, italic: true, align: CTR_() });
    mid_(tj);
  } else {
    const nt = tbox_(sl, SL.M + 16, 100, W - 32, 120);
    put_(nt, '(Teks ayat belum berhasil diambil otomatis. Tuliskan atau tempelkan dari mushaf atau Al-Quran digital.)',
      { size: 15, italic: true, color: '#6B7280', align: CTR_() });
    mid_(nt);
  }
  const rf = tbox_(sl, SL.M + 16, 250, W - 32, 22);
  put_(rf, ref, { size: 13, bold: true, color: WARNA.utama, align: CTR_() });
  const kt = rect_(sl, SL.M, 288, W, 84, WARNA.krem, { type: SlidesApp.ShapeType.ROUND_RECTANGLE, line: WARNA.emas });
  put_(kt, 'Kaitan: ' + s_(a.kaitan), { size: 14, labels: true });
  mid_(kt);
}

function slDiagram_(sl, sd) {
  const d = sd.diagram || {};
  let ok = false;
  if (d.jenis === 'ilustrasi') ok = ilustrasi_(sl, d);
  else ok = alur_(sl, d);
  if (!ok) return slIsi_(sl, sd);
  const ket = s_(sd.keterangan);
  if (ket) {
    const k = tbox_(sl, SL.M, 342, SL.W - 2 * SL.M, 32);
    put_(k, ket, { size: 13, italic: true, color: '#4B5563', align: CTR_() });
    mid_(k);
  }
}

function alur_(sl, d) {
  const st = (Array.isArray(d.langkah) ? d.langkah : []).slice(0, 5);
  const n = st.length;
  if (n < 2) return false;
  const gap = 34, w = (SL.W - 2 * SL.M - (n - 1) * gap) / n, y = 100, h = 200;
  st.forEach(function (x, i) {
    const left = SL.M + i * (w + gap);
    const bx = rect_(sl, left, y, w, h, i % 2 ? WARNA.krem : WARNA.muda, { type: SlidesApp.ShapeType.ROUND_RECTANGLE, line: WARNA.garis });
    const jd = s_(x.judul);
    put_(bx, jd + '\n' + s_(x.isi), { size: n >= 4 ? 12 : 14, align: CTR_() });
    if (jd) { try { bx.getText().getRange(0, jd.length).getTextStyle().setBold(true).setForegroundColor(WARNA.utama); } catch (e) { /* abaikan */ } }
    mid_(bx);
    if (i < n - 1) rect_(sl, left + w + 4, y + h / 2 - 12, gap - 8, 24, WARNA.emas, { type: SlidesApp.ShapeType.RIGHT_ARROW });
  });
  return true;
}

function ilustrasi_(sl, d) {
  const rows = (Array.isArray(d.baris) ? d.baris : []).filter(function (r) { return r && Array.isArray(r.objek) && r.objek.length; }).slice(0, 2);
  if (!rows.length) return false;
  const single = rows.length === 1;
  const rh = single ? 250 : 124;
  const cols = [WARNA.utama, WARNA.sedang, WARNA.emasTua, '#1D4ED8'];
  rows.forEach(function (rw, ri) {
    const y0 = 80 + ri * (rh + 8);
    const lab = tbox_(sl, SL.M, y0, 400, 20);
    put_(lab, rw.judul, { size: 13, bold: true, color: WARNA.utama });
    const ob = rw.objek.slice(0, 4);
    const slot = (SL.W - 2 * SL.M) / ob.length;
    const aY = y0 + (single ? 50 : 26), oY = y0 + (single ? 90 : 52), oH = single ? 80 : 44;
    ob.forEach(function (o, i) {
      const cx = SL.M + slot * i + slot / 2;
      const bw = Math.min(130, slot - 24);
      const arah = s_(o.arah).toLowerCase();
      if (arah === 'kanan' || arah === 'kiri') {
        const aw = bw * 0.9;
        rect_(sl, cx - aw / 2, aY, aw, 24, WARNA.emas,
          { type: arah === 'kanan' ? SlidesApp.ShapeType.RIGHT_ARROW : SlidesApp.ShapeType.LEFT_ARROW });
      }
      const bulat = s_(o.bentuk).toLowerCase() === 'bulat';
      const sh = rect_(sl, cx - bw / 2, oY, bw, oH, cols[i % cols.length],
        { type: bulat ? SlidesApp.ShapeType.ELLIPSE : SlidesApp.ShapeType.ROUND_RECTANGLE });
      put_(sh, o.label, { size: 13, bold: true, color: '#FFFFFF', align: CTR_() });
      mid_(sh);
      const inf = tbox_(sl, cx - slot / 2 + 6, oY + oH + 4, slot - 12, single ? 44 : 32);
      put_(inf, arah === 'diam' && !o.info ? 'diam' : o.info, { size: 12, align: CTR_() });
    });
  });
  return true;
}

function slBanding_(sl, sd) {
  const sisi = [sd.kiri, sd.kanan];
  if (!sisi[0] || !sisi[1]) return slIsi_(sl, sd);
  const w = (SL.W - 2 * SL.M - 16) / 2;
  sisi.forEach(function (c, i) {
    const x = SL.M + i * (w + 16);
    const hd = rect_(sl, x, 82, w, 36, i ? WARNA.emasTua : WARNA.sedang, { type: SlidesApp.ShapeType.ROUND_RECTANGLE });
    put_(hd, c.judul, { size: 15, bold: true, color: '#FFFFFF', align: CTR_() });
    mid_(hd);
    const bd = rect_(sl, x, 122, w, 244, i ? WARNA.krem : WARNA.muda, { type: SlidesApp.ShapeType.ROUND_RECTANGLE, line: WARNA.garis });
    const p = arr_(c.poin).slice(0, 5);
    put_(bd, p.join('\n'), { size: p.join('').length > 220 ? 14 : 16, labels: true });
    bullets_(bd);
  });
}

function slTabel_(sl, sd) {
  const t = sd.tabel || {};
  const hd = arr_(t.header).slice(0, 5);
  const rows = (Array.isArray(t.baris) ? t.baris : []).slice(0, 6);
  if (!hd.length || !rows.length) return slIsi_(sl, sd);
  const tb = sl.insertTable(rows.length + 1, hd.length, SL.M, 86, SL.W - 2 * SL.M, Math.min(280, 40 * (rows.length + 1)));
  hd.forEach(function (h, c) {
    const cell = tb.getCell(0, c);
    cell.getFill().setSolidFill(WARNA.utama);
    put_(cell, h, { size: 14, bold: true, color: '#FFFFFF', align: CTR_() });
  });
  rows.forEach(function (rw, r) {
    const cells = Array.isArray(rw) ? rw : [];
    hd.forEach(function (h, c) {
      const cell = tb.getCell(r + 1, c);
      cell.getFill().setSolidFill(r % 2 ? WARNA.zebra : '#FFFFFF');
      put_(cell, cells[c], { size: 13 });
    });
  });
}

function slContoh_(sl, sd) {
  const so = s_(sd.soal);
  const bx = rect_(sl, SL.M, 80, SL.W - 2 * SL.M, 74, WARNA.krem, { type: SlidesApp.ShapeType.ROUND_RECTANGLE, line: WARNA.emas });
  put_(bx, so, { size: so.length > 180 ? 13 : 15 });
  mid_(bx);
  const lg = arr_(sd.langkah).slice(0, 7);
  const b = tbox_(sl, SL.M, 164, SL.W - 2 * SL.M, 206);
  put_(b, lg.join('\n'), { size: lg.join('').length > 380 ? 14 : 16, labels: true });
  try { b.getText().getParagraphStyle().setSpaceBelow(6); } catch (e) { /* abaikan */ }
}

function buildSlides_(f, data, name) {
  const slides = (data && Array.isArray(data.slides)) ? data.slides : [];
  if (!slides.length) throw new Error('AI tidak menghasilkan isi slide.');

  const pres = SlidesApp.create(name);
  slCover_(pres.getSlides()[0], f);

  const peta = {
    isi: slIsi_, rumus: slRumus_, ayat: slAyat_, diagram: slDiagram_,
    bandingkan: slBanding_, tabel: slTabel_, contoh: slContoh_
  };
  let no = 1;
  slides.slice(0, 18).forEach(function (sd) {
    if (!sd) return;
    const tipe = peta[sd.tipe] ? sd.tipe : 'isi';
    if (tipe === 'ayat' && !ayatOk_(sd.ayat)) return;
    const sl = pres.appendSlide(SlidesApp.PredefinedLayout.BLANK);
    sl.getBackground().setSolidFill('#FFFFFF');
    no++;
    header_(sl, s_(sd.judul) || f.topik, no, f);
    try { peta[tipe](sl, sd); } catch (e) { try { slIsi_(sl, sd); } catch (e2) { /* abaikan */ } }

    const notes = [];
    if (sd.visual) notes.push('IDE GAMBAR / KATA KUNCI PENCARIAN: ' + s_(sd.visual));
    if (sd.catatan) notes.push('CATATAN GURU: ' + s_(sd.catatan));
    if (tipe === 'ayat') notes.push('Periksa kembali kecocokan ayat dengan materi sebelum dipakai.');
    if (notes.length) {
      try { sl.getNotesPage().getSpeakerNotesShape().getText().setText(notes.join('\n\n')); } catch (e3) { /* abaikan */ }
    }
  });

  pres.saveAndClose();
  moveToFolder_(pres.getId());
  return { url: pres.getUrl() };
}

/* ============ GOOGLE SLIDES: INFOGRAFIS (1 SLIDE) ============ */

function buildInfografis_(f, data, name) {
  const kartu = (data && Array.isArray(data.kartu)) ? data.kartu.slice(0, 6) : [];
  if (!kartu.length) throw new Error('AI tidak menghasilkan isi infografis.');

  const pres = SlidesApp.create(name);
  const s = pres.getSlides()[0];
  s.getPageElements().forEach(function (e) { try { e.remove(); } catch (x) { /* abaikan */ } });
  s.getBackground().setSolidFill('#FFFFFF');

  const W = pres.getPageWidth(), H = pres.getPageHeight(); // 720 x 405 (bawaan)
  const M = 28, G = 12;

  // Banner judul
  const banner = s.insertShape(SlidesApp.ShapeType.RECTANGLE, 0, 0, W, 62);
  banner.getFill().setSolidFill(WARNA.utama);
  banner.getBorder().setTransparent();
  banner.getText().setText(s_(data.judul) || f.topik);
  styleText_(banner, '#FFFFFF', 24, true);
  banner.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);

  // Kartu informasi
  const cols = kartu.length <= 4 ? 2 : 3;
  const rows = Math.ceil(kartu.length / cols);
  const top = 76, bottom = H - 62;
  const cw = (W - 2 * M - G * (cols - 1)) / cols;
  const ch = (bottom - top - G * (rows - 1)) / rows;
  kartu.forEach(function (k, i) {
    const x = M + (i % cols) * (cw + G);
    const y = top + Math.floor(i / cols) * (ch + G);
    const box = s.insertShape(SlidesApp.ShapeType.ROUND_RECTANGLE, x, y, cw, ch);
    box.getFill().setSolidFill(i % 2 === 0 ? WARNA.muda : WARNA.krem);
    box.getBorder().getLineFill().setSolidFill(WARNA.garis);
    const jd = s_(k.judul), isi = s_(k.isi);
    box.getText().setText(jd + '\n' + isi);
    box.setContentAlignment(SlidesApp.ContentAlignment.TOP);
    styleText_(box, '#1F2937', 12, false);
    try {
      box.getText().getRange(0, jd.length).getTextStyle()
        .setBold(true).setFontSize(14).setForegroundColor(WARNA.utama);
    } catch (e) { /* abaikan */ }
  });

  // Pesan kunci
  const pesan = s_(data.pesan);
  if (pesan) {
    const foot = s.insertShape(SlidesApp.ShapeType.ROUND_RECTANGLE, M, H - 50, W - 2 * M, 38);
    foot.getFill().setSolidFill(WARNA.emas);
    foot.getBorder().setTransparent();
    foot.getText().setText(pesan);
    styleText_(foot, '#1F2937', 13, true);
    foot.setContentAlignment(SlidesApp.ContentAlignment.MIDDLE);
  }

  pres.saveAndClose();
  moveToFolder_(pres.getId());
  return { url: pres.getUrl() };
}

function setPh_(slide, types, text) {
  for (let i = 0; i < types.length; i++) {
    const ph = slide.getPlaceholder(types[i]);
    if (ph) {
      const shape = ph.asShape();
      shape.getText().setText(text);
      return shape;
    }
  }
  return null;
}

function styleText_(shape, color, size, bold) {
  if (!shape) return;
  try {
    const st = shape.getText().getTextStyle();
    st.setFontFamily('Arial').setForegroundColor(color).setFontSize(size).setBold(!!bold);
  } catch (e) { /* abaikan */ }
}

/* ============ GOOGLE FORMS ============ */

function buildKuis_(f, data, name) {
  const soal = (data && Array.isArray(data.soal)) ? data.soal : [];
  if (!soal.length) throw new Error('AI tidak menghasilkan soal kuis.');

  const form = FormApp.create(name);
  form.setTitle('Kuis ' + f.topik);
  form.setDescription([f.mapel, f.kelas, f.sekolah].filter(Boolean).join('  •  ') +
    '\nPilih satu jawaban paling tepat untuk setiap soal.');
  form.setIsQuiz(true);
  form.setShuffleQuestions(false);
  form.setProgressBar(true);
  form.setShowLinkToRespondAgain(false);

  form.addTextItem().setTitle('Nama').setRequired(true);
  form.addTextItem().setTitle('Kelas').setRequired(true);

  const poin = Math.max(1, Math.floor(100 / soal.length));
  soal.forEach(function (q, i) {
    const opsi = (Array.isArray(q.opsi) ? q.opsi : []).map(s_).filter(Boolean).slice(0, 5);
    if (opsi.length < 2) return;
    let kunci = parseInt(q.kunci, 10);
    if (isNaN(kunci) || kunci < 0 || kunci >= opsi.length) kunci = 0;

    const item = form.addMultipleChoiceItem();
    item.setTitle((i + 1) + '. ' + s_(q.pertanyaan));
    item.setChoices(opsi.map(function (o, j) { return item.createChoice(o, j === kunci); }));
    item.setPoints(poin);
    item.setRequired(true);
    const fb = s_(q.pembahasan);
    if (fb) {
      item.setFeedbackForCorrect(FormApp.createFeedback().setText('Benar. ' + fb).build());
      item.setFeedbackForIncorrect(FormApp.createFeedback().setText('Belum tepat. ' + fb).build());
    }
  });

  moveToFolder_(form.getId());
  return { editUrl: form.getEditUrl(), studentUrl: form.getPublishedUrl() };
}

function buildRefleksi_(f, data, name) {
  const qs = (data && Array.isArray(data.pertanyaan)) ? data.pertanyaan : [];
  if (!qs.length) throw new Error('AI tidak menghasilkan pertanyaan refleksi.');

  const form = FormApp.create(name);
  form.setTitle('Refleksi Belajar: ' + f.topik);
  form.setDescription([f.mapel, f.kelas, f.sekolah].filter(Boolean).join('  •  ') +
    '\nJawab dengan jujur. Jawabanmu membantu guru dan dirimu sendiri belajar lebih baik.');
  form.setShowLinkToRespondAgain(false);

  form.addTextItem().setTitle('Nama').setRequired(true);
  form.addTextItem().setTitle('Kelas').setRequired(true);

  qs.slice(0, 12).forEach(function (q) {
    const teks = s_(q.teks);
    if (!teks) return;
    if (q.tipe === 'skala') {
      form.addScaleItem().setTitle(teks).setBounds(1, 5).setLabels('Belum paham', 'Sangat paham').setRequired(true);
    } else if (q.tipe === 'pilihan') {
      const opsi = (Array.isArray(q.opsi) ? q.opsi : []).map(s_).filter(Boolean).slice(0, 6);
      if (opsi.length >= 2) form.addMultipleChoiceItem().setTitle(teks).setChoiceValues(opsi).setRequired(true);
      else form.addParagraphTextItem().setTitle(teks);
    } else {
      form.addParagraphTextItem().setTitle(teks);
    }
  });

  moveToFolder_(form.getId());
  return { editUrl: form.getEditUrl(), studentUrl: form.getPublishedUrl() };
}

/* moveToFolder_ dipindahkan ke Storage.gs (folder penyimpanan per pengguna). */
