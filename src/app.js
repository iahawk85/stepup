const express = require('express');
const session = require('express-session');
const layouts = require('express-ejs-layouts');
const path = require('path');

const authRoutes = require('./routes/auth');
const feedbackRoutes = require('./routes/feedback');
const adminRoutes = require('./routes/admin');
const proRoutes = require('./routes/pro');
const { getDb } = require('./db');

const app = express();

// View engine
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.use(layouts);
app.set('layout', 'layout');

// Body parser — URL-encoded for forms
app.use(express.urlencoded({ extended: true }));

// JSON parser for most routes (applied after Stripe webhook raw handler)
app.use('/stripe/webhook', express.raw({ type: 'application/json' }));

app.use(express.json());

// Session
app.use(session({
  secret: process.env.SESSION_SECRET || 'stepup-dev-secret-change-in-production',
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    secure: false,       // set true in production behind HTTPS
    maxAge: 7 * 24 * 60 * 60 * 1000, // 7 days
  },
}));

// Make current user available to all templates, and keep pro status fresh
app.use((req, res, next) => {
  res.locals.user = req.session.user || null;
  if (req.session.user) {
    // Refresh pro status from DB to catch webhook-driven changes (e.g.
    // subscription cancelled while the user's session is still active).
    const db = getDb();
    const fresh = db.prepare('SELECT pro FROM users WHERE id = ?').get(req.session.user.id);
    if (fresh) {
      req.session.user.pro = !!fresh.pro;
    }
  }
  next();
});

// Stripe webhook — raw body must be available for signature verification
app.post('/stripe/webhook', proRoutes.handleWebhook);

// Routes
app.use('/', authRoutes);
app.use('/feedback', feedbackRoutes);
app.use('/admin', adminRoutes);
app.use('/pro', proRoutes);

// Home
app.get('/', (req, res) => {
  if (req.session.user) {
    return res.redirect('/feedback');
  }
  res.render('index');
});

module.exports = app;