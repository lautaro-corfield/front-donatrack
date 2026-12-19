import { bindOptionGroup } from '../controllers/ui.js';
import { formatPhoneWithPrefix } from './formatters.js';

const REQUIRED_HUMAN_FIELDS = ['nombre', 'apellido', 'documento', 'edad'];
const REQUIRED_LEGAL_FIELDS = ['razonSocial', 'cuit', 'rubro'];

export function bindDonanteFormControls(form, { onTypeChange } = {}) {
  const typeInput = form.querySelector('[data-donante-type-input]');
  const tabs = [...form.querySelectorAll('[role="tab"][data-donante-type]')];
  const groups = [...form.querySelectorAll('[data-kind]')];
  const genderSelect = form.querySelector('[data-gender-select]');
  const genderOtherField = form.querySelector('[data-gender-other]');
  const genderOtherInput = genderOtherField?.querySelector('input');
  const channelSelect = form.querySelector('[data-preferred-channel], select[name="canal"]');
  const contactEmailInput = form.querySelector('[data-donor-contact-email]');
  const contactEmailLabel = form.querySelector('[data-email-label]');
  const contactPhoneInput = form.querySelector('[data-donor-contact-phone], input[name="telefono"]');
  const contactPhoneLabel = form.querySelector('[data-phone-label]');

  const syncPreferredChannel = () => {
    const channel = channelSelect?.value || 'EMAIL';
    const needsEmail = channel === 'EMAIL';
    const needsPhone = channel === 'WHATSAPP' || channel === 'SMS';

    if (contactEmailInput) contactEmailInput.required = needsEmail;
    if (contactEmailLabel) {
      contactEmailLabel.textContent = 'Correo electrónico';
    }
    if (contactPhoneInput) contactPhoneInput.required = needsPhone;
    if (contactPhoneLabel) {
      contactPhoneLabel.textContent = 'Teléfono / Móvil';
    }
  };

  const syncGender = () => {
    const isHuman = (typeInput?.value || 'humano') === 'humano';
    const isOther = isHuman && genderSelect?.value === 'OTRO';
    if (genderOtherField) genderOtherField.hidden = !isOther;
    if (genderOtherInput) genderOtherInput.required = isOther;
  };

  const applyType = (nextType) => {
    if (typeInput) typeInput.value = nextType;
    const requiredNames = nextType === 'humano' ? REQUIRED_HUMAN_FIELDS : REQUIRED_LEGAL_FIELDS;
    groups.forEach((group) => {
      const active = group.dataset.kind === nextType;
      group.hidden = !active;
      group.querySelectorAll('input, select').forEach((control) => {
        if (control.name === 'generoOtro') return;
        control.required = active && requiredNames.includes(control.name);
      });
    });
    syncGender();
    onTypeChange?.(nextType);
  };

  const { select } = bindOptionGroup(tabs, {
    attribute: 'aria-selected',
    valueKey: 'donanteType',
    onSelect: applyType,
  });

  genderSelect?.addEventListener('change', syncGender);
  channelSelect?.addEventListener('change', syncPreferredChannel);
  syncPreferredChannel();
  const initialIndex = Math.max(0, tabs.findIndex((tab) => tab.dataset.donanteType === (typeInput?.value || 'humano')));
  select(initialIndex);

  return {
    getType: () => typeInput?.value || 'humano',
    selectType: (nextType) => {
      const idx = tabs.findIndex((tab) => tab.dataset.donanteType === nextType);
      if (idx >= 0) select(idx);
    },
  };
}

export function validateDonanteExtraFields(form, tipo) {
  const values = new FormData(form);
  const hasContactEmail = Boolean(form.querySelector('[data-donor-contact-email]'));
  const email = String(values.get('email') || '').trim();
  const phone = String(values.get('telefono') || '').trim();
  const canal = String(values.get('canal') || 'EMAIL');
  if (canal === 'EMAIL' && hasContactEmail && !email) {
    return 'Ingresá un correo electrónico para usar email como canal preferido.';
  }
  if ((canal === 'WHATSAPP' || canal === 'SMS') && !phone) {
    return 'Ingresá un teléfono/móvil para usar WhatsApp o mensajes de texto como canal preferido.';
  }
  const representative = ['representanteNombre', 'representanteApellido', 'representanteDocumento']
    .map((name) => String(values.get(name) || '').trim());
  if (tipo === 'juridico' && representative.some(Boolean) && (representative.some((part) => !part) || !/^\d+$/.test(representative[2]))) {
    return 'Completá el nombre, apellido y documento numérico de la persona representante.';
  }
  return '';
}

export function buildDonantePayload(form, tipo, emailOverride = '') {
  const values = new FormData(form);
  const email = (emailOverride || String(values.get('email') || '')).trim();
  const phone = formatPhoneWithPrefix(values.get('telefono'));
  const preferred = String(values.get('canal') || 'EMAIL');
  const contacts = email ? [{ medio: 'EMAIL', valor: email }] : [];
  if (phone) contacts.push({ medio: preferred === 'WHATSAPP' ? 'WHATSAPP' : 'SMS', valor: phone });

  const datos = {
    mediosDeContacto: contacts,
    medioPredeterminado: { medio: preferred, valor: preferred === 'EMAIL' ? email : phone },
  };

  if (tipo === 'humano') {
    const selectedGender = String(values.get('genero') || '').trim();
    const resolvedGender = selectedGender === 'OTRO'
      ? String(values.get('generoOtro') || '').trim()
      : selectedGender;
    Object.assign(datos, {
      nombre: String(values.get('nombre') || '').trim(),
      apellido: String(values.get('apellido') || '').trim(),
      nroDocumento: String(values.get('documento') || '').trim(),
      edad: Number(values.get('edad')),
      genero: resolvedGender || undefined,
    });
  } else {
    const repName = String(values.get('representanteNombre') || '').trim();
    Object.assign(datos, {
      razonSocial: String(values.get('razonSocial') || '').trim(),
      cuit: String(values.get('cuit') || '').trim(),
      rubro: String(values.get('rubro') || '').trim(),
      tipo: String(values.get('organizacion') || 'EMPRESA'),
      representantes: repName ? [{
        nombre: repName,
        apellido: String(values.get('representanteApellido') || '').trim(),
        nroDocumento: Number(values.get('representanteDocumento')),
      }] : [],
    });
  }

  const street = String(values.get('calle') || '').trim();
  const alturaRaw = String(values.get('altura') || '').trim();
  const ciudad = String(values.get('ciudad') || '').trim();
  const provincia = String(values.get('provincia') || '').trim();
  const pais = String(values.get('pais') || '').trim();
  if (street || alturaRaw || ciudad || provincia || pais) {
    datos.direccion = {
      calle: street,
      calle1: street,
      altura: Number(alturaRaw) || 0,
      sinAltura: !alturaRaw,
      ciudadNombre: ciudad,
      provinciaNombre: provincia,
      paisNombre: pais,
    };
  }

  return datos;
}
