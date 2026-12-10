'use strict';
const invoiceService = require('../services/invoiceService');
const { ctxFromReq } = require('../services/activityService');

module.exports = {
  upload: async (req, res) => res.status(201).json(await invoiceService.upload(req.user, req.file, ctxFromReq(req))),
  list: async (req, res) => res.json(await invoiceService.list(req.user, req.valid.query)),
  get: async (req, res) => res.json(await invoiceService.get(req.user, req.valid.params.id)),
  update: async (req, res) => res.json(await invoiceService.update(req.user, req.valid.params.id, req.valid.body, ctxFromReq(req))),
  verify: async (req, res) => res.json(await invoiceService.verify(req.user, req.valid.params.id, req.valid.body, ctxFromReq(req))),
  reject: async (req, res) => res.json(await invoiceService.reject(req.user, req.valid.params.id, req.valid.body, ctxFromReq(req))),
  reprocess: async (req, res) => res.status(202).json(await invoiceService.reprocess(req.user, req.valid.params.id, ctxFromReq(req))),
  remove: async (req, res) => res.json(await invoiceService.remove(req.user, req.valid.params.id, ctxFromReq(req))),
  document: async (req, res) => {
    const { buffer, mimeType, filename } = await invoiceService.getDocument(req.user, req.valid.params.id);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Content-Length', buffer.length);
    res.setHeader('Content-Disposition', `inline; filename="${encodeURIComponent(filename || 'invoice')}"`);
    res.setHeader('Cache-Control', 'private, no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.send(buffer);
  },
};
