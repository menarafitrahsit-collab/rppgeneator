/**
 * GENERATOR PERANGKAT AJAR — Google Apps Script + Gemini
 * Format: Pembelajaran Mendalam terintegrasi TERPADU JSIT & INTROFLEX
 *
 * File proyek:  Code.gs (ini), Prompts.gs, Index.html, appsscript.json
 * Script Properties yang harus diisi admin:
 *   GEMINI_API_KEY  (wajib)  -> kunci dari Google AI Studio
 *   GEMINI_MODEL    (opsional) -> mengunci satu nama model (mematikan pergantian otomatis)
 *   NAMA_SEKOLAH    (opsional) -> nama sekolah default di formulir
 */

// Dicoba berurutan; bila model pertama tidak tersedia (404), otomatis pindah ke berikutnya.
// Bisa dikunci manual lewat Script Property GEMINI_MODEL.
const MODEL_CANDIDATES = ['gemini-3.6-flash', 'gemini-3.5-flash-lite'];
const FOLDER_NAME = 'Perangkat Ajar - Generator';
const MAX_FIELD = 2500;
const CHUNK = 4; // jumlah permintaan Gemini yang dikirim paralel

/* ============ WEB APP ============ */

function doGet() {
  return HtmlService.createHtmlOutputFromFile('Index')
    .setTitle('Generator Perangkat Ajar')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function getInitData() {
  const user = PropertiesService.getUserProperties();
  const script = PropertiesService.getScriptProperties();
  const saved = JSON.parse(user.getProperty('defaults') || '{}');
  if (!saved.sekolah) saved.sekolah = script.getProperty('NAMA_SEKOLAH') || '';
  return {
    types: Object.keys(DOC_TYPES).map(function (id) {
      return { id: id, label: DOC_TYPES[id].label };
    }),
    defaults: saved,
    media: mediaList_()
  };
}

/* ============ ALUR UTAMA ============ */

function generateDocument(form, fileInfo) {
  const f = cleanForm_(form);
  const t = DOC_TYPES[f.jenis];
  if (!t) throw new Error('Jenis dokumen tidak dikenali.');
  if (f.jenis === 'konversi') {
    prepareKonversi_(f, fileInfo);
  } else {
    ['mapel', 'kelas', 'topik'].forEach(function (k) {
      if (!f[k]) throw new Error('Kolom "' + k + '" wajib diisi.');
    });
    if (f.jenis === 'soal' && f.jumlahPG + f.jumlahKompleks + f.jumlahUraian < 1) {
      throw new Error('Isi minimal satu soal (pilihan ganda, pilihan ganda kompleks, atau uraian).');
    }
    prepareMateri_(f, fileInfo);   // mempelajari materi acuan (opsional) sebelum menyusun dokumen
  }
  saveDefaults_(f);
  resolveLokal_(f);
  normAlokasi_(f);

  // Media pembelajaran: hasilnya file terpisah (Slides, Form kuis, naskah video), lihat Media.gs
  if (f.jenis === 'media') return generateMedia_(f);

  let sections = [];
  t.stages.forEach(function (stage) {
    const prev = JSON.stringify(sections).slice(0, 20000);
    const prompts = stage(f, prev);
    const results = callGeminiMany_(prompts);
    results.forEach(function (r) {
      (r.sections || []).forEach(function (s) { sections.push(s); });
    });
  });

  cleanLkpd_(sections);
  enforceCek_(sections);
  return buildDoc_(t, f, sections);
}

function cleanForm_(form) {
  const keys = ['jenis', 'sekolah', 'guru', 'kepala', 'kota', 'mapel', 'kelas', 'topik',
    'alokasi', 'durasi', 'tahun', 'lokal', 'catatan', 'link', 'media', 'instruksi', 'linkMateri'];
  const f = {};
  keys.forEach(function (k) {
    f[k] = String((form && form[k]) || '').trim().slice(0, MAX_FIELD);
  });
  f.pertemuanManual = !isNaN(parseInt(form && form.pertemuan, 10));   // diisi guru (mode konversi: opsional)
  f.pertemuan = clamp_(parseInt(form && form.pertemuan, 10), 1, 4, 2);
  f.jumlahPG = clamp_(parseInt(form && form.jumlahPG, 10), 0, 40, 20);
  f.jumlahKompleks = clamp_(parseInt(form && form.jumlahKompleks, 10), 0, 20, 5);
  f.jumlahUraian = clamp_(parseInt(form && form.jumlahUraian, 10), 0, 10, 5);
  f.jumlahKuis = clamp_(parseInt(form && form.jumlahKuis, 10), 3, 20, 8);
  // Mode konversi: alokasi dibaca dari dokumen sumber, jangan diisi nilai bawaan di sini
  if (!f.alokasi && f.jenis !== 'konversi') f.alokasi = f.pertemuan + ' Pertemuan';
  return f;
}

function clamp_(n, min, max, def) {
  if (isNaN(n)) return def;
  return Math.max(min, Math.min(max, n));
}

function saveDefaults_(f) {
  const keep = {};
  let old = {};
  try { old = JSON.parse(PropertiesService.getUserProperties().getProperty('defaults') || '{}'); } catch (e) { old = {}; }
  ['sekolah', 'guru', 'kepala', 'kota', 'tahun', 'mapel', 'kelas', 'lokal'].forEach(function (k) {
    // Mode konversi: mapel/kelas/lokal berasal dari dokumen sumber, jangan jadi bawaan formulir berikutnya
    const dariDokumen = (f.jenis === 'konversi' && (k === 'mapel' || k === 'kelas' || k === 'lokal'));
    keep[k] = dariDokumen ? (old[k] || '') : f[k];
  });
  PropertiesService.getUserProperties().setProperty('defaults', JSON.stringify(keep));
}

/* ============ GEMINI ============ */

function getKey_() {
  const key = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  if (!key) throw new Error('Kunci API Gemini belum dipasang. Hubungi admin aplikasi.');
  return key;
}

/**
 * item: string prompt, atau {prompt, parts?, noSchema?}
 *  - parts: bagian tambahan (mis. inline_data PDF)
 *  - noSchema: true bila keluaran JSON bukan skema "sections"
 */
function buildRequest_(item, hint) {
  const it = (typeof item === 'string') ? { prompt: item } : item;
  const model = currentModel_();
  const text = it.prompt + (it.noSchema ? '' : '\n\n' + SKEMA_JSON) + (hint ? '\n\n' + hint : '');
  const payload = {
    systemInstruction: { parts: [{ text: SYSTEM_PROMPT }] },
    contents: [{ role: 'user', parts: (it.parts || []).concat([{ text: text }]) }],
    generationConfig: {
      maxOutputTokens: 32768,
      responseMimeType: 'application/json'
    }
  };
  // Opsional (Script Property GEMINI_THINKING): batasi "thinking" agar tidak menghabiskan jatah token keluaran.
  // Isi angka (mis. 0) untuk thinkingBudget, atau teks (mis. low) untuk thinkingLevel.
  const th = PropertiesService.getScriptProperties().getProperty('GEMINI_THINKING');
  if (th) payload.generationConfig.thinkingConfig = /^\d+$/.test(th) ? { thinkingBudget: parseInt(th, 10) } : { thinkingLevel: th };
  return {
    url: 'https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',
    method: 'post',
    contentType: 'application/json',
    headers: { 'x-goog-api-key': getKey_() },
    payload: JSON.stringify(payload),
    muteHttpExceptions: true
  };
}

function currentModel_() {
  const fixed = PropertiesService.getScriptProperties().getProperty('GEMINI_MODEL');
  if (fixed) return fixed;
  const idx = parseInt(CacheService.getScriptCache().get('model_idx') || '0', 10) || 0;
  return MODEL_CANDIDATES[Math.min(idx, MODEL_CANDIDATES.length - 1)];
}

/** Pindah ke model berikutnya jika 'failed' memang model yang sedang dipakai. */
function advanceModel_(failed) {
  if (PropertiesService.getScriptProperties().getProperty('GEMINI_MODEL')) return false;
  if (currentModel_() !== failed) return false;
  const cache = CacheService.getScriptCache();
  const idx = parseInt(cache.get('model_idx') || '0', 10) || 0;
  if (idx + 1 >= MODEL_CANDIDATES.length) return false;
  cache.put('model_idx', String(idx + 1), 21600);
  return true;
}

/** Kirim banyak prompt, paralel per CHUNK; hasil berurutan sesuai prompt. */
function callGeminiMany_(prompts) {
  const out = [];
  for (let i = 0; i < prompts.length; i += CHUNK) {
    const chunk = prompts.slice(i, i + CHUNK);
    const responses = UrlFetchApp.fetchAll(chunk.map(function (x) { return buildRequest_(x); }));
    responses.forEach(function (resp, j) {
      out.push(handleResponse_(resp, chunk[j], 0, ''));
    });
  }
  return out;
}

function runOne_(prompt, attempt, hint) {
  const resp = UrlFetchApp.fetchAll([buildRequest_(prompt, hint)])[0];
  return handleResponse_(resp, prompt, attempt, hint || '');
}

function handleResponse_(resp, prompt, attempt, hint) {
  const code = resp.getResponseCode();
  const text = resp.getContentText();

  if (code === 200) {
    const data = JSON.parse(text);
    const cand = data.candidates && data.candidates[0];
    const parts = cand && cand.content && cand.content.parts ? cand.content.parts : [];
    const raw = parts.map(function (p) { return p.text || ''; }).join('');
    const fin = String((cand && cand.finishReason) || (data.promptFeedback && data.promptFeedback.blockReason) || '');
    const parsed = tryParseJson_(raw);
    if (parsed && validOk_(parsed, prompt)) return parsed;
    // Ulangi dengan petunjuk sesuai penyebab kegagalan (terpotong / ditolak / JSON rusak)
    if (attempt < 2) return runOne_(prompt, attempt + 1, petunjukUlang_(fin, raw));
    if (parsed) return parsed; // percobaan terakhir: pakai apa adanya, jangan gagal total
    // Jawaban terpotong: selamatkan bagian yang sudah utuh
    const fixed = (raw && /MAX_TOKENS/i.test(fin)) ? tryParseJson_(repairJson_(raw)) : null;
    if (fixed) {
      const secs = fixed.sections;
      if (Array.isArray(secs) && secs.length) {
        const last = secs[secs.length - 1];
        if (last && Array.isArray(last.blocks)) {
          last.blocks.push({ type: 'paragraph', text: '[Catatan sistem: bagian ini terpotong karena terlalu panjang. Ulangi pembuatan atau kurangi jumlah pertemuan untuk hasil lengkap.]' });
        }
      }
      return fixed;
    }
    const it = (typeof prompt === 'string') ? { prompt: prompt } : prompt;
    const tg = String(it.prompt || '').match(/TUGAS:\s*([^.:]{0,70})/);
    let detail = '';
    try { JSON.parse(String(raw).trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim()); } catch (ej) {
      const pm = String(ej.message).match(/position\s+(\d+)/i);
      detail = ', galat JSON: ' + String(ej.message).slice(0, 80);
      if (pm) {
        const pos = parseInt(pm[1], 10);
        detail += ' di sekitar "' + String(raw).trim().slice(Math.max(0, pos - 30), pos + 30).replace(/[\r\n]+/g, ' ') + '"';
      }
    }
    const info = 'penyebab: ' + (fin || 'tidak diketahui') + (raw ? ', panjang keluaran ' + raw.length + ' karakter' : ', keluaran kosong') +
      (tg ? ', tahap: ' + tg[1].trim() : '') + detail;
    throw new Error('Respons AI terpotong atau tidak valid (' + info + '). Silakan ulangi, atau kurangi jumlah pertemuan.');
  }

  if ((code === 429 || code >= 500) && attempt < 3) {
    Utilities.sleep(5000 * (attempt + 1));
    return runOne_(prompt, attempt + 1, hint);
  }

  let msg = text;
  try { msg = JSON.parse(text).error.message; } catch (e) { /* biarkan */ }

  if (code === 404 && attempt < 3) {
    const found = String(msg).match(/models\/([\w.\-]+)/);
    const failed = found && found[1];
    if (failed && (advanceModel_(failed) || currentModel_() !== failed)) {
      return runOne_(prompt, attempt + 1, hint);
    }
    throw new Error('Model Gemini tidak tersedia (' + (failed || 'tidak diketahui') +
      '). Admin: isi Script Property GEMINI_MODEL dengan nama model yang masih aktif di AI Studio.');
  }
  if (code === 400 && /API key/i.test(msg)) msg = 'Kunci API Gemini tidak valid. Hubungi admin.';
  if (code === 429) msg = 'Kuota Gemini sedang penuh. Coba lagi beberapa menit lagi.';
  throw new Error('Gemini (' + code + '): ' + String(msg).slice(0, 300));
}

/** Petunjuk tambahan untuk percobaan ulang, disesuaikan dengan penyebab kegagalan sebelumnya. */
function petunjukUlang_(fin, raw) {
  if (/MAX_TOKENS/i.test(fin)) {
    return 'PENTING: jawaban sebelumnya terpotong karena terlalu panjang. Tulis jauh lebih ringkas (kalimat pendek, uraian secukupnya), ' +
      'tetapi tetap lengkapi seluruh bagian yang diminta, dan akhiri dengan JSON yang valid dan utuh.';
  }
  if (!raw || /RECITATION|SAFETY|PROHIBITED|BLOCKLIST|SPII|OTHER/i.test(fin)) {
    return 'PENTING: jawaban sebelumnya ditolak atau kosong. Tulis ulang dengan kalimat sendiri (parafrasekan, jangan menyalin teks sumber atau kutipan panjang kata demi kata) ' +
      'dan balas hanya dengan JSON yang valid.';
  }
  return 'PENTING: jawaban sebelumnya bukan JSON yang valid. Balas HANYA JSON valid; semua tanda petik ganda dan baris baru di dalam teks harus di-escape (\\" dan \\n), tanpa komentar atau teks di luar JSON.';
}

/** Tutup struktur JSON yang terpotong (string, kurung) agar bisa dibaca. */
function closeJson_(s) {
  const stack = [];
  let inStr = false;
  let esc = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (inStr) {
      if (esc) esc = false;
      else if (ch === '\\') esc = true;
      else if (ch === '"') inStr = false;
    } else if (ch === '"') inStr = true;
    else if (ch === '{' || ch === '[') stack.push(ch);
    else if (ch === '}' || ch === ']') stack.pop();
  }
  let out = s;
  if (inStr) {
    if (esc) out = out.slice(0, -1);
    out += '"';
  }
  out = out.replace(/[,\s]+$/, '').replace(/,?\s*"(?:[^"\\]|\\.)*"\s*:\s*$/, '').replace(/[,\s]+$/, '');
  for (let k = stack.length - 1; k >= 0; k--) out += (stack[k] === '{') ? '}' : ']';
  return out;
}

