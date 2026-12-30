import {
  cancelBooking,
  createBooking,
  getAvailability,
  getLoyaltyStatus,
  getPublicBootstrap,
  lookupBookings,
  rescheduleBooking,
} from './api.js';
import {
  GOOGLE_G_SVG,
  ICONS,
  addDays,
  buildGoogleCalendarUrl,
  buildWhatsAppUrl,
  calcCashPrice,
  downloadICS,
  esc,
  formatARS,
  formatDateLong,
  formatDateShort,
  getBuenosAiresNow,
  getDateChipParts,
  showToast,
  statusLabel,
} from './utils.js';

const state = {
  settings: null,
  services: [],
  barbers: [],
  reviews: [],
  openStatus: null,
  step: 1,
  selectedServiceId: null,
  selectedBarberId: 'any',
  selectedDate: null,
  selectedTime: null,
  availability: null,
  loadingSlots: false,
  liveLoyalty: null,
  lookupLoyalty: null,
  confirmedBooking: null,
  confirmedManageToken: '',
  lastNotifications: [],
  lookupManageToken: '',
  lookupLast4: '',
  pendingCancelCode: null,
  reschedulingCode: null,
  rescheduleDate: null,
  rescheduleTime: null,
  rescheduleSlots: [],
};

let slotsSeq = 0;

const DAY_NAMES_SHORT = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
const DAY_NAMES_PLURAL = ['domingos', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábados'];

function formatWorkDaysShort(workDays) {
  const sorted = [...(workDays || [])].sort((a, b) => ((a + 6) % 7) - ((b + 6) % 7));
  if (sorted.length === 0) return 'Consultar días';
  if (sorted.length === 5 && sorted.join(',') === '2,3,4,5,6') return 'Mar a Sáb';
  return sorted.map((d) => DAY_NAMES_SHORT[d]).join(', ');
}

function formatOpenDaysShort(hours) {
  const openDays = [1, 2, 3, 4, 5, 6, 0].filter((d) => hours?.[String(d)]?.open);
  return formatWorkDaysShort(openDays);
}

function formatClosedDaysNote(hours) {
  const closed = [1, 2, 3, 4, 5, 6, 0].filter((d) => !hours?.[String(d)]?.open);
  if (closed.length === 0) return 'Abrimos todos los días';
  const names = closed.map((d) => DAY_NAMES_PLURAL[d]);
  if (names.length === 1) return `Los ${names[0]} cerramos`;
  const last = names.pop();
  const joined = `${names.join(', ')} y ${last}`;
  return `${joined.charAt(0).toUpperCase()}${joined.slice(1)} cerramos`;
}

// ==========================================
// INICIALIZACIÓN
// ==========================================
async function init() {
  setupHeaderAndMenu();
  setupMyBookingsModal();

  try {
    const data = await getPublicBootstrap();
    state.settings = data.settings;
    state.services = data.services || [];
    state.barbers = data.barbers || [];
    state.reviews = data.reviews || [];
    state.openStatus = data.openStatus;

    if (state.services.length > 0) {
      state.selectedServiceId = state.services[0].id;
    }

    // Elegir primer día abierto disponible
    state.selectedDate = findFirstOpenDate();

    renderHeroAndBrand();
    renderServices();
    setupLoyaltyShowcase();
    renderTeam();
    renderGoogleReviews();
    renderLocationAndHours();
    renderBookingStep();
    updateSummary();

    // Si el cliente entra desde el link del mail o WhatsApp (?turno=DUAL-XXXXXX&k=TOKEN), abrir Mis Turnos
    const params = new URLSearchParams(window.location.search);
    const urlCode = params.get('turno');
    const urlToken = params.get('k') || '';
    if (urlCode) {
      openMyBookingsModal(urlCode, urlToken);
    }
  } catch (err) {
    console.error(err);
    showToast('No pudimos cargar los datos de la barbería. Intentá recargar.', 'error');
  }
}

function renderLoyaltyCardMarkup(loyalty, { compact = false, isSample = false } = {}) {
  const stamps = Number(loyalty?.stamps || 0);
  const nextStep = stamps + 1;
  const cycles = Number(loyalty?.completedCycles || 0);
  const holder = isSample
    ? 'Así se ve tu tarjeta · Probá con tu WhatsApp'
    : loyalty?.clientName
    ? `${loyalty.clientName}${cycles > 0 ? ` · ${cycles} ${cycles === 1 ? 'ciclo' : 'ciclos'}` : ''}`
    : 'Tarjeta nueva · Lista para arrancar';

  let footText = 'Cada Corte o Corte y Barba suma 1 sello cuando venís al local.';
  if (!isSample) {
    if (nextStep === 5) {
      footText = 'Tu próximo corte tiene 50% OFF';
    } else if (nextStep === 10) {
      footText = 'Tu próximo corte es GRATIS ($0)';
    } else if (stamps < 4) {
      const falta = 5 - nextStep;
      footText = `Te ${falta === 1 ? 'falta 1 corte' : `faltan ${falta} cortes`} para el 50% OFF.`;
    } else {
      const falta = 10 - nextStep;
      footText = `Te ${falta === 1 ? 'falta 1 corte' : `faltan ${falta} cortes`} para tu corte gratis.`;
    }
  }

  const slotsHtml = Array.from({ length: 10 }, (_, idx) => {
    const n = idx + 1;
    const filled = n <= stamps;
    const isHalf = n === 5;
    const isFree = n === 10;
    const isNextReward = !isSample && n === nextStep && (isHalf || isFree);
    const cls = [
      'stamp-slot',
      filled ? 'is-filled' : '',
      !filled && (isHalf || isFree) ? 'is-milestone' : '',
      isNextReward ? 'is-next-reward' : '',
    ]
      .filter(Boolean)
      .join(' ');
    const tag = isHalf ? '50%' : isFree ? 'GRATIS' : '';
    return `
      <div class="${cls}" title="${isHalf ? '5° corte: 50% OFF' : isFree ? '10° corte: GRATIS' : `Corte ${n}`}">
        <span class="stamp-slot__num tabular-nums">${filled ? ICONS.check(15) : n}</span>
        ${tag ? `<span class="stamp-slot__tag">${tag}</span>` : ''}
      </div>
    `;
  }).join('');

  return `
    <div class="loyalty-card ${compact ? 'loyalty-card--compact' : ''}">
      <div class="loyalty-card__top">
        <div>
          <div class="dual-logo" style="transform: scale(0.86); transform-origin: left top">
            <span class="dual-logo__main">DUAL</span>
            <span class="dual-logo__rule" aria-hidden="true"></span>
            <span class="dual-logo__sub">BARBER</span>
          </div>
          <div class="loyalty-card__holder">${esc(holder)}</div>
        </div>
        <div class="loyalty-card__counter">
          <div class="loyalty-card__count-num tabular-nums">${stamps} / 10</div>
          <div class="loyalty-card__count-label">Sellos</div>
        </div>
      </div>

      <div class="stamp-grid">${slotsHtml}</div>

      <div class="loyalty-card__foot">
        <span>${esc(footText)}</span>
      </div>
    </div>
  `;
}

function setupLoyaltyShowcase() {
  const preview = document.getElementById('loyalty-card-preview');
  const form = document.getElementById('loyalty-lookup-form');
  const feedback = document.getElementById('loyalty-lookup-feedback');
  if (!preview || !form) return;

  // Vista inicial de demostración (4 sellos para mostrar ambos hitos 50% y GRATIS)
  preview.innerHTML = renderLoyaltyCardMarkup({ stamps: 4, completedCycles: 0 }, { isSample: true });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const phone = document.getElementById('loyalty-phone-input').value.trim();
    if (!phone) return;
    try {
      const { loyalty } = await getLoyaltyStatus(phone);
      preview.innerHTML = renderLoyaltyCardMarkup(loyalty, { isSample: false });
      if (!loyalty.found) {
        feedback.textContent =
          'Todavía no tenés sellos con este número. En tu próximo corte sumás el primero automáticamente.';
      } else if (loyalty.benefit === 'free') {
        feedback.innerHTML = `<strong style="color: var(--accent)">${esc(
          loyalty.clientName
        )}, llegaste a 9/10 sellos: tu próximo corte es GRATIS ($0).</strong>`;
      } else if (loyalty.benefit === 'half_off') {
        feedback.innerHTML = `<strong style="color: var(--accent)">${esc(
          loyalty.clientName
        )}, ya tenés 4/10 sellos: tu próximo corte tiene 50% OFF.</strong>`;
      } else {
        feedback.textContent = `${loyalty.clientName}, llevás ${loyalty.stamps}/10 sellos en tu Tarjeta Dual.`;
      }
    } catch (err) {
      showToast(err.message || 'Ingresá un número de WhatsApp válido.', 'error');
    }
  });
}

