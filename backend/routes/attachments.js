// /api/visits/:id/attachments: list, upload, view, re-caption and delete a visit's files.
const express = require('express');
const multer = require('multer');
const Visit = require('../models/visit');
const files = require('../services/attachments');
const { ValidationError } = require('../validation');

const router = express.Router({ mergeParams: true });

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: files.MAX_FILE_BYTES, files: 2, fields: 1, fieldSize: 2048, parts: 3 },
}).fields([
  { name: 'file', maxCount: 1 },
  { name: 'thumb', maxCount: 1 },
]);

const OBJECT_ID = /^[0-9a-f]{24}$/;
const LIMIT_MB = files.MAX_FILE_BYTES / (1024 * 1024);

function validFileId(req, res, next) {
  if (!OBJECT_ID.test(req.params.fileId))
    return res.status(404).json({ error: 'Attachment not found' });
  next();
}

function caption(value) {
  if (value == null) return '';
  if (typeof value !== 'string')
    throw new ValidationError({ caption: 'Enter the caption as text.' });
  const v = value
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (v.length > files.MAX_CAPTION) {
    throw new ValidationError({ caption: `Keep the caption to ${files.MAX_CAPTION} characters.` });
  }
  return v;
}

async function requireVisit(req, res) {
  const exists = await Visit.exists({ visit_id: req.params.id });
  if (!exists) res.status(404).json({ error: 'Visit not found' });
  return !!exists;
}

/** Runs multer and turns its errors into field messages the form can show. */
function receiveFile(req, res, next) {
  upload(req, res, (err) => {
    if (!err) return next();
    if (err instanceof multer.MulterError) {
      const text =
        err.code === 'LIMIT_FILE_SIZE'
          ? `The file is larger than ${LIMIT_MB} MB. Choose a smaller one.`
          : 'Send one file and an optional caption.';
      return next(new ValidationError({ file: text }));
    }
    next(err);
  });
}

router.get('/', async (req, res, next) => {
  try {
    if (!(await requireVisit(req, res))) return;
    res.json(await files.listForVisit(req.params.id));
  } catch (err) {
    next(err);
  }
});

router.post('/', receiveFile, async (req, res, next) => {
  try {
    if (!(await requireVisit(req, res))) return;
    const text = caption(req.body?.caption);
    const file = req.files?.file?.[0];
    if (!file) throw new ValidationError({ file: 'Choose a file to attach.' });
    const kind = files.detectType(file.buffer);
    if (!kind) throw new ValidationError({ file: 'Only JPEG, PNG or PDF files can be attached.' });
    if ((await files.countForVisit(req.params.id)) >= files.MAX_PER_VISIT) {
      throw new ValidationError({
        file: `A visit can have up to ${files.MAX_PER_VISIT} attachments. Delete one first.`,
      });
    }
    // The thumbnail is optional; one that is not a small JPEG is dropped, not an error.
    const thumbFile = req.files?.thumb?.[0];
    const thumb =
      thumbFile &&
      kind.type !== 'application/pdf' &&
      thumbFile.size <= files.MAX_THUMB_BYTES &&
      files.detectType(thumbFile.buffer)?.type === 'image/jpeg'
        ? thumbFile.buffer
        : null;
    res.status(201).json(await files.save(req.params.id, file, text, kind, thumb));
  } catch (err) {
    next(err);
  }
});

router.get('/:fileId', validFileId, async (req, res, next) => {
  try {
    const file = await files.findOne(req.params.id, req.params.fileId);
    if (!file) return res.status(404).json({ error: 'Attachment not found' });
    const ascii = file.filename.replace(/[^\x20-\x7e]|["\\]/g, '_');
    res.set({
      'Content-Type': file.metadata.content_type,
      'Content-Length': String(file.length),
      'Content-Disposition': `inline; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file.filename)}`,
      'Cache-Control': 'private, no-store',
    });
    const stream = await files.openDownload(req.params.fileId);
    stream.once('error', (err) => (res.headersSent ? res.destroy() : next(err)));
    stream.pipe(res);
  } catch (err) {
    next(err);
  }
});

router.get('/:fileId/thumb', validFileId, async (req, res, next) => {
  try {
    const thumb = await files.findThumb(req.params.id, req.params.fileId);
    if (!thumb) return res.status(404).json({ error: 'Thumbnail not found' });
    res.set({ 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-store' });
    res.send(Buffer.from(thumb));
  } catch (err) {
    next(err);
  }
});

router.patch('/:fileId', validFileId, async (req, res, next) => {
  try {
    const body = req.body;
    if (!body || typeof body !== 'object' || Object.keys(body).some((k) => k !== 'caption')) {
      throw new ValidationError({ _: 'Unexpected fields in request' });
    }
    const updated = await files.setCaption(req.params.id, req.params.fileId, caption(body.caption));
    if (!updated) return res.status(404).json({ error: 'Attachment not found' });
    res.json(updated);
  } catch (err) {
    next(err);
  }
});

router.delete('/:fileId', validFileId, async (req, res, next) => {
  try {
    const file = await files.findOne(req.params.id, req.params.fileId);
    if (!file) return res.status(404).json({ error: 'Attachment not found' });
    await files.remove(req.params.fileId);
    res.status(204).end();
  } catch (err) {
    next(err);
  }
});

module.exports = router;
