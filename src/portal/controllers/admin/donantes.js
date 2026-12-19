import Handlebars from 'handlebars';
import { api } from '../../models/api.js';
import { cachedGet, clearCache } from '../../models/cache.js';
import { bindDonanteFormControls, buildDonantePayload, validateDonanteExtraFields } from '../../models/donante-form.js';
import { extractDonorContacts, formatPhoneWithPrefix, stripPhonePrefix } from '../../models/formatters.js';
import {
  DEFAULT_PAGE_SIZE,
  bindPaginationControls,
  buildPageUrl,
  buildPaginationModel,
  parsePaginatedResponse,
} from '../../models/pagination.js';
import { errorMessage, setButtonLoading } from '../ui.js';
import donanteCamposSource from '../../views/templates/donante-campos.hbs?raw';
import adminDonanteNuevoSource from '../../views/templates/admin-donante-nuevo.hbs?raw';
import adminDonorsSource from '../../views/templates/admin-donors.hbs?raw';
import paginationSource from '../../views/templates/pagination.hbs?raw';

Handlebars.registerPartial('donanteCampos', donanteCamposSource);
Handlebars.registerPartial('pagination', paginationSource);
const renderAdminDonanteNuevo = Handlebars.compile(adminDonanteNuevoSource);
const renderAdminDonors = Handlebars.compile(adminDonorsSource);

const DONOR_FILTERS = [
  { key: 'email', label: 'Correo electrónico', fieldLabel: 'Correo electrónico', placeholder: 'Ej: maria@correo.com (mín. 2 caracteres)', inputType: 'text', inputMode: 'email', minLength: 2, maxLength: 254, endpoint: '/donantes/buscar/email', param: 'email', hint: 'Buscá por coincidencia parcial o exacta de correo electrónico.' },
  { key: 'nombre', label: 'Nombre o razón social', fieldLabel: 'Nombre o razón social', placeholder: 'Ej: Carlos o Fundación (mín. 2 caracteres)', inputType: 'text', inputMode: 'text', minLength: 2, maxLength: 254, endpoint: '/donantes/buscar/nombre', param: 'nombre', hint: 'Buscá por nombre, apellido o razón social.' },
];
const DONOR_SKELETON_ROWS = [
  { nameClass: 'skeleton-w-75', emailClass: 'skeleton-w-85', phoneClass: 'skeleton-w-70', docClass: 'skeleton-w-60' },
  { nameClass: 'skeleton-w-65', emailClass: 'skeleton-w-75', phoneClass: 'skeleton-w-65', docClass: 'skeleton-w-50' },
  { nameClass: 'skeleton-w-80', emailClass: 'skeleton-w-70', phoneClass: 'skeleton-w-75', docClass: 'skeleton-w-65' },
  { nameClass: 'skeleton-w-60', emailClass: 'skeleton-w-85', phoneClass: 'skeleton-w-60', docClass: 'skeleton-w-55' },
  { nameClass: 'skeleton-w-70', emailClass: 'skeleton-w-65', phoneClass: 'skeleton-w-70', docClass: 'skeleton-w-60' },
  { nameClass: 'skeleton-w-75', emailClass: 'skeleton-w-80', phoneClass: 'skeleton-w-65', docClass: 'skeleton-w-50' },
];

function donorViewModel(overrides = {}) {
  const params = new URLSearchParams(location.search);
  const pagina = Math.max(1, Number.parseInt(params.get('pagina') || '1', 10) || 1);
  const tamanio = Math.max(1, Number.parseInt(params.get('tamanio') || String(DEFAULT_PAGE_SIZE), 10) || DEFAULT_PAGE_SIZE);
  const activeFilter = DONOR_FILTERS.find((item) => item.key === params.get('filtro')) || DONOR_FILTERS[0];
  const termino = (params.get('termino') || '').trim();
  return { filters: DONOR_FILTERS.map((item) => ({ ...item, selected: item.key === activeFilter.key })), activeFilter, termino, pagina, tamanio, pagination: { showPagination: false }, ...overrides };
}

function renderDonorsSkeleton() {
  return renderAdminDonors(donorViewModel({ loading: true, skeletons: DONOR_SKELETON_ROWS }));
}

function contactOf(person, medium) {
  const values = person?.mediosDeContacto;
  if (Array.isArray(values)) return values.find((item) => (item.medio || item.tipoNotificador) === medium)?.valor || '';
  const legacy = person?.medioDeContacto;
  return Array.isArray(legacy?.[medium]) ? legacy[medium][0] || '' : '';
}