function findFirstOpenDate() {
  const today = getBuenosAiresNow().dateStr;
  const horizon = Number(state.settings?.bookingHorizonDays || 21);
  for (let i = 0; i < horizon; i++) {
    const dt = addDays(today, i);
    const { dow } = getDateChipParts(dt);
    const dayCfg = state.settings?.hours?.[String(dow)];
    if (dayCfg && dayCfg.open) return dt;
  }
  return today;
}

// ==========================================
// HEADER & MENÚ MÓVIL
// ==========================================
function setupHeaderAndMenu() {
  const header = document.getElementById('site-header');
  const onScroll = () => {
    header.classList.toggle('is-scrolled', window.scrollY > 24);
  };
  window.addEventListener('scroll', onScroll, { passive: true });
  onScroll();

  const toggleBtn = document.getElementById('btn-mobile-menu');
  const mobileMenu = document.getElementById('mobile-menu');
  const closeMobile = () => {
    mobileMenu.classList.remove('is-open');
    mobileMenu.setAttribute('aria-hidden', 'true');
    toggleBtn.setAttribute('aria-expanded', 'false');
  };

  toggleBtn.addEventListener('click', () => {
    const open = mobileMenu.classList.toggle('is-open');
    mobileMenu.setAttribute('aria-hidden', String(!open));
    toggleBtn.setAttribute('aria-expanded', String(open));
  });

  mobileMenu.querySelectorAll('.mobile-nav-link').forEach((link) => {
    link.addEventListener('click', closeMobile);
  });

  document.getElementById('btn-mobile-my-bookings').addEventListener('click', () => {
    closeMobile();
    openMyBookingsModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    if (mobileMenu.classList.contains('is-open')) closeMobile();
    const modal = document.getElementById('modal-my-bookings');
    if (modal && modal.classList.contains('is-open')) closeMyBookingsModal();
  });

  // Navegación entre pasos de reserva
  document.querySelectorAll('.step-tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      if (state.confirmedBooking) return;
      const target = Number(tab.dataset.step);
      if (target === 2 && !state.selectedServiceId) return;
      if (target === 3 && !state.selectedServiceId) return;
      if (target === 4 && (!state.selectedDate || !state.selectedTime)) return;
      goToStep(target);
    });
  });
}

// ==========================================
// RENDER: HERO, SERVICIOS, EQUIPO, GOOGLE REVIEWS, UBICACIÓN
// ==========================================
function renderHeroAndBrand() {
  const s = state.settings;
  document.getElementById('hero-eyebrow').textContent = `Villa Urquiza · ${s.address}`;
  document.getElementById('hero-subtitle').textContent = s.aboutText;
  if (s.teamText) {
    document.getElementById('about-copy').textContent = s.teamText;
  }
  document.getElementById('hero-address-stat').textContent = `${s.address}, CABA`;
  document.getElementById('hero-discount-stat').textContent = `${s.cashDiscountPercent}% OFF en todos los servicios`;

  const ratingStr = Number(s.googleRating || 5.0).toFixed(1);
  document.getElementById('hero-google-stat').innerHTML = `
    <span class="star-inline" aria-hidden="true">${ICONS.starsRow(5, 13)}</span>
    <span class="tabular-nums">${esc(ratingStr)} (${esc(s.googleReviewCount)} reseñas)</span>
  `;

  if (state.openStatus) {
    const dotCls = state.openStatus.isOpen ? 'status-dot' : 'status-dot status-dot--closed';
    document.getElementById('hero-open-status').innerHTML = `
      <span class="${dotCls}"></span>
      <span>${esc(state.openStatus.label)}</span>
    `;
  }

  document.getElementById('cash-banner').innerHTML = `
    <div><strong>${esc(s.cashDiscountPercent)}% OFF pagando en efectivo</strong> en todos los servicios, directo en el local.</div>
    <div>Reservá hasta ${esc(s.minNoticeMinutes)} min antes · Reprogramá sin cargo hasta ${esc(s.maxModifications)} veces.</div>
  `;

  document.getElementById('sum-cash-label').textContent = `En efectivo (${s.cashDiscountPercent}% OFF)`;
  document.getElementById('sum-policy').textContent = `Turnos con al menos ${s.minNoticeMinutes} min de anticipación. Si te surge algo, podés cambiarlo hasta ${s.maxModifications} veces o cancelar sin problema desde “Mis turnos” hasta ${s.cancelNoticeMinutes} min antes.`;

  const igLink = document.getElementById('gallery-ig-link');
  igLink.href = s.instagramUrl;
  igLink.textContent = `Seguir en ${s.instagramHandle}`;
  document.getElementById('footer-ig-link').href = s.instagramUrl;
}

