import express from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import {
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import bcrypt from 'bcryptjs';
import { pool, query } from '../db.js';
import { authenticateAdmin } from '../middleware/auth.js';
import { authenticateUser } from '../session.js';
import { route, fail } from '../platform.js';
import { configuration } from '../cms.js';
import { imageType, storage } from '../storage.js';

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1 }
});
const roles = ['employee', 'customer', 'vendor'];
router.post(
  '/',
  authenticateAdmin,
  upload.single('image'),
  route(async (req, res) => {
    if (!req.file) throw fail(400, 'Select a file');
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
    const bucket = privateFile
      ? process.env.R2_PRIVATE_BUCKET
      : process.env.R2_PUBLIC_BUCKET;
    if (
      !bucket ||
      process.env.R2_PRIVATE_BUCKET === process.env.R2_PUBLIC_BUCKET
    )
      throw fail(503, 'Configure separate R2 buckets');
    if (
      !privateFile &&
      !(await configuration(req.site.websiteId)).publicOrigin &&
      !process.env.R2_DEFAULT_PUBLIC_URL
    )
      throw fail(503, 'Configure a public media origin');
    const client = storage(),
      id = randomUUID(),
      key = req.site.companyId + '/' + req.site.websiteId + '/' + id;
    await client.send(
      new PutObjectCommand({
        Bucket: bucket,
        Key: key,
        Body: req.file.buffer,
        ContentType: mime
      })
    );
    try {
      await pool.query(
        'INSERT INTO "MediaFile"(id,"companyId","websiteId",provider,bucket,"objectKey",visibility,mime,"ownerId",filename) VALUES($1,$2,$3,\'r2\',$4,$5,$6,$7,$8,$9)',
        [
          id,
          req.site.companyId,
          req.site.websiteId,
          bucket,
          key,
          privateFile ? 'private' : 'public',
          mime,
          owner,
          req.file.originalname
        ]
      );
    } catch (err) {
      await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: key }));
      throw err;
    }
    res.status(201).json({
      success: true,
      id,
      url: '/api/v1/upload/files/' + id,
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
    const r = await pool.query(
      'SELECT * FROM "MediaFile" WHERE id=$1 AND "websiteId"=$2 AND "ownerId"=$3 AND visibility=\'private\'',
      [req.params.id, req.site.websiteId, req.user.id]
    );
    if (!r.rowCount) throw fail(404, 'Document unavailable');
    res.json({
      url: await getSignedUrl(
        storage(),
        new GetObjectCommand({
          Bucket: r.rows[0].bucket,
          Key: r.rows[0].objectKey,
          ResponseContentDisposition: 'attachment'
        }),
        { expiresIn: 120 }
      )
    });
  })
);
router.get(
  '/accounts',
  authenticateAdmin,
  route(async (req, res) =>
    res.json(
      (
        await query(
          'SELECT id,username,role FROM admin_users WHERE role=ANY($1) ORDER BY username',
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
    const { email, password, role } = req.body;
    if (
      !roles.includes(role) ||
      !email ||
      typeof password !== 'string' ||
      password.length < 12
    )
      throw fail(
        400,
        'Enter email, role and a password of at least 12 characters'
      );
    await query(
      'INSERT INTO admin_users (username,email,password_hash,role,full_name) VALUES($1,$1,$2,$3,$1)',
      [email, await bcrypt.hash(password, 12), role]
    );
    res.sendStatus(201);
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
export default router;
