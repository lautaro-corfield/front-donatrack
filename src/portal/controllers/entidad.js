import Handlebars from 'handlebars';
import { api } from '../models/api.js';
import { uploadImageToCloudinary, validateImageFiles } from '../models/cloudinary.js';
import { readSession } from '../models/session.js';
import { addSubcategoryToCache, prefetchSubcategories, seedSubcategories } from '../models/subcategorias.js';
import { bindSteppers } from './stepper.js';
import { bindSubcategoryAutocomplete } from './autocomplete.js';
import { bindDashboardShell, bindOptionGroup, errorMessage, setButtonLoading } from './ui.js';
import shellSource from '../views/templates/entidad-beneficiaria-shell.hbs?raw';
import needsSource from '../views/templates/entidad-beneficiaria-necesidades.hbs?raw';
import needTypeFieldsSource from '../views/templates/entidad-beneficiaria-necesidad-campos.hbs?raw';
import numberStepperSource from '../views/templates/number-stepper.hbs?raw';
import alertsSource from '../views/templates/entidad-beneficiaria-avisos.hbs?raw';
import alertItemsSource from '../views/templates/entidad-beneficiaria-aviso-items.hbs?raw';
import '../views/styles/index.css';

const URL_REGEX = /https?:\/\/[^\s<>"']+/gi;

function splitTrailingPunctuation(rawUrl) {
  let url = rawUrl;
  let trailing = '';
  while (
    /[.,;:!?]$/.test(url) ||
    (url.endsWith(')') && (url.match(/\(/g)?.length ?? 0) < (url.match(/\)/g)?.length ?? 0))
  ) {
    trailing = url.slice(-1) + trailing;
    url = url.slice(0, -1);
  }
  return { url, trailing };
}

Handlebars.registerHelper('linkify', (value) => {
  if (typeof value !== 'string' || !value) return '';

  let result = '';
  let lastIndex = 0;

  for (const match of value.matchAll(URL_REGEX)) {
    const start = match.index;
    const { url, trailing } = splitTrailingPunctuation(match[0]);

    result += Handlebars.escapeExpression(value.slice(lastIndex, start));

    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        const label = /^\/api\/comprobantes\/[^/]+\/?$/.test(parsed.pathname)
          ? 'Ver comprobante'
          : url;
        const safeHref = Handlebars.escapeExpression(parsed.href);
        const safeLabel = Handlebars.escapeExpression(label);
        result += `<a class="alert-link" href="${safeHref}" target="_blank" rel="noopener noreferrer">${safeLabel}</a>`;
      } else {
        result += Handlebars.escapeExpression(url);
      }
    } catch {
      result += Handlebars.escapeExpression(url);
    }

    result += Handlebars.escapeExpression(trailing);
    lastIndex = start + match[0].length;
  }

  result += Handlebars.escapeExpression(value.slice(lastIndex));
  return new Handlebars.SafeString(result);
});

Handlebars.registerPartial('numberStepper', numberStepperSource);
Handlebars.registerPartial('needTypeFields', needTypeFieldsSource);
const renderShell = Handlebars.compile(shellSource);
const renderNeeds = Handlebars.compile(needsSource);
const renderAlerts = Handlebars.compile(alertsSource);
const renderAlertItems = Handlebars.compile(alertItemsSource);
const renderNeedTypeFields = Handlebars.compile(needTypeFieldsSource);
const renderNeedsHistory = Handlebars.compile(
  '{{#each needs}}<article class="dashboard-panel"><div class="segment-heading"><div><h3>{{subCategoriaNombre}}</h3><p>{{cantidadCubierta}} de {{cantidadSolicitada}} cubiertas · {{frequency}}</p></div><span class="status-badge {{#unless activa}}status-muted{{/unless}}">{{status}}</span></div></article>{{/each}}',
);

const DEFAULT_QUANTITY = 1;
const DEFAULT_RECURRENCE_DAYS = 7;

function todayIso() {
  return new Date().toISOString().slice(0, 10);
}

