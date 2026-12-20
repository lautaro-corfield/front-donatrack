import Handlebars from 'handlebars';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import '../views/styles/index.css';
import { api } from '../models/api.js';
import { readSession } from '../models/session.js';
import { escapeHtml } from './ui.js';
import headerTemplate from '../views/templates/header.hbs?raw';
import footerTemplate from '../views/templates/footer.hbs?raw';
import landingTemplate from '../views/templates/landing.hbs?raw';
import donationCardTemplate from '../views/templates/donation-card.hbs?raw';

const customMarker = L.divIcon({
  className: 'donatrack-marker',
  html: `<div style="
    width: 18px;
    height: 18px;
    background: #0f766e;
    border: 3px solid #ffffff;
    border-radius: 50%;
    box-shadow: 0 2px 8px rgba(15, 23, 42, 0.35);
  "></div>`,
  iconSize: [18, 18],
  iconAnchor: [9, 9],
  popupAnchor: [0, -10],
});

const CATEGORY_ICONS = {
  ALIMENTOS: '🥫',
  ROPA: '👕',
  HIGIENE: '🧴',
  MEDICAMENTOS: '💊',
  ELECTRODOMESTICOS: '🔌',
  MUEBLES: '🪑',
  UTILES: '🎒',
  OTROS: '📦',
};

let allDonations = [];
let activeCategory = 'TODAS';

function hasSession() {
  return Boolean(readSession());
}

function renderPage() {
  Handlebars.registerPartial('header', headerTemplate);
  Handlebars.registerPartial('footer', footerTemplate);
  const template = Handlebars.compile(landingTemplate);
  document.querySelector('#app').innerHTML = template({
    authenticated: hasSession(),
    year: new Date().getFullYear(),
  });
}

function descripcionDonacion(donacion) {
  const unidades = { KG: 'kg', LITROS: 'l', METROS: 'm', UNIDADES: 'u.' };
  const unidad = donacion.unidad ? (unidades[donacion.unidad] || donacion.unidad.toLowerCase()) : '';
  const nombre = donacion.subCategoria || donacion.categoria || 'donación';
  return `${donacion.cantidad} ${unidad} de ${nombre}`.replace(/\s+/g, ' ');
}

function fechaCorta(value) {
  if (!value || Number.isNaN(new Date(value).getTime())) return 'Fecha no disponible';
  return new Date(value).toLocaleDateString('es-AR', { day: 'numeric', month: 'long', year: 'numeric' });
}

function primeraFotoUrl(donacion) {
  return Array.isArray(donacion.fotosUrls) && donacion.fotosUrls.length > 0
    ? donacion.fotosUrls[0]
    : null;
}

function iconoPorCategoria(categoria) {
  if (!categoria) return '📦';
  return CATEGORY_ICONS[categoria.toUpperCase()] || '📦';
}

/* Lightbox / Modal para ver fotos en grande */
function initLightbox() {
  if (document.querySelector('#photo-lightbox')) return;

  const dialog = document.createElement('dialog');
  dialog.id = 'photo-lightbox';
  dialog.className = 'photo-lightbox';
  dialog.innerHTML = `
    <div class="photo-lightbox-content">
      <button type="button" class="photo-lightbox-close" aria-label="Cerrar imagen">&times;</button>
      <img src="" alt="" class="photo-lightbox-img" />
      <p class="photo-lightbox-caption"></p>
    </div>
  `;
  document.body.appendChild(dialog);

  const img = dialog.querySelector('.photo-lightbox-img');
  const caption = dialog.querySelector('.photo-lightbox-caption');
  const closeBtn = dialog.querySelector('.photo-lightbox-close');

  closeBtn.addEventListener('click', () => dialog.close());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog) dialog.close();
  });

  // Delegación de eventos para fotos en cards y en popups de Leaflet
  document.addEventListener('click', (e) => {
    const trigger = e.target.closest('.js-lightbox-trigger');
    if (!trigger) return;
    const url = trigger.getAttribute('data-photo-url');
    const text = trigger.getAttribute('data-photo-caption') || '';
    if (!url) return;
    img.src = url;
    img.alt = text;
    caption.textContent = text;
    dialog.showModal();
  });
}

