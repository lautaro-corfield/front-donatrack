import Handlebars from 'handlebars';
import { api } from '../../models/api.js';
import { cachedGet, clearCache } from '../../models/cache.js';
import { uploadImageToCloudinary } from '../../models/cloudinary.js';
import { statusMeta } from '../../models/formatters.js';
import {
  DEFAULT_PAGE_SIZE,
  bindPaginationControls,
  buildPageUrl,
  buildPaginationModel,
  parsePaginatedResponse,
} from '../../models/pagination.js';
import { addSubcategoryToCache, prefetchSubcategories, seedSubcategories } from '../../models/subcategorias.js';
import { bindSteppers } from '../stepper.js';
import { bindSubcategoryAutocomplete, createDebouncedSearch } from '../autocomplete.js';
import { bindOptionGroup, errorMessage, setButtonLoading } from '../ui.js';
import donationsSource from '../../views/templates/admin-donations.hbs?raw';
import donationRowSource from '../../views/templates/admin-donation-row.hbs?raw';
import donationSkeletonSource from '../../views/templates/admin-donation-skeleton.hbs?raw';
import matchmakingResultsSource from '../../views/templates/admin-matchmaking-results.hbs?raw';
import formSource from '../../views/templates/admin-donation-form.hbs?raw';
import detailSource from '../../views/templates/admin-donation-detail.hbs?raw';
import itemSource from '../../views/templates/donation-item.hbs?raw';
import numberStepperSource from '../../views/templates/number-stepper.hbs?raw';
import paginationSource from '../../views/templates/pagination.hbs?raw';

Handlebars.registerPartial('adminDonationRow', donationRowSource);
Handlebars.registerPartial('adminDonationSkeleton', donationSkeletonSource);
Handlebars.registerPartial('numberStepper', numberStepperSource);
Handlebars.registerPartial('pagination', paginationSource);

const renderDonationsTemplate = Handlebars.compile(donationsSource);
const renderDonationRow = Handlebars.compile(donationRowSource);
const renderDonationSkeleton = Handlebars.compile(donationSkeletonSource);
const renderMatchmakingResults = Handlebars.compile(matchmakingResultsSource);
const renderDonationForm = Handlebars.compile(formSource);
const renderDonationDetail = Handlebars.compile(detailSource);
const renderDonationItem = Handlebars.compile(itemSource);

const SKELETON_ROWS = [
  { descWidthClass: 'skeleton-w-80', itemTitleWidthClass: 'skeleton-w-60', itemSubWidthClass: 'skeleton-w-80', donanteWidthClass: 'skeleton-w-70', destWidthClass: 'skeleton-w-65' },
  { descWidthClass: 'skeleton-w-65', itemTitleWidthClass: 'skeleton-w-55', itemSubWidthClass: 'skeleton-w-75', donanteWidthClass: 'skeleton-w-85', destWidthClass: 'skeleton-w-60' },
  { descWidthClass: 'skeleton-w-85', itemTitleWidthClass: 'skeleton-w-70', itemSubWidthClass: 'skeleton-w-80', donanteWidthClass: 'skeleton-w-60', destWidthClass: 'skeleton-w-70' },
  { descWidthClass: 'skeleton-w-70', itemTitleWidthClass: 'skeleton-w-50', itemSubWidthClass: 'skeleton-w-75', donanteWidthClass: 'skeleton-w-75', destWidthClass: 'skeleton-w-80' },
  { descWidthClass: 'skeleton-w-75', itemTitleWidthClass: 'skeleton-w-60', itemSubWidthClass: 'skeleton-w-70', donanteWidthClass: 'skeleton-w-70', destWidthClass: 'skeleton-w-65' },
];

let activeMatchmakingRequest = 0;

function isAllInDeposit(donation) {
  const segments = donation?.donacionesSegmentadas || [];
  if (!segments.length) return false;
  return segments.every((segment) => String(segment.estado || '').toUpperCase() === 'EN_DEPOSITO');
}

