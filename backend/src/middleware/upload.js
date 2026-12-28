'use strict';
const multer = require('multer');
const env = require('../config/env');
const AppError = require('../utils/AppError');

const ALLOWED = {
  'application/pdf': ['pdf'],
  'image/jpeg': ['jpg', 'jpeg'],
  'image/png': ['png'],
};

/** Identify file type by its magic bytes — the client-supplied MIME type and extension are not trusted. */
function sniffMime(buf) {
  if (!buf || buf.length < 8) return null;
  if (buf.slice(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.slice(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'image/png';
  return null;
}

const multerUpload = multer({
  storage: multer.memoryStorage(), // file is streamed to object storage; never written to MongoDB
  limits: { fileSize: env.MAX_UPLOAD_MB * 1024 * 1024, files: 1, fields: 5 },
  fileFilter(_req, file, cb) {
    const ext = (file.originalname.split('.').pop() || '').toLowerCase();
    if (!ALLOWED[file.mimetype] || !ALLOWED[file.mimetype].includes(ext)) {
      return cb(new AppError(400, 'UNSUPPORTED_FILE', 'Only PDF, JPG, JPEG and PNG files are supported'));
    }
    return cb(null, true);
  },
});

/** multer + content sniffing: rejects e.g. an .exe renamed to invoice.pdf. */
function invoiceUpload(req, res, next) {
  multerUpload.single('file')(req, res, (err) => {
    if (err) return next(err);
    if (!req.file) return next(AppError.badRequest('No file uploaded (expected multipart field "file")'));
    const sniffed = sniffMime(req.file.buffer);
    if (!sniffed || !ALLOWED[sniffed]) return next(new AppError(400, 'UNSUPPORTED_FILE', 'File content is not a valid PDF, JPEG or PNG'));
    if (sniffed !== req.file.mimetype) {
      return next(new AppError(400, 'UNSUPPORTED_FILE', 'File content does not match its declared type'));
    }
    req.file.detectedMime = sniffed;
    // Strip path components and control characters from the original name before we store it.
    // eslint-disable-next-line no-control-regex -- deliberately matches control characters
    req.file.safeName = req.file.originalname.replace(/[\\/]/g, '_').replace(/[\u0000-\u001f]/g, '').slice(0, 200);
    return next();
  });
}

module.exports = { invoiceUpload, sniffMime };
