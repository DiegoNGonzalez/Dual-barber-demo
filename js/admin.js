import {
  adminAdjustLoyalty,
  adminCreateBarber,
  adminCreateBlock,
  adminCreateBooking,
  adminCreateReview,
  adminCreateService,
  adminDeleteBlock,
  adminDeleteBooking,
  adminDeleteReview,
  adminDeleteService,
  adminImportBackup,
  adminLogin,
  adminResetDemo,
  adminRunReminderSweep,
  adminSendReminder,
  adminSyncGoogleReviews,
  adminUpdateBarber,
  adminUpdateBooking,
  adminUpdateReview,
  adminUpdateService,
  adminUpdateSettings,
  getAdminState,
  getAdminToken,
  getAvailability,
  isLocalFallbackMode,
  setAdminToken,
} from './api.js';
import { DEFAULT_PUBLIC_SITE_URL } from './domain.mjs';
import {
  ICONS,
  addDays,
  buildWhatsAppUrl,
  calcCashPrice,
  esc,
  formatARS,
  formatDateLong,
  formatDateShort,
  getBuenosAiresNow,
  showToast,
  statusLabel,
} from './utils.js';

const adminState = {
  data: null,
  activeTab: 'agenda',
  agendaScope: 'upcoming', // today | tomorrow | upcoming | all | date
  agendaCustomDate: '',
  agendaBarberFilter: 'all',
  cajaPeriod: 'month', // today | week | month | all
};

let reloadManualSlotsFn = null;

async function runAdminAction(triggerEl, asyncFn, { loadingText = '' } = {}) {
  const prevDisabled = triggerEl ? triggerEl.disabled : false;
  const prevText = triggerEl && loadingText ? triggerEl.textContent : '';
  if (triggerEl) {
    triggerEl.disabled = true;
    if (loadingText) triggerEl.textContent = loadingText;
  }
  try {
    return await asyncFn();
  } catch (err) {
    if (err && err.status === 401) {
      setAdminToken('');
      showLoginScreen();
      showToast('Tu sesión venció. Ingresá tu PIN nuevamente.', 'error');
    } else {
      showToast(err?.message || 'Ocurrió un error. Intentá de nuevo.', 'error');
    }
    return undefined;
  } finally {
    if (triggerEl && triggerEl.isConnected) {
      triggerEl.disabled = prevDisabled;
      if (loadingText) triggerEl.textContent = prevText;
    }
  }
}

// ==========================================
// INICIALIZACIÓN & LOGIN
// ==========================================
async function init() {
  setupLoginForm();
  setupNavigation();
  setupManualBookingModal();
  setupNotifyPreviewModal();

  document.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape') return;
    ['modal-manual-booking', 'modal-notify-preview'].forEach((id) => {
      const el = document.getElementById(id);
      if (el && el.classList.contains('is-open')) {
        el.classList.remove('is-open');
        el.setAttribute('aria-hidden', 'true');
      }
    });
  });

  if (getAdminToken()) {
    try {
      await loadAndShowDashboard();
      return;
    } catch {
      setAdminToken('');
    }
  }
  showLoginScreen();
}

function showLoginScreen() {
  document.getElementById('admin-login-screen').style.display = 'flex';
  document.getElementById('admin-app').style.display = 'none';
  const hint = document.getElementById('admin-login-hint');
  if (hint) hint.style.display = isLocalFallbackMode() ? 'block' : 'none';
  document.getElementById('admin-pin-input').focus();
}

async function loadAndShowDashboard() {
  adminState.data = await getAdminState();
  document.getElementById('admin-login-screen').style.display = 'none';
  document.getElementById('admin-app').style.display = 'block';

  const modeBadge = document.getElementById('storage-mode-badge');
  modeBadge.textContent = isLocalFallbackMode()
    ? 'Modo Demo Local (navegador)'
    : 'Base de datos conectada';

  renderCurrentTab();
}

function setupLoginForm() {
  const form = document.getElementById('admin-login-form');
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const pin = document.getElementById('admin-pin-input').value.trim();
    const btn = document.getElementById('btn-admin-login');
    btn.disabled = true;
    btn.textContent = 'Verificando...';
    try {
      await adminLogin(pin);
      document.getElementById('admin-pin-input').value = '';
      await loadAndShowDashboard();
      showToast('Bienvenido al panel de Dual Barber.', 'success');
    } catch (err) {
      const hint = document.getElementById('admin-login-hint');
      if (hint) hint.style.display = isLocalFallbackMode() ? 'block' : 'none';
      showToast(err.message || 'PIN incorrecto.', 'error');
    } finally {
      btn.disabled = false;
      btn.textContent = 'Ingresar al panel';
    }
  });

  document.getElementById('btn-admin-logout').addEventListener('click', () => {
    setAdminToken('');
    showLoginScreen();
  });
}

function setupNavigation() {
  const allTabBtns = document.querySelectorAll('[data-tab]');
  allTabBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      adminState.activeTab = btn.dataset.tab;
      allTabBtns.forEach((b) => b.classList.toggle('is-active', b.dataset.tab === adminState.activeTab));
      renderCurrentTab();
    });
  });
}

async function refreshState() {
  try {
    adminState.data = await getAdminState();
    renderCurrentTab();
  } catch (err) {
    if (err && err.status === 401) {
      setAdminToken('');
      showLoginScreen();
      showToast('Tu sesión venció. Ingresá tu PIN nuevamente.', 'error');
    } else {
      throw err;
    }
  }
}

function renderCurrentTab() {
  const main = document.getElementById('admin-main-content');
  if (!adminState.data) return;

  switch (adminState.activeTab) {
    case 'agenda':
      renderAgendaTab(main);
      break;
    case 'notificaciones':
      renderNotificationsTab(main);
      break;
    case 'caja':
      renderCajaTab(main);
      break;
    case 'servicios':
      renderServicesTab(main);
      break;
    case 'equipo':
      renderTeamAndBlocksTab(main);
      break;
    case 'clientes':
      renderClientsTab(main);
      break;
    case 'config':
      renderConfigTab(main);
      break;
  }
}

