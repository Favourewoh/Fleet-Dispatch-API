const express = require('express');
const {
  createVehicleHandler,
  listVehiclesHandler,
  getVehicleByIdHandler,
  updateVehicleHandler,
} = require('../controllers/vehicles');
const {authenticateToken} = require('../middleware/authenticateToken');
const { authorizeRoles } = require('../middleware/authorizeRoles');

const router = express.Router();

router.post(
  '/',
  authenticateToken,
  authorizeRoles('admin'),
  createVehicleHandler
);

router.get(
  '/',
  authenticateToken,
  authorizeRoles('admin', 'dispatcher'),
  listVehiclesHandler
);

router.get(
  '/:id',
  authenticateToken,
  authorizeRoles('admin', 'dispatcher'),
  getVehicleByIdHandler
);

router.patch(
  '/:id',
  authenticateToken,
  authorizeRoles('admin'),
  updateVehicleHandler
);

module.exports = router;