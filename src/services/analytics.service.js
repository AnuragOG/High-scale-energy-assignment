const { query } = require('../db/pool');
const logger = require('../utils/logger');

/**
 * ANALYTICS SERVICE
 * Provides fast analytical queries using materialized views
 * and optimized database functions to avoid full table scans
 */

class AnalyticsService {
  /**
   * Get 24-hour performance summary for a vehicle
   * Uses pre-aggregated materialized view + database function
   * Performance: O(24) instead of O(1440) row scans
   * 
   * @param {string} vehicleId - Vehicle identifier
   * @returns {Object} Performance metrics
   */
  async getVehicle24HourPerformance(vehicleId) {
    const startTime = Date.now();

    try {
      // Call optimized database function
      const result = await query(`
        SELECT * FROM get_vehicle_24h_performance($1)
      `, [vehicleId]);

      if (result.rows.length === 0) {
        return {
          success: false,
          error: 'Vehicle not found or no data available',
          vehicleId
        };
      }

      const performance = result.rows[0];
      const queryDuration = Date.now() - startTime;

      logger.info('24h performance query completed', {
        vehicleId,
        duration: queryDuration,
        efficiency: performance.efficiency_ratio
      });

      return {
        success: true,
        vehicleId: performance.vehicle_id,
        period: {
          start: performance.period_start,
          end: performance.period_end
        },
        energy: {
          totalKwhConsumedAc: parseFloat(performance.total_kwh_consumed_ac),
          totalKwhDeliveredDc: parseFloat(performance.total_kwh_delivered_dc),
          efficiencyRatio: parseFloat(performance.efficiency_ratio),
          energyLoss: parseFloat(
            performance.total_kwh_consumed_ac - performance.total_kwh_delivered_dc
          ).toFixed(4)
        },
        battery: {
          currentSoc: parseFloat(performance.current_soc),
          averageTemperature: parseFloat(performance.avg_battery_temp)
        },
        metadata: {
          readingsCount: parseInt(performance.readings_count),
          performanceGrade: performance.performance_grade,
          queryDuration: `${queryDuration}ms`
        }
      };

    } catch (error) {
      logger.error('Failed to get vehicle performance', {
        vehicleId,
        error: error.message,
        stack: error.stack
      });
      throw error;
    }
  }

  /**
   * Get current state for all vehicles (dashboard overview)
   * Uses hot store for O(1) lookups per vehicle
   * 
   * @param {number} limit - Maximum number of vehicles to return
   * @returns {Array} Current state of vehicles
   */
  async getCurrentVehicleStates(limit = 100) {
    const startTime = Date.now();

    try {
      const result = await query(`
        SELECT 
          vcs.vehicle_id,
          vcs.soc,
          vcs.kwh_delivered_dc,
          vcs.battery_temp_celsius,
          vcs.charging_status,
          vcs.last_reading_at,
          vcs.reading_count,
          v.make,
          v.model,
          v.battery_capacity_kwh,
          EXTRACT(EPOCH FROM (NOW() - vcs.last_reading_at)) AS seconds_since_last_reading
        FROM 
          vehicle_current_state vcs
        JOIN 
          vehicles v ON vcs.vehicle_id = v.vehicle_id
        WHERE 
          v.status = 'active'
        ORDER BY 
          vcs.last_reading_at DESC
        LIMIT $1
      `, [limit]);

      const queryDuration = Date.now() - startTime;

      logger.info('Current vehicle states retrieved', {
        count: result.rows.length,
        duration: queryDuration
      });

      return {
        success: true,
        vehicles: result.rows.map(row => ({
          vehicleId: row.vehicle_id,
          make: row.make,
          model: row.model,
          batteryCapacity: parseFloat(row.battery_capacity_kwh),
          currentState: {
            soc: parseFloat(row.soc),
            kwhDelivered: parseFloat(row.kwh_delivered_dc),
            batteryTemp: row.battery_temp_celsius ? parseFloat(row.battery_temp_celsius) : null,
            chargingStatus: row.charging_status,
            lastReading: row.last_reading_at,
            secondsSinceLastReading: parseInt(row.seconds_since_last_reading),
            totalReadings: parseInt(row.reading_count)
          }
        })),
        metadata: {
          count: result.rows.length,
          queryDuration: `${queryDuration}ms`
        }
      };

    } catch (error) {
      logger.error('Failed to get current vehicle states', {
        error: error.message,
        stack: error.stack
      });
      throw error;
    }
  }

