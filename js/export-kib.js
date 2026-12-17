// Export Excel & PDF "Kartu Inventaris Barang (KIB)" dengan format resmi
// (kop provinsi/kabupaten/unit kerja, tabel 16 kolom, tanda tangan, QR, nomor halaman).
// Dipakai untuk KIB E; bisa semua ruang (gabungan), satu ruang, atau per ruang.
import { KIB_EXPORT_INFO as INFO } from "./config.js";

export const RUANG_SEMUA = "";
export const RUANG_PER = "__per_ruang__";

const SKIP_GROUP_FIELDS = new Set(["no_urut", "nomor_register", "id_pemda"]);
const NATURAL = { numeric: true, sensitivity: "base" };

const str = (v) => (v === null || v === undefined ? "" : String(v).trim());

// ---------- penyusunan baris ----------

function rangeOf(items, key) {
  const vals = items.map((r) => str(r[key])).filter(Boolean);
  if (!vals.length) return "";
  const nums = vals.map(Number);
  if (nums.every((n) => Number.isFinite(n))) {
    const mn = Math.min(...nums);
    const mx = Math.max(...nums);
    return mn === mx ? String(mn) : `${mn}-${mx}`;
  }
  vals.sort((a, b) => a.localeCompare(b, undefined, NATURAL));
  return vals.length === 1 || vals[0] === vals[vals.length - 1] ? vals[0] : `${vals[0]}-${vals[vals.length - 1]}`;
}

function satuanOf(row) {
  const k = str(row.jenis_koleksi);
  if (k.startsWith("Hewan")) return "Ekor";
  if (k.startsWith("Tumbuhan")) return "Pohon";
  if (k.startsWith("Barang Bercorak")) return "Buah";
  return "Eksemplar";
}

function keberadaanOf(row) {
  const k = str(row.kondisi).toLowerCase();
  if (k.includes("berat")) return "R";
  if (k.includes("ringan")) return "KB";
  return "B";
}

function merkTypeOf(row) {
  const base = str(row.judul_buku) || str(row.spesifikasi);
  const low = base.toLowerCase();
  let out = base;
  const pengarang = str(row.pengarang);
  const penerbit = str(row.penerbit);
  if (pengarang && !low.includes(pengarang.toLowerCase())) out += (out ? " - " : "") + pengarang;
  if (penerbit && !low.includes(penerbit.toLowerCase())) out += (out ? " / " : "") + penerbit;
  return out;
}

function bahanOf(row) {
  if (str(row.bahan)) return str(row.bahan);
  return str(row.jenis_koleksi).startsWith("Buku") ? "Kertas" : "";
}

// Mengelompokkan unit identik (hanya beda No Urut / Register / ID Pemda) menjadi
// satu baris: Register jadi rentang (1-5) dan Jumlah = banyak unit.
export function buildKibLines(schema, rows) {
  const sorted = [...rows].sort(
    (a, b) =>
      str(a.kode_barang).localeCompare(str(b.kode_barang), undefined, NATURAL) ||
      str(a.tahun).localeCompare(str(b.tahun), undefined, NATURAL) ||
      str(a.id).localeCompare(str(b.id), undefined, NATURAL)
  );
  const keyFields = schema.fields.filter((f) => !SKIP_GROUP_FIELDS.has(f.key));
  const map = new Map();
  sorted.forEach((row) => {
    const key = keyFields.map((f) => `${f.key}:${str(row[f.key]).toLowerCase()}`).join("|");
    if (!map.has(key)) map.set(key, []);
    map.get(key).push(row);
  });
  return Array.from(map.values()).map((items, i) => {
    const r = items[0];
    return {
      urut: i + 1,
      idPemda: rangeOf(items, "id_pemda"),
      kode: str(r.kode_barang),
      register: rangeOf(items, "nomor_register"),
      nama: str(r.nama_barang),
      merk: merkTypeOf(r),
      bahan: bahanOf(r),
      asal: str(r.asal_usul),
      tahun: str(r.tahun),
      ukuran: str(r.ukuran),
      satuan: satuanOf(r),
      keberadaan: keberadaanOf(r),
      jumlah: items.length,
      harga: Number(String(r.harga ?? "").replace(/[^0-9-]/g, "")) || 0,
      ket: str(r.keterangan),
    };
  });
}

