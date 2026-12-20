import assert from 'node:assert/strict';
import test from 'node:test';
import { validateImageFiles } from './cloudinary.js';
import { cachedGet, clearCache } from './cache.js';
import {
  errorMessage,
  escapeHtml,
  extractDonorContacts,
  formatEntidadBeneficiariaAddress,
  formatPhoneWithPrefix,
  statusMeta,
  stripPhonePrefix,
} from './formatters.js';
import { extractGoogleEmail } from './google.js';
import {
  addSubcategoryToCache,
  clearSubcategoryCache,
  collectSubcategories,
  filterSubcategories,
  hasCachedSubcategories,
  isAbortError,
  searchSubcategories,
  seedSubcategories,
} from './subcategorias.js';
import { createDebouncedSearch } from '../controllers/autocomplete.js';
import {
  buildPageNumbers,
  buildPageUrl,
  buildPaginationModel,
  parsePaginatedResponse,
} from './pagination.js';
import { clasificarRecorridos } from './logistica.js';

test('statusMeta maps official enunciado donation states to distinct classes', () => {
  assert.deepEqual(statusMeta('EN_DEPOSITO'), { statusLabel: 'EN DEPOSITO', statusClass: 'status-depot' });
  assert.deepEqual(statusMeta('ASIGNACION_REALIZADA'), { statusLabel: 'ASIGNACION REALIZADA', statusClass: 'status-assigned' });
  assert.deepEqual(statusMeta('LISTA_PARA_ENTREGAR'), { statusLabel: 'LISTA PARA ENTREGAR', statusClass: 'status-ready' });
  assert.deepEqual(statusMeta('EN_TRASLADO'), { statusLabel: 'EN TRASLADO', statusClass: 'status-transit' });
  assert.deepEqual(statusMeta('ENTREGADA'), { statusLabel: 'ENTREGADA', statusClass: 'status-delivered' });
  assert.deepEqual(statusMeta('ENTREGA_FALLIDA'), { statusLabel: 'ENTREGA FALLIDA', statusClass: 'status-danger' });
  assert.deepEqual(statusMeta('NO_RECIBIDA'), { statusLabel: 'NO RECIBIDA', statusClass: 'status-danger' });
  assert.deepEqual(statusMeta('VENCIDA'), { statusLabel: 'VENCIDA', statusClass: 'status-danger' });
  assert.deepEqual(statusMeta('PENDIENTE'), { statusLabel: 'PENDIENTE', statusClass: 'status-pending' });
});

test('formatEntidadBeneficiariaAddress handles both nested and flat backend shapes', () => {
  assert.equal(formatEntidadBeneficiariaAddress({
    calle1: 'Av. Medrano',
    altura: 951,
    ciudad: { nombre: 'CABA', provincia: { nombre: 'Buenos Aires', pais: { nombre: 'Argentina' } } },
  }), 'Av. Medrano 951, CABA, Buenos Aires, Argentina');

  assert.equal(formatEntidadBeneficiariaAddress({
    calle: 'Rivadavia',
    altura: 4500,
    ciudadNombre: 'CABA',
    provinciaNombre: 'Buenos Aires',
    paisNombre: 'Argentina',
  }), 'Rivadavia 4500, CABA, Buenos Aires, Argentina');

  assert.equal(formatEntidadBeneficiariaAddress(null), '');
});

test('extractGoogleEmail decodes base64url JWT payload safely', () => {
  const payload = Buffer.from(JSON.stringify({ email: 'donante@ejemplo.com', name: 'Ana' })).toString('base64url');
  const fakeJwt = `eyJhbGciOiJSUzI1NiJ9.${payload}.signature`;
  assert.equal(extractGoogleEmail(fakeJwt), 'donante@ejemplo.com');
  assert.equal(extractGoogleEmail('not-a-jwt'), '');
  assert.equal(extractGoogleEmail(''), '');
});

test('errorMessage and escapeHtml handle edge cases safely', () => {
  assert.equal(errorMessage({ response: { data: 'Error plano' } }, 'Fallback'), 'Error plano');
  assert.equal(errorMessage({ response: { data: { detail: 'Detalle' } } }, 'Fallback'), 'Detalle');
  assert.equal(errorMessage({}, 'Fallback'), 'Fallback');
  assert.equal(escapeHtml('<script>"a\'&</script>'), '&lt;script&gt;&quot;a&#39;&amp;&lt;/script&gt;');
});