/** Selamatkan JSON terpotong: tutup struktur; bila masih gagal, pangkas ke penutup terakhir lalu coba lagi. */
function repairJson_(raw) {
  let s = String(raw || '').trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  const a = s.indexOf('{');
  if (a < 0) return '';
  s = s.slice(a);
  for (let tries = 0; tries < 60 && s.length > 1; tries++) {
    const closed = closeJson_(s);
    try { JSON.parse(closed); return closed; } catch (e) { /* pangkas */ }
    const cut = Math.max(s.lastIndexOf('}'), s.lastIndexOf(']'));
    if (cut < 1) break;
    s = s.slice(0, cut);
  }
  return '';
}

/** Validasi hasil AI: struktur tabel/daftar harus benar, dan validator khusus (jika ada) harus lolos. */
function validOk_(parsed, item) {
  const it = (typeof item === 'string') ? { prompt: item } : item;
  if (it.noSchema) return true;
  try {
    if (!structOk_(parsed)) return false;
    return it.validate ? !!it.validate(parsed) : true;
  } catch (e) {
    return true;
  }
}

function structOk_(p) {
  if (!p || !Array.isArray(p.sections)) return false;
  return p.sections.every(function (s) {
    const blocks = (s && s.blocks) || [];
    return Array.isArray(blocks) && blocks.every(function (b) {
      if (!b) return false;
      if (b.type === 'table') {
        return Array.isArray(b.rows) && b.rows.length > 0 &&
          b.rows.every(function (r) { return Array.isArray(r); }) &&
          (!b.headers || Array.isArray(b.headers));
      }
      if (b.type === 'bullets' || b.type === 'numbered') {
        return Array.isArray(b.items) && b.items.length > 0;
      }
      return true;
    });
  });
}

