const { assignShipment } = require('../services/assignments');

async function assignShipmentHandler(req, res, next) {
  try {
    const assignment = await assignShipment(req.params.id, req.body, req.user);
    return res.status(201).json({ data: assignment });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  assignShipmentHandler,
};
