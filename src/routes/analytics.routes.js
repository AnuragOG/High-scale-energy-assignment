const express = require('express');
const router = express.Router();
const analyticsService = require('../services/analytics.service');
const logger = require('../utils/logger');

/**
 * GET /v1/analytics/performance/:vehicleId
 * Get 24-hour performance summary for a specific vehicle
 * 
 * Response: {
 *   success: true,
 *   vehicleId: "VEH_001",
 *   period: { start: "...", end: "..." },
 *   energy: {
 *     totalKwhConsumedAc: 100.5,
 *     totalKwhDeliveredDc: 87.3,
 *     efficiencyRatio: 86.87,
 *     energyLoss: 13.2
 *   },
 *   battery: {
 *     currentSoc: 75.25,
 *     averageTemperature: 28.5
 *   },
 *   metadata: {
 *     readingsCount: 1440,
 *     performanceGrade: "Good",
 *     queryDuration: "45ms"
 *   }
 * }
 */
router.get('/performance/:vehicleId', async (req, res) => {
  const { vehicleId } = req.params;
  const requestId = req.headers['x-request-id'] || `req_${Date.now()}`;

  try {
    logger.info('Performance query requested', { requestId, vehicleId });

    const performance = await analyticsService.getVehicle24HourPerformance(vehicleId);

    if (!performance.success) {
      return res.status(404).json({
        success: false,
        error: performance.error,
        vehicleId,
        requestId
      });
    }

    res.json({
      ...performance,
      requestId
    });

  } catch (error) {
    logger.error('Performance query failed', { 
      requestId, 
      vehicleId, 
      error: error.message 
    });

    res.status(500).json({
      success: false,
      error: 'Internal server error',
      vehicleId,
      requestId,
      message: error.message
    });
  }
});

/**
 * GET /v1/analytics/vehicles/current
 * Get current state of all active vehicles
 * 
 * Query params:
 *   - limit: Maximum number of vehicles to return (default: 100)
 */
router.get('/vehicles/current', async (req, res) => {
  const requestId = req.headers['x-request-id'] || `req_${Date.now()}`;
  const limit = parseInt(req.query.limit) || 100;

  try {
    logger.info('Current vehicle states requested', { requestId, limit });

    const states = await analyticsService.getCurrentVehicleStates(limit);

    res.json({
      ...states,
      requestId
    });

  } catch (error) {
    logger.error('Current vehicle states query failed', { 
      requestId, 
      error: error.message 
    });

    res.status(500).json({
      success: false,
      error: 'Internal server error',
      requestId,
      message: error.message
    });
  }
});

/**
 * GET /v1/analytics/fleet/efficiency
 * Get fleet-wide efficiency distribution
 * 
 * Response: {
 *   success: true,
 *   fleet: {
 *     totalVehicles: 100,
 *     avgEfficiency: 86.5,
 *     minEfficiency: 72.3,
 *     maxEfficiency: 94.1,
 *     medianEfficiency: 87.2
 *   },
 *   distribution: {
 *     excellent: 25,  // >= 90%
 *     good: 50,       // >= 85%
 *     fair: 20,       // >= 80%
 *     poor: 5         // < 80%
 *   }
 * }
 */
router.get('/fleet/efficiency', async (req, res) => {
  const requestId = req.headers['x-request-id'] || `req_${Date.now()}`;

  try {
    logger.info('Fleet efficiency distribution requested', { requestId });

    const distribution = await analyticsService.getFleetEfficiencyDistribution();

    res.json({
      ...distribution,
      requestId
    });

  } catch (error) {
    logger.error('Fleet efficiency query failed', { 
      requestId, 
      error: error.message 
    });

    res.status(500).json({
      success: false,
      error: 'Internal server error',
      requestId,
      message: error.message
    });
  }
});

/**
 * POST /v1/analytics/refresh
 * Manually trigger materialized view refresh
 * (Normally this should be done by a scheduled job)
 */
router.post('/refresh', async (req, res) => {
  const requestId = req.headers['x-request-id'] || `req_${Date.now()}`;

  try {
    logger.info('Materialized view refresh triggered', { requestId });

    const result = await analyticsService.refreshAnalyticsMaterializedView();

    res.json({
      ...result,
      message: 'Materialized view refreshed successfully',
      requestId
    });

  } catch (error) {
    logger.error('Materialized view refresh failed', { 
      requestId, 
      error: error.message 
    });

    res.status(500).json({
      success: false,
      error: 'Internal server error',
      requestId,
      message: error.message
    });
  }
});

module.exports = router;
