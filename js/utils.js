/**
 * Utilidades compartidas: formato ARS, fechas en español (Argentina),
 * links de WhatsApp, Google Calendar (.ics), escape XSS y toasts.
 */

export function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function formatARS(amount) {
  const num = Number(amount || 0);
  return '$' + num.toLocaleString('es-AR', { maximumFractionDigits: 0 });
}

export function calcCashPrice(price, discountPercent = 10, eligible = true) {
  const p = Number(price || 0);
  if (!eligible || !discountPercent) return p;
  return Math.round((p * (100 - Number(discountPercent))) / 100);
}

export function getBuenosAiresNow() {
  const now = new Date();
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Argentina/Buenos_Aires',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).formatToParts(now);

  const map = {};
  for (const p of parts) map[p.type] = p.value;
  const hour = map.hour === '24' ? 0 : Number(map.hour);
  const minute = Number(map.minute);
  const dateStr = `${map.year}-${map.month}-${map.day}`;
  const dow = new Date(Date.UTC(Number(map.year), Number(map.month) - 1, Number(map.day))).getUTCDay();
  return {
    dateStr,
    dow,
    minutesNow: hour * 60 + minute,
    timeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
  };
}

export function addDays(dateStr, offset) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + offset);
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

export function getDayOfWeek(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

const DOW_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DOW_LONG = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];
const MONTH_SHORT = ['Ene', 'Feb', 'Mar', 'Abr', 'May', 'Jun', 'Jul', 'Ago', 'Sep', 'Oct', 'Nov', 'Dic'];

export function formatDateShort(dateStr) {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DOW_SHORT[dow]} ${d} ${MONTH_SHORT[m - 1]}`;
}

export function formatDateLong(dateStr) {
  if (!dateStr) return '—';
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return `${DOW_LONG[dow]} ${d} de ${MONTH_SHORT[m - 1]}`;
}

export function getDateChipParts(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay();
  return {
    dowShort: DOW_SHORT[dow],
    dayNum: String(d).padStart(2, '0'),
    monthShort: MONTH_SHORT[m - 1],
    dow,
  };
}

export function normalizeWaPhone(phone) {
  const digits = String(phone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('549')) return digits;
  if (digits.startsWith('54')) return `549${digits.slice(2)}`;
  if (digits.startsWith('0')) return `549${digits.slice(1)}`;
  return `549${digits}`;
}

export function buildWhatsAppUrl(phone, message) {
  const clean = normalizeWaPhone(phone);
  return `https://wa.me/${clean}?text=${encodeURIComponent(message)}`;
}

function getEventBounds(booking) {
  const [h, m] = booking.time.split(':').map(Number);
  const startDt = booking.date.replace(/-/g, '') + 'T' + booking.time.replace(':', '') + '00';
  const endMinTotal = h * 60 + m + Number(booking.durationMinutes || 30);
  const dayOffset = Math.floor(endMinTotal / 1440);
  const endMin = endMinTotal % 1440;
  const endDate = dayOffset > 0 ? addDays(booking.date, dayOffset) : booking.date;
  const endH = String(Math.floor(endMin / 60)).padStart(2, '0');
  const endM = String(endMin % 60).padStart(2, '0');
  const endDt = endDate.replace(/-/g, '') + 'T' + endH + endM + '00';
  return { startDt, endDt };
}