function renderServices() {
  const grid = document.getElementById('services-grid');
  const discount = Number(state.settings.cashDiscountPercent || 10);

  grid.innerHTML = state.services
    .map((srv) => {
      const cash = calcCashPrice(srv.price, discount, srv.cashDiscountEligible);
      const includesHtml =
        Array.isArray(srv.includes) && srv.includes.length > 0
          ? `<ul class="service-card__list">${srv.includes
              .map((item) => `<li>${esc(item)}</li>`)
              .join('')}</ul>`
          : '';
      const shortCtaName = srv.id === 'srv-corte' ? 'Corte' : srv.name;

      return `
        <article class="service-card">
          <div class="service-card__media">
            <img src="${esc(srv.image || 'assets/work-fade-1.jpg')}" alt="${esc(srv.name)} en Dual Barber" loading="lazy" />
            <span class="service-card__duration tabular-nums">${esc(srv.durationMinutes)} min</span>
            ${srv.badge ? `<span class="service-card__badge">${esc(srv.badge)}</span>` : ''}
          </div>
          <div class="service-card__body">
            <h3 class="service-card__title">${esc(srv.name)}</h3>
            <p class="service-card__desc">${esc(srv.description)}</p>
            ${includesHtml}
            <div class="service-card__pricing">
              <div>
                <div class="price-main tabular-nums">${formatARS(srv.price)}</div>
                ${
                  srv.cashDiscountEligible
                    ? `<div class="price-cash tabular-nums">${formatARS(cash)} en efectivo (${discount}% OFF)</div>`
                    : ''
                }
                <div style="font-size: 0.74rem; color: var(--ink-dark-muted); margin-top: 0.3rem; font-weight: 500; display: inline-flex; align-items: center; gap: 0.3rem">
                  ${
                    srv.loyaltyEligible !== false
                      ? `${ICONS.check(13)} Suma sello en tu Tarjeta Dual`
                      : 'No suma sello (solo aplica a cortes)'
                  }
                </div>
              </div>
            </div>
            <div class="service-card__cta">
              <button
                type="button"
                class="btn btn--dark btn--block"
                data-pick-service="${esc(srv.id)}"
              >
                Reservar ${esc(shortCtaName)}
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-pick-service]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.confirmedBooking = null;
      state.confirmedManageToken = '';
      state.selectedServiceId = btn.dataset.pickService;
      state.selectedTime = null;
      state.liveLoyalty = null;
      goToStep(2);
      document.getElementById('turnos').scrollIntoView({ behavior: 'smooth' });
    });
  });
}

function renderTeam() {
  const grid = document.getElementById('team-grid');

  grid.innerHTML = state.barbers
    .map((b) => {
      const daysText = formatWorkDaysShort(b.workDays);
      return `
        <article class="barber-card">
          <div class="barber-card__photo">
            <img src="${esc(b.photo || 'assets/barber-agustin.jpg')}" alt="${esc(b.name)} — Barbero en Dual Barber" loading="lazy" />
          </div>
          <div class="barber-card__body">
            <span class="barber-card__role">${esc(b.role)}</span>
            <h3 class="barber-card__name">${esc(b.name)}</h3>
            <p class="barber-card__spec">${esc(b.specialty)}</p>
            <div class="barber-card__meta">
              <span>Atiende: ${esc(daysText)} · ${esc(b.startTime)} a ${esc(b.endTime)} hs</span>
              <span>Turnos online · Atención personalizada</span>
            </div>
            <div class="barber-card__action">
              <button type="button" class="btn btn--outline-light btn--sm" data-pick-barber="${esc(b.id)}">
                Reservar con ${esc(b.nickname || b.name.split(' ')[0])} →
              </button>
            </div>
          </div>
        </article>
      `;
    })
    .join('');

  grid.querySelectorAll('[data-pick-barber]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.confirmedBooking = null;
      state.confirmedManageToken = '';
      state.selectedBarberId = btn.dataset.pickBarber;
      state.selectedTime = null;
      goToStep(3);
      document.getElementById('turnos').scrollIntoView({ behavior: 'smooth' });
    });
  });
}

function renderGoogleReviews() {
  const s = state.settings;
  document.getElementById('google-rating-num').textContent = Number(s.googleRating || 5).toFixed(1);
  document.getElementById('google-badge-line').innerHTML = `${GOOGLE_G_SVG} <span>Google Maps · Perfil verificado</span>`;
  document.getElementById('google-review-count').textContent = `Basado en ${s.googleReviewCount} reseñas en Google`;

  document.getElementById('btn-google-maps-reviews').href = s.googleMapsUrl;
  document.getElementById('btn-google-write-review').href = s.googleMapsUrl;

  const featured = state.reviews.filter((r) => r.featured);
  const visible = featured.length > 0 ? featured : state.reviews.slice(0, 6);

  document.getElementById('reviews-grid').innerHTML = visible
    .map(
      (rev) => `
      <article class="review-card">
        <div class="review-card__top">
          <div class="review-card__stars" aria-label="${rev.rating} estrellas">${ICONS.starsRow(
        Math.round(rev.rating || 5),
        13
      )}</div>
          <span class="review-card__source">${GOOGLE_G_SVG} ${esc(rev.source || 'Google Maps')}</span>
        </div>
        <p class="review-card__text">“${esc(rev.text)}”</p>
        <footer class="review-card__footer">
          <span class="review-card__author">${esc(rev.author)}</span>
          <span class="review-card__service">${esc(rev.service || 'Cliente verificado')}</span>
        </footer>
      </article>
    `
    )
    .join('');
}

function renderLocationAndHours() {
  const s = state.settings;
  document.getElementById('loc-address').textContent = s.address;
  document.getElementById('loc-reference').textContent = s.addressReference;
  document.getElementById('map-directions-link').href = s.googleMapsUrl;

  const mapIframe = document.getElementById('google-map-iframe');
  if (mapIframe && s.googleMapsEmbedQuery) {
    const nextSrc = `https://www.google.com/maps?q=${encodeURIComponent(s.googleMapsEmbedQuery)}&output=embed`;
    if (mapIframe.getAttribute('src') !== nextSrc) {
      mapIframe.setAttribute('src', nextSrc);
    }
  }

  const todayDow = getBuenosAiresNow().dow;
  const order = [1, 2, 3, 4, 5, 6, 0]; // Lunes a Domingo
  document.getElementById('hours-table').innerHTML = order
    .map((dow) => {
      const h = s.hours[String(dow)];
      const isToday = dow === todayDow;
      const cls = [
        'hours-row',
        isToday ? 'is-today' : '',
        !h.open ? 'hours-row--closed' : '',
      ]
        .filter(Boolean)
        .join(' ');
      return `
        <div class="${cls}">
          <span>${esc(h.label)}</span>
          <span class="tabular-nums">${h.open ? `${esc(h.start)} — ${esc(h.end)} hs` : 'Cerrado'}</span>
        </div>
      `;
    })
    .join('');

  const waMsg = 'Hola Dual Barber! Quería hacer una consulta sobre turnos.';
  const wa1 = buildWhatsAppUrl(s.whatsappPrimary, waMsg);
  const wa2 = s.whatsappSecondary ? buildWhatsAppUrl(s.whatsappSecondary, waMsg) : '';

  document.getElementById('contact-actions').innerHTML = `
    <a href="${esc(wa1)}" target="_blank" rel="noopener noreferrer" class="btn btn--accent btn--sm">
      WhatsApp · ${esc(s.whatsappPrimaryDisplay)}
    </a>
    ${
      wa2
        ? `<a href="${esc(wa2)}" target="_blank" rel="noopener noreferrer" class="btn btn--outline-light btn--sm">
            WhatsApp 2 · ${esc(s.whatsappSecondaryDisplay)}
          </a>`
        : ''
    }
    <a href="${esc(s.instagramUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn--outline-light btn--sm">
      Instagram ${esc(s.instagramHandle)}
    </a>
  `;
}

// ==========================================
// MOTOR DE RESERVAS (4 PASOS + RECIBO)
// ==========================================
function goToStep(stepNum) {
  state.step = stepNum;
  updateStepTabs();
  renderBookingStep();
  updateSummary();
  if (stepNum === 3) {
    loadSlotsForSelectedDate();
  }
}

function updateStepTabs() {
  document.querySelectorAll('.step-tab').forEach((tab) => {
    const n = Number(tab.dataset.step);
    tab.classList.toggle('is-active', !state.confirmedBooking && n === state.step);
    tab.classList.toggle('is-done', Boolean(state.confirmedBooking) || n < state.step);
  });
}

function getSelectedService() {
  return state.services.find((s) => s.id === state.selectedServiceId) || null;
}

function getSelectedBarber() {
  if (state.selectedBarberId === 'any') return null;
  return state.barbers.find((b) => b.id === state.selectedBarberId) || null;
}

function updateSummary() {
  const srv = getSelectedService();
  const barber = getSelectedBarber();
  const discount = Number(state.settings?.cashDiscountPercent || 10);

  document.getElementById('sum-service').textContent = srv ? srv.name : 'Sin elegir';
  document.getElementById('sum-duration').textContent = srv ? `${srv.durationMinutes} min` : '—';
  document.getElementById('sum-barber').textContent =
    state.selectedBarberId === 'any'
      ? 'El primero disponible'
      : barber
      ? barber.name
      : 'Sin elegir';
  document.getElementById('sum-date').textContent = state.selectedDate
    ? formatDateShort(state.selectedDate)
    : 'Sin elegir';
  document.getElementById('sum-time').textContent = state.selectedTime
    ? `${state.selectedTime} hs`
    : 'Sin elegir';

  if (srv) {
    const loy = state.liveLoyalty;
    const priceLabelEl = document.getElementById('sum-price-label');
    const cashLabelEl = document.getElementById('sum-cash-label');
    if (loy && loy.serviceEligible && loy.benefit === 'free') {
      if (priceLabelEl) priceLabelEl.textContent = 'Con Tarjeta Dual';
      document.getElementById('sum-price').textContent = '$0';
      cashLabelEl.textContent = 'Tarjeta Dual (10° corte)';
      document.getElementById('sum-cash-price').textContent = 'GRATIS';
    } else if (loy && loy.serviceEligible && loy.benefit === 'half_off') {
      if (priceLabelEl) priceLabelEl.textContent = 'Con Tarjeta Dual';
      document.getElementById('sum-price').textContent = formatARS(loy.effectivePrice);
      cashLabelEl.textContent = 'Tarjeta Dual (5° corte · 50% OFF)';
      document.getElementById('sum-cash-price').textContent = 'No acum. efvo.';
    } else {
      if (priceLabelEl) priceLabelEl.textContent = 'Valor lista';
      const cash = calcCashPrice(srv.price, discount, srv.cashDiscountEligible);
      document.getElementById('sum-price').textContent = formatARS(srv.price);
      cashLabelEl.textContent = `En efectivo (${discount}% OFF)`;
      document.getElementById('sum-cash-price').textContent = srv.cashDiscountEligible
        ? formatARS(cash)
        : formatARS(srv.price);
    }
  } else {
    const priceLabelEl = document.getElementById('sum-price-label');
    if (priceLabelEl) priceLabelEl.textContent = 'Valor lista';
    document.getElementById('sum-price').textContent = '—';
    document.getElementById('sum-cash-price').textContent = '—';
  }
}

function renderBookingStep() {
  const body = document.getElementById('booking-step-body');
  if (state.confirmedBooking) {
    renderReceipt(body);
    return;
  }

  if (state.step === 1) renderStep1Service(body);
  else if (state.step === 2) renderStep2Barber(body);
  else if (state.step === 3) renderStep3DateTime(body);
  else if (state.step === 4) renderStep4ClientForm(body);
}

function renderStep1Service(container) {
  const discount = Number(state.settings.cashDiscountPercent || 10);
  container.innerHTML = `
    <h3 class="step-heading">1. ¿Qué te vas a hacer?</h3>
    <p class="step-sub">Todos los servicios tienen ${discount}% OFF pagando en efectivo en el local.</p>
    <div class="option-list">
      ${state.services
        .map((srv) => {
          const selected = srv.id === state.selectedServiceId;
          const cash = calcCashPrice(srv.price, discount, srv.cashDiscountEligible);
          return `
            <button type="button" class="option-card ${selected ? 'is-selected' : ''}" data-srv-id="${esc(
            srv.id
          )}">
              <div>
                <div class="option-card__title">${esc(srv.name)}</div>
                <div class="option-card__meta">
                  ${esc(srv.durationMinutes)} min · ${esc(srv.description)}
                  ${
                    srv.loyaltyEligible !== false
                      ? ' · <span style="color: var(--accent)">Suma sello Tarjeta Dual</span>'
                      : ' · No suma sello'
                  }
                </div>
              </div>
              <div class="option-card__right">
                <div class="option-card__price tabular-nums">${formatARS(srv.price)}</div>
                ${
                  srv.cashDiscountEligible
                    ? `<div class="option-card__cash tabular-nums">${formatARS(cash)} efectivo</div>`
                    : ''
                }
              </div>
            </button>
          `;
        })
        .join('')}
    </div>
    <div class="booking-footer-nav">
      <span style="font-size: 0.82rem; color: var(--ink-light-muted)">Paso 1 de 4</span>
      <button type="button" class="btn btn--primary" id="btn-step1-next" ${
        !state.selectedServiceId ? 'disabled' : ''
      }>
        Continuar →
      </button>
    </div>
  `;

  container.querySelectorAll('[data-srv-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedServiceId = btn.dataset.srvId;
      state.selectedTime = null;
      state.liveLoyalty = null;
      renderStep1Service(container);
      updateSummary();
    });
  });

  container.querySelector('#btn-step1-next').addEventListener('click', () => goToStep(2));
}

