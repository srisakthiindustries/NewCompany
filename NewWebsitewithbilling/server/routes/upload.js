import express from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { pool, query, transaction } from '../db.js';
import { authenticateAdmin } from '../middleware/auth.js';
import { authenticateUser } from '../session.js';
import { route, fail } from '../platform.js';
import { configuration } from '../cms.js';
import { imageType, storage } from '../storage.js';
import { invitePortalAccount, portalAccountList } from '../portal-invites.js';

const router = express.Router();
const maxUploadBytes = 10 * 1024 * 1024;
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: maxUploadBytes + 1, files: 1 }
});
const roles = ['employee', 'customer', 'vendor'];
const insertMedia = `INSERT INTO "MediaFile"(id,"companyId","websiteId",provider,bucket,"objectKey",visibility,mime,"ownerId",filename)
  VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`;

function privateR2Available() {
  return Boolean(process.env.R2_PRIVATE_BUCKET?.trim() &&
    process.env.R2_PRIVATE_BUCKET !== process.env.R2_PUBLIC_BUCKET &&
    process.env.R2_ACCESS_KEY_ID?.trim() && process.env.R2_SECRET_ACCESS_KEY?.trim() &&
    (process.env.R2_ENDPOINT?.trim() || process.env.R2_ACCOUNT_ID?.trim()));
}

async function ownedDocument(req) {
  if (!/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(req.params.id))
    throw fail(404, 'Document unavailable');
  const { rows: [file] } = await pool.query(
    `SELECT id,provider,bucket,"objectKey",filename FROM "MediaFile"
     WHERE id=$1 AND "websiteId"=$2 AND "ownerId"=$3 AND visibility='private'`,
    [req.params.id, req.site.websiteId, req.user.id]
  );
  if (!file) throw fail(404, 'Document unavailable');
  return file;
}

