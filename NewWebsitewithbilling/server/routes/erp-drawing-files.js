import express from 'express';
import multer from 'multer';
import { randomUUID } from 'node:crypto';
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand
} from '@aws-sdk/client-s3';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import { authenticateAdmin } from '../middleware/auth.js';
import { companyTransaction, recordErpAudit } from '../erp-access.js';
import { fail, route } from '../platform.js';
import { engineeringFileType, imageType, storage } from '../storage.js';

const router = express.Router();
router.use(authenticateAdmin);
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 1 }
});

router.post(
  '/:drawingId',
  upload.single('file'),
  route(async (req, res) => {
    const drawingId = Number(req.params.drawingId);
    if (!Number.isInteger(drawingId) || drawingId < 1 || drawingId > 2147483647)
      throw fail(400, 'Choose a drawing revision');
    const { kind } = req.body;
    if (
      ![
        'drawing',
        'specification',
        'inspection_standard',
        'photograph'
      ].includes(kind) ||
      !req.file
    )
      throw fail(400, 'Choose a file and attachment type');
    const mime = kind === 'photograph'
      ? imageType(req.file.buffer)
      : engineeringFileType(req.file, kind === 'drawing');
    if (!mime)
      throw fail(
        400,
        'Use a supported PDF, STEP, DWG, DXF or image file for this attachment type'
      );
    const filename = req.file.originalname
      .replace(/[\x00-\x1f\x7f]/g, '')
      .slice(0, 255);
    const bucket = process.env.R2_PRIVATE_BUCKET;
    if (!bucket || bucket === process.env.R2_PUBLIC_BUCKET)
      throw fail(503, 'Configure separate R2 buckets');

    const remote = storage();
    const id = randomUUID();
    const key = `${req.site.companyId}/erp/drawings/${drawingId}/${id}`;
    let uploaded = false;
    try {
      await companyTransaction(req.site, async (client) => {
        if (
          !(
            await client.query(
              'SELECT 1 FROM erp_drawing_revisions WHERE id=$1',
              [drawingId]
            )
          ).rowCount
        )
          throw fail(404, 'Drawing revision not found');
        await remote.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: req.file.buffer,
            ContentType: mime
          })
        );
        uploaded = true;
        await client.query(
          `INSERT INTO public."MediaFile"(id,"companyId","websiteId",provider,bucket,"objectKey",visibility,mime,filename)
        VALUES($1,$2,$3,'r2',$4,$5,'private',$6,$7)`,
          [
            id,
            req.site.companyId,
            req.site.websiteId,
            bucket,
            key,
            mime,
            filename
          ]
        );
        await client.query(
          'INSERT INTO erp_drawing_files(id,drawing_id,kind,created_by) VALUES($1,$2,$3,$4)',
          [id, drawingId, kind, req.user.id]
        );
        await recordErpAudit(client, {
          actorId: req.user.id,
          action: 'attach',
          entity: 'drawing_revision',
          reference: drawingId,
          updatedValues: { id, kind, filename },
          reason: 'Private drawing attachment uploaded'
        });
      });
    } catch (error) {
      if (uploaded) {
        try {
          await remote.send(
            new DeleteObjectCommand({ Bucket: bucket, Key: key })
          );
        } catch {
          console.error('Unable to clean up drawing attachment', id);
        }
      }
      throw error;
    } finally {
      remote.destroy();
    }
    res.status(201).json({ id, drawing_id: drawingId, kind, filename });
  })
);

router.get(
  '/:id/download',
  route(async (req, res) => {
    if (!/^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/i.test(req.params.id))
      throw fail(404, 'Attachment not found');
    const file = await companyTransaction(
      req.site,
      async (client) =>
        (
          await client.query(
            `
    SELECT m.bucket,m."objectKey" FROM erp_drawing_files f JOIN public."MediaFile" m ON m.id=f.id
    WHERE f.id=$1 AND m."companyId"=$2 AND m.visibility='private'`,
            [req.params.id, req.site.companyId]
          )
        ).rows[0]
    );
    if (!file) throw fail(404, 'Attachment not found');
    const remote = storage();
    try {
      const url = await getSignedUrl(
        remote,
        new GetObjectCommand({
          Bucket: file.bucket,
          Key: file.objectKey,
          ResponseContentDisposition: 'attachment'
        }),
        { expiresIn: 120 }
      );
      res.json({ url });
    } finally {
      remote.destroy();
    }
  })
);

router.use((err, req, res, next) => {
  if (err instanceof multer.MulterError)
    return next(fail(400, 'Upload one attachment up to 10 MB'));
  next(err);
});

export default router;