const session = readSession();
if (!session || session.user.role !== 'ENTIDAD_BENEFICIARIA') {
  const returnTo = `${location.pathname}${location.search}${location.hash}`;
  location.replace(`/portal/login.html?returnTo=${encodeURIComponent(returnTo)}`);
} else {
  render();
}

function render() {
  const alertsPage = location.pathname.endsWith('/entidad-avisos.html');
  const templateData = alertsPage ? {} : {
    cantidad: DEFAULT_QUANTITY,
    tipoNecesidad: 'RECURRENTE',
    isRecurring: true,
    minDate: todayIso(),
    fechaLimite: '',
    diasRecurrencia: DEFAULT_RECURRENCE_DAYS,
    causa: '',
  };
  document.querySelector('#app').innerHTML = renderShell({
    user: { name: session.user.name || 'Usuario', email: session.user.email || '' },
    active: { needs: !alertsPage, alerts: alertsPage },
    content: alertsPage ? renderAlerts({}) : renderNeeds(templateData),
  });
  bindDashboardShell({ onRefresh: alertsPage ? loadAlerts : loadNeeds });
  if (alertsPage) loadAlerts();
  else { bindForm(); loadNeeds(); }
}

async function loadAlerts() {
  const container = document.querySelector('#entidad-beneficiaria-alerts');
  container.innerHTML = '<p role="status">Cargando avisos…</p>';
  try {
    const [{ data: alerts }, { data: donations }] = await Promise.all([
      api.get('/entidades/me/avisos'), api.get('/entidades/me/donaciones'),
    ]);
    seedSubcategories('ENTIDAD_BENEFICIARIA', { donacionesEntidadBeneficiaria: donations });
    const items = (Array.isArray(alerts) ? alerts : []).map((alert) => {
      const sid = String(alert.segmentoId ?? '');
      const donation = (Array.isArray(donations) ? donations : []).find((d) => d.segmentos?.some((s) => String(s.id) === sid));
      const segment = donation?.segmentos?.find((s) => String(s.id) === sid);
      return {
        ...alert,
        donationId: donation?.id,
        segmentId: sid,
        fechaLabel: alert.fecha ? new Date(alert.fecha).toLocaleString('es-AR') : '',
        donationDescription: donation?.descripcion || 'Donación recibida',
        donante: donation?.donante || 'Donante',
        itemDescription: [segment?.subcategoria, segment?.categoria].filter(Boolean).join(' · '),
        quantity: segment ? `${segment.cantidad} ${segment.unidad || 'unidades'}` : '',
        state: segment?.estado?.replaceAll('_', ' ') || '',
        canConfirm: segment?.puedeConfirmarRecepcion && segment.estado === 'EN_TRASLADO',
        confirmed: segment?.estado === 'ENTREGADA',
        hasDelivery: Boolean(donation && segment),
      };
    });
    container.innerHTML = renderAlertItems({ alerts: items });
    container.querySelectorAll('[data-reception-form]').forEach((form) => bindReceptionForm(form));
  } catch {
    container.innerHTML = '<p class="form-error" role="alert">No se pudieron cargar tus avisos. <button class="button button-quiet" data-retry>Reintentar</button></p>';
    container.querySelector('[data-retry]').addEventListener('click', loadAlerts);
  }
}

function bindReceptionForm(form) {
  const photoInput = form.querySelector('[data-reception-photos]');
  const previewContainer = form.querySelector('[data-reception-preview]');
  const clearButton = form.querySelector('[data-reception-clear]');
  const errorBox = form.querySelector('[data-reception-error]');
  let previewUrls = [];

  const clearPreviews = () => {
    previewUrls.forEach((url) => URL.revokeObjectURL(url));
    previewUrls = [];
    if (previewContainer) {
      previewContainer.replaceChildren();
      previewContainer.hidden = true;
    }
    if (clearButton) clearButton.hidden = true;
  };

  photoInput?.addEventListener('change', () => {
    if (errorBox) errorBox.hidden = true;
    clearPreviews();
    const files = [...(photoInput.files || [])];
    if (!files.length) return;

    const validationError = validateImageFiles(files);
    if (validationError) {
      photoInput.value = '';
      if (errorBox) {
        errorBox.textContent = validationError;
        errorBox.hidden = false;
      }
      return;
    }

    if (previewContainer) {
      const thumbs = files.map((file) => {
        const url = URL.createObjectURL(file);
        previewUrls.push(url);
        const img = document.createElement('img');
        img.className = 'reception-photo-thumb';
        img.src = url;
        img.alt = file.name || 'Vista previa de foto de recepción';
        return img;
      });
      previewContainer.replaceChildren(...thumbs);
      previewContainer.hidden = false;
    }
    if (clearButton) clearButton.hidden = false;
  });

  clearButton?.addEventListener('click', () => {
    if (photoInput) photoInput.value = '';
    if (errorBox) errorBox.hidden = true;
    clearPreviews();
  });

  form.addEventListener('submit', (event) => {
    event.preventDefault();
    confirmReception(form, { photoInput, clearButton, errorBox, clearPreviews });
  });
}

