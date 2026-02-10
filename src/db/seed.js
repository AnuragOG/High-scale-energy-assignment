const { query } = require('../db/pool');
const logger = require('../utils/logger');

/**
 * Database seeding script
 * Creates sample devices and generates historical telemetry data
 */

async function seed() {
  logger.info('Starting database seeding...');

  try {
    // Create sample meters
    await seedMeters();
    
    // Create sample vehicles
    await seedVehicles();
    
    // Generate historical telemetry
    await seedHistoricalTelemetry();
    
    // Refresh materialized view
    await query('SELECT refresh_hourly_performance()');
    
    logger.info('✅ Database seeding completed successfully');
    process.exit(0);
    
  } catch (error) {
    logger.error('❌ Database seeding failed', { error: error.message });
    process.exit(1);
  }
}

async function seedMeters() {
  logger.info('Seeding meters...');
  
  const meters = [
    { id: 'METER_001', location: 'Station A - Bay 1', capacity: 250 },
    { id: 'METER_002', location: 'Station A - Bay 2', capacity: 250 },
    { id: 'METER_003', location: 'Station B - Bay 1', capacity: 350 },
    { id: 'METER_004', location: 'Station B - Bay 2', capacity: 350 },
    { id: 'METER_005', location: 'Station C - Bay 1', capacity: 150 }
  ];

  for (const meter of meters) {
    await query(`
      INSERT INTO meters (meter_id, location, capacity_kwh, status)
      VALUES ($1, $2, $3, 'active')
      ON CONFLICT (meter_id) DO NOTHING
    `, [meter.id, meter.location, meter.capacity]);
  }

  logger.info(`✓ Created ${meters.length} meters`);
}

async function seedVehicles() {
  logger.info('Seeding vehicles...');
  
  const vehicles = [
    { id: 'VEH_001', make: 'Tesla', model: 'Model 3', capacity: 75 },
    { id: 'VEH_002', make: 'Tesla', model: 'Model Y', capacity: 82 },
    { id: 'VEH_003', make: 'Tesla', model: 'Model S', capacity: 100 },
    { id: 'VEH_004', make: 'BMW', model: 'iX', capacity: 105 },
    { id: 'VEH_005', make: 'Audi', model: 'e-tron GT', capacity: 93 },
    { id: 'VEH_006', make: 'Porsche', model: 'Taycan', capacity: 93.4 },
    { id: 'VEH_007', make: 'Ford', model: 'Mustang Mach-E', capacity: 98.8 },
    { id: 'VEH_008', make: 'Mercedes', model: 'EQS', capacity: 107.8 },
    { id: 'VEH_009', make: 'Rivian', model: 'R1T', capacity: 135 },
    { id: 'VEH_010', make: 'Lucid', model: 'Air', capacity: 112 }
  ];

  for (const vehicle of vehicles) {
    await query(`
      INSERT INTO vehicles (vehicle_id, make, model, battery_capacity_kwh, status)
      VALUES ($1, $2, $3, $4, 'active')
      ON CONFLICT (vehicle_id) DO NOTHING
    `, [vehicle.id, vehicle.make, vehicle.model, vehicle.capacity]);
  }

  logger.info(`✓ Created ${vehicles.length} vehicles`);
}

async function seedHistoricalTelemetry() {
  logger.info('Generating historical telemetry data...');
  
  const now = new Date();
  const hoursToGenerate = 48; // Generate 48 hours of data
  const intervalMinutes = 60; // One reading per hour
  
  let meterReadings = 0;
  let vehicleReadings = 0;

  // Generate data for each hour
  for (let hour = hoursToGenerate; hour > 0; hour--) {
    const timestamp = new Date(now - hour * 60 * 60 * 1000);
    
    // Generate meter readings
    for (let meterNum = 1; meterNum <= 5; meterNum++) {
      const meterId = `METER_00${meterNum}`;
      const kwhConsumedAc = 100 + Math.random() * 50; // 100-150 kWh
      const voltage = 220 + Math.random() * 20; // 220-240V
      
      await query(`
        INSERT INTO meter_telemetry_history 
          (meter_id, kwh_consumed_ac, voltage, recorded_at)
        VALUES ($1, $2, $3, $4)
      `, [meterId, kwhConsumedAc, voltage, timestamp]);
      
      meterReadings++;
    }
    
    // Generate vehicle readings
    for (let vehNum = 1; vehNum <= 10; vehNum++) {
      const vehicleId = vehNum < 10 ? `VEH_00${vehNum}` : `VEH_0${vehNum}`;
      
      // Simulate charging cycle: starts at 20%, charges to 80%
      const chargingProgress = (hoursToGenerate - hour) / hoursToGenerate;
      const soc = 20 + (60 * chargingProgress) + (Math.random() * 5); // Add some noise
      
      const kwhDeliveredDc = 85 + Math.random() * 40; // 85-125 kWh
      const batteryTemp = 25 + Math.random() * 10; // 25-35°C
      
      await query(`
        INSERT INTO vehicle_telemetry_history 
          (vehicle_id, soc, kwh_delivered_dc, battery_temp_celsius, recorded_at)
        VALUES ($1, $2, $3, $4, $5)
      `, [vehicleId, soc, kwhDeliveredDc, batteryTemp, timestamp]);
      
      vehicleReadings++;
    }
    
    if (hour % 12 === 0) {
      logger.info(`Progress: ${hoursToGenerate - hour}/${hoursToGenerate} hours generated`);
    }
  }

  logger.info(`✓ Generated ${meterReadings} meter readings`);
  logger.info(`✓ Generated ${vehicleReadings} vehicle readings`);
  
  // Update current state with latest readings
  logger.info('Updating current state tables...');
  
  await query(`
    INSERT INTO meter_current_state (meter_id, kwh_consumed_ac, voltage, last_reading_at)
    SELECT 
      meter_id, 
      kwh_consumed_ac, 
      voltage, 
      recorded_at
    FROM (
      SELECT DISTINCT ON (meter_id)
        meter_id, kwh_consumed_ac, voltage, recorded_at
      FROM meter_telemetry_history
      ORDER BY meter_id, recorded_at DESC
    ) latest
    ON CONFLICT (meter_id) DO UPDATE SET
      kwh_consumed_ac = EXCLUDED.kwh_consumed_ac,
      voltage = EXCLUDED.voltage,
      last_reading_at = EXCLUDED.last_reading_at
  `);
  
  await query(`
    INSERT INTO vehicle_current_state (vehicle_id, soc, kwh_delivered_dc, battery_temp_celsius, last_reading_at)
    SELECT 
      vehicle_id, 
      soc, 
      kwh_delivered_dc, 
      battery_temp_celsius, 
      recorded_at
    FROM (
      SELECT DISTINCT ON (vehicle_id)
        vehicle_id, soc, kwh_delivered_dc, battery_temp_celsius, recorded_at
      FROM vehicle_telemetry_history
      ORDER BY vehicle_id, recorded_at DESC
    ) latest
    ON CONFLICT (vehicle_id) DO UPDATE SET
      soc = EXCLUDED.soc,
      kwh_delivered_dc = EXCLUDED.kwh_delivered_dc,
      battery_temp_celsius = EXCLUDED.battery_temp_celsius,
      last_reading_at = EXCLUDED.last_reading_at
  `);
  
  logger.info('✓ Current state tables updated');
}

// Run seeding
seed();
