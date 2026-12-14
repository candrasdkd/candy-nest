import { jsPDF } from 'jspdf';
import { DocCategory, OcrField, FileType } from '../types/document';
import { FIELD_TEMPLATES } from '../constants/document';

/** Format ukuran byte ke string yang mudah dibaca */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return bytes + ' B';
  if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
  return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
}

/** Deteksi file environment berdasarkan nama karena MIME-nya sering kosong */
export function isEnvFile(file: Pick<File, 'name' | 'type'>): boolean {
  const name = file.name.toLowerCase();
  return name === '.env' || name.startsWith('.env.') || name.endsWith('.env');
}

/** Deteksi FileType dari MIME type dan nama file */
export function getFileType(mimeType: string, fileName: string = ''): FileType {
  if (isEnvFile({ name: fileName, type: mimeType })) return 'env';
  if (mimeType.startsWith('image/')) return 'image';
  if (mimeType === 'application/pdf') return 'pdf';
  if (
    mimeType === 'application/msword' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) return 'word';
  if (
    mimeType === 'application/vnd.ms-excel' ||
    mimeType === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  ) return 'excel';
  if (mimeType === 'application/json') return 'json';
  return 'image'; // fallback
}

/** Info visual per tipe file */
export function getFileTypeInfo(fileType: FileType) {
  const map: Record<FileType, { label: string; emoji: string; color: string; bg: string; ext: string }> = {
    image: { label: 'Gambar',  emoji: '🖼️',  color: 'text-sage-600',   bg: 'bg-sage-50',    ext: '.jpg' },
    pdf:   { label: 'PDF',     emoji: '📄',  color: 'text-rose-600',   bg: 'bg-rose-50',    ext: '.pdf' },
    word:  { label: 'Word',    emoji: '📝',  color: 'text-blue-600',   bg: 'bg-blue-50',    ext: '.docx' },
    excel: { label: 'Excel',   emoji: '📊',  color: 'text-emerald-600',bg: 'bg-emerald-50', ext: '.xlsx' },
    json:  { label: 'JSON',    emoji: '🗂️',  color: 'text-violet-600', bg: 'bg-violet-50',  ext: '.json' },
    env:   { label: 'ENV',     emoji: '🔐',  color: 'text-amber-600',  bg: 'bg-amber-50',   ext: '.env' },
  };
  return map[fileType] ?? map.image;
}

/** MIME types yang diizinkan untuk file non-gambar */
export const ALLOWED_DOC_MIME_TYPES = [
  'application/pdf',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/json',
];

export const ALLOWED_IMAGE_MIME_TYPES = ['image/jpeg', 'image/png', 'image/webp'];

export const MAX_DOC_SIZE = 10 * 1024 * 1024;  // 10MB untuk non-gambar

/** Validasi file non-gambar: return pesan error atau null jika valid */
export function validateDocFile(file: File): string | null {
  if (!isEnvFile(file) && !ALLOWED_DOC_MIME_TYPES.includes(file.type)) {
    return `Format "${file.name}" tidak didukung. Gunakan PDF, Word, Excel, JSON, atau ENV.`;
  }
  if (file.size > MAX_DOC_SIZE) {
    return `File "${file.name}" melebihi batas 10MB.`;
  }
  return null;
}

