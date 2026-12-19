export function errorMessage(error, fallback) {
  const body = error?.response?.data;
  if (typeof body === 'string' && body.trim()) return body;
  return body?.detail || body?.message || error?.message || fallback;
}

export function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    '\'': '&#39;',
  })[char]);
}

export function statusMeta(rawStatus) {
  const raw = String(rawStatus || '').trim();
  const normalized = raw
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[\s-]+/g, '_');
  const statusLabel = raw ? raw.replaceAll('_', ' ') : 'Sin estado';

  if (normalized.includes('CANCEL') || normalized.includes('RECHAZ') || normalized.includes('NO_RECIB') || normalized.includes('VENCID') || normalized.includes('FALLID')) {
    return { statusLabel, statusClass: 'status-danger' };
  }
  if (normalized.includes('ENTREGAD') || normalized.includes('COMPLETAD') || normalized.includes('FINALIZAD')) {
    return { statusLabel, statusClass: 'status-delivered' };
  }
  if (normalized.includes('TRASLADO') || normalized.includes('CAMINO') || normalized.includes('ENVIAD') || normalized.includes('RUTA') || normalized.includes('DESPACH')) {
    return { statusLabel, statusClass: 'status-transit' };
  }
  if (normalized.includes('LISTA') || normalized.includes('LISTO')) {
    return { statusLabel, statusClass: 'status-ready' };
  }
  if (normalized.includes('ADJUDIC') || normalized.includes('ASIGNAD') || normalized.includes('ASIGNACION') || normalized.includes('PARCIAL')) {
    return { statusLabel, statusClass: 'status-assigned' };
  }
  if (normalized.includes('DEPOSITO') || normalized.includes('INGRESAD') || normalized.includes('DISPONIBLE')) {
    return { statusLabel, statusClass: 'status-depot' };
  }
  if (normalized.includes('PENDIENTE') || normalized.includes('PLANIFICACION') || normalized.includes('ESPERANDO') || normalized.includes('SIN_ASIGNAR')) {
    return { statusLabel, statusClass: 'status-pending' };
  }
  return { statusLabel, statusClass: 'status-muted' };
}

export function formatEntidadBeneficiariaAddress(direccion) {
  if (!direccion) return '';
  const street = [direccion.calle1 || direccion.calle, direccion.altura ? String(direccion.altura) : ''].filter(Boolean).join(' ');
  const city = direccion.ciudad?.nombre || direccion.ciudadNombre || '';
  const province = direccion.ciudad?.provincia?.nombre || direccion.provincia?.nombre || direccion.provinciaNombre || '';
  const country = direccion.ciudad?.provincia?.pais?.nombre || direccion.pais?.nombre || direccion.paisNombre || '';
  return [street, city, province, country].filter(Boolean).join(', ');
}

function findContactValue(persona, medium) {
  const values = persona?.mediosDeContacto;
  if (Array.isArray(values)) {
    const match = values.find((item) => (item?.medio || item?.tipoNotificador) === medium && item?.valor);
    if (match?.valor) return String(match.valor).trim();
  }
  const legacy = persona?.medioDeContacto;
  if (Array.isArray(legacy?.[medium])) {
    const first = legacy[medium].find((item) => typeof item === 'string' && item.trim());
    if (first) return first.trim();
  }
  return '';
}

export function extractDonorContacts(donor) {
  const persona = donor?.persona || donor;
  const preferred = persona?.medioPredeterminado;
  const preferredMedium = String(preferred?.medio || preferred?.tipoNotificador || '').toUpperCase();
  const preferredValue = String(preferred?.valor || '').trim();
  const defaultContact = String(persona?.contactoPredeterminado || '').trim();

  const email =
    findContactValue(persona, 'EMAIL') ||
    (preferredMedium === 'EMAIL' ? preferredValue : '') ||
    (typeof donor?.email === 'string' && donor.email.includes('@') ? donor.email.trim() : '') ||
    (defaultContact.includes('@') ? defaultContact : '');

  const phone =
    findContactValue(persona, 'WHATSAPP') ||
    findContactValue(persona, 'SMS') ||
    (['WHATSAPP', 'SMS'].includes(preferredMedium) ? preferredValue : '') ||
    String(donor?.telefono || '').trim() ||
    (defaultContact && !defaultContact.includes('@') ? defaultContact : '');

  return { email, phone };
}

export const PHONE_PREFIX = '54911';

export function formatPhoneWithPrefix(rawValue, prefix = PHONE_PREFIX) {
  const digits = String(rawValue || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith(prefix)) return digits;
  return `${prefix}${digits}`;
}

export function stripPhonePrefix(rawValue, prefix = PHONE_PREFIX) {
  const trimmed = String(rawValue || '').trim();
  if (!trimmed) return '';
  const digits = trimmed.replace(/\D/g, '');
  if (digits.startsWith(prefix)) return digits.slice(prefix.length);
  return trimmed.replace(/^\+?54\s*9?\s*11[\s-]*/, '');
}