function renderStep2Barber(container) {
  container.innerHTML = `
    <h3 class="step-heading">2. ¿Con quién te cortás?</h3>
    <p class="step-sub">Elegí a Agus, a Lucho o mirá todos los horarios libres de los dos.</p>
    <div class="barber-select-grid">
      <button type="button" class="barber-option ${
        state.selectedBarberId === 'any' ? 'is-selected' : ''
      }" data-barber-id="any">
        <div class="barber-option__avatar barber-option__avatar--any">D</div>
        <div>
          <div class="barber-option__name">Cualquiera de los dos</div>
          <div class="barber-option__role">Más horarios disponibles</div>
        </div>
      </button>
      ${state.barbers
        .map(
          (b) => `
          <button type="button" class="barber-option ${
            state.selectedBarberId === b.id ? 'is-selected' : ''
          }" data-barber-id="${esc(b.id)}">
            <img class="barber-option__avatar" src="${esc(b.photo)}" alt="${esc(b.name)}" />
            <div>
              <div class="barber-option__name">${esc(b.name)}</div>
              <div class="barber-option__role">${esc(b.nickname)} · ${esc(formatWorkDaysShort(b.workDays))}</div>
            </div>
          </button>
        `
        )
        .join('')}
    </div>
    <div class="booking-footer-nav">
      <button type="button" class="btn btn--outline-light btn--sm" id="btn-step2-prev">← Volver</button>
      <button type="button" class="btn btn--primary" id="btn-step2-next">Ver horarios →</button>
    </div>
  `;

  container.querySelectorAll('[data-barber-id]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedBarberId = btn.dataset.barberId;
      state.selectedTime = null;
      renderStep2Barber(container);
      updateSummary();
    });
  });

  container.querySelector('#btn-step2-prev').addEventListener('click', () => goToStep(1));
  container.querySelector('#btn-step2-next').addEventListener('click', () => goToStep(3));
}

function getOpenWeeks() {
  const today = getBuenosAiresNow().dateStr;
  const todayParts = getDateChipParts(today);
  const currentMondayKey = addDays(today, -((todayParts.dow + 6) % 7));
  const nextMondayKey = addDays(currentMondayKey, 7);
  const horizon = Number(state.settings.bookingHorizonDays || 21);
  const weeksMap = new Map();

  for (let i = 0; i < horizon; i++) {
    const dt = addDays(today, i);
    const parts = getDateChipParts(dt);
    const dayCfg = state.settings.hours[String(parts.dow)];
    if (!dayCfg || !dayCfg.open) continue;

    const daysSinceMonday = (parts.dow + 6) % 7;
    const mondayKey = addDays(dt, -daysSinceMonday);
    if (!weeksMap.has(mondayKey)) {
      weeksMap.set(mondayKey, { mondayKey, days: [] });
    }
    weeksMap.get(mondayKey).days.push({
      dateStr: dt,
      ...parts,
      isToday: dt === today,
    });
  }

  return [...weeksMap.values()].map((w, idx) => {
    const first = w.days[0];
    const last = w.days[w.days.length - 1];
    const rangeLabel =
      first.dateStr === last.dateStr
        ? `${Number(first.dayNum)} ${first.monthShort}`
        : first.monthShort === last.monthShort
        ? `${Number(first.dayNum)} al ${Number(last.dayNum)} ${first.monthShort}`
        : `${Number(first.dayNum)} ${first.monthShort} — ${Number(last.dayNum)} ${last.monthShort}`;

    let title = `Semana del ${rangeLabel}`;
    if (w.mondayKey === currentMondayKey) title = `Esta semana · ${rangeLabel}`;
    else if (w.mondayKey === nextMondayKey) title = `Próxima semana · ${rangeLabel}`;

    return { ...w, index: idx, title, rangeLabel };
  });
}

function renderStep3DateTime(container) {
  const weeks = getOpenWeeks();
  let weekIdx = weeks.findIndex((w) => w.days.some((d) => d.dateStr === state.selectedDate));
  if (weekIdx === -1) {
    weekIdx = 0;
    if (weeks[0]?.days[0]) {
      state.selectedDate = weeks[0].days[0].dateStr;
    }
  }
  const currentWeek = weeks[weekIdx] || { title: 'Sin días disponibles', days: [] };
  const hasPrev = weekIdx > 0;
  const hasNext = weekIdx < weeks.length - 1;

  let slotsHtml = '';
  if (state.loadingSlots) {
    slotsHtml = `<div class="empty-slots">Consultando horarios disponibles...</div>`;
  } else if (state.availability?.closed) {
    slotsHtml = `<div class="empty-slots">${esc(state.availability.reason)}</div>`;
  } else if (!state.availability || state.availability.slots.length === 0) {
    slotsHtml = `<div class="empty-slots">Ya no quedan turnos para este día. Probá con otro día o pasá a la semana que viene.</div>`;
  } else {
    const morning = state.availability.slots.filter((s) => Number(s.time.split(':')[0]) < 15);
    const afternoon = state.availability.slots.filter((s) => Number(s.time.split(':')[0]) >= 15);

    const renderGroup = (label, list) => {
      if (list.length === 0) return '';
      return `
        <div class="slots-group">
          <div class="slots-group__label">${esc(label)}</div>
          <div class="slots-grid">
            ${list
              .map(
                (slot) => `
                <button
                  type="button"
                  class="slot-btn tabular-nums ${state.selectedTime === slot.time ? 'is-selected' : ''}"
                  data-slot-time="${esc(slot.time)}"
                >
                  ${esc(slot.time)}
                </button>
              `
              )
              .join('')}
          </div>
        </div>
      `;
    };

    const morningLabel =
      morning.length > 0
        ? `Mediodía (${morning[0].time} — ${morning[morning.length - 1].time})`
        : '';
    const afternoonLabel =
      afternoon.length > 0
        ? `Tarde (${afternoon[0].time} — ${afternoon[afternoon.length - 1].time})`
        : '';

    slotsHtml = renderGroup(morningLabel, morning) + renderGroup(afternoonLabel, afternoon);
  }

  const closedNote = formatClosedDaysNote(state.settings.hours);

  container.innerHTML = `
    <h3 class="step-heading">3. Elegí día y horario</h3>
    <p class="step-sub">Horarios libres para <strong>${esc(
      formatDateLong(state.selectedDate)
    )}</strong> · Turnos cada ${esc(state.settings.slotIntervalMinutes || 30)} min.</p>

    <div class="week-picker">
      <div class="week-nav">
        <button type="button" class="week-nav__btn" id="btn-week-prev" ${!hasPrev ? 'disabled' : ''}>
          ← Ant.
        </button>
        <div class="week-nav__title">${esc(currentWeek.title)}</div>
        <button type="button" class="week-nav__btn" id="btn-week-next" ${!hasNext ? 'disabled' : ''}>
          Sig. →
        </button>
      </div>

      <div class="week-days-grid" id="date-ribbon">
        ${currentWeek.days
          .map(
            (d) => `
            <button
              type="button"
              class="date-chip ${d.dateStr === state.selectedDate ? 'is-selected' : ''}"
              data-date="${esc(d.dateStr)}"
            >
              <span class="date-chip__dow">${esc(d.dowShort)}</span>
              <span class="date-chip__day tabular-nums">${esc(d.dayNum)}</span>
              <span class="date-chip__month">${d.isToday ? 'Hoy' : esc(d.monthShort)}</span>
            </button>
          `
          )
          .join('')}
      </div>
      <div class="week-picker__note">${esc(closedNote)} · Usá “Sig. →” para ver la próxima semana.</div>
    </div>

    <div id="slots-container">${slotsHtml}</div>

    <div class="booking-footer-nav">
      <button type="button" class="btn btn--outline-light btn--sm" id="btn-step3-prev">← Volver</button>
      <button type="button" class="btn btn--primary" id="btn-step3-next" ${
        !state.selectedTime ? 'disabled' : ''
      }>
        Confirmar horario →
      </button>
    </div>
  `;

  const prevWeekBtn = container.querySelector('#btn-week-prev');
  if (prevWeekBtn && hasPrev) {
    prevWeekBtn.addEventListener('click', () => {
      state.selectedDate = weeks[weekIdx - 1].days[0].dateStr;
      state.selectedTime = null;
      updateSummary();
      loadSlotsForSelectedDate();
    });
  }

  const nextWeekBtn = container.querySelector('#btn-week-next');
  if (nextWeekBtn && hasNext) {
    nextWeekBtn.addEventListener('click', () => {
      state.selectedDate = weeks[weekIdx + 1].days[0].dateStr;
      state.selectedTime = null;
      updateSummary();
      loadSlotsForSelectedDate();
    });
  }

  container.querySelectorAll('[data-date]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedDate = btn.dataset.date;
      state.selectedTime = null;
      updateSummary();
      loadSlotsForSelectedDate();
    });
  });

  container.querySelectorAll('[data-slot-time]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedTime = btn.dataset.slotTime;
      renderStep3DateTime(container);
      updateSummary();
    });
  });

  container.querySelector('#btn-step3-prev').addEventListener('click', () => goToStep(2));
  container.querySelector('#btn-step3-next').addEventListener('click', () => goToStep(4));
}

