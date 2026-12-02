const express = require('express');
const { assignShipmentHandler } = require('../controllers/assignments');
const {authenticateToken} = require('../middleware/authenticateToken');
const { authorizeRoles } = require('../middleware/authorizeRoles');

const router = express.Router();

router.post(
  '/shipments/:id/assign',
  authenticateToken,
  authorizeRoles('admin', 'dispatcher'),
  assignShipmentHandler
);

module.exports = router;