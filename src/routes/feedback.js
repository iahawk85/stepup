const express = require('express');
const { getDb } = require('../db');

const router = express.Router();

// Auth middleware
function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  next();
}

// GET /feedback — list all posts
router.get('/', requireAuth, (req, res) => {
  const db = getDb();
  const posts = db.prepare(`
    SELECT fp.*, u.email AS author_email,
           CASE WHEN v.user_id IS NOT NULL THEN 1 ELSE 0 END AS user_voted
    FROM feedback_posts fp
    JOIN users u ON u.id = fp.author_id
    LEFT JOIN votes v ON v.post_id = fp.id AND v.user_id = ?
    ORDER BY fp.upvote_count DESC, fp.created_at DESC
  `).all(req.session.user.id);

  res.render('dashboard', { posts, error: null });
});

// POST /feedback — create a new post
router.post('/', requireAuth, (req, res) => {
  const { title, description } = req.body;

  if (!title || !title.trim()) {
    const db = getDb();
    const posts = db.prepare(`
      SELECT fp.*, u.email AS author_email,
             CASE WHEN v.user_id IS NOT NULL THEN 1 ELSE 0 END AS user_voted
      FROM feedback_posts fp
      JOIN users u ON u.id = fp.author_id
      LEFT JOIN votes v ON v.post_id = fp.id AND v.user_id = ?
      ORDER BY fp.upvote_count DESC, fp.created_at DESC
    `).all(req.session.user.id);
    return res.render('dashboard', { posts, error: 'Title is required.' });
  }

  const db = getDb();
  db.prepare(`
    INSERT INTO feedback_posts (title, description, author_id)
    VALUES (?, ?, ?)
  `).run(title.trim(), (description || '').trim(), req.session.user.id);

  res.redirect('/feedback');
});

// POST /feedback/:id/upvote — toggle vote
router.post('/:id/upvote', requireAuth, (req, res) => {
  const db = getDb();
  const postId = Number(req.params.id);
  const userId = req.session.user.id;

  // Verify post exists
  const post = db.prepare('SELECT id FROM feedback_posts WHERE id = ?').get(postId);
  if (!post) {
    return res.redirect('/feedback');
  }

  // Check existing vote
  const existingVote = db.prepare('SELECT 1 FROM votes WHERE user_id = ? AND post_id = ?').get(userId, postId);

  if (existingVote) {
    // Remove vote
    db.prepare('DELETE FROM votes WHERE user_id = ? AND post_id = ?').run(userId, postId);
    db.prepare('UPDATE feedback_posts SET upvote_count = upvote_count - 1 WHERE id = ?').run(postId);
  } else {
    // Add vote
    db.prepare('INSERT INTO votes (user_id, post_id) VALUES (?, ?)').run(userId, postId);
    db.prepare('UPDATE feedback_posts SET upvote_count = upvote_count + 1 WHERE id = ?').run(postId);
  }

  res.redirect('/feedback');
});

module.exports = router;