function donationsViewModel(overrides = {}) {
  const params = new URLSearchParams(location.search);
  const pagina = Math.max(1, Number.parseInt(params.get('pagina') || '1', 10) || 1);
  const tamanio = Math.max(1, Number.parseInt(params.get('tamanio') || String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE);
  return {
    pagina,
    tamanio,
    pagination: { showPagination: false },
    ...overrides,
  };
}

export function renderDonationsSkeleton() {
  return renderDonationsTemplate(donationsViewModel({ loading: true, skeletons: SKELETON_ROWS }));
}

function mapDonation(item) {
  const segments = (item.donacionesSegmentadas || []).map((segment) => ({
    ...segment,
    ...statusMeta(segment.estado),
    unit: segment.unidad || '',
    entidadBeneficiaria: segment.entidadNombre || segment.entidadBeneficiariaNombre,
  }));
  const canEditOrDelete = isAllInDeposit(item);
  return {
    ...item,
    canEditOrDelete,
    destinations: [...new Set(segments.map((segment) => segment.entidadBeneficiaria).filter(Boolean))].join(', ') || 'Sin asignar',
    donacionesSegmentadas: segments,
  };
}

function parseSingleElement(html) {
  const template = document.createElement('template');
  template.innerHTML = html.trim();
  return template.content.firstElementChild;
}

function renderGridBodyState(context) {
  const container = document.querySelector('#donations-grid-body');
  if (!container) return;
  const temp = document.createElement('div');
  temp.innerHTML = renderDonationsTemplate(donationsViewModel(context));
  const newBody = temp.querySelector('#donations-grid-body');
  if (newBody) container.innerHTML = newBody.innerHTML;
  container.removeAttribute('aria-busy');
}

export function setupMatchmakingModal() {
  const modal = document.querySelector('#matchmaking-modal');
  if (!modal) return;
  modal.querySelector('[data-close-matchmaking]')?.addEventListener('click', () => modal.close());
  modal.addEventListener('click', (event) => {
    if (event.target === modal) modal.close();
  });
}

export async function loadDonationsData() {
  if (!window.__donationsPopstateBound) {
    window.__donationsPopstateBound = true;
    window.addEventListener('popstate', () => {
      if (document.querySelector('#donations-grid-body')) loadDonationsData();
    });
  }

  const { pagina, tamanio } = donationsViewModel();
  const container = document.querySelector('#donations-grid-body');
  const pagination = document.querySelector('#donations-pagination');

  if (container) {
    const skeletonTemp = document.createElement('div');
    skeletonTemp.innerHTML = renderDonationsSkeleton();
    const skeletonBody = skeletonTemp.querySelector('#donations-grid-body');
    if (skeletonBody) container.innerHTML = skeletonBody.innerHTML;
    container.setAttribute('aria-busy', 'true');
  }
  pagination?.querySelector('.pagination-bar')?.classList.add('is-loading');

  try {
    const data = await cachedGet(`donaciones:${pagina}:${tamanio}`, () => (
      api.get('/donaciones', { params: { pagina, tamanio } }).then((res) => res.data)
    ));
    const paginated = parsePaginatedResponse(data, pagina, tamanio);

    // Si se eliminó el último ítem de una página > 1, retrocede automáticamente a la anterior.
    if (!paginated.items.length && pagina > 1 && paginated.totalItems > 0) {
      const prevUrl = buildPageUrl(pagina - 1, location.search, 'pagina', { tamanio });
      history.replaceState({}, '', prevUrl);
      await loadDonationsData();
      return;
    }

    seedSubcategories('ADMIN', { donations: paginated.items });
    const rows = paginated.items.map(mapDonation);

    const paginationModel = buildPaginationModel(paginated, {
      search: location.search,
      ariaLabel: 'Paginación de donaciones',
    });

    const html = renderDonationsTemplate(donationsViewModel({
      donations: rows,
      loading: false,
      pagination: paginationModel,
    }));
    const temp = document.createElement('div');
    temp.innerHTML = html;

    if (container) {
      const newBody = temp.querySelector('#donations-grid-body');
      if (newBody) container.innerHTML = newBody.innerHTML;
      container.removeAttribute('aria-busy');
    }

    if (pagination) {
      const newPagination = temp.querySelector('#donations-pagination');
      pagination.innerHTML = newPagination ? newPagination.innerHTML : '';
      bindPaginationControls(pagination, {
        search: location.search,
        onPageChange: (nextPage) => {
          const nextUrl = buildPageUrl(nextPage, location.search, 'pagina', { tamanio });
          history.pushState({}, '', nextUrl);
          loadDonationsData();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        },
        onSizeChange: (nextSize) => {
          const nextUrl = buildPageUrl(1, location.search, 'pagina', { tamanio: nextSize });
          history.pushState({}, '', nextUrl);
          loadDonationsData();
          window.scrollTo({ top: 0, behavior: 'smooth' });
        },
      });
    }

    bindDonationRows(document.querySelector('#donations-grid-body'));
  } catch (err) {
    renderGridBodyState({
      error: errorMessage(err, 'Ocurrió un error al consultar las donaciones.'),
      loading: false,
    });
    pagination?.replaceChildren();
    document.querySelector('#btn-retry-donations')?.addEventListener('click', loadDonationsData);
  }
}

async function fetchSingleDonation(donationId) {
  try {
    const { data } = await api.get(`/donaciones/${encodeURIComponent(donationId)}`);
    if (data && Array.isArray(data.donacionesSegmentadas)) return data;
  } catch {
    /* Si el endpoint individual no trae segmentos completos, se busca en la página actual. */
  }
  const { pagina, tamanio } = donationsViewModel();
  const { data } = await api.get('/donaciones', { params: { pagina, tamanio } });
  const { items } = parsePaginatedResponse(data, pagina, tamanio);
  return items.find((item) => String(item.id) === String(donationId)) || null;
}

async function refreshDonationBlock(donationId) {
  const existingRow = document.querySelector(`[data-donation-row="${CSS.escape(String(donationId))}"]`);
  if (!existingRow) {
    await loadDonationsData();
    return;
  }

  const skeletonRow = parseSingleElement(renderDonationSkeleton({ ...SKELETON_ROWS[0], id: donationId }));
  existingRow.replaceWith(skeletonRow);

  try {
    const updated = await fetchSingleDonation(donationId);
    if (!updated) {
      await loadDonationsData();
      return;
    }
    const freshRow = parseSingleElement(renderDonationRow(mapDonation(updated)));
    skeletonRow.replaceWith(freshRow);
    bindDonationRows(freshRow);
  } catch (error) {
    skeletonRow.replaceWith(existingRow);
    alert(errorMessage(error, 'La operación se completó, pero no pudimos actualizar esta donación.'));
  }
}

function bindDonationRows(scope) {
  if (!scope) return;
  bindMatchmaking(scope);
  bindDeletes(scope);
}

function bindDeletes(scope = document) {
  scope.querySelectorAll('[data-delete]').forEach((button) => button.addEventListener('click', async () => {
    const donationId = button.dataset.delete;
    const row = button.closest('[data-donation-row]');
    if (!row) return;
    if (button.disabled || row.dataset.canEditOrDelete === 'false') {
      alert('Solo se pueden eliminar donaciones que estén en depósito.');
      return;
    }
    if (!confirm(`¿Eliminar la donación “${button.dataset.description}”?`)) return;

    const skeletonRow = parseSingleElement(renderDonationSkeleton({ ...SKELETON_ROWS[0], id: donationId }));
    row.replaceWith(skeletonRow);
    try {
      await api.delete(`/donaciones/${encodeURIComponent(donationId)}`);
      clearCache('donaciones');
      // Recarga la página actual para actualizar totales y rellenar el lugar eliminado.
      await loadDonationsData();
    } catch (error) {
      skeletonRow.replaceWith(row);
      alert(errorMessage(error, 'No se pudo eliminar la donación.'));
    }
  }));
}

function bindMatchmaking(scope = document) {
  scope.querySelectorAll('[data-match]').forEach((button) => button.addEventListener('click', () => {
    openMatchmakingModal({
      segmentId: button.dataset.match,
      donationId: button.dataset.donationId,
      segmentLabel: button.dataset.segmentLabel || 'Segmento',
    });
  }));
}

async function openMatchmakingModal({ segmentId, donationId, segmentLabel }) {
  const modal = document.querySelector('#matchmaking-modal');
  const info = document.querySelector('#matchmaking-segment-info');
  const body = document.querySelector('#matchmaking-modal-body');
  if (!modal || !body) return;

  const requestId = ++activeMatchmakingRequest;
  if (info) info.textContent = `${segmentLabel} · Segmento #${segmentId}`;
  body.innerHTML = renderMatchmakingResults({ loading: true });
  if (!modal.open) modal.showModal();

  try {
    const { data } = await api.get('/matchmaking/ranking', { params: { donacionSegmentadaId: Number(segmentId) } });
    if (requestId !== activeMatchmakingRequest) return;

    const productName = data.subCategoria || segmentLabel.split(' · ')[0] || 'este producto';
    const rawCandidates = data.huboCoincidencias ? (data.coincidencias || []) : [];

    const candidates = rawCandidates.map((entidadBeneficiaria) => ({
      id: entidadBeneficiaria.id,
      razonSocial: entidadBeneficiaria.razonSocial,
      needsLabel: `${entidadBeneficiaria.cantNecesidadesActivas ?? 0} ${entidadBeneficiaria.cantNecesidadesActivas === 1 ? 'necesidad activa' : 'necesidades activas'}`,
    }));

    body.innerHTML = renderMatchmakingResults({
      loading: false,
      heading: `${productName} · Entidades compatibles`,
      productName,
      candidates,
    });

    body.querySelectorAll('[data-assign-entidad-beneficiaria]').forEach((assignButton) => {
      assignButton.addEventListener('click', async () => {
        const allButtons = [...body.querySelectorAll('[data-assign-entidad-beneficiaria]')];
        allButtons.forEach((btn) => { btn.disabled = true; });
        setButtonLoading(assignButton, true, 'Asignando…');
        try {
          await api.post('/matchmaking/asignar', {
            donacionSegmentadaId: Number(segmentId),
            entidadBeneficiariaId: Number(assignButton.dataset.assignEntidadBeneficiaria),
          });
          clearCache('donaciones');
          clearCache('entidades');
          modal.close();
          await refreshDonationBlock(donationId);
        } catch (error) {
          alert(errorMessage(error, 'No se pudo asignar esta entidad.'));
          setButtonLoading(assignButton, false);
          allButtons.forEach((btn) => { btn.disabled = false; });
        }
      });
    });
  } catch (error) {
    if (requestId !== activeMatchmakingRequest) return;
    body.innerHTML = renderMatchmakingResults({
      loading: false,
      error: errorMessage(error, 'No se pudo calcular el ranking. Revisá que el segmento siga en depósito.'),
    });
    body.querySelector('[data-retry-matchmaking]')?.addEventListener('click', () => {
      openMatchmakingModal({ segmentId, donationId, segmentLabel });
    });
  }
}

function safePhotoUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === 'https:' ? url.href : '';
  } catch {
    return '';
  }
}

