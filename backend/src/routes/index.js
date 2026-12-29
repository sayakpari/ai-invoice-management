'use strict';
const express = require('express');
const validate = require('../middleware/validate');
const { authenticate } = require('../middleware/auth');
const { requirePermission: can, requireBusiness } = require('../middleware/permissions');
const { blockDemo } = require('../middleware/demo');
const { authLimiter, aiLimiter } = require('../middleware/security');
const { invoiceUpload } = require('../middleware/upload');
const { idParams } = require('../validators/common');
const S = require('../validators/schemas');
const auth = require('../controllers/authController');
const business = require('../controllers/businessController');
const invoices = require('../controllers/invoiceController');
const { vendors, payments, analytics, exports: exportsCtl, ai, notifications, admin } = require('../controllers/miscControllers');

const router = express.Router();
const id = validate({ params: idParams });

// ---------------------------------------------------------------- auth (public)
router.post('/auth/register', authLimiter, validate({ body: S.auth.register }), auth.register);
router.post('/auth/login', authLimiter, validate({ body: S.auth.login }), auth.login);
router.post('/auth/forgot-password', authLimiter, validate({ body: S.auth.forgot }), auth.forgotPassword);
router.post('/auth/reset-password', authLimiter, validate({ body: S.auth.reset }), auth.resetPassword);

// ---------------------------------------------------------------- everything below requires a valid session
router.use(authenticate);

router.get('/auth/me', auth.me);
router.post('/auth/logout', auth.logout);
router.post('/auth/change-password', blockDemo, validate({ body: S.auth.changePassword }), auth.changePassword);
router.put('/auth/profile', blockDemo, validate({ body: S.team.profile }), auth.updateProfile);
router.delete('/auth/account', blockDemo, validate({ body: S.team.deleteSelf }), auth.deleteSelf);

// ---------------------------------------------------------------- platform admin
const adminRouter = express.Router();
adminRouter.get('/users', can('admin:users'), validate({ query: S.admin.users }), admin.users);
adminRouter.patch('/users/:id', can('admin:users'), id, validate({ body: S.admin.setActive }), admin.setActive);
adminRouter.get('/failures', can('admin:failures'), validate({ query: S.admin.failures }), admin.failures);
adminRouter.get('/activity', can('admin:activity'), validate({ query: S.admin.activity }), admin.activity);
adminRouter.get('/health', can('admin:health'), admin.health);
adminRouter.post('/jobs/run', can('admin:jobs'), admin.runJobs);
router.use('/admin', adminRouter);

// ---------------------------------------------------------------- business-scoped API
const b = express.Router();
b.use(requireBusiness);

b.get('/business/profile', can('business:read'), business.getProfile);
b.put('/business/profile', blockDemo, can('business:update'), validate({ body: S.business.update }), business.updateProfile);
b.delete('/business', blockDemo, can('business:delete'), validate({ body: S.business.deleteAccount }), business.deleteBusiness);
b.get('/business/activity', can('activity:read'), business.activity);
b.get('/business/team', can('team:read'), business.listTeam);
b.post('/business/team', blockDemo, can('team:manage'), validate({ body: S.team.invite }), business.invite);
b.patch('/business/team/:id', blockDemo, can('team:manage'), id, validate({ body: S.team.update }), business.updateMember);
b.delete('/business/team/:id', blockDemo, can('team:manage'), id, business.removeMember);

b.post('/invoices/upload', can('invoice:upload'), invoiceUpload, invoices.upload);
b.get('/invoices', can('invoice:read'), validate({ query: S.invoice.list }), invoices.list);
b.get('/invoices/:id', can('invoice:read'), id, invoices.get);
b.get('/invoices/:id/document', can('invoice:read'), id, invoices.document);
b.put('/invoices/:id', can('invoice:edit'), id, validate({ body: S.invoice.update }), invoices.update);
b.post('/invoices/:id/verify', can('invoice:verify'), id, validate({ body: S.invoice.verify }), invoices.verify);
b.post('/invoices/:id/reject', can('invoice:reject'), id, validate({ body: S.invoice.reject }), invoices.reject);
b.post('/invoices/:id/reprocess', can('invoice:upload'), id, invoices.reprocess);
b.delete('/invoices/:id', can('invoice:delete'), id, invoices.remove);

b.get('/vendors', can('vendor:read'), validate({ query: S.vendor.list }), vendors.list);
b.get('/vendors/:id', can('vendor:read'), id, vendors.get);
b.put('/vendors/:id', can('vendor:update'), id, validate({ body: S.vendor.update }), vendors.update);

b.get('/payments', can('payment:read'), validate({ query: S.payment.list }), payments.list);
b.post('/payments', can('payment:create'), validate({ body: S.payment.create }), payments.create);
b.get('/payments/:id', can('payment:read'), id, payments.get);
b.delete('/payments/:id', can('payment:delete'), id, payments.remove);

b.get('/analytics/overview', can('analytics:read'), analytics.overview);
b.get('/analytics/monthly', can('analytics:read'), validate({ query: S.analytics.monthly }), analytics.monthly);
b.get('/analytics/vendors', can('analytics:read'), validate({ query: S.analytics.vendors }), analytics.vendors);
b.get('/analytics/gst-filing', can('analytics:read'), analytics.gstFiling);

b.get('/exports/invoices.xlsx', can('invoice:read'), validate({ query: S.exports.invoices }), exportsCtl.invoices);
b.get('/exports/gst-summary.xlsx', can('analytics:read'), validate({ query: S.exports.gstSummary }), exportsCtl.gstSummary);

b.post('/ai/chat', can('ai:chat'), aiLimiter, validate({ body: S.ai.chat }), ai.chat);
b.get('/ai/conversations', can('ai:chat'), ai.conversations);
b.get('/ai/conversations/:id', can('ai:chat'), id, ai.conversation);
b.delete('/ai/conversations/:id', can('ai:chat'), id, ai.deleteConversation);

b.get('/notifications', can('notification:read'), validate({ query: S.notification.list }), notifications.list);
b.put('/notifications/read-all', can('notification:read'), notifications.readAll);
b.put('/notifications/:id/read', can('notification:read'), id, notifications.read);

router.use(b);

module.exports = router;
