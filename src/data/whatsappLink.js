/** wa.me link for an Indonesian phone number (0812… → 62812…); '' when it is too short. */
export function whatsappHref(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (digits.length < 8) return '';
  return 'https://wa.me/' + (digits.startsWith('0') ? '62' + digits.slice(1) : digits);
}
