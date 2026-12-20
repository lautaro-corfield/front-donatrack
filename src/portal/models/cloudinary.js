export const ALLOWED_IMAGE_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp']);
export const ALLOWED_IMAGE_EXTENSIONS = /\.(jpe?g|png|webp)$/i;
export const MAX_RECEPTION_PHOTOS = 5;

/**
 * Valida una lista de archivos de imagen (tipo JPG/PNG/WEBP, no vacíos y cantidad máxima).
 * Devuelve '' si es válida o un mensaje de error claro en español.
 */
export function validateImageFiles(files, { maxCount = MAX_RECEPTION_PHOTOS } = {}) {
  const list = Array.from(files || []);
  if (list.length > maxCount) {
    return `Podés adjuntar como máximo ${maxCount} fotos por recepción.`;
  }

  for (const file of list) {
    const type = String(file?.type || '').toLowerCase();
    const name = String(file?.name || '');
    const validType = type ? ALLOWED_IMAGE_TYPES.has(type) : ALLOWED_IMAGE_EXTENSIONS.test(name);
    if (!validType) {
      return 'Formato de imagen no válido. Solo se permiten archivos JPG, PNG o WEBP.';
    }
    if (!file || typeof file.size !== 'number' || file.size <= 0) {
      return 'Uno de los archivos seleccionados está vacío o no es válido.';
    }
  }

  return '';
}

/**
 * Sube una imagen a Cloudinary usando un upload preset unsigned
 * y devuelve la URL pública segura (`secure_url`).
 */
export async function uploadImageToCloudinary(file) {
  const cloudName = import.meta.env?.VITE_CLOUDINARY_CLOUD_NAME;
  const uploadPreset = import.meta.env?.VITE_CLOUDINARY_UPLOAD_PRESET;

  if (!cloudName || !uploadPreset) {
    throw new Error('Falta configurar VITE_CLOUDINARY_CLOUD_NAME y VITE_CLOUDINARY_UPLOAD_PRESET.');
  }
  if (!(file instanceof Blob) || file.size === 0) {
    throw new Error('El archivo de imagen seleccionado no es válido.');
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', uploadPreset);

  const response = await fetch(
    `https://api.cloudinary.com/v1_1/${encodeURIComponent(cloudName)}/image/upload`,
    { method: 'POST', body: formData },
  );

  const data = await response.json().catch(() => null);
  if (!response.ok || !data?.secure_url) {
    throw new Error(data?.error?.message || 'No se pudo subir la imagen a Cloudinary.');
  }

  return data.secure_url;
}