test('collectSubcategories and filterSubcategories deduplicate, match accents, and detect new values', () => {
  const catalog = collectSubcategories({
    donations: [
      {
        donacionesSegmentadas: [
          { subCategoria: 'Leche larga vida', categoria: 'ALIMENTOS' },
          { subCategoria: 'leche larga vida', categoria: 'ALIMENTOS' },
          { subCategoria: 'Azúcar', categoria: 'ALIMENTOS' },
          { subCategoria: 'Jabón neutro', categoria: 'HIGIENE' },
        ],
      },
    ],
    needs: [{ subCategoriaNombre: 'Fideos secos' }],
  });

  assert.equal(catalog.length, 4);

  const byAccent = filterSubcategories(catalog, 'azucar', { category: 'ALIMENTOS' });
  assert.equal(byAccent.hasExactMatch, true);
  assert.deepEqual(byAccent.suggestions.map((item) => item.name), ['Azúcar']);

  const partial = filterSubcategories(catalog, 'leche', { category: 'ALIMENTOS' });
  assert.equal(partial.hasExactMatch, false);
  assert.deepEqual(partial.suggestions.map((item) => item.name), ['Leche larga vida']);

  const newSubcat = filterSubcategories(catalog, 'Yerba mate', { category: 'ALIMENTOS' });
  assert.equal(newSubcat.hasExactMatch, false);
  assert.deepEqual(newSubcat.suggestions, []);
});

test('isAbortError detects Axios and native AbortController cancellations', () => {
  assert.equal(isAbortError({ code: 'ERR_CANCELED' }), true);
  assert.equal(isAbortError({ name: 'CanceledError' }), true);
  assert.equal(isAbortError({ name: 'AbortError' }), true);
  assert.equal(isAbortError(new Error('Network error')), false);
});

test('createDebouncedSearch debounces rapid input and aborts in-flight requests', async () => {
  const calls = [];
  const signals = [];
  let errorCount = 0;

  const searcher = createDebouncedSearch({
    delay: 25,
    onSearch: async (query, signal) => {
      calls.push(query);
      signals.push(signal);
      await new Promise((resolve) => setTimeout(resolve, 60));
    },
    onError: () => { errorCount += 1; },
  });

  searcher.run('l');
  searcher.run('le');
  searcher.run('lec');

  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(calls, ['lec']);
  assert.equal(signals[0].aborted, false);

  searcher.run('leche');
  assert.equal(signals[0].aborted, true);

  await new Promise((resolve) => setTimeout(resolve, 40));
  assert.deepEqual(calls, ['lec', 'leche']);
  assert.equal(errorCount, 0);
  searcher.cancel();
});

test('searchSubcategories resolves instantly from seeded cache without hitting network', async () => {
  clearSubcategoryCache('ADMIN');
  assert.equal(hasCachedSubcategories('ADMIN'), false);

  seedSubcategories('ADMIN', {
    donations: [{ donacionesSegmentadas: [{ subCategoria: 'Leche entera', categoria: 'ALIMENTOS' }] }],
  });
  addSubcategoryToCache('ADMIN', 'Arroz integral', 'ALIMENTOS');
  assert.equal(hasCachedSubcategories('ADMIN'), true);

  const result = await searchSubcategories('arroz', { role: 'ADMIN', category: 'ALIMENTOS' });
  assert.deepEqual(result.suggestions.map((item) => item.name), ['Arroz integral']);
  assert.equal(result.hasExactMatch, false);

  seedSubcategories('ADMIN', { needs: [{ subCategoriaNombre: 'Leche' }] });
  const fromNeed = await searchSubcategories('leche', { role: 'ADMIN', category: 'ALIMENTOS' });
  assert.equal(fromNeed.hasExactMatch, true);
  assert.equal(fromNeed.suggestions[0].name, 'Leche');

  const abortedController = new AbortController();
  abortedController.abort();
  await assert.rejects(
    () => searchSubcategories('leche', { role: 'ADMIN', signal: abortedController.signal }),
    (error) => isAbortError(error),
  );

  clearSubcategoryCache('ADMIN');
});