/** Bila guru menulis perintah ("carikan kearifan lokal ..."), minta AI memilih unsur lokal yang nyata. */
function resolveLokal_(f) {
  if (!f.lokal || !/\b(carikan|cari|pilihkan|sarankan|tentukan|rekomendasikan|temukan|buatkan|tolong)\b/i.test(f.lokal)) return;
  try {
    const r = callGeminiMany_([{
      noSchema: true,
      prompt: 'Guru menulis permintaan berikut pada kolom "kearifan/konteks lokal": "' + f.lokal + '". ' +
        'Pelajaran: ' + v_(f.mapel) + ', topik: ' + v_(f.topik) + ', kelas: ' + v_(f.kelas) + ', sekolah: ' + v_(f.sekolah) +
        ', kota/kabupaten: ' + v_(f.kota) + '. ' +
        'Tentukan 3-4 unsur kearifan lokal yang NYATA, dikenal luas, dan relevan, sesuai wilayah yang disebut guru ' +
        '(bila tidak disebut, pakai wilayah sekitar sekolah). Pilih hanya unsur yang kaitannya dengan topik benar secara ilmiah ' +
        'dan dapat diamati; jangan memilih yang membutuhkan klaim fungsi ilmiah yang tidak terbukti. ' +
        'Balas JSON: {"lokal":"daftar nama unsur dipisah koma, diakhiri nama wilayah, maksimal 150 karakter, tanpa kalimat perintah"}'
    }])[0] || {};
    f.lokal = String(r.lokal || '').trim().slice(0, 200);
  } catch (e) {
    f.lokal = '';
  }
}

/** Alokasi waktu yang hanya berisi angka/tidak jelas dirapikan: "3" -> "3 Pertemuan (masing-masing 2 x 45 Menit)". */
function normAlokasi_(f) {
  const a = String(f.alokasi || '').trim();
  if (!a || /^\d+$/.test(a) || !/pertemuan|menit|jp|jam/i.test(a)) {
    f.alokasi = f.pertemuan + ' Pertemuan' + (f.durasi ? ' (masing-masing ' + f.durasi + ')' : '');
  }
}

/** LKPD adalah dokumen siswa: buang penanda INTROFLEX dan label prinsip bergaya guru. */
function cleanLkpd_(sections) {
  const strip = function (v) {
    return s_(v)
      .replace(/\s*\[(?:Individualisasi|Interaksi|Observasi|Refleksi)[^\]]*\]/g, '')
      .replace(/\s*\((?=[^)]*(?:Mindful|Meaningful|Joyful|Berkesadaran|Bermakna|Menggembirakan|Keimanan|Individualisasi|Interaksi|Observasi|Refleksi|INTROFLEX))[^)]*\)/g, '');
  };
  (sections || []).forEach(function (sec) {
    if (!/LKPD|LEMBAR KERJA/i.test(s_(sec.heading))) return;
    (sec.blocks || []).forEach(function (b) {
      if (!b) return;
      if (b.text !== undefined) b.text = strip(b.text);
      if (Array.isArray(b.items)) b.items = b.items.map(strip);
      if (Array.isArray(b.headers)) b.headers = b.headers.map(strip);
      if (Array.isArray(b.rows)) {
        b.rows = b.rows.map(function (r) { return Array.isArray(r) ? r.map(strip) : r; });
      }
    });
  });
}

function tryParseJson_(raw) {
  if (!raw) return null;
  const s = raw.trim().replace(/^```(?:json)?/i, '').replace(/```$/, '').trim();
  try { return JSON.parse(s); } catch (e) { /* lanjut */ }
  const a = s.indexOf('{');
  const b = s.lastIndexOf('}');
  const core = (a >= 0 && b > a) ? s.slice(a, b + 1) : s;
  if (core !== s) {
    try { return JSON.parse(core); } catch (e2) { /* lanjut */ }
  }
  // Perbaiki kerusakan umum: baris baru mentah, escape tak valid (mis. \lambda), tanda petik dalam teks, koma berlebih
  try { return JSON.parse(lenientJson_(core)); } catch (e3) { /* gagal */ }
  return null;
}

/**
 * Perbaiki JSON yang "hampir benar": karakter kontrol mentah dalam string, backslash tak valid,
 * tanda petik ganda yang tidak di-escape di dalam teks, dan koma sebelum penutup.
 */
function lenientJson_(s) {
  const out = [];
  let inStr = false;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charAt(i);
    if (!inStr) {
      if (ch === '"') inStr = true;
      out.push(ch);
      continue;
    }
    if (ch === '\\') {
      const nx = s.charAt(i + 1);
      if (nx && '"\\/bfnrt'.indexOf(nx) >= 0) { out.push(ch, nx); i++; }
      else if (nx === 'u' && /^[0-9a-fA-F]{4}$/.test(s.substr(i + 2, 4))) { out.push(ch); }
      else out.push('\\\\');                     // backslash tak valid: jadikan karakter biasa
    } else if (ch === '"') {
      // tanda petik penutup hanya bila diikuti penanda struktur JSON; selain itu anggap bagian teks
      let j = i + 1;
      while (j < s.length && /\s/.test(s.charAt(j))) j++;
      const nxt = s.charAt(j);
      if (j >= s.length || nxt === ',' || nxt === ':' || nxt === '}' || nxt === ']') { inStr = false; out.push(ch); }
      else out.push('\\"');
    } else if (ch === '\n') out.push('\\n');
    else if (ch === '\r') out.push('\\r');
    else if (ch === '\t') out.push('\\t');
    else if (ch.charCodeAt(0) < 32) out.push(' ');
    else out.push(ch);
  }
  return out.join('').replace(/,(\s*[}\]])/g, '$1');
}

/* ============ MODE KONVERSI FORMAT ============ */

const MAX_UPLOAD_B64 = 12000000; // ~9 MB file asli
const MAX_SUMBER = 45000;        // karakter teks sumber yang dipakai

function prepareKonversi_(f, fileInfo) {
  let text = '';
  if (f.link) {
    text = gdocToText_(f.link);
  } else if (fileInfo && fileInfo.data) {
    text = fileToText_(fileInfo);
  } else {
    throw new Error('Unggah file (.docx / .pdf / .txt) atau isi tautan Google Docs.');
  }
  text = String(text || '').trim();
  if (text.length < 200) throw new Error('Isi dokumen sumber terlalu sedikit atau tidak terbaca.');
  f.sumber = text.slice(0, MAX_SUMBER);

  const r = callGeminiMany_([{ prompt: promptMeta_(f), noSchema: true }])[0] || {};
  const meta = r.meta || {};
  ['sekolah', 'guru', 'kepala', 'kota', 'mapel', 'kelas', 'topik', 'durasi', 'alokasi', 'tahun', 'lokal']
    .forEach(function (k) {
      const mv = String(meta[k] || '').trim();
      if (!f[k] && mv && !/^[-–—.\s]+$/.test(mv)) {
        f[k] = mv.slice(0, MAX_FIELD);
        if (k === 'kepala') f.kepalaDariAI = true;   // nama hasil tebakan AI dari dokumen sumber
      }
    });
  const n = parseInt(meta.pertemuan, 10);
  if (!f.pertemuanManual) f.pertemuan = clamp_(n, 1, 4, 2);   // isian manual guru didahulukan
  if (!f.pertemuanManual && n > 4) {
    f.catatan = (f.catatan ? f.catatan + '\n' : '') +
      'Dokumen sumber memuat ' + n + ' pertemuan; ringkas menjadi 4 pertemuan tanpa membuang inti materi.';
  }
  if (!f.alokasi) f.alokasi = f.pertemuan + ' Pertemuan';
  if (!f.mapel) f.mapel = '-';
  if (!f.kelas) f.kelas = '-';
  if (!f.topik) throw new Error('Topik tidak dapat dikenali dari dokumen. Isi kolom "Topik" secara manual.');
}

const MATERI_LANGSUNG = 9000;   // materi sependek ini dipakai apa adanya; yang lebih panjang diringkas dahulu

