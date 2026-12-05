// How ordering works, in the buyer's words. Shared with the "Tentang" page so both say the same.
export function orderSteps(profile, commerce) {
  return [
    {
      title: 'Daftarkan toko',
      body: commerce?.verificationRequired
        ? 'Isi nama toko dan alamat antar. Akun diperiksa dulu sebelum bisa memesan.'
        : 'Isi nama toko dan alamat antar untuk mulai memesan.',
    },
    {
      title: 'Pilih barang',
      body: 'Cari di katalog, pilih ukuran dan kemasan, masukkan keranjang.',
    },
    {
      title: 'Terima barang',
      body: profile.codEnabled
        ? 'Barang diantar ke toko. Bayar tunai saat barang sampai.'
        : 'Barang diantar ke toko sesuai jadwal pengiriman.',
    },
  ];
}