async function loadSlotsForSelectedDate() {
  if (!state.selectedServiceId || !state.selectedDate) return;
  const seq = ++slotsSeq;
  state.loadingSlots = true;
  if (state.step === 3) renderBookingStep();

  try {
    const avail = await getAvailability({
      date: state.selectedDate,
      serviceId: state.selectedServiceId,
      barberId: state.selectedBarberId,
    });
    if (seq !== slotsSeq) return;
    state.availability = avail;
  } catch (err) {
    if (seq !== slotsSeq) return;
    state.availability = { closed: false, slots: [] };
    showToast(err.message || 'Error consultando horarios.', 'error');
  } finally {
    if (seq !== slotsSeq) return;
    state.loadingSlots = false;
    if (state.step === 3) renderBookingStep();
  }
}

function renderStep4LoyaltyBanner(bannerEl) {
  if (!bannerEl) return;
  const loy = state.liveLoyalty;
  if (!loy) {
    bannerEl.innerHTML = '';
    return;
  }

  if (!loy.serviceEligible) {
    bannerEl.innerHTML = `
      <div class="loyalty-inline-banner">
        <strong>Tarjeta Dual (${loy.stamps}/10 sellos):</strong>
        este servicio no suma sello ni aplica descuento (válido para Corte de Cabello y Corte y Barba).
      </div>
    `;
    return;
  }

  if (loy.benefit === 'free') {
    bannerEl.innerHTML = `
      <div class="loyalty-inline-banner loyalty-inline-banner--reward">
        <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 0.3rem">
          <span class="loyalty-badge-pill">10° CORTE · GRATIS</span>
          <strong>${esc(loy.clientName || 'Cliente Dual')} · ${loy.stamps}/10 sellos</strong>
        </div>
        Este turno va por nuestra cuenta (<strong>$0</strong>) gracias a tu Tarjeta Dual. Cuando vengas, arrancás una tarjeta nueva.
      </div>
    `;
    return;
  }

  if (loy.benefit === 'half_off') {
    bannerEl.innerHTML = `
      <div class="loyalty-inline-banner loyalty-inline-banner--reward">
        <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem; margin-bottom: 0.3rem">
          <span class="loyalty-badge-pill">5° CORTE · 50% OFF</span>
          <strong>${esc(loy.clientName || 'Cliente Dual')} · ${loy.stamps}/10 sellos</strong>
        </div>
        Te queda en <strong class="tabular-nums">${formatARS(
          loy.effectivePrice
        )}</strong> (50% OFF sobre precio de lista, no acumulable con efectivo).
      </div>
    `;
    return;
  }

  const who = loy.found && loy.clientName ? `${esc(loy.clientName)} · ` : '';
  if (loy.pendingRewardCode) {
    bannerEl.innerHTML = `
      <div class="loyalty-inline-banner">
        <strong>Tarjeta Dual (${who}${loy.stamps}/10):</strong>
        ya tenés reservado tu beneficio (<strong>${esc(loy.pendingRewardLabel)}</strong>) en el turno
        <strong class="tabular-nums">${esc(loy.pendingRewardCode)}</strong>.
        Este nuevo turno se cobra normal y suma tu sello <strong>#${loy.nextStep}/10</strong>.
      </div>
    `;
    return;
  }

  const nextMilestone =
    loy.remainingToHalfOff !== null && loy.remainingToHalfOff > 0
      ? `Te ${loy.remainingToHalfOff === 1 ? 'falta 1 corte más' : `faltan ${loy.remainingToHalfOff} cortes más`} después de este para el 50% OFF.`
      : `Te ${loy.remainingToFree === 1 ? 'falta 1 corte más' : `faltan ${loy.remainingToFree} cortes más`} después de este para tu corte gratis.`;

  bannerEl.innerHTML = `
    <div class="loyalty-inline-banner">
      <strong>Tarjeta Dual (${who}${loy.stamps}/10):</strong>
      cuando vengas a este turno sumás tu sello <strong>#${loy.nextStep}/10</strong>. ${nextMilestone}
    </div>
  `;
}

function renderStep4ClientForm(container) {
  const ntf = state.settings.notifications || {};
  const remH = Number(ntf.reminderHoursBefore || 2);
  state.liveLoyalty = null;
  updateSummary();

  container.innerHTML = `
    <h3 class="step-heading">4. Tus datos</h3>
    <p class="step-sub">
      Sin registro ni seña. Dejanos tu WhatsApp para sumar tus sellos de la
      <strong>Tarjeta Dual</strong> y mandarte el recordatorio ${remH} ${
    remH === 1 ? 'hora' : 'horas'
  } antes.
    </p>

    <form id="booking-confirm-form">
      <div class="form-grid">
        <div class="form-field">
          <label class="form-label" for="client-name">Nombre y apellido *</label>
          <input class="form-input" id="client-name" name="clientName" type="text" placeholder="Ej. Matías López" required minlength="2" />
        </div>
        <div class="form-field">
          <label class="form-label" for="client-phone">WhatsApp (identifica tu Tarjeta Dual) *</label>
          <input class="form-input" id="client-phone" name="clientPhone" type="tel" placeholder="Ej. 11 4908 7712" required />
        </div>
        <div class="form-field form-field--full">
          <label class="form-label" for="client-email">Email (para confirmación y recordatorio) *</label>
          <input class="form-input" id="client-email" name="clientEmail" type="email" placeholder="tuemail@gmail.com" required />
        </div>
        <div class="form-field form-field--full">
          <label class="form-label" for="client-notes">Aclaración para el barbero (opcional)</label>
          <input class="form-input" id="client-notes" name="notes" type="text" placeholder="Ej. Mid fade, dejar largo arriba, es mi primera vez..." maxlength="240" />
        </div>
      </div>

      <div id="step4-loyalty-banner" aria-live="polite"></div>

      <div class="booking-footer-nav">
        <button type="button" class="btn btn--outline-light btn--sm" id="btn-step4-prev">← Cambiar horario</button>
        <button type="submit" class="btn btn--accent" id="btn-submit-booking">
          Confirmar turno
        </button>
      </div>
    </form>
  `;

  container.querySelector('#btn-step4-prev').addEventListener('click', () => {
    state.liveLoyalty = null;
    goToStep(3);
  });

  // Detección automática en vivo de Tarjeta Dual al escribir WhatsApp (considera turnos pendientes)
  const phoneInput = container.querySelector('#client-phone');
  const bannerEl = container.querySelector('#step4-loyalty-banner');
  let loyaltyTimer = null;
  let loyaltySeq = 0;

  const checkLoyalty = async () => {
    const raw = phoneInput.value.trim();
    const digits = raw.replace(/\D/g, '');
    if (digits.length < 8) {
      state.liveLoyalty = null;
      renderStep4LoyaltyBanner(bannerEl);
      updateSummary();
      return;
    }
    const seq = ++loyaltySeq;
    try {
      const { loyalty } = await getLoyaltyStatus(raw, state.selectedServiceId, {
        forNewBooking: true,
      });
      if (seq !== loyaltySeq) return;
      state.liveLoyalty = loyalty;
      renderStep4LoyaltyBanner(bannerEl);
      updateSummary();
    } catch {
      if (seq !== loyaltySeq) return;
      state.liveLoyalty = null;
      renderStep4LoyaltyBanner(bannerEl);
      updateSummary();
    }
  };

  phoneInput.addEventListener('input', () => {
    clearTimeout(loyaltyTimer);
    loyaltyTimer = setTimeout(checkLoyalty, 220);
  });
  phoneInput.addEventListener('blur', () => {
    clearTimeout(loyaltyTimer);
    checkLoyalty();
  });

  const form = container.querySelector('#booking-confirm-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const submitBtn = container.querySelector('#btn-submit-booking');
    submitBtn.disabled = true;
    submitBtn.textContent = 'Confirmando...';

    try {
      const fd = new FormData(form);
      const res = await createBooking({
        serviceId: state.selectedServiceId,
        barberId: state.selectedBarberId,
        date: state.selectedDate,
        time: state.selectedTime,
        clientName: fd.get('clientName'),
        clientPhone: fd.get('clientPhone'),
        clientEmail: fd.get('clientEmail'),
        notes: fd.get('notes'),
      });
      state.confirmedBooking = res.booking;
      state.confirmedManageToken = res.manageToken || '';
      state.lastNotifications = res.notifications || [];
      if (res.loyalty) state.liveLoyalty = res.loyalty;
      updateSummary();
      updateStepTabs();
      renderBookingStep();
      showToast(`Turno confirmado · Código ${res.booking.code}`, 'success');
    } catch (err) {
      showToast(err.message || 'No pudimos confirmar el turno.', 'error');
      submitBtn.disabled = false;
      submitBtn.textContent = 'Confirmar turno';
    }
  });
}