function showResult(id, text, error = false, loading = false) {
  const box = document.getElementById(id);
  if (!box) return;
  box.textContent = text;
  box.hidden = false;
  box.classList.toggle('form-error', error);
  box.classList.toggle('status-loading', loading);
  box.setAttribute('role', error ? 'alert' : 'status');
}

export function renderAdminDonanteNuevoSkeleton() {
  return renderAdminDonanteNuevo({ loading: true });
}

export async function renderDonantesResourcePage(page) {
  if (page === 'admin-donantes') {
    return '<header class="page-heading"><div><h1>Gestión de donantes</h1><p>Administrá el directorio de donantes.</p></div></header><div class="dashboard-grid" role="region" aria-label="Accesos rápidos de donantes"><a class="dashboard-panel quick-link" href="/portal/admin-donantes-lista.html"><h2>Ver donantes</h2><p>Buscar, editar o dar de baja registros.</p></a><a class="dashboard-panel quick-link" href="/portal/admin-donantes-nuevo.html"><h2>Nuevo donante</h2><p>Registrar una persona humana o jurídica.</p></a><a class="dashboard-panel quick-link" href="/portal/admin-donantes-importar.html"><h2>Importar archivo</h2><p>Cargar donantes desde CSV o Excel.</p></a></div>';
  }
  if (page === 'admin-donantes-lista') {
    return renderDonorsSkeleton();
  }
  if (page === 'admin-donantes-importar') {
    return '<header class="page-heading"><div><h1>Importar donantes</h1><p>Seleccioná un archivo CSV o Excel para cargar varios registros.</p></div></header><form id="donante-import" class="registration-form dashboard-panel" aria-label="Formulario de importación de donantes"><label class="field"><span>Archivo CSV o Excel</span><input name="file" type="file" accept=".csv,.xlsx,.xls" required></label><p id="resource-result" class="status-message" role="status" aria-live="polite" hidden></p><button class="button button-primary" type="submit">Importar donantes</button></form>';
  }
  return null;
}

export function mountAdminDonanteNuevoForm() {
  const container = document.querySelector('#admin-donante-form-container');
  if (!container) return;

  const extractContainerHtml = (loading) => {
    const temp = document.createElement('div');
    temp.innerHTML = renderAdminDonanteNuevo({ loading });
    return temp.querySelector('#admin-donante-form-container')?.innerHTML || '';
  };

  requestAnimationFrame(() => {
    container.innerHTML = extractContainerHtml(false);
    const form = container.querySelector('#donante-create');
    if (!form) return;
    const errorBox = form.querySelector('#resource-error');
    const controls = bindDonanteFormControls(form, {
      onTypeChange: () => { if (errorBox) errorBox.hidden = true; },
    });

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      if (errorBox) errorBox.hidden = true;
      if (!form.reportValidity()) return;

      const tipo = controls.getType();
      const validationError = validateDonanteExtraFields(form, tipo);
      if (validationError) {
        showResult('resource-error', validationError, true);
        return;
      }

      const payload = buildDonantePayload(form, tipo);
      const skeletonWrapper = document.createElement('div');
      skeletonWrapper.innerHTML = extractContainerHtml(true);
      form.hidden = true;
      container.append(skeletonWrapper);

      try {
        await api.post(`/donantes/${tipo}`, payload);
        clearCache('donantes');
        location.assign('/portal/admin-donantes-lista.html');
      } catch (e) {
        skeletonWrapper.remove();
        form.hidden = false;
        showResult('resource-error', errorMessage(e, 'No se pudo guardar el donante.'), true);
      }
    });
  });
}