/** Materi acuan opsional (file atau tautan Google Docs): dibaca, lalu dipelajari AI sebelum dokumen disusun. */
function prepareMateri_(f, fileInfo) {
  let text = '';
  if (f.linkMateri) {
    text = gdocToText_(f.linkMateri);
  } else if (fileInfo && fileInfo.data) {
    text = fileToText_(fileInfo);
  } else {
    return;
  }
  text = String(text || '').trim();
  if (text.length < 100) {
    throw new Error('Isi materi acuan terlalu sedikit atau tidak terbaca. File hasil pindaian atau gambar mungkin perlu diketik ulang.');
  }
  text = text.slice(0, MAX_SUMBER);
  if (text.length <= MATERI_LANGSUNG) { f.materi = text; return; }

  const r = callGeminiMany_([{ prompt: promptRingkasMateri_(f, text), noSchema: true }])[0] || {};
  const ring = String(r.ringkasan || '').trim();
  f.materi = ring.length >= 300 ? ring.slice(0, 12000) : text.slice(0, MATERI_LANGSUNG);
}

function fileToText_(fi) {
  const name = String(fi.name || '').toLowerCase();
  if (String(fi.data).length > MAX_UPLOAD_B64) throw new Error('Ukuran file terlalu besar (maksimal sekitar 9 MB).');
  if (/\.docx$/.test(name)) {
    // .docx adalah arsip zip; Utilities.unzip mewajibkan tipe 'application/zip'
    const blob = Utilities.newBlob(Utilities.base64Decode(fi.data), 'application/zip', fi.name);
    return docxToText_(blob);
  }
  if (/\.pdf$/.test(name)) return transcribePdf_(fi.data);
  if (/\.(txt|md)$/.test(name)) return Utilities.newBlob(Utilities.base64Decode(fi.data)).getDataAsString('UTF-8');
  throw new Error('Format file belum didukung. Gunakan .docx, .pdf, atau .txt (file .doc: simpan ulang sebagai .docx).');
}

function transcribePdf_(b64) {
  const r = callGeminiMany_([{
    noSchema: true,
    parts: [{ inline_data: { mime_type: 'application/pdf', data: b64 } }],
    prompt: 'Salin seluruh isi dokumen PDF ini menjadi teks apa adanya (jangan meringkas, jangan menambah apa pun). ' +
      'Pertahankan urutan, judul, dan nomor; tabel ditulis per baris dengan sel dipisahkan " | ". ' +
      'Abaikan header/footer halaman yang berulang. Balas JSON: {"text":"..."}'
  }])[0];
  return String((r && r.text) || '');
}

function docxToText_(blob) {
  let xml = null;
  try { blob.setContentType('application/zip'); } catch (e0) { /* abaikan */ }
  Utilities.unzip(blob).forEach(function (part) {
    if (part.getName() === 'word/document.xml') xml = part.getDataAsString('UTF-8');
  });
  if (!xml) throw new Error('Isi file .docx tidak terbaca.');
  const root = XmlService.parse(xml).getRootElement();
  const ns = XmlService.getNamespace('w', 'http://schemas.openxmlformats.org/wordprocessingml/2006/main');
  const body = root.getChild('body', ns);
  const out = [];
  if (body) body.getChildren().forEach(function (el) { walkDocx_(el, out); });
  return out.join('\n');
}

function walkDocx_(el, out) {
  const n = el.getName();
  if (n === 'p') {
    out.push(paraTextDocx_(el));
  } else if (n === 'tbl') {
    out.push('[Tabel]');
    el.getChildren().forEach(function (tr) {
      if (tr.getName() !== 'tr') return;
      const cells = [];
      tr.getChildren().forEach(function (tc) {
        if (tc.getName() !== 'tc') return;
        const lines = [];
        tc.getChildren().forEach(function (p) {
          if (p.getName() === 'p') { const t = paraTextDocx_(p); if (t) lines.push(t); }
        });
        cells.push(lines.join(' / '));
      });
      out.push(cells.join(' | '));
    });
  } else if (n === 'sdt') {
    el.getChildren().forEach(function (c) {
      if (c.getName() === 'sdtContent') c.getChildren().forEach(function (x) { walkDocx_(x, out); });
    });
  }
}

function paraTextDocx_(p) {
  let s = '';
  (function rec(e) {
    e.getChildren().forEach(function (c) {
      const n = c.getName();
      if (n === 't') s += c.getText();
      else if (n === 'tab') s += ' ';
      else if (n === 'br' || n === 'cr') s += '\n';
      else rec(c);
    });
  })(p);
  return s;
}

function gdocToText_(link) {
  const str = String(link);
  const m = str.match(/\/d\/([a-zA-Z0-9_-]{20,})/) || str.match(/^([a-zA-Z0-9_-]{20,})$/);
  if (!m) throw new Error('Tautan Google Docs tidak dikenali.');
  let body;
  try {
    body = DocumentApp.openById(m[1]).getBody();
  } catch (e) {
    throw new Error('Dokumen tidak bisa dibuka. Pastikan tautan benar dan Anda punya akses ke dokumen itu.');
  }
  const out = [];
  for (let i = 0; i < body.getNumChildren(); i++) {
    const el = body.getChild(i);
    const type = el.getType();
    if (type === DocumentApp.ElementType.PARAGRAPH) {
      out.push(el.asParagraph().getText());
    } else if (type === DocumentApp.ElementType.LIST_ITEM) {
      out.push('• ' + el.asListItem().getText());
    } else if (type === DocumentApp.ElementType.TABLE) {
      const tb = el.asTable();
      out.push('[Tabel]');
      for (let r = 0; r < tb.getNumRows(); r++) {
        const row = tb.getRow(r);
        const cells = [];
        for (let c = 0; c < row.getNumCells(); c++) {
          cells.push(row.getCell(c).getText().replace(/\n+/g, ' / '));
        }
        out.push(cells.join(' | '));
      }
    }
  }
  return out.join('\n');
}

/** Jalankan manual dari editor untuk menguji kunci API. */
function testGemini() {
  const r = callGeminiMany_(['Balas dengan {"sections":[{"heading":"Tes","blocks":[{"type":"paragraph","text":"Koneksi berhasil."}]}]}']);
  Logger.log(JSON.stringify(r));
}

/* ============ PEMBUAT GOOGLE DOCS (DESAIN) ============ */

const WARNA = {
  utama: '#14532d',    // hijau tua (banner, header tabel, judul)
  sedang: '#2f7d4f',   // hijau sedang
  muda: '#E8F0EA',     // hijau sangat muda (label, kotak)
  zebra: '#F5F9F6',    // baris selang-seling
  emas: '#C9A227',     // aksen emas (garis, lencana)
  emasTua: '#92400E',  // teks aksen (durasi, [Saran AI])
  krem: '#FFF6DC',     // latar sorotan hangat
  garis: '#B8C9BD',    // warna garis tabel
  teks: '#1F2937',     // teks isi
  abu: '#6B7280',      // teks sekunder
  teal: '#0F766E'      // penanda INTROFLEX
};
const PAGE_W = 595.28;   // A4
const PAGE_H = 841.89;
const MARGIN_LR = 56;
const MARGIN_TB = 50;
const CONTENT_W = PAGE_W - 2 * MARGIN_LR;

/** Setel ulang format teks (mencegah huruf tebal/warna "bocor" dari elemen sebelumnya). */
function plainText_(textEl, size) {
  textEl.setBold(false).setItalic(false).setUnderline(false)
    .setFontFamily('Arial').setFontSize(size || 11).setForegroundColor(WARNA.teks);
}

function spacer_(body, size) {
  const p = body.appendParagraph('');
  const a = {};
  a[DocumentApp.Attribute.FONT_SIZE] = size || 4;
  p.setAttributes(a);
  p.setSpacingBefore(0).setSpacingAfter(0);
  return p;
}

function keepNext_(p) {
  try { p.setKeepWithNext(true); } catch (e) { /* tidak tersedia: abaikan */ }
}

const SUP_MAP = { '⁰': '0', '¹': '1', '²': '2', '³': '3', '⁴': '4', '⁵': '5', '⁶': '6', '⁷': '7', '⁸': '8', '⁹': '9', '⁻': '-', '⁺': '+' };

/** Ke string; karakter pangkat Unicode diubah ke bentuk "^n" agar dirender sebagai superskrip asli. */
function s_(v) {
  if (v === null || v === undefined) return '';
  return String(v).replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹⁻⁺]+/g, function (m) {
    return '^' + m.split('').map(function (ch) { return SUP_MAP[ch] || ''; }).join('');
  });
}

