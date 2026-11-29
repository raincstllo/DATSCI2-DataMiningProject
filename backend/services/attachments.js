// Photos and documents attached to a visit (X-rays, intraoral photos, referral letters).
// Files live in GridFS (bucket "attachments"), apart from the visits collection, so the
// analysis pipeline never reads them.
const mongoose = require('mongoose');

const BUCKET = 'attachments';
const MAX_FILE_BYTES = 10 * 1024 * 1024;
const MAX_PER_VISIT = 20;
const MAX_CAPTION = 200;
// Small JPEG made in the browser at upload time, so lists don't load full-size images.
const MAX_THUMB_BYTES = 64 * 1024;
const NO_THUMB = { projection: { 'metadata.thumb': 0 } };

// The type is decided from the file's first bytes, never from the name or the browser's claim.
const SIGNATURES = [
  { type: 'image/jpeg', ext: 'jpg', bytes: [0xff, 0xd8, 0xff] },
  { type: 'image/png', ext: 'png', bytes: [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] },
  { type: 'application/pdf', ext: 'pdf', bytes: [0x25, 0x50, 0x44, 0x46, 0x2d] },
];

let bucket;
let indexed = false;

async function getBucket() {
  bucket ??= new mongoose.mongo.GridFSBucket(mongoose.connection.db, { bucketName: BUCKET });
  if (!indexed) {
    await mongoose.connection.db
      .collection(`${BUCKET}.files`)
      .createIndex({ 'metadata.visit_id': 1 });
    indexed = true;
  }
  return bucket;
}

function detectType(buffer) {
  return SIGNATURES.find((s) => s.bytes.every((b, i) => buffer[i] === b)) ?? null;
}

/** Keeps a short, safe display name; falls back to a generic one. */
function safeName(original, ext) {
  const base = String(original ?? '')
    .replace(/\.[^.]*$/, '')
    .replace(/[^\p{L}\p{N} _-]/gu, '')
    .trim()
    .slice(0, 80);
  return `${base || 'attachment'}.${ext}`;
}

function toAttachment(file) {
  return {
    id: file._id.toHexString(),
    visit_id: file.metadata.visit_id,
    filename: file.filename,
    content_type: file.metadata.content_type,
    size: file.length,
    caption: file.metadata.caption ?? '',
    uploaded_at: file.uploadDate.toISOString(),
  };
}

async function listForVisit(visitId) {
  const b = await getBucket();
  const files = await b
    .find({ 'metadata.visit_id': visitId }, NO_THUMB)
    .sort({ uploadDate: 1 })
    .toArray();
  return files.map(toAttachment);
}

async function countForVisit(visitId) {
  await getBucket();
  return mongoose.connection.db
    .collection(`${BUCKET}.files`)
    .countDocuments({ 'metadata.visit_id': visitId });
}

async function save(visitId, { buffer, originalname }, caption, kind, thumb) {
  const b = await getBucket();
  const upload = b.openUploadStream(safeName(originalname, kind.ext), {
    metadata: {
      visit_id: visitId,
      caption,
      content_type: kind.type,
      ...(thumb ? { thumb } : {}),
    },
  });
  await new Promise((resolve, reject) => {
    upload.once('finish', resolve);
    upload.once('error', reject);
    upload.end(buffer);
  });
  const [file] = await b.find({ _id: upload.id }, NO_THUMB).toArray();
  return toAttachment(file);
}

async function findOne(visitId, id) {
  const b = await getBucket();
  const [file] = await b
    .find({ _id: new mongoose.Types.ObjectId(id), 'metadata.visit_id': visitId }, NO_THUMB)
    .toArray();
  return file ?? null;
}

/** The stored thumbnail bytes, or null when the file has none. */
async function findThumb(visitId, id) {
  await getBucket();
  const file = await mongoose.connection.db
    .collection(`${BUCKET}.files`)
    .findOne(
      { _id: new mongoose.Types.ObjectId(id), 'metadata.visit_id': visitId },
      { projection: { 'metadata.thumb': 1 } },
    );
  return file?.metadata?.thumb?.buffer ?? null;
}

/**
 * Per visit: how many attachments it has and which one to show as its cover
 * (the first image, else the first file).
 */
async function summaryForVisits(visitIds) {
  if (!visitIds.length) return new Map();
  await getBucket();
  const rows = await mongoose.connection.db
    .collection(`${BUCKET}.files`)
    .aggregate([
      { $match: { 'metadata.visit_id': { $in: visitIds } } },
      { $sort: { uploadDate: 1 } },
      {
        $group: {
          _id: '$metadata.visit_id',
          files: {
            $push: {
              id: '$_id',
              type: '$metadata.content_type',
              caption: '$metadata.caption',
              has_thumb: { $ne: [{ $type: '$metadata.thumb' }, 'missing'] },
            },
          },
        },
      },
    ])
    .toArray();
  return new Map(
    rows.map((r) => {
      const cover = r.files.find((f) => f.type !== 'application/pdf') ?? r.files[0];
      return [
        r._id,
        {
          count: r.files.length,
          cover: {
            id: cover.id.toHexString(),
            content_type: cover.type,
            caption: cover.caption ?? '',
            has_thumb: cover.has_thumb,
          },
        },
      ];
    }),
  );
}

async function openDownload(id) {
  const b = await getBucket();
  return b.openDownloadStream(new mongoose.Types.ObjectId(id));
}

async function setCaption(visitId, id, caption) {
  await getBucket();
  const res = await mongoose.connection.db
    .collection(`${BUCKET}.files`)
    .findOneAndUpdate(
      { _id: new mongoose.Types.ObjectId(id), 'metadata.visit_id': visitId },
      { $set: { 'metadata.caption': caption } },
      { returnDocument: 'after', ...NO_THUMB },
    );
  return res ? toAttachment(res) : null;
}

async function remove(id) {
  const b = await getBucket();
  await b.delete(new mongoose.Types.ObjectId(id));
}

async function removeAllForVisit(visitId) {
  const b = await getBucket();
  const files = await b
    .find({ 'metadata.visit_id': visitId }, { projection: { _id: 1 } })
    .toArray();
  await Promise.all(files.map((f) => b.delete(f._id)));
}

module.exports = {
  MAX_FILE_BYTES,
  MAX_PER_VISIT,
  MAX_CAPTION,
  MAX_THUMB_BYTES,
  detectType,
  listForVisit,
  countForVisit,
  save,
  findOne,
  findThumb,
  summaryForVisits,
  openDownload,
  setCaption,
  remove,
  removeAllForVisit,
};
