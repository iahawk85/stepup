const express = require('express');
const { getDb } = require('../db');
const { requireAuth, requireAdmin } = require('../middleware');

const router = express.Router();

// Free-tier limit: max 3 posts per calendar month
const FREE_TIER_POST_LIMIT = 3;

/**
 * Returns the number of posts the current user has created this calendar month.
 */
function postsThisMonth(db, userId) {
  const row = db.prepare(`
    SELECT COUNT(*) AS count FROM feedback_posts
    WHERE author_id = ? AND strftime('%Y-%m', created_at) = strftime('%Y-%m', 'now')
  `).get(userId);
  return row.count;
}

// GET /feedback — list all posts (sortable)
router.get('/', requireAuth, (req, res) => {
  const db = getDb();
  const sort = req.query.sort || 'votes';
  const userId = req.session.user.id;

  let orderClause;
  if (sort === 'newest') {
    orderClause = 'ORDER BY fp.created_at DESC';
  } else {
    orderClause = 'ORDER BY fp.upvote_count DESC, fp.created_at DESC';
  }

  const posts = db.prepare(`
    SELECT fp.*, u.email AS author_email, u.pro AS author_pro,
           CASE WHEN v.user_id IS NOT NULL THEN 1 ELSE 0 END AS user_voted
    FROM feedback_posts fp
    JOIN users u ON u.id = fp.author_id
    LEFT JOIN votes v ON v.post_id = fp.id AND v.user_id = ?
    ${orderClause}
  `).all(userId);

  const remaining = FREE_TIER_POST_LIMIT - postsThisMonth(db, userId);

  res.render('dashboard', {
    posts,
    error: null,
    sort,
    user: req.session.user,
    remaining,
    freeTierLimit: FREE_TIER_POST_LIMIT,
  });
});

// POST /feedback — create a new post
router.post('/', requireAuth, (req, res) => {
  const { title, description } = req.body;

  if (!title || !title.trim()) {
    const db = getDb();
    const posts = db.prepare(`
      SELECT fp.*, u.email AS author_email, u.pro AS author_pro,
             CASE WHEN v.user_id IS NOT NULL THEN 1 ELSE 0 END AS user_voted
      FROM feedback_posts fp
      JOIN users u ON u.id = fp.author_id
      LEFT JOIN votes v ON v.post_id = fp.id AND v.user_id = ?
      ORDER BY fp.upvote_count DESC, fp.created_at DESC
    `).all(req.session.user.id);
    return res.render('dashboard', { posts, error: 'Title is required.', sort: req.query.sort || 'votes', user: req.session.user });
  }

  if (title.trim().length > 200) {
    const db = getDb();
    const posts = db.prepare(`
      SELECT fp.*, u.email AS author_email, u.pro AS author_pro,
             CASE WHEN v.user_id IS NOT NULL THEN 1 ELSE 0 END AS user_voted
      FROM feedback_posts fp
      JOIN users u ON u.id = fp.author_id
      LEFT JOIN votes v ON v.post_id = fp.id AND v.user_id = ?
      ORDER BY fp.upvote_count DESC, fp.created_at DESC
    `).all(req.session.user.id);
    return res.render('dashboard', { posts, error: 'Title must be at most 200 characters.', sort: req.query.sort || 'votes', user: req.session.user });
  }

  if ((description || '').trim().length > 2000) {
    const db = getDb();
    const posts = db.prepare(`
      SELECT fp.*, u.email AS author_email, u.pro AS author_pro,
             CASE WHEN v.user_id IS NOT NULL THEN 1 ELSE 0 END AS user_voted
      FROM feedback_posts fp
      JOIN users u ON u.id = fp.author_id
      LEFT JOIN votes v ON v.post_id = fp.id AND v.user_id = ?
      ORDER BY fp.upvote_count DESC, fp.created_at DESC
    `).all(req.session.user.id);
    return res.render('dashboard', { posts, error: 'Description must be at most 2000 characters.', sort: req.query.sort || 'votes', user: req.session.user });
  }

  const db = getDb();
  const userId = req.session.user.id;

  // Enforce free-tier posting limit — Pro users skip this check
  if (!req.session.user.pro) {
    const count = postsThisMonth(db, userId);
    if (count >= FREE_TIER_POST_LIMIT) {
      const posts = db.prepare(`
        SELECT fp.*, u.email AS author_email, u.pro AS author_pro,
               CASE WHEN v.user_id IS NOT NULL THEN 1 ELSE 0 END AS user_voted
        FROM feedback_posts fp
        JOIN users u ON u.id = fp.author_id
        LEFT JOIN votes v ON v.post_id = fp.id AND v.user_id = ?
        ORDER BY fp.upvote_count DESC, fp.created_at DESC
      `).all(userId);
      return res.render('dashboard', {
        posts,
        error: `You've reached the free-tier limit of ${FREE_TIER_POST_LIMIT} posts this month. Upgrade to Pro for unlimited posting!`,
        sort: req.query.sort || 'votes',
        user: req.session.user,
      });
    }
  }

  db.prepare(`
    INSERT INTO feedback_posts (title, description, author_id)
    VALUES (?, ?, ?)
  `).run(title.trim(), (description || '').trim(), userId);

  res.redirect('/feedback');
});

