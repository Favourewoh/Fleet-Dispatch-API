const pool = require('../db/pool');
const { parsePagination } = require('../utils/pagination');

function createHttpError(message, statusCode, code) {
  const err = new Error(message);
  err.statusCode = statusCode;
  if (code) {
    err.code = code;
  }
  return err;
}

async function listMyAssignments(courierId, query = {}) {
  if (!courierId) {
    throw createHttpError('Authenticated courier is required', 401, 'UNAUTHORIZED');
  }

  const { limit, offset, page, pageSize } = parsePagination(query);

  const countResult = await pool.query(
    `SELECT COUNT(*)::int AS total
    FROM assignments
    WHERE courier_id = $1`,
    [courierId]
  );

  const total = countResult.rows[0]?.total ?? 0;

  const dataResult = await pool.query(
    `SELECT
      a.id,
      a.shipment_id,
      a.courier_id,
      a.vehicle_id,
      a.assigned_at,
      a.completed_at,
      s.tracking_number,
      s.status AS shipment_status,
      s.receiver_name,
      s.delivery_address
    FROM assignments a
    JOIN shipments s ON s.id = a.shipment_id
    WHERE a.courier_id = $1
    ORDER BY
      (a.completed_at IS NULL) DESC,
      a.assigned_at DESC,
      a.id DESC
    LIMIT $2 OFFSET $3`,
    [courierId, limit, offset]
  );

  return {
    items: dataResult.rows,
    pagination: {
      page,
      pageSize,
      total,
    },
  };
}

module.exports = {
  listMyAssignments,
};