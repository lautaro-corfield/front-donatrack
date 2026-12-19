import Handlebars from 'handlebars';
import { api } from '../models/api.js';
import { formatPhoneWithPrefix } from '../models/formatters.js';
import { extractGoogleEmail } from '../models/google.js';
import { saveSession } from '../models/session.js';
import { bindTwoStepWizard } from './ui.js';
import accountStepSource from '../views/templates/account-step.hbs?raw';
import templateSource from '../views/templates/registro-entidad.hbs?raw';
import '../views/styles/index.css';

Handlebars.registerPartial('accountStep', accountStepSource);
document.querySelector('#app').innerHTML = Handlebars.compile(templateSource)({});

const form = document.querySelector('#entidad-beneficiaria-form');

bindTwoStepWizard({
  form,
  step1: document.querySelector('#entidad-beneficiaria-step-1'),
  step2: document.querySelector('#entidad-beneficiaria-step-2'),
  step1Error: document.querySelector('#step-1-error'),
  step2Error: document.querySelector('#registration-error'),
  continueButton: document.querySelector('#continue-registration'),
  backButton: document.querySelector('#edit-registration'),
  submitButton: document.querySelector('#password-registration'),
  googleTarget: document.querySelector('#google-registration'),
  invalidEmailMessage: 'Ingresá un correo institucional válido.',
  onSubmitPassword: async ({ email, password }) => {
    await api.post('/api/auth/registro/entidad', { datos: await payload(), password });
    location.assign(`/portal/login.html?email=${encodeURIComponent(email)}`);
  },
  onSubmitGoogle: async (token) => {
    const { data } = await api.post('/api/auth/social/google/registro-entidad', {
      token,
      datos: await payload(extractGoogleEmail(token)),
    });
    saveSession(data.token, { ...data.user, id: String(data.user.id) });
    location.assign('/portal/entidad-necesidades.html');
  },
});

async function payload(emailOverride = '') {
  const values = new FormData(form);
  const email = (emailOverride || String(values.get('email') || '')).trim();
  const phone = formatPhoneWithPrefix(values.get('telefono'));
  const address = {
    calle1: String(values.get('calle') || '').trim(),
    altura: Number(values.get('altura')),
    ciudadNombre: String(values.get('ciudad') || '').trim(),
    provinciaNombre: String(values.get('provincia') || '').trim(),
    paisNombre: String(values.get('pais') || '').trim(),
  };
  const { latitude, longitude } = await geocodeAddress(address);
  return {
    razonSocial: String(values.get('razonSocial') || '').trim(),
    cuit: String(values.get('cuit') || '').trim(),
    tipo: values.get('tipo'),
    rubro: String(values.get('rubro') || '').trim(),
    direccion: { ...address, latitud: latitude, longitud: longitude },
    medioPredeterminado: { medio: 'EMAIL', valor: email },
    mediosDeContacto: [
      ...(email ? [{ medio: 'EMAIL', valor: email }] : []),
      ...(phone ? [{ medio: 'SMS', valor: phone }] : []),
    ],
  };
}

async function geocodeAddress(address) {
  const query = `${address.calle1} ${address.altura}, ${address.ciudadNombre}, ${address.provinciaNombre}, ${address.paisNombre}`;
  const params = new URLSearchParams({
    street: `${address.calle1} ${address.altura}`,
    city: address.ciudadNombre,
    state: address.provinciaNombre,
    country: address.paisNombre,
    countrycodes: 'ar',
    format: 'jsonv2',
    limit: '1',
  });

  let response;
  try {
    response = await fetch(`https://nominatim.openstreetmap.org/search?${params}`, {
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    });
  } catch {
    throw new Error(`No pudimos ubicar la direcci\u00f3n ingresada (${query}). Revis\u00e1 los datos e intent\u00e1 nuevamente.`);
  }

  if (!response.ok) {
    throw new Error(`No pudimos ubicar la direcci\u00f3n ingresada (${query}). El servicio de mapas no est\u00e1 disponible; intent\u00e1 nuevamente.`);
  }

  let results;
  try {
    results = await response.json();
  } catch {
    throw new Error(`No pudimos ubicar la direcci\u00f3n ingresada (${query}). Revis\u00e1 los datos e intent\u00e1 nuevamente.`);
  }
  const latitude = Number(results[0]?.lat);
  const longitude = Number(results[0]?.lon);
  if (results.length === 0 || !Number.isFinite(latitude) || !Number.isFinite(longitude)
    || latitude < -90 || latitude > 90 || longitude < -180 || longitude > 180) {
    throw new Error(`No pudimos ubicar la direcci\u00f3n ingresada (${query}). Revis\u00e1 la calle, altura, ciudad y provincia.`);
  }
  return { latitude, longitude };
}
