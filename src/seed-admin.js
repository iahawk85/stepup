/**
 * Seed script — promote the first user to admin, or create one.
 *
 * Usage: node src/seed-admin.js <email>
 *
 * Promotes the user with the given email to admin role.
 * If the user doesn't exist, this script prints a message and exits.
 */

const path = require('path');
// Point to the project root's db
process.env.DB_PATH = path.join(__dirname, '..', 'stepup.db');

const { getDb } = require('./db');

const email = process.argv[2];

if (!email) {
  console.error('Usage: node src/seed-admin.js <email>');
  process.exit(1);
}

const db = getDb();
const result = db.prepare('UPDATE users SET role = ? WHERE email = ?').run('admin', email);

if (result.changes === 0) {
  console.log(`No user found with email "${email}". Create an account first via signup, then run this script again.`);
} else {
  console.log(`User "${email}" promoted to admin.`);
}