function renderReceipt(container) {
  const bk = state.confirmedBooking;
  const s = state.settings;
  const ntf = s.notifications || { emailEnabled: true, whatsappEnabled: true, sendReminder: true, reminderHoursBefore: 2 };
  const remH = Number(ntf.reminderHoursBefore || 2);
  const gcalUrl = buildGoogleCalendarUrl(bk, s);

  const emailLog = state.lastNotifications.find((n) => n.channel === 'email');
  const waLog = state.lastNotifications.find((n) => n.channel === 'whatsapp');
  const samplePreview = (waLog || emailLog)?.previewText || '';
  const isDemoPreview = state.lastNotifications.some((n) => n.status === 'simulated');

  let priceHtml = `${formatARS(bk.price)} <span style="color: var(--accent)">(${formatARS(
    bk.cashPrice
  )} efvo.)</span>`;
  if (bk.loyaltyBenefit === 'free') {
    priceHtml = `<span style="color: var(--accent)">$0 · 10° corte GRATIS</span>`;
  } else if (bk.loyaltyBenefit === 'half_off') {
    const halfAmt = bk.effectivePrice ?? Math.round(bk.price * 0.5);
    priceHtml = `${formatARS(halfAmt)} <span style="color: var(--accent)">(5° corte · 50% OFF)</span>`;
  }

  let loyaltyReceiptNote = '';
  if (bk.loyaltyEligible !== false) {
    if (bk.loyaltyBenefit === 'free') {
      loyaltyReceiptNote = `
        <div class="loyalty-inline-banner loyalty-inline-banner--reward" style="margin-top: 0; margin-bottom: 1.25rem">
          <strong>Tarjeta Dual · 10° corte GRATIS aplicado:</strong> cuando vengas al local cerrás tu ciclo 10/10 y arrancás una tarjeta nueva.
        </div>
      `;
    } else if (bk.loyaltyBenefit === 'half_off') {
      loyaltyReceiptNote = `
        <div class="loyalty-inline-banner loyalty-inline-banner--reward" style="margin-top: 0; margin-bottom: 1.25rem">
          <strong>Tarjeta Dual · 5° corte 50% OFF aplicado:</strong> pagás ${formatARS(
            bk.effectivePrice ?? Math.round(bk.price * 0.5)
          )} en el local (no acumulable con efectivo) y te acreditamos el sello #5/10.
        </div>
      `;
    } else if (bk.loyaltyStep) {
      loyaltyReceiptNote = `
        <div class="loyalty-inline-banner" style="margin-top: 0; margin-bottom: 1.25rem">
          <strong>Tarjeta Dual:</strong> cuando vengas a este turno sumás automáticamente tu sello <strong>#${esc(
            bk.loyaltyStep
          )}/10</strong> con tu WhatsApp.
        </div>
      `;
    }
  }

  const statusItems = [];
  if (ntf.emailEnabled && bk.clientEmail) {
    if (emailLog?.status === 'failed') {
      statusItems.push(
        `<li><span style="color: #e6887c; display: inline-flex">${ICONS.x(14)}</span> <span>No se pudo enviar el mail a <strong>${esc(
          bk.clientEmail
        )}</strong>. Guardá tu código <strong>${esc(bk.code)}</strong>.</span></li>`
      );
    } else {
      statusItems.push(
        `<li><span style="color: var(--status-success); display: inline-flex">${ICONS.check(14)}</span> <span>Confirmación por <strong>mail</strong> a <strong>${esc(
          bk.clientEmail
        )}</strong>${emailLog?.status === 'simulated' ? ' <em>(vista previa demo)</em>' : ''}</span></li>`
      );
    }
  }
  if (ntf.whatsappEnabled && bk.clientPhone) {
    if (waLog?.status === 'failed') {
      statusItems.push(
        `<li><span style="color: #e6887c; display: inline-flex">${ICONS.x(14)}</span> <span>No se pudo enviar el WhatsApp al <strong>${esc(
          bk.clientPhone
        )}</strong>. Guardá tu código <strong>${esc(bk.code)}</strong>.</span></li>`
      );
    } else {
      statusItems.push(
        `<li><span style="color: var(--status-success); display: inline-flex">${ICONS.check(14)}</span> <span>Mensaje por <strong>WhatsApp</strong> al <strong>${esc(
          bk.clientPhone
        )}</strong>${waLog?.status === 'simulated' ? ' <em>(vista previa demo)</em>' : ''}</span></li>`
      );
    }
  }
  if (ntf.sendReminder) {
    statusItems.push(
      `<li><span style="color: var(--accent); display: inline-flex">${ICONS.clock(14)}</span> <span><strong>Recordatorio automático</strong> ${remH} ${
        remH === 1 ? 'hora' : 'horas'
      } antes del turno.</span></li>`
    );
  }

  container.innerHTML = `
    <div class="receipt-card">
      <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 0.55rem">
        <span class="status-pill status-pill--confirmed">Turno confirmado</span>
        ${bk.loyaltyLabel ? `<span class="loyalty-badge-pill">${esc(bk.loyaltyLabel)}</span>` : ''}
      </div>
      <h3 class="step-heading" style="margin-top: 0.75rem">Listo, ${esc(bk.clientName)}. Turno confirmado</h3>
      <p style="font-size: 0.9rem; color: var(--ink-light-secondary)">
        No hace falta que nos escribas: ya quedaste agendado con ${esc(bk.barberName)}.
      </p>
      <div class="receipt-code tabular-nums">${esc(bk.code)}</div>

      <div class="receipt-details">
        <div>
          <div class="hero-strip__label">Servicio</div>
          <div style="font-weight: 700; margin-top: 0.2rem">${esc(bk.serviceName)} (${bk.durationMinutes} min)</div>
        </div>
        <div>
          <div class="hero-strip__label">Barbero</div>
          <div style="font-weight: 700; margin-top: 0.2rem">${esc(bk.barberName)}</div>
        </div>
        <div>
          <div class="hero-strip__label">Fecha y horario</div>
          <div style="font-weight: 700; margin-top: 0.2rem" class="tabular-nums">${esc(
            formatDateLong(bk.date)
          )} · ${esc(bk.time)} hs</div>
        </div>
        <div>
          <div class="hero-strip__label">Valor en el local</div>
          <div style="font-weight: 700; margin-top: 0.2rem" class="tabular-nums">${priceHtml}</div>
        </div>
      </div>

      ${loyaltyReceiptNote}

      ${
        statusItems.length > 0
          ? `<div class="notify-status-box">
              <div class="notify-status-box__title">Te lo mandamos para que no te olvides</div>
              <ul class="notify-status-list">${statusItems.join('')}</ul>
              ${
                samplePreview
                  ? `<details class="notify-preview">
                      <summary>Ver el mensaje que te llega${
                        isDemoPreview ? ' (simulación demo)' : ''
                      }</summary>
                      <div class="notify-preview__body">${esc(samplePreview)}</div>
                    </details>`
                  : ''
              }
            </div>`
          : ''
      }

      <div class="receipt-actions">
        <a href="${esc(gcalUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn--accent btn--sm">
          Agregar a Google Calendar
        </a>
        <button type="button" class="btn btn--outline-light btn--sm" id="btn-download-ics">
          Descargar .ics
        </button>
        <button type="button" class="btn btn--outline-light btn--sm" id="btn-manage-this-booking">
          Gestionar / reprogramar
        </button>
        <button type="button" class="btn btn--ghost btn--sm" id="btn-new-booking">
          Agendar otro turno
        </button>
      </div>
    </div>
  `;

  container.querySelector('#btn-download-ics').addEventListener('click', () => downloadICS(bk, s));
  container.querySelector('#btn-manage-this-booking').addEventListener('click', () => {
    openMyBookingsModal(bk.code, state.confirmedManageToken);
  });
  container.querySelector('#btn-new-booking').addEventListener('click', () => {
    state.confirmedBooking = null;
    state.confirmedManageToken = '';
    state.lastNotifications = [];
    state.liveLoyalty = null;
    state.selectedTime = null;
    goToStep(1);
  });
}

