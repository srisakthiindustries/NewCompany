import express from "express";
import multer from "multer";
import { randomUUID } from "node:crypto";
import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import { authenticateAdmin } from "../middleware/auth.js";
import { companyTransaction, recordErpAudit } from "../erp-access.js";
import { date, id, text } from "../erp-input.js";
import { fail, route } from "../platform.js";
import { storage } from "../storage.js";

const router = express.Router();
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 10 * 1024 * 1024, files: 1, fields: 8 },
});
router.use(authenticateAdmin);

router.get(
  "/",
  route(async (req, res) => {
    const { rows } = await companyTransaction(req.site, (client) =>
      client.query(
        `WITH calendar AS (SELECT (now() AT TIME ZONE 'Asia/Kolkata')::date AS today)
     SELECT c.id,c.standard,c.issuer,c.certificate_number,c.issued_on::text,c.expires_on::text,
       c.scope,c.notes,c.renews_id,successor.id AS renewed_by_id,m.filename,
       c.expires_on-calendar.today AS days_to_expiry,
       CASE WHEN successor.issued_on <= calendar.today THEN 'superseded'
            WHEN c.issued_on > calendar.today THEN 'upcoming'
            WHEN c.expires_on < calendar.today THEN 'expired'
            WHEN c.expires_on <= calendar.today + 30 THEN 'expiring_soon'
            ELSE 'active' END AS status
     FROM compliance_certificates c CROSS JOIN calendar
     LEFT JOIN compliance_certificates successor ON successor.renews_id=c.id
     LEFT JOIN public."MediaFile" m ON m.id=c.file_id AND m."companyId"=$1 AND m.visibility='private'
     ORDER BY c.expires_on DESC,c.id DESC`,
        [req.site.companyId],
      ),
    );
    res.json(rows);
  }),
);

router.post(
  "/",
  upload.single("file"),
  route(async (req, res) => {
    const body = req.body ?? {};
    const standard = text(body.standard, "ISO standard", true, 120);
    const issuer = text(body.issuer, "certification body", true, 250);
    const number = text(
      body.certificate_number,
      "certificate number",
      true,
      160,
    );
    const issuedOn = date(body.issued_on, "issue date");
    const expiresOn = date(body.expires_on, "expiry date");
    const scope = text(body.scope, "certification scope", false, 2000);
    const notes = text(body.notes, "notes", false, 2000);
    const renewsId =
      body.renews_id == null || body.renews_id === ""
        ? null
        : id(body.renews_id);
    if (expiresOn < issuedOn)
      throw fail(400, "Expiry date must be on or after the issue date");

    const file = req.file;
    if (
      file &&
      (!/\.pdf$/i.test(file.originalname) ||
        !/^%PDF-\d\.\d/.test(file.buffer.toString("ascii", 0, 8)))
    ) {
      throw fail(400, "Choose a valid PDF certificate");
    }
    const bucket = process.env.R2_PRIVATE_BUCKET;
    if (file && (!bucket || bucket === process.env.R2_PUBLIC_BUCKET)) {
      throw fail(503, "Private storage must be configured to attach a PDF");
    }
    const fileId = file ? randomUUID() : null;
    const key = file
      ? `${req.site.companyId}/compliance/certificates/${fileId}`
      : null;
    const filename = file
      ? file.originalname.replace(/[\x00-\x1f\x7f]/g, "").slice(0, 255)
      : null;
    const remote = file ? storage() : null;
    let uploaded = false;
    try {
      const result = await companyTransaction(req.site, async (client) => {
        if (renewsId) {
          const previous = (
            await client.query(
              `SELECT standard,issued_on::text,expires_on::text
           FROM compliance_certificates WHERE id=$1 FOR UPDATE`,
              [renewsId],
            )
          ).rows[0];
          if (!previous) throw fail(404, "Certificate to renew was not found");
          if (previous.standard.toLowerCase() !== standard.toLowerCase())
            throw fail(400, "A renewal must use the same ISO standard");
          if (
            issuedOn <= previous.issued_on ||
            expiresOn <= previous.expires_on
          )
            throw fail(
              400,
              "Renewal issue and expiry dates must be later than the previous dates",
            );
        }

        // Reserve the record first so a duplicate or competing renewal never uploads a file.
        const certificate = (
          await client.query(
            `INSERT INTO compliance_certificates
           (standard,issuer,certificate_number,issued_on,expires_on,scope,notes,renews_id,recorded_by)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
         RETURNING id,standard,issuer,certificate_number,issued_on::text,expires_on::text,scope,notes,renews_id`,
            [
              standard,
              issuer,
              number,
              issuedOn,
              expiresOn,
              scope,
              notes,
              renewsId,
              req.user.id,
            ],
          )
        ).rows[0];
        if (file) {
          await remote.send(
            new PutObjectCommand({
              Bucket: bucket,
              Key: key,
              Body: file.buffer,
              ContentType: "application/pdf",
            }),
          );
          uploaded = true;
          await client.query(
            `INSERT INTO public."MediaFile"(id,"companyId","websiteId",provider,bucket,"objectKey",visibility,mime,filename)
           VALUES($1,$2,$3,'r2',$4,$5,'private','application/pdf',$6)`,
            [
              fileId,
              req.site.companyId,
              req.site.websiteId,
              bucket,
              key,
              filename,
            ],
          );
          await client.query(
            "UPDATE compliance_certificates SET file_id=$1 WHERE id=$2",
            [fileId, certificate.id],
          );
        }
        await recordErpAudit(client, {
          actorId: req.user.id,
          branchId: null,
          action: renewsId ? "renew" : "create",
          entity: "compliance_certificate",
          reference: certificate.id,
          updatedValues: { ...certificate, filename },
          reason: renewsId
            ? "Recorded ISO certificate renewal"
            : "Recorded issued ISO certificate",
        });
        return { ...certificate, filename };
      });
      res.status(201).json(result);
    } catch (error) {
      if (uploaded) {
        try {
          await remote.send(
            new DeleteObjectCommand({ Bucket: bucket, Key: key }),
          );
        } catch {
          console.error(
            "Unable to clean up private certificate attachment",
            fileId,
          );
        }
      }
      if (error.constraint === "compliance_certificates_renews_id_key")
        throw fail(409, "This certificate already has a renewal");
      if (error.constraint === "compliance_certificate_identifier")
        throw fail(409, "A certificate with those details already exists");
      throw error;
    } finally {
      remote?.destroy();
    }
  }),
);

router.get(
  "/:id/download",
  route(async (req, res) => {
    const certificateId = id(req.params.id);
    const file = await companyTransaction(
      req.site,
      async (client) =>
        (
          await client.query(
            `SELECT m.bucket,m."objectKey" FROM compliance_certificates c
     JOIN public."MediaFile" m ON m.id=c.file_id
     WHERE c.id=$1 AND m."companyId"=$2 AND m.visibility='private'`,
            [certificateId, req.site.companyId],
          )
        ).rows[0],
    );
    if (!file) throw fail(404, "Certificate PDF not found");
    const remote = storage();
    try {
      const url = await getSignedUrl(
        remote,
        new GetObjectCommand({
          Bucket: file.bucket,
          Key: file.objectKey,
          ResponseContentDisposition: "attachment",
        }),
        { expiresIn: 120 },
      );
      res.json({ url });
    } finally {
      remote.destroy();
    }
  }),
);

router.use((error, req, res, next) => {
  next(
    error instanceof multer.MulterError
      ? fail(400, "Upload one PDF up to 10 MB")
      : error,
  );
});

export default router;
