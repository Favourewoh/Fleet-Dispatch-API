const request = require('supertest');
const {
  app,
  pool,
  resetDatabase,
  createUserAndLogin,
  createCourier,
  createVehicle,
  createShipment,
  closePool,
} = require('./helpers');

const CONCURRENCY_ITERATIONS = 5;

async function runIterations(iterations, fn) {
  for (let i = 0; i < iterations; i += 1) {
    if (i > 0) {
      await resetDatabase();
    }
    await fn(i + 1);
  }
}

describe('Dispatch & Assignment Concurrency Tests', () => {
  beforeEach(async () => {
    await resetDatabase();
  });

  afterAll(async () => {
    await closePool();
  });

  test('1. same shipment, two couriers + two vehicles -> one 201, one 409, one open assignment', async () => {
    await runIterations(CONCURRENCY_ITERATIONS, async () => {
      const { token } = await createUserAndLogin({ role: 'dispatcher' });
      const shipment = await createShipment({ status: 'pending' });
      const courierA = await createCourier();
      const courierB = await createCourier();
      const vehicleA = await createVehicle({ status: 'available' });
      const vehicleB = await createVehicle({ status: 'available' });

      const [resA, resB] = await Promise.all([
        request(app)
          .post(`/api/v1/shipments/${shipment.id}/assign`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            courier_id: courierA.user.id,
            vehicle_id: vehicleA.id,
          }),
        request(app)
          .post(`/api/v1/shipments/${shipment.id}/assign`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            courier_id: courierB.user.id,
            vehicle_id: vehicleB.id,
          }),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const openAssignments = await pool.query(
        `SELECT * FROM assignments
         WHERE shipment_id = $1 AND completed_at IS NULL`,
        [shipment.id]
      );
      expect(openAssignments.rows).toHaveLength(1);
    });
  });

  test('2. same courier, two shipments -> one 201, one 409, one open assignment for courier', async () => {
    await runIterations(CONCURRENCY_ITERATIONS, async () => {
      const { token } = await createUserAndLogin({ role: 'dispatcher' });
      const courier = await createCourier();
      const shipmentA = await createShipment({ status: 'pending' });
      const shipmentB = await createShipment({ status: 'pending' });
      const vehicleA = await createVehicle({ status: 'available' });
      const vehicleB = await createVehicle({ status: 'available' });

      const [resA, resB] = await Promise.all([
        request(app)
          .post(`/api/v1/shipments/${shipmentA.id}/assign`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            courier_id: courier.user.id,
            vehicle_id: vehicleA.id,
          }),
        request(app)
          .post(`/api/v1/shipments/${shipmentB.id}/assign`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            courier_id: courier.user.id,
            vehicle_id: vehicleB.id,
          }),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const courierOpenAssignments = await pool.query(
        `SELECT * FROM assignments
         WHERE courier_id = $1 AND completed_at IS NULL`,
        [courier.user.id]
      );
      expect(courierOpenAssignments.rows).toHaveLength(1);
    });
  });

  test('3. same vehicle, two shipments -> one 201, one 409, one open assignment for vehicle', async () => {
    await runIterations(CONCURRENCY_ITERATIONS, async () => {
      const { token } = await createUserAndLogin({ role: 'dispatcher' });
      const vehicle = await createVehicle({ status: 'available' });
      const shipmentA = await createShipment({ status: 'pending' });
      const shipmentB = await createShipment({ status: 'pending' });
      const courierA = await createCourier();
      const courierB = await createCourier();

      const [resA, resB] = await Promise.all([
        request(app)
          .post(`/api/v1/shipments/${shipmentA.id}/assign`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            courier_id: courierA.user.id,
            vehicle_id: vehicle.id,
          }),
        request(app)
          .post(`/api/v1/shipments/${shipmentB.id}/assign`)
          .set('Authorization', `Bearer ${token}`)
          .send({
            courier_id: courierB.user.id,
            vehicle_id: vehicle.id,
          }),
      ]);

      const statuses = [resA.status, resB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);

      const vehicleOpenAssignments = await pool.query(
        `SELECT * FROM assignments
         WHERE vehicle_id = $1 AND completed_at IS NULL`,
        [vehicle.id]
      );
      expect(vehicleOpenAssignments.rows).toHaveLength(1);
    });
  });

  test('4. assign vs. open maintenance on same vehicle -> one succeeds, one 409, never in_use with open maintenance', async () => {
    await runIterations(CONCURRENCY_ITERATIONS, async () => {
      const dispatcherAuth = await createUserAndLogin({ role: 'dispatcher' });
      const adminAuth = await createUserAndLogin({ role: 'admin' });
      const vehicle = await createVehicle({ status: 'available' });
      const shipment = await createShipment({ status: 'pending' });
      const courier = await createCourier();

      const [assignRes, maintRes] = await Promise.all([
        request(app)
          .post(`/api/v1/shipments/${shipment.id}/assign`)
          .set('Authorization', `Bearer ${dispatcherAuth.token}`)
          .send({
            courier_id: courier.user.id,
            vehicle_id: vehicle.id,
          }),
        request(app)
          .post(`/api/v1/vehicles/${vehicle.id}/maintenance`)
          .set('Authorization', `Bearer ${adminAuth.token}`)
          .send({
            description: 'Scheduled brake inspection',
          }),
      ]);

      const statuses = [assignRes.status, maintRes.status].sort((a, b) => a - b);
      expect(statuses).toContain(409);
      expect(statuses.some((code) => code === 200 || code === 201)).toBe(true);

      const vehicleState = await pool.query(
        `SELECT
           v.status AS vehicle_status,
           COUNT(mr.id)::int AS open_maintenance_count
         FROM vehicles v
         LEFT JOIN maintenance_records mr
           ON mr.vehicle_id = v.id AND mr.status = 'open'
         WHERE v.id = $1
         GROUP BY v.id, v.status`,
        [vehicle.id]
      );

      const row = vehicleState.rows[0];
      const isInUseWithOpenMaintenance =
        row.vehicle_status === 'in_use' && row.open_maintenance_count > 0;
      expect(isInUseWithOpenMaintenance).toBe(false);
    });
  });

  test('5. two identical courier status moves -> one 200, one 409, one event recorded', async () => {
    await runIterations(CONCURRENCY_ITERATIONS, async () => {
      const dispatcherAuth = await createUserAndLogin({ role: 'dispatcher' });
      const courierAuth = await createCourier();
      const vehicle = await createVehicle({ status: 'available' });
      const shipment = await createShipment({ status: 'pending' });

      const assignRes = await request(app)
        .post(`/api/v1/shipments/${shipment.id}/assign`)
        .set('Authorization', `Bearer ${dispatcherAuth.token}`)
        .send({
          courier_id: courierAuth.user.id,
          vehicle_id: vehicle.id,
        });

      expect([200, 201]).toContain(assignRes.status);

      const statusPayload = { status: 'in_transit' };

      const [moveA, moveB] = await Promise.all([
        request(app)
          .patch(`/api/v1/shipments/${shipment.id}/status`)
          .set('Authorization', `Bearer ${courierAuth.token}`)
          .send(statusPayload),
        request(app)
          .patch(`/api/v1/shipments/${shipment.id}/status`)
          .set('Authorization', `Bearer ${courierAuth.token}`)
          .send(statusPayload),
      ]);

      const statuses = [moveA.status, moveB.status].sort((a, b) => a - b);
      expect(statuses).toEqual([200, 409]);

      const eventsRes = await pool.query(
        `SELECT * FROM shipment_events
         WHERE shipment_id = $1 AND from_status = $2 AND to_status = $3`,
        [shipment.id, 'assigned', 'in_transit']
      );
      expect(eventsRes.rows).toHaveLength(1);
    });
  });
});