test('parsePaginatedResponse normalizes backend paginated payload and legacy arrays', () => {
  const backendPayload = {
    contenido: [{ id: 1 }, { id: 2 }],
    paginaActual: 1,
    tamanioPagina: 50,
    totalElementos: 20045,
    totalPaginas: 401,
    tieneSiguiente: true,
  };
  const parsed = parsePaginatedResponse(backendPayload);
  assert.equal(parsed.items.length, 2);
  assert.equal(parsed.paginaActual, 1);
  assert.equal(parsed.tamanioPagina, 50);
  assert.equal(parsed.totalElementos, 20045);
  assert.equal(parsed.totalPaginas, 401);
  assert.equal(parsed.tieneSiguiente, true);
  assert.equal(parsed.tieneAnterior, false);

  const legacy = parsePaginatedResponse([{ id: 9 }], 2);
  assert.equal(legacy.items.length, 1);
  assert.equal(legacy.paginaActual, 2);
  assert.equal(legacy.tieneSiguiente, false);
  assert.equal(legacy.tieneAnterior, true);
});

test('buildPageNumbers, buildPageUrl, and buildPaginationModel generate reusable pagination state', () => {
  assert.deepEqual(buildPageNumbers(1, 401), [1, 2, 3, 4, 5, '...', 401]);
  assert.deepEqual(buildPageNumbers(200, 401), [1, '...', 198, 199, 200, 201, 202, '...', 401]);
  assert.deepEqual(buildPageNumbers(4, 5), [1, 2, 3, 4, 5]);

  assert.equal(buildPageUrl(3, '?filtro=nombre&termino=Ana'), '?filtro=nombre&termino=Ana&pagina=3');

  const model = buildPaginationModel({
    items: new Array(50).fill({}),
    paginaActual: 2,
    tamanioPagina: 50,
    totalElementos: 20045,
    totalPaginas: 401,
    tieneSiguiente: true,
    tieneAnterior: true,
  }, { search: '?pagina=2', ariaLabel: 'Paginación de donantes' });

  assert.equal(model.showPagination, true);
  assert.equal(model.hasPrev, true);
  assert.equal(model.hasNext, true);
  assert.equal(model.prevPage, 1);
  assert.equal(model.nextPage, 3);
  assert.equal(model.prevUrl, '?pagina=1');
  assert.equal(model.nextUrl, '?pagina=3');
  assert.equal(model.pages.find((p) => p.active)?.page, 2);
  assert.deepEqual(model.sizeOptions.map((o) => o.value), [10, 20, 50]);
  assert.equal(model.sizeOptions.find((o) => o.selected)?.value, 50);
  assert.equal(buildPageUrl(1, '?pagina=3', 'pagina', { tamanio: 10 }), '?pagina=1&tamanio=10');
});

test('clasificarRecorridos moves delivered shipments to historial and keeps active ones in recorridos', () => {
  const rutaMixta = {
    ruta: {
      id: 'panel-1',
      choferId: 'chofer-1',
      camionId: 'camion-1',
      paradas: [
        { orden: 1, direccion: 'Av. Siempreviva 742', enviosIds: ['panel-1-10'] },
        { orden: 2, direccion: 'Calle Falsa 123', enviosIds: ['panel-1-11'] },
      ],
    },
    segmentos: [
      { id: 10, entidad: 'Comedor Norte', estado: 'ENTREGADA', llegada: '2026-12-10T10:00:00' },
      { id: 11, entidad: 'Comedor Sur', estado: 'EN_TRASLADO', llegada: null },
    ],
  };

  const rutaCompletaEnActivos = {
    ruta: {
      id: 'panel-2',
      choferId: 'chofer-2',
      camionId: 'camion-2',
      paradas: [
        { orden: 1, direccion: 'Av. Rivadavia 1000', enviosIds: ['panel-2-20'] },
      ],
    },
    segmentos: [
      { id: 20, entidad: 'Hogar Centro', estado: 'ENTREGADA', llegada: '2026-12-10T09:00:00' },
    ],
  };

  const rutaEnHistorial = {
    ruta: {
      id: 'panel-3',
      choferId: 'chofer-3',
      camionId: 'camion-3',
      paradas: [
        { orden: 1, direccion: 'Av. Cabildo 2000', enviosIds: ['panel-3-30'] },
      ],
    },
    segmentos: [
      { id: 30, entidad: 'Fundación Belgrano', estado: 'ENTREGADA', llegada: '2026-12-09T18:00:00' },
    ],
  };

  const { recorridosActuales, recorridosCompletados } = clasificarRecorridos(
    [rutaMixta, rutaCompletaEnActivos],
    [rutaCompletaEnActivos, rutaEnHistorial],
  );

  assert.equal(recorridosActuales.length, 1);
  assert.equal(recorridosActuales[0].ruta.id, 'panel-1');
  assert.equal(recorridosActuales[0].ruta.paradas.length, 1);
  assert.deepEqual(recorridosActuales[0].ruta.paradas[0].envios.map((e) => e.id), [11]);

  assert.equal(recorridosCompletados.length, 3);
  assert.deepEqual(recorridosCompletados.map((item) => item.ruta.id), ['panel-1', 'panel-2', 'panel-3']);
  assert.equal(recorridosCompletados[0].estadoEtiqueta, 'Entrega parcial');
  assert.deepEqual(recorridosCompletados[0].ruta.paradas[0].envios.map((e) => e.id), [10]);
  assert.equal(recorridosCompletados[1].estadoEtiqueta, 'Completada');
  assert.equal(recorridosCompletados[2].estadoEtiqueta, 'Completada');
});

