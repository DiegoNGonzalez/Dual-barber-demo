import {
  getAppointmentUtcMs,
  getAvailability as domainGetAvailability,
  getBuenosAiresNow,
  isValidEmail,
  isValidIsoDate,
  isValidTime,
  normalizePhoneDigits,
  pickBestBarberForSlot,
  validateStoreShape,
} from './domain.mjs';
import {
  createClientSeed,
  loadLocalStore,
  localAdjustLoyalty,
  localComputeOpenStatus,
  localCreateBooking,
  localGetAvailability,
  localGetLoyaltyStatus,
  localRecordNotifications,
  saveLocalStore,
} from './seed-client.js';

/**
 * Cliente API híbrido:
 * - Si el servidor Node.js (/api/*) está activo, usa la base de datos del servidor.
 * - Si se despliega como sitio estático (ej. GitHub Pages para demo), usa localStorage automáticamente.
 */

let useLocalMode =
  typeof window !== 'undefined' &&
  (window.location.hostname.endsWith('.github.io') || window.location.protocol === 'file:');
const TOKEN_KEY = 'dual_barber_admin_token';

export function getAdminToken() {
  return sessionStorage.getItem(TOKEN_KEY) || '';
}

export function setAdminToken(token) {
  if (token) sessionStorage.setItem(TOKEN_KEY, token);
  else sessionStorage.removeItem(TOKEN_KEY);
}

export function isLocalFallbackMode() {
  return useLocalMode;
}

async function serverFetch(url, options = {}) {
  const headers = { 'Content-Type': 'application/json', ...(options.headers || {}) };
  const token = getAdminToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, { ...options, headers });
  const text = await res.text();
  let json = {};
  try {
    json = text ? JSON.parse(text) : {};
  } catch {
    throw new Error('NOT_API_SERVER');
  }
  if (!res.ok) {
    const err = new Error(json.error || json.message || `Error HTTP ${res.status}`);
    err.status = res.status;
    err.payload = json;
    throw err;
  }
  return json;
}

// ==========================================
// ENDPOINTS PÚBLICOS
// ==========================================
export async function getPublicBootstrap() {
  if (!useLocalMode) {
    try {
      return await serverFetch('/api/public/bootstrap');
    } catch (err) {
      if (!err.status) {
        useLocalMode = true;
      } else {
        throw err;
      }
    }
  }
  const store = loadLocalStore();
  return {
    settings: store.settings,
    services: store.services.filter((s) => s.active).sort((a, b) => (a.order || 0) - (b.order || 0)),
    barbers: store.barbers.filter((b) => b.active),
    reviews: store.reviews,
    openStatus: localComputeOpenStatus(store.settings),
    serverTime: getBuenosAiresNow(),
    mode: 'local',
  };
}

export async function getAvailability({ date, serviceId, barberId = 'any', excludeBookingId = '', admin = false }) {
  if (!useLocalMode) {
    const qs = new URLSearchParams({ date, serviceId, barberId });
    if (excludeBookingId) qs.set('excludeBookingId', excludeBookingId);
    if (admin) qs.set('admin', '1');
    return serverFetch(`/api/availability?${qs.toString()}`);
  }
  const store = loadLocalStore();
  return localGetAvailability(store, {
    date,
    serviceId,
    barberId,
    excludeBookingId: excludeBookingId || null,
    bypassNotice: admin,
  });
}

export async function getLoyaltyStatus(phone, serviceId = '', { forNewBooking = false } = {}) {
  if (!useLocalMode) {
    const qs = new URLSearchParams({ phone });
    if (serviceId) qs.set('serviceId', serviceId);
    if (forNewBooking) qs.set('forNewBooking', '1');
    return serverFetch(`/api/loyalty?${qs.toString()}`);
  }
  const store = loadLocalStore();
  return {
    loyalty: localGetLoyaltyStatus(store, phone, serviceId || null, {
      includePending: forNewBooking,
    }),
  };
}

