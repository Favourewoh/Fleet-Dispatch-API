const { openMaintenance } = require('../services/maintenance');

async function openMaintenanceHandler(req, res, next) {
  try {
    const record = await openMaintenance(req.params.id, req.body);
    return res.status(201).json({ data: record });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  openMaintenanceHandler,
};