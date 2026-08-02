const express = require('express');
const bcrypt = require('bcrypt');
const { getDb } = require('../db');

const router = express.Router();

const SALT_ROUNDS = 10;

// GET /signup
router.get('/signup', (req, res) => {
  if (req.session.user) return res.redirect('/feedback');
  res.render('signup', { error: null });
});

// POST /signup
router.post('/signup', (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.render('signup', { error: 'Email and password are required.' });
  }
  if (password.length < 6) {
    return res.render('signup', { error: 'Password must be at least 6 characters.' });
  }

  const db = getDb();

  // Check duplicate email
  const existing = db.prepare('SELECT id FROM users WHERE email = ?').get(email);
  if (existing) {
    return res.render('signup', { error: 'An account with this email already exists.' });
  }

  const passwordHash = bcrypt.hashSync(password, SALT_ROUNDS);
  const result = db.prepare('INSERT INTO users (email, password_hash) VALUES (?, ?)').run(email, passwordHash);

  const user = db.prepare('SELECT id, email, role, pro FROM users WHERE id = ?').get(result.lastInsertRowid);

  // Auto-login after signup
  req.session.user = { id: user.id, email: user.email, role: user.role, pro: !!user.pro };
  req.session.save((err) => {
    if (err) {
      console.error('Session save error:', err);
      return res.render('signup', { error: 'Something went wrong. Please try logging in.' });
    }
    res.redirect('/feedback');
  });
});

// GET /login
router.get('/login', (req, res) => {
  if (req.session.user) return res.redirect('/feedback');
  res.render('login', { error: null });
});

// POST /login
router.post('/login', (req, res) => {
  const { email, password } = req.body;

  if (!email || !password) {
    return res.render('login', { error: 'Email and password are required.' });
  }

  const db = getDb();
  const user = db.prepare('SELECT id, email, role, pro, password_hash FROM users WHERE email = ?').get(email);

  if (!user || !bcrypt.compareSync(password, user.password_hash)) {
    return res.render('login', { error: 'Invalid email or password.' });
  }

  req.session.user = { id: user.id, email: user.email, role: user.role, pro: !!user.pro };
  req.session.save((err) => {
    if (err) {
      console.error('Session save error:', err);
      return res.render('login', { error: 'Something went wrong. Please try again.' });
    }
    res.redirect('/feedback');
  });
});

// POST /logout
router.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.redirect('/');
  });
});

module.exports = router;