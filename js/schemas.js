// Definisi kolom untuk tiap Kartu Inventaris Barang (KIB A - E)

export const KONDISI_OPTIONS = ["Baik", "Rusak Ringan", "Rusak Berat"];
export const ASAL_USUL_OPTIONS = ["Pembelian", "BOS Reguler", "Bantuan", "Hibah", "Rampasan", "Sitaan", "Lain-lain"];
export const INTRA_EKSTRA_OPTIONS = ["Intra", "Ekstra"];
export const JENIS_KOLEKSI_E_OPTIONS = [
  "Buku / Perpustakaan",
  "Barang Bercorak Kesenian/Kebudayaan",
  "Hewan / Ternak",
  "Tumbuhan",
];
export const JENIS_BUKU_OPTIONS = [
  "Buku Pelajaran / Modul",
  "Buku Referensi / Ensiklopedia",
  "Buku Fiksi",
  "Buku Non-Fiksi",
  "Majalah / Jurnal",
  "Peta / Atlas",
  "Lainnya",
];

const baseIdentity = [
  { key: "no_urut", label: "No Urut", type: "text" },
  { key: "id_pemda", label: "ID Pemda", type: "text" },
  { key: "kode_upb", label: "Kode UPB", type: "text" },
  { key: "unit_kerja", label: "Unit Kerja", type: "text", required: true },
  { key: "kecamatan", label: "Kecamatan", type: "text" },
  { key: "kode_barang", label: "Kode Barang", type: "text" },
  { key: "nama_barang", label: "Nama Barang", type: "text", required: true },
  { key: "nomor_register", label: "Nomor Register", type: "text" },
  { key: "tanggal_pembukuan", label: "Tanggal Pembelian/Pembukuan", type: "date" },
];

// Membuat salinan sebuah daftar field dengan sebagian labelnya diganti,
// tanpa mengubah key/type asli (dipakai supaya baseIdentity tetap satu
// sumber, tapi tiap KIB bisa punya sebutan kolom yang berbeda kalau perlu).
function withFieldOverrides(fields, overrides) {
  return fields.map((f) => (overrides[f.key] ? { ...f, ...overrides[f.key] } : f));
}

const baseTail = [
  { key: "asal_usul", label: "Asal Usul", type: "select", options: ASAL_USUL_OPTIONS },
  { key: "harga", label: "Harga (Rp)", type: "currency" },
  { key: "keterangan", label: "Keterangan", type: "textarea" },
  { key: "upb", label: "UPB", type: "text" },
  { key: "intra_ekstra", label: "Intra/Ekstra", type: "select", options: INTRA_EKSTRA_OPTIONS },
  // Bukti pembelian/kwitansi — opsional (tidak wajib diisi), dipakai untuk
  // semua KIB A-E lewat baseTail. Hasil upload bisa direview: pratinjau
  // langsung muncul di form saat dipilih/sudah ada, dan bisa dibesarkan
  // (klik foto) lewat lightbox di form, tabel, maupun modal Detail.
  { key: "kwitansi_url", label: "Foto Kwitansi / Bukti Pembelian", type: "image" },
];