/** Kompresi gambar menggunakan Canvas */
export async function compressImage(file: File, maxSizeKB: number = 300): Promise<File> {
  return new Promise((resolve, reject) => {
    if (!file.type.startsWith('image/')) {
      return reject(new Error('Format file tidak didukung. Harap unggah gambar.'));
    }
    const reader = new FileReader();
    reader.readAsDataURL(file);
    reader.onload = (event) => {
      const img = new Image();
      img.src = event.target?.result as string;
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;

        // Tentukan resolusi maksimal berdasarkan target ukuran
        // Hemat (<=200KB) -> 1024px
        // Standar (<=400KB) -> 1600px
        // Tajam (>400KB) -> 2000px
        let maxSide = 1600;
        if (maxSizeKB <= 200) maxSide = 1024;
        else if (maxSizeKB > 400) maxSide = 2000;

        if (width > maxSide || height > maxSide) {
          if (width > height) {
            height = (height / width) * maxSide;
            width = maxSide;
          } else {
            width = (width / height) * maxSide;
            height = maxSide;
          }
        }

        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, width, height);
          ctx.drawImage(img, 0, 0, width, height);
        }

        // Mulai dari kualitas lebih tinggi agar "Tajam" benar-benar tajam
        let quality = maxSizeKB > 400 ? 0.95 : 0.85;
        
        const attemptCompress = (q: number) => {
          canvas.toBlob((blob) => {
            if (!blob) return reject(new Error('Gagal memproses gambar'));
            
            // Jika masih kegedean, turunkan kualitas (sampai batas minimal 0.1)
            if (blob.size / 1024 > maxSizeKB && q > 0.1) {
              attemptCompress(q - 0.05); // Turun perlahan biar akurat
            } else {
              // Jika ukuran gambar di bawah 100KB, kita perlu menambahkannya (padding)
              // agar Firebase Storage rule (min 100KB) tidak menolak upload ini.
              if (blob.size < 100 * 1024) {
                const paddingSize = (102 * 1024) - blob.size; // Pad to 102KB
                const padding = new Uint8Array(paddingSize);
                const paddedBlob = new Blob([blob, padding], { type: 'image/jpeg' });
                resolve(new File([paddedBlob], file.name.replace(/\.[^/.]+$/, "") + ".jpg", { type: 'image/jpeg' }));
              } else {
                resolve(new File([blob], file.name.replace(/\.[^/.]+$/, "") + ".jpg", { type: 'image/jpeg' }));
              }
            }
          }, 'image/jpeg', q);
        };
        attemptCompress(quality);
      };

    };
    reader.onerror = reject;
  });
}

export type DownloadFormat = 'pdf' | 'jpg' | 'png';
export type CompressionLevel = 'none' | 'low' | 'medium' | 'high';

export interface DownloadOptions {
  format?: DownloadFormat;
  compression?: CompressionLevel;
}

const COMPRESSION_PRESETS: Record<Exclude<CompressionLevel, 'none'>, { maxSide: number; quality: number }> = {
  low: { maxSide: 2000, quality: 0.92 },
  medium: { maxSide: 1400, quality: 0.75 },
  high: { maxSide: 900, quality: 0.5 },
};

function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

async function processImageForDownload(
  url: string,
  targetMime: 'image/jpeg' | 'image/png',
  compression: CompressionLevel = 'none'
): Promise<{ dataUrl: string; blob: Blob }> {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const originalBlob = await response.blob();

  if (compression === 'none' && originalBlob.type === targetMime) {
    const dataUrl = await blobToDataUrl(originalBlob);
    return { dataUrl, blob: originalBlob };
  }

  const sourceDataUrl = await blobToDataUrl(originalBlob);

  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      let width = img.width;
      let height = img.height;

      if (compression !== 'none') {
        const { maxSide } = COMPRESSION_PRESETS[compression];
        if (width > maxSide || height > maxSide) {
          if (width > height) {
            height = Math.round((height / width) * maxSide);
            width = maxSide;
          } else {
            width = Math.round((width / height) * maxSide);
            height = maxSide;
          }
        }
      }

      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Gagal menyiapkan kanvas gambar.'));
        return;
      }

      if (targetMime === 'image/jpeg') {
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(img, 0, 0, width, height);

      const quality = compression === 'none' ? 1 : COMPRESSION_PRESETS[compression].quality;
      canvas.toBlob(
        async (outBlob) => {
          if (!outBlob) {
            reject(new Error('Gagal memproses gambar.'));
            return;
          }
          const outDataUrl = await blobToDataUrl(outBlob);
          resolve({ dataUrl: outDataUrl, blob: outBlob });
        },
        targetMime,
        targetMime === 'image/jpeg' ? quality : undefined
      );
    };
    img.onerror = () => reject(new Error('Gagal memuat gambar.'));
    img.src = sourceDataUrl;
  });
}