// ==========================================
// TAB 1: AGENDA & TURNOS
// ==========================================
function renderAgendaTab(container) {
  const { bookings, barbers, settings } = adminState.data;
  const today = getBuenosAiresNow().dateStr;
  const tomorrow = addDays(today, 1);

  const todayBookings = bookings.filter(
    (b) => b.date === today && b.status !== 'cancelled' && b.status !== 'no_show'
  );
  const upcomingConfirmed = bookings.filter((b) => b.date >= today && b.status === 'confirmed');
  const todayRevenue = bookings
    .filter((b) => b.date === today && b.status === 'completed')
    .reduce((acc, b) => acc + Number(b.finalAmount ?? b.price), 0);
  const totalCompletedMonth = bookings.filter(
    (b) => b.date.slice(0, 7) === today.slice(0, 7) && b.status === 'completed'
  ).length;

  let list = [...bookings];
  if (adminState.agendaScope === 'today') {
    list = list.filter((b) => b.date === today);
  } else if (adminState.agendaScope === 'tomorrow') {
    list = list.filter((b) => b.date === tomorrow);
  } else if (adminState.agendaScope === 'upcoming') {
    list = list.filter((b) => b.date >= today);
  } else if (adminState.agendaScope === 'date' && adminState.agendaCustomDate) {
    list = list.filter((b) => b.date === adminState.agendaCustomDate);
  }

  if (adminState.agendaBarberFilter !== 'all') {
    list = list.filter((b) => b.barberId === adminState.agendaBarberFilter);
  }

  list.sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));

  container.innerHTML = `
    <div class="admin-topbar">
      <div>
        <h1>Agenda de turnos</h1>
        <p class="admin-topbar__sub">${esc(formatDateLong(today))} · ${esc(settings.address)}</p>
      </div>
      <div style="display: flex; gap: 0.6rem; flex-wrap: wrap">
        <button type="button" class="btn btn--outline-light btn--sm" id="btn-refresh-agenda">Actualizar</button>
        <button type="button" class="btn btn--accent btn--sm" id="btn-open-manual-booking">+ Nuevo turno manual</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-card__label">Turnos hoy</div>
        <div class="kpi-card__value tabular-nums">${todayBookings.length}</div>
        <div class="kpi-card__note">${todayBookings.filter((b) => b.status === 'confirmed').length} por atender</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card__label">Próximos confirmados</div>
        <div class="kpi-card__value tabular-nums">${upcomingConfirmed.length}</div>
        <div class="kpi-card__note">Agenda online + manual</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card__label">Cobrado hoy</div>
        <div class="kpi-card__value tabular-nums" style="color: var(--accent)">${formatARS(todayRevenue)}</div>
        <div class="kpi-card__note">Incluye desc. efectivo</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card__label">Completados (mes)</div>
        <div class="kpi-card__value tabular-nums">${totalCompletedMonth}</div>
        <div class="kpi-card__note">Sin comisiones externas</div>
      </div>
    </div>

    <div class="toolbar">
      <div class="filter-group">
        <button type="button" class="pill-btn ${adminState.agendaScope === 'upcoming' ? 'is-active' : ''}" data-scope="upcoming">Próximos</button>
        <button type="button" class="pill-btn ${adminState.agendaScope === 'today' ? 'is-active' : ''}" data-scope="today">Hoy</button>
        <button type="button" class="pill-btn ${adminState.agendaScope === 'tomorrow' ? 'is-active' : ''}" data-scope="tomorrow">Mañana</button>
        <button type="button" class="pill-btn ${adminState.agendaScope === 'all' ? 'is-active' : ''}" data-scope="all">Historial</button>
        <input type="date" class="form-input" id="agenda-date-filter" style="width: auto; padding: 0.42rem 0.65rem; font-size: 0.82rem" value="${esc(
          adminState.agendaCustomDate || today
        )}" />
      </div>

      <div class="filter-group">
        <button type="button" class="pill-btn ${adminState.agendaBarberFilter === 'all' ? 'is-active' : ''}" data-bfilter="all">Todos</button>
        ${barbers
          .map(
            (b) => `
            <button type="button" class="pill-btn ${
              adminState.agendaBarberFilter === b.id ? 'is-active' : ''
            }" data-bfilter="${esc(b.id)}">${esc(b.nickname || b.name)}</button>
          `
          )
          .join('')}
      </div>
    </div>

    <div class="agenda-list">
      ${
        list.length === 0
          ? `<div class="admin-card" style="text-align: center; color: var(--ink-light-secondary); padding: 2.5rem">
              No hay turnos para este filtro. Podés crear un turno manual con el botón superior.
            </div>`
          : list.map((bk) => renderAgendaRow(bk, settings)).join('')
      }
    </div>
  `;

  container.querySelector('#btn-refresh-agenda').addEventListener('click', (e) => {
    runAdminAction(e.currentTarget, refreshState, { loadingText: 'Actualizando...' });
  });
  container.querySelector('#btn-open-manual-booking').addEventListener('click', openManualBookingModal);

  container.querySelectorAll('[data-scope]').forEach((btn) => {
    btn.addEventListener('click', () => {
      adminState.agendaScope = btn.dataset.scope;
      renderAgendaTab(container);
    });
  });

  container.querySelector('#agenda-date-filter').addEventListener('change', (e) => {
    adminState.agendaCustomDate = e.target.value;
    adminState.agendaScope = 'date';
    renderAgendaTab(container);
  });

  container.querySelectorAll('[data-bfilter]').forEach((btn) => {
    btn.addEventListener('click', () => {
      adminState.agendaBarberFilter = btn.dataset.bfilter;
      renderAgendaTab(container);
    });
  });

  const formatLoyaltyToast = (res, baseMsg) => {
    const acc = res?.loyaltyAccount;
    if (!acc) return baseMsg;
    if (acc.stamps === 0 && acc.completedCycles > 0) {
      return `${baseMsg} · Ciclo 10/10 completado. Tarjeta Dual reiniciada a 0/10.`;
    }
    return `${baseMsg} · Tarjeta Dual: ${acc.stamps}/10 sellos.`;
  };

  container.querySelectorAll('[data-checkout-free]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.checkoutFree;
      runAdminAction(
        btn,
        async () => {
          const res = await adminUpdateBooking(id, {
            status: 'completed',
            paymentMethod: 'tarjeta_dual',
            finalAmount: 0,
          });
          showToast(formatLoyaltyToast(res, '10° corte GRATIS canjeado ($0)'), 'success');
          await refreshState();
        },
        { loadingText: 'Guardando...' }
      );
    });
  });

  container.querySelectorAll('[data-checkout-cash]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.checkoutCash;
      const amount = Number(btn.dataset.amount);
      runAdminAction(
        btn,
        async () => {
          const res = await adminUpdateBooking(id, {
            status: 'completed',
            paymentMethod: 'efectivo',
            finalAmount: amount,
          });
          showToast(
            formatLoyaltyToast(res, `Cobro en efectivo registrado (${formatARS(amount)})`),
            'success'
          );
          await refreshState();
        },
        { loadingText: 'Cobrando...' }
      );
    });
  });

  container.querySelectorAll('[data-checkout-digital]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.checkoutDigital;
      const amount = Number(btn.dataset.amount);
      runAdminAction(
        btn,
        async () => {
          const res = await adminUpdateBooking(id, {
            status: 'completed',
            paymentMethod: 'transferencia',
            finalAmount: amount,
          });
          showToast(
            formatLoyaltyToast(res, `Cobro digital registrado (${formatARS(amount)})`),
            'success'
          );
          await refreshState();
        },
        { loadingText: 'Cobrando...' }
      );
    });
  });

  container.querySelectorAll('[data-set-status]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.id;
      const status = btn.dataset.setStatus;
      runAdminAction(btn, async () => {
        await adminUpdateBooking(id, { status });
        showToast(`Estado actualizado a ${statusLabel(status)}.`, 'info');
        await refreshState();
      });
    });
  });

  container.querySelectorAll('[data-send-reminder]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const id = btn.dataset.sendReminder;
      runAdminAction(
        btn,
        async () => {
          const res = await adminSendReminder(id);
          const count = (res.notifications || []).length;
          showToast(
            count > 0
              ? `Recordatorio enviado desde Dual Barber (${count} ${count === 1 ? 'canal' : 'canales'}).`
              : 'No hay canales activos o faltan datos de contacto en este turno.',
            count > 0 ? 'success' : 'info'
          );
          await refreshState();
        },
        { loadingText: 'Enviando...' }
      );
    });
  });

  container.querySelectorAll('[data-delete-bk]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!confirm('¿Eliminar este turno del registro?')) return;
      runAdminAction(btn, async () => {
        await adminDeleteBooking(btn.dataset.deleteBk);
        showToast('Turno eliminado.', 'info');
        await refreshState();
      });
    });
  });
}

function renderAgendaRow(bk, settings) {
  const waMsg = `Hola ${bk.clientName}. Te recordamos tu turno en Dual Barber (${settings.address}) el ${formatDateShort(
    bk.date
  )} a las ${bk.time} hs con ${bk.barberName} (${bk.serviceName}). Te esperamos.`;
  const waLink = bk.clientPhone ? buildWhatsAppUrl(bk.clientPhone, waMsg) : '';
  const cashAmount = bk.cashPrice ?? calcCashPrice(bk.price, settings.cashDiscountPercent, true);
  const halfAmount = bk.effectivePrice ?? Math.round(Number(bk.price || 0) * 0.5);

  let priceMetaHtml = ` · Lista ${formatARS(bk.price)} / Efvo ${formatARS(cashAmount)}`;
  if (bk.status === 'completed') {
    const methodLabel = bk.paymentMethod === 'tarjeta_dual' ? 'Tarjeta Dual · Gratis' : bk.paymentMethod || 'local';
    priceMetaHtml = ` · <span style="color: var(--accent)">Cobrado ${formatARS(
      bk.finalAmount ?? bk.price
    )} (${esc(methodLabel)})</span>`;
  } else if (bk.loyaltyBenefit === 'free') {
    priceMetaHtml = ` · <span style="color: var(--accent)"><strong>10° corte GRATIS ($0)</strong></span>`;
  } else if (bk.loyaltyBenefit === 'half_off') {
    priceMetaHtml = ` · <span style="color: var(--accent)"><strong>5° corte 50% OFF: ${formatARS(
      halfAmount
    )}</strong> (no acum. efvo.)</span>`;
  }

  let checkoutButtonsHtml = `
    <button type="button" class="btn btn--accent btn--sm" data-checkout-cash="${esc(
      bk.id
    )}" data-amount="${cashAmount}">
      Cobrar Efvo (${formatARS(cashAmount)})
    </button>
    <button type="button" class="btn btn--outline-light btn--sm" data-checkout-digital="${esc(
      bk.id
    )}" data-amount="${bk.price}">
      Transf/Tarj (${formatARS(bk.price)})
    </button>
  `;

  if (bk.loyaltyBenefit === 'free') {
    checkoutButtonsHtml = `
      <button type="button" class="btn btn--accent btn--sm" data-checkout-free="${esc(bk.id)}">
        Canjear 10° corte ($0)
      </button>
    `;
  } else if (bk.loyaltyBenefit === 'half_off') {
    checkoutButtonsHtml = `
      <button type="button" class="btn btn--accent btn--sm" data-checkout-cash="${esc(
        bk.id
      )}" data-amount="${halfAmount}">
        50% OFF Efvo (${formatARS(halfAmount)})
      </button>
      <button type="button" class="btn btn--outline-light btn--sm" data-checkout-digital="${esc(
        bk.id
      )}" data-amount="${halfAmount}">
        50% OFF Transf/Tarj (${formatARS(halfAmount)})
      </button>
    `;
  }

  return `
    <div class="agenda-item">
      <div class="agenda-item__time">
        <span class="agenda-item__hour tabular-nums">${esc(bk.time)}</span>
        <span class="agenda-item__date">${esc(formatDateShort(bk.date))}</span>
      </div>

      <div>
        <div class="agenda-item__client">
          <span>${esc(bk.clientName)}</span>
          <span class="status-pill status-pill--${esc(bk.status)}">${esc(statusLabel(bk.status))}</span>
          ${bk.loyaltyLabel ? `<span class="loyalty-badge-pill">${esc(bk.loyaltyLabel)}</span>` : ''}
          <span style="font-size: 0.76rem; color: var(--ink-light-muted)" class="tabular-nums">${esc(bk.code)}</span>
          ${
            bk.reminderSentAt
              ? `<span style="font-size: 0.72rem; color: var(--status-success)">${ICONS.check(12)} Recordatorio enviado</span>`
              : ''
          }
          ${
            bk.loyaltyStampAwarded
              ? `<span style="font-size: 0.72rem; color: var(--accent)">${ICONS.star(12, true)} Sello acreditado</span>`
              : ''
          }
        </div>
        <div class="agenda-item__meta">
          <strong>${esc(bk.serviceName)}</strong> (${bk.durationMinutes} min) · Barbero: <strong>${esc(
    bk.barberName
  )}</strong>
          ${bk.clientPhone ? ` · Tel: ${esc(bk.clientPhone)}` : ''}
          ${priceMetaHtml}
        </div>
        ${
          bk.notes
            ? `<div style="font-size: 0.8rem; color: var(--accent); margin-top: 0.25rem">Nota: ${esc(
                bk.notes
              )}</div>`
            : ''
        }
      </div>

      <div class="agenda-item__actions">
        ${
          bk.status === 'confirmed' || bk.status === 'in_progress'
            ? `
              <button type="button" class="btn btn--outline-light btn--sm" data-send-reminder="${esc(bk.id)}">
                Recordar ahora
              </button>
              ${checkoutButtonsHtml}
              <button type="button" class="btn btn--outline-light btn--sm" data-id="${esc(
                bk.id
              )}" data-set-status="no_show">Ausente</button>
              <button type="button" class="btn btn--danger btn--sm" data-id="${esc(
                bk.id
              )}" data-set-status="cancelled">Cancelar</button>
            `
            : `
              ${
                waLink
                  ? `<a href="${esc(waLink)}" target="_blank" rel="noopener noreferrer" class="btn btn--outline-light btn--sm">Chat WA</a>`
                  : ''
              }
              <button type="button" class="btn btn--ghost btn--sm" data-delete-bk="${esc(bk.id)}">Eliminar</button>
            `
        }
      </div>
    </div>
  `;
}

