const DEFAULT_PAGE = 1;
const DEFAULT_LIMIT = 20;
const MAX_LIMIT = 50;

function createPaginationError(message) {
  const err = new Error(message);
  err.statusCode = 400;
  err.code = 'VALIDATION_ERROR';
  return err;
}

function parsePositiveInt(value, fieldName) {
  if (typeof value === 'number') {
    if (!Number.isInteger(value) || value <= 0) {
      throw createPaginationError(`${fieldName} must be a positive integer`);
    }
    return value;
  }

  if (typeof value === 'string' && /^[1-9]\d*$/.test(value.trim())) {
    const parsed = Number(value.trim());
    if (Number.isSafeInteger(parsed) && parsed > 0) {
      return parsed;
    }
  }

  throw createPaginationError(`${fieldName} must be a positive integer`);
}

function parsePagination(query = {}) {
  const page = query.page === undefined ? DEFAULT_PAGE : parsePositiveInt(query.page, 'page');
  const rawLimit =
    query.limit === undefined ? DEFAULT_LIMIT : parsePositiveInt(query.limit, 'limit');
  const limit = Math.min(rawLimit, MAX_LIMIT);
  const offset = (page - 1) * limit;

  return {
    page,
    limit,
    offset,
  };
}

module.exports = {
  DEFAULT_PAGE,
  DEFAULT_LIMIT,
  MAX_LIMIT,
  parsePositiveInt,
  parsePagination,
};