function textOf_(el) {
  try { return el.editAsText(); } catch (e) { return null; }
}

function eachPara_(cell, fn) {
  for (let i = 0; i < cell.getNumChildren(); i++) {
    const ch = cell.getChild(i);
    if (ch.getType() === DocumentApp.ElementType.PARAGRAPH) fn(ch.asParagraph(), i);
  }
}

/** Isi sel tabel rata kiri-kanan (justify); baris terakhir tiap paragraf otomatis rata kiri. */
function justifyCell_(cell) {
  alignCell_(cell, DocumentApp.HorizontalAlignment.JUSTIFY);
}

function alignCell_(cell, al) {
  try { eachPara_(cell, function (p) { p.setAlignment(al); }); } catch (e) { /* abaikan */ }
}

/** Rapatkan jarak antarparagraf di dalam sel agar baris aktivitas rapi. */
function tightCell_(cell) {
  try {
    eachPara_(cell, function (p) {
      p.setSpacingBefore(0).setSpacingAfter(2).setLineSpacing(1.1);
    });
  } catch (e) { /* abaikan */ }
}

/** Bilangan berpangkat: "10^-6", "m^2", "10^(-6)" diubah menjadi superskrip asli. */
function superscript_(tx) {
  if (!tx) return;
  try {
    const s = tx.getText();
    if (s.indexOf('^') < 0) return;
    const re = /\^(\{[^}]*\}|\([^)]*\)|[−+-]?\d+(?:[.,]\d+)?|[a-zA-Z](?![a-zA-Z]))/g;
    const ms = [];
    let m;
    while ((m = re.exec(s)) !== null) ms.push({ i: m.index, len: m[0].length, e: m[1] });
    for (let k = ms.length - 1; k >= 0; k--) {
      let e = ms[k].e;
      if (/^[{(]/.test(e)) e = e.slice(1, -1);
      e = e.replace(/−/g, '-');
      if (!e) continue;
      tx.deleteText(ms[k].i, ms[k].i + ms[k].len - 1);
      tx.insertText(ms[k].i, e);
      tx.setTextAlignment(ms[k].i, ms[k].i + e.length - 1, DocumentApp.TextAlignment.SUPERSCRIPT);
    }
  } catch (err) { /* abaikan: pangkat tetap terbaca sebagai ^ */ }
}

/** Baris tabel dari AI kadang berupa string tunggal; ubah menjadi array sel. */
function normRow_(row) {
  if (Array.isArray(row)) return row;
  if (row === null || row === undefined) return [];
  return String(row).split(/\s*\|\s*/);
}

/**
 * Perapian tata letak lewat Docs API (opsional; aktif bila layanan "Docs" ditambahkan di editor):
 * baris tabel tidak terbelah antarhalaman, header tabel berulang, judul bagian ikut isi di bawahnya.
 */
function polishLayout_(docId) {
  if (typeof Docs === 'undefined') return;
  let content = [];
  try { content = Docs.Documents.get(docId).body.content || []; } catch (e) { return; }
  const overflow = [];
  const header = [];
  const keep = [];
  content.forEach(function (el) {
    if (!el.table) return;
    const n = el.table.rows || 0;
    if (!n) return;
    const idx = [];
    for (let i = 0; i < n; i++) idx.push(i);
    overflow.push({ updateTableRowStyle: {
      tableStartLocation: { index: el.startIndex },
      rowIndices: idx,
      tableRowStyle: { preventOverflow: true },
      fields: 'preventOverflow'
    } });
    if (n >= 3) {
      header.push({ updateTableRowStyle: {
        tableStartLocation: { index: el.startIndex },
        rowIndices: [0],
        tableRowStyle: { tableHeader: true },
        fields: 'tableHeader'
      } });
    }
    if (n === 1) {
      keep.push({ updateParagraphStyle: {
        range: { startIndex: el.startIndex, endIndex: el.endIndex },
        paragraphStyle: { keepWithNext: true },
        fields: 'keepWithNext'
      } });
    }
  });
  [overflow, header, keep].forEach(function (reqs) {
    if (!reqs.length) return;
    try { Docs.Documents.batchUpdate({ requests: reqs }, docId); } catch (e2) { /* abaikan */ }
  });
}

/** Sorot penanda: [Saran AI] (kuning) dan [Individualisasi, Interaksi, ...] (teal). */
function markText_(tx) {
  if (!tx) return;
  try {
    const s = tx.getText();
    let m;
    const re1 = /\[Saran AI\]/g;
    while ((m = re1.exec(s)) !== null) {
      const a = m.index, b = m.index + m[0].length - 1;
      tx.setBold(a, b, true).setForegroundColor(a, b, WARNA.emasTua).setBackgroundColor(a, b, '#FDE68A');
    }
    const re2 = /\[(?:Individualisasi|Interaksi|Observasi|Refleksi)[^\]]*\]/g;
    while ((m = re2.exec(s)) !== null) {
      const a2 = m.index, b2 = m.index + m[0].length - 1;
      tx.setBold(a2, b2, true).setItalic(a2, b2, true).setForegroundColor(a2, b2, WARNA.teal);
    }
  } catch (e) { /* abaikan */ }
}

/** Tebalkan & warnai label sebelum tanda ":" pertama (mis. "Model & Metode:"). */
function boldLead_(tx, maxLen, color) {
  if (!tx) return;
  try {
    const s = tx.getText();
    const i = s.indexOf(':');
    if (i > 1 && i <= (maxLen || 70)) {
      tx.setBold(0, i, true).setForegroundColor(0, i, color || WARNA.utama);
    }
  } catch (e) { /* abaikan */ }
}

/** Rapikan seluruh sel: garis, font, ukuran seragam, bantalan sel. */
function styleTable_(table, size) {
  table.setFontFamily('Arial');
  try { table.setBorderColor(WARNA.garis).setBorderWidth(0.75); } catch (e) { /* abaikan */ }
  for (let r = 0; r < table.getNumRows(); r++) {
    const row = table.getRow(r);
    for (let c = 0; c < row.getNumCells(); c++) {
      const cell = row.getCell(c);
      cell.setBold(false).setItalic(false).setForegroundColor(WARNA.teks).setFontSize(size);
      cell.setPaddingTop(4).setPaddingBottom(4).setPaddingLeft(6).setPaddingRight(6);
      try { cell.setVerticalAlignment(DocumentApp.VerticalAlignment.TOP); } catch (e2) { /* abaikan */ }
      tightCell_(cell);
    }
  }
}

/** Hitung lebar kolom (pt) dari isi sel: kolom pendek (Cek, No, Bobot) sempit, kolom panjang lebar. */
function colWidths_(data, total) {
  const cols = data[0].length;
  const info = [];
  for (let c = 0; c < cols; c++) {
    let sum = 0;
    let longestWord = 0;
    data.forEach(function (row) {
      const cell = String(row[c] || '');
      let longestLine = 0;
      cell.split('\n').forEach(function (l) { if (l.length > longestLine) longestLine = l.length; });
      sum += Math.min(longestLine, 90);
      cell.split(/\s+/).forEach(function (w) { if (w.length > longestWord) longestWord = w.length; });
    });
    info.push({
      weight: Math.max(sum / data.length, 4),
      min: Math.min(Math.max(longestWord, 3) * 5.6 + 14, 110)
    });
  }
  const sumW = info.reduce(function (a, x) { return a + x.weight; }, 0);
  let widths = info.map(function (x) { return total * x.weight / sumW; });
  for (let iter = 0; iter < 5; iter++) {
    let deficit = 0;
    let flex = 0;
    widths.forEach(function (x, i) {
      if (x < info[i].min) deficit += info[i].min - x; else flex += x - info[i].min;
    });
    if (deficit <= 0 || flex <= 0) break;
    const k = Math.min(1, deficit / flex);
    widths = widths.map(function (x, i) {
      return x < info[i].min ? info[i].min : x - (x - info[i].min) * k;
    });
  }
  return widths;
}

function applyWidths_(table, data) {
  try {
    const w = colWidths_(data, CONTENT_W);
    for (let c = 0; c < w.length; c++) table.setColumnWidth(c, w[c]);
  } catch (e) { /* biarkan lebar bawaan */ }
}

