import { SUPABASE_URL, SUPABASE_ANON_KEY, PHOTO_BUCKET } from "./config.js";
import { KIB_SCHEMAS, KIB_LIST, emptyRecord } from "./schemas.js";
import { BREBES_LOGO_DATA_URL, SCHOOL_LOGO_DATA_URL } from "./logo.js";
import { exportKibExcel, exportKibPdf, RUANG_SEMUA, RUANG_PER } from "./export-kib.js";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);

const PAGE_SIZE = 15;

// Menyimpan File foto yang baru dipilih tapi belum diunggah, per field key,
// selama modal tambah/edit terbuka. Direset tiap modal dibuka/ditutup.
let pendingPhotoFiles = {};

// ---------- state ----------
let activeKibKey = "A";
let currentView = "dashboard"; // "dashboard" | "data" | "stiker" | "pinjam" | "pegawai"
let page = 0;
let search = "";
let totalCount = 0;
let editingRow = null; // record currently in the add/edit modal
let editingGroupIds = null; // saat mengedit satu grup sekaligus: daftar id unit yang akan ikut diupdate
let editingOriginalQty = 1; // jumlah unit sebelum diedit (1 untuk edit satuan, jumlah grup untuk edit grup), dipakai untuk mendeteksi penambahan/pengurangan unit saat submit
let deleteTarget = null;
let groupedView = true; // tampilan tabel dikelompokkan otomatis berdasarkan Nama Barang

// ---------- state: cetak stiker ----------
let stikerKibKey = "A";
let stikerRows = []; // seluruh baris KIB terpilih (dimuat sekali per pilihan KIB)
let stikerSelectedIds = new Set(); // id baris yang dicentang untuk dicetak
let stikerSearch = "";
let stikerFilterJudul = ""; // filter dropdown: nama barang / judul buku persis
let stikerFilterTahun = ""; // filter dropdown: tahun persis
const STIKER_LOKASI_STORAGE_KEY = "stiker_nomor_lokasi";

// ---------- konfigurasi warna stiker per rentang tahun ----------
// Warna diatur lewat panel "🎨 Warna per Tahun" di halaman Cetak Stiker
// (disimpan di localStorage browser), jadi tidak perlu edit kode lagi.
// DEFAULT di bawah cuma dipakai kalau belum pernah diatur / saat tombol
// "Kembalikan Bawaan" ditekan.
// - from     : tahun mulai rentang ini berlaku (wajib diisi).
// - to       : tahun akhir rentang (inklusif). `null` = "seterusnya" (tidak
//              ada batas atas) sampai ada rentang lain yang menimpanya.
// - bgTop    : warna gradasi bagian ATAS stiker (kode HEX, mis. "#ffffff").
// - bgMiddle : warna gradasi bagian TENGAH stiker (kode HEX).
// - bgBottom : warna gradasi bagian BAWAH stiker (kode HEX).
// - text     : warna teks, garis pembatas, dan bingkai stiker (kode HEX).
// Kalau ada beberapa rentang yang tumpang tindih, yang paling akhir dalam
// daftar yang menang.
const STIKER_DEFAULT_COLOR_RULES = [
  { from: 2023, to: null, bgTop: "#ffffff", bgMiddle: "#ffffff", bgBottom: "#ffffff", text: "#0f2f7a", head: "#0f2f7a", headText: "#ffffff" }, // 2023-sekarang: putih polos
];
const STIKER_DEFAULT_COLOR = { bgTop: "#ffffff", bgMiddle: "#ffffff", bgBottom: "#ffffff", text: "#0f2f7a", head: "#0f2f7a", headText: "#ffffff" };
const STIKER_COLOR_RULES_STORAGE_KEY = "stiker_warna_tahun_rules";

// Aturan warna yang sedang aktif dipakai (dimuat dari localStorage kalau
// user pernah menyimpan lewat panel; kalau belum, pakai bawaan di atas).
let stikerYearColorRules = loadStikerYearColorRules();
// Salinan kerja yang sedang diedit di dalam modal panel warna (belum
// disimpan sampai tombol "Simpan" ditekan).
let stikerColorRulesDraft = [];

function loadStikerYearColorRules() {
  try {
    const raw = localStorage.getItem(STIKER_COLOR_RULES_STORAGE_KEY);
    if (!raw) return STIKER_DEFAULT_COLOR_RULES.map((r) => ({ ...r }));
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || parsed.length === 0) return STIKER_DEFAULT_COLOR_RULES.map((r) => ({ ...r }));
    return parsed
      .filter((r) => r && Number.isFinite(Number(r.from)))
      .map((r) => {
        // Kompatibel dengan data lama yang cuma punya 1 warna latar (`bg`):
        // dipakai sebagai warna atas/tengah/bawah supaya tetap tampil sama
        // (gradasi rata/flat) sampai user mengatur ulang jadi gradasi asli.
        const legacyBg = r.bg || STIKER_DEFAULT_COLOR.bgTop;
        return {
          from: Number(r.from),
          to: r.to === null || r.to === "" || r.to === undefined ? null : Number(r.to),
          bgTop: r.bgTop || legacyBg,
          bgMiddle: r.bgMiddle || legacyBg,
          bgBottom: r.bgBottom || legacyBg,
          text: r.text || STIKER_DEFAULT_COLOR.text,
          // aturan lama belum punya warna kop: pakai tampilan sebelumnya
          head: r.head || r.text || STIKER_DEFAULT_COLOR.head,
          headText: r.headText || r.bgTop || legacyBg,
        };
      });
  } catch {
    return STIKER_DEFAULT_COLOR_RULES.map((r) => ({ ...r }));
  }
}

// Mencari aturan warna yang cocok untuk satu tahun (lihat stikerYearColorRules
// di atas). Kalau tahun tidak cocok rentang manapun / tidak diketahui,
// dipakai STIKER_DEFAULT_COLOR.
function getStikerYearColor(year) {
  const y = parseInt(year, 10);
  if (!Number.isNaN(y)) {
    let match = null;
    for (const rule of stikerYearColorRules) {
      if (y >= rule.from && (rule.to === null || rule.to === undefined || y <= rule.to)) {
        match = rule;
      }
    }
    if (match) return { bgTop: match.bgTop, bgMiddle: match.bgMiddle, bgBottom: match.bgBottom, text: match.text, head: match.head, headText: match.headText };
  }
  return STIKER_DEFAULT_COLOR;
}

// "#rrggbb" -> [r,g,b] (dipakai jsPDF, yang butuh array angka, bukan string HEX)
function hexToRgbArray(hex) {
  const clean = (hex || "#000000").replace("#", "");
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  return [r, g, b];
}

// ---------- DOM refs ----------
const loginScreen = document.getElementById("loginScreen");
const appShell = document.getElementById("appShell");
const loginForm = document.getElementById("loginForm");
const loginError = document.getElementById("loginError");
const loginBtn = document.getElementById("loginBtn");
const userEmailLabel = document.getElementById("userEmailLabel");
const logoutBtn = document.getElementById("logoutBtn");
const sidebarNav = document.getElementById("sidebarNav");
const pageTitle = document.getElementById("pageTitle");
const pageDesc = document.getElementById("pageDesc");
const searchInput = document.getElementById("searchInput");
const groupToggleBtn = document.getElementById("groupToggleBtn");
const addBtn = document.getElementById("addBtn");
const exportExcelBtn = document.getElementById("exportExcelBtn");
const exportPdfBtn = document.getElementById("exportPdfBtn");
const exportRuangSelect = document.getElementById("exportRuangSelect");
const importFileInput = document.getElementById("importFileInput");
const errorBox = document.getElementById("errorBox");
const tableHeadRow = document.getElementById("tableHeadRow");
const tableBody = document.getElementById("tableBody");
const prevPageBtn = document.getElementById("prevPageBtn");
const nextPageBtn = document.getElementById("nextPageBtn");
const pageInfo = document.getElementById("pageInfo");
const pagination = document.getElementById("pagination");

// Cetak Stiker
const dashboardView = document.getElementById("dashboardView");
const dashboardNavBtn = document.getElementById("dashboardNavBtn");
const dashboardStats = document.getElementById("dashboardStats");
const dashboardBars = document.getElementById("dashboardBars");
const dashboardRefreshBtn = document.getElementById("dashboardRefreshBtn");
const refreshBtn = document.getElementById("refreshBtn");
const dataView = document.getElementById("dataView");
const stikerView = document.getElementById("stikerView");
const stikerNavBtn = document.getElementById("stikerNavBtn");
const stikerKibSelect = document.getElementById("stikerKibSelect");
const stikerLokasiInput = document.getElementById("stikerLokasiInput");
const stikerSearchInput = document.getElementById("stikerSearchInput");
const stikerFilterJudulSelect = document.getElementById("stikerFilterJudul");
const stikerFilterTahunSelect = document.getElementById("stikerFilterTahun");
const stikerSelectAllCheckbox = document.getElementById("stikerSelectAllCheckbox");
const stikerListBody = document.getElementById("stikerListBody");
const stikerLastColHeader = document.getElementById("stikerLastColHeader");
const stikerErrorBox = document.getElementById("stikerErrorBox");
const stikerPreview = document.getElementById("stikerPreview");
const stikerSelectedCount = document.getElementById("stikerSelectedCount");
const stikerGenerateBtn = document.getElementById("stikerGenerateBtn");
const stikerReviewBtn = document.getElementById("stikerReviewBtn");
const stikerReviewModalOverlay = document.getElementById("stikerReviewModalOverlay");
const stikerReviewModalClose = document.getElementById("stikerReviewModalClose");
const stikerReviewCloseBtn = document.getElementById("stikerReviewCloseBtn");
const stikerReviewPrintBtn = document.getElementById("stikerReviewPrintBtn");
const stikerReviewGrid = document.getElementById("stikerReviewGrid");
const stikerReviewCount = document.getElementById("stikerReviewCount");
const stikerColorSettingsBtn = document.getElementById("stikerColorSettingsBtn");
const stikerColorModalOverlay = document.getElementById("stikerColorModalOverlay");
const stikerColorModalClose = document.getElementById("stikerColorModalClose");
const stikerColorRulesList = document.getElementById("stikerColorRulesList");
const stikerColorAddRuleBtn = document.getElementById("stikerColorAddRuleBtn");
const stikerColorResetBtn = document.getElementById("stikerColorResetBtn");
const stikerColorSaveBtn = document.getElementById("stikerColorSaveBtn");

const formModalOverlay = document.getElementById("formModalOverlay");
const formModalTitle = document.getElementById("formModalTitle");
const formModalClose = document.getElementById("formModalClose");
const assetForm = document.getElementById("assetForm");
const formGrid = document.getElementById("formGrid");
const formCancelBtn = document.getElementById("formCancelBtn");
const formSaveBtn = document.getElementById("formSaveBtn");
const batchSection = document.getElementById("batchSection");
const batchQtyInput = document.getElementById("batchQtyInput");
const batchSectionLabel = document.getElementById("batchSectionLabel");
const batchSectionHint = document.getElementById("batchSectionHint");

const confirmModalOverlay = document.getElementById("confirmModalOverlay");
const confirmMessage = document.getElementById("confirmMessage");
const confirmCancelBtn = document.getElementById("confirmCancelBtn");
const confirmDeleteBtn = document.getElementById("confirmDeleteBtn");

const detailModalOverlay = document.getElementById("detailModalOverlay");
const detailModalTitle = document.getElementById("detailModalTitle");
const detailModalClose = document.getElementById("detailModalClose");
const detailModalBody = document.getElementById("detailModalBody");
const detailCloseBtn = document.getElementById("detailCloseBtn");

// Lightbox foto (review foto kwitansi / foto buku dalam ukuran penuh)
const imageLightboxOverlay = document.getElementById("imageLightboxOverlay");
const imageLightboxImg = document.getElementById("imageLightboxImg");
const imageLightboxCaption = document.getElementById("imageLightboxCaption");
const imageLightboxClose = document.getElementById("imageLightboxClose");

function openImageLightbox(url, label) {
  if (!url) return;
  imageLightboxImg.src = url;
  imageLightboxImg.alt = label || "Pratinjau foto";
  imageLightboxCaption.textContent = label || "";
  imageLightboxOverlay.style.display = "flex";
}

function closeImageLightbox() {
  imageLightboxOverlay.style.display = "none";
  imageLightboxImg.src = "";
}

imageLightboxClose.addEventListener("click", closeImageLightbox);
imageLightboxOverlay.addEventListener("click", (e) => {
  if (e.target === imageLightboxOverlay) closeImageLightbox();
});

// Delegasi klik: berlaku untuk semua thumbnail foto yang dirender sebagai
// HTML string (tabel & modal Detail) — termasuk foto kwitansi dan foto buku.
document.addEventListener("click", (e) => {
  const img = e.target.closest(".table-thumb, .detail-photo");
  if (img && img.src) openImageLightbox(img.src, img.alt);
});

// Mobile nav (hamburger drawer)
const hamburgerBtn = document.getElementById("hamburgerBtn");
const sidebarCloseBtn = document.getElementById("sidebarCloseBtn");
const sidebarOverlay = document.getElementById("sidebarOverlay");
const sidebarEl = document.getElementById("sidebar");

// ---------- logo (dipakai di login & sidebar) ----------
["loginLogo", "sidebarLogo", "mobileBrandLogo"].forEach((id) => {
  const el = document.getElementById(id);
  if (el) el.src = SCHOOL_LOGO_DATA_URL;
});

// ---------- mobile drawer nav ----------
function openMobileSidebar() {
  sidebarEl.classList.add("open");
  sidebarOverlay.classList.add("visible");
  hamburgerBtn.setAttribute("aria-expanded", "true");
  document.body.classList.add("no-scroll");
}
function closeMobileSidebar() {
  sidebarEl.classList.remove("open");
  sidebarOverlay.classList.remove("visible");
  hamburgerBtn.setAttribute("aria-expanded", "false");
  document.body.classList.remove("no-scroll");
}
hamburgerBtn?.addEventListener("click", () => {
  if (sidebarEl.classList.contains("open")) closeMobileSidebar();
  else openMobileSidebar();
});
sidebarCloseBtn?.addEventListener("click", closeMobileSidebar);
sidebarOverlay?.addEventListener("click", closeMobileSidebar);

function currentSchema() {
  return KIB_SCHEMAS[activeKibKey];
}

// ================= AUTH =================

supabase.auth.getSession().then(({ data }) => {
  if (data.session) showApp(data.session);
  else showLogin();
});

supabase.auth.onAuthStateChange((_event, session) => {
  if (session) showApp(session);
  else showLogin();
});

function showLogin() {
  loginScreen.style.display = "flex";
  appShell.style.display = "none";
  closeMobileSidebar();
}

const HALAMAN_KEY = "asetbmd_halaman";

function simpanHalaman() {
  localStorage.setItem(HALAMAN_KEY, currentView === "data" ? `data:${activeKibKey}` : currentView);
}

function showApp(session) {
  userEmailLabel.textContent = session.user.email;
  // Supabase memanggil ini lagi saat tab dibuka kembali / token diperbarui:
  // kalau aplikasi sudah tampil, jangan pindahkan pengguna dari halamannya.
  if (appShell.style.display === "flex") return;

  loginScreen.style.display = "none";
  appShell.style.display = "flex";
  buildSidebar();
  updateGroupToggleVisibility();
  // Setelah refresh, kembali ke halaman terakhir (bukan selalu dashboard).
  const terakhir = localStorage.getItem(HALAMAN_KEY) || "dashboard";
  const kib = terakhir.startsWith("data:") ? terakhir.slice(5) : null;
  if (terakhir === "stiker") showStikerView();
  else if (terakhir === "pinjam") showPinjamView();
  else if (terakhir === "pegawai") showPegawaiView();
  else if (kib && KIB_LIST.some((x) => x.key === kib)) openDashboardKib(kib);
  else showDashboardView();
}

loginForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  loginError.style.display = "none";
  loginBtn.disabled = true;
  loginBtn.textContent = "Memproses…";
  const email = document.getElementById("loginEmail").value;
  const password = document.getElementById("loginPassword").value;
  const { error } = await supabase.auth.signInWithPassword({ email, password });
  loginBtn.disabled = false;
  loginBtn.textContent = "Masuk";
  if (error) {
    const message = error.message || "Login gagal.";
    loginError.textContent = /invalid login credentials/i.test(message)
      ? "Email atau password tidak sesuai."
      : message;
    loginError.style.display = "block";
  }
});

logoutBtn.addEventListener("click", () => supabase.auth.signOut());

// ================= SIDEBAR =================

function buildSidebar() {
  sidebarNav.innerHTML = "";
  const dashBtn = document.createElement("button");
  dashBtn.className = "sidebar-item" + (currentView === "dashboard" ? " active" : "");
  dashBtn.innerHTML = `<span class="sidebar-letter">⌂</span><span>Dashboard</span>`;
  dashBtn.addEventListener("click", showDashboardView);
  sidebarNav.appendChild(dashBtn);
  const pegawaiBtn = document.createElement("button");
  pegawaiBtn.className = "sidebar-item" + (currentView === "pegawai" ? " active" : "");
  pegawaiBtn.innerHTML = `<span class="sidebar-letter">👥</span><span>Pegawai</span>`;
  pegawaiBtn.addEventListener("click", showPegawaiView);
  sidebarNav.appendChild(pegawaiBtn);
  KIB_LIST.forEach((s) => {
    const btn = document.createElement("button");
    btn.className = "sidebar-item" + (currentView === "data" && s.key === activeKibKey ? " active" : "");
    btn.innerHTML = `<span class="sidebar-letter">${s.key}</span><span>${s.title.replace(
      `KIB ${s.key} - `,
      ""
    )}</span>`;
    btn.addEventListener("click", () => {
      activeKibKey = s.key;
      page = 0;
      search = "";
      searchInput.value = "";
      showDataView();
      buildSidebar();
      updateGroupToggleVisibility();
      loadData();
      closeMobileSidebar();
    });
    sidebarNav.appendChild(btn);
  });
  stikerNavBtn.classList.toggle("active", currentView === "stiker");
}