async function confirmReception(form, { photoInput, clearButton, errorBox, clearPreviews }) {
  const submitButton = form.querySelector('[data-confirm-reception]');
  const feedback = document.querySelector('#alerts-feedback');
  const donationId = form.dataset.donationId;
  const segmentId = form.dataset.segmentId;
  const files = [...(photoInput?.files || [])];

  if (errorBox) errorBox.hidden = true;
  if (feedback) feedback.hidden = true;

  const validationError = validateImageFiles(files);
  if (validationError) {
    if (errorBox) {
      errorBox.textContent = validationError;
      errorBox.hidden = false;
    }
    return;
  }

  if (photoInput) photoInput.disabled = true;
  if (clearButton) clearButton.disabled = true;

  let fotosUrls = [];
  if (files.length > 0) {
    setButtonLoading(submitButton, true, 'Subiendo fotos…');
    try {
      fotosUrls = await Promise.all(files.map((file) => uploadImageToCloudinary(file)));
    } catch (error) {
      setButtonLoading(submitButton, false);
      if (photoInput) photoInput.disabled = false;
      if (clearButton) clearButton.disabled = false;
      if (errorBox) {
        errorBox.textContent = errorMessage(error, 'No se pudieron subir las fotos a Cloudinary. No se confirmó la recepción.');
        errorBox.hidden = false;
      }
      return;
    }
  }

  setButtonLoading(submitButton, true, 'Confirmando recepción…');
  try {
    await api.post(
      `/entidades/me/donaciones/${encodeURIComponent(donationId)}/segmentos/${encodeURIComponent(segmentId)}/recepcion`,
      { fotosUrls },
    );
    clearPreviews();
    await loadAlerts();
    if (feedback) {
      feedback.textContent = 'Recepción confirmada. Se notificó al donante.';
      feedback.hidden = false;
    }
  } catch (error) {
    setButtonLoading(submitButton, false);
    if (photoInput) photoInput.disabled = false;
    if (clearButton) clearButton.disabled = false;
    if (errorBox) {
      errorBox.textContent = errorMessage(error, 'No se pudo confirmar la recepción. Actualizá e intentá de nuevo.');
      errorBox.hidden = false;
    }
  }
}