/** Kolom yang isinya pendek semua (No, Cek, Bobot, Skor, Kunci...) diratakan ke tengah. */
function centerColumns_(data, start) {
  const cols = data[0].length;
  const out = [];
  for (let c = 0; c < cols; c++) {
    let max = 0;
    for (let r = start; r < data.length; r++) max = Math.max(max, String(data[r][c] || '').length);
    out.push(cols > 1 && data.length > start && max <= 14);
  }
  return out;
}

function headerColor_(h) {
  const m = String(h).match(/^Skor\s*([1-4])\b/i);
  if (m) return { '4': '#14532d', '3': '#2f7d4f', '2': '#B7791F', '1': '#B4501F' }[m[1]];
  return WARNA.utama;
}

function stageColor_(text) {
  if (/tahap\s*1/i.test(text)) return '#D5EBDC';
  if (/tahap\s*2/i.test(text)) return '#C2E2CC';
  if (/tahap\s*3/i.test(text)) return '#AEDBBB';
  if (/awal|penutup/i.test(text)) return '#FDF0CC';
  return WARNA.muda;
}

/** Sel kolom pertama tabel langkah pembelajaran (Kegiatan Awal/Inti/Penutup). */
function styleStageCell_(cell) {
  cell.setBackgroundColor(stageColor_(cell.getText()));
  alignCell_(cell, DocumentApp.HorizontalAlignment.CENTER);
  const tx = textOf_(cell);
  if (!tx) return;
  try {
    let pos = 0;
    tx.getText().split(/\n|\u000b/).forEach(function (line, idx) {
      const end = pos + line.length - 1;
      if (line.length) {
        if (idx === 0) {
          tx.setBold(pos, end, true).setFontSize(pos, end, 11).setForegroundColor(pos, end, WARNA.utama);
        } else if (/^tahap/i.test(line)) {
          tx.setBold(pos, end, true).setFontSize(pos, end, 10).setForegroundColor(pos, end, WARNA.sedang);
        } else if (/menit/i.test(line) || /^sintaks/i.test(line)) {
          tx.setBold(pos, end, true).setForegroundColor(pos, end, WARNA.emasTua);
        } else {
          tx.setItalic(pos, end, true).setFontSize(pos, end, 9).setForegroundColor(pos, end, WARNA.abu);
        }
      }
      pos += line.length + 1;
    });
  } catch (e) { /* abaikan */ }
}

/** Sel aktivitas: label sebelum ":" ditebalkan per baris, penanda INTROFLEX disorot. */
function styleActivityCell_(cell) {
  const tx = textOf_(cell);
  if (!tx) return;
  superscript_(tx);
  try {
    let pos = 0;
    tx.getText().split(/\n|\u000b/).forEach(function (line) {
      const i = line.indexOf(':');
      if (i > 1 && i <= 90) {
        tx.setBold(pos, pos + i, true).setForegroundColor(pos, pos + i, WARNA.utama);
      }
      pos += line.length + 1;
    });
  } catch (e) { /* abaikan */ }
  markText_(tx);
}

function renderTable_(body, b) {
  const headers = (Array.isArray(b.headers) ? b.headers : []).map(function (h) { return s_(h); });
  const cols = headers.length || ((b.rows && b.rows[0]) ? normRow_(b.rows[0]).length : 1);
  const data = [];
  if (headers.length) data.push(headers);
  (b.rows || []).forEach(function (row) {
    const rr = normRow_(row);
    const r = [];
    for (let c = 0; c < cols; c++) r.push(s_(rr[c]));
    data.push(r);
  });
  if (!data.length) return;

  const hasHead = headers.length > 0;
  const start = hasHead ? 1 : 0;
  const isStage = hasHead && cols === 2 && /^tahap/i.test(headers[0]);
  const isCek = hasHead && /^cek$/i.test(headers[0]);

  const table = body.appendTable(data);
  styleTable_(table, 10);
  if (isStage) {
    try { table.setColumnWidth(0, 118); table.setColumnWidth(1, CONTENT_W - 118); } catch (e) { /* abaikan */ }
  } else {
    applyWidths_(table, data);
  }

  const center = centerColumns_(data, start);

  // Sel jawaban yang hanya berisi titik-titik dikosongkan (rapi, tidak membungkus); tinggi baris dijaga
  for (let r0 = start; r0 < table.getNumRows(); r0++) {
    let blank = false;
    for (let c0 = 0; c0 < cols; c0++) {
      if (/^[.\s…]{3,}$/.test(data[r0][c0])) {
        try { table.getRow(r0).getCell(c0).setText(''); blank = true; } catch (e) { /* abaikan */ }
      }
    }
    if (blank) {
      try { table.getRow(r0).setMinimumHeight(28); } catch (e2) { /* abaikan */ }
    }
  }

  // Header tabel
  if (hasHead) {
    for (let c = 0; c < cols; c++) {
      const hc = table.getRow(0).getCell(c);
      hc.setBackgroundColor(headerColor_(headers[c])).setForegroundColor('#FFFFFF').setBold(true).setFontSize(10);
      try { hc.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER); } catch (e) { /* abaikan */ }
      alignCell_(hc, DocumentApp.HorizontalAlignment.CENTER);
    }
  }

  // Badan tabel
  for (let r = start; r < table.getNumRows(); r++) {
    const row = table.getRow(r);
    const bg = ((r - start) % 2 === 1) ? WARNA.zebra : '#FFFFFF';
    for (let c = 0; c < cols; c++) {
      const cell = row.getCell(c);
      cell.setBackgroundColor(bg);
      if (isStage) {
        if (c === 0) styleStageCell_(cell); else { styleActivityCell_(cell); justifyCell_(cell); }
      } else {
        const tx0 = textOf_(cell);
        superscript_(tx0);
        markText_(tx0);
        if (center[c]) alignCell_(cell, DocumentApp.HorizontalAlignment.CENTER); else justifyCell_(cell);
      }
    }
  }

  // Kolom pertama berisi label (Aspek, Kriteria, Istilah, ...)
  if (hasHead && !isStage && !isCek && /^(tahap|aspek|kriteria|istilah)/i.test(headers[0])) {
    for (let r = 1; r < table.getNumRows(); r++) {
      table.getRow(r).getCell(0).setBold(true).setForegroundColor(WARNA.utama).setBackgroundColor(WARNA.muda);
    }
  }

  // Tabel 8DPL + SKL JSIT: sisi yang dicentang (☑) disorot, yang tidak (☐) diredam
  if (isCek && cols >= 5) {
    for (let r2 = start; r2 < table.getNumRows(); r2++) {
      const row2 = table.getRow(r2);
      const on0 = String(data[r2][0]).indexOf('☑') >= 0;   // 8DPL
      const on2 = String(data[r2][2]).indexOf('☑') >= 0;   // SKL JSIT
      const sisi = [on0, on0, on2, on2, on0 || on2];
      for (let c2 = 0; c2 < 5; c2++) {
        const cl = row2.getCell(c2);
        if (sisi[c2]) cl.setBackgroundColor('#E3F4E8'); else cl.setForegroundColor(WARNA.abu);
      }
      if (on0) row2.getCell(1).setBold(true).setForegroundColor(WARNA.utama);
      if (on2) row2.getCell(3).setBold(true).setForegroundColor(WARNA.utama);
      [0, 2].forEach(function (c3) {
        const on = (c3 === 0) ? on0 : on2;
        row2.getCell(c3).setFontSize(14).setBold(true).setForegroundColor(on ? WARNA.utama : '#9CA3AF');
      });
    }
  }

  spacer_(body, 6);
}

/**
 * Daftar tetap 8DPL beserta pasangannya pada SKL JSIT Edisi 5.0 (6 dimensi).
 * Komunikasi dan Kesehatan tidak punya pasangan SKL sendiri ("—").
 */
