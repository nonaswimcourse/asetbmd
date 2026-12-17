// Isi dua baris di bawah ini dengan kredensial project Supabase Anda.
// Ambil dari: Supabase Dashboard > Project Settings > API
export const SUPABASE_URL = "https://tkpmikojcuqjkvqkhisz.supabase.co";
export const SUPABASE_ANON_KEY = "sb_publishable_UCyA3iBjDS0IBHR_M0ZY0A_oneM_MOo";

// Nama bucket Supabase Storage tempat menyimpan foto (buku, aset, dll).
// Buat bucket ini di Supabase Dashboard > Storage, set sebagai "Public bucket".
export const PHOTO_BUCKET = "aset-foto";

// Data tetap untuk kop & tanda tangan hasil export Excel/PDF KIB E
// (Kartu Inventaris Barang). Ubah di sini kalau pejabat/unit berganti.
export const KIB_EXPORT_INFO = {
  provinsi: "JAWA TENGAH",
  kabupaten: "BREBES",
  bidang: "PENDIDIKAN DAN KEBUDAYAAN",
  unitKerja: "DINAS PENDIDIKAN, PEMUDA DAN OLAHRAGA",
  subUnitKerja: "SD NEGERI TANJUNG 03",
  kodeLokasi: "12.11.09.01.01.23.07.42",
  tempat: "Tanjung",
  kepalaJabatan: ["KEPALA SD NEGERI TANJUNG 03", "Selaku Kuasa Pengguna Barang"],
  kepalaNama: "Lili Varidah, S.Pd.I",
  kepalaNip: "196802212006042004",
  pengurusJabatan: "Pengurus Barang Pembantu",
  pengurusNama: "Wahyu Riski Maulana, S.Pd.",
  pengurusNip: "199608032022211003",
};
