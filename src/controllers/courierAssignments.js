const { listMyAssignments } = require('../services/courierAssignments');

async function getMyAssignmentsHandler(req, res, next) {
  try {
    const result = await listMyAssignments(req.user.id, req.query);
    return res.status(200).json(result);
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  getMyAssignmentsHandler,
};