import { BadRequestException } from '@nestjs/common';

/**
 * Allowed upload types. The content type is decided by the server from the
 * extension and checked against the file's leading bytes; the browser's
 * claimed type is ignored.
 */
const TYPES: Record<string, { mime: string; magic: (b: Buffer) => boolean; inline: boolean }> = {
  pdf: { mime: 'application/pdf', magic: (b) => b.subarray(0, 5).toString('latin1') === '%PDF-', inline: true },
  png: { mime: 'image/png', magic: (b) => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), inline: true },
  jpg: { mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, inline: true },
  jpeg: { mime: 'image/jpeg', magic: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, inline: true },
  webp: { mime: 'image/webp', magic: (b) => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP', inline: true },
  docx: { mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', magic: isZip, inline: false },
  xlsx: { mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', magic: isZip, inline: false },
  pptx: { mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation', magic: isZip, inline: false },
  txt: { mime: 'text/plain; charset=utf-8', magic: isText, inline: false },
};

function isZip(b: Buffer) {
  return b.length > 4 && b[0] === 0x50 && b[1] === 0x4b && b[2] === 0x03 && b[3] === 0x04;
}

function isText(b: Buffer) {
  const head = b.subarray(0, 4096);
  if (head.includes(0)) return false;
  try {
    new TextDecoder('utf-8', { fatal: true }).decode(head.length === b.length ? head : head.subarray(0, head.length - 4));
    return true;
  } catch {
    return false;
  }
}

export const ALLOWED_EXTENSIONS = Object.keys(TYPES);

export function extensionOf(name: string) {
  const m = /\.([a-z0-9]{1,8})$/i.exec(name);
  return m ? m[1].toLowerCase() : '';
}

/** Validates an upload and returns its server-decided content type. */
export function classifyUpload(originalName: string, bytes: Buffer) {
  const ext = extensionOf(originalName);
  const t = TYPES[ext];
  if (!t) throw new BadRequestException(`File type not allowed. Allowed: ${ALLOWED_EXTENSIONS.join(', ')}`);
  if (!bytes.length) throw new BadRequestException('File is empty');
  if (!t.magic(bytes)) throw new BadRequestException(`File content does not match its .${ext} extension`);
  return { ext, contentType: t.mime, inlineSafe: t.inline };
}

export function inlineSafe(contentType: string) {
  return Object.values(TYPES).some((t) => t.mime === contentType && t.inline);
}

/** A file name safe for Content-Disposition and storage metadata. */
export function safeFileName(name: string) {
  const base = name.split(/[\\/]/).pop() ?? 'file';
  const cleaned = base.normalize('NFKC').replace(/[^\p{L}\p{N}._ -]/gu, '_').replace(/\s+/g, ' ').trim();
  return (cleaned || 'file').slice(0, 150);
}
