import {
  DEFAULT_PUBLIC_SITE_URL,
  addDays,
  adjustLoyaltyAccount,
  computeOpenStatus,
  generateBookingCode,
  getAppointmentUtcMs,
  getAvailability,
  getBuenosAiresNow,
  getDayOfWeek,
  getLoyaltyStatus,
  isBarberSlotFree,
  migrateStore,
  pickBestBarberForSlot,
} from './domain.mjs';
import { formatARS, formatDateLong } from './utils.js';

/**
 * Motor local de respaldo (localStorage) con la misma lógica de dominio
 * que el servidor Node.js, para que la demo funcione 100% incluso en hosting
 * estático (GitHub Pages / Netlify) sin backend activo.
 */

const STORAGE_KEY = 'dual_barber_store_v1';

function getNextOpenDates(count = 4) {
  const today = getBuenosAiresNow().dateStr;
  const dates = [];
  let offset = 0;
  while (dates.length < count && offset < 21) {
    const dt = addDays(today, offset);
    const dow = getDayOfWeek(dt);
    if (dow >= 2 && dow <= 6) dates.push(dt);
    offset++;
  }
  return dates;
}

export function createClientSeed() {
  const openDates = getNextOpenDates(4);
  const d0 = openDates[0] || getBuenosAiresNow().dateStr;
  const d1 = openDates[1] || addDays(d0, 1);
  const d2 = openDates[2] || addDays(d0, 2);

  return {
    version: 6,
    settings: {
      brandName: 'Dual Barber',
      tagline: 'Corte y barba en Villa Urquiza',
      heroHeadline: 'Corte y barba en Villa Urquiza',
      aboutText:
        'Somos Agus y Lucho. En Dual Barber te asesoramos según tu estilo, nos tomamos el tiempo para cada detalle y hacemos que el rato en la silla se disfrute. Salís bien, te sentís mejor.',
      teamText:
        'Agus y Lucho trabajan codo a codo desde hace años. Ya sea que vengas con una idea clara o no sepas bien qué hacerte, te asesoramos para que encuentres el corte que mejor te queda.',
      address: 'Av. Olazábal 4235',
      addressReference: 'Entre Mariano Acha y Donado · Villa Urquiza, CABA',
      postalCode: 'C1430BQI',
      city: 'Buenos Aires, Argentina',
      whatsappPrimary: '5491178235895',
      whatsappPrimaryDisplay: '+54 11 7823-5895',
      whatsappSecondary: '5491122969897',
      whatsappSecondaryDisplay: '+54 11 2296-9897',
      instagramHandle: '@dual.barberia',
      instagramUrl: 'https://www.instagram.com/dual.barberia/',
      googleMapsUrl: 'https://maps.app.goo.gl/bdrQ5wWH8kNAD1Nz5?g_st=ic',
      googleMapsEmbedQuery: 'Dual Barber - Barberia, Av. Olazábal 4235, C1430BQI Buenos Aires',
      googleRating: 5.0,
      googleReviewCount: 81,
      googleLastSync: getBuenosAiresNow().dateStr,
      googlePlaceId: '',
      cashDiscountPercent: 10,
      minNoticeMinutes: 60,
      cancelNoticeMinutes: 60,
      maxModifications: 4,
      slotIntervalMinutes: 30,
      bookingHorizonDays: 21,
      adminPin: '2026',
      notifications: {
        emailEnabled: true,
        whatsappEnabled: true,
        sendConfirmation: true,
        sendReminder: true,
        reminderHoursBefore: 2,
        publicSiteUrl: DEFAULT_PUBLIC_SITE_URL,
      },
      loyalty: {
        enabled: true,
        stampsPerCycle: 10,
        halfOffStep: 5,
        halfOffPercent: 50,
        freeStep: 10,
        stackWithCashDiscount: false,
      },
      hours: {
        0: { label: 'Domingo', open: false, start: '11:00', end: '20:00' },
        1: { label: 'Lunes', open: false, start: '11:00', end: '20:00' },
        2: { label: 'Martes', open: true, start: '11:00', end: '20:00' },
        3: { label: 'Miércoles', open: true, start: '11:00', end: '20:00' },
        4: { label: 'Jueves', open: true, start: '11:00', end: '20:00' },
        5: { label: 'Viernes', open: true, start: '11:00', end: '20:00' },
        6: { label: 'Sábado', open: true, start: '11:00', end: '20:00' },
      },
    },
    services: [
      {
        id: 'srv-corte',
        name: 'Corte de Cabello',
        durationMinutes: 30,
        price: 18000,
        cashDiscountEligible: true,
        loyaltyEligible: true,
        badge: 'Más elegido',
        description:
          'Corte pensado para tu estilo y tipo de pelo, con degradado prolijo y terminación a navaja.',
        includes: ['Asesoramiento', 'Tijera y máquina', 'Terminación y peinado'],
        image: 'assets/work-fade-1.jpg',
        active: true,
        order: 1,
      },
      {
        id: 'srv-corte-barba',
        name: 'Corte y Barba',
        durationMinutes: 30,
        price: 21000,
        cashDiscountEligible: true,
        loyaltyEligible: true,
        badge: 'Combo completo',
        description:
          'El combo clásico: corte a medida más rebaje, perfilado y definición de barba bien prolija.',
        includes: ['Corte completo', 'Rebaje y perfilado', 'Definición a navaja'],
        image: 'assets/work-fade-2.jpg',
        active: true,
        order: 2,
      },
      {
        id: 'srv-barba',
        name: 'Barba',
        durationMinutes: 15,
        price: 14000,
        cashDiscountEligible: true,
        loyaltyEligible: false,
        badge: 'Express',
        description:
          'Mantenimiento, rebaje parejo y líneas bien definidas para que la barba quede impecable.',
        includes: ['Diseño según tu rostro', 'Perfilado de mejillas y cuello', 'Terminación a navaja'],
        image: 'assets/beard-detail.jpg',
        active: true,
        order: 3,
      },
    ],
    barbers: [
      {
        id: 'barber-agustin',
        name: 'Agustín Placente',
        nickname: 'Agus',
        role: 'Barbero · Co-fundador',
        specialty: 'Fades precisos, cortes clásicos y asesoramiento personalizado.',
        rating: 5.0,
        reviewCount: 42,
        workDays: [2, 3, 4, 5, 6],
        startTime: '11:00',
        endTime: '20:00',
        photo: 'assets/barber-agustin.jpg',
        active: true,
      },
      {
        id: 'barber-luciano',
        name: 'Luciano Bersaggi',
        nickname: 'Lucho',
        role: 'Barbero · Co-fundador',
        specialty: 'Degradados modernos, texturas urbanas y perfilado de barba.',
        rating: 5.0,
        reviewCount: 39,
        workDays: [2, 3, 4, 5, 6],
        startTime: '11:00',
        endTime: '20:00',
        photo: 'assets/barber-luciano.jpg',
        active: true,
      },
    ],
    reviews: [
      {
        id: 'rev-1',
        author: 'Facundo M.',
        rating: 5,
        source: 'Google Maps',
        service: 'Corte y Barba',
        date: '2026-10-12',
        text: 'Agus y Lucho son unos fenómenos. Los conozco desde la barbería anterior y los seguiré a donde vayan porque son muy buenos en su trabajo y sobre todo buena gente. ¡Recomiendo siempre!',
        featured: true,
      },
      {
        id: 'rev-2',
        author: 'Rubén G.',
        rating: 5,
        source: 'Google Maps',
        service: 'Corte y Barba',
        date: '2026-10-19',
        text: 'La verdad, son unos genios. Ambos te brindan el mismo nivel de servicio, charlan de lo que sea y lo mejor es que te asesoran con todo. ¡Gracias Agus y Lucho!',
        featured: true,
      },
      {
        id: 'rev-3',
        author: 'Adrián S.',
        rating: 5,
        source: 'Google Maps',
        service: 'Corte de Cabello',
        date: '2026-11-11',
        text: 'Excelente los chicos, el trato, la dedicación y el profesionalismo, altamente destacables. ¡Súper recomendables!',
        featured: true,
      },
      {
        id: 'rev-4',
        author: 'Dante R.',
        rating: 5,
        source: 'Google Maps',
        service: 'Corte de Cabello',
        date: '2026-11-14',
        text: 'Muy buen corte de pelo, muy buena onda los chicos y la música de 10.',
        featured: true,
      },
      {
        id: 'rev-5',
        author: 'Martín C.',
        rating: 5,
        source: 'Google Maps',
        service: 'Corte de Cabello',
        date: '2026-11-05',
        text: '¡Excelente! Unos genios Agus y Lucho, 100% recomendables.',
        featured: true,
      },
      {
        id: 'rev-6',
        author: 'Tiziano P.',
        rating: 5,
        source: 'Google Maps',
        service: 'Corte de Cabello',
        date: '2026-11-14',
        text: '¡Unos genios! Excelente atención y trato desde que entrás hasta que salís.',
        featured: true,
      },
    ],
    blocks: [
      {
        id: 'blk-demo-1',
        barberId: 'barber-agustin',
        date: d1,
        startTime: '14:00',
        endTime: '14:30',
        reason: 'Almuerzo',
      },
    ],
    bookings: [
      {
        id: 'bk-101',
        code: 'DUAL-4821',
        serviceId: 'srv-corte-barba',
        serviceName: 'Corte y Barba',
        durationMinutes: 30,
        price: 21000,
        cashPrice: 18900,
        effectivePrice: 18900,
        loyaltyEligible: true,
        loyaltyStampAwarded: true,
        barberId: 'barber-agustin',
        barberName: 'Agustín Placente',
        date: d0,
        time: '11:30',
        clientName: 'Tomás Ferreyra',
        clientPhone: '1165428910',
        clientEmail: 'tomas.f@gmail.com',
        notes: 'Mid fade natural y perfilado de barba',
        status: 'completed',
        paymentMethod: 'efectivo',
        finalAmount: 18900,
        modificationsCount: 0,
        source: 'web',
        createdAt: new Date(Date.now() - 86400000 * 2).toISOString(),
      },
      {
        id: 'bk-103',
        code: 'DUAL-6342',
        serviceId: 'srv-corte-barba',
        serviceName: 'Corte y Barba',
        durationMinutes: 30,
        price: 21000,
        cashPrice: 10500,
        effectivePrice: 10500,
        loyaltyEligible: true,
        loyaltyStep: 5,
        loyaltyBenefit: 'half_off',
        loyaltyLabel: '5° corte · 50% OFF',
        loyaltyStampAwarded: false,
        barberId: 'barber-agustin',
        barberName: 'Agustín Placente',
        date: d0,
        time: '15:30',
        clientName: 'Santiago Morales',
        clientPhone: '1149087712',
        clientEmail: 'santi.morales@hotmail.com',
        notes: '',
        status: 'confirmed',
        paymentMethod: null,
        finalAmount: null,
        modificationsCount: 0,
        source: 'web',
        createdAt: new Date(Date.now() - 86400000).toISOString(),
      },
      {
        id: 'bk-105',
        code: 'DUAL-8045',
        serviceId: 'srv-corte',
        serviceName: 'Corte de Cabello',
        durationMinutes: 30,
        price: 18000,
        cashPrice: 0,
        effectivePrice: 0,
        loyaltyEligible: true,
        loyaltyStep: 10,
        loyaltyBenefit: 'free',
        loyaltyLabel: '10° corte · GRATIS',
        loyaltyStampAwarded: false,
        barberId: 'barber-luciano',
        barberName: 'Luciano Bersaggi',
        date: d1,
        time: '12:30',
        clientName: 'Federico Benítez',
        clientPhone: '1160214488',
        clientEmail: 'fede.benitez@gmail.com',
        notes: '',
        status: 'confirmed',
        paymentMethod: null,
        finalAmount: null,
        modificationsCount: 0,
        source: 'web',
        createdAt: new Date(Date.now() - 21600000).toISOString(),
      },
      {
        id: 'bk-106',
        code: 'DUAL-9104',
        serviceId: 'srv-corte-barba',
        serviceName: 'Corte y Barba',
        durationMinutes: 30,
        price: 21000,
        cashPrice: 18900,
        effectivePrice: 21000,
        loyaltyEligible: true,
        loyaltyStep: 1,
        loyaltyBenefit: null,
        loyaltyLabel: null,
        loyaltyStampAwarded: false,
        barberId: 'barber-agustin',
        barberName: 'Agustín Placente',
        date: d2,
        time: '17:00',
        clientName: 'Lucas Giménez',
        clientPhone: '1152346677',
        clientEmail: 'lucas.gimenez@gmail.com',
        notes: '',
        status: 'confirmed',
        paymentMethod: null,
        finalAmount: null,
        modificationsCount: 0,
        source: 'manual',
        createdAt: new Date(Date.now() - 10800000).toISOString(),
      },
    ],
    loyaltyAccounts: [
      {
        phoneKey: '49087712',
        phoneDisplay: '1149087712',
        clientName: 'Santiago Morales',
        stamps: 4,
        completedCycles: 0,
        totalStamps: 4,
        updatedAt: new Date(Date.now() - 86400000 * 5).toISOString(),
      },
      {
        phoneKey: '51112233',
        phoneDisplay: '1151112233',
        clientName: 'Matías López',
        stamps: 4,
        completedCycles: 0,
        totalStamps: 4,
        updatedAt: new Date(Date.now() - 86400000 * 4).toISOString(),
      },
      {
        phoneKey: '60214488',
        phoneDisplay: '1160214488',
        clientName: 'Federico Benítez',
        stamps: 9,
        completedCycles: 0,
        totalStamps: 9,
        updatedAt: new Date(Date.now() - 86400000 * 7).toISOString(),
      },
      {
        phoneKey: '65428910',
        phoneDisplay: '1165428910',
        clientName: 'Tomás Ferreyra',
        stamps: 7,
        completedCycles: 0,
        totalStamps: 7,
        updatedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
      },
      {
        phoneKey: '58903321',
        phoneDisplay: '1158903321',
        clientName: 'Nicolás Aguirre',
        stamps: 2,
        completedCycles: 1,
        totalStamps: 12,
        updatedAt: new Date(Date.now() - 86400000 * 2).toISOString(),
      },
    ],
    notifications: [
      {
        id: 'ntf-demo-1',
        bookingId: 'bk-103',
        bookingCode: 'DUAL-6342',
        clientName: 'Santiago Morales',
        channel: 'whatsapp',
        event: 'confirmation',
        recipient: '1149087712',
        subject: 'WhatsApp · Confirmación DUAL-6342',
        previewText: `Hola Santiago Morales. Tu turno en *DUAL BARBER* quedó confirmado.\n• Código: *DUAL-6342*\n• Servicio: Corte y Barba (30 min)\n• Barbero: *Agustín Placente*\n• Fecha y hora: *${formatDateLong(d0)} · 15:30 hs*\n• Dirección: Av. Olazábal 4235 (Villa Urquiza)\n• Valor en local: $10.500 (5° corte · 50% OFF Tarjeta Dual)\nTarjeta Dual: este es tu 5° corte con 50% OFF.\n\nTe enviaremos un recordatorio automático 2 horas antes.`,
        status: 'simulated',
        provider: 'meta_whatsapp_preview',
        createdAt: new Date(Date.now() - 3600000 * 5).toISOString(),
      },
      {
        id: 'ntf-demo-2',
        bookingId: 'bk-103',
        bookingCode: 'DUAL-6342',
        clientName: 'Santiago Morales',
        channel: 'email',
        event: 'confirmation',
        recipient: 'santi.morales@hotmail.com',
        subject: 'Turno confirmado en Dual Barber · 15:30 hs (DUAL-6342)',
        previewText:
          'Confirmación automática enviada desde Dual Barber con código DUAL-6342, beneficio Tarjeta Dual (5° corte · 50% OFF), botón de Google Calendar y enlace directo para reprogramar o cancelar.',
        status: 'simulated',
        provider: 'resend_preview',
        createdAt: new Date(Date.now() - 3600000 * 5).toISOString(),
      },
      {
        id: 'ntf-demo-3',
        bookingId: 'bk-101',
        bookingCode: 'DUAL-4821',
        clientName: 'Tomás Ferreyra',
        channel: 'whatsapp',
        event: 'reminder',
        recipient: '1165428910',
        subject: 'WhatsApp · Recordatorio 2 hs antes (DUAL-4821)',
        previewText:
          'Hola Tomás Ferreyra. Te recordamos tu turno en *DUAL BARBER* hoy a las *11:30 hs* con *Agustín Placente* (Corte y Barba). Dirección: Av. Olazábal 4235.',
        status: 'simulated',
        provider: 'meta_whatsapp_preview',
        createdAt: new Date(Date.now() - 3600000 * 3).toISOString(),
      },
    ],
  };
}

