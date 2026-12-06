const express = require('express');
const pool = require('./db/index.js');
const authRouter = require('./routes/auth.js');
const shipmentsRouter = require('./routes/shipments.js');
const vehiclesRouter = require('./routes/vehicles.js');
const maintenanceRouter = require('./routes/maintenance.js');
const assignmentRouter = require('./routes/assignments.js');

const app = express();

app.use(express.json());

app.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.status(200).json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      database: 'connected',
    });
  } catch (error) {
    res.status(500).json({
      status: 'error',
      message: 'Database connection failed',
      error: error.message,
    });
  }
});

app.use('/api/v1/auth', authRouter);
app.use('/api/v1/shipments', shipmentsRouter);
app.use('/api/v1/vehicles', vehiclesRouter);
app.use('/api/v1', maintenanceRouter);
app.use('/api/v1', assignmentRouter);

module.exports = app;