const DIM_CEK = [
  { re: /keimanan|ketakwaan/i, dpl: 'Keimanan & Ketakwaan kepada Tuhan YME', skl: 'Beriman, bertakwa kepada Tuhan YME, dan berakhlak mulia' },
  { re: /kewargaan/i, dpl: 'Kewargaan', skl: 'Inklusif, berbudaya, dan nasionalis' },
  { re: /kolaborasi/i, dpl: 'Kolaborasi', skl: 'Berukhuwah dan peduli' },
  { re: /komunikasi/i, dpl: 'Komunikasi', skl: '— (tercakup pada Berukhuwah dan peduli)' },
  { re: /kemandirian/i, dpl: 'Kemandirian', skl: 'Berkepribadian yang matang' },
  { re: /kesehatan/i, dpl: 'Kesehatan', skl: '— (tercakup pada Berkepribadian yang matang)' },
  { re: /penalaran|kritis/i, dpl: 'Penalaran Kritis', skl: 'Cerdas, bernalar kritis, dan digital' },
  { re: /kreativitas|kreatif/i, dpl: 'Kreativitas', skl: 'Kreatif dan terampil' }
];

function dimIndex_(label) {
  const t = String(label || '');
  for (let i = 0; i < DIM_CEK.length; i++) if (DIM_CEK[i].re.test(t)) return i;
  return -1;
}

/**
 * Tabel 8DPL + SKL JSIT tiap pertemuan:
 *  - SEMUA 8 dimensi 8DPL dan SEMUA 6 dimensi SKL JSIT selalu ditulis (8 baris, urutan tetap);
 *  - centang (☑) murni berdasarkan relevansi menurut AI; kode TIDAK memaksa centang dimensi apa pun;
 *  - centang tanpa bukti aktivitas (kolom Praktik kosong atau "—") dibatalkan menjadi ☐;
 *  - centang SKL mengikuti centang 8DPL, dan baris SKL "—" tidak pernah dicentang.
 */
function enforceCek_(sections) {
  (sections || []).forEach(function (sec) {
    (sec.blocks || []).forEach(function (b) {
      if (!b || b.type !== 'table' || !b.headers || b.headers.length < 5) return;
      if (!/^cek$/i.test(String(b.headers[0]))) return;

      // Baca pilihan AI: dimensi tercentang + teks praktiknya
      const prak = {};
      const on = {};
      (b.rows || []).forEach(function (r0) {
        const row = normRow_(r0);
        const i = dimIndex_(row[1]);
        if (i < 0) return;
        const txt = String(row[4] || '').trim();
        const ada = txt && !/^[—–-]+$/.test(txt);
        if (ada) prak[i] = txt;
        const cek = String(row[0]).indexOf('☑') >= 0 || String(row[2]).indexOf('☑') >= 0;
        if (cek && ada) on[i] = true;   // relevan hanya bila ada bukti aktivitas pada kolom Praktik
      });

      // Susun ulang 8 baris tetap
      b.rows = DIM_CEK.map(function (d, i) {
        const aktif = !!on[i];
        const adaPasangan = !/^[—–-]/.test(d.skl);
        return [aktif ? '☑' : '☐', d.dpl, (aktif && adaPasangan) ? '☑' : '☐', d.skl, aktif ? prak[i] : '—'];
      });
    });
  });
}

/** Kotak satu sel (sorotan) dengan latar & garis berwarna. Mengembalikan sel-nya. */
function calloutBox_(body, text, o) {
  const tb = body.appendTable([[text]]);
  tb.setFontFamily('Arial');
  try { tb.setBorderColor(o.border).setBorderWidth(o.bw || 1); } catch (e) { /* abaikan */ }
  const cell = tb.getRow(0).getCell(0);
  cell.setBackgroundColor(o.bg).setForegroundColor(o.fg).setFontSize(o.size || 10.5).setBold(!!o.bold).setItalic(false);
  cell.setPaddingTop(7).setPaddingBottom(7).setPaddingLeft(10).setPaddingRight(10);
  tightCell_(cell);
  spacer_(body, 4);
  return cell;
}

/** Banner judul dokumen: bilah hijau + garis emas tipis. */
function renderBanner_(body, t, f) {
  const lines = ['PERANGKAT AJAR • KURIKULUM MERDEKA', t.docTitle].concat(t.subtitle(f).filter(Boolean));
  const tb = body.appendTable([[lines[0]], ['']]);
  tb.setBorderWidth(0);
  tb.setFontFamily('Arial');
  const c0 = tb.getRow(0).getCell(0);
  c0.setBackgroundColor(WARNA.utama);
  c0.setPaddingTop(16).setPaddingBottom(14).setPaddingLeft(14).setPaddingRight(14);
  for (let i = 1; i < lines.length; i++) c0.appendParagraph(lines[i]);
  eachPara_(c0, function (p, i) {
    p.setAlignment(DocumentApp.HorizontalAlignment.CENTER).setSpacingBefore(0).setSpacingAfter(i === 1 ? 5 : 2);
    const tx = p.editAsText();
    tx.setFontFamily('Arial').setItalic(false).setUnderline(false);
    if (i === 0) tx.setFontSize(8.5).setBold(true).setForegroundColor('#F5D77A');
    else if (i === 1) tx.setFontSize(17).setBold(true).setForegroundColor('#FFFFFF');
    else tx.setFontSize(9.5).setBold(false).setForegroundColor('#D1E7D8');
  });
  // Garis emas
  const strip = tb.getRow(1);
  try { strip.setMinimumHeight(5); } catch (e) { /* abaikan */ }
  const c1 = strip.getCell(0);
  c1.setBackgroundColor(WARNA.emas).setPaddingTop(0).setPaddingBottom(0).setPaddingLeft(0).setPaddingRight(0);
  const sp = c1.getChild(0).asParagraph();
  const a = {};
  a[DocumentApp.Attribute.FONT_SIZE] = 2;
  sp.setAttributes(a);
  sp.setSpacingBefore(0).setSpacingAfter(0).setLineSpacing(1);
  spacer_(body, 6);
}

/** Judul bagian: bilah hijau dengan lencana emas (huruf "A", "B", atau "LAMPIRAN 1A"). */
function renderSectionHeading_(body, heading, afterBreak) {
  if (!afterBreak) spacer_(body, 5);
  let left = null;
  let title = heading;
  let widths = null;
  let badgeSize = 14;
  const m2 = heading.match(/^(LAMPIRAN\s+[^:]+?)\s*:\s*(.+)$/i);
  const m1 = heading.match(/^([A-Z])\.\s+(.+)$/);
  if (m2) {
    left = m2[1].toUpperCase(); title = m2[2]; widths = [96, CONTENT_W - 96]; badgeSize = 9.5;
  } else if (m1) {
    left = m1[1]; title = m1[2]; widths = [34, CONTENT_W - 34];
  }
  const tb = body.appendTable([left ? [left, title] : [title]]);
  tb.setBorderWidth(0);
  tb.setFontFamily('Arial');
  const row = tb.getRow(0);
  for (let c = 0; c < row.getNumCells(); c++) {
    const cell = row.getCell(c);
    const isBadge = !!left && c === 0;
    cell.setBackgroundColor(isBadge ? WARNA.emas : WARNA.utama)
      .setForegroundColor('#FFFFFF').setBold(true).setItalic(false)
      .setFontSize(isBadge ? badgeSize : (m2 ? 11.5 : 12.5));
    cell.setPaddingTop(7).setPaddingBottom(7).setPaddingLeft(isBadge ? 4 : 10).setPaddingRight(isBadge ? 4 : 10);
    try { cell.setVerticalAlignment(DocumentApp.VerticalAlignment.CENTER); } catch (e) { /* abaikan */ }
    if (isBadge) alignCell_(cell, DocumentApp.HorizontalAlignment.CENTER);
    tightCell_(cell);
  }
  if (widths) {
    try { tb.setColumnWidth(0, widths[0]); tb.setColumnWidth(1, widths[1]); } catch (e2) { /* abaikan */ }
  }
  spacer_(body, 4);
}

