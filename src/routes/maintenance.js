const express = require('express');
const { openMaintenanceHandler, completeMaintenanceHandler } = require('../controllers/maintenance');
const {authenticateToken} = require('../middleware/authenticateToken');
const { authorizeRoles } = require('../middleware/authorizeRoles');

const router = express.Router();

router.post(
  '/vehicles/:id/maintenance',
  authenticateToken,
  authorizeRoles('admin'),
  openMaintenanceHandler
);

router.patch(
  '/maintenance/:id/complete',
  authenticateToken,
  authorizeRoles('admin'),
  completeMaintenanceHandler
);
module.exports = router;