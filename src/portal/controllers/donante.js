import Handlebars from 'handlebars';
import { api } from '../models/api.js';
import { statusMeta } from '../models/formatters.js';
import { readSession } from '../models/session.js';
import { bindDashboardShell, setButtonLoading } from './ui.js';
import shellSource from '../views/templates/donante-shell.hbs?raw';
import activitySource from '../views/templates/donante-actividad.hbs?raw';
import donationsSource from '../views/templates/donante-donaciones.hbs?raw';
import missionsSource from '../views/templates/donante-misiones.hbs?raw';
import alertsSource from '../views/templates/donante-avisos.hbs?raw';
import '../views/styles/index.css';

const URL_REGEX = /(https?:\/\/\S+\/api\/comprobantes\/[a-zA-Z0-9-]+)/;

const session = readSession();

if (!session || session.user.role !== 'DONANTE') {
  const returnTo = `${location.pathname}${location.search}${location.hash}`;
  location.replace(`/portal/login.html?returnTo=${encodeURIComponent(returnTo)}`);
} else {
  start();
}

async function start() {
  const page = location.pathname.split('/').pop();
  const kind = page === 'donante-donaciones.html' ? 'donations'
    : page === 'donante-misiones.html' ? 'missions'
      : page === 'donante-avisos.html' ? 'alerts' : 'activity';
  const sources = { activity: activitySource, donations: donationsSource, missions: missionsSource, alerts: alertsSource };
  const contentTemplate = Handlebars.compile(sources[kind]);
  const shellTemplate = Handlebars.compile(shellSource);
  let appData;
  let missionData = [];

  const initialContent = kind === 'missions'
    ? contentTemplate({ loading: true })
    : '<p class="status-message" role="status">Cargando tu información…</p>';

  document.querySelector('#app').innerHTML = shellTemplate({
    user: { name: session.user.name || 'Usuario', email: session.user.email || '' },
    active: { [kind]: true },
    content: initialContent,
  });
  bindDashboardShell();

  async function load() {
    if (kind === 'missions') {
      document.querySelector('.dashboard-content').innerHTML = contentTemplate({ loading: true });
    }
    const data = await loadData(kind);
    if (kind === 'missions') missionData = await request('/incentivos/misiones');
    appData = data;
    renderContent();
  }

  function renderContent(viewOverride) {
    const view = viewOverride || prepareView(kind, appData, missionData);
    document.querySelector('.dashboard-content').innerHTML = contentTemplate(view);
    bindPage();
  }

  try { await load(); } catch { showLoadError(); }

  function bindPage() {
    document.querySelector('[data-refresh]')?.addEventListener('click', async (event) => {
      const button = event.currentTarget;
      setButtonLoading(button, true, 'Actualizando…');
      try { await load(); } catch { showLoadError(); }
      finally { setButtonLoading(button, false); }
    });
    if (kind === 'donations') bindDonationFilters();
    if (kind === 'missions') {
      document.querySelector('[data-visibility]')?.addEventListener('change', async (event) => {
        const input = event.currentTarget;
        input.disabled = true;
        try {
          await api.put('/donantes/me/insignias', { visible: input.checked });
          appData.perfil.visibilidadInsignia = input.checked;
        } catch {
          input.checked = !input.checked;
          showInlineError('No se pudo actualizar la visibilidad de tu insignia.');
        } finally { input.disabled = false; }
      });
    }
  }

  function bindDonationFilters() {
    const controls = [...document.querySelectorAll('[data-filter]')];
    const update = () => {
      const values = [...document.querySelectorAll('[data-filter]')].map((control) => control.value);
      const [estado, category, subcategory] = values;
      const filtered = appData.flatMap((donation) => {
        const segments = donation.segmentos.filter((segment) => (
          (!estado || segment.estado === estado)
          && (!category || segment.categoria === category)
          && (!subcategory || segment.subcategoria === subcategory)
        ));
        return segments.length ? [{ ...donation, segmentos: segments }] : [];
      });
      const fullView = prepareView('donations', appData);
      const filteredView = prepareView('donations', filtered);
      renderContent({ ...fullView, donations: filteredView.donations });
      [...document.querySelectorAll('[data-filter]')].forEach((control, index) => { control.value = values[index]; });
    };
    controls.forEach((control) => control.addEventListener('change', (event) => {
      if (event.currentTarget.dataset.filter === 'category') {
        const subcategories = unique(appData.flatMap((donation) => donation.segmentos)
          .filter((segment) => !event.currentTarget.value || segment.categoria === event.currentTarget.value)
          .map((segment) => segment.subcategoria).filter(Boolean));
        const select = document.querySelector('[data-filter="subcategory"]');
        select.replaceChildren(new Option('Todas las subcategorías', ''), ...subcategories.map((value) => new Option(value, value)));
      }
      update();
    }));
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ block: 'start' });
  }

  const alerts = data.map((item) => {
    const match = item.mensaje?.match(URL_REGEX);
    const comprobanteUrl = match ? match[1] : null;

    const mensajeLimpio = comprobanteUrl
      ? item.mensaje
          .replace(comprobanteUrl, '')
          .replace(/aquí:\s*$/i, '')
          .trim()
      : item.mensaje;

    return {
      ...item,
      mensaje: mensajeLimpio,
      comprobanteUrl,
    };
  });

  function showLoadError() {
    document.querySelector('.dashboard-content').innerHTML = '<div class="dashboard-panel"><p class="form-error" role="alert">No pudimos cargar la información. Revisá tu conexión e intentá actualizar.</p><button class="button button-outline" data-refresh>Actualizar</button></div>';
    document.querySelector('[data-refresh]').addEventListener('click', async () => {
      try { await load(); } catch { showLoadError(); }
    });
  }

  function showInlineError(message) {
    const alert = document.createElement('p');
    alert.className = 'form-error';
    alert.setAttribute('role', 'alert');
    alert.textContent = message;
    document.querySelector('.dashboard-content').prepend(alert);
  }
}