// ==========================================
// TAB: NOTIFICACIONES AUTOMÁTICAS (BARBERÍA -> CLIENTE)
// ==========================================
function renderNotificationsTab(container) {
  const { settings, notifications = [], notificationProviders = {} } = adminState.data;
  const ntf = settings.notifications || {
    emailEnabled: true,
    whatsappEnabled: true,
    sendConfirmation: true,
    sendReminder: true,
    reminderHoursBefore: 2,
    publicSiteUrl: DEFAULT_PUBLIC_SITE_URL,
  };

  const eventLabel = (ev) => {
    switch (ev) {
      case 'confirmation':
        return 'Confirmación';
      case 'reminder':
        return 'Recordatorio';
      case 'rescheduled':
        return 'Reprogramación';
      case 'cancelled':
        return 'Cancelación';
      default:
        return ev;
    }
  };

  const statusBadge = (st) => {
    if (st === 'sent') return `<span class="status-pill status-pill--confirmed">Enviado</span>`;
    if (st === 'failed') return `<span class="status-pill status-pill--cancelled">Error</span>`;
    return `<span class="status-pill status-pill--completed">Vista previa demo</span>`;
  };

  container.innerHTML = `
    <div class="admin-topbar">
      <div>
        <h1>Notificaciones automáticas</h1>
        <p class="admin-topbar__sub">
          Confirmaciones y recordatorios enviados desde Dual Barber hacia el cliente por Email (Resend) y WhatsApp oficial (Meta).
        </p>
      </div>
      <button type="button" class="btn btn--accent btn--sm" id="btn-run-reminder-sweep">
        Ejecutar recordatorios pendientes ahora
      </button>
    </div>

    <div class="admin-grid-2">
      <div class="admin-card">
        <div class="admin-card__title">
          <span>Email automático (Resend)</span>
          <span class="status-pill ${
            notificationProviders.emailConfigured ? 'status-pill--confirmed' : 'status-pill--completed'
          }">${notificationProviders.emailConfigured ? 'Conectado' : 'Modo vista previa'}</span>
        </div>
        <p style="font-size: 0.84rem; color: var(--ink-light-secondary); line-height: 1.55">
          ${
            notificationProviders.emailConfigured
              ? `Activo desde <strong>${esc(notificationProviders.emailFrom)}</strong>. Los clientes reciben confirmación HTML + recordatorio automático.`
              : 'Plan gratuito hasta 3.000 mails/mes. En producción solo se carga <code>RESEND_API_KEY</code> en el archivo <code>.env</code> del servidor.'
          }
        </p>
      </div>

      <div class="admin-card">
        <div class="admin-card__title">
          <span>WhatsApp oficial (Meta Cloud API)</span>
          <span class="status-pill ${
            notificationProviders.whatsappConfigured ? 'status-pill--confirmed' : 'status-pill--completed'
          }">${notificationProviders.whatsappConfigured ? 'Conectado' : 'Modo vista previa'}</span>
        </div>
        <p style="font-size: 0.84rem; color: var(--ink-light-secondary); line-height: 1.55">
          ${
            notificationProviders.whatsappConfigured
              ? 'Conectado al número oficial de WhatsApp Business de Dual Barber sin riesgo de bloqueos.'
              : 'Envía avisos oficiales desde el número de la barbería. En producción se cargan <code>WHATSAPP_ACCESS_TOKEN</code> y <code>WHATSAPP_PHONE_NUMBER_ID</code> en <code>.env</code>.'
          }
        </p>
      </div>
    </div>

    <form class="admin-card" id="notifications-config-form">
      <h2 class="admin-card__title">Reglas de envío automático</h2>
      <div class="form-grid">
        <div class="form-field">
          <label class="form-label">Anticipación del recordatorio automático</label>
          <select class="form-input" name="reminderHoursBefore">
            ${[1, 2, 3, 12, 24]
              .map(
                (h) =>
                  `<option value="${h}" ${Number(ntf.reminderHoursBefore || 2) === h ? 'selected' : ''}>${h} ${
                    h === 1 ? 'hora' : 'horas'
                  } antes del turno</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">URL pública del sitio (para botón Reprogramar)</label>
          <input class="form-input" name="publicSiteUrl" value="${esc(
            ntf.publicSiteUrl || DEFAULT_PUBLIC_SITE_URL
          )}" />
        </div>
        <div class="form-field form-field--full" style="display: flex; flex-wrap: wrap; gap: 1.3rem; flex-direction: row; padding-top: 0.35rem; font-size: 0.86rem">
          <label style="display: inline-flex; align-items: center; gap: 0.45rem; cursor: pointer">
            <input type="checkbox" name="emailEnabled" ${ntf.emailEnabled ? 'checked' : ''} /> Canal Email activo
          </label>
          <label style="display: inline-flex; align-items: center; gap: 0.45rem; cursor: pointer">
            <input type="checkbox" name="whatsappEnabled" ${ntf.whatsappEnabled ? 'checked' : ''} /> Canal WhatsApp activo
          </label>
          <label style="display: inline-flex; align-items: center; gap: 0.45rem; cursor: pointer">
            <input type="checkbox" name="sendConfirmation" ${ntf.sendConfirmation ? 'checked' : ''} /> Confirmación al instante
          </label>
          <label style="display: inline-flex; align-items: center; gap: 0.45rem; cursor: pointer">
            <input type="checkbox" name="sendReminder" ${ntf.sendReminder ? 'checked' : ''} /> Recordatorio automático antes del turno
          </label>
        </div>
      </div>
      <div style="margin-top: 1.1rem">
        <button type="submit" class="btn btn--primary btn--sm">Guardar reglas de notificación</button>
      </div>
    </form>

    <div class="admin-card">
      <h2 class="admin-card__title">Historial de avisos enviados (${notifications.length})</h2>
      ${
        notifications.length === 0
          ? `<p style="font-size: 0.86rem; color: var(--ink-light-muted)">Todavía no se enviaron notificaciones. Agendá un turno o tocá “Recordar ahora” desde la Agenda.</p>`
          : `<div class="agenda-list">
              ${notifications
                .map(
                  (n) => `
                  <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0.9rem; padding: 0.95rem 1.05rem; background: var(--bg-surface); border: 1px solid var(--border-dark); border-radius: var(--radius-xs)">
                    <div style="min-width: 0; flex: 1">
                      <div style="display: flex; flex-wrap: wrap; align-items: center; gap: 0.5rem">
                        <strong>${esc(n.clientName)}</strong>
                        <span style="font-size: 0.74rem; padding: 0.18rem 0.5rem; border-radius: 3px; background: var(--bg-obsidian); border: 1px solid var(--border-dark); color: var(--accent); font-weight: 700; text-transform: uppercase">${
                          n.channel === 'email' ? 'Email' : 'WhatsApp'
                        }</span>
                        <span style="font-size: 0.78rem; color: var(--ink-light-secondary)">${esc(
                          eventLabel(n.event)
                        )} · <span class="tabular-nums">${esc(n.bookingCode)}</span></span>
                        ${statusBadge(n.status)}
                      </div>
                      <div style="font-size: 0.82rem; color: var(--ink-light-muted); margin-top: 0.25rem">
                        Para: <strong style="color: var(--ink-light-secondary)">${esc(n.recipient)}</strong>
                        · ${esc(n.subject)}
                      </div>
                      ${
                        n.error
                          ? `<div style="font-size: 0.78rem; color: #e6887c; margin-top: 0.25rem">${esc(n.error)}</div>`
                          : ''
                      }
                    </div>
                    <button type="button" class="btn btn--outline-light btn--sm" data-preview-ntf="${esc(n.id)}">
                      Ver mensaje
                    </button>
                  </div>
                `
                )
                .join('')}
            </div>`
      }
    </div>
  `;

  container.querySelector('#notifications-config-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    runAdminAction(submitBtn, async () => {
      const fd = new FormData(form);
      await adminUpdateSettings({
        notifications: {
          emailEnabled: form.querySelector('[name="emailEnabled"]').checked,
          whatsappEnabled: form.querySelector('[name="whatsappEnabled"]').checked,
          sendConfirmation: form.querySelector('[name="sendConfirmation"]').checked,
          sendReminder: form.querySelector('[name="sendReminder"]').checked,
          reminderHoursBefore: Number(fd.get('reminderHoursBefore') || 2),
          publicSiteUrl: String(fd.get('publicSiteUrl') || '').trim(),
        },
      });
      showToast('Reglas de notificaciones actualizadas.', 'success');
      await refreshState();
    });
  });

  container.querySelector('#btn-run-reminder-sweep').addEventListener('click', (e) => {
    runAdminAction(
      e.currentTarget,
      async () => {
        const res = await adminRunReminderSweep();
        showToast(
          res.sentBookings > 0
            ? `Se dispararon recordatorios automáticos para ${res.sentBookings} turno(s) próximos.`
            : `Revisados ${res.checked} turnos confirmados: ninguno está dentro de la ventana de ${
                ntf.reminderHoursBefore || 2
              } hs sin recordar.`,
          res.sentBookings > 0 ? 'success' : 'info'
        );
        await refreshState();
      },
      { loadingText: 'Revisando...' }
    );
  });

  container.querySelectorAll('[data-preview-ntf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const n = notifications.find((x) => x.id === btn.dataset.previewNtf);
      if (n) openNotifyPreviewModal(n);
    });
  });
}

// ==========================================
// TAB 2: CAJA Y MÉTRICAS
// ==========================================
function renderCajaTab(container) {
  const { bookings, barbers, settings } = adminState.data;
  const today = getBuenosAiresNow().dateStr;
  const weekStart = addDays(today, -6);
  const monthPrefix = today.slice(0, 7);
  const discount = Number(settings?.cashDiscountPercent || 10);

  const completed = bookings.filter((b) => {
    if (b.status !== 'completed') return false;
    if (adminState.cajaPeriod === 'today') return b.date === today;
    if (adminState.cajaPeriod === 'week') return b.date >= weekStart && b.date <= today;
    if (adminState.cajaPeriod === 'month') return String(b.date || '').slice(0, 7) === monthPrefix;
    return true;
  });

  const totalRev = completed.reduce((s, b) => s + Number(b.finalAmount ?? b.price), 0);
  const cashRev = completed
    .filter((b) => b.paymentMethod === 'efectivo')
    .reduce((s, b) => s + Number(b.finalAmount ?? b.price), 0);
  const digitalRev = totalRev - cashRev;
  const avgTicket = completed.length ? Math.round(totalRev / completed.length) : 0;

  const byBarber = barbers.map((barber) => {
    const mine = completed.filter((b) => b.barberId === barber.id);
    const rev = mine.reduce((s, b) => s + Number(b.finalAmount ?? b.price), 0);
    return { barber, count: mine.length, rev };
  });

  const byServiceMap = {};
  for (const bk of completed) {
    if (!byServiceMap[bk.serviceName]) byServiceMap[bk.serviceName] = { count: 0, rev: 0 };
    byServiceMap[bk.serviceName].count++;
    byServiceMap[bk.serviceName].rev += Number(bk.finalAmount ?? bk.price);
  }

  const periodLabels = {
    today: 'Hoy',
    week: 'Últimos 7 días',
    month: 'Este mes',
    all: 'Todo el historial',
  };

  container.innerHTML = `
    <div class="admin-topbar">
      <div>
        <h1>Caja y métricas</h1>
        <p class="admin-topbar__sub">Control directo de facturación por medio de pago y profesional (${esc(
          periodLabels[adminState.cajaPeriod] || 'Este mes'
        )}).</p>
      </div>
      <div class="filter-group">
        ${Object.entries(periodLabels)
          .map(
            ([key, label]) => `
            <button type="button" class="pill-btn ${
              adminState.cajaPeriod === key ? 'is-active' : ''
            }" data-caja-period="${key}">${label}</button>
          `
          )
          .join('')}
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-card__label">Facturación cobrada</div>
        <div class="kpi-card__value tabular-nums" style="color: var(--accent)">${formatARS(totalRev)}</div>
        <div class="kpi-card__note">${completed.length} servicios cobrados</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card__label">Efectivo (${discount}% OFF)</div>
        <div class="kpi-card__value tabular-nums">${formatARS(cashRev)}</div>
        <div class="kpi-card__note">Caja física en local</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card__label">Transferencia / Tarjeta</div>
        <div class="kpi-card__value tabular-nums">${formatARS(digitalRev)}</div>
        <div class="kpi-card__note">Cobros digitales</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-card__label">Ticket promedio</div>
        <div class="kpi-card__value tabular-nums">${formatARS(avgTicket)}</div>
        <div class="kpi-card__note">Por cliente atendido</div>
      </div>
    </div>

    <div class="admin-grid-2">
      <div class="admin-card">
        <h2 class="admin-card__title">Rendimiento por barbero</h2>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Barbero</th><th>Cortes</th><th>Facturación</th></tr>
            </thead>
            <tbody>
              ${byBarber
                .map(
                  (row) => `
                  <tr>
                    <td><strong>${esc(row.barber.name)}</strong></td>
                    <td class="tabular-nums">${row.count}</td>
                    <td class="tabular-nums"><strong>${formatARS(row.rev)}</strong></td>
                  </tr>
                `
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </div>

      <div class="admin-card">
        <h2 class="admin-card__title">Servicios cobrados</h2>
        <div class="data-table-wrap">
          <table class="data-table">
            <thead>
              <tr><th>Servicio</th><th>Cant.</th><th>Total</th></tr>
            </thead>
            <tbody>
              ${
                Object.keys(byServiceMap).length === 0
                  ? `<tr><td colspan="3">Todavía no hay cobros en este período.</td></tr>`
                  : Object.entries(byServiceMap)
                      .map(
                        ([name, info]) => `
                      <tr>
                        <td><strong>${esc(name)}</strong></td>
                        <td class="tabular-nums">${info.count}</td>
                        <td class="tabular-nums"><strong>${formatARS(info.rev)}</strong></td>
                      </tr>
                    `
                      )
                      .join('')
              }
            </tbody>
          </table>
        </div>
      </div>
    </div>
  `;

  container.querySelectorAll('[data-caja-period]').forEach((btn) => {
    btn.addEventListener('click', () => {
      adminState.cajaPeriod = btn.dataset.cajaPeriod;
      renderCajaTab(container);
    });
  });
}

// ==========================================
// TAB 3: SERVICIOS Y PRECIOS
// ==========================================
function renderServicesTab(container) {
  const { services, settings } = adminState.data;
  const discount = Number(settings.cashDiscountPercent || 10);

  container.innerHTML = `
    <div class="admin-topbar">
      <div>
        <h1>Servicios y precios</h1>
        <p class="admin-topbar__sub">Editá precios o duración y se actualizan al instante en la web pública.</p>
      </div>
    </div>

    ${services
      .map((srv) => {
        const cash = calcCashPrice(srv.price, discount, srv.cashDiscountEligible);
        return `
        <form class="admin-card service-edit-form" data-srv-id="${esc(srv.id)}">
          <div class="admin-card__title">
            <span>${esc(srv.name)} ${!srv.active ? '(Pausado)' : ''}</span>
            <span style="font-size: 0.82rem; color: var(--accent)" class="tabular-nums">Efectivo: ${formatARS(cash)}</span>
          </div>
          <div class="form-grid">
            <div class="form-field">
              <label class="form-label">Nombre del servicio</label>
              <input class="form-input" name="name" value="${esc(srv.name)}" required />
            </div>
            <div class="form-field">
              <label class="form-label">Precio lista (ARS)</label>
              <input class="form-input tabular-nums" type="number" name="price" value="${esc(srv.price)}" min="0" step="500" required />
            </div>
            <div class="form-field">
              <label class="form-label">Duración (minutos)</label>
              <select class="form-input" name="durationMinutes">
                ${[15, 30, 45, 60]
                  .map(
                    (m) =>
                      `<option value="${m}" ${Number(srv.durationMinutes) === m ? 'selected' : ''}>${m} min</option>`
                  )
                  .join('')}
              </select>
            </div>
            <div class="form-field">
              <label class="form-label">Etiqueta destacada (opcional)</label>
              <input class="form-input" name="badge" value="${esc(srv.badge || '')}" placeholder="Ej. Más elegido" />
            </div>
            <div class="form-field form-field--full">
              <label class="form-label">Descripción</label>
              <input class="form-input" name="description" value="${esc(srv.description || '')}" />
            </div>
          </div>
          <div style="display: flex; flex-wrap: wrap; justify-content: space-between; align-items: center; gap: 0.8rem; margin-top: 1rem">
            <div style="display: flex; gap: 1.2rem; flex-wrap: wrap; font-size: 0.84rem">
              <label style="display: inline-flex; align-items: center; gap: 0.45rem; cursor: pointer">
                <input type="checkbox" name="cashDiscountEligible" ${srv.cashDiscountEligible ? 'checked' : ''} />
                Aplica ${discount}% OFF efectivo
              </label>
              <label style="display: inline-flex; align-items: center; gap: 0.45rem; cursor: pointer">
                <input type="checkbox" name="loyaltyEligible" ${srv.loyaltyEligible !== false ? 'checked' : ''} />
                Suma sello Tarjeta Dual
              </label>
              <label style="display: inline-flex; align-items: center; gap: 0.45rem; cursor: pointer">
                <input type="checkbox" name="active" ${srv.active ? 'checked' : ''} />
                Visible en la web
              </label>
            </div>
            <div style="display: flex; gap: 0.5rem">
              <button type="button" class="btn btn--danger btn--sm" data-del-srv="${esc(srv.id)}">Eliminar</button>
              <button type="submit" class="btn btn--primary btn--sm">Guardar cambios</button>
            </div>
          </div>
        </form>
      `;
      })
      .join('')}

    <form class="admin-card" id="new-service-form">
      <h2 class="admin-card__title">+ Agregar nuevo servicio</h2>
      <div class="form-grid">
        <div class="form-field">
          <label class="form-label">Nombre *</label>
          <input class="form-input" name="name" placeholder="Ej. Perfilado de Cejas / Corte Niño" required />
        </div>
        <div class="form-field">
          <label class="form-label">Precio lista (ARS) *</label>
          <input class="form-input" type="number" name="price" placeholder="12000" min="0" step="500" required />
        </div>
        <div class="form-field">
          <label class="form-label">Duración *</label>
          <select class="form-input" name="durationMinutes">
            <option value="15">15 min</option>
            <option value="30" selected>30 min</option>
            <option value="45">45 min</option>
            <option value="60">60 min</option>
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Descripción breve</label>
          <input class="form-input" name="description" placeholder="Qué incluye este servicio..." />
        </div>
        <div class="form-field form-field--full" style="font-size: 0.84rem">
          <label style="display: inline-flex; align-items: center; gap: 0.45rem; cursor: pointer">
            <input type="checkbox" name="loyaltyEligible" checked />
            Suma sello en Tarjeta Dual (5° corte 50% OFF · 10° corte GRATIS)
          </label>
        </div>
      </div>
      <div style="margin-top: 1rem">
        <button type="submit" class="btn btn--accent btn--sm">Crear servicio</button>
      </div>
    </form>
  `;

  container.querySelectorAll('.service-edit-form').forEach((form) => {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const id = form.dataset.srvId;
      const submitBtn = form.querySelector('button[type="submit"]');
      runAdminAction(submitBtn, async () => {
        const fd = new FormData(form);
        await adminUpdateService(id, {
          name: fd.get('name'),
          price: Number(fd.get('price')),
          durationMinutes: Number(fd.get('durationMinutes')),
          badge: fd.get('badge'),
          description: fd.get('description'),
          cashDiscountEligible: form.querySelector('[name="cashDiscountEligible"]').checked,
          loyaltyEligible: form.querySelector('[name="loyaltyEligible"]').checked,
          active: form.querySelector('[name="active"]').checked,
        });
        showToast('Servicio y precio actualizados en la web.', 'success');
        await refreshState();
      });
    });
  });

  container.querySelectorAll('[data-del-srv]').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (!confirm('¿Seguro que querés eliminar este servicio?')) return;
      runAdminAction(btn, async () => {
        await adminDeleteService(btn.dataset.delSrv);
        showToast('Servicio eliminado.', 'info');
        await refreshState();
      });
    });
  });

  container.querySelector('#new-service-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    runAdminAction(submitBtn, async () => {
      const fd = new FormData(form);
      await adminCreateService({
        name: fd.get('name'),
        price: Number(fd.get('price')),
        durationMinutes: Number(fd.get('durationMinutes')),
        description: fd.get('description'),
        cashDiscountEligible: true,
        loyaltyEligible: form.querySelector('[name="loyaltyEligible"]').checked,
      });
      showToast('Nuevo servicio agregado.', 'success');
      await refreshState();
    });
  });
}

// ==========================================
// TAB 4: EQUIPO Y BLOQUEOS DE HORARIOS
// ==========================================
function renderTeamAndBlocksTab(container) {
  const { barbers, blocks } = adminState.data;
  const days = [
    { d: 1, label: 'Lun' },
    { d: 2, label: 'Mar' },
    { d: 3, label: 'Mié' },
    { d: 4, label: 'Jue' },
    { d: 5, label: 'Vie' },
    { d: 6, label: 'Sáb' },
    { d: 0, label: 'Dom' },
  ];
  const today = getBuenosAiresNow().dateStr;

  container.innerHTML = `
    <div class="admin-topbar">
      <div>
        <h1>Equipo y bloqueos</h1>
        <p class="admin-topbar__sub">Administrá horarios de cada barbero, fotos de perfil y bloqueos de almuerzo o francos.</p>
      </div>
    </div>

    <div class="admin-grid-2">
      ${barbers
        .map(
          (b) => `
        <form class="admin-card barber-edit-form" data-barber-id="${esc(b.id)}">
          <div class="admin-card__title">
            <span>${esc(b.name)} (${esc(b.nickname)})</span>
            <label style="font-size: 0.78rem; font-weight: 500; display: inline-flex; gap: 0.4rem; align-items: center">
              <input type="checkbox" name="active" ${b.active ? 'checked' : ''} /> Activo
            </label>
          </div>
          <div class="form-grid">
            <div class="form-field">
              <label class="form-label">Nombre completo</label>
              <input class="form-input" name="name" value="${esc(b.name)}" required />
            </div>
            <div class="form-field">
              <label class="form-label">Apodo</label>
              <input class="form-input" name="nickname" value="${esc(b.nickname)}" />
            </div>
            <div class="form-field">
              <label class="form-label">Desde</label>
              <input class="form-input" type="time" name="startTime" value="${esc(b.startTime)}" />
            </div>
            <div class="form-field">
              <label class="form-label">Hasta</label>
              <input class="form-input" type="time" name="endTime" value="${esc(b.endTime)}" />
            </div>
            <div class="form-field form-field--full">
              <label class="form-label">Especialidad / Bio</label>
              <input class="form-input" name="specialty" value="${esc(b.specialty || '')}" />
            </div>
            <div class="form-field form-field--full">
              <label class="form-label">URL o ruta de foto real</label>
              <input class="form-input" name="photo" value="${esc(b.photo || '')}" />
            </div>
            <div class="form-field form-field--full">
              <label class="form-label">Días laborales</label>
              <div class="day-check-row">
                ${days
                  .map(
                    (day) => `
                  <label class="day-check">
                    <input type="checkbox" name="workDays" value="${day.d}" ${
                      (b.workDays || []).includes(day.d) ? 'checked' : ''
                    } />
                    ${day.label}
                  </label>
                `
                  )
                  .join('')}
              </div>
            </div>
          </div>
          <div style="margin-top: 1rem">
            <button type="submit" class="btn btn--primary btn--sm">Guardar perfil</button>
          </div>
        </form>
      `
        )
        .join('')}
    </div>

    <div class="admin-grid-2">
      <form class="admin-card" id="new-block-form">
        <h2 class="admin-card__title">Bloquear horario o día libre</h2>
        <p style="font-size: 0.84rem; color: var(--ink-light-secondary); margin-bottom: 1rem">
          Los horarios bloqueados desaparecen al instante de la agenda online.
        </p>
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label">Aplicar a</label>
            <select class="form-input" name="barberId">
              <option value="all">Toda la barbería (feriado / cierre)</option>
              ${barbers.map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`).join('')}
            </select>
          </div>
          <div class="form-field">
            <label class="form-label">Fecha</label>
            <input class="form-input" type="date" name="date" value="${esc(today)}" required />
          </div>
          <div class="form-field">
            <label class="form-label">Desde</label>
            <input class="form-input" type="time" name="startTime" value="14:00" required />
          </div>
          <div class="form-field">
            <label class="form-label">Hasta</label>
            <input class="form-input" type="time" name="endTime" value="15:00" required />
          </div>
          <div class="form-field form-field--full">
            <label class="form-label">Motivo</label>
            <input class="form-input" name="reason" placeholder="Ej. Almuerzo, Trámite, Feriado..." required />
          </div>
        </div>
        <div style="margin-top: 1rem">
          <button type="submit" class="btn btn--accent btn--sm">Agregar bloqueo</button>
        </div>
      </form>

      <div class="admin-card">
        <h2 class="admin-card__title">Bloqueos activos (${blocks.length})</h2>
        ${
          blocks.length === 0
            ? `<p style="font-size: 0.86rem; color: var(--ink-light-muted)">No hay bloqueos cargados.</p>`
            : `<div class="agenda-list">
                ${blocks
                  .map((blk) => {
                    const who =
                      blk.barberId === 'all'
                        ? 'Todo el local'
                        : barbers.find((b) => b.id === blk.barberId)?.name || blk.barberId;
                    return `
                      <div style="display: flex; justify-content: space-between; align-items: center; gap: 0.75rem; padding: 0.75rem; background: var(--bg-surface); border-radius: var(--radius-xs); border: 1px solid var(--border-dark)">
                        <div>
                          <div style="font-weight: 700; font-size: 0.9rem">${esc(who)} · ${esc(blk.reason)}</div>
                          <div style="font-size: 0.8rem; color: var(--ink-light-secondary)" class="tabular-nums">
                            ${esc(formatDateShort(blk.date))} · ${esc(blk.startTime)} a ${esc(blk.endTime)} hs
                          </div>
                        </div>
                        <button type="button" class="btn btn--danger btn--sm" data-del-block="${esc(blk.id)}">Quitar</button>
                      </div>
                    `;
                  })
                  .join('')}
              </div>`
        }
      </div>
    </div>

    <form class="admin-card" id="new-barber-form">
      <h2 class="admin-card__title">+ Sumar un nuevo barbero al equipo</h2>
      <div class="form-grid">
        <div class="form-field">
          <label class="form-label">Nombre completo *</label>
          <input class="form-input" name="name" placeholder="Ej. Mateo Ruiz" required />
        </div>
        <div class="form-field">
          <label class="form-label">Especialidad</label>
          <input class="form-input" name="specialty" placeholder="Cortes urbanos, navaja y barba" />
        </div>
      </div>
      <div style="margin-top: 1rem">
        <button type="submit" class="btn btn--outline-light btn--sm">Agregar profesional</button>
      </div>
    </form>
  `;

  container.querySelectorAll('.barber-edit-form').forEach((form) => {
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      const id = form.dataset.barberId;
      const submitBtn = form.querySelector('button[type="submit"]');
      runAdminAction(submitBtn, async () => {
        const fd = new FormData(form);
        const workDays = [...form.querySelectorAll('[name="workDays"]:checked')].map((c) => Number(c.value));
        await adminUpdateBarber(id, {
          name: fd.get('name'),
          nickname: fd.get('nickname'),
          startTime: fd.get('startTime'),
          endTime: fd.get('endTime'),
          specialty: fd.get('specialty'),
          photo: fd.get('photo'),
          workDays,
          active: form.querySelector('[name="active"]').checked,
        });
        showToast('Perfil del barbero actualizado.', 'success');
        await refreshState();
      });
    });
  });

  container.querySelector('#new-block-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    runAdminAction(submitBtn, async () => {
      const fd = new FormData(form);
      await adminCreateBlock({
        barberId: fd.get('barberId'),
        date: fd.get('date'),
        startTime: fd.get('startTime'),
        endTime: fd.get('endTime'),
        reason: fd.get('reason'),
      });
      showToast('Bloqueo aplicado a la agenda.', 'success');
      await refreshState();
    });
  });

  container.querySelectorAll('[data-del-block]').forEach((btn) => {
    btn.addEventListener('click', () => {
      runAdminAction(btn, async () => {
        await adminDeleteBlock(btn.dataset.delBlock);
        showToast('Bloqueo eliminado.', 'info');
        await refreshState();
      });
    });
  });

  container.querySelector('#new-barber-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    runAdminAction(submitBtn, async () => {
      const fd = new FormData(form);
      await adminCreateBarber({
        name: fd.get('name'),
        specialty: fd.get('specialty'),
        workDays: [2, 3, 4, 5, 6],
      });
      showToast('Nuevo profesional agregado.', 'success');
      await refreshState();
    });
  });
}