export async function createBooking(payload) {
  if (!useLocalMode) {
    return serverFetch('/api/bookings', { method: 'POST', body: JSON.stringify(payload) });
  }
  if (!isValidEmail(String(payload.clientEmail || ''))) {
    throw new Error('Ingresá un email válido para enviarte la confirmación.');
  }
  const store = loadLocalStore();
  const booking = localCreateBooking(store, payload, false);
  const loyalty = localGetLoyaltyStatus(store, payload.clientPhone, payload.serviceId, {
    includePending: true,
    excludeBookingId: booking.id,
  });
  const notifications = localRecordNotifications(store, booking, 'confirmation');
  return { booking, notifications, loyalty, manageToken: 'local-demo-manage' };
}

export async function lookupBookings(query, manageToken = '') {
  if (!useLocalMode) {
    const qs = new URLSearchParams({ query });
    if (manageToken) qs.set('k', manageToken);
    return serverFetch(`/api/bookings/lookup?${qs.toString()}`);
  }
  const store = loadLocalStore();
  const upper = query.trim().toUpperCase();
  const digits = normalizePhoneDigits(query);
  const matches = store.bookings
    .filter((b) => {
      if (b.code.toUpperCase() === upper) return true;
      if (digits.length >= 7) {
        const bd = normalizePhoneDigits(b.clientPhone);
        return bd.length >= 7 && (bd.endsWith(digits.slice(-8)) || digits.endsWith(bd.slice(-8)));
      }
      return false;
    })
    .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));

  const phoneForLoyalty =
    (matches.length > 0 && matches[0].clientPhone) || (digits.length >= 7 ? query : '');
  const loyalty = phoneForLoyalty ? localGetLoyaltyStatus(store, phoneForLoyalty) : null;
  return { bookings: matches, loyalty };
}

function verifyLocalManageAccess(bk, { phoneLast4 = '', manageToken = '' } = {}) {
  if (manageToken === 'local-demo-manage') return;
  const bkDigits = normalizePhoneDigits(bk.clientPhone);
  const cleanLast4 = normalizePhoneDigits(phoneLast4);
  if (cleanLast4.length === 4 && bkDigits.length >= 4 && bkDigits.endsWith(cleanLast4)) {
    return;
  }
  throw new Error('Para modificar o cancelar este turno, confirmá los últimos 4 dígitos de tu WhatsApp.');
}

