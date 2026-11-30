const {
  createVehicle,
  listVehicles,
  getVehicleById,
  updateVehicle,
} = require('../services/vehicles');

async function createVehicleHandler(req, res, next) {
  try {
    const vehicle = await createVehicle(req.body);
    return res.status(201).json({ data: vehicle });
  } catch (err) {
    return next(err);
  }
}

async function listVehiclesHandler(req, res, next) {
  try {
    const result = await listVehicles(req.query);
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

async function getVehicleByIdHandler(req, res, next) {
  try {
    const vehicle = await getVehicleById(req.params.id);
    return res.status(200).json({ data: vehicle });
  } catch (err) {
    return next(err);
  }
}

async function updateVehicleHandler(req, res, next) {
  try {
    const vehicle = await updateVehicle(req.params.id, req.body);
    return res.status(200).json({ data: vehicle });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  createVehicleHandler,
  listVehiclesHandler,
  getVehicleByIdHandler,
  updateVehicleHandler,
};