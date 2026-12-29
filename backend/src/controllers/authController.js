'use strict';
const authService = require('../services/authService');
const teamService = require('../services/teamService');
const { ctxFromReq } = require('../services/activityService');

module.exports = {
  register: async (req, res) => res.status(201).json(await authService.register(req.valid.body, ctxFromReq(req))),
  login: async (req, res) => res.json(await authService.login(req.valid.body, ctxFromReq(req))),
  me: async (req, res) => res.json(await authService.me(req.user.id)),
  // Stateless JWT: client discards its token. This endpoint additionally revokes every
  // session of the user server-side (tokenVersion bump) — "log out everywhere".
  logout: async (req, res) => res.json(await authService.logoutAll(req.user.id, req.user.email)),
  forgotPassword: async (req, res) => res.json(await authService.forgotPassword(req.valid.body)),
  resetPassword: async (req, res) => res.json(await authService.resetPassword(req.valid.body)),
  changePassword: async (req, res) => res.json(await authService.changePassword(req.user.id, req.valid.body)),
  updateProfile: async (req, res) => res.json({ user: await teamService.updateOwnProfile(req.user.id, req.valid.body) }),
  deleteSelf: async (req, res) => res.json(await teamService.deleteOwnAccount(req.user.id, req.valid.body.password)),
};
