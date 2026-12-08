export const demoCompanyProfile = Object.freeze({
  shortName: 'BAM',
  legalName: 'CV. Belitung Artha Mandiri',
  description: 'Katalog produk dari berbagai pemasok, dengan pilihan ukuran dan harga yang jelas.',
  address: '',
  email: '',
  phone: '',
  logo: '',
  showSoldCount: false,
  showExactStock: true,
  stockMode: 'count',
  bankName: '',
  bankAccount: '',
  bankHolder: '',
  bankInstructions: '',
  deliveryDrivers: '',
  openingHours: '',
  deliveryArea: '',
  codEnabled: true,
  newHome: false,
});
export const emptyCompanyProfile = Object.freeze({
  shortName: 'Toko Anda',
  legalName: 'Perusahaan Anda',
  description: 'Temukan produk, ukuran, dan harga dalam satu katalog.',
  address: '',
  email: '',
  phone: '',
  logo: '',
  showSoldCount: false,
  showExactStock: true,
  stockMode: 'count',
  bankName: '',
  bankAccount: '',
  bankHolder: '',
  bankInstructions: '',
  deliveryDrivers: '',
  openingHours: '',
  deliveryArea: '',
  codEnabled: true,
  newHome: false,
});
export const companyFields = [
  'shortName',
  'legalName',
  'description',
  'address',
  'email',
  'phone',
  'logo',
  'bankName',
  'bankAccount',
  'bankHolder',
  'bankInstructions',
  'deliveryDrivers',
  'openingHours',
  'deliveryArea',
];
// Each line of the company setting is one driver offered when recording a shipment.
export const driverNames = (profile) => [
  ...new Set(
    String(profile?.deliveryDrivers || '')
      .split('\n')
      .map((name) => name.trim())
      .filter(Boolean),
  ),
];
export function companyProfileErrors(value) {
  const errors = {};
  const limits = {
    shortName: [2, 30],
    legalName: [2, 100],
    description: [0, 300],
    address: [0, 500],
    email: [0, 254],
    phone: [0, 30],
    logo: [0, 1400000],
    bankName: [0, 80],
    bankAccount: [0, 40],
    bankHolder: [0, 100],
    bankInstructions: [0, 500],
    deliveryDrivers: [0, 500],
    openingHours: [0, 100],
    deliveryArea: [0, 150],
  };
  for (const field of companyFields) {
    // Fields added later are optional, so older saved settings stay valid.
    const optional =
      field.startsWith('bank') ||
      ['deliveryDrivers', 'openingHours', 'deliveryArea'].includes(field);
    const entry = value?.[field] ?? (optional ? '' : undefined);
    const [min, max] = limits[field];
    if (typeof entry !== 'string' || entry.trim().length < min || entry.length > max)
      errors[field] = `Isi ${min ? min + '–' : 'maksimal '}${max} karakter.`;
  }
  if (!errors.email && value.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.email.trim()))
    errors.email = 'Alamat email tidak valid.';
  if (!errors.phone && value.phone && !/^\+?[\d\s().-]{5,30}$/.test(value.phone.trim()))
    errors.phone = 'Gunakan nomor telepon yang valid.';
  if (
    !errors.logo &&
    value.logo &&
    !/^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(value.logo)
  )
    errors.logo = 'Logo harus JPG, PNG, atau WebP, maksimal 1 MB.';
  for (const field of ['showSoldCount', 'showExactStock', 'codEnabled', 'newHome'])
    if (value?.[field] !== undefined && typeof value[field] !== 'boolean')
      errors[field] = 'Pilih pengaturan yang valid.';
  const bankFields = ['bankName', 'bankAccount', 'bankHolder'];
  if (
    bankFields.some((f) => typeof value?.[f] === 'string' && value[f].trim()) &&
    !bankFields.every((f) => typeof value?.[f] === 'string' && value[f].trim())
  )
    errors.bankAccount = 'Lengkapi nama bank, nomor rekening, dan pemilik rekening.';
  if (
    typeof value?.bankAccount === 'string' &&
    value.bankAccount &&
    !/^[0-9 -]{4,40}$/.test(value.bankAccount.trim())
  )
    errors.bankAccount = 'Nomor rekening hanya angka, spasi, atau tanda hubung.';
  return errors;
}
export function normalizedCompanyProfile(value) {
  return {
    ...Object.fromEntries(companyFields.map((field) => [field, (value[field] ?? '').trim()])),
    showSoldCount: value.showSoldCount === true,
    showExactStock: value.showExactStock !== false,
    // 'status': stock is not counted; each size is only available or empty.
    stockMode: value.stockMode === 'status' ? 'status' : 'count',
    codEnabled: value.codEnabled !== false,
    // Beranda daftar belanja + tamu (switch in Pengaturan perusahaan; off = the classic home).
    newHome: value.newHome === true,
  };
}
