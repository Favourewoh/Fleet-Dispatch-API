const { pool } = require('../db');
const { withTransaction } = require('../db/transaction');
const { parsePositiveInt } = require('../utils/pagination');
const { VEHICLE_STATUSES } = require('./vehicles');

const MAINTENANCE_STATUSES = ['open', 'completed'];
const OPEN_MAINTENANCE_INDEX_NAME = 'uq_maintenance_records_one_open_per_vehicle';
const MAX_DESCRIPTION_LENGTH = 500;
const ALLOWED_OPEN_FIELDS = ['description', 'next_due_at'];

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

function parseOptionalDate(rawValue, fieldName) {
  if (rawValue === undefined || rawValue === null) {
    return null;
  }

  if (typeof rawValue !== 'string' || !rawValue.trim()) {
    throw createHttpError(`${fieldName} must be a valid date string`, 400, 'VALIDATION_ERROR');
  }

  const parsed = new Date(rawValue.trim());
  if (Number.isNaN(parsed.getTime())) {
    throw createHttpError(`${fieldName} must be a valid ISO date`, 400, 'VALIDATION_ERROR');
  }

  return parsed.toISOString();
}

function validateOpenMaintenanceInput(body = {}) {
  assertAllowedFields(body, ALLOWED_OPEN_FIELDS);

  if (typeof body.description !== 'string') {
    throw createHttpError('description is required and must be a string', 400, 'VALIDATION_ERROR');
  }

  const description = body.description.trim();
  if (!description) {
    throw createHttpError('description must not be empty', 400, 'VALIDATION_ERROR');
  }

  if (description.length > MAX_DESCRIPTION_LENGTH) {
    throw createHttpError(
      `description must be at most ${MAX_DESCRIPTION_LENGTH} characters`,
      400,
      'VALIDATION_ERROR'
    );
  }

  const nextDueAt = parseOptionalDate(body.next_due_at, 'next_due_at');

  return { description, nextDueAt };
}

async function openMaintenance(rawVehicleId, body = {}) {
  const vehicleId = parsePositiveInt(rawVehicleId, 'id');
  const { description, nextDueAt } = validateOpenMaintenanceInput(body);

  try {
    return await withTransaction(async (client) => {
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

      const currentStatus = vehicleResult.rows[0].status;

      // Note: The 'in_use' check stands in for "has an active assignment" until assignments exist;
      // dispatch and maintenance must keep vehicle status and active assignments in step.
      if (currentStatus === 'in_use' || currentStatus === 'maintenance') {
        throw createHttpError(
          `Cannot open maintenance when vehicle status is '${currentStatus}'`,
          409,
          'INVALID_VEHICLE_STATUS'
        );
      }

      const recordResult = await client.query(
        `INSERT INTO maintenance_records (
          vehicle_id,
          description,
          status,
          next_due_at
        ) VALUES ($1, $2, 'open', $3)
        RETURNING
          id,
          vehicle_id,
          description,
          cost,
          status,
          started_at,
          serviced_at,
          next_due_at`,
        [vehicleId, description, nextDueAt]
      );

      await client.query(
        `UPDATE vehicles
        SET status = 'maintenance', updated_at = NOW()
        WHERE id = $1`,
        [vehicleId]
      );

      return recordResult.rows[0];
    });
  } catch (err) {
    if (err && err.statusCode) {
      throw err;
    }

    if (err && err.code === '23505' && err.constraint === OPEN_MAINTENANCE_INDEX_NAME) {
      throw createHttpError(
        'Vehicle already has an open maintenance record',
        409,
        'OPEN_MAINTENANCE_EXISTS'
      );
    }

    throw createHttpError('Internal server error', 500, 'INTERNAL_SERVER_ERROR');
  }
}

module.exports = {
  MAINTENANCE_STATUSES,
  VEHICLE_STATUSES,
  openMaintenance,
};