function escapeIcsText(str) {
  return String(str ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function buildGoogleCalendarUrl(booking, settings) {
  const { startDt, endDt } = getEventBounds(booking);

  let priceLine;
  if (booking.loyaltyBenefit === 'free') {
    priceLine = 'Precio: $0 (10° corte GRATIS · Tarjeta Dual)';
  } else if (booking.loyaltyBenefit === 'half_off') {
    const amt = booking.effectivePrice ?? Math.round(Number(booking.price || 0) * 0.5);
    priceLine = `Precio: ${formatARS(amt)} (5° corte · 50% OFF Tarjeta Dual)`;
  } else {
    priceLine = `Precio: ${formatARS(booking.price)} (${formatARS(booking.cashPrice)} en efectivo con ${settings.cashDiscountPercent}% OFF)`;
  }

  const title = `Turno Dual Barber · ${booking.serviceName}`;
  const details = `Barbero: ${booking.barberName}\nCódigo de reserva: ${booking.code}\n${priceLine}`;
  const location = `${settings.address}, ${settings.city}`;

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: title,
    dates: `${startDt}/${endDt}`,
    ctz: 'America/Argentina/Buenos_Aires',
    details,
    location,
  });

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

export function downloadICS(booking, settings) {
  const { startDt, endDt } = getEventBounds(booking);
  const dtStamp = new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}Z$/, 'Z');

  const ics = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Dual Barber//Turnos Online//ES',
    'BEGIN:VEVENT',
    `UID:${escapeIcsText(booking.code)}@dualbarber.ar`,
    `DTSTAMP:${dtStamp}`,
    `DTSTART;TZID=America/Argentina/Buenos_Aires:${startDt}`,
    `DTEND;TZID=America/Argentina/Buenos_Aires:${endDt}`,
    `SUMMARY:${escapeIcsText(`Turno Dual Barber - ${booking.serviceName}`)}`,
    `DESCRIPTION:${escapeIcsText(`Barbero: ${booking.barberName} | Código: ${booking.code}`)}`,
    `LOCATION:${escapeIcsText(`${settings.address}, ${settings.city}`)}`,
    'END:VEVENT',
    'END:VCALENDAR',
  ].join('\r\n');

  const blob = new Blob([ics], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `turno-dual-barber-${booking.code}.ics`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function statusLabel(status) {
  switch (status) {
    case 'confirmed':
      return 'Confirmado';
    case 'in_progress':
      return 'En silla';
    case 'completed':
      return 'Completado';
    case 'cancelled':
      return 'Cancelado';
    case 'no_show':
      return 'Ausente';
    default:
      return status;
  }
}

export function showToast(message, type = 'info') {
  let container = document.getElementById('toast-container');
  if (!container) {
    container = document.createElement('div');
    container.id = 'toast-container';
    container.className = 'toast-container';
    document.body.appendChild(container);
  }
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.textContent = message;
  container.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transform = 'translateY(6px)';
    el.style.transition = 'opacity 200ms ease, transform 200ms ease';
    setTimeout(() => el.remove(), 220);
  }, 3600);
}

export const GOOGLE_G_SVG = `
<svg width="16" height="16" viewBox="0 0 24 24" aria-hidden="true">
  <path fill="#4285F4" d="M23.49 12.27c0-.79-.07-1.54-.2-2.27H12v4.51h6.47a5.53 5.53 0 0 1-2.4 3.63v3.01h3.88c2.27-2.09 3.54-5.17 3.54-8.88z"/>
  <path fill="#34A853" d="M12 24c3.24 0 5.95-1.07 7.94-2.91l-3.88-3.01c-1.08.72-2.45 1.15-4.06 1.15-3.12 0-5.77-2.11-6.72-4.95H1.27v3.11A12 12 0 0 0 12 24z"/>
  <path fill="#FBBC05" d="M5.28 14.28A7.2 7.2 0 0 1 4.9 12c0-.79.14-1.56.38-2.28V6.61H1.27A12 12 0 0 0 0 12c0 1.94.46 3.77 1.27 5.39l4.01-3.11z"/>
  <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.58 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.27 6.61l4.01 3.11c.95-2.84 3.6-4.95 6.72-4.95z"/>
</svg>`;

export const ICONS = {
  check: (size = 14) =>
    `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M20 6 9 17l-5-5"/></svg>`,
  clock: (size = 14) =>
    `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="10"/><path d="M12 6v6l4 2"/></svg>`,
  x: (size = 16) =>
    `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>`,
  star: (size = 13, filled = true) =>
    `<svg class="ui-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="${
      filled ? 'currentColor' : 'none'
    }" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" aria-hidden="true"><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>`,
  starsRow: (count = 5, size = 13) =>
    Array.from({ length: Math.max(1, Math.min(5, Number(count || 5))) }, () => ICONS.star(size, true)).join(''),
};
