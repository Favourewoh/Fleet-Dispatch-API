const express = require('express');
const { assignShipmentHandler, unassignShipmentHandler } = require('../controllers/assignments');
const {authenticateToken} = require('../middleware/authenticateToken');
const { authorizeRoles } = require('../middleware/authorizeRoles');

const router = express.Router();

router.post(
  '/shipments/:id/assign',
  authenticateToken,
  authorizeRoles('admin', 'dispatcher'),
  assignShipmentHandler
);

router.post(
  '/shipments/:id/unassign',
  authenticateToken,
  authorizeRoles('admin', 'dispatcher'),
  unassignShipmentHandler
);

module.exports = router;