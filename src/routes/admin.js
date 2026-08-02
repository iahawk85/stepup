const express = require('express');
const { getDb } = require('../db');

const router = express.Router();

// Admin-only middleware
function requireAdmin(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  if (req.session.user.role !== 'admin') {
    return res.status(403).send('Forbidden — admin access required');
  }
  next();
}

// GET /admin — admin dashboard
router.get('/', requireAdmin, (req, res) => {
  const db = getDb();
  const statusFilter = req.query.status || '';

  // Stats
  const totalUsers = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  const totalPosts = db.prepare('SELECT COUNT(*) AS count FROM feedback_posts').get().count;
  const totalVotes = db.prepare('SELECT COUNT(*) AS count FROM votes').get().count;

  const postsPerStatus = db.prepare(`
    SELECT status, COUNT(*) AS count
    FROM feedback_posts
    GROUP BY status
    ORDER BY status
  `).all();

  // Filtered posts
  let posts;
  if (statusFilter && ['open', 'planned', 'in-progress', 'done'].includes(statusFilter)) {
    posts = db.prepare(`
      SELECT fp.*, u.email AS author_email
      FROM feedback_posts fp
      JOIN users u ON u.id = fp.author_id
      WHERE fp.status = ?
      ORDER BY fp.created_at DESC
    `).all(statusFilter);
  } else {
    posts = db.prepare(`
      SELECT fp.*, u.email AS author_email
      FROM feedback_posts fp
      JOIN users u ON u.id = fp.author_id
      ORDER BY fp.created_at DESC
    `).all();
  }

  res.render('admin', {
    stats: { totalUsers, totalPosts, totalVotes, postsPerStatus },
    posts,
    statusFilter,
    error: null,
  });
});

// POST /admin/:id/status — change post status
router.post('/:id/status', requireAdmin, (req, res) => {
  const db = getDb();
  const postId = Number(req.params.id);
  const { status } = req.body;

  const validStatuses = ['open', 'planned', 'in-progress', 'done'];
  if (!validStatuses.includes(status)) {
    return res.redirect('/admin');
  }

  const result = db.prepare('UPDATE feedback_posts SET status = ? WHERE id = ?').run(status, postId);
  if (result.changes === 0) {
    return res.redirect('/admin');
  }

  res.redirect('/admin' + (req.query.status ? '?status=' + encodeURIComponent(req.query.status) : ''));
});

module.exports = router;