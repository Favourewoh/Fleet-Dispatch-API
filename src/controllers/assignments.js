const { assignShipment, unassignShipment } = require('../services/assignments');

async function assignShipmentHandler(req, res, next) {
  try {
    const assignment = await assignShipment(req.params.id, req.body, req.user);
    return res.status(201).json({ data: assignment });
  } catch (err) {
    return next(err);
  }
}

async function unassignShipmentHandler(req, res, next) {
  try {
    const assignment = await unassignShipment(req.params.id, req.body, req.user);
    return res.status(200).json({ data: assignment });
  } catch (err) {
    return next(err);
  }
}

module.exports = {
  assignShipmentHandler,
  unassignShipmentHandler
};