export function loadLocalStore() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (migrateStore(parsed, createClientSeed)) {
        saveLocalStore(parsed);
      }
      return parsed;
    }
  } catch {
    // ignore corrupt demo localStorage
  }
  const seed = createClientSeed();
  saveLocalStore(seed);
  return seed;
}

export function saveLocalStore(store) {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
}

export function localComputeOpenStatus(settings) {
  return computeOpenStatus(settings);
}

export function localIsBarberFree(store, barber, date, startMin, duration, excludeId = null) {
  return isBarberSlotFree(store, barber, date, startMin, duration, excludeId);
}

export function localGetAvailability(store, options) {
  return getAvailability(store, options);
}

export function localGetLoyaltyStatus(store, phone, serviceId = null, options = {}) {
  return getLoyaltyStatus(store, phone, serviceId, options);
}

export function localAdjustLoyalty(store, payload) {
  const acc = adjustLoyaltyAccount(store, payload);
  if (!acc) throw new Error('Ingresá un WhatsApp válido (mínimo 7 dígitos).');
  saveLocalStore(store);
  return acc;
}

export function localCreateBooking(store, payload, isManual = false) {
  const service = store.services.find((s) => s.id === payload.serviceId && (isManual || s.active));
  if (!service) throw new Error('Servicio inválido.');
  const avail = getAvailability(store, {
    date: payload.date,
    serviceId: payload.serviceId,
    barberId: payload.barberId || 'any',
    bypassNotice: isManual,
  });
  if (avail.error) throw new Error(avail.error);
  const match = (avail.slots || []).find((s) => s.time === payload.time);
  if (!match) throw new Error(avail.reason || 'Horario no disponible.');

  const barberId = pickBestBarberForSlot(store, match.availableBarberIds, payload.date);
  const barber = store.barbers.find((b) => b.id === barberId);
  const cleanPhone = String(payload.clientPhone || '').trim().slice(0, 30);
  const loyaltyInfo = getLoyaltyStatus(store, cleanPhone, service.id, { includePending: true });

  const booking = {
    id: `bk-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    code: generateBookingCode(store),
    serviceId: service.id,
    serviceName: service.name,
    durationMinutes: Number(service.durationMinutes),
    price: Number(service.price),
    cashPrice: loyaltyInfo.cashPrice,
    effectivePrice: loyaltyInfo.effectivePrice,
    loyaltyEligible: loyaltyInfo.serviceEligible && loyaltyInfo.enabled,
    loyaltyStep: loyaltyInfo.serviceEligible && loyaltyInfo.enabled ? loyaltyInfo.nextStep : null,
    loyaltyBenefit: loyaltyInfo.benefit,
    loyaltyLabel: loyaltyInfo.benefitLabel,
    loyaltyStampAwarded: false,
    barberId: barber.id,
    barberName: barber.name,
    date: payload.date,
    time: payload.time,
    clientName: String(payload.clientName || '').trim().slice(0, 80),
    clientPhone: cleanPhone,
    clientEmail: String(payload.clientEmail || '').trim().slice(0, 120),
    notes: String(payload.notes || '').trim().slice(0, 240),
    status: 'confirmed',
    paymentMethod: null,
    finalAmount: null,
    modificationsCount: 0,
    source: isManual ? 'manual' : 'web',
    createdAt: new Date().toISOString(),
  };
  store.bookings.push(booking);
  saveLocalStore(store);
  return booking;
}

export function localRecordNotifications(store, booking, event = 'confirmation') {
  const cfg = store.settings.notifications || {
    emailEnabled: true,
    whatsappEnabled: true,
    sendConfirmation: true,
    sendReminder: true,
    reminderHoursBefore: 2,
    publicSiteUrl: DEFAULT_PUBLIC_SITE_URL,
  };
  if (event === 'confirmation' && !cfg.sendConfirmation) return [];
  if (event === 'reminder' && !cfg.sendReminder) return [];
  if (!Array.isArray(store.notifications)) store.notifications = [];

  const dateLong = formatDateLong(booking.date);
  const discount = Number(store.settings.cashDiscountPercent || 10);
  const hoursBefore = Number(cfg.reminderHoursBefore || 2);
  const base = (cfg.publicSiteUrl || window.location.origin || DEFAULT_PUBLIC_SITE_URL).replace(/\/+$/, '');
  const manageUrl = `${base}/?turno=${encodeURIComponent(booking.code)}`;

  const priceText =
    booking.loyaltyBenefit === 'free'
      ? '$0 (10° corte GRATIS · Tarjeta Dual)'
      : booking.loyaltyBenefit === 'half_off'
      ? `${formatARS(booking.effectivePrice ?? Math.round(booking.price * 0.5))} (5° corte · 50% OFF Tarjeta Dual)`
      : `${formatARS(booking.price)} (${formatARS(booking.cashPrice)} en efectivo · ${discount}% OFF)`;

  const loyaltyLine = !booking.loyaltyEligible
    ? ''
    : booking.loyaltyBenefit === 'free'
    ? 'Tarjeta Dual: este es tu 10° corte y es GRATIS ($0).\n'
    : booking.loyaltyBenefit === 'half_off'
    ? `Tarjeta Dual: este es tu 5° corte con 50% OFF.\n`
    : booking.loyaltyStep
    ? `Tarjeta Dual: con esta visita sumás tu sello ${booking.loyaltyStep} de 10.\n`
    : '';

  let subject = `Turno confirmado en Dual Barber · ${dateLong} ${booking.time} hs (${booking.code})`;
  let previewText =
    `Hola ${booking.clientName}. Tu turno en *DUAL BARBER* quedó confirmado.\n` +
    `• Código: *${booking.code}*\n` +
    `• Servicio: ${booking.serviceName} (${booking.durationMinutes} min)\n` +
    `• Barbero: *${booking.barberName}*\n` +
    `• Fecha y hora: *${dateLong} · ${booking.time} hs*\n` +
    `• Dirección: ${store.settings.address} (Villa Urquiza)\n` +
    `• Valor en local: ${priceText}\n` +
    loyaltyLine +
    `\nTe enviaremos un recordatorio automático ${hoursBefore} ${hoursBefore === 1 ? 'hora' : 'horas'} antes.\n` +
    `Reprogramar o cancelar: ${manageUrl}`;

  if (event === 'reminder') {
    subject = `Recordatorio: tu turno en Dual Barber es hoy a las ${booking.time} hs (${booking.code})`;
    previewText =
      `Hola ${booking.clientName}. Te recordamos tu turno en *DUAL BARBER*:\n` +
      `• Día y hora: *${dateLong} · ${booking.time} hs*\n` +
      `• Servicio: ${booking.serviceName} con *${booking.barberName}*\n` +
      `• Dirección: ${store.settings.address} (Villa Urquiza)\n` +
      `• Valor: ${priceText}\n` +
      loyaltyLine +
      `\nModificar o cancelar hasta ${store.settings.cancelNoticeMinutes} min antes: ${manageUrl}`;
  } else if (event === 'rescheduled') {
    subject = `Turno reprogramado · ${dateLong} ${booking.time} hs (${booking.code})`;
    previewText = `Hola ${booking.clientName}. Actualizamos tu turno *${booking.code}* en *DUAL BARBER* para el *${dateLong} · ${booking.time} hs* con ${booking.barberName}.`;
  } else if (event === 'cancelled') {
    subject = `Turno cancelado · Dual Barber (${booking.code})`;
    previewText = `Hola ${booking.clientName}, confirmamos la cancelación de tu turno *${booking.code}* (${dateLong} ${booking.time} hs) en *DUAL BARBER*.`;
  }

  const created = [];
  if (cfg.emailEnabled && booking.clientEmail) {
    const log = {
      id: `ntf-${Date.now()}-em-${Math.floor(Math.random() * 1000)}`,
      bookingId: booking.id,
      bookingCode: booking.code,
      clientName: booking.clientName,
      channel: 'email',
      event,
      recipient: booking.clientEmail,
      subject,
      previewText,
      status: 'simulated',
      provider: 'resend_preview',
      createdAt: new Date().toISOString(),
    };
    store.notifications.unshift(log);
    created.push(log);
  }

  if (cfg.whatsappEnabled && booking.clientPhone) {
    const log = {
      id: `ntf-${Date.now()}-wa-${Math.floor(Math.random() * 1000)}`,
      bookingId: booking.id,
      bookingCode: booking.code,
      clientName: booking.clientName,
      channel: 'whatsapp',
      event,
      recipient: booking.clientPhone,
      subject: `WhatsApp · ${event === 'reminder' ? 'Recordatorio' : 'Aviso'} ${booking.code}`,
      previewText,
      status: 'simulated',
      provider: 'meta_whatsapp_preview',
      createdAt: new Date().toISOString(),
    };
    store.notifications.unshift(log);
    created.push(log);
  }

  if (store.notifications.length > 200) {
    store.notifications = store.notifications.slice(0, 200);
  }

  if (created.some((l) => l.status === 'sent' || l.status === 'simulated')) {
    if (event === 'confirmation') booking.confirmationSentAt = new Date().toISOString();
    if (event === 'reminder') booking.reminderSentAt = new Date().toISOString();
  }
  saveLocalStore(store);
  return created;
}

export function localRunReminderSweep(store) {
  const cfg = store.settings.notifications || {};
  if (!cfg.sendReminder) return { checked: 0, sentBookings: 0, logs: [] };
  const hoursBefore = Math.max(1, Number(cfg.reminderHoursBefore || 2));
  const windowMs = hoursBefore * 60 * 60 * 1000;
  const nowMs = Date.now();
  let sentBookings = 0;
  const logs = [];

  for (const bk of store.bookings) {
    if (bk.status !== 'confirmed' || bk.reminderSentAt) continue;
    const apptMs = getAppointmentUtcMs(bk.date, bk.time);
    const diff = apptMs - nowMs;
    if (diff > 10 * 60 * 1000 && diff <= windowMs) {
      logs.push(...localRecordNotifications(store, bk, 'reminder'));
      sentBookings++;
    }
  }
  return {
    checked: store.bookings.filter((b) => b.status === 'confirmed').length,
    sentBookings,
    logs,
  };
}
