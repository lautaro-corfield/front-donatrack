import Handlebars from 'handlebars';
import { api } from '../models/api.js';
import { hasRole, readSession } from '../models/session.js';
import { bindDashboardShell, errorMessage, setButtonLoading } from './ui.js';
import shellTemplate from '../views/templates/logistica-panel.hbs?raw';
import viewTemplate from '../views/templates/logistica-view.hbs?raw';
import segmentoTituloTemplate from '../views/templates/segmento-titulo.hbs?raw';
import '../views/styles/index.css';

Handlebars.registerPartial('segmentoTitulo', segmentoTituloTemplate.trim());
const renderShell = Handlebars.compile(shellTemplate);
const renderView = Handlebars.compile(viewTemplate);

const SECTIONS = {
  recorridos: { heading: 'Recorridos actuales', subheading: 'Seguí las entregas activas y registrá su progreso.' },
  historial: { heading: 'Historial de recorridos', subheading: 'Entregas y recorridos que ya fueron confirmados.' },
  choferes: { heading: 'Choferes', subheading: 'Administrá las personas habilitadas para conducir recorridos.' },
  camiones: { heading: 'Camiones', subheading: 'Administrá la flota disponible para realizar entregas.' },
};

const ENDPOINTS = {
  camiones: '/api/logistica/camiones',
  choferes: '/api/logistica/choferes',
  recorridos: '/api/logistica/rutas',
  historial: '/api/logistica/rutas/historial',
};

const session = readSession();
const app = document.querySelector('#app');

const state = {
  camiones: { loading: true, items: [], error: '' },
  choferes: { loading: true, items: [], error: '' },
  recorridos: { loading: true, items: [], error: '' },
  historial: { loading: true, items: [], error: '' },
};

// Cache en memoria de info de donaciones segmentadas (id -> ResumenSegmentoDTO)
let infoPorSegmentoId = new Map();

let currentSection = resolveSection();
let feedback = null;

if (!hasRole(session, ['ADMIN_LOGISTICA'])) {
  location.replace('/portal/login.html');
} else {
  mountShell();
  renderCurrentView();
  fetchAllResources();
}

function resolveSection() {
  const param = new URLSearchParams(location.search).get('seccion');
  return Object.hasOwn(SECTIONS, param) ? param : 'recorridos';
}

function mountShell() {
  app.innerHTML = renderShell({
    user: session.user,
    active: {
      recorridos: currentSection === 'recorridos',
      historial: currentSection === 'historial',
      choferes: currentSection === 'choferes',
      camiones: currentSection === 'camiones',
    },
  });
  bindDashboardShell({
    navSelector: '#logistics-nav',
    loginUrl: '/portal/login.html',
  });
  app.querySelectorAll('[data-logistics-section]').forEach((link) => {
    link.addEventListener('click', (event) => {
      event.preventDefault();
      const next = link.dataset.logisticsSection;
      if (!Object.hasOwn(SECTIONS, next) || next === currentSection) return;
      currentSection = next;
      feedback = null;
      history.pushState({}, '', `/portal/logistica-panel.html?seccion=${next}`);
      syncActiveNav();
      renderCurrentView();
    });
  });
  window.addEventListener('popstate', () => {
    currentSection = resolveSection();
    feedback = null;
    syncActiveNav();
    renderCurrentView();
  });
}

function syncActiveNav() {
  app.querySelectorAll('[data-logistics-section]').forEach((link) => {
    const active = link.dataset.logisticsSection === currentSection;
    link.classList.toggle('is-active', active);
    if (active) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  });
  const nav = document.querySelector('#logistics-nav');
  const toggle = document.querySelector('.menu-toggle');
  nav?.classList.remove('is-open');
  toggle?.setAttribute('aria-expanded', 'false');
}

function fetchAllResources() {
  Object.keys(ENDPOINTS).forEach((key) => {
    fetchResource(key);
  });
}

async function fetchResource(key) {
  state[key] = { ...state[key], loading: true, error: '' };
  renderIfRelevant(key);
  try {
    const { data } = await api.get(ENDPOINTS[key]);
    const items = Array.isArray(data) ? data : [];
    state[key] = { loading: false, items, error: '' };

    if (key === 'recorridos' || key === 'historial') {
      await enriquecerConDonaciones(items);
    }
  } catch (error) {
    if (key === 'historial' && error?.response?.status === 404) {
      state[key] = { loading: false, items: [], error: '' };
    } else {
      state[key] = { loading: false, items: [], error: errorMessage(error, `No se pudieron cargar ${key}.`) };
    }
  }
  renderIfRelevant(key);
}

async function enriquecerConDonaciones(recorridos) {
  const ids = [
    ...new Set(
      recorridos.flatMap((r) =>
        (r?.paradas || r?.ruta?.paradas || []).flatMap((p) =>
          (p?.envios || []).map((e) => e?.donacionSegmentadaId).filter(Boolean)
        )
      )
    ),
  ].filter((id) => !infoPorSegmentoId.has(String(id)));

  if (!ids.length) return;

  try {
    const { data } = await api.get(`/donaciones-segmentadas?ids=${ids.join(',')}`);
    if (Array.isArray(data)) {
      data.forEach((item) => {
        infoPorSegmentoId.set(String(item.id), item);
      });
    }
  } catch {
    // Si servicio-donaciones no responde, la vista de logística sigue andando con los IDs
  }
}

