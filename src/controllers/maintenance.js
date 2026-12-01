const { openMaintenance, completeMaintenance, listVehicleMaintenance } = require('../services/maintenance');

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

async function listVehicleMaintenanceHandler(req, res, next) {
  try {
    const result = await listVehicleMaintenance(req.params.id, req.query);
    return res.status(200).json({
      data: result.items,
      meta: {
        total: result.total,
        page: result.page,
        limit: result.limit,
      },
    });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  openMaintenanceHandler,
  completeMaintenanceHandler,
  listVehicleMaintenanceHandler
};