export async function rescheduleBooking(code, payload) {
  if (!useLocalMode) {
    return serverFetch(`/api/bookings/${encodeURIComponent(code)}/reschedule`, {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  const store = loadLocalStore();
  const bk = store.bookings.find((b) => b.code.toUpperCase() === code.toUpperCase());
  if (!bk) throw new Error('Reserva no encontrada.');
  verifyLocalManageAccess(bk, payload);

  if (bk.status !== 'confirmed') {
    throw new Error('Solo se pueden modificar turnos confirmados.');
  }
  const maxMods = Number(store.settings.maxModifications || 4);
  if ((bk.modificationsCount || 0) >= maxMods) {
    throw new Error(`Alcanzaste el límite de ${maxMods} modificaciones.`);
  }
  const cancelNoticeMin = Number(store.settings.cancelNoticeMinutes || 60);
  if (getAppointmentUtcMs(bk.date, bk.time) - Date.now() < cancelNoticeMin * 60 * 1000) {
    throw new Error(
      `Los turnos solo pueden modificarse con al menos ${cancelNoticeMin} minutos de anticipación.`
    );
  }
  if (!isValidIsoDate(payload.date) || !isValidTime(payload.time)) {
    throw new Error('Elegí una fecha y horario válidos.');
  }
  const targetBarber = payload.barberId || bk.barberId;
  const avail = domainGetAvailability(store, {
    date: payload.date,
    serviceId: bk.serviceId,
    barberId: targetBarber,
    excludeBookingId: bk.id,
  });
  if (avail.error) throw new Error(avail.error);
  const slotMatch = (avail.slots || []).find((s) => s.time === payload.time);
  if (!slotMatch) {
    throw new Error('El nuevo horario elegido ya no está disponible.');
  }
  const chosenBarberId = pickBestBarberForSlot(store, slotMatch.availableBarberIds, payload.date);
  const barber = store.barbers.find((b) => b.id === chosenBarberId);
  bk.date = payload.date;
  bk.time = payload.time;
  bk.barberId = barber.id;
  bk.barberName = barber.name;
  bk.modificationsCount = (bk.modificationsCount || 0) + 1;
  bk.reminderSentAt = null;
  bk.updatedAt = new Date().toISOString();
  saveLocalStore(store);
  localRecordNotifications(store, bk, 'rescheduled');
  return { booking: bk };
}

export async function cancelBooking(code, { phoneLast4 = '', manageToken = '' } = {}) {
  if (!useLocalMode) {
    return serverFetch(`/api/bookings/${encodeURIComponent(code)}/cancel`, {
      method: 'POST',
      body: JSON.stringify({ phoneLast4, manageToken }),
    });
  }
  const store = loadLocalStore();
  const bk = store.bookings.find((b) => b.code.toUpperCase() === code.toUpperCase());
  if (!bk) throw new Error('Reserva no encontrada.');
  verifyLocalManageAccess(bk, { phoneLast4, manageToken });

  if (bk.status !== 'confirmed') {
    throw new Error('Este turno ya no está activo.');
  }
  const cancelNoticeMin = Number(store.settings.cancelNoticeMinutes || 60);
  if (getAppointmentUtcMs(bk.date, bk.time) - Date.now() < cancelNoticeMin * 60 * 1000) {
    throw new Error(
      `Para cancelar con menos de ${cancelNoticeMin} minutos de anticipación, avisanos por WhatsApp.`
    );
  }
  bk.status = 'cancelled';
  bk.cancelledBy = 'client';
  bk.updatedAt = new Date().toISOString();
  saveLocalStore(store);
  localRecordNotifications(store, bk, 'cancelled');
  return { booking: bk };
}

// ==========================================
// ENDPOINTS ADMINISTRADOR (/admin.html)
// ==========================================
export async function adminLogin(pin) {
  if (!useLocalMode) {
    try {
      const data = await serverFetch('/api/admin/login', {
        method: 'POST',
        body: JSON.stringify({ pin }),
      });
      setAdminToken(data.token);
      return data;
    } catch (err) {
      if (!err.status) {
        useLocalMode = true;
      } else {
        throw err;
      }
    }
  }
  const store = loadLocalStore();
  if (String(pin).trim() !== String(store.settings.adminPin || '2026')) {
    throw new Error('PIN incorrecto.');
  }
  setAdminToken('local-demo-token');
  return { token: 'local-demo-token' };
}

export async function getAdminState() {
  if (!useLocalMode) {
    try {
      return await serverFetch('/api/admin/state');
    } catch (err) {
      if (!err.status) {
        useLocalMode = true;
      } else {
        throw err;
      }
    }
  }
  const store = loadLocalStore();
  const safeSettings = { ...store.settings };
  delete safeSettings.adminPin;
  return {
    ...store,
    settings: safeSettings,
    loyaltyAccounts: store.loyaltyAccounts || [],
    notifications: store.notifications || [],
    notificationProviders: {
      emailConfigured: false,
      emailFrom: 'Dual Barber <turnos@dualbarber.ar>',
      whatsappConfigured: false,
    },
    googlePlacesConfigured: false,
    serverTime: getBuenosAiresNow(),
  };
}

export async function adminAdjustLoyalty(payload) {
  if (!useLocalMode) {
    return serverFetch('/api/admin/loyalty/adjust', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
  }
  const store = loadLocalStore();
  const account = localAdjustLoyalty(store, payload);
  return { account };
}

export async function adminCreateBooking(payload) {
  if (!useLocalMode) {
    return serverFetch('/api/admin/bookings', { method: 'POST', body: JSON.stringify(payload) });
  }
  const store = loadLocalStore();
  return { booking: localCreateBooking(store, payload, true) };
}

export async function adminUpdateBooking(id, patch) {
  if (!useLocalMode) {
    return serverFetch(`/api/admin/bookings/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }
  const store = loadLocalStore();
  const bk = store.bookings.find((b) => b.id === id);
  if (!bk) throw new Error('Turno no encontrado.');
  if (patch.date || patch.time || patch.barberId) {
    bk.reminderSentAt = null;
  }
  Object.assign(bk, patch);
  let loyaltyAccount = null;
  const srv = store.services.find((s) => s.id === bk.serviceId);
  const eligible =
    bk.loyaltyEligible !== undefined ? Boolean(bk.loyaltyEligible) : srv ? srv.loyaltyEligible !== false : true;
  if (
    bk.status === 'completed' &&
    eligible &&
    !bk.loyaltyStampAwarded &&
    normalizePhoneDigits(bk.clientPhone).length >= 7
  ) {
    loyaltyAccount = localAdjustLoyalty(store, {
      phone: bk.clientPhone,
      clientName: bk.clientName,
      delta: 1,
    });
    bk.loyaltyStampAwarded = true;
  }
  saveLocalStore(store);
  return { booking: bk, loyaltyAccount };
}

export async function adminDeleteBooking(id) {
  if (!useLocalMode) {
    return serverFetch(`/api/admin/bookings/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  const store = loadLocalStore();
  store.bookings = store.bookings.filter((b) => b.id !== id);
  saveLocalStore(store);
  return { ok: true };
}

export async function adminCreateService(payload) {
  if (!useLocalMode) {
    return serverFetch('/api/admin/services', { method: 'POST', body: JSON.stringify(payload) });
  }
  const store = loadLocalStore();
  const srv = {
    id: `srv-${Date.now()}`,
    ...payload,
    active: true,
    order: store.services.length + 1,
    includes: payload.includes || [],
    image: payload.image || 'assets/work-fade-1.jpg',
  };
  store.services.push(srv);
  saveLocalStore(store);
  return { service: srv };
}

export async function adminUpdateService(id, patch) {
  if (!useLocalMode) {
    return serverFetch(`/api/admin/services/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }
  const store = loadLocalStore();
  const srv = store.services.find((s) => s.id === id);
  if (srv) Object.assign(srv, patch);
  saveLocalStore(store);
  return { service: srv };
}

export async function adminDeleteService(id) {
  if (!useLocalMode) {
    return serverFetch(`/api/admin/services/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  const store = loadLocalStore();
  store.services = store.services.filter((s) => s.id !== id);
  saveLocalStore(store);
  return { ok: true };
}

export async function adminCreateBarber(payload) {
  if (!useLocalMode) {
    return serverFetch('/api/admin/barbers', { method: 'POST', body: JSON.stringify(payload) });
  }
  const store = loadLocalStore();
  const b = { id: `barber-${Date.now()}`, rating: 5.0, reviewCount: 0, active: true, ...payload };
  store.barbers.push(b);
  saveLocalStore(store);
  return { barber: b };
}

export async function adminUpdateBarber(id, patch) {
  if (!useLocalMode) {
    return serverFetch(`/api/admin/barbers/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }
  const store = loadLocalStore();
  const b = store.barbers.find((x) => x.id === id);
  if (b) Object.assign(b, patch);
  saveLocalStore(store);
  return { barber: b };
}

export async function adminCreateBlock(payload) {
  if (!useLocalMode) {
    return serverFetch('/api/admin/blocks', { method: 'POST', body: JSON.stringify(payload) });
  }
  const store = loadLocalStore();
  const blk = { id: `blk-${Date.now()}`, ...payload };
  store.blocks.push(blk);
  saveLocalStore(store);
  return { block: blk };
}

export async function adminDeleteBlock(id) {
  if (!useLocalMode) {
    return serverFetch(`/api/admin/blocks/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  const store = loadLocalStore();
  store.blocks = store.blocks.filter((b) => b.id !== id);
  saveLocalStore(store);
  return { ok: true };
}

export async function adminCreateReview(payload) {
  if (!useLocalMode) {
    return serverFetch('/api/admin/reviews', { method: 'POST', body: JSON.stringify(payload) });
  }
  const store = loadLocalStore();
  const rev = { id: `rev-${Date.now()}`, featured: true, date: getBuenosAiresNow().dateStr, ...payload };
  store.reviews.unshift(rev);
  saveLocalStore(store);
  return { review: rev };
}

export async function adminUpdateReview(id, patch) {
  if (!useLocalMode) {
    return serverFetch(`/api/admin/reviews/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify(patch),
    });
  }
  const store = loadLocalStore();
  const r = store.reviews.find((x) => x.id === id);
  if (r) Object.assign(r, patch);
  saveLocalStore(store);
  return { review: r };
}

export async function adminDeleteReview(id) {
  if (!useLocalMode) {
    return serverFetch(`/api/admin/reviews/${encodeURIComponent(id)}`, { method: 'DELETE' });
  }
  const store = loadLocalStore();
  store.reviews = store.reviews.filter((x) => x.id !== id);
  saveLocalStore(store);
  return { ok: true };
}

export async function adminUpdateSettings(patch) {
  if (!useLocalMode) {
    return serverFetch('/api/admin/settings', { method: 'PATCH', body: JSON.stringify(patch) });
  }
  const store = loadLocalStore();
  const { newAdminPin, notifications, loyalty, hours, ...rest } = patch || {};
  Object.assign(store.settings, rest);
  if (notifications && typeof notifications === 'object') {
    store.settings.notifications = { ...(store.settings.notifications || {}), ...notifications };
  }
  if (loyalty && typeof loyalty === 'object') {
    store.settings.loyalty = { ...(store.settings.loyalty || {}), ...loyalty };
  }
  if (hours && typeof hours === 'object') {
    store.settings.hours = { ...(store.settings.hours || {}), ...hours };
  }
  if (newAdminPin && String(newAdminPin).trim().length >= 4) {
    store.settings.adminPin = String(newAdminPin).trim().slice(0, 16);
  }
  saveLocalStore(store);
  const safe = { ...store.settings };
  delete safe.adminPin;
  return { settings: safe };
}

export async function adminSyncGoogleReviews() {
  if (!useLocalMode) {
    return serverFetch('/api/admin/google-reviews/sync', { method: 'POST' });
  }
  throw new Error(
    'La sincronización automática con Google Places API requiere el servidor Node.js activo y GOOGLE_PLACES_API_KEY en .env.'
  );
}

export async function adminSendReminder(bookingId) {
  if (!useLocalMode) {
    return serverFetch(`/api/admin/bookings/${encodeURIComponent(bookingId)}/remind`, {
      method: 'POST',
    });
  }
  const store = loadLocalStore();
  const bk = store.bookings.find((b) => b.id === bookingId);
  if (!bk) throw new Error('Turno no encontrado.');
  const notifications = localRecordNotifications(store, bk, 'reminder');
  return { ok: true, notifications };
}

export async function adminRunReminderSweep() {
  if (!useLocalMode) {
    return serverFetch('/api/admin/notifications/run-reminders', { method: 'POST' });
  }
  const store = loadLocalStore();
  const { localRunReminderSweep } = await import('./seed-client.js');
  return localRunReminderSweep(store);
}

export async function adminImportBackup(data) {
  if (!useLocalMode) {
    return serverFetch('/api/admin/import', { method: 'POST', body: JSON.stringify(data) });
  }
  const check = validateStoreShape(data);
  if (!check.ok) throw new Error(check.error);
  const current = loadLocalStore();
  const clean = {
    version: data.version || current.version || 6,
    settings: { ...data.settings, adminPin: current.settings.adminPin },
    services: data.services,
    barbers: data.barbers,
    reviews: data.reviews,
    blocks: data.blocks,
    bookings: data.bookings,
    loyaltyAccounts: Array.isArray(data.loyaltyAccounts) ? data.loyaltyAccounts : [],
    notifications: Array.isArray(data.notifications) ? data.notifications.slice(0, 200) : [],
  };
  saveLocalStore(clean);
  return { ok: true };
}

export async function adminResetDemo() {
  if (!useLocalMode) {
    return serverFetch('/api/admin/reset-demo', { method: 'POST' });
  }
  saveLocalStore(createClientSeed());
  return { ok: true };
}