// Membagi data menjadi bagian-bagian (1 bagian = 1 dokumen/sheet) menurut pilihan ruang.
export function splitSections(rows, ruangChoice) {
  if (ruangChoice === RUANG_SEMUA) return [{ ruang: "", rows }];
  if (ruangChoice !== RUANG_PER) return [{ ruang: ruangChoice, rows: rows.filter((r) => str(r.ruang) === ruangChoice) }];
  const map = new Map();
  rows.forEach((r) => {
    const k = str(r.ruang);
    if (!map.has(k)) map.set(k, []);
    map.get(k).push(r);
  });
  return Array.from(map.entries())
    .sort((a, b) => a[0].localeCompare(b[0], undefined, NATURAL))
    .map(([ruang, rs]) => ({ ruang, rows: rs }));
}

function tanggalHariIni() {
  return new Date().toLocaleDateString("id-ID", { day: "numeric", month: "long", year: "numeric" });
}

function qrText(schema, ruang) {
  return `KIB ${schema.key} | ${INFO.subUnitKerja} | ${INFO.kabupaten} | ${ruang || "Semua Ruang"}`;
}

function makeQr(text) {
  const qr = window.qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr;
}

function fileBase(schema, ruangChoice, tahun) {
  const r = ruangChoice === RUANG_SEMUA ? "Semua_Ruang" : ruangChoice === RUANG_PER ? "Per_Ruang" : ruangChoice;
  return `KIB_${schema.key}_${r}${tahun ? "_" + tahun : ""}`.replace(/[^A-Za-z0-9_-]+/g, "_");
}

const COLS = [
  ["KIB", 18], ["Urut", 22], ["ID PEMDA", 34], ["Kode Barang 1.3", 78], ["Register", 34],
  ["Nama / Jenis Barang", 94], ["Merk / Type", 124], ["Bahan", 30], ["Asal / Cara Perolehan Barang", 48],
  ["Tahun Pembelian", 40], ["Ukuran Barang / Konstruksi (P, S, D)", 70], ["Satuan", 38],
  ["Keberadaan Barang (B/KB/R)", 46], ["Barang", 30], ["Harga", 38], ["KET", 24],
];

// ---------- PDF ----------

