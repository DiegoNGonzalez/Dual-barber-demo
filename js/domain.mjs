/**
 * Motor de dominio puro compartido entre servidor Node.js y demo estática (GitHub Pages).
 * Sin dependencias de DOM ni filesystem.
 */

export const DEFAULT_PUBLIC_SITE_URL = 'https://diegongonzalez.github.io/Dual-barber-demo';
export const BOOKING_CODE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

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
  const year = Number(map.year);
  const month = Number(map.month);
  const day = Number(map.day);
  const hour = map.hour === '24' ? 0 : Number(map.hour);
  const minute = Number(map.minute);
  const dateStr = `${map.year}-${map.month}-${map.day}`;
  const dow = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return {
    dateStr,
    dow,
    minutesNow: hour * 60 + minute,
    timeStr: `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`,
    epochMs: now.getTime(),
  };
}

export function addDays(dateStr, offset) {
  const [y, m, d] = String(dateStr || '').split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d));
  dt.setUTCDate(dt.getUTCDate() + Number(offset || 0));
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(
    dt.getUTCDate()
  ).padStart(2, '0')}`;
}

export function getDayOfWeek(dateStr) {
  const [y, m, d] = String(dateStr || '').split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

export function parseTimeToMinutes(hhmm) {
  if (!hhmm || typeof hhmm !== 'string') return 0;
  const [h, m] = hhmm.split(':').map(Number);
  return (Number.isFinite(h) ? h : 0) * 60 + (Number.isFinite(m) ? m : 0);
}

export function minutesToTime(totalMinutes) {
  const h = Math.floor(totalMinutes / 60);
  const m = totalMinutes % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getAppointmentUtcMs(dateStr, timeStr) {
  // Buenos Aires es UTC-03:00 sin horario de verano
  return Date.parse(`${dateStr}T${timeStr}:00-03:00`);
}

export function isValidIsoDate(str) {
  if (typeof str !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(str)) return false;
  const [y, m, d] = str.split('-').map(Number);
  if (m < 1 || m > 12 || d < 1 || d > 31) return false;
  const dt = new Date(Date.UTC(y, m - 1, d));
  return (
    dt.getUTCFullYear() === y &&
    dt.getUTCMonth() === m - 1 &&
    dt.getUTCDate() === d
  );
}

export function isValidTime(str) {
  return typeof str === 'string' && /^([01]\d|2[0-3]):[0-5]\d$/.test(str);
}

export function isValidEmail(str) {
  if (typeof str !== 'string') return false;
  const trimmed = str.trim();
  if (!trimmed || trimmed.length > 120) return false;
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(trimmed);
}

export function isSafeUrl(url, { allowRelativeAssets = false } = {}) {
  if (typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (allowRelativeAssets && /^assets\/[a-zA-Z0-9._/-]+$/.test(trimmed) && !trimmed.includes('..')) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function normalizePhoneDigits(phone) {
  return String(phone || '').replace(/\D/g, '');
}

export function getPhoneKey(phone) {
  const digits = normalizePhoneDigits(phone);
  if (digits.length < 7) return '';
  return digits.slice(-8);
}

export function computeCashPrice(price, discountPercent = 10, eligible = true) {
  const p = Number(price || 0);
  const d = Number(discountPercent || 0);
  if (!eligible || !Number.isFinite(d) || d <= 0) return p;
  return Math.round((p * (100 - d)) / 100);
}

export function generateBookingCode(store, randomBytesFn = null) {
  const existing = new Set((store?.bookings || []).map((b) => String(b.code || '').toUpperCase()));
  const alphaLen = BOOKING_CODE_ALPHABET.length;
  for (let attempt = 0; attempt < 100; attempt++) {
    let bytes;
    if (typeof randomBytesFn === 'function') {
      bytes = randomBytesFn(6);
    } else if (typeof globalThis.crypto?.getRandomValues === 'function') {
      bytes = new Uint8Array(6);
      globalThis.crypto.getRandomValues(bytes);
    } else {
      throw new Error('No hay generador criptográfico disponible.');
    }
    let suffix = '';
    for (let i = 0; i < 6; i++) {
      suffix += BOOKING_CODE_ALPHABET[bytes[i] % alphaLen];
    }
    const code = `DUAL-${suffix}`;
    if (!existing.has(code)) return code;
  }
  return `DUAL-${Date.now().toString(36).toUpperCase().slice(-6)}`;
}

export function validateStoreShape(data) {
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    return { ok: false, error: 'El respaldo debe ser un objeto JSON válido.' };
  }
  if (!data.settings || typeof data.settings !== 'object' || Array.isArray(data.settings)) {
    return { ok: false, error: 'Falta la sección settings en el respaldo.' };
  }
  const hours = data.settings.hours;
  if (!hours || typeof hours !== 'object' || Array.isArray(hours)) {
    return { ok: false, error: 'Falta la configuración de horarios (settings.hours).' };
  }
  for (let d = 0; d <= 6; d++) {
    const entry = hours[String(d)];
    if (!entry || typeof entry !== 'object') {
      return { ok: false, error: `Falta el horario del día ${d} en settings.hours.` };
    }
    if (typeof entry.open !== 'boolean') {
      return { ok: false, error: `El campo open del día ${d} debe ser booleano.` };
    }
    if (!isValidTime(entry.start) || !isValidTime(entry.end)) {
      return { ok: false, error: `Horarios inválidos en settings.hours[${d}].` };
    }
  }
  for (const key of ['services', 'barbers', 'bookings', 'blocks', 'reviews']) {
    if (!Array.isArray(data[key])) {
      return { ok: false, error: `El campo ${key} debe ser una lista (array).` };
    }
  }
  if (data.loyaltyAccounts !== undefined && !Array.isArray(data.loyaltyAccounts)) {
    return { ok: false, error: 'El campo loyaltyAccounts debe ser una lista (array).' };
  }
  if (data.notifications !== undefined && !Array.isArray(data.notifications)) {
    return { ok: false, error: 'El campo notifications debe ser una lista (array).' };
  }
  return { ok: true };
}

export function computeOpenStatus(settings) {
  const now = getBuenosAiresNow();
  const h = settings?.hours?.[String(now.dow)];
  if (h && h.open) {
    const startMin = parseTimeToMinutes(h.start);
    const endMin = parseTimeToMinutes(h.end);
    if (now.minutesNow >= startMin && now.minutesNow < endMin) {
      return {
        isOpen: true,
        label: `Abierto · Hasta las ${h.end} hs`,
        currentDate: now.dateStr,
        currentTime: now.timeStr,
      };
    }
    if (now.minutesNow < startMin) {
      return {
        isOpen: false,
        label: `Hoy abrimos a las ${h.start} hs`,
        currentDate: now.dateStr,
        currentTime: now.timeStr,
      };
    }
  }
  for (let offset = 1; offset <= 7; offset++) {
    const nextDow = (now.dow + offset) % 7;
    const next = settings?.hours?.[String(nextDow)];
    if (next && next.open) {
      const dayLabel = offset === 1 ? 'Mañana' : next.label;
      return {
        isOpen: false,
        label: `Cerrado · Abrimos ${dayLabel} ${next.start} hs`,
        currentDate: now.dateStr,
        currentTime: now.timeStr,
      };
    }
  }
  return {
    isOpen: false,
    label: 'Cerrado temporalmente',
    currentDate: now.dateStr,
    currentTime: now.timeStr,
  };
}

export function isBarberSlotFree(store, barber, dateStr, startMin, durationMin, excludeBookingId = null) {
  const endMin = startMin + durationMin;
  const dow = getDayOfWeek(dateStr);
  const shopDay = store.settings.hours[String(dow)];
  if (!shopDay || !shopDay.open) return false;
  if (!barber.active || !Array.isArray(barber.workDays) || !barber.workDays.includes(dow)) {
    return false;
  }

  const openMin = Math.max(parseTimeToMinutes(shopDay.start), parseTimeToMinutes(barber.startTime));
  const closeMin = Math.min(parseTimeToMinutes(shopDay.end), parseTimeToMinutes(barber.endTime));
  if (startMin < openMin || endMin > closeMin) return false;

  for (const blk of store.blocks || []) {
    if (blk.date !== dateStr) continue;
    if (blk.barberId !== 'all' && blk.barberId !== barber.id) continue;
    const bStart = parseTimeToMinutes(blk.startTime);
    const bEnd = parseTimeToMinutes(blk.endTime);
    if (startMin < bEnd && endMin > bStart) return false;
  }

  for (const bk of store.bookings || []) {
    if (bk.id === excludeBookingId) continue;
    if (bk.date !== dateStr) continue;
    if (bk.barberId !== barber.id) continue;
    if (bk.status === 'cancelled' || bk.status === 'no_show') continue;
    const bkStart = parseTimeToMinutes(bk.time);
    const bkEnd = bkStart + Number(bk.durationMinutes || 30);
    if (startMin < bkEnd && endMin > bkStart) return false;
  }

  return true;
}

export function getAvailability(
  store,
  { date, serviceId, barberId = 'any', excludeBookingId = null, bypassNotice = false }
) {
  if (!isValidIsoDate(date)) {
    return { error: 'Fecha inválida. Usá formato AAAA-MM-DD.' };
  }
  const service = (store.services || []).find((s) => s.id === serviceId && s.active);
  if (!service) {
    return { error: 'Servicio no encontrado o inactivo.' };
  }

  const dow = getDayOfWeek(date);
  const shopDay = store.settings.hours[String(dow)];
  if (!shopDay || !shopDay.open) {
    return {
      date,
      closed: true,
      reason: `Los ${shopDay ? shopDay.label.toLowerCase() + 's' : 'días seleccionados'} permanecemos cerrados.`,
      slots: [],
    };
  }

  const activeBarbers = (store.barbers || []).filter((b) => b.active);
  const candidateBarbers =
    barberId === 'any' ? activeBarbers : activeBarbers.filter((b) => b.id === barberId);

  if (candidateBarbers.length === 0) {
    return { date, closed: false, reason: 'Profesional no disponible.', slots: [] };
  }

  const now = getBuenosAiresNow();
  if (!bypassNotice && date < now.dateStr) {
    return { date, closed: false, reason: 'No se pueden agendar fechas pasadas.', slots: [] };
  }

  const rawHorizon = Number(store.settings.bookingHorizonDays);
  const horizon = Number.isFinite(rawHorizon) ? Math.max(1, Math.min(90, Math.round(rawHorizon))) : 21;
  const maxDate = addDays(now.dateStr, horizon - 1);
  if (!bypassNotice && date > maxDate) {
    return {
      date,
      closed: false,
      reason: `Solo se pueden reservar turnos con hasta ${horizon} días de anticipación.`,
      slots: [],
    };
  }

  const rawInterval = Number(store.settings.slotIntervalMinutes);
  const interval = Number.isFinite(rawInterval) ? Math.max(15, Math.min(60, rawInterval)) : 30;
  const rawDuration = Number(service.durationMinutes);
  const duration = Number.isFinite(rawDuration) && rawDuration > 0 ? rawDuration : 30;
  const rawNotice = Number(store.settings.minNoticeMinutes);
  const minNotice = bypassNotice ? 0 : Number.isFinite(rawNotice) && rawNotice >= 0 ? rawNotice : 60;

  const shopStart = parseTimeToMinutes(shopDay.start);
  const shopEnd = parseTimeToMinutes(shopDay.end);
  const slots = [];

  for (let min = shopStart; min + duration <= shopEnd; min += interval) {
    if (!bypassNotice && date === now.dateStr && min < now.minutesNow + minNotice) {
      continue;
    }

    const freeBarbers = candidateBarbers.filter((b) =>
      isBarberSlotFree(store, b, date, min, duration, excludeBookingId)
    );

    if (freeBarbers.length > 0) {
      slots.push({
        time: minutesToTime(min),
        availableBarberIds: freeBarbers.map((b) => b.id),
      });
    }
  }

  return {
    date,
    closed: false,
    dayLabel: shopDay.label,
    hours: `${shopDay.start} - ${shopDay.end}`,
    slots,
  };
}

export function pickBestBarberForSlot(store, availableBarberIds, dateStr) {
  if (!Array.isArray(availableBarberIds) || availableBarberIds.length === 0) return null;
  if (availableBarberIds.length === 1) return availableBarberIds[0];
  const counts = {};
  for (const id of availableBarberIds) counts[id] = 0;
  for (const bk of store.bookings || []) {
    if (
      bk.date === dateStr &&
      bk.status !== 'cancelled' &&
      bk.status !== 'no_show' &&
      counts[bk.barberId] !== undefined
    ) {
      counts[bk.barberId]++;
    }
  }
  return [...availableBarberIds].sort((a, b) => counts[a] - counts[b])[0];
}

export function findLoyaltyAccount(store, phone) {
  const key = getPhoneKey(phone);
  if (!key) return null;
  if (!Array.isArray(store.loyaltyAccounts)) store.loyaltyAccounts = [];
  return store.loyaltyAccounts.find((a) => a.phoneKey === key) || null;
}

export function getLoyaltyStatus(
  store,
  phone,
  serviceId = null,
  { includePending = false, excludeBookingId = null } = {}
) {
  const cfg = store.settings.loyalty || {
    enabled: true,
    stampsPerCycle: 10,
    halfOffStep: 5,
    halfOffPercent: 50,
    freeStep: 10,
    stackWithCashDiscount: false,
  };
  const cycle = Math.max(2, Number(cfg.stampsPerCycle || 10));
  const halfOffStep = Number(cfg.halfOffStep || 5);
  const halfOffPercent = Number(cfg.halfOffPercent || 50);
  const freeStep = Number(cfg.freeStep || 10);

  const key = getPhoneKey(phone);
  const acc = key ? findLoyaltyAccount(store, phone) : null;
  const stamps = acc ? Number(acc.stamps || 0) : 0;
  const completedCycles = acc ? Number(acc.completedCycles || 0) : 0;
  const totalStamps = acc ? Number(acc.totalStamps || stamps) : 0;

  const service = serviceId ? (store.services || []).find((s) => s.id === serviceId) : null;
  const serviceEligible = service ? service.loyaltyEligible !== false : true;

  const pendingEligibleBookings = key
    ? (store.bookings || []).filter((bk) => {
        if (bk.id === excludeBookingId) return false;
        if (bk.status !== 'confirmed' && bk.status !== 'in_progress') return false;
        if (bk.loyaltyStampAwarded) return false;
        if (getPhoneKey(bk.clientPhone) !== key) return false;
        if (bk.loyaltyEligible !== undefined) return Boolean(bk.loyaltyEligible);
        const bkSrv = (store.services || []).find((s) => s.id === bk.serviceId);
        return bkSrv ? bkSrv.loyaltyEligible !== false : true;
      })
    : [];

  const pendingRewardBooking =
    pendingEligibleBookings.find(
      (bk) => bk.loyaltyBenefit === 'free' || bk.loyaltyBenefit === 'half_off'
    ) || null;

  const baseStamps =
    includePending && serviceEligible
      ? (stamps + pendingEligibleBookings.length) % cycle
      : stamps;
  const nextStep = baseStamps + 1;

  let benefit = null;
  let benefitLabel = null;
  let discountPercent = 0;

  if (cfg.enabled && serviceEligible) {
    if (nextStep === freeStep) {
      benefit = 'free';
      benefitLabel = '10° corte · GRATIS';
      discountPercent = 100;
    } else if (nextStep === halfOffStep) {
      benefit = 'half_off';
      benefitLabel = `5° corte · ${halfOffPercent}% OFF`;
      discountPercent = halfOffPercent;
    }
  }

  let effectivePrice = service ? Number(service.price) : null;
  let cashPrice = service
    ? computeCashPrice(service.price, store.settings.cashDiscountPercent, service.cashDiscountEligible)
    : null;

  if (service && benefit === 'free') {
    effectivePrice = 0;
    cashPrice = 0;
  } else if (service && benefit === 'half_off') {
    effectivePrice = Math.round((Number(service.price) * (100 - discountPercent)) / 100);
    cashPrice = cfg.stackWithCashDiscount
      ? computeCashPrice(effectivePrice, store.settings.cashDiscountPercent, service.cashDiscountEligible)
      : effectivePrice;
  }

  return {
    enabled: Boolean(cfg.enabled),
    found: Boolean(acc),
    phoneKey: key,
    clientName: acc ? acc.clientName : '',
    stamps,
    stampsPerCycle: cycle,
    completedCycles,
    totalStamps,
    nextStep,
    serviceEligible,
    benefit,
    benefitLabel,
    discountPercent,
    effectivePrice,
    cashPrice,
    pendingEligibleCount: pendingEligibleBookings.length,
    pendingRewardCode: pendingRewardBooking ? pendingRewardBooking.code : null,
    pendingRewardLabel: pendingRewardBooking ? pendingRewardBooking.loyaltyLabel : null,
    remainingToHalfOff: baseStamps < halfOffStep - 1 ? halfOffStep - nextStep : null,
    remainingToFree: Math.max(0, freeStep - nextStep),
  };
}

export function adjustLoyaltyAccount(store, { phone, clientName = '', delta = 0, setStamps = null }) {
  const key = getPhoneKey(phone);
  if (!key) return null;
  if (!Array.isArray(store.loyaltyAccounts)) store.loyaltyAccounts = [];
  let acc = store.loyaltyAccounts.find((a) => a.phoneKey === key);
  if (!acc) {
    acc = {
      phoneKey: key,
      phoneDisplay: String(phone || '').trim().slice(0, 30),
      clientName: String(clientName || 'Cliente Dual').trim().slice(0, 80),
      stamps: 0,
      completedCycles: 0,
      totalStamps: 0,
      updatedAt: new Date().toISOString(),
    };
    store.loyaltyAccounts.push(acc);
  }
  if (clientName && String(clientName).trim()) {
    acc.clientName = String(clientName).trim().slice(0, 80);
  }
  if (phone && String(phone).trim()) {
    acc.phoneDisplay = String(phone).trim().slice(0, 30);
  }

  const cycle = Math.max(2, Number(store.settings.loyalty?.stampsPerCycle || 10));
  if (setStamps !== null && setStamps !== undefined) {
    const parsedNum = Number(setStamps);
    const clamped = Number.isFinite(parsedNum) ? Math.max(0, Math.min(cycle - 1, Math.round(parsedNum))) : 0;
    acc.stamps = clamped;
    acc.totalStamps = Math.max(acc.totalStamps || 0, acc.completedCycles * cycle + clamped);
  } else if (delta > 0) {
    const steps = Math.min(100, Math.round(delta));
    for (let i = 0; i < steps; i++) {
      acc.stamps += 1;
      acc.totalStamps = (acc.totalStamps || 0) + 1;
      if (acc.stamps >= cycle) {
        acc.stamps = 0;
        acc.completedCycles = (acc.completedCycles || 0) + 1;
      }
    }
  } else if (delta < 0) {
    acc.stamps = Math.max(0, acc.stamps + Math.round(delta));
    acc.totalStamps = Math.max(0, (acc.totalStamps || 0) + Math.round(delta));
  }
  acc.updatedAt = new Date().toISOString();
  return acc;
}

export function migrateStore(store, freshSeedFn) {
  let mutated = false;
  let cachedSeed = null;
  const getSeed = () => {
    if (!cachedSeed) cachedSeed = freshSeedFn();
    return cachedSeed;
  };

  if ((store.version || 1) < 2) {
    if (store.settings && store.settings.slotIntervalMinutes === 15) {
      store.settings.slotIntervalMinutes = 30;
    }
    store.version = 2;
    mutated = true;
  }

  if ((store.version || 1) < 3) {
    const seed = getSeed();
    if (!store.settings.notifications) {
      store.settings.notifications = seed.settings.notifications;
    }
    if (!Array.isArray(store.notifications)) {
      store.notifications = seed.notifications;
    }
    store.version = 3;
    mutated = true;
  }

  if ((store.version || 1) < 4) {
    const seed = getSeed();
    if (!store.settings.loyalty) {
      store.settings.loyalty = seed.settings.loyalty;
    }
    if (!Array.isArray(store.loyaltyAccounts)) {
      store.loyaltyAccounts = seed.loyaltyAccounts;
    }
    for (const srv of store.services || []) {
      if (srv.loyaltyEligible === undefined) {
        srv.loyaltyEligible = srv.id !== 'srv-barba';
      }
    }
    for (const bk of store.bookings || []) {
      if (bk.code === 'DUAL-6342' && !bk.loyaltyBenefit) {
        Object.assign(bk, {
          cashPrice: 10500,
          effectivePrice: 10500,
          loyaltyEligible: true,
          loyaltyStep: 5,
          loyaltyBenefit: 'half_off',
          loyaltyLabel: '5° corte · 50% OFF',
          loyaltyStampAwarded: false,
        });
      }
      if (bk.code === 'DUAL-8045' && !bk.loyaltyBenefit) {
        Object.assign(bk, {
          cashPrice: 0,
          effectivePrice: 0,
          loyaltyEligible: true,
          loyaltyStep: 10,
          loyaltyBenefit: 'free',
          loyaltyLabel: '10° corte · GRATIS',
          loyaltyStampAwarded: false,
        });
      }
    }
    store.version = 4;
    mutated = true;
  }

  if ((store.version || 1) < 5) {
    const seed = getSeed();
    if (store.settings) {
      if (
        !store.settings.aboutText ||
        store.settings.aboutText.includes('En Dual Barber combinamos')
      ) {
        store.settings.aboutText = seed.settings.aboutText;
      }
      if (!store.settings.teamText) {
        store.settings.teamText = seed.settings.teamText;
      }
      store.settings.tagline = seed.settings.tagline;
      store.settings.heroHeadline = seed.settings.heroHeadline;
      if (
        store.settings.notifications &&
        (!store.settings.notifications.publicSiteUrl ||
          store.settings.notifications.publicSiteUrl.endsWith('/Dual-barber'))
      ) {
        store.settings.notifications.publicSiteUrl = seed.settings.notifications.publicSiteUrl;
      }
    }
    const seedServicesById = Object.fromEntries((seed.services || []).map((s) => [s.id, s]));
    for (const srv of store.services || []) {
      const fresh = seedServicesById[srv.id];
      if (fresh) {
        srv.description = fresh.description;
        srv.includes = fresh.includes;
      }
    }
    for (const barber of store.barbers || []) {
      if (barber.role === 'Co-fundador & Master Barber') {
        barber.role = 'Barbero · Co-fundador';
      }
    }
    store.version = 5;
    mutated = true;
  }

  if ((store.version || 1) < 6) {
    const seed = getSeed();
    for (const srv of store.services || []) {
      if (srv.image === 'assets/work-fade-1.png') srv.image = 'assets/work-fade-1.jpg';
      if (srv.image === 'assets/work-fade-2.png') srv.image = 'assets/work-fade-2.jpg';
    }
    if (store.settings?.notifications) {
      const url = String(store.settings.notifications.publicSiteUrl || '').replace(/\/+$/, '');
      if (!url || url.endsWith('/Dual-barber')) {
        store.settings.notifications.publicSiteUrl = DEFAULT_PUBLIC_SITE_URL;
      }
    }
    if (Array.isArray(store.loyaltyAccounts)) {
      const hasMatias = store.loyaltyAccounts.some((a) => a.phoneKey === '51112233');
      const matiasSeed = (seed.loyaltyAccounts || []).find((a) => a.phoneKey === '51112233');
      if (!hasMatias && matiasSeed) {
        store.loyaltyAccounts.push(matiasSeed);
      }
    }
    for (const bk of store.bookings || []) {
      if (bk.status === 'completed' && bk.loyaltyStampAwarded === undefined) {
        const srv = (store.services || []).find((s) => s.id === bk.serviceId);
        const eligible = srv ? srv.loyaltyEligible !== false : true;
        bk.loyaltyEligible = eligible;
        bk.effectivePrice = bk.finalAmount ?? bk.price;
        if (eligible) bk.loyaltyStampAwarded = true;
      }
    }
    store.version = 6;
    mutated = true;
  }

  return mutated;
}
