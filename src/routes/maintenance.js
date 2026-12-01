const express = require('express');
const { openMaintenanceHandler } = require('../controllers/maintenance');
const {authenticateToken} = require('../middleware/authenticateToken');
const { authorizeRoles } = require('../middleware/authorizeRoles');

const router = express.Router();

router.post(
  '/vehicles/:id/maintenance',
  authenticateToken,
  authorizeRoles('admin'),
  openMaintenanceHandler
);

module.exports = router;