export function exportKibPdf(schema, rows, { ruangChoice = RUANG_SEMUA, tahun = "", pejabat = {} } = {}) {
  const TTD = { ...INFO, ...pejabat }; // nama & NIP dari menu Pegawai
  const { jsPDF } = window.jspdf;
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 36;
  const sections = splitSections(rows, ruangChoice);
  const ranges = []; // halaman awal-akhir tiap bagian (untuk "n / N")

  sections.forEach((sec, si) => {
    if (si > 0) doc.addPage();
    const startPage = doc.internal.getNumberOfPages();

    doc.setTextColor(0, 0, 0);
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.text(`KARTU INVENTARIS BARANG (KIB) ${schema.key}`, W / 2, 30, { align: "center" });

    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    const left = [
      ["PROVINSI", INFO.provinsi], ["KABUPATEN", INFO.kabupaten], ["BIDANG", INFO.bidang],
      ["UNIT KERJA", INFO.unitKerja], ["SUB UNIT KERJA", INFO.subUnitKerja],
    ];
    left.forEach(([l, v], i) => {
      const y = 52 + i * 11;
      doc.text(l, M, y);
      doc.text(`: ${v}`, M + 80, y);
    });
    doc.text("NO. KODE LOKASI", 470, 52);
    doc.text(`: ${INFO.kodeLokasi || "-"}`, 700, 52);
    doc.text("KODE RUANG / NAMA RUANGAN", 470, 63);
    doc.text(`: ${sec.ruang || "-"}`, 700, 63);

    const lines = buildKibLines(schema, sec.rows);
    const body = lines.length
      ? lines.map((l) => [
          schema.key, String(l.urut), l.idPemda, l.kode, l.register, l.nama, l.merk, l.bahan, l.asal,
          l.tahun, l.ukuran, l.satuan, l.keberadaan, String(l.jumlah),
          l.harga ? l.harga.toLocaleString("id-ID") : "", l.ket,
        ])
      : [[{ content: "Tidak ada data", colSpan: 16, styles: { halign: "center" } }]];

    const h2 = COLS.slice(0, 15).map(([c]) => c);
    const columnStyles = {};
    COLS.forEach(([, w], i) => (columnStyles[i] = { cellWidth: w }));
    columnStyles[5].halign = "left";
    columnStyles[14].halign = "right";

    doc.autoTable({
      startY: 120,
      head: [
        [
          "KIB",
          { content: "NOMOR", colSpan: 4 },
          { content: "SPESIFIKASI BARANG", colSpan: 8 },
          { content: "JUMLAH", colSpan: 2 },
          { content: "KET", rowSpan: 2 },
        ],
        h2,
      ],
      body,
      theme: "grid",
      margin: { left: M, right: M, top: 30, bottom: 70 },
      tableWidth: W - M * 2,
      styles: {
        font: "helvetica", fontSize: 6.8, cellPadding: { top: 3.5, bottom: 3.5, left: 2, right: 2 },
        lineColor: [60, 60, 60], lineWidth: 0.4, textColor: [0, 0, 0], halign: "center", valign: "middle",
        overflow: "linebreak",
      },
      headStyles: { fillColor: [255, 255, 255], textColor: [0, 0, 0], fontStyle: "bold", halign: "center" },
      columnStyles,
    });

    // tanda tangan (pindah halaman bila tidak muat)
    let y = doc.lastAutoTable.finalY + 22;
    if (y + 100 > H - 60) {
      doc.addPage();
      y = 50;
    }
    const lx = 241;
    const rx = 628;
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8.5);
    doc.text("Mengetahui,", lx, y, { align: "center" });
    INFO.kepalaJabatan.forEach((t, i) => doc.text(t, lx, y + 12 * (i + 1), { align: "center" }));
    doc.text(`${INFO.tempat}, ${tanggalHariIni()}`, rx, y, { align: "center" });
    doc.text(INFO.pengurusJabatan, rx, y + 24, { align: "center" });
    const ny = y + 24 + 38;
    doc.setFont("helvetica", "bold");
    doc.text(TTD.kepalaNama, lx, ny, { align: "center" });
    doc.text(TTD.pengurusNama, rx, ny, { align: "center" });
    doc.setFont("helvetica", "normal");
    doc.text(`NIP. ${TTD.kepalaNip}`, lx, ny + 12, { align: "center" });
    doc.text(`NIP. ${TTD.pengurusNip}`, rx, ny + 12, { align: "center" });

    ranges.push({ start: startPage, end: doc.internal.getNumberOfPages(), ruang: sec.ruang });
  });

  // QR (kiri bawah) + nomor halaman "n / N" (kanan bawah) di setiap halaman
  ranges.forEach((rg) => {
    const qr = makeQr(qrText(schema, rg.ruang));
    const n = qr.getModuleCount();
    const size = 34;
    const cell = size / n;
    for (let p = rg.start; p <= rg.end; p++) {
      doc.setPage(p);
      doc.setFillColor(0, 0, 0);
      for (let r = 0; r < n; r++)
        for (let c = 0; c < n; c++)
          if (qr.isDark(r, c)) doc.rect(M + c * cell, H - 58 + r * cell, cell + 0.1, cell + 0.1, "F");
      doc.setFont("helvetica", "normal");
      doc.setFontSize(8);
      doc.text(`${p - rg.start + 1} / ${rg.end - rg.start + 1}`, W - M, H - 40, { align: "right" });
    }
  });

  doc.save(`${fileBase(schema, ruangChoice, tahun)}.pdf`);
}