// ==========================================
// MODAL MIS TURNOS (REPROGRAMAR / CANCELAR)
// ==========================================
function setupMyBookingsModal() {
  const backdrop = document.getElementById('modal-my-bookings');
  const openBtn = document.getElementById('btn-open-my-bookings');
  const closeBtn = document.getElementById('btn-close-my-bookings');

  openBtn.addEventListener('click', () => openMyBookingsModal());
  closeBtn.addEventListener('click', closeMyBookingsModal);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) closeMyBookingsModal();
  });

  document.getElementById('lookup-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = document.getElementById('lookup-input').value.trim();
    if (!q) return;
    state.lookupManageToken = '';
    state.pendingCancelCode = null;
    state.reschedulingCode = null;
    await runLookup(q, '');
  });
}

function openMyBookingsModal(prefillCode = '', manageToken = '') {
  const backdrop = document.getElementById('modal-my-bookings');
  backdrop.classList.add('is-open');
  backdrop.setAttribute('aria-hidden', 'false');
  const targetCode = prefillCode || state.confirmedBooking?.code || '';
  const targetToken =
    manageToken ||
    (!prefillCode || prefillCode === state.confirmedBooking?.code
      ? state.confirmedManageToken
      : '');
  if (targetCode) {
    const inp = document.getElementById('lookup-input');
    inp.value = targetCode;
    state.lookupManageToken = targetToken || '';
    state.pendingCancelCode = null;
    state.reschedulingCode = null;
    runLookup(targetCode, state.lookupManageToken);
  }
}

function closeMyBookingsModal() {
  const backdrop = document.getElementById('modal-my-bookings');
  backdrop.classList.remove('is-open');
  backdrop.setAttribute('aria-hidden', 'true');
  state.reschedulingCode = null;
  state.pendingCancelCode = null;
}

function needsPhoneVerification() {
  return !state.lookupManageToken && !(state.lookupLast4 && state.lookupLast4.length === 4);
}

async function runLookup(query, manageToken = state.lookupManageToken) {
  const box = document.getElementById('lookup-results');
  box.innerHTML = `<p style="font-size: 0.86rem; color: var(--ink-light-secondary)">Buscando tus reservas...</p>`;
  state.lookupLoyalty = null;
  const digits = query.replace(/\D/g, '');
  state.lookupLast4 = digits.length >= 7 ? digits.slice(-4) : '';

  try {
    const res = await lookupBookings(query, manageToken);
    const bookings = res.bookings || [];
    state.lookupLoyalty = res.loyalty || null;

    if (bookings.length === 0) {
      if (state.lookupLoyalty && state.lookupLoyalty.found) {
        box.innerHTML = `
          <div style="margin-bottom: 1rem">
            ${renderLoyaltyCardMarkup(state.lookupLoyalty, { compact: true })}
          </div>
          <p style="font-size: 0.86rem; color: var(--ink-light-secondary)">
            No tenés turnos activos con “${esc(query)}”, pero acá podés ver tu Tarjeta Dual.
          </p>
        `;
        return;
      }
      box.innerHTML = `<p style="font-size: 0.88rem; color: var(--ink-light-secondary)">No encontramos nada con “${esc(
        query
      )}”. Fijate si el código (ej. DUAL-K7M4P9) o el WhatsApp están bien escritos.</p>`;
      return;
    }
    renderLookupCards(bookings, query);
  } catch (err) {
    box.innerHTML = `<p style="font-size: 0.88rem; color: #e6887c">${esc(err.message)}</p>`;
  }
}

