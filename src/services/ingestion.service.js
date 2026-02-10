const { query, transaction, batchInsert } = require('../db/pool');
const logger = require('../utils/logger');

/**
 * INGESTION SERVICE
 * Implements dual-temperature data strategy:
 * - HOT PATH: UPSERT to current_state tables (O(1) dashboard queries)
 * - COLD PATH: INSERT to history tables (immutable audit trail)
 */

class IngestionService {
  /**
   * Ingest meter telemetry with hot/cold path logic
   * @param {Array} telemetryBatch - Array of meter readings
   * @returns {Object} Ingestion result
   */
  async ingestMeterTelemetry(telemetryBatch) {
    const startTime = Date.now();
    const ingestionStats = {
      hotPath: { success: 0, failed: 0 },
      coldPath: { success: 0, failed: 0 }
    };

    try {
      // Ensure all meters exist (idempotent registration)
      await this._ensureMetersExist(telemetryBatch);

      // Process in transaction for consistency
      await transaction(async (client) => {
        // COLD PATH: Insert into history (append-only, partitioned)
        const historyValues = telemetryBatch.map(t => [
          t.meterId,
          t.kwhConsumedAc,
          t.voltage,
          t.timestamp
        ]);

        const historyResult = await client.query(`
          INSERT INTO meter_telemetry_history 
            (meter_id, kwh_consumed_ac, voltage, recorded_at)
          VALUES ${this._generatePlaceholders(historyValues)}
        `, historyValues.flat());

        ingestionStats.coldPath.success = historyResult.rowCount;

        // HOT PATH: UPSERT current state (atomic update for dashboards)
        for (const telemetry of telemetryBatch) {
          try {
            await client.query(`
              INSERT INTO meter_current_state 
                (meter_id, kwh_consumed_ac, voltage, last_reading_at, reading_count)
              VALUES ($1, $2, $3, $4, 1)
              ON CONFLICT (meter_id) 
              DO UPDATE SET
                kwh_consumed_ac = EXCLUDED.kwh_consumed_ac,
                voltage = EXCLUDED.voltage,
                last_reading_at = EXCLUDED.last_reading_at,
                reading_count = meter_current_state.reading_count + 1,
                updated_at = NOW()
            `, [
              telemetry.meterId,
              telemetry.kwhConsumedAc,
              telemetry.voltage,
              telemetry.timestamp
            ]);

            ingestionStats.hotPath.success++;
          } catch (error) {
            logger.error('Hot path UPSERT failed for meter', { 
              meterId: telemetry.meterId, 
              error: error.message 
            });
            ingestionStats.hotPath.failed++;
          }
        }
      });

      // Record ingestion metrics
      await this._recordIngestionStats('meter', telemetryBatch.length, Date.now() - startTime);

      logger.info('Meter telemetry ingested', {
        batchSize: telemetryBatch.length,
        duration: Date.now() - startTime,
        stats: ingestionStats
      });

      return {
        success: true,
        processed: telemetryBatch.length,
        duration: Date.now() - startTime,
        stats: ingestionStats
      };

    } catch (error) {
      logger.error('Meter telemetry ingestion failed', { 
        error: error.message, 
        stack: error.stack 
      });
      throw error;
    }
  }