function renderIfRelevant(resourceKey) {
  if (currentSection === 'choferes' && resourceKey === 'choferes') return renderCurrentView();
  if (currentSection === 'camiones' && resourceKey === 'camiones') return renderCurrentView();
  if (currentSection === 'historial' && ['historial', 'choferes', 'camiones'].includes(resourceKey)) return renderCurrentView();
  if (currentSection === 'recorridos' && ['recorridos', 'choferes', 'camiones'].includes(resourceKey)) return renderCurrentView();
}

function renderCurrentView() {
  const root = document.querySelector('#logistics-view-root');
  if (!root) return;

  const recorridosActuales = Array.isArray(state.recorridos.items) ? state.recorridos.items : [];
  const recorridosCompletados = Array.isArray(state.historial.items) ? state.historial.items : [];

  const historialView = {
    loading: state.historial.loading,
    error: recorridosCompletados.length ? '' : state.historial.error,
  };

  const choferesPorId = new Map(state.choferes.items.map((chofer) => [String(chofer.id), chofer]));
  const camionesPorId = new Map(state.camiones.items.map((camion) => [String(camion.id), camion]));

  const mostrarIdentificacion = ({ ruta, paradas, ...recorrido }) => {
    const choferId = ruta?.choferId ?? '';
    const camionId = ruta?.camionId ?? '';
    const chofer = choferesPorId.get(String(choferId));
    const camion = camionesPorId.get(String(camionId));

    const paradasBase = Array.isArray(paradas) ? paradas : (ruta?.paradas || []);

    let totalEnvios = 0;
    let totalEntregados = 0;
    let totalFallidos = 0;

    const paradasEnriquecidas = paradasBase.map((parada) => {
      const envios = (parada.envios || []).map((envio) => {
        totalEnvios += 1;
        const estado = String(envio.estado || '').toUpperCase();
        const enTraslado = estado === 'EN_TRASLADO' || estado === 'EN_CAMINO';
        const llegado = estado === 'LLEGADO' || estado === 'EN_DESTINO';
        const entregada = estado === 'ENTREGADA' || estado === 'ENTREGADO';
        const fallido = ['ENTREGA_FALLIDA', 'FALLIDO', 'NO_RECIBIDA'].includes(estado);

        if (entregada) totalEntregados += 1;
        if (fallido) totalFallidos += 1;

        let estadoEntrega = estado || 'Pendiente';
        if (entregada) estadoEntrega = 'Entrega confirmada';
        else if (fallido) estadoEntrega = 'No recibida';
        else if (llegado) estadoEntrega = 'En destino';
        else if (enTraslado) estadoEntrega = 'En traslado';
        else if (estado === 'ASIGNACION_REALIZADA') estadoEntrega = 'Ruta preparada';

        const paso = entregada || fallido ? 4 : (llegado ? 3 : (enTraslado ? 2 : 1));
        const pasos = [
          {
            nombre: 'Ruta preparada',
            clase: paso >= 1 ? (paso === 1 ? 'is-active is-current' : 'is-active') : '',
            actual: paso === 1,
          },
          {
            nombre: 'En traslado',
            clase: paso >= 2 ? (paso === 2 ? 'is-active is-current' : 'is-active') : '',
            actual: paso === 2,
          },
          {
            nombre: 'En destino',
            clase: paso >= 3 ? (paso === 3 ? 'is-active is-current' : 'is-active') : '',
            actual: paso === 3,
          },
          {
            nombre: fallido ? 'No recibida' : 'Entrega confirmada',
            clase: paso >= 4 ? `is-active is-current${fallido ? ' is-failed' : ''}` : '',
            actual: paso === 4,
          },
        ];

        const info = infoPorSegmentoId.get(String(envio.donacionSegmentadaId));

        return {
          ...envio,
          titulo: info?.titulo || '',
          subcategoria: info?.subcategoria || '',
          entidad: info?.entidad || envio.entidad || '',
          cantidad: info?.cantidad ?? envio.cantidad,
          estadoEntrega,
          pasos,
          registrarLlegada: Boolean(ruta?.iniciada) && enTraslado,
          puedeFallar: Boolean(ruta?.iniciada) && enTraslado,
          esperandoConfirmacion: llegado && !entregada,
          entregaFallida: fallido,
        };
      });

      return { ...parada, envios };
    });

    let estadoEtiqueta = 'En curso';
    if (totalEnvios > 0 && totalEntregados === totalEnvios) {
      estadoEtiqueta = 'Completada';
    } else if (totalEntregados > 0 && totalFallidos > 0) {
      estadoEtiqueta = 'Entrega parcial';
    } else if (totalEnvios > 0 && totalFallidos === totalEnvios) {
      estadoEtiqueta = 'No recibida';
    } else if (!ruta?.iniciada) {
      estadoEtiqueta = 'Pendiente';
    }

    return {
      ...recorrido,
      estadoEtiqueta,
      rutaFallida: estadoEtiqueta === 'No recibida',
      paradas: paradasEnriquecidas,
      ruta: {
        ...ruta,
        paradas: paradasEnriquecidas,
        choferNombre: chofer ? [chofer.nombre, chofer.apellido].filter(Boolean).join(' ') : choferId,
        camionPatente: camion?.patente || camionId,
        puedeIniciar: Boolean(ruta?.id) && !ruta?.iniciada && paradasEnriquecidas.length > 0,
      },
    };
  };

  const meta = SECTIONS[currentSection];

  root.innerHTML = renderView({
    heading: meta.heading,
    subheading: meta.subheading,
    isChoferes: currentSection === 'choferes',
    isCamiones: currentSection === 'camiones',
    isHistorial: currentSection === 'historial',
    choferes: state.choferes,
    camiones: state.camiones,
    recorridos: state.recorridos,
    historial: historialView,
    recorridosActuales: recorridosActuales.map(mostrarIdentificacion),
    recorridosCompletados: recorridosCompletados.map(mostrarIdentificacion),
    feedback,
  });
  bindViewEvents(root);
}