export function bindDonantes(bindRows = true) {
  if (bindRows && document.querySelector('#donor-filter-form')) {
    const form = document.querySelector('#donor-filter-form');
    const input = document.querySelector('#donor-search-term');
    form.querySelectorAll('input[name="filtro"]').forEach((radio) => radio.addEventListener('change', () => {
      const config = DONOR_FILTERS.find((item) => item.key === radio.value);
      if (!config) return;
      document.querySelector('#donor-filter-field-label').textContent = config.fieldLabel;
      document.querySelector('#donor-filter-hint').textContent = config.hint;
      input.type = config.inputType; input.inputMode = config.inputMode;
      input.minLength = config.minLength; input.maxLength = config.maxLength; input.placeholder = config.placeholder;
    }));
    if (!window.__donorsPopstateBound) {
      window.__donorsPopstateBound = true;
      window.addEventListener('popstate', () => {
        if (document.querySelector('#donors-table-body')) loadDonantesFiltrados();
      });
    }
    loadDonantesFiltrados();
    return;
  }
  document.querySelector('#donante-filter')?.addEventListener('input', (e) => {
    const query = e.target.value.toLowerCase();
    document.querySelectorAll('[data-donante-row]').forEach((row) => {
      row.hidden = !row.textContent.toLowerCase().includes(query);
    });
  });

  document.querySelectorAll('[data-delete-donante], [data-delete-donor]').forEach((button) => {
    button.addEventListener('click', async () => {
      const id = button.dataset.deleteDonante || button.dataset.deleteDonor;
      if (!id) return;
      const email = button.dataset.email || id;
      if (!confirm(`¿Eliminar el registro de ${email}?`)) return;
      setButtonLoading(button, true);
      try {
        await api.delete(`/donantes/${encodeURIComponent(id)}`);
        clearCache('donantes');
        button.closest('tr').remove();
      } catch (e) {
        setButtonLoading(button, false);
        alert(errorMessage(e, 'No se pudo eliminar.'));
      }
    });
  });

  const dialog = document.querySelector('#edit-donante-dialog, #edit-donor-dialog');
  const edit = document.querySelector('#donante-edit, #donor-edit');
  document.querySelectorAll('[data-edit-donante], [data-edit-donor]').forEach((button) => {
    button.addEventListener('click', async () => {
      setButtonLoading(button, true);
      try {
        const id = button.dataset.editDonante || button.dataset.editDonor;
        const email = button.dataset.email || '';
        if (!id) return;
        const { data } = await api.get(`/donantes/${encodeURIComponent(id)}`);
        const p = data.persona || data;
        const human = p.tipoPersona === 'HUMANA' || Boolean(p.nombre);
        edit.dataset.id = id;
        edit.dataset.kind = human ? 'humano' : 'juridico';
        edit.elements.originalEmail.value = email;
        edit.elements.email.value = contactOf(p, 'EMAIL') || email;
        edit.elements.telefono.value = stripPhonePrefix(contactOf(p, 'SMS') || contactOf(p, 'WHATSAPP'));
        edit.elements.calle.value = p.direccion?.calle1 || p.direccion?.calle || '';
        edit.elements.altura.value = p.direccion?.altura || '';
        document.querySelector('#edit-human-fields').hidden = !human;
        document.querySelector('#edit-legal-fields').hidden = human;
        edit.elements.nombre.required = human;
        edit.elements.apellido.required = human;
        edit.elements.dni.required = human;
        edit.elements.razonSocial.required = !human;
        edit.elements.nombre.value = p.nombre || '';
        edit.elements.apellido.value = p.apellido || '';
        edit.elements.dni.value = p.nroDocumento || '';
        edit.elements.razonSocial.value = p.razonSocial || '';
        edit.elements.tipo.value = p.tipo || 'ONG';
        edit.elements.rubro.value = p.rubro || '';
        dialog.showModal();
      } catch (e) {
        alert(errorMessage(e, 'No se pudo cargar el donante.'));
      } finally {
        setButtonLoading(button, false);
      }
    });
  });

  document.querySelector('[data-close-dialog]')?.addEventListener('click', () => dialog.close());

  edit?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const fd = new FormData(edit);
    const human = edit.dataset.kind === 'humano';
    const email = String(fd.get('email') || '').trim();
    const phone = formatPhoneWithPrefix(fd.get('telefono'));
    const medium = phone ? { medio: 'SMS', valor: phone } : null;
    const body = {
      ...(human
        ? { nombre: fd.get('nombre'), apellido: fd.get('apellido'), nroDocumento: fd.get('dni') }
        : { razonSocial: fd.get('razonSocial'), tipo: fd.get('tipo'), rubro: fd.get('rubro') }),
      mediosDeContacto: [{ medio: 'EMAIL', valor: email }, ...(medium ? [medium] : [])],
      medioPredeterminado: { medio: 'EMAIL', valor: email },
      direccion: fd.get('calle') || fd.get('altura')
        ? { calle: String(fd.get('calle') || ''), calle1: String(fd.get('calle') || ''), altura: Number(fd.get('altura')) || 0 }
        : undefined,
    };
    const submitBtn = edit.querySelector('[type="submit"]');
    setButtonLoading(submitBtn, true, 'Guardando…');
    try {
      await api.put(`/donantes/${encodeURIComponent(edit.dataset.id)}/${edit.dataset.kind}`, body);
      clearCache('donantes');
      dialog.close();
      location.reload();
    } catch (e) {
      setButtonLoading(submitBtn, false);
      showResult('edit-error', errorMessage(e, 'No se pudo actualizar el donante.'), true);
    }
  });

  document.querySelector('#donante-import')?.addEventListener('submit', async (event) => {
    event.preventDefault();
    const form = event.currentTarget;
    const submitBtn = form.querySelector('[type="submit"]');
    const fileInput = form.querySelector('input[name="file"]');
    const file = new FormData(form).get('file');
    const body = new FormData();
    body.append('file', file);
    setButtonLoading(submitBtn, true, 'Importando donantes…');
    if (fileInput) fileInput.disabled = true;
    showResult('resource-result', 'Procesando archivo e importando donantes… Esto puede demorar unos segundos.', false, true);
    try {
      const { data } = await api.post('/donantes/importar', body, { headers: { 'Content-Type': undefined }, timeout: 180000 });
      clearCache('donantes');
      form.reset();
      showResult('resource-result', data.message || 'Importación completada.');
    } catch (e) {
      showResult('resource-result', errorMessage(e, 'No se pudo importar el archivo.'), true);
    } finally {
      setButtonLoading(submitBtn, false);
      if (fileInput) fileInput.disabled = false;
    }
  });
}