  /**
   * Ingest vehicle telemetry with hot/cold path logic
   * @param {Array} telemetryBatch - Array of vehicle readings
   * @returns {Object} Ingestion result
   */
  async ingestVehicleTelemetry(telemetryBatch) {
    const startTime = Date.now();
    const ingestionStats = {
      hotPath: { success: 0, failed: 0 },
      coldPath: { success: 0, failed: 0 }
    };

    try {
      // Ensure all vehicles exist (idempotent registration)
      await this._ensureVehiclesExist(telemetryBatch);

      // Process in transaction for consistency
      await transaction(async (client) => {
        // COLD PATH: Insert into history (append-only, partitioned)
        const historyValues = telemetryBatch.map(t => [
          t.vehicleId,
          t.soc,
          t.kwhDeliveredDc,
          t.batteryTemp || null,
          t.timestamp
        ]);

        const historyResult = await client.query(`
          INSERT INTO vehicle_telemetry_history 
            (vehicle_id, soc, kwh_delivered_dc, battery_temp_celsius, recorded_at)
          VALUES ${this._generatePlaceholders(historyValues)}
        `, historyValues.flat());

        ingestionStats.coldPath.success = historyResult.rowCount;

        // HOT PATH: UPSERT current state (atomic update for dashboards)
        for (const telemetry of telemetryBatch) {
          try {
            // Determine charging status based on SoC change
            const chargingStatus = await this._determineChargingStatus(
              client, 
              telemetry.vehicleId, 
              telemetry.soc
            );

            await client.query(`
              INSERT INTO vehicle_current_state 
                (vehicle_id, soc, kwh_delivered_dc, battery_temp_celsius, 
                 last_reading_at, charging_status, reading_count)
              VALUES ($1, $2, $3, $4, $5, $6, 1)
              ON CONFLICT (vehicle_id) 
              DO UPDATE SET
                soc = EXCLUDED.soc,
                kwh_delivered_dc = EXCLUDED.kwh_delivered_dc,
                battery_temp_celsius = EXCLUDED.battery_temp_celsius,
                last_reading_at = EXCLUDED.last_reading_at,
                charging_status = EXCLUDED.charging_status,
                reading_count = vehicle_current_state.reading_count + 1,
                updated_at = NOW()
            `, [
              telemetry.vehicleId,
              telemetry.soc,
              telemetry.kwhDeliveredDc,
              telemetry.batteryTemp || null,
              telemetry.timestamp,
              chargingStatus
            ]);

            ingestionStats.hotPath.success++;
          } catch (error) {
            logger.error('Hot path UPSERT failed for vehicle', { 
              vehicleId: telemetry.vehicleId, 
              error: error.message 
            });
            ingestionStats.hotPath.failed++;
          }
        }
      });

      // Record ingestion metrics
      await this._recordIngestionStats('vehicle', telemetryBatch.length, Date.now() - startTime);

      logger.info('Vehicle telemetry ingested', {
        batchSize: telemetryBatch.length,
        duration: Date.now() - startTime,
        stats: ingestionStats
      });

      return {
        success: true,
        processed: telemetryBatch.length,
        duration: Date.now() - startTime,
        stats: ingestionStats
      };

    } catch (error) {
      logger.error('Vehicle telemetry ingestion failed', { 
        error: error.message, 
        stack: error.stack 
      });
      throw error;
    }
  }

  /**
   * Ensure meters exist before ingestion (idempotent)
   */
  async _ensureMetersExist(telemetryBatch) {
    const meterIds = [...new Set(telemetryBatch.map(t => t.meterId))];
    
    for (const meterId of meterIds) {
      await query(`
        INSERT INTO meters (meter_id, location, capacity_kwh)
        VALUES ($1, $2, $3)
        ON CONFLICT (meter_id) DO NOTHING
      `, [meterId, 'Auto-registered', 250]);
    }
  }

  /**
   * Ensure vehicles exist before ingestion (idempotent)
   */
  async _ensureVehiclesExist(telemetryBatch) {
    const vehicleIds = [...new Set(telemetryBatch.map(t => t.vehicleId))];
    
    for (const vehicleId of vehicleIds) {
      await query(`
        INSERT INTO vehicles (vehicle_id, make, model, battery_capacity_kwh)
        VALUES ($1, $2, $3, $4)
        ON CONFLICT (vehicle_id) DO NOTHING
      `, [vehicleId, 'Tesla', 'Model 3', 75]);
    }
  }

  /**
   * Determine charging status based on SoC trend
   */
  async _determineChargingStatus(client, vehicleId, currentSoc) {
    const result = await client.query(`
      SELECT soc FROM vehicle_current_state WHERE vehicle_id = $1
    `, [vehicleId]);

    if (result.rows.length === 0) {
      return 'unknown';
    }

    const previousSoc = parseFloat(result.rows[0].soc);
    const socDelta = currentSoc - previousSoc;

    if (socDelta > 0.5) return 'charging';
    if (socDelta < -0.5) return 'discharging';
    return 'idle';
  }

  /**
   * Generate SQL placeholders for batch insert
   */
  _generatePlaceholders(values) {
    return values.map((row, rowIdx) => {
      const placeholders = row.map((_, colIdx) => {
        return `$${rowIdx * row.length + colIdx + 1}`;
      });
      return `(${placeholders.join(', ')})`;
    }).join(', ');
  }

  /**
   * Record ingestion statistics for monitoring
   */
  async _recordIngestionStats(telemetryType, recordsIngested, durationMs) {
    try {
      await query(`
        INSERT INTO ingestion_stats 
          (telemetry_type, records_ingested, batch_duration_ms)
        VALUES ($1, $2, $3)
      `, [telemetryType, recordsIngested, durationMs]);
    } catch (error) {
      logger.warn('Failed to record ingestion stats', { error: error.message });
    }
  }
}

module.exports = new IngestionService();
