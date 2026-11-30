exports.up = (pgm) => {
  pgm.createTable('vehicles', {
    id: {
      type: 'serial',
      primaryKey: true,
    },
    plate_number: {
      type: 'varchar(32)',
      notNull: true,
    },
    type: {
      type: 'varchar(32)',
      notNull: true,
      check: "type IN ('bike', 'motorcycle', 'van')",
    },
    status: {
      type: 'varchar(32)',
      notNull: true,
      default: 'available',
      check: "status IN ('available', 'in_use', 'maintenance')",
    },
    created_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('NOW()'),
    },
    updated_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('NOW()'),
    },
  });

  pgm.sql(`
    CREATE UNIQUE INDEX uq_vehicles_plate_number_upper
    ON vehicles (UPPER(BTRIM(plate_number)));
  `);

  pgm.createIndex('vehicles', 'status', {
    name: 'idx_vehicles_status',
  });

  pgm.createIndex('vehicles', 'type', {
    name: 'idx_vehicles_type',
  });

  pgm.createTable('maintenance_records', {
    id: {
      type: 'serial',
      primaryKey: true,
    },
    vehicle_id: {
      type: 'integer',
      notNull: true,
      references: 'vehicles(id)',
      onDelete: 'RESTRICT',
    },
    description: {
      type: 'text',
      notNull: true,
    },
    cost: {
      type: 'numeric(12, 2)',
      check: 'cost IS NULL OR cost >= 0',
    },
    status: {
      type: 'varchar(32)',
      notNull: true,
      default: 'open',
      check: "status IN ('open', 'completed')",
    },
    started_at: {
      type: 'timestamptz',
      notNull: true,
      default: pgm.func('NOW()'),
    },
    serviced_at: {
      type: 'timestamptz',
    },
    next_due_at: {
      type: 'timestamptz',
    },
  });

  pgm.addConstraint('maintenance_records', 'chk_maintenance_status_serviced_at', {
    check:
      "(status = 'open' AND serviced_at IS NULL) OR (status = 'completed' AND serviced_at IS NOT NULL)",
  });

  pgm.sql(`
    CREATE UNIQUE INDEX uq_maintenance_records_one_open_per_vehicle
    ON maintenance_records (vehicle_id)
    WHERE status = 'open';
  `);

  pgm.createIndex('maintenance_records', 'vehicle_id', {
    name: 'idx_maintenance_records_vehicle_id',
  });

  pgm.createIndex('maintenance_records', 'status', {
    name: 'idx_maintenance_records_status',
  });
};

exports.down = (pgm) => {
  pgm.dropIndex('maintenance_records', [], {
    name: 'idx_maintenance_records_status',
    ifExists: true,
  });

  pgm.dropIndex('maintenance_records', [], {
    name: 'idx_maintenance_records_vehicle_id',
    ifExists: true,
  });

  pgm.sql(`
    DROP INDEX IF EXISTS uq_maintenance_records_one_open_per_vehicle;
  `);

  pgm.dropConstraint('maintenance_records', 'chk_maintenance_status_serviced_at', {
    ifExists: true,
  });

  pgm.dropTable('maintenance_records', {
    ifExists: true,
  });

  pgm.dropIndex('vehicles', [], {
    name: 'idx_vehicles_type',
    ifExists: true,
  });

  pgm.dropIndex('vehicles', [], {
    name: 'idx_vehicles_status',
    ifExists: true,
  });

  pgm.sql(`
    DROP INDEX IF EXISTS uq_vehicles_plate_number_upper;
  `);

  pgm.dropTable('vehicles', {
    ifExists: true,
  });
};