function renderDonationCards() {
  const container = document.querySelector('#donations');
  if (!container) return;

  const filtradas = activeCategory === 'TODAS'
    ? allDonations
    : allDonations.filter((d) => (d.categoria || '').toUpperCase() === activeCategory);

  if (!filtradas.length) {
    container.innerHTML = '<p class="status-message">No hay entregas para esta categoría todavía.</p>';
    return;
  }

  const card = Handlebars.compile(donationCardTemplate);
  container.innerHTML = filtradas.map((donacion) => card({
    category: donacion.categoria || 'Sin categoría',
    placeholderIcon: iconoPorCategoria(donacion.categoria),
    description: descripcionDonacion(donacion),
    entidadBeneficiaria: donacion.entidad || 'una entidad beneficiaria',
    date: fechaCorta(donacion.fechaEntrega),
    fotoUrl: primeraFotoUrl(donacion),
  })).join('');
}

function renderCategoryFilters() {
  const container = document.querySelector('#donations');
  if (!container || document.querySelector('#donation-filters')) return;

  const categorias = Array.from(
    new Set(allDonations.map((d) => (d.categoria || '').toUpperCase()).filter(Boolean))
  );
  if (categorias.length <= 1) return;

  const filterBar = document.createElement('div');
  filterBar.id = 'donation-filters';
  filterBar.className = 'donation-filters';

  const opciones = ['TODAS', ...categorias];
  filterBar.innerHTML = opciones.map((cat) => {
    const label = cat === 'TODAS' ? 'Todas' : cat.charAt(0) + cat.slice(1).toLowerCase();
    const activeClass = cat === activeCategory ? 'is-active' : '';
    return `<button type="button" class="filter-pill ${activeClass}" data-category="${escapeHtml(cat)}">${escapeHtml(label)}</button>`;
  }).join('');

  filterBar.addEventListener('click', (e) => {
    const btn = e.target.closest('.filter-pill');
    if (!btn) return;
    activeCategory = btn.getAttribute('data-category');
    filterBar.querySelectorAll('.filter-pill').forEach((b) => b.classList.remove('is-active'));
    btn.classList.add('is-active');
    renderDonationCards();
  });

  container.parentNode.insertBefore(filterBar, container);
}

async function loadDonations() {
  const container = document.querySelector('#donations');
  try {
    const { data } = await api.get('/api/publico/donaciones/destacadas', { params: { limite: 6 } });
    container.setAttribute('aria-busy', 'false');
    if (!data.length) {
      container.innerHTML = '<p class="status-message">Este mes todavía no hubo entregas. ¡Tu donación puede ser la primera!</p>';
      return;
    }

    allDonations = data;
    renderCategoryFilters();
    renderDonationCards();
  } catch {
    container.setAttribute('aria-busy', 'false');
    container.innerHTML = '<p class="status-message" role="alert">No pudimos cargar las donaciones destacadas en este momento.</p>';
  }
}

async function loadDeliveriesMap() {
  const caption = document.querySelector('#map-caption');
  try {
    const { data } = await api.get('/api/publico/entregas');
    const deliveries = data.filter((item) => item.latitud !== null && item.longitud !== null);
    const center = deliveries.length ? [deliveries[0].latitud, deliveries[0].longitud] : [-34.6037, -58.3816];
    const map = L.map('deliveries-map', { scrollWheelZoom: false }).setView(center, deliveries.length ? 12 : 4);
    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
    }).addTo(map);

    const grupos = new Map();
    deliveries.forEach((d) => {
      const key = `${d.latitud.toFixed(5)},${d.longitud.toFixed(5)}`;
      if (!grupos.has(key)) grupos.set(key, []);
      grupos.get(key).push(d);
    });

    const bounds = [];
    grupos.forEach((items) => {
      const primero = items[0];
      bounds.push([primero.latitud, primero.longitud]);

      const conFoto = items.find((i) => primeraFotoUrl(i));
      const urlFoto = conFoto ? primeraFotoUrl(conFoto) : null;
      const fotoHtml = urlFoto
        ? `<div class="map-popup-media"><img src="${escapeHtml(urlFoto)}" alt="Entrega" class="js-lightbox-trigger" data-photo-url="${escapeHtml(urlFoto)}" data-photo-caption="${escapeHtml(primero.entidad || 'Entidad beneficiaria')}" loading="lazy" /></div>`
        : '';

      const listaHtml = items.slice(0, 3).map((d) => `
        <div class="map-popup-item">
          <span class="map-popup-desc">${escapeHtml(descripcionDonacion(d))}</span>
          <span class="map-popup-date">${escapeHtml(fechaCorta(d.fechaEntrega))}</span>
        </div>
      `).join('');

      const extras = items.length > 3
        ? `<span class="map-popup-more">+ ${items.length - 3} entregas más en este punto</span>`
        : '';

      const popupHtml = `
        <div class="map-popup-card">
          ${fotoHtml}
          <div class="map-popup-body">
            <strong class="map-popup-title">${escapeHtml(primero.entidad || 'Entidad beneficiaria')}</strong>
            ${listaHtml}
            ${extras}
          </div>
        </div>
      `;

      L.marker([primero.latitud, primero.longitud], { icon: customMarker })
        .addTo(map)
        .bindPopup(popupHtml, {
          maxWidth: 230,
          minWidth: 200,
          className: 'donatrack-popup',
        });
    });

    if (bounds.length > 1) {
      map.fitBounds(bounds, { padding: [40, 40], maxZoom: 14 });
    }

    caption.textContent = deliveries.length
      ? `${deliveries.length} ${deliveries.length === 1 ? 'entrega realizada' : 'entregas realizadas'}. Tocá un marcador para ver el detalle.`
      : 'Todavía no hay entregas con ubicación para mostrar.';
  } catch {
    caption.textContent = 'No pudimos cargar el mapa en este momento. Probá recargar la página en unos minutos.';
    caption.setAttribute('role', 'alert');
  }
}

