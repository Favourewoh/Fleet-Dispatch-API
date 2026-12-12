// test/helpers.js
require('dotenv').config();
const bcrypt = require('bcrypt');
const request = require('supertest');
const { assertTestDatabaseUrl } = require('./guard');

assertTestDatabaseUrl(process.env.TEST_DATABASE_URL);
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;

const app = require('../src/app.js');
const pool = require('../src/db/index.js');

const DEFAULT_TEST_PASSWORD = 'TestPassword123!';

let uniqueCounter = 0;

function nextId() {
  uniqueCounter += 1;
  return `${Date.now()}-${uniqueCounter}-${Math.floor(Math.random() * 100000)}`;
}

async function resetDatabase() {
  await pool.query(`
    TRUNCATE TABLE
      shipment_events,
      assignments,
      maintenance_records,
      shipments,
      vehicles,
      users
    RESTART IDENTITY CASCADE
  `);
}

async function createUserAndLogin({
  name = 'Test User',
  email,
  role = 'dispatcher',
  isActive = true,
  password = DEFAULT_TEST_PASSWORD,
} = {}) {
  const resolvedEmail =
    typeof email === 'string' && email.trim().length > 0
      ? email.trim()
      : `user-${nextId()}@example.test`;
  const passwordHash = await bcrypt.hash(password, 10);

  const insertResult = await pool.query(
    `INSERT INTO users (name, email, password_hash, role, is_active)
     VALUES ($1, LOWER($2), $3, $4, $5)
     RETURNING id, name, email, role, is_active`,
    [name, resolvedEmail, passwordHash, role, isActive]
  );

  const user = insertResult.rows[0];
  const loginRes = await request(app)
    .post('/api/v1/auth/login')
    .send({ email: user.email, password });

  const token = loginRes.body?.token || loginRes.body?.data?.token;
  if (loginRes.status !== 200 || !token) {
    throw new Error(
      `Failed to log in test user ${user.email}: status=${loginRes.status}, body=${JSON.stringify(loginRes.body)}`
    );
  }

  return { user, token };
}

async function createCourier({
  email,
  name = 'Test Courier',
  isActive = true,
  password = DEFAULT_TEST_PASSWORD,
} = {}) {
  const resolvedEmail =
    typeof email === 'string' && email.trim().length > 0
      ? email.trim()
      : `courier-${nextId()}@example.test`;

  return createUserAndLogin({
    name,
    email: resolvedEmail,
    role: 'courier',
    isActive,
    password,
  });
}

async function createVehicle({
  plateNumber,
  type = 'van',
  status = 'available',
} = {}) {
  const resolvedPlate =
    typeof plateNumber === 'string' && plateNumber.trim().length > 0
      ? plateNumber.trim()
      : `TST-${nextId()}`;

  const result = await pool.query(
    `INSERT INTO vehicles (plate_number, type, status)
     VALUES (UPPER(BTRIM($1)), $2, $3)
     RETURNING *`,
    [resolvedPlate, type, status]
  );
  return result.rows[0];
}

async function createShipment({
  createdBy,
  status = 'pending',
  trackingNumber,
  senderName = 'Test Sender',
  receiverName = 'Test Receiver',
  receiverPhone = '08000000000',
  pickupAddress = '1 Test Pickup Ave',
  deliveryAddress = '2 Test Delivery Rd',
  weightKg = 5,
} = {}) {
  let creatorId = createdBy;

  if (!creatorId) {
    const fallbackCreator = await createUserAndLogin({ role: 'dispatcher' });
    creatorId = fallbackCreator.user.id;
  }

  const tracking =
    typeof trackingNumber === 'string' && trackingNumber.trim().length > 0
      ? trackingNumber.trim()
      : `TRK-${nextId()}`;

  const result = await pool.query(
    `INSERT INTO shipments (
      tracking_number,
      sender_name,
      receiver_name,
      receiver_phone,
      pickup_address,
      delivery_address,
      weight_kg,
      status,
      created_by
    ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
    RETURNING *`,
    [
      tracking,
      senderName,
      receiverName,
      receiverPhone,
      pickupAddress,
      deliveryAddress,
      weightKg,
      status,
      creatorId,
    ]
  );
  return result.rows[0];
}

async function closePool() {
  if (typeof pool.end === 'function') {
    await pool.end();
  } else if (pool.pool && typeof pool.pool.end === 'function') {
    await pool.pool.end();
  }
}

module.exports = {
  app,
  pool,
  resetDatabase,
  createUserAndLogin,
  createCourier,
  createVehicle,
  createShipment,
  closePool,
};