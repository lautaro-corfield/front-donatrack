import Handlebars from 'handlebars';
import { api } from '../models/api.js';
import { hasRole, readSession } from '../models/session.js';
import { bindDashboardShell, errorMessage } from './ui.js';
import shellSource from '../views/templates/admin-shell.hbs?raw';
import rankingsSource from '../views/templates/admin-rankings.hbs?raw';
import '../views/styles/index.css';

const renderShell = Handlebars.compile(shellSource);
const renderRankingsContent = Handlebars.compile(rankingsSource);
const ROW_TEMPLATE = Handlebars.compile(`
  <tr class="{{#if destacado}}is-highlighted{{/if}}">
    <td><span class="rank-badge rank-badge--{{tier}}">{{posicion}}</span></td>
    <td>{{nombreDonante}}</td>
    <td>{{misionesCompletadas}}</td>
  </tr>
`);

const REFRESH_MS = 60000;
const MESES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];

let timerId = null;
let enCurso = false;
let loading = false;
let current = null; // { anio, mes, estado }

const nombrePeriodo = (anio, mes) => `${MESES[mes - 1]} ${anio}`;
const el = (id) => document.querySelector(id);

const session = readSession();
if (!hasRole(session, ['ADMIN'])) {
  location.replace('/portal/login.html?staff=true');
} else {
  init().catch((err) => showError(err, 'No pudimos cargar los rankings.'));
}

function showError(err, fallback) {
  const statusEl = el('#rankings-status');
  if (!statusEl) return;
  const status = err?.response?.status;
  statusEl.hidden = false;
  statusEl.setAttribute('role', 'alert');
  statusEl.textContent = status === 403
    ? 'No tenés autorización para consultar los rankings.'
    : errorMessage(err, fallback);
}

function stopTimer() {
  if (timerId !== null) {
    clearInterval(timerId);
    timerId = null;
  }
}

function startTimer() {
  stopTimer();
  if (enCurso) timerId = setInterval(() => refrescar(true), REFRESH_MS);
}

async function init() {
  document.querySelector('#app').innerHTML = renderShell({
    user: {
      name: session.user.nombre || session.user.name || 'Usuario',
      email: session.user.email,
      role: session.user.role,
    },
    isAdmin: true, // la guarda de arriba ya exige ADMIN; sin esto el menú oculta Supervisores, Logística y Rankings
    active: { rankings: true },
    content: renderRankingsContent({}),
  });
  bindDashboardShell(session);

  const select = el('#ranking-periodo-select');
  const { data: periodos } = await api.get('/incentivos/ranking/mensual/periodos');
  if (!Array.isArray(periodos) || !periodos.length) {
    select.innerHTML = '<option value="">Sin períodos disponibles</option>';
    el('#rankings-status').textContent = 'No hay períodos para mostrar.';
    return;
  }

  const ordenados = [...periodos].sort((a, b) => (b.anio - a.anio) || (b.mes - a.mes));
  select.innerHTML = ordenados.map((p) => {
    const etiqueta = p.estado === 'EN_CURSO' ? 'En curso' : 'Consolidado';
    return `<option value="${Number(p.anio)}-${Number(p.mes)}-${p.estado === 'EN_CURSO' ? 'EN_CURSO' : 'CONSOLIDADO'}">${nombrePeriodo(p.anio, p.mes)} — ${etiqueta}</option>`;
  }).join('');
  select.disabled = false;

  select.addEventListener('change', () => seleccionar(select.value));
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && enCurso) refrescar(true);
  });
  window.addEventListener('pagehide', stopTimer);

  await seleccionar(select.value);
}

async function seleccionar(valor) {
  const [anio, mes, estado] = valor.split('-');
  current = { anio: Number(anio), mes: Number(mes), estado };
  enCurso = estado === 'EN_CURSO';
  stopTimer();
  el('#rankings-table-wrapper').hidden = true;
  await refrescar(false);
  startTimer();
}

async function refrescar(silencioso) {
  if (loading || !current) return;
  loading = true;
  const statusEl = el('#rankings-status');
  const wrapper = el('#rankings-table-wrapper');
  const { anio, mes, estado } = current;
  const nombre = nombrePeriodo(anio, mes);

  if (!silencioso) {
    wrapper.hidden = true;
    statusEl.hidden = false;
    statusEl.removeAttribute('role');
    statusEl.textContent = `Cargando ranking de ${nombre}…`;
  }

  try {
    const { data } = await api.get('/incentivos/ranking/mensual', { params: { anio, mes } });
    if (!current || current.anio !== anio || current.mes !== mes) return; // el usuario cambió de período

    if (!Array.isArray(data) || !data.length) {
      wrapper.hidden = true;
      statusEl.hidden = false;
      statusEl.removeAttribute('role');
      statusEl.textContent = estado === 'EN_CURSO'
        ? `Todavía no hay misiones completadas en ${nombre} (en curso).`
        : `No hay resultados consolidados para ${nombre}.`;
      return;
    }

    el('#rankings-periodo-label').textContent = `Período consultado: ${nombre} · ${estado === 'EN_CURSO' ? 'EN CURSO (provisional)' : 'CONSOLIDADO'}`;
    el('#rankings-actualizacion').textContent = estado === 'EN_CURSO'
      ? `Última actualización: ${new Date().toLocaleTimeString('es-AR')} (se actualiza cada 60 segundos)`
      : '';
    el('#rankings-tbody').innerHTML = data.map((item) => ROW_TEMPLATE({
      posicion: item.posicion,
      nombreDonante: item.nombreDonante || 'Donante Anónimo',
      misionesCompletadas: item.misionesCompletadas ?? 0,
      tier: item.posicion <= 3 ? item.posicion : 'resto',
    })).join('');
    statusEl.hidden = true;
    wrapper.hidden = false;
  } catch (err) {
    // Con la tabla ya visible se conserva el último dato y solo se avisa del fallo
    if (silencioso && !wrapper.hidden) {
      el('#rankings-actualizacion').textContent = 'No se pudo actualizar; se muestran los últimos datos obtenidos.';
    } else {
      wrapper.hidden = true;
      showError(err, `No pudimos cargar el ranking de ${nombre}.`);
    }
  } finally {
    loading = false;
  }
}