async function loadDonantesFiltrados() {
  const { pagina, tamanio, activeFilter, termino } = donorViewModel();
  const tbody = document.querySelector('#donors-table-body');
  const pagination = document.querySelector('#donors-pagination');

  if (tbody) {
    const skeletonTemp = document.createElement('div');
    skeletonTemp.innerHTML = renderDonorsSkeleton();
    tbody.innerHTML = skeletonTemp.querySelector('#donors-table-body').innerHTML;
    tbody.setAttribute('aria-busy', 'true');
  }
  pagination?.querySelector('.pagination-bar')?.classList.add('is-loading');

  try {
    const cacheKey = `donantes:${pagina}:${tamanio}:${termino ? `${activeFilter.key}:${termino.toLowerCase()}` : 'all'}`;
    const data = await cachedGet(cacheKey, () => (
      termino
        ? api.get(activeFilter.endpoint, { params: { [activeFilter.param]: termino, pagina, tamanio } }).then((res) => res.data)
        : api.get('/donantes', { params: { pagina, tamanio } }).then((res) => res.data)
    ));

    const paginated = parsePaginatedResponse(data, pagina, tamanio);
    const donors = paginated.items.map((d) => {
      const { email: rawEmail, phone } = extractDonorContacts(d);
      const name =
        d.nombreCompleto ||
        (d.persona?.nombre ? `${d.persona.nombre} ${d.persona.apellido || ''}`.trim() : '') ||
        d.persona?.razonSocial ||
        d.nombre ||
        d.razonSocial ||
        '—';
      const kind = d.persona?.tipoPersona || (d.persona?.razonSocial || d.razonSocial ? 'Jurídica' : d.persona?.nombre ? 'Humana' : d.tipoPersona || '');
      return { id: d.id, rawEmail, name, email: rawEmail || '—', phone, kind, isMutedKind: kind.toLowerCase().startsWith('jur'), document: d.persona?.nroDocumento || d.persona?.cuit || d.dni || '' };
    });

    const paginationModel = buildPaginationModel(paginated, {
      search: location.search,
      ariaLabel: 'Paginación de donantes',
    });
    const html = renderAdminDonors(donorViewModel({ donors, loading: false, pagination: paginationModel }));
    const temp = document.createElement('div');
    temp.innerHTML = html;
    tbody.innerHTML = temp.querySelector('#donors-table-body').innerHTML;
    tbody.removeAttribute('aria-busy');
    pagination.innerHTML = temp.querySelector('#donors-pagination').innerHTML;
    bindPaginationControls(pagination, {
      search: location.search,
      onPageChange: (nextPage) => {
        const nextUrl = buildPageUrl(nextPage, location.search, 'pagina', { tamanio });
        history.pushState({}, '', nextUrl);
        loadDonantesFiltrados();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
      onSizeChange: (nextSize) => {
        const nextUrl = buildPageUrl(1, location.search, 'pagina', { tamanio: nextSize });
        history.pushState({}, '', nextUrl);
        loadDonantesFiltrados();
        window.scrollTo({ top: 0, behavior: 'smooth' });
      },
    });
    bindDonantes(false);
  } catch (error) {
    const temp = document.createElement('div'); temp.innerHTML = renderAdminDonors(donorViewModel({ loading: false, error: errorMessage(error, 'No se pudieron cargar los donantes.') }));
    tbody.innerHTML = temp.querySelector('#donors-table-body').innerHTML;
    tbody.removeAttribute('aria-busy');
    pagination.replaceChildren();
    document.querySelector('#btn-retry-donors')?.addEventListener('click', loadDonantesFiltrados);
  }
}