test('extractDonorContacts separates email and phone even when preferred contact is phone', () => {
  const donorWithWhatsappDefault = {
    id: 1,
    persona: {
      contactoPredeterminado: '+5491131462246',
      medioPredeterminado: { medio: 'WHATSAPP', valor: '+5491131462246' },
      mediosDeContacto: [
        { tipoNotificador: 'WHATSAPP', valor: '+5491131462246', esPredeterminado: true },
        { tipoNotificador: 'EMAIL', valor: 'lucho@ejemplo.com', esPredeterminado: false },
      ],
    },
  };
  assert.deepEqual(extractDonorContacts(donorWithWhatsappDefault), {
    email: 'lucho@ejemplo.com',
    phone: '+5491131462246',
  });

  const donorOnlyPhone = {
    id: 2,
    persona: {
      contactoPredeterminado: '+5491131462246',
      medioPredeterminado: { medio: 'SMS', valor: '+5491131462246' },
      mediosDeContacto: [{ tipoNotificador: 'SMS', valor: '+5491131462246' }],
    },
  };
  assert.deepEqual(extractDonorContacts(donorOnlyPhone), {
    email: '',
    phone: '+5491131462246',
  });
});

test('cachedGet returns cached data until invalidated with clearCache', async () => {
  const map = new Map();
  const storage = {
    get length() { return map.size; },
    key: (i) => [...map.keys()][i] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };

  let calls = 0;
  const fetchDonations = async () => { calls += 1; return { items: [calls] }; };

  const first = await cachedGet('donaciones:1:50', fetchDonations, { storage });
  const second = await cachedGet('donaciones:1:50', fetchDonations, { storage });
  assert.deepEqual(first, { items: [1] });
  assert.deepEqual(second, { items: [1] });
  assert.equal(calls, 1);

  clearCache('donaciones', { storage });
  const third = await cachedGet('donaciones:1:50', fetchDonations, { storage });
  assert.deepEqual(third, { items: [2] });
  assert.equal(calls, 2);
});

test('formatPhoneWithPrefix and stripPhonePrefix normalize 54911 prefix cleanly', () => {
  assert.equal(formatPhoneWithPrefix('5555-1234'), '5491155551234');
  assert.equal(formatPhoneWithPrefix('5491155551234'), '5491155551234');
  assert.equal(formatPhoneWithPrefix('   '), '');
  assert.equal(stripPhonePrefix('5491155551234'), '55551234');
  assert.equal(stripPhonePrefix('+54 9 11 5555-1234'), '55551234');
  assert.equal(stripPhonePrefix(''), '');
});

test('validateImageFiles enforces allowed formats, non-empty size, and max photo count', () => {
  assert.equal(validateImageFiles([]), '');
  assert.equal(validateImageFiles([{ type: 'image/jpeg', size: 1024, name: 'a.jpg' }]), '');
  assert.equal(validateImageFiles([{ type: 'image/png', size: 500, name: 'a.png' }]), '');
  assert.equal(validateImageFiles([{ type: 'image/webp', size: 500, name: 'a.webp' }]), '');
  assert.match(validateImageFiles([{ type: 'application/pdf', size: 500, name: 'doc.pdf' }]), /JPG, PNG o WEBP/);
  assert.match(validateImageFiles([{ type: 'image/jpeg', size: 0, name: 'empty.jpg' }]), /vacío/);
  assert.match(
    validateImageFiles(new Array(6).fill({ type: 'image/jpeg', size: 100, name: 'x.jpg' })),
    /máximo 5/,
  );
});
