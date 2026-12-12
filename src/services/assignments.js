const { withTransaction } = require('../db/transaction');
const { parsePositiveInt } = require('../utils/pagination');

const ALLOWED_ASSIGN_FIELDS = ['courier_id', 'vehicle_id'];
const ASSIGNABLE_SHIPMENT_STATUSES = ['pending', 'failed'];
const ACTIVE_ASSIGNMENT_INDEXES = [
  'uq_assignments_active_courier',
  'uq_assignments_active_vehicle',
  'uq_assignments_active_shipment',
];

// Dispatch lock order (always in this exact order):
// 1. shipments -> 2. vehicles -> 3. users (courier)
// Maintenance routes lock vehicles first and never lock shipments.

function createHttpError(message, statusCode, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) {
    err.code = code;
  }
  return err;
}

function assertAllowedFields(body, allowedFields) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw createHttpError('Request body must be a JSON object', 400, 'VALIDATION_ERROR');
  }

  const unknownKeys = Object.keys(body).filter((key) => !allowedFields.includes(key));
  if (unknownKeys.length > 0) {
    throw createHttpError(
      `Unsupported field(s): ${unknownKeys.join(', ')}`,
      400,
      'VALIDATION_ERROR'
    );
  }
}

function validateAssignBody(body = {}) {
  assertAllowedFields(body, ALLOWED_ASSIGN_FIELDS);

  const courierId = parsePositiveInt(body.courier_id, 'courier_id');
  const vehicleId = parsePositiveInt(body.vehicle_id, 'vehicle_id');

  return { courierId, vehicleId };
}

async function assignShipment(rawShipmentId, body = {}, actor = {}) {
  const shipmentId = parsePositiveInt(rawShipmentId, 'id');
  const { courierId, vehicleId } = validateAssignBody(body);

  try {
    return await withTransaction(async (client) => {
      // 1. Lock shipment first
      const shipmentResult = await client.query(
        `SELECT id, status
        FROM shipments
        WHERE id = $1
        FOR UPDATE`,
        [shipmentId]
      );

      if (shipmentResult.rows.length === 0) {
        throw createHttpError('Shipment not found', 404, 'NOT_FOUND');
      }

      const shipment = shipmentResult.rows[0];
      if (!ASSIGNABLE_SHIPMENT_STATUSES.includes(shipment.status)) {
        throw createHttpError(
          `Cannot assign shipment when status is '${shipment.status}'`,
          409,
          'INVALID_SHIPMENT_STATUS'
        );
      }

      // 2. Lock vehicle second
      const vehicleResult = await client.query(
        `SELECT id, status
        FROM vehicles
        WHERE id = $1
        FOR UPDATE`,
        [vehicleId]
      );

      if (vehicleResult.rows.length === 0) {
        throw createHttpError('Vehicle not found', 404, 'NOT_FOUND');
      }

      const vehicle = vehicleResult.rows[0];
      if (vehicle.status !== 'available') {
        throw createHttpError(
          `Cannot assign vehicle when status is '${vehicle.status}'`,
          409,
          'INVALID_VEHICLE_STATUS'
        );
      }

      // 3. Lock courier third
      const courierResult = await client.query(
        `SELECT id, role, is_active
        FROM users
        WHERE id = $1
        FOR UPDATE`,
        [courierId]
      );

      if (courierResult.rows.length === 0) {
        throw createHttpError('Courier not found', 404, 'NOT_FOUND');
      }

      const courier = courierResult.rows[0];
      if (courier.role !== 'courier' || courier.is_active === false) {
        throw createHttpError(
          'Target user must be an active courier',
          409,
          'INVALID_COURIER'
        );
      }

      // 4. Create active assignment and update vehicle + shipment statuses
      const assignmentResult = await client.query(
        `INSERT INTO assignments (
          shipment_id,
          courier_id,
          vehicle_id,
          assigned_at,
          completed_at
        ) VALUES ($1, $2, $3, NOW(), NULL)
        RETURNING
          id,
          shipment_id,
          courier_id,
          vehicle_id,
          assigned_at,
          completed_at`,
        [shipmentId, courierId, vehicleId]
      );

      await client.query(
        `UPDATE vehicles
        SET status = 'in_use', updated_at = NOW()
        WHERE id = $1`,
        [vehicleId]
      );

      await client.query(
        `UPDATE shipments
        SET status = 'assigned', updated_at = NOW()
        WHERE id = $1`,
        [shipmentId]
      );

      const note = `Assigned courier #${courierId} and vehicle #${vehicleId} to shipment #${shipmentId}`;
      await client.query(
        `INSERT INTO shipment_events (
          shipment_id,
          from_status,
          to_status,
          changed_by,
          note
        ) VALUES ($1, $2, 'assigned', $3, $4)`,
        [shipmentId, shipment.status, actor.id || null, note]
      );

      return assignmentResult.rows[0];
    });
  } catch (err) {
    if (err && err.statusCode) {
      throw err;
    }

    if (
      err &&
      err.code === '23505' &&
      ACTIVE_ASSIGNMENT_INDEXES.includes(err.constraint)
    ) {
      throw createHttpError(
        'Shipment, courier, or vehicle already has an active assignment',
        409,
        'ACTIVE_ASSIGNMENT_CONFLICT'
      );
    }

    throw createHttpError('Internal server error', 500, 'INTERNAL_SERVER_ERROR');
  }
}