// ================= VIEW SWITCHING (Data <-> Cetak Stiker) =================

function showDashboardView() {
  stopPindai();
  pinjamView.style.display = "none";
  pegawaiView.style.display = "none";
  pinjamNavBtn.classList.remove("active");
  currentView = "dashboard";
  simpanHalaman();
  dashboardView.style.display = "";
  dataView.style.display = "none";
  stikerView.style.display = "none";
  buildSidebar();
  closeMobileSidebar();
  loadDashboard();
}

function showDataView() {
  stopPindai();
  pinjamView.style.display = "none";
  pegawaiView.style.display = "none";
  pinjamNavBtn.classList.remove("active");
  currentView = "data";
  simpanHalaman();
  dashboardView.style.display = "none";
  dataView.style.display = "";
  stikerView.style.display = "none";
}

function showStikerView() {
  stopPindai();
  pinjamView.style.display = "none";
  pegawaiView.style.display = "none";
  pinjamNavBtn.classList.remove("active");
  currentView = "stiker";
  simpanHalaman();
  dashboardView.style.display = "none";
  dataView.style.display = "none";
  stikerView.style.display = "";
  buildSidebar();
  closeMobileSidebar();
  initStikerView();
}

stikerNavBtn.addEventListener("click", showStikerView);

// ================= PEMINJAMAN BUKU =================
const pinjamView = document.getElementById("pinjamView");
const pinjamNavBtn = document.getElementById("pinjamNavBtn");
const pinjamBody = document.getElementById("pinjamBody");
const pinjamFilter = document.getElementById("pinjamFilter");
const pinjamError = document.getElementById("pinjamError");

function showPinjamView() {
  currentView = "pinjam";
  simpanHalaman();
  dashboardView.style.display = "none";
  dataView.style.display = "none";
  stikerView.style.display = "none";
  pegawaiView.style.display = "none";
  pinjamView.style.display = "";
  buildSidebar();
  pinjamNavBtn.classList.add("active");
  closeMobileSidebar();
  loadPinjam();
}

async function loadPinjam() {
  const pesan = (teks) => (pinjamBody.innerHTML = `<tr><td class="muted center" colspan="9">${teks}</td></tr>`);
  pinjamError.style.display = "none";
  pesan("Memuat data…");
  perbaruiPilihan();
  const { data, error } = await fetchAllRows(() => {
    const q = supabase.from("peminjaman").select("*").order("tanggal_pinjam", { ascending: false }).order("id");
    return pinjamFilter.value ? q.is("tanggal_kembali", null) : q;
  });
  if (error) {
    pinjamError.textContent = `Gagal memuat: ${error.message}. Pastikan peminjaman.sql sudah dijalankan.`;
    pinjamError.style.display = "block";
    return pesan("Data tidak tersedia.");
  }
  if (!data.length) return pesan("Belum ada peminjaman.");
  pinjamBody.innerHTML = data.map((r) => `<tr>
    ${[r.nama_peminjam, r.judul || "-", r.nomor_register || "-", r.ruang || "-", tgl(r.tanggal_pinjam), tgl(r.batas_kembali) + (terlambat(r) ? " (terlambat)" : ""), tgl(r.tanggal_kembali)]
      .map((v) => `<td>${escapeHtml(v)}</td>`).join("")}
    <td>${r.tanggal_kembali ? "✔ Sudah kembali" : `<button class="btn-secondary small" data-kembali="${r.id}">Tandai kembali</button>`}</td>
    <td style="white-space:nowrap">
      <input type="checkbox" data-pilih="${r.id}" aria-label="Pilih data ${escapeHtml(r.nama_peminjam)}" />
      <button class="btn-secondary small" data-hapus="${r.id}" title="Hapus" aria-label="Hapus data ${escapeHtml(r.nama_peminjam)}">🗑️</button>
    </td>
  </tr>`).join("");
  perbaruiPilihan();
}

pinjamBody.addEventListener("click", async (e) => {
  const tombol = e.target.closest("[data-kembali]");
  if (!tombol) return;
  tombol.disabled = true;
  const { error } = await supabase.from("peminjaman")
    .update({ tanggal_kembali: new Date().toISOString() }).eq("id", tombol.dataset.kembali);
  if (error) {
    pinjamError.textContent = error.message;
    pinjamError.style.display = "block";
    tombol.disabled = false;
  } else loadPinjam();
});
const tgl = (v) => (v ? new Date(v).toLocaleDateString("id-ID") : "-");
// Tanggal lokal dalam format YYYY-MM-DD, n hari dari sekarang.
const hariKe = (n) => new Date(Date.now() + n * 86400000).toLocaleDateString("en-CA");
const terlambat = (r) => !r.tanggal_kembali && !!r.batas_kembali && r.batas_kembali < hariKe(0);

// ---------- scan buku untuk dipinjam / dikembalikan (hanya admin yang login) ----------
const pindaiBtn = document.getElementById("pindaiBtn");
const pindaiTeks = document.getElementById("pindaiTeks");
const pindaiHasil = document.getElementById("pindaiHasil");
let pemindai = null;

async function stopPindai() {
  const aktif = pemindai;
  pemindai = null;
  pindaiBtn.textContent = "📷 Scan buku";
  if (!aktif) return;
  try { await aktif.stop(); aktif.clear(); } catch (e) { console.warn(e); }
}

pindaiBtn.addEventListener("click", async () => {
  if (pemindai) return stopPindai();
  pindaiHasil.textContent = "";
  try {
    pemindai = new window.Html5Qrcode("pindaiKamera");
    pindaiBtn.textContent = "Tutup kamera";
    await pemindai.start({ facingMode: "environment" }, { fps: 10, qrbox: 220 }, (teks) => {
      if (!pemindai) return;
      stopPindai();
      bukaBuku(teks);
    });
  } catch (e) {
    console.error(e);
    pemindai = null;
    pindaiBtn.textContent = "📷 Scan buku";
    pindaiHasil.textContent = "Kamera tidak bisa dibuka. Izinkan akses kamera dan pastikan web dibuka lewat https.";
  }
});

pindaiTeks.addEventListener("keydown", (e) => {
  if (e.key !== "Enter") return;
  bukaBuku(pindaiTeks.value);
  pindaiTeks.value = "";
});

async function bukaBuku(teks) {
  let id, kib;
  try {
    const q = new URL(teks.trim()).searchParams;
    id = q.get("id");
    kib = (q.get("kib") || "e").toLowerCase();
  } catch { /* bukan alamat stiker */ }
  if (!id || kib !== "e") return (pindaiHasil.textContent = "Ini bukan stiker buku KIB E.");

  pindaiHasil.textContent = "Mencari buku…";
  const buku = await supabase.from(KIB_SCHEMAS.E.table).select("judul_buku,nomor_register,ruang").eq("id", id).maybeSingle();
  const aktif = await supabase.from("peminjaman").select("id,nama_peminjam,tanggal_pinjam,batas_kembali,tanggal_kembali").eq("aset_id", id).is("tanggal_kembali", null).maybeSingle();
  if (buku.error || aktif.error) return (pindaiHasil.textContent = `Gagal memuat: ${(buku.error || aktif.error).message}`);
  if (!buku.data) return (pindaiHasil.textContent = "Buku tidak ditemukan.");

  const b = buku.data;
  const info = `<p><strong>${escapeHtml(b.judul_buku || "-")}</strong><br>No. Register ${escapeHtml(b.nomor_register || "-")}, ${escapeHtml(b.ruang || "-")}</p>`;
  pindaiHasil.innerHTML = info + (aktif.data
    ? `<p>Sedang dipinjam ${escapeHtml(aktif.data.nama_peminjam)} sejak ${tgl(aktif.data.tanggal_pinjam)}.<br>Batas kembali ${tgl(aktif.data.batas_kembali)}${terlambat(aktif.data) ? " (terlambat)" : ""}.</p><button class="btn-primary" type="button">Tandai kembali</button>`
    : `<form class="pindai-baris"><input class="search-input" placeholder="Nama peminjam" aria-label="Nama peminjam" required minlength="2" maxlength="80"><label>Batas kembali <input type="date" class="search-input" required value="${hariKe(7)}" min="${hariKe(0)}"></label><button class="btn-primary">Pinjamkan</button></form>`);

  const selesai = (pesan) => {
    pindaiHasil.innerHTML = info + `<p>${escapeHtml(pesan)}</p>`;
    loadPinjam();
  };
  const form = pindaiHasil.querySelector("form");
  if (form) {
    form.querySelector("input").focus();
    form.onsubmit = async (e) => {
      e.preventDefault();
      form.querySelector("button").disabled = true;
      const nama = form.querySelector("input").value.trim();
      const batas = form.querySelector('input[type="date"]').value;
      const { data, error } = await supabase.rpc("pinjam_buku", { p_id: id, p_nama: nama, p_batas: batas });
      selesai(!error && data === "ok" ? `Tersimpan. Dipinjam oleh ${nama} pada ${tgl(Date.now())}, kembalikan paling lambat ${tgl(batas)}.`
        : data === "dipinjam" ? "Buku ini sudah dipinjam." : "Gagal menyimpan. Scan ulang dan coba lagi.");
    };
  } else {
    pindaiHasil.querySelector("button").onclick = async (e) => {
      e.target.disabled = true;
      const { error } = await supabase.from("peminjaman")
        .update({ tanggal_kembali: new Date().toISOString() }).eq("id", aktif.data.id);
      selesai(error ? `Gagal: ${error.message}` : `Buku sudah dikembalikan pada ${tgl(Date.now())}.`);
    };
  }
}


// ================= PEGAWAI =================
const pegawaiView = document.getElementById("pegawaiView");
const pegawaiBody = document.getElementById("pegawaiBody");
const pegawaiError = document.getElementById("pegawaiError");
const pegawaiCari = document.getElementById("pegawaiCari");
const pegawaiSemua = document.getElementById("pegawaiSemua");
const pegawaiHapusBtn = document.getElementById("pegawaiHapusBtn");
const pegawaiModalOverlay = document.getElementById("pegawaiModalOverlay");
const pegawaiForm = document.getElementById("pegawaiForm");
const pegawaiFormError = document.getElementById("pegawaiFormError");
const JABATAN_WARNA = { "Kepala Sekolah": "#0b6fd1", "Pengurus Barang Pembantu": "#3d95e6", Guru: "#2f9e6b", "Tata Usaha": "#8a5cd6" };
let pegawaiData = [];
let pegawaiPilih = new Set();
let pegawaiEditId = null;
let pegawaiMenuId = null;

function showPegawaiView() {
  stopPindai();
  currentView = "pegawai";
  simpanHalaman();
  dashboardView.style.display = "none";
  dataView.style.display = "none";
  stikerView.style.display = "none";
  pinjamView.style.display = "none";
  pinjamNavBtn.classList.remove("active");
  pegawaiView.style.display = "";
  buildSidebar();
  closeMobileSidebar();
  loadPegawai();
}

async function loadPegawai() {
  pegawaiError.style.display = "none";
  pegawaiBody.innerHTML = `<tr><td class="muted center" colspan="7">Memuat data…</td></tr>`;
  const { data, error } = await fetchAllRows(() => supabase.from("pegawai").select("*").order("created_at", { ascending: false }).order("id"));
  if (error) {
    pegawaiError.textContent = `Gagal memuat: ${error.message}. Pastikan pegawai.sql sudah dijalankan.`;
    pegawaiError.style.display = "block";
    pegawaiData = [];
    pegawaiBody.innerHTML = `<tr><td class="muted center" colspan="7">Data tidak tersedia.</td></tr>`;
    return;
  }
  pegawaiData = data;
  pegawaiPilih = new Set([...pegawaiPilih].filter((id) => data.some((r) => String(r.id) === id)));
  renderPegawai();
}

function pegawaiTersaring() {
  const k = pegawaiCari.value.trim().toLowerCase();
  return pegawaiData.filter((r) => !k || [r.nama_lengkap, r.nip, r.jabatan, r.no_telepon].join(" ").toLowerCase().includes(k));
}

function renderPegawai() {
  const L = pegawaiTersaring();
  document.getElementById("pegawaiJumlah").textContent = `Ditemukan ${L.length} data`;
  if (!L.length) {
    pegawaiBody.innerHTML = `<tr><td class="muted center" colspan="7">Tidak ada data lagi.</td></tr>`;
  } else {
    pegawaiBody.innerHTML = L.map((r) => {
      const id = String(r.id);
      return `<tr>
      <td><input type="checkbox" data-pg-pilih="${id}" ${pegawaiPilih.has(id) ? "checked" : ""} aria-label="Pilih ${escapeHtml(r.nama_lengkap)}" /></td>
      <td><b>${escapeHtml(r.nama_lengkap)}</b></td>
      <td class="muted">${escapeHtml(r.nip || "-")}</td>
      <td><span class="pegawai-badge" style="background:${JABATAN_WARNA[r.jabatan] || "#3d95e6"}">${escapeHtml(r.jabatan || "-")}</span></td>
      <td class="muted">${escapeHtml(r.no_telepon || "-")}</td>
      <td class="muted">${escapeHtml(formatTglPendek(r.created_at))}</td>
      <td class="pegawai-aksi"><button class="icon-btn" data-pg-menu="${id}" aria-label="Aksi ${escapeHtml(r.nama_lengkap)}" aria-haspopup="menu">⋮</button>
        ${pegawaiMenuId === id ? `<div class="pegawai-menu" role="menu"><button role="menuitem" data-pg-edit="${id}">✏️ Edit</button><button role="menuitem" data-pg-hapus="${id}">🗑️ Hapus</button></div>` : ""}</td>
    </tr>`;
    }).join("");
  }
  pegawaiSemua.checked = L.length > 0 && L.every((r) => pegawaiPilih.has(String(r.id)));
  pegawaiHapusBtn.style.display = pegawaiPilih.size ? "" : "none";
  pegawaiHapusBtn.textContent = `🗑️ Hapus Terpilih (${pegawaiPilih.size})`;
}

const formatTglPendek = (v) => (v ? new Date(v).toLocaleDateString("id-ID", { day: "numeric", month: "short", year: "numeric" }) : "-");

pegawaiBody.addEventListener("click", (e) => {
  const t = e.target.closest("button");
  if (!t) return;
  if (t.dataset.pgMenu) {
    pegawaiMenuId = pegawaiMenuId === t.dataset.pgMenu ? null : t.dataset.pgMenu;
    return renderPegawai();
  }
  if (t.dataset.pgEdit) return bukaFormPegawai(t.dataset.pgEdit);
  if (t.dataset.pgHapus) { pegawaiMenuId = null; return hapusPegawai([t.dataset.pgHapus]); }
});
pegawaiBody.addEventListener("change", (e) => {
  const c = e.target.closest("[data-pg-pilih]");
  if (!c) return;
  c.checked ? pegawaiPilih.add(c.dataset.pgPilih) : pegawaiPilih.delete(c.dataset.pgPilih);
  renderPegawai();
});
document.addEventListener("click", (e) => {
  if (pegawaiMenuId && !e.target.closest(".pegawai-aksi")) { pegawaiMenuId = null; renderPegawai(); }
});
pegawaiSemua.addEventListener("change", () => {
  pegawaiTersaring().forEach((r) => (pegawaiSemua.checked ? pegawaiPilih.add(String(r.id)) : pegawaiPilih.delete(String(r.id))));
  renderPegawai();
});
pegawaiCari.addEventListener("input", renderPegawai);
pegawaiHapusBtn.addEventListener("click", () => hapusPegawai([...pegawaiPilih]));
document.getElementById("pegawaiTambahBtn").addEventListener("click", () => bukaFormPegawai(null));

async function hapusPegawai(ids) {
  if (!ids.length) return;
  if (!window.confirm(`Hapus ${ids.length} data pegawai? Data tidak bisa dikembalikan.`)) return;
  pegawaiError.style.display = "none";
  const { error } = await supabase.from("pegawai").delete().in("id", ids);
  if (error) {
    pegawaiError.textContent = `Gagal menghapus: ${error.message}`;
    pegawaiError.style.display = "block";
    return;
  }
  ids.forEach((id) => pegawaiPilih.delete(String(id)));
  loadPegawai();
}

function bukaFormPegawai(id) {
  pegawaiMenuId = null;
  pegawaiEditId = id;
  const r = id ? pegawaiData.find((x) => String(x.id) === String(id)) : null;
  document.getElementById("pegawaiModalTitle").textContent = r ? "Edit Pegawai" : "Tambah Pegawai";
  document.getElementById("pgNama").value = r?.nama_lengkap || "";
  document.getElementById("pgNip").value = r?.nip || "";
  document.getElementById("pgTelp").value = r?.no_telepon || "";
  const sel = document.getElementById("pgJabatan");
  const jab = r?.jabatan || "Guru";
  if (![...sel.options].some((o) => o.value === jab)) sel.add(new Option(jab, jab));
  sel.value = jab;
  const tgl = document.getElementById("pgTanggal");
  const d = r?.created_at ? new Date(r.created_at) : new Date();
  // tanggal lokal (bukan UTC) dalam format YYYY-MM-DD
  tgl.value = tgl.defaultValue = [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");
  pegawaiFormError.style.display = "none";
  renderPegawai();
  pegawaiModalOverlay.style.display = "flex";
  document.getElementById("pgNama").focus();
}
function tutupFormPegawai() { pegawaiModalOverlay.style.display = "none"; }
document.getElementById("pegawaiModalClose").addEventListener("click", tutupFormPegawai);
document.getElementById("pegawaiBatalBtn").addEventListener("click", tutupFormPegawai);
pegawaiModalOverlay.addEventListener("click", (e) => { if (e.target === pegawaiModalOverlay) tutupFormPegawai(); });

pegawaiForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const baris = {
    nama_lengkap: document.getElementById("pgNama").value.trim(),
    nip: document.getElementById("pgNip").value.trim() || null,
    no_telepon: document.getElementById("pgTelp").value.trim() || null,
    jabatan: document.getElementById("pgJabatan").value,
  };
  // created_at hanya dikirim bila tanggalnya diubah, supaya jam aslinya tidak hilang
  const tgl = document.getElementById("pgTanggal");
  if (tgl.value && tgl.value !== tgl.defaultValue) baris.created_at = new Date(`${tgl.value}T12:00:00`).toISOString();
  const btn = document.getElementById("pegawaiSimpanBtn");
  btn.disabled = true;
  const { error } = pegawaiEditId
    ? await supabase.from("pegawai").update(baris).eq("id", pegawaiEditId)
    : await supabase.from("pegawai").insert(baris);
  btn.disabled = false;
  if (error) {
    pegawaiFormError.textContent = `Gagal menyimpan: ${error.message}`;
    pegawaiFormError.style.display = "block";
    return;
  }
  tutupFormPegawai();
  loadPegawai();
});

