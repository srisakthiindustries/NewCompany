import { S3Client } from '@aws-sdk/client-s3';
import { extname } from 'node:path';
import { fail } from './platform.js';

export function storage() {
  if (
    !process.env.R2_ACCESS_KEY_ID ||
    !process.env.R2_SECRET_ACCESS_KEY ||
    !(process.env.R2_ENDPOINT || process.env.R2_ACCOUNT_ID)
  )
    throw fail(503, 'Configure R2 storage first');
  return new S3Client({
    region: 'auto',
    endpoint:
      process.env.R2_ENDPOINT ||
      'https://' + process.env.R2_ACCOUNT_ID + '.r2.cloudflarestorage.com',
    credentials: {
      accessKeyId: process.env.R2_ACCESS_KEY_ID,
      secretAccessKey: process.env.R2_SECRET_ACCESS_KEY
    }
  });
}

export function imageType(buffer) {
  if (buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')))
    return 'image/png';
  if (buffer.subarray(0, 3).equals(Buffer.from([255, 216, 255])))
    return 'image/jpeg';
  if (
    buffer.toString('ascii', 0, 4) === 'RIFF' &&
    buffer.toString('ascii', 8, 12) === 'WEBP'
  )
    return 'image/webp';
  if (['GIF87a', 'GIF89a'].includes(buffer.toString('ascii', 0, 6)))
    return 'image/gif';
}

export function engineeringFileType(file, allowCad = true) {
  const extension = extname(file.originalname).toLowerCase();
  const header = file.buffer.toString('latin1', 0, 1024).trimStart();
  if (extension === '.pdf' && header.startsWith('%PDF-'))
    return 'application/pdf';
  if (!allowCad) return;
  if (['.step', '.stp'].includes(extension) && header.startsWith('ISO-10303-21;'))
    return 'application/step';
  if (extension === '.dwg' && /^AC10\d{2}/.test(header))
    return 'application/acad';
  if (
    extension === '.dxf' &&
    (/^0\s+SECTION\b/.test(header) || header.startsWith('AutoCAD Binary DXF'))
  )
    return 'application/dxf';
}
