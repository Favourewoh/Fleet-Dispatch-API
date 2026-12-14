function getDatabaseName(connectionString) {
  if (typeof connectionString !== 'string' || !connectionString.trim()) {
    throw new Error('TEST_DATABASE_URL is required to run concurrency tests.');
  }

  let parsed;
  try {
    parsed = new URL(connectionString.trim());
  } catch (err) {
    throw new Error(
      `TEST_DATABASE_URL must be a valid PostgreSQL connection URL: ${err.message}`
    );
  }

  const dbName = decodeURIComponent(parsed.pathname.replace(/^\/+/, '')).split('/')[0];
  if (!dbName) {
    throw new Error('TEST_DATABASE_URL must specify a database name in the path.');
  }

  return dbName;
}

function assertTestDatabaseUrl(connectionString = process.env.TEST_DATABASE_URL) {
  const dbName = getDatabaseName(connectionString);

  if (!dbName.toLowerCase().includes('test')) {
    throw new Error(
      `Refusing to run destructive tests: database name "${dbName}" must include "test".`
    );
  }

  return dbName;
}

module.exports = {
  getDatabaseName,
  assertTestDatabaseUrl,
};