// ==========================================
// TAB 5: CLIENTES & TARJETA DUAL (MINI CRM)
// ==========================================
function renderClientsTab(container) {
  const { bookings = [], loyaltyAccounts = [] } = adminState.data;
  const map = new Map();

  const normalizeKey = (phone, fallbackName = '') => {
    const digits = String(phone || '').replace(/\D/g, '');
    if (digits.length >= 7) return digits.slice(-8);
    return `name:${String(fallbackName || '').trim().toLowerCase()}`;
  };

  for (const acc of loyaltyAccounts) {
    const key = acc.phoneKey || normalizeKey(acc.phoneDisplay, acc.clientName);
    map.set(key, {
      key,
      name: acc.clientName || 'Cliente Dual',
      phone: acc.phoneDisplay || acc.phoneKey || '',
      email: '',
      visits: 0,
      spent: 0,
      lastDate: '',
      lastBarber: '—',
      stamps: Number(acc.stamps || 0),
      completedCycles: Number(acc.completedCycles || 0),
    });
  }

  for (const bk of bookings) {
    const key = normalizeKey(bk.clientPhone, bk.clientName);
    if (!map.has(key)) {
      map.set(key, {
        key,
        name: bk.clientName,
        phone: bk.clientPhone,
        email: bk.clientEmail,
        visits: 0,
        spent: 0,
        lastDate: bk.date,
        lastBarber: bk.barberName,
        stamps: 0,
        completedCycles: 0,
      });
    }
    const c = map.get(key);
    if (!c.name || c.name === 'Cliente Dual') c.name = bk.clientName;
    if (!c.phone && bk.clientPhone) c.phone = bk.clientPhone;
    if (!c.email && bk.clientEmail) c.email = bk.clientEmail;
    if (bk.status !== 'cancelled' && bk.status !== 'no_show') c.visits++;
    if (bk.status === 'completed') c.spent += Number(bk.finalAmount ?? bk.price);
    if (!c.lastDate || bk.date >= c.lastDate) {
      c.lastDate = bk.date;
      c.lastBarber = bk.barberName;
    }
  }

  const clients = [...map.values()].sort(
    (a, b) => b.stamps - a.stamps || b.visits - a.visits || a.name.localeCompare(b.name)
  );

  container.innerHTML = `
    <div class="admin-topbar">
      <div>
        <h1>Base de clientes y Tarjeta Dual (${clients.length})</h1>
        <p class="admin-topbar__sub">
          Los sellos se suman solos al cobrar un Corte o Corte y Barba. Desde acá también podés ajustar o migrar tarjetas físicas.
        </p>
      </div>
    </div>

    <form class="admin-card" id="loyalty-migrate-form">
      <div class="admin-card__title">
        <span>Cargar sellos de tarjeta física (migración o ajuste rápido)</span>
        <span style="font-size: 0.78rem; color: var(--accent)">5° corte 50% OFF · 10° corte GRATIS</span>
      </div>
      <div class="form-grid" style="grid-template-columns: repeat(auto-fit, minmax(180px, 1fr))">
        <div class="form-field">
          <label class="form-label" for="mig-name">Nombre del cliente *</label>
          <input class="form-input" id="mig-name" name="clientName" placeholder="Ej. Lucas Gómez" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="mig-phone">WhatsApp *</label>
          <input class="form-input" id="mig-phone" name="phone" type="tel" placeholder="Ej. 11 5544 3322" required />
        </div>
        <div class="form-field">
          <label class="form-label" for="mig-stamps">Sellos actuales en tarjeta física *</label>
          <select class="form-input" id="mig-stamps" name="setStamps">
            ${Array.from({ length: 10 }, (_, n) => {
              const hint = n === 4 ? ' (próx: 50% OFF)' : n === 9 ? ' (próx: GRATIS)' : '';
              return `<option value="${n}">${n} / 10 sellos${hint}</option>`;
            }).join('')}
          </select>
        </div>
      </div>
      <div style="margin-top: 1rem">
        <button type="submit" class="btn btn--accent btn--sm">Guardar sellos en Tarjeta Dual</button>
      </div>
    </form>

    <div class="admin-card">
      <div class="data-table-wrap">
        <table class="data-table">
          <thead>
            <tr>
              <th>Cliente</th>
              <th>WhatsApp</th>
              <th>Tarjeta Dual</th>
              <th>Turnos</th>
              <th>Último barbero</th>
              <th>Total abonado</th>
              <th>Acción</th>
            </tr>
          </thead>
          <tbody>
            ${clients
              .map((c) => {
                const digits = String(c.phone || '').replace(/\D/g, '');
                const hasPhone = digits.length >= 7;
                const nextStep = c.stamps + 1;
                const nextBadge =
                  nextStep === 10
                    ? `<span class="loyalty-badge-pill">Próx: GRATIS</span>`
                    : nextStep === 5
                    ? `<span class="loyalty-badge-pill">Próx: 50% OFF</span>`
                    : c.completedCycles > 0
                    ? `<span style="font-size: 0.72rem; color: var(--ink-light-muted)">${c.completedCycles} ${
                        c.completedCycles === 1 ? 'ciclo completado' : 'ciclos completados'
                      }</span>`
                    : '';

                const waUrl = hasPhone
                  ? buildWhatsAppUrl(
                      c.phone,
                      `Hola ${c.name}. Te escribimos desde Dual Barber. Tenés ${c.stamps}/10 sellos en tu Tarjeta Dual. Cuando quieras te esperamos.`
                    )
                  : '';
                return `
                <tr>
                  <td><strong>${esc(c.name)}</strong><div style="font-size: 0.76rem">${esc(c.email || '')}</div></td>
                  <td class="tabular-nums">${esc(c.phone || '—')}</td>
                  <td>
                    <div class="loyalty-cell">
                      <div class="loyalty-stepper">
                        <button
                          type="button"
                          class="loyalty-stepper__btn"
                          title="Restar 1 sello"
                          data-loyalty-phone="${esc(c.phone || '')}"
                          data-loyalty-name="${esc(c.name)}"
                          data-loyalty-delta="-1"
                          ${!hasPhone || c.stamps <= 0 ? 'disabled' : ''}
                        >−</button>
                        <span class="loyalty-stepper__count tabular-nums">${c.stamps}/10</span>
                        <button
                          type="button"
                          class="loyalty-stepper__btn"
                          title="Sumar 1 sello"
                          data-loyalty-phone="${esc(c.phone || '')}"
                          data-loyalty-name="${esc(c.name)}"
                          data-loyalty-delta="1"
                          ${!hasPhone ? 'disabled' : ''}
                        >+</button>
                      </div>
                      ${nextBadge ? `<div>${nextBadge}</div>` : ''}
                    </div>
                  </td>
                  <td class="tabular-nums">${c.visits}</td>
                  <td>${esc(c.lastBarber)}</td>
                  <td class="tabular-nums"><strong>${formatARS(c.spent)}</strong></td>
                  <td>
                    ${
                      waUrl
                        ? `<a href="${esc(waUrl)}" target="_blank" rel="noopener noreferrer" class="btn btn--outline-light btn--sm">Escribir</a>`
                        : '—'
                    }
                  </td>
                </tr>
              `;
              })
              .join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;

  container.querySelector('#loyalty-migrate-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    runAdminAction(submitBtn, async () => {
      const fd = new FormData(form);
      const res = await adminAdjustLoyalty({
        clientName: fd.get('clientName'),
        phone: fd.get('phone'),
        setStamps: Number(fd.get('setStamps')),
      });
      const acc = res.account;
      showToast(`Tarjeta Dual guardada: ${acc.clientName} ahora tiene ${acc.stamps}/10 sellos.`, 'success');
      await refreshState();
    });
  });

  container.querySelectorAll('[data-loyalty-delta]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const phone = btn.dataset.loyaltyPhone;
      const clientName = btn.dataset.loyaltyName;
      const delta = Number(btn.dataset.loyaltyDelta);
      runAdminAction(btn, async () => {
        const res = await adminAdjustLoyalty({ phone, clientName, delta });
        const acc = res.account;
        const msg =
          delta > 0 && acc.stamps === 0 && acc.completedCycles > 0
            ? `${acc.clientName} completó el ciclo 10/10 · Tarjeta reiniciada a 0/10.`
            : `${acc.clientName}: Tarjeta Dual actualizada a ${acc.stamps}/10 sellos.`;
        showToast(msg, 'success');
        await refreshState();
      });
    });
  });
}

// ==========================================
// TAB 6: CONFIGURACIÓN, HORARIOS Y GOOGLE MAPS
// ==========================================
function renderConfigTab(container) {
  const { settings, reviews, googlePlacesConfigured } = adminState.data;
  const order = [1, 2, 3, 4, 5, 6, 0];

  container.innerHTML = `
    <div class="admin-topbar">
      <div>
        <h1>Negocio, reglas y Google Maps</h1>
        <p class="admin-topbar__sub">Configurá horarios, descuento en efectivo, PIN de acceso y las reseñas visibles de Google.</p>
      </div>
    </div>

    <form class="admin-card" id="settings-main-form">
      <h2 class="admin-card__title">Reglas de turnos y contacto</h2>
      <div class="form-grid">
        <div class="form-field">
          <label class="form-label">Descuento en efectivo (%)</label>
          <input class="form-input tabular-nums" type="number" name="cashDiscountPercent" value="${esc(
            settings.cashDiscountPercent
          )}" min="0" max="80" />
        </div>
        <div class="form-field">
          <label class="form-label">Anticipación mínima para reservar (min)</label>
          <input class="form-input tabular-nums" type="number" name="minNoticeMinutes" value="${esc(
            settings.minNoticeMinutes
          )}" min="0" step="15" />
        </div>
        <div class="form-field">
          <label class="form-label">Anticipación mínima para cancelar/cambiar (min)</label>
          <input class="form-input tabular-nums" type="number" name="cancelNoticeMinutes" value="${esc(
            settings.cancelNoticeMinutes ?? settings.minNoticeMinutes
          )}" min="0" step="15" />
        </div>
        <div class="form-field">
          <label class="form-label">Intervalo entre turnos</label>
          <select class="form-input" name="slotIntervalMinutes">
            ${[15, 30, 45, 60]
              .map(
                (m) =>
                  `<option value="${m}" ${
                    Number(settings.slotIntervalMinutes || 30) === m ? 'selected' : ''
                  }>Cada ${m} minutos</option>`
              )
              .join('')}
          </select>
        </div>
        <div class="form-field">
          <label class="form-label">Máximo de modificaciones por cliente</label>
          <input class="form-input tabular-nums" type="number" name="maxModifications" value="${esc(
            settings.maxModifications
          )}" min="1" max="20" />
        </div>
        <div class="form-field">
          <label class="form-label">Cambiar PIN de acceso (dejar vacío para mantener)</label>
          <input class="form-input" type="password" name="newAdminPin" placeholder="Nuevo PIN (mín. 4 dígitos)" minlength="4" maxlength="16" />
        </div>
        <div class="form-field">
          <label class="form-label">WhatsApp principal (con 549...)</label>
          <input class="form-input" name="whatsappPrimary" value="${esc(settings.whatsappPrimary)}" />
        </div>
        <div class="form-field">
          <label class="form-label">WhatsApp visible en web</label>
          <input class="form-input" name="whatsappPrimaryDisplay" value="${esc(settings.whatsappPrimaryDisplay)}" />
        </div>
        <div class="form-field form-field--full">
          <label class="form-label">Texto de portada (Hero)</label>
          <textarea class="form-input" rows="2" name="aboutText">${esc(settings.aboutText)}</textarea>
        </div>
        <div class="form-field form-field--full">
          <label class="form-label">Texto de sección Equipo</label>
          <textarea class="form-input" rows="2" name="teamText">${esc(settings.teamText || '')}</textarea>
        </div>
      </div>

      <h3 style="font-size: 0.92rem; margin: 1.4rem 0 0.7rem; color: var(--accent)">Horarios semanales del local</h3>
      <div>
        ${order
          .map((dow) => {
            const h = settings.hours[String(dow)];
            return `
            <div class="hours-editor-row" data-dow="${dow}">
              <strong>${esc(h.label)}</strong>
              <label style="display: inline-flex; gap: 0.4rem; align-items: center; font-size: 0.82rem">
                <input type="checkbox" class="hr-open" ${h.open ? 'checked' : ''} /> Abierto
              </label>
              <input class="form-input hr-start" type="time" value="${esc(h.start)}" />
              <input class="form-input hr-end" type="time" value="${esc(h.end)}" />
            </div>
          `;
          })
          .join('')}
      </div>

      <div style="margin-top: 1.2rem">
        <button type="submit" class="btn btn--primary btn--sm">Guardar configuración</button>
      </div>
    </form>

    <!-- INTEGRACIÓN GOOGLE MAPS -->
    <div class="admin-card">
      <div class="admin-card__title">
        <span>Integración Google Maps &amp; Reseñas</span>
        <button type="button" class="btn btn--accent btn--sm" id="btn-sync-google">
          Sincronizar Google Places API
        </button>
      </div>
      <p style="font-size: 0.84rem; color: var(--ink-light-secondary); margin-bottom: 1rem">
        ${
          googlePlacesConfigured
            ? 'Google Places API detectada en el servidor. Podés actualizar calificación y reseñas en 1 clic.'
            : 'Podés actualizar la calificación manualmente acá, o conectar GOOGLE_PLACES_API_KEY en .env + tu Google Place ID para sincronizar automáticamente desde Google Maps.'
        }
      </p>

      <form id="google-config-form" class="form-grid" style="margin-bottom: 1.4rem">
        <div class="form-field">
          <label class="form-label">Calificación Google (ej. 5.0)</label>
          <input class="form-input tabular-nums" type="number" step="0.1" min="1" max="5" name="googleRating" value="${esc(
            settings.googleRating
          )}" />
        </div>
        <div class="form-field">
          <label class="form-label">Cantidad total de reseñas en Google</label>
          <input class="form-input tabular-nums" type="number" name="googleReviewCount" value="${esc(
            settings.googleReviewCount
          )}" />
        </div>
        <div class="form-field">
          <label class="form-label">Link de perfil Google Maps</label>
          <input class="form-input" name="googleMapsUrl" value="${esc(settings.googleMapsUrl)}" />
        </div>
        <div class="form-field">
          <label class="form-label">Google Place ID (opcional para sync API)</label>
          <input class="form-input" name="googlePlaceId" value="${esc(settings.googlePlaceId || '')}" placeholder="ChIJ..." />
        </div>
        <div class="form-field form-field--full">
          <button type="submit" class="btn btn--outline-light btn--sm" style="width: fit-content">Guardar datos de Google Maps</button>
        </div>
      </form>

      <form id="new-review-form" style="padding-top: 1.1rem; border-top: 1px solid var(--border-dark); margin-bottom: 1.3rem">
        <h3 style="font-size: 0.9rem; margin-bottom: 0.7rem">Agregar reseña visible de Google Maps</h3>
        <div class="form-grid">
          <div class="form-field">
            <label class="form-label">Cliente *</label>
            <input class="form-input" name="author" placeholder="Ej. Lautaro M." required />
          </div>
          <div class="form-field">
            <label class="form-label">Servicio</label>
            <input class="form-input" name="service" placeholder="Corte y Barba" />
          </div>
          <div class="form-field form-field--full">
            <label class="form-label">Comentario *</label>
            <input class="form-input" name="text" placeholder="Pegá el comentario de Google Maps..." required />
          </div>
        </div>
        <button type="submit" class="btn btn--outline-light btn--sm" style="margin-top: 0.8rem">Agregar reseña</button>
      </form>

      <div class="agenda-list">
        ${reviews
          .map(
            (r) => `
          <div style="display: flex; justify-content: space-between; align-items: center; gap: 1rem; padding: 0.8rem; background: var(--bg-surface); border: 1px solid var(--border-dark); border-radius: var(--radius-xs)">
            <div>
              <strong>${esc(r.author)}</strong> · <span style="color: var(--accent)">${ICONS.starsRow(
              Math.round(r.rating || 5),
              13
            )}</span>
              <div style="font-size: 0.83rem; color: var(--ink-light-secondary); margin-top: 0.2rem">“${esc(
                r.text
              )}”</div>
            </div>
            <div style="display: flex; gap: 0.45rem; flex-shrink: 0">
              <button type="button" class="pill-btn ${r.featured ? 'is-active' : ''}" data-toggle-rev="${esc(
              r.id
            )}" data-featured="${r.featured ? '1' : '0'}">
                ${r.featured ? 'Destacada' : 'Oculta'}
              </button>
              <button type="button" class="btn btn--danger btn--sm" data-del-rev="${esc(r.id)}" aria-label="Eliminar reseña">${ICONS.x(14)}</button>
            </div>
          </div>
        `
          )
          .join('')}
      </div>
    </div>

    <!-- RESPALDO & DEMO -->
    <div class="admin-card">
      <h2 class="admin-card__title">Respaldo y datos de demostración</h2>
      <div style="display: flex; flex-wrap: wrap; gap: 0.7rem">
        <button type="button" class="btn btn--outline-light btn--sm" id="btn-export-json">Exportar respaldo JSON</button>
        <label class="btn btn--outline-light btn--sm" style="cursor: pointer">
          Importar respaldo JSON
          <input type="file" id="input-import-json" accept="application/json" style="display: none" />
        </label>
        <button type="button" class="btn btn--danger btn--sm" id="btn-reset-demo">Restaurar datos demo iniciales</button>
      </div>
    </div>
  `;

  container.querySelector('#settings-main-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    runAdminAction(submitBtn, async () => {
      const fd = new FormData(form);
      const hours = { ...settings.hours };
      container.querySelectorAll('.hours-editor-row').forEach((row) => {
        const dow = row.dataset.dow;
        hours[dow] = {
          ...hours[dow],
          open: row.querySelector('.hr-open').checked,
          start: row.querySelector('.hr-start').value,
          end: row.querySelector('.hr-end').value,
        };
      });

      const patch = {
        cashDiscountPercent: Number(fd.get('cashDiscountPercent')),
        minNoticeMinutes: Number(fd.get('minNoticeMinutes')),
        cancelNoticeMinutes: Number(fd.get('cancelNoticeMinutes')),
        slotIntervalMinutes: Number(fd.get('slotIntervalMinutes') || 30),
        maxModifications: Number(fd.get('maxModifications')),
        whatsappPrimary: fd.get('whatsappPrimary'),
        whatsappPrimaryDisplay: fd.get('whatsappPrimaryDisplay'),
        aboutText: fd.get('aboutText'),
        teamText: fd.get('teamText'),
        hours,
      };
      const newPin = String(fd.get('newAdminPin') || '').trim();
      if (newPin.length >= 4) patch.newAdminPin = newPin;

      await adminUpdateSettings(patch);
      if (newPin.length >= 4 && !isLocalFallbackMode()) {
        setAdminToken('');
        showLoginScreen();
        showToast('PIN actualizado. Ingresá nuevamente con tu nuevo PIN.', 'success');
        return;
      }
      showToast('Configuración guardada.', 'success');
      await refreshState();
    });
  });

  container.querySelector('#google-config-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    runAdminAction(submitBtn, async () => {
      const fd = new FormData(form);
      await adminUpdateSettings({
        googleRating: Number(fd.get('googleRating')),
        googleReviewCount: Number(fd.get('googleReviewCount')),
        googleMapsUrl: fd.get('googleMapsUrl'),
        googlePlaceId: fd.get('googlePlaceId'),
      });
      showToast('Datos de Google Maps actualizados en la web.', 'success');
      await refreshState();
    });
  });

  container.querySelector('#btn-sync-google').addEventListener('click', (e) => {
    runAdminAction(
      e.currentTarget,
      async () => {
        const res = await adminSyncGoogleReviews();
        showToast(`Google Maps sincronizado: ${res.rating} (${res.reviewCount} reseñas).`, 'success');
        await refreshState();
      },
      { loadingText: 'Sincronizando...' }
    );
  });

  container.querySelector('#new-review-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const submitBtn = form.querySelector('button[type="submit"]');
    runAdminAction(submitBtn, async () => {
      const fd = new FormData(form);
      await adminCreateReview({
        author: fd.get('author'),
        service: fd.get('service') || 'Cliente Google',
        text: fd.get('text'),
        rating: 5,
        source: 'Google Maps',
        featured: true,
      });
      showToast('Reseña agregada y publicada.', 'success');
      await refreshState();
    });
  });

  container.querySelectorAll('[data-toggle-rev]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.featured !== '1';
      runAdminAction(btn, async () => {
        await adminUpdateReview(btn.dataset.toggleRev, { featured: next });
        await refreshState();
      });
    });
  });

  container.querySelectorAll('[data-del-rev]').forEach((btn) => {
    btn.addEventListener('click', () => {
      runAdminAction(btn, async () => {
        await adminDeleteReview(btn.dataset.delRev);
        showToast('Reseña eliminada.', 'info');
        await refreshState();
      });
    });
  });

  container.querySelector('#btn-export-json').addEventListener('click', () => {
    const d = adminState.data;
    const cleanSettings = { ...(d.settings || {}) };
    delete cleanSettings.adminPin;
    const backup = {
      version: d.version || 6,
      settings: cleanSettings,
      services: d.services || [],
      barbers: d.barbers || [],
      reviews: d.reviews || [],
      blocks: d.blocks || [],
      bookings: d.bookings || [],
      loyaltyAccounts: d.loyaltyAccounts || [],
      notifications: d.notifications || [],
    };
    const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `dual-barber-respaldo-${getBuenosAiresNow().dateStr}.json`;
    a.click();
    URL.revokeObjectURL(url);
  });

  container.querySelector('#input-import-json').addEventListener('change', async (e) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await runAdminAction(null, async () => {
      const parsed = JSON.parse(await file.text());
      await adminImportBackup(parsed);
      showToast('Respaldo importado.', 'success');
      await refreshState();
    });
    e.target.value = '';
  });

  container.querySelector('#btn-reset-demo').addEventListener('click', (e) => {
    if (!confirm('¿Restaurar todos los datos de demostración de Dual Barber?')) return;
    runAdminAction(e.currentTarget, async () => {
      await adminResetDemo();
      showToast('Datos demo restaurados.', 'success');
      await refreshState();
    });
  });
}

// ==========================================
// MODAL TURNO MANUAL (WALK-IN / WHATSAPP)
// ==========================================
function setupManualBookingModal() {
  const backdrop = document.getElementById('modal-manual-booking');
  const close = () => {
    backdrop.classList.remove('is-open');
    backdrop.setAttribute('aria-hidden', 'true');
  };

  document.getElementById('btn-close-manual').addEventListener('click', close);
  document.getElementById('btn-cancel-manual').addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });

  const reloadManualSlots = async () => {
    const serviceId = document.getElementById('mb-service').value;
    const barberId = document.getElementById('mb-barber').value;
    const date = document.getElementById('mb-date').value;
    const timeSelect = document.getElementById('mb-time');
    if (!serviceId || !barberId || !date) return;

    timeSelect.innerHTML = `<option value="">Consultando...</option>`;
    try {
      const avail = await getAvailability({ date, serviceId, barberId, admin: true });
      const slots = avail.slots || [];
      if (slots.length === 0) {
        timeSelect.innerHTML = `<option value="">Sin horarios disponibles</option>`;
      } else {
        timeSelect.innerHTML = slots
          .map((s) => `<option value="${esc(s.time)}">${esc(s.time)} hs</option>`)
          .join('');
      }
    } catch {
      timeSelect.innerHTML = `<option value="">Error cargando horarios</option>`;
    }
  };

  ['mb-service', 'mb-barber', 'mb-date'].forEach((id) => {
    document.getElementById(id).addEventListener('change', reloadManualSlots);
  });

  document.getElementById('manual-booking-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const form = e.target;
    const time = document.getElementById('mb-time').value;
    if (!time) {
      showToast('Elegí una fecha con horarios disponibles.', 'error');
      return;
    }
    const submitBtn = document.getElementById('btn-save-manual');
    runAdminAction(
      submitBtn,
      async () => {
        await adminCreateBooking({
          serviceId: document.getElementById('mb-service').value,
          barberId: document.getElementById('mb-barber').value,
          date: document.getElementById('mb-date').value,
          time,
          clientName: document.getElementById('mb-name').value,
          clientPhone: document.getElementById('mb-phone').value,
          clientEmail: document.getElementById('mb-email').value,
          notes: document.getElementById('mb-notes').value,
        });
        close();
        form.reset();
        showToast('Turno manual agendado.', 'success');
        await refreshState();
      },
      { loadingText: 'Guardando...' }
    );
  });

  reloadManualSlotsFn = reloadManualSlots;
}

function openManualBookingModal() {
  const { services, barbers } = adminState.data;
  const srvSel = document.getElementById('mb-service');
  const barbSel = document.getElementById('mb-barber');
  const dateInp = document.getElementById('mb-date');

  srvSel.innerHTML = services
    .filter((s) => s.active)
    .map((s) => `<option value="${esc(s.id)}">${esc(s.name)} (${s.durationMinutes}m · ${formatARS(s.price)})</option>`)
    .join('');

  barbSel.innerHTML = barbers
    .filter((b) => b.active)
    .map((b) => `<option value="${esc(b.id)}">${esc(b.name)}</option>`)
    .join('');

  dateInp.value = getBuenosAiresNow().dateStr;
  const backdrop = document.getElementById('modal-manual-booking');
  backdrop.classList.add('is-open');
  backdrop.setAttribute('aria-hidden', 'false');
  if (reloadManualSlotsFn) reloadManualSlotsFn();
}

function setupNotifyPreviewModal() {
  const backdrop = document.getElementById('modal-notify-preview');
  const close = () => {
    backdrop.classList.remove('is-open');
    backdrop.setAttribute('aria-hidden', 'true');
  };
  document.getElementById('btn-close-np').addEventListener('click', close);
  backdrop.addEventListener('click', (e) => {
    if (e.target === backdrop) close();
  });
}

function openNotifyPreviewModal(n) {
  document.getElementById('np-title').textContent =
    n.channel === 'email' ? 'Vista previa del Email (Resend)' : 'Vista previa de WhatsApp (Meta API)';
  document.getElementById('np-meta').textContent = `Para: ${n.recipient} · ${n.subject}`;
  const body = document.getElementById('np-body');

  if (n.channel === 'email' && n.htmlPreview) {
    body.innerHTML = `<iframe title="Vista previa del email" sandbox="" style="width:100%;height:420px;border:1px solid var(--border-dark);border-radius:6px;background:#121211"></iframe>`;
    body.querySelector('iframe').srcdoc = n.htmlPreview;
  } else {
    body.innerHTML = `
      <div class="notify-preview__body" style="margin-top:0;font-size:0.88rem">${esc(
        n.previewText || n.subject
      )}</div>
    `;
  }

  const backdrop = document.getElementById('modal-notify-preview');
  backdrop.classList.add('is-open');
  backdrop.setAttribute('aria-hidden', 'false');
}

init();