function bindViewEvents(root) {
  root.querySelector('[data-refresh]')?.addEventListener('click', () => {
    feedback = null;
    if (currentSection === 'choferes') fetchResource('choferes');
    else if (currentSection === 'camiones') fetchResource('camiones');
    else if (currentSection === 'historial') fetchResource('historial');
    else fetchAllResources();
  });

  root.querySelectorAll('[data-resource-form]').forEach((form) => {
    form.addEventListener('submit', (event) => submitResource(event, form));
  });

  root.querySelectorAll('[data-route-start]').forEach((button) => {
    button.addEventListener('click', () => operateRoute(
      button,
      () => api.post(`/api/logistica/rutas/${encodeURIComponent(button.dataset.routeStart)}/iniciar`),
      'Recorrido iniciado.',
    ));
  });

  root.querySelectorAll('[data-route-arrival]').forEach((button) => {
    button.addEventListener('click', () => {
      const envioId = button.dataset.segmentId;
      if (!envioId) {
        showNotice('No se encontró el ID del envío.', true);
        return;
      }
      return operateRoute(
        button,
        () => api.post(`/api/logistica/envios/${encodeURIComponent(envioId)}/llegada`),
        'Llegada registrada.',
      );
    });
  });

  root.querySelectorAll('[data-shipment-fail]').forEach((button) => {
    button.addEventListener('click', () => {
      const motivo = window.prompt('Motivo del envío fallido (opcional):');
      if (motivo === null) return;
      const envioId = button.dataset.segmentId;
      const payload = motivo.trim() ? { motivo: motivo.trim() } : undefined;
      return operateRoute(
        button,
        () => api.post(`/api/logistica/envios/${encodeURIComponent(envioId)}/fallar`, payload),
        'Envío marcado como fallido.',
      );
    });
  });
}

async function submitResource(event, form) {
  event.preventDefault();
  const kind = form.dataset.resourceForm;
  const resourceKey = kind === 'camion' ? 'camiones' : 'choferes';
  const payload = Object.fromEntries(new FormData(form));
  if (kind === 'camion') {
    for (const field of ['capacidadCarga', 'volumen', 'altura']) payload[field] = Number(payload[field]);
  } else {
    payload.dni = String(payload.dni).trim();
  }
  const button = form.querySelector('[type="submit"]');
  setBusy(button, true, 'Guardando…');
  try {
    await api.post(ENDPOINTS[resourceKey], payload);
    feedback = { text: kind === 'camion' ? 'Camión registrado.' : 'Chofer registrado.', error: false };
    await fetchResource(resourceKey);
  } catch (error) {
    showNotice(errorMessage(error, 'No se pudo guardar el recurso.'), true);
    setBusy(button, false);
  }
}

async function operateRoute(button, action, success) {
  setBusy(button, true, 'Procesando…');
  document.querySelectorAll('[data-route-start], [data-route-arrival], [data-shipment-fail]').forEach((control) => { control.disabled = true; });
  try {
    await action();
    feedback = { text: success, error: false };
    await Promise.all([fetchResource('recorridos'), fetchResource('historial')]);
  } catch (error) {
    showNotice(errorMessage(error, 'No se pudo completar la operación. Volvé a intentar.'), true);
    setBusy(button, false);
    document.querySelectorAll('[data-route-start], [data-route-arrival], [data-shipment-fail]').forEach((control) => { control.disabled = false; });
  }
}

function setBusy(button, busy, label) {
  setButtonLoading(button, busy, label);
}

function showNotice(text, error = false) {
  const notice = document.querySelector('#logistics-notice');
  if (!notice) return;
  notice.textContent = text;
  notice.classList.toggle('form-error', error);
  notice.hidden = false;
  notice.setAttribute('role', error ? 'alert' : 'status');
}