// GET /feedback/:id — post detail with comments
router.get('/:id', requireAuth, (req, res) => {
  const db = getDb();
  const postId = Number(req.params.id);
  const userId = req.session.user.id;

  const post = db.prepare(`
    SELECT fp.*, u.email AS author_email, u.pro AS author_pro,
           CASE WHEN v.user_id IS NOT NULL THEN 1 ELSE 0 END AS user_voted
    FROM feedback_posts fp
    JOIN users u ON u.id = fp.author_id
    LEFT JOIN votes v ON v.post_id = fp.id AND v.user_id = ?
    WHERE fp.id = ?
  `).get(userId, postId);

  if (!post) {
    return res.redirect('/feedback');
  }

  const comments = db.prepare(`
    SELECT c.*, u.email AS author_email
    FROM comments c
    JOIN users u ON u.id = c.author_id
    WHERE c.post_id = ?
    ORDER BY c.created_at ASC
  `).all(postId);

  res.render('post', { post, comments, error: null });
});

// POST /feedback/:id/comments — add a comment
router.post('/:id/comments', requireAuth, (req, res) => {
  const db = getDb();
  const postId = Number(req.params.id);
  const { body } = req.body;

  const post = db.prepare('SELECT id FROM feedback_posts WHERE id = ?').get(postId);
  if (!post) {
    return res.redirect('/feedback');
  }

  if (!body || !body.trim()) {
    // Re-render with error
    const userId = req.session.user.id;
    const post = db.prepare(`
      SELECT fp.*, u.email AS author_email, u.pro AS author_pro,
             CASE WHEN v.user_id IS NOT NULL THEN 1 ELSE 0 END AS user_voted
      FROM feedback_posts fp
      JOIN users u ON u.id = fp.author_id
      LEFT JOIN votes v ON v.post_id = fp.id AND v.user_id = ?
      WHERE fp.id = ?
    `).get(userId, postId);

    const comments = db.prepare(`
      SELECT c.*, u.email AS author_email
      FROM comments c
      JOIN users u ON u.id = c.author_id
      WHERE c.post_id = ?
      ORDER BY c.created_at ASC
    `).all(postId);

    return res.render('post', { post, comments, error: 'Comment cannot be empty.' });
  }

  db.prepare('INSERT INTO comments (post_id, author_id, body) VALUES (?, ?, ?)')
    .run(postId, req.session.user.id, body.trim());

  res.redirect(`/feedback/${postId}`);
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

  // Redirect back to referrer or listing
  const referer = req.get('Referer') || '/feedback';
  res.redirect(referer);
});

// POST /feedback/:id/status — admin-only status update
router.post('/:id/status', requireAdmin, (req, res) => {
  const db = getDb();
  const postId = Number(req.params.id);
  const { status } = req.body;

  const validStatuses = ['open', 'planned', 'in-progress', 'done'];
  if (!validStatuses.includes(status)) {
    return res.redirect(req.get('Referer') || '/feedback');
  }

  const result = db.prepare('UPDATE feedback_posts SET status = ? WHERE id = ?').run(status, postId);
  if (result.changes === 0) {
    return res.redirect('/feedback');
  }

  res.redirect(req.get('Referer') || '/feedback');
});

module.exports = router;