function renderLookupCards(bookings, originalQuery) {
  const box = document.getElementById('lookup-results');
  const maxMods = Number(state.settings?.maxModifications || 4);
  const horizon = Number(state.settings?.bookingHorizonDays || 21);
  const todayStr = getBuenosAiresNow().dateStr;
  const maxDateStr = addDays(todayStr, Math.max(1, horizon) - 1);
  const openDaysLabel = formatOpenDaysShort(state.settings?.hours);
  const requireLast4 = needsPhoneVerification();

  const loyaltyCardHtml = state.lookupLoyalty
    ? `<div style="margin-bottom: 1rem">${renderLoyaltyCardMarkup(state.lookupLoyalty, { compact: true })}</div>`
    : '';

  const cardsHtml = bookings
    .map((bk) => {
      const canEdit = bk.status === 'confirmed';
      const remaining = Math.max(0, maxMods - Number(bk.modificationsCount || 0));
      const isEditing = state.reschedulingCode === bk.code;
      const isCancelling = state.pendingCancelCode === bk.code;

      let priceText = `${formatARS(bk.price)} (${formatARS(bk.cashPrice)} efvo.)`;
      if (bk.loyaltyBenefit === 'free') {
        priceText = `<strong style="color: var(--accent)">$0 · 10° corte GRATIS</strong>`;
      } else if (bk.loyaltyBenefit === 'half_off') {
        const halfAmt = bk.effectivePrice ?? Math.round(bk.price * 0.5);
        priceText = `<strong style="color: var(--accent)">${formatARS(halfAmt)} · 5° corte 50% OFF</strong>`;
      }

      return `
        <div class="my-booking-card">
          <div class="my-booking-card__top">
            <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 0.45rem">
              <strong class="tabular-nums" style="color: var(--accent)">${esc(bk.code)}</strong>
              ${bk.loyaltyLabel ? `<span class="loyalty-badge-pill">${esc(bk.loyaltyLabel)}</span>` : ''}
            </div>
            <span class="status-pill status-pill--${esc(bk.status)}">${esc(statusLabel(bk.status))}</span>
          </div>
          <div style="font-weight: 700; font-size: 1rem">${esc(bk.serviceName)} · ${esc(bk.barberName)}</div>
          <div style="font-size: 0.86rem; color: var(--ink-light-secondary); margin-top: 0.25rem">
            ${esc(formatDateLong(bk.date))} a las <strong class="tabular-nums">${esc(bk.time)} hs</strong>
            · ${priceText}
          </div>

          ${
            canEdit && !isEditing && !isCancelling
              ? `<div style="display: flex; flex-wrap: wrap; gap: 0.6rem; margin-top: 0.95rem; align-items: center">
                  <button type="button" class="btn btn--outline-light btn--sm" data-start-reschedule="${esc(
                    bk.code
                  )}" data-srv="${esc(bk.serviceId)}" data-barber="${esc(bk.barberId)}" data-date="${esc(
                  bk.date
                )}" data-id="${esc(bk.id)}" ${remaining === 0 ? 'disabled' : ''}>
                    Reprogramar (${remaining} disp.)
                  </button>
                  <button type="button" class="btn btn--danger btn--sm" data-cancel-code="${esc(bk.code)}">
                    Cancelar turno
                  </button>
                </div>`
              : ''
          }

          ${
            isCancelling
              ? `<div style="margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--border-dark)">
                  <p style="font-size: 0.84rem; color: var(--ink-light-secondary); margin-bottom: 0.65rem">
                    Confirmá la cancelación del turno <strong>${esc(bk.code)}</strong>${
                  requireLast4 ? ' ingresando los últimos 4 dígitos de tu WhatsApp' : ''
                }:
                  </p>
                  <div style="display: flex; flex-wrap: wrap; gap: 0.55rem; align-items: center">
                    ${
                      requireLast4
                        ? `<input type="tel" inputmode="numeric" maxlength="4" class="form-input tabular-nums" id="cancel-last4-input" placeholder="Últimos 4 dígitos" style="max-width: 170px; padding: 0.5rem 0.7rem; font-size: 0.86rem" />`
                        : ''
                    }
                    <button type="button" class="btn btn--danger btn--sm" id="btn-confirm-cancel-bk">Confirmar cancelación</button>
                    <button type="button" class="btn btn--ghost btn--sm" id="btn-abort-cancel-bk">Volver</button>
                  </div>
                </div>`
              : ''
          }

          ${
            isEditing
              ? `<div style="margin-top: 1rem; padding-top: 1rem; border-top: 1px solid var(--border-dark)">
                  <div style="display: flex; gap: 0.6rem; flex-wrap: wrap; margin-bottom: 0.8rem">
                    <input type="date" class="form-input" style="max-width: 190px" id="resched-date-input" value="${esc(
                      state.rescheduleDate || bk.date
                    )}" min="${esc(todayStr)}" max="${esc(maxDateStr)}" />
                    <button type="button" class="btn btn--ghost btn--sm" id="btn-cancel-resched">Volver</button>
                  </div>
                  <div class="slots-grid" id="resched-slots-grid">
                    ${
                      state.rescheduleSlots.length > 0
                        ? state.rescheduleSlots
                            .map(
                              (sl) => `
                              <button type="button" class="slot-btn tabular-nums ${
                                state.rescheduleTime === sl.time ? 'is-selected' : ''
                              }" data-resched-time="${esc(sl.time)}">${esc(sl.time)}</button>
                            `
                            )
                            .join('')
                        : `<span style="grid-column: 1 / -1; font-size: 0.84rem; color: var(--ink-light-muted)">No hay horarios libres ese día. Elegí otra fecha (${esc(
                            openDaysLabel
                          )}).</span>`
                    }
                  </div>
                  <div style="margin-top: 0.9rem; display: flex; flex-wrap: wrap; gap: 0.6rem; align-items: center">
                    ${
                      requireLast4
                        ? `<input type="tel" inputmode="numeric" maxlength="4" class="form-input tabular-nums" id="resched-last4-input" placeholder="Últimos 4 del WhatsApp" style="max-width: 190px; padding: 0.5rem 0.7rem; font-size: 0.86rem" />`
                        : ''
                    }
                    <button type="button" class="btn btn--accent btn--sm" id="btn-confirm-resched" ${
                      !state.rescheduleTime ? 'disabled' : ''
                    }>Guardar nuevo horario</button>
                  </div>
                </div>`
              : ''
          }
        </div>
      `;
    })
    .join('');

  box.innerHTML = loyaltyCardHtml + cardsHtml;

  box.querySelectorAll('[data-cancel-code]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const code = btn.dataset.cancelCode;
      if (requireLast4) {
        state.reschedulingCode = null;
        state.pendingCancelCode = code;
        renderLookupCards(bookings, originalQuery);
        document.getElementById('cancel-last4-input')?.focus();
        return;
      }
      if (!confirm(`¿Seguro que querés cancelar el turno ${code}?`)) return;
      btn.disabled = true;
      try {
        await cancelBooking(code, {
          phoneLast4: state.lookupLast4,
          manageToken: state.lookupManageToken,
        });
        showToast(`Turno ${code} cancelado correctamente.`, 'success');
        await runLookup(originalQuery, state.lookupManageToken);
        if (state.step === 3) loadSlotsForSelectedDate();
      } catch (err) {
        showToast(err.message, 'error');
        btn.disabled = false;
      }
    });
  });

  const confirmCancelBtn = document.getElementById('btn-confirm-cancel-bk');
  if (confirmCancelBtn && state.pendingCancelCode) {
    confirmCancelBtn.addEventListener('click', async () => {
      const code = state.pendingCancelCode;
      const last4 = (document.getElementById('cancel-last4-input')?.value || '').replace(/\D/g, '');
      if (last4.length !== 4) {
        showToast('Ingresá los últimos 4 dígitos de tu WhatsApp.', 'error');
        return;
      }
      confirmCancelBtn.disabled = true;
      try {
        await cancelBooking(code, { phoneLast4: last4, manageToken: state.lookupManageToken });
        state.lookupLast4 = last4;
        state.pendingCancelCode = null;
        showToast(`Turno ${code} cancelado correctamente.`, 'success');
        await runLookup(originalQuery, state.lookupManageToken);
        if (state.step === 3) loadSlotsForSelectedDate();
      } catch (err) {
        showToast(err.message, 'error');
        confirmCancelBtn.disabled = false;
      }
    });
  }

  const abortCancelBtn = document.getElementById('btn-abort-cancel-bk');
  if (abortCancelBtn) {
    abortCancelBtn.addEventListener('click', () => {
      state.pendingCancelCode = null;
      renderLookupCards(bookings, originalQuery);
    });
  }

  box.querySelectorAll('[data-start-reschedule]').forEach((btn) => {
    btn.addEventListener('click', async () => {
      state.pendingCancelCode = null;
      state.reschedulingCode = btn.dataset.startReschedule;
      state.rescheduleDate = btn.dataset.date;
      state.rescheduleTime = null;
      await loadRescheduleSlots(btn.dataset.srv, btn.dataset.barber, btn.dataset.id);
      renderLookupCards(bookings, originalQuery);
    });
  });

  if (state.reschedulingCode) {
    wireRescheduleControls(bookings, originalQuery);
  }
}

async function loadRescheduleSlots(serviceId, barberId, excludeBookingId) {
  try {
    const avail = await getAvailability({
      date: state.rescheduleDate,
      serviceId,
      barberId,
      excludeBookingId,
    });
    state.rescheduleSlots = avail.slots || [];
  } catch {
    state.rescheduleSlots = [];
  }
}

function wireRescheduleControls(bookings, originalQuery) {
  const bk = bookings.find((b) => b.code === state.reschedulingCode);
  if (!bk) return;

  const dateInput = document.getElementById('resched-date-input');
  if (dateInput) {
    dateInput.addEventListener('change', async () => {
      state.rescheduleDate = dateInput.value;
      state.rescheduleTime = null;
      await loadRescheduleSlots(bk.serviceId, bk.barberId, bk.id);
      renderLookupCards(bookings, originalQuery);
    });
  }

  document.querySelectorAll('[data-resched-time]').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.rescheduleTime = btn.dataset.reschedTime;
      renderLookupCards(bookings, originalQuery);
    });
  });

  const cancelBtn = document.getElementById('btn-cancel-resched');
  if (cancelBtn) {
    cancelBtn.addEventListener('click', () => {
      state.reschedulingCode = null;
      renderLookupCards(bookings, originalQuery);
    });
  }

  const confirmBtn = document.getElementById('btn-confirm-resched');
  if (confirmBtn) {
    confirmBtn.addEventListener('click', async () => {
      const requireLast4 = needsPhoneVerification();
      const inputLast4 = requireLast4
        ? (document.getElementById('resched-last4-input')?.value || '').replace(/\D/g, '')
        : state.lookupLast4;
      if (requireLast4 && inputLast4.length !== 4) {
        showToast('Ingresá los últimos 4 dígitos de tu WhatsApp.', 'error');
        return;
      }

      confirmBtn.disabled = true;
      confirmBtn.textContent = 'Guardando...';
      try {
        await rescheduleBooking(bk.code, {
          date: state.rescheduleDate,
          time: state.rescheduleTime,
          barberId: bk.barberId,
          phoneLast4: inputLast4,
          manageToken: state.lookupManageToken,
        });
        if (inputLast4 && inputLast4.length === 4) state.lookupLast4 = inputLast4;
        state.reschedulingCode = null;
        showToast(`Turno ${bk.code} reprogramado.`, 'success');
        await runLookup(originalQuery, state.lookupManageToken);
        if (state.step === 3) loadSlotsForSelectedDate();
      } catch (err) {
        showToast(err.message, 'error');
        confirmBtn.disabled = false;
        confirmBtn.textContent = 'Guardar nuevo horario';
      }
    });
  }
}

init();
