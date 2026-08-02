const express = require('express');
const { getDb } = require('../db');

const router = express.Router();

// Stripe price ID for the Pro monthly subscription ($5)
const STRIPE_PRICE_ID = process.env.STRIPE_PRICE_ID;
const DOMAIN = process.env.DOMAIN || 'http://localhost:3000';

// Auth middleware
function requireAuth(req, res, next) {
  if (!req.session.user) return res.redirect('/login');
  next();
}

// GET /pro — pricing / manage page
router.get('/', requireAuth, (req, res) => {
  if (!STRIPE_PRICE_ID) {
    return res.render('pro', {
      user: req.session.user,
      error: 'Pro subscriptions are not configured yet. Set STRIPE_PRICE_ID in .env.',
    });
  }
  res.render('pro', {
    user: req.session.user,
    error: null,
  });
});

// POST /pro/create-checkout-session — create a Stripe Checkout Session
router.post('/create-checkout-session', requireAuth, async (req, res) => {
  const stripe = getStripe();
  if (!stripe || !STRIPE_PRICE_ID) {
    return res.render('pro', {
      user: req.session.user,
      error: 'Stripe is not configured. Set STRIPE_SECRET_KEY and STRIPE_PRICE_ID in your .env file.',
    });
  }

  try {
    const db = getDb();
    const user = db.prepare('SELECT stripe_customer_id FROM users WHERE id = ?').get(req.session.user.id);

    let customerId = user && user.stripe_customer_id;

    // Create a customer if one doesn't exist yet
    if (!customerId) {
      const customer = await stripe.customers.create({
        email: req.session.user.email,
        metadata: { user_id: String(req.session.user.id) },
      });
      customerId = customer.id;
      db.prepare('UPDATE users SET stripe_customer_id = ? WHERE id = ?').run(customerId, req.session.user.id);
    }

    const session = await stripe.checkout.sessions.create({
      customer: customerId,
      mode: 'subscription',
      line_items: [{ price: STRIPE_PRICE_ID, quantity: 1 }],
      success_url: `${DOMAIN}/pro/success?session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${DOMAIN}/pro/cancel`,
    });

    res.redirect(303, session.url);
  } catch (err) {
    console.error('Stripe checkout error:', err);
    res.render('pro', {
      user: req.session.user,
      error: 'Failed to create checkout session. Please try again.',
    });
  }
});

// GET /pro/portal — redirect to Stripe Customer Portal (manage subscription)
router.get('/portal', requireAuth, async (req, res) => {
  const stripe = getStripe();
  if (!stripe) {
    return res.redirect('/pro');
  }

  try {
    const db = getDb();
    const user = db.prepare('SELECT stripe_customer_id FROM users WHERE id = ?').get(req.session.user.id);

    if (!user || !user.stripe_customer_id) {
      return res.redirect('/pro');
    }

    const session = await stripe.billingPortal.sessions.create({
      customer: user.stripe_customer_id,
      return_url: `${DOMAIN}/pro`,
    });

    res.redirect(303, session.url);
  } catch (err) {
    console.error('Stripe portal error:', err);
    res.redirect('/pro');
  }
});

// GET /pro/success — payment success page
router.get('/success', requireAuth, (req, res) => {
  const { session_id } = req.query;
  if (session_id) {
    const stripe = getStripe();
    if (stripe) {
      stripe.checkout.sessions.retrieve(session_id)
        .then((session) => {
          if (session.payment_status === 'paid' || session.payment_status === 'no_payment_required') {
            const db = getDb();
            const user = db.prepare('SELECT pro FROM users WHERE id = ?').get(req.session.user.id);
            if (user && !user.pro) {
              db.prepare('UPDATE users SET pro = 1, stripe_subscription_id = ? WHERE id = ?')
                .run(session.subscription, req.session.user.id);
              req.session.user.pro = true;
              req.session.save(() => {});
            }
          }
        })
        .catch((err) => {
          console.error('Error verifying session:', err);
        });
    }
  }

  res.render('success', { error: null });
});

// GET /pro/cancel — payment cancelled page
router.get('/cancel', requireAuth, (req, res) => {
  res.render('cancel');
});

/** Stripe webhook handler — exported separately for mounting at /stripe/webhook */
function handleWebhook(req, res) {
  const stripe = getStripe();
  if (!stripe) {
    return res.status(500).send('Stripe not configured');
  }

  let event;
  const sig = req.headers['stripe-signature'];
  const endpointSecret = process.env.STRIPE_WEBHOOK_SECRET;

  try {
    if (endpointSecret) {
      event = stripe.webhooks.constructEvent(req.body, sig, endpointSecret);
    } else {
      // No webhook secret — parse raw body directly (for local testing)
      event = JSON.parse(req.body.toString());
    }
  } catch (err) {
    console.error('Webhook signature verification failed:', err.message);
    return res.status(400).send(`Webhook Error: ${err.message}`);
  }

  const db = getDb();

  switch (event.type) {
    case 'checkout.session.completed': {
      const session = event.data.object;
      if (session.mode === 'subscription' && session.payment_status === 'paid') {
        const customerId = session.customer;
        const subscriptionId = session.subscription;
        db.prepare('UPDATE users SET pro = 1, stripe_subscription_id = ? WHERE stripe_customer_id = ?')
          .run(subscriptionId, customerId);

        const user = db.prepare('SELECT id, email, role, pro FROM users WHERE stripe_customer_id = ?').get(customerId);
        if (user) {
          console.log(`User ${user.id} (${user.email}) upgraded to Pro`);
        }
      }
      break;
    }
    case 'customer.subscription.deleted':
    case 'customer.subscription.updated': {
      const subscription = event.data.object;
      const status = subscription.status;
      const isActive = status === 'active' || status === 'trialing';
      const customerId = subscription.customer;

      db.prepare('UPDATE users SET pro = ?, stripe_subscription_id = ? WHERE stripe_customer_id = ?')
        .run(isActive ? 1 : 0, isActive ? subscription.id : null, customerId);
      break;
    }
    default:
      console.log(`Unhandled event type: ${event.type}`);
  }

  res.json({ received: true });
}

/** Lazily initialise the Stripe client */
let _stripe;
function getStripe() {
  if (!_stripe) {
    const secretKey = process.env.STRIPE_SECRET_KEY;
    if (!secretKey) return null;
    _stripe = require('stripe')(secretKey);
  }
  return _stripe;
}

module.exports = router;
module.exports.handleWebhook = handleWebhook;