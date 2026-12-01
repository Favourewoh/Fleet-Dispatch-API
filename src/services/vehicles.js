const { pool } = require('../db');
const { parsePositiveInt, parsePagination } = require('../utils/pagination');

// Must match the CHECK constraints in the vehicles migration.
const VEHICLE_TYPES = ['bike', 'motorcycle', 'van'];
const VEHICLE_STATUSES = ['available', 'in_use', 'maintenance'];

const PLATE_INDEX_NAME = 'uq_vehicles_plate_number_upper';
const MAX_PLATE_LENGTH = 32;
const ALLOWED_CREATE_FIELDS = ['plate_number', 'type'];
const ALLOWED_PATCH_FIELDS = ['plate_number', 'type'];

function createHttpError(message, statusCode, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) {
    err.code = code;
  }
  return err;
}

function normalizePlateNumber(rawPlate) {
  if (typeof rawPlate !== 'string') {
    throw createHttpError('plate_number must be a string', 400, 'VALIDATION_ERROR');
  }

  const normalized = rawPlate.trim().toUpperCase();
  if (!normalized) {
    throw createHttpError('plate_number must not be empty', 400, 'VALIDATION_ERROR');
  }
  if (normalized.length > MAX_PLATE_LENGTH) {
    throw createHttpError(
      `plate_number must be at most ${MAX_PLATE_LENGTH} characters`,
      400,
      'VALIDATION_ERROR'
    );
  }

  return normalized;
}

function validateVehicleType(rawType) {
  if (typeof rawType !== 'string' || !rawType.trim()) {
    throw createHttpError('type is required', 400, 'VALIDATION_ERROR');
  }

  const normalizedType = rawType.trim();
  if (!VEHICLE_TYPES.includes(normalizedType)) {
    throw createHttpError(
      `Invalid vehicle type. Allowed values: ${VEHICLE_TYPES.join(', ')}`,
      400,
      'VALIDATION_ERROR'
    );
  }

  return normalizedType;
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

function mapPlateConflictError(err) {
  if (err && err.code === '23505' && err.constraint === PLATE_INDEX_NAME) {
    return createHttpError(
      'A vehicle with this plate_number already exists',
      409,
      'DUPLICATE_PLATE_NUMBER'
    );
  }

  return createHttpError('Internal server error', 500, 'INTERNAL_SERVER_ERROR');
}

async function createVehicle(body = {}) {
  assertAllowedFields(body, ALLOWED_CREATE_FIELDS);

  const plateNumber = normalizePlateNumber(body.plate_number);
  const type = validateVehicleType(body.type);

  try {
    const result = await pool.query(
      `INSERT INTO vehicles (plate_number, type)
      VALUES ($1, $2)
      RETURNING
        id,
        plate_number,
        type,
        status,
        created_at,
        updated_at`,
      [plateNumber, type]
    );

    return result.rows[0];
  } catch (err) {
    throw mapPlateConflictError(err);
  }
}

async function listVehicles(query = {}) {
  const conditions = [];
  const params = [];

  if (query.status !== undefined) {
    if (typeof query.status !== 'string' || !VEHICLE_STATUSES.includes(query.status.trim())) {
      throw createHttpError(
        `Invalid status. Allowed values: ${VEHICLE_STATUSES.join(', ')}`,
        400,
        'VALIDATION_ERROR'
      );
    }
    params.push(query.status.trim());
    conditions.push(`status = $${params.length}`);
  }

  if (query.type !== undefined) {
    if (typeof query.type !== 'string' || !VEHICLE_TYPES.includes(query.type.trim())) {
      throw createHttpError(
        `Invalid type. Allowed values: ${VEHICLE_TYPES.join(', ')}`,
        400,
        'VALIDATION_ERROR'
      );
    }
    params.push(query.type.trim());
    conditions.push(`type = $${params.length}`);
  }

  const { page, limit, offset } = parsePagination(query);
  const whereClause = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const countResult = await pool.query(
    `SELECT COUNT(*)::int AS total
    FROM vehicles
    ${whereClause}`,
    params
  );
  const total = countResult.rows[0].total;

  const listParams = [...params, limit, offset];
  const limitParamIndex = params.length + 1;
  const offsetParamIndex = params.length + 2;

  const rowsResult = await pool.query(
    `SELECT
      id,
      plate_number,
      type,
      status,
      created_at,
      updated_at
    FROM vehicles
    ${whereClause}
    ORDER BY id DESC
    LIMIT $${limitParamIndex} OFFSET $${offsetParamIndex}`,
    listParams
  );

  return {
    items: rowsResult.rows,
    total,
    page,
    limit,
  };
}

async function getVehicleById(rawId) {
  const vehicleId = parsePositiveInt(rawId, 'id');

  const result = await pool.query(
    `SELECT
      id,
      plate_number,
      type,
      status,
      created_at,
      updated_at
    FROM vehicles
    WHERE id = $1`,
    [vehicleId]
  );

  if (result.rows.length === 0) {
    throw createHttpError('Vehicle not found', 404, 'NOT_FOUND');
  }

  return result.rows[0];
}

async function updateVehicle(rawId, body = {}) {
  const vehicleId = parsePositiveInt(rawId, 'id');
  assertAllowedFields(body, ALLOWED_PATCH_FIELDS);

  const setClauses = [];
  const values = [];

  if (body.plate_number !== undefined) {
    const normalizedPlate = normalizePlateNumber(body.plate_number);
    values.push(normalizedPlate);
    setClauses.push(`plate_number = $${values.length}`);
  }

  if (body.type !== undefined) {
    const validType = validateVehicleType(body.type);
    values.push(validType);
    setClauses.push(`type = $${values.length}`);
  }

  if (setClauses.length === 0) {
    throw createHttpError(
      'At least one updatable field (plate_number or type) must be provided',
      400,
      'VALIDATION_ERROR'
    );
  }

  setClauses.push('updated_at = NOW()');
  values.push(vehicleId);
  const idParamIndex = values.length;

  try {
    const result = await pool.query(
      `UPDATE vehicles
      SET ${setClauses.join(', ')}
      WHERE id = $${idParamIndex}
      RETURNING
        id,
        plate_number,
        type,
        status,
        created_at,
        updated_at`,
      values
    );

    if (result.rows.length === 0) {
      throw createHttpError('Vehicle not found', 404, 'NOT_FOUND');
    }

    return result.rows[0];
  } catch (err) {
    if (err.statusCode) {
      throw err;
    }
    throw mapPlateConflictError(err);
  }
}

module.exports = {
  VEHICLE_TYPES,
  VEHICLE_STATUSES,
  normalizePlateNumber,
  createVehicle,
  listVehicles,
  getVehicleById,
  updateVehicle,
};