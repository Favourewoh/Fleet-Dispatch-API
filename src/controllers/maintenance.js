const { openMaintenance, completeMaintenance } = require('../services/maintenance');

async function openMaintenanceHandler(req, res, next) {
  try {
    const record = await openMaintenance(req.params.id, req.body);
    return res.status(201).json({ data: record });
  } catch (err) {
    return next(err);
  }
}

async function completeMaintenanceHandler(req, res, next) {
  try {
    const record = await completeMaintenance(req.params.id, req.body);
    return res.status(200).json({ data: record });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  openMaintenanceHandler,
  completeMaintenanceHandler
};