// Las fechas de vencimiento son solo de calendario: el back las manda a medianoche UTC y,
// al mostrarlas en hora local (UTC-3), caerian un dia antes. Se formatean en UTC.
function formatDate(value, timeZone = 'UTC') {
  const date = value ? new Date(value) : null;
  return date && !Number.isNaN(date.getTime()) ? date.toLocaleDateString('es-AR', { timeZone }) : '';
}

export function prepareDonationDetail(donation) {
  return {
    ...donation,
    canEditOrDelete: isAllInDeposit(donation),
    // La fecha de ingreso si lleva hora real: se muestra en la zona del navegador.
    fechaIngreso: formatDate(donation.fechaIngreso, undefined),
    donacionesSegmentadas: (donation.donacionesSegmentadas || []).map((segment) => ({
      ...segment,
      ...statusMeta(segment.estado),
      unit: segment.unidad || '',
      entidadBeneficiaria: segment.entidadNombre || segment.entidadBeneficiariaNombre,
      bienes: (segment.bienes || []).map((good) => ({
        ...good,
        foto: safePhotoUrl(good.foto),
        esPerecedero: good.tipo === 'PERECEDERO',
        vencimiento: formatDate(good.fechaVencimiento),
        estadoBien: good.estadoBien === 'NUEVO' ? 'Nuevo' : good.estadoBien === 'USADO' ? 'Usado' : '',
      })),
    })),
  };
}

