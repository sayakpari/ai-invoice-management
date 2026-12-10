'use strict';
/** Thin controllers for vendors, payments, analytics, AI chat, notifications and admin. */
const vendorService = require('../services/vendorService');
const paymentService = require('../services/paymentService');
const analytics = require('../services/analyticsService');
const chatService = require('../services/chatService');
const notificationService = require('../services/notificationService');
const adminService = require('../services/adminService');
const scheduler = require('../jobs/scheduler');
const { ctxFromReq } = require('../services/activityService');
const { parseDateOnly } = require('../utils/dates');

const vendors = {
  list: async (req, res) => res.json(await vendorService.list(req.user.businessId, req.valid.query)),
  get: async (req, res) => res.json(await vendorService.get(req.user.businessId, req.valid.params.id)),
  update: async (req, res) => res.json(await vendorService.update(req.user.businessId, req.valid.params.id, req.valid.body)),
};

const payments = {
  list: async (req, res) => res.json(await paymentService.list(req.user, req.valid.query)),
  create: async (req, res) => res.status(201).json(await paymentService.create(req.user, req.valid.body, ctxFromReq(req))),
  get: async (req, res) => res.json(await paymentService.get(req.user, req.valid.params.id)),
  remove: async (req, res) => res.json(await paymentService.remove(req.user, req.valid.params.id, ctxFromReq(req))),
};

const analyticsCtl = {
  overview: async (req, res) => res.json(await analytics.overview(req.user.businessId)),
  monthly: async (req, res) => res.json({ items: await analytics.monthly(req.user.businessId, req.valid.query) }),
  vendors: async (req, res) => {
    const { limit, dateFrom, dateTo } = req.valid.query;
    res.json({ items: await analytics.vendors(req.user.businessId, { limit, from: parseDateOnly(dateFrom), to: parseDateOnly(dateTo) }) });
  },
};

const ai = {
  chat: async (req, res) => res.json(await chatService.chat(req.user, req.valid.body)),
  conversations: async (req, res) => res.json({ items: await chatService.listConversations(req.user) }),
  conversation: async (req, res) => res.json(await chatService.getConversation(req.user, req.valid.params.id)),
  deleteConversation: async (req, res) => res.json(await chatService.deleteConversation(req.user, req.valid.params.id)),
};

const notifications = {
  list: async (req, res) => res.json(await notificationService.list(req.user, req.valid.query)),
  read: async (req, res) => res.json(await notificationService.markRead(req.user, req.valid.params.id)),
  readAll: async (req, res) => res.json(await notificationService.markAllRead(req.user)),
};

const admin = {
  users: async (req, res) => res.json(await adminService.listUsers(req.valid.query)),
  setActive: async (req, res) => res.json(await adminService.setUserActive(req.user.id, req.valid.params.id, req.valid.body.isActive)),
  failures: async (req, res) => res.json(await adminService.failures(req.valid.query)),
  activity: async (req, res) => res.json({ items: await adminService.activityFeed(req.valid.query) }),
  health: async (_req, res) => res.json(await adminService.health()),
  runJobs: async (_req, res) => res.json(await scheduler.runAll()),
};

module.exports = { vendors, payments, analytics: analyticsCtl, ai, notifications, admin };