document.getElementById("pegawaiExportBtn").addEventListener("click", () => {
  const rows = pegawaiTersaring().map((r) => ({
    "Nama Lengkap": r.nama_lengkap, NIP: r.nip || "", Jabatan: r.jabatan || "",
    "No. Telepon": r.no_telepon || "", "Tanggal Dibuat": formatTglPendek(r.created_at),
  }));
  if (!rows.length) return;
  const ws = window.XLSX.utils.json_to_sheet(rows);
  const wb = window.XLSX.utils.book_new();
  window.XLSX.utils.book_append_sheet(wb, ws, "Pegawai");
  window.XLSX.writeFile(wb, "pegawai.xlsx");
});

// ---------- hapus data peminjaman ----------
const pinjamSemua = document.getElementById("pinjamSemua");
const pinjamHapusBtn = document.getElementById("pinjamHapusBtn");
const idTerpilih = () => [...pinjamBody.querySelectorAll("[data-pilih]:checked")].map((c) => c.dataset.pilih);

function perbaruiPilihan() {
  const jumlah = idTerpilih().length;
  const semua = pinjamBody.querySelectorAll("[data-pilih]").length;
  pinjamSemua.checked = semua > 0 && jumlah === semua;
  pinjamHapusBtn.disabled = jumlah === 0;
  pinjamHapusBtn.textContent = jumlah ? `🗑️ Hapus terpilih (${jumlah})` : "🗑️ Hapus terpilih";
}

async function hapusPinjam(ids) {
  if (!ids.length) return;
  if (!window.confirm(`Hapus ${ids.length} data peminjaman? Data tidak bisa dikembalikan. Buku yang belum kembali akan dianggap tersedia lagi.`)) return;
  pinjamError.style.display = "none";
  // Dipecah per 200 supaya alamat permintaan tidak kepanjangan.
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await supabase.from("peminjaman").delete().in("id", ids.slice(i, i + 200));
    if (error) {
      await loadPinjam();
      pinjamError.textContent = `Gagal menghapus: ${error.message}`;
      pinjamError.style.display = "block";
      return;
    }
  }
  loadPinjam();
}

pinjamSemua.addEventListener("change", () => {
  pinjamBody.querySelectorAll("[data-pilih]").forEach((c) => (c.checked = pinjamSemua.checked));
  perbaruiPilihan();
});
pinjamBody.addEventListener("change", perbaruiPilihan);
pinjamBody.addEventListener("click", (e) => {
  const tombol = e.target.closest("[data-hapus]");
  if (tombol) hapusPinjam([tombol.dataset.hapus]);
});
pinjamHapusBtn.addEventListener("click", () => hapusPinjam(idTerpilih()));
pinjamNavBtn.addEventListener("click", showPinjamView);
pinjamFilter.addEventListener("change", loadPinjam);
document.getElementById("pinjamRefreshBtn").addEventListener("click", loadPinjam);
dashboardNavBtn?.addEventListener("click", showDashboardView);

// KIB C tidak memakai sistem pengelompokan otomatis (data KIB C berbasis
// gedung/bangunan per unit, bukan kumpulan barang sejenis seperti KIB
// lainnya), jadi tombol & mode kelompok disembunyikan/dinonaktifkan saat
// KIB C aktif dan tampilannya selalu datar (flat, dengan pagination).
function updateGroupToggleVisibility() {
  const isKibC = activeKibKey === "C";
  groupToggleBtn.style.display = isKibC ? "none" : "";
}


// ================= DASHBOARD =================

// Menghitung jumlah KELOMPOK (jenis barang unik) untuk satu KIB, bukan jumlah
// baris/satuan mentah — konsisten dengan Tampilan Kelompok di halaman Data.
// - KIB C tidak pernah dikelompokkan (tiap baris = satu gedung/bangunan
//   berdiri sendiri), jadi cukup dihitung count baris seperti biasa.
// - KIB lain (A, B, D): dikelompokkan berdasarkan "Nama Barang" saja, jadi
//   cukup select kolom itu.
// - KIB E (groupByExactMatch): dikelompokkan berdasarkan SELURUH field selain
//   field per-unit (No Urut/No. Register/ID Pemda), jadi select semua kolom
//   skema supaya kunci pengelompokannya sama persis dengan tabel Data.
// Kunci hitung di dashboard: buku dihitung per JUDUL (huruf besar/kecil dan
// spasi ganda diabaikan), bukan per eksemplar. Selain buku mengikuti kelompok
// di tabel Data; KIB C tidak dikelompokkan.
function dashboardKey(schema, row) {
  if (schema.key === "C") return `id:${row.id}`;
  if (schema.key === "E") {
    const judul = String(row.judul_buku || "").trim().replace(/\s+/g, " ").toLowerCase();
    const buku = !row.jenis_koleksi || row.jenis_koleksi === "Buku / Perpustakaan";
    if (buku && judul) return `judul:${judul}`;
  }
  return groupKeyForRow(schema, row);
}

async function fetchGroupCount(schema) {
  if (schema.key === "C") {
    const { count, error } = await supabase.from(schema.table).select("id", { count: "exact", head: true });
    return { count: error ? null : (count || 0), error };
  }

  const selectCols = schema.groupByExactMatch ? schema.fields.map((f) => f.key).join(",") : "nama_barang";
  // fetchAllRows supaya data di atas 1.000 baris tetap terhitung semua.
  const { data, error } = await fetchAllRows(() => supabase.from(schema.table).select(selectCols).order("id"));
  if (error) return { count: null, error };

  const groupCount = new Set((data || []).map((row) => dashboardKey(schema, row))).size;
  return { count: groupCount, error: null };
}

// ---------- rekap nilai per tahun di dashboard ----------
let rekapData = []; // { key, rows: [{ tahun, nilai }], error }

async function loadRekapTahun() {
  const body = document.getElementById("rekapBody");
  body.innerHTML = `<div class="dashboard-empty">Menghitung rekap…</div>`;
  rekapData = await Promise.all(KIB_LIST.map(async (schema) => {
    const { data, error } = await fetchAllRows(() =>
      supabase.from(schema.table).select("*").order("id")
    );
    const rows = (data || []).map((r) => ({
      tahun: String(getRecordYear(schema, r) || "Tanpa tahun"),
      nilai: Number(r.harga) || 0,
      kunci: `${schema.key}|${dashboardKey(schema, r)}`,
    }));
    return { key: schema.key, rows, error };
  }));
  renderRekapTahun();
}

function renderRekapTahun() {
  const body = document.getElementById("rekapBody");
  const tahunSelect = document.getElementById("rekapTahunSelect");
  const pilihKib = document.getElementById("rekapKibSelect").value;
  const sumber = rekapData.filter((k) => !pilihKib || k.key === pilihKib);
  const gagal = sumber.filter((k) => k.error).map((k) => `KIB ${k.key}`);
  const peringatan = gagal.length
    ? `<div class="error-box">${gagal.join(", ")} gagal dimuat, jadi total belum lengkap. Klik Perbarui.</div>`
    : "";

  // Daftar tahun mengikuti KIB yang dipilih.
  const semua = sumber.flatMap((k) => k.rows.map((r) => ({ ...r, kib: k.key })));
  const daftarTahun = [...new Set(semua.map((r) => r.tahun))].sort(
    (a, b) => (a === "Tanpa tahun") - (b === "Tanpa tahun") || a.localeCompare(b)
  );
  const pilihTahun = daftarTahun.includes(tahunSelect.value) ? tahunSelect.value : "";
  tahunSelect.innerHTML =
    `<option value="">Semua Tahun</option>` +
    [...daftarTahun].reverse().map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("");
  tahunSelect.value = pilihTahun;

  if (!semua.length) {
    body.innerHTML = peringatan || `<div class="dashboard-empty">Belum ada data untuk grafik.</div>`;
    return;
  }

  // Semua tahun: batang per tahun. Satu tahun: batang per KIB.
  const dipilih = semua.filter((r) => !pilihTahun || r.tahun === pilihTahun);
  const label = pilihTahun ? sumber.map((k) => k.key) : daftarTahun;
  const batang = label.map((l) => {
    const rows = dipilih.filter((r) => (pilihTahun ? r.kib : r.tahun) === l);
    return {
      nama: pilihTahun ? `KIB ${l}` : l,
      tahun: pilihTahun ? "" : l,
      jumlah: new Set(rows.map((r) => r.kunci)).size,
      nilai: rows.reduce((s, r) => s + r.nilai, 0),
    };
  });

  const satuan = pilihKib === "E" ? "judul" : "kelompok";
  const max = Math.max(1, ...batang.map((x) => x.nilai));
  const total = dipilih.reduce((s, r) => s + r.nilai, 0);
  const rupiah = (n) => `Rp ${n.toLocaleString("id-ID")}`;
  const singkat = (n) => new Intl.NumberFormat("id-ID", { notation: "compact", maximumFractionDigits: 1 }).format(n);

  body.innerHTML = `${peringatan}
    <p class="rekap-headline"><strong>${rupiah(total)}</strong> dari ${new Set(dipilih.map((r) => r.kunci)).size.toLocaleString("id-ID")} ${satuan}</p>
    <div class="rekap-chart">
      ${batang.map((x) => `
        <button type="button" class="rekap-col" data-tahun="${escapeHtml(x.tahun)}"
          title="${escapeHtml(x.nama)}: ${rupiah(x.nilai)} (${x.jumlah} ${satuan})"
          aria-label="${escapeHtml(x.nama)}: ${rupiah(x.nilai)}, ${x.jumlah} ${satuan}">
          <span class="rekap-bar-area"><b>${singkat(x.nilai)}</b><i style="height:${(x.nilai / max) * 85}%"></i></span>
          <span>${escapeHtml(x.nama)}</span>
          <small>${x.jumlah} ${satuan}</small>
        </button>`).join("")}
    </div>`;

  // Klik batang tahun untuk melihat rinciannya per KIB.
  body.querySelectorAll(".rekap-col").forEach((el) => el.addEventListener("click", () => {
    if (!el.dataset.tahun) return;
    tahunSelect.value = el.dataset.tahun;
    renderRekapTahun();
  }));
}

document.getElementById("rekapTahunSelect").addEventListener("change", renderRekapTahun);
document.getElementById("rekapKibSelect").addEventListener("change", renderRekapTahun);

async function loadDashboard() {
  loadRekapTahun();
  dashboardStats.innerHTML = Array.from({length: 6}, () => `<div class="stat-card skeleton-card"></div>`).join("");
  dashboardBars.innerHTML = `<div class="dashboard-empty">Mengambil ringkasan data…</div>`;

  const results = await Promise.all(KIB_LIST.map(async (schema) => {
    const { count, error } = await fetchGroupCount(schema);
    return { schema, count, error };
  }));

  const total = results.reduce((sum, item) => sum + (item.count || 0), 0);
  const available = results.filter((item) => item.count !== null).length;
  const largest = results.filter((item) => item.count !== null).sort((a,b) => b.count - a.count)[0];

  dashboardStats.innerHTML = `
    <div class="stat-card stat-primary" data-tooltip="${available}/${KIB_LIST.length} KIB terbaca" tabindex="0" aria-label="Total kelompok barang ${total.toLocaleString("id-ID")}. ${available} dari ${KIB_LIST.length} KIB terbaca.">
      <div class="stat-icon">▦</div>
      <div class="stat-content"><span>Total Kelompok Barang</span><strong>${total.toLocaleString("id-ID")}</strong><small>${available}/${KIB_LIST.length} KIB terbaca</small></div>
    </div>
    ${results.slice(0,5).map((item) => {
      const description = escapeHtml(item.schema.title.replace(`KIB ${item.schema.key} - `,""));
      return `
      <button class="stat-card stat-clickable" data-dashboard-kib="${item.schema.key}" data-tooltip="${description}" aria-label="KIB ${item.schema.key}: ${item.count === null ? "data tidak tersedia" : item.count.toLocaleString("id-ID") + " kelompok"}. ${description}">
        <div class="stat-icon kib-${item.schema.key}">${item.schema.key}</div>
        <div class="stat-content"><span>KIB ${item.schema.key}</span><strong>${item.count === null ? "—" : item.count.toLocaleString("id-ID")}</strong><small>${description}</small></div>
      </button>`;
    }).join("")}
  `;

  const max = Math.max(1, ...results.map(x => x.count || 0));
  dashboardBars.innerHTML = results.map((item) => {
    const value = item.count || 0;
    const width = Math.max(3, Math.round(value / max * 100));
    return `<button class="bar-row" data-dashboard-kib="${item.schema.key}">
      <span class="bar-label"><b>KIB ${item.schema.key}</b><small>${escapeHtml(item.schema.title.replace(`KIB ${item.schema.key} - `,""))}</small></span>
      <span class="bar-track"><i style="width:${width}%"></i></span><strong>${item.count === null ? "—" : value.toLocaleString("id-ID")}</strong>
    </button>`;
  }).join("");

  if (largest && largest.count > 0) {
    dashboardBars.insertAdjacentHTML("afterbegin", `<div class="dashboard-insight">● Data terbanyak saat ini: <b>KIB ${largest.schema.key}</b> dengan ${largest.count.toLocaleString("id-ID")} kelompok.</div>`);
  }

  dashboardStats.querySelectorAll("[data-dashboard-kib]").forEach((el) => el.addEventListener("click", () => openDashboardKib(el.dataset.dashboardKib)));
  dashboardBars.querySelectorAll("[data-dashboard-kib]").forEach((el) => el.addEventListener("click", () => openDashboardKib(el.dataset.dashboardKib)));
}

function openDashboardKib(key) {
  activeKibKey = key;
  page = 0;
  search = "";
  searchInput.value = "";
  showDataView();
  buildSidebar();
  updateGroupToggleVisibility();
  loadData();
  closeMobileSidebar();
}

document.querySelectorAll("[data-quick]").forEach((btn) => {
  btn.addEventListener("click", () => {
    const action = btn.dataset.quick;
    if (action === "add") {
      activeKibKey = "A";
      showDataView(); buildSidebar(); updateGroupToggleVisibility(); loadData().then(() => openFormModal());
    } else if (action === "stiker") showStikerView();
    else if (action === "kib") openDashboardKib(btn.dataset.kib || "A");
  });
});

dashboardRefreshBtn?.addEventListener("click", loadDashboard);
refreshBtn?.addEventListener("click", () => loadData());

// ================= DATA LOADING =================

// ---------- filter tahun di menu KIB ----------
const filterTahunSelect = document.getElementById("filterTahunSelect");
let kibFilterTahun = "";
let kibFilterKey = ""; // KIB pemilik filter; ganti KIB = filter direset

// Supabase membatasi 1000 baris per permintaan, jadi ambil bertahap.
async function fetchAllRows(makeQuery) {
  const all = [];
  for (;;) {
    const { data, error } = await makeQuery().range(all.length, all.length + 999);
    if (error) return { data: null, error };
    if (!data.length) return { data: all, error: null };
    all.push(...data);
  }
}

function filterByKibTahun(schema, rows) {
  if (!kibFilterTahun) return rows;
  return rows.filter((r) => String(getRecordYear(schema, r)) === kibFilterTahun);
}

async function refreshKibYearOptions(schema) {
  if (kibFilterKey !== schema.key) {
    kibFilterKey = schema.key;
    kibFilterTahun = "";
  }
  const hasRuang = schema.key === "E" && schema.fields.some((f) => f.key === "ruang");
  const { data, error } = await fetchAllRows(() =>
    supabase.from(schema.table).select(hasRuang ? `${schema.yearField},ruang` : schema.yearField).order("id")
  );
  if (error) return;
  refreshExportRuangOptions(hasRuang, data);
  const years = new Set(data.map((r) => String(getRecordYear(schema, r))).filter(Boolean));
  if (!years.has(kibFilterTahun)) kibFilterTahun = "";
  filterTahunSelect.innerHTML =
    `<option value="">Semua Tahun</option>` +
    Array.from(years)
      .sort((a, b) => b.localeCompare(a, "id"))
      .map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`)
      .join("");
  filterTahunSelect.value = kibFilterTahun;
}

// Pilihan ruang/kelas untuk export KIB E: semua (gabungan), per ruang (dipisah), atau satu ruang.
function refreshExportRuangOptions(hasRuang, rows) {
  exportRuangSelect.style.display = hasRuang ? "" : "none";
  if (!hasRuang) return;
  const previous = exportRuangSelect.value;
  const ruangs = Array.from(new Set(rows.map((r) => String(r.ruang ?? "").trim()).filter(Boolean))).sort((a, b) =>
    a.localeCompare(b, "id", { numeric: true })
  );
  exportRuangSelect.innerHTML =
    `<option value="${RUANG_SEMUA}">Export: Semua Ruang (gabungan)</option>` +
    `<option value="${RUANG_PER}">Export: Per Ruang (dipisah)</option>` +
    ruangs.map((r) => `<option value="${escapeHtml(r)}">Export: ${escapeHtml(r)}</option>`).join("");
  exportRuangSelect.value = [...exportRuangSelect.options].some((o) => o.value === previous) ? previous : RUANG_SEMUA;
}

filterTahunSelect.addEventListener("change", (e) => {
  kibFilterTahun = e.target.value;
  page = 0;
  loadData();
});

function searchableColumns(schema) {
  if (schema.searchFields) return schema.searchFields;
  return schema.fields
    .filter((f) => f.type === "text" && f.key !== "no_urut")
    .slice(0, 4)
    .map((f) => f.key);
}

// Mengembalikan daftar field yang dipakai sebagai kolom tabel depan.
// Kalau skema mendefinisikan `displayFields` (daftar key), pakai itu;
// kalau tidak, jatuh ke default: 8 field pertama pada skema (termasuk No Urut).
function getDisplayFields(schema) {
  const fields = getBaseDisplayFields(schema);
  const tanggal = schema.fields.find((f) => f.key === "tanggal_pembukuan");
  return tanggal && !fields.includes(tanggal) ? [...fields, tanggal] : fields;
}

// "2024-05-01" -> "01-05-2024"
function formatTanggal(value) {
  const m = String(value ?? "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}-${m[2]}-${m[1]}` : String(value ?? "");
}