export async function donationDetailPage() {
  const id = new URLSearchParams(location.search).get('id');
  if (!id) throw new Error('Falta el identificador de la donación.');
  const { data } = await api.get(`/donaciones/${encodeURIComponent(id)}`);
  return renderDonationDetail(prepareDonationDetail(data));
}

export async function donationFormPage(page) {
  const id = new URLSearchParams(location.search).get('id');
  let donation = {};
  if (page === 'edit') {
    if (!id) throw new Error('Falta el identificador de la donación.');
    const { data } = await api.get(`/donaciones/${encodeURIComponent(id)}`);
    if (!isAllInDeposit(data)) {
      return `
        <header class="page-heading">
          <div>
            <h1>No editable</h1>
            <p>Solo se pueden editar donaciones que estén completamente en estado <strong>EN_DEPOSITO</strong>.</p>
          </div>
          <a href="/portal/admin-donaciones.html" class="button button-primary">Volver a donaciones</a>
        </header>
      `;
    }
    donation = data;
  }
  return renderDonationForm({
    create: page === 'new',
    title: page === 'new' ? 'Registrar donación' : 'Editar donación',
    subtitle: page === 'new' ? 'Ingresá los datos y los bienes que entran al depósito.' : 'Actualizá la descripción de esta donación.',
    descripcion: donation.descripcion || '',
  });
}