const RANKING_TOP3_TEMPLATE = `
  <article class="donation-card top-donante-card">
    <div class="donation-card-header">
      <span class="rank-badge rank-badge--{{tier}}">{{posicion}}</span>
      <span class="donation-date">{{periodo}}</span>
    </div>
    <h3>{{nombreDonante}}</h3>
    <p class="top-donante-metric"><strong>{{misiones}}</strong> {{misionesLabel}}</p>
  </article>
`;

const MESES_ES = ['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'];
const RANKING_REFRESH_MS = 60000;
let rankingTimer = null;
let rankingLoading = false;

async function loadRankingMensualTop3() {
  const container = document.querySelector('#ranking-mensual-top3-list');
  const info = document.querySelector('#ranking-mensual-top3-info');
  if (!container || !container.isConnected || rankingLoading) return;
  rankingLoading = true;
  try {
    const { data } = await api.get('/incentivos/publico/ranking-mensual-top3');
    container.setAttribute('aria-busy', 'false');
    const hoy = new Date();
    const periodo = `${MESES_ES[hoy.getMonth()]} ${hoy.getFullYear()}`;
    if (!Array.isArray(data) || !data.length) {
      container.innerHTML = `<p class="status-message">Todavía no hay misiones completadas en ${periodo}.</p>`;
    } else {
      const card = Handlebars.compile(RANKING_TOP3_TEMPLATE);
      container.innerHTML = data.map((item) => {
        const cant = Number(item.misionesCompletadas) || 0;
        return card({
          posicion: item.posicion,
          tier: item.posicion <= 3 ? item.posicion : 'resto',
          nombreDonante: item.nombreDonante || 'Donante Anónimo',
          periodo: `${MESES_ES[item.mes - 1]} ${item.anio}`,
          misiones: cant,
          misionesLabel: cant === 1 ? 'misión cumplida' : 'misiones cumplidas',
        });
      }).join('');
    }
    // Solo texto fijo y la hora local: no hay datos de usuario en este bloque
    if (info) info.innerHTML = `<span class="status-badge status-live">En curso</span> <span>${periodo} · Actualizado a las ${hoy.toLocaleTimeString('es-AR')}</span>`;
  } catch {
    container.setAttribute('aria-busy', 'false');
    // Si ya había datos se conservan; solo se muestra el error cuando no hay nada que mostrar
    if (!container.querySelector('.top-donante-card')) {
      container.innerHTML = '<p class="status-message" role="alert">No pudimos cargar el ranking mensual en este momento.</p>';
    } else if (info) {
      info.textContent = 'No se pudo actualizar; se muestran los últimos datos obtenidos.';
    }
  } finally {
    rankingLoading = false;
  }
}

function startRankingAutoRefresh() {
  if (rankingTimer !== null) return;
  rankingTimer = setInterval(() => {
    const container = document.querySelector('#ranking-mensual-top3-list');
    if (!container || !container.isConnected) {
      clearInterval(rankingTimer);
      rankingTimer = null;
      return;
    }
    loadRankingMensualTop3();
  }, RANKING_REFRESH_MS);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') loadRankingMensualTop3();
  });
}

renderPage();
initLightbox();
loadDonations();
loadRankingMensualTop3();
startRankingAutoRefresh();
loadDeliveriesMap();
loadDeliveriesMap();
