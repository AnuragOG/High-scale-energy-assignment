const express = require('express');
const router = express.Router();
const ingestionService = require('../services/ingestion.service');
const { validateBody, batchMeterSchema, batchVehicleSchema } = require('../validators/telemetry');
const logger = require('../utils/logger');

/**
 * POST /v1/ingest/meter
 * Ingest meter telemetry batch
 * 
 * Body: {
 *   telemetry: [
 *     {
 *       meterId: "METER_001",
 *       kwhConsumedAc: 125.5432,
 *       voltage: 240.5,
 *       timestamp: "2024-02-09T10:30:00Z"
 *     }
 *   ]
 * }
 */
router.post('/meter', validateBody(batchMeterSchema), async (req, res) => {
  const requestId = req.headers['x-request-id'] || `req_${Date.now()}`;
  
  try {
    logger.info('Meter telemetry ingestion started', { 
      requestId, 
      batchSize: req.body.telemetry.length 
    });

    const result = await ingestionService.ingestMeterTelemetry(req.body.telemetry);

    res.status(201).json({
      success: true,
      message: 'Meter telemetry ingested successfully',
      requestId,
      data: result
    });

  } catch (error) {
    logger.error('Meter telemetry ingestion failed', { 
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
 * POST /v1/ingest/vehicle
 * Ingest vehicle telemetry batch
 * 
 * Body: {
 *   telemetry: [
 *     {
 *       vehicleId: "VEH_001",
 *       soc: 75.25,
 *       kwhDeliveredDc: 56.7890,
 *       batteryTemp: 28.5,
 *       timestamp: "2024-02-09T10:30:00Z"
 *     }
 *   ]
 * }
 */
router.post('/vehicle', validateBody(batchVehicleSchema), async (req, res) => {
  const requestId = req.headers['x-request-id'] || `req_${Date.now()}`;
  
  try {
    logger.info('Vehicle telemetry ingestion started', { 
      requestId, 
      batchSize: req.body.telemetry.length 
    });

    const result = await ingestionService.ingestVehicleTelemetry(req.body.telemetry);

    res.status(201).json({
      success: true,
      message: 'Vehicle telemetry ingested successfully',
      requestId,
      data: result
    });

  } catch (error) {
    logger.error('Vehicle telemetry ingestion failed', { 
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
 * GET /v1/ingest/stats
 * Get ingestion statistics
 */
router.get('/stats', async (req, res) => {
  try {
    const hours = parseInt(req.query.hours) || 24;
    
    const analyticsService = require('../services/analytics.service');
    const stats = await analyticsService.getIngestionStats(hours);

    res.json(stats);

  } catch (error) {
    logger.error('Failed to retrieve ingestion stats', { error: error.message });

    res.status(500).json({
      success: false,
      error: 'Internal server error',
      message: error.message
    });
  }
});

module.exports = router;