// Tanggal dari Excel (angka seri, 31/12/2024, atau 2024-12-31) -> format database.
function parseTanggal(value) {
  if (typeof value === "number") {
    const d = XLSX.SSF.parse_date_code(value);
    return d && d.y > 1900 ? `${d.y}-${String(d.m).padStart(2, "0")}-${String(d.d).padStart(2, "0")}` : null;
  }
  const s = String(value ?? "").trim();
  if (!s) return null;
  const m = s.match(/^(\d{1,2})[\/.-](\d{1,2})[\/.-](\d{4})$/);
  return m ? `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}` : s;
}

function getBaseDisplayFields(schema) {
  if (schema.displayFields) {
    return schema.displayFields
      .map((key) => schema.fields.find((f) => f.key === key))
      .filter(Boolean);
  }
  return schema.fields.slice(0, 8);
}

async function loadData() {
  const schema = currentSchema();
  pageTitle.textContent = schema.title;
  pageDesc.textContent = schema.description;
  errorBox.style.display = "none";

  await refreshKibYearOptions(schema);

  if (groupedView && schema.key !== "C") {
    await loadGroupedData(schema);
  } else {
    await loadFlatData(schema);
  }
}

// Mode normal (paginated), tampilan tabel datar seperti sebelumnya
async function loadFlatData(schema) {
  tableBody.innerHTML = `<tr><td class="muted center" colspan="99">Memuat data…</td></tr>`;
  pagination.style.display = "flex";

  // Diurutkan ASCENDING (id lama → baru) supaya nomor urut & "No Urut" yang
  // diisi berurutan (mis. dari fitur "Jumlah Unit": 0001-0010) tampil dari
  // atas ke bawah 1 → 10, bukan terbalik 10 → 1.
  const makeQuery = () => {
    let query = supabase
      .from(schema.table)
      .select("*", { count: "exact" })
      .order("id", { ascending: true });

    if (search.trim()) {
    const orFilter = searchableColumns(schema)
      .map((c) => `${c}.ilike.%${search.trim()}%`)
      .join(",");
      query = query.or(orFilter);
    }
    return query;
  };

  const from = page * PAGE_SIZE;
  let data, error, count;
  if (kibFilterTahun) {
    // Tahun disaring di sisi klien (KIB C mengambil tahun dari tanggal).
    const result = await fetchAllRows(makeQuery);
    error = result.error;
    const matched = filterByKibTahun(schema, result.data || []);
    count = matched.length;
    data = matched.slice(from, from + PAGE_SIZE);
  } else {
    ({ data, error, count } = await makeQuery().range(from, from + PAGE_SIZE - 1));
  }

  if (error) {
    errorBox.textContent = error.message;
    errorBox.style.display = "block";
    renderTable(schema, []);
    return;
  }

  totalCount = count || 0;
  renderTable(schema, data || []);
  updatePagination();
}

// Mode kelompok: ambil seluruh data yang cocok (tanpa halaman), lalu dikelompokkan
// otomatis berdasarkan "Nama Barang" di sisi klien. Ini tidak menyentuh/menghapus
// fungsi impor Excel — impor tetap memasukkan seluruh baris apa adanya ke tabel.
async function loadGroupedData(schema) {
  tableBody.innerHTML = `<tr><td class="muted center" colspan="99">Memuat & mengelompokkan data…</td></tr>`;
  pagination.style.display = "none";

  const makeQuery = () => {
    let query = supabase.from(schema.table).select("*").order("nama_barang").order("nomor_register").order("id");

  if (search.trim()) {
    const orFilter = searchableColumns(schema)
      .map((c) => `${c}.ilike.%${search.trim()}%`)
      .join(",");
    query = query.or(orFilter);
    }
    return query;
  };

  const { data, error } = await fetchAllRows(makeQuery);

  if (error) {
    errorBox.textContent = error.message;
    errorBox.style.display = "block";
    renderGroupedTable(schema, []);
    return;
  }

  const rows = filterByKibTahun(schema, data || []);
  totalCount = rows.length;
  renderGroupedTable(schema, rows);
  pageInfo.textContent = `${totalCount} data (dikelompokkan otomatis)`;
}

function updatePagination() {
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));
  pageInfo.textContent = `Halaman ${page + 1} dari ${totalPages} (${totalCount} data)`;
  prevPageBtn.disabled = page === 0;
  nextPageBtn.disabled = page + 1 >= totalPages;
}

prevPageBtn.addEventListener("click", () => {
  if (page > 0) {
    page -= 1;
    loadData();
  }
});
nextPageBtn.addEventListener("click", () => {
  page += 1;
  loadData();
});

groupToggleBtn.addEventListener("click", () => {
  groupedView = !groupedView;
  groupToggleBtn.textContent = `🗂 Tampilan Kelompok: ${groupedView ? "Aktif" : "Nonaktif"}`;
  page = 0;
  loadData();
});

let searchTimer = null;
searchInput.addEventListener("input", (e) => {
  search = e.target.value;
  page = 0;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(loadData, 350);
});

// ================= TABLE RENDER =================

function renderTable(schema, rows) {
  const displayFields = getDisplayFields(schema);

  tableHeadRow.innerHTML =
    `<th>No</th>` + displayFields.map((f) => `<th>${f.label}</th>`).join("") + `<th>Aksi</th>`;

  if (rows.length === 0) {
    tableBody.innerHTML = `<tr><td class="muted center" colspan="${
      displayFields.length + 2
    }">Belum ada data. Klik "Tambah Data" untuk mulai mengisi.</td></tr>`;
    return;
  }

  tableBody.innerHTML = "";
  rows.forEach((row, idx) => {
    // No urut otomatis mengikuti nomor baris (menyesuaikan halaman aktif),
    // bukan disimpan ke database — selalu berurutan & konsisten dengan urutan tabel.
    const noUrut = page * PAGE_SIZE + idx + 1;
    const tr = document.createElement("tr");
    tr.innerHTML =
      `<td>${noUrut}</td>` +
      displayFields.map((f) => `<td>${renderCell(f, row)}</td>`).join("") +
      `<td class="actions-cell">
         <button class="link-btn" data-action="view">Lihat</button>
         <button class="link-btn" data-action="edit">Edit</button>
         <button class="link-btn danger" data-action="delete">Hapus</button>
         <button class="link-btn" data-action="pdf">PDF</button>
       </td>`;

    tr.querySelector('[data-action="view"]').addEventListener("click", () => openDetailModal(schema, row));
    tr.querySelector('[data-action="edit"]').addEventListener("click", () => openFormModal(row));
    tr.querySelector('[data-action="delete"]').addEventListener("click", () => openConfirmModal(row));
    tr.querySelector('[data-action="pdf"]').addEventListener("click", () => exportSingleRecordPdf(schema, row, noUrut));

    tableBody.appendChild(tr);
  });
}

// Merender satu sel tabel sesuai tipe field: thumbnail untuk "image",
// teks biasa (di-escape) untuk tipe lainnya.
function renderCell(f, row) {
  if (f.key === "tanggal_pembukuan") return escapeHtml(formatTanggal(row[f.key]) || "-");
  if (f.type === "image") {
    const url = row[f.key];
    return url
      ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(f.label)}" class="table-thumb" />`
      : `<span class="muted">-</span>`;
  }
  if (f.type === "currency") {
    const formatted = formatRupiah(row[f.key]);
    return formatted ? `Rp ${escapeHtml(formatted)}` : `<span class="muted">-</span>`;
  }
  return escapeHtml(row[f.key] ?? "-");
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  }[c]));
}

// ================= FORMAT RUPIAH =================
// Format angka jadi "1.500.000" (pemisah ribuan pakai titik, gaya Indonesia).
// Dipakai untuk tampilan tabel, PDF, dan input "Harga" di form (bukan untuk
// nilai mentah yang dikirim ke database — itu tetap angka biasa).
function formatRupiah(value) {
  if (value === null || value === undefined || value === "") return "";
  const digits = String(value).replace(/[^0-9-]/g, "");
  if (digits === "" || digits === "-") return "";
  const num = Number(digits);
  if (Number.isNaN(num)) return String(value);
  return num.toLocaleString("id-ID");
}

// Mengubah string hasil ketikan user (boleh sudah ada titik/format lain)
// menjadi angka murni, untuk dikirim ke database.
function parseRupiah(value) {
  if (value === null || value === undefined || value === "") return null;
  const digits = String(value).replace(/[^0-9-]/g, "");
  if (digits === "" || digits === "-") return null;
  return Number(digits);
}

// Label kolom "No Urut" bisa berbeda per skema (mis. KIB C memakai "Titik
// Koordinat"), dipakai di header tabel kelompok ("Rentang ...").
function noUrutLabel(schema) {
  const f = schema.fields.find((x) => x.key === "no_urut");
  return f ? f.label : "No Urut";
}

// ================= GROUPED TABLE RENDER =================
// Mengelompokkan otomatis berdasarkan "Nama Barang" yang sama. Setiap grup
// menampilkan ringkasan (jumlah unit + rentang No. Register), dan bisa
// di-expand untuk melihat & mengelola tiap unit satu per satu.

// Mengambil nilai non-kosong dari sebuah field pada seluruh item, diurutkan
// secara numerik-aware (supaya "9" < "10", bukan diurutkan sebagai teks biasa).
function sortedFieldValues(items, key) {
  return items
    .map((r) => r[key])
    .filter((v) => v !== null && v !== undefined && String(v).trim() !== "")
    .sort((a, b) => String(a).localeCompare(String(b), undefined, { numeric: true }));
}

function rangeLabel(sorted) {
  if (sorted.length === 0) return "-";
  if (sorted.length === 1) return sorted[0];
  return `${sorted[0]} – ${sorted[sorted.length - 1]}`;
}

// Field yang membedakan tiap UNIT dalam satu grup (bukan penanda barang yang
// berbeda) — selalu dikecualikan dari kunci pengelompokan.
const GROUP_KEY_SKIP_FIELDS = new Set(["no_urut", "nomor_register", "id_pemda"]);

// Kunci pengelompokan satu baris. Default (skema lain): cukup "Nama Barang"
// seperti sebelumnya. Kalau skema.groupByExactMatch aktif (lihat KIB E di
// schemas.js): pakai SELURUH field selain field per-unit di atas, supaya
// baris hanya bergabung ke grup yang sama kalau memang seluruh datanya sama
// persis (mis. dibuat sekaligus lewat "Jumlah Unit" saat Tambah Data) —
// bukan cuma karena "Nama Barang"-nya kebetulan sama.
function groupKeyForRow(schema, row) {
  if (!schema.groupByExactMatch) {
    return (row.nama_barang || "(Tanpa Nama Barang)").trim() || "(Tanpa Nama Barang)";
  }
  return schema.fields
    .filter((f) => !GROUP_KEY_SKIP_FIELDS.has(f.key))
    .map((f) => `${f.key}:${String(row[f.key] ?? "").trim().toLowerCase()}`)
    .join("|");
}

// Nama yang ditampilkan untuk sebuah grup. Untuk KIB E, tambahkan Judul Buku
// (kalau ada) supaya grup yang beda judul tetap gampang dibedakan di judul
// modal edit / nama file PDF, meski Nama Barang-nya sama.
function groupDisplayName(schema, row) {
  const base = (row.nama_barang || "(Tanpa Nama Barang)").trim() || "(Tanpa Nama Barang)";
  if (schema.key === "E" && row.judul_buku && String(row.judul_buku).trim()) {
    return `${base} - ${row.judul_buku}`;
  }
  return base;
}

function groupRowsByName(schema, rows) {
  const map = new Map();
  rows.forEach((row) => {
    const key = groupKeyForRow(schema, row);
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  });
  return Array.from(map.values()).map((items) => {
    const name = groupDisplayName(schema, items[0]);
    const sortedRegs = sortedFieldValues(items, "nomor_register");
    const sortedIdPemda = sortedFieldValues(items, "id_pemda");
    const sortedNoUrut = sortedFieldValues(items, "no_urut");
    return {
      name,
      items,
      count: items.length,
      regRange: rangeLabel(sortedRegs),
      regStart: sortedRegs[0] || "",
      idPemdaRange: rangeLabel(sortedIdPemda),
      idPemdaStart: sortedIdPemda[0] || "",
      noUrutRange: rangeLabel(sortedNoUrut),
      noUrutStart: sortedNoUrut[0] || "",
    };
  });
}

function renderGroupedTable(schema, rows) {
  // Kolom grup = displayFields skema, tapi "Nomor Register" diganti kolom
  // "Rentang No. Register" dan ditambah "Jumlah Unit" (karena tiap grup
  // berisi banyak unit dengan No. Register berbeda-beda).
  const baseFields = getDisplayFields(schema).filter(
    (f) => f.key !== "nomor_register" && f.key !== "no_urut"
  );

  tableHeadRow.innerHTML =
    `<th>No</th>` +
    baseFields.map((f) => `<th>${f.label}</th>`).join("") +
    `<th>Jumlah Unit</th><th>Rentang ${noUrutLabel(schema)}</th><th>Rentang No. Register</th><th>Aksi</th>`;

  if (rows.length === 0) {
    tableBody.innerHTML = `<tr><td class="muted center" colspan="${
      baseFields.length + 5
    }">Belum ada data. Klik "Tambah Data" untuk mulai mengisi.</td></tr>`;
    return;
  }

  const groups = groupRowsByName(schema, rows);
  tableBody.innerHTML = "";

  groups.forEach((group, idx) => {
    const sample = group.items[0]; // wakili data yang sama di seluruh grup
    // No urut mengikuti urutan grup di tampilan ini (tidak disimpan ke database).
    const noUrut = idx + 1;

    const tr = document.createElement("tr");
    tr.className = "group-row";
    tr.innerHTML =
      `<td>${noUrut}</td>` +
      baseFields
        .map((f) => {
          if (f.key !== "tanggal_pembukuan") return `<td>${renderCell(f, sample)}</td>`;
          // Tanggal bisa berbeda antar unit: tampilkan rentangnya.
          const dates = sortedFieldValues(group.items, f.key);
          const label = [...new Set([dates[0], dates[dates.length - 1]])].filter(Boolean).map(formatTanggal).join(" s.d. ");
          return `<td>${escapeHtml(label || "-")}</td>`;
        })
        .join("") +
      `<td><span class="group-count-badge">${group.count} unit</span></td>
       <td>${escapeHtml(group.noUrutRange)}</td>
       <td>${escapeHtml(group.regRange)}</td>
       <td class="actions-cell">
         <button class="link-btn" data-action="view-group">Lihat</button>
         <button class="link-btn" data-action="edit-group">Edit</button>
         <button class="link-btn danger" data-action="delete-group">Hapus</button>
         <button class="link-btn" data-action="pdf-group">⬇ PDF Rangkuman</button>
       </td>`;

    tr.querySelector('[data-action="view-group"]').addEventListener("click", () =>
      openDetailModal(schema, sample, { groupItems: group.items })
    );
    tr.querySelector('[data-action="edit-group"]').addEventListener("click", () => openGroupEditModal(schema, group));
    tr.querySelector('[data-action="delete-group"]').addEventListener("click", () => openConfirmModalGroup(schema, group));
    tr.querySelector('[data-action="pdf-group"]').addEventListener("click", () => exportGroupPdf(schema, group, noUrut));

    tableBody.appendChild(tr);
  });
}

// ================= FOTO (SUPABASE STORAGE) =================

// Membuat blok form untuk field bertipe "image": tombol pilih file, pratinjau
// foto, tombol hapus foto. URL foto tersimpan disimpan pada hidden input
// bernama f.key supaya ikut terbaca lewat FormData seperti field lain; kalau
// user memilih file baru, file mentahnya disimpan di `pendingPhotoFiles` dan
// baru diunggah ke Supabase Storage saat form disubmit.
function buildImageField(f, record) {
  const wrap = document.createElement("div");
  wrap.className = "form-field full image-field";

  const label = document.createElement("label");
  label.innerHTML = f.label + (f.required ? '<span class="req">*</span>' : "");
  wrap.appendChild(label);

  const currentUrl = record[f.key] || "";

  const hidden = document.createElement("input");
  hidden.type = "hidden";
  hidden.name = f.key;
  hidden.value = currentUrl;
  wrap.appendChild(hidden);

  const row = document.createElement("div");
  row.className = "image-field-row";

  const preview = document.createElement("img");
  preview.className = "image-preview";
  preview.src = currentUrl || "";
  preview.style.display = currentUrl ? "block" : "none";
  preview.alt = f.label;
  // Klik pratinjau untuk melihat hasil upload dalam ukuran penuh (review).
  preview.addEventListener("click", () => openImageLightbox(preview.src, f.label));

  const controls = document.createElement("div");
  controls.className = "image-field-controls";

  const fileInput = document.createElement("input");
  fileInput.type = "file";
  fileInput.accept = "image/*";

  const removeBtn = document.createElement("button");
  removeBtn.type = "button";
  removeBtn.className = "btn-secondary small";
  removeBtn.textContent = "Hapus Foto";
  removeBtn.style.display = currentUrl ? "inline-block" : "none";

  fileInput.addEventListener("change", () => {
    const file = fileInput.files && fileInput.files[0];
    if (!file) return;
    pendingPhotoFiles[f.key] = file;
    preview.src = URL.createObjectURL(file);
    preview.style.display = "block";
    removeBtn.style.display = "inline-block";
  });

  removeBtn.addEventListener("click", () => {
    delete pendingPhotoFiles[f.key];
    hidden.value = "";
    fileInput.value = "";
    preview.src = "";
    preview.style.display = "none";
    removeBtn.style.display = "none";
  });

  controls.appendChild(fileInput);
  controls.appendChild(removeBtn);
  row.appendChild(preview);
  row.appendChild(controls);
  wrap.appendChild(row);

  return wrap;
}

