/**
 * Shared middleware for Step Up.
 */
const { getDb } = require('./db');

/** Redirect unauthenticated users to login. */
function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  next();
}

/** Block non-admin users. Assumes requireAuth was already called. */
function requireAdmin(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  if (req.session.user.role !== 'admin') {
    return res.status(403).send('Forbidden — admin access required');
  }
  next();
}

module.exports = { requireAuth, requireAdmin };