router.post(
  '/',
  authenticateAdmin,
  upload.single('image'),
  route(async (req, res) => {
    if (!req.file?.size) throw fail(400, 'Select a file with content.');
    if (req.file.size > maxUploadBytes) throw fail(413, 'The document exceeds the 10 MB upload limit.');
    const privateFile = req.body.visibility === 'private';
    const owner = privateFile ? Number(req.body.ownerId) : null;
    if (
      privateFile &&
      !(
        await query('SELECT id FROM admin_users WHERE id=$1 AND role=ANY($2)', [
          owner,
          roles
        ])
      ).rowCount
    )
      throw fail(400, 'Unknown portal recipient');
    const mime = privateFile
      ? 'application/octet-stream'
      : imageType(req.file.buffer);
    if (!mime) throw fail(400, 'Upload a PNG, JPEG, GIF or WebP image');
    const privateDatabaseStorage = privateFile && !privateR2Available();
    const bucket = privateFile
      ? process.env.R2_PRIVATE_BUCKET
      : process.env.R2_PUBLIC_BUCKET;
    if (!privateDatabaseStorage && (!bucket || process.env.R2_PRIVATE_BUCKET === process.env.R2_PUBLIC_BUCKET))
      throw fail(503, 'Configure separate R2 buckets');
    if (
      !privateFile &&
      !(await configuration(req.site.websiteId)).publicOrigin &&
      !process.env.R2_DEFAULT_PUBLIC_URL
    )
      throw fail(503, 'Configure a public media origin');
    const id = randomUUID();
    const key = req.site.companyId + '/' + req.site.websiteId + '/' + id;
    const metadata = [
      id, req.site.companyId, req.site.websiteId, privateDatabaseStorage ? 'postgres' : 'r2',
      privateDatabaseStorage ? '' : bucket, key, privateFile ? 'private' : 'public',
      mime, owner, req.file.originalname
    ];
    if (privateDatabaseStorage) {
      await transaction(async (client) => {
        await client.query(insertMedia, metadata);
        await client.query('INSERT INTO "PortalDocumentContent"("mediaId",contents) VALUES($1,$2)', [id,req.file.buffer]);
      });
    } else {
      const client = storage();
      try {
        await client.send(new PutObjectCommand({ Bucket: bucket, Key: key, Body: req.file.buffer, ContentType: mime }));
      } catch {
        return res.status(503).json({ message: 'The upload could not reach storage. Check the R2 bucket and upload credentials.' });
      }
      try {
        await pool.query(insertMedia, metadata);
      } catch (err) {
        await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key })).catch(() => {});
        throw err;
      }
    }
    res.status(201).json({
      success: true,
      id,
      url: privateFile ? '/api/v1/upload/documents/' + id : '/api/v1/upload/files/' + id,
      filename: req.file.originalname,
      size: req.file.size
    });
  })
);
router.get(
  '/files/:id',
  route(async (req, res) => {
    const r = await pool.query(
      'SELECT * FROM "MediaFile" WHERE id=$1 AND "companyId"=$2 AND visibility=\'public\'',
      [req.params.id, req.site.companyId]
    );
    if (!r.rowCount) throw fail(404, 'File unavailable');
    const config = await configuration(r.rows[0].websiteId);
    if (r.rows[0].websiteId !== req.site.websiteId) {
      const company = (
        await query(
          'SELECT logo_url,favicon_url FROM company_settings ORDER BY id LIMIT 1'
        )
      ).rows[0];
      const reference = '/api/v1/upload/files/' + r.rows[0].id;
      if (
        ![
          company?.logo_url,
          company?.favicon_url,
          config.branding?.dark_logo,
          config.branding?.login_logo
        ].includes(reference)
      )
        throw fail(404, 'File unavailable');
    }
    const origin = config.publicOrigin || process.env.R2_DEFAULT_PUBLIC_URL;
    if (!origin) throw fail(503, 'Configure the public media domain');
    res.redirect(302, origin.replace(/\/$/, '') + '/' + r.rows[0].objectKey);
  })
);
router.get(
  '/documents',
  authenticateUser,
  route(async (req, res) => {
    const files = await pool.query(
      'SELECT id,filename FROM "MediaFile" WHERE "websiteId"=$1 AND "ownerId"=$2 AND visibility=\'private\'',
      [req.site.websiteId, req.user.id]
    );
    res.json(files.rows);
  })
);
router.get(
  '/documents/:id',
  authenticateUser,
  route(async (req, res) => {
    const file = await ownedDocument(req);
    if (file.provider === 'postgres') return res.json({
      url: '/api/v1/upload/documents/' + file.id + '/content',
      authenticatedDownload: true,
      filename: file.filename
    });
    res.json({
      url: await getSignedUrl(
        storage(),
        new GetObjectCommand({
          Bucket: file.bucket,
          Key: file.objectKey,
          ResponseContentDisposition: 'attachment'
        }),
        { expiresIn: 120 }
      )
    });
  })
);
router.get('/documents/:id/content', authenticateUser, route(async (req, res) => {
  const file = await ownedDocument(req);
  if (file.provider !== 'postgres') throw fail(404, 'Document unavailable');
  const {rows: [document]} = await pool.query(
    'SELECT contents FROM "PortalDocumentContent" WHERE "mediaId"=$1', [file.id]
  );
  if (!document) throw fail(404, 'Document unavailable');
  res.attachment(file.filename || 'shared-document').type('application/octet-stream')
    .set('X-Content-Type-Options', 'nosniff').send(document.contents);
}));
router.get(
  '/accounts',
  authenticateAdmin,
  route(async (req, res) =>
    res.json(
      (
        await query(
          portalAccountList,
          [roles]
        )
      ).rows
    )
  )
);
router.post(
  '/accounts',
  authenticateAdmin,
  route(async (req, res) => {
    const role = req.body?.role;
    if (!roles.includes(role)) throw fail(400, 'Choose a portal role.');
    res.status(201).json(await invitePortalAccount(req, role));
  })
);
router.get(
  '/library',
  authenticateAdmin,
  route(async (req, res) => {
    const files = await pool.query(
      'SELECT id, filename FROM "MediaFile" WHERE "websiteId"=$1 AND visibility=$2 ORDER BY filename,id',
      [req.site.websiteId, 'public']
    );
    res.json(
      files.rows.map((file) => ({
        ...file,
        url: '/api/v1/upload/files/' + file.id
      }))
    );
  })
);
router.use((error, req, res, next) => {
  if (error instanceof multer.MulterError) return next(error.code === 'LIMIT_FILE_SIZE'
    ? fail(413, 'The document exceeds the 10 MB upload limit.')
    : fail(400, 'Select one file to upload.'));
  next(error);
});

export default router;