  /**
   * Get efficiency distribution across fleet
   * Identifies vehicles with sub-optimal efficiency
   * 
   * @returns {Object} Fleet efficiency metrics
   */
  async getFleetEfficiencyDistribution() {
    const startTime = Date.now();

    try {
      const result = await query(`
        WITH vehicle_efficiency AS (
          SELECT 
            vehicle_id,
            SUM(total_kwh_consumed_ac) AS total_ac,
            SUM(total_kwh_delivered_dc) AS total_dc,
            CASE 
              WHEN SUM(total_kwh_consumed_ac) > 0 
              THEN (SUM(total_kwh_delivered_dc) / SUM(total_kwh_consumed_ac) * 100)
              ELSE 0
            END AS efficiency_ratio
          FROM 
            vehicle_hourly_performance
          WHERE 
            hour_bucket >= NOW() - INTERVAL '24 hours'
          GROUP BY 
            vehicle_id
          HAVING 
            SUM(total_kwh_consumed_ac) > 0
        )
        SELECT 
          COUNT(*) AS total_vehicles,
          AVG(efficiency_ratio) AS avg_efficiency,
          MIN(efficiency_ratio) AS min_efficiency,
          MAX(efficiency_ratio) AS max_efficiency,
          PERCENTILE_CONT(0.5) WITHIN GROUP (ORDER BY efficiency_ratio) AS median_efficiency,
          COUNT(*) FILTER (WHERE efficiency_ratio >= 90) AS excellent_count,
          COUNT(*) FILTER (WHERE efficiency_ratio >= 85 AND efficiency_ratio < 90) AS good_count,
          COUNT(*) FILTER (WHERE efficiency_ratio >= 80 AND efficiency_ratio < 85) AS fair_count,
          COUNT(*) FILTER (WHERE efficiency_ratio < 80) AS poor_count
        FROM 
          vehicle_efficiency
      `);

      const queryDuration = Date.now() - startTime;
      const stats = result.rows[0];

      logger.info('Fleet efficiency distribution calculated', {
        duration: queryDuration,
        avgEfficiency: stats.avg_efficiency
      });

      return {
        success: true,
        fleet: {
          totalVehicles: parseInt(stats.total_vehicles),
          avgEfficiency: parseFloat(stats.avg_efficiency).toFixed(2),
          minEfficiency: parseFloat(stats.min_efficiency).toFixed(2),
          maxEfficiency: parseFloat(stats.max_efficiency).toFixed(2),
          medianEfficiency: parseFloat(stats.median_efficiency).toFixed(2)
        },
        distribution: {
          excellent: parseInt(stats.excellent_count),
          good: parseInt(stats.good_count),
          fair: parseInt(stats.fair_count),
          poor: parseInt(stats.poor_count)
        },
        metadata: {
          queryDuration: `${queryDuration}ms`
        }
      };

    } catch (error) {
      logger.error('Failed to get fleet efficiency distribution', {
        error: error.message,
        stack: error.stack
      });
      throw error;
    }
  }

  /**
   * Get ingestion statistics for monitoring
   * 
   * @param {number} hours - Number of hours to look back
   * @returns {Object} Ingestion metrics
   */
  async getIngestionStats(hours = 24) {
    const startTime = Date.now();

    try {
      const result = await query(`
        SELECT 
          telemetry_type,
          COUNT(*) AS batch_count,
          SUM(records_ingested) AS total_records,
          AVG(batch_duration_ms) AS avg_duration_ms,
          MAX(batch_duration_ms) AS max_duration_ms,
          SUM(errors_count) AS total_errors
        FROM 
          ingestion_stats
        WHERE 
          recorded_at >= NOW() - INTERVAL '${hours} hours'
        GROUP BY 
          telemetry_type
      `);

      const queryDuration = Date.now() - startTime;

      return {
        success: true,
        period: `Last ${hours} hours`,
        statistics: result.rows.map(row => ({
          type: row.telemetry_type,
          batchCount: parseInt(row.batch_count),
          totalRecords: parseInt(row.total_records),
          avgDuration: parseFloat(row.avg_duration_ms).toFixed(2),
          maxDuration: parseInt(row.max_duration_ms),
          totalErrors: parseInt(row.total_errors),
          recordsPerSecond: (
            parseInt(row.total_records) / (hours * 3600)
          ).toFixed(2)
        })),
        metadata: {
          queryDuration: `${queryDuration}ms`
        }
      };

    } catch (error) {
      logger.error('Failed to get ingestion stats', {
        error: error.message,
        stack: error.stack
      });
      throw error;
    }
  }

  /**
   * Refresh materialized view for analytics
   * Should be called hourly by a scheduler
   */
  async refreshAnalyticsMaterializedView() {
    const startTime = Date.now();

    try {
      await query('SELECT refresh_hourly_performance()');
      
      const duration = Date.now() - startTime;
      
      logger.info('Materialized view refreshed', { duration });

      return {
        success: true,
        duration: `${duration}ms`
      };

    } catch (error) {
      logger.error('Failed to refresh materialized view', {
        error: error.message,
        stack: error.stack
      });
      throw error;
    }
  }
}

module.exports = new AnalyticsService();