/** Gabungkan daftar URL gambar menjadi satu file PDF multi-halaman lalu unduh. */
export async function exportImagesToPDF(
  imageUrls: string[],
  fileName: string,
  compression: CompressionLevel = 'none'
): Promise<void> {
  const doc = new jsPDF();
  let pageAdded = false;

  for (const imgUrl of imageUrls) {
    if (!imgUrl) continue;
    try {
      const { dataUrl } = await processImageForDownload(imgUrl, 'image/jpeg', compression);
      const imgProps = doc.getImageProperties(dataUrl);
      const imgOrientation = imgProps.width > imgProps.height ? 'l' : 'p';

      if (!pageAdded) {
        doc.deletePage(1);
      }
      doc.addPage(undefined, imgOrientation);

      const pdfWidth = doc.internal.pageSize.getWidth();
      const pdfHeight = doc.internal.pageSize.getHeight();
      const imgAspect = imgProps.width / imgProps.height;
      const pdfAspect = pdfWidth / pdfHeight;

      let finalWidth: number;
      let finalHeight: number;
      if (imgAspect > pdfAspect) {
        finalWidth = pdfWidth - 20;
        finalHeight = finalWidth / imgAspect;
      } else {
        finalHeight = pdfHeight - 20;
        finalWidth = finalHeight * imgAspect;
      }

      doc.addImage(dataUrl, 'JPEG', (pdfWidth - finalWidth) / 2, (pdfHeight - finalHeight) / 2, finalWidth, finalHeight);
      pageAdded = true;
    } catch (e) {
      console.error('Gagal memuat gambar:', imgUrl, e);
    }
  }

  if (!pageAdded) throw new Error('Tidak ada gambar yang berhasil dimuat.');

  const safeName = fileName.toLowerCase().endsWith('.pdf') ? fileName : `${fileName}.pdf`;
  doc.save(safeName);
}

/**
 * Unduh seluruh halaman/file dokumen dengan opsi format dan kompresi untuk gambar.
 * Default untuk gambar multi-halaman (> 1) adalah PDF agar seluruh halaman terunduh utuh.
 */
export async function downloadDocumentFiles(
  urls: string[],
  name: string,
  fileType: FileType = 'image',
  options?: DownloadOptions
): Promise<void> {
  const validUrls = urls.filter(Boolean);
  if (validUrls.length === 0) return;

  const isImageDoc = fileType === 'image';
  const format: DownloadFormat | undefined = isImageDoc
    ? (options?.format ?? (validUrls.length > 1 ? 'pdf' : 'jpg'))
    : undefined;
  const compression: CompressionLevel = options?.compression ?? 'none';

  if (isImageDoc && format === 'pdf') {
    await exportImagesToPDF(validUrls, `${name}.pdf`, compression);
    return;
  }

  const ftInfo = getFileTypeInfo(fileType);
  const targetMime = format === 'png' ? 'image/png' : 'image/jpeg';
  const ext = format ? `.${format}` : ftInfo.ext;

  for (let i = 0; i < validUrls.length; i++) {
    const url = validUrls[i];
    try {
      let blob: Blob;
      if (isImageDoc) {
        const processed = await processImageForDownload(url, targetMime, compression);
        blob = processed.blob;
      } else {
        const response = await fetch(url);
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        blob = await response.blob();
      }
      const blobUrl = window.URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = blobUrl;
      const suffix = validUrls.length > 1 ? `_hal_${i + 1}` : '';
      link.download = `${name}${suffix}${ext}`;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => window.URL.revokeObjectURL(blobUrl), 2000);
    } catch {
      window.open(url, '_blank');
    }

    if (i < validUrls.length - 1) {
      await new Promise(resolve => setTimeout(resolve, 400));
    }
  }
}
