# API Testing Guide

This document provides comprehensive testing examples for the Energy Ingestion Engine API.

## Table of Contents

1. [Setup](#setup)
2. [Ingestion API Tests](#ingestion-api-tests)
3. [Analytics API Tests](#analytics-api-tests)
4. [Load Testing](#load-testing)
5. [Error Handling](#error-handling)

---

## Setup

### Start the System

```bash
# Start all services
docker-compose up --build

# Wait for services to be healthy (check logs)
docker-compose logs -f

# Seed test data (optional but recommended)
docker-compose exec app npm run db:seed
```

### Verify Health

```bash
curl http://localhost:3000/health
```

Expected response:
```json
{
  "status": "healthy",
  "timestamp": "2026-02-09T10:30:00.000Z",
  "uptime": 15.234,
  "database": {
    "healthy": true,
    "timestamp": "2026-02-09T10:30:00.000Z"
  },
  "memory": {
    "used": 45,
    "total": 128,
    "unit": "MB"
  }
}
```

---

## Ingestion API Tests

### 1. Single Meter Reading

```bash
curl -X POST http://localhost:3000/v1/ingest/meter \
  -H "Content-Type: application/json" \
  -H "x-request-id: test-meter-001" \
  -d '{
    "telemetry": [
      {
        "meterId": "METER_TEST_001",
        "kwhConsumedAc": 125.5432,
        "voltage": 240.5,
        "timestamp": "2026-02-09T10:30:00.000Z"
      }
    ]
  }'
```

**Expected Response** (201 Created):
```json
{
  "success": true,
  "message": "Meter telemetry ingested successfully",
  "requestId": "test-meter-001",
  "data": {
    "success": true,
    "processed": 1,
    "duration": 45,
    "stats": {
      "hotPath": {
        "success": 1,
        "failed": 0
      },
      "coldPath": {
        "success": 1,
        "failed": 0
      }
    }
  }
}
```

### 2. Batch Meter Readings (Simulating 1-minute heartbeat from 10 meters)

```bash
curl -X POST http://localhost:3000/v1/ingest/meter \
  -H "Content-Type: application/json" \
  -d '{
    "telemetry": [
      {
        "meterId": "METER_001",
        "kwhConsumedAc": 125.5432,
        "voltage": 240.5,
        "timestamp": "2026-02-09T10:30:00.000Z"
      },
      {
        "meterId": "METER_002",
        "kwhConsumedAc": 132.7890,
        "voltage": 238.2,
        "timestamp": "2026-02-09T10:30:00.000Z"
      },
      {
        "meterId": "METER_003",
        "kwhConsumedAc": 98.4567,
        "voltage": 242.1,
        "timestamp": "2026-02-09T10:30:00.000Z"
      },
      {
        "meterId": "METER_004",
        "kwhConsumedAc": 145.2345,
        "voltage": 239.8,
        "timestamp": "2026-02-09T10:30:00.000Z"
      },
      {
        "meterId": "METER_005",
        "kwhConsumedAc": 87.6543,
        "voltage": 241.3,
        "timestamp": "2026-02-09T10:30:00.000Z"
      }
    ]
  }'
```

### 3. Single Vehicle Reading

```bash
curl -X POST http://localhost:3000/v1/ingest/vehicle \
  -H "Content-Type: application/json" \
  -H "x-request-id: test-vehicle-001" \
  -d '{
    "telemetry": [
      {
        "vehicleId": "VEH_TEST_001",
        "soc": 75.25,
        "kwhDeliveredDc": 56.7890,
        "batteryTemp": 28.5,
        "timestamp": "2026-02-09T10:30:00.000Z"
      }
    ]
  }'
```

### 4. Batch Vehicle Readings (Simulating charging session)

```bash
curl -X POST http://localhost:3000/v1/ingest/vehicle \
  -H "Content-Type: application/json" \
  -d '{
    "telemetry": [
      {
        "vehicleId": "VEH_001",
        "soc": 45.50,
        "kwhDeliveredDc": 34.1234,
        "batteryTemp": 25.3,
        "timestamp": "2026-02-09T10:30:00.000Z"
      },
      {
        "vehicleId": "VEH_002",
        "soc": 78.90,
        "kwhDeliveredDc": 64.6789,
        "batteryTemp": 29.8,
        "timestamp": "2026-02-09T10:30:00.000Z"
      },
      {
        "vehicleId": "VEH_003",
        "soc": 92.15,
        "kwhDeliveredDc": 92.1357,
        "batteryTemp": 31.2,
        "timestamp": "2026-02-09T10:30:00.000Z"
      }
    ]
  }'
```

### 5. Vehicle Reading Without Battery Temperature (Optional Field)

```bash
curl -X POST http://localhost:3000/v1/ingest/vehicle \
  -H "Content-Type: application/json" \
  -d '{
    "telemetry": [
      {
        "vehicleId": "VEH_004",
        "soc": 65.00,
        "kwhDeliveredDc": 48.7500,
        "timestamp": "2026-02-09T10:30:00.000Z"
      }
    ]
  }'
```

### 6. Get Ingestion Statistics

```bash
# Last 24 hours (default)
curl http://localhost:3000/v1/ingest/stats

# Last 6 hours
curl "http://localhost:3000/v1/ingest/stats?hours=6"

# Last week
curl "http://localhost:3000/v1/ingest/stats?hours=168"
```

**Expected Response**:
```json
{
  "success": true,
  "period": "Last 24 hours",
  "statistics": [
    {
      "type": "meter",
      "batchCount": 1440,
      "totalRecords": 7200,
      "avgDuration": "45.23",
      "maxDuration": 120,
      "totalErrors": 0,
      "recordsPerSecond": "0.08"
    },
    {
      "type": "vehicle",
      "batchCount": 1440,
      "totalRecords": 14400,
      "avgDuration": "52.18",
      "maxDuration": 135,
      "totalErrors": 0,
      "recordsPerSecond": "0.17"
    }
  ],
  "metadata": {
    "queryDuration": "12ms"
  }
}
```

---

## Analytics API Tests

### 1. Get 24-Hour Vehicle Performance

```bash
# Query specific vehicle (use VEH_001 after seeding)
curl http://localhost:3000/v1/analytics/performance/VEH_001

# With request tracking
curl -H "x-request-id: analytics-test-001" \
  http://localhost:3000/v1/analytics/performance/VEH_001
```

**Expected Response**:
```json
{
  "success": true,
  "vehicleId": "VEH_001",
  "period": {
    "start": "2026-02-08T10:30:00.000Z",
    "end": "2026-02-09T10:30:00.000Z"
  },
  "energy": {
    "totalKwhConsumedAc": 2410.5234,
    "totalKwhDeliveredDc": 2094.3456,
    "efficiencyRatio": 86.87,
    "energyLoss": "316.1778"
  },
  "battery": {
    "currentSoc": 75.25,
    "averageTemperature": 28.45
  },
  "metadata": {
    "readingsCount": 48,
    "performanceGrade": "Good",
    "queryDuration": "45ms"
  },
  "requestId": "analytics-test-001"
}
```

**Performance Grade Interpretation**:
- **Excellent** (≥90%): Optimal charging efficiency, no hardware issues
- **Good** (85-90%): Normal range, within acceptable loss
- **Fair** (80-85%): Monitor for trends, potential inefficiency
- **Poor - Check Hardware** (<80%): Investigate charger or battery issues

### 2. Get Current Vehicle States

```bash
# Get first 10 vehicles
curl "http://localhost:3000/v1/analytics/vehicles/current?limit=10"

# Get first 50 vehicles
curl "http://localhost:3000/v1/analytics/vehicles/current?limit=50"

# Get all (default 100)
curl http://localhost:3000/v1/analytics/vehicles/current
```

**Expected Response**:
```json
{
  "success": true,
  "vehicles": [
    {
      "vehicleId": "VEH_001",
      "make": "Tesla",
      "model": "Model 3",
      "batteryCapacity": 75.0,
      "currentState": {
        "soc": 75.25,
        "kwhDelivered": 56.7890,
        "batteryTemp": 28.5,
        "chargingStatus": "charging",
        "lastReading": "2026-02-09T10:30:00.000Z",
        "secondsSinceLastReading": 15,
        "totalReadings": 12450
      }
    },
    {
      "vehicleId": "VEH_002",
      "make": "Tesla",
      "model": "Model Y",
      "batteryCapacity": 82.0,
      "currentState": {
        "soc": 45.80,
        "kwhDelivered": 37.5560,
        "batteryTemp": 26.2,
        "chargingStatus": "idle",
        "lastReading": "2026-02-09T10:29:45.000Z",
        "secondsSinceLastReading": 30,
        "totalReadings": 8920
      }
    }
  ],
  "metadata": {
    "count": 2,
    "queryDuration": "8ms"
  }
}
```

**Charging Status Values**:
- `charging`: SoC increasing (>0.5% change)
- `discharging`: SoC decreasing (<-0.5% change)
- `idle`: SoC stable (±0.5%)
- `unknown`: First reading, no previous state

### 3. Get Fleet Efficiency Distribution

```bash
curl http://localhost:3000/v1/analytics/fleet/efficiency
```

**Expected Response**:
```json
{
  "success": true,
  "fleet": {
    "totalVehicles": 100,
    "avgEfficiency": "86.45",
    "minEfficiency": "72.30",
    "maxEfficiency": "94.10",
    "medianEfficiency": "87.20"
  },
  "distribution": {
    "excellent": 25,
    "good": 50,
    "fair": 20,
    "poor": 5
  },
  "metadata": {
    "queryDuration": "150ms"
  }
}
```

**Use Cases**:
- Identify vehicles needing maintenance (poor efficiency)
- Track fleet-wide performance trends
- Validate new charger installations
- Energy cost forecasting

### 4. Manually Refresh Materialized View

```bash
curl -X POST http://localhost:3000/v1/analytics/refresh
```

**Expected Response**:
```json
{
  "success": true,
  "duration": "2340ms",
  "message": "Materialized view refreshed successfully",
  "requestId": "req_1707475800000"
}
```

**When to Use**:
- After bulk data import
- Testing analytics with new data
- Troubleshooting stale results

**Production Note**: Normally handled by hourly scheduler. Manual refresh blocks during execution.

---

## Load Testing

### Simulate Real-World Load (10,000 devices, 1-minute heartbeat)

Create a bash script `load-test.sh`:

```bash
#!/bin/bash

# Simulate 10,000 devices sending telemetry
for i in {1..10000}; do
  METER_ID=$(printf "METER_%05d" $i)
  VEHICLE_ID=$(printf "VEH_%05d" $i)
  TIMESTAMP=$(date -u +"%Y-%m-%dT%H:%M:%S.000Z")
  
  # Meter telemetry (background)
  curl -X POST http://localhost:3000/v1/ingest/meter \
    -H "Content-Type: application/json" \
    -d "{
      \"telemetry\": [{
        \"meterId\": \"$METER_ID\",
        \"kwhConsumedAc\": $(awk -v min=100 -v max=150 'BEGIN{srand(); print min+rand()*(max-min)}'),
        \"voltage\": $(awk -v min=220 -v max=240 'BEGIN{srand(); print min+rand()*(max-min)}'),
        \"timestamp\": \"$TIMESTAMP\"
      }]
    }" &
  
  # Vehicle telemetry (background)
  curl -X POST http://localhost:3000/v1/ingest/vehicle \
    -H "Content-Type: application/json" \
    -d "{
      \"telemetry\": [{
        \"vehicleId\": \"$VEHICLE_ID\",
        \"soc\": $(awk -v min=20 -v max=90 'BEGIN{srand(); print min+rand()*(max-min)}'),
        \"kwhDeliveredDc\": $(awk -v min=50 -v max=100 'BEGIN{srand(); print min+rand()*(max-min)}'),
        \"batteryTemp\": $(awk -v min=25 -v max=35 'BEGIN{srand(); print min+rand()*(max-min)}'),
        \"timestamp\": \"$TIMESTAMP\"
      }]
    }" &
  
  # Batch requests to avoid overwhelming system
  if [ $((i % 100)) -eq 0 ]; then
    echo "Processed $i devices..."
    wait
    sleep 1
  fi
done

wait
echo "Load test complete!"
```

Run:
```bash
chmod +x load-test.sh
./load-test.sh
```

### Measure Performance

After load test:

```bash
# Check ingestion stats
curl http://localhost:3000/v1/ingest/stats

# Verify data integrity
docker-compose exec postgres psql -U fleet_user -d fleet_energy -c "
  SELECT 
    'meters' AS type,
    COUNT(*) AS total_readings,
    COUNT(DISTINCT meter_id) AS unique_devices
  FROM meter_telemetry_history
  UNION ALL
  SELECT 
    'vehicles',
    COUNT(*),
    COUNT(DISTINCT vehicle_id)
  FROM vehicle_telemetry_history;
"

# Check query performance
time curl http://localhost:3000/v1/analytics/performance/VEH_00001
```

---

## Error Handling

### 1. Invalid Meter ID Format

```bash
curl -X POST http://localhost:3000/v1/ingest/meter \
  -H "Content-Type: application/json" \
  -d '{
    "telemetry": [{
      "meterId": "invalid meter id with spaces",
      "kwhConsumedAc": 125.5,
      "voltage": 240.5,
      "timestamp": "2026-02-09T10:30:00.000Z"
    }]
  }'
```

**Expected Response** (400 Bad Request):
```json
{
  "success": false,
  "error": "Validation failed",
  "details": [
    {
      "field": "telemetry.0.meterId",
      "message": "meterId must contain only uppercase letters, numbers, hyphens, and underscores"
    }
  ]
}
```

### 2. SoC Out of Range

```bash
curl -X POST http://localhost:3000/v1/ingest/vehicle \
  -H "Content-Type: application/json" \
  -d '{
    "telemetry": [{
      "vehicleId": "VEH_001",
      "soc": 150.0,
      "kwhDeliveredDc": 56.7890,
      "timestamp": "2026-02-09T10:30:00.000Z"
    }]
  }'
```

**Expected Response** (400 Bad Request):
```json
{
  "success": false,
  "error": "Validation failed",
  "details": [
    {
      "field": "telemetry.0.soc",
      "message": "soc must be between 0 and 100"
    }
  ]
}
```

### 3. Future Timestamp

```bash
curl -X POST http://localhost:3000/v1/ingest/meter \
  -H "Content-Type: application/json" \
  -d '{
    "telemetry": [{
      "meterId": "METER_001",
      "kwhConsumedAc": 125.5,
      "voltage": 240.5,
      "timestamp": "2030-12-31T23:59:59.000Z"
    }]
  }'
```

**Expected Response** (400 Bad Request):
```json
{
  "success": false,
  "error": "Validation failed",
  "details": [
    {
      "field": "telemetry.0.timestamp",
      "message": "timestamp cannot be in the future"
    }
  ]
}
```

### 4. Missing Required Field

```bash
curl -X POST http://localhost:3000/v1/ingest/vehicle \
  -H "Content-Type: application/json" \
  -d '{
    "telemetry": [{
      "vehicleId": "VEH_001",
      "soc": 75.25,
      "timestamp": "2026-02-09T10:30:00.000Z"
    }]
  }'
```

**Expected Response** (400 Bad Request):
```json
{
  "success": false,
  "error": "Validation failed",
  "details": [
    {
      "field": "telemetry.0.kwhDeliveredDc",
      "message": "kwhDeliveredDc is required"
    }
  ]
}
```

### 5. Vehicle Not Found (Analytics)

```bash
curl http://localhost:3000/v1/analytics/performance/NONEXISTENT_VEH
```

**Expected Response** (404 Not Found):
```json
{
  "success": false,
  "error": "Vehicle not found or no data available",
  "vehicleId": "NONEXISTENT_VEH",
  "requestId": "req_1707475800000"
}
```

### 6. Batch Size Exceeded

```bash
# Create array with 1001 items (exceeds 1000 limit)
curl -X POST http://localhost:3000/v1/ingest/meter \
  -H "Content-Type: application/json" \
  -d "$(jq -n --argjson count 1001 '{
    telemetry: [range($count) | {
      meterId: ("METER_" + (. + 1 | tostring)),
      kwhConsumedAc: 125.5,
      voltage: 240.5,
      timestamp: "2026-02-09T10:30:00.000Z"
    }]
  }')"
```

**Expected Response** (400 Bad Request):
```json
{
  "success": false,
  "error": "Validation failed",
  "details": [
    {
      "field": "telemetry",
      "message": "Batch size cannot exceed 1000 records"
    }
  ]
}
```

---

## Performance Benchmarks

### Expected Response Times

| Endpoint | Expected Latency | Acceptable Latency |
|----------|------------------|-------------------|
| POST /v1/ingest/meter (batch=100) | 30-50ms | <100ms |
| POST /v1/ingest/vehicle (batch=100) | 40-60ms | <120ms |
| GET /v1/analytics/performance/:id | 30-50ms | <200ms |
| GET /v1/analytics/vehicles/current | 5-10ms | <50ms |
| GET /v1/analytics/fleet/efficiency | 100-150ms | <300ms |

### Database Query Performance

```sql
-- Check slow queries (after load test)
SELECT 
  calls,
  mean_exec_time,
  max_exec_time,
  query
FROM pg_stat_statements
WHERE mean_exec_time > 100
ORDER BY mean_exec_time DESC
LIMIT 10;
```

---

## Troubleshooting

### Service Won't Start

```bash
# Check Docker logs
docker-compose logs postgres
docker-compose logs app

# Verify port availability
netstat -an | grep 5432
netstat -an | grep 3000

# Reset everything
docker-compose down -v
docker-compose up --build
```

### Database Connection Issues

```bash
# Test database connectivity
docker-compose exec postgres psql -U fleet_user -d fleet_energy -c "SELECT NOW();"

# Check active connections
docker-compose exec postgres psql -U fleet_user -d fleet_energy -c "
  SELECT count(*) FROM pg_stat_activity;
"
```

### Slow Query Performance

```bash
# Rebuild materialized view
curl -X POST http://localhost:3000/v1/analytics/refresh

# Check partition health
docker-compose exec postgres psql -U fleet_user -d fleet_energy -c "
  SELECT * FROM create_daily_partitions();
"

# Analyze table statistics
docker-compose exec postgres psql -U fleet_user -d fleet_energy -c "
  ANALYZE meter_telemetry_history;
  ANALYZE vehicle_telemetry_history;
"
```

---

## Summary

This testing guide covers:
✅ Basic API functionality
✅ Batch ingestion patterns
✅ Analytics queries
✅ Error handling
✅ Load testing
✅ Performance benchmarking
✅ Troubleshooting

For production deployment, implement:
- Authentication/Authorization
- Rate limiting
- Monitoring/Alerting
- Automated partition management
- Backup/Recovery procedures