// Mengunggah semua foto yang baru dipilih (di `pendingPhotoFiles`) ke Supabase
// Storage, lalu mengembalikan object { key: publicUrl } untuk ditimpakan ke payload.
async function uploadPendingPhotos() {
  const result = {};
  const entries = Object.entries(pendingPhotoFiles);
  for (const [key, file] of entries) {
    const ext = (file.name.split(".").pop() || "jpg").toLowerCase();
    const path = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}.${ext}`;
    const { error } = await supabase.storage.from(PHOTO_BUCKET).upload(path, file, {
      cacheControl: "3600",
      upsert: false,
    });
    if (error) {
      if (/bucket not found/i.test(error.message)) {
        throw new Error(
          `Bucket Storage "${PHOTO_BUCKET}" belum ada di project Supabase Anda. ` +
          `Buka Supabase Dashboard → Storage → New bucket → beri nama persis "${PHOTO_BUCKET}" ` +
          `→ aktifkan "Public bucket" → Save. Lalu coba unggah foto lagi.`
        );
      }
      throw new Error(`Gagal unggah foto: ${error.message}`);
    }
    const { data } = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(path);
    result[key] = data.publicUrl;
  }
  return result;
}

// ================= ADD / EDIT MODAL =================

addBtn.addEventListener("click", () => openFormModal(emptyRecord(currentSchema())));
formModalClose.addEventListener("click", closeFormModal);
formCancelBtn.addEventListener("click", closeFormModal);
formModalOverlay.addEventListener("click", (e) => {
  if (e.target === formModalOverlay) closeFormModal();
});

function openFormModal(record, opts = {}) {
  editingRow = { ...record };
  editingGroupIds = opts.groupIds || null;
  const schema = currentSchema();
  const isEdit = Boolean(record.id);
  const isGroupEdit = Boolean(editingGroupIds);
  formModalTitle.textContent = isGroupEdit
    ? `Edit Grup: ${record.nama_barang || ""} (${editingGroupIds.length} unit)`
    : isEdit
    ? "Edit Data Aset"
    : "Tambah Data Aset";
  pendingPhotoFiles = {};

  formGrid.innerHTML = "";
  schema.fields.forEach((f) => {
    if (f.type === "image") {
      formGrid.appendChild(buildImageField(f, record));
      return;
    }

    const wrap = document.createElement("div");
    wrap.className = "form-field" + (f.type === "textarea" ? " full" : "");

    const label = document.createElement("label");
    label.innerHTML = f.label + (f.required ? '<span class="req">*</span>' : "");
    wrap.appendChild(label);

    let input;
    if (f.type === "textarea") {
      input = document.createElement("textarea");
    } else if (f.type === "select") {
      input = document.createElement("select");
      const blank = document.createElement("option");
      blank.value = "";
      blank.textContent = "— pilih —";
      input.appendChild(blank);
      f.options.forEach((opt) => {
        const o = document.createElement("option");
        o.value = opt;
        o.textContent = opt;
        input.appendChild(o);
      });
    } else if (f.type === "currency") {
      input = document.createElement("input");
      input.type = "text";
      input.inputMode = "numeric";
      input.placeholder = "0";
      input.autocomplete = "off";
    } else {
      input = document.createElement("input");
      input.type = f.type === "number" ? "number" : f.type === "date" ? "date" : "text";
    }
    if (f.allowCustom) setupCustomSelect(input, f, record[f.key]);
    input.name = f.key;
    input.value = f.type === "currency" ? formatRupiah(record[f.key]) : record[f.key] ?? "";
    if (f.required) input.required = true;

    // Input "Harga": diformat otomatis pakai pemisah ribuan (titik) tiap kali
    // user mengetik, supaya langsung terlihat seperti "1.500.000" (bukan cuma
    // angka polos). Nilai mentahnya tetap dikonversi ke angka saat disimpan.
    if (f.type === "currency") {
      input.addEventListener("input", () => {
        const caretFromEnd = input.value.length - input.selectionStart;
        input.value = formatRupiah(input.value);
        const pos = Math.max(0, input.value.length - caretFromEnd);
        input.setSelectionRange(pos, pos);
      });
    }

    // Tambah Data baru (bukan edit, bukan edit grup): "No Urut" diisi contoh
    // nilai awal berpadding 4 digit ("0001") supaya saat batch >1 langsung
    // menghasilkan rentang rapi seperti 0001-0010. User tetap bebas mengubahnya.
    // Tidak berlaku untuk skema yang memakai kolom ini sebagai isian bebas
    // (mis. "Titik Koordinat" pada KIB C — lihat schema.noUrutFreeform).
    if (!isEdit && !isGroupEdit && f.key === "no_urut" && !record.no_urut && !schema.noUrutFreeform) {
      input.value = "0001";
    }

    // Saat edit grup: No Urut, No. Register & ID Pemda berbeda per unit. Field ini
    // TIDAK dikunci — nilai yang diisi di sini dipakai sebagai nilai AWAL, lalu saat
    // disimpan setiap unit dalam grup otomatis mendapat nilai berurutan
    // (unit 1 = nilai awal, unit 2 = nilai berikutnya, dst).
    if (isGroupEdit && (f.key === "nomor_register" || f.key === "id_pemda" || f.key === "no_urut")) {
      wrap.classList.add("group-sequential");
      const rangeText =
        f.key === "nomor_register"
          ? record.regRangeLabel
          : f.key === "id_pemda"
          ? record.idPemdaRangeLabel
          : record.noUrutRangeLabel;
      input.title =
        `Rentang saat ini: ${rangeText || "-"}. Nilai di sini dipakai sebagai nilai AWAL — ` +
        `akan diisi otomatis berurutan ke seluruh ${editingGroupIds ? editingGroupIds.length : 0} unit dalam grup ini.`;
      wrap.appendChild(input);
      const hint = document.createElement("div");
      hint.className = "field-hint";
      hint.textContent = `Rentang saat ini: ${rangeText || "-"} • nilai awal, diisi berurutan otomatis ke seluruh grup`;
      wrap.appendChild(hint);
      formGrid.appendChild(wrap);
      return;
    }

    wrap.appendChild(input);
    formGrid.appendChild(wrap);
  });

  // Jumlah Unit: dipakai saat Tambah (untuk membuat beberapa unit sekaligus)
  // maupun saat Edit/Edit Grup (untuk menambah atau mengurangi jumlah unit
  // yang salah/terlewat diisi sebelumnya). Nilai awal disesuaikan dengan
  // jumlah unit yang sedang diedit sekarang, supaya user tinggal menaikkan
  // atau menurunkan angkanya.
  editingOriginalQty = isGroupEdit ? editingGroupIds.length : 1;
  batchQtyInput.value = String(editingOriginalQty);
  batchSection.style.display = "block";

  if (isGroupEdit) {
    batchSectionLabel.innerHTML = `Jumlah Unit dalam grup ini (saat ini <b>${editingOriginalQty}</b> unit)`;
    batchSectionHint.innerHTML =
      `Ubah angka ini untuk menambah atau mengurangi jumlah unit dalam grup. ` +
      `<b>Menaikkan</b> angka akan membuat unit baru dengan data yang sama, melanjutkan urutan ` +
      `<b>No Urut</b>/<b>No. Register</b> yang sudah ada. <b>Menurunkan</b> angka akan menghapus ` +
      `unit paling akhir dalam grup ini (urutan terbesar) — pastikan itu memang unit yang ingin dihapus.`;
  } else if (isEdit) {
    batchSectionLabel.textContent = "Jumlah Unit (ubah jika jumlah unit yang diisi sebelumnya salah/terlewat)";
    batchSectionHint.innerHTML =
      `Data ini saat ini tercatat sebagai <b>1 unit</b>. Isi lebih dari 1 untuk membuat unit tambahan ` +
      `dengan data yang sama sebagai satu grup, masing-masing mendapat <b>No Urut</b> dan <b>No. Register</b> ` +
      `berurutan otomatis mulai dari nilai unit ini.`;
  } else {
    batchSectionLabel.innerHTML = "Jumlah Unit (duplikasi otomatis + No Urut &amp; No. Register berurutan)";
    batchSectionHint.innerHTML =
      `Isi lebih dari 1 untuk membuat beberapa unit sekaligus dengan data yang sama,
      masing-masing mendapat <b>No Urut</b> dan <b>No. Register</b> berurutan otomatis
      (mis. isi <b>10</b> dan No Urut <b>0001</b> → dibuat rentang 0001-0010). Data akan
      otomatis mengelompok berdasarkan Nama Barang pada tampilan tabel.`;
  }

  formModalOverlay.style.display = "flex";
}

// Membuka form edit untuk SATU grup sekaligus: prefill dari data unit
// pertama. Nomor Register & ID Pemda diisi dengan nilai AWAL grup (bukan
// dikunci) — kalau diubah/disimpan, keduanya otomatis dibuat berurutan untuk
// SEMUA unit dalam grup itu (unit ke-1 dapat nilai awal, unit ke-2 nilai
// berikutnya, dst — lihat submit handler & generateSequentialRegisters).
function openGroupEditModal(schema, group) {
  const sample = {
    ...group.items[0],
    nomor_register: group.regStart || group.items[0].nomor_register || "",
    id_pemda: group.idPemdaStart || group.items[0].id_pemda || "",
    no_urut: group.noUrutStart || group.items[0].no_urut || "",
    regRangeLabel: group.regRange,
    idPemdaRangeLabel: group.idPemdaRange,
    noUrutRangeLabel: group.noUrutRange,
  };
  const ids = group.items.map((r) => r.id);
  openFormModal(sample, { groupIds: ids });
}

function closeFormModal() {
  formModalOverlay.style.display = "none";
  editingRow = null;
  editingGroupIds = null;
  pendingPhotoFiles = {};
}

// ================= LIHAT (VIEW DETAIL, READ-ONLY) =================
// Menampilkan seluruh field satu data (bukan cuma kolom tabel depan) tanpa
// membuka form edit. Kalau dipanggil dari baris grup, ditambah daftar tiap
// unit dalam grup itu (No Urut / No. Register / ID Pemda masing-masing).

detailModalClose.addEventListener("click", closeDetailModal);
detailCloseBtn.addEventListener("click", closeDetailModal);
detailModalOverlay.addEventListener("click", (e) => {
  if (e.target === detailModalOverlay) closeDetailModal();
});

function closeDetailModal() {
  detailModalOverlay.style.display = "none";
  detailModalBody.innerHTML = "";
}

function renderDetailFields(schema, row) {
  return schema.fields
    .map((f) => {
      let valueHtml;
      if (f.type === "image") {
        const url = row[f.key];
        valueHtml = url
          ? `<img src="${escapeHtml(url)}" alt="${escapeHtml(f.label)}" class="detail-photo" />`
          : `<span class="muted">-</span>`;
      } else {
        valueHtml = `<span class="detail-value">${renderCell(f, row)}</span>`;
      }
      return `<div class="detail-row"><span class="detail-label">${escapeHtml(f.label)}</span>${valueHtml}</div>`;
    })
    .join("");
}

function openDetailModal(schema, row, opts = {}) {
  const groupItems = opts.groupItems || null;
  const isGroup = Boolean(groupItems && groupItems.length > 1);

  detailModalTitle.textContent = isGroup
    ? `Detail Grup: ${groupDisplayName(schema, row)} (${groupItems.length} unit)`
    : "Detail Data Aset";

  let html = `<div class="detail-fields">${renderDetailFields(schema, row)}</div>`;

  if (isGroup) {
    html +=
      `<h3 class="detail-subtitle">Daftar Unit dalam Grup Ini (${groupItems.length} unit)</h3>
       <div class="table-scroll">
         <table class="detail-unit-table">
           <thead>
             <tr><th>No</th><th>${escapeHtml(noUrutLabel(schema))}</th><th>ID Pemda</th><th>No. Register</th></tr>
           </thead>
           <tbody>` +
      groupItems
        .map(
          (item, i) =>
            `<tr><td>${i + 1}</td><td>${escapeHtml(item.no_urut ?? "-")}</td><td>${escapeHtml(
              item.id_pemda ?? "-"
            )}</td><td>${escapeHtml(item.nomor_register ?? "-")}</td></tr>`
        )
        .join("") +
      `</tbody>
         </table>
       </div>`;
  }

  detailModalBody.innerHTML = html;
  detailModalOverlay.style.display = "flex";
}

// Menghasilkan No. Register berurutan otomatis sebanyak `qty`, dimulai dari
// angka yang terkandung pada `startReg` (mis. "001" -> 001..010). Prefix/teks
// non-angka pada startReg tetap dipertahankan (mis. "REG-001" -> REG-002, ...),
// dan lebar padding angka mengikuti panjang digit pada startReg (minimal 3).
function generateSequentialRegisters(startReg, qty, minWidth = 3) {
  const raw = (startReg ?? "").toString().trim();
  const match = raw.match(/^(.*?)(\d+)(\D*)$/);
  let prefix = "";
  let suffix = "";
  let width = minWidth;
  let start = 1;
  if (match) {
    prefix = match[1];
    suffix = match[3];
    width = Math.max(match[2].length, minWidth);
    start = parseInt(match[2], 10);
  } else if (raw) {
    // tidak ada angka sama sekali, pakai teks apa adanya sebagai prefix
    prefix = raw + "-";
  }
  const results = [];
  for (let i = 0; i < qty; i += 1) {
    const num = String(start + i).padStart(width, "0");
    results.push(`${prefix}${num}${suffix}`);
  }
  return results;
}

assetForm.addEventListener("submit", async (e) => {
  e.preventDefault();
  const schema = currentSchema();

  formSaveBtn.disabled = true;
  formSaveBtn.textContent = "Mengunggah foto…";

  let uploadedUrls;
  try {
    uploadedUrls = await uploadPendingPhotos();
  } catch (err) {
    formSaveBtn.disabled = false;
    formSaveBtn.textContent = "Simpan";
    alert(err.message);
    return;
  }

  const formData = new FormData(assetForm);
  const payload = {};
  schema.fields.forEach((f) => {
    let val = formData.get(f.key);
    if (val === "") val = null;
    if (f.type === "number" && val !== null) val = Number(val);
    if (f.type === "currency" && val !== null) val = parseRupiah(val);
    payload[f.key] = val;
  });
  Object.assign(payload, uploadedUrls);

  const isGroupEdit = Boolean(editingGroupIds && editingGroupIds.length);
  const isEdit = !isGroupEdit && Boolean(editingRow && editingRow.id);
  // Jumlah Unit yang diisi user di form (dipakai untuk Tambah baru, DAN untuk
  // menambah/mengurangi jumlah unit saat Edit/Edit Grup — lihat cabang di bawah).
  const newQty = Math.max(1, parseInt(batchQtyInput.value, 10) || 1);

  formSaveBtn.textContent = "Menyimpan…";

  let error;
  if (isGroupEdit) {
    // Edit grup: field biasa (termasuk foto) diterapkan sama ke semua unit.
    // No. Register & ID Pemda diperlakukan khusus — nilai yang diisi di form
    // dipakai sebagai nilai AWAL, lalu dibuat berurutan otomatis untuk tiap
    // unit dalam grup (unit ke-1 = nilai awal, unit ke-2 = nilai berikutnya,
    // dst), jadi tiap unit tetap punya No. Register & ID Pemda yang berbeda.
    //
    // "Jumlah Unit" di form ini juga bisa diubah untuk menambah unit baru
    // (jika jumlahnya dinaikkan) atau menghapus unit paling akhir dalam grup
    // (jika jumlahnya diturunkan) — supaya kesalahan/kelalaian jumlah unit
    // saat input pertama kali bisa diperbaiki tanpa hapus-tambah manual.
    const oldQty = editingGroupIds.length;
    const qty = newQty;
    const startReg = payload.nomor_register;
    const startIdPemda = payload.id_pemda;
    const startNoUrut = payload.no_urut;
    const newRegs = startReg ? generateSequentialRegisters(startReg, qty) : null;
    const newIdPemda = startIdPemda ? generateSequentialRegisters(startIdPemda, qty) : null;
    const newNoUrut = startNoUrut ? generateSequentialRegisters(startNoUrut, qty, 4) : null;
    delete payload.nomor_register;
    delete payload.id_pemda;
    delete payload.no_urut;

    const keepCount = Math.min(oldQty, qty);
    for (let i = 0; i < keepCount; i += 1) {
      const rowPayload = { ...payload };
      if (newRegs) rowPayload.nomor_register = newRegs[i];
      if (newIdPemda) rowPayload.id_pemda = newIdPemda[i];
      if (newNoUrut) rowPayload.no_urut = newNoUrut[i];
      const { error: rowError } = await supabase
        .from(schema.table)
        .update(rowPayload)
        .eq("id", editingGroupIds[i]);
      if (rowError) {
        error = rowError;
        break;
      }
    }

    if (!error && qty > oldQty) {
      // Jumlah dinaikkan: tambah unit baru melanjutkan urutan No Urut/No. Register/ID Pemda.
      const extraRows = [];
      for (let i = oldQty; i < qty; i += 1) {
        const rowPayload = { ...payload };
        if (newRegs) rowPayload.nomor_register = newRegs[i];
        if (newIdPemda) rowPayload.id_pemda = newIdPemda[i];
        if (newNoUrut) rowPayload.no_urut = newNoUrut[i];
        extraRows.push(rowPayload);
      }
      ({ error } = await supabase.from(schema.table).insert(extraRows));
    } else if (!error && qty < oldQty) {
      // Jumlah diturunkan: hapus unit paling akhir dalam grup (urutan terbesar).
      const removeIds = editingGroupIds.slice(qty);
      ({ error } = await supabase.from(schema.table).delete().in("id", removeIds));
    }
  } else if (isEdit) {
    if (newQty <= 1) {
      ({ error } = await supabase.from(schema.table).update(payload).eq("id", editingRow.id));
    } else {
      // Jumlah Unit dinaikkan saat edit satu data: data ini jadi unit pertama,
      // lalu ditambahkan (newQty - 1) unit baru dengan data sama, masing-masing
      // melanjutkan urutan No Urut/No. Register — sehingga jadi satu grup.
      const startReg = payload.nomor_register;
      const startNoUrut = payload.no_urut;
      const newRegs = startReg ? generateSequentialRegisters(startReg, newQty) : null;
      const newNoUrut = startNoUrut ? generateSequentialRegisters(startNoUrut, newQty, 4) : null;

      const firstPayload = { ...payload };
      if (newRegs) firstPayload.nomor_register = newRegs[0];
      if (newNoUrut) firstPayload.no_urut = newNoUrut[0];
      ({ error } = await supabase.from(schema.table).update(firstPayload).eq("id", editingRow.id));

      if (!error) {
        const extraRows = [];
        for (let i = 1; i < newQty; i += 1) {
          const rowPayload = { ...payload };
          if (newRegs) rowPayload.nomor_register = newRegs[i];
          if (newNoUrut) rowPayload.no_urut = newNoUrut[i];
          extraRows.push(rowPayload);
        }
        ({ error } = await supabase.from(schema.table).insert(extraRows));
      }
    }
  } else if (newQty > 1) {
    // Buat beberapa unit sekaligus dengan data sama, No. Register berurutan otomatis,
    // dan otomatis mengelompok (grup ditentukan dari nama_barang yang sama).
    const registers = generateSequentialRegisters(payload.nomor_register, newQty);
    const noUruts = payload.no_urut ? generateSequentialRegisters(payload.no_urut, newQty, 4) : null;
    const rows = registers.map((reg, i) => ({
      ...payload,
      nomor_register: reg,
      ...(noUruts ? { no_urut: noUruts[i] } : {}),
    }));
    ({ error } = await supabase.from(schema.table).insert(rows));
  } else {
    ({ error } = await supabase.from(schema.table).insert(payload));
  }

  formSaveBtn.disabled = false;
  formSaveBtn.textContent = "Simpan";

  if (error) {
    alert("Gagal menyimpan: " + error.message);
    return;
  }
  closeFormModal();
  loadData();
});

// ================= DELETE CONFIRM =================

// deleteTarget menyimpan daftar ID yang akan dihapus (dukung hapus satu baris
// maupun hapus satu grup sekaligus/banyak unit) beserta baris aslinya (dipakai
// untuk ikut menghapus file foto terkait di Supabase Storage).

function openConfirmModal(row) {
  deleteTarget = { ids: [row.id], rows: [row] };
  confirmMessage.textContent = `Hapus data "${row.nama_barang || row.id}"? Tindakan ini tidak dapat dibatalkan.`;
  confirmModalOverlay.style.display = "flex";
}

// Hapus seluruh unit dalam satu grup (tampilan kelompok) sekaligus.
function openConfirmModalGroup(schema, group) {
  deleteTarget = { ids: group.items.map((r) => r.id), rows: group.items };
  confirmMessage.textContent =
    `Hapus grup "${group.name}" beserta seluruh ${group.count} unit di dalamnya ` +
    `(${noUrutLabel(schema)}: ${group.noUrutRange})? Tindakan ini tidak dapat dibatalkan.`;
  confirmModalOverlay.style.display = "flex";
}

// Mengubah public URL hasil getPublicUrl() menjadi path relatif di dalam bucket,
// supaya bisa dipakai untuk storage.remove(). Kalau URL bukan dari bucket foto
// ini (mis. foto lama dari sumber lain), kembalikan null supaya diabaikan.
function storagePathFromPublicUrl(url) {
  if (!url) return null;
  const marker = `/object/public/${PHOTO_BUCKET}/`;
  const idx = url.indexOf(marker);
  if (idx === -1) return null;
  const path = url.slice(idx + marker.length).split("?")[0];
  return path ? decodeURIComponent(path) : null;
}

// Mengumpulkan semua path foto (dari field bertipe "image" pada skema) yang
// dipakai oleh baris-baris yang akan dihapus, supaya filenya ikut dibersihkan
// dari Supabase Storage dan tidak menumpuk memakan kuota.
function collectPhotoPaths(schema, rows) {
  const imageFields = schema.fields.filter((f) => f.type === "image");
  if (imageFields.length === 0) return [];
  const paths = new Set();
  rows.forEach((row) => {
    imageFields.forEach((f) => {
      const path = storagePathFromPublicUrl(row[f.key]);
      if (path) paths.add(path);
    });
  });
  return Array.from(paths);
}

confirmCancelBtn.addEventListener("click", () => {
  confirmModalOverlay.style.display = "none";
  deleteTarget = null;
});
confirmModalOverlay.addEventListener("click", (e) => {
  if (e.target === confirmModalOverlay) confirmModalOverlay.style.display = "none";
});
confirmDeleteBtn.addEventListener("click", async () => {
  if (!deleteTarget || !deleteTarget.ids || deleteTarget.ids.length === 0) return;
  const schema = currentSchema();
  confirmDeleteBtn.disabled = true;

  const { error } = await supabase.from(schema.table).delete().in("id", deleteTarget.ids);

  if (!error) {
    // Hapus data berhasil: baru hapus file foto terkait dari Storage. Kalau
    // ini gagal (mis. bucket policy), cukup dicatat di console tanpa
    // menggagalkan alur hapus data (data sudah terhapus lebih dulu).
    const photoPaths = collectPhotoPaths(schema, deleteTarget.rows || []);
    if (photoPaths.length > 0) {
      const { error: storageError } = await supabase.storage.from(PHOTO_BUCKET).remove(photoPaths);
      if (storageError) console.error("Gagal menghapus foto terkait:", storageError.message);
    }
  }

  confirmDeleteBtn.disabled = false;
  if (error) alert("Gagal menghapus: " + error.message);
  confirmModalOverlay.style.display = "none";
  deleteTarget = null;
  loadData();
});

// Penandatangan KIB diambil dari menu Pegawai setiap kali export.
// Bila satu jabatan diisi lebih dari satu orang, dipakai data yang paling baru ditambahkan.
async function ambilPejabat() {
  const { data, error } = await fetchAllRows(() => supabase.from("pegawai").select("*").order("created_at", { ascending: false }).order("id"));
  if (error) throw new Error("Data pegawai gagal dimuat: " + error.message);
  const cari = (jabatan) => (data || []).find((r) => r.jabatan === jabatan);
  const kepala = cari("Kepala Sekolah");
  const pengurus = cari("Pengurus Barang Pembantu");
  const kosong = [!kepala && "Kepala Sekolah", !pengurus && "Pengurus Barang Pembantu"].filter(Boolean);
  if (kosong.length) alert(`Belum ada pegawai dengan jabatan ${kosong.join(" dan ")}. Tanda tangannya akan dikosongkan.`);
  const titik = "..............................";
  return {
    kepalaNama: kepala?.nama_lengkap || titik,
    kepalaNip: kepala?.nip || "-",
    pengurusNama: pengurus?.nama_lengkap || titik,
    pengurusNip: pengurus?.nip || "-",
  };
}

// ================= EXPORT EXCEL =================

exportExcelBtn.addEventListener("click", async () => {
  const schema = currentSchema();
  const { data: allData, error } = await fetchAllRows(() => supabase.from(schema.table).select("*").order("id"));
  if (error) return alert("Gagal mengambil data: " + error.message);
  const data = filterByKibTahun(schema, allData);

  if (schema.key === "E") {
    try {
      await exportKibExcel(schema, data || [], { ruangChoice: exportRuangSelect.value, tahun: kibFilterTahun, pejabat: await ambilPejabat() });
    } catch (err) {
      alert("Gagal membuat Excel: " + err.message);
    }
    return;
  }

  const headers = schema.fields.map((f) => f.label);
  const rows = (data || []).map((row, idx) => {
    // Kolom "No" (No urut) otomatis ditambahkan sebagai kolom pertama.
    const obj = { No: idx + 1 };
    schema.fields.forEach((f, i) => (obj[headers[i]] = row[f.key] ?? ""));
    return obj;
  });

  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, schema.key);
  XLSX.writeFile(wb, `${schema.table}.xlsx`);
});

// ================= EXPORT PDF =================

exportPdfBtn.addEventListener("click", async () => {
  const schema = currentSchema();
  const { data: allData, error } = await fetchAllRows(() => supabase.from(schema.table).select("*").order("id"));
  if (error) return alert("Gagal mengambil data: " + error.message);
  const data = filterByKibTahun(schema, allData);
  if (schema.key === "E") {
    try {
      exportKibPdf(schema, data || [], { ruangChoice: exportRuangSelect.value, tahun: kibFilterTahun, pejabat: await ambilPejabat() });
    } catch (err) {
      alert("Gagal membuat PDF: " + err.message);
    }
    return;
  }
  exportTablePdf(schema, data || []);
});

function exportTablePdf(schema, rows) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });

  // Export tabel penuh bisa berisi banyak unit kerja/tahun berbeda, jadi kop
  // di sini memakai baris kosong ({}) — baris 2 judul cukup "KIB <huruf>"
  // tanpa nama unit kerja / tahun tertentu.
  const y = drawPdfLetterhead(doc, schema, {});
  doc.setFontSize(9);
  doc.setTextColor(90, 90, 90);
  doc.text(schema.description, doc.internal.pageSize.getWidth() / 2, y, { align: "center" });
  doc.setTextColor(0, 0, 0);

  // Kolom "No" (No urut) otomatis ditambahkan sebagai kolom pertama, sama
  // seperti No urut yang tampil di tabel utama.
  const headers = ["No", ...schema.fields.map((f) => f.label)];
  const body = rows.map((row, idx) => [
    String(idx + 1),
    ...schema.fields.map((f) =>
      f.type === "currency" ? formatRupiah(row[f.key]) : (row[f.key] ?? "").toString()
    ),
  ]);

  doc.autoTable({
    startY: y + 12,
    head: [headers],
    body,
    styles: { fontSize: 7, cellPadding: 3 },
    headStyles: { fillColor: [30, 64, 175] },
    theme: "grid",
    margin: { left: 20, right: 20 },
  });

  doc.save(`${schema.table}.pdf`);
}

// Mengambil gambar dari URL publik Supabase Storage dan mengubahnya menjadi
// data URL base64 supaya bisa disisipkan ke PDF via jsPDF.addImage. Kalau
// gagal (mis. offline / CORS), kembalikan null dan PDF tetap dibuat tanpa foto.
async function fetchImageAsDataUrl(url) {
  try {
    const res = await fetch(url);
    const blob = await res.blob();
    const format = blob.type.includes("png") ? "PNG" : "JPEG";
    const dataUrl = await new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = reject;
      reader.readAsDataURL(blob);
    });
    return { dataUrl, format };
  } catch {
    return null;
  }
}

// Mengambil "tahun" otomatis dari data satu baris, sesuai `schema.yearField`
// (mis. tahun_pengadaan untuk KIB A/D, tahun_pembelian untuk KIB B, tahun
// untuk KIB E). Untuk KIB C yang cuma punya tanggal dokumen, cukup ambil
// 4 digit tahun dari tanggal itu (mis. "2024-05-01" -> "2024").
function getRecordYear(schema, row) {
  const field = schema.yearField;
  if (!field) return "";
  const raw = row[field];
  if (raw === null || raw === undefined || raw === "") return "";
  const match = String(raw).match(/\d{4}/);
  return match ? match[0] : String(raw);
}

// Menggambar kop PDF (letterhead): logo Kabupaten Brebes di kiri, dan judul
// 2 baris di kanannya — baris 1 "INVENTARIS BMD KAB.BREBES" tetap, baris 2
// "KIB <huruf> <UNIT KERJA> TAHUN <tahun>" dibuat otomatis dari data baris
// (unit kerja & tahun). Sama seperti contoh kop yang diberikan user. `row`
// boleh objek kosong ({}) untuk PDF yang tidak mewakili satu unit tertentu
// (mis. export tabel penuh) — baris 2 lalu cuma jadi "KIB <huruf>".
// Mengembalikan koordinat Y tempat konten berikutnya boleh mulai digambar.
function drawPdfLetterhead(doc, schema, row) {
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 40;
  const logoX = marginX;
  const logoY = 22;
  const logoW = 46;
  const logoH = 44;

  try {
    doc.addImage(BREBES_LOGO_DATA_URL, "PNG", logoX, logoY, logoW, logoH);
  } catch {
    // kalau logo gagal digambar (mis. format tidak didukung), PDF tetap dibuat tanpa logo
  }

  const unit = (row.unit_kerja || "").toString().trim().toUpperCase();
  const year = getRecordYear(schema, row);
  let line2 = `KIB ${schema.key}`;
  if (unit) line2 += ` ${unit}`;
  if (year) line2 += ` TAHUN ${year}`;

  // Judul di-tengahkan ke LEBAR HALAMAN (bukan cuma nempel di sebelah kanan
  // logo) supaya rapi seperti kop surat resmi. Lebar teks dibatasi simetris
  // (jarak dari logo di kiri = jarak dari tepi kanan) supaya tidak menabrak logo.
  const centerX = pageWidth / 2;
  const sideMargin = logoX + logoW + 16;
  const maxTextWidth = pageWidth - sideMargin * 2;

  doc.setFont(undefined, "bold");
  doc.setFontSize(13);
  const line1Wrapped = doc.splitTextToSize("INVENTARIS BMD KAB.BREBES", maxTextWidth);
  const line2Wrapped = doc.splitTextToSize(line2, maxTextWidth);

  let y = logoY + 16;
  doc.text(line1Wrapped, centerX, y, { align: "center" });
  y += line1Wrapped.length * 16 + 6;
  doc.text(line2Wrapped, centerX, y, { align: "center" });
  y += line2Wrapped.length * 16;
  doc.setFont(undefined, "normal");

  const headerBottom = Math.max(y, logoY + logoH) + 8;

  // Garis pemisah di bawah kop, rata kiri-kanan (dari margin kiri sampai
  // margin kanan halaman) — ciri khas kop surat resmi.
  doc.setDrawColor(30, 64, 175);
  doc.setLineWidth(1);
  doc.line(marginX, headerBottom, pageWidth - marginX, headerBottom);

  return headerBottom + 10;
}

// Membuat PDF 1 halaman bergaya "Kartu Inventaris": tabel Field/Nilai di kiri,
// foto di kanan. Dipakai baik untuk PDF 1 data (per unit) maupun PDF Rangkuman
// grup — untuk grup, `row.nomor_register` & `row.id_pemda` sudah berisi rentang
// (mis. "000013 – 000028"). Kop (logo + judul) dibuat lewat drawPdfLetterhead();
// tidak ada teks lain di bawah kop supaya PDF selalu muat 1 halaman.
async function buildRecordPdf(schema, row, { filename, noUrut } = {}) {
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });

  // Baris deskripsi KIB & subjudul rangkuman grup (jumlah unit / rentang No.
  // Register & ID Pemda) sengaja TIDAK dicetak lagi di sini — supaya tabel
  // Field/Nilai + foto selalu muat dalam 1 halaman dan PDF tidak meluber ke
  // halaman ke-2.
  const startY = drawPdfLetterhead(doc, schema, row) + 4;

  const imageField = schema.fields.find((f) => f.type === "image");
  if (imageField && row[imageField.key]) {
    const img = await fetchImageAsDataUrl(row[imageField.key]);
    if (img) {
      const pageWidth = doc.internal.pageSize.getWidth();
      const imgWidth = 140;
      const imgHeight = 180;
      doc.addImage(img.dataUrl, img.format, pageWidth - 40 - imgWidth, startY - 5, imgWidth, imgHeight);
    }
  }

  const body = schema.fields
    .filter((f) => f.type !== "image")
    .map((f) => [f.label, f.type === "currency" ? formatRupiah(row[f.key]) : (row[f.key] ?? "").toString()]);

  doc.autoTable({
    startY,
    head: [["Field", "Nilai"]],
    body,
    styles: { fontSize: 10, cellPadding: 5 },
    headStyles: { fillColor: [30, 64, 175] },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 150 } },
    tableWidth: 300,
    theme: "grid",
  });

  doc.save(filename);
}

async function exportSingleRecordPdf(schema, row, noUrut) {
  await buildRecordPdf(schema, row, { filename: `${schema.table}_${row.id || "record"}.pdf`, noUrut });
}

// PDF Rangkuman grup: 1 halaman yang mewakili seluruh unit dalam grup (data
// diambil dari unit pertama, karena field-nya sama persis untuk semua unit),
// dengan Nomor Register DAN ID Pemda otomatis ditampilkan sebagai rentang
// (mis. "000013 – 000028"), bukan cuma nilai unit pertama saja.
async function exportGroupPdf(schema, group, noUrut) {
  const row = {
    ...group.items[0],
    nomor_register: group.regRange,
    id_pemda: group.idPemdaRange,
    no_urut: group.noUrutRange,
  };
  const safeName = String(group.name).replace(/[^a-z0-9]+/gi, "_").toLowerCase();
  await buildRecordPdf(schema, row, {
    filename: `${schema.table}_rangkuman_${safeName}.pdf`,
    noUrut,
  });
}

// ================= IMPORT EXCEL =================

importFileInput.addEventListener("change", async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  const schema = currentSchema();

  try {
    const allRows = await parseExcelFile(file, schema);
    const requiredKeys = schema.fields.filter((f) => f.required).map((f) => f.key);

    const validRows = [];
    const skipped = [];
    allRows.forEach((row, idx) => {
      const missing = requiredKeys.filter((k) => !row[k] || String(row[k]).trim() === "");
      if (missing.length > 0) {
        skipped.push(`Baris ${idx + 2}: kolom wajib kosong (${missing.join(", ")})`);
      } else {
        validRows.push(row);
      }
    });

    if (validRows.length === 0) {
      alert(
        "Tidak ada baris valid untuk diimpor.\n\n" +
          (skipped.length ? "Masalah:\n" + skipped.slice(0, 15).join("\n") : "")
      );
    } else {
      const { error } = await supabase.from(schema.table).insert(validRows);
      if (error) {
        alert("Gagal mengimpor: " + error.message);
      } else {
        let msg = `${validRows.length} baris berhasil diimpor.`;
        if (skipped.length > 0) {
          msg +=
            `\n\n${skipped.length} baris dilewati karena data wajib kosong:\n` +
            skipped.slice(0, 15).join("\n") +
            (skipped.length > 15 ? `\n… dan ${skipped.length - 15} baris lainnya.` : "");
        }
        alert(msg);
        loadData();
      }
    }
  } catch (err) {
    alert("Gagal membaca file: " + err.message);
  } finally {
    importFileInput.value = "";
  }
});

function normalizeLabel(str) {
  return String(str)
    .toLowerCase()
    .replace(/[\s_\-./]+/g, ""); // buang spasi, garis bawah, strip, titik, garis miring, baris baru
}

function parseExcelFile(file, schema) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => {
      try {
        const wb = XLSX.read(e.target.result, { type: "binary" });
        const sheet = wb.Sheets[wb.SheetNames[0]];
        const json = XLSX.utils.sheet_to_json(sheet, { defval: "" });

        const labelToKey = {};
        const fieldByKey = {};
        schema.fields.forEach((f) => {
          labelToKey[normalizeLabel(f.label)] = f.key;
          fieldByKey[f.key] = f;
        });

        const rows = json
          .map((row) => {
            const mapped = {};
            Object.entries(row).forEach(([label, value]) => {
              const key = labelToKey[normalizeLabel(label)];
              if (!key) return;
              // Kolom harga: terima baik angka polos maupun teks berformat
              // ("Rp 1.500.000", "1.500.000") dan simpan sebagai angka murni.
              if (fieldByKey[key].type === "currency") {
                mapped[key] = parseRupiah(value);
              } else if (fieldByKey[key].type === "date") {
                mapped[key] = parseTanggal(value);
              } else {
                mapped[key] = value;
              }
            });
            return mapped;
          })
          // buang baris yang seluruh isinya kosong (mis. baris kosong di akhir file)
          .filter((mapped) =>
            Object.values(mapped).some((v) => v !== "" && v !== null && v !== undefined)
          );
        resolve(rows);
      } catch (err) {
        reject(err);
      }
    };
    reader.onerror = reject;
    reader.readAsBinaryString(file);
  });
}

// ================= CETAK STIKER =================
// Fitur stiker: menu terpisah dari tabel data biasa. User memilih KIB,
// mencentang barang yang mau dicetak stikernya, lalu isi "Nomor Lokasi"
// secara manual (berlaku sama untuk semua stiker yang dicetak sekaligus,
// karena nomor lokasi mewakili lokasi unit kerja, bukan per barang).
// Semua data lain (Kode Barang, Nama Barang/Judul, No. Register, Tahun,
// Harga) diambil otomatis dari data barang yang sudah tersimpan.

function populateStikerKibSelect() {
  if (stikerKibSelect.options.length > 0) return;
  KIB_LIST.forEach((s) => {
    const opt = document.createElement("option");
    opt.value = s.key;
    opt.textContent = s.title;
    stikerKibSelect.appendChild(opt);
  });
}

function initStikerView() {
  populateStikerKibSelect();
  stikerKibSelect.value = stikerKibKey;
  if (!stikerLokasiInput.value) {
    stikerLokasiInput.value = localStorage.getItem(STIKER_LOKASI_STORAGE_KEY) || "";
  }
  if (stikerRows.length === 0) {
    loadStikerData();
  } else {
    renderStikerList();
    updateStikerPreview();
  }
}

stikerKibSelect.addEventListener("change", () => {
  stikerKibKey = stikerKibSelect.value;
  stikerSelectedIds = new Set();
  stikerSearch = "";
  stikerSearchInput.value = "";
  stikerFilterJudul = "";
  stikerFilterTahun = "";
  loadStikerData();
});

stikerFilterJudulSelect.addEventListener("change", (e) => {
  stikerFilterJudul = e.target.value;
  renderStikerList();
  updateStikerPreview();
});

stikerFilterTahunSelect.addEventListener("change", (e) => {
  stikerFilterTahun = e.target.value;
  populateStikerFilterOptions(KIB_SCHEMAS[stikerKibKey]);
  renderStikerList();
  updateStikerPreview();
});

stikerLokasiInput.addEventListener("input", () => {
  localStorage.setItem(STIKER_LOKASI_STORAGE_KEY, stikerLokasiInput.value);
  updateStikerPreview();
  if (stikerReviewModalOverlay.style.display !== "none") renderStikerReviewGrid();
});

let stikerSearchTimer = null;
stikerSearchInput.addEventListener("input", (e) => {
  stikerSearch = e.target.value;
  clearTimeout(stikerSearchTimer);
  stikerSearchTimer = setTimeout(renderStikerList, 250);
});

stikerSelectAllCheckbox.addEventListener("change", () => {
  const filtered = getStikerFilteredRows();
  if (stikerSelectAllCheckbox.checked) {
    filtered.forEach((r) => stikerSelectedIds.add(r.id));
  } else {
    filtered.forEach((r) => stikerSelectedIds.delete(r.id));
  }
  renderStikerList();
  updateStikerPreview();
});

stikerGenerateBtn.addEventListener("click", generateStikerPdf);
stikerReviewPrintBtn.addEventListener("click", generateStikerPdf);

// ---------- review modal: pratinjau semua stiker terpilih sebelum cetak ----------
stikerReviewBtn.addEventListener("click", openStikerReviewModal);
stikerReviewModalClose.addEventListener("click", closeStikerReviewModal);
stikerReviewCloseBtn.addEventListener("click", closeStikerReviewModal);
stikerReviewModalOverlay.addEventListener("click", (e) => {
  if (e.target === stikerReviewModalOverlay) closeStikerReviewModal();
});

function openStikerReviewModal() {
  if (stikerSelectedIds.size === 0) {
    alert("Pilih minimal satu barang untuk direview.");
    return;
  }
  renderStikerReviewGrid();
  stikerReviewModalOverlay.style.display = "flex";
}

function closeStikerReviewModal() {
  stikerReviewModalOverlay.style.display = "none";
}

// ---------- panel "Warna Stiker per Tahun" ----------
// User atur rentang tahun + warnanya lewat modal ini (color picker bawaan
// browser), disimpan ke localStorage supaya tidak perlu edit kode. Selama
// modal terbuka, perubahan ditampung dulu di stikerColorRulesDraft; baru
// dipakai beneran (dan disimpan) kalau tombol "Simpan" ditekan.
stikerColorSettingsBtn.addEventListener("click", openStikerColorModal);
stikerColorModalClose.addEventListener("click", closeStikerColorModal);
stikerColorModalOverlay.addEventListener("click", (e) => {
  if (e.target === stikerColorModalOverlay) closeStikerColorModal();
});
stikerColorAddRuleBtn.addEventListener("click", () => {
  const lastRule = stikerColorRulesDraft[stikerColorRulesDraft.length - 1];
  stikerColorRulesDraft.push({
    from: lastRule ? (lastRule.to ?? lastRule.from) + 1 : new Date().getFullYear(),
    to: null,
    bgTop: "#ffffff",
    bgMiddle: "#ffffff",
    bgBottom: "#ffffff",
    text: "#0f2f7a",
    head: "#0f2f7a",
    headText: "#ffffff",
  });
  renderStikerColorRulesList();
});
stikerColorResetBtn.addEventListener("click", () => {
  stikerColorRulesDraft = STIKER_DEFAULT_COLOR_RULES.map((r) => ({ ...r }));
  renderStikerColorRulesList();
});
stikerColorSaveBtn.addEventListener("click", () => {
  const cleaned = stikerColorRulesDraft
    .filter((r) => Number.isFinite(Number(r.from)))
    .map((r) => ({
      from: Number(r.from),
      to: r.to === null || r.to === "" || r.to === undefined ? null : Number(r.to),
      bgTop: r.bgTop || STIKER_DEFAULT_COLOR.bgTop,
      bgMiddle: r.bgMiddle || STIKER_DEFAULT_COLOR.bgMiddle,
      bgBottom: r.bgBottom || STIKER_DEFAULT_COLOR.bgBottom,
      text: r.text || STIKER_DEFAULT_COLOR.text,
      head: r.head || STIKER_DEFAULT_COLOR.head,
      headText: r.headText || STIKER_DEFAULT_COLOR.headText,
    }));
  if (cleaned.length === 0) {
    alert("Minimal harus ada satu rentang tahun.");
    return;
  }
  stikerYearColorRules = cleaned;
  localStorage.setItem(STIKER_COLOR_RULES_STORAGE_KEY, JSON.stringify(cleaned));
  closeStikerColorModal();
  // Refresh tampilan yang lagi kelihatan supaya warnanya langsung berubah.
  updateStikerPreview();
  if (stikerReviewModalOverlay.style.display !== "none") renderStikerReviewGrid();
});

function openStikerColorModal() {
  stikerColorRulesDraft = stikerYearColorRules.map((r) => ({ ...r }));
  renderStikerColorRulesList();
  stikerColorModalOverlay.style.display = "flex";
}

function closeStikerColorModal() {
  stikerColorModalOverlay.style.display = "none";
}

function renderStikerColorRulesList() {
  if (stikerColorRulesDraft.length === 0) {
    stikerColorRulesList.innerHTML = `<div class="stiker-review-empty">Belum ada rentang tahun. Tambah dulu di bawah.</div>`;
    return;
  }
  stikerColorRulesList.innerHTML = "";
  stikerColorRulesDraft.forEach((rule, idx) => {
    const row = document.createElement("div");
    row.className = "stiker-color-rule";
    row.innerHTML = `
      <div class="stiker-color-rule-preview" data-role="preview">Contoh</div>
      <div class="stiker-color-field">
        <label>Dari tahun</label>
        <input type="number" data-role="from" value="${rule.from}" />
      </div>
      <div class="stiker-color-field">
        <label>Sampai tahun (kosongkan = seterusnya)</label>
        <input type="number" data-role="to" value="${rule.to === null || rule.to === undefined ? "" : rule.to}" placeholder="seterusnya" />
      </div>
      <div class="stiker-color-field">
        <label>Latar atas</label>
        <span class="stiker-color-swatch-label"><input type="color" data-role="bgTop" value="${rule.bgTop}" /></span>
      </div>
      <div class="stiker-color-field">
        <label>Latar tengah</label>
        <span class="stiker-color-swatch-label"><input type="color" data-role="bgMiddle" value="${rule.bgMiddle}" /></span>
      </div>
      <div class="stiker-color-field">
        <label>Latar bawah</label>
        <span class="stiker-color-swatch-label"><input type="color" data-role="bgBottom" value="${rule.bgBottom}" /></span>
      </div>
      <div class="stiker-color-field">
        <label>Teks isi &amp; garis</label>
        <span class="stiker-color-swatch-label"><input type="color" data-role="text" value="${rule.text}" /></span>
      </div>
      <div class="stiker-color-field">
        <label>Latar kop</label>
        <span class="stiker-color-swatch-label"><input type="color" data-role="head" value="${rule.head}" /></span>
      </div>
      <div class="stiker-color-field">
        <label>Teks kop</label>
        <span class="stiker-color-swatch-label"><input type="color" data-role="headText" value="${rule.headText}" /></span>
      </div>
      <button type="button" class="stiker-color-rule-remove" data-role="remove">✕ Hapus</button>
    `;
    const preview = row.querySelector('[data-role="preview"]');
    const applyPreview = () => {
      preview.style.background = `linear-gradient(to bottom, ${rule.bgTop}, ${rule.bgMiddle}, ${rule.bgBottom})`;
      preview.style.color = rule.text;
      preview.style.borderColor = rule.text;
    };
    applyPreview();
    row.querySelector('[data-role="from"]').addEventListener("input", (e) => {
      rule.from = e.target.value;
    });
    row.querySelector('[data-role="to"]').addEventListener("input", (e) => {
      rule.to = e.target.value;
    });
    row.querySelector('[data-role="bgTop"]').addEventListener("input", (e) => {
      rule.bgTop = e.target.value;
      applyPreview();
    });
    row.querySelector('[data-role="bgMiddle"]').addEventListener("input", (e) => {
      rule.bgMiddle = e.target.value;
      applyPreview();
    });
    row.querySelector('[data-role="bgBottom"]').addEventListener("input", (e) => {
      rule.bgBottom = e.target.value;
      applyPreview();
    });
    row.querySelector('[data-role="text"]').addEventListener("input", (e) => {
      rule.text = e.target.value;
      applyPreview();
    });
    ["head", "headText"].forEach((key) => {
      row.querySelector(`[data-role="${key}"]`).addEventListener("input", (e) => {
        rule[key] = e.target.value;
      });
    });
    row.querySelector('[data-role="remove"]').addEventListener("click", () => {
      stikerColorRulesDraft.splice(idx, 1);
      renderStikerColorRulesList();
    });
    stikerColorRulesList.appendChild(row);
  });
}

// Menampilkan seluruh stiker yang tercentang (ikut urutan data), memakai
// pratinjau HTML yang sama dengan stiker satuan, supaya tata letak & data
// yang terlihat di sini identik dengan hasil PDF-nya nanti. User masih bisa
// membatalkan centang satu barang langsung dari kartu review ini.
function renderStikerReviewGrid() {
  const schema = KIB_SCHEMAS[stikerKibKey];
  const nomorLokasi = stikerLokasiInput.value.trim();
  const selectedRows = stikerRows.filter((r) => stikerSelectedIds.has(r.id));

  stikerReviewCount.textContent = String(selectedRows.length);

  if (selectedRows.length === 0) {
    stikerReviewGrid.innerHTML = `<div class="stiker-review-empty">Tidak ada barang yang dipilih.</div>`;
    return;
  }

  stikerReviewGrid.innerHTML = "";
  selectedRows.forEach((row) => {
    const item = document.createElement("div");
    item.className = "stiker-review-item";
    item.innerHTML =
      `<button type="button" class="stiker-review-remove" data-id="${row.id}">✕ Batalkan</button>` +
      `<div class="stiker-card" style="${stikerCardColorVars(schema, row)}">${renderStikerPreviewHtml(schema, row, nomorLokasi)}</div>`;
    item.querySelector(".stiker-review-remove").addEventListener("click", () => {
      stikerSelectedIds.delete(row.id);
      renderStikerList();
      updateStikerPreview();
      renderStikerReviewGrid();
      if (stikerSelectedIds.size === 0) closeStikerReviewModal();
    });
    stikerReviewGrid.appendChild(item);
  });
}

async function loadStikerData() {
  const schema = KIB_SCHEMAS[stikerKibKey];
  stikerListBody.innerHTML = `<tr><td class="muted center" colspan="6">Memuat data…</td></tr>`;
  stikerErrorBox.style.display = "none";
  stikerLastColHeader.textContent = stikerHasRuang(schema) ? "Ruang" : "Harga";

  const { data, error } = await fetchAllRows(() => supabase.from(schema.table).select("*").order("id"));
  if (error) {
    stikerErrorBox.textContent = error.message;
    stikerErrorBox.style.display = "block";
    stikerRows = [];
  } else {
    stikerRows = data || [];
  }
  populateStikerFilterOptions(schema);
  renderStikerList();
  updateStikerPreview();
}

// Mengisi ulang pilihan dropdown "Filter Judul" & "Filter Tahun" berdasarkan
// nilai unik yang benar-benar ada di data KIB yang sedang dipilih, supaya
// user tinggal pilih daripada mengetik manual (lebih mudah cari barang).
function populateStikerFilterOptions(schema) {
  const judulSet = new Set();
  const tahunSet = new Set();
  stikerRows.forEach((row) => {
    const tahun = String(getRecordYear(schema, row) || "");
    if (tahun) tahunSet.add(tahun);
    // Judul hanya dari barang pada tahun yang dipilih.
    if (stikerFilterTahun && tahun !== stikerFilterTahun) return;
    const judul = getStikerDisplayName(row);
    if (judul && judul !== "-") judulSet.add(judul);
  });

  const judulOptions = Array.from(judulSet).sort((a, b) => a.localeCompare(b, "id"));
  const tahunOptions = Array.from(tahunSet).sort((a, b) => b.localeCompare(a, "id")); // terbaru dulu

  // Kalau nilai filter yang sedang aktif ternyata sudah tidak ada lagi di
  // data KIB baru ini (mis. ganti KIB), reset ke "Semua" supaya tidak nyangkut.
  if (stikerFilterJudul && !judulSet.has(stikerFilterJudul)) stikerFilterJudul = "";
  if (stikerFilterTahun && !tahunSet.has(stikerFilterTahun)) stikerFilterTahun = "";

  stikerFilterJudulSelect.innerHTML =
    `<option value="">Semua Judul</option>` +
    judulOptions.map((j) => `<option value="${escapeHtml(j)}">${escapeHtml(j)}</option>`).join("");
  stikerFilterTahunSelect.innerHTML =
    `<option value="">Semua Tahun</option>` +
    tahunOptions.map((t) => `<option value="${escapeHtml(t)}">${escapeHtml(t)}</option>`).join("");

  stikerFilterJudulSelect.value = stikerFilterJudul;
  stikerFilterTahunSelect.value = stikerFilterTahun;
}

// KIB E punya "Judul Buku" — kalau terisi, itu yang dipakai sebagai nama
// barang di stiker (lebih spesifik). KIB lain / kalau kosong, pakai Nama Barang.
function getStikerDisplayName(row) {
  if (row.judul_buku && String(row.judul_buku).trim()) return String(row.judul_buku).trim();
  return row.nama_barang || "-";
}

// Beberapa skema (mis. KIB E - Buku/Perpustakaan) punya field "Ruang" (ruang
// kelas/lokasi simpan buku), yang lebih berguna dicetak di stiker daripada
// Harga. Kalau skema punya field ini, stiker & daftar pilihan barang memakai
// Ruang di kolom terakhir; kalau tidak ada, tetap pakai Harga seperti biasa.
function stikerHasRuang(schema) {
  return schema.fields.some((f) => f.key === "ruang");
}

function stikerLastColValue(schema, row) {
  return stikerHasRuang(schema) ? row.ruang || "-" : formatRupiah(row.harga) || "-";
}

function getStikerFilteredRows() {
  const schema = KIB_SCHEMAS[stikerKibKey];
  const q = stikerSearch.trim().toLowerCase();

  return stikerRows.filter((r) => {
    // "Cari Kode / No. Register" sengaja hanya mencocokkan dua kolom ini —
    // judul/nama barang sudah punya jalur sendiri lewat dropdown "Filter
    // Judul" (exact match, tinggal pilih), jadi tidak perlu dobel di sini.
    // Kode Barang & No. Register jumlahnya banyak & bervariasi, lebih cocok
    // dicari lewat teks bebas daripada dropdown.
    if (q) {
      const matchSearch = [r.kode_barang, r.nomor_register]
        .filter(Boolean)
        .some((v) => String(v).toLowerCase().includes(q));
      if (!matchSearch) return false;
    }
    if (stikerFilterJudul && getStikerDisplayName(r) !== stikerFilterJudul) return false;
    if (stikerFilterTahun && String(getRecordYear(schema, r) || "") !== stikerFilterTahun) return false;
    return true;
  });
}

function renderStikerList() {
  const filtered = getStikerFilteredRows();

  if (filtered.length === 0) {
    stikerListBody.innerHTML = `<tr><td class="muted center" colspan="6">Tidak ada data.</td></tr>`;
  } else {
    stikerListBody.innerHTML = "";
    filtered.forEach((row, idx) => {
      const schema = KIB_SCHEMAS[stikerKibKey];
      const tr = document.createElement("tr");
      const checked = stikerSelectedIds.has(row.id);
      const lastColVal = stikerLastColValue(schema, row);
      tr.innerHTML = `
        <td><input type="checkbox" class="stiker-row-check" ${checked ? "checked" : ""} /></td>
        <td>${escapeHtml(row.nomor_register || "-")}</td>
        <td>${escapeHtml(row.kode_barang || "-")}</td>
        <td>${escapeHtml(getStikerDisplayName(row))}</td>
        <td>${escapeHtml(getRecordYear(schema, row) || "-")}</td>
        <td>${escapeHtml(String(lastColVal))}</td>
      `;
      tr.querySelector(".stiker-row-check").addEventListener("change", (e) => {
        if (e.target.checked) stikerSelectedIds.add(row.id);
        else stikerSelectedIds.delete(row.id);
        updateStikerSelectAllState(filtered);
        updateStikerCount();
        updateStikerPreview();
      });
      stikerListBody.appendChild(tr);
    });
  }

  updateStikerSelectAllState(filtered);
  updateStikerCount();
}

function updateStikerSelectAllState(filtered) {
  stikerSelectAllCheckbox.checked = filtered.length > 0 && filtered.every((r) => stikerSelectedIds.has(r.id));
}

function updateStikerCount() {
  stikerSelectedCount.textContent = `${stikerSelectedIds.size} barang dipilih`;
  stikerReviewBtn.disabled = stikerSelectedIds.size === 0;
  stikerGenerateBtn.disabled = stikerSelectedIds.size === 0;
}

// Pratinjau memakai barang pertama yang sudah dicentang; kalau belum ada
// yang dicentang, pakai barang pertama yang tampil di daftar (biar user
// langsung lihat contoh tata letak stiker sebelum memilih).
function updateStikerPreview() {
  const schema = KIB_SCHEMAS[stikerKibKey];
  const filtered = getStikerFilteredRows();
  const previewRow = filtered.find((r) => stikerSelectedIds.has(r.id)) || filtered[0];

  if (!previewRow) {
    stikerPreview.style.cssText = "";
    stikerPreview.innerHTML = `<div class="stiker-empty-hint">Belum ada data untuk dijadikan pratinjau.</div>`;
    return;
  }
  stikerPreview.style.cssText = stikerCardColorVars(schema, previewRow);
  stikerPreview.innerHTML = renderStikerPreviewHtml(schema, previewRow, stikerLokasiInput.value.trim());
}

// Mengembalikan CSS custom properties (--stiker-bg-top/mid/bottom & --stiker-text) sesuai
// warna yang berlaku untuk tahun barang tersebut (lihat STIKER_YEAR_COLOR_RULES
// di atas). Dipasang sebagai inline style di elemen ".stiker-card" pembungkus
// (bukan di renderStikerPreviewHtml, karena elemen pembungkus itu dibuat di
// tempat lain: #stikerPreview di HTML, dan per-item di grid review).
function stikerCardColorVars(schema, row) {
  const year = getRecordYear(schema, row);
  const color = getStikerYearColor(year);
  return `--stiker-bg-top:${color.bgTop}; --stiker-bg-mid:${color.bgMiddle}; --stiker-bg-bottom:${color.bgBottom}; --stiker-text:${color.text}; --stiker-head:${color.head}; --stiker-head-text:${color.headText};`;
}

// ---------- QR code aset (KIB A-E): di-scan -> buka halaman buku.html ----------
function stikerBookQr(schema, row) {
  const url = new URL("buku.html", window.location.href);
  url.searchParams.set("kib", schema.key.toLowerCase());
  url.searchParams.set("id", row.id);
  const qr = window.qrcode(0, "M");
  qr.addData(url.href);
  qr.make();
  return qr;
}

function renderStikerPreviewHtml(schema, row, nomorLokasi) {
  const e = (v) => escapeHtml(String(v || "-"));
  const unit = (row.unit_kerja || "").toString().trim().toUpperCase();
  const qr = stikerBookQr(schema, row);
  const field = (label, value) => `<div><small>${label}</small><b>${e(value)}</b></div>`;

  return `
    <div class="stk-head">
      <img src="${BREBES_LOGO_DATA_URL}" alt="Logo Kabupaten Brebes" />
      <div><b>Barang Milik Daerah</b><span>Pemerintah Kabupaten Brebes</span><span>${e(unit)}</span></div>
      <img src="${SCHOOL_LOGO_DATA_URL}" alt="Logo SDN Tanjung 03" />
    </div>
    <div class="stk-body">
      <div class="stk-info">
        ${field("Nomor lokasi", nomorLokasi)}
        ${field("Kode barang", row.kode_barang)}
        <div class="stk-name">${e(getStikerDisplayName(row))}</div>
        <div class="stk-foot">
          ${field("No. register", row.nomor_register)}
          ${field("Tahun", getRecordYear(schema, row))}
          ${field(stikerHasRuang(schema) ? "Ruang" : "Harga", stikerLastColValue(schema, row))}
        </div>
      </div>
      <div class="stk-qr"><img src="${qr.createDataURL(4, 8)}" alt="QR info barang" /><small>Scan untuk info</small></div>
    </div>
  `;
}

// Membuat PDF berisi grid stiker (2 kolom x 6 baris = 12 stiker/halaman A4)
// untuk seluruh barang yang dicentang. Tata letak tiap stiker meniru persis
// contoh fisik: logo kiri, judul 3 baris kanan, lalu baris Nomor Lokasi,
// Kode Barang, Nama Barang, dan baris bawah No.Register / Tahun / Harga.
async function generateStikerPdf() {
  const schema = KIB_SCHEMAS[stikerKibKey];
  const selectedRows = stikerRows.filter((r) => stikerSelectedIds.has(r.id));
  if (selectedRows.length === 0) {
    alert("Pilih minimal satu barang untuk dicetak stikernya.");
    return;
  }
  const nomorLokasi = stikerLokasiInput.value.trim();

  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: "portrait", unit: "mm", format: "a4" });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 10;
  const marginY = 10;
  const cols = 2;
  const rows = 6;
  const gapX = 4;
  const gapY = 4;
  const cardW = (pageWidth - marginX * 2 - gapX * (cols - 1)) / cols;
  const cardH = (pageHeight - marginY * 2 - gapY * (rows - 1)) / rows;
  const perPage = cols * rows;

  selectedRows.forEach((row, i) => {
    const posInPage = i % perPage;
    if (i > 0 && posInPage === 0) doc.addPage();
    const col = posInPage % cols;
    const r = Math.floor(posInPage / cols);
    const x = marginX + col * (cardW + gapX);
    const y = marginY + r * (cardH + gapY);
    drawStickerOnPdf(doc, schema, row, nomorLokasi, x, y, cardW, cardH);
  });

  doc.save(`stiker_kib_${schema.key.toLowerCase()}.pdf`);
}

// Warna stiker di PDF mengikuti tahun perolehan barang (lihat
// STIKER_YEAR_COLOR_RULES di atas, dekat state cetak stiker) — supaya
// pratinjau HTML & hasil PDF selalu sinkron, keduanya lewat fungsi yang sama.
function stikerPdfColors(schema, row) {
  const year = getRecordYear(schema, row);
  const color = getStikerYearColor(year);
  const text = hexToRgbArray(color.text);
  return {
    text, // teks, garis pembatas & bingkai
    border: text,
    head: hexToRgbArray(color.head),
    headText: hexToRgbArray(color.headText),
    bgTop: hexToRgbArray(color.bgTop), // gradasi latar kartu: atas
    bgMiddle: hexToRgbArray(color.bgMiddle), // gradasi latar kartu: tengah
    bgBottom: hexToRgbArray(color.bgBottom), // gradasi latar kartu: bawah
    white: [255, 255, 255], // lingkaran di belakang logo, selalu putih biar logo tetap kontras
  };
}

// Interpolasi linear antara 2 warna RGB (masing-masing array [r,g,b]), t: 0..1.
function lerpRgb(c1, c2, t) {
  return [
    Math.round(c1[0] + (c2[0] - c1[0]) * t),
    Math.round(c1[1] + (c2[1] - c1[1]) * t),
    Math.round(c1[2] + (c2[2] - c1[2]) * t),
  ];
}

// jsPDF tidak punya "fill gradient" bawaan yang simpel & konsisten lintas versi,
// jadi gradasi 3-warna (atas → tengah → bawah) disimulasikan dengan menggambar
// banyak strip horizontal tipis, tiap strip diberi warna hasil interpolasi
// linear (paruh atas: bgTop→bgMiddle, paruh bawah: bgMiddle→bgBottom). Jumlah
// strip cukup besar (steps) supaya transisinya terlihat halus, bukan berblok.
function drawVerticalGradientRect(doc, x, y, w, h, colorTop, colorMiddle, colorBottom, steps = 60) {
  const stripH = h / steps;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1); // 0..1 dari atas ke bawah
    let color;
    if (t <= 0.5) {
      color = lerpRgb(colorTop, colorMiddle, t / 0.5);
    } else {
      color = lerpRgb(colorMiddle, colorBottom, (t - 0.5) / 0.5);
    }
    doc.setFillColor(...color);
    // Strip sedikit dilebihkan tingginya (+0.05mm) supaya tidak ada garis
    // putih tipis di antar-strip akibat pembulatan sub-pixel saat dirender.
    doc.rect(x, y + i * stripH, w, stripH + 0.05, "F");
  }
}

function drawStickerOnPdf(doc, schema, row, nomorLokasi, x, y, w, h) {
  const c = stikerPdfColors(schema, row);
  const headH = 11;
  const qrW = 24;
  const bodyW = w - qrW;
  const pad = 2.5;

  // tulis teks; ukuran font diperkecil otomatis kalau tidak muat
  const fit = (text, tx, ty, maxW, size, bold, opts) => {
    const t = String(text || "-");
    doc.setFont("helvetica", bold ? "bold" : "normal");
    doc.setFontSize(size);
    while (size > 4 && doc.getTextWidth(t) > maxW) doc.setFontSize((size -= 0.25));
    doc.text(doc.splitTextToSize(t, maxW)[0], tx, ty, opts);
  };

  drawVerticalGradientRect(doc, x, y, w, h, c.bgTop, c.bgMiddle, c.bgBottom);

  // kop: blok warna penuh, teks memakai warna latar supaya kontras
  doc.setFillColor(...c.head);
  doc.rect(x, y, w, headH, "F");
  // garis kop ganda (tebal + tipis), tetap terlihat walau kop berwarna putih
  doc.setDrawColor(...c.text);
  doc.setLineWidth(0.6);
  doc.line(x, y + headH + 0.1, x + w, y + headH + 0.1);
  doc.setLineWidth(0.15);
  doc.line(x, y + headH + 0.9, x + w, y + headH + 0.9);
  const logo = 8.6;
  [[BREBES_LOGO_DATA_URL, x + 2], [SCHOOL_LOGO_DATA_URL, x + w - logo - 2]].forEach(([img, lx]) => {
    doc.setFillColor(...c.white);
    doc.circle(lx + logo / 2, y + headH / 2, logo / 2 + 0.6, "F");
    try {
      doc.addImage(img, "PNG", lx, y + (headH - logo) / 2, logo, logo);
    } catch {
      // stiker tetap dibuat tanpa logo
    }
  });
  const mid = x + w / 2;
  const titleW = w - (logo + 5) * 2;
  const center = { align: "center" };
  doc.setTextColor(...c.headText);
  fit("BARANG MILIK DAERAH", mid, y + 3.8, titleW, 8, true, center);
  fit("PEMERINTAH KABUPATEN BREBES", mid, y + 7, titleW, 7, true, center);
  fit((row.unit_kerja || "").toString().trim().toUpperCase(), mid, y + 10.1, titleW, 7, true, center);

  // label kecil di atas, nilai tebal di bawahnya
  const field = (label, value, fx, fy, maxW, size) => {
    doc.setTextColor(...c.text);
    fit(label, fx, fy + 2.3, maxW, 4.5, false);
    fit(value, fx, fy + 5.3, maxW, size, true);
  };
  const top = y + headH;
  const inner = bodyW - pad * 2;
  field("Nomor lokasi", nomorLokasi, x + pad, top + 0.5, inner, 7.5);
  field("Kode barang", row.kode_barang, x + pad, top + 7.3, inner, 7.5);

  doc.setTextColor(...c.text);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(7);
  doc.splitTextToSize(getStikerDisplayName(row) || "-", inner).slice(0, 2)
    .forEach((t, i) => doc.text(t, x + pad, top + 17.3 + i * 2.9));

  const footY = y + h - 7;
  doc.setDrawColor(...c.border);
  doc.setLineWidth(0.2);
  doc.line(x + pad, footY, x + bodyW - pad, footY);
  field("No. register", row.nomor_register, x + pad, footY, 16, 7);
  field("Tahun", getRecordYear(schema, row), x + pad + 19, footY, 11, 7);
  field(stikerHasRuang(schema) ? "Ruang" : "Harga", stikerLastColValue(schema, row),
    x + pad + 33, footY, bodyW - pad * 2 - 33, 7);

  // QR di kotak putih
  const qr = stikerBookQr(schema, row);
  const size = 21.5;
  const qx = x + bodyW + (qrW - size) / 2 - 0.5;
  const qy = top + 3;
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(qx, qy, size, size, 1.2, 1.2, "F");
  const n = qr.getModuleCount();
  const cell = size / (n + 4);
  doc.setFillColor(0, 0, 0);
  for (let r = 0; r < n; r++) {
    for (let k = 0; k < n; k++) {
      if (qr.isDark(r, k)) doc.rect(qx + (k + 2) * cell, qy + (r + 2) * cell, cell, cell, "F");
    }
  }
  doc.setTextColor(...c.text);
  fit("Scan untuk info", qx + size / 2, qy + size + 2.8, size, 5, true, center);

  doc.setDrawColor(...c.border);
  doc.setLineWidth(0.3);
  doc.rect(x, y, w, h);
  doc.setFont("helvetica", "normal");
  doc.setTextColor(0, 0, 0);
}

// ================= GLOBAL UX =================
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  closeMobileSidebar();
  if (formModalOverlay?.style.display !== "none") closeFormModal();
  if (detailModalOverlay?.style.display !== "none") closeDetailModal();
  if (confirmModalOverlay?.style.display !== "none") confirmModalOverlay.style.display = "none";
  if (stikerReviewModalOverlay?.style.display !== "none") closeStikerReviewModal();
  if (stikerColorModalOverlay?.style.display !== "none") closeStikerColorModal();
});

// ---------- pilihan yang bisa ditambah manual (mis. Jenis Buku) ----------
function setupCustomSelect(select, f, current) {
  const NEW = "__tambah__";
  const addNew = new Option("➕ Tambah manual…", NEW);
  select.appendChild(addNew);
  const addOption = (value) => {
    if (value && !Array.from(select.options).some((o) => o.value === value)) {
      select.insertBefore(new Option(value, value), addNew);
    }
  };
  addOption(current); // nilai tersimpan yang tidak ada di daftar tetap muncul

  // jenis yang pernah ditambahkan (sudah tersimpan di data) ikut jadi pilihan
  supabase.from(currentSchema().table).select(f.key).then(({ data }) => {
    (data || []).forEach((r) => addOption(r[f.key]));
  });

  let previous = current || "";
  select.addEventListener("change", () => {
    if (select.value !== NEW) {
      previous = select.value;
      return;
    }
    const value = (window.prompt(`Tulis ${f.label} baru:`) || "").trim();
    addOption(value);
    select.value = value || previous;
    previous = select.value;
  });
}
