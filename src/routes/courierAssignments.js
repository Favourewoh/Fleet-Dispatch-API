const express = require('express');
const { getMyAssignmentsHandler } = require('../controllers/courierAssignments');
const {authenticateToken} = require('../middleware/authenticateToken');
const { authorizeRoles } = require('../middleware/authorizeRoles');

const router = express.Router();

router.get(
  '/couriers/me/assignments',
  authenticateToken,
  authorizeRoles('courier'),
  getMyAssignmentsHandler
);

module.exports = router;