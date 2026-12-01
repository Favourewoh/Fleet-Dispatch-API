exports.up = (pgm) => {
  pgm.createTable('assignments', {
    id: {
      type: 'bigserial',
      primaryKey: true,
    },
    shipment_id: {
      type: 'bigint',
      notNull: true,
      references: 'shipments(id)',
      onDelete: 'RESTRICT',
    },
    courier_id: {
      type: 'bigint',
      notNull: true,
      references: 'users(id)',
      onDelete: 'RESTRICT',
    },
    vehicle_id: {
      type: 'bigint',
      notNull: true,
      references: 'vehicles(id)',
      onDelete: 'RESTRICT',
    },
    assigned_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('NOW()'),
    },
    completed_at: {
      type: 'timestamptz',
      notNull: false,
    },
  });

  pgm.addConstraint('assignments', 'chk_assignments_completed_after_assigned', {
    check: 'completed_at IS NULL OR completed_at >= assigned_at',
  });

  pgm.createIndex('assignments', ['courier_id'], {
    name: 'uq_assignments_active_courier',
    unique: true,
    where: 'completed_at IS NULL',
  });

  pgm.createIndex('assignments', ['vehicle_id'], {
    name: 'uq_assignments_active_vehicle',
    unique: true,
    where: 'completed_at IS NULL',
  });

  pgm.createIndex('assignments', ['shipment_id'], {
    name: 'uq_assignments_active_shipment',
    unique: true,
    where: 'completed_at IS NULL',
  });

  pgm.createIndex('assignments', ['courier_id', { name: 'assigned_at', sort: 'DESC' }], {
    name: 'idx_assignments_courier_assigned_at',
  });

  pgm.createIndex('assignments', ['vehicle_id'], {
    name: 'idx_assignments_vehicle_id',
  });

  pgm.createIndex('assignments', ['shipment_id'], {
    name: 'idx_assignments_shipment_id',
  });
};

exports.down = (pgm) => {
  pgm.dropTable('assignments');
};