async function unassignShipment(rawShipmentId, body = {}, actor = {}) {
  const shipmentId = parsePositiveInt(rawShipmentId, 'id');
  assertAllowedFields(body, []);

  try {
    return await withTransaction(async (client) => {
      // Dispatch lock order: 1. shipments -> 2. vehicles -> 3. users (courier)
      const shipmentResult = await client.query(
        `SELECT id, status
        FROM shipments
        WHERE id = $1
        FOR UPDATE`,
        [shipmentId]
      );

      if (shipmentResult.rows.length === 0) {
        throw createHttpError('Shipment not found', 404, 'NOT_FOUND');
      }

      const shipment = shipmentResult.rows[0];
      if (shipment.status !== 'assigned') {
        throw createHttpError(
          `Cannot unassign shipment when status is '${shipment.status}'`,
          409,
          'INVALID_SHIPMENT_STATUS'
        );
      }

      const activeAssignmentResult = await client.query(
        `SELECT id, shipment_id, courier_id, vehicle_id, assigned_at, completed_at
        FROM assignments
        WHERE shipment_id = $1 AND completed_at IS NULL
        FOR UPDATE`,
        [shipmentId]
      );

      if (activeAssignmentResult.rows.length === 0) {
        throw createHttpError(
          'No active assignment found for this shipment',
          409,
          'NO_ACTIVE_ASSIGNMENT'
        );
      }

      const activeAssignment = activeAssignmentResult.rows[0];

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

      const closedAssignmentResult = await client.query(
        `UPDATE assignments
        SET completed_at = NOW()
        WHERE id = $1
        RETURNING
          id,
          shipment_id,
          courier_id,
          vehicle_id,
          assigned_at,
          completed_at`,
        [activeAssignment.id]
      );

      await client.query(
        `UPDATE vehicles
        SET status = 'available', updated_at = NOW()
        WHERE id = $1`,
        [activeAssignment.vehicle_id]
      );

      await client.query(
        `UPDATE shipments
        SET status = 'pending', updated_at = NOW()
        WHERE id = $1`,
        [shipmentId]
      );

      const note = `Unassigned courier #${activeAssignment.courier_id} and vehicle #${activeAssignment.vehicle_id} from shipment #${shipmentId}`;
      await client.query(
        `INSERT INTO shipment_events (
          shipment_id,
          from_status,
          to_status,
          changed_by,
          note
        ) VALUES ($1, 'assigned', 'pending', $2, $3)`,
        [shipmentId, actor.id || null, note]
      );

      return closedAssignmentResult.rows[0];
    });
  } catch (err) {
    if (err && err.statusCode) {
      throw err;
    }

    throw createHttpError('Internal server error', 500, 'INTERNAL_SERVER_ERROR');
  }
}

module.exports = {
  ASSIGNABLE_SHIPMENT_STATUSES,
  assignShipment,
  unassignShipment
};