function buildDoc_(t, f, sections) {
  const stamp = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy-MM-dd HH:mm');
  const name = (t.short + ' - ' + f.mapel + ' - ' + f.topik).slice(0, 90) + ' (' + stamp + ')';
  const doc = DocumentApp.create(name);
  const body = doc.getBody();
  const first = body.getChild(0);

  body.setPageWidth(PAGE_W).setPageHeight(PAGE_H);
  body.setMarginTop(MARGIN_TB).setMarginBottom(MARGIN_TB).setMarginLeft(MARGIN_LR).setMarginRight(MARGIN_LR);
  const base = {};
  base[DocumentApp.Attribute.FONT_FAMILY] = 'Arial';
  base[DocumentApp.Attribute.FONT_SIZE] = 11;
  base[DocumentApp.Attribute.FOREGROUND_COLOR] = WARNA.teks;
  body.setAttributes(base);

  // Banner judul
  renderBanner_(body, t, f);

  // Tabel identitas
  const dash = function (v) { return v ? v : '-'; };
  const ident = [
    ['Satuan Pendidikan', dash(f.sekolah), 'Mata Pelajaran', dash(f.mapel)],
    ['Nama Penyusun', dash(f.guru), 'Kelas / Fase / Smt', dash(f.kelas)],
    ['Topik / Materi', dash(f.topik), 'Alokasi Waktu', dash(f.alokasi)],
    ['Tahun Pelajaran', dash(f.tahun), 'Kekhasan Lokal', dash(f.lokal)]
  ];
  const it = body.appendTable(ident);
  styleTable_(it, 10);
  for (let r = 0; r < ident.length; r++) {
    [0, 2].forEach(function (c) {
      const cell = it.getRow(r).getCell(c);
      cell.setBackgroundColor(WARNA.muda);
      cell.setBold(true);
      cell.setForegroundColor(WARNA.utama);
    });
  }
  [118, 123, 118, 124].forEach(function (w, c) { it.setColumnWidth(c, w); });
  spacer_(body, 6);

  // Isi
  sections.forEach(function (sec) { renderSection_(body, sec); });

  // Tanda tangan (khusus RPP)
  if (t.signature) renderSignature_(body, f);

  try {
    if (first.getType() === DocumentApp.ElementType.PARAGRAPH &&
        first.asParagraph().getText() === '' && body.getNumChildren() > 1) {
      first.removeFromParent();
    }
  } catch (e) { /* abaikan */ }

  // Footer
  try {
    const ft = doc.addFooter();
    const fp = ft.getParagraphs()[0] || ft.appendParagraph('');
    fp.setText([f.sekolah, t.short, f.topik].filter(Boolean).join('  •  '));
    fp.setAlignment(DocumentApp.HorizontalAlignment.CENTER);
    fp.editAsText().setFontFamily('Arial').setFontSize(8).setBold(false).setForegroundColor(WARNA.abu);
  } catch (e) { /* abaikan */ }

  doc.saveAndClose();
  polishLayout_(doc.getId());

  // Pindahkan ke folder penyimpanan milik pengguna (lihat Storage.gs)
  moveToFolder_(doc.getId(), /^Media/.test(t.short) ? 'Media' : t.short);

  return { url: doc.getUrl(), name: name };
}

function renderSection_(body, sec) {
  if (sec.pageBreakBefore) body.appendPageBreak();
  const heading = s_(sec.heading);
  if (heading) renderSectionHeading_(body, heading, !!sec.pageBreakBefore);
  (sec.blocks || []).forEach(function (b) { renderBlock_(body, b); });
}

function renderBlock_(body, b) {
  const type = b && b.type;
  if (type === 'subheading') {
    const text = s_(b.text);
    if (!text) return;
    if (/^Pertemuan\s+\d/i.test(text)) {
      // Penanda pertemuan: kotak sorotan
      calloutBox_(body, '► ' + text, { bg: WARNA.krem, border: WARNA.emas, fg: WARNA.utama, size: 11.5, bold: true, bw: 1 });
      return;
    }
    const p = body.appendParagraph('■  ' + text);
    p.setHeading(DocumentApp.ParagraphHeading.HEADING2);
    p.setSpacingBefore(10).setSpacingAfter(3);
    const tx = p.editAsText();
    tx.setFontFamily('Arial').setFontSize(11.5).setBold(true).setItalic(false).setForegroundColor(WARNA.utama);
    tx.setForegroundColor(0, 0, WARNA.emas).setFontSize(0, 0, 9);
    keepNext_(p);
  } else if (type === 'paragraph') {
    const text = s_(b.text).replace(/^Komitmen saya/i, 'Komitmen saya');
    if (/^Kelompok\s*\/\s*Nama/i.test(text)) {
      const cell = calloutBox_(body, text, { bg: WARNA.muda, border: WARNA.garis, fg: WARNA.teks, size: 10.5, bw: 0.75 });
      boldLead_(textOf_(cell), 80);
      return;
    }
    if (/^Komitmen saya/i.test(text)) {
      const cell2 = calloutBox_(body, text, { bg: WARNA.krem, border: WARNA.emas, fg: WARNA.teks, size: 10.5, bw: 1 });
      boldLead_(textOf_(cell2), 80, WARNA.emasTua);
      return;
    }
    const p2 = body.appendParagraph(text);
    p2.setHeading(DocumentApp.ParagraphHeading.NORMAL);
    // Paragraf narasi rata kiri-kanan (justify); teks bergaris-baru (soal + opsi) tetap rata kiri agar rapi
    p2.setAlignment(/[\n\u000b]/.test(text) ? DocumentApp.HorizontalAlignment.LEFT : DocumentApp.HorizontalAlignment.JUSTIFY);
    p2.setSpacingBefore(0).setSpacingAfter(6).setLineSpacing(1.15);
    if (text) {
      const tx2 = p2.editAsText();
      plainText_(tx2, 11);
      superscript_(tx2);
      // Soal bernomor: nomor ditebalkan
      const qm = text.match(/^(\d+\.)\s/);
      if (qm && /\nA\.\s/.test(text)) {
        tx2.setBold(0, qm[1].length - 1, true).setForegroundColor(0, qm[1].length - 1, WARNA.utama);
      }
      markText_(tx2);
    }
  } else if (type === 'bullets' || type === 'numbered') {
    (b.items || []).forEach(function (item) {
      const li = body.appendListItem(s_(item));
      li.setHeading(DocumentApp.ParagraphHeading.NORMAL);
      li.setGlyphType(type === 'bullets' ? DocumentApp.GlyphType.BULLET : DocumentApp.GlyphType.NUMBER);
      li.setSpacingBefore(0).setSpacingAfter(3).setLineSpacing(1.15);
      try { li.setAlignment(/[\n\u000b]/.test(s_(item)) ? DocumentApp.HorizontalAlignment.LEFT : DocumentApp.HorizontalAlignment.JUSTIFY); } catch (eAl) { /* abaikan */ }
      try { li.setIndentStart(36).setIndentFirstLine(18); } catch (e) { /* abaikan */ }
      if (s_(item)) {
        const tx3 = li.editAsText();
        plainText_(tx3, 11);
        superscript_(tx3);
        boldLead_(tx3, 70);
        markText_(tx3);
      }
    });
    spacer_(body, 3);
  } else if (type === 'table') {
    renderTable_(body, b);
  }
}

function renderSignature_(body, f) {
  const tahun = Utilities.formatDate(new Date(), 'Asia/Jakarta', 'yyyy');
  const dots = '...........................................................';
  const normNama = function (v) { return String(v || '').toLowerCase().replace(/[^a-z]/g, ''); };
  // Nama yang DIKETIK guru di formulir selalu ditampilkan. Pengecualian hanya untuk nama hasil ekstraksi AI
  // (mode konversi) yang ternyata sama dengan nama guru.
  const kepalaNama = f.kepala && !(f.kepalaDariAI && normNama(f.kepala) === normNama(f.guru)) ? f.kepala : '';
  const left = 'Mengetahui,\nKepala ' + (f.sekolah || 'Sekolah') + '\n\n\n\n' + (kepalaNama || dots) + '\nNIY / NIP. ..........................';
  const right = (f.kota || dots.slice(0, 20)) + ', ............................... ' + tahun +
    '\nGuru Mata Pelajaran ' + f.mapel + '\n\n\n\n' + (f.guru || dots) + '\nNIY / NIP. ..........................';
  spacer_(body, 12);
  const tb = body.appendTable([[left, right]]);
  tb.setBorderWidth(0);
  styleTable_(tb, 10.5);
  try { tb.setBorderWidth(0); } catch (e) { /* abaikan */ }
  tb.setColumnWidth(0, CONTENT_W / 2);
  tb.setColumnWidth(1, CONTENT_W / 2);
  for (let c = 0; c < 2; c++) {
    const cell = tb.getRow(0).getCell(c);
    cell.setBackgroundColor('#FFFFFF');
    alignCell_(cell, DocumentApp.HorizontalAlignment.CENTER);
  }
}