function bindForm() {
  const form = document.querySelector('#need-form');
  const typeInput = form.elements.tipoNecesidad;
  const tabs = [...form.querySelectorAll('[role="tab"][data-need-type]')];
  const panel = document.querySelector('#need-type-panel');
  const createDraft = () => ({
    RECURRENTE: { fechaLimite: '', diasRecurrencia: DEFAULT_RECURRENCE_DAYS },
    EXTRAORDINARIA: { fechaLimite: '', causa: '' },
  });
  let draft = createDraft();

  const saveCurrentDraft = () => {
    const currentType = typeInput.value;
    const deadlineInput = panel.querySelector('[name="fechaLimite"]');
    if (deadlineInput) draft[currentType].fechaLimite = deadlineInput.value;
    if (currentType === 'RECURRENTE') {
      const daysInput = panel.querySelector('[name="diasRecurrencia"]');
      if (daysInput) draft.RECURRENTE.diasRecurrencia = daysInput.value;
    } else {
      const causeInput = panel.querySelector('[name="causa"]');
      if (causeInput) draft.EXTRAORDINARIA.causa = causeInput.value;
    }
  };

  const renderPanelFor = (nextType, activeTab, { preserveDraft = true } = {}) => {
    if (preserveDraft) saveCurrentDraft();
    typeInput.value = nextType;
    if (activeTab?.id) panel.setAttribute('aria-labelledby', activeTab.id);
    panel.innerHTML = renderNeedTypeFields({
      isRecurring: nextType === 'RECURRENTE',
      minDate: todayIso(),
      fechaLimite: draft[nextType].fechaLimite,
      diasRecurrencia: draft.RECURRENTE.diasRecurrencia,
      causa: draft.EXTRAORDINARIA.causa,
    });
    bindSteppers(panel);
  };

  const { select } = bindOptionGroup(tabs, {
    attribute: 'aria-selected',
    valueKey: 'needType',
    onSelect: (nextType, tab) => {
      if (nextType !== typeInput.value) renderPanelFor(nextType, tab);
    },
  });

  bindSteppers(form);
  prefetchSubcategories('ENTIDAD_BENEFICIARIA');
  const subcategoryAutocomplete = bindSubcategoryAutocomplete(
    form.elements.subCategoriaNombre,
    document.querySelector('#need-subcategory-results'),
    { role: 'ENTIDAD_BENEFICIARIA' },
  );

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    subcategoryAutocomplete.close();
    const submit = form.querySelector('[type="submit"]');
    setButtonLoading(submit, true, 'Guardando…');
    clearError();
    const values = new FormData(form);
    const payload = {
      entidadBeneficiariaId: 0,
      subCategoriaNombre: values.get('subCategoriaNombre').trim(),
      cantidad: Number(values.get('cantidad')),
      fechaLimite: values.get('fechaLimite'),
      tipoNecesidad: values.get('tipoNecesidad'),
    };
    if (payload.tipoNecesidad === 'RECURRENTE') payload.diasRecurrencia = Number(values.get('diasRecurrencia'));
    else payload.causa = values.get('causa').trim();
    try {
      await api.post('/api/necesidades/me', payload);
      addSubcategoryToCache('ENTIDAD_BENEFICIARIA', payload.subCategoriaNombre);
      form.reset();
      form.elements.cantidad.value = String(DEFAULT_QUANTITY);
      form.elements.cantidad.dispatchEvent(new Event('input', { bubbles: true }));
      draft = createDraft();
      const recurringIndex = tabs.findIndex((tab) => tab.dataset.needType === 'RECURRENTE');
      if (recurringIndex >= 0) {
        select(recurringIndex);
        renderPanelFor('RECURRENTE', tabs[recurringIndex], { preserveDraft: false });
      }
      await loadNeeds();
    } catch {
      showError('No se pudo guardar la necesidad. Revisá los datos e intentá de nuevo.');
    } finally { setButtonLoading(submit, false); }
  });
}

async function loadNeeds() {
  const container = document.querySelector('#needs-list');
  container.innerHTML = '<p role="status">Cargando necesidades…</p>';
  try {
    const { data } = await api.get('/api/necesidades/me');
    seedSubcategories('ENTIDAD_BENEFICIARIA', { needs: data });
    if (!data.length) {
      container.innerHTML = '<p class="empty-message">Todavía no cargaste necesidades.</p>';
      return;
    }
    container.innerHTML = renderNeedsHistory({
      needs: data.map((need) => ({
        ...need,
        status: need.activa ? 'Activa' : need.estado,
        frequency: need.tipoNecesidad === 'RECURRENTE' ? `cada ${need.diasRecurrencia} días` : need.causa,
      })),
    });
  } catch {
    container.innerHTML = '<p class="form-error" role="alert">No se pudieron cargar tus necesidades. <button class="button button-quiet" data-retry>Reintentar</button></p>';
    container.querySelector('[data-retry]').addEventListener('click', loadNeeds);
  }
}

function showError(message) {
  const error = document.querySelector('#need-error');
  error.textContent = message;
  error.hidden = false;
}
function clearError() { document.querySelector('#need-error').hidden = true; }