export function bindNewForm() {
  const form = document.querySelector('#donation-form');
  const donanteSearch = document.querySelector('#donante-search');
  const results = document.querySelector('#donante-results');
  const selected = document.querySelector('#selected-donante');
  const items = document.querySelector('#donation-items');
  let donante = null;
  let nextId = 1;

  const syncItemsMeta = () => {
    const nodes = [...items.querySelectorAll('.donation-item')];
    nodes.forEach((node, index) => {
      const title = node.querySelector('[data-item-title]');
      if (title) title.textContent = `Bien ${index + 1}`;
      node.setAttribute('aria-label', `Bien ${index + 1}`);
      const removeButton = node.querySelector('[data-remove-item]');
      if (removeButton) {
        removeButton.disabled = nodes.length <= 1;
        removeButton.setAttribute('aria-label', `Quitar bien ${index + 1}`);
      }
    });
  };

  const addItem = () => {
    const id = nextId++;
    items.insertAdjacentHTML('beforeend', renderDonationItem({
      id,
      number: items.querySelectorAll('.donation-item').length + 1,
      cantidadId: `bien-${id}-cantidad`,
      cantidadName: `bien-${id}-cantidad`,
    }));
    bindItem(items.lastElementChild, syncItemsMeta);
    syncItemsMeta();
  };

  addItem();
  prefetchSubcategories('ADMIN');
  document.querySelector('#add-item').addEventListener('click', addItem);

  const donanteSearcher = createDebouncedSearch({
    delay: 300,
    onSearch: async (query, signal) => {
      const clean = query.replace(/[.\s-]/g, '');
      const { data } = /^\d+$/.test(clean)
        ? await api.get('/donantes/dni', { params: { dni: clean }, signal })
        : await api.get('/donantes/buscar/email', { params: { email: query, pagina: 1, tamanio: 5 }, signal });
      if (signal.aborted || donanteSearch.value.trim() !== query) return;
      const list = /^\d+$/.test(clean)
        ? (Array.isArray(data) ? data : data ? [data] : [])
        : parsePaginatedResponse(data, 1, 5).items;
      if (!list.length) {
        results.textContent = 'No encontramos ese donante.';
        donanteSearch.setAttribute('aria-expanded', 'true');
        return;
      }
      results.replaceChildren(...list.map((person) => {
        const details = person.persona || person;
        const email = details.contactoPredeterminado || details.medioPredeterminado?.valor ||
          (Array.isArray(details.mediosDeContacto)
            ? details.mediosDeContacto.find((contact) => (contact.medio || contact.tipoNotificador) === 'EMAIL')?.valor
            : '') || person.email || person.dni || details.nroDocumento || details.cuit || '';
        const name = person.nombreCompleto ||
          [details.nombre, details.apellido].filter(Boolean).join(' ') ||
          details.razonSocial || person.nombre || person.razonSocial || 'Donante';
        const button = document.createElement('button');
        button.type = 'button';
        button.className = 'search-result';
        button.setAttribute('role', 'option');
        button.textContent = `${name} · ${email}`;
        button.addEventListener('click', () => {
          donanteSearcher.cancel();
          donante = person;
          selected.textContent = `Donante: ${button.textContent}`;
          selected.hidden = false;
          donanteSearch.value = button.textContent;
          donanteSearch.setAttribute('aria-expanded', 'false');
          results.replaceChildren();
        });
        return button;
      }));
      donanteSearch.setAttribute('aria-expanded', 'true');
    },
    onError: () => {
      results.textContent = 'No encontramos ese donante.';
      donanteSearch.setAttribute('aria-expanded', 'true');
    },
  });

  donanteSearch.addEventListener('input', () => {
    donante = null;
    selected.hidden = true;
    const query = donanteSearch.value.trim();
    if (query.length < 3) {
      donanteSearcher.cancel();
      donanteSearch.setAttribute('aria-expanded', 'false');
      results.replaceChildren();
      return;
    }
    donanteSearcher.run(query);
  });

  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const error = document.querySelector('#donation-error');
    const submitBtn = form.querySelector('[type="submit"]');
    error.hidden = true;
    if (!donante?.id) {
      error.textContent = 'Seleccioná un donante de los resultados.';
      error.hidden = false;
      return;
    }

    const fd = new FormData(form);
    const itemNodes = [...items.querySelectorAll('.donation-item')];
    const goods = itemNodes.map((node) => readGood(fd, node.dataset.item));

    if (submitBtn) {
      setButtonLoading(submitBtn, true, 'Guardando…');
    }

    try {
      const filesToUpload = itemNodes.map((node) => {
        const file = fd.get(`bien-${node.dataset.item}-foto`);
        return file instanceof Blob && file.size > 0 ? file : null;
      });

      if (filesToUpload.some(Boolean)) {
        if (submitBtn) setButtonLoading(submitBtn, true, 'Subiendo imágenes…');
        const uploadedUrls = await Promise.all(
          filesToUpload.map((file) => (file ? uploadImageToCloudinary(file) : Promise.resolve(undefined))),
        );
        uploadedUrls.forEach((url, index) => {
          if (url) goods[index].foto = url;
        });
        if (submitBtn) setButtonLoading(submitBtn, true, 'Guardando…');
      }

      await api.post('/donaciones', {
        descripcion: fd.get('descripcion'),
        donanteId: donante.id,
        bienes: goods,
      });
      clearCache('donaciones');
      goods.forEach((good) => addSubcategoryToCache('ADMIN', good.subCategoria?.descripcion, good.subCategoria?.categoria));
      location.assign('/portal/admin-donaciones.html');
    } catch (e) {
      error.textContent = errorMessage(e, 'No se pudo guardar la donación.');
      error.hidden = false;
      setButtonLoading(submitBtn, false);
    }
  });
}