export const KIB_SCHEMAS = {
  A: {
    key: "A",
    table: "aset_kib_a",
    title: "KIB A - Tanah",
    description: "Kartu Inventaris Barang A: Tanah",
    // Field yang dipakai sebagai "TAHUN" otomatis di judul PDF
    yearField: "tahun_pengadaan",
    fields: [
      ...baseIdentity,
      { key: "luas_m2", label: "Luas (m²)", type: "number" },
      { key: "tahun_pengadaan", label: "Tahun Pengadaan", type: "number" },
      { key: "alamat", label: "Alamat / Letak Tanah", type: "text" },
      { key: "status_hak", label: "Status Hak", type: "text" },
      { key: "nomor_sertifikat", label: "Nomor Sertifikat", type: "text" },
      { key: "tanggal_sertifikat", label: "Tanggal Sertifikat", type: "date" },
      { key: "penggunaan", label: "Penggunaan", type: "text" },
      { key: "foto_url", label: "Foto Barang", type: "image" },
      ...baseTail,
    ],
  },
  B: {
    key: "B",
    table: "aset_kib_b",
    title: "KIB B - Peralatan dan Mesin",
    description: "Kartu Inventaris Barang B: Peralatan dan Mesin",
    yearField: "tahun_pembelian",
    // Kolom yang ditampilkan di tabel depan: identitas dasar ditambah Harga
    // (tetap ditampilkan seperti sebelumnya) dan Ruang (kolom baru, dipakai
    // juga oleh fitur Cetak Stiker untuk menggantikan Harga di stiker).
    displayFields: [
      "no_urut",
      "id_pemda",
      "kode_upb",
      "unit_kerja",
      "kecamatan",
      "kode_barang",
      "nama_barang",
      "nomor_register",
      "harga",
      "ruang",
    ],
    fields: [
      ...baseIdentity,
      { key: "merk_type", label: "Merk / Tipe", type: "text" },
      { key: "ukuran_cc", label: "Ukuran / CC", type: "text" },
      { key: "bahan", label: "Bahan", type: "text" },
      { key: "tahun_pembelian", label: "Tahun Pembelian", type: "number" },
      { key: "nomor_rangka", label: "Nomor Rangka", type: "text" },
      { key: "nomor_mesin", label: "Nomor Mesin", type: "text" },
      { key: "nomor_polisi", label: "Nomor Polisi", type: "text" },
      { key: "nomor_bpkb", label: "Nomor BPKB", type: "text" },
      { key: "kondisi", label: "Kondisi", type: "select", options: KONDISI_OPTIONS },
      { key: "ruang", label: "Ruang / Lokasi Simpan", type: "text" },
      { key: "foto_url", label: "Foto Barang", type: "image" },
      ...baseTail,
    ],
  },
  C: {
    key: "C",
    table: "aset_kib_c",
    title: "KIB C - Gedung dan Bangunan",
    description: "Kartu Inventaris Barang C: Gedung dan Bangunan",
    // Tidak ada kolom "tahun" tersendiri di KIB C, jadi tahun diambil dari
    // tanggal dokumen (mis. "2024-05-01" -> "2024").
    yearField: "tanggal_dokumen",
    // Kolom "No Urut" dipakai sebagai "Titik Koordinat" (lokasi GPS gedung),
    // dan "Kode UPB" dipakai sebagai "Penggunaan" bangunan — jadi bukan
    // nomor urut otomatis, isian bebas oleh user (lihat noUrutFreeform).
    noUrutFreeform: true,
    fields: [
      ...withFieldOverrides(baseIdentity, {
        no_urut: { label: "Titik Koordinat" },
        kode_upb: { label: "Penggunaan" },
      }),
      { key: "kondisi_bangunan", label: "Kondisi Bangunan", type: "select", options: KONDISI_OPTIONS },
      { key: "konstruksi", label: "Konstruksi Bangunan", type: "text" },
      { key: "luas_lantai_m2", label: "Luas Lantai (m²)", type: "number" },
      { key: "letak_alamat", label: "Letak / Alamat", type: "text" },
      { key: "tanggal_dokumen", label: "Tanggal Dokumen", type: "date" },
      { key: "nomor_dokumen", label: "Nomor Dokumen", type: "text" },
      { key: "luas_tanah_bangunan_m2", label: "Luas Tanah Bangunan (m²)", type: "number" },
      { key: "status_tanah", label: "Status Tanah", type: "text" },
      { key: "nomor_kode_tanah", label: "Nomor Kode Tanah", type: "text" },
      { key: "foto_url", label: "Foto Barang", type: "image" },
      ...baseTail,
    ],
  },
  D: {
    key: "D",
    table: "aset_kib_d",
    title: "KIB D - Jalan, Irigasi, dan Jaringan",
    description: "Kartu Inventaris Barang D: Jalan, Irigasi, dan Jaringan",
    yearField: "tahun_pengadaan",
    fields: [
      ...baseIdentity,
      { key: "kondisi", label: "Kondisi", type: "select", options: KONDISI_OPTIONS },
      { key: "konstruksi", label: "Konstruksi", type: "text" },
      { key: "panjang_m", label: "Panjang (m)", type: "number" },
      { key: "lebar_m", label: "Lebar (m)", type: "number" },
      { key: "luas_m2", label: "Luas (m²)", type: "number" },
      { key: "letak_lokasi", label: "Letak / Lokasi", type: "text" },
      { key: "tahun_pengadaan", label: "Tahun Pengadaan", type: "number" },
      { key: "tanggal_dokumen", label: "Tanggal Dokumen", type: "date" },
      { key: "nomor_dokumen", label: "Nomor Dokumen", type: "text" },
      { key: "foto_url", label: "Foto Barang", type: "image" },
      ...baseTail,
    ],
  },
  E: {
    key: "E",
    table: "aset_kib_e",
    title: "KIB E - Aset Tetap Lainnya",
    description: "Buku/Perpustakaan, Barang Bercorak Kesenian/Kebudayaan, Hewan/Ternak dan Tumbuhan",
    yearField: "tahun",
    // Kolom yang ditampilkan di tabel depan (urut sesuai kebutuhan: jenis buku,
    // judul buku, harga, tahun), berbeda dari KIB A-D yang memakai 7 field identitas.
    displayFields: [
      "no_urut",
      "foto_url",
      "nomor_register",
      "nama_barang",
      "jenis_koleksi",
      "jenis_buku",
      "judul_buku",
      "harga",
      "ruang",
      "tahun",
      "kondisi",
    ],
    searchFields: ["nama_barang", "judul_buku", "jenis_buku", "pengarang", "nomor_register"],
    // KIB E memakai "Nama Barang" sebagai kategori umum (mis. "Buku"), jadi
    // banyak data berbeda (judul/jenis buku berbeda) bisa punya Nama Barang
    // yang sama. Kalau dikelompokkan cuma dari Nama Barang saja, data baru
    // yang tidak berkaitan akan ikut tergabung ke grup yang salah. Untuk KIB
    // E, grup HANYA dibentuk dari baris yang seluruh datanya sama persis
    // (kecuali No Urut/No. Register/ID Pemda) — artinya cuma unit yang
    // memang diinput sekaligus (lewat "Jumlah Unit") yang akan mengelompok;
    // input baru lainnya tetap tampil sendiri-sendiri di data awal.
    groupByExactMatch: true,
    fields: [
      ...baseIdentity,
      { key: "jenis_koleksi", label: "Jenis Koleksi", type: "select", options: JENIS_KOLEKSI_E_OPTIONS, required: true },
      { key: "jenis_buku", label: "Jenis Buku", type: "select", options: JENIS_BUKU_OPTIONS, allowCustom: true },
      { key: "judul_buku", label: "Judul Buku", type: "text" },
      { key: "foto_url", label: "Foto Buku", type: "image" },
      { key: "pengarang", label: "Pengarang / Penulis", type: "text" },
      { key: "penerbit", label: "Penerbit", type: "text" },
      { key: "isbn", label: "ISBN", type: "text" },
      { key: "spesifikasi", label: "Spesifikasi", type: "text" },
      { key: "asal_daerah", label: "Asal Daerah (Kesenian)", type: "text" },
      { key: "pencipta", label: "Pencipta (Kesenian)", type: "text" },
      { key: "bahan", label: "Bahan (Hewan/Tumbuhan)", type: "text" },
      { key: "jenis_hewan_tumbuhan", label: "Jenis (Hewan/Tumbuhan)", type: "text" },
      { key: "ukuran", label: "Ukuran", type: "text" },
      { key: "jumlah", label: "Jumlah", type: "number" },
      { key: "tahun", label: "Tahun Cetak/Pembelian", type: "number" },
      { key: "kondisi", label: "Kondisi", type: "select", options: KONDISI_OPTIONS },
      { key: "ruang", label: "Ruang / Lokasi Simpan", type: "text" },
      ...baseTail,
    ],
  },
};

export const KIB_LIST = Object.values(KIB_SCHEMAS);

export function emptyRecord(schema) {
  const rec = {};
  schema.fields.forEach((f) => (rec[f.key] = ""));
  return rec;
}
