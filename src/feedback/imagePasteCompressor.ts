import {
  ALLOWED_ATTACHMENT_MIMES,
  MAX_ATTACHMENT_BYTES,
  type AllowedAttachmentMime,
} from './feedbackSchema';

export interface CompressedImageAttachment {
  readonly id: string;
  readonly mimeType: AllowedAttachmentMime;
  readonly dataBase64: string;
  readonly previewUrl: string;
  readonly sizeBytes: number;
  readonly width: number;
  readonly height: number;
}

const DEFAULT_MAX_DIMENSION = 1280;
const QUALITY_STEPS = [0.82, 0.68, 0.55] as const;

/**
 * Extracts image File objects from a paste/drop DataTransfer payload.
 */
export function extractImageFilesFromClipboard(clipboardData: DataTransfer | null): File[] {
  if (!clipboardData) {
    return [];
  }

  const fromItems: File[] = [];
  if (clipboardData.items) {
    for (let i = 0; i < clipboardData.items.length; i += 1) {
      const item = clipboardData.items[i];
      if (!item || item.kind !== 'file' || !item.type.startsWith('image/')) {
        continue;
      }
      const file = item.getAsFile();
      if (file) {
        fromItems.push(file);
      }
    }
  }

  if (fromItems.length > 0) {
    return fromItems;
  }

  return extractImageFilesFromFileList(clipboardData.files ?? null);
}

/**
 * Extracts image File objects from a FileList (file picker or drop event).
 */
export function extractImageFilesFromFileList(files: FileList | null): File[] {
  if (!files) {
    return [];
  }

  const images: File[] = [];
  for (let i = 0; i < files.length; i += 1) {
    const file = files[i];
    if (file && file.type.startsWith('image/')) {
      images.push(file);
    }
  }
  return images;
}

function estimateBase64Bytes(base64: string): number {
  const paddingMatch = /=+$/.exec(base64);
  const padding = paddingMatch ? paddingMatch[0].length : 0;
  return Math.max(0, Math.floor((base64.length * 3) / 4) - padding);
}

function parseDataUrl(dataUrl: string): {
  readonly mimeType: AllowedAttachmentMime;
  readonly dataBase64: string;
} {
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx === -1) {
    throw new Error('Dữ liệu ảnh sau khi nén không hợp lệ.');
  }

  const header = dataUrl.slice(0, commaIdx);
  const dataBase64 = dataUrl.slice(commaIdx + 1);
  const mimeMatch = /^data:([^;]+);base64$/i.exec(header);
  const rawMime = mimeMatch?.[1]?.toLowerCase() ?? '';

  if (!(ALLOWED_ATTACHMENT_MIMES as ReadonlyArray<string>).includes(rawMime)) {
    throw new Error(`Định dạng ảnh không được hỗ trợ sau khi nén: ${rawMime || 'unknown'}.`);
  }

  return {
    mimeType: rawMime as AllowedAttachmentMime,
    dataBase64,
  };
}

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    if (typeof URL === 'undefined' || typeof Image === 'undefined') {
      reject(new Error('Trình duyệt không hỗ trợ xử lý ảnh trên canvas.'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();

    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };

    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Không thể đọc tệp ảnh đã chọn.'));
    };

    img.src = objectUrl;
  });
}

function createAttachmentId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `img-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Re-renders an image onto an HTML5 canvas (stripping all EXIF/GPS metadata) and compresses it under maxBytes.
 */
export async function compressImageFileToAttachment(
  file: File,
  options?: {
    readonly maxDimension?: number;
    readonly maxBytes?: number;
  }
): Promise<CompressedImageAttachment> {
  if (!file.type.startsWith('image/')) {
    throw new Error('Chỉ hỗ trợ đính kèm tệp hình ảnh.');
  }

  if (typeof document === 'undefined') {
    throw new Error('Canvas không khả dụng ngoài môi trường trình duyệt.');
  }

  const maxDimension = options?.maxDimension ?? DEFAULT_MAX_DIMENSION;
  const maxBytes = options?.maxBytes ?? MAX_ATTACHMENT_BYTES;

  const img = await loadImageElement(file);
  const naturalWidth = img.naturalWidth || img.width;
  const naturalHeight = img.naturalHeight || img.height;

  if (naturalWidth <= 0 || naturalHeight <= 0) {
    throw new Error('Ảnh có kích thước không hợp lệ.');
  }

  const scale = Math.min(1, maxDimension / Math.max(naturalWidth, naturalHeight));
  const width = Math.max(1, Math.round(naturalWidth * scale));
  const height = Math.max(1, Math.round(naturalHeight * scale));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Không thể khởi tạo 2D canvas để nén ảnh.');
  }

  ctx.drawImage(img, 0, 0, width, height);

  let selectedPreviewUrl = '';
  let selectedMime: AllowedAttachmentMime = 'image/webp';
  let selectedBase64 = '';
  let selectedBytes = Infinity;

  for (const quality of QUALITY_STEPS) {
    let dataUrl = canvas.toDataURL('image/webp', quality);
    if (dataUrl.startsWith('data:image/png')) {
      dataUrl = canvas.toDataURL('image/jpeg', quality);
    }

    const parsed = parseDataUrl(dataUrl);
    const sizeBytes = estimateBase64Bytes(parsed.dataBase64);

    selectedPreviewUrl = dataUrl;
    selectedMime = parsed.mimeType;
    selectedBase64 = parsed.dataBase64;
    selectedBytes = sizeBytes;

    if (sizeBytes <= maxBytes) {
      break;
    }
  }

  if (!selectedBase64 || selectedBytes > maxBytes) {
    throw new Error(
      `Ảnh sau khi nén (${Math.round(selectedBytes / 1024)} KB) vẫn vượt quá giới hạn ${Math.round(maxBytes / 1024)} KB.`
    );
  }

  return {
    id: createAttachmentId(),
    mimeType: selectedMime,
    dataBase64: selectedBase64,
    previewUrl: selectedPreviewUrl,
    sizeBytes: selectedBytes,
    width,
    height,
  };
}
