const { pool } = require('../db');
const { withTransaction } = require('../db/transaction');
const { generateTrackingNumber } = require('../utils/generateTrackingNumber');
const { parsePositiveInt, parsePagination } = require('../utils/pagination');

const MAX_SHORT_TEXT = 120;
const MAX_PHONE_LENGTH = 32;
const MAX_ADDRESS_LENGTH = 500;
const MAX_NOTE_LENGTH = 500;
const MAX_COLLISION_RETRIES = 3;

const SHIPMENT_STATUSES = [
  'pending',
  'assigned',
  'in_transit',
  'delivered',
  'failed',
  'cancelled',
  'returned',
];

const ALLOWED_STATUS_TRANSITIONS = {
  pending: ['assigned', 'cancelled'],
  assigned: ['in_transit', 'cancelled'],
  in_transit: ['delivered', 'failed'],
  delivered: ['returned'],
  failed: ['assigned', 'returned', 'cancelled'],
  cancelled: [],
  returned: [],
};

// Statuses this route does not directly transition to (handled by assignment/courier/other flows)
const UNHANDLED_ROUTE_STATUSES = new Set(['assigned', 'pending', 'delivered', 'failed']);

function createHttpError(message, statusCode, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) {
    err.code = code;
  }
  return err;
}

function parseFilterDate(rawValue, paramName, isEndOfDay = false) {
  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    throw createHttpError(`${paramName} must be a valid date`, 400, 'VALIDATION_ERROR');
  }

  const trimmed = rawValue.trim();
  const dateOnlyMatch = /^\d{4}-\d{2}-\d{2}$/.test(trimmed);
  const normalized = dateOnlyMatch
    ? `${trimmed}${isEndOfDay ? 'T23:59:59.999Z' : 'T00:00:00.000Z'}`
    : trimmed;

  const parsed = new Date(normalized);
  if (Number.isNaN(parsed.getTime())) {
    throw createHttpError(`${paramName} must be a valid ISO date`, 400, 'VALIDATION_ERROR');
  }

  return parsed.toISOString();
}

function validateShipmentInput(body = {}) {
  const textRules = [
    ['sender_name', MAX_SHORT_TEXT],
    ['receiver_name', MAX_SHORT_TEXT],
    ['receiver_phone', MAX_PHONE_LENGTH],
    ['pickup_address', MAX_ADDRESS_LENGTH],
    ['delivery_address', MAX_ADDRESS_LENGTH],
  ];

  const data = {};

  for (const [field, maxLength] of textRules) {
    const value = body[field];
    if (typeof value !== 'string') {
      throw createHttpError(`${field} must be a string`, 400, 'VALIDATION_ERROR');
    }
    const trimmed = value.trim();
    if (!trimmed) {
      throw createHttpError(`${field} must not be empty`, 400, 'VALIDATION_ERROR');
    }
    if (trimmed.length > maxLength) {
      throw createHttpError(
        `${field} must be at most ${maxLength} characters`,
        400,
        'VALIDATION_ERROR'
      );
    }
    data[field] = trimmed;
  }

  const weight = Number(body.weight_kg);
  if (
    body.weight_kg === null ||
    body.weight_kg === undefined ||
    body.weight_kg === '' ||
    !Number.isFinite(weight) ||
    weight <= 0
  ) {
    throw createHttpError('weight_kg must be a positive number', 400, 'VALIDATION_ERROR');
  }

  data.weight_kg = weight;
  return data;
}

function validateStatusTransitionInput(body = {}) {
  if (typeof body.status !== 'string' || !body.status.trim()) {
    throw createHttpError('status is required', 400, 'VALIDATION_ERROR');
  }

  const targetStatus = body.status.trim();

  if (!SHIPMENT_STATUSES.includes(targetStatus)) {
    throw createHttpError(
      `Invalid status. Allowed values: ${SHIPMENT_STATUSES.join(', ')}`,
      400,
      'VALIDATION_ERROR'
    );
  }

  let note = null;
  if (body.note !== undefined && body.note !== null) {
    if (typeof body.note !== 'string') {
      throw createHttpError('note must be a string', 400, 'VALIDATION_ERROR');
    }
    const trimmedNote = body.note.trim();
    if (trimmedNote.length > MAX_NOTE_LENGTH) {
      throw createHttpError(
        `note must be at most ${MAX_NOTE_LENGTH} characters`,
        400,
        'VALIDATION_ERROR'
      );
    }
    note = trimmedNote.length > 0 ? trimmedNote : null;
  }

  if (UNHANDLED_ROUTE_STATUSES.has(targetStatus)) {
    throw createHttpError(
      `Status '${targetStatus}' cannot be set directly via this endpoint`,
      409,
      'INVALID_STATUS_TRANSITION'
    );
  }

  return { targetStatus, note };
}

function isTrackingNumberCollision(err) {
  if (!err || err.code !== '23505') {
    return false;
  }
  if (err.constraint) {
    return err.constraint.includes('tracking_number');
  }
  if (err.detail) {
    return String(err.detail).includes('tracking_number');
  }
  return true;
}

