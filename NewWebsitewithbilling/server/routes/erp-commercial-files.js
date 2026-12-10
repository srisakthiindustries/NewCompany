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
import { id, submissionId } from '../erp-input.js';
import { fail, route } from '../platform.js';
import { imageType, storage } from '../storage.js';

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 0 }
});
const targets = new Map([
  [
    'agreements',
    {
      table: 'erp_customer_agreements',
      column: 'agreement_id',
      entity: 'customer_agreement',
      branch: 'NULL::int'
    }
  ],
  [
    'orders',
    {
      table: 'erp_work_orders',
      column: 'order_id',
      entity: 'work_order',
      branch: 'branch_id'
    }
  ],
  [
    'samples',
    {
      table: 'erp_sample_attempts',
      column: 'sample_id',
      entity: 'sample_attempt',
      branch: 'NULL::int'
    }
  ],
  [
    'calibration',
    {
      table: 'erp_calibrations',
      column: 'calibration_id',
      entity: 'instrument_calibration',
      branch: 'NULL::int'
    }
  ],
  [
    'dispatch',
    {
      table: 'erp_dispatch_challans',
      column: 'dispatch_id',
      entity: 'dispatch_challan',
      branch: 'branch_id',
      criterion: " AND status IN ('Dispatched','Acknowledged')"
    }
  ]
]);
router.use(authenticateAdmin);

function targetOf(kind) {
  const target = targets.get(kind);
  if (!target) throw fail(404, 'Document category not found');
  return target;
}

router.get(
  '/download/:fileId',
  route(async (req, res) => {
    const fileId = submissionId(req.params.fileId);
    const file = await companyTransaction(
      req.site,
      async (client) =>
        (
          await client.query(
            `SELECT m.bucket,m."objectKey",m.filename FROM erp_commercial_files f
     JOIN public."MediaFile" m ON m.id=f.id
     WHERE f.id=$1 AND m."companyId"=$2 AND m.visibility='private'`,
            [fileId, req.site.companyId]
          )
        ).rows[0]
    );
    if (!file) throw fail(404, 'Private attachment not found');
    const remote = storage();
    const filename = file.filename.replace(/[^a-zA-Z0-9_. -]/g, '_');
    try {
      const url = await getSignedUrl(
        remote,
        new GetObjectCommand({
          Bucket: file.bucket,
          Key: file.objectKey,
          ResponseContentDisposition: `attachment; filename="${filename}"`
        }),
        { expiresIn: 120 }
      );
      res.json({ url });
    } finally {
      remote.destroy();
    }
  })
);

router.get(
  '/:kind/:id',
  route(async (req, res) => {
    const { column } = targetOf(req.params.kind);
    const recordId = id(req.params.id);
    const { rows } = await companyTransaction(req.site, (client) =>
      client.query(
        `SELECT f.id,m.filename,m.mime FROM erp_commercial_files f JOIN public."MediaFile" m ON m.id=f.id
     WHERE f.${column}=$1 AND m."companyId"=$2 AND m.visibility='private' ORDER BY f.created_at,f.id`,
        [recordId, req.site.companyId]
      )
    );
    res.json(rows);
  })
);

router.post(
  '/:kind/:id',
  upload.single('file'),
  route(async (req, res) => {
    const {
      table,
      column,
      entity,
      branch,
      criterion = ''
    } = targetOf(req.params.kind);
    const recordId = id(req.params.id);
    if (!req.file) throw fail(400, 'Choose a PDF or image');
    const { buffer, originalname } = req.file;
    const mime =
      /\.pdf$/i.test(originalname) &&
      /^%PDF-\d\.\d/.test(buffer.toString('ascii', 0, 8))
        ? 'application/pdf'
        : imageType(buffer);
    if (!mime) throw fail(400, 'Choose a valid PDF or image');
    const filename = originalname.replace(/[\x00-\x1f\x7f]/g, '').slice(0, 255);
    const bucket = process.env.R2_PRIVATE_BUCKET;
    if (!bucket || bucket === process.env.R2_PUBLIC_BUCKET)
      throw fail(503, 'Configure separate private storage');
    const fileId = randomUUID();
    const key = `${req.site.companyId}/erp/${req.params.kind}/${recordId}/${fileId}`;
    const remote = storage();
    let uploaded = false;
    try {
      await companyTransaction(req.site, async (client) => {
        const owner = (
          await client.query(
            `SELECT ${branch} AS branch_id FROM ${table} WHERE id=$1${criterion}`,
            [recordId]
          )
        ).rows[0];
        if (!owner) throw fail(404, 'Attachment record not found');
        await remote.send(
          new PutObjectCommand({
            Bucket: bucket,
            Key: key,
            Body: buffer,
            ContentType: mime
          })
        );
        uploaded = true;
        await client.query(
          `INSERT INTO public."MediaFile"(id,"companyId","websiteId",provider,bucket,"objectKey",visibility,mime,filename)
         VALUES($1,$2,$3,'r2',$4,$5,'private',$6,$7)`,
          [
            fileId,
            req.site.companyId,
            req.site.websiteId,
            bucket,
            key,
            mime,
            filename
          ]
        );
        await client.query(
          `INSERT INTO erp_commercial_files(id,${column},created_by) VALUES($1,$2,$3)`,
          [fileId, recordId, req.user.id]
        );
        await recordErpAudit(client, {
          actorId: req.user.id,
          branchId: owner.branch_id,
          action: 'attach',
          entity,
          reference: recordId,
          updatedValues: { id: fileId, filename, mime },
          reason: 'Private commercial document uploaded'
        });
      });
    } catch (error) {
      if (uploaded) {
        try {
          await remote.send(
            new DeleteObjectCommand({ Bucket: bucket, Key: key })
          );
        } catch {
          console.error(
            'Unable to clean up private commercial attachment',
            fileId
          );
        }
      }
      throw error;
    } finally {
      remote.destroy();
    }
    res.status(201).json({ id: fileId, filename, mime });
  })
);

router.use((error, req, res, next) =>
  next(
    error instanceof multer.MulterError
      ? fail(400, 'Upload one PDF or image up to 10 MB')
      : error
  )
);
export default router;
