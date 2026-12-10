'use strict';
const businessService = require('../services/businessService');
const teamService = require('../services/teamService');
const activity = require('../services/activityService');

const ctx = (req) => activity.ctxFromReq(req);

module.exports = {
  getProfile: async (req, res) => res.json(await businessService.getProfile(req.user.businessId)),
  updateProfile: async (req, res) => res.json(await businessService.updateProfile(req.user.businessId, req.valid.body, ctx(req))),
  deleteBusiness: async (req, res) => res.json(await businessService.deleteBusiness(req.user.businessId, req.user.id, req.valid.body.password)),
  activity: async (req, res) => {
    const rows = await activity.listForBusiness(req.user.businessId, { limit: 50 });
    res.json({ items: rows.map((a) => ({ id: String(a._id), action: a.action, summary: a.summary || null, user: a.userId?.name || null, createdAt: a.createdAt })) });
  },
  listTeam: async (req, res) => res.json({ items: await teamService.list(req.user.businessId) }),
  invite: async (req, res) => {
    const business = await businessService.getProfile(req.user.businessId);
    res.status(201).json(await teamService.invite(req.user.businessId, req.valid.body, { ...ctx(req), businessName: business.name }));
  },
  updateMember: async (req, res) => res.json(await teamService.update(req.user.businessId, req.valid.params.id, req.valid.body, ctx(req))),
  removeMember: async (req, res) => res.json(await teamService.remove(req.user.businessId, req.valid.params.id, ctx(req))),
};