function bindItem(node, onItemsChange) {
  bindSteppers(node);

  const categorySelect = node.querySelector('select[name$="-categoria"]');
  const subcategoryAutocomplete = bindSubcategoryAutocomplete(
    node.querySelector('[data-subcategory-input]'),
    node.querySelector('[data-subcategory-results]'),
    {
      role: 'ADMIN',
      getCategory: () => categorySelect?.value || '',
    },
  );
  categorySelect?.addEventListener('change', () => {
    subcategoryAutocomplete.refresh();
  });

  const photoInput = node.querySelector('[data-photo-input]');
  const photoPreview = node.querySelector('[data-photo-preview]');
  const photoPreviewImg = node.querySelector('[data-photo-preview-img]');
  const photoClearBtn = node.querySelector('[data-photo-clear]');
  let previewObjectUrl = '';

  const clearPhotoPreview = () => {
    if (previewObjectUrl) {
      URL.revokeObjectURL(previewObjectUrl);
      previewObjectUrl = '';
    }
    if (photoPreviewImg) photoPreviewImg.removeAttribute('src');
    if (photoPreview) photoPreview.hidden = true;
  };

  photoInput?.addEventListener('change', () => {
    clearPhotoPreview();
    const file = photoInput.files?.[0];
    if (!file) return;
    if (!file.type.startsWith('image/')) {
      photoInput.value = '';
      return;
    }
    previewObjectUrl = URL.createObjectURL(file);
    if (photoPreviewImg) photoPreviewImg.src = previewObjectUrl;
    if (photoPreview) photoPreview.hidden = false;
  });

  photoClearBtn?.addEventListener('click', () => {
    if (photoInput) photoInput.value = '';
    clearPhotoPreview();
  });

  node.querySelector('[data-remove-item]')?.addEventListener('click', () => {
    if (document.querySelectorAll('.donation-item').length > 1) {
      clearPhotoPreview();
      subcategoryAutocomplete.destroy();
      node.remove();
      onItemsChange?.();
    }
  });

  const unitInput = node.querySelector('[data-unit-input]');
  const unitLabel = node.querySelector('[data-unit-label]');
  const unitButtons = [...node.querySelectorAll('[data-unit-value]')];
  bindOptionGroup(unitButtons, {
    attribute: 'aria-checked',
    valueKey: 'unitValue',
    onSelect: (value, button) => {
      if (unitInput) unitInput.value = value;
      if (unitLabel && button?.dataset.unitText) unitLabel.textContent = button.dataset.unitText;
    },
  });

  const conditionInput = node.querySelector('[data-condition-input]');
  const conditionButtons = [...node.querySelectorAll('[data-condition-value]')];
  bindOptionGroup(conditionButtons, {
    attribute: 'aria-checked',
    valueKey: 'conditionValue',
    onSelect: (value) => { if (conditionInput) conditionInput.value = value; },
  });

  const typeInput = node.querySelector('[data-type-input]');
  const typeTabs = [...node.querySelectorAll('[data-good-type]')];
  const typePanel = node.querySelector('.donation-type-slot');
  const perishableBlock = node.querySelector('[data-perishable]');
  const durableBlock = node.querySelector('[data-durable]');
  const expirationInput = perishableBlock?.querySelector('input');

  bindOptionGroup(typeTabs, {
    attribute: 'aria-selected',
    valueKey: 'goodType',
    onSelect: (value, tab) => {
      if (typeInput) typeInput.value = value;
      if (typePanel && tab?.id) typePanel.setAttribute('aria-labelledby', tab.id);
      const perishable = value === 'PERECEDERO';
      if (perishableBlock) perishableBlock.hidden = !perishable;
      if (durableBlock) durableBlock.hidden = perishable;
      if (expirationInput) expirationInput.required = perishable;
    },
  });
}