async function loadData(kind) {
  if (kind === 'activity' || kind === 'missions') return request('/donantes/me');
  if (kind === 'donations') return request('/donantes/me/donaciones');
  return request('/api/notificaciones/me');
}

async function request(path) {
  const { data } = await api.get(path);
  return data;
}

function prepareView(kind, data, missions = []) {
  if (kind === 'activity') return { summary: data };
  if (kind === 'donations') return {
    filters: {
      states: unique(data.flatMap((donation) => donation.segmentos.map((segment) => segment.estado)).filter(Boolean)),
      categories: unique(data.flatMap((donation) => donation.segmentos.map((segment) => segment.categoria)).filter(Boolean)),
      subcategories: unique(data.flatMap((donation) => donation.segmentos.map((segment) => segment.subcategoria)).filter(Boolean)),
    },
    donations: data.map((donation) => ({
      ...donation,
      fechaIngreso: dateTime(donation.fechaIngreso, false),
      segmentos: donation.segmentos.map((segment) => ({
        ...segment,
        ...statusMeta(segment.estado),
        estado: stateLabel(segment.estado),
        subcategoria: segment.subcategoria || 'Bienes donados',
        eventos: (segment.eventos || []).map((event) => ({ ...event, estado: stateLabel(event.estado), fecha: dateTime(event.fecha) })),
        comprobante: segment.comprobante ? { ...segment.comprobante, fechaEntrega: dateTime(segment.comprobante.fechaEntrega) } : null,
      })),
    })),
  };
  if (kind === 'missions') {
    return {
      loading: false,
      profile: data.perfil,
      humana: data.humana,
      missions: prepareLevelMissions(data.perfil, missions),
    };
  }
return {
    alerts: data.map((alert) => {
      const match = alert.mensaje?.match(URL_REGEX);
      const comprobanteUrl = match ? match[1] : null;
      const mensajeLimpio = comprobanteUrl
        ? alert.mensaje
            .replace(comprobanteUrl, '')
            .replace(/aquí:\s*$/i, '')
            .trim()
        : alert.mensaje;

      return {
        ...alert,
        mensaje: mensajeLimpio,
        comprobanteUrl,
        fecha: dateTime(alert.fecha),
        donationId: alert.mensaje?.match(/#donacion-(\d+)/)?.[1],
      };
    }),
  };
}

function normalizeLevel(value) {
  return String(value || '')
    .trim()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase();
}

function prepareLevelMissions(profile, missions = []) {
  const list = Array.isArray(missions) ? missions : [];
  if (!profile) return [];

  const userLevel = normalizeLevel(profile.categoriaDonante);
  const matchingLevel = userLevel
    ? list.filter((mission) => normalizeLevel(mission.nivel) === userLevel)
    : list;
  const scoped = (matchingLevel.length ? matchingLevel : list)
    .slice()
    .sort((a, b) => (a.orden ?? 0) - (b.orden ?? 0));

  const currentId = profile.misionActualId;
  const currentIndex = currentId === null || currentId === undefined
    ? -1
    : scoped.findIndex((mission) => (
      String(mission.id ?? '') === String(currentId)
      || String(mission.orden ?? '') === String(currentId)
    ));
  const allCompleted = currentId === null && (profile.progreso ?? 0) >= 100;

  return scoped.map((mission, index) => {
    const explicitDone = mission.completada === true || mission.cumplida === true;
    const isCompleted = explicitDone || allCompleted || (currentIndex >= 0 && index < currentIndex);
    const isCurrent = !isCompleted && currentIndex >= 0 && index === currentIndex;
    return {
      ...mission,
      isCompleted,
      statusLabel: isCompleted ? 'Cumplida ✓' : isCurrent ? 'En progreso' : 'Pendiente',
      statusClass: isCompleted ? 'status-delivered' : isCurrent ? 'status-depot' : 'status-pending',
    };
  });
}

function unique(values) { return [...new Set(values)]; }
function dateTime(value, includeTime = true) {
  if (!value || Number.isNaN(new Date(value).getTime())) return '';
  return new Date(value).toLocaleString('es-AR', includeTime ? undefined : { dateStyle: 'short' });
}
function stateLabel(value) {
  return String(value || '').replaceAll('_', ' ').toLowerCase().replace(/(^|\s)\S/g, (letter) => letter.toUpperCase());
}