async function createShipment(
  body,
  actorUserId,
  trackingGenerator = generateTrackingNumber
) {
  if (!actorUserId) {
    throw createHttpError('Authenticated user is required', 401, 'UNAUTHORIZED');
  }

  const input = validateShipmentInput(body);

  for (let attempt = 1; attempt <= MAX_COLLISION_RETRIES; attempt += 1) {
    const trackingNumber = trackingGenerator();

    try {
      return await withTransaction(async (client) => {
        const shipmentResult = await client.query(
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
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, 'pending', $8)
          RETURNING *`,
          [
            trackingNumber,
            input.sender_name,
            input.receiver_name,
            input.receiver_phone,
            input.pickup_address,
            input.delivery_address,
            input.weight_kg,
            actorUserId,
          ]
        );

        const shipment = shipmentResult.rows[0];

        await client.query(
          `INSERT INTO shipment_events (
            shipment_id,
            from_status,
            to_status,
            changed_by,
            note
          ) VALUES ($1, NULL, 'pending', $2, $3)`,
          [shipment.id, actorUserId, 'Shipment created']
        );

        return shipment;
      });
    } catch (err) {
      if (isTrackingNumberCollision(err)) {
        if (attempt < MAX_COLLISION_RETRIES) {
          continue;
        }
        throw createHttpError(
          'Failed to generate a unique tracking number after multiple attempts',
          500,
          'TRACKING_NUMBER_COLLISION'
        );
      }
      throw err;
    }
  }
}

async function getShipmentById(rawId) {
  const shipmentId = parsePositiveInt(rawId, 'id');

  const shipmentResult = await pool.query(
    `SELECT
      id,
      tracking_number,
      sender_name,
      receiver_name,
      receiver_phone,
      pickup_address,
      delivery_address,
      weight_kg,
      status,
      created_by,
      created_at,
      updated_at
    FROM shipments
    WHERE id = $1`,
    [shipmentId]
  );

  if (shipmentResult.rows.length === 0) {
    throw createHttpError('Shipment not found', 404, 'NOT_FOUND');
  }

  const eventsResult = await pool.query(
    `SELECT
      id,
      shipment_id,
      from_status,
      to_status,
      changed_by,
      note,
      created_at
    FROM shipment_events
    WHERE shipment_id = $1
    ORDER BY created_at ASC, id ASC`,
    [shipmentId]
  );

  return {
    ...shipmentResult.rows[0],
    events: eventsResult.rows,
  };
}

async function getShipmentEventsById(rawId) {
  const shipmentId = parsePositiveInt(rawId, 'id');

  const shipmentCheck = await pool.query(
    'SELECT id FROM shipments WHERE id = $1',
    [shipmentId]
  );

  if (shipmentCheck.rows.length === 0) {
    throw createHttpError('Shipment not found', 404, 'NOT_FOUND');
  }

  const eventsResult = await pool.query(
    `SELECT
      id,
      shipment_id,
      from_status,
      to_status,
      changed_by,
      note,
      created_at
    FROM shipment_events
    WHERE shipment_id = $1
    ORDER BY created_at ASC, id ASC`,
    [shipmentId]
  );

  return eventsResult.rows;
}

async function listShipments(query = {}) {
  const conditions = [];
  const params = [];

  if (query.status !== undefined) {
    if (typeof query.status !== 'string' || !SHIPMENT_STATUSES.includes(query.status.trim())) {
      throw createHttpError(
        `Invalid status. Allowed values: ${SHIPMENT_STATUSES.join(', ')}`,
        400,
        'VALIDATION_ERROR'
      );
    }
    params.push(query.status.trim());
    conditions.push(`status = $${params.length}`);
  }

  let fromIso = null;
  let toIso = null;

  if (query.from !== undefined) {
    fromIso = parseFilterDate(query.from, 'from', false);
    params.push(fromIso);
    conditions.push(`created_at >= $${params.length}`);
  }

  if (query.to !== undefined) {
    toIso = parseFilterDate(query.to, 'to', true);
    params.push(toIso);
    conditions.push(`created_at <= $${params.length}`);
  }

  if (fromIso && toIso && new Date(fromIso) > new Date(toIso)) {
    throw createHttpError('from date must not be after to date', 400, 'VALIDATION_ERROR');
  }

  const { page, limit, offset } = parsePagination(query);
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countResult = await pool.query(
    `SELECT COUNT(*)::int AS total
    FROM shipments
    ${whereClause}`,
    params
  );
  const total = countResult.rows[0].total;

  const listParams = [...params, limit, offset];
  const limitParamIndex = params.length + 1;
  const offsetParamIndex = params.length + 2;

  const itemsResult = await pool.query(
    `SELECT
      id,
      tracking_number,
      sender_name,
      receiver_name,
      receiver_phone,
      pickup_address,
      delivery_address,
      weight_kg,
      status,
      created_by,
      created_at,
      updated_at
    FROM shipments
    ${whereClause}
    ORDER BY created_at DESC, id DESC
    LIMIT $${limitParamIndex} OFFSET $${offsetParamIndex}`,
    listParams
  );

  return {
    items: itemsResult.rows,
    total,
    page,
    limit,
  };
}


const COURIER_ALLOWED_TARGET_STATUSES = ['picked_up', 'in_transit'];

async function transitionShipmentStatus(rawId, body, actorUserId, actorRole) {
  if (!actorUserId) {
    throw createHttpError('Authenticated user is required', 401, 'UNAUTHORIZED');
  }

  const shipmentId = parsePositiveInt(rawId, 'id');
  const { targetStatus, note } = validateStatusTransitionInput(body);

  if (actorRole === 'courier' && targetStatus === 'cancelled') {
    throw createHttpError(
      'Couriers are not allowed to cancel shipments',
      403,
      'FORBIDDEN_STATUS_TARGET'
    );
  }

  return withTransaction(async (client) => {
    // Dispatch lock order: 1. shipments -> 2. vehicles -> 3. users (courier)
    const lockedResult = await client.query(
      `SELECT
        id,
        tracking_number,
        sender_name,
        receiver_name,
        receiver_phone,
        pickup_address,
        delivery_address,
        weight_kg,
        status,
        created_by,
        created_at,
        updated_at
      FROM shipments
      WHERE id = $1
      FOR UPDATE`,
      [shipmentId]
    );

    if (lockedResult.rows.length === 0) {
      throw createHttpError('Shipment not found', 404, 'NOT_FOUND');
    }

    const currentShipment = lockedResult.rows[0];
    const currentStatus = currentShipment.status;

    if (actorRole === 'courier') {
      // Ownership check inside the same transaction & lock as the shipment status change
      const ownershipResult = await client.query(
        `SELECT id, courier_id, vehicle_id
        FROM assignments
        WHERE shipment_id = $1
          AND courier_id = $2
          AND completed_at IS NULL
        FOR UPDATE`,
        [shipmentId, actorUserId]
      );

      if (ownershipResult.rows.length === 0) {
        // Return 404 so couriers cannot discover shipment IDs they do not own
        throw createHttpError('Shipment not found', 404, 'NOT_FOUND');
      }

      if (!COURIER_ALLOWED_TARGET_STATUSES.includes(targetStatus)) {
        throw createHttpError(
          `Couriers cannot transition shipment to '${targetStatus}'`,
          409,
          'INVALID_STATUS_TRANSITION'
        );
      }
    }

    const allowedNext = ALLOWED_STATUS_TRANSITIONS[currentStatus] || [];

    if (!allowedNext.includes(targetStatus)) {
      throw createHttpError(
        `Cannot transition shipment from '${currentStatus}' to '${targetStatus}'`,
        409,
        'INVALID_STATUS_TRANSITION'
      );
    }

    let eventNote = note ?? `Status changed from ${currentStatus} to ${targetStatus}`;

    if (currentStatus === 'assigned' && targetStatus === 'cancelled') {
      const assignmentResult = await client.query(
        `SELECT id, shipment_id, courier_id, vehicle_id
        FROM assignments
        WHERE shipment_id = $1 AND completed_at IS NULL
        FOR UPDATE`,
        [shipmentId]
      );

      if (assignmentResult.rows.length === 0) {
        throw createHttpError(
          'Assigned shipment has no active assignment to close',
          409,
          'MISSING_ACTIVE_ASSIGNMENT'
        );
      }

      const activeAssignment = assignmentResult.rows[0];

      // Lock vehicle second, then courier third
      await client.query(
        `SELECT id, status
        FROM vehicles
        WHERE id = $1
        FOR UPDATE`,
        [activeAssignment.vehicle_id]
      );

      await client.query(
        `SELECT id
        FROM users
        WHERE id = $1
        FOR UPDATE`,
        [activeAssignment.courier_id]
      );

      await client.query(
        `UPDATE assignments
        SET completed_at = NOW()
        WHERE id = $1`,
        [activeAssignment.id]
      );

      await client.query(
        `UPDATE vehicles
        SET status = 'available', updated_at = NOW()
        WHERE id = $1`,
        [activeAssignment.vehicle_id]
      );

      const dispatchSummary = `Closed assignment #${activeAssignment.id} (courier #${activeAssignment.courier_id}, vehicle #${activeAssignment.vehicle_id}; vehicle set to available)`;
      eventNote = note ? `${note} (${dispatchSummary})` : dispatchSummary;
    }

    const updatedResult = await client.query(
      `UPDATE shipments
      SET status = $1, updated_at = NOW()
      WHERE id = $2
      RETURNING *`,
      [targetStatus, shipmentId]
    );

    await client.query(
      `INSERT INTO shipment_events (
        shipment_id,
        from_status,
        to_status,
        changed_by,
        note
      ) VALUES ($1, $2, $3, $4, $5)`,
      [
        shipmentId,
        currentStatus,
        targetStatus,
        actorUserId,
        eventNote,
      ]
    );

    return updatedResult.rows[0];
  });
}

module.exports = {
  ALLOWED_STATUS_TRANSITIONS,
  SHIPMENT_STATUSES,
  createShipment,
  getShipmentById,
  getShipmentEventsById,
  listShipments,
  transitionShipmentStatus,
  validateShipmentInput,
};