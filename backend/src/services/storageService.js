'use strict';
/**
 * Document storage abstraction. Two drivers:
 *  - local:      files on the server disk, outside any static web root (dev / single-instance).
 *  - cloudinary: private "authenticated" assets; never publicly addressable. The backend fetches
 *                them with a short-lived signed URL and streams them to the authorised user.
 *
 * Callers only ever see { provider, key }. Documents are always served through
 * GET /api/invoices/:id/document, which enforces authentication and business scoping.
 */
const fs = require('fs/promises');
const path = require('path');
const crypto = require('crypto');
const env = require('../config/env');
const AppError = require('../utils/AppError');

const EXT = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };

function newKey(businessId, mime) {
  return `${businessId}/${Date.now()}-${crypto.randomBytes(8).toString('hex')}.${EXT[mime] || 'bin'}`;
}

// ---------- local driver ----------
const local = {
  name: 'local',
  resolve(key) {
    if (!/^[a-f0-9]{24}\/[\w.-]+$/.test(key)) throw AppError.badRequest('Invalid storage key');
    const full = path.resolve(env.LOCAL_STORAGE_DIR, key);
    if (!full.startsWith(path.resolve(env.LOCAL_STORAGE_DIR))) throw AppError.badRequest('Invalid storage key');
    return full;
  },
  async save(buffer, { businessId, mimeType }) {
    const key = newKey(businessId, mimeType);
    const full = this.resolve(key);
    await fs.mkdir(path.dirname(full), { recursive: true });
    await fs.writeFile(full, buffer, { flag: 'wx' });
    return { provider: 'local', key };
  },
  async read(key) {
    return fs.readFile(this.resolve(key));
  },
  async remove(key) {
    await fs.rm(this.resolve(key), { force: true });
  },
};

// ---------- cloudinary driver ----------
let cloudinary;
function getCloudinary() {
  if (!cloudinary) {
    if (!env.cloudinaryConfigured) throw AppError.unavailable('Cloudinary storage is not configured');
    cloudinary = require('cloudinary').v2;
    cloudinary.config({
      cloud_name: env.CLOUDINARY_CLOUD_NAME,
      api_key: env.CLOUDINARY_API_KEY,
      api_secret: env.CLOUDINARY_API_SECRET,
      secure: true,
    });
  }
  return cloudinary;
}

const cloud = {
  name: 'cloudinary',
  async save(buffer, { businessId, mimeType }) {
    const c = getCloudinary();
    const publicId = newKey(businessId, mimeType).replace(/\.\w+$/, '');
    const result = await new Promise((resolve, reject) => {
      const stream = c.uploader.upload_stream(
        { resource_type: 'raw', type: 'authenticated', public_id: `invoices/${publicId}`, overwrite: false },
        (err, res) => (err ? reject(err) : resolve(res)),
      );
      stream.end(buffer);
    });
    return { provider: 'cloudinary', key: result.public_id };
  },
  async read(key) {
    const c = getCloudinary();
    const url = c.utils.private_download_url(key, '', {
      resource_type: 'raw', type: 'authenticated', expires_at: Math.floor(Date.now() / 1000) + 60,
    });
    const res = await fetch(url);
    if (!res.ok) throw AppError.unavailable(`Document storage returned ${res.status}`);
    return Buffer.from(await res.arrayBuffer());
  },
  async remove(key) {
    const c = getCloudinary();
    await c.uploader.destroy(key, { resource_type: 'raw', type: 'authenticated', invalidate: true });
  },
};

const drivers = { local, cloudinary: cloud };

function driverFor(provider) {
  const d = drivers[provider];
  if (!d) throw new Error(`Unknown storage provider: ${provider}`);
  return d;
}

module.exports = {
  save: (buffer, meta) => driverFor(env.STORAGE_DRIVER).save(buffer, meta),
  read: (provider, key) => driverFor(provider).read(key),
  remove: (provider, key) => driverFor(provider).remove(key),
  sha256: (buffer) => crypto.createHash('sha256').update(buffer).digest('hex'),
};