// ---------- Excel ----------

function sheetName(name, used) {
  let base = (name || "Semua Ruang").replace(/[\[\]:*?\/\\]/g, " ").trim().slice(0, 28) || "Sheet";
  let n = base;
  let i = 2;
  while (used.has(n.toLowerCase())) n = `${base.slice(0, 26)} ${i++}`;
  used.add(n.toLowerCase());
  return n;
}

function qrPngBase64(text) {
  const qr = makeQr(text);
  const n = qr.getModuleCount();
  const px = 6;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = (n + 2) * px;
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = "#000";
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((c + 1) * px, (r + 1) * px, px, px);
  return canvas.toDataURL("image/png");
}

export async function exportKibExcel(schema, rows, { ruangChoice = RUANG_SEMUA, tahun = "", pejabat = {} } = {}) {
  const TTD = { ...INFO, ...pejabat }; // nama & NIP dari menu Pegawai
  const ExcelJS = window.ExcelJS;
  const wb = new ExcelJS.Workbook();
  const used = new Set();
  const thin = { style: "thin", color: { argb: "FF000000" } };
  const border = { top: thin, left: thin, bottom: thin, right: thin };
  const widths = [5, 6, 11, 21, 9, 30, 46, 10, 15, 9, 18, 11, 13, 8, 13, 10];

  splitSections(rows, ruangChoice).forEach((sec) => {
    const ws = wb.addWorksheet(sheetName(sec.ruang || (ruangChoice === RUANG_SEMUA ? "Semua Ruang" : "Tanpa Ruang"), used), {
      views: [{ showGridLines: false }],
    });
    widths.forEach((w, i) => (ws.getColumn(i + 1).width = w));
    const font = (o = {}) => ({ name: "Arial", size: 9, ...o });

    ws.mergeCells("A1:P1");
    Object.assign(ws.getCell("A1"), { value: `KARTU INVENTARIS BARANG (KIB) ${schema.key}` });
    ws.getCell("A1").font = font({ bold: true, size: 12 });
    ws.getCell("A1").alignment = { horizontal: "center", vertical: "middle" };
    ws.getRow(1).height = 22;

    const left = [
      ["PROVINSI", INFO.provinsi], ["KABUPATEN", INFO.kabupaten], ["BIDANG", INFO.bidang],
      ["UNIT KERJA", INFO.unitKerja], ["SUB UNIT KERJA", INFO.subUnitKerja],
    ];
    left.forEach(([l, v], i) => {
      const r = 3 + i;
      ws.mergeCells(`A${r}:C${r}`);
      ws.mergeCells(`D${r}:H${r}`);
      ws.getCell(`A${r}`).value = l;
      ws.getCell(`D${r}`).value = `: ${v}`;
      ws.getCell(`A${r}`).font = font();
      ws.getCell(`D${r}`).font = font();
    });
    [["NO. KODE LOKASI", INFO.kodeLokasi || "-"], ["KODE RUANG / NAMA RUANGAN", sec.ruang || "-"]].forEach(([l, v], i) => {
      const r = 3 + i;
      ws.mergeCells(`K${r}:L${r}`);
      ws.mergeCells(`M${r}:P${r}`);
      ws.getCell(`K${r}`).value = l;
      ws.getCell(`M${r}`).value = `: ${v}`;
      ws.getCell(`K${r}`).font = font();
      ws.getCell(`M${r}`).font = font();
    });

    // kepala tabel 2 baris
    const h1 = 9;
    const h2 = 10;
    ws.mergeCells(`B${h1}:E${h1}`);
    ws.mergeCells(`F${h1}:M${h1}`);
    ws.mergeCells(`N${h1}:O${h1}`);
    ws.mergeCells(`P${h1}:P${h2}`);
    ws.getCell(`A${h1}`).value = "KIB";
    ws.getCell(`B${h1}`).value = "NOMOR";
    ws.getCell(`F${h1}`).value = "SPESIFIKASI BARANG";
    ws.getCell(`N${h1}`).value = "JUMLAH";
    ws.getCell(`P${h1}`).value = "KET";
    COLS.slice(0, 15).forEach(([c], i) => (ws.getCell(h2, i + 1).value = c));
    ws.getCell(h2, 1).value = "KIB";
    for (let c = 1; c <= 16; c++)
      [h1, h2].forEach((r) => {
        const cell = ws.getCell(r, c);
        cell.font = font({ bold: true });
        cell.alignment = { horizontal: "center", vertical: "middle", wrapText: true };
        cell.border = border;
      });
    ws.getRow(h2).height = 38;

    const lines = buildKibLines(schema, sec.rows);
    let r = h2 + 1;
    lines.forEach((l) => {
      const vals = [
        schema.key, l.urut, l.idPemda, l.kode, l.register, l.nama, l.merk, l.bahan, l.asal,
        l.tahun ? Number(l.tahun) || l.tahun : "", l.ukuran, l.satuan, l.keberadaan, l.jumlah, l.harga || "", l.ket,
      ];
      vals.forEach((v, i) => {
        const cell = ws.getCell(r, i + 1);
        cell.value = v;
        cell.font = font();
        cell.border = border;
        cell.alignment = {
          horizontal: i === 5 ? "left" : i === 14 ? "right" : "center",
          vertical: "middle",
          wrapText: true,
        };
        if (i === 14) cell.numFmt = "#,##0";
        if ([2, 3, 4].includes(i)) cell.numFmt = "@";
      });
      const nLines = Math.max(1, Math.ceil(l.merk.length / 44), Math.ceil(l.nama.length / 28), Math.ceil(l.ket.length / 9));
      ws.getRow(r).height = Math.max(18, nLines * 12 + 4);
      r++;
    });
    if (!lines.length) {
      ws.mergeCells(`A${r}:P${r}`);
      ws.getCell(`A${r}`).value = "Tidak ada data";
      ws.getCell(`A${r}`).alignment = { horizontal: "center" };
      ws.getCell(`A${r}`).font = font();
      for (let c = 1; c <= 16; c++) ws.getCell(r, c).border = border;
      r++;
    }

    // tanda tangan
    r += 2;
    const put = (range, text, bold = false) => {
      ws.mergeCells(range);
      const cell = ws.getCell(range.split(":")[0]);
      cell.value = text;
      cell.font = font({ bold });
      cell.alignment = { horizontal: "center", vertical: "middle" };
    };
    put(`B${r}:G${r}`, "Mengetahui,");
    put(`J${r}:P${r}`, `${INFO.tempat}, ${tanggalHariIni()}`);
    INFO.kepalaJabatan.forEach((t, i) => put(`B${r + 1 + i}:G${r + 1 + i}`, t));
    put(`J${r + 2}:P${r + 2}`, INFO.pengurusJabatan);
    const ny = r + 6;
    put(`B${ny}:G${ny}`, TTD.kepalaNama, true);
    put(`J${ny}:P${ny}`, TTD.pengurusNama, true);
    put(`B${ny + 1}:G${ny + 1}`, `NIP. ${TTD.kepalaNip}`);
    put(`J${ny + 1}:P${ny + 1}`, `NIP. ${TTD.pengurusNip}`);

    // QR di kiri bawah
    const imgId = wb.addImage({ base64: qrPngBase64(qrText(schema, sec.ruang)), extension: "png" });
    ws.addImage(imgId, { tl: { col: 0.1, row: ny + 2 }, ext: { width: 70, height: 70 } });

    ws.pageSetup = {
      paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      printTitlesRow: `${h1}:${h2}`,
      margins: { left: 0.4, right: 0.4, top: 0.5, bottom: 0.6, header: 0.3, footer: 0.3 },
    };
    ws.headerFooter.oddFooter = "&R&P / &N";
  });

  const buf = await wb.xlsx.writeBuffer();
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = `${fileBase(schema, ruangChoice, tahun)}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}