function readGood(fd, id) {
  const get = (name) => String(fd.get(`bien-${id}-${name}`) || '').trim();
  const type = get('tipo');
  const good = {
    nombre: get('nombre'),
    descripcion: get('descripcion'),
    cantidad: Number(get('cantidad')),
    subCategoria: { categoria: get('categoria'), descripcion: get('subcategoria'), unidad: get('unidad') },
    tipo: type,
  };
  if (type === 'PERECEDERO') good.fechaVencimiento = `${get('vencimiento')}T12:00:00-03:00`;
  else good.estadoBien = get('estado');
  return good;
}

export function bindEditForm() {
  const form = document.querySelector('#donation-form');
  if (!form) return;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const submitBtn = form.querySelector('[type="submit"]');
    const id = new URLSearchParams(location.search).get('id');
    setButtonLoading(submitBtn, true, 'Guardando…');
    try {
      await api.put(`/donaciones/${encodeURIComponent(id)}`, { descripcion: new FormData(form).get('descripcion') });
      clearCache('donaciones');
      location.assign('/portal/admin-donaciones.html');
    } catch (error) {
      setButtonLoading(submitBtn, false);
      const box = document.querySelector('#donation-error');
      box.textContent = errorMessage(error, 'No se pudo actualizar.');
